-- V421 — Grand livre + Trésorerie : un mouvement s'annule des deux côtés, et la concordance compare la même date.
-- Audit : docs/audit-erp/53-grand-livre-et-tresorerie.md (défauts reproduits le 21/12/2026).
--
--   T1. reverse_journal_entry (contre-passation depuis le grand livre) n'exigeait AUCUN droit : un « Lecteur »
--       contre-passait une écriture comptabilisée. Droit accounting.reverse_entry (administrateur, comptable).
--   T2. Contre-passée depuis le grand livre, une écriture de trésorerie laissait le solde de banque inchangé : écart
--       définitif. Le grand livre la refuse et renvoie au module d'origine ; reverse_treasury_movement annule un
--       mouvement manuel, un virement interne ou une ligne de relevé comptabilisée, des deux côtés, droit
--       treasury.reverse_txn (administrateur, responsable trésorerie, administrateur cash).
--   T3. gl_subledger_reconciliation(date) comparait l'auxiliaire d'AUJOURD'HUI au grand livre À LA DATE : la liste de
--       clôture d'un mois passé annonçait de faux écarts (trésorerie, clients, acomptes, fournisseurs).
--   T4. Un écart de trésorerie n'indiquait pas les écritures en cause : treasury_reconciliation_gaps(date) les liste.
--
-- Références : SAP FB08 (une pièce venue d'un autre module s'annule dans ce module), Sage 300 Bank Services
-- « Reverse Transactions » (annulation dans la banque, avec motif, qui passe l'écriture au grand livre).

-- ─── 1. Droits ───
INSERT INTO public.erp_permission_catalog (code, module, action, label) VALUES
  ('accounting.reverse_entry', 'accounting', 'reverse_entry', 'Contre-passer une écriture comptabilisée'),
  ('treasury.reverse_txn', 'treasury', 'reverse_txn', 'Annuler un mouvement de trésorerie')
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.erp_system_role_permissions (role_code, permission_code) VALUES
  ('admin', 'accounting.reverse_entry'), ('accountant', 'accounting.reverse_entry'),
  ('admin', 'treasury.reverse_txn'), ('treasury_manager', 'treasury.reverse_txn'), ('cash_admin', 'treasury.reverse_txn')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions (role_id, permission_code)
SELECT r.id, p.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code = r.code
 WHERE r.is_system AND p.permission_code IN ('accounting.reverse_entry', 'treasury.reverse_txn')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

-- ─── 2. Annulation ───
ALTER TABLE public.bank_transactions
  ADD COLUMN reversal_of uuid REFERENCES public.bank_transactions(id),
  ADD COLUMN reversal_reason text;
CREATE UNIQUE INDEX bank_transactions_reversal_once ON public.bank_transactions (reversal_of) WHERE reversal_of IS NOT NULL;
CREATE INDEX IF NOT EXISTS bank_transactions_journal_entry ON public.bank_transactions (journal_entry_id) WHERE journal_entry_id IS NOT NULL;
COMMENT ON COLUMN public.bank_transactions.reversal_of IS 'Mouvement annulé par celui-ci (V421)';

-- Les modules (règlements, paie, TVA, immobilisations…) contrôlent leur propre droit puis contre-passent : ils
-- appellent désormais le corps interne. La fonction publique devient la seule porte de l'utilisateur du grand livre.
DO $$
DECLARE _f record;
BEGIN
  FOR _f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname IN ('public', 'qerp_module_internal') AND p.proname <> 'reverse_journal_entry'
               AND p.prosrc LIKE '%public.reverse_journal_entry(%' LOOP
    EXECUTE replace(pg_get_functiondef(_f.oid), 'public.reverse_journal_entry(', 'qerp_module_internal.reverse_journal_entry(');
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.reverse_journal_entry(_entry_id uuid, _reverse_date date DEFAULT CURRENT_DATE, _reason text DEFAULT 'Contre-passation')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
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
  RETURN qerp_module_internal.reverse_journal_entry($1, $2, $3);
END $$;

CREATE FUNCTION qerp_module_internal.reverse_treasury_movement(_transaction uuid, _date date, _reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _t public.bank_transactions%ROWTYPE; _m public.bank_transactions%ROWTYPE;
  _d date := COALESCE(_date, CURRENT_DATE); _motif text := btrim(COALESCE(_reason, '')); _rev uuid; _new uuid; _last date; _repair date;
BEGIN
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'treasury.reverse_txn') THEN
    RAISE EXCEPTION 'Droit requis : annuler un mouvement de trésorerie (treasury.reverse_txn)' USING ERRCODE = '42501';
  END IF;
  IF _motif = '' THEN RAISE EXCEPTION 'Motif d''annulation obligatoire' USING ERRCODE = 'QG023'; END IF;
  SELECT * INTO _t FROM public.bank_transactions WHERE id = _transaction AND tenant_id = _tenant;
  IF _t.id IS NULL THEN RAISE EXCEPTION 'Mouvement de trésorerie introuvable' USING ERRCODE = 'QG023'; END IF;
  IF _t.source NOT IN ('manual', 'transfer', 'statement') OR _t.payment_id IS NOT NULL THEN
    RAISE EXCEPTION 'Ce mouvement vient d''une pièce (règlement, acompte, note de frais, paie) : annulez la pièce dans son module' USING ERRCODE = 'QG023';
  END IF;
  IF _t.journal_entry_id IS NULL THEN RAISE EXCEPTION 'Mouvement sans écriture comptable : il ne peut pas être annulé ici' USING ERRCODE = 'QG023'; END IF;
  -- Un virement a deux mouvements sur une seule écriture : ils s'annulent ensemble, verrouillés dans le même ordre.
  FOR _m IN SELECT * FROM public.bank_transactions WHERE journal_entry_id = _t.journal_entry_id AND tenant_id = _tenant ORDER BY id FOR UPDATE LOOP
    IF _m.reversal_of IS NOT NULL OR EXISTS (SELECT 1 FROM public.bank_transactions r WHERE r.reversal_of = _m.id) THEN
      RAISE EXCEPTION 'Mouvement déjà annulé' USING ERRCODE = 'QG023';
    END IF;
    IF _m.is_reconciled OR EXISTS (SELECT 1 FROM public.bank_statement_lines l WHERE l.matched_transaction_id = _m.id) THEN
      RAISE EXCEPTION 'Mouvement rapproché d''une ligne de relevé : la banque l''a exécuté. Détachez la ligne dans Trésorerie → Contrôle si le rapprochement est faux ; si c''est la contrepartie qui est fausse, reclassez-la par une opération diverse.' USING ERRCODE = 'QG023';
    END IF;
    _last := GREATEST(_last, _m.transaction_date);
  END LOOP;
  -- Régularisation : écriture contre-passée depuis le grand livre avant V421. La banque suit, à la même date, sans
  -- seconde contre-passation (celle-ci porte le numéro « REV-<écriture>-… »).
  SELECT r.id, r.entry_date INTO _rev, _repair FROM public.journal_entries o JOIN public.journal_entries r
      ON r.tenant_id = o.tenant_id AND r.source = 'reversal' AND starts_with(r.entry_number, 'REV-' || o.entry_number || '-')
   WHERE o.id = _t.journal_entry_id AND o.status = 'reversed' ORDER BY r.created_at DESC LIMIT 1;
  _d := COALESCE(_repair, _d);
  IF _d < _last AND _rev IS NULL THEN RAISE EXCEPTION 'L''annulation ne peut pas être datée avant le mouvement (%)', to_char(_last, 'DD/MM/YYYY') USING ERRCODE = 'QG023'; END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _d, 'TREASURY');
  IF _rev IS NULL THEN _rev := qerp_module_internal.reverse_journal_entry(_t.journal_entry_id, _d, _motif); END IF;
  FOR _m IN SELECT * FROM public.bank_transactions WHERE journal_entry_id = _t.journal_entry_id AND tenant_id = _tenant AND reversal_of IS NULL ORDER BY id LOOP
    _new := public.record_treasury_line(_tenant, _m.bank_account_id, _d, -_m.amount, _m.source,
                                        'Annulation : ' || COALESCE(_m.description, ''), _m.reference, _rev, NULL, _m.counterpart_account_id);
    UPDATE public.bank_transactions SET reversal_of = _m.id, reversal_reason = _motif WHERE id = _new;
  END LOOP;
  RETURN _rev;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.reverse_treasury_movement(uuid, date, text) FROM PUBLIC;

