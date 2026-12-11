-- V268 : Maintenance (EAM) — planification, arrêts, approvisionnement (FC-07, FC-08, FC-11).
-- Calendriers et capacité des postes, carnet et ordonnancement des ordres, conflits calculés (jamais masqués),
-- report motivé (motif catalogué, commentaire selon le motif), référence de planning figée, fenêtres d'arrêt et
-- regroupement, réservations de pièces visibles du Stock, disponibilité, demandes d'achat sans doublon, prestations.

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. Motifs catalogués : report, et (pour V269) dommage et partie d'objet. Commentaire exigé selon le motif.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.eam_references DROP CONSTRAINT eam_references_kind_check;
ALTER TABLE public.eam_references ADD CONSTRAINT eam_references_kind_check
  CHECK (kind IN ('symptom','cause','rejection_reason','postponement_reason','damage','object_part'));
ALTER TABLE public.eam_references ADD COLUMN comment_required boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_reference(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_references%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','kind','code','label','active','comment_required']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NULL THEN
    INSERT INTO public.eam_references(tenant_id,kind,code,label,active,comment_required)
    VALUES (_tenant,qerp_module_internal.eam_choice(_data,'kind',
              ARRAY['symptom','cause','rejection_reason','postponement_reason','damage','object_part'],NULL),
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
END $$;

-- Motif actif du type voulu ; le commentaire devient obligatoire si le motif l'exige.
CREATE FUNCTION qerp_module_internal.eam_reason(_tenant uuid,_id uuid,_kind text,_comment text) RETURNS public.eam_references
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _r public.eam_references%ROWTYPE;
BEGIN
  SELECT * INTO _r FROM public.eam_references r WHERE r.tenant_id=_tenant AND r.id=_id AND r.kind=_kind AND r.active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Motif inconnu ou inactif dans la société' USING ERRCODE='QG050'; END IF;
  IF _r.comment_required AND nullif(btrim(coalesce(_comment,'')),'') IS NULL THEN
    RAISE EXCEPTION 'Le motif « % » exige un commentaire',_r.label USING ERRCODE='QG050';
  END IF;
  RETURN _r;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2. Calendriers et capacité.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.eam_calendars (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=200),
  working_days smallint[] NOT NULL CHECK (working_days <@ ARRAY[1,2,3,4,5,6,7]::smallint[] AND cardinality(working_days) BETWEEN 1 AND 7),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id)
);
CREATE UNIQUE INDEX eam_calendars_code ON public.eam_calendars(tenant_id,upper(code));

-- Exception datée : heures du jour (0 = jour chômé) remplaçant la règle hebdomadaire.
CREATE TABLE public.eam_calendar_days (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  calendar_id uuid NOT NULL,
  day date NOT NULL,
  hours numeric NOT NULL CHECK (hours BETWEEN 0 AND 24),
  label text CHECK (label IS NULL OR length(label)<=200),
  UNIQUE (tenant_id,calendar_id,day),
  FOREIGN KEY (tenant_id,calendar_id) REFERENCES public.eam_calendars(tenant_id,id) ON DELETE CASCADE
);

ALTER TABLE public.eam_work_centers ADD COLUMN calendar_id uuid,
  ADD FOREIGN KEY (tenant_id,calendar_id) REFERENCES public.eam_calendars(tenant_id,id);

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3. Arrêts, ordonnancement, reports, référence figée, prestations, demandes d'achat.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.eam_shutdowns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=200),
  functional_location_id uuid,
  start_date date NOT NULL,
  end_date date NOT NULL,
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_progress','completed','cancelled')),
  notes text CHECK (notes IS NULL OR length(notes)<=2000),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,functional_location_id) REFERENCES public.eam_functional_locations(tenant_id,id),
  CHECK (end_date>=start_date)
);
CREATE UNIQUE INDEX eam_shutdowns_code ON public.eam_shutdowns(tenant_id,upper(code));

ALTER TABLE public.eam_work_orders
  ADD COLUMN planned_end date,
  ADD COLUMN requires_shutdown boolean NOT NULL DEFAULT false,
  ADD COLUMN shutdown_id uuid,
  ADD FOREIGN KEY (tenant_id,shutdown_id) REFERENCES public.eam_shutdowns(tenant_id,id),
  ADD CONSTRAINT eam_work_orders_planned_window CHECK (planned_end IS NULL OR planned_start IS NOT NULL AND planned_end>=planned_start);
ALTER TABLE public.eam_work_order_operations ADD COLUMN scheduled_on date;

CREATE TABLE public.eam_order_reschedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  work_order_id uuid NOT NULL,
  old_start date,
  old_end date,
  new_start date,
  new_end date,
  reason_id uuid,
  comment text CHECK (comment IS NULL OR length(comment)<=1000),
  created_by uuid NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id),
  FOREIGN KEY (tenant_id,reason_id) REFERENCES public.eam_references(tenant_id,id)
);
CREATE INDEX eam_order_reschedules_order ON public.eam_order_reschedules(tenant_id,work_order_id,created_at);

-- Référence de planning : photographie figée (aucune écriture après création), comparée au planning courant.
CREATE TABLE public.eam_baselines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=200),
  period_from date NOT NULL,
  period_to date NOT NULL,
  created_by uuid NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  CHECK (period_to>=period_from AND period_to-period_from<=366)
);
CREATE TABLE public.eam_baseline_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  baseline_id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  number text NOT NULL,
  status text NOT NULL,
  planned_start date,
  planned_end date,
  planned_hours numeric NOT NULL,
  UNIQUE (tenant_id,baseline_id,work_order_id),
  FOREIGN KEY (tenant_id,baseline_id) REFERENCES public.eam_baselines(tenant_id,id),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id)
);

CREATE TABLE public.eam_work_order_services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  work_order_id uuid NOT NULL,
  description text NOT NULL CHECK (btrim(description)<>'' AND length(description)<=500),
  supplier_id uuid,
  quantity numeric NOT NULL DEFAULT 1 CHECK (quantity>0),
  estimated_unit_cost numeric NOT NULL DEFAULT 0 CHECK (estimated_unit_cost>=0),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (supplier_id) REFERENCES public.suppliers(id)
);

