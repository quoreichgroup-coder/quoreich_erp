-- V474 — Grand livre + Budget (audit 63), calcul de l'engagé et du disponible.
-- D1. Réception comptabilisée : la valeur reçue non facturée est déjà au réalisé ; elle quitte l'engagé.
--     La règle vit dans budget_committed ; Projets (V472) la relit sans correction propre.
-- D2. Une commande qui reprend les lignes d'une demande ne se voit plus opposer cette demande au contrôle.
-- D3. Toutes les lignes de budget qui couvrent le compte sont contrôlées, pas seulement la plus précise.
-- D4. Contrôle mensuel : une ligne annuelle sert de repli quand aucune ligne du mois n'existe.
-- D5. La situation lit le budget de contrôle, sinon le dernier budget clôturé de l'exercice.
-- D6. Le budget suit les bornes de l'exercice du calendrier fiscal ; année civile si l'exercice n'existe pas.

-- ─── D6 : bornes et exercice d'une date ───
-- Lecture sous les droits de l'appelant (fiscal_years est lisible par la société) : pas de SECURITY DEFINER,
-- donc aucune réponse pour une autre société. Un exercice décalé « 2026-2027 » porte le budget « 2026 ».
CREATE FUNCTION public.budget_year_bounds(_tenant uuid, _year text) RETURNS TABLE(year_from date, year_to date)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(fy.start_date, make_date(_year::int, 1, 1)), COALESCE(fy.end_date, make_date(_year::int, 12, 31))
    FROM (SELECT 1) one
    LEFT JOIN LATERAL (SELECT f.start_date, f.end_date FROM public.fiscal_years f
                        WHERE f.tenant_id = _tenant AND (f.code = _year OR f.code LIKE _year || '-%')
                        ORDER BY f.start_date LIMIT 1) fy ON true
$$;
CREATE FUNCTION public.budget_year_of(_tenant uuid, _date date) RETURNS text
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE((SELECT left(f.code, 4) FROM public.fiscal_years f
                    WHERE f.tenant_id = _tenant AND _date BETWEEN f.start_date AND f.end_date AND f.code ~ '^\d{4}'
                    ORDER BY f.start_date LIMIT 1), to_char(_date, 'YYYY'))
$$;
REVOKE ALL ON FUNCTION public.budget_year_bounds(uuid, text), public.budget_year_of(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.budget_year_bounds(uuid, text), public.budget_year_of(uuid, date) TO authenticated;

-- Une ligne mensuelle appartient à l'exercice quand son mois tombe dans ses bornes.
CREATE OR REPLACE FUNCTION public.guard_budget_line() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE _b public.budgets%ROWTYPE; _f date; _t date;
BEGIN
  SELECT * INTO _b FROM public.budgets WHERE id = COALESCE(NEW.budget_id, OLD.budget_id);
  IF TG_OP = 'DELETE' AND NOT FOUND THEN RETURN OLD; END IF;
  IF current_user IN ('authenticated', 'anon', 'qerp_api') AND _b.status <> 'draft' THEN
    RAISE EXCEPTION 'Budget « % » : ses lignes ne se modifient qu''en brouillon (approuvé : réviser la ligne avec un motif)', _b.status
      USING ERRCODE = 'QG024';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  NEW.tenant_id := _b.tenant_id;
  SELECT year_from, year_to INTO _f, _t FROM public.budget_year_bounds(_b.tenant_id, _b.fiscal_year);
  IF (length(NEW.period) = 4 AND NEW.period <> _b.fiscal_year)
     OR (length(NEW.period) = 7 AND to_date(NEW.period || '-01', 'YYYY-MM-DD') NOT BETWEEN _f AND _t) THEN
    RAISE EXCEPTION 'Ligne de budget : la période % n''appartient pas à l''exercice %', NEW.period, _b.fiscal_year USING ERRCODE = 'QG024';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.id = NEW.gl_account_id AND g.tenant_id = _b.tenant_id) THEN
    RAISE EXCEPTION 'Ligne de budget : compte de la société requis' USING ERRCODE = 'QG024';
  END IF;
  IF (TG_OP = 'INSERT' OR NEW.gl_account_id IS DISTINCT FROM OLD.gl_account_id) AND NOT public.budget_account_ok(_b.tenant_id, NEW.gl_account_id) THEN
    RAISE EXCEPTION 'Ligne de budget : le type de ce compte n''est pas budgétable (Paramètres du budget → Contrôle budgétaire)' USING ERRCODE = 'QG024';
  END IF;
  RETURN NEW;
