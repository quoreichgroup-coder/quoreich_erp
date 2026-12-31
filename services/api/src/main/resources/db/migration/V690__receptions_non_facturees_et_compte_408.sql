-- V690 — audit 85, lot A : réceptions non facturées et compte des factures non parvenues.
--   R1 : la clôture signale la marchandise reçue dont l'achat n'est pas encore en charge (réglable par société).
--   R2 : une réception engagée au compte des factures non parvenues se solde toujours par ce compte, même si l'option change.
--   R3 : la concordance compare ce compte au détail des réceptions, à la date demandée.

-- ─── R1 ───
ALTER TABLE public.procurement_settings ADD COLUMN uninvoiced_receipt_control text NOT NULL DEFAULT 'warning'
  CONSTRAINT procurement_settings_uninvoiced_receipt_check CHECK (uninvoiced_receipt_control IN ('off', 'info', 'warning', 'block'));
COMMENT ON COLUMN public.procurement_settings.uninvoiced_receipt_control IS
  'Clôture du mois : que faire des réceptions sans facture ni engagement au compte des factures non parvenues.';

SELECT qerp_module_internal.patch_function('public.procurement_setting(uuid)',
$o$_s.approval_separation := 'author_and_editors';$o$,
$n$_s.approval_separation := 'author_and_editors'; _s.uninvoiced_receipt_control := 'warning';$n$);

-- Par commande et à une date : reçu net des retours, moins facturé approuvé ; « engaged » est déjà au compte 408.
-- Droits du propriétaire, société de l'appelant seulement : la RLS ligne à ligne coûtait 6 ms par réception.
-- Une facture entièrement créditée ne compte plus. Les factures sans ligne de commande se déduisent du total.
CREATE FUNCTION qerp_module_internal.purchase_receipts_uninvoiced(_as_of date)
RETURNS TABLE(po_id uuid, po_number text, supplier_id uuid, supplier_name text, amount numeric, engaged numeric, uncharged numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  received AS (
    SELECT gl.po_line_id, sum(gl.quantity_received) AS qty, sum(gl.quantity_received * COALESCE(pl.unit_cost, 0)) AS value,
           COALESCE(sum(gl.quantity_received) FILTER (WHERE NOT EXISTS (SELECT 1 FROM public.grni_ledger k WHERE k.source = 'receipt' AND k.source_id = g.id AND k.po_line_id = gl.po_line_id)), 0) AS unbooked
      FROM public.goods_receipts g JOIN t ON t.id = g.tenant_id
      JOIN public.gr_lines gl ON gl.gr_id = g.id JOIN public.po_lines pl ON pl.id = gl.po_line_id
     WHERE g.status = 'completed' AND g.receipt_date <= _as_of AND gl.po_line_id IS NOT NULL GROUP BY 1
  ), returned AS (
    SELECT rl.po_line_id, sum(rl.quantity) AS qty FROM public.supplier_returns r JOIN t ON t.id = r.tenant_id
      JOIN public.supplier_return_lines rl ON rl.return_id = r.id
     WHERE r.return_date <= _as_of GROUP BY 1
  ), invoices AS (
    SELECT i.id, i.po_id, i.subtotal FROM public.ap_invoices i JOIN t ON t.id = i.tenant_id
     WHERE i.approval_status = 'approved' AND i.status <> 'cancelled' AND COALESCE(i.posting_date, i.invoice_date) <= _as_of
       AND NOT (i.subtotal > 0 AND COALESCE((SELECT sum(c.subtotal) FROM public.ap_credit_notes c WHERE c.invoice_id = i.id AND c.credit_date <= _as_of), 0) >= i.subtotal)
  ), invoiced AS (
    SELECT l.po_line_id, sum(l.quantity) AS qty FROM invoices i JOIN public.ap_invoice_lines l ON l.invoice_id = i.id
     WHERE l.po_line_id IS NOT NULL GROUP BY 1
  ), header_only AS (
    SELECT i.po_id, sum(i.subtotal) AS net FROM invoices i
     WHERE i.po_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.ap_invoice_lines l WHERE l.invoice_id = i.id AND l.po_line_id IS NOT NULL) GROUP BY 1
  ), booked AS (
    SELECT pl.po_id, sum(g.amount) AS amount FROM public.grni_ledger g JOIN t ON t.id = g.tenant_id
      JOIN public.journal_entries e ON e.id = g.journal_entry_id JOIN public.po_lines pl ON pl.id = g.po_line_id
     WHERE e.entry_date <= _as_of GROUP BY 1
  ), orders AS (
    -- Une réception engagée à sa validation n'est jamais « absente des charges », quel que soit le cours ou l'arrondi.
    SELECT pl.po_id, sum(round(x.rest * r.value / nullif(r.qty, 0), 2)) AS amount, sum(round(least(x.rest, r.unbooked) * r.value / nullif(r.qty, 0), 2)) AS uncharged
      FROM received r JOIN public.po_lines pl ON pl.id = r.po_line_id
      LEFT JOIN returned b ON b.po_line_id = r.po_line_id LEFT JOIN invoiced v ON v.po_line_id = r.po_line_id
      CROSS JOIN LATERAL (SELECT greatest(r.qty - COALESCE(b.qty, 0) - COALESCE(v.qty, 0), 0) AS rest) x GROUP BY 1
  )
  SELECT po.id, po.po_number, po.supplier_id, s.name, greatest(o.amount - COALESCE(h.net, 0), 0), greatest(COALESCE(k.amount, 0), 0), greatest(o.uncharged - COALESCE(h.net, 0), 0)
    FROM orders o JOIN public.purchase_orders po ON po.id = o.po_id LEFT JOIN public.suppliers s ON s.id = po.supplier_id
    LEFT JOIN header_only h ON h.po_id = o.po_id LEFT JOIN booked k ON k.po_id = o.po_id
   WHERE o.amount > COALESCE(h.net, 0)
   ORDER BY po.po_number