-- Lien ordre → demande d'achat, par pièce ou prestation : la quantité déjà demandée n'est jamais redemandée.
CREATE TABLE public.eam_order_requisitions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  work_order_id uuid NOT NULL,
  material_id uuid,
  service_id uuid,
  requisition_id uuid NOT NULL,
  requisition_line_id uuid NOT NULL,
  quantity numeric NOT NULL CHECK (quantity>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id),
  FOREIGN KEY (tenant_id,material_id) REFERENCES public.eam_work_order_materials(tenant_id,id),
  FOREIGN KEY (tenant_id,service_id) REFERENCES public.eam_work_order_services(tenant_id,id),
  FOREIGN KEY (requisition_id) REFERENCES public.purchase_requisitions(id),
  -- Société de la demande vérifiée par le déclencheur d'isolation (install_tenant_isolation_triggers).
  CHECK (num_nonnulls(material_id,service_id)=1)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['eam_calendars','eam_calendar_days','eam_shutdowns','eam_order_reschedules','eam_baselines','eam_baseline_items',
    'eam_work_order_services','eam_order_requisitions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()))', t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Maintenance''))) WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))', t);
  END LOOP;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 4. Réservations : les pièces à sortir des ordres libérés ou en cours réservent le stock du dépôt, comme les
--    commandes clients. Même signature : la projection par dépôt les voit sans être recréée.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.stock_planning_reservations()
 RETURNS TABLE(tenant_id uuid, item_id uuid, warehouse_id uuid, remaining numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$ /* company_module_guard : contrôle du module dans le corps */
  SELECT x.tenant_id,x.item_id,x.warehouse_id,sum(x.remaining) FROM (
    SELECT h.tenant_id,l.item_id,l.warehouse_id,greatest(l.quantity-coalesce(l.quantity_delivered,0),0) AS remaining
    FROM public.so_lines l JOIN public.sales_orders h ON h.id=l.so_id
    WHERE h.status IN ('confirmed','partially_delivered') AND l.item_id IS NOT NULL
      AND (
        (auth.uid() IS NULL AND session_user=current_user)
        OR (h.tenant_id=(SELECT public.get_user_tenant_id(auth.uid()))
          AND (SELECT public.company_module_active('Inventory')) AND (SELECT public.company_module_active('Sales'))
          AND ((SELECT public.can_access_alert_module('Inventory')) OR (SELECT public.can_access_alert_module('Procurement'))))
      )
    UNION ALL
    SELECT w.tenant_id,m.item_id,m.warehouse_id,greatest(m.planned_quantity-m.issued_quantity+m.returned_quantity,0)
    FROM public.eam_work_order_materials m JOIN public.eam_work_orders w ON w.tenant_id=m.tenant_id AND w.id=m.work_order_id
    WHERE w.status IN ('released','in_progress')
      AND (
        (auth.uid() IS NULL AND session_user=current_user)
        OR (w.tenant_id=(SELECT public.get_user_tenant_id(auth.uid()))
          AND (SELECT public.company_module_active('Inventory')) AND (SELECT public.company_module_active('Maintenance'))
          AND ((SELECT public.can_access_alert_module('Inventory')) OR (SELECT public.can_access_alert_module('Procurement'))
            OR public.has_permission(auth.uid(),'maintenance.plan')))
      )
  ) x
  GROUP BY x.tenant_id,x.item_id,x.warehouse_id
$function$;

-- Disponibilité de chaque pièce de l'ordre dans son dépôt : physique − réservé par les autres (ventes et autres
-- ordres) − déjà demandé ; le reste à couvrir est le besoin résiduel. Aucune quantité n'est inventée.
CREATE FUNCTION qerp_module_internal.eam_availability(_tenant uuid,_order uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  WITH need AS (
    SELECT m.*,i.code AS item_code,i.name AS item_name,h.name AS warehouse_name,
      greatest(m.planned_quantity-m.issued_quantity+m.returned_quantity,0) AS to_issue,
      coalesce((SELECT sum(l.quantity_on_hand) FROM public.item_locations l WHERE l.tenant_id=m.tenant_id AND l.item_id=m.item_id
        AND l.warehouse_id=m.warehouse_id),0) AS on_hand,
      coalesce((SELECT sum(x.quantity) FROM public.eam_order_requisitions x JOIN public.purchase_requisitions r ON r.id=x.requisition_id
        WHERE x.tenant_id=m.tenant_id AND x.material_id=m.id AND r.status NOT IN ('rejected','cancelled')),0) AS requested
    FROM public.eam_work_order_materials m
    JOIN public.items i ON i.tenant_id=m.tenant_id AND i.id=m.item_id
    JOIN public.warehouses h ON h.tenant_id=m.tenant_id AND h.id=m.warehouse_id
    WHERE m.tenant_id=_tenant AND m.work_order_id=_order
  ), others AS (
    SELECT n.id,
      coalesce((SELECT sum(greatest(l.quantity-coalesce(l.quantity_delivered,0),0)) FROM public.so_lines l JOIN public.sales_orders s ON s.id=l.so_id
        WHERE s.tenant_id=n.tenant_id AND s.status IN ('confirmed','partially_delivered') AND l.item_id=n.item_id AND l.warehouse_id=n.warehouse_id),0)
      +coalesce((SELECT sum(greatest(o.planned_quantity-o.issued_quantity+o.returned_quantity,0)) FROM public.eam_work_order_materials o
        JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
        WHERE o.tenant_id=n.tenant_id AND o.item_id=n.item_id AND o.warehouse_id=n.warehouse_id AND o.id<>n.id
          AND w.status IN ('released','in_progress')),0) AS reserved_by_others
    FROM need n
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('material_id',n.id,'item_id',n.item_id,'item_code',n.item_code,'item_name',n.item_name,
      'warehouse_id',n.warehouse_id,'warehouse_name',n.warehouse_name,'planned',n.planned_quantity,'to_issue',n.to_issue,
      'on_hand',n.on_hand,'reserved_by_others',o.reserved_by_others,
      'available',greatest(n.on_hand-o.reserved_by_others,0),
      'shortage',greatest(n.to_issue-greatest(n.on_hand-o.reserved_by_others,0),0),
      'requested',n.requested,
      'residual',greatest(n.to_issue-greatest(n.on_hand-o.reserved_by_others,0)-n.requested,0)) ORDER BY n.item_code),'[]')
  FROM need n JOIN others o ON o.id=n.id