END $$;

-- ─── D1 : engagé net de la valeur reçue déjà comptabilisée ───
CREATE OR REPLACE FUNCTION public.budget_committed(_tenant uuid, _code text, _from date, _to date, _except uuid DEFAULT NULL::uuid, _value uuid DEFAULT NULL::uuid)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE(sum(greatest(
           CASE WHEN _value IS NULL THEN po.total ELSE public.document_amount_in_scope('PO', po.id, _value) END
           - COALESCE((SELECT sum(CASE WHEN _value IS NULL THEN i.subtotal ELSE public.document_amount_in_scope('AP', i.id, _value) END)
                         FROM public.ap_invoices i WHERE i.po_id = po.id AND i.approval_status = 'approved'), 0)
           - COALESCE((SELECT sum(greatest(public.grni_open(pl.id), 0)) FROM public.po_lines pl
                        WHERE pl.po_id = po.id
                          AND (_value IS NULL OR public.line_effective_analytics('PO', pl.id) && public.analytic_value_scope(_value))), 0), 0)), 0)
    FROM public.purchase_orders po
   WHERE po.tenant_id = _tenant AND po.status IN ('approved', 'ordered', 'partially_received', 'received')
     AND po.order_date BETWEEN _from AND _to AND (_except IS NULL OR po.id <> _except)
     AND EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.id = public.posting_account_for(_tenant, 'PURCHASES', public.supplier_account_set(po.supplier_id)) AND g.code LIKE _code || '%')
$function$;

-- Projets : la correction propre de V472 ferait double emploi.
CREATE OR REPLACE FUNCTION qerp_module_internal.project_committed(_tenant uuid, _value uuid, _with_requisitions boolean)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.budget_committed(_tenant, '', '-infinity'::date, 'infinity'::date, NULL, _value)
       + CASE WHEN _with_requisitions THEN COALESCE((
           SELECT sum(greatest(public.document_amount_in_scope('PR', r.id, _value)
                    - public.requisition_sourced_amount(r.id, _value, ARRAY['approved', 'ordered', 'partially_received', 'received']), 0))
             FROM public.purchase_requisitions r
            WHERE r.tenant_id = _tenant AND r.status = 'approved' AND r.po_id IS NULL), 0) ELSE 0 END
$$;