$function$;
CREATE FUNCTION public.purchase_receipts_uninvoiced(_as_of date)
RETURNS TABLE(po_id uuid, po_number text, supplier_id uuid, supplier_name text, amount numeric, engaged numeric, uncharged numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement'); RETURN QUERY SELECT * FROM qerp_module_internal.purchase_receipts_uninvoiced($1); END;$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.purchase_receipts_uninvoiced(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.purchase_receipts_uninvoiced(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_receipts_uninvoiced(date) TO authenticated;

SELECT qerp_module_internal.patch_function('public.gl_close_checklist(text)',
$o$      FROM public.production_close_issues(_period) x;
  END IF;$o$,
$n$      FROM public.production_close_issues(_period) x;
  END IF;

  -- 15. Réceptions sans facture ni engagement (V690) : l'achat manque aux charges du mois. Étape absente si « off » ou module inactif.
  _mode := COALESCE((SELECT s.uninvoiced_receipt_control FROM public.procurement_settings s WHERE s.tenant_id = _tenant), 'warning');
  IF _mode <> 'off' AND public.company_module_active('Procurement') THEN
    SELECT count(*), COALESCE(sum(u.uncharged), 0), string_agg(u.po_number, ', ' ORDER BY u.po_number) INTO _n, _d, _txt
      FROM public.purchase_receipts_uninvoiced(_to) u WHERE u.uncharged > 0;
    RETURN QUERY SELECT 15, 'UNINVOICED_RECEIPTS'::text, 'Réceptions facturées ou engagées'::text,
      CASE WHEN _n = 0 OR _mode = 'info' THEN 'pass' WHEN _mode = 'block' THEN 'fail' ELSE 'warning' END,
      _n > 0 AND _mode = 'block', _n,
      CASE WHEN _n = 0 THEN 'Toute la marchandise reçue est facturée ou engagée au compte des factures non parvenues.'
           ELSE format('%s commande(s) reçue(s) sans facture, %s absents des charges : %s. Approvisionnement → Contrôle → Reçu non facturé.', _n, _d, left(_txt, 200)) END;
  END IF;$n$);

-- ─── R2 ───
-- Le registre décide, pas l'option du jour : ce qui a été engagé se solde par le même compte.
SELECT qerp_module_internal.patch_function('public.ap_invoice_journal_entry(public.ap_invoices)',
$o$_grni_on boolean := COALESCE((public.procurement_setting(_inv.tenant_id)).grni_on_receipt, false);$o$,
$n$_grni_on boolean := _inv.po_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.po_lines p WHERE p.po_id = _inv.po_id AND public.grni_open(p.id) > 0);$n$);
SELECT qerp_module_internal.patch_function('public.on_supplier_return_grni()',
$o$  IF NOT COALESCE((public.procurement_setting(_r.tenant_id)).grni_on_receipt, false) THEN RETURN NULL; END IF;
$o$, $n$$n$);

