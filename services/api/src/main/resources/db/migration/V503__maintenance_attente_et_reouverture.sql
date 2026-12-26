-- V503 — Maintenance : ordre « en attente de… », reprise, et réouverture d'un ordre clôturé techniquement.
--
-- Référence : audit WM-7 du 26/12/2026, parties B et D. SAP porte l'attente par un statut utilisateur, à côté du statut de
-- l'ordre ; annuler une clôture technique y rend l'ordre traitable sans rouvrir l'avis. QERP fait de même :
--
--   wait_order        : met l'ordre en attente (motif de la société, note, reprise prévue). Le statut ne change pas.
--   resume_order      : fin de l'attente, en un geste.
--   reopen_order      : l'ordre clôturé techniquement redevient « en cours », avec motif, tant que les coûts sont ouverts.
--   read_order_waits  : jours d'attente par motif sur une période.
-- Une attente n'empêche ni le temps ni les pièces ; elle bloque la clôture technique. Une seule attente à la fois.

ALTER TABLE public.eam_references DROP CONSTRAINT eam_references_kind_check;
ALTER TABLE public.eam_references ADD CONSTRAINT eam_references_kind_check
  CHECK (kind IN ('symptom','cause','rejection_reason','postponement_reason','damage','object_part','detection','waiting_reason'));

CREATE TABLE public.eam_order_waits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  work_order_id uuid NOT NULL,
  reason_id uuid NOT NULL,
  note text CHECK (note IS NULL OR (btrim(note)<>'' AND length(note)<=500)),
  expected_on date,
  started_at timestamptz NOT NULL DEFAULT now(),
  started_by uuid NOT NULL,
  started_by_name text NOT NULL,
  ended_at timestamptz,
  ended_by uuid,
  ended_by_name text,
  UNIQUE (tenant_id,id),
  CHECK (ended_at IS NULL OR ended_at>=started_at),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,reason_id) REFERENCES public.eam_references(tenant_id,id)
);
CREATE UNIQUE INDEX eam_order_waits_open ON public.eam_order_waits(tenant_id,work_order_id) WHERE ended_at IS NULL;
CREATE INDEX eam_order_waits_order ON public.eam_order_waits(tenant_id,work_order_id,started_at);
CREATE INDEX eam_order_waits_reason ON public.eam_order_waits(tenant_id,reason_id);

