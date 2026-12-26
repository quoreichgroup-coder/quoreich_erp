-- V501 : Maintenance. Relations logiques entre ordres de travail (lot WM-9, demande du propriétaire du 25/12/2026).
-- Deux types, ceux que l'ordonnancement SAP prend en compte entre ordres : fin-début et début-début, avec un décalage en jours.
-- Le grain est le jour, comme les dates des ordres : un fin-début sans décalage accepte que le suivant commence le jour où
-- le précédent finit. Une boucle est refusée. Une date qui ne respecte pas une relation reste possible : elle est signalée,
-- et le recalage des suivants se fait à la demande, avec un motif, jamais tout seul.

CREATE TABLE public.eam_order_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  predecessor_id uuid NOT NULL,
  successor_id uuid NOT NULL,
  kind text NOT NULL DEFAULT 'finish_start' CHECK (kind IN ('finish_start','start_start')),
  lag_days integer NOT NULL DEFAULT 0 CHECK (lag_days BETWEEN 0 AND 365),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,predecessor_id,successor_id),
  CHECK (predecessor_id<>successor_id),
  FOREIGN KEY (tenant_id,predecessor_id) REFERENCES public.eam_work_orders(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,successor_id) REFERENCES public.eam_work_orders(tenant_id,id) ON DELETE CASCADE
);
CREATE INDEX eam_order_links_successor ON public.eam_order_links(tenant_id,successor_id);

ALTER TABLE public.eam_order_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.eam_order_links FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.eam_order_links TO authenticated;
CREATE POLICY "Lecture société" ON public.eam_order_links FOR SELECT TO authenticated USING (tenant_id=public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.eam_order_links AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_insert ON public.eam_order_links AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_update ON public.eam_order_links AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Maintenance'))) WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_delete ON public.eam_order_links AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY eam_access_read ON public.eam_order_links AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.can_access_alert_module('Maintenance')));

-- Premier jour possible du suivant ; vide si le précédent n'est pas daté.
CREATE FUNCTION qerp_module_internal.eam_link_earliest(_kind text,_lag integer,_start date,_end date) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog,public AS $$
  SELECT CASE _kind WHEN 'start_start' THEN _start ELSE coalesce(_end,_start) END+_lag
$$;

CREATE FUNCTION qerp_module_internal.eam_read_order_links(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _id uuid;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NOT NULL THEN
    PERFORM 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ordre de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN jsonb_build_object('links',coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'lag_days',l.lag_days,
        'predecessor',jsonb_build_object('id',p.id,'number',p.number,'title',p.title,'status',p.status,'equipment_code',ep.code,
          'planned_start',p.planned_start,'planned_end',p.planned_end),
        'successor',jsonb_build_object('id',s.id,'number',s.number,'title',s.title,'status',s.status,'equipment_code',es.code,
          'planned_start',s.planned_start,'planned_end',s.planned_end),
        'earliest',e.earliest,
        -- Un suivant terminé ou annulé, ou un précédent annulé, n'est plus à recaler.
        'conflict',coalesce(p.status<>'cancelled' AND s.status IN ('draft','released','in_progress') AND s.planned_start<e.earliest,false),
        'waiting',s.status IN ('draft','released','in_progress') AND CASE l.kind WHEN 'start_start' THEN p.status IN ('draft','released')
          ELSE p.status IN ('draft','released','in_progress') END)
      ORDER BY p.number,s.number)
    FROM public.eam_order_links l
    JOIN public.eam_work_orders p ON p.tenant_id=l.tenant_id AND p.id=l.predecessor_id
    JOIN public.eam_work_orders s ON s.tenant_id=l.tenant_id AND s.id=l.successor_id
    JOIN public.inventory_equipment ep ON ep.tenant_id=p.tenant_id AND ep.id=p.equipment_id
    JOIN public.inventory_equipment es ON es.tenant_id=s.tenant_id AND es.id=s.equipment_id
    CROSS JOIN LATERAL (SELECT qerp_module_internal.eam_link_earliest(l.kind,l.lag_days,p.planned_start,p.planned_end) AS earliest) e
    WHERE l.tenant_id=_tenant AND CASE WHEN _id IS NOT NULL THEN _id IN (l.predecessor_id,l.successor_id)
      ELSE p.status<>'cancelled' AND s.status<>'cancelled' AND (p.status<>'technically_closed' OR s.status<>'technically_closed') END),'[]'));
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_order_link(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _p public.eam_work_orders%ROWTYPE; _s public.eam_work_orders%ROWTYPE; _kind text; _lag numeric; _id uuid; _what jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['predecessor_id','successor_id','kind','lag_days']);
  -- Une seule modification du réseau à la fois par société : deux relations posées ensemble pourraient fermer une boucle.
  PERFORM pg_advisory_xact_lock(hashtextextended('eam_order_links:'||_tenant::text,0));
  SELECT * INTO _p FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'predecessor_id',true) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre précédent introuvable dans la société active' USING ERRCODE='42501'; END IF;
  SELECT * INTO _s FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'successor_id',true) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre suivant introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF _p.id=_s.id THEN RAISE EXCEPTION 'Un ordre ne peut pas dépendre de lui-même' USING ERRCODE='QG050'; END IF;
  IF _p.status NOT IN ('draft','released','in_progress') OR _s.status NOT IN ('draft','released','in_progress') THEN
    RAISE EXCEPTION 'Une relation se pose entre deux ordres ouverts : % ou % est clôturé ou annulé',_p.number,_s.number USING ERRCODE='QG050';
  END IF;
  _kind:=coalesce(qerp_module_internal.eam_text(_data,'kind',20),'finish_start');
  IF _kind NOT IN ('finish_start','start_start') THEN RAISE EXCEPTION 'Type de relation inconnu' USING ERRCODE='22023'; END IF;
  _lag:=coalesce(qerp_module_internal.eam_number(_data,'lag_days'),0);
  IF _lag<>trunc(_lag) OR _lag NOT BETWEEN 0 AND 365 THEN
    RAISE EXCEPTION 'Décalage : un nombre entier de jours, de 0 à 365' USING ERRCODE='QG050';
  END IF;
  IF EXISTS (WITH RECURSIVE next(id) AS (
        SELECT _s.id UNION
        SELECT l.successor_id FROM public.eam_order_links l JOIN next n ON l.predecessor_id=n.id WHERE l.tenant_id=_tenant)
      SELECT 1 FROM next WHERE next.id=_p.id) THEN
    RAISE EXCEPTION 'Boucle refusée : % dépend déjà de %',_p.number,_s.number USING ERRCODE='QG050';
  END IF;
  INSERT INTO public.eam_order_links(tenant_id,predecessor_id,successor_id,kind,lag_days,created_by)
  VALUES (_tenant,_p.id,_s.id,_kind,_lag::integer,auth.uid())
  ON CONFLICT (tenant_id,predecessor_id,successor_id) DO UPDATE SET kind=excluded.kind,lag_days=excluded.lag_days
  RETURNING id INTO _id;
  _what:=jsonb_build_object('predecessor',_p.number,'successor',_s.number,'kind',_kind,'lag_days',_lag);
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_p.id,'save_order_link',_what);
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_s.id,'save_order_link',_what);
  RETURN jsonb_build_object('id',_id);
