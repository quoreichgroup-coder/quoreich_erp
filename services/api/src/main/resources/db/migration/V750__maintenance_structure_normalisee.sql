-- V750 : structure normalisée des postes techniques, lot 1 (01/01/2027, accord du propriétaire).
-- 1. Chaque niveau d'une structure porte un rôle stable (site, usine, zone, système, position), quel que soit le nom choisi
--    par la société. Une structure déjà créée reste sans rôle : rien ne change pour elle.
-- 2. Réglages de la structure : machine hors d'une position (laisser, avertir, bloquer), une seule machine par position,
--    lettres des types de machine proposées dans le code des positions.
-- 3. Un poste à code libre peut rejoindre une structure si son code s'y prête ; son code ne change jamais.
-- 4. Une structure d'emplacements de dépôt ne peut plus coder un poste technique.
-- 5. Choisir une structure par défaut retire ce choix à l'ancienne, au lieu d'un refus.
-- 6. Le masque admettait les séparateurs = + ; : mais le code d'un poste les refusait ensuite : ils sont admis partout.

ALTER TABLE public.eam_functional_locations DROP CONSTRAINT eam_functional_locations_code_check;
ALTER TABLE public.eam_functional_locations ADD CONSTRAINT eam_functional_locations_code_check
  CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._/=+;:-]{0,39}$');

ALTER TABLE public.code_structures
  ADD COLUMN level_roles text[],
  ADD COLUMN machine_place_rule text NOT NULL DEFAULT 'warn',
  ADD COLUMN single_machine boolean NOT NULL DEFAULT false,
  ADD COLUMN machine_types jsonb NOT NULL DEFAULT '[]',
  ADD CONSTRAINT code_structures_machine_place_rule_check CHECK (machine_place_rule IN ('off','warn','block')),
  ADD CONSTRAINT code_structures_level_roles_check CHECK (level_roles IS NULL OR (object_kind='functional_location'
    AND cardinality(level_roles)=cardinality(level_ends) AND array_position(level_roles,NULL) IS NULL
    AND level_roles <@ ARRAY['site','plant','area','system','position'])),
  ADD CONSTRAINT code_structures_machine_types_check CHECK (jsonb_typeof(machine_types)='array');
COMMENT ON COLUMN public.code_structures.level_roles IS 'Rôle normalisé de chaque niveau (site, plant, area, system, position) ; NULL = structure antérieure, sans rôle.';
COMMENT ON COLUMN public.code_structures.machine_types IS 'Lettres des types de machine : [{"code":"CR","label":"Concasseur"}].';