ALTER TABLE public.eam_order_waits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.eam_order_waits FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.eam_order_waits TO authenticated;
CREATE POLICY "Lecture société" ON public.eam_order_waits FOR SELECT TO authenticated USING (tenant_id=public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.eam_order_waits AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_insert ON public.eam_order_waits AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_update ON public.eam_order_waits AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Maintenance'))) WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_delete ON public.eam_order_waits AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY eam_access_read ON public.eam_order_waits AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.can_access_alert_module('Maintenance')));

-- L'attente ouverte d'un ordre, telle que la liste, la fiche et « Mes travaux » la montrent ; NULL sans attente.
CREATE FUNCTION qerp_module_internal.eam_open_wait(_tenant uuid,_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object('id',x.id,'reason_id',x.reason_id,'reason_code',f.code,'reason_label',f.label,'note',x.note,'expected_on',x.expected_on,
      'started_at',x.started_at,'started_by_name',x.started_by_name)
    FROM public.eam_order_waits x JOIN public.eam_references f ON f.tenant_id=x.tenant_id AND f.id=x.reason_id
   WHERE x.tenant_id=_tenant AND x.work_order_id=_order AND x.ended_at IS NULL
$$;

CREATE FUNCTION qerp_module_internal.eam_end_wait(_tenant uuid,_order uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  UPDATE public.eam_order_waits SET ended_at=greatest(now(),started_at),ended_by=auth.uid(),ended_by_name=qerp_module_internal.eam_actor_name()
   WHERE tenant_id=_tenant AND work_order_id=_order AND ended_at IS NULL;
  RETURN FOUND;
END $$;

-- Motifs de départ : créés à la première attente d'une société qui n'en a aucun, puis réglés par elle.
CREATE FUNCTION qerp_module_internal.eam_ensure_waiting_reasons(_tenant uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.eam_references r WHERE r.tenant_id=_tenant AND r.kind='waiting_reason') THEN RETURN; END IF;
  INSERT INTO public.eam_references(tenant_id,kind,code,label) VALUES
    (_tenant,'waiting_reason','PIECES','Pièces'),
    (_tenant,'waiting_reason','ARRET','Arrêt de l''équipement'),
    (_tenant,'waiting_reason','PRESTATAIRE','Prestataire'),
    (_tenant,'waiting_reason','PERSONNEL','Main-d''œuvre'),
    (_tenant,'waiting_reason','SECURITE','Sécurité')
  ON CONFLICT DO NOTHING;
END $$;

CREATE FUNCTION qerp_module_internal.eam_wait_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _r public.eam_references%ROWTYPE; _x public.eam_order_waits%ROWTYPE; _reason uuid; _code text;
  _note text; _expected date;
BEGIN
  -- Le planificateur attend une livraison ; le technicien constate sur place qu'il ne peut pas continuer.
  IF NOT qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.plan','maintenance.execute']) THEN
    RAISE EXCEPTION 'Droit requis : planifier ou exécuter la maintenance' USING ERRCODE='42501';
  END IF;
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','reason_id','standard_reason','note','expected_on']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft','released','in_progress']);
  _note:=qerp_module_internal.eam_text(_data,'note',500);
  _expected:=qerp_module_internal.eam_date(_data,'expected_on',NULL);
  IF _expected<CURRENT_DATE THEN RAISE EXCEPTION 'Reprise prévue : aujourd''hui ou plus tard' USING ERRCODE='QG050'; END IF;
  _reason:=qerp_module_internal.eam_uuid(_data,'reason_id');
  IF _reason IS NULL THEN
    _code:=qerp_module_internal.eam_choice(_data,'standard_reason',ARRAY['PIECES','ARRET','PRESTATAIRE','PERSONNEL','SECURITE'],NULL);
    PERFORM qerp_module_internal.eam_ensure_waiting_reasons(_tenant);
    SELECT r.id INTO _reason FROM public.eam_references r WHERE r.tenant_id=_tenant AND r.kind='waiting_reason' AND r.code=_code;
  END IF;
  _r:=qerp_module_internal.eam_reason(_tenant,_reason,'waiting_reason',_note);
  SELECT * INTO _x FROM public.eam_order_waits x WHERE x.tenant_id=_tenant AND x.work_order_id=_w.id AND x.ended_at IS NULL;
  IF _x.reason_id=_r.id THEN
    -- Même motif : on précise la note ou la date, la durée continue.
    UPDATE public.eam_order_waits SET note=_note,expected_on=_expected WHERE id=_x.id;
  ELSE
    -- Autre motif : l'attente précédente finit ici, pour que chaque motif garde ses jours.
    PERFORM qerp_module_internal.eam_end_wait(_tenant,_w.id);
    INSERT INTO public.eam_order_waits(tenant_id,work_order_id,reason_id,note,expected_on,started_by,started_by_name)
    VALUES (_tenant,_w.id,_r.id,_note,_expected,auth.uid(),qerp_module_internal.eam_actor_name());
  END IF;
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'wait',jsonb_build_object('reason',_r.label,'note',_note,'expected_on',_expected));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_resume_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE;
BEGIN
  IF NOT qerp_module_internal.eam_member_with(_tenant,auth.uid(),ARRAY['maintenance.plan','maintenance.execute']) THEN
    RAISE EXCEPTION 'Droit requis : planifier ou exécuter la maintenance' USING ERRCODE='42501';
  END IF;
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft','released','in_progress']);
  IF NOT qerp_module_internal.eam_end_wait(_tenant,_w.id) THEN
    RAISE EXCEPTION 'Ordre % : aucune attente en cours',_w.number USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'resume');
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- Vaut pour tous les chemins qui changent le statut, présents et à venir.
CREATE FUNCTION qerp_module_internal.eam_guard_order_wait() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _label text;
BEGIN
  IF NEW.status='technically_closed' THEN
    _label:=qerp_module_internal.eam_open_wait(NEW.tenant_id,NEW.id)->>'reason_label';
    IF _label IS NOT NULL THEN
      RAISE EXCEPTION 'Ordre % en attente (%) : reprenez les travaux avant la clôture technique',NEW.number,_label USING ERRCODE='QG050';
    END IF;
  ELSIF NEW.status='cancelled' THEN
    PERFORM qerp_module_internal.eam_end_wait(NEW.tenant_id,NEW.id);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_eam_guard_order_wait BEFORE UPDATE OF status ON public.eam_work_orders FOR EACH ROW
  WHEN (NEW.status IS DISTINCT FROM OLD.status) EXECUTE FUNCTION qerp_module_internal.eam_guard_order_wait();

