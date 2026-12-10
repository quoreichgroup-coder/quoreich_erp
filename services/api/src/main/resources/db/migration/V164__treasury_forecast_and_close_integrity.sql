-- Treasury integrity: new writes are validated; legacy snapshots are not rewritten.
-- Existing invalid forecast rows remain reviewable. NOT VALID constraints protect every
-- new/updated row without silently deleting or changing historical financial inputs.
ALTER TABLE public.cashflow_forecasts
 ADD CONSTRAINT cashflow_forecast_amount_valid CHECK (amount_forecast > 0 AND amount_forecast < 'Infinity'::numeric) NOT VALID,
 ADD CONSTRAINT cashflow_actual_amount_valid CHECK (amount_actual >= 0 AND amount_actual < 'Infinity'::numeric) NOT VALID,
 ADD CONSTRAINT cashflow_category_valid CHECK (length(btrim(category)) > 0) NOT VALID,
 ADD CONSTRAINT cashflow_week_valid CHECK (isfinite(week_start) AND week_start >= DATE '0001-01-01' AND extract(isodow FROM week_start)=1) NOT VALID;

CREATE FUNCTION public.validate_cashflow_forecast() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $function$
BEGIN
 IF NEW.week_start IS NULL OR NOT isfinite(NEW.week_start) OR NEW.week_start < DATE '0001-01-01'
    OR NEW.amount_forecast IS NULL OR NOT (NEW.amount_forecast > 0 AND NEW.amount_forecast < 'Infinity'::numeric)
    OR NEW.amount_actual IS NULL OR NOT (NEW.amount_actual >= 0 AND NEW.amount_actual < 'Infinity'::numeric)
    OR NEW.category IS NULL OR length(btrim(NEW.category))=0 THEN
   RAISE EXCEPTION 'Données de prévision invalides : date, catégorie et montants finis positifs requis' USING ERRCODE='22023';
 END IF;
 NEW.week_start:=date_trunc('week',NEW.week_start::timestamp)::date;
 NEW.category:=btrim(NEW.category);
 NEW.updated_at:=now();
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.validate_cashflow_forecast() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_validate_cashflow_forecast BEFORE INSERT OR UPDATE ON public.cashflow_forecasts
 FOR EACH ROW EXECUTE FUNCTION public.validate_cashflow_forecast();

CREATE OR REPLACE VIEW public.treasury_13w_forecast_view WITH (security_invoker='on') AS
 WITH weeks AS (
         SELECT ((date_trunc('week'::text, (CURRENT_DATE)::timestamp with time zone))::date + (w_1.w * 7)) AS week_start,
            w_1.w AS week_index
           FROM generate_series(0, 12) w_1(w)
        ), ar AS (
         SELECT (date_trunc('week'::text, (i.due_date)::timestamp with time zone))::date AS week_start,
            i.tenant_id,
            sum(greatest(i.total - COALESCE(i.amount_paid, 0), 0)) AS amount
           FROM public.ar_invoices i
          WHERE ((i.status = ANY (ARRAY['open'::text, 'overdue'::text, 'sent'::text, 'partial'::text, 'partially_paid'::text])) AND ((i.due_date >= CURRENT_DATE) AND (i.due_date <= (CURRENT_DATE + 91))))
          GROUP BY ((date_trunc('week'::text, (i.due_date)::timestamp with time zone))::date), i.tenant_id
        ), ap AS (
         SELECT (date_trunc('week'::text, (i.due_date)::timestamp with time zone))::date AS week_start,
            i.tenant_id,
            sum(greatest(i.total - COALESCE(i.amount_paid, 0), 0)) AS amount
           FROM public.ap_invoices i
          WHERE ((i.status = ANY (ARRAY['open'::text, 'overdue'::text, 'approved'::text, 'partial'::text, 'partially_paid'::text])) AND ((i.due_date >= CURRENT_DATE) AND (i.due_date <= (CURRENT_DATE + 91))))
          GROUP BY ((date_trunc('week'::text, (i.due_date)::timestamp with time zone))::date), i.tenant_id
        ), manual_in AS (
         SELECT date_trunc('week',f.week_start::timestamp)::date AS week_start,
            f.tenant_id,
            sum(f.amount_forecast) AS amount
           FROM public.cashflow_forecasts f
          WHERE f.direction='inflow' AND f.amount_forecast > 0 AND f.amount_forecast < 'Infinity'::numeric AND length(btrim(f.category))>0
          GROUP BY date_trunc('week',f.week_start::timestamp)::date, f.tenant_id
        ), manual_out AS (
         SELECT date_trunc('week',f.week_start::timestamp)::date AS week_start,
            f.tenant_id,
            sum(f.amount_forecast) AS amount
           FROM public.cashflow_forecasts f
          WHERE f.direction='outflow' AND f.amount_forecast > 0 AND f.amount_forecast < 'Infinity'::numeric AND length(btrim(f.category))>0
          GROUP BY date_trunc('week',f.week_start::timestamp)::date, f.tenant_id
        ), tenants AS (
         SELECT bank_accounts.tenant_id FROM public.bank_accounts
         UNION SELECT cashflow_forecasts.tenant_id FROM public.cashflow_forecasts
         UNION SELECT ar_invoices.tenant_id FROM public.ar_invoices
         UNION SELECT ap_invoices.tenant_id FROM public.ap_invoices
        )
 SELECT t.tenant_id,
    w.week_start,
    w.week_index,
    COALESCE(ar.amount, (0)::numeric) AS inflow_ar,
    COALESCE(mi.amount, (0)::numeric) AS inflow_manual,
    COALESCE(ap.amount, (0)::numeric) AS outflow_ap,
    COALESCE(mo.amount, (0)::numeric) AS outflow_manual,
    ((COALESCE(ar.amount, (0)::numeric) + COALESCE(mi.amount, (0)::numeric)) - (COALESCE(ap.amount, (0)::numeric) + COALESCE(mo.amount, (0)::numeric))) AS net_flow
   FROM (((((tenants t
     CROSS JOIN weeks w)
     LEFT JOIN ar ON (((ar.week_start = w.week_start) AND (ar.tenant_id = t.tenant_id))))
     LEFT JOIN ap ON (((ap.week_start = w.week_start) AND (ap.tenant_id = t.tenant_id))))
     LEFT JOIN manual_in mi ON (((mi.week_start = w.week_start) AND (mi.tenant_id = t.tenant_id))))
     LEFT JOIN manual_out mo ON (((mo.week_start = w.week_start) AND (mo.tenant_id = t.tenant_id))));

