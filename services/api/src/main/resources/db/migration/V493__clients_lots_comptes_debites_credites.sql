-- V493 : dans un lot de saisie des factures clients, voir pour chaque facture les comptes débités et crédités.
-- Une facture comptabilisée montre son écriture. Un brouillon montre celle que donnerait son émission : la vraie
-- émission est exécutée, lue, puis annulée. Il n'existe donc pas de second calcul des comptes, qui pourrait diverger.
-- Lecture seule : rien n'est conservé, ni numéro, ni écriture. Droits de l'appelant (RLS du grand livre, droit ar.invoice).
CREATE FUNCTION public.ar_invoice_batch_entries(_batch uuid, _invoices uuid[] DEFAULT NULL)
 RETURNS TABLE(invoice_id uuid, preview boolean, entry_id uuid, piece_number text, journal_code text, entry_date date,
               status text, gl_batch text, code text, message text, lines jsonb)
 LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _i record; _e uuid; _tenant uuid := public.get_user_tenant_id(auth.uid());
        _writer boolean := public.has_permission(auth.uid(), 'ar.invoice');
BEGIN
  IF public.company_module_active('AR') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Comptes clients dans la société courante' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ar_invoice_batches b WHERE b.id = _batch AND b.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070';
  END IF;
  FOR _i IN SELECT a.id, a.status AS st, a.journal_entry_id AS e FROM public.ar_invoices a
             WHERE a.tenant_id = _tenant AND a.entry_batch_id = _batch AND (_invoices IS NULL OR a.id = ANY (_invoices))
             ORDER BY a.invoice_date, a.created_at, a.id LOOP
    invoice_id := _i.id; preview := _i.st = 'draft'; _e := _i.e;
    entry_id := NULL; piece_number := NULL; journal_code := NULL; entry_date := NULL; status := NULL; gl_batch := NULL;
    code := NULL; message := NULL; lines := '[]'::jsonb;
    IF preview AND NOT _writer THEN
      code := '42501'; message := 'Droit requis pour prévoir l''écriture d''un brouillon : comptabiliser les factures clients (ar.invoice)';
      RETURN NEXT; CONTINUE;
    END IF;
    BEGIN
      IF preview THEN
        UPDATE public.ar_invoices a SET status = 'sent' WHERE a.id = _i.id AND a.status = 'draft' RETURNING a.journal_entry_id INTO _e;
        IF NOT FOUND THEN RAISE EXCEPTION 'La facture n''est plus en brouillon' USING ERRCODE = 'QG070'; END IF;
      END IF;
      SELECT je.id, je.piece_number, je.journal_code, je.entry_date, je.status, g.batch_number
        INTO entry_id, piece_number, journal_code, entry_date, status, gl_batch
        FROM public.journal_entries je LEFT JOIN public.journal_batches g ON g.id = je.batch_id WHERE je.id = _e;
      -- Débits d'abord, puis par compte : l'ordre de lecture d'une écriture.
      SELECT COALESCE(jsonb_agg(jsonb_build_object('debit', l.debit, 'credit', l.credit, 'description', l.description,
               'account', jsonb_build_object('code', ga.code, 'name', ga.name),
               'sections', (SELECT string_agg(v.code || ' ' || v.name, ', ' ORDER BY v.code) FROM public.journal_line_analytics x
                              JOIN public.analytic_values v ON v.id = x.value_id WHERE x.line_id = l.id))
               ORDER BY (l.debit = 0), ga.code, l.id), '[]'::jsonb)
        INTO lines FROM public.journal_lines l JOIN public.gl_accounts ga ON ga.id = l.account_id WHERE l.entry_id = _e;
      IF preview THEN RAISE EXCEPTION 'apercu' USING ERRCODE = 'QG07S'; END IF;
    EXCEPTION WHEN OTHERS THEN
      IF SQLSTATE = 'QG07S' THEN
        -- Annulé : ces repères n'existent pas encore.
        entry_id := NULL; piece_number := NULL; status := NULL; gl_batch := NULL;
      ELSIF preview AND (SQLSTATE LIKE 'QG%' OR SQLSTATE = 'P0001' OR left(SQLSTATE, 2) IN ('22', '23')) THEN
        code := SQLSTATE; message := SQLERRM; lines := '[]'::jsonb;
      ELSE RAISE;
      END IF;
    END;
    RETURN NEXT;
  END LOOP;
END $function$;

REVOKE ALL ON FUNCTION public.ar_invoice_batch_entries(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ar_invoice_batch_entries(uuid, uuid[]) TO authenticated;