CREATE FUNCTION qerp_module_internal.eam_reopen_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _reason text; _p public.eam_work_orders%ROWTYPE; _notice boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.close');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','reason','reopen_notification']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['technically_closed']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  IF _w.financially_closed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Ordre % clôturé financièrement : il ne se rouvre plus, créez un nouvel ordre',_w.number USING ERRCODE='QG050';
  END IF;
  -- Un ordre supérieur ne reste pas clos au-dessus d'un sous-ordre rouvert ; verrou commun aux rattachements.
  IF _w.parent_id IS NOT NULL THEN
    PERFORM qerp_module_internal.eam_order_tree_lock(_tenant);
    SELECT * INTO _p FROM public.eam_work_orders p WHERE p.tenant_id=_tenant AND p.id=_w.parent_id FOR SHARE;
    IF _p.status IN ('technically_closed','cancelled') THEN
      RAISE EXCEPTION 'Ordre % : rouvrez d''abord l''ordre supérieur %',_w.number,_p.number USING ERRCODE='QG050';
    END IF;
  END IF;
  -- Compte rendu, cause et état restent : ils se relisent et se corrigent à la prochaine clôture.
  UPDATE public.eam_work_orders SET status='in_progress',closed_at=NULL,closed_by=NULL,version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'reopen',jsonb_build_object('reason',_reason,'closed_at',_w.closed_at,
    'closed_by',_w.closed_by,'closing_notes',_w.closing_notes,'equipment_condition',_w.equipment_condition));
  _notice:=qerp_module_internal.eam_bool(_data,'reopen_notification',false);
  IF _notice THEN
    UPDATE public.eam_notifications SET status='converted',closed_at=NULL,closed_by=NULL,version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_w.notification_id AND status='closed';
    IF FOUND THEN
      PERFORM qerp_module_internal.eam_log(_tenant,'notification',_w.notification_id,'reopen',jsonb_build_object('work_order',_w.number,'reason',_reason));
    END IF;
  END IF;
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- Jours d'attente par motif, dans la période seulement : une attente commencée avant ou finie après y est coupée.
CREATE FUNCTION qerp_module_internal.eam_read_order_waits(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _p daterange; _from timestamptz; _to timestamptz;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.reports');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to']);
  _p:=qerp_module_internal.eam_period(_data);
  _from:=lower(_p)::timestamptz; _to:=least(upper(_p)::timestamptz,now());
  RETURN jsonb_build_object('from',lower(_p),'to',upper(_p)-1,'reasons',coalesce((
    SELECT jsonb_agg(jsonb_build_object('id',g.reason_id,'code',f.code,'label',f.label,'orders',g.orders,'waits',g.waits,'open',g.open,
        'days',round(g.days,1),'average_days',round(g.days/g.waits,1)) ORDER BY g.days DESC,f.code)
      FROM (SELECT x.reason_id,count(DISTINCT x.work_order_id) AS orders,count(*) AS waits,count(*) FILTER (WHERE x.ended_at IS NULL) AS open,
              sum((extract(epoch FROM greatest(least(coalesce(x.ended_at,_to),_to)-greatest(x.started_at,_from),interval '0'))/86400)::numeric) AS days
              FROM public.eam_order_waits x
             WHERE x.tenant_id=_tenant AND x.started_at<upper(_p)::timestamptz AND coalesce(x.ended_at,'infinity')>=_from
             GROUP BY 1) g JOIN public.eam_references f ON f.tenant_id=_tenant AND f.id=g.reason_id),'[]'));
