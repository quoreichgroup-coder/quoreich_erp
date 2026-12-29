-- V563 : Arrêts, lot B, seconde partie : relevé, passation, approbation, réouverture, et faits tenus après l'approbation.
-- Les mesures viennent de downtime_report : le relevé d'un quart et le rapport ne peuvent pas compter différemment.

-- Faits bruts d'un point entre deux heures : arrêts, parts et constats, coupés à la plage. Ni règle, ni mesure, ni version d'arrêt :
-- la reprise d'un arrêt resté ouvert, un avis lié ou un réglage changé ne touchent pas ce qui est arrivé pendant le quart.
CREATE FUNCTION qerp_module_internal.dt_shift_facts(_tenant uuid,_point uuid,_from timestamptz,_until timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object(
    'parts',(SELECT coalesce(jsonb_agg(jsonb_build_array(x.id,extract(epoch FROM greatest(g.from_at,_from)),extract(epoch FROM least(coalesce(g.until_at,'infinity'),_until)),g.reason_id,g.time_element)
        ORDER BY g.from_at,g.seq),'[]')
      FROM public.downtime_stops x JOIN public.downtime_stop_segments g ON g.tenant_id=x.tenant_id AND g.stop_id=x.id
      WHERE x.tenant_id=_tenant AND x.point_id=_point AND x.status<>'CANCELLED' AND x.started_at<_until AND coalesce(x.ended_at,'infinity')>_from
        AND g.from_at<_until AND coalesce(g.until_at,'infinity')>_from),
    'checks',(SELECT coalesce(jsonb_agg(extract(epoch FROM date_trunc('minute',c.confirmed_at)) ORDER BY c.confirmed_at),'[]') FROM public.downtime_point_checks c
      WHERE c.tenant_id=_tenant AND c.point_id=_point AND c.withdrawn_at IS NULL AND c.confirmed_at>=_from AND c.confirmed_at<_until))
$fn$;

-- Appelée après chaque geste : la part tombée dans un quart approuvé doit être restée la même. Le reste de l'arrêt vit normalement.
-- L'appelant tient le verrou du point ; l'approbation prend les mêmes verrous, donc les deux gestes se voient toujours.
CREATE FUNCTION qerp_module_internal.dt_guard_approved(_tenant uuid,_point uuid,_from timestamptz,_until timestamptz) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE hit record;
BEGIN
  SELECT s.code,r.day INTO hit FROM public.downtime_shift_frozen f JOIN public.downtime_shift_records r ON r.tenant_id=f.tenant_id AND r.id=f.record_id
    JOIN public.downtime_shifts s ON s.tenant_id=r.tenant_id AND s.id=r.shift_id
    WHERE f.tenant_id=_tenant AND f.point_id=_point AND f.until_at>_from AND f.from_at<=_until
      AND f.facts IS DISTINCT FROM qerp_module_internal.dt_shift_facts(_tenant,_point,f.from_at,f.until_at)
    ORDER BY f.from_at LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Le quart % du % est approuvé : faites-le rouvrir pour changer ce qui s''y est passé',hit.code,to_char(hit.day,'DD/MM/YYYY') USING ERRCODE='22023';
  END IF;
END $fn$;

-- Un contrôle par geste qui écrit. Les constats sortent de la fonction avant la fin : ils ont le leur.
SELECT qerp_module_internal.patch_function('public.downtime_stop(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('VALUES (t,stop.id,1,_start,_end,_reason,_element);',
   'VALUES (t,stop.id,1,_start,_end,_reason,_element);
    PERFORM qerp_module_internal.dt_guard_approved(t,point.id,_start,coalesce(_end,''infinity''));'),
  ('withdrawn_by=actor,withdraw_reason=_text WHERE tenant_id=t AND id=_check.id;',
   'withdrawn_by=actor,withdraw_reason=_text WHERE tenant_id=t AND id=_check.id;
      PERFORM qerp_module_internal.dt_guard_approved(t,point.id,_check.confirmed_at,_check.confirmed_at);'),
  ('VALUES (t,point.id,_start,_text,actor);',
   'VALUES (t,point.id,_start,_text,actor);
      PERFORM qerp_module_internal.dt_guard_approved(t,point.id,_start,_start);'),
  ('UPDATE public.downtime_stops SET version=version+1,',
   'PERFORM qerp_module_internal.dt_guard_approved(t,stop.point_id,least(stop.started_at,x.started_at),greatest(coalesce(stop.ended_at,''infinity''),coalesce(x.ended_at,''infinity'')))
      FROM public.downtime_stops x WHERE x.tenant_id=t AND x.id=stop.id;
    UPDATE public.downtime_stops SET version=version+1,')) v(old,new);

-- Relevé calculé d'un quart ; NULL si la ligne ne porte pas ce quart ce jour-là. seen : empreinte de ce que le chef a sous les yeux.
CREATE FUNCTION qerp_module_internal.dt_shift_sheet(_tenant uuid,_line uuid,_day date,_shift uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $fn$
DECLARE
  place record; _from timestamptz; _until timestamptz; ask jsonb; report jsonb; listed jsonb; stops jsonb; facts jsonb;
BEGIN
  SELECT l.code,l.name,z.code AS site_code,z.timezone AS tz,s.code AS shift_code,s.name AS shift_name,s.breaks INTO place
    FROM public.downtime_lines l JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id
    JOIN public.downtime_shifts s ON s.tenant_id=l.tenant_id AND s.id=_shift WHERE l.tenant_id=_tenant AND l.id=_line;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT lower(w.span),upper(w.span) INTO _from,_until
    FROM qerp_module_internal.dt_shift_windows(_tenant,_line,_day::timestamp AT TIME ZONE place.tz,(_day+1)::timestamp AT TIME ZONE place.tz) w WHERE w.shift_id=_shift AND w.day=_day;
  IF NOT FOUND THEN RETURN NULL; END IF;
  ask := jsonb_build_object('expected_tenant',_tenant,'from',_day,'to',_day,'line_id',_line,'shift_id',_shift);
  report := public.downtime_report('summary',ask); listed := public.downtime_report('contributions',ask);
  SELECT coalesce(jsonb_agg(e||jsonb_build_object('version',x.version,'observation',x.observation,'notice_number',n.number,'carried_in',x.started_at<_from,'carried_out',coalesce(x.ended_at,'infinity')>_until,
      'parts',(SELECT jsonb_agg(jsonb_build_object('from',qerp_module_internal.dt_local(greatest(g.from_at,_from),place.tz),'until',qerp_module_internal.dt_local(least(coalesce(g.until_at,_until),_until),place.tz),
          'reason_code',r.code,'reason_name',r.name,'time_element',g.time_element,'note',g.note) ORDER BY g.seq)
        FROM public.downtime_stop_segments g LEFT JOIN public.downtime_reasons r ON r.tenant_id=g.tenant_id AND r.id=g.reason_id
        WHERE g.tenant_id=_tenant AND g.stop_id=x.id AND g.from_at<_until AND coalesce(g.until_at,'infinity')>_from)) ORDER BY x.started_at,x.number),'[]') INTO stops
    FROM jsonb_array_elements(listed->'stops') e JOIN public.downtime_stops x ON x.tenant_id=_tenant AND x.id=(e->>'id')::uuid
    LEFT JOIN public.eam_notifications n ON n.tenant_id=x.tenant_id AND n.id=x.notification_id;
  SELECT coalesce(jsonb_object_agg(a.point_id,qerp_module_internal.dt_shift_facts(_tenant,a.point_id,_from,_until)),'{}') INTO facts
    FROM qerp_module_internal.dt_point_lines(_tenant,NULL) a WHERE a.line_id=_line AND _day BETWEEN a.valid_from AND a.valid_to;
  RETURN jsonb_build_object('line_code',place.code,'line_name',place.name,'site_code',place.site_code,'timezone',place.tz,'shift_code',place.shift_code,'shift_name',place.shift_name,
    'day',_day,'from',qerp_module_internal.dt_local(_from,place.tz),'until',qerp_module_internal.dt_local(_until,place.tz),'from_at',_from,'until_at',_until,'ended',_until<=now(),
    'breaks',place.breaks,'rules',report->'rules','totals',report->'totals','points',report->'points','stops',stops,'stops_total',listed->'total','stopped',listed->'minutes','facts',facts,
    -- Compté sur les causes : la liste des arrêts s'arrête aux 200 plus longs, pas ce contrôle.
    'to_qualify',(SELECT coalesce(sum((e->>'stops')::integer),0) FROM jsonb_array_elements(report->'pareto') e WHERE e->>'reason_id' IS NULL),
    'seen',md5(jsonb_build_array(extract(epoch FROM _from),extract(epoch FROM _until),place.breaks,report->'rules',facts)::text));
END $fn$;

CREATE FUNCTION qerp_module_internal.dt_shift_record_json(_tenant uuid,_id uuid,_tz text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object('id',r.id,'status',r.status,'version',r.version,'revision',r.revision,'notes',r.notes,'return_reason',r.return_reason,
    'submitted_by',r.submitted_by,'submitted_name',a.full_name,'submitted_at',qerp_module_internal.dt_local(r.submitted_at,_tz),
    'acknowledged_name',b.full_name,'acknowledged_at',qerp_module_internal.dt_local(r.acknowledged_at,_tz),'ack_note',r.ack_note,
    'approved_name',c.full_name,'approved_at',qerp_module_internal.dt_local(r.approved_at,_tz))
  FROM public.downtime_shift_records r LEFT JOIN public.profiles a ON a.id=r.submitted_by LEFT JOIN public.profiles b ON b.id=r.acknowledged_by LEFT JOIN public.profiles c ON c.id=r.approved_by
  WHERE r.tenant_id=_tenant AND r.id=_id
$fn$;

-- Ce qui empêche _actor d'approuver, dans l'ordre où le corriger. La même liste sert à l'écran et au refus.
CREATE FUNCTION qerp_module_internal.dt_shift_blockers(_tenant uuid,_record public.downtime_shift_records,_sheet jsonb,_actor uuid) RETURNS text[]
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT array_remove(ARRAY[
    CASE WHEN _sheet IS NULL THEN 'no_shift' END,
    CASE WHEN coalesce(s.approval_requires_proof,true) AND (_sheet->'totals'->>'unknown')::integer>0 THEN 'no_proof' END,
    CASE WHEN coalesce(s.reason_required,false) AND (_sheet->>'to_qualify')::integer>0 THEN 'no_reason' END,
    CASE WHEN coalesce(s.approval_requires_ack,false) AND _record.acknowledged_at IS NULL THEN 'no_ack' END,
    CASE WHEN coalesce(s.approval_second_person,true) AND _record.submitted_by=_actor THEN 'same_person' END],NULL)
  FROM (SELECT 1) k LEFT JOIN public.downtime_settings s ON s.tenant_id=_tenant
$fn$;

CREATE FUNCTION public.downtime_shift(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $shift$
DECLARE
  actor uuid := auth.uid();
  t uuid := public.get_user_tenant_id(auth.uid());
  _now constant timestamptz := date_trunc('minute',now());
  record public.downtime_shift_records; sheet jsonb; result jsonb; blocker text; equipment uuid[];
  _line uuid; _shift uuid; _day date; _from date; _to date; _revision integer; _status text; _limit integer; _offset integer; _grace integer; _text text; _notes text; _version integer; tz text;
BEGIN
  IF actor IS NULL OR t IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
     OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
    RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('Downtime');
  IF _action IS NULL OR _action NOT IN ('list','detail','save_notes','submit','acknowledge','approve','return','reopen') THEN RAISE EXCEPTION 'Action Downtime inconnue' USING ERRCODE='22023'; END IF;
  IF public.has_permission(actor,'downtime.read') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de lecture Downtime requis' USING ERRCODE='42501'; END IF;
  BEGIN
    _line := nullif(_data->>'line_id','')::uuid; _shift := nullif(_data->>'shift_id','')::uuid; _day := nullif(_data->>'day','')::date;
    _from := nullif(_data->>'from','')::date; _to := nullif(_data->>'to','')::date;
    _revision := nullif(_data->>'revision','')::integer; _version := coalesce(nullif(_data->>'version','')::integer,0);
    _limit := least(greatest(coalesce((_data->>'limit')::integer,25),1),200); _offset := greatest(coalesce((_data->>'offset')::integer,0),0);
  EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow OR numeric_value_out_of_range THEN
    RAISE EXCEPTION 'Filtre invalide' USING ERRCODE='22023';
  END;

  IF _action='list' THEN
    IF _from IS NULL OR _to IS NULL OR _to<_from OR _to-_from>92 THEN RAISE EXCEPTION 'Période invalide : trois mois au plus, la fin après le début' USING ERRCODE='22023'; END IF;
    _status := nullif(_data->>'status','');
    SELECT coalesce((SELECT s.check_grace_minutes FROM public.downtime_settings s WHERE s.tenant_id=t),15) INTO _grace;
    WITH opened AS MATERIALIZED (SELECT * FROM qerp_module_internal.dt_opening(t,_from,_to,NULL,_line,NULL,_shift,_now,_grace)),
    live AS (SELECT o.line_id,o.day,o.shift_id,sum(o.unknown)::integer AS unknown,sum(k.stops)::integer AS stops,sum(k.open)::integer AS open,sum(k.to_qualify)::integer AS to_qualify
      FROM opened o CROSS JOIN LATERAL (SELECT count(*) AS stops,count(*) FILTER (WHERE x.ended_at IS NULL) AS open,
          count(*) FILTER (WHERE EXISTS (SELECT 1 FROM public.downtime_stop_segments g WHERE g.tenant_id=t AND g.stop_id=x.id AND g.reason_id IS NULL
            AND o.opening && tstzrange(g.from_at,g.until_at))) AS to_qualify
        FROM qerp_module_internal.dt_stops_in(t,o.point_id,lower(o.opening),upper(o.opening)) x WHERE o.opening && tstzrange(x.started_at,x.ended_at)) k
      GROUP BY 1,2,3),
    kept AS (SELECT * FROM public.downtime_shift_records r WHERE r.tenant_id=t AND r.day BETWEEN _from AND _to AND (_line IS NULL OR r.line_id=_line) AND (_shift IS NULL OR r.shift_id=_shift)),
    -- Un relevé reste dans la liste même si son quart a été désactivé ou déplacé depuis. Un quart approuvé montre ses chiffres figés.
    entries AS (SELECT coalesce(v.line_id,r.line_id) AS line_id,coalesce(v.day,r.day) AS day,coalesce(v.shift_id,r.shift_id) AS shift_id,coalesce(r.status,'OPEN') AS status,
        r.acknowledged_at IS NOT NULL AS acknowledged,CASE WHEN f.snapshot IS NULL THEN v.unknown ELSE (f.snapshot->'totals'->>'unknown')::integer END AS unknown,
        CASE WHEN f.snapshot IS NULL THEN v.stops ELSE jsonb_array_length(f.snapshot->'stops') END AS stops,
        CASE WHEN f.snapshot IS NULL THEN v.to_qualify ELSE (f.snapshot->>'to_qualify')::integer END AS to_qualify,v.open
      FROM live v FULL JOIN kept r ON r.line_id=v.line_id AND r.day=v.day AND r.shift_id=v.shift_id
      LEFT JOIN public.downtime_shift_revisions f ON f.tenant_id=t AND f.record_id=r.id AND f.revision=r.revision AND r.status='APPROVED'),
    named AS (SELECT e.*,l.code AS line_code,l.name AS line_name,s.code AS shift_code,s.name AS shift_name,s.start_time,
        (e.day+s.end_time+CASE WHEN s.end_time<=s.start_time THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE z.timezone<=_now AS ended
      FROM entries e JOIN public.downtime_lines l ON l.tenant_id=t AND l.id=e.line_id JOIN public.core_sites z ON z.tenant_id=t AND z.id=l.site_id JOIN public.downtime_shifts s ON s.tenant_id=t AND s.id=e.shift_id)
    SELECT jsonb_build_object('tenant_id',t,'limit',_limit,'offset',_offset,'total',(SELECT count(*) FROM named WHERE _status IS NULL OR status=_status),
      'counts',(SELECT jsonb_build_object('OPEN',count(*) FILTER (WHERE status='OPEN'),'SUBMITTED',count(*) FILTER (WHERE status='SUBMITTED'),'APPROVED',count(*) FILTER (WHERE status='APPROVED'),'RETURNED',count(*) FILTER (WHERE status='RETURNED')) FROM named),
      'shifts',(SELECT coalesce(jsonb_agg(to_jsonb(p)-'start_time' ORDER BY p.day DESC,p.start_time DESC,p.line_code),'[]')
        FROM (SELECT * FROM named WHERE _status IS NULL OR status=_status ORDER BY day DESC,start_time DESC,line_code LIMIT _limit OFFSET _offset) p)) INTO result;
    RETURN result;
  END IF;

  IF _line IS NULL OR _shift IS NULL OR _day IS NULL THEN RAISE EXCEPTION 'Ligne, jour et quart requis' USING ERRCODE='22023'; END IF;

  IF _action<>'detail' THEN
    IF public.has_permission(actor,CASE WHEN _action IN ('approve','return') THEN 'downtime.approve' WHEN _action='reopen' THEN 'downtime.reopen' ELSE 'downtime.declare' END) IS NOT TRUE THEN
      RAISE EXCEPTION '%',CASE WHEN _action IN ('approve','return') THEN 'Droit d''approbation des quarts requis' WHEN _action='reopen' THEN 'Droit de réouverture des quarts requis' ELSE 'Droit de déclaration Downtime requis' END USING ERRCODE='42501';
    END IF;
    _text := nullif(btrim(_data->>'reason'),''); _notes := nullif(btrim(_data->>'notes'),'');
    IF length(_text)>500 THEN RAISE EXCEPTION 'Motif trop long (500 caractères au plus)' USING ERRCODE='22023'; END IF;
    IF length(_notes)>2000 THEN RAISE EXCEPTION 'Consignes trop longues (2000 caractères au plus)' USING ERRCODE='22023'; END IF;
    IF _action IN ('return','reopen') AND _text IS NULL THEN RAISE EXCEPTION 'Motif requis' USING ERRCODE='22023'; END IF;

    IF _action IN ('save_notes','submit') THEN
      sheet := qerp_module_internal.dt_shift_sheet(t,_line,_day,_shift);
      IF sheet IS NULL THEN RAISE EXCEPTION 'Ce quart n''existe pas ce jour-là sur cette ligne' USING ERRCODE='22023'; END IF;
      IF (sheet->>'from_at')::timestamptz>now() THEN RAISE EXCEPTION 'Ce quart n''a pas commencé' USING ERRCODE='22023'; END IF;
      IF _action='submit' AND NOT (sheet->>'ended')::boolean THEN RAISE EXCEPTION 'Le quart n''est pas terminé : soumettez-le après %',replace(sheet->>'until','T',' ') USING ERRCODE='22023'; END IF;
      INSERT INTO public.downtime_shift_records(tenant_id,line_id,day,shift_id,updated_by) VALUES (t,_line,_day,_shift,actor) ON CONFLICT DO NOTHING;
    END IF;
    SELECT * INTO record FROM public.downtime_shift_records WHERE tenant_id=t AND line_id=_line AND day=_day AND shift_id=_shift FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ce quart n''a pas été soumis' USING ERRCODE='22023'; END IF;
    IF record.version<>_version THEN RAISE EXCEPTION 'Ce quart a été modifié : rechargez la page' USING ERRCODE='40001'; END IF;
    IF NOT record.status=ANY(CASE WHEN _action IN ('save_notes','submit') THEN ARRAY['OPEN','RETURNED'] WHEN _action='acknowledge' THEN ARRAY['SUBMITTED','APPROVED'] WHEN _action='reopen' THEN ARRAY['APPROVED'] ELSE ARRAY['SUBMITTED'] END) THEN
      RAISE EXCEPTION 'Action impossible : ce quart est %',CASE record.status WHEN 'OPEN' THEN 'en cours' WHEN 'SUBMITTED' THEN 'soumis' WHEN 'APPROVED' THEN 'approuvé' ELSE 'renvoyé' END USING ERRCODE='22023';
    END IF;

    IF _action IN ('save_notes','submit') THEN
      -- De nouvelles consignes n'ont pas encore été lues : l'accusé tombe avec les anciennes.
      IF _data ? 'notes' AND _notes IS DISTINCT FROM record.notes THEN
        UPDATE public.downtime_shift_records SET notes=_notes,acknowledged_by=NULL,acknowledged_at=NULL,ack_note=NULL WHERE tenant_id=t AND id=record.id;
      END IF;
      IF _action='submit' THEN UPDATE public.downtime_shift_records SET status='SUBMITTED',submitted_by=actor,submitted_at=now(),return_reason=NULL WHERE tenant_id=t AND id=record.id; END IF;
    ELSIF _action='acknowledge' THEN
      IF record.acknowledged_at IS NOT NULL THEN RAISE EXCEPTION 'Réception déjà accusée' USING ERRCODE='22023'; END IF;
      IF record.submitted_by=actor THEN RAISE EXCEPTION 'L''accusé revient à l''équipe suivante, pas à la personne qui a soumis' USING ERRCODE='22023'; END IF;
      UPDATE public.downtime_shift_records SET acknowledged_by=actor,acknowledged_at=now(),ack_note=_text WHERE tenant_id=t AND id=record.id;
    ELSIF _action='return' THEN
      UPDATE public.downtime_shift_records SET status='RETURNED',return_reason=_text WHERE tenant_id=t AND id=record.id;
    ELSIF _action='reopen' THEN
      DELETE FROM public.downtime_shift_frozen WHERE tenant_id=t AND record_id=record.id;
      UPDATE public.downtime_shift_records SET status='RETURNED',return_reason=_text,approved_by=NULL,approved_at=NULL WHERE tenant_id=t AND id=record.id;
    ELSE
      -- Les gestes sur les arrêts prennent ces mêmes verrous : le relevé lu ensuite est celui qui sera figé.
      PERFORM 1 FROM public.downtime_points p WHERE p.tenant_id=t AND p.id IN (SELECT a.point_id FROM qerp_module_internal.dt_point_lines(t,NULL) a WHERE a.line_id=_line AND _day BETWEEN a.valid_from AND a.valid_to)
        ORDER BY p.id FOR UPDATE;
      sheet := qerp_module_internal.dt_shift_sheet(t,_line,_day,_shift);
      blocker := (qerp_module_internal.dt_shift_blockers(t,record,sheet,actor))[1];
      IF blocker IS NOT NULL THEN
        RAISE EXCEPTION '%',CASE blocker WHEN 'no_shift' THEN 'Ce quart n''existe plus ce jour-là dans les données de base'
          WHEN 'no_proof' THEN format('%s minutes sans preuve de marche ou d''arrêt : complétez les constats avant d''approuver',sheet->'totals'->>'unknown')
          WHEN 'no_reason' THEN 'Des arrêts de ce quart n''ont pas de motif' WHEN 'no_ack' THEN 'L''équipe suivante n''a pas encore accusé réception'
          ELSE 'Une autre personne que celle qui a soumis doit approuver (Paramètres des arrêts)' END USING ERRCODE='22023';
      END IF;
      IF sheet->>'seen' IS DISTINCT FROM _data->>'seen' THEN RAISE EXCEPTION 'Ce quart a changé depuis son affichage : relisez-le avant d''approuver' USING ERRCODE='40001'; END IF;
      INSERT INTO public.downtime_shift_frozen(tenant_id,record_id,point_id,from_at,until_at,facts)
        SELECT t,record.id,e.key::uuid,(sheet->>'from_at')::timestamptz,(sheet->>'until_at')::timestamptz,e.value FROM jsonb_each(sheet->'facts') e;
      INSERT INTO public.downtime_shift_revisions(tenant_id,record_id,revision,approved_by,snapshot) VALUES (t,record.id,record.revision+1,actor,
        sheet||jsonb_build_object('notes',record.notes,'submitted_name',(SELECT full_name FROM public.profiles WHERE id=record.submitted_by),'approved_name',(SELECT full_name FROM public.profiles WHERE id=actor),
          'acknowledged_name',(SELECT full_name FROM public.profiles WHERE id=record.acknowledged_by)));
      UPDATE public.downtime_shift_records SET status='APPROVED',approved_by=actor,approved_at=now(),revision=revision+1 WHERE tenant_id=t AND id=record.id;
    END IF;
    UPDATE public.downtime_shift_records SET version=version+1,updated_by=actor,updated_at=now() WHERE tenant_id=t AND id=record.id RETURNING * INTO record;
    INSERT INTO public.downtime_shift_history(tenant_id,record_id,version,action,actor_id,reason,notes) VALUES (t,record.id,record.version,_action,actor,_text,CASE WHEN _action IN ('save_notes','submit') THEN record.notes END);
  END IF;

  SELECT * INTO record FROM public.downtime_shift_records WHERE tenant_id=t AND line_id=_line AND day=_day AND shift_id=_shift;
  SELECT z.timezone INTO tz FROM public.downtime_lines l JOIN public.core_sites z ON z.tenant_id=l.tenant_id AND z.id=l.site_id WHERE l.tenant_id=t AND l.id=_line;
  IF tz IS NULL OR NOT EXISTS (SELECT 1 FROM public.downtime_shifts s WHERE s.tenant_id=t AND s.id=_shift) THEN RAISE EXCEPTION 'Quart ou ligne inconnu' USING ERRCODE='22023'; END IF;
  -- Un quart approuvé se lit dans sa photographie ; une révision demandée aussi. Sinon le relevé du moment.
  IF _revision IS NOT NULL OR record.status='APPROVED' THEN
    SELECT f.snapshot INTO sheet FROM public.downtime_shift_revisions f WHERE f.tenant_id=t AND f.record_id=record.id AND f.revision=coalesce(_revision,record.revision);
    IF NOT FOUND THEN RAISE EXCEPTION 'Révision inconnue' USING ERRCODE='22023'; END IF;
  ELSE sheet := qerp_module_internal.dt_shift_sheet(t,_line,_day,_shift); END IF;

  result := jsonb_build_object('tenant_id',t,'line_id',_line,'day',_day,'shift_id',_shift,'record',qerp_module_internal.dt_shift_record_json(t,record.id,tz),
    'sheet',sheet-'facts'-'from_at'-'until_at','shown_revision',CASE WHEN _revision IS NOT NULL OR record.status='APPROVED' THEN coalesce(_revision,record.revision) END,
    'blockers',CASE WHEN record.status='SUBMITTED' THEN to_jsonb(qerp_module_internal.dt_shift_blockers(t,record,sheet,actor)) ELSE '[]' END,
    'same_submitter',coalesce(record.submitted_by=actor,false),
    'revisions',(SELECT coalesce(jsonb_agg(jsonb_build_object('revision',f.revision,'approved_name',p.full_name,'approved_at',qerp_module_internal.dt_local(f.approved_at,tz)) ORDER BY f.revision DESC),'[]')
      FROM public.downtime_shift_revisions f LEFT JOIN public.profiles p ON p.id=f.approved_by WHERE f.tenant_id=t AND f.record_id=record.id),
    'history',(SELECT coalesce(jsonb_agg(jsonb_build_object('version',h.version,'action',h.action,'actor',p.full_name,'at',qerp_module_internal.dt_local(h.occurred_at,tz),'reason',h.reason) ORDER BY h.version),'[]')
      FROM public.downtime_shift_history h LEFT JOIN public.profiles p ON p.id=h.actor_id WHERE h.tenant_id=t AND h.record_id=record.id));
  -- Avis et permis ouverts en ce moment sur les machines de la ligne : lus chez la Maintenance, avec les droits de l'appelant, jamais copiés.
  IF public.company_module_active('Maintenance') AND public.can_access_alert_module('Maintenance') THEN
    SELECT array_agg(p.equipment_id) INTO equipment FROM qerp_module_internal.dt_point_lines(t,NULL) a JOIN public.downtime_points p ON p.tenant_id=t AND p.id=a.point_id
      WHERE a.line_id=_line AND _day BETWEEN a.valid_from AND a.valid_to AND p.equipment_id IS NOT NULL;
    result := result||jsonb_build_object('maintenance',jsonb_build_object(
      'notices',(SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.number),'[]') FROM (SELECT o.number,o.title,o.status,q.code AS equipment_code FROM public.eam_notifications o
        JOIN public.inventory_equipment q ON q.tenant_id=t AND q.id=o.equipment_id WHERE o.tenant_id=t AND o.equipment_id=ANY(equipment) AND o.status IN ('new','qualified') ORDER BY o.reported_at DESC LIMIT 20) n),
      'permits',CASE WHEN qerp_module_internal.eam_permits_on(t) THEN (SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.number),'[]') FROM (SELECT o.number,o.status,w.number AS order_number,q.code AS equipment_code,
          qerp_module_internal.dt_local(o.valid_to,tz) AS valid_to FROM public.eam_permits o JOIN public.eam_work_orders w ON w.tenant_id=t AND w.id=o.work_order_id JOIN public.inventory_equipment q ON q.tenant_id=t AND q.id=w.equipment_id
        WHERE o.tenant_id=t AND w.equipment_id=ANY(equipment) AND o.status IN ('draft','issued') LIMIT 20) n) ELSE '[]' END));
  END IF;
  RETURN result;
END $shift$;

REVOKE ALL ON FUNCTION qerp_module_internal.dt_shift_facts(uuid,uuid,timestamptz,timestamptz),qerp_module_internal.dt_guard_approved(uuid,uuid,timestamptz,timestamptz),
  qerp_module_internal.dt_shift_sheet(uuid,uuid,date,uuid),qerp_module_internal.dt_shift_record_json(uuid,uuid,text),
  qerp_module_internal.dt_shift_blockers(uuid,public.downtime_shift_records,jsonb,uuid) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.downtime_shift(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.downtime_shift(text,jsonb) TO authenticated;
