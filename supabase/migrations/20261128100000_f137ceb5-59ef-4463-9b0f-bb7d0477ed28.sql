-- V157 — Grand livre : soldes justes, balance à six colonnes, grand livre par période, réglages d'impression.
--
-- Revue du module (docs/audit-erp/33) contre SYSCOHADA révisé / AUDCIF (art. 19 : livre-journal,
-- grand livre, balance générale ; art. 17-18 : pièce justificative), SAP (FBL3N, F.08, FB03) et
-- Sage 300 / X3 (balance, grand livre, liste des écritures).
--
-- 1. Soldes faux après une contre-passation. reverse_journal_entry passe l'écriture d'origine en
--    « reversed » et crée l'écriture inverse « posted ». gl_ledger_detail ne gardait que « posted » :
--    l'origine disparaissait, son inverse restait, le solde était faux de deux fois le montant.
--    gl_trial_balance mettait le statut dans la condition du LEFT JOIN : toutes les lignes comptaient,
--    brouillons compris. Les deux vues comptent désormais « posted » et « reversed » (comme
--    report_compute et financial_statement), et seulement elles.
-- 2. gl_balance(du, au, avec_resultat) : balance générale à six colonnes (soldes d'ouverture,
--    mouvements de la période, soldes de clôture), comme l'exige SYSCOHADA. Le solde d'ouverture
--    cumule tout l'historique avant la période (bilan reporté, comptes de gestion soldés par les
--    écritures de détermination du résultat des exercices clos). L'écriture de détermination du
--    résultat de la période (source year_end_result, V121) est exclue des mouvements sauf demande
--    explicite : balance « avant affectation » par défaut, « après clôture » sur option.
-- 3. gl_ledger(du, au, compte, avec_resultat) : grand livre par compte et par période, avec report à
--    nouveau et solde progressif ; même règle pour l'écriture de détermination du résultat.
-- 4. gl_document_settings : signatures des pièces comptables et des états, et mention des états,
--    par société (droit accounting.documents) ; aucune n'est plus écrite dans l'écran.
--
-- Les fonctions de lecture sont SECURITY INVOKER : la RLS les limite à la société de l'appelant.

-- ─── 1. Vues corrigées (mêmes colonnes ; gl_ledger_detail gagne la pièce et le journal en fin) ───
CREATE OR REPLACE VIEW public.gl_trial_balance WITH (security_invoker = true) AS
 SELECT a.tenant_id,
    a.id AS account_id,
    a.code,
    a.name,
    a.account_type,
    COALESCE(m.total_debit, 0::numeric) AS total_debit,
    COALESCE(m.total_credit, 0::numeric) AS total_credit,
    COALESCE(m.total_debit - m.total_credit, 0::numeric) AS balance
   FROM public.gl_accounts a
     LEFT JOIN (
       SELECT l.account_id, sum(l.debit) AS total_debit, sum(l.credit) AS total_credit
         FROM public.journal_lines l
         JOIN public.journal_entries e ON e.id = l.entry_id
        WHERE e.status IN ('posted', 'reversed')
        GROUP BY l.account_id
     ) m ON m.account_id = a.id;

