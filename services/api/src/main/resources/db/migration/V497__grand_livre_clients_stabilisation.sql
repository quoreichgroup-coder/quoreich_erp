-- V497 — Grand livre et Clients : lectures rapides, balance âgée à date, annulation avant transfert (audit 67).
--  1. Index et règles de lecture : la société de l'utilisateur est lue une fois par requête, plus une fois par ligne.
--  2. Contrôles du grand livre réécrits par regroupement : même résultat, sans relire les lignes écriture par écriture.
--  3. Balance âgée clients à une date, avec avoirs et acomptes non imputés, et soldes du grand livre à comparer.
--  4. Annuler à une autre date un règlement pas encore transféré garde les deux écritures : effacer la première
--     laissait un écart définitif entre Clients, Trésorerie et Grand livre entre les deux dates.
--  5. Une clôture et une opération du même mois menées en même temps ne se croisent plus.

-- 1. ─── Index et règles de lecture ───
CREATE INDEX journal_lines_entry_idx ON public.journal_lines (entry_id);
CREATE INDEX journal_lines_account_idx ON public.journal_lines (account_id, entry_id);
CREATE INDEX journal_entries_tenant_date_idx ON public.journal_entries (tenant_id, entry_date DESC, id);
CREATE INDEX gl_audit_logs_entry_idx ON public.gl_audit_logs (entry_id) WHERE entry_id IS NOT NULL;

ALTER POLICY je_select_tenant ON public.journal_entries
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
ALTER POLICY jl_select_tenant ON public.journal_lines
  USING (EXISTS (SELECT 1 FROM public.journal_entries je
                  WHERE je.id = journal_lines.entry_id AND je.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))));
ALTER POLICY "Tenant isolation" ON public.journal_line_analytics
  USING (EXISTS (SELECT 1 FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
                  WHERE l.id = journal_line_analytics.line_id AND e.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))));
ALTER POLICY "Lecture société" ON public.gl_audit_logs
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
ALTER POLICY "Lecture société" ON public.gl_accounts
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
ALTER POLICY "Tenant isolation" ON public.journal_batches
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));