CREATE OR REPLACE FUNCTION public.guard_code_structure() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
DECLARE _i integer; _end integer; _len integer := length(NEW.edit_mask); _rank integer; _above integer := 0; _t jsonb; _codes text[] := '{}';
BEGIN
  NEW.code := upper(btrim(NEW.code));
  FOR _i IN 1..cardinality(NEW.level_ends) LOOP
    _end := NEW.level_ends[_i];
    IF _end < 1 OR _end > _len OR (_i > 1 AND _end <= NEW.level_ends[_i - 1]) THEN
      RAISE EXCEPTION 'Fins de niveau invalides : positions croissantes dans le masque (1 à %)', _len USING ERRCODE = 'QG051';
    END IF;
    -- Deux niveaux peuvent se suivre sans séparateur ; un niveau ne finit jamais sur un séparateur.
    IF substr(NEW.edit_mask, _end, 1) NOT IN ('N','A','X') THEN
      RAISE EXCEPTION 'Le niveau % doit finir sur un caractère du code', _i USING ERRCODE = 'QG051';
    END IF;
    IF coalesce(btrim(NEW.level_names[_i]), '') = '' THEN
      RAISE EXCEPTION 'Le niveau % doit avoir un nom', _i USING ERRCODE = 'QG051';
    END IF;
    IF NEW.level_roles IS NOT NULL THEN
      _rank := array_position(ARRAY['site','plant','area','system','position'], NEW.level_roles[_i]);
      IF _rank < _above OR (_rank = 5 AND _i < cardinality(NEW.level_ends)) THEN
        RAISE EXCEPTION 'Rôles des niveaux : du site à la position, dans cet ordre ; une position est le dernier niveau' USING ERRCODE = 'QG051';
      END IF;
      _above := _rank;
    END IF;
  END LOOP;
  IF jsonb_array_length(NEW.machine_types) > 100 THEN
    RAISE EXCEPTION 'Types de machine : 100 au plus' USING ERRCODE = 'QG051';
  END IF;
  FOR _t IN SELECT x FROM jsonb_array_elements(NEW.machine_types) x LOOP
    IF jsonb_typeof(_t) <> 'object' OR coalesce(_t->>'code', '') !~ '^[A-Z0-9]{1,6}$'
       OR coalesce(btrim(_t->>'label'), '') = '' OR length(_t->>'label') > 120 THEN
      RAISE EXCEPTION 'Type de machine : 1 à 6 lettres majuscules ou chiffres, et un libellé' USING ERRCODE = 'QG051';
    END IF;
    IF _t->>'code' = ANY (_codes) THEN
      RAISE EXCEPTION 'Type de machine % en double', _t->>'code' USING ERRCODE = 'QG051';
    END IF;
    _codes := _codes || (_t->>'code');
  END LOOP;
  IF TG_OP = 'UPDATE' AND (NEW.edit_mask IS DISTINCT FROM OLD.edit_mask OR NEW.level_ends IS DISTINCT FROM OLD.level_ends
       OR NEW.object_kind IS DISTINCT FROM OLD.object_kind)
     AND (EXISTS (SELECT 1 FROM public.eam_functional_locations l WHERE l.tenant_id = OLD.tenant_id AND l.structure_id = OLD.id)
          OR EXISTS (SELECT 1 FROM public.warehouse_bins b WHERE b.tenant_id = OLD.tenant_id AND b.structure_id = OLD.id)) THEN
    RAISE EXCEPTION 'Structure déjà utilisée : son masque et ses niveaux ne changent plus (créez une autre structure)'
      USING ERRCODE = 'QG051';
  END IF;
  IF NEW.is_default AND (TG_OP = 'INSERT' OR NOT OLD.is_default) THEN
    UPDATE public.code_structures s SET is_default = false
     WHERE s.tenant_id = NEW.tenant_id AND s.object_kind = NEW.object_kind AND s.is_default AND s.id <> NEW.id;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.apply_location_structure() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
DECLARE _s public.code_structures%ROWTYPE; _level integer; _parent_code text; _parent uuid;
BEGIN
  IF TG_OP = 'INSERT' AND NEW.structure_id IS NULL THEN
    SELECT s.id INTO NEW.structure_id FROM public.code_structures s
     WHERE s.tenant_id = NEW.tenant_id AND s.object_kind = 'functional_location' AND s.is_default AND s.active;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.structure_id IS NOT NULL AND NEW.structure_id IS DISTINCT FROM OLD.structure_id THEN
    RAISE EXCEPTION 'La structure d''un poste technique ne change pas' USING ERRCODE = 'QG051';
  END IF;
  IF NEW.structure_id IS NULL THEN RETURN NEW; END IF;

  SELECT * INTO _s FROM public.code_structures s WHERE s.tenant_id = NEW.tenant_id AND s.id = NEW.structure_id;
  IF NOT FOUND OR ((TG_OP = 'INSERT' OR OLD.structure_id IS NULL) AND NOT _s.active) THEN
    RAISE EXCEPTION 'Structure de codification introuvable ou inactive' USING ERRCODE = 'QG051';
  END IF;
  IF _s.object_kind <> 'functional_location' THEN
    RAISE EXCEPTION 'La structure % ne code pas des postes techniques', _s.code USING ERRCODE = 'QG051';
  END IF;
  -- Rejoindre une structure ne change pas un code déjà connu de tous.
  IF TG_OP = 'UPDATE' AND NEW.code = OLD.code AND NEW.code <> upper(btrim(NEW.code)) THEN
    RAISE EXCEPTION 'Le code % contient des minuscules : il ne peut pas rejoindre une structure sans changer', NEW.code USING ERRCODE = 'QG051';
  END IF;
  NEW.code := upper(btrim(NEW.code));
  _level := public.code_mask_level(_s.edit_mask, _s.level_ends, NEW.code);
  IF _level IS NULL THEN
    RAISE EXCEPTION 'Le code % ne respecte pas la structure % (masque %, niveaux finissant aux positions %)',
      NEW.code, _s.code, _s.edit_mask, array_to_string(_s.level_ends, ', ') USING ERRCODE = 'QG051';
  END IF;
  IF _level = 1 THEN
    IF NEW.parent_id IS NOT NULL THEN
      RAISE EXCEPTION 'Un poste de premier niveau (%) n''a pas de poste supérieur', _s.level_names[1] USING ERRCODE = 'QG051';
    END IF;
    RETURN NEW;
  END IF;
  _parent_code := left(NEW.code, _s.level_ends[_level - 1]);
  SELECT l.id INTO _parent FROM public.eam_functional_locations l
   WHERE l.tenant_id = NEW.tenant_id AND upper(l.code) = _parent_code;
  IF _parent IS NULL THEN
    RAISE EXCEPTION 'Poste supérieur % absent : créez-le d''abord', _parent_code USING ERRCODE = 'QG051';
  END IF;
  IF NEW.parent_id IS NULL THEN
    NEW.parent_id := _parent;
  ELSIF NEW.parent_id <> _parent THEN
    RAISE EXCEPTION 'Le poste supérieur de % est % (déduit du code)', NEW.code, _parent_code USING ERRCODE = 'QG051';
  END IF;
  RETURN NEW;