$$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 5. Calendriers, postes, arrêts (écritures).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_save_calendar(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_calendars%ROWTYPE; _days smallint[]; _d jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','working_days','active','exceptions']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _data ? 'working_days' THEN
    IF jsonb_typeof(_data->'working_days')<>'array' THEN RAISE EXCEPTION 'Jours ouvrés : liste de 1 (lundi) à 7 (dimanche)' USING ERRCODE='22023'; END IF;
    SELECT array_agg(DISTINCT (x)::smallint ORDER BY (x)::smallint) INTO _days FROM jsonb_array_elements_text(_data->'working_days') x;
    IF _days IS NULL OR NOT _days <@ ARRAY[1,2,3,4,5,6,7]::smallint[] THEN
      RAISE EXCEPTION 'Jours ouvrés : au moins un jour entre 1 (lundi) et 7 (dimanche)' USING ERRCODE='QG050';
    END IF;
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.eam_calendars(tenant_id,code,name,working_days,active)
    VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),
      coalesce(_days,ARRAY[1,2,3,4,5]::smallint[]),qerp_module_internal.eam_bool(_data,'active',true)) RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_calendars c WHERE c.tenant_id=_tenant AND c.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Calendrier introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF _data ? 'code' AND upper(_data->>'code')<>upper(_row.code) THEN RAISE EXCEPTION 'Le code d''un calendrier ne change pas' USING ERRCODE='QG050'; END IF;
    UPDATE public.eam_calendars SET name=coalesce(qerp_module_internal.eam_text(_data,'name',200),name),working_days=coalesce(_days,working_days),
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now() WHERE id=_id RETURNING * INTO _row;
  END IF;
  IF _data ? 'exceptions' THEN
    IF jsonb_typeof(_data->'exceptions')<>'array' OR jsonb_array_length(_data->'exceptions')>400 THEN
      RAISE EXCEPTION 'Quatre cents exceptions au plus' USING ERRCODE='22023';
    END IF;
    DELETE FROM public.eam_calendar_days WHERE tenant_id=_tenant AND calendar_id=_row.id;
    FOR _d IN SELECT x FROM jsonb_array_elements(_data->'exceptions') x LOOP
      PERFORM qerp_module_internal.eam_only(_d,ARRAY['day','hours','label']);
      BEGIN
        INSERT INTO public.eam_calendar_days(tenant_id,calendar_id,day,hours,label)
        VALUES (_tenant,_row.id,qerp_module_internal.eam_date(_d,'day',NULL),coalesce(qerp_module_internal.eam_number(_d,'hours'),0),
          qerp_module_internal.eam_text(_d,'label',200));
      EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Jour % cité deux fois',_d->>'day' USING ERRCODE='QG050';
                WHEN check_violation THEN RAISE EXCEPTION 'Heures du jour % entre 0 et 24',_d->>'day' USING ERRCODE='QG050';
                WHEN not_null_violation THEN RAISE EXCEPTION 'Date d''exception requise' USING ERRCODE='22023';
      END;
    END LOOP;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'calendar',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'working_days',_row.working_days));
  RETURN jsonb_build_object('calendar',to_jsonb(_row)-'tenant_id'||jsonb_build_object('exceptions',
    coalesce((SELECT jsonb_agg(to_jsonb(d)-'tenant_id' ORDER BY d.day) FROM public.eam_calendar_days d WHERE d.calendar_id=_row.id),'[]')));
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_work_center(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_work_centers%ROWTYPE; _cal uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','hours_per_day','headcount','hourly_rate','active','calendar_id']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  _cal:=qerp_module_internal.eam_uuid(_data,'calendar_id');
  IF _cal IS NOT NULL THEN
    PERFORM 1 FROM public.eam_calendars c WHERE c.tenant_id=_tenant AND c.id=_cal AND c.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Calendrier inconnu ou inactif' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.eam_work_centers(tenant_id,code,name,hours_per_day,headcount,hourly_rate,active,calendar_id)
    VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),
      coalesce(qerp_module_internal.eam_number(_data,'hours_per_day'),8),coalesce(qerp_module_internal.eam_number(_data,'headcount'),1),
      qerp_module_internal.eam_number(_data,'hourly_rate'),qerp_module_internal.eam_bool(_data,'active',true),_cal)
    RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_work_centers w WHERE w.tenant_id=_tenant AND w.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Poste de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF _data ? 'code' AND upper(qerp_module_internal.eam_text(_data,'code',30,true))<>upper(_row.code) THEN
      RAISE EXCEPTION 'Le code d''un poste de travail ne change pas' USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_work_centers SET name=qerp_module_internal.eam_text(_data,'name',200,true),
      hours_per_day=coalesce(qerp_module_internal.eam_number(_data,'hours_per_day'),hours_per_day),
      headcount=coalesce(qerp_module_internal.eam_number(_data,'headcount'),headcount),
      hourly_rate=CASE WHEN _data ? 'hourly_rate' THEN qerp_module_internal.eam_number(_data,'hourly_rate') ELSE hourly_rate END,
      calendar_id=CASE WHEN _data ? 'calendar_id' THEN _cal ELSE calendar_id END,
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_center',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'hourly_rate',_row.hourly_rate,'calendar_id',_row.calendar_id));
  RETURN jsonb_build_object('work_center',to_jsonb(_row)-'tenant_id');
END $$;

-- Heures disponibles d'un poste un jour donné : exception du calendrier, sinon règle hebdomadaire (lundi–vendredi
-- sans calendrier) × heures par jour × effectif.
CREATE FUNCTION qerp_module_internal.eam_capacity(_wc public.eam_work_centers,_day date) RETURNS numeric
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT CASE
    WHEN d.hours IS NOT NULL THEN least(d.hours,_wc.hours_per_day)*_wc.headcount
    WHEN extract(isodow FROM _day)::smallint=ANY(coalesce(c.working_days,ARRAY[1,2,3,4,5]::smallint[])) THEN _wc.hours_per_day*_wc.headcount
    ELSE 0 END
  FROM (SELECT 1) one
  LEFT JOIN public.eam_calendars c ON c.tenant_id=_wc.tenant_id AND c.id=_wc.calendar_id
  LEFT JOIN public.eam_calendar_days d ON d.tenant_id=_wc.tenant_id AND d.calendar_id=_wc.calendar_id AND d.day=_day
$$;

