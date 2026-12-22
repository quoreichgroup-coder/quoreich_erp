-- V368 — Grand livre, lot GL-8 (D-GL-SF-001 WP15 Fiscalité ; audit docs/audit-erp/48, G-13, décision D6 du 20/12/2026).
--
-- Déclaration de TVA préparée, concordance déclaration / grand livre et écriture de liquidation (SAP S_ALR_87012357
-- « Advance Return for Tax on Sales/Purchases » + RFUMSV00 qui passe l'écriture de transfert de la TVA, Sage 300 « Tax
-- Tracking », Sage 100 « Déclaration de TVA »). Rien n'est saisi : la déclaration d'une période est calculée depuis les
-- pièces comptabilisées (factures et avoirs clients, factures et avoirs fournisseurs, notes de frais) par code TVA, à la
-- date de leur écriture, puis comparée aux mouvements des comptes de TVA du grand livre sur la même période.
-- Aucun taux n'est imposé (codes TVA de la société, V21) ; aucun télédépôt : la mise en forme du formulaire officiel
-- reste à valider par l'expert-comptable. Base « débits » (date de facture) : la TVA sur les encaissements n'est pas traitée.
--
-- Gel (décision du propriétaire, 20/12/2026) : la déclaration est archivée (photographie jsonb + SHA-256) et, si le
-- paramètre de la société le prévoit (vrai par défaut), l'écriture de liquidation est passée à la date de fin de période,
-- origine `vat_settlement`, journal OD : chaque compte de TVA mouvementé par les pièces est soldé, le crédit antérieur est
-- repris au crédit de VAT_CREDIT, le solde va à VAT_PAYABLE (TVA due, SYSCOHADA 4441) ou à VAT_CREDIT (crédit à reporter,
-- 4449) — comptes à valider par l'expert-comptable. L'annulation contre-passe la liquidation. Le crédit d'une déclaration
-- gelée est reporté sur la suivante ; l'annulation se fait dans l'ordre inverse, avec motif.
-- Convention d'écart : déclaration − grand livre, au sens « collectée − déductible » (crédit − débit des comptes de TVA).
--
-- Réutilisé : tax_codes (V21), rôles VAT_OUTPUT / VAT_INPUT (V18) et jeux de comptes (V105), tolérance des contrôles GL
-- (gl_control_settings.subledger_tolerance, V106), reverse_journal_entry, regroupements du passage au GL (V162).

-- ─── Droit du catalogue ───
INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('accounting.vat', 'accounting', 'vat', 'Préparer, geler et annuler les déclarations de TVA');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code) VALUES
  ('admin', 'accounting.vat'), ('accountant', 'accounting.vat')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'accounting.vat' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin', 'accountant')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

-- ─── Rôles de la liquidation : TVA due et crédit de TVA à reporter ───
INSERT INTO public.posting_roles (code, label, module, description, expected_prefixes) VALUES
  ('VAT_PAYABLE', 'État, TVA due', 'GL', 'Crédité de la TVA due à la liquidation de la déclaration', ARRAY['4441', '4455']),
  ('VAT_CREDIT', 'État, crédit de TVA à reporter', 'GL', 'Débité du crédit de TVA de la période, crédité quand il est repris', ARRAY['4449', '44567'])
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.framework_role_expectations (framework_code, role_code, prefixes)
SELECT v.f, v.r, v.p FROM (VALUES ('SYSCOHADA_REVISE', 'VAT_PAYABLE', ARRAY['4441']), ('SYSCOHADA_REVISE', 'VAT_CREDIT', ARRAY['4449']),
                                  ('PCG_FR', 'VAT_PAYABLE', ARRAY['4455']), ('PCG_FR', 'VAT_CREDIT', ARRAY['44567'])) AS v(f, r, p)
 WHERE EXISTS (SELECT 1 FROM public.accounting_frameworks WHERE code = v.f)
ON CONFLICT (framework_code, role_code) DO NOTHING;
CREATE TEMP TABLE _v368_accounts (f text, r text, code text, name text, kind text) ON COMMIT DROP;
INSERT INTO _v368_accounts VALUES
  ('SYSCOHADA_REVISE', 'VAT_PAYABLE', '4441', 'État, TVA due', 'liability'),
  ('SYSCOHADA_REVISE', 'VAT_CREDIT', '4449', 'État, crédit de TVA à reporter', 'asset'),
  ('PCG_FR', 'VAT_PAYABLE', '44551', 'TVA à décaisser', 'liability'),
  ('PCG_FR', 'VAT_CREDIT', '44567', 'Crédit de TVA à reporter', 'asset');
