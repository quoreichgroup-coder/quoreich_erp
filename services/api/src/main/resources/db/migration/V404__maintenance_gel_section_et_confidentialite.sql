-- Maintenance : décisions du propriétaire du 20/12/2026 (gel du périmètre MVP).
-- D-B : section analytique par défaut sur l'équipement, reprise sur tout nouvel ordre (avis, ordre direct, préventif)
--       quand l'ordre n'en porte pas ; une section devenue inactive n'est pas reprise (l'ordre reste sans section).
-- D-D (audit M-11) : les tables eam_* ne se lisent plus par l'API qu'avec un droit maintenance.* (ou administrateur),
--       comme le point d'entrée public.maintenance ; les autres modules lisent par des fonctions SECURITY DEFINER.

ALTER TABLE public.eam_technical_objects ADD COLUMN analytic_value_id uuid REFERENCES public.analytic_values(id);

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_object(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _eq uuid; _parent uuid; _location uuid; _row public.eam_technical_objects%ROWTYPE; _walk uuid; _depth integer:=0;
  _criticality text; _status text; _exists boolean; _class uuid; _mobile boolean; _section uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','expected_version','functional_location_id',
    'parent_equipment_id','criticality','technical_status','class_id','characteristics','is_mobile','analytic_value_id']);
  _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
  PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_eq;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  SELECT * INTO _row FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq FOR UPDATE;
  _exists:=FOUND;
  PERFORM qerp_module_internal.eam_version(_data,CASE WHEN _exists THEN _row.version ELSE 0 END);
  _location:=qerp_module_internal.eam_uuid(_data,'functional_location_id');
  _parent:=qerp_module_internal.eam_uuid(_data,'parent_equipment_id');
  IF _exists AND EXISTS (SELECT 1 FROM public.eam_installations i WHERE i.tenant_id=_tenant AND i.equipment_id=_eq AND i.removed_at IS NULL)
     AND (_location IS DISTINCT FROM _row.functional_location_id OR _parent IS DISTINCT FROM _row.parent_equipment_id) THEN
    RAISE EXCEPTION 'Équipement installé : changez son emplacement par démontage puis installation' USING ERRCODE='QG050';
  END IF;
  IF _location IS NOT NULL AND _location IS DISTINCT FROM _row.functional_location_id THEN
    PERFORM 1 FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_location AND l.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Emplacement fonctionnel inconnu ou inactif' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _parent IS NOT NULL THEN
    PERFORM 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_parent;
    IF NOT FOUND THEN RAISE EXCEPTION 'L''équipement parent doit d''abord être décrit en maintenance' USING ERRCODE='QG050'; END IF;
    _walk:=_parent;
    WHILE _walk IS NOT NULL LOOP
      IF _walk=_eq THEN RAISE EXCEPTION 'Hiérarchie en boucle refusée' USING ERRCODE='QG050'; END IF;
      _depth:=_depth+1;
      IF _depth>50 THEN RAISE EXCEPTION 'Hiérarchie trop profonde (50 niveaux au plus)' USING ERRCODE='QG050'; END IF;
      SELECT o.parent_equipment_id INTO _walk FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_walk;
    END LOOP;
  END IF;
  _class:=CASE WHEN _data ? 'class_id' THEN qerp_module_internal.eam_uuid(_data,'class_id') ELSE _row.class_id END;
  IF _class IS NOT NULL AND _class IS DISTINCT FROM _row.class_id THEN
    PERFORM 1 FROM public.eam_classes c WHERE c.tenant_id=_tenant AND c.id=_class AND c.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Classe inconnue ou inactive' USING ERRCODE='QG050'; END IF;
  END IF;
  _criticality:=qerp_module_internal.eam_choice(_data,'criticality',ARRAY['low','medium','high'],coalesce(_row.criticality,'medium'));
  _status:=qerp_module_internal.eam_choice(_data,'technical_status',ARRAY['planned','in_service','out_of_service','decommissioned'],
    coalesce(_row.technical_status,'in_service'));
  IF _status IS DISTINCT FROM coalesce(_row.technical_status,'in_service')
     AND ('decommissioned' IN (_status,coalesce(_row.technical_status,'')) OR _row.technical_status='planned') THEN
    RAISE EXCEPTION 'Mise en service et déclassement se font par leur action dédiée' USING ERRCODE='QG050';
  END IF;
  IF NOT _exists AND _status='decommissioned' THEN RAISE EXCEPTION 'Un objet nouveau ne peut pas être déclassé' USING ERRCODE='QG050'; END IF;
  _mobile:=qerp_module_internal.eam_bool(_data,'is_mobile',coalesce(_row.is_mobile,false));
  -- D-B : section par défaut de l'équipement ; une clé absente garde la valeur (import, anciens appels).
  _section:=CASE WHEN _data ? 'analytic_value_id' THEN qerp_module_internal.eam_uuid(_data,'analytic_value_id') ELSE _row.analytic_value_id END;
  IF _section IS NOT NULL AND _section IS DISTINCT FROM _row.analytic_value_id THEN
    PERFORM 1 FROM public.analytic_values v WHERE v.tenant_id=_tenant AND v.id=_section AND v.is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Section analytique inconnue ou inactive' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _exists THEN
    UPDATE public.eam_technical_objects SET functional_location_id=_location,parent_equipment_id=_parent,criticality=_criticality,
      technical_status=_status,class_id=_class,is_mobile=_mobile,analytic_value_id=_section,version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND equipment_id=_eq RETURNING * INTO _row;
  ELSE
    INSERT INTO public.eam_technical_objects(tenant_id,equipment_id,functional_location_id,parent_equipment_id,criticality,
      technical_status,class_id,is_mobile,analytic_value_id)
    VALUES (_tenant,_eq,_location,_parent,_criticality,_status,_class,_mobile,_section) RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_apply_values(_tenant,_eq,_class,_data->'characteristics',_data ? 'class_id' AND _exists AND _class IS DISTINCT FROM _row.class_id);
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_eq,CASE WHEN _exists THEN 'update' ELSE 'create' END,
    jsonb_build_object('functional_location_id',_location,'parent_equipment_id',_parent,'criticality',_criticality,
      'technical_status',_status,'class_id',_class,'is_mobile',_mobile,'analytic_value_id',_section,'characteristics',_data->'characteristics'));
  RETURN jsonb_build_object('object',to_jsonb(_row)-'tenant_id');
END $$;

CREATE FUNCTION public.eam_default_order_section() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NEW.analytic_value_id IS NULL AND NEW.equipment_id IS NOT NULL THEN
    SELECT o.analytic_value_id INTO NEW.analytic_value_id
      FROM public.eam_technical_objects o JOIN public.analytic_values v ON v.id=o.analytic_value_id AND v.tenant_id=o.tenant_id
     WHERE o.tenant_id=NEW.tenant_id AND o.equipment_id=NEW.equipment_id AND v.is_active;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.eam_default_order_section() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_eam_default_order_section BEFORE INSERT ON public.eam_work_orders
  FOR EACH ROW EXECUTE FUNCTION public.eam_default_order_section();

DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
            WHERE n.nspname='public' AND c.relkind='r' AND c.relname LIKE 'eam\_%' ORDER BY c.relname LOOP
    EXECUTE format('CREATE POLICY eam_access_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated '
      'USING ((SELECT public.can_access_alert_module(''Maintenance'')))', t);
  END LOOP;
END $$;

SELECT public.install_tenant_isolation_triggers();

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