END $function$;

-- Une machine se pose sur une position. Un sous-équipement suit sa machine ; un engin mobile peut dépendre d'une zone.
CREATE FUNCTION qerp_module_internal.eam_guard_machine_place() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _l record; _role text; _other text;
BEGIN
  IF NEW.functional_location_id IS NULL OR NEW.parent_equipment_id IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.functional_location_id IS NOT DISTINCT FROM OLD.functional_location_id AND OLD.parent_equipment_id IS NULL THEN RETURN NEW; END IF;
  -- Le poste est verrouillé : deux poses simultanées ne prennent pas ensemble une place unique.
  SELECT l.id,l.code,s.code AS structure,s.level_names,s.level_roles,s.machine_place_rule,s.single_machine,
      public.code_mask_level(s.edit_mask,s.level_ends,l.code) AS level INTO _l
    FROM public.eam_functional_locations l JOIN public.code_structures s ON s.tenant_id=l.tenant_id AND s.id=l.structure_id
   WHERE l.tenant_id=NEW.tenant_id AND l.id=NEW.functional_location_id AND s.level_roles IS NOT NULL FOR UPDATE OF l;
  IF NOT FOUND THEN RETURN NEW; END IF;
  _role:=_l.level_roles[_l.level];
  IF _role<>'position' THEN
    IF _l.machine_place_rule='block' AND NOT coalesce(NEW.is_mobile,false) THEN
      RAISE EXCEPTION '% est un niveau « % » : la structure % n''accepte une machine que sur une position',_l.code,_l.level_names[_l.level],_l.structure USING ERRCODE='QG051';
    END IF;
    RETURN NEW;
  END IF;
  IF _l.single_machine THEN
    SELECT e.code INTO _other FROM public.eam_technical_objects o JOIN public.inventory_equipment e ON e.tenant_id=o.tenant_id AND e.id=o.equipment_id
     WHERE o.tenant_id=NEW.tenant_id AND o.functional_location_id=_l.id AND o.parent_equipment_id IS NULL AND o.equipment_id<>NEW.equipment_id
       AND o.technical_status<>'decommissioned' ORDER BY e.code LIMIT 1;
    IF _other IS NOT NULL THEN
      RAISE EXCEPTION 'La position % porte déjà % : démontez-la d''abord (la structure % admet une seule machine par position)',_l.code,_other,_l.structure USING ERRCODE='QG051';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_eam_guard_machine_place BEFORE INSERT OR UPDATE OF functional_location_id,parent_equipment_id ON public.eam_technical_objects
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_guard_machine_place();