INSERT INTO public.framework_reference_accounts (framework_code, code, name, account_type)
SELECT x.f, x.code, x.name, x.kind FROM _v368_accounts x WHERE EXISTS (SELECT 1 FROM public.accounting_frameworks WHERE code = x.f)
ON CONFLICT (framework_code, code) DO NOTHING;
INSERT INTO public.accounting_framework_accounts (framework_code, code, name, account_type)
SELECT x.f, x.code, x.name, x.kind FROM _v368_accounts x
 WHERE EXISTS (SELECT 1 FROM public.accounting_frameworks WHERE code = x.f)
   AND NOT EXISTS (SELECT 1 FROM public.accounting_framework_accounts a WHERE a.framework_code = x.f AND a.code = x.code);
INSERT INTO public.accounting_framework_role_defaults (framework_code, role_code, account_code)
SELECT x.f, x.r, x.code FROM _v368_accounts x
 WHERE EXISTS (SELECT 1 FROM public.accounting_frameworks WHERE code = x.f)
   AND NOT EXISTS (SELECT 1 FROM public.accounting_framework_role_defaults d WHERE d.framework_code = x.f AND d.role_code = x.r);
-- Sociétés ayant appliqué un référentiel : compte créé s'il manque, rôle paramétré s'il ne l'est pas.
INSERT INTO public.gl_accounts (tenant_id, code, name, account_type)
SELECT s.tenant_id, a.code, a.name, a.account_type
  FROM public.tenant_accounting_settings s
  JOIN public.accounting_framework_role_defaults d ON d.framework_code = s.framework_code AND d.role_code IN ('VAT_PAYABLE', 'VAT_CREDIT')
  JOIN public.accounting_framework_accounts a ON a.framework_code = d.framework_code AND a.code = d.account_code
ON CONFLICT (tenant_id, code) DO NOTHING;
INSERT INTO public.tenant_posting_accounts (tenant_id, role_code, gl_account_id)
SELECT s.tenant_id, d.role_code, g.id
  FROM public.tenant_accounting_settings s
  JOIN public.accounting_framework_role_defaults d ON d.framework_code = s.framework_code AND d.role_code IN ('VAT_PAYABLE', 'VAT_CREDIT')
  JOIN public.gl_accounts g ON g.tenant_id = s.tenant_id AND g.code = d.account_code AND g.is_active
ON CONFLICT (tenant_id, role_code) DO NOTHING;

-- ─── Paramètre de la société ───
CREATE TABLE public.gl_vat_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  post_settlement boolean NOT NULL DEFAULT true,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.gl_vat_settings IS
  'Paramètre TVA par société (V368) : post_settlement = passer l''écriture de liquidation au gel. Écrit par set_vat_settings.';

-- ─── Déclarations gelées (archive) ───
CREATE TABLE public.gl_vat_returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  period_from date NOT NULL,
  period_to date NOT NULL,
  status text NOT NULL DEFAULT 'frozen' CHECK (status IN ('frozen', 'cancelled')),
  output_vat numeric(18, 2) NOT NULL,
  input_vat numeric(18, 2) NOT NULL,
  previous_credit numeric(18, 2) NOT NULL DEFAULT 0,
  vat_due numeric(18, 2) NOT NULL,
  credit_to_carry numeric(18, 2) NOT NULL,
  gl_gap numeric(18, 2) NOT NULL,
  snapshot jsonb NOT NULL,
  sha256 text NOT NULL,
  note text,
  settlement_entry_id uuid REFERENCES public.journal_entries(id),
  settlement_reversal_entry_id uuid REFERENCES public.journal_entries(id),
  frozen_by uuid,
  frozen_at timestamptz NOT NULL DEFAULT now(),
  cancel_reason text,
  cancelled_by uuid,
  cancelled_at timestamptz,
  CONSTRAINT vat_returns_period_check CHECK (period_to >= period_from),
  CONSTRAINT vat_returns_cancel_check CHECK ((status = 'cancelled') = (cancelled_at IS NOT NULL))
);
CREATE INDEX vat_returns_tenant_period ON public.gl_vat_returns (tenant_id, period_to);
CREATE INDEX vat_returns_settlement ON public.gl_vat_returns (settlement_entry_id);
CREATE INDEX vat_returns_settlement_reversal ON public.gl_vat_returns (settlement_reversal_entry_id);
COMMENT ON TABLE public.gl_vat_returns IS
  'Déclarations de TVA gelées (V368) : photographie, SHA-256, écriture de liquidation ; écrites par freeze_vat_return / cancel_vat_return.';

ALTER TABLE public.gl_vat_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gl_vat_returns ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_vat_settings FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Lecture société" ON public.gl_vat_returns FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.gl_vat_settings, public.gl_vat_returns FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gl_vat_settings, public.gl_vat_returns TO authenticated;