-- Keep the public company_module_guard installed by V161.
CREATE OR REPLACE FUNCTION qerp_module_internal.close_treasury_period(_period text)
 RETURNS public.treasury_period_closes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _user uuid := auth.uid();
  _existing public.treasury_period_closes;
  _row public.treasury_period_closes;
  _snapshot jsonb;
  _currency text;
  _accounts jsonb;
  _currency_totals jsonb;
  _total_balance numeric := 0;
  _accounts_count int := 0;
  _recon_count int := 0;
  _open_drafts int := 0;
  _period_start date;
  _period_end date;
BEGIN
  IF _tenant IS NULL THEN RAISE EXCEPTION 'no tenant'; END IF;
  IF NOT (public.has_treasury_perm(_user, 'close_period') OR public.has_permission(_user, 'periods.close')) THEN
    RAISE EXCEPTION 'forbidden: requires treasury close permission';
  END IF;
  IF _period !~ '^\d{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'invalid period format, expected YYYY-MM';
  END IF;

  _period_start := to_date(_period || '-01','YYYY-MM-DD');
  _period_end := (_period_start + interval '1 month - 1 day')::date;

  -- Serialize closes of the same tenant/month before the idempotence check.
  PERFORM pg_advisory_xact_lock(hashtextextended(_tenant::text || ':treasury:' || _period,0));
  SELECT * INTO _existing FROM public.treasury_period_closes
   WHERE tenant_id = _tenant AND period = _period;
  IF FOUND THEN
    INSERT INTO public.treasury_role_audit
      (tenant_id, actor_id, target_user_id, role, action, comment)
    VALUES (_tenant, _user, _user, 'treasury_controller'::public.app_role,
            'period_close_idempotent', _period);
    RETURN _existing;
  END IF;

  IF EXISTS (SELECT 1 FROM public.period_locks
              WHERE tenant_id = _tenant AND period = _period AND module = 'TREASURY'
                AND status = 'closed') THEN
    INSERT INTO public.treasury_role_audit
      (tenant_id, actor_id, target_user_id, role, action, comment)
    VALUES (_tenant, _user, _user, 'treasury_controller'::public.app_role,
            'period_close_failed', _period || ' | already_locked');
    RAISE EXCEPTION 'period already locked';
  END IF;

  SELECT COUNT(*) INTO _open_drafts
    FROM public.bank_reconciliations
   WHERE tenant_id = _tenant
     AND status = 'draft'
     AND period_end <= _period_end
     AND period_end >= _period_start;
  IF _open_drafts > 0 THEN
    INSERT INTO public.treasury_role_audit
      (tenant_id, actor_id, target_user_id, role, action, comment)
    VALUES (_tenant, _user, _user, 'treasury_controller'::public.app_role,
            'period_close_failed',
            _period || ' | unreconciled:' || _open_drafts);
    RAISE EXCEPTION 'unreconciled: % open reconciliation(s) in period', _open_drafts;
  END IF;

  INSERT INTO public.treasury_role_audit
    (tenant_id, actor_id, target_user_id, role, action, comment)
  VALUES (_tenant, _user, _user, 'treasury_controller'::public.app_role,
          'period_close_started', _period);

  SELECT t.currency INTO STRICT _currency FROM public.tenants t WHERE t.id=_tenant;
  -- Cash book at month end, not today's cached balance. Account activity is
  -- recorded at close time because there is no historical activation timeline.
  WITH balances AS (
    SELECT b.id,b.name,b.bank_name,b.currency,b.is_active,b.opening_date,b.last_reconciled_at,
      b.opening_balance + coalesce((SELECT sum(tx.amount) FROM public.bank_transactions tx
         WHERE tx.tenant_id=_tenant AND tx.bank_account_id=b.id AND tx.transaction_date<=_period_end),0) AS balance
    FROM public.bank_accounts b
    WHERE b.tenant_id=_tenant AND coalesce(b.opening_date,b.created_at::date)<=_period_end
  )
  SELECT coalesce(jsonb_agg(to_jsonb(b) ORDER BY b.currency,b.name,b.id),'[]'::jsonb),
    coalesce(sum(b.balance) FILTER (WHERE b.currency=_currency AND b.is_active),0), count(*)
    INTO _accounts,_total_balance,_accounts_count FROM balances b;

  SELECT coalesce(jsonb_object_agg(c.currency,c.balance),'{}'::jsonb) INTO _currency_totals
  FROM (SELECT a->>'currency' AS currency,sum((a->>'balance')::numeric) AS balance
    FROM jsonb_array_elements(_accounts) a GROUP BY a->>'currency') c;

  _snapshot:=jsonb_build_object(
    'accounts',_accounts,'currency_totals',_currency_totals,
    'balance_currency',_currency,'balance_basis','book_at_period_end','balance_as_of',_period_end,
    'base_total_scope','active_accounts_at_close',
    'reconciliations',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',r.id,'bank_account_id',r.bank_account_id,'period_start',r.period_start,
      'period_end',r.period_end,'status',r.status,'ending_balance',r.bank_balance))
      FROM public.bank_reconciliations r WHERE r.tenant_id=_tenant
        AND r.period_end>=_period_start AND r.period_end<=_period_end),'[]'::jsonb),
    'period_start',_period_start,'period_end',_period_end);

  SELECT COUNT(*) INTO _recon_count
    FROM public.bank_reconciliations
   WHERE tenant_id = _tenant AND period_end >= _period_start AND period_end <= _period_end;

  INSERT INTO public.treasury_period_closes
    (tenant_id, period, status, total_balance, accounts_count, reconciliations_count,
     snapshot, closed_by)
  VALUES (_tenant, _period, 'completed', _total_balance, _accounts_count, _recon_count,
          _snapshot, _user)
  RETURNING * INTO _row;

  PERFORM public.fiscal_period_set(_tenant, _period, 'TREASURY', true);

  INSERT INTO public.treasury_role_audit
    (tenant_id, actor_id, target_user_id, role, action, comment)
  VALUES (_tenant, _user, _user, 'treasury_controller'::public.app_role,
          'period_close_completed', _period);

  RETURN _row;
END;
$function$;

CREATE OR REPLACE VIEW public.treasury_close_history_view WITH (security_invoker='on') AS
 SELECT c.id,
    c.tenant_id,
    c.period,
    c.status,
    c.attempt,
    c.total_balance,
    c.accounts_count,
    c.reconciliations_count,
    c.error_message,
    c.closed_by,
    c.closed_at,
    c.created_at,
    p.full_name AS closed_by_name,
    c.snapshot->>'balance_currency' AS balance_currency,
    c.snapshot->>'balance_basis' AS balance_basis,
    c.snapshot->>'balance_as_of' AS balance_as_of,
    c.snapshot->'currency_totals' AS currency_totals
   FROM (public.treasury_period_closes c
     LEFT JOIN public.profiles p ON ((p.id = c.closed_by)));