END $$;

-- Liste des ordres : attente en cours, et filtre « en attente ».
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_orders(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _status text[]; _search text; _from date; _to date; _pfrom date; _pto date; _late boolean; _waiting boolean; _limit integer; _total integer; _rows jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['status','search','from','to','planned_from','planned_to','late','waiting','limit']);
  _status:=qerp_module_internal.eam_list_statuses(_data,ARRAY['draft','released','in_progress','technically_closed','cancelled']);
  _search:=nullif(btrim(qerp_module_internal.eam_text(_data,'search',100)),'');
  _from:=qerp_module_internal.eam_date(_data,'from',NULL); _to:=qerp_module_internal.eam_date(_data,'to',NULL);
  _pfrom:=qerp_module_internal.eam_date(_data,'planned_from',NULL); _pto:=qerp_module_internal.eam_date(_data,'planned_to',NULL);
  _late:=qerp_module_internal.eam_bool(_data,'late',false); _waiting:=qerp_module_internal.eam_bool(_data,'waiting',false);
  _limit:=qerp_module_internal.eam_list_limit(_data);
  WITH f AS (
    SELECT w.id,w.created_at FROM public.eam_work_orders w
      JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
     WHERE w.tenant_id=_tenant AND (_status IS NULL OR w.status=ANY(_status))
       AND (_from IS NULL OR w.created_at::date>=_from) AND (_to IS NULL OR w.created_at::date<=_to)
       AND ((_pfrom IS NULL AND _pto IS NULL) OR (w.planned_start IS NOT NULL
            AND (_pto IS NULL OR w.planned_start<=_pto) AND (_pfrom IS NULL OR coalesce(w.planned_end,w.planned_start)>=_pfrom)))
       AND (NOT _late OR (w.status IN ('draft','released','in_progress') AND coalesce(w.planned_end,w.planned_start)<CURRENT_DATE))
       AND (NOT _waiting OR EXISTS (SELECT 1 FROM public.eam_order_waits x WHERE x.tenant_id=_tenant AND x.work_order_id=w.id AND x.ended_at IS NULL))
       AND (_search IS NULL OR w.number ILIKE '%'||_search||'%' OR w.title ILIKE '%'||_search||'%'
            OR e.code ILIKE '%'||_search||'%' OR e.name ILIKE '%'||_search||'%')),
  page AS (SELECT f.id FROM f ORDER BY f.created_at DESC,f.id LIMIT _limit),
  c AS (SELECT c.work_order_id,sum(c.hours) AS h FROM public.eam_confirmations c JOIN page p ON p.id=c.work_order_id
         WHERE c.tenant_id=_tenant GROUP BY 1),
  o AS (SELECT o.work_order_id,sum(o.planned_hours) AS h FROM public.eam_work_order_operations o JOIN page p ON p.id=o.work_order_id
         WHERE o.tenant_id=_tenant GROUP BY 1),
  m AS (SELECT m.work_order_id,sum(m.issued_value-m.returned_value) AS v,count(*) AS n FROM public.eam_work_order_materials m JOIN page p ON p.id=m.work_order_id
         WHERE m.tenant_id=_tenant GROUP BY 1)
  SELECT (SELECT count(*) FROM f),
    coalesce((SELECT jsonb_agg(to_jsonb(w)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,
        'notification_number',n.number,
        'parent_number',(SELECT x.number FROM public.eam_work_orders x WHERE x.tenant_id=w.tenant_id AND x.id=w.parent_id),
        'children',(SELECT count(*) FROM public.eam_work_orders x WHERE x.tenant_id=w.tenant_id AND x.parent_id=w.id),
        'actual_hours',coalesce(c.h,0),'planned_hours',coalesce(o.h,0),'parts_value',coalesce(m.v,0),
        'late',w.status IN ('draft','released','in_progress') AND coalesce(w.planned_end,w.planned_start)<CURRENT_DATE,
        'waiting',qerp_module_internal.eam_open_wait(_tenant,w.id),
        'planned_cost',CASE WHEN k.total=0 AND o.h IS NULL AND m.n IS NULL THEN NULL ELSE k.total END,
        'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'seq',p.seq,'description',p.description,
            'planned_hours',p.planned_hours,'crew_size',p.crew_size,'work_center_code',wc.code,
            'actual_hours',coalesce((SELECT sum(t.hours) FROM public.eam_confirmations t
               WHERE t.tenant_id=p.tenant_id AND t.work_order_id=p.work_order_id AND t.operation_id=p.id),0),
            -- Terminée : une confirmation finale la vise (ou vise tout l'ordre) et n'a pas été contre-passée.
            'done',EXISTS (SELECT 1 FROM public.eam_confirmations t
               WHERE t.tenant_id=p.tenant_id AND t.work_order_id=p.work_order_id AND t.is_final
                 AND (t.operation_id=p.id OR t.operation_id IS NULL)
                 AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=t.tenant_id AND r.reversal_of=t.id)))
            ORDER BY p.seq)
          FROM public.eam_work_order_operations p
          LEFT JOIN public.eam_work_centers wc ON wc.tenant_id=p.tenant_id AND wc.id=p.work_center_id
          WHERE p.tenant_id=w.tenant_id AND p.work_order_id=w.id),'[]'))
      ORDER BY w.created_at DESC,w.id)
    FROM page p JOIN public.eam_work_orders w ON w.tenant_id=_tenant AND w.id=p.id
    JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
    LEFT JOIN public.eam_notifications n ON n.tenant_id=w.tenant_id AND n.id=w.notification_id
    LEFT JOIN c ON c.work_order_id=w.id LEFT JOIN o ON o.work_order_id=w.id LEFT JOIN m ON m.work_order_id=w.id
    CROSS JOIN LATERAL (SELECT (coalesce(w.financial_costs,qerp_module_internal.eam_costs_with_totals(
        qerp_module_internal.eam_order_costs(_tenant,w.id)))->>'planned_total')::numeric AS total) k),'[]')
    INTO _total,_rows;
  RETURN jsonb_build_object('orders',_rows,'total',_total,'limit',_limit);
