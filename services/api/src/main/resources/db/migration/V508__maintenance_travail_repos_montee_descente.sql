-- V508 : qui travaille et qui est de repos, montée et descente au choix (27/12/2026, demande du propriétaire).
-- 1. Charge d'un poste (Gantt) : état de chaque jour par équipe et par personne (travail, repos, férié, absent), jamais le motif.
-- 2. Équipe : elle peut être enregistrée avec ses propres jours de cycle (montée, descente, montée suivante choisies à l'écran).
--    Un cycle identique est repris ; sinon il est créé dans la même transaction, avec un code automatique.

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_center_people(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
      SELECT qerp_module_internal.eam_person_of(_tenant,l.assigned_to) AS assigned_to,l.day,sum(l.hours/l.crew) AS hours,sum(l.hours) AS total
        FROM qerp_module_internal.eam_load_days(_tenant,_from,_to,_center) l
       WHERE l.day BETWEEN _from AND _to GROUP BY 1,2),
    member AS (
      SELECT DISTINCT ON (m.employee_id) m.employee_id,m.crew_id,qerp_module_internal.eam_person_of(_tenant,m.employee_id) AS user_id
        FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
       WHERE m.tenant_id=_tenant AND c.work_center_id=_center AND c.active
         AND m.valid_from<=_to AND (m.valid_to IS NULL OR m.valid_to>=_from)
       ORDER BY m.employee_id,m.valid_from DESC),
    person AS (
      SELECT employee_id::text AS id,employee_id,user_id,qerp_module_internal.eam_employee_name(_tenant,employee_id) AS name,true AS in_crew,crew_id FROM member
      UNION ALL
      SELECT DISTINCT op.assigned_to::text,NULL::uuid,op.assigned_to,qerp_module_internal.eam_person_name(op.assigned_to),false,NULL::uuid FROM op
       WHERE op.assigned_to IS NOT NULL AND NOT EXISTS (SELECT 1 FROM member m WHERE m.user_id=op.assigned_to))
    SELECT jsonb_build_object('from',_from,'to',_to,
      'people',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'in_crew',p.in_crew,'crew_id',p.crew_id,
          'days',(SELECT jsonb_agg(jsonb_build_object('day',d::date,
              -- Hors de l'équipe ce jour-là, la présence n'est pas connue pour ce poste.
              'capacity',CASE WHEN s.state IS NOT NULL THEN coalesce((s.state->>'hours')::numeric,0) END,
              'state',coalesce(s.state->>'state','outside'),
              'load',coalesce((SELECT round(op.hours,2) FROM op WHERE op.assigned_to=p.user_id AND op.day=d::date),0)) ORDER BY d)
            FROM generate_series(_from::timestamp,_to::timestamp,interval '1 day') d
            LEFT JOIN LATERAL (SELECT qerp_module_internal.eam_person_day(_tenant,p.employee_id,d::date,_hr) AS state
              WHERE p.in_crew AND EXISTS (SELECT 1 FROM public.eam_crew_members m JOIN public.eam_crews c ON c.tenant_id=m.tenant_id AND c.id=m.crew_id
                WHERE m.tenant_id=_tenant AND m.employee_id=p.employee_id AND c.work_center_id=_center AND c.active
                  AND d::date>=m.valid_from AND (m.valid_to IS NULL OR d::date<=m.valid_to))) s ON true)) ORDER BY p.in_crew DESC,lower(p.name),p.id) FROM person p),'[]'::jsonb),
      -- Journée de chaque équipe du poste, sans les congés : qui travaille, qui est de repos.
      'crews',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'code',c.code,'name',c.name,'headcount',c.headcount,
          'days',(SELECT jsonb_agg(qerp_module_internal.eam_crew_shift(_tenant,c,d::date,_hr)||jsonb_build_object('day',d::date) ORDER BY d)
            FROM generate_series(_from::timestamp,_to::timestamp,interval '1 day') d)) ORDER BY c.code)
        FROM public.eam_crews c WHERE c.tenant_id=_tenant AND c.work_center_id=_center AND c.active),'[]'::jsonb),
      'unassigned',(SELECT coalesce(sum(op.total),0) FROM op WHERE op.assigned_to IS NULL)));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_coded_save_crew(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _cycle jsonb:=_data->'cycle'; _hours numeric[]; _rotation uuid; _created jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  IF jsonb_typeof(_cycle)='object' THEN
    PERFORM qerp_module_internal.eam_only(_cycle,ARRAY['name','day_hours']);
    IF jsonb_typeof(_cycle->'day_hours')='array'
       AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_cycle->'day_hours') x WHERE jsonb_typeof(x)<>'number') THEN
      SELECT array_agg(x::numeric ORDER BY i) INTO _hours FROM jsonb_array_elements_text(_cycle->'day_hours') WITH ORDINALITY a(x,i);
      -- Deux enregistrements simultanés ne créent pas deux fois le même cycle.
      PERFORM pg_advisory_xact_lock(hashtext('eam_rotation:'||_tenant::text));
      SELECT p.id INTO _rotation FROM public.eam_rotation_patterns p
       WHERE p.tenant_id=_tenant AND p.active AND p.day_hours=_hours ORDER BY p.code LIMIT 1;
    END IF;
    IF _rotation IS NULL THEN
      -- La saisie est contrôlée par l'enregistrement du cycle lui-même.
      _created:=qerp_module_internal.eam_coded_save_rotation(_tenant,_cycle);
      _rotation:=(_created->'rotation'->>'id')::uuid;
    END IF;
    _data:=(_data-'cycle')||jsonb_build_object('rotation_id',_rotation);
  ELSIF _data ? 'cycle' THEN
    RAISE EXCEPTION 'Cycle de l''équipe : nom et heures par jour attendus' USING ERRCODE='22023';
  END IF;
  RETURN qerp_module_internal.eam_save_crew(_tenant,qerp_module_internal.eam_with_code(_tenant,_data,'eam_crew','public.eam_crews'::regclass));
END $function$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