DO $company_module_policies$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['gl_vat_settings', 'gl_vat_returns'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''GL''))) WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
  END LOOP;
END $company_module_policies$;

-- ─── Nouvelle origine d'écriture du grand livre (V366 : règles de journal par origine) ───
CREATE OR REPLACE FUNCTION public.gl_known_source(_source text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT _source IN ('manual', 'reversal', 'reclassification', 'opening_balance', 'year_end_result', 'vat_settlement')
      OR EXISTS (SELECT 1 FROM public.gl_transfer_sources WHERE source = _source)
$$;
CREATE OR REPLACE VIEW public.gl_journal_source_map WITH (security_invoker = true) AS
SELECT s.source, COALESCE(m.label, 'Grand livre') AS module_label, COALESCE(m.sort_order, 0) AS sort_order,
       public.journal_for_source(s.source) AS default_journal, r.journal_code AS rule_journal
  FROM (SELECT source, module_code FROM public.gl_transfer_sources
        UNION ALL SELECT unnest(ARRAY['manual', 'reversal', 'reclassification', 'opening_balance', 'year_end_result', 'vat_settlement']), NULL) s
  LEFT JOIN public.gl_transfer_modules m ON m.code = s.module_code
  LEFT JOIN public.gl_journal_source_rules r ON r.source = s.source AND r.tenant_id = public.get_user_tenant_id(auth.uid());

-- ─── Comptes de TVA et leur sens ───
-- Collectée : comptes du rôle VAT_OUTPUT (société et jeux de comptes) et comptes des codes TVA cités par des lignes
-- clients ; déductible : rôle VAT_INPUT et codes cités par des lignes fournisseurs ou de notes de frais. Un compte présent
-- des deux côtés est « mixte » : il n'entre que dans la concordance globale.
CREATE FUNCTION public.vat_account_sides(_tenant uuid)
RETURNS TABLE (account_id uuid, side text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH s AS (
    SELECT gl_account_id AS a, 'output' AS side FROM public.tenant_posting_accounts WHERE tenant_id = _tenant AND role_code = 'VAT_OUTPUT'
    UNION SELECT gl_account_id, 'output' FROM public.posting_account_set_lines WHERE tenant_id = _tenant AND role_code = 'VAT_OUTPUT'
    UNION SELECT t.gl_account_id, 'output' FROM public.tax_codes t
           WHERE t.tenant_id = _tenant AND t.gl_account_id IS NOT NULL
             AND (EXISTS (SELECT 1 FROM public.ar_invoice_lines l WHERE l.tax_code_id = t.id AND l.tenant_id = _tenant)
               OR EXISTS (SELECT 1 FROM public.ar_credit_note_lines l WHERE l.tax_code_id = t.id AND l.tenant_id = _tenant))
    UNION SELECT gl_account_id, 'input' FROM public.tenant_posting_accounts WHERE tenant_id = _tenant AND role_code = 'VAT_INPUT'
    UNION SELECT gl_account_id, 'input' FROM public.posting_account_set_lines WHERE tenant_id = _tenant AND role_code = 'VAT_INPUT'
    UNION SELECT t.gl_account_id, 'input' FROM public.tax_codes t
           WHERE t.tenant_id = _tenant AND t.gl_account_id IS NOT NULL
             AND (EXISTS (SELECT 1 FROM public.ap_invoice_lines l WHERE l.tax_code_id = t.id AND l.tenant_id = _tenant)
               OR EXISTS (SELECT 1 FROM public.expense_lines l WHERE l.tax_code_id = t.id AND l.tenant_id = _tenant))
  )
  SELECT a, CASE WHEN count(DISTINCT side) > 1 THEN 'mixed' ELSE min(side) END FROM s WHERE a IS NOT NULL GROUP BY a
$$;
REVOKE EXECUTE ON FUNCTION public.vat_account_sides(uuid) FROM PUBLIC, anon, authenticated;

-- Pièces de la période qui portent de la TVA, à la date de leur écriture : une ligne par ligne de pièce (ou par en-tête
-- pour les pièces sans lignes), avoirs en négatif, statut de l'écriture (« pending » = pas encore passée au grand livre).
CREATE FUNCTION public.vat_return_documents(_tenant uuid, _from date, _to date)
RETURNS TABLE (side text, origin text, tax_code_id uuid, base numeric, vat numeric, entry_status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  -- Factures clients : lignes, sinon en-tête.
  SELECT 'output', 'ar_invoice', l.tax_code_id, l.net_amount, l.tax_amount, e.status
    FROM public.ar_invoices i JOIN public.journal_entries e ON e.id = i.journal_entry_id
    JOIN public.ar_invoice_lines l ON l.invoice_id = i.id
   WHERE i.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
  UNION ALL
  SELECT 'output', 'ar_invoice', NULL, i.subtotal, i.tax_amount, e.status
    FROM public.ar_invoices i JOIN public.journal_entries e ON e.id = i.journal_entry_id
   WHERE i.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.ar_invoice_lines l WHERE l.invoice_id = i.id)
  -- Avoirs clients : en négatif.
  UNION ALL
  SELECT 'output', 'ar_credit_note', l.tax_code_id, -l.net_amount, -l.tax_amount, e.status
    FROM public.ar_credit_notes c JOIN public.journal_entries e ON e.id = c.journal_entry_id
    JOIN public.ar_credit_note_lines l ON l.credit_note_id = c.id
   WHERE c.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
  UNION ALL
  SELECT 'output', 'ar_credit_note', NULL, -c.subtotal, -c.tax_amount, e.status
    FROM public.ar_credit_notes c JOIN public.journal_entries e ON e.id = c.journal_entry_id
   WHERE c.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.ar_credit_note_lines l WHERE l.credit_note_id = c.id)
  -- Factures fournisseurs : lignes, sinon en-tête.
  UNION ALL
  SELECT 'input', 'ap_invoice', l.tax_code_id, l.net_amount, l.tax_amount, e.status
    FROM public.ap_invoices i JOIN public.journal_entries e ON e.id = i.journal_entry_id
    JOIN public.ap_invoice_lines l ON l.invoice_id = i.id
   WHERE i.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
  UNION ALL
  SELECT 'input', 'ap_invoice', NULL, i.subtotal, i.tax_amount, e.status
    FROM public.ap_invoices i JOIN public.journal_entries e ON e.id = i.journal_entry_id
   WHERE i.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.ap_invoice_lines l WHERE l.invoice_id = i.id)
  -- Avoirs fournisseurs (en-tête seulement) : en négatif.
  UNION ALL
  SELECT 'input', 'ap_credit_note', NULL, -c.subtotal, -c.tax_amount, e.status
    FROM public.ap_credit_notes c JOIN public.journal_entries e ON e.id = c.journal_entry_id
   WHERE c.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
  -- Notes de frais : TVA déductible des lignes.
  UNION ALL
  SELECT 'input', 'expense_report', l.tax_code_id, l.net_amount, l.tax_amount, e.status
    FROM public.expense_reports r JOIN public.journal_entries e ON e.id = r.journal_entry_id
    JOIN public.expense_lines l ON l.report_id = r.id
   WHERE r.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND coalesce(l.tax_amount, 0) <> 0
