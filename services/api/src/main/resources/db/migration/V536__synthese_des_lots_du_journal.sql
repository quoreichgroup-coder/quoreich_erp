-- V536 : synthèse des lots du journal. Les lignes sont totalisées par écriture avant d'être réunies par lot : plus de tri
-- pour compter les écritures distinctes. Mêmes colonnes, mêmes valeurs.
CREATE OR REPLACE VIEW public.journal_batch_summary WITH (security_invoker = true) AS
 SELECT b.id, b.tenant_id, b.batch_number, b.journal_code,
    COALESCE(j.label, tj.label) AS journal_label,
    b.period,
    COALESCE(s.entry_count, 0::bigint) AS entry_count,
    COALESCE(s.total_debit, 0::numeric) AS total_debit,
    COALESCE(s.total_credit, 0::numeric) AS total_credit,
    s.first_piece, s.last_piece,
    CASE WHEN EXISTS (SELECT 1 FROM public.period_locks pl
                       WHERE pl.tenant_id = b.tenant_id AND pl.period = b.period AND pl.module = 'GL' AND pl.status = 'closed')
         THEN 'closed'::text ELSE 'open'::text END AS status,
    b.created_at,
    COALESCE(s.pending_count, 0::bigint) AS pending_count,
    COALESCE(s.pending_debit, 0::numeric) AS pending_debit,
    COALESCE(s.draft_count, 0::bigint) AS draft_count
   FROM public.journal_batches b
   LEFT JOIN public.accounting_journals j ON j.code = b.journal_code
   LEFT JOIN public.tenant_journals tj ON tj.tenant_id = b.tenant_id AND tj.code = b.journal_code
   LEFT JOIN (
     SELECT e.batch_id,
            count(*) FILTER (WHERE e.status IN ('posted', 'reversed')) AS entry_count,
            sum(l.debit) FILTER (WHERE e.status IN ('posted', 'reversed')) AS total_debit,
            sum(l.credit) FILTER (WHERE e.status IN ('posted', 'reversed')) AS total_credit,
            min(e.piece_number) FILTER (WHERE e.status IN ('posted', 'reversed')) AS first_piece,
            max(e.piece_number) FILTER (WHERE e.status IN ('posted', 'reversed')) AS last_piece,
            count(*) FILTER (WHERE e.status = 'pending') AS pending_count,
            sum(l.debit) FILTER (WHERE e.status = 'pending') AS pending_debit,
            count(*) FILTER (WHERE e.status = 'draft') AS draft_count
       FROM public.journal_entries e
       LEFT JOIN (SELECT x.entry_id, sum(x.debit) AS debit, sum(x.credit) AS credit FROM public.journal_lines x GROUP BY x.entry_id) l ON l.entry_id = e.id
      WHERE e.status IN ('posted', 'reversed', 'pending', 'draft')
      GROUP BY e.batch_id) s ON s.batch_id = b.id;