CREATE FUNCTION qerp_module_internal.eam_save_shutdown(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_shutdowns%ROWTYPE; _loc uuid; _outside text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','functional_location_id','start_date','end_date','status','notes']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  _loc:=qerp_module_internal.eam_uuid(_data,'functional_location_id');
  IF _loc IS NOT NULL THEN
    PERFORM 1 FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_loc;
    IF NOT FOUND THEN RAISE EXCEPTION 'Emplacement fonctionnel introuvable' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _id IS NULL THEN
    BEGIN
      INSERT INTO public.eam_shutdowns(tenant_id,code,name,functional_location_id,start_date,end_date,notes)
      VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),_loc,
        qerp_module_internal.eam_date(_data,'start_date',NULL),qerp_module_internal.eam_date(_data,'end_date',NULL),
        qerp_module_internal.eam_text(_data,'notes',2000)) RETURNING * INTO _row;
    EXCEPTION WHEN not_null_violation THEN RAISE EXCEPTION 'Dates de début et de fin de l''arrêt requises' USING ERRCODE='QG050';
              WHEN check_violation THEN RAISE EXCEPTION 'Fin de l''arrêt antérieure à son début' USING ERRCODE='QG050';
    END;
  ELSE
    SELECT * INTO _row FROM public.eam_shutdowns s WHERE s.tenant_id=_tenant AND s.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Arrêt introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF _row.status IN ('completed','cancelled') THEN RAISE EXCEPTION 'Arrêt terminé ou annulé : non modifiable' USING ERRCODE='QG050'; END IF;
    BEGIN
      UPDATE public.eam_shutdowns SET name=coalesce(qerp_module_internal.eam_text(_data,'name',200),name),
        functional_location_id=CASE WHEN _data ? 'functional_location_id' THEN _loc ELSE functional_location_id END,
        start_date=qerp_module_internal.eam_date(_data,'start_date',start_date),end_date=qerp_module_internal.eam_date(_data,'end_date',end_date),
        status=qerp_module_internal.eam_choice(_data,'status',ARRAY['planned','in_progress','completed','cancelled'],status),
        notes=CASE WHEN _data ? 'notes' THEN qerp_module_internal.eam_text(_data,'notes',2000) ELSE notes END,version=version+1,updated_at=now()
       WHERE id=_id RETURNING * INTO _row;
    EXCEPTION WHEN check_violation THEN RAISE EXCEPTION 'Fin de l''arrêt antérieure à son début' USING ERRCODE='QG050';
    END;
    IF _row.status='cancelled' THEN
      UPDATE public.eam_work_orders SET shutdown_id=NULL,version=version+1,updated_at=now()
       WHERE tenant_id=_tenant AND shutdown_id=_row.id AND status NOT IN ('technically_closed','cancelled');
    END IF;
  END IF;
  -- Un ordre regroupé dans l'arrêt doit tenir dans sa fenêtre.
  SELECT string_agg(w.number,', ' ORDER BY w.number) INTO _outside FROM public.eam_work_orders w
   WHERE w.tenant_id=_tenant AND w.shutdown_id=_row.id AND w.status NOT IN ('technically_closed','cancelled')
     AND (w.planned_start<_row.start_date OR coalesce(w.planned_end,w.planned_start)>_row.end_date);
  IF _outside IS NOT NULL THEN RAISE EXCEPTION 'Ordres hors de la nouvelle fenêtre : % (replanifiez-les d''abord)',_outside USING ERRCODE='QG050'; END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'shutdown',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'start_date',_row.start_date,'end_date',_row.end_date,'status',_row.status));
  RETURN jsonb_build_object('shutdown',to_jsonb(_row)-'tenant_id');
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 6. Ordonnancement d'un ordre : fenêtre, arrêt, opérations (poste, jour). Repousser une date déjà fixée exige un
--    motif de report ; le report est tracé. Les conflits sont signalés par la lecture, jamais bloqués en silence.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_schedule_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _start date; _end date; _shutdown uuid; _s public.eam_shutdowns%ROWTYPE; _op jsonb;
  _o public.eam_work_order_operations%ROWTYPE; _wc uuid; _reason public.eam_references%ROWTYPE; _comment text; _postponed boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','planned_start','planned_end','requires_shutdown','shutdown_id',
    'operations','reason_id','comment']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft','released','in_progress']);
  _start:=CASE WHEN _data ? 'planned_start' THEN qerp_module_internal.eam_date(_data,'planned_start',NULL) ELSE _w.planned_start END;
  -- Seul le début bouge : la fenêtre glisse en gardant sa durée.
  _end:=CASE WHEN _data ? 'planned_end' THEN qerp_module_internal.eam_date(_data,'planned_end',NULL)
    WHEN _w.planned_end IS NOT NULL AND _start IS NOT NULL AND _w.planned_start IS NOT NULL THEN _start+(_w.planned_end-_w.planned_start)
    ELSE _w.planned_end END;
  IF _end IS NOT NULL AND (_start IS NULL OR _end<_start) THEN RAISE EXCEPTION 'Fin prévue antérieure au début' USING ERRCODE='QG050'; END IF;
  _shutdown:=CASE WHEN _data ? 'shutdown_id' THEN qerp_module_internal.eam_uuid(_data,'shutdown_id') ELSE _w.shutdown_id END;
  IF _shutdown IS NOT NULL THEN
    SELECT * INTO _s FROM public.eam_shutdowns s WHERE s.tenant_id=_tenant AND s.id=_shutdown;
    IF NOT FOUND OR _s.status IN ('completed','cancelled') THEN RAISE EXCEPTION 'Arrêt inconnu, terminé ou annulé' USING ERRCODE='QG050'; END IF;
    _start:=coalesce(_start,_s.start_date);
    IF _start<_s.start_date OR coalesce(_end,_start)>_s.end_date THEN
      RAISE EXCEPTION 'Ordre % hors de la fenêtre de l''arrêt % (% – %)',_w.number,_s.code,to_char(_s.start_date,'DD/MM/YYYY'),
        to_char(_s.end_date,'DD/MM/YYYY') USING ERRCODE='QG050';
    END IF;
  END IF;
  _comment:=qerp_module_internal.eam_text(_data,'comment',1000);
  _postponed:=(_w.planned_start IS NOT NULL AND _start IS NOT NULL AND _start>_w.planned_start)
    OR (_w.planned_end IS NOT NULL AND _end IS NOT NULL AND _end>_w.planned_end)
    OR (_w.planned_start IS NOT NULL AND _start IS NULL);
  IF _postponed THEN
    IF qerp_module_internal.eam_uuid(_data,'reason_id') IS NULL THEN
      RAISE EXCEPTION 'Report de l''ordre % : motif de report requis',_w.number USING ERRCODE='QG050';
    END IF;
  END IF;
  IF qerp_module_internal.eam_uuid(_data,'reason_id') IS NOT NULL THEN
    _reason:=qerp_module_internal.eam_reason(_tenant,qerp_module_internal.eam_uuid(_data,'reason_id'),'postponement_reason',_comment);
  END IF;
  IF _data ? 'operations' THEN
    IF jsonb_typeof(_data->'operations')<>'array' THEN RAISE EXCEPTION 'Opérations : liste attendue' USING ERRCODE='22023'; END IF;
    FOR _op IN SELECT x FROM jsonb_array_elements(_data->'operations') x LOOP
      PERFORM qerp_module_internal.eam_only(_op,ARRAY['id','work_center_id','scheduled_on']);
      SELECT * INTO _o FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id
        AND o.id=qerp_module_internal.eam_uuid(_op,'id',true) FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Opération étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
      _wc:=CASE WHEN _op ? 'work_center_id' THEN qerp_module_internal.eam_uuid(_op,'work_center_id') ELSE _o.work_center_id END;
      IF _wc IS NOT NULL THEN
        PERFORM 1 FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=_wc AND c.active;
        IF NOT FOUND THEN RAISE EXCEPTION 'Poste de travail inconnu ou inactif' USING ERRCODE='QG050'; END IF;
      END IF;
      UPDATE public.eam_work_order_operations SET work_center_id=_wc,
        scheduled_on=CASE WHEN _op ? 'scheduled_on' THEN qerp_module_internal.eam_date(_op,'scheduled_on',NULL) ELSE scheduled_on END
       WHERE id=_o.id;
    END LOOP;
  END IF;
  IF _start IS DISTINCT FROM _w.planned_start OR _end IS DISTINCT FROM _w.planned_end THEN
    INSERT INTO public.eam_order_reschedules(tenant_id,work_order_id,old_start,old_end,new_start,new_end,reason_id,comment,created_by,created_by_name)
    VALUES (_tenant,_w.id,_w.planned_start,_w.planned_end,_start,_end,_reason.id,_comment,auth.uid(),qerp_module_internal.eam_actor_name());
  END IF;
  UPDATE public.eam_work_orders SET planned_start=_start,planned_end=_end,shutdown_id=_shutdown,
    requires_shutdown=qerp_module_internal.eam_bool(_data,'requires_shutdown',requires_shutdown OR _shutdown IS NOT NULL),
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,CASE WHEN _postponed THEN 'postpone' ELSE 'schedule' END,
    jsonb_build_object('planned_start',_start,'planned_end',_end,'shutdown_id',_shutdown,'reason',_reason.code,'comment',_comment,
      'operations',_data->'operations'));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- Regroupement : plusieurs ordres dans un arrêt en une fois, tout ou rien.
