-- V488 — Maintenance : la fiche d'un avis montre le libellé du mode de détection (V487).

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_notification(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _id uuid; _r jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  _id:=qerp_module_internal.eam_uuid(_data,'id',true);
  SELECT qerp_module_internal.eam_notification_json(_tenant,n.id)||jsonb_build_object(
      'symptom_label',(SELECT r.label FROM public.eam_references r WHERE r.tenant_id=n.tenant_id AND r.id=n.symptom_id),
      'cause_label',(SELECT r.label FROM public.eam_references r WHERE r.tenant_id=n.tenant_id AND r.id=n.cause_id),
      'damage_label',(SELECT r.label FROM public.eam_references r WHERE r.tenant_id=n.tenant_id AND r.id=n.damage_id),
      'object_part_label',(SELECT r.label FROM public.eam_references r WHERE r.tenant_id=n.tenant_id AND r.id=n.object_part_id),
      'detection_label',(SELECT r.label FROM public.eam_references r WHERE r.tenant_id=n.tenant_id AND r.id=n.detection_id),
      'location_code',(SELECT l.code FROM public.eam_functional_locations l WHERE l.tenant_id=n.tenant_id AND l.id=n.functional_location_id),
      'location_name',(SELECT l.name FROM public.eam_functional_locations l WHERE l.tenant_id=n.tenant_id AND l.id=n.functional_location_id),
      'events',coalesce((SELECT jsonb_agg(to_jsonb(v)-'tenant_id'-'actor_id' ORDER BY v.seq)
        FROM public.eam_events v WHERE v.tenant_id=n.tenant_id AND v.object_type='notification' AND v.object_id=n.id),'[]'))
    INTO _r FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=_id;
  IF _r IS NULL THEN RAISE EXCEPTION 'Avis introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('notification',_r);
END $function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
