-- V491 — Libellés clairs des écritures automatiques (demande du propriétaire, 25/12/2026).
-- Les écritures clients, les règlements fournisseurs et les contre-passations portaient un libellé anglais sans nom
-- de tiers (« AR Invoice: INV-2026-0001 »). Seul le libellé des NOUVELLES écritures change : comptes, montants et
-- source sont intacts, et une écriture comptabilisée reste intangible.

CREATE FUNCTION qerp_module_internal.payment_entry_label(_type text, _invoice uuid, _reference text) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE _type WHEN 'ar_receipt' THEN 'Encaissement' ELSE 'Règlement' END
      || COALESCE(' facture ' || d.number, '') || COALESCE(', ' || NULLIF(btrim(d.party), ''), '')
      || COALESCE(' (réf. ' || NULLIF(btrim(_reference), '') || ')', '')
    FROM (SELECT 1) one
    LEFT JOIN LATERAL (
      SELECT i.invoice_number AS number, c.name AS party
        FROM public.ar_invoices i JOIN public.customers c ON c.id = i.customer_id
       WHERE _type = 'ar_receipt' AND i.id = _invoice
      UNION ALL
      SELECT i.invoice_number, s.name
        FROM public.ap_invoices i JOIN public.suppliers s ON s.id = i.supplier_id
       WHERE _type = 'ap_payment' AND i.id = _invoice) d ON true;
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.payment_entry_label(text, uuid, text) FROM PUBLIC;

SELECT qerp_module_internal.patch_function('public.on_ar_invoice_posted()',
  $o$'AR Invoice: '||NEW.invoice_number$o$,
  $n$'Facture ' || NEW.invoice_number || COALESCE(', ' || (SELECT c.name FROM public.customers c WHERE c.id = NEW.customer_id), '')$n$);

SELECT qerp_module_internal.patch_function('public.on_ap_payment_recorded()',
  $o$'AR Receipt: '||COALESCE(NEW.reference, NEW.id::text)$o$,
  $n$qerp_module_internal.payment_entry_label('ar_receipt', NEW.ar_invoice_id, NEW.reference)$n$);
SELECT qerp_module_internal.patch_function('public.on_ap_payment_recorded()',
  $o$'AP Payment: '||COALESCE(NEW.reference, NEW.id::text)$o$,
  $n$qerp_module_internal.payment_entry_label('ap_payment', NEW.ap_invoice_id, NEW.reference)$n$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.reverse_journal_entry(uuid,date,text)',
  $o$'Reversal of '||_src.entry_number||' — '||COALESCE(_reason,'')$o$,
  $n$'Contre-passation de ' || COALESCE(_src.piece_number, _src.entry_number) || COALESCE(' (' || NULLIF(_src.description, '') || ')', '') || COALESCE(' — ' || NULLIF(btrim(_reason), ''), '')$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.reverse_journal_entry(uuid,date,text)',
  $o$'Reversal: '||COALESCE(_line.description,'')$o$,
  $n$'Contre-passation' || COALESCE(' : ' || NULLIF(_line.description, ''), '')$n$);
