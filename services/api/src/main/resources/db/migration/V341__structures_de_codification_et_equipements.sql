-- V341 — Structures de codification des postes techniques et numérotation des équipements (lot CODIF-2,
-- docs/audit-erp/45 §9 ; SAP comme référence : indicateur de structure = masque d'édition + niveaux, poste supérieur
-- déduit du code, masque figé dès le premier usage, plusieurs structures possibles par société).

-- ─── 1. Structures de codification ──────────────────────────────────────────────────────────────────────────
CREATE TABLE public.code_structures (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  object_kind text NOT NULL CHECK (object_kind IN ('functional_location')),
  code text NOT NULL CHECK (code ~ '^[A-Z0-9_]{1,20}$'),
  label text NOT NULL CHECK (btrim(label) <> '' AND length(label) <= 120),
  -- N = chiffre, A = lettre, X = lettre ou chiffre ; tout autre caractère est un séparateur fixe.
  edit_mask text NOT NULL CHECK (edit_mask ~ '^[NAX][NAX.\-/_=+;:]{0,39}$'),
  level_ends integer[] NOT NULL,
  level_names text[] NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, object_kind, code),
  CHECK (cardinality(level_ends) BETWEEN 1 AND 10 AND cardinality(level_names) = cardinality(level_ends))
);
CREATE UNIQUE INDEX code_structures_one_default ON public.code_structures (tenant_id, object_kind) WHERE is_default;
COMMENT ON TABLE public.code_structures IS
  'Structures de codification (masque N/A/X + fins de niveau), à la manière des indicateurs de structure SAP.';

-- Niveau atteint par un code (1..n), ou NULL s'il ne respecte pas le masque ou ne s'arrête pas à une fin de niveau.
CREATE FUNCTION public.code_mask_level(_mask text, _ends integer[], _code text) RETURNS integer
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $function$
DECLARE _len integer := length(_code); _i integer; _m text; _c text;
BEGIN
  IF _code IS NULL OR _len = 0 OR NOT (_len = ANY (_ends)) THEN RETURN NULL; END IF;
  FOR _i IN 1.._len LOOP
    _m := substr(_mask, _i, 1); _c := substr(_code, _i, 1);
    IF (_m = 'N' AND _c !~ '^[0-9]$') OR (_m = 'A' AND _c !~ '^[A-Z]$') OR (_m = 'X' AND _c !~ '^[A-Z0-9]$')
       OR (_m NOT IN ('N','A','X') AND _c <> _m) THEN
      RETURN NULL;
    END IF;
  END LOOP;
  RETURN array_position(_ends, _len);
END $function$;

-- Cohérence du masque et des niveaux ; masque et niveaux figés dès qu'un objet utilise la structure.
CREATE FUNCTION public.guard_code_structure() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
DECLARE _i integer; _end integer; _len integer := length(NEW.edit_mask);
BEGIN
  NEW.code := upper(btrim(NEW.code));
  FOR _i IN 1..cardinality(NEW.level_ends) LOOP
    _end := NEW.level_ends[_i];
    IF _end < 1 OR _end > _len OR (_i > 1 AND _end <= NEW.level_ends[_i - 1]) THEN
      RAISE EXCEPTION 'Fins de niveau invalides : positions croissantes dans le masque (1 à %)', _len USING ERRCODE = 'QG051';
    END IF;
    IF substr(NEW.edit_mask, _end, 1) NOT IN ('N','A','X')
       OR (_end < _len AND substr(NEW.edit_mask, _end + 1, 1) IN ('N','A','X')) THEN
      RAISE EXCEPTION 'Le niveau % doit finir sur un caractère du code suivi d''un séparateur ou de la fin du masque', _i
        USING ERRCODE = 'QG051';
    END IF;
    IF coalesce(btrim(NEW.level_names[_i]), '') = '' THEN
      RAISE EXCEPTION 'Le niveau % doit avoir un nom', _i USING ERRCODE = 'QG051';
    END IF;
  END LOOP;
  IF TG_OP = 'UPDATE' AND (NEW.edit_mask IS DISTINCT FROM OLD.edit_mask OR NEW.level_ends IS DISTINCT FROM OLD.level_ends
       OR NEW.object_kind IS DISTINCT FROM OLD.object_kind)
     AND EXISTS (SELECT 1 FROM public.eam_functional_locations l WHERE l.tenant_id = OLD.tenant_id AND l.structure_id = OLD.id) THEN
    RAISE EXCEPTION 'Structure déjà utilisée : son masque et ses niveaux ne changent plus (créez une autre structure)'
      USING ERRCODE = 'QG051';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
CREATE TRIGGER trg_guard_code_structure BEFORE INSERT OR UPDATE ON public.code_structures
  FOR EACH ROW EXECUTE FUNCTION public.guard_code_structure();