CREATE FUNCTION public.reverse_treasury_movement(_transaction uuid, _date date, _reason text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Treasury'); RETURN qerp_module_internal.reverse_treasury_movement($1, $2, $3); END $$;
REVOKE ALL ON FUNCTION public.reverse_treasury_movement(uuid, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reverse_treasury_movement(uuid, date, text) TO authenticated;

-- ─── 3. Concordance : auxiliaire et grand livre à la même date ───
-- Solde d'un compte de trésorerie à une date (SECURITY INVOKER : RLS de l'appelant).
CREATE FUNCTION public.treasury_balance_at(_account uuid, _as_of date) RETURNS numeric
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN b.opening_date IS NULL OR b.opening_date <= _as_of THEN COALESCE(b.opening_balance, 0) ELSE 0 END
         + COALESCE((SELECT SUM(t.amount) FROM public.bank_transactions t WHERE t.bank_account_id = b.id AND t.transaction_date <= _as_of), 0)
    FROM public.bank_accounts b WHERE b.id = _account
$$;
REVOKE ALL ON FUNCTION public.treasury_balance_at(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.treasury_balance_at(uuid, date) TO authenticated;

-- Clients, acomptes, fournisseurs : les cumuls du jour, moins ce qui a été réglé, imputé ou remboursé APRÈS la date.

CREATE OR REPLACE FUNCTION public.gl_subledger_reconciliation(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $$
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
        WHERE i.tenant_id = t.id AND i.approval_status = 'approved' AND i.invoice_date <= _as_of)
      - (SELECT COALESCE(SUM(c.total - c.amount_allocated
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_ap_credit_note_id = c.id AND x.payment_date > _as_of), 0)), 0) FROM public.ap_credit_notes c, t
          WHERE c.tenant_id = t.id AND c.credit_date <= _as_of),
      -(SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      -(SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      'Solde créditeur des comptes du rôle « Compte fournisseurs ».'
    UNION ALL
    SELECT 'TRE', 'Trésorerie : ' || b.name || ' / compte ' || g.code,
      bs.solde, COALESCE((SELECT gl.solde FROM gl WHERE gl.account_id = b.gl_account_id), 0),
      COALESCE((SELECT p.solde FROM pend p WHERE p.account_id = b.gl_account_id), 0),
      CASE WHEN COALESCE(b.opening_balance, 0) <> 0
           THEN format('Solde du compte de trésorerie (dont solde d''ouverture %s, à comptabiliser par écriture d''à-nouveau si ce n''est pas fait).', b.opening_balance)
           ELSE 'Solde du compte de trésorerie et de son compte du plan, à la même date.' END
      FROM public.bank_accounts b JOIN public.gl_accounts g ON g.id = b.gl_account_id
      CROSS JOIN LATERAL (SELECT public.treasury_balance_at(b.id, _as_of) AS solde) bs, t
     WHERE b.tenant_id = t.id AND (b.is_active OR bs.solde <> 0)
    UNION ALL
    SELECT 'STK', 'Stock : valeur (quantité × coût moyen) / comptes de stock',
      (SELECT COALESCE(SUM(COALESCE(it.quantity_on_hand, 0) * COALESCE(it.average_cost, 0)), 0) FROM public.items it, t WHERE it.tenant_id = t.id),
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))),
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))),
      'Valeur à la date du jour ; en inventaire intermittent, le compte de stock ne bouge qu''à l''inventaire.'
  )
  SELECT r.area, r.label, round(r.subledger, 2), round(r.ledger, 2), round(r.subledger - r.ledger, 2),
         CASE WHEN abs(r.subledger - r.ledger) <= s.subledger_tolerance THEN 'pass'
              WHEN r.pending <> 0 AND abs(r.subledger - r.ledger - r.pending) <= s.subledger_tolerance THEN 'pending'
              ELSE 'warning' END,
         r.detail || CASE WHEN r.pending <> 0 THEN format(' Dont %s en attente de transfert au grand livre.', round(r.pending, 2)) ELSE '' END
    FROM r, s
   WHERE NOT (('RECON_' || r.area) = ANY (s.disabled_checks))