END $function$;

-- Fiche de l'ordre : attente en cours.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_order_extra(_tenant uuid, _id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT jsonb_build_object(
    'planned_end',w.planned_end,'requires_shutdown',w.requires_shutdown,'shutdown_id',w.shutdown_id,'shutdown_code',s.code,
    'scheduled_operations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'scheduled_on',o.scheduled_on) ORDER BY o.seq)
      FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),'[]'),
    'reschedules',coalesce((SELECT jsonb_agg(to_jsonb(r)-'tenant_id'||jsonb_build_object('reason_label',f.label) ORDER BY r.created_at)
      FROM public.eam_order_reschedules r LEFT JOIN public.eam_references f ON f.tenant_id=r.tenant_id AND f.id=r.reason_id
      WHERE r.tenant_id=w.tenant_id AND r.work_order_id=w.id),'[]'),
    'waiting',qerp_module_internal.eam_open_wait(w.tenant_id,w.id),
    'services',coalesce((SELECT jsonb_agg(to_jsonb(v)-'tenant_id'||jsonb_build_object('supplier_name',p.name) ORDER BY v.description)
      FROM public.eam_work_order_services v LEFT JOIN public.suppliers p ON p.tenant_id=v.tenant_id AND p.id=v.supplier_id
      WHERE v.tenant_id=w.tenant_id AND v.work_order_id=w.id),'[]'),
    'requisitions',coalesce((SELECT jsonb_agg(DISTINCT jsonb_build_object('id',r.id,'pr_number',r.pr_number,'status',r.status))
      FROM public.eam_order_requisitions x JOIN public.purchase_requisitions r ON r.id=x.requisition_id
      WHERE x.tenant_id=w.tenant_id AND x.work_order_id=w.id),'[]'),
    'availability',qerp_module_internal.eam_availability(w.tenant_id,w.id),
    'costs',CASE WHEN public.has_permission(auth.uid(),'maintenance.reports') IS TRUE
      THEN coalesce(w.financial_costs,qerp_module_internal.eam_costs_with_totals(qerp_module_internal.eam_order_costs(w.tenant_id,w.id))) END,
    'analytic_code',v.code,'analytic_name',v.name,
    'labour_entry_piece',(SELECT j.piece_number FROM public.journal_entries j WHERE j.id=w.labour_entry_id))
  FROM public.eam_work_orders w LEFT JOIN public.eam_shutdowns s ON s.tenant_id=w.tenant_id AND s.id=w.shutdown_id
  LEFT JOIN public.analytic_values v ON v.id=w.analytic_value_id
  WHERE w.tenant_id=_tenant AND w.id=_id