END $$;

CREATE FUNCTION qerp_module_internal.eam_delete_order_link(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _l public.eam_order_links%ROWTYPE; _what jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  DELETE FROM public.eam_order_links l WHERE l.tenant_id=_tenant AND l.id=qerp_module_internal.eam_uuid(_data,'id',true) RETURNING * INTO _l;
  IF NOT FOUND THEN RAISE EXCEPTION 'Relation introuvable dans la société active' USING ERRCODE='42501'; END IF;
  SELECT jsonb_build_object('predecessor',p.number,'successor',s.number,'kind',_l.kind,'lag_days',_l.lag_days) INTO _what
    FROM public.eam_work_orders p, public.eam_work_orders s
   WHERE p.tenant_id=_tenant AND p.id=_l.predecessor_id AND s.tenant_id=_tenant AND s.id=_l.successor_id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_l.predecessor_id,'delete_order_link',_what);
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_l.successor_id,'delete_order_link',_what);
  RETURN jsonb_build_object('id',_l.id);
END $$;

/*
 * Nouvelles dates des suivants d'un ordre, tous niveaux, pour que chaque relation soit respectée. Un ordre n'avance jamais,
 * garde sa durée, et ne bouge pas s'il a commencé. Un suivant sans date reçoit le premier jour possible.
 */