CREATE OR REPLACE VIEW public.gl_ledger_detail WITH (security_invoker = true) AS
 SELECT a.tenant_id,
    a.id AS account_id,
    a.code AS account_code,
    a.name AS account_name,
    e.id AS entry_id,
    e.entry_number,
    e.entry_date,
    e.description AS entry_description,
    e.source,
    l.id AS line_id,
    l.debit,
    l.credit,
    l.description AS line_description,
    sum(l.debit - l.credit) OVER (PARTITION BY a.id ORDER BY e.entry_date, e.piece_number, l.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS running_balance,
    e.piece_number,
    e.journal_code
   FROM public.journal_lines l
     JOIN public.journal_entries e ON e.id = l.entry_id
     JOIN public.gl_accounts a ON a.id = l.account_id
  WHERE e.status IN ('posted', 'reversed');

-- ─── 2. Balance générale à six colonnes ───
CREATE FUNCTION public.gl_balance(_from date, _to date, _with_closing boolean DEFAULT false)
RETURNS TABLE (account_id uuid, code text, name text, account_type text,
  opening_debit numeric, opening_credit numeric, period_debit numeric, period_credit numeric,
  closing_debit numeric, closing_credit numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH m AS (
    SELECT l.account_id,
           COALESCE(sum(l.debit - l.credit) FILTER (WHERE e.entry_date < _from), 0) AS opening,
           COALESCE(sum(l.debit) FILTER (WHERE e.entry_date >= _from AND (_with_closing OR e.source <> 'year_end_result')), 0) AS pd,
           COALESCE(sum(l.credit) FILTER (WHERE e.entry_date >= _from AND (_with_closing OR e.source <> 'year_end_result')), 0) AS pc
      FROM public.journal_lines l
      JOIN public.journal_entries e ON e.id = l.entry_id
     WHERE e.tenant_id = public.get_user_tenant_id(auth.uid())
       AND e.status IN ('posted', 'reversed')
       AND e.entry_date <= _to
     GROUP BY l.account_id
  )
  SELECT a.id, a.code, a.name, a.account_type,
         GREATEST(m.opening, 0), GREATEST(-m.opening, 0),
         m.pd, m.pc,
         GREATEST(m.opening + m.pd - m.pc, 0), GREATEST(-(m.opening + m.pd - m.pc), 0)
    FROM m JOIN public.gl_accounts a ON a.id = m.account_id
   WHERE m.opening <> 0 OR m.pd <> 0 OR m.pc <> 0
   ORDER BY a.code
$$;
COMMENT ON FUNCTION public.gl_balance(date, date, boolean) IS
  'Balance générale à six colonnes de la société de l''appelant. Ouverture = historique avant _from ; mouvements = [_from, _to] hors détermination du résultat sauf _with_closing.';

-- ─── 3. Grand livre par période ───
CREATE FUNCTION public.gl_ledger(_from date, _to date, _account_id uuid DEFAULT NULL, _with_closing boolean DEFAULT false)
RETURNS TABLE (account_id uuid, code text, name text, line_kind text, entry_id uuid, entry_date date,
  piece_number text, journal_code text, source text, label text, debit numeric, credit numeric, balance numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH l AS (
    SELECT l.id, l.account_id, e.id AS entry_id, e.entry_date, e.piece_number, e.journal_code, e.source,
           COALESCE(NULLIF(btrim(l.description), ''), e.description) AS label, l.debit, l.credit
      FROM public.journal_lines l
      JOIN public.journal_entries e ON e.id = l.entry_id
     WHERE e.tenant_id = public.get_user_tenant_id(auth.uid())
       AND e.status IN ('posted', 'reversed')
       AND e.entry_date <= _to
       AND (_account_id IS NULL OR l.account_id = _account_id)
  ), o AS (
    SELECT account_id, sum(debit - credit) AS opening FROM l WHERE entry_date < _from GROUP BY account_id
  ), p AS (
    SELECT * FROM l WHERE entry_date >= _from AND (_with_closing OR source <> 'year_end_result')
  ), comptes AS (
    SELECT account_id FROM o WHERE opening <> 0 UNION SELECT account_id FROM p
  )
  SELECT a.id, a.code, a.name, 'opening', NULL::uuid, _from, NULL::text, NULL::text, NULL::text, 'Report à nouveau',
         GREATEST(COALESCE(o.opening, 0), 0), GREATEST(-COALESCE(o.opening, 0), 0), COALESCE(o.opening, 0)
    FROM comptes c JOIN public.gl_accounts a ON a.id = c.account_id LEFT JOIN o ON o.account_id = c.account_id
  UNION ALL
  SELECT a.id, a.code, a.name, 'line', p.entry_id, p.entry_date, p.piece_number, p.journal_code, p.source, p.label,
         p.debit, p.credit,
         COALESCE(o.opening, 0) + sum(p.debit - p.credit) OVER (PARTITION BY p.account_id ORDER BY p.entry_date, p.piece_number, p.id
           ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)
    FROM p JOIN public.gl_accounts a ON a.id = p.account_id LEFT JOIN o ON o.account_id = p.account_id
  ORDER BY 2, 4 DESC, 6, 7, 5
$$;
COMMENT ON FUNCTION public.gl_ledger(date, date, uuid, boolean) IS
  'Grand livre de la société de l''appelant : une ligne « opening » (report à nouveau) par compte, puis ses lignes de la période avec solde progressif.';

GRANT EXECUTE ON FUNCTION public.gl_balance(date, date, boolean), public.gl_ledger(date, date, uuid, boolean) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.gl_balance(date, date, boolean), public.gl_ledger(date, date, uuid, boolean) FROM anon;

-- ─── 4. Réglages d'impression des pièces et états comptables ───
CREATE FUNCTION public.gl_signature_labels_ok(_labels text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT cardinality(_labels) <= 4
     AND NOT EXISTS (SELECT 1 FROM unnest(_labels) x WHERE x IS NULL OR length(btrim(x)) NOT BETWEEN 1 AND 60)
$$;

CREATE TABLE public.gl_document_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  show_signatures boolean NOT NULL DEFAULT true,
  entry_signatures text[] NOT NULL DEFAULT ARRAY['Établi par', 'Validé par']
    CHECK (public.gl_signature_labels_ok(entry_signatures)),
  report_signatures text[] NOT NULL DEFAULT ARRAY['Le comptable', 'Le dirigeant']
    CHECK (public.gl_signature_labels_ok(report_signatures)),
  report_note text DEFAULT 'Rubriques calculées sur les écritures validées. Correspondances SYSCOHADA à valider par l''expert-comptable.'
    CHECK (report_note IS NULL OR length(report_note) <= 500),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid DEFAULT auth.uid()
);
COMMENT ON TABLE public.gl_document_settings IS
  'Impression des pièces comptables (écritures, brouillard, journal, grand livre) et des états : signatures et mention. Absente = valeurs par défaut des colonnes.';

INSERT INTO public.erp_permission_catalog (code, module, action, label)
VALUES ('accounting.documents', 'accounting', 'documents', 'Paramétrer l''impression des pièces et états comptables (signatures, mention)')
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.erp_system_role_permissions (role_code, permission_code)
VALUES ('admin', 'accounting.documents'), ('accountant', 'accounting.documents')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'on', true) IS NOT NULL AS alimentation;
INSERT INTO public.erp_role_permissions (role_id, permission_code)
SELECT r.id, sp.permission_code
  FROM public.erp_roles r
  JOIN public.erp_system_role_permissions sp ON sp.role_code = r.code
 WHERE r.is_system AND r.code IN ('admin', 'accountant') AND sp.permission_code = 'accounting.documents'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true) IS NOT NULL AS fin_alimentation;

ALTER TABLE public.gl_document_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_document_settings FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Paramétrage habilité" ON public.gl_document_settings FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'accounting.documents'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'accounting.documents'));
REVOKE ALL ON public.gl_document_settings FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.gl_document_settings TO authenticated;

-- Réglage effectif de la société de l'appelant : sa ligne, sinon les valeurs par défaut des colonnes.
-- Ajouter une colonne à gl_document_settings impose de compléter ce ROW.
CREATE FUNCTION public.gl_document_setting() RETURNS public.gl_document_settings
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT s FROM public.gl_document_settings s WHERE s.tenant_id = public.get_user_tenant_id(auth.uid())),
    ROW(public.get_user_tenant_id(auth.uid()), true, ARRAY['Établi par', 'Validé par'], ARRAY['Le comptable', 'Le dirigeant'],
        'Rubriques calculées sur les écritures validées. Correspondances SYSCOHADA à valider par l''expert-comptable.',
        now(), NULL)::public.gl_document_settings)
$$;
GRANT EXECUTE ON FUNCTION public.gl_document_setting() TO authenticated;
REVOKE EXECUTE ON FUNCTION public.gl_document_setting(), public.gl_signature_labels_ok(text[]) FROM anon;

SELECT public.install_tenant_isolation_triggers();
