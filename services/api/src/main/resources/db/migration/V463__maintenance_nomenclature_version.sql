-- V463 : Maintenance. Contrôle de version sur l'enregistrement de la nomenclature d'un équipement.
-- save_bom remplaçait toute la nomenclature sans vérifier que l'écran partait de la version en base : deux personnes
-- ouvrant la même nomenclature, la seconde écrasait la saisie de la première sans le savoir. Toutes les autres écritures
-- du module portent déjà expected_version.
-- La version est le nombre d'enregistrements déjà journalisés pour l'équipement (événement « save_bom » du journal du
-- module, en ajout seul). Aucune colonne ni table : la nomenclature vit sans objet technique, et la table des équipements
-- appartient au module Stocks. Le verrou de ligne pris sur l'équipement avant la lecture rend le compte exact.

CREATE FUNCTION qerp_module_internal.eam_bom_version(_tenant uuid,_equipment uuid) RETURNS integer
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT count(*)::integer FROM public.eam_events e
   WHERE e.tenant_id=_tenant AND e.object_type='object' AND e.object_id=_equipment AND e.action='save_bom'
$$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_bom(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _eq uuid; _line jsonb; _item public.items%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','expected_version','lines']);
  _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
  PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_eq FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,qerp_module_internal.eam_bom_version(_tenant,_eq));
  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'lines')>500 THEN
    RAISE EXCEPTION 'Liste de pièces attendue (500 au plus)' USING ERRCODE='22023';
  END IF;
  DELETE FROM public.eam_equipment_bom WHERE tenant_id=_tenant AND equipment_id=_eq;
  FOR _line IN SELECT x FROM jsonb_array_elements(_data->'lines') x LOOP
    PERFORM qerp_module_internal.eam_only(_line,ARRAY['item_id','quantity','note']);
    SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=qerp_module_internal.eam_uuid(_line,'item_id',true);
    IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
    IF qerp_module_internal.eam_number(_line,'quantity',true)<=0 THEN RAISE EXCEPTION 'Quantité positive requise' USING ERRCODE='QG050'; END IF;
    BEGIN
      INSERT INTO public.eam_equipment_bom(tenant_id,equipment_id,item_id,quantity,note)
      VALUES (_tenant,_eq,_item.id,qerp_module_internal.eam_number(_line,'quantity',true),qerp_module_internal.eam_text(_line,'note',500));
    EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Article % cité deux fois',_item.code USING ERRCODE='QG050'; END;
  END LOOP;
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_eq,'save_bom',jsonb_build_object('lines',jsonb_array_length(_data->'lines')));
  RETURN qerp_module_internal.eam_equipment_detail(_tenant,_eq)
    ||jsonb_build_object('bom_version',qerp_module_internal.eam_bom_version(_tenant,_eq));
END $$;

-- La fiche de l'équipement rend la version de sa nomenclature, que l'écran renvoie à l'enregistrement.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_equipment_detail(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _id uuid;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','code']);
  IF _data ? 'code' THEN
    -- Recherche par code (scan QR ou saisie manuelle) : l'identifiant reste résolu dans la société active.
    _id:=(SELECT e.id FROM public.inventory_equipment e
      WHERE e.tenant_id=_tenant AND upper(e.code)=upper(qerp_module_internal.eam_text(_data,'code',80,true)));
  ELSE
    _id:=qerp_module_internal.eam_uuid(_data,'id',true);
  END IF;
  RETURN qerp_module_internal.eam_equipment_detail(_tenant,_id)
    ||jsonb_build_object('bom_version',qerp_module_internal.eam_bom_version(_tenant,_id));
END $$;

-- Comme V436 à V462 : les fonctions internes ne sont exécutables que par le dispatcher (SECURITY DEFINER).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