$$;
REVOKE EXECUTE ON FUNCTION public.vat_return_documents(uuid, date, date) FROM PUBLIC, anon, authenticated;

-- Mouvements des comptes de TVA sur la période, par écriture et compte : écritures validées ou contre-passées, hors
-- liquidations de TVA, leurs contre-passations et la détermination du résultat. « explained » = écriture d'une pièce
-- déclarée, ou regroupement du passage au GL (V162) qui reprend de telles pièces.
CREATE FUNCTION public.vat_ledger_movements(_tenant uuid, _from date, _to date)
RETURNS TABLE (entry_id uuid, piece_number text, entry_date date, source text, description text,
               account_id uuid, side text, debit numeric, credit numeric, explained boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.id, e.piece_number, e.entry_date, e.source, e.description, l.account_id, s.side,
         sum(l.debit), sum(l.credit),
         e.source IN ('ar_invoice', 'ar_credit_note', 'ap_invoice', 'ap_credit_note', 'expense_report')
           OR EXISTS (SELECT 1 FROM public.gl_transfer_links k WHERE k.consolidated_entry_id = e.id)
    FROM public.journal_lines l
    JOIN public.journal_entries e ON e.id = l.entry_id
    JOIN public.vat_account_sides(_tenant) s ON s.account_id = l.account_id
   WHERE e.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status IN ('posted', 'reversed')
     AND e.source NOT IN ('vat_settlement', 'year_end_result')
     AND NOT EXISTS (SELECT 1 FROM public.gl_vat_returns v WHERE v.tenant_id = _tenant AND v.settlement_reversal_entry_id = e.id)
     -- Contre-passation d'une liquidation faite hors annulation (reverse_journal_entry direct) : hors déclaration aussi.
     AND NOT (e.source = 'reversal' AND EXISTS (
           SELECT 1 FROM public.gl_vat_returns v JOIN public.journal_entries s ON s.id = v.settlement_entry_id
            WHERE v.tenant_id = _tenant AND e.entry_number LIKE 'REV-' || s.entry_number || '-%'))
   GROUP BY e.id, e.piece_number, e.entry_date, e.source, e.description, l.account_id, s.side
$$;
REVOKE EXECUTE ON FUNCTION public.vat_ledger_movements(uuid, date, date) FROM PUBLIC, anon, authenticated;

-- ─── Calcul d'une déclaration (lecture seule) ───
-- Toutes les lectures filtrent explicitement la société : les fonctions sont SECURITY DEFINER pour lire les pièces de
-- tous les modules avec un seul droit (accounting.vat ou accounting.controls), et ne rendent que la société demandée.
CREATE FUNCTION public.vat_return_compute(_tenant uuid, _from date, _to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _lines jsonb; _accounts jsonb; _unexplained jsonb;
  _out numeric; _in numeric; _prev numeric; _net numeric; _pending integer; _tol numeric;
  _gl_out numeric; _gl_in numeric; _gl_net numeric; _explained numeric; _mixed integer;
  _gap numeric;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('side', d.side, 'origin', d.origin, 'tax_code_id', d.tax_code_id,
           'tax_code', t.code, 'tax_name', t.name, 'rate', t.rate, 'documents', d.n, 'base', d.base, 'vat', d.vat)
           ORDER BY d.side DESC, d.origin, t.code NULLS LAST), '[]'::jsonb)
    INTO _lines
    FROM (SELECT side, origin, tax_code_id, count(*) AS n, round(sum(base), 2) AS base, round(sum(vat), 2) AS vat
            FROM public.vat_return_documents(_tenant, _from, _to) GROUP BY side, origin, tax_code_id) d
    LEFT JOIN public.tax_codes t ON t.id = d.tax_code_id;

  SELECT round(coalesce(sum(vat) FILTER (WHERE side = 'output'), 0), 2), round(coalesce(sum(vat) FILTER (WHERE side = 'input'), 0), 2),
         count(*) FILTER (WHERE entry_status = 'pending')
    INTO _out, _in, _pending FROM public.vat_return_documents(_tenant, _from, _to);

  SELECT coalesce(jsonb_agg(jsonb_build_object('account_id', a.id, 'code', a.code, 'name', a.name, 'side', s.side,
           'debit', coalesce(m.d, 0), 'credit', coalesce(m.c, 0), 'explained', coalesce(m.x, 0)) ORDER BY a.code), '[]'::jsonb),
         round(coalesce(sum(m.c - m.d) FILTER (WHERE s.side = 'output'), 0), 2),
         round(coalesce(sum(m.d - m.c) FILTER (WHERE s.side = 'input'), 0), 2),
         round(coalesce(sum(m.c - m.d), 0), 2),
         round(coalesce(sum(m.x), 0), 2),
         count(*) FILTER (WHERE s.side = 'mixed')
    INTO _accounts, _gl_out, _gl_in, _gl_net, _explained, _mixed
    FROM public.vat_account_sides(_tenant) s
    JOIN public.gl_accounts a ON a.id = s.account_id
    LEFT JOIN (SELECT account_id, round(sum(debit), 2) AS d, round(sum(credit), 2) AS c,
                      round(coalesce(sum(credit - debit) FILTER (WHERE explained), 0), 2) AS x
                 FROM public.vat_ledger_movements(_tenant, _from, _to) GROUP BY account_id) m ON m.account_id = s.account_id;

  -- Écritures sur un compte de TVA qui ne viennent d'aucune pièce déclarée : à justifier (saisie manuelle, extourne…).
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'entry_date', x->>'piece_number'), '[]'::jsonb) INTO _unexplained
    FROM (SELECT jsonb_build_object('entry_id', m.entry_id, 'piece_number', m.piece_number, 'entry_date', m.entry_date,
                   'source', m.source, 'description', m.description, 'account_code', a.code,
                   'amount', round(m.credit - m.debit, 2)) AS x
            FROM public.vat_ledger_movements(_tenant, _from, _to) m JOIN public.gl_accounts a ON a.id = m.account_id
           WHERE NOT m.explained
           LIMIT 500) q;

  SELECT v.credit_to_carry INTO _prev FROM public.gl_vat_returns v
   WHERE v.tenant_id = _tenant AND v.status = 'frozen' AND v.period_to < _from
   ORDER BY v.period_to DESC LIMIT 1;
  _prev := coalesce(_prev, 0);
  SELECT subledger_tolerance INTO _tol FROM public.gl_control_settings WHERE tenant_id = _tenant;
  _tol := coalesce(_tol, 0);

  _net := _out - _in - _prev;
  _gap := round((_out - _in) - _gl_net, 2);

  RETURN jsonb_build_object(
    'period_from', _from, 'period_to', _to, 'lines', _lines,
    'output_vat', _out, 'input_vat', _in, 'previous_credit', _prev,
    'vat_due', greatest(_net, 0), 'credit_to_carry', greatest(-_net, 0),
    'gl', jsonb_build_object('output', _gl_out, 'input', _gl_in, 'net', _gl_net, 'explained_net', _explained,
                             'accounts', _accounts, 'mixed_accounts', _mixed),
    'gap', _gap,
    'gap_output', CASE WHEN _mixed = 0 THEN round(_out - _gl_out, 2) END,
    'gap_input', CASE WHEN _mixed = 0 THEN round(_in - _gl_in, 2) END,
    'tolerance', _tol, 'pending_documents', _pending, 'unexplained_entries', _unexplained,
    'concordant', abs(_gap) <= _tol AND _pending = 0 AND jsonb_array_length(_unexplained) = 0,
    'computed_at', now());
