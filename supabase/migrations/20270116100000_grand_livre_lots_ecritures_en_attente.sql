-- V490 — Lots du grand livre : écritures en attente de transfert (audit 66, E5).
-- Un module transféré « à la demande » range ses écritures en attente dans le lot de leur période ; la synthèse ne
-- comptait que les écritures comptabilisées et montrait « 0 écriture ». Les colonnes existantes gardent leur sens ;
-- pending_count et pending_debit s'ajoutent à la fin. Lecture seule : aucune table, aucun droit nouveau.

CREATE OR REPLACE VIEW public.journal_batch_summary WITH (security_invoker = true) AS
SELECT b.id, b.tenant_id, b.batch_number, b.journal_code, COALESCE(j.label, tj.label) AS journal_label, b.period,
       count(DISTINCT e.id) FILTER (WHERE e.status IN ('posted', 'reversed')) AS entry_count,
       COALESCE(sum(l.debit) FILTER (WHERE e.status IN ('posted', 'reversed')), 0) AS total_debit,
       COALESCE(sum(l.credit) FILTER (WHERE e.status IN ('posted', 'reversed')), 0) AS total_credit,
       min(e.piece_number) FILTER (WHERE e.status IN ('posted', 'reversed')) AS first_piece,
       max(e.piece_number) FILTER (WHERE e.status IN ('posted', 'reversed')) AS last_piece,
       CASE WHEN EXISTS (SELECT 1 FROM public.period_locks pl WHERE pl.tenant_id = b.tenant_id AND pl.period = b.period
                           AND pl.module = 'GL' AND pl.status = 'closed') THEN 'closed' ELSE 'open' END AS status,
       b.created_at,
       count(DISTINCT e.id) FILTER (WHERE e.status = 'pending') AS pending_count,
       COALESCE(sum(l.debit) FILTER (WHERE e.status = 'pending'), 0) AS pending_debit
  FROM public.journal_batches b
  LEFT JOIN public.accounting_journals j ON j.code = b.journal_code
  LEFT JOIN public.tenant_journals tj ON tj.tenant_id = b.tenant_id AND tj.code = b.journal_code
  LEFT JOIN public.journal_entries e ON e.batch_id = b.id AND e.status IN ('posted', 'reversed', 'pending')
  LEFT JOIN public.journal_lines l ON l.entry_id = e.id
 GROUP BY b.id, j.label, tj.label;
