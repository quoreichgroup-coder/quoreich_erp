-- V472 : Projets et grand livre (audit 62, D1, D7, et la lecture de D5 et D9).
--
-- D1. L'engagé d'un projet suivait une règle propre : commandes « approuvée », « commandée » ou « reçue en
--     partie », pour leur montant entier. Une commande reçue et pas encore facturée n'était plus comptée (ni
--     engagée ni réalisée), et une commande reçue en partie restait engagée pour la part déjà facturée, donc déjà
--     dans le réalisé. Le module Budget a la bonne règle depuis V73 : commandes approuvées à reçues, nettes des
--     factures approuvées. Les Projets la réutilisent (budget_committed), sans la recopier ni la modifier.
-- D5. Un projet clôturé ou annulé n'affiche plus d'engagé.
-- D7. Les coûts imputés au projet sur des comptes d'actif (immobilisation en cours, stock) n'étaient dans aucun
--     total. Nouveau total « porté à l'actif », distinct du réalisé.
-- D9. Le grand livre du projet se lit sur une période.

-- ─── Engagé d'un projet : la règle du module Budget, sur toute la durée et tous les comptes ───
CREATE FUNCTION qerp_module_internal.project_committed(_tenant uuid, _value uuid, _with_requisitions boolean)
RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  -- Réception comptabilisée (procurement_settings.grni_on_receipt) : la valeur reçue non facturée est déjà au
  -- réalisé par l'écriture de réception ; elle quitte donc l'engagé, pour que la commande ne compte pas deux fois.
  SELECT greatest(public.budget_committed(_tenant, '', '-infinity'::date, 'infinity'::date, NULL, _value)
         - COALESCE((SELECT sum(greatest(public.grni_open(pl.id), 0))
                       FROM public.purchase_orders po JOIN public.po_lines pl ON pl.po_id = po.id
                      WHERE po.tenant_id = _tenant AND po.status IN ('approved', 'ordered', 'partially_received', 'received')
                        AND public.line_effective_analytics('PO', pl.id) && public.analytic_value_scope(_value)), 0), 0)
       + CASE WHEN _with_requisitions THEN COALESCE((
           SELECT sum(greatest(public.document_amount_in_scope('PR', r.id, _value)
                    - public.requisition_sourced_amount(r.id, _value, ARRAY['approved', 'ordered', 'partially_received', 'received']), 0))
             FROM public.purchase_requisitions r
            WHERE r.tenant_id = _tenant AND r.status = 'approved' AND r.po_id IS NULL), 0) ELSE 0 END
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.project_committed(uuid, uuid, boolean) FROM PUBLIC;

-- Lecture ouverte aux membres : ne répond que pour un projet de la société de l'appelant.
CREATE FUNCTION public.project_committed(_project uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _p record;
BEGIN
  /* company_module_guard */ PERFORM public.require_company_module('ProjectAccounting');
  SELECT p.tenant_id, p.analytic_value_id, p.status,
         COALESCE((SELECT s.include_requisitions_in_commitments FROM public.project_settings s WHERE s.tenant_id = p.tenant_id), false) AS pr
    INTO _p FROM public.projects p WHERE p.id = _project AND p.tenant_id = public.get_user_tenant_id(auth.uid());
  IF NOT FOUND OR _p.analytic_value_id IS NULL OR _p.status IN ('closed', 'cancelled') THEN RETURN 0; END IF;
  RETURN qerp_module_internal.project_committed(_p.tenant_id, _p.analytic_value_id, _p.pr);
END $$;
REVOKE ALL ON FUNCTION public.project_committed(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_committed(uuid) TO authenticated;

-- ─── Chiffres des projets : engagé net, porté à l'actif ───
DROP FUNCTION public.project_financials(date, date);
CREATE FUNCTION public.project_financials(_from date DEFAULT NULL, _to date DEFAULT NULL)
RETURNS TABLE (project_id uuid, budget_costs numeric, budget_revenue numeric, actual_costs numeric, actual_revenue numeric,
               committed numeric, capitalized numeric)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  p AS (SELECT pr.id, pr.analytic_value_id FROM public.projects pr, t WHERE pr.tenant_id = t.id AND pr.analytic_value_id IS NOT NULL),
  act AS (
    SELECT p.id AS project_id,
      SUM(CASE WHEN g.account_type = 'expense' THEN l.debit - l.credit ELSE 0 END) AS costs,
      SUM(CASE WHEN g.account_type = 'revenue' THEN l.credit - l.debit ELSE 0 END) AS revenue,
      SUM(CASE WHEN g.account_type = 'asset' THEN l.debit - l.credit ELSE 0 END) AS capitalized
      FROM p
      JOIN public.journal_line_analytics a ON a.value_id = ANY (public.analytic_value_scope(p.analytic_value_id))
      JOIN public.journal_lines l ON l.id = a.line_id
      JOIN public.journal_entries e ON e.id = l.entry_id AND e.status IN ('posted', 'reversed') AND e.source <> 'year_end_result'
      JOIN public.gl_accounts g ON g.id = l.account_id
     WHERE (_from IS NULL OR e.entry_date >= _from) AND (_to IS NULL OR e.entry_date <= _to)
     GROUP BY p.id
  ),
  bud AS (
    SELECT b.project_id,
      SUM(CASE WHEN g.account_type = 'expense' THEN b.amount ELSE 0 END) AS costs,
      SUM(CASE WHEN g.account_type = 'revenue' THEN b.amount ELSE 0 END) AS revenue
      FROM public.project_budget_lines b JOIN public.gl_accounts g ON g.id = b.gl_account_id, t
     WHERE b.tenant_id = t.id GROUP BY b.project_id
  )
  SELECT p.id, COALESCE(bud.costs, 0), COALESCE(bud.revenue, 0), COALESCE(act.costs, 0), COALESCE(act.revenue, 0),
         public.project_committed(p.id), COALESCE(act.capitalized, 0)
    FROM p LEFT JOIN act ON act.project_id = p.id LEFT JOIN bud ON bud.project_id = p.id
$$;
REVOKE ALL ON FUNCTION public.project_financials(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_financials(date, date) TO authenticated;

-- ─── Grand livre du projet : période, identifiant de l'écriture pour y naviguer ───
DROP FUNCTION public.project_ledger(uuid);
CREATE FUNCTION public.project_ledger(_project uuid, _from date DEFAULT NULL, _to date DEFAULT NULL)
RETURNS TABLE (entry_id uuid, piece_number text, entry_date date, journal_code text, source text, account_code text, account_name text,
               account_type text, description text, debit numeric, credit numeric)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT e.id, e.piece_number, e.entry_date, e.journal_code, e.source, g.code, g.name, g.account_type, COALESCE(l.description, e.description), l.debit, l.credit
    FROM public.projects pr
    JOIN public.journal_line_analytics a ON a.value_id = ANY (public.analytic_value_scope(pr.analytic_value_id))
    JOIN public.journal_lines l ON l.id = a.line_id
    JOIN public.journal_entries e ON e.id = l.entry_id AND e.status IN ('posted', 'reversed') AND e.source <> 'year_end_result'
    JOIN public.gl_accounts g ON g.id = l.account_id
   WHERE pr.id = _project AND pr.tenant_id = public.get_user_tenant_id(auth.uid())
     AND (_from IS NULL OR e.entry_date >= _from) AND (_to IS NULL OR e.entry_date <= _to)
   ORDER BY e.entry_date DESC, e.piece_number DESC
$$;
REVOKE ALL ON FUNCTION public.project_ledger(uuid, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_ledger(uuid, date, date) TO authenticated;
