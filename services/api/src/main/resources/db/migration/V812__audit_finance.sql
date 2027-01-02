-- V812 : corrections de l'audit finance (pilotage, grand livre, trésorerie, plan comptable).

-- 1. Cockpit et tableau de bord. Une dette ou une créance existe quand elle est au grand livre : facture client émise,
--    facture fournisseur approuvée. La trésorerie est la valeur au grand livre des comptes actifs.
CREATE OR REPLACE FUNCTION public.pilotage_totals()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT jsonb_build_object(
    'ar', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
      SELECT status, CASE WHEN status <> 'paid' THEN due_date END AS due_date, sum(total) AS total, sum(amount_paid) AS amount_paid, count(*) AS count
      FROM ar_invoices WHERE status NOT IN ('draft', 'cancelled') GROUP BY 1, 2 ORDER BY 1, 2) x),
    'ap', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
      SELECT status, CASE WHEN status <> 'paid' THEN due_date END AS due_date, sum(amount) AS total, sum(settled) AS amount_paid, count(*) FILTER (WHERE is_first) AS count
      FROM ap_installment_status WHERE approval_status = 'approved' AND status <> 'cancelled' GROUP BY 1, 2 ORDER BY 1, 2) x),
    'payments', (SELECT coalesce(jsonb_agg(to_jsonb(x)), '[]') FROM (
      SELECT payment_type, date_trunc('month', payment_date)::date AS payment_date, sum(amount) AS amount
      FROM payments GROUP BY 1, 2 ORDER BY 2, 1) x),
    -- Un compte en devise sans contre-valeur n'est pas additionné : l'écran le signale.
    'cash', (SELECT jsonb_build_object('total', coalesce(sum(b.value), 0), 'unvalued', count(*) FILTER (WHERE b.value IS NULL))
      FROM (SELECT qerp_cash.value FROM bank_accounts a JOIN tenants t ON t.id = a.tenant_id
              CROSS JOIN LATERAL (SELECT CASE
                WHEN a.currency IS NOT DISTINCT FROM t.currency THEN a.balance
                WHEN coalesce(a.opening_balance, 0) <> 0 AND a.opening_base_amount IS NULL THEN NULL
                ELSE a.base_balance END AS value) qerp_cash
             WHERE a.is_active) b),
    -- Délais de règlement : ventes et achats TTC des douze derniers mois, nets d'avoirs, et jours couverts.
    'sales', (SELECT jsonb_build_object(
        'total', coalesce(sum(i.total) FILTER (WHERE i.invoice_date > CURRENT_DATE - 365), 0)
                 - (SELECT coalesce(sum(c.total), 0) FROM ar_credit_notes c WHERE c.credit_date > CURRENT_DATE - 365 AND c.credit_date <= CURRENT_DATE),
        'days', least(365, CURRENT_DATE - min(i.invoice_date) + 1))
      FROM ar_invoices i WHERE i.status NOT IN ('draft', 'cancelled') AND i.invoice_date <= CURRENT_DATE),
    'purchases', (SELECT jsonb_build_object(
        'total', coalesce(sum(i.total) FILTER (WHERE i.invoice_date > CURRENT_DATE - 365), 0)
                 - (SELECT coalesce(sum(c.total), 0) FROM ap_credit_notes c WHERE c.credit_date > CURRENT_DATE - 365 AND c.credit_date <= CURRENT_DATE),
        'days', least(365, CURRENT_DATE - min(i.invoice_date) + 1))
      FROM ap_invoices i WHERE i.approval_status = 'approved' AND i.status <> 'cancelled' AND i.invoice_date <= CURRENT_DATE));
$function$;

