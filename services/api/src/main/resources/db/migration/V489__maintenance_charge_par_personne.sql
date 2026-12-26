-- V489 : planification, la charge d'un poste de travail personne par personne (bloc « Ressources » du Gantt).
-- Aucune table, aucune donnée modifiée : une fonction de lecture, réservée au droit de planifier.
--  Personnes du poste : les membres de ses équipes actives sur la fenêtre, puis les techniciens à qui une opération
--  du poste est affectée sans qu'ils soient dans une de ces équipes.
--  Capacité : heures de présence du jour, même règle que la capacité du poste (V441). Inconnue hors équipe : null, jamais zéro.
--  Charge : heures prévues des opérations affectées ce jour-là, par personne (heures prévues / effectif prévu, V442).
--  « unassigned » : heures du poste qui n'ont encore personne.

CREATE FUNCTION qerp_module_internal.eam_read_center_people(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $function$
DECLARE _center uuid; _from date; _to date; _hr boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['work_center_id','from','to']);
  _center:=qerp_module_internal.eam_uuid(_data,'work_center_id',true);
  IF NOT EXISTS (SELECT 1 FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=_center) THEN
    RAISE EXCEPTION 'Poste de travail introuvable dans la société active' USING ERRCODE='42501';
  END IF;
  _from:=qerp_module_internal.eam_date(_data,'from',CURRENT_DATE);
  _to:=qerp_module_internal.eam_date(_data,'to',_from+27);
  IF _to<_from OR _to-_from>186 THEN RAISE EXCEPTION 'Fenêtre de planification de un jour à six mois' USING ERRCODE='22023'; END IF;
  _hr:=(qerp_module_internal.eam_settings_of(_tenant)->>'hr_holidays_off')::boolean;
  RETURN (
    WITH op AS (
      SELECT o.assigned_to,o.scheduled_on AS day,sum(o.planned_hours/coalesce(o.crew_size,1)) AS hours,sum(o.planned_hours) AS total
        FROM public.eam_work_order_operations o JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
       WHERE o.tenant_id=_tenant AND o.work_center_id=_center AND o.scheduled_on BETWEEN _from AND _to
         AND w.status IN ('draft','released','in_progress')
       GROUP BY o.assigned_to,o.scheduled_on),
    member AS (
      SELECT DISTINCT m.employee_id,(SELECT e.user_id FROM public.employees e WHERE e.tenant_id=_tenant AND e.id=m.employee_id) AS user_id
        FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
       WHERE m.tenant_id=_tenant AND c.work_center_id=_center AND c.active
         AND m.valid_from<=_to AND (m.valid_to IS NULL OR m.valid_to>=_from)),
    person AS (
      SELECT employee_id::text AS id,employee_id,user_id,qerp_module_internal.eam_employee_name(_tenant,employee_id) AS name,true AS in_crew FROM member
      UNION ALL
      SELECT DISTINCT op.assigned_to::text,NULL::uuid,op.assigned_to,qerp_module_internal.eam_person_name(op.assigned_to),false FROM op
       WHERE op.assigned_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM member m WHERE m.user_id=op.assigned_to))
    SELECT jsonb_build_object('from',_from,'to',_to,
      'people',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'in_crew',p.in_crew,
          'days',(SELECT jsonb_agg(jsonb_build_object('day',d::date,
              -- Hors de l'équipe ce jour-là, la présence n'est pas connue pour ce poste.
              'capacity',CASE WHEN p.in_crew AND EXISTS (SELECT 1 FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
                    WHERE m.tenant_id=_tenant AND m.employee_id=p.employee_id AND c.work_center_id=_center AND c.active
                      AND d::date>=m.valid_from AND (m.valid_to IS NULL OR d::date<=m.valid_to))
                THEN coalesce((qerp_module_internal.eam_person_day(_tenant,p.employee_id,d::date,_hr)->>'hours')::numeric,0) END,
              'load',coalesce((SELECT round(op.hours,2) FROM op WHERE op.assigned_to=p.user_id AND op.day=d::date),0)) ORDER BY d)
            FROM generate_series(_from::timestamp,_to::timestamp,interval '1 day') d)) ORDER BY p.in_crew DESC,lower(p.name),p.id) FROM person p),'[]'::jsonb),
      'unassigned',(SELECT coalesce(sum(op.total),0) FROM op WHERE op.assigned_to IS NULL)));
END $function$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES ('read_center_people','eam_read_center_people',true);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
