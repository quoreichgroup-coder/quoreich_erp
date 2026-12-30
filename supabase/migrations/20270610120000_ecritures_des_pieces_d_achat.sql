-- V642 — audit 85, lot E : une réception, un retour fournisseur et un dossier d'import montrent leurs écritures.
-- Droits de l'appelant (RLS) : aucune écriture ni pièce d'une autre société.
CREATE FUNCTION public.purchase_document_entries(_kind text, _id uuid)
RETURNS TABLE(entry_id uuid, piece_number text, entry_date date, description text, status text, amount numeric)
LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  WITH ids AS (
    SELECT m.journal_entry_id AS id FROM public.stock_movements m
     WHERE m.reference_id = _id AND m.reference_type = CASE _kind WHEN 'receipt' THEN 'goods_receipt' WHEN 'return' THEN 'supplier_return' END
    UNION SELECT g.journal_entry_id FROM public.grni_ledger g WHERE g.source_id = _id AND g.source = CASE _kind WHEN 'receipt' THEN 'receipt' WHEN 'return' THEN 'return' END
    UNION SELECT f.allocation_entry_id FROM public.import_files f WHERE _kind = 'import_file' AND f.id = _id
    UNION SELECT a.journal_entry_id FROM public.import_file_adjustments a WHERE _kind = 'import_file' AND a.import_file_id = _id
    UNION SELECT t.journal_entry_id FROM public.import_file_transfers t WHERE _kind = 'import_file' AND t.import_file_id = _id)
  SELECT e.id, e.piece_number::text, e.entry_date, e.description::text, e.status::text, (SELECT COALESCE(sum(l.debit), 0) FROM public.journal_lines l WHERE l.entry_id = e.id)
    FROM public.journal_entries e JOIN ids ON ids.id = e.id
   WHERE e.tenant_id = public.get_user_tenant_id(auth.uid()) AND public.company_module_active('Procurement')
   ORDER BY e.entry_date, e.piece_number
$function$;
REVOKE ALL ON FUNCTION public.purchase_document_entries(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.purchase_document_entries(text, uuid) TO authenticated;
CREATE INDEX IF NOT EXISTS grni_ledger_source ON public.grni_ledger (source, source_id);
