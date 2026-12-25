-- V477 : le contrôle budgétaire ne vérifie qu'une HAUSSE de consommation (décision du propriétaire, modèle SAP).
--
-- Avant : une demande ou une commande, acceptée à sa soumission, était recontrôlée à son approbation. Une
-- dérogation accordée entre-temps à une autre pièce faisait refuser l'approbation de la plus ancienne.
-- Après :
--   * une pièce réserve le budget dès sa soumission, et son approbation ne recontrôle rien ;
--   * une commande soumise, en attente d'approbation, compte dans le pré-engagé ;
--   * une demande convertie reste pré-engagée tant que sa commande est un brouillon (ou rejetée) :
--     la réservation ne disparaît plus entre la conversion et la soumission de la commande.

CREATE OR REPLACE FUNCTION public.budget_precommitted(_tenant uuid, _code text, _from date, _to date, _except uuid DEFAULT NULL::uuid, _value uuid DEFAULT NULL::uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((
    SELECT sum(greatest(
             CASE WHEN _value IS NULL THEN pr.estimated_total ELSE public.document_amount_in_scope('PR', pr.id, _value) END
             - public.requisition_sourced_amount(pr.id, _value, ARRAY['pending_approval', 'approved', 'ordered', 'partially_received', 'received']), 0))
      FROM public.purchase_requisitions pr
     WHERE pr.tenant_id = _tenant AND (public.budget_setting(_tenant)).precommit_requisitions
       AND ((pr.status IN ('pending_approval', 'approved') AND pr.po_id IS NULL)
            OR (pr.status = 'converted' AND EXISTS (SELECT 1 FROM public.purchase_orders d
                                                     WHERE d.id = pr.po_id AND d.status IN ('draft', 'rejected'))))
       AND pr.request_date BETWEEN _from AND _to AND (_except IS NULL OR pr.id <> _except)
       AND EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.id = public.posting_account(_tenant, 'PURCHASES') AND g.code LIKE _code || '%')), 0)
  + COALESCE((
    SELECT sum(CASE WHEN _value IS NULL THEN po.total ELSE public.document_amount_in_scope('PO', po.id, _value) END)
      FROM public.purchase_orders po
     WHERE po.tenant_id = _tenant AND po.status = 'pending_approval'
       AND po.order_date BETWEEN _from AND _to
       AND EXISTS (SELECT 1 FROM public.gl_accounts g
                    WHERE g.id = public.posting_account_for(_tenant, 'PURCHASES', public.supplier_account_set(po.supplier_id)) AND g.code LIKE _code || '%')), 0)
$function$;

-- Part de la demande d'origine encore pré-engagée et reprise par cette commande : elle ne se compte pas contre elle.
CREATE OR REPLACE FUNCTION qerp_module_internal.po_requisition_release(_po uuid, _value uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((
  SELECT sum(round(l.total * least(p.qty, greatest(l.quantity - COALESCE(o.qty, 0), 0)) / l.quantity, 2))
    FROM public.purchase_orders po
    JOIN LATERAL (SELECT x.requisition_line_id, sum(x.quantity) AS qty FROM public.po_lines x
                   WHERE x.po_id = po.id AND x.requisition_line_id IS NOT NULL GROUP BY 1) p ON true
    JOIN public.requisition_lines l ON l.id = p.requisition_line_id AND l.quantity > 0
    JOIN public.purchase_requisitions r ON r.id = l.requisition_id AND r.tenant_id = po.tenant_id
     AND ((r.status IN ('pending_approval', 'approved') AND r.po_id IS NULL)
          OR (r.status = 'converted' AND r.po_id = po.id AND po.status IN ('draft', 'rejected')))
    LEFT JOIN LATERAL (SELECT sum(x.quantity) AS qty FROM public.po_lines x JOIN public.purchase_orders y ON y.id = x.po_id
                        WHERE x.requisition_line_id = l.id AND y.id <> po.id
                          AND y.status IN ('pending_approval', 'approved', 'ordered', 'partially_received', 'received')) o ON true
   WHERE po.id = _po AND (public.budget_setting(po.tenant_id)).precommit_requisitions
     AND (_value IS NULL OR public.line_effective_analytics('PR', l.id) && public.analytic_value_scope(_value))), 0)
  -- Commande convertie sans ligne rattachée à celles de la demande : la demande entière est reprise.
  + COALESCE((
  SELECT sum(CASE WHEN _value IS NULL THEN r.estimated_total ELSE public.document_amount_in_scope('PR', r.id, _value) END)
    FROM public.purchase_orders po
    JOIN public.purchase_requisitions r ON r.po_id = po.id AND r.tenant_id = po.tenant_id AND r.status = 'converted'
   WHERE po.id = _po AND po.status IN ('draft', 'rejected') AND (public.budget_setting(po.tenant_id)).precommit_requisitions
     AND NOT EXISTS (SELECT 1 FROM public.po_lines x JOIN public.requisition_lines rl ON rl.id = x.requisition_line_id
                      WHERE x.po_id = po.id AND rl.requisition_id = r.id)), 0)
$function$;

-- Une pièce déjà réservée (soumise) n'est pas recontrôlée à son approbation.
SELECT qerp_module_internal.patch_function('public.check_budget_on_pr()'::regprocedure,
  $a$OR NEW.status NOT IN ('pending_approval', 'approved') OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;$a$,
  $b$OR NEW.status NOT IN ('pending_approval', 'approved') OR NEW.status IS NOT DISTINCT FROM OLD.status
     OR OLD.status IN ('pending_approval', 'approved') THEN RETURN NEW; END IF;$b$);

SELECT qerp_module_internal.patch_function('public.check_budget_on_po()'::regprocedure,
  $a$OR NEW.status NOT IN ('pending_approval', 'approved') OR NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;$a$,
  $b$OR NEW.status NOT IN ('pending_approval', 'approved') OR NEW.status IS NOT DISTINCT FROM OLD.status
     OR OLD.status = 'pending_approval' THEN RETURN NEW; END IF;$b$);

-- Une commande qui ne fait que reprendre la réservation de sa demande n'augmente pas la consommation :
-- elle passe, même si une dérogation accordée ailleurs a rendu le disponible négatif. Cela ne vaut que si
-- les demandes sont contrôlées à leur soumission : sinon la demande n'a jamais été vérifiée, et la commande
-- reste le point de contrôle.
SELECT qerp_module_internal.patch_function('public.check_budget_on_po()'::regprocedure,
  $a$IF _amt > 0 AND _amt > _free THEN$a$,
  $b$IF _amt > 0 AND _amt > _free
       AND (_amt > _free - _a.available OR NOT (public.budget_setting(NEW.tenant_id)).control_requisitions) THEN$b$);