-- ─── D2 : part des demandes encore pré-engagées que la commande contrôlée reprend ───
CREATE FUNCTION qerp_module_internal.po_requisition_release(_po uuid, _value uuid) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(sum(round(l.total * least(p.qty, greatest(l.quantity - COALESCE(o.qty, 0), 0)) / l.quantity, 2)), 0)
    FROM public.purchase_orders po
    JOIN LATERAL (SELECT x.requisition_line_id, sum(x.quantity) AS qty FROM public.po_lines x
                   WHERE x.po_id = po.id AND x.requisition_line_id IS NOT NULL GROUP BY 1) p ON true
    JOIN public.requisition_lines l ON l.id = p.requisition_line_id AND l.quantity > 0
    JOIN public.purchase_requisitions r ON r.id = l.requisition_id AND r.tenant_id = po.tenant_id
     AND r.status IN ('pending_approval', 'approved') AND r.po_id IS NULL
    LEFT JOIN LATERAL (SELECT sum(x.quantity) AS qty FROM public.po_lines x JOIN public.purchase_orders y ON y.id = x.po_id
                        WHERE x.requisition_line_id = l.id AND y.id <> po.id
                          AND y.status IN ('approved', 'ordered', 'partially_received', 'received')) o ON true
   WHERE po.id = _po AND (public.budget_setting(po.tenant_id)).precommit_requisitions
     AND (_value IS NULL OR public.line_effective_analytics('PR', l.id) && public.analytic_value_scope(_value))
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.po_requisition_release(uuid, uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.check_budget_on_po() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _mode text := (public.budget_setting(NEW.tenant_id)).control_mode; _a record; _acc uuid; _w text[] := '{}'; _over record; _amt numeric;
  _over_amt numeric; _free numeric; _over_free numeric;
BEGIN
  IF _mode = 'off' OR NEW.status NOT IN ('pending_approval', 'approved') OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
  _acc := public.posting_account_for(NEW.tenant_id, 'PURCHASES', public.supplier_account_set(NEW.supplier_id));
  IF _acc IS NULL THEN RETURN NEW; END IF;
  FOR _a IN SELECT * FROM public.budget_availability(NEW.tenant_id, _acc, NEW.order_date, NEW.id, NULL, public.document_all_values('PO', NEW.id)) LOOP
    _amt := CASE WHEN _a.analytic_value_id IS NULL THEN NEW.total ELSE public.document_amount_in_scope('PO', NEW.id, _a.analytic_value_id) END;
    -- La demande d'origine est encore pré-engagée : sa part reprise ici ne se compte pas contre la commande.
    _free := _a.available + qerp_module_internal.po_requisition_release(NEW.id, _a.analytic_value_id);
    IF _amt > 0 AND _amt > _free THEN
      _w := array_append(_w, format('budget %s%s : commande %s pour %s disponibles', _a.budget_code, COALESCE(' / ' || _a.analytic_label, ''), _amt, _free));
      IF _over IS NULL THEN _over := _a; _over_amt := _amt; _over_free := _free; END IF;
    END IF;
  END LOOP;
  IF cardinality(_w) = 0 THEN NEW.budget_warning := NULL; RETURN NEW; END IF;
  IF _mode = 'warn' OR NEW.budget_override_reason IS NOT NULL THEN
    NEW.budget_warning := 'Dépassement du ' || array_to_string(_w, ' ; ');
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Budget dépassé (compte %, du % au %) : commande % pour % disponibles (budget %, pré-engagé %, engagé %, réalisé %)',
    _over.budget_code || COALESCE(' / ' || _over.analytic_label, ''), _over.period_from, _over.period_to, _over_amt, _over_free,
    _over.planned, _over.precommitted, _over.committed, _over.actual
    USING ERRCODE = 'QG024', HINT = 'Réduire la commande, réviser le budget, ou faire autoriser le dépassement (droit « Autoriser un dépassement de budget »).';
END $function$;

-- ─── D3, D4, D6 : disponible sur chaque ligne couvrante ───
-- Une ligne par compte budgété couvrant le compte (du plus précis au plus large) et par section concernée.
-- Contrôle au mois : la ligne du mois, mesurée sur le mois ; à défaut la ligne annuelle, mesurée sur l'exercice.
CREATE OR REPLACE FUNCTION public.budget_availability(_tenant uuid, _account uuid, _date date, _except_po uuid DEFAULT NULL::uuid, _except_pr uuid DEFAULT NULL::uuid, _values uuid[] DEFAULT '{}'::uuid[])
 RETURNS TABLE(budget_code text, analytic_value_id uuid, analytic_label text, period_from date, period_to date, planned numeric, precommitted numeric, committed numeric, actual numeric, available numeric)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _s public.budget_settings := public.budget_setting(_tenant); _code text; _y text := public.budget_year_of(_tenant, _date);
  _ym text := to_char(_date, 'YYYY-MM'); _yf date; _yt date; _mf date := date_trunc('month', _date)::date;
  _mt date := (date_trunc('month', _date) + interval '1 month - 1 day')::date; _r record;
BEGIN
  SELECT g.code INTO _code FROM public.gl_accounts g WHERE g.id = _account AND g.tenant_id = _tenant;
  IF _code IS NULL THEN RETURN; END IF;
  SELECT year_from, year_to INTO _yf, _yt FROM public.budget_year_bounds(_tenant, _y);
  FOR _r IN
    SELECT * FROM (
      SELECT DISTINCT ON (l.analytic_value_id, g.code) g.code, l.analytic_value_id, v.code || ' ' || v.name AS label,
             (_s.control_level <> 'year' AND l.period = _ym) AS monthly
        FROM public.budget_lines l JOIN public.budgets b ON b.id = l.budget_id AND b.is_control AND b.status = 'approved' AND b.fiscal_year = _y
        JOIN public.gl_accounts g ON g.id = l.gl_account_id
        LEFT JOIN public.analytic_values v ON v.id = l.analytic_value_id
       WHERE b.tenant_id = _tenant AND _code LIKE g.code || '%'
         AND (_s.control_level = 'year' OR l.period = _ym OR length(l.period) = 4)
         AND (l.analytic_value_id IS NULL
              OR (_s.analytic_control AND EXISTS (SELECT 1 FROM unnest(_values) x WHERE x = ANY (public.analytic_value_scope(l.analytic_value_id)))))
       ORDER BY l.analytic_value_id NULLS FIRST, g.code, (l.period = _ym) DESC) c
     ORDER BY c.analytic_value_id NULLS FIRST, length(c.code) DESC
  LOOP
    budget_code := _r.code; analytic_value_id := _r.analytic_value_id; analytic_label := _r.label;
    IF _r.monthly THEN period_from := _mf; period_to := _mt; ELSE period_from := _yf; period_to := _yt; END IF;
    SELECT COALESCE(sum(l.planned_amount), 0) INTO planned FROM public.budget_lines l
      JOIN public.budgets b ON b.id = l.budget_id AND b.is_control AND b.status = 'approved' AND b.fiscal_year = _y
      JOIN public.gl_accounts g ON g.id = l.gl_account_id
     WHERE b.tenant_id = _tenant AND g.code = _r.code AND l.analytic_value_id IS NOT DISTINCT FROM _r.analytic_value_id
       AND CASE WHEN _r.monthly THEN l.period = _ym WHEN _s.control_level = 'year' THEN true ELSE length(l.period) = 4 END;
    precommitted := public.budget_precommitted(_tenant, _r.code, period_from, period_to, _except_pr, _r.analytic_value_id);
    committed := public.budget_committed(_tenant, _r.code, period_from, period_to, _except_po, _r.analytic_value_id);
    actual := public.budget_actual(_tenant, _r.code, period_from, period_to, _r.analytic_value_id);
    available := planned - precommitted - committed - actual;
    RETURN NEXT;
  END LOOP;
END $function$;

-- ─── D5 : budget de référence d'un exercice (contrôle, sinon dernier budget clôturé) ───
CREATE FUNCTION qerp_module_internal.budget_reference(_tenant uuid, _year text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT b.id FROM public.budgets b
   WHERE b.tenant_id = _tenant AND b.fiscal_year = _year AND ((b.is_control AND b.status = 'approved') OR b.status = 'closed')
   ORDER BY (b.is_control AND b.status = 'approved') DESC, b.approved_at DESC NULLS LAST, b.created_at DESC LIMIT 1
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.budget_reference(uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION qerp_module_internal.budget_status(_fiscal_year text)
 RETURNS TABLE(line_id uuid, account_id uuid, account_code text, account_name text, period text, analytic_value_id uuid, analytic_code text, analytic_name text,
               nature text, planned numeric, precommitted numeric, committed numeric, actual numeric, available numeric)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  WITH b AS (SELECT * FROM public.budgets
              WHERE id = qerp_module_internal.budget_reference(public.get_user_tenant_id(auth.uid()), _fiscal_year)),
  y AS (SELECT yb.year_from, yb.year_to FROM b, public.budget_year_bounds(b.tenant_id, b.fiscal_year) yb),
  r AS (
    SELECT l.id, g.id AS gid, g.code, g.name, l.period, l.planned_amount, l.analytic_value_id, v.code AS vcode, v.name AS vname, b.tenant_id,
           CASE WHEN g.normal_balance = 'credit' THEN 'revenue' ELSE 'expense' END AS nature,
           CASE WHEN length(l.period) = 4 THEN y.year_from ELSE to_date(l.period || '-01', 'YYYY-MM-DD') END AS f,
           CASE WHEN length(l.period) = 4 THEN y.year_to ELSE (to_date(l.period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date END AS t
      FROM b CROSS JOIN y JOIN public.budget_lines l ON l.budget_id = b.id JOIN public.gl_accounts g ON g.id = l.gl_account_id
      LEFT JOIN public.analytic_values v ON v.id = l.analytic_value_id),
  c AS (
    SELECT r.*, public.budget_precommitted(r.tenant_id, r.code, r.f, r.t, NULL, r.analytic_value_id) AS pre,
           public.budget_committed(r.tenant_id, r.code, r.f, r.t, NULL, r.analytic_value_id) AS com,
           public.budget_actual(r.tenant_id, r.code, r.f, r.t, r.analytic_value_id) AS act FROM r)
  SELECT c.id, c.gid, c.code, c.name, c.period, c.analytic_value_id, c.vcode, c.vname, c.nature, c.planned_amount, c.pre, c.com, c.act,
         c.planned_amount - c.pre - c.com - c.act
    FROM c ORDER BY c.code, c.vcode NULLS FIRST, c.period
$function$;

-- Réalisé mensuel : les douze premiers mois de l'exercice, numérotés par leur mois civil.
CREATE OR REPLACE FUNCTION qerp_module_internal.budget_monthly_actual(_fiscal_year text)
 RETURNS TABLE(line_id uuid, month integer, actual numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT l.id, extract(month FROM m.d)::int, public.budget_actual(b.tenant_id, g.code, m.d, (m.d + interval '1 month - 1 day')::date, l.analytic_value_id)
    FROM public.budgets b JOIN public.budget_lines l ON l.budget_id = b.id JOIN public.gl_accounts g ON g.id = l.gl_account_id
    CROSS JOIN LATERAL public.budget_year_bounds(b.tenant_id, b.fiscal_year) yb
    CROSS JOIN LATERAL (SELECT (yb.year_from + make_interval(months => i))::date AS d FROM generate_series(0, 11) i) m
   WHERE _fiscal_year ~ '^\d{4}$' AND b.id = qerp_module_internal.budget_reference(public.get_user_tenant_id(auth.uid()), _fiscal_year)
     AND m.d <= yb.year_to AND (length(l.period) = 4 OR l.period = to_char(m.d, 'YYYY-MM'))
   ORDER BY 1, m.d
$function$;
CREATE OR REPLACE FUNCTION qerp_module_internal.budget_prior_year_monthly(_fiscal_year text)
 RETURNS TABLE(line_id uuid, month integer, actual numeric) LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT l.id, extract(month FROM m.d)::int,
         public.budget_actual(b.tenant_id, g.code, (m.d - interval '1 year')::date, (m.d - interval '1 year' + interval '1 month - 1 day')::date, l.analytic_value_id)
    FROM public.budgets b JOIN public.budget_lines l ON l.budget_id = b.id JOIN public.gl_accounts g ON g.id = l.gl_account_id
    CROSS JOIN LATERAL public.budget_year_bounds(b.tenant_id, b.fiscal_year) yb
    CROSS JOIN LATERAL (SELECT (yb.year_from + make_interval(months => i))::date AS d FROM generate_series(0, 11) i) m
   WHERE _fiscal_year ~ '^\d{4}$' AND b.id = qerp_module_internal.budget_reference(public.get_user_tenant_id(auth.uid()), _fiscal_year)
     AND m.d <= yb.year_to AND length(l.period) = 4
   ORDER BY 1, m.d
$function$;
