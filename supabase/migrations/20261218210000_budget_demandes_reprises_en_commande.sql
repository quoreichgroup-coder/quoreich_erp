-- V333 : budget — une demande reprise dans une commande engagée n'est plus pré-engagée (audit 43 §7, reste non couvert
-- par V325 ; accord du propriétaire du 19/12/2026).
--
-- Le sélecteur de lignes (V170) crée une commande qui cite des lignes de demande sans convertir la demande :
-- `purchase_requisitions.po_id` reste vide. La demande approuvée restait donc pré-engagée (budget_precommitted)
-- pendant que la commande approuvée était engagée (budget_committed) : le même besoin comptait deux fois et
-- réduisait le disponible à tort. Même écart dans project_financials quand include_requisitions_in_commitments.
--
-- Règle : la part d'une ligne de demande reprise par des commandes engagées (quantité commandée plafonnée à la
-- quantité demandée, valeur au prorata du montant de la ligne) sort du pré-engagement. Une commande en brouillon
-- ou en approbation n'engage rien : la demande reste pré-engagée jusqu'à l'approbation de la commande, sans trou.
-- La conversion (po_id renseigné) libérait déjà toute la demande ; elle n'est pas comptée deux fois.

CREATE FUNCTION public.requisition_sourced_amount(_pr uuid, _value uuid, _po_statuses text[])
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(sum(round(l.total * least(src.qty, l.quantity) / l.quantity, 2)), 0)
    FROM public.requisition_lines l
    JOIN public.purchase_requisitions r ON r.id = l.requisition_id
    JOIN LATERAL (
      SELECT sum(p.quantity) AS qty
        FROM public.po_lines p
        JOIN public.purchase_orders o ON o.id = p.po_id
       WHERE p.requisition_line_id = l.id AND o.tenant_id = r.tenant_id AND o.status = ANY (_po_statuses)
    ) src ON src.qty > 0
   WHERE l.requisition_id = _pr AND l.quantity > 0
     AND (_value IS NULL OR public.line_effective_analytics('PR', l.id) && public.analytic_value_scope(_value))
$function$;
REVOKE EXECUTE ON FUNCTION public.requisition_sourced_amount(uuid, uuid, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.requisition_sourced_amount(uuid, uuid, text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.budget_precommitted(_tenant uuid, _code text, _from date, _to date, _except uuid DEFAULT NULL, _value uuid DEFAULT NULL)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(sum(greatest(
           CASE WHEN _value IS NULL THEN pr.estimated_total ELSE public.document_amount_in_scope('PR', pr.id, _value) END
           - public.requisition_sourced_amount(pr.id, _value, ARRAY['approved', 'ordered', 'partially_received', 'received']), 0)), 0)
    FROM public.purchase_requisitions pr
   WHERE pr.tenant_id = _tenant AND (public.budget_setting(_tenant)).precommit_requisitions
     AND pr.status IN ('pending_approval', 'approved') AND pr.po_id IS NULL
     AND pr.request_date BETWEEN _from AND _to AND (_except IS NULL OR pr.id <> _except)
     AND EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.id = public.posting_account(_tenant, 'PURCHASES') AND g.code LIKE _code || '%')
$function$;

CREATE OR REPLACE FUNCTION public.project_financials(_from date DEFAULT NULL::date, _to date DEFAULT NULL::date)
 RETURNS TABLE(project_id uuid, budget_costs numeric, budget_revenue numeric, actual_costs numeric, actual_revenue numeric, committed numeric)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  s AS (SELECT COALESCE((SELECT include_requisitions_in_commitments FROM public.project_settings, t WHERE tenant_id = t.id), false) AS pr),
  p AS (SELECT pr.id, pr.analytic_value_id FROM public.projects pr, t WHERE pr.tenant_id = t.id AND pr.analytic_value_id IS NOT NULL),
  act AS (
    SELECT p.id AS project_id,
      SUM(CASE WHEN g.account_type = 'expense' THEN l.debit - l.credit ELSE 0 END) AS costs,
      SUM(CASE WHEN g.account_type = 'revenue' THEN l.credit - l.debit ELSE 0 END) AS revenue
      FROM p
      JOIN public.journal_line_analytics a ON a.value_id = ANY (public.analytic_value_scope(p.analytic_value_id))
      JOIN public.journal_lines l ON l.id = a.line_id
      JOIN public.journal_entries e ON e.id = l.entry_id AND e.status IN ('posted', 'reversed') AND e.source <> 'year_end_result'
      JOIN public.gl_accounts g ON g.id = l.account_id
     WHERE (_from IS NULL OR e.entry_date >= _from) AND (_to IS NULL OR e.entry_date <= _to)
     GROUP BY p.id
  ),
  com AS (
    SELECT p.id AS project_id, SUM(public.document_amount_in_scope('PO', po.id, p.analytic_value_id)) AS amount
      FROM p, t, public.purchase_orders po
     WHERE po.tenant_id = t.id AND po.status IN ('approved', 'ordered', 'partially_received')
     GROUP BY p.id
    UNION ALL
    SELECT p.id, SUM(greatest(public.document_amount_in_scope('PR', r.id, p.analytic_value_id)
             - public.requisition_sourced_amount(r.id, p.analytic_value_id, ARRAY['approved', 'ordered', 'partially_received']), 0))
      FROM p, t, s, public.purchase_requisitions r
     WHERE s.pr AND r.tenant_id = t.id AND r.status = 'approved' AND r.po_id IS NULL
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
         COALESCE((SELECT SUM(c.amount) FROM com c WHERE c.project_id = p.id), 0)
    FROM p LEFT JOIN act ON act.project_id = p.id LEFT JOIN bud ON bud.project_id = p.id
$function$;