CREATE FUNCTION qerp_module_internal.eam_group_shutdown(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _s public.eam_shutdowns%ROWTYPE; _o jsonb; _w public.eam_work_orders%ROWTYPE; _n integer:=0;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['shutdown_id','orders']);
  SELECT * INTO _s FROM public.eam_shutdowns s WHERE s.tenant_id=_tenant AND s.id=qerp_module_internal.eam_uuid(_data,'shutdown_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Arrêt introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF _s.status IN ('completed','cancelled') THEN RAISE EXCEPTION 'Arrêt terminé ou annulé' USING ERRCODE='QG050'; END IF;
  IF jsonb_typeof(_data->'orders') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'orders') NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Un à deux cents ordres' USING ERRCODE='22023';
  END IF;
  FOR _o IN SELECT x FROM jsonb_array_elements(_data->'orders') x LOOP
    PERFORM qerp_module_internal.eam_only(_o,ARRAY['id','expected_version']);
    _w:=qerp_module_internal.eam_lock_order(_tenant,_o,ARRAY['draft','released']);
    -- Sans date, l'ordre prend le début de l'arrêt ; avec une date hors fenêtre, il est refusé (le report reste motivé).
    IF _w.planned_start IS NOT NULL AND (_w.planned_start<_s.start_date OR coalesce(_w.planned_end,_w.planned_start)>_s.end_date) THEN
      RAISE EXCEPTION 'Ordre % prévu hors de la fenêtre de l''arrêt % : replanifiez-le',_w.number,_s.code USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_work_orders SET shutdown_id=_s.id,requires_shutdown=true,planned_start=coalesce(planned_start,_s.start_date),
      version=version+1,updated_at=now() WHERE id=_w.id;
    IF _w.planned_start IS NULL THEN
      INSERT INTO public.eam_order_reschedules(tenant_id,work_order_id,old_start,old_end,new_start,new_end,created_by,created_by_name)
      VALUES (_tenant,_w.id,NULL,_w.planned_end,_s.start_date,_w.planned_end,auth.uid(),qerp_module_internal.eam_actor_name());
    END IF;
    PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'group_shutdown',jsonb_build_object('shutdown',_s.code));
    _n:=_n+1;
  END LOOP;
  PERFORM qerp_module_internal.eam_log(_tenant,'shutdown',_s.id,'group',jsonb_build_object('orders',_n));
  RETURN jsonb_build_object('grouped',_n);
END $$;