END $$;
REVOKE EXECUTE ON FUNCTION public.vat_return_compute(uuid, date, date) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.vat_require_reader(_tenant uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL
     OR NOT (public.has_permission(auth.uid(), 'accounting.vat') OR public.has_permission(auth.uid(), 'accounting.controls')) THEN
    RAISE EXCEPTION 'Droit requis : déclaration de TVA (accounting.vat) ou contrôles du grand livre (accounting.controls)'
      USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.vat_require_reader(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.vat_require_writer(_tenant uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.vat') THEN
    RAISE EXCEPTION 'Droit requis : déclaration de TVA (accounting.vat)' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.vat_require_writer(uuid) FROM PUBLIC, anon, authenticated;

-- ─── Aperçu de la déclaration d'une période (société de l'appelant) ───
CREATE FUNCTION public.vat_return_preview(_from date, _to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('GL');
  PERFORM public.vat_require_reader(_tenant);
  IF _from IS NULL OR _to IS NULL OR _to < _from THEN
    RAISE EXCEPTION 'Période invalide : la date de fin doit suivre la date de début' USING ERRCODE = 'QG049';
  END IF;
  RETURN public.vat_return_compute(_tenant, _from, _to);
END $$;
REVOKE EXECUTE ON FUNCTION public.vat_return_preview(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vat_return_preview(date, date) TO authenticated;

-- ─── Paramètre : passer ou non la liquidation au gel ───
CREATE FUNCTION public.set_vat_settings(_post_settlement boolean) RETURNS public.gl_vat_settings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _row public.gl_vat_settings;
BEGIN
  PERFORM public.require_company_module('GL');
  PERFORM public.vat_require_writer(_tenant);
  INSERT INTO public.gl_vat_settings (tenant_id, post_settlement, updated_by, updated_at)
  VALUES (_tenant, coalesce(_post_settlement, true), auth.uid(), now())
  ON CONFLICT (tenant_id) DO UPDATE SET post_settlement = EXCLUDED.post_settlement, updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING * INTO _row;
  RETURN _row;
END $$;
REVOKE EXECUTE ON FUNCTION public.set_vat_settings(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_vat_settings(boolean) TO authenticated;

-- ─── Écriture de liquidation d'une déclaration (interne au gel) ───
CREATE FUNCTION public.vat_post_settlement(_tenant uuid, _snap jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _from date := (_snap->>'period_from')::date; _to date := (_snap->>'period_to')::date;
  _prev numeric := (_snap->>'previous_credit')::numeric;
  _due numeric := (_snap->>'vat_due')::numeric; _carry numeric := (_snap->>'credit_to_carry')::numeric;
  _label text := format('Liquidation de la TVA du %s au %s', to_char(_from, 'DD/MM/YYYY'), to_char(_to, 'DD/MM/YYYY'));
  _id uuid; _acc record;
BEGIN
  IF (_snap->>'pending_documents')::integer > 0 THEN
    RAISE EXCEPTION 'Liquidation impossible : % pièce(s) de la période attendent le passage au grand livre ; passez-les d''abord',
      _snap->>'pending_documents' USING ERRCODE = 'QG049';
  END IF;
  IF abs((_snap->'gl'->>'explained_net')::numeric - ((_snap->>'output_vat')::numeric - (_snap->>'input_vat')::numeric)) >= 0.01 THEN
    RAISE EXCEPTION 'Liquidation impossible : les écritures des pièces sur les comptes de TVA (%) ne correspondent pas à la déclaration (%)',
      _snap->'gl'->>'explained_net', ((_snap->>'output_vat')::numeric - (_snap->>'input_vat')::numeric) USING ERRCODE = 'QG049';
  END IF;
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, 'JE-TVA-' || to_char(_to, 'YYYYMMDD') || '-' || substr(gen_random_uuid()::text, 1, 8), _to, _label,
          'vat_settlement', 'draft', auth.uid())
  RETURNING id INTO _id;
  -- Chaque compte de TVA est soldé de ce que les pièces y ont porté sur la période.
  FOR _acc IN SELECT (a->>'account_id')::uuid AS account_id, (a->>'explained')::numeric AS x
                FROM jsonb_array_elements(_snap->'gl'->'accounts') a WHERE (a->>'explained')::numeric <> 0 LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_id, _acc.account_id, greatest(_acc.x, 0), greatest(-_acc.x, 0), _label);
  END LOOP;
  IF _prev > 0 THEN
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_id, public.require_posting_account(_tenant, 'VAT_CREDIT'), 0, _prev, 'Crédit de TVA antérieur repris');
  END IF;
  IF _due > 0 THEN
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_id, public.require_posting_account(_tenant, 'VAT_PAYABLE'), 0, _due, 'TVA due');
  ELSIF _carry > 0 THEN
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_id, public.require_posting_account(_tenant, 'VAT_CREDIT'), _carry, 0, 'Crédit de TVA à reporter');
  END IF;
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _id;
  RETURN _id;
END $$;
REVOKE EXECUTE ON FUNCTION public.vat_post_settlement(uuid, jsonb) FROM PUBLIC, anon, authenticated;

-- ─── Geler (archiver) la déclaration d'une période, et la liquider ───
CREATE FUNCTION public.freeze_vat_return(_from date, _to date, _note text DEFAULT NULL) RETURNS public.gl_vat_returns
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _snap jsonb; _row public.gl_vat_returns; _entry uuid; _post boolean; _prev public.gl_vat_returns;
BEGIN
  PERFORM public.require_company_module('GL');
  PERFORM public.vat_require_writer(_tenant);
  IF _from IS NULL OR _to IS NULL OR _to < _from THEN
    RAISE EXCEPTION 'Période invalide : la date de fin doit suivre la date de début' USING ERRCODE = 'QG049';
  END IF;
  IF _to >= current_date THEN
    RAISE EXCEPTION 'La période n''est pas terminée : une déclaration se gèle après sa date de fin' USING ERRCODE = 'QG049';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.vat_return:' || _tenant::text, 0));
  IF EXISTS (SELECT 1 FROM public.gl_vat_returns v WHERE v.tenant_id = _tenant AND v.status = 'frozen'
              AND v.period_from <= _to AND v.period_to >= _from) THEN
    RAISE EXCEPTION 'Une déclaration gelée couvre déjà tout ou partie de cette période : annulez-la d''abord'
      USING ERRCODE = 'QG049';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gl_vat_returns v WHERE v.tenant_id = _tenant AND v.status = 'frozen' AND v.period_from > _to) THEN
    RAISE EXCEPTION 'Une déclaration plus récente est déjà gelée : le report du crédit de TVA serait faussé'
      USING ERRCODE = 'QG049';
  END IF;
  _snap := public.vat_return_compute(_tenant, _from, _to);
  _post := coalesce((SELECT post_settlement FROM public.gl_vat_settings WHERE tenant_id = _tenant), true);
  -- Le crédit reporté n'est repris au grand livre que s'il y a été porté : même mode que la déclaration qui l'a dégagé.
  SELECT * INTO _prev FROM public.gl_vat_returns v
   WHERE v.tenant_id = _tenant AND v.status = 'frozen' AND v.period_to < _from ORDER BY v.period_to DESC LIMIT 1;
  IF FOUND AND _prev.credit_to_carry > 0 AND (_prev.settlement_entry_id IS NOT NULL) <> _post THEN
    RAISE EXCEPTION 'Le crédit de TVA reporté (%) a été dégagé % écriture de liquidation : remettez le paramètre « liquidation au gel » comme pour la déclaration précédente, ou annulez-la',
      _prev.credit_to_carry, CASE WHEN _prev.settlement_entry_id IS NULL THEN 'sans' ELSE 'avec' END USING ERRCODE = 'QG049';
  END IF;
  IF NOT (_snap->>'concordant')::boolean AND nullif(btrim(coalesce(_note, '')), '') IS NULL THEN
    RAISE EXCEPTION 'La déclaration ne concorde pas avec le grand livre (écart %, pièces en attente %, écritures à justifier %) : indiquez une justification pour la geler',
      _snap->>'gap', _snap->>'pending_documents', jsonb_array_length(_snap->'unexplained_entries')
      USING ERRCODE = 'QG049';
  END IF;
  IF _post
     AND ((_snap->>'output_vat')::numeric <> 0 OR (_snap->>'input_vat')::numeric <> 0) THEN
    _entry := public.vat_post_settlement(_tenant, _snap);
  END IF;
  INSERT INTO public.gl_vat_returns (tenant_id, period_from, period_to, output_vat, input_vat, previous_credit, vat_due,
                                  credit_to_carry, gl_gap, snapshot, sha256, note, settlement_entry_id, frozen_by)
  VALUES (_tenant, _from, _to, (_snap->>'output_vat')::numeric, (_snap->>'input_vat')::numeric,
          (_snap->>'previous_credit')::numeric, (_snap->>'vat_due')::numeric, (_snap->>'credit_to_carry')::numeric,
          (_snap->>'gap')::numeric, _snap, encode(sha256(convert_to(_snap::text, 'UTF8')), 'hex'),
          nullif(btrim(coalesce(_note, '')), ''), _entry, auth.uid())
  RETURNING * INTO _row;
  RETURN _row;