-- 2. Consolidation : mêmes règles que le cockpit, risques élevés selon le barème de chaque société.
DROP FUNCTION public.get_consolidated_cfo_kpis(uuid[]);
DROP FUNCTION qerp_module_internal.get_consolidated_cfo_kpis(uuid[]);
CREATE OR REPLACE FUNCTION qerp_module_internal.get_consolidated_cfo_kpis(_tenant_ids uuid[])
 RETURNS TABLE(tenant_id uuid, tenant_name text, currency text, cash_on_hand numeric, ar_outstanding numeric, ap_outstanding numeric, ar_overdue numeric, ap_overdue numeric, ar_overdue_count integer, ap_overdue_count integer, open_projects integer, open_risks_high integer, unmatched_recon_count integer, cash_unvalued_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_allowed uuid[];
BEGIN
  SELECT array_agg(t.id) INTO v_allowed FROM public.get_accessible_tenants() t WHERE t.id = ANY (_tenant_ids);
  IF v_allowed IS NULL OR array_length(v_allowed, 1) = 0 THEN RETURN; END IF;
  RETURN QUERY
  WITH base AS (
    SELECT t.id AS tid, t.name AS tname, t.currency AS tcur FROM public.tenants t WHERE t.id = ANY (v_allowed)
  ), ar AS (
    SELECT i.tenant_id AS tid,
      COALESCE(SUM(CASE WHEN i.status <> 'paid' THEN i.total - i.amount_paid END), 0) AS outstanding,
      COALESCE(SUM(CASE WHEN i.status <> 'paid' AND i.due_date < CURRENT_DATE THEN i.total - i.amount_paid END), 0) AS overdue,
      COUNT(*) FILTER (WHERE i.status <> 'paid' AND i.due_date < CURRENT_DATE) AS overdue_count
    FROM public.ar_invoices i WHERE i.tenant_id = ANY (v_allowed) AND i.status NOT IN ('draft', 'cancelled') GROUP BY i.tenant_id
  ), ap AS (
    SELECT i.tenant_id AS tid,
      COALESCE(SUM(CASE WHEN i.status <> 'paid' THEN i.outstanding END), 0) AS outstanding,
      COALESCE(SUM(CASE WHEN i.status <> 'paid' AND i.due_date < CURRENT_DATE THEN i.outstanding END), 0) AS overdue,
      COUNT(DISTINCT i.invoice_id) FILTER (WHERE i.status <> 'paid' AND i.due_date < CURRENT_DATE AND i.outstanding > 0) AS overdue_count
    FROM public.ap_installment_status i WHERE i.tenant_id = ANY (v_allowed) AND i.approval_status = 'approved' AND i.status <> 'cancelled' GROUP BY i.tenant_id
  ), cash AS (
    SELECT x.tid, COALESCE(SUM(x.value), 0) AS bal, COUNT(*) FILTER (WHERE x.value IS NULL)::int AS unvalued
    FROM (SELECT a.tenant_id AS tid, CASE
              WHEN a.currency IS NOT DISTINCT FROM b.tcur THEN a.balance
              WHEN COALESCE(a.opening_balance, 0) <> 0 AND a.opening_base_amount IS NULL THEN NULL
              ELSE a.base_balance END AS value
            FROM public.bank_accounts a JOIN base b ON b.tid = a.tenant_id WHERE a.is_active) x
    GROUP BY x.tid
  ), proj AS (
    SELECT p.tenant_id AS tid, COUNT(*)::int AS n FROM public.projects p WHERE p.tenant_id = ANY (v_allowed) AND p.status = 'active' GROUP BY p.tenant_id
  ), rsk AS (
    SELECT r.tenant_id AS tid, COUNT(*)::int AS n FROM public.risk_register r
     WHERE r.tenant_id = ANY (v_allowed) AND r.status <> 'closed'
       AND COALESCE(r.residual_score, r.risk_score) >= (public.risk_setting(r.tenant_id)).high_from GROUP BY r.tenant_id
  ), rec AS (
    SELECT r.tenant_id AS tid, COUNT(*)::int AS n FROM public.bank_reconciliations r WHERE r.tenant_id = ANY (v_allowed) AND r.status = 'draft' GROUP BY r.tenant_id
  )
  SELECT b.tid, b.tname, b.tcur, COALESCE(cash.bal, 0), COALESCE(ar.outstanding, 0), COALESCE(ap.outstanding, 0), COALESCE(ar.overdue, 0), COALESCE(ap.overdue, 0), COALESCE(ar.overdue_count, 0)::int, COALESCE(ap.overdue_count, 0)::int, COALESCE(proj.n, 0), COALESCE(rsk.n, 0), COALESCE(rec.n, 0), COALESCE(cash.unvalued, 0)
  FROM base b LEFT JOIN cash ON cash.tid=b.tid LEFT JOIN ar ON ar.tid=b.tid LEFT JOIN ap ON ap.tid=b.tid LEFT JOIN proj ON proj.tid=b.tid LEFT JOIN rsk ON rsk.tid=b.tid LEFT JOIN rec ON rec.tid=b.tid ORDER BY b.tname;
END;
$function$;
CREATE FUNCTION public.get_consolidated_cfo_kpis(_tenant_ids uuid[])
 RETURNS TABLE(tenant_id uuid, tenant_name text, currency text, cash_on_hand numeric, ar_outstanding numeric, ap_outstanding numeric, ar_overdue numeric, ap_overdue numeric, ar_overdue_count integer, ap_overdue_count integer, open_projects integer, open_risks_high integer, unmatched_recon_count integer, cash_unvalued_count integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_consolidated_company_modules($1,true); RETURN QUERY SELECT * FROM qerp_module_internal.get_consolidated_cfo_kpis($1); END;$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.get_consolidated_cfo_kpis(uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.get_consolidated_cfo_kpis(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_consolidated_cfo_kpis(uuid[]) TO authenticated, service_role;

-- 3. Une écriture contre-passée a bien existé dans sa période : les vues par période la comptent, comme les états.
CREATE OR REPLACE VIEW public.gl_sig_view WITH (security_invoker = true) AS
 WITH periodes AS (
         SELECT DISTINCT je.tenant_id,
            to_char(je.entry_date::timestamp with time zone, 'YYYY-MM'::text) AS period
           FROM journal_entries je
          WHERE je.status IN ('posted', 'reversed')
        ), calc AS (
         SELECT p.tenant_id,
            p.period,
            r.line_code,
            r.amount
           FROM periodes p
             CROSS JOIN LATERAL report_compute('CR_SYSCOHADA'::text, p.tenant_id, to_date(p.period || '-01'::text, 'YYYY-MM-DD'::text), (to_date(p.period || '-01'::text, 'YYYY-MM-DD'::text) + '1 mon -1 days'::interval)::date) r(line_code, label, line_order, kind, amount)
        )
 SELECT tenant_id,
    period,
    COALESCE(sum(amount) FILTER (WHERE line_code = 'XB'::text), 0::numeric) AS ventes,
    COALESCE(sum(amount) FILTER (WHERE line_code = 'TE'::text), 0::numeric) AS production_stockee,
    COALESCE(sum(amount) FILTER (WHERE line_code = ANY (ARRAY['RA'::text, 'RB'::text, 'RC'::text, 'RD'::text, 'RE'::text, 'RF'::text])), 0::numeric) AS achats_consommes,
    COALESCE(sum(amount) FILTER (WHERE line_code = ANY (ARRAY['RG'::text, 'RH'::text])), 0::numeric) AS services_ext,
    COALESCE(sum(amount) FILTER (WHERE line_code = 'RI'::text), 0::numeric) AS impots_taxes,
    COALESCE(sum(amount) FILTER (WHERE line_code = 'RK'::text), 0::numeric) AS charges_personnel,
    COALESCE(sum(amount) FILTER (WHERE line_code = 'RL'::text), 0::numeric) AS dotations,
    COALESCE(sum(amount) FILTER (WHERE line_code = 'XA'::text), 0::numeric) AS marge_commerciale,
    COALESCE(sum(amount) FILTER (WHERE line_code = 'XB'::text), 0::numeric) AS chiffre_affaires,
    COALESCE(sum(amount) FILTER (WHERE line_code = 'XC'::text), 0::numeric) AS valeur_ajoutee,
    COALESCE(sum(amount) FILTER (WHERE line_code = 'XD'::text), 0::numeric) AS ebe,
    COALESCE(sum(amount) FILTER (WHERE line_code = 'XE'::text), 0::numeric) AS resultat_exploitation,
    COALESCE(sum(amount) FILTER (WHERE line_code = 'XI'::text), 0::numeric) AS resultat_net
   FROM calc
  GROUP BY tenant_id, period;

CREATE OR REPLACE VIEW public.gl_periods_view WITH (security_invoker = true) AS
 SELECT je.tenant_id,
    to_char(je.entry_date::timestamp with time zone, 'YYYY-MM'::text) AS period,
    COALESCE(pl.status, 'open'::text) AS status,
    pl.closed_by,
    pl.closed_at,
    count(DISTINCT je.id) FILTER (WHERE je.status = 'posted'::text) AS posted_count,
    count(DISTINCT je.id) FILTER (WHERE je.status = 'draft'::text) AS draft_count,
    count(DISTINCT je.id) FILTER (WHERE je.status = 'reversed'::text) AS reversed_count,
    COALESCE(sum(jl.debit) FILTER (WHERE je.status IN ('posted', 'reversed')), 0::numeric) AS total_debit,
    COALESCE(sum(jl.credit) FILTER (WHERE je.status IN ('posted', 'reversed')), 0::numeric) AS total_credit
   FROM journal_entries je
     LEFT JOIN journal_lines jl ON jl.entry_id = je.id
     LEFT JOIN period_locks pl ON pl.tenant_id = je.tenant_id AND pl.module = 'GL'::text AND pl.period = to_char(je.entry_date::timestamp with time zone, 'YYYY-MM'::text)
  GROUP BY je.tenant_id, (to_char(je.entry_date::timestamp with time zone, 'YYYY-MM'::text)), pl.status, pl.closed_by, pl.closed_at;


-- 4. Le solde d'ouverture est repris à sa date : un mouvement antérieur y est déjà compté.
CREATE OR REPLACE FUNCTION public.record_treasury_line(_tenant uuid, _account uuid, _date date, _amount numeric, _source text, _description text, _reference text, _entry uuid, _payment uuid, _counterpart uuid DEFAULT NULL::uuid, _fx_amount numeric DEFAULT NULL::numeric, _fx_currency text DEFAULT NULL::text, _rate numeric DEFAULT NULL::numeric)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _id uuid; _cur text; _own numeric := _amount; _r numeric;
BEGIN
  IF _account IS NULL OR _amount = 0 THEN RETURN NULL; END IF;
  _cur := qerp_module_internal.treasury_foreign_currency(_account);
  IF _cur IS NOT NULL THEN
    IF _fx_amount IS NOT NULL AND COALESCE(_fx_currency, _cur) = _cur THEN
      _own := round(_fx_amount, 2);
      _r := COALESCE(_rate, CASE WHEN _own <> 0 THEN round(_amount / _own, 6) END);
    ELSE
      _r := qerp_module_internal.treasury_rate(_tenant, _cur, _date, NULL);
      _own := round(_amount / _r, 2);
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.bank_accounts b WHERE b.id = _account AND b.opening_date > _date AND COALESCE(b.opening_balance, 0) <> 0) THEN
    RAISE EXCEPTION 'Le solde d''ouverture de ce compte est repris au % : un mouvement du % y est déjà compté',
      (SELECT to_char(b.opening_date, 'DD/MM/YYYY') FROM public.bank_accounts b WHERE b.id = _account), to_char(_date, 'DD/MM/YYYY')
      USING ERRCODE = 'QG023', HINT = 'Datez le mouvement à partir de la date d''ouverture du compte.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.cash_counts c WHERE c.bank_account_id = _account AND c.cancelled_at IS NULL AND c.count_date > _date) THEN
    RAISE EXCEPTION 'Caisse arrêtée au % : un mouvement du % n''est plus possible', (SELECT to_char(max(c.count_date), 'DD/MM/YYYY') FROM public.cash_counts c
      WHERE c.bank_account_id = _account AND c.cancelled_at IS NULL), to_char(_date, 'DD/MM/YYYY') USING ERRCODE = 'QG023', HINT = 'Datez le mouvement après l''arrêté, ou annulez l''arrêté avec un motif.';
  END IF;
  PERFORM qerp_module_internal.assert_cash_available(_account, _date, _own);
  INSERT INTO public.bank_transactions (tenant_id, bank_account_id, transaction_date, description, amount, transaction_type, reference,
                                        payment_id, source, journal_entry_id, counterpart_account_id, created_by, base_amount, exchange_rate, is_reconciled)
  VALUES (_tenant, _account, _date, left(_description, 500), _own, CASE WHEN _amount > 0 THEN 'credit' ELSE 'debit' END,
          NULLIF(btrim(_reference), ''), _payment, _source, _entry, _counterpart, auth.uid(), CASE WHEN _cur IS NOT NULL THEN _amount END, _r,
          _own = 0)   -- une réévaluation ne change pas le solde en devise : la banque n'en sait rien
  RETURNING id INTO _id;
  RETURN _id;
END $function$;

-- 5. Une contre-passation ne précède pas l'écriture qu'elle annule.
CREATE OR REPLACE FUNCTION public.reverse_journal_entry(_entry_id uuid, _reverse_date date DEFAULT CURRENT_DATE, _reason text DEFAULT 'Contre-passation'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  _document text;
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.reverse_entry') THEN
    RAISE EXCEPTION 'Droit requis : contre-passer une écriture (accounting.reverse_entry)' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bank_transactions t
              WHERE t.journal_entry_id = _entry_id AND t.tenant_id = public.get_user_tenant_id(auth.uid())) THEN
    RAISE EXCEPTION 'Cette écriture porte un mouvement de trésorerie : la contre-passer ici laisserait le solde de banque inchangé. Annulez le règlement dans son module, ou le mouvement dans Trésorerie → Transactions.'
      USING ERRCODE = 'QG023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = _entry_id AND e.tenant_id = public.get_user_tenant_id(auth.uid())) THEN
    _document := qerp_module_internal.journal_entry_document(_entry_id);
    IF _document IS NOT NULL THEN
      RAISE EXCEPTION 'Origine de cette écriture : %. La contre-passer ici laisserait la pièce ouverte et le compte collectif faux. Annulez la pièce dans son module, qui contre-passe son écriture.', _document
        USING ERRCODE = 'QG040';
    END IF;
  END IF;
  -- Une écriture en attente de transfert est retirée, pas contre-passée : sa date ne compte pas.
  IF EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = _entry_id AND e.tenant_id = public.get_user_tenant_id(auth.uid())
                AND e.status IN ('posted', 'consolidated') AND COALESCE(_reverse_date, CURRENT_DATE) < e.entry_date) THEN
    RAISE EXCEPTION 'La contre-passation ne peut pas être datée avant l''écriture du %',
      (SELECT to_char(e.entry_date, 'DD/MM/YYYY') FROM public.journal_entries e WHERE e.id = _entry_id) USING ERRCODE = 'QG040';
  END IF;
  RETURN qerp_module_internal.reverse_journal_entry($1, $2, $3);
END $function$;

-- 6. Compte remplacé : tout paramétrage qui comptabilise suit le remplaçant.
-- Les codes de compte écrits en clair (retenues, rubriques et cotisations de paie) suivent à la lecture : une version
-- de règles de paie figée n'est pas réécrite.
CREATE OR REPLACE FUNCTION public.resolve_gl_account(_tenant uuid, _code text)
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  WITH RECURSIVE found AS (
    SELECT g.id, g.is_active, g.replaced_by FROM public.gl_accounts g, (SELECT public.complete_gl_account_code(_tenant, btrim(_code)) AS c) x
     WHERE g.tenant_id = _tenant AND g.code IN (btrim(_code), x.c)
     ORDER BY g.is_header, (g.code = x.c) DESC LIMIT 1
  ), chain AS (
    SELECT f.id, f.is_active, f.replaced_by, 1 AS step FROM found f
    UNION ALL
    SELECT n.id, n.is_active, n.replaced_by, c.step + 1 FROM chain c JOIN public.gl_accounts n ON n.id = c.replaced_by AND n.tenant_id = _tenant
     WHERE NOT c.is_active AND c.step < 20
  )
  SELECT id FROM chain ORDER BY step DESC LIMIT 1
$function$;

CREATE OR REPLACE FUNCTION public.guard_tax_code_exigibility()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.exigibility = 'debit' THEN NEW.deferred_account_id := NULL; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.exigibility, NEW.deferred_account_id) IS NOT DISTINCT FROM (OLD.exigibility, OLD.deferred_account_id) THEN RETURN NEW; END IF;
    -- Un compte remplacé se suit : l'ancien est inactif et désigne le nouveau.
    IF NOT (NEW.exigibility = OLD.exigibility AND EXISTS (SELECT 1 FROM public.gl_accounts g
              WHERE g.id = OLD.deferred_account_id AND NOT g.is_active AND g.replaced_by = NEW.deferred_account_id))
       AND (EXISTS (SELECT 1 FROM public.ar_invoice_lines l JOIN public.ar_invoices i ON i.id = l.invoice_id WHERE l.tax_code_id = NEW.id AND i.journal_entry_id IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.ap_invoice_lines l JOIN public.ap_invoices i ON i.id = l.invoice_id WHERE l.tax_code_id = NEW.id AND i.journal_entry_id IS NOT NULL)) THEN
      RAISE EXCEPTION 'Le code TVA % a déjà servi : son exigibilité et son compte d''attente sont figés, créez un nouveau code', OLD.code
        USING ERRCODE = 'QG026';
    END IF;
  END IF;
  IF NEW.exigibility = 'receipt' THEN
    IF NEW.deferred_account_id IS NULL THEN
      RAISE EXCEPTION 'Un code TVA exigible à l''encaissement demande un compte d''attente' USING ERRCODE = 'QG026';
    END IF;
    IF NEW.rate <= 0 THEN
      RAISE EXCEPTION 'Un code TVA à taux nul n''a pas de TVA à différer' USING ERRCODE = 'QG026';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.gl_accounts a WHERE a.id = NEW.deferred_account_id AND a.tenant_id = NEW.tenant_id
                      AND a.is_active AND NOT a.is_header AND a.account_type IN ('asset', 'liability')) THEN
      RAISE EXCEPTION 'Le compte d''attente de la TVA doit être un compte de bilan de la société, actif et ouvert aux écritures' USING ERRCODE = 'QG026';
    END IF;
    IF NEW.deferred_account_id IS NOT DISTINCT FROM NEW.gl_account_id
       OR EXISTS (SELECT 1 FROM public.tenant_posting_accounts p WHERE p.tenant_id = NEW.tenant_id AND p.gl_account_id = NEW.deferred_account_id)
       OR EXISTS (SELECT 1 FROM public.posting_account_set_lines p WHERE p.tenant_id = NEW.tenant_id AND p.gl_account_id = NEW.deferred_account_id)
       OR EXISTS (SELECT 1 FROM public.tax_codes t WHERE t.tenant_id = NEW.tenant_id AND t.gl_account_id = NEW.deferred_account_id) THEN
      RAISE EXCEPTION 'Le compte d''attente de la TVA doit être réservé à cet usage : il sert déjà de compte de TVA ou de compte de comptabilisation'
        USING ERRCODE = 'QG026';
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_asset_acquisition_category()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.gl_asset_account_id IS DISTINCT FROM OLD.gl_asset_account_id
     -- Un compte remplacé se suit : l'ancien est inactif et désigne le nouveau.
     AND NOT EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.id = OLD.gl_asset_account_id AND NOT g.is_active AND g.replaced_by = NEW.gl_asset_account_id)
     AND EXISTS (
    SELECT 1 FROM public.assets a
     WHERE a.category_id = OLD.id AND a.tenant_id = OLD.tenant_id AND a.source_ap_invoice_line_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Ce compte d''immobilisation est utilisé par des acquisitions issues de factures fournisseurs.' USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $function$;

-- Appelée après la désactivation de l'ancien compte. Les lignes d'écriture, lettrages, budgets, avoirs et imports passés
-- gardent leur compte : ils racontent ce qui a été fait.
CREATE FUNCTION qerp_module_internal.redirect_gl_account(_tenant uuid, _old uuid, _new uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _n integer; _total integer := 0; _posting text := current_setting('qerp.ap_posting', true);
BEGIN
  IF EXISTS (SELECT 1 FROM public.bank_accounts b WHERE b.tenant_id = _tenant AND b.gl_account_id = _old)
     AND EXISTS (SELECT 1 FROM public.bank_accounts b WHERE b.tenant_id = _tenant AND b.gl_account_id = _new) THEN
    RAISE EXCEPTION 'Compte % : il est déjà celui d''un autre compte de trésorerie, chaque compte de trésorerie a le sien',
      (SELECT g.code FROM public.gl_accounts g WHERE g.id = _new) USING ERRCODE = 'QG019';
  END IF;
  UPDATE public.bank_accounts SET gl_account_id = _new WHERE tenant_id = _tenant AND gl_account_id = _old;
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  UPDATE public.tax_codes SET gl_account_id = CASE WHEN gl_account_id = _old THEN _new ELSE gl_account_id END,
         deferred_account_id = CASE WHEN deferred_account_id = _old THEN _new ELSE deferred_account_id END
   WHERE tenant_id = _tenant AND _old IN (gl_account_id, deferred_account_id);
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  UPDATE public.asset_categories SET gl_asset_account_id = CASE WHEN gl_asset_account_id = _old THEN _new ELSE gl_asset_account_id END,
         gl_depreciation_account_id = CASE WHEN gl_depreciation_account_id = _old THEN _new ELSE gl_depreciation_account_id END,
         gl_expense_account_id = CASE WHEN gl_expense_account_id = _old THEN _new ELSE gl_expense_account_id END
   WHERE tenant_id = _tenant AND _old IN (gl_asset_account_id, gl_depreciation_account_id, gl_expense_account_id);
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  UPDATE public.expense_categories SET gl_account_id = _new WHERE tenant_id = _tenant AND gl_account_id = _old;
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  UPDATE public.bank_statement_rules SET gl_account_id = _new WHERE tenant_id = _tenant AND gl_account_id = _old;
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  UPDATE public.treasury_settings SET match_difference_account_id = CASE WHEN match_difference_account_id = _old THEN _new ELSE match_difference_account_id END,
         cash_shortage_account_id = CASE WHEN cash_shortage_account_id = _old THEN _new ELSE cash_shortage_account_id END,
         cash_surplus_account_id = CASE WHEN cash_surplus_account_id = _old THEN _new ELSE cash_surplus_account_id END
   WHERE tenant_id = _tenant AND _old IN (match_difference_account_id, cash_shortage_account_id, cash_surplus_account_id);
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  UPDATE public.stock_adjustment_reasons SET account_id = _new WHERE tenant_id = _tenant AND account_id = _old;
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  UPDATE public.inventory_settings SET opening_counterpart_account_id = _new WHERE tenant_id = _tenant AND opening_counterpart_account_id = _old;
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  UPDATE public.gl_recurring_entries r SET lines = (
      SELECT jsonb_agg(CASE WHEN l.value ->> 'account_id' = _old::text THEN jsonb_set(l.value, '{account_id}', to_jsonb(_new::text)) ELSE l.value END ORDER BY l.ordinality)
        FROM jsonb_array_elements(r.lines) WITH ORDINALITY l)
   WHERE r.tenant_id = _tenant AND r.lines @> jsonb_build_array(jsonb_build_object('account_id', _old));
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  -- Le classement particulier d'un compte dans un état financier vaut aussi pour son remplaçant.
  INSERT INTO public.tenant_report_line_accounts (tenant_id, layout_code, account_id, line_code)
  SELECT x.tenant_id, x.layout_code, _new, x.line_code FROM public.tenant_report_line_accounts x
   WHERE x.tenant_id = _tenant AND x.account_id = _old ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  -- Factures pas encore comptabilisées ; les montants des lignes ne changent pas.
  UPDATE public.ar_invoice_lines l SET revenue_account_id = _new
    FROM public.ar_invoices i WHERE i.id = l.invoice_id AND i.tenant_id = _tenant AND i.status = 'draft' AND l.revenue_account_id = _old;
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  PERFORM set_config('qerp.ap_posting', 'on', true);
  UPDATE public.ap_invoice_lines l SET expense_account_id = _new
    FROM public.ap_invoices i WHERE i.id = l.invoice_id AND i.tenant_id = _tenant AND i.approval_status <> 'approved'
     AND i.journal_entry_id IS NULL AND l.expense_account_id = _old;
  GET DIAGNOSTICS _n = ROW_COUNT; _total := _total + _n;
  PERFORM set_config('qerp.ap_posting', COALESCE(_posting, ''), true);
  RETURN _total;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.redirect_gl_account(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION qerp_module_internal.replace_gl_account(_account_id uuid, _new_code text, _new_name text, _new_type text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.require_chart_right();
  _old public.gl_accounts%ROWTYPE;
  _new uuid;
  _fw text := public.chart_framework(_tenant);
  _pattern text;
  _target public.gl_accounts%ROWTYPE;
  _type text;
  _ref public.framework_reference_accounts%ROWTYPE;
BEGIN
  SELECT * INTO _old FROM public.gl_accounts WHERE id = _account_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Compte introuvable dans la société active' USING ERRCODE = 'QG019'; END IF;
  IF public.quality_rule_severity(_tenant, _fw, 'CODE_FORMAT') = 'error' THEN
    _pattern := qerp_module_internal.gl_account_code_pattern(_tenant);
  END IF;
  _new_code := public.complete_gl_account_code(_tenant, btrim(_new_code));
  IF COALESCE(btrim(_new_code), '') = '' OR (_pattern IS NOT NULL AND _new_code !~ _pattern) THEN
    RAISE EXCEPTION 'Code du compte de remplacement invalide' USING ERRCODE = 'QG019';
  END IF;
  IF _new_code = _old.code THEN RAISE EXCEPTION 'Le compte de remplacement doit avoir un autre code' USING ERRCODE = 'QG019'; END IF;
  SELECT * INTO _target FROM public.gl_accounts WHERE tenant_id = _tenant AND code = _new_code;
  _new := _target.id;
  IF _target.is_header OR _target.posting_mode = 'blocked' THEN
    RAISE EXCEPTION 'Compte % : compte de regroupement ou bloqué, il ne reçoit pas d''écriture et ne remplace aucun compte', _new_code USING ERRCODE = 'QG019';
  END IF;
  -- Le remplaçant garde le type du compte, sauf si ce type contredit le référentiel : le remplacement le corrige.
  _type := COALESCE(_target.account_type, _new_type);
  _ref := public.framework_reference_of(_fw, _old.code);
  IF _type <> _old.account_type
     AND (_ref.code IS NULL OR _old.account_type IS NOT DISTINCT FROM _ref.account_type
          OR (_ref.account_type IS NULL AND _old.account_type = ANY (COALESCE(_ref.allowed_types, ARRAY['asset', 'liability'])))) THEN
    RAISE EXCEPTION 'Le compte % et son remplaçant % n''ont pas le même type : choisissez un compte de même type', _old.code, _new_code
      USING ERRCODE = 'QG019';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bank_accounts b JOIN public.framework_role_expectations x ON x.framework_code = _fw
                AND x.role_code = CASE b.account_type WHEN 'cash' THEN 'CASH' WHEN 'mobile_money' THEN 'MOBILE_MONEY' ELSE 'BANK' END
              WHERE b.tenant_id = _tenant AND b.gl_account_id = _old.id AND NOT EXISTS (SELECT 1 FROM unnest(x.prefixes) p WHERE _new_code LIKE p || '%')) THEN
    RAISE EXCEPTION 'Le compte % est celui d''un compte de trésorerie : son remplaçant % doit être un compte de trésorerie du même genre', _old.code, _new_code
      USING ERRCODE = 'QG019';
  END IF;
  IF _new IS NULL THEN
    IF _new_type IS NULL OR _new_type NOT IN ('asset', 'liability', 'equity', 'revenue', 'expense') THEN
      RAISE EXCEPTION 'Type du compte de remplacement requis' USING ERRCODE = 'QG019';
    END IF;
    INSERT INTO public.gl_accounts (tenant_id, code, name, account_type)
    VALUES (_tenant, _new_code, COALESCE(NULLIF(btrim(_new_name), ''), _old.name), _new_type) RETURNING id INTO _new;
  ELSE
    UPDATE public.gl_accounts SET is_active = true, replaced_by = NULL WHERE id = _new AND NOT is_active;
  END IF;
  UPDATE public.tenant_posting_accounts SET gl_account_id = _new, updated_at = now(), updated_by = auth.uid()
   WHERE tenant_id = _tenant AND gl_account_id = _old.id;
  -- V105 : les jeux de comptes suivent le compte remplacé.
  UPDATE public.posting_account_set_lines SET gl_account_id = _new, updated_at = now(), updated_by = auth.uid()
   WHERE tenant_id = _tenant AND gl_account_id = _old.id;
  UPDATE public.gl_accounts SET replaced_by = _new, is_active = false WHERE id = _old.id;
  PERFORM qerp_module_internal.redirect_gl_account(_tenant, _old.id, _new);
  RETURN _new;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.apply_chart_migration(_migration uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _mig public.chart_migrations%ROWTYPE;
  _m public.chart_mappings%ROWTYPE;
  _p record; _entry uuid; _created int := 0; _replaced int := 0; _roles int := 0; _lines int := 0; _n int;
  _main uuid; _fw text;
BEGIN
  SELECT * INTO _mig FROM public.chart_migrations WHERE id = _migration AND tenant_id = public.get_user_tenant_id(auth.uid()) FOR UPDATE;
  IF _mig.id IS NULL THEN RAISE EXCEPTION 'Migration introuvable' USING ERRCODE = 'QG022'; END IF;
  _m := public.chart_migration_mapping(_mig.mapping_id);
  IF _mig.status <> 'simulated' THEN RAISE EXCEPTION 'Seule une simulation en cours s''applique (état : %)', _mig.status USING ERRCODE = 'QG022'; END IF;
  IF (public.chart_import_setting(_mig.tenant_id)).migration_second_person AND _mig.simulated_by = auth.uid() THEN
    RAISE EXCEPTION 'Séparation des tâches : la migration est appliquée par une autre personne que celle qui l''a simulée' USING ERRCODE = 'QG022';
  END IF;
  IF _mig.blocking > 0 THEN RAISE EXCEPTION 'Simulation avec % anomalie(s) bloquante(s) : corriger puis simuler à nouveau', _mig.blocking USING ERRCODE = 'QG022'; END IF;
  IF public.chart_migration_plan_json(_mig.mapping_id, _mig.migration_date) IS DISTINCT FROM _mig.plan THEN
    RAISE EXCEPTION 'Le plan ou les soldes ont changé depuis la simulation : simuler à nouveau' USING ERRCODE = 'QG022';
  END IF;
  PERFORM public.assert_fiscal_period_open(_mig.tenant_id, _mig.migration_date, 'GL');

  -- Comptes cibles.
  FOR _p IN SELECT DISTINCT target_code, target_name, target_type, source_code FROM public.chart_migration_plan(_mig.mapping_id, _mig.migration_date)
             WHERE action = 'create' LOOP
    IF NOT EXISTS (SELECT 1 FROM public.gl_accounts WHERE tenant_id = _mig.tenant_id AND code = _p.target_code) THEN
      INSERT INTO public.gl_accounts (tenant_id, code, name, account_type)
      VALUES (_mig.tenant_id, _p.target_code, _p.target_name,
              COALESCE(_p.target_type, (SELECT g.account_type FROM public.gl_accounts g WHERE g.tenant_id = _mig.tenant_id AND g.code = _p.source_code)));
      _created := _created + 1;
    END IF;
  END LOOP;
  UPDATE public.gl_accounts t SET is_active = true
   WHERE t.tenant_id = _mig.tenant_id AND NOT t.is_active AND t.replaced_by IS NULL
     AND t.code IN (SELECT p.target_code FROM public.chart_migration_plan(_mig.mapping_id, _mig.migration_date) p WHERE p.action = 'reuse');

  -- Écriture OD de reclassement (une seule, datée).
  IF EXISTS (SELECT 1 FROM public.chart_migration_plan(_mig.mapping_id, _mig.migration_date) WHERE action <> 'same' AND moved <> 0) THEN
    INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
    VALUES (_mig.tenant_id, 'JE-MIG-' || to_char(now(), 'YYYYMMDD') || '-' || substr(gen_random_uuid()::text, 1, 6), _mig.migration_date,
            'Migration du plan comptable — ' || _mig.reason, 'reclassification', 'draft', auth.uid())
    RETURNING id INTO _entry;
    FOR _p IN SELECT p.*, t.id AS tid FROM public.chart_migration_plan(_mig.mapping_id, _mig.migration_date) p
               JOIN public.gl_accounts t ON t.tenant_id = _mig.tenant_id AND t.code = p.target_code
              WHERE p.action <> 'same' AND p.moved <> 0 LOOP
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry, _p.tid, GREATEST(_p.moved, 0), GREATEST(-_p.moved, 0), 'Migration depuis ' || _p.source_code),
             (_entry, _p.source_account_id, GREATEST(-_p.moved, 0), GREATEST(_p.moved, 0), 'Migration vers ' || _p.target_code);
      _lines := _lines + 2;
    END LOOP;
    UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  END IF;

  -- Rôles redirigés, anciens comptes conservés, désactivés, reliés à la cible principale (clé la plus forte).
  FOR _p IN SELECT DISTINCT p.source_account_id FROM public.chart_migration_plan(_mig.mapping_id, _mig.migration_date) p WHERE p.action <> 'same' LOOP
    SELECT t.id INTO _main FROM public.chart_migration_plan(_mig.mapping_id, _mig.migration_date) p
      JOIN public.gl_accounts t ON t.tenant_id = _mig.tenant_id AND t.code = p.target_code
     WHERE p.source_account_id = _p.source_account_id ORDER BY p.ratio DESC, p.target_code LIMIT 1;
    UPDATE public.tenant_posting_accounts SET gl_account_id = _main, updated_at = now(), updated_by = auth.uid()
     WHERE tenant_id = _mig.tenant_id AND gl_account_id = _p.source_account_id;
    GET DIAGNOSTICS _n = ROW_COUNT; _roles := _roles + _n;
    -- V105 : les jeux de comptes suivent la migration du plan.
    UPDATE public.posting_account_set_lines SET gl_account_id = _main, updated_at = now(), updated_by = auth.uid()
     WHERE tenant_id = _mig.tenant_id AND gl_account_id = _p.source_account_id;
    GET DIAGNOSTICS _n = ROW_COUNT; _roles := _roles + _n;
    UPDATE public.gl_accounts SET replaced_by = _main, is_active = false WHERE id = _p.source_account_id;
    PERFORM qerp_module_internal.redirect_gl_account(_mig.tenant_id, _p.source_account_id, _main);
    _replaced := _replaced + 1;
  END LOOP;

  -- Référentiel du plan opérationnel et de la société.
  _fw := COALESCE(_m.target_framework, (SELECT c.framework_code FROM public.charts c WHERE c.id = _m.target_chart_id));
  IF _fw IS NOT NULL THEN
    UPDATE public.charts SET framework_code = _fw, updated_at = now(),
           framework_version = (SELECT v.version FROM public.framework_versions v WHERE v.framework_code = _fw AND v.status = 'published' ORDER BY v.effective_from DESC LIMIT 1)
     WHERE id = public.operational_chart_id(_mig.tenant_id);
    INSERT INTO public.tenant_accounting_settings (tenant_id, framework_code, applied_by) VALUES (_mig.tenant_id, _fw, auth.uid())
    ON CONFLICT (tenant_id) DO UPDATE SET framework_code = EXCLUDED.framework_code, applied_at = now(), applied_by = EXCLUDED.applied_by;
  END IF;

  UPDATE public.chart_migrations SET status = 'applied', applied_by = auth.uid(), applied_at = now(), entry_id = _entry WHERE id = _migration;
  RETURN jsonb_build_object('comptes_crees', _created, 'comptes_remplaces', _replaced, 'roles_rediriges', _roles,
                            'lignes_reclassement', _lines, 'ecriture', _entry, 'referentiel', _fw);
END $function$;

CREATE OR REPLACE FUNCTION public.chart_migration_plan(_mapping uuid, _date date)
 RETURNS TABLE(source_account_id uuid, source_code text, source_name text, target_code text, target_name text, target_type text, target_account_id uuid, ratio numeric, action text, balance numeric, moved numeric, roles text, problem text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH m AS (SELECT * FROM public.chart_mappings WHERE id = _mapping),
  l AS (
    SELECT cl.*, public.complete_gl_account_code(g.tenant_id, cl.target_code) AS tcode, g.code AS scode, g.name AS sname, g.account_type AS stype,
           row_number() OVER (PARTITION BY cl.source_account_id ORDER BY cl.ratio, cl.target_code) AS rang,
           count(*) OVER (PARTITION BY cl.source_account_id) AS nb
      FROM public.chart_mapping_lines cl JOIN m ON m.id = cl.mapping_id
      JOIN public.gl_accounts g ON g.id = cl.source_account_id
     WHERE cl.status = 'validated'),
  s AS (
    SELECT j.account_id, sum(j.debit - j.credit) AS solde
      FROM public.journal_lines j JOIN public.journal_entries e ON e.id = j.entry_id JOIN m ON m.tenant_id = e.tenant_id
     WHERE e.status IN ('posted', 'reversed') AND e.entry_date <= _date
     GROUP BY j.account_id)
  SELECT l.source_account_id, l.scode, l.sname, l.tcode, l.target_name, l.target_type, t.id, l.ratio,
         CASE WHEN l.tcode = l.scode THEN 'same' WHEN t.id IS NULL THEN 'create' ELSE 'reuse' END,
         COALESCE(s.solde, 0),
         CASE WHEN l.tcode = l.scode THEN 0
              WHEN l.rang < l.nb THEN round(COALESCE(s.solde, 0) * l.ratio / 100, 2)
              ELSE COALESCE(s.solde, 0) - COALESCE((SELECT sum(round(COALESCE(s.solde, 0) * o.ratio / 100, 2)) FROM l o
                                                     WHERE o.source_account_id = l.source_account_id AND o.rang < l.nb), 0) END,
         (SELECT string_agg(p.role_code, ', ' ORDER BY p.role_code) FROM public.tenant_posting_accounts p WHERE p.gl_account_id = l.source_account_id AND l.tcode <> l.scode AND l.rang = l.nb),
         CASE WHEN t.id IS NOT NULL AND t.is_header AND l.tcode <> l.scode THEN 'Cible ' || l.tcode || ' : compte de regroupement'
              WHEN t.id IS NOT NULL AND t.posting_mode = 'blocked' AND l.tcode <> l.scode THEN 'Cible ' || l.tcode || ' : imputation bloquée'
              WHEN t.id IS NOT NULL AND t.replaced_by IS NOT NULL THEN 'Cible ' || l.tcode || ' : compte déjà remplacé'
              -- D'un référentiel à l'autre un compte de bilan peut changer de côté, jamais devenir une charge ou un produit.
              WHEN l.tcode <> l.scode AND replace(replace(l.stype, 'liability', 'asset'), 'equity', 'asset')
                   <> replace(replace(COALESCE(t.account_type, l.target_type, l.stype), 'liability', 'asset'), 'equity', 'asset')
                THEN 'Cible ' || l.tcode || ' : type différent du compte ' || l.scode
              WHEN l.tcode <> l.scode AND l.rang = l.nb AND EXISTS (SELECT 1 FROM public.bank_accounts b WHERE b.gl_account_id = l.source_account_id)
                   AND (EXISTS (SELECT 1 FROM public.bank_accounts b WHERE b.gl_account_id = t.id)
                        OR EXISTS (SELECT 1 FROM l o JOIN public.bank_accounts b ON b.gl_account_id = o.source_account_id
                                    WHERE o.tcode = l.tcode AND o.rang = o.nb AND o.source_account_id <> l.source_account_id))
                THEN 'Cible ' || l.tcode || ' : déjà celle d''un autre compte de trésorerie'
         END
    FROM l
    CROSS JOIN m
    LEFT JOIN public.gl_accounts t ON t.tenant_id = m.tenant_id AND t.code = l.tcode
    LEFT JOIN s ON s.account_id = l.source_account_id
   ORDER BY l.scode, l.rang
$function$;

-- Rapprochements de trésorerie : les écritures d'avant le remplacement sont sur l'ancien compte.
CREATE OR REPLACE FUNCTION public.treasury_reconciliation_gaps(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(bank_account_id uuid, account_name text, gl_code text, kind text, entry_date date, piece_number text, description text, source text, ledger_amount numeric, treasury_amount numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH b AS (
    SELECT x.id, x.name, x.gl_account_id, g.code, COALESCE(x.opening_base_amount, x.opening_balance) AS opening_balance, x.opening_date FROM public.bank_accounts x JOIN public.gl_accounts g ON g.id = x.gl_account_id
     WHERE x.tenant_id = public.get_user_tenant_id(auth.uid())
  ),
  -- Écritures d'origine : celles regroupées par le passage au grand livre comptent, leur écriture regroupée non.
  gl AS (
    SELECT b.id AS account, je.id AS entry, je.entry_date, je.piece_number, je.description, je.source, SUM(l.debit - l.credit) AS montant
      FROM b JOIN public.journal_lines l ON l.account_id = ANY (public.gl_accounts_with_predecessors(ARRAY[b.gl_account_id])) JOIN public.journal_entries je ON je.id = l.entry_id
     WHERE je.tenant_id = public.get_user_tenant_id(auth.uid()) AND je.entry_date <= _as_of
       AND je.status IN ('posted', 'reversed', 'consolidated', 'pending')
       AND NOT EXISTS (SELECT 1 FROM public.gl_transfer_links k WHERE k.consolidated_entry_id = je.id)
     GROUP BY 1, 2, 3, 4, 5, 6
  ),
  tr AS (
    SELECT t.bank_account_id AS account, t.journal_entry_id AS entry, CASE WHEN t.journal_entry_id IS NULL THEN t.id END AS seul,
           MIN(t.transaction_date) AS d, MIN(t.description) AS description, MIN(t.source) AS source, SUM(COALESCE(t.base_amount, t.amount)) AS montant
      FROM public.bank_transactions t JOIN b ON b.id = t.bank_account_id WHERE t.transaction_date <= _as_of GROUP BY 1, 2, 3
  ),
  ecarts AS (
    SELECT COALESCE(gl.account, tr.account) AS account,
           CASE WHEN tr.account IS NULL THEN 'ledger_only' WHEN gl.account IS NULL THEN 'treasury_only' ELSE 'amount' END AS kind,
           COALESCE(gl.entry_date, tr.d) AS d, gl.piece_number, COALESCE(gl.description, tr.description) AS description,
           COALESCE(gl.source, tr.source) AS source, COALESCE(gl.montant, 0) AS g, COALESCE(tr.montant, 0) AS t
      FROM gl FULL JOIN tr ON tr.account = gl.account AND tr.entry = gl.entry
     WHERE round(COALESCE(gl.montant, 0) - COALESCE(tr.montant, 0), 2) <> 0
    UNION ALL
    SELECT b.id, 'opening', b.opening_date, NULL, NULL, NULL, 0, b.opening_balance FROM b
     WHERE COALESCE(b.opening_balance, 0) <> 0 AND (b.opening_date IS NULL OR b.opening_date <= _as_of)
  )
  SELECT b.id, b.name, b.code, e.kind, e.d, e.piece_number, e.description, e.source, round(e.g, 2), round(e.t, 2)
    FROM ecarts e JOIN b ON b.id = e.account
   WHERE abs((SELECT SUM(x.g - x.t) FROM ecarts x WHERE x.account = e.account)) > (SELECT s.subledger_tolerance FROM public.gl_control_setting() s)
   ORDER BY b.name, e.d NULLS FIRST, e.piece_number
$function$;

CREATE OR REPLACE FUNCTION public.gl_subledger_reconciliation_ledgers(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  s AS (SELECT * FROM public.gl_control_setting()),
  gl AS (
    SELECT l.account_id, SUM(l.debit - l.credit) AS solde
      FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id, t
     WHERE je.tenant_id = t.id AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of
     GROUP BY l.account_id
  ),
  pend AS (
    SELECT l.account_id, SUM(l.debit - l.credit) AS solde
      FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id, t
     WHERE je.tenant_id = t.id AND je.status = 'pending' AND je.entry_date <= _as_of
     GROUP BY l.account_id
  ),
  r AS (
    SELECT 'AR'::text AS area, 'Clients : factures ouvertes − crédits non imputés / comptes clients'::text AS label,
      (SELECT COALESCE(SUM(i.total - COALESCE(i.amount_paid, 0) + COALESCE(ap.encaisse, 0)), 0) FROM public.ar_invoices i
        LEFT JOIN LATERAL (SELECT SUM(x.amount) AS encaisse FROM public.payments x WHERE x.ar_invoice_id = i.id AND x.payment_date > _as_of) ap ON true, t
        WHERE i.tenant_id = t.id AND i.status NOT IN ('draft', 'cancelled') AND i.invoice_date <= _as_of)
      - (SELECT COALESCE(SUM(c.total - c.amount_allocated - c.amount_refunded
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_credit_note_id = c.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ar_customer_refunds x WHERE x.credit_note_id = c.id AND x.refund_date > _as_of), 0)), 0) FROM public.ar_credit_notes c, t
          WHERE c.tenant_id = t.id AND c.credit_date <= _as_of) AS subledger,
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('AR_RECEIVABLE'))) AS ledger,
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('AR_RECEIVABLE'))) AS pending,
      'Comptes du rôle « Compte clients » (défaut et jeux de comptes).'::text AS detail
    UNION ALL
    SELECT 'ADVANCES', 'Acomptes clients non imputés / comptes d''avances',
      (SELECT COALESCE(SUM(a.amount - a.amount_applied - a.amount_refunded
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_advance_id = a.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ar_customer_refunds x WHERE x.advance_id = a.id AND x.refund_date > _as_of), 0)), 0) FROM public.ar_customer_advances a, t
        WHERE a.tenant_id = t.id AND a.received_date <= _as_of),
      -(SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('CUSTOMER_ADVANCE'))),
      -(SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('CUSTOMER_ADVANCE'))),
      'Solde créditeur des comptes du rôle « Avances clients ».'
    UNION ALL
    SELECT 'AP', 'Fournisseurs : factures approuvées non payées − avoirs non imputés / comptes fournisseurs',
      (SELECT COALESCE(SUM(i.total - COALESCE(i.amount_paid, 0) + COALESCE(ap.paye, 0)), 0) FROM public.ap_invoices i
        LEFT JOIN LATERAL (SELECT SUM(x.amount) AS paye FROM public.payments x WHERE x.ap_invoice_id = i.id AND x.payment_date > _as_of) ap ON true, t
        WHERE i.tenant_id = t.id AND i.approval_status = 'approved' AND COALESCE(i.posting_date, i.invoice_date) <= _as_of)
      - (SELECT COALESCE(SUM(c.total - c.amount_allocated - c.amount_refunded
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_ap_credit_note_id = c.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ap_supplier_refunds x WHERE x.credit_note_id = c.id AND x.refund_date > _as_of), 0)), 0) FROM public.ap_credit_notes c, t
          WHERE c.tenant_id = t.id AND c.credit_date <= _as_of),
      -(SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      -(SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      'Solde créditeur des comptes du rôle « Compte fournisseurs ».'
    UNION ALL
    SELECT 'AP_ADVANCES', 'Avances fournisseurs non imputées / comptes d''avances versées',
      (SELECT COALESCE(SUM(a.amount - a.amount_applied - a.amount_refunded
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_supplier_advance_id = a.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ap_supplier_refunds x WHERE x.advance_id = a.id AND x.refund_date > _as_of), 0)), 0)
         FROM public.ap_supplier_advances a, t WHERE a.tenant_id = t.id AND a.paid_date <= _as_of),
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('SUPPLIER_ADVANCE'))),
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('SUPPLIER_ADVANCE'))),
      'Solde débiteur des comptes du rôle « Avances fournisseurs ».'
    UNION ALL
    SELECT 'TRE', 'Trésorerie : ' || b.name || ' / compte ' || g.code,
      bs.solde, COALESCE((SELECT SUM(gl.solde) FROM gl WHERE gl.account_id = ANY (public.gl_accounts_with_predecessors(ARRAY[b.gl_account_id]))), 0),
      COALESCE((SELECT SUM(p.solde) FROM pend p WHERE p.account_id = ANY (public.gl_accounts_with_predecessors(ARRAY[b.gl_account_id]))), 0),
      CASE WHEN COALESCE(b.opening_balance, 0) <> 0
           THEN format('Solde du compte de trésorerie (dont solde d''ouverture %s, à comptabiliser par écriture d''à-nouveau si ce n''est pas fait).', b.opening_balance)
           ELSE 'Solde du compte de trésorerie et de son compte du plan, à la même date.' END
      FROM public.bank_accounts b JOIN public.gl_accounts g ON g.id = b.gl_account_id
      CROSS JOIN LATERAL (SELECT public.treasury_book_value_at(b.id, _as_of) AS solde) bs, t
     WHERE b.tenant_id = t.id AND (b.is_active OR bs.solde <> 0)
    UNION ALL
    SELECT 'STK', 'Stock : valeur comptable / comptes de stock et de stock en route',
      (SELECT COALESCE(SUM(v.stock_value), 0) FROM public.stock_account_values(_as_of) v),
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))
          OR gl.account_id IN (SELECT public.posting_role_accounts('GOODS_IN_TRANSIT'))),
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))
          OR p.account_id IN (SELECT public.posting_role_accounts('GOODS_IN_TRANSIT'))),
      CASE WHEN NOT perm.permanent
             THEN 'Inventaire intermittent : le compte de stock ne bouge qu''à l''inventaire, la comparaison n''a pas de sens.'
           ELSE 'Valeur des articles stockés à cette date ; grand livre : rôles « Stock » et « Stock en route ».'
             || COALESCE((SELECT ' Écart par compte : ' || string_agg(x.code || ' ' || round(x.difference, 2), ' ; ' ORDER BY x.code) || '.'
                            FROM public.stock_account_reconciliation(_as_of) x, s WHERE abs(x.difference) > s.subledger_tolerance), '') END
      FROM (SELECT public.stock_permanent_at(_as_of) AS permanent) perm
  )
  SELECT r.area, r.label, round(r.subledger, 2), round(r.ledger, 2), round(r.subledger - r.ledger, 2),
         CASE WHEN r.area = 'STK' AND NOT public.stock_permanent_at(_as_of) THEN 'info'
              -- Deux comptes de stock dont les écarts se compensent ne concordent pas.
              WHEN r.area = 'STK' AND EXISTS (SELECT 1 FROM public.stock_account_reconciliation(_as_of) x WHERE abs(x.difference) > s.subledger_tolerance)
                THEN 'warning'
              WHEN abs(round(r.subledger - r.ledger, 2)) <= s.subledger_tolerance THEN 'pass'
              WHEN r.pending <> 0 AND abs(round(r.subledger - r.ledger - r.pending, 2)) <= s.subledger_tolerance THEN 'pending'
              ELSE 'warning' END,
         r.detail || CASE WHEN r.pending <> 0 THEN format(' Dont %s en attente de transfert au grand livre.', round(r.pending, 2)) ELSE '' END
    FROM r, s, t
   WHERE NOT (('RECON_' || r.area) = ANY (s.disabled_checks))
$function$;