-- ─── R3 ───
CREATE FUNCTION public.procurement_ledger_reconciliation(_as_of date)
RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
LANGUAGE plpgsql STABLE SET search_path TO 'public' AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _tol numeric; _off text[]; _acc uuid[]; _shared boolean; _doc numeric; _led numeric; _pend numeric; _diff numeric;
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('Procurement') THEN RETURN; END IF;
  SELECT s.subledger_tolerance, s.disabled_checks INTO _tol, _off FROM public.gl_control_setting() s;
  _tol := COALESCE(_tol, 0); _as_of := COALESCE(_as_of, CURRENT_DATE);
  IF 'RECON_GRNI' = ANY (COALESCE(_off, '{}')) THEN RETURN; END IF;
  SELECT public.gl_accounts_with_predecessors(COALESCE(array_agg(a), '{}')) INTO _acc FROM public.posting_role_accounts('GRNI') a;
  IF cardinality(_acc) = 0 THEN RETURN; END IF;
  SELECT COALESCE(sum(g.amount), 0) INTO _doc FROM public.grni_ledger g JOIN public.journal_entries e ON e.id = g.journal_entry_id
   WHERE g.tenant_id = _tenant AND e.entry_date <= _as_of AND e.status IN ('posted', 'reversed', 'pending');
  SELECT COALESCE(sum(l.credit - l.debit) FILTER (WHERE e.status IN ('posted', 'reversed')), 0),
         COALESCE(sum(l.credit - l.debit) FILTER (WHERE e.status = 'pending'), 0) INTO _led, _pend
    FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
   WHERE e.tenant_id = _tenant AND e.entry_date <= _as_of AND l.account_id = ANY (_acc);
  IF _doc = 0 AND _led = 0 AND _pend = 0 THEN RETURN; END IF;
  _shared := EXISTS (SELECT 1 FROM public.posting_role_accounts('AP_PAYABLE') a WHERE a = ANY (_acc));
  _diff := round(_doc - _led, 2);
  RETURN QUERY SELECT 'GRNI'::text, 'Achats : réceptions engagées non facturées / compte des factures non parvenues'::text, round(_doc, 2), round(_led, 2), _diff,
    CASE WHEN abs(_diff) <= _tol THEN 'pass' WHEN _shared THEN 'info' WHEN abs(_diff - round(_pend, 2)) <= _tol THEN 'pending' ELSE 'warning' END,
    CASE WHEN abs(_diff) <= _tol THEN 'Réceptions engagées et grand livre concordent.'
         WHEN _shared THEN 'Le compte sert aussi aux fournisseurs : la comparaison n''a pas de sens. Donnez un compte propre aux factures non parvenues.'
         WHEN abs(_diff - round(_pend, 2)) <= _tol THEN format('Écart de %s en attente de passage au grand livre.', round(_pend, 2))
         ELSE 'Écart : écriture passée à la main sur le compte, solde d''ouverture sans réception, ou compte du rôle changé.' END;
END $function$;
REVOKE ALL ON FUNCTION public.procurement_ledger_reconciliation(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.procurement_ledger_reconciliation(date) TO authenticated;

SELECT qerp_module_internal.patch_function('public.gl_subledger_reconciliation(date)',
$o$    FROM public.production_ledger_reconciliation(_as_of) w$o$,
$n$    FROM public.production_ledger_reconciliation(_as_of) w
  UNION ALL
  -- V690 : factures non parvenues (aucune ligne quand le module Approvisionnement est inactif ou le compte jamais utilisé).
  SELECT q.area, q.label, q.subledger, q.ledger, q.difference, q.status, q.detail
    FROM public.procurement_ledger_reconciliation(_as_of) q$n$);

CREATE INDEX IF NOT EXISTS grni_ledger_tenant ON public.grni_ledger (tenant_id, journal_entry_id);
