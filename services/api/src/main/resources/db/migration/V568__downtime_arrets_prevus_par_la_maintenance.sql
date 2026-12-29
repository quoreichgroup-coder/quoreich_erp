-- V568 : Arrêts, lot D, seconde partie : l'arrêt prévu par la Maintenance est proposé, une personne le confirme avec l'heure réelle.
-- La Maintenance garde le plan, Arrêts garde le réel : lecture seule de eam_shutdowns et eam_work_orders, un lien et rien de copié.
ALTER TABLE public.downtime_stops
  ADD COLUMN shutdown_id uuid,
  ADD FOREIGN KEY (tenant_id,shutdown_id) REFERENCES public.eam_shutdowns(tenant_id,id);
-- Un arrêt planifié ne devient réel qu'une fois par point ; un arrêt annulé laisse la place.
CREATE UNIQUE INDEX downtime_stops_shutdown ON public.downtime_stops(tenant_id,shutdown_id,point_id) WHERE shutdown_id IS NOT NULL AND status<>'CANCELLED';

-- Points qu'un arrêt planifié concerne : ceux dont l'équipement porte un ordre non annulé de ce plan. Un plan sans ordre n'est pas deviné.
CREATE FUNCTION qerp_module_internal.dt_planned(_tenant uuid) RETURNS TABLE(shutdown_id uuid,point_id uuid,orders jsonb)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT d.id,p.id,jsonb_agg(DISTINCT w.number ORDER BY w.number) FROM public.eam_shutdowns d
  JOIN public.eam_work_orders w ON w.tenant_id=_tenant AND w.shutdown_id=d.id AND w.status<>'cancelled'
  JOIN public.downtime_points p ON p.tenant_id=_tenant AND p.equipment_id=w.equipment_id AND p.active AND d.end_date>=p.valid_from AND d.start_date<=coalesce(p.valid_to,'infinity')
  WHERE d.tenant_id=_tenant AND d.status<>'cancelled' GROUP BY 1,2
$fn$;