ALTER TABLE public.code_structures ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.code_structures FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Paramétrage habilité" ON public.code_structures FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'numbering.settings'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'numbering.settings'));
REVOKE ALL ON public.code_structures FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.code_structures TO authenticated;

-- ─── 2. Postes techniques rattachés à une structure ─────────────────────────────────────────────────────────
ALTER TABLE public.eam_functional_locations
  ADD COLUMN structure_id uuid,
  ADD CONSTRAINT eam_functional_locations_structure_fkey FOREIGN KEY (tenant_id, structure_id)
    REFERENCES public.code_structures(tenant_id, id);
CREATE INDEX eam_functional_locations_structure ON public.eam_functional_locations (tenant_id, structure_id)
  WHERE structure_id IS NOT NULL;

-- Structure par défaut à la création ; code conforme au masque ; poste supérieur déduit du code (il doit exister et
-- ne peut pas être choisi autrement). Les postes existants sans structure ne sont pas contrôlés.
CREATE FUNCTION public.apply_location_structure() RETURNS trigger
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
  IF NOT FOUND OR (TG_OP = 'INSERT' AND NOT _s.active) THEN
    RAISE EXCEPTION 'Structure de codification introuvable ou inactive' USING ERRCODE = 'QG051';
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
CREATE TRIGGER trg_apply_location_structure BEFORE INSERT OR UPDATE OF code, parent_id, structure_id
  ON public.eam_functional_locations FOR EACH ROW EXECUTE FUNCTION public.apply_location_structure();

-- L'enregistrement d'un poste accepte la structure choisie à la création (définition de V265, deux ajouts).
DO $migration$
DECLARE _def text := pg_get_functiondef('qerp_module_internal.eam_save_location(uuid,jsonb)'::regprocedure); _new text;
BEGIN
  _new := replace(_def, $$ARRAY['id','expected_version','code','name','parent_id','active']$$,
                         $$ARRAY['id','expected_version','code','name','parent_id','active','structure_id']$$);
  _new := regexp_replace(_new, '(INSERT INTO public\.eam_functional_locations\(tenant_id,code,name,parent_id,active)\)',
                         '\1,structure_id)');
  _new := regexp_replace(_new, '(_parent,qerp_module_internal\.eam_bool\(_data,''active'',true\))\)(\s+RETURNING \* INTO _row;)',
                         '\1,qerp_module_internal.eam_uuid(_data,''structure_id''))\2');
  IF _new = _def OR strpos(_new, '''structure_id''))') = 0 OR strpos(_new, 'parent_id,active,structure_id)') = 0
     OR strpos(_new, '''active'',''structure_id'']') = 0 THEN
    RAISE EXCEPTION 'V341 : eam_save_location ne correspond pas à la définition attendue de V265';
  END IF;
  EXECUTE _new;
END $migration$;

-- ─── 3. Numérotation des équipements ────────────────────────────────────────────────────────────────────────
INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order) VALUES
  ('equipment','Inventory','Équipement','EQ-','EQ-######','never',52);

-- Numéro suivant du registre, en sautant un code déjà saisi à la main (attribution externe).
CREATE FUNCTION qerp_module_internal.next_equipment_code(_tenant uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _code text; _try integer := 0;
BEGIN
  LOOP
    _code := upper(public.next_document_number(_tenant, 'equipment', CURRENT_DATE));
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.inventory_equipment e WHERE e.tenant_id = _tenant AND e.code = _code);
    _try := _try + 1;
    IF _try >= 1000 THEN RAISE EXCEPTION 'Numérotation des équipements saturée : revoyez la série' USING ERRCODE = 'QG051'; END IF;
  END LOOP;
  RETURN _code;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.next_equipment_code(uuid) FROM PUBLIC, anon, authenticated;

-- Sans code saisi, l'équipement prend le numéro du registre au lieu de « EQ- » + 32 caractères hexadécimaux
-- (définition de V171, une seule expression remplacée ; le code est fixé avant l'insertion, donc la réponse,
-- l'instantané de l'événement et le transfert de garde portent le même code).
DO $migration$
DECLARE _def text := pg_get_functiondef('public.inventory_equipment(text,jsonb)'::regprocedure); _new text;
BEGIN
  _new := replace(_def, $$'EQ-'||upper(replace(unit.id::text,'-',''))$$,
                         $$qerp_module_internal.next_equipment_code(tenant_scope)$$);
  IF _new = _def OR (length(_def) - length(replace(_def, $$'EQ-'||upper(replace(unit.id::text,'-',''))$$, ''))) <> length($$'EQ-'||upper(replace(unit.id::text,'-',''))$$) THEN
    RAISE EXCEPTION 'V341 : inventory_equipment ne correspond pas à la définition attendue de V171';
  END IF;
  EXECUTE _new;
END $migration$;

-- Nouvelle clé étrangère entre tables de société : la garde d'isolation la couvre (V55).
SELECT public.install_tenant_isolation_triggers();