-- Définition de V265 et V341 ; la structure demandée sur un poste existant était ignorée sans message.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_location(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _parent uuid; _row public.eam_functional_locations%ROWTYPE; _walk uuid; _depth integer:=0;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','parent_id','active','structure_id']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  _parent:=qerp_module_internal.eam_uuid(_data,'parent_id');
  IF _parent IS NOT NULL THEN
    PERFORM 1 FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_parent;
    IF NOT FOUND THEN RAISE EXCEPTION 'Emplacement parent introuvable dans la société' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.eam_functional_locations(tenant_id,code,name,parent_id,active,structure_id)
    VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',40,true),qerp_module_internal.eam_text(_data,'name',200,true),
            _parent,qerp_module_internal.eam_bool(_data,'active',true),qerp_module_internal.eam_uuid(_data,'structure_id'))
    RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Emplacement introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF _data ? 'code' AND upper(qerp_module_internal.eam_text(_data,'code',40,true))<>upper(_row.code) THEN
      RAISE EXCEPTION 'Le code d''un emplacement ne change pas : créez-en un autre' USING ERRCODE='QG050';
    END IF;
    _walk:=_parent;
    WHILE _walk IS NOT NULL LOOP
      IF _walk=_id THEN RAISE EXCEPTION 'Hiérarchie en boucle refusée' USING ERRCODE='QG050'; END IF;
      _depth:=_depth+1;
      IF _depth>50 THEN RAISE EXCEPTION 'Hiérarchie trop profonde (50 niveaux au plus)' USING ERRCODE='QG050'; END IF;
      SELECT l.parent_id INTO _walk FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_walk;
    END LOOP;
    UPDATE public.eam_functional_locations SET name=qerp_module_internal.eam_text(_data,'name',200,true),parent_id=_parent,
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),
      structure_id=CASE WHEN _data ? 'structure_id' THEN qerp_module_internal.eam_uuid(_data,'structure_id') ELSE _row.structure_id END,
      version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'location',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'name',_row.name,'parent_id',_row.parent_id,'active',_row.active,'structure_id',_row.structure_id));
  RETURN jsonb_build_object('location',to_jsonb(_row)-'tenant_id');
END $$;

-- L'import refusait les mêmes séparateurs.
DO $migration$
DECLARE _def text:=pg_get_functiondef('qerp_module_internal.eam_import_master_data(uuid,jsonb)'::regprocedure); _old text:='[A-Za-z0-9._/-]{0,39}$'; _new text:='[A-Za-z0-9._/=+;:-]{0,39}$';
BEGIN
  IF position(_old IN _def)=0 THEN RAISE EXCEPTION 'V750 : eam_import_master_data ne correspond pas à la définition attendue'; END IF;
  EXECUTE replace(_def,_old,_new);
END $migration$;

-- Rattache ensemble des postes à code libre : tout ou rien, du haut vers le bas, chaque refus nommé.
CREATE FUNCTION qerp_module_internal.eam_attach_locations(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _structure uuid; _ids uuid[]; _l public.eam_functional_locations%ROWTYPE; _errors text[]:='{}'; _n integer:=0;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['structure_id','ids']);
  _structure:=qerp_module_internal.eam_uuid(_data,'structure_id',true);
  IF jsonb_typeof(_data->'ids') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'ids') NOT BETWEEN 1 AND 5000 THEN
    RAISE EXCEPTION 'Choisissez de 1 à 5 000 postes' USING ERRCODE='22023';
  END IF;
  SELECT array_agg(DISTINCT x::uuid) INTO _ids FROM jsonb_array_elements_text(_data->'ids') x;
  IF (SELECT count(*) FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=ANY(_ids))<>cardinality(_ids) THEN
    RAISE EXCEPTION 'Emplacement introuvable dans la société active' USING ERRCODE='42501';
  END IF;
  FOR _l IN SELECT * FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=ANY(_ids) ORDER BY length(l.code),l.code FOR UPDATE LOOP
    IF _l.structure_id IS NOT NULL THEN
      _errors:=_errors||format('%s : déjà dans une structure',_l.code);
      CONTINUE;
    END IF;
    BEGIN
      -- parent_id est cité pour que le contrôle de l'arbre (V507) s'applique aussi au poste supérieur déduit.
      UPDATE public.eam_functional_locations SET structure_id=_structure,parent_id=_l.parent_id,version=version+1,updated_at=now()
       WHERE tenant_id=_tenant AND id=_l.id RETURNING * INTO _l;
      PERFORM qerp_module_internal.eam_log(_tenant,'location',_l.id,'update',
        jsonb_build_object('code',_l.code,'parent_id',_l.parent_id,'structure_id',_l.structure_id));
      _n:=_n+1;
    EXCEPTION WHEN sqlstate 'QG050' OR sqlstate 'QG051' THEN
      _errors:=_errors||SQLERRM;
    END;
  END LOOP;
  IF cardinality(_errors)>0 THEN
    RAISE EXCEPTION 'Aucun poste rattaché. %',array_to_string(_errors[1:10],' ; ')
      ||CASE WHEN cardinality(_errors)>10 THEN format(' ; et %s autre(s)',cardinality(_errors)-10) ELSE '' END USING ERRCODE='QG051';
  END IF;
  RETURN jsonb_build_object('attached',_n);
END $$;
INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES ('attach_locations','eam_attach_locations',false);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