$function$;

-- Mes travaux : le technicien voit qu'un ordre attend, sans l'ouvrir.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_my_work(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
  RETURN jsonb_build_object('items',coalesce((SELECT jsonb_agg(x.item ORDER BY x.day NULLS LAST,x.priority,x.number,x.seq) FROM (
    SELECT coalesce(o.scheduled_on,w.planned_start::date) AS day,w.priority,w.number,o.seq,jsonb_build_object(
      'order_id',w.id,'order_number',w.number,'order_version',w.version,'order_status',w.status,'order_type',w.order_type,
      'priority',w.priority,'title',w.title,'requires_shutdown',w.requires_shutdown,
      'equipment_code',e.code,'equipment_name',e.name,
      'operation_id',o.id,'seq',o.seq,'description',o.description,'instructions',o.instructions,
      'planned_hours',o.planned_hours,'started_at',o.started_at,'equipment_id',w.equipment_id,
      'work_center_code',(SELECT c.code FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=o.work_center_id),
      'notification_number',(SELECT n.number FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=w.notification_id),
      'breakdown_open',coalesce((SELECT n.breakdown AND n.breakdown_end IS NULL FROM public.eam_notifications n
         WHERE n.tenant_id=_tenant AND n.id=w.notification_id),false),
      'waiting',qerp_module_internal.eam_open_wait(_tenant,w.id),
      'pending_checks',qerp_module_internal.eam_missing_checks(_tenant,w.id,o.id),
      'parts_to_issue',(SELECT count(*) FROM public.eam_work_order_materials m WHERE m.tenant_id=_tenant AND m.work_order_id=w.id
         AND m.planned_quantity-m.issued_quantity+m.returned_quantity>0),
      'open_operations',cardinality(qerp_module_internal.eam_unfinished_operations(_tenant,w.id)),'scheduled_on',coalesce(o.scheduled_on,w.planned_start::date),
      'availability',qerp_module_internal.eam_user_day(_tenant,auth.uid(),coalesce(o.scheduled_on,w.planned_start::date))->>'state',
      'my_hours',(SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c
         WHERE c.tenant_id=_tenant AND c.operation_id=o.id AND c.technician_id=auth.uid()),
      'actual_hours',(SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.operation_id=o.id)) AS item
    FROM public.eam_work_order_operations o
    JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
    LEFT JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
   WHERE o.tenant_id=_tenant AND o.assigned_to=auth.uid() AND w.status IN ('released','in_progress')
     AND o.seq=ANY(qerp_module_internal.eam_unfinished_operations(_tenant,w.id))) x),'[]'::jsonb));
END $function$;

-- Appel préventif : suit aussi un ordre rouvert.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_call_follow_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _point uuid; _done date;
BEGIN
  IF NEW.status='technically_closed' AND OLD.status<>'technically_closed' THEN
    SELECT p.point_id INTO _point FROM public.eam_maintenance_plans p WHERE p.tenant_id=NEW.tenant_id AND p.id=NEW.plan_id;
    -- Réalisé = date des derniers travaux confirmés (hors contre-passations), pas le jour où l'ordre est clôturé.
    SELECT max(c.work_date) INTO _done FROM public.eam_confirmations c WHERE c.tenant_id=NEW.tenant_id AND c.work_order_id=NEW.id
      AND c.reversal_of IS NULL AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=c.tenant_id AND r.reversal_of=c.id);
    _done:=coalesce(_done,NEW.closed_at::date);
    -- Compteur connu ce jour-là ; un relevé postérieur aux travaux n'est jamais repris (vide si aucun relevé antérieur).
    UPDATE public.eam_plan_calls SET status='completed',completed_on=_done,
      completed_counter=(SELECT l.total_value FROM public.eam_measurements l WHERE l.tenant_id=NEW.tenant_id AND l.point_id=_point
        AND l.cancelled_at IS NULL AND l.reading_at::date<=_done ORDER BY l.reading_at DESC,l.created_at DESC LIMIT 1)
     -- Après une réouverture, l'appel déjà « réalisé » prend la date des derniers travaux ; les appels suivants ne changent pas.
     WHERE tenant_id=NEW.tenant_id AND work_order_id=NEW.id AND status IN ('called','completed');
  ELSIF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN
    UPDATE public.eam_plan_calls SET status='skipped',skip_reason=coalesce(NEW.cancel_reason,'Ordre annulé'),completed_on=NEW.cancelled_at::date,completed_counter=NULL
     WHERE tenant_id=NEW.tenant_id AND work_order_id=NEW.id AND status IN ('called','completed');
  END IF;
  RETURN NEW;