SELECT qerp_module_internal.patch_function('qerp_module_internal.dt_stop_json(uuid,uuid)'::regprocedure,'''observation'',x.observation,',
  '''observation'',x.observation,''shutdown'',(SELECT d.code||'' · ''||d.name FROM public.eam_shutdowns d WHERE d.tenant_id=x.tenant_id AND d.id=x.shutdown_id),');

SELECT qerp_module_internal.patch_function('public.downtime_stop(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('''correct'',''accept_duration'',','''planned'',''correct'',''accept_duration'','),
  ('_check public.downtime_point_checks;','_check public.downtime_point_checks; _shutdown uuid;'),
  ('  IF _action=''declare'' THEN',
$new$  IF _action='planned' THEN
    -- Sans la Maintenance, ou sans accès à elle : rien à proposer, et l'écran masque l'onglet.
    IF NOT (public.company_module_active('Maintenance') AND public.can_access_alert_module('Maintenance')) THEN
      RETURN jsonb_build_object('tenant_id',t,'available',false,'total',0,'late',0,'plans','[]'::jsonb);
    END IF;
    BEGIN
      IF (_data->>'to')::date-(_data->>'from')::date NOT BETWEEN 0 AND 365 OR _data->>'from' IS NULL OR _data->>'to' IS NULL THEN
        RAISE EXCEPTION 'Période invalide : un an au plus, la fin après le début' USING ERRCODE='22023';
      END IF;
      WITH rows AS MATERIALIZED (
        SELECT d.id AS shutdown_id,d.code,d.name,d.start_date,d.end_date,k.point_id,k.orders,p.code AS point_code,p.name AS point_name,l.code AS line_code,q.code AS equipment_code,z.timezone,
          linked.id AS stop_id,linked.number AS stop_number,near.number AS near_number,
          -- En retard : le plan est passé et rien n'a été déclaré ces jours-là. C'est une question, le travail a pu se faire machine en marche.
          CASE WHEN linked.id IS NOT NULL THEN 'DONE' WHEN d.end_date>=(now() AT TIME ZONE z.timezone)::date THEN 'TODO' WHEN near.id IS NOT NULL THEN 'OTHER' ELSE 'LATE' END AS situation
        FROM qerp_module_internal.dt_planned(t) k JOIN public.eam_shutdowns d ON d.tenant_id=t AND d.id=k.shutdown_id
        JOIN public.downtime_points p ON p.tenant_id=t AND p.id=k.point_id JOIN public.downtime_lines l ON l.tenant_id=t AND l.id=p.line_id JOIN public.core_sites z ON z.tenant_id=t AND z.id=l.site_id
        JOIN public.inventory_equipment q ON q.tenant_id=t AND q.id=p.equipment_id
        LEFT JOIN public.downtime_stops linked ON linked.tenant_id=t AND linked.shutdown_id=d.id AND linked.point_id=p.id AND linked.status<>'CANCELLED'
        LEFT JOIN LATERAL (SELECT x.id,x.number FROM public.downtime_stops x WHERE x.tenant_id=t AND x.point_id=p.id AND x.status<>'CANCELLED'
            AND x.started_at<(d.end_date+1)::timestamp AT TIME ZONE z.timezone AND coalesce(x.ended_at,'infinity')>d.start_date::timestamp AT TIME ZONE z.timezone ORDER BY x.started_at LIMIT 1) near ON linked.id IS NULL
        WHERE d.start_date<=(_data->>'to')::date AND d.end_date>=(_data->>'from')::date)
      SELECT jsonb_build_object('tenant_id',t,'available',true,'total',count(*),'late',count(*) FILTER (WHERE situation='LATE'),
        'plans',coalesce(jsonb_agg(to_jsonb(r)-'rank'-'timezone' ORDER BY r.rank) FILTER (WHERE r.rank<=500),'[]')) INTO result
      FROM (SELECT rows.*,row_number() OVER (ORDER BY start_date,code,line_code,point_code) AS rank FROM rows) r;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RAISE EXCEPTION 'Filtre invalide' USING ERRCODE='22023';
    END;
    RETURN result;
  END IF;

  IF _action='declare' THEN$new$),
  ('_id := nullif(_data->>''point_id'','''')::uuid; _reason := nullif(_data->>''reason_id'','''')::uuid;',
   '_id := nullif(_data->>''point_id'','''')::uuid; _reason := nullif(_data->>''reason_id'','''')::uuid; _shutdown := nullif(_data->>''shutdown_id'','''')::uuid;'),
  ('    _element := qerp_module_internal.dt_reason_element(t,_reason,point.id);',
$new$    IF _shutdown IS NOT NULL THEN
      IF NOT (public.company_module_active('Maintenance') AND public.can_access_alert_module('Maintenance')) THEN RAISE EXCEPTION 'Accès à la Maintenance requis pour confirmer un arrêt prévu' USING ERRCODE='42501'; END IF;
      IF NOT EXISTS (SELECT 1 FROM qerp_module_internal.dt_planned(t) k WHERE k.shutdown_id=_shutdown AND k.point_id=point.id) THEN
        RAISE EXCEPTION 'Cet arrêt planifié ne concerne pas ou plus le point %',point.code USING ERRCODE='22023';
      END IF;
      SELECT x.number INTO other FROM public.downtime_stops x WHERE x.tenant_id=t AND x.shutdown_id=_shutdown AND x.point_id=point.id AND x.status<>'CANCELLED';
      IF FOUND THEN RAISE EXCEPTION 'L''arrêt % est déjà déclaré pour cet arrêt planifié sur ce point',other USING ERRCODE='22023'; END IF;
    END IF;
    _element := qerp_module_internal.dt_reason_element(t,_reason,point.id);$new$),
  ('started_at,ended_at,status,observation,request_key,created_by,updated_by)','started_at,ended_at,status,observation,request_key,created_by,updated_by,shutdown_id)'),
  ('_text,_key,actor,actor) RETURNING * INTO stop;','_text,_key,actor,actor,_shutdown) RETURNING * INTO stop;')) v(old,new);

REVOKE ALL ON FUNCTION qerp_module_internal.dt_planned(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Règle commune (V55) : contrôle de société sur la nouvelle clé étrangère.
SELECT public.install_tenant_isolation_triggers();