$$;

-- ─── 4. Rapprochement bancaire : un mouvement annulé n'est ni proposé, ni rapproché, ni en suspens ───
CREATE OR REPLACE FUNCTION qerp_module_internal.auto_match_statement(_statement uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  _s public.bank_statements%ROWTYPE; _l record; _tol numeric; _win int; _cand uuid[]; _n int := 0;
BEGIN
  SELECT * INTO _s FROM public.bank_statements WHERE id = _statement AND tenant_id = public.get_user_tenant_id(auth.uid());
  IF _s.id IS NULL THEN RAISE EXCEPTION 'Relevé introuvable' USING ERRCODE = 'QG023'; END IF;
  IF NOT (public.has_permission(auth.uid(), 'treasury.match') OR public.has_permission(auth.uid(), 'treasury.import_statement')) THEN
    RAISE EXCEPTION 'Droit insuffisant : rapprocher les relevés' USING ERRCODE = '42501';
  END IF;
  SELECT COALESCE(ts.match_amount_tolerance, 0), COALESCE(ts.match_date_window_days, 3) INTO _tol, _win
    FROM (SELECT 1) x LEFT JOIN public.treasury_settings ts ON ts.tenant_id = _s.tenant_id;
  _tol := COALESCE(_tol, 0); _win := COALESCE(_win, 3);
  FOR _l IN SELECT * FROM public.bank_statement_lines WHERE statement_id = _statement AND matched_transaction_id IS NULL ORDER BY line_date, line_no LOOP
    SELECT array_agg(t.id ORDER BY t.transaction_date) INTO _cand FROM public.bank_transactions t
     WHERE t.bank_account_id = _s.bank_account_id AND NOT t.is_reconciled
        AND t.reversal_of IS NULL AND NOT EXISTS (SELECT 1 FROM public.bank_transactions r WHERE r.reversal_of = t.id)
       AND abs(t.amount - _l.amount) <= _tol AND abs(t.transaction_date - _l.line_date) <= _win
       AND NOT EXISTS (SELECT 1 FROM public.bank_statement_lines o WHERE o.matched_transaction_id = t.id)
       AND (_l.reference IS NULL OR t.reference IS NULL OR upper(btrim(t.reference)) = upper(btrim(_l.reference))
            OR position(upper(btrim(t.reference)) IN upper(COALESCE(_l.description, '') || ' ' || _l.reference)) > 0);
    IF cardinality(_cand) = 1 THEN
      UPDATE public.bank_statement_lines SET matched_transaction_id = _cand[1], matched_by = auth.uid() WHERE id = _l.id;
      _n := _n + 1;
    END IF;
  END LOOP;
  RETURN _n;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.suggest_bank_matches(p_line_id uuid)
 RETURNS TABLE(transaction_id uuid, transaction_date date, description text, amount numeric, score numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  v_tenant uuid;
  v_account uuid;
  v_amount numeric;
  v_date date;
  v_tol numeric := 0;
  v_window int := 3;
BEGIN
  SELECT l.tenant_id, s.bank_account_id, l.amount, l.line_date
    INTO v_tenant, v_account, v_amount, v_date
  FROM public.bank_statement_lines l
  JOIN public.bank_statements s ON s.id = l.statement_id
  WHERE l.id = p_line_id;

  IF v_tenant IS NULL OR v_tenant <> public.get_user_tenant_id(auth.uid()) THEN
    RETURN;
  END IF;

  SELECT ts.match_amount_tolerance, ts.match_date_window_days
    INTO v_tol, v_window
  FROM public.treasury_settings ts WHERE ts.tenant_id = v_tenant;
  v_tol := COALESCE(v_tol, 0);
  v_window := COALESCE(v_window, 3);

  RETURN QUERY
  SELECT t.id, t.transaction_date, t.description, t.amount,
    (100 - LEAST(100, ABS(t.amount - v_amount)::numeric)
        - LEAST(50, ABS(t.transaction_date - v_date) * 5))::numeric AS score
  FROM public.bank_transactions t
  WHERE t.tenant_id = v_tenant
    AND t.bank_account_id = v_account
    AND t.is_reconciled = false
    AND t.reversal_of IS NULL AND NOT EXISTS (SELECT 1 FROM public.bank_transactions r WHERE r.reversal_of = t.id)
    AND ABS(t.amount - v_amount) <= GREATEST(v_tol, 0.01)
    AND ABS(t.transaction_date - v_date) <= v_window
  ORDER BY score DESC
  LIMIT 10;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.prepare_bank_reconciliation(_account uuid, _date date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _b public.bank_accounts%ROWTYPE; _s public.bank_statements%ROWTYPE; _book numeric; _in numeric; _out numeric; _open int; _id uuid; _start date;
BEGIN
  IF NOT (public.has_permission(auth.uid(), 'treasury.match') OR public.has_permission(auth.uid(), 'treasury.validate_recon')) THEN
    RAISE EXCEPTION 'Droit insuffisant : rapprocher les relevés' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _b FROM public.bank_accounts WHERE id = _account AND tenant_id = _tenant;
  IF _b.id IS NULL THEN RAISE EXCEPTION 'Compte de trésorerie introuvable' USING ERRCODE = 'QG023'; END IF;
  SELECT * INTO _s FROM public.bank_statements WHERE bank_account_id = _account AND status = 'imported' AND period_end <= _date
   ORDER BY period_end DESC LIMIT 1;
  IF _s.id IS NULL THEN RAISE EXCEPTION 'Aucun relevé importé à cette date : importer d''abord le relevé de la banque' USING ERRCODE = 'QG023'; END IF;
  _start := COALESCE((SELECT max(r.period_end) + 1 FROM public.bank_reconciliations r WHERE r.bank_account_id = _account AND r.status = 'validated' AND r.period_end < _s.period_end),
                     (SELECT min(x.period_start) FROM public.bank_statements x WHERE x.bank_account_id = _account AND x.status = 'imported'));
  _book := _b.opening_balance + COALESCE((SELECT sum(t.amount) FROM public.bank_transactions t WHERE t.bank_account_id = _account AND t.transaction_date <= _s.period_end), 0);
  -- En suspens : (A) mouvements de l'ERP jusqu'à la date du relevé pas encore passés en banque à cette
  -- date, moins (B) lignes du relevé de la période rapprochées d'un mouvement daté après elle. Un mouvement
   -- annulé et son annulation (V421) ne passeront jamais en banque : ils ne sont pas en suspens.
  WITH a AS (
    SELECT t.amount FROM public.bank_transactions t
     WHERE t.bank_account_id = _account AND t.transaction_date <= _s.period_end
        AND t.reversal_of IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.bank_transactions r WHERE r.reversal_of = t.id AND r.transaction_date <= _s.period_end)
        AND NOT EXISTS (SELECT 1 FROM public.bank_statement_lines l JOIN public.bank_statements x ON x.id = l.statement_id AND x.status = 'imported'
                        WHERE l.matched_transaction_id = t.id AND l.line_date <= _s.period_end)
    UNION ALL
    SELECT -l.amount FROM public.bank_statement_lines l JOIN public.bank_statements x ON x.id = l.statement_id AND x.status = 'imported'
      JOIN public.bank_transactions t ON t.id = l.matched_transaction_id
     WHERE l.bank_account_id = _account AND l.line_date <= _s.period_end AND t.transaction_date > _s.period_end)
  SELECT COALESCE(sum(a.amount) FILTER (WHERE a.amount > 0), 0), COALESCE(-sum(a.amount) FILTER (WHERE a.amount < 0), 0) INTO _in, _out FROM a;
  SELECT count(*) INTO _open FROM public.bank_statement_lines l JOIN public.bank_statements x ON x.id = l.statement_id
   WHERE l.bank_account_id = _account AND x.status = 'imported' AND l.line_date <= _s.period_end AND l.matched_transaction_id IS NULL;
  SELECT id INTO _id FROM public.bank_reconciliations WHERE bank_account_id = _account AND period_end = _s.period_end AND status = 'draft';
  IF _id IS NULL THEN
    IF EXISTS (SELECT 1 FROM public.bank_reconciliations WHERE bank_account_id = _account AND period_end = _s.period_end AND status = 'validated') THEN
      RAISE EXCEPTION 'Rapprochement au % déjà validé', _s.period_end USING ERRCODE = 'QG023';
    END IF;
    INSERT INTO public.bank_reconciliations (tenant_id, bank_account_id, period_start, period_end, book_balance, bank_balance, status,
                                             outstanding_receipts, outstanding_payments, unmatched_statement_lines, statement_id)
    VALUES (_tenant, _account, COALESCE(_start, _s.period_start), _s.period_end, _book, _s.closing_balance, 'draft', _in, _out, _open, _s.id)
    RETURNING id INTO _id;
  ELSE
    UPDATE public.bank_reconciliations SET book_balance = _book, bank_balance = _s.closing_balance, outstanding_receipts = _in, outstanding_payments = _out,
           unmatched_statement_lines = _open, statement_id = _s.id, period_start = COALESCE(_start, _s.period_start), updated_at = now()
     WHERE id = _id;
  END IF;
  RETURN _id;
END $$;

-- ─── 5. Écritures et mouvements en cause ───
-- Somme des lignes d'un compte (grand livre − trésorerie) = − écart affiché par la concordance.
CREATE FUNCTION public.treasury_reconciliation_gaps(_as_of date DEFAULT CURRENT_DATE)
RETURNS TABLE (bank_account_id uuid, account_name text, gl_code text, kind text, entry_date date, piece_number text, description text,
               source text, ledger_amount numeric, treasury_amount numeric)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH b AS (
    SELECT x.id, x.name, x.gl_account_id, g.code, x.opening_balance, x.opening_date FROM public.bank_accounts x JOIN public.gl_accounts g ON g.id = x.gl_account_id
     WHERE x.tenant_id = public.get_user_tenant_id(auth.uid())
  ),
  -- Écritures d'origine : celles regroupées par le passage au grand livre comptent, leur écriture regroupée non.
  gl AS (
    SELECT b.id AS account, je.id AS entry, je.entry_date, je.piece_number, je.description, je.source, SUM(l.debit - l.credit) AS montant
      FROM b JOIN public.journal_lines l ON l.account_id = b.gl_account_id JOIN public.journal_entries je ON je.id = l.entry_id
     WHERE je.tenant_id = public.get_user_tenant_id(auth.uid()) AND je.entry_date <= _as_of
       AND je.status IN ('posted', 'reversed', 'consolidated', 'pending')
       AND NOT EXISTS (SELECT 1 FROM public.gl_transfer_links k WHERE k.consolidated_entry_id = je.id)
     GROUP BY 1, 2, 3, 4, 5, 6
  ),
  tr AS (
    SELECT t.bank_account_id AS account, t.journal_entry_id AS entry, CASE WHEN t.journal_entry_id IS NULL THEN t.id END AS seul,
           MIN(t.transaction_date) AS d, MIN(t.description) AS description, MIN(t.source) AS source, SUM(t.amount) AS montant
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
$$;
REVOKE ALL ON FUNCTION public.treasury_reconciliation_gaps(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.treasury_reconciliation_gaps(date) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
