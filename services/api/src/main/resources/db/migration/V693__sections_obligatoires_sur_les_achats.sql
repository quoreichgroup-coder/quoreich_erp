-- V693 — audit 85, lot D (R9) : section analytique obligatoire sur les achats.
--   La facture fournisseur sans section obligatoire est refusée à la soumission, avec la ligne en cause.
--   Une réception engagée sans section est signalée dans les anomalies du grand livre, jamais bloquée.

-- Axes obligatoires sans section utilisable, pour un compte et un ensemble de sections.
CREATE FUNCTION qerp_module_internal.missing_axes(_account uuid, _values uuid[]) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT string_agg(a.name, ', ' ORDER BY a.sort_order, a.code)
    FROM public.gl_accounts g JOIN public.analytic_axes a ON a.tenant_id = g.tenant_id AND a.is_active
   WHERE g.id = _account
     AND CASE WHEN g.analytic_policy IN ('required', 'forbidden') THEN g.analytic_policy
              ELSE (SELECT ru.requirement FROM public.analytic_rules ru WHERE ru.axis_id = a.id AND g.code LIKE ru.account_prefix || '%'
                     ORDER BY length(ru.account_prefix) DESC LIMIT 1) END = 'required'
     AND NOT EXISTS (SELECT 1 FROM public.analytic_values v WHERE v.axis_id = a.id AND v.is_active AND v.id = ANY (COALESCE(_values, '{}')))
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.missing_axes(uuid, uuid[]) FROM PUBLIC;

-- Une ligne entièrement couverte par une réception engagée ne touche pas le compte de charge : sa section est celle de la réception.
CREATE FUNCTION qerp_module_internal.ap_missing_sections(_invoice uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  WITH i AS (
    SELECT x.id, public.posting_account_for(x.tenant_id, 'PURCHASES', public.supplier_account_set(x.supplier_id)) AS purchases FROM public.ap_invoices x WHERE x.id = _invoice
  ), rows AS (
    SELECT l.line_no, COALESCE(l.expense_account_id, i.purchases) AS account, public.line_effective_analytics('AP', l.id) AS sections
      FROM i JOIN public.ap_invoice_lines l ON l.invoice_id = i.id LEFT JOIN public.po_lines pl ON pl.id = l.po_line_id
     WHERE l.net_amount <> 0 AND NOT (l.po_line_id IS NOT NULL AND public.grni_open(l.po_line_id) >= round(l.quantity * COALESCE(pl.unit_cost, 0), 2) AND public.grni_open(l.po_line_id) > 0)
    UNION ALL
    SELECT NULL, i.purchases, public.document_analytic_values('AP', i.id) FROM i
     WHERE NOT EXISTS (SELECT 1 FROM public.ap_invoice_lines l WHERE l.invoice_id = i.id)
  )
  SELECT string_agg(CASE WHEN r.line_no IS NULL THEN '' ELSE format('ligne %s, ', r.line_no) END || format('compte %s : %s', g.code, m.axes), ' ; ' ORDER BY r.line_no)
    FROM rows r JOIN public.gl_accounts g ON g.id = r.account CROSS JOIN LATERAL (SELECT qerp_module_internal.missing_axes(r.account, r.sections) AS axes) m
   WHERE m.axes IS NOT NULL
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_missing_sections(uuid) FROM PUBLIC;

SELECT qerp_module_internal.patch_function('qerp_module_internal.ap_invoice_submit(uuid)',
$o$  _lines_po := EXISTS (SELECT 1 FROM public.ap_invoice_lines WHERE invoice_id = _id AND po_line_id IS NOT NULL);
$o$,
$n$  _lines_po := EXISTS (SELECT 1 FROM public.ap_invoice_lines WHERE invoice_id = _id AND po_line_id IS NOT NULL);
  IF qerp_module_internal.ap_missing_sections(_id) IS NOT NULL THEN
    RAISE EXCEPTION 'Facture % : section analytique obligatoire absente (%)', _inv.invoice_number, qerp_module_internal.ap_missing_sections(_id)
      USING ERRCODE = 'QG002', HINT = 'Choisissez la section sur la ligne ou sur la facture.';
  END IF;
$n$);

-- Anomalie : écriture d'achat comptabilisée sans section obligatoire (réceptions engagées, factures approuvées avant cette règle).
SELECT qerp_module_internal.patch_function('public.gl_control_findings(date,date)',
$o$      FROM e WHERE e.status = 'posted' AND e.inactive IS NOT NULL
$o$,
$n$      FROM e WHERE e.status = 'posted' AND e.inactive IS NOT NULL
    UNION ALL
    SELECT 'MISSING_SECTION', 'warning', e.id, e.piece_number, e.entry_date, e.debit, 'Section analytique obligatoire absente : ' || m.missing
      FROM e CROSS JOIN LATERAL (
        SELECT string_agg(DISTINCT g.code || ' (' || a.name || ')', ', ') AS missing
          FROM public.journal_lines l JOIN public.gl_accounts g ON g.id = l.account_id
          JOIN public.analytic_axes a ON a.tenant_id = g.tenant_id AND a.is_active
         WHERE l.entry_id = e.id
           AND CASE WHEN g.analytic_policy IN ('required', 'forbidden') THEN g.analytic_policy
                    ELSE (SELECT ru.requirement FROM public.analytic_rules ru WHERE ru.axis_id = a.id AND g.code LIKE ru.account_prefix || '%'
                           ORDER BY length(ru.account_prefix) DESC LIMIT 1) END = 'required'
           AND NOT EXISTS (SELECT 1 FROM public.journal_line_analytics x WHERE x.line_id = l.id AND x.axis_id = a.id)) m
     WHERE e.status = 'posted' AND e.source IN ('goods_receipt', 'grni_return', 'ap_invoice') AND m.missing IS NOT NULL
$n$);