CREATE FUNCTION qerp_module_internal.eam_successor_moves(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _dates jsonb:='{}'; _changed boolean:=true; _turn integer:=0; _r record; _ps date; _pe date; _ss date; _se date; _min date;
BEGIN
  WHILE _changed LOOP
    _changed:=false; _turn:=_turn+1;
    IF _turn>1000 THEN RAISE EXCEPTION 'Enchaînement trop long à recaler' USING ERRCODE='QG050'; END IF;
    FOR _r IN WITH RECURSIVE chain(id) AS (
          SELECT _id UNION
          SELECT l.successor_id FROM public.eam_order_links l JOIN chain c ON l.predecessor_id=c.id WHERE l.tenant_id=_tenant)
        SELECT l.kind,l.lag_days,p.id AS pid,p.planned_start AS ps,p.planned_end AS pe,s.id AS sid,s.planned_start AS ss,s.planned_end AS se
          FROM chain c JOIN public.eam_order_links l ON l.tenant_id=_tenant AND l.predecessor_id=c.id
          JOIN public.eam_work_orders p ON p.tenant_id=_tenant AND p.id=l.predecessor_id AND p.status<>'cancelled'
          JOIN public.eam_work_orders s ON s.tenant_id=_tenant AND s.id=l.successor_id AND s.status IN ('draft','released')
         ORDER BY p.number,s.number LOOP
      _ps:=CASE WHEN _dates ? _r.pid::text THEN (_dates->_r.pid::text->>'start')::date ELSE _r.ps END;
      _pe:=CASE WHEN _dates ? _r.pid::text THEN (_dates->_r.pid::text->>'end')::date ELSE _r.pe END;
      _ss:=CASE WHEN _dates ? _r.sid::text THEN (_dates->_r.sid::text->>'start')::date ELSE _r.ss END;
      _se:=CASE WHEN _dates ? _r.sid::text THEN (_dates->_r.sid::text->>'end')::date ELSE _r.se END;
      _min:=qerp_module_internal.eam_link_earliest(_r.kind,_r.lag_days,_ps,_pe);
      IF _min IS NOT NULL AND (_ss IS NULL OR _ss<_min) THEN
        _dates:=_dates||jsonb_build_object(_r.sid::text,jsonb_build_object('start',_min,'end',CASE WHEN _se IS NOT NULL AND _ss IS NOT NULL THEN _min+(_se-_ss) END));
        _changed:=true;
      END IF;
    END LOOP;
  END LOOP;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'version',w.version,
      'old_start',w.planned_start,'old_end',w.planned_end,'new_start',d.value->>'start','new_end',d.value->>'end') ORDER BY d.value->>'start',w.number)
    FROM jsonb_each(_dates) d JOIN public.eam_work_orders w ON w.tenant_id=_tenant AND w.id=d.key::uuid),'[]');
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_successor_moves(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _id uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  SELECT w.id INTO _id FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('moves',qerp_module_internal.eam_successor_moves(_tenant,_id));
END $$;

/*
 * Applique le recalage montré à l'écran. `moves` porte les versions lues : si un ordre a bougé entre-temps, ou si le calcul
 * ne donne plus les mêmes dates, rien n'est écrit. Chaque ordre passe par la replanification habituelle (motif, journal, arrêt).
 */
CREATE FUNCTION qerp_module_internal.eam_realign_successors(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _moves jsonb; _m jsonb; _shift integer; _ops jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','moves','reason_id','comment']);
  PERFORM pg_advisory_xact_lock(hashtextextended('eam_order_links:'||_tenant::text,0));
  SELECT w.id INTO _id FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
  _moves:=qerp_module_internal.eam_successor_moves(_tenant,_id);
  IF jsonb_array_length(_moves)=0 THEN RAISE EXCEPTION 'Aucun ordre suivant à recaler' USING ERRCODE='QG050'; END IF;
  IF _moves IS DISTINCT FROM _data->'moves' THEN
    RAISE EXCEPTION 'Les ordres ont changé depuis le calcul. Relisez le recalage proposé.' USING ERRCODE='40001';
  END IF;
  FOR _m IN SELECT x FROM jsonb_array_elements(_moves) x LOOP
    _shift:=(_m->>'new_start')::date-(_m->>'old_start')::date;
    -- Les opérations déjà datées gardent leur place dans l'ordre.
    SELECT jsonb_agg(jsonb_build_object('id',o.id,'scheduled_on',o.scheduled_on+_shift)) INTO _ops
      FROM public.eam_work_order_operations o
     WHERE o.tenant_id=_tenant AND o.work_order_id=(_m->>'id')::uuid AND o.scheduled_on IS NOT NULL AND _shift IS NOT NULL;
    PERFORM qerp_module_internal.eam_schedule_order(_tenant,jsonb_strip_nulls(jsonb_build_object('id',_m->'id','expected_version',_m->'version',
      'planned_start',_m->'new_start','planned_end',_m->'new_end','reason_id',_data->'reason_id','comment',_data->'comment','operations',_ops)));
  END LOOP;
  RETURN jsonb_build_object('moved',jsonb_array_length(_moves));
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('read_order_links','eam_read_order_links',true),
  ('read_successor_moves','eam_read_successor_moves',true),
  ('save_order_link','eam_save_order_link',false),
  ('delete_order_link','eam_delete_order_link',false),
  ('realign_successors','eam_realign_successors',false);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