END $function$;

-- Motifs d'attente réglés par la société.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_reference(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _id uuid; _row public.eam_references%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','kind','code','label','active','comment_required']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NULL THEN
    INSERT INTO public.eam_references(tenant_id,kind,code,label,active,comment_required)
    VALUES (_tenant,qerp_module_internal.eam_choice(_data,'kind',
              ARRAY['symptom','cause','rejection_reason','postponement_reason','damage','object_part','detection','waiting_reason'],NULL),
            qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'label',200,true),
            qerp_module_internal.eam_bool(_data,'active',true),qerp_module_internal.eam_bool(_data,'comment_required',false))
    RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_references r WHERE r.tenant_id=_tenant AND r.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Référence introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF (_data ? 'kind' AND qerp_module_internal.eam_text(_data,'kind',40)<>_row.kind)
       OR (_data ? 'code' AND upper(qerp_module_internal.eam_text(_data,'code',30,true))<>upper(_row.code)) THEN
      RAISE EXCEPTION 'Le type et le code d''une référence ne changent pas : désactivez-la et créez-en une autre' USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_references SET label=qerp_module_internal.eam_text(_data,'label',200,true),
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),
      comment_required=qerp_module_internal.eam_bool(_data,'comment_required',_row.comment_required),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'reference',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('kind',_row.kind,'code',_row.code,'label',_row.label,'active',_row.active,'comment_required',_row.comment_required));
  RETURN jsonb_build_object('reference',to_jsonb(_row)-'tenant_id');
END $function$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('wait_order','eam_wait_order',false),('resume_order','eam_resume_order',false),('reopen_order','eam_reopen_order',false),
  ('read_order_waits','eam_read_order_waits',true);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