CREATE FUNCTION qerp_module_internal.eam_create_baseline(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid:=gen_random_uuid(); _from date; _to date; _n integer;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['name','period_from','period_to']);
  _from:=qerp_module_internal.eam_date(_data,'period_from',NULL); _to:=qerp_module_internal.eam_date(_data,'period_to',NULL);
  IF _from IS NULL OR _to IS NULL OR _to<_from OR _to-_from>366 THEN
    RAISE EXCEPTION 'Période de un jour à un an requise' USING ERRCODE='QG050';
  END IF;
  INSERT INTO public.eam_baselines(id,tenant_id,name,period_from,period_to,created_by,created_by_name)
  VALUES (_id,_tenant,qerp_module_internal.eam_text(_data,'name',200,true),_from,_to,auth.uid(),qerp_module_internal.eam_actor_name());
  INSERT INTO public.eam_baseline_items(tenant_id,baseline_id,work_order_id,number,status,planned_start,planned_end,planned_hours)
  SELECT _tenant,_id,w.id,w.number,w.status,w.planned_start,w.planned_end,
    coalesce((SELECT sum(o.planned_hours) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),0)
    FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.status NOT IN ('cancelled')
     AND w.planned_start BETWEEN _from AND _to;
  GET DIAGNOSTICS _n=ROW_COUNT;
  IF _n=0 THEN RAISE EXCEPTION 'Aucun ordre planifié sur la période : rien à figer' USING ERRCODE='QG050'; END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'baseline',_id,'create',jsonb_build_object('from',_from,'to',_to,'orders',_n));
  RETURN jsonb_build_object('baseline',jsonb_build_object('id',_id,'orders',_n));
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 7. Prestations externes et demandes d'achat.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_save_services(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _s jsonb; _keep uuid[]:='{}'; _id uuid; _sup uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','services']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft','released','in_progress']);
  IF jsonb_typeof(_data->'services') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'services')>50 THEN
    RAISE EXCEPTION 'Cinquante prestations au plus' USING ERRCODE='22023';
  END IF;
  FOR _s IN SELECT x FROM jsonb_array_elements(_data->'services') x LOOP
    PERFORM qerp_module_internal.eam_only(_s,ARRAY['id','description','supplier_id','quantity','estimated_unit_cost']);
    _sup:=qerp_module_internal.eam_uuid(_s,'supplier_id');
    IF _sup IS NOT NULL THEN
      PERFORM 1 FROM public.suppliers s WHERE s.tenant_id=_tenant AND s.id=_sup;
      IF NOT FOUND THEN RAISE EXCEPTION 'Fournisseur introuvable dans la société' USING ERRCODE='QG050'; END IF;
    END IF;
    IF coalesce(qerp_module_internal.eam_number(_s,'quantity'),1)<=0 OR coalesce(qerp_module_internal.eam_number(_s,'estimated_unit_cost'),0)<0 THEN
      RAISE EXCEPTION 'Quantité positive et coût estimé positif ou nul requis' USING ERRCODE='QG050';
    END IF;
    _id:=qerp_module_internal.eam_uuid(_s,'id');
    IF _id IS NULL THEN
      INSERT INTO public.eam_work_order_services(tenant_id,work_order_id,description,supplier_id,quantity,estimated_unit_cost)
      VALUES (_tenant,_w.id,qerp_module_internal.eam_text(_s,'description',500,true),_sup,coalesce(qerp_module_internal.eam_number(_s,'quantity'),1),
        coalesce(qerp_module_internal.eam_number(_s,'estimated_unit_cost'),0)) RETURNING id INTO _id;
    ELSE
      IF EXISTS (SELECT 1 FROM public.eam_order_requisitions x WHERE x.tenant_id=_tenant AND x.service_id=_id) THEN
        _keep:=_keep||_id; CONTINUE;  -- déjà demandée : figée
      END IF;
      UPDATE public.eam_work_order_services SET description=qerp_module_internal.eam_text(_s,'description',500,true),supplier_id=_sup,
        quantity=coalesce(qerp_module_internal.eam_number(_s,'quantity'),1),estimated_unit_cost=coalesce(qerp_module_internal.eam_number(_s,'estimated_unit_cost'),0)
       WHERE tenant_id=_tenant AND work_order_id=_w.id AND id=_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Prestation étrangère à l''ordre' USING ERRCODE='QG050'; END IF;
    END IF;
    _keep:=_keep||_id;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.eam_work_order_services s JOIN public.eam_order_requisitions x ON x.service_id=s.id
             WHERE s.tenant_id=_tenant AND s.work_order_id=_w.id AND NOT (s.id=ANY(_keep))) THEN
    RAISE EXCEPTION 'Une prestation déjà demandée à l''achat ne se supprime pas' USING ERRCODE='QG050';
  END IF;
  DELETE FROM public.eam_work_order_services WHERE tenant_id=_tenant AND work_order_id=_w.id AND NOT (id=ANY(_keep));
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'save_services',jsonb_build_object('services',_data->'services'));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- Demande d'achat brouillon pour le besoin résiduel (pièces en rupture, prestations non demandées). Rejouer ne crée
-- rien : ce qui est déjà demandé (demande non rejetée ni annulée) est déduit. Le circuit d'achat reste celui des Achats.
CREATE FUNCTION qerp_module_internal.eam_request_purchase(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _a jsonb; _l jsonb; _pr uuid; _line uuid; _n integer:=0; _wh uuid; _total numeric:=0;
  _svc record; _cost numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_require('procurement.requisition');
  -- La demande d'achat appartient au module Achats : il doit être actif dans la société.
  PERFORM public.require_company_module('Procurement');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','required_date']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft','released','in_progress']);
  -- Sérialise deux demandes simultanées sur le même ordre.
  PERFORM pg_advisory_xact_lock(hashtextextended('eam_request_purchase:'||_w.id::text,0));
  _a:=qerp_module_internal.eam_availability(_tenant,_w.id);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_a) x WHERE (x->>'residual')::numeric>0)
     AND NOT EXISTS (SELECT 1 FROM public.eam_work_order_services s WHERE s.tenant_id=_tenant AND s.work_order_id=_w.id
       AND NOT EXISTS (SELECT 1 FROM public.eam_order_requisitions x JOIN public.purchase_requisitions r ON r.id=x.requisition_id
         WHERE x.service_id=s.id AND r.status NOT IN ('rejected','cancelled'))) THEN
    RAISE EXCEPTION 'Aucun besoin résiduel sur l''ordre % : rien à demander',_w.number USING ERRCODE='QG050';
  END IF;
  SELECT (x->>'warehouse_id')::uuid INTO _wh FROM jsonb_array_elements(_a) x WHERE (x->>'residual')::numeric>0 LIMIT 1;
  INSERT INTO public.purchase_requisitions(tenant_id,requested_by,request_date,description,status,warehouse_id,required_date)
  VALUES (_tenant,auth.uid(),CURRENT_DATE,left('Maintenance '||_w.number||' — '||_w.title,500),'draft',_wh,
    coalesce(qerp_module_internal.eam_date(_data,'required_date',NULL),_w.planned_start))
  RETURNING id INTO _pr;
  FOR _l IN SELECT x FROM jsonb_array_elements(_a) x WHERE (x->>'residual')::numeric>0 LOOP
    SELECT coalesce(i.average_cost,0) INTO _cost FROM public.items i WHERE i.tenant_id=_tenant AND i.id=(_l->>'item_id')::uuid;
    INSERT INTO public.requisition_lines(requisition_id,item_id,description,quantity,estimated_unit_cost)
    VALUES (_pr,(_l->>'item_id')::uuid,left(coalesce(_l->>'item_name',_l->>'item_code'),500),(_l->>'residual')::numeric,_cost)
    RETURNING id INTO _line;
    INSERT INTO public.eam_order_requisitions(tenant_id,work_order_id,material_id,requisition_id,requisition_line_id,quantity)
    VALUES (_tenant,_w.id,(_l->>'material_id')::uuid,_pr,_line,(_l->>'residual')::numeric);
    _n:=_n+1; _total:=_total+(_l->>'residual')::numeric*_cost;
  END LOOP;
  FOR _svc IN SELECT s.* FROM public.eam_work_order_services s WHERE s.tenant_id=_tenant AND s.work_order_id=_w.id
      AND NOT EXISTS (SELECT 1 FROM public.eam_order_requisitions x JOIN public.purchase_requisitions r ON r.id=x.requisition_id
        WHERE x.service_id=s.id AND r.status NOT IN ('rejected','cancelled')) ORDER BY s.description LOOP
    INSERT INTO public.requisition_lines(requisition_id,item_id,description,quantity,estimated_unit_cost)
    VALUES (_pr,NULL,_svc.description,_svc.quantity,_svc.estimated_unit_cost) RETURNING id INTO _line;
    INSERT INTO public.eam_order_requisitions(tenant_id,work_order_id,service_id,requisition_id,requisition_line_id,quantity)
    VALUES (_tenant,_w.id,_svc.id,_pr,_line,_svc.quantity);
    _n:=_n+1;
  END LOOP;
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'request_purchase',
    jsonb_build_object('requisition',(SELECT r.pr_number FROM public.purchase_requisitions r WHERE r.id=_pr),'lines',_n));
  RETURN jsonb_build_object('requisition',(SELECT jsonb_build_object('id',r.id,'pr_number',r.pr_number,'status',r.status)
      FROM public.purchase_requisitions r WHERE r.id=_pr),'order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 8. Lectures : poste de planification (carnet, Gantt, capacité, conflits), disponibilité d'un ordre, détail étendu.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_order_extra(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object(
    'planned_end',w.planned_end,'requires_shutdown',w.requires_shutdown,'shutdown_id',w.shutdown_id,'shutdown_code',s.code,
    'scheduled_operations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'scheduled_on',o.scheduled_on) ORDER BY o.seq)
      FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),'[]'),
    'reschedules',coalesce((SELECT jsonb_agg(to_jsonb(r)-'tenant_id'||jsonb_build_object('reason_label',f.label) ORDER BY r.created_at)
      FROM public.eam_order_reschedules r LEFT JOIN public.eam_references f ON f.tenant_id=r.tenant_id AND f.id=r.reason_id
      WHERE r.tenant_id=w.tenant_id AND r.work_order_id=w.id),'[]'),
    'services',coalesce((SELECT jsonb_agg(to_jsonb(v)-'tenant_id'||jsonb_build_object('supplier_name',p.name) ORDER BY v.description)
      FROM public.eam_work_order_services v LEFT JOIN public.suppliers p ON p.tenant_id=v.tenant_id AND p.id=v.supplier_id
      WHERE v.tenant_id=w.tenant_id AND v.work_order_id=w.id),'[]'),
    'requisitions',coalesce((SELECT jsonb_agg(DISTINCT jsonb_build_object('id',r.id,'pr_number',r.pr_number,'status',r.status))
      FROM public.eam_order_requisitions x JOIN public.purchase_requisitions r ON r.id=x.requisition_id
      WHERE x.tenant_id=w.tenant_id AND x.work_order_id=w.id),'[]'),
    'availability',qerp_module_internal.eam_availability(w.tenant_id,w.id))
  FROM public.eam_work_orders w LEFT JOIN public.eam_shutdowns s ON s.tenant_id=w.tenant_id AND s.id=w.shutdown_id
  WHERE w.tenant_id=_tenant AND w.id=_id