END $$;
REVOKE EXECUTE ON FUNCTION public.freeze_vat_return(date, date, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.freeze_vat_return(date, date, text) TO authenticated;

-- ─── Annuler une déclaration gelée (la plus récente seulement), avec motif ; la liquidation est contre-passée ───
CREATE FUNCTION public.cancel_vat_return(_id uuid, _reason text) RETURNS public.gl_vat_returns
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _row public.gl_vat_returns; _rev uuid;
BEGIN
  PERFORM public.require_company_module('GL');
  PERFORM public.vat_require_writer(_tenant);
  IF nullif(btrim(coalesce(_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Motif d''annulation obligatoire' USING ERRCODE = 'QG049';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.vat_return:' || _tenant::text, 0));
  SELECT * INTO _row FROM public.gl_vat_returns WHERE id = _id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND OR _row.status <> 'frozen' THEN
    RAISE EXCEPTION 'Déclaration introuvable ou déjà annulée' USING ERRCODE = 'QG049';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gl_vat_returns v WHERE v.tenant_id = _tenant AND v.status = 'frozen' AND v.period_from > _row.period_to) THEN
    RAISE EXCEPTION 'Une déclaration plus récente reporte son crédit : annulez d''abord la plus récente' USING ERRCODE = 'QG049';
  END IF;
  IF _row.settlement_entry_id IS NOT NULL
     AND (SELECT status FROM public.journal_entries WHERE id = _row.settlement_entry_id) = 'reversed' THEN
    -- Liquidation déjà contre-passée directement : on rattache cette contre-passation au lieu d'en passer une seconde.
    SELECT e.id INTO _rev FROM public.journal_entries e, public.journal_entries s
     WHERE s.id = _row.settlement_entry_id AND e.tenant_id = _tenant AND e.source = 'reversal'
       AND e.entry_number LIKE 'REV-' || s.entry_number || '-%' ORDER BY e.created_at DESC LIMIT 1;
  ELSIF _row.settlement_entry_id IS NOT NULL THEN
    _rev := public.reverse_journal_entry(_row.settlement_entry_id, _row.period_to,
                                         'Annulation de la déclaration de TVA : ' || btrim(_reason));
  END IF;
  UPDATE public.gl_vat_returns SET status = 'cancelled', cancel_reason = btrim(_reason), cancelled_by = auth.uid(), cancelled_at = now(),
         settlement_reversal_entry_id = _rev
   WHERE id = _id RETURNING * INTO _row;
  RETURN _row;
END $$;
REVOKE EXECUTE ON FUNCTION public.cancel_vat_return(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_vat_return(uuid, text) TO authenticated;

-- ─── Revérifier une déclaration gelée : empreinte intacte, grand livre inchangé depuis le gel ? ───
CREATE FUNCTION public.vat_return_recheck(_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _row public.gl_vat_returns; _now jsonb;
BEGIN
  PERFORM public.require_company_module('GL');
  PERFORM public.vat_require_reader(_tenant);
  SELECT * INTO _row FROM public.gl_vat_returns WHERE id = _id AND tenant_id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Déclaration introuvable' USING ERRCODE = 'QG049'; END IF;
  _now := public.vat_return_compute(_tenant, _row.period_from, _row.period_to);
  RETURN jsonb_build_object(
    'id', _row.id, 'sha256_ok', _row.sha256 = encode(sha256(convert_to(_row.snapshot::text, 'UTF8')), 'hex'),
    'stored_output', _row.output_vat, 'current_output', (_now->>'output_vat')::numeric,
    'stored_input', _row.input_vat, 'current_input', (_now->>'input_vat')::numeric,
    'stored_gl_net', (_row.snapshot->'gl'->>'net')::numeric, 'current_gl_net', (_now->'gl'->>'net')::numeric,
    'changed', _row.output_vat <> (_now->>'output_vat')::numeric OR _row.input_vat <> (_now->>'input_vat')::numeric
               OR (_row.snapshot->'gl'->>'net')::numeric <> (_now->'gl'->>'net')::numeric);
END $$;
REVOKE EXECUTE ON FUNCTION public.vat_return_recheck(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vat_return_recheck(uuid) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
