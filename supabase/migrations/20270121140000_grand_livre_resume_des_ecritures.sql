-- V499 — Grand livre : résumé des écritures (audit 67).
-- Les écrans ne chargent plus toutes les écritures. Leurs compteurs, indicateurs et totaux viennent d'ici et restent exacts
-- sur toute la société : une ligne par origine, statut et état d'approbation.
--   entry_count, total_*  : toutes les dates ;
--   period_*              : écritures datées entre _from et _to (borne absente = sans limite).

CREATE FUNCTION public.gl_entry_summary(_from date DEFAULT NULL, _to date DEFAULT NULL)
 RETURNS TABLE(source text, status text, approval_status text, entry_count bigint, total_debit numeric, total_credit numeric,
   period_count bigint, period_debit numeric, period_credit numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
 -- La compilation à la volée coûte ici plus qu'elle ne rapporte (0,8 s au lieu de 0,4 s).
 SET jit TO 'off'
AS $function$
  -- Les lignes sont regroupées sans passer par les écritures : la règle de lecture s'applique alors en une fois
  -- (0,4 s pour 100 000 écritures, contre 1,7 s en les joignant d'abord).
  WITH li AS (
    SELECT l.entry_id, SUM(l.debit) AS debit, SUM(l.credit) AS credit FROM public.journal_lines l GROUP BY l.entry_id
  ),
  je AS (
    SELECT e.id, e.source, e.status, e.approval_status,
           (_from IS NULL OR e.entry_date >= _from) AND (_to IS NULL OR e.entry_date <= _to) AS in_period
      FROM public.journal_entries e
     WHERE e.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))
  )
  SELECT je.source, je.status, je.approval_status,
         count(*), COALESCE(SUM(li.debit), 0), COALESCE(SUM(li.credit), 0),
         count(*) FILTER (WHERE je.in_period),
         COALESCE(SUM(li.debit) FILTER (WHERE je.in_period), 0), COALESCE(SUM(li.credit) FILTER (WHERE je.in_period), 0)
    FROM je LEFT JOIN li ON li.entry_id = je.id
   GROUP BY je.source, je.status, je.approval_status
   ORDER BY je.source, je.status, je.approval_status
$function$;
REVOKE ALL ON FUNCTION public.gl_entry_summary(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_entry_summary(date, date) TO authenticated;