$$;

CREATE FUNCTION qerp_module_internal.eam_read_planning(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _from date; _to date; _orders jsonb; _load jsonb; _conflicts jsonb:='[]';
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['from','to','baseline_id']);
  _from:=qerp_module_internal.eam_date(_data,'from',CURRENT_DATE-7);
  _to:=qerp_module_internal.eam_date(_data,'to',_from+41);
  IF _to<_from OR _to-_from>186 THEN RAISE EXCEPTION 'Fenêtre de planification de un jour à six mois' USING ERRCODE='22023'; END IF;
  -- Ordres ouverts : carnet (sans date) et planifiés dans la fenêtre.
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',w.id,'number',w.number,'title',w.title,'order_type',w.order_type,'status',w.status,
      'priority',w.priority,'equipment_id',w.equipment_id,'equipment_code',e.code,'equipment_name',e.name,'planned_start',w.planned_start,
      'planned_end',coalesce(w.planned_end,w.planned_start),'requires_shutdown',w.requires_shutdown,'shutdown_id',w.shutdown_id,
      'version',w.version,
      'planned_hours',(SELECT coalesce(sum(o.planned_hours),0) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),
      'operations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'seq',o.seq,'description',o.description,'planned_hours',o.planned_hours,
          'work_center_id',o.work_center_id,'work_center_code',c.code,'scheduled_on',o.scheduled_on) ORDER BY o.seq)
        FROM public.eam_work_order_operations o LEFT JOIN public.eam_work_centers c ON c.tenant_id=o.tenant_id AND c.id=o.work_center_id
        WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),'[]'),
      'baseline_start',b.planned_start,'baseline_end',b.planned_end) ORDER BY w.planned_start NULLS FIRST,w.priority DESC,w.number),'[]')
    INTO _orders
    FROM public.eam_work_orders w
    JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
    LEFT JOIN public.eam_baseline_items b ON b.tenant_id=w.tenant_id AND b.work_order_id=w.id
      AND b.baseline_id=qerp_module_internal.eam_uuid(_data,'baseline_id')
   WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress')
     AND (w.planned_start IS NULL OR (w.planned_start<=_to AND coalesce(w.planned_end,w.planned_start)>=_from));
  -- Capacité et charge par poste et par jour.
  SELECT coalesce(jsonb_agg(jsonb_build_object('work_center_id',c.id,'code',c.code,'name',c.name,'days',
      (SELECT jsonb_agg(jsonb_build_object('day',d::date,'capacity',qerp_module_internal.eam_capacity(c,d::date),
          'load',coalesce((SELECT sum(o.planned_hours) FROM public.eam_work_order_operations o JOIN public.eam_work_orders w
            ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id WHERE o.tenant_id=c.tenant_id AND o.work_center_id=c.id
            AND o.scheduled_on=d::date AND w.status IN ('draft','released','in_progress')),0)) ORDER BY d)
        FROM generate_series(_from,_to,interval '1 day') d)) ORDER BY c.code),'[]')
    INTO _load FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.active;
  -- Conflits.
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','overload','work_center_code',x->>'code','day',d->>'day',
      'capacity',(d->>'capacity')::numeric,'load',(d->>'load')::numeric))
    FROM jsonb_array_elements(_load) x, jsonb_array_elements(x->'days') d WHERE (d->>'load')::numeric>(d->>'capacity')::numeric),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','outside_window','order_number',w.number,'operation',o.seq,'day',o.scheduled_on))
    FROM public.eam_work_order_operations o JOIN public.eam_work_orders w ON w.tenant_id=o.tenant_id AND w.id=o.work_order_id
    WHERE o.tenant_id=_tenant AND o.scheduled_on BETWEEN _from AND _to AND w.status IN ('draft','released','in_progress')
      AND (w.planned_start IS NULL OR o.scheduled_on<w.planned_start OR o.scheduled_on>coalesce(w.planned_end,w.planned_start))),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','equipment_overlap','equipment_code',e.code,
      'order_number',a.number,'other_number',b.number))
    FROM public.eam_work_orders a JOIN public.eam_work_orders b ON b.tenant_id=a.tenant_id AND b.equipment_id=a.equipment_id AND b.number>a.number
    JOIN public.inventory_equipment e ON e.tenant_id=a.tenant_id AND e.id=a.equipment_id
    WHERE a.tenant_id=_tenant AND a.status IN ('draft','released','in_progress') AND b.status IN ('draft','released','in_progress')
      AND a.planned_start IS NOT NULL AND b.planned_start IS NOT NULL
      AND a.planned_start<=coalesce(b.planned_end,b.planned_start) AND b.planned_start<=coalesce(a.planned_end,a.planned_start)
      AND a.planned_start<=_to AND coalesce(a.planned_end,a.planned_start)>=_from),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','shutdown_missing','order_number',w.number))
    FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.requires_shutdown AND w.shutdown_id IS NULL
      AND w.status IN ('draft','released','in_progress')),'[]');
  _conflicts:=_conflicts||coalesce((SELECT jsonb_agg(jsonb_build_object('kind','material_shortage','order_number',w.number,
      'item_code',x->>'item_code','shortage',(x->>'shortage')::numeric,'residual',(x->>'residual')::numeric))
    FROM public.eam_work_orders w, jsonb_array_elements(qerp_module_internal.eam_availability(w.tenant_id,w.id)) x
    WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress') AND w.planned_start BETWEEN _from AND _to
      AND (x->>'shortage')::numeric>0),'[]');
  RETURN jsonb_build_object('from',_from,'to',_to,'orders',_orders,'work_centers',_load,'conflicts',_conflicts,
    'shutdowns',coalesce((SELECT jsonb_agg(to_jsonb(s)-'tenant_id'||jsonb_build_object('orders',
        (SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=s.tenant_id AND w.shutdown_id=s.id AND w.status<>'cancelled'))
        ORDER BY s.start_date) FROM public.eam_shutdowns s WHERE s.tenant_id=_tenant),'[]'),
    'calendars',coalesce((SELECT jsonb_agg(to_jsonb(c)-'tenant_id'||jsonb_build_object('exceptions',
        coalesce((SELECT jsonb_agg(to_jsonb(d)-'tenant_id' ORDER BY d.day) FROM public.eam_calendar_days d WHERE d.calendar_id=c.id),'[]'))
        ORDER BY c.code) FROM public.eam_calendars c WHERE c.tenant_id=_tenant),'[]'),
    'baselines',coalesce((SELECT jsonb_agg(to_jsonb(b)-'tenant_id'||jsonb_build_object('orders',
        (SELECT count(*) FROM public.eam_baseline_items i WHERE i.baseline_id=b.id)) ORDER BY b.created_at DESC)
        FROM public.eam_baselines b WHERE b.tenant_id=_tenant),'[]'));