-- 2. ─── Contrôles du grand livre ───
CREATE OR REPLACE FUNCTION public.gl_control_findings(_from date, _to date)
 RETURNS TABLE(check_code text, severity text, entry_id uuid, piece_number text, entry_date date, amount numeric, detail text, reviewed boolean, review_comment text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH s AS MATERIALIZED (SELECT * FROM public.gl_control_setting()),
  je AS MATERIALIZED (
    SELECT j.id, j.piece_number, j.entry_date, j.source, j.status, j.description, j.created_by, j.posted_by, j.posted_at
      FROM public.journal_entries j
     WHERE j.tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND j.entry_date BETWEEN _from AND _to AND j.source <> 'year_end_result'
  ),
  li AS (
    SELECT l.entry_id, SUM(l.debit) AS debit, SUM(l.credit) AS credit,
           string_agg(DISTINCT g.code, ', ') FILTER (WHERE NOT g.is_active) AS inactive
      FROM je JOIN public.journal_lines l ON l.entry_id = je.id LEFT JOIN public.gl_accounts g ON g.id = l.account_id
     GROUP BY l.entry_id
  ),
  e AS MATERIALIZED (
    SELECT je.*, COALESCE(li.debit, 0) AS debit, COALESCE(li.credit, 0) AS credit, li.inactive, li.entry_id IS NULL AS empty
      FROM je LEFT JOIN li ON li.entry_id = je.id
  ),
  -- Voisines de même montant et de même libellé dans la fenêtre : comptées toutes, nommées jusqu'à trois.
  dup AS (
    SELECT m.id, m.piece_number, m.entry_date, m.debit, count(*) OVER w - 1 AS others,
           ARRAY[nth_value(m.piece_number, 1) OVER w, nth_value(m.piece_number, 2) OVER w,
                 nth_value(m.piece_number, 3) OVER w, nth_value(m.piece_number, 4) OVER w] AS pieces
      FROM e m WHERE m.source = 'manual' AND m.status = 'posted' AND m.debit > 0
    WINDOW w AS (PARTITION BY m.debit, lower(btrim(COALESCE(m.description, ''))) ORDER BY m.entry_date
                 RANGE BETWEEN make_interval(days => (SELECT s.duplicate_window_days FROM s)) PRECEDING
                           AND make_interval(days => (SELECT s.duplicate_window_days FROM s)) FOLLOWING)
  ),
  f AS (
    SELECT 'UNBALANCED'::text AS check_code, 'critical'::text AS severity, e.id, e.piece_number, e.entry_date, e.debit AS amount,
           format('Débit %s ≠ crédit %s', e.debit, e.credit) AS detail
      FROM e WHERE e.status IN ('posted', 'reversed') AND e.debit <> e.credit
    UNION ALL
    SELECT 'EMPTY_POSTED', 'critical', e.id, e.piece_number, e.entry_date, 0, 'Écriture comptabilisée sans ligne'
      FROM e WHERE e.status IN ('posted', 'reversed') AND e.empty
    UNION ALL
    SELECT 'LARGE_ENTRY', 'warning', e.id, e.piece_number, e.entry_date, e.debit,
           format('Montant au-delà du seuil paramétré (%s)', s.large_entry_threshold)
      FROM e, s WHERE s.large_entry_threshold IS NOT NULL AND e.status = 'posted' AND e.debit >= s.large_entry_threshold
    UNION ALL
    SELECT 'DUPLICATE', 'warning', d.id, d.piece_number, d.entry_date, d.debit,
           'Écriture manuelle semblable : '
             || (SELECT string_agg(x.p, ', ' ORDER BY x.p) FROM (SELECT p FROM unnest(d.pieces) p WHERE p <> d.piece_number LIMIT 3) x)
             || CASE WHEN d.others > 3 THEN format(' et %s autre(s)', d.others - 3) ELSE '' END
      FROM dup d WHERE d.others > 0
    UNION ALL
    SELECT 'SOD', 'warning', e.id, e.piece_number, e.entry_date, e.debit, 'Écriture manuelle saisie et comptabilisée par la même personne'
      FROM e WHERE e.source = 'manual' AND e.status = 'posted' AND e.created_by IS NOT NULL AND e.created_by = e.posted_by
    UNION ALL
    SELECT 'BACKDATED', 'info', e.id, e.piece_number, e.entry_date, e.debit,
           format('Comptabilisée %s jour(s) après la date de pièce', (e.posted_at::date - e.entry_date))
      FROM e, s WHERE s.backdating_days IS NOT NULL AND e.source = 'manual' AND e.status = 'posted'
       AND e.posted_at IS NOT NULL AND e.posted_at::date - e.entry_date > s.backdating_days
    UNION ALL
    SELECT 'INACTIVE_ACCOUNT', 'info', e.id, e.piece_number, e.entry_date, e.debit, 'Ligne sur un compte désormais inactif : ' || e.inactive
      FROM e WHERE e.status = 'posted' AND e.inactive IS NOT NULL
  )
  SELECT f.check_code, f.severity, f.id, f.piece_number, f.entry_date, f.amount, f.detail,
         r.id IS NOT NULL, r.comment
    FROM f CROSS JOIN s
    LEFT JOIN public.gl_control_reviews r ON r.tenant_id = s.tenant_id AND r.check_code = f.check_code AND r.entry_id = f.id
   WHERE NOT (f.check_code = ANY (s.disabled_checks))
   ORDER BY CASE f.severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, f.entry_date DESC, f.piece_number
$function$;

CREATE OR REPLACE FUNCTION public.gl_integrity_checks()
 RETURNS TABLE(check_code text, label text, status text, issues bigint, detail text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS MATERIALIZED (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  je AS MATERIALIZED (
    SELECT j.id, j.status, j.journal_code, j.piece_number FROM public.journal_entries j WHERE j.tenant_id = (SELECT id FROM t)
  ),
  li AS MATERIALIZED (
    SELECT je.id, count(l.id) AS n, COALESCE(SUM(l.debit - l.credit), 0) AS ecart
      FROM je LEFT JOIN public.journal_lines l ON l.entry_id = je.id WHERE je.status IN ('posted', 'reversed') GROUP BY je.id
  ),
  num AS (
    SELECT je.journal_code, left(je.piece_number, length(je.journal_code) + 6) AS prefix, count(*) AS n FROM je GROUP BY 1, 2
  ),
  c AS (
    SELECT 'BALANCED'::text AS check_code, 'Écritures comptabilisées équilibrées (débit = crédit)'::text AS label,
           (SELECT count(*) FROM li WHERE li.ecart <> 0) AS issues,
           'fail'::text AS level, 'Toute écriture comptabilisée doit être équilibrée.'::text AS detail
    UNION ALL
    SELECT 'NOT_EMPTY', 'Aucune écriture comptabilisée sans ligne',
           (SELECT count(*) FROM li WHERE li.n = 0), 'fail', 'Une pièce sans ligne ne justifie rien.'
    UNION ALL
    SELECT 'PIECE_SEQUENCE', 'Numérotation continue des pièces par journal et par année',
           (SELECT COALESCE(SUM(pc.last_value - COALESCE((SELECT num.n FROM num
                     WHERE num.journal_code = pc.journal_code AND num.prefix = pc.journal_code || '-' || pc.year || '-'), 0)), 0)::bigint
              FROM public.journal_piece_counters pc, t WHERE pc.tenant_id = t.id),
           'warning', 'Numéros attribués puis disparus (brouillons supprimés) : trous à justifier.'
    UNION ALL
    SELECT 'AUDIT_TRAIL', 'Chaque écriture comptabilisée a sa trace d''audit',
           (SELECT count(*) FROM je WHERE je.status IN ('posted', 'reversed')
              AND NOT EXISTS (SELECT 1 FROM public.gl_audit_logs a WHERE a.entry_id = je.id AND a.action = 'Posted')),
           'warning', 'Écritures sans événement « Posted » dans la piste d''audit (données antérieures au journal d''audit).'
    UNION ALL
    SELECT 'SUBLEDGER_LINKS', 'Pièces des livres auxiliaires reliées à leur écriture',
           (SELECT count(*) FROM public.ar_invoices i, t WHERE i.tenant_id = t.id AND i.status NOT IN ('draft', 'cancelled') AND i.journal_entry_id IS NULL)
           + (SELECT count(*) FROM public.ap_invoices i, t WHERE i.tenant_id = t.id AND i.approval_status = 'approved' AND i.journal_entry_id IS NULL
                AND i.opening_batch_id IS NULL)
           + (SELECT count(*) FROM public.payments p, t WHERE p.tenant_id = t.id AND p.payment_type IN ('ar_receipt', 'ap_payment') AND p.journal_entry_id IS NULL),
           'fail', 'Factures émises ou approuvées et règlements sans écriture comptable (dettes reprises exclues : leur solde vient de l''à-nouveau).'
    UNION ALL
    SELECT 'AUDIT_CHAIN', 'Chaîne de la piste d''audit intacte (SHA-256)',
           (SELECT count(*) FROM public.gl_audit_chain_breaks()),
           'fail', 'Événement modifié, supprimé ou inséré hors du journal : voir Contrôle → Piste d''audit (contrôle non désactivable).'
    UNION ALL
    SELECT 'CHART', 'Plan comptable conforme au référentiel (erreurs)',
           (SELECT count(*) FROM public.chart_of_accounts_issues() x WHERE x.severity = 'error'),
           'warning', 'Détail et corrections : Grand livre → Données de base → Contrôle du plan.'
  )
  SELECT c.check_code, c.label, CASE WHEN c.issues = 0 THEN 'pass' ELSE c.level END, c.issues, c.detail
    FROM c, public.gl_control_setting() s
   WHERE c.check_code = 'AUDIT_CHAIN' OR NOT (c.check_code = ANY (s.disabled_checks))
$function$;

-- 3. ─── Balance âgée clients à une date ───
-- Même modèle que ap_aging_at (V240) : l'état à la date se recompose des règlements datés, jamais du solde du jour.
CREATE FUNCTION public.ar_aging_at(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(kind text, document_id uuid, document_number text, customer_id uuid, customer_name text, document_date date, due_date date,
               total numeric, settled numeric, outstanding numeric, days_overdue integer, currency text, fx_total numeric)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH t AS MATERIALIZED (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  p AS MATERIALIZED (
    SELECT x.ar_invoice_id, x.source_credit_note_id, x.source_advance_id, x.amount FROM public.payments x, t
     WHERE x.tenant_id = t.id AND x.payment_date <= _as_of AND x.payment_type IN ('ar_receipt', 'ar_credit', 'ar_advance')
  ),
  paid AS (SELECT p.ar_invoice_id AS id, sum(p.amount) AS amount FROM p WHERE p.ar_invoice_id IS NOT NULL GROUP BY 1),
  used AS (SELECT COALESCE(p.source_credit_note_id, p.source_advance_id) AS id, sum(p.amount) AS amount FROM p
            WHERE COALESCE(p.source_credit_note_id, p.source_advance_id) IS NOT NULL GROUP BY 1),
  refunded AS (SELECT COALESCE(r.credit_note_id, r.advance_id) AS id, sum(r.amount) AS amount FROM public.ar_customer_refunds r, t
                WHERE r.tenant_id = t.id AND r.refund_date <= _as_of GROUP BY 1),
  d AS (
    SELECT 'invoice'::text AS kind, i.id, i.invoice_number AS number, i.customer_id, i.invoice_date AS ddate, i.due_date AS due,
           i.total, COALESCE(paid.amount, 0) AS settled, i.currency, i.fx_total
      FROM public.ar_invoices i JOIN t ON i.tenant_id = t.id LEFT JOIN paid ON paid.id = i.id
     WHERE i.status NOT IN ('draft', 'cancelled') AND i.invoice_date <= _as_of
    UNION ALL
    SELECT 'credit_note', c.id, c.credit_note_number, c.customer_id, c.credit_date, c.credit_date,
           -c.total, -(COALESCE(u.amount, 0) + COALESCE(r.amount, 0)), NULL, NULL
      FROM public.ar_credit_notes c JOIN t ON c.tenant_id = t.id LEFT JOIN used u ON u.id = c.id LEFT JOIN refunded r ON r.id = c.id
     WHERE c.credit_date <= _as_of
    UNION ALL
    SELECT 'advance', a.id, a.advance_number, a.customer_id, a.received_date, a.received_date,
           -a.amount, -(COALESCE(u.amount, 0) + COALESCE(r.amount, 0)), NULL, NULL
      FROM public.ar_customer_advances a JOIN t ON a.tenant_id = t.id LEFT JOIN used u ON u.id = a.id LEFT JOIN refunded r ON r.id = a.id
     WHERE a.received_date <= _as_of
  )
  SELECT d.kind, d.id, d.number, d.customer_id, c.name, d.ddate, d.due, d.total, d.settled, d.total - d.settled,
         CASE WHEN d.kind = 'invoice' THEN greatest(_as_of - d.due, 0) ELSE 0 END, d.currency, d.fx_total
    FROM d LEFT JOIN public.customers c ON c.id = d.customer_id
   WHERE d.total <> d.settled
$function$;
REVOKE ALL ON FUNCTION public.ar_aging_at(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ar_aging_at(date) TO authenticated;
COMMENT ON FUNCTION public.ar_aging_at(date) IS 'Balance âgée clients à une date : factures émises, avoirs et acomptes non imputés (V497)';

-- Soldes du grand livre à comparer ; NULL quand le module Grand livre est inactif, jamais un faux zéro.
CREATE FUNCTION public.ar_ledger_at(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(receivable numeric, receivable_pending numeric, advances numeric, advances_pending numeric)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH r AS MATERIALIZED (SELECT x AS id FROM public.posting_role_accounts('AR_RECEIVABLE') x),
  a AS MATERIALIZED (SELECT x AS id FROM public.posting_role_accounts('CUSTOMER_ADVANCE') x),
  m AS (
    SELECT l.account_id, e.status = 'pending' AS pending, sum(l.debit - l.credit) AS amount
      FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
     WHERE e.tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND e.status IN ('posted', 'reversed', 'pending')
       AND e.entry_date <= _as_of AND l.account_id IN (SELECT id FROM r UNION SELECT id FROM a)
     GROUP BY 1, 2
  )
  SELECT COALESCE(sum(m.amount) FILTER (WHERE m.account_id IN (SELECT id FROM r) AND NOT m.pending), 0),
         COALESCE(sum(m.amount) FILTER (WHERE m.account_id IN (SELECT id FROM r) AND m.pending), 0),
         COALESCE(-sum(m.amount) FILTER (WHERE m.account_id IN (SELECT id FROM a) AND NOT m.pending), 0),
         COALESCE(-sum(m.amount) FILTER (WHERE m.account_id IN (SELECT id FROM a) AND m.pending), 0)
    FROM m HAVING public.company_module_active('GL')
$function$;
REVOKE ALL ON FUNCTION public.ar_ledger_at(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ar_ledger_at(date) TO authenticated;
COMMENT ON FUNCTION public.ar_ledger_at(date) IS 'Comptes clients et avances clients au grand livre à une date, dont écritures en attente (V497)';

-- 4. ─── Annulation avant transfert ───
CREATE OR REPLACE FUNCTION qerp_module_internal.reverse_journal_entry(_entry_id uuid, _reverse_date date DEFAULT CURRENT_DATE, _reason text DEFAULT 'Contre-passation'::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _src public.journal_entries%ROWTYPE;
  _line public.journal_lines%ROWTYPE;
  _new_id uuid;
  _new_line uuid;
  _new_number text;
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _link public.gl_transfer_links%ROWTYPE;
  _keep boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || _tenant::text, 0));
  SELECT * INTO _src FROM public.journal_entries WHERE id = _entry_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Entry not found'; END IF;
  IF _src.tenant_id <> _tenant THEN RAISE EXCEPTION 'Tenant mismatch'; END IF;

  IF EXISTS(SELECT 1 FROM public.gl_transfer_links l WHERE l.consolidated_entry_id=_src.id) THEN
    RAISE EXCEPTION 'Écriture regroupée : annulez les pièces d''origine pour conserver la traçabilité et éviter une double contre-passation.' USING ERRCODE='QG040';
  END IF;

  -- V497 : annulée à une autre date, la pièce d'un module a bien existé entre les deux dates (chèque déposé puis
  -- impayé). Les deux écritures attendent le transfert ; à la même date, rien n'a existé et l'écriture est retirée.
  _keep := _src.status = 'pending' AND _reverse_date IS DISTINCT FROM _src.entry_date
           AND qerp_module_internal.journal_entry_document(_src.id) IS NOT NULL;

  IF _src.status = 'pending' AND NOT _keep THEN
    PERFORM set_config('qerp.gl_transfer', 'on', true);
    UPDATE public.journal_entries SET status = 'cancelled' WHERE id = _src.id;
    PERFORM set_config('qerp.gl_transfer', 'off', true);
    RETURN _src.id;
  END IF;

  IF _src.status = 'consolidated' THEN
    SELECT * INTO _link FROM public.gl_transfer_links WHERE source_entry_id = _src.id FOR UPDATE;
    IF _link.reversal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Écriture % déjà contre-passée', _src.piece_number USING ERRCODE = 'QG040';
    END IF;
  ELSIF _src.status <> 'posted' AND NOT _keep THEN
    RAISE EXCEPTION 'Only posted entries can be reversed (status=%)', _src.status;
  END IF;

  _new_number := 'REV-' || _src.entry_number || '-' || to_char(now(),'YYYYMMDDHH24MISS');

  INSERT INTO public.journal_entries
    (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES
    (_src.tenant_id, _new_number, _reverse_date,
     'Contre-passation de ' || COALESCE(_src.piece_number, _src.entry_number) || COALESCE(' (' || NULLIF(_src.description, '') || ')', '') || COALESCE(' — ' || NULLIF(btrim(_reason), ''), ''),
     -- L'origine garde le module : la contre-passation attend et se transfère avec lui.
     CASE WHEN _keep THEN _src.source ELSE 'reversal' END, 'draft', auth.uid())
  RETURNING id INTO _new_id;

  FOR _line IN SELECT * FROM public.journal_lines WHERE entry_id = _src.id ORDER BY id LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description, cost_center, department, project, employee_id)
    VALUES (_new_id, _line.account_id, _line.credit, _line.debit,
            'Contre-passation' || COALESCE(' : ' || NULLIF(_line.description, ''), ''), _line.cost_center, _line.department, _line.project, _line.employee_id)
    RETURNING id INTO _new_line;
    INSERT INTO public.journal_line_analytics (line_id, axis_id, value_id)
    SELECT _new_line, la.axis_id, la.value_id FROM public.journal_line_analytics la WHERE la.line_id = _line.id;
  END LOOP;

  IF _keep THEN
    UPDATE public.journal_entries SET status = 'pending' WHERE id = _new_id;
    RETURN _new_id;
  END IF;

  UPDATE public.journal_entries
     SET status='posted', posted_by=auth.uid(), posted_at=now()
   WHERE id = _new_id;

  IF _src.status = 'consolidated' THEN
    -- Ses montants sont dans l'écriture regroupée : l'origine reste « regroupée », la contre-passation est tracée.
    UPDATE public.gl_transfer_links SET reversal_entry_id = _new_id WHERE source_entry_id = _src.id;
  ELSE
    UPDATE public.journal_entries SET status='reversed' WHERE id = _src.id;
  END IF;

  RETURN _new_id;
END; $function$;

-- 5. ─── Balance et grand livre : société lue une fois ───
CREATE OR REPLACE FUNCTION public.gl_balance(_from date, _to date, _with_closing boolean DEFAULT false)
 RETURNS TABLE(account_id uuid, code text, name text, account_type text, opening_debit numeric, opening_credit numeric, period_debit numeric, period_credit numeric, closing_debit numeric, closing_credit numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH m AS (
    SELECT l.account_id,
           COALESCE(sum(l.debit - l.credit) FILTER (WHERE e.entry_date < _from), 0) AS opening,
           COALESCE(sum(l.debit) FILTER (WHERE e.entry_date >= _from AND (_with_closing OR e.source <> 'year_end_result')), 0) AS pd,
           COALESCE(sum(l.credit) FILTER (WHERE e.entry_date >= _from AND (_with_closing OR e.source <> 'year_end_result')), 0) AS pc
      FROM public.journal_lines l
      JOIN public.journal_entries e ON e.id = l.entry_id
     WHERE e.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))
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
$function$;
CREATE OR REPLACE FUNCTION public.gl_ledger(_from date, _to date, _account_id uuid DEFAULT NULL::uuid, _with_closing boolean DEFAULT false)
 RETURNS TABLE(account_id uuid, code text, name text, line_kind text, entry_id uuid, entry_date date, piece_number text, journal_code text, source text, label text, debit numeric, credit numeric, balance numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH l AS (
    SELECT l.id, l.account_id, e.id AS entry_id, e.entry_date, e.piece_number, e.journal_code, e.source,
           COALESCE(NULLIF(btrim(l.description), ''), e.description) AS label, l.debit, l.credit
      FROM public.journal_lines l
      JOIN public.journal_entries e ON e.id = l.entry_id
     WHERE e.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))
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
$function$;

-- 5. ─── Clôture pendant qu'on travaille ───
-- Chaque opération datée partage un verrou sur son mois, la clôture le prend seule. Avant : une opération commencée
-- pendant la clôture lisait la période encore ouverte, attendait, puis s'inscrivait dans la période close.
-- VOLATILE : la période est relue telle qu'elle est maintenant, pas telle qu'elle était au début de l'instruction.
CREATE OR REPLACE FUNCTION public.assert_fiscal_period_open(_tenant uuid, _date date, _module text)
 RETURNS void
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _fy public.fiscal_years%ROWTYPE;
  _code text;
BEGIN
  IF _tenant IS NULL OR _date IS NULL THEN RETURN; END IF;
  IF _module = 'GL' AND COALESCE(current_setting('qerp.year_end_close', true), '') = _tenant::text || ':' || _date::text THEN
    RETURN;
  END IF;
  _code := to_char(_date, 'YYYY-MM');
  -- Jamais d'attente ici : qui tient déjà d'autres verrous et attendrait la clôture la bloquerait à son tour.
  IF NOT pg_try_advisory_xact_lock_shared(hashtextextended('qerp.period:' || _tenant::text || ':' || _code, 0)) THEN
    RAISE EXCEPTION 'La période % est en cours de clôture : réessayez dans un instant', _code USING ERRCODE = 'QG003';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fiscal_years WHERE tenant_id = _tenant) THEN
    SELECT * INTO _fy FROM public.fiscal_years
     WHERE tenant_id = _tenant AND _date BETWEEN start_date AND end_date;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Aucun exercice ne couvre le % : créez-le dans Paramètres → Exercices et périodes',
        to_char(_date, 'DD/MM/YYYY') USING ERRCODE = 'QG003';
    ELSIF _fy.status = 'not_open' THEN
      RAISE EXCEPTION 'L''exercice % n''est pas encore ouvert : opération du % refusée', _fy.code,
        to_char(_date, 'DD/MM/YYYY') USING ERRCODE = 'QG003';
    ELSIF _fy.status = 'closed' THEN
      RAISE EXCEPTION 'L''exercice % est clôturé : opération du % refusée', _fy.code,
        to_char(_date, 'DD/MM/YYYY') USING ERRCODE = 'QG003';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.period_locks
              WHERE tenant_id = _tenant AND period = _code AND module = _module AND status = 'closed') THEN
    RAISE EXCEPTION 'Période % clôturée pour le module % : opération refusée', _code,
      public.fiscal_module_label(_module) USING ERRCODE = 'QG003';
  END IF;
END $function$;

-- Pris avant tout autre verrou et tout contrôle : la clôture attend les opérations du mois déjà commencées.
CREATE OR REPLACE FUNCTION qerp_module_internal.lock_fiscal_period(_period text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT pg_advisory_xact_lock(hashtextextended('qerp.period:' || public.get_user_tenant_id(auth.uid())::text || ':' || _period, 0));
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.lock_fiscal_period(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.set_period_status(_period text, _module text, _status text, _reason text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('GL'); PERFORM qerp_module_internal.lock_fiscal_period($1); PERFORM qerp_module_internal.set_period_status($1,$2,$3,$4); RETURN; END;$function$;
CREATE OR REPLACE FUNCTION public.close_gl_period(_period text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('GL'); PERFORM qerp_module_internal.lock_fiscal_period($1); RETURN qerp_module_internal.close_gl_period($1); END;$function$;
CREATE OR REPLACE FUNCTION public.close_treasury_period(_period text)
 RETURNS public.treasury_period_closes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Treasury'); PERFORM qerp_module_internal.lock_fiscal_period($1); RETURN qerp_module_internal.close_treasury_period($1); END;$function$;
CREATE OR REPLACE FUNCTION public.close_inventory_period(_period text)
 RETURNS public.inventory_period_closes
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); PERFORM qerp_module_internal.lock_fiscal_period($1); RETURN qerp_module_internal.close_inventory_period($1); END;$function$;

-- 6. ─── Contrôle du plan de comptes ───
CREATE OR REPLACE FUNCTION qerp_module_internal.chart_of_accounts_issues()
 RETURNS TABLE(account_id uuid, code text, name text, severity text, issue text, detail text, suggested_code text, suggested_name text, suggested_type text, lines bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _fw text; _fw_name text; _sev text; _pattern text;
  _a record; _ref public.framework_reference_accounts%ROWTYPE; _typed public.framework_reference_accounts%ROWTYPE;
  _hint record; _n bigint; _parent text; _solde numeric;
BEGIN
  IF _tenant IS NULL THEN RETURN; END IF;
  _fw := public.chart_framework(_tenant);
  SELECT COALESCE(f.short_label, f.name) INTO _fw_name FROM public.accounting_frameworks f WHERE f.code = _fw;
  SELECT r.params ->> 'pattern' INTO _pattern FROM public.framework_quality_rules r WHERE r.framework_code = _fw AND r.rule_code = 'CODE_FORMAT';

  -- V497 : nombre de lignes et solde de tous les comptes lus en une fois, au lieu de deux lectures par compte.
  FOR _a IN
    SELECT g.*, COALESCE(m.nombre, 0) AS nombre, COALESCE(m.solde, 0) AS solde
      FROM public.gl_accounts g
      LEFT JOIN (SELECT l.account_id AS id, count(*) AS nombre, sum(l.debit - l.credit) FILTER (WHERE e.status IN ('posted', 'reversed')) AS solde
                   FROM public.journal_entries e JOIN public.journal_lines l ON l.entry_id = e.id
                  WHERE e.tenant_id = _tenant GROUP BY l.account_id) m ON m.id = g.id
     WHERE g.tenant_id = _tenant AND g.is_active ORDER BY g.code
  LOOP
    _n := _a.nombre;
    _ref := public.framework_reference_of(_fw, _a.code);
    SELECT r.* INTO _typed FROM public.framework_reference_accounts r
     WHERE r.framework_code = _fw AND _a.code LIKE r.code || '%' AND r.account_type IS NOT NULL ORDER BY length(r.code) DESC LIMIT 1;
    _hint := NULL;
    SELECT h.code AS hcode, r.name AS hname, r.account_type AS htype INTO _hint
      FROM public.framework_keyword_hints h JOIN public.framework_reference_accounts r ON r.framework_code = h.framework_code AND r.code = h.code
     WHERE h.framework_code = _fw AND public.normalize_account_label(_a.name) ~ h.pattern ORDER BY h.priority, length(h.code) DESC LIMIT 1;

    _sev := public.quality_rule_severity(_tenant, _fw, 'CODE_FORMAT');
    IF _sev IS NOT NULL AND _pattern IS NOT NULL AND _a.code !~ _pattern THEN
      account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Format du code de compte';
      detail := 'Le code ne respecte pas le format du référentiel ' || COALESCE(_fw_name, _fw);
      suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
    END IF;

    IF _ref.code IS NULL OR (length(_ref.code) = 1 AND _a.code <> _ref.code) THEN
      _sev := public.quality_rule_severity(_tenant, _fw, 'CODE_OUTSIDE_PLAN');
      IF _sev IS NOT NULL THEN
        account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Code hors plan ' || COALESCE(_fw_name, _fw);
        detail := 'Aucun compte du référentiel ne correspond au préfixe ' || left(_a.code, 2);
        suggested_code := _hint.hcode; suggested_name := _hint.hname; suggested_type := COALESCE(_hint.htype, _a.account_type); lines := _n; RETURN NEXT;
      END IF;
    ELSE
      IF (_ref.account_type IS NULL AND _a.account_type <> ALL (COALESCE(_ref.allowed_types, ARRAY['asset', 'liability'])))
         OR (_ref.account_type IS NOT NULL AND _a.account_type <> _ref.account_type)
         OR (_ref.account_type IS NULL AND _typed.code IS NOT NULL AND length(_typed.code) > 1 AND _typed.account_type <> _a.account_type) THEN
        _sev := public.quality_rule_severity(_tenant, _fw, 'TYPE_MISMATCH');
        IF _sev IS NOT NULL THEN
          account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Classe et type incohérents';
          detail := 'Le compte ' || _ref.code || ' « ' || _ref.name || ' » du référentiel est de type ' || COALESCE(_ref.account_type, array_to_string(COALESCE(_ref.allowed_types, ARRAY['asset', 'liability']), ' ou '))
            || ', le compte est déclaré ' || _a.account_type;
          suggested_code := _hint.hcode; suggested_name := _hint.hname; suggested_type := COALESCE(_hint.htype, _a.account_type); lines := _n; RETURN NEXT;
        END IF;
      ELSIF NOT public.labels_compatible(_a.name, _ref.name) THEN
        _sev := public.quality_rule_severity(_tenant, _fw, 'LABEL_MISMATCH');
        IF _sev IS NOT NULL THEN
          account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Intitulé différent du compte ' || COALESCE(_fw_name, _fw);
          detail := 'Le code ' || _a.code || ' relève de ' || _ref.code || ' « ' || _ref.name || ' »';
          suggested_code := _hint.hcode; suggested_name := _hint.hname; suggested_type := COALESCE(_hint.htype, _a.account_type); lines := _n; RETURN NEXT;
        END IF;
      END IF;
    END IF;

    _sev := public.quality_rule_severity(_tenant, _fw, 'DUPLICATE_LABEL');
    IF _sev IS NOT NULL AND EXISTS (SELECT 1 FROM public.gl_accounts o WHERE o.tenant_id = _tenant AND o.is_active AND o.id <> _a.id
                AND public.normalize_account_label(o.name) = public.normalize_account_label(_a.name)) THEN
      account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Doublon d''intitulé';
      SELECT string_agg(o.code, ', ' ORDER BY o.code) INTO detail FROM public.gl_accounts o
       WHERE o.tenant_id = _tenant AND o.is_active AND o.id <> _a.id AND public.normalize_account_label(o.name) = public.normalize_account_label(_a.name);
      detail := 'Même intitulé que ' || detail; suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
    END IF;

    IF _a.parent_id IS NOT NULL THEN
      SELECT p.code INTO _parent FROM public.gl_accounts p WHERE p.id = _a.parent_id;
      _sev := public.quality_rule_severity(_tenant, _fw, 'PARENT_MISMATCH');
      IF _sev IS NOT NULL AND NOT public.account_code_is_ancestor(_parent, _a.code) THEN
        account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Compte parent incohérent';
        detail := 'Parent ' || _parent || ' qui ne regroupe pas ce code'; suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
      END IF;
    ELSIF EXISTS (SELECT 1 FROM public.gl_accounts p WHERE p.tenant_id = _tenant AND p.id <> _a.id AND _a.code LIKE p.code || '%' AND length(p.code) < length(_a.code)) THEN
      _sev := public.quality_rule_severity(_tenant, _fw, 'UNLINKED_SUBACCOUNT');
      IF _sev IS NOT NULL THEN
        account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Sous-compte non rattaché';
        detail := 'Un compte de regroupement existe : lancer « Rattacher les sous-comptes »'; suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
      END IF;
    END IF;

    IF _n > 0 AND NOT _a.is_header THEN
      _sev := public.quality_rule_severity(_tenant, _fw, 'ABNORMAL_BALANCE');
      IF _sev IS NOT NULL THEN
        _solde := _a.solde;
        IF (_a.normal_balance = 'debit' AND _solde < 0) OR (_a.normal_balance = 'credit' AND _solde > 0) THEN
          account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Solde anormal';
          detail := 'Solde ' || CASE WHEN _solde < 0 THEN 'créditeur ' ELSE 'débiteur ' END || to_char(abs(_solde), 'FM999G999G999G990D00')
            || ' pour un compte de sens normal ' || CASE _a.normal_balance WHEN 'debit' THEN 'débiteur' ELSE 'créditeur' END;
          suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
        END IF;
      END IF;
    END IF;

    IF _a.is_header AND _n > 0 THEN
      _sev := public.quality_rule_severity(_tenant, _fw, 'HEADER_POSTED');
      IF _sev IS NOT NULL THEN
        account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Compte de regroupement mouvementé';
        detail := _n || ' ligne(s) d''écriture sur un compte non imputable'; suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
      END IF;
    END IF;
  END LOOP;

  _sev := public.quality_rule_severity(_tenant, _fw, 'ROLE_OUTSIDE_CLASS');
  IF _sev IS NULL THEN RETURN; END IF;
  FOR _a IN
    SELECT g.id, g.code, g.name, r.code AS role, r.label, x.prefixes
      FROM public.tenant_posting_accounts t JOIN public.posting_roles r ON r.code = t.role_code
      JOIN public.framework_role_expectations x ON x.framework_code = _fw AND x.role_code = r.code
      JOIN public.gl_accounts g ON g.id = t.gl_account_id
     WHERE t.tenant_id = _tenant AND NOT EXISTS (SELECT 1 FROM unnest(x.prefixes) p WHERE g.code LIKE p || '%')
  LOOP
    SELECT count(*) INTO _n FROM public.journal_lines l WHERE l.account_id = _a.id;
    account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Imputation automatique hors classe attendue';
    detail := 'Le rôle « ' || _a.label || ' » attend un compte ' || array_to_string(_a.prefixes, ' ou ') || 'x';
    suggested_code := NULL; suggested_name := NULL; suggested_type := NULL;
    SELECT r.code, r.name, r.account_type INTO suggested_code, suggested_name, suggested_type
      FROM public.framework_reference_accounts r WHERE r.framework_code = _fw AND r.code = (
        SELECT d.account_code FROM public.accounting_framework_role_defaults d WHERE d.framework_code = _fw AND d.role_code = _a.role);
    lines := _n; RETURN NEXT;
  END LOOP;
END $function$;