END $$;

-- Écart à une référence : ordres décalés, ajoutés, retirés.
CREATE FUNCTION qerp_module_internal.eam_read_baseline(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _b public.eam_baselines%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  SELECT * INTO _b FROM public.eam_baselines b WHERE b.tenant_id=_tenant AND b.id=qerp_module_internal.eam_uuid(_data,'id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Référence de planning introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('baseline',to_jsonb(_b)-'tenant_id','items',coalesce((SELECT jsonb_agg(jsonb_build_object('work_order_id',i.work_order_id,
      'number',i.number,'baseline_start',i.planned_start,'baseline_end',i.planned_end,'baseline_hours',i.planned_hours,
      'current_start',w.planned_start,'current_end',w.planned_end,'current_status',w.status,
      'shift_days',w.planned_start-i.planned_start) ORDER BY i.planned_start,i.number)
    FROM public.eam_baseline_items i JOIN public.eam_work_orders w ON w.tenant_id=i.tenant_id AND w.id=i.work_order_id
    WHERE i.tenant_id=_tenant AND i.baseline_id=_b.id),'[]'),
    'added',coalesce((SELECT jsonb_agg(jsonb_build_object('number',w.number,'planned_start',w.planned_start) ORDER BY w.planned_start)
      FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.status<>'cancelled' AND w.planned_start BETWEEN _b.period_from AND _b.period_to
        AND NOT EXISTS (SELECT 1 FROM public.eam_baseline_items i WHERE i.baseline_id=_b.id AND i.work_order_id=w.id)),'[]'));
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_availability(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _id uuid;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  _id:=qerp_module_internal.eam_uuid(_data,'id',true);
  PERFORM 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('availability',qerp_module_internal.eam_availability(_tenant,_id));
END $$;

ALTER TABLE public.eam_events DROP CONSTRAINT IF EXISTS eam_events_object_type_check;
ALTER TABLE public.eam_events ADD CONSTRAINT eam_events_object_type_check CHECK (object_type IN ('notification','work_order','object',
  'location','reference','settings','class','characteristic','work_center','task_list','installation','plan','measuring_point','alert',
  'shutdown','baseline','calendar','cost','reliability'));

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
 ('read_planning','eam_read_planning',true),
 ('read_baseline','eam_read_baseline',true),
 ('read_availability','eam_read_availability',true),
 ('save_calendar','eam_save_calendar',false),
 ('save_shutdown','eam_save_shutdown',false),
 ('schedule_order','eam_schedule_order',false),
 ('group_shutdown','eam_group_shutdown',false),
 ('create_baseline','eam_create_baseline',false),
 ('save_services','eam_save_services',false),
 ('request_purchase','eam_request_purchase',false);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;

SELECT public.install_tenant_isolation_triggers();
