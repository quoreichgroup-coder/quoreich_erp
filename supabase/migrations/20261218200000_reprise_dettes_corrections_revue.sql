-- V332 : reprise des dettes fournisseurs, corrections de la revue de code de V330 (BL-PRC-11).
--  1. Contrôle d'intégrité du grand livre : une dette reprise n'a pas d'écriture par construction (option A, le solde
--     du 401 vient de l'à-nouveau) ; SUBLEDGER_LINKS ne la compte plus comme anomalie.
--  2. Reprise : verrou par société pris avant la lecture des factures existantes (deux reprises simultanées du même
--     fichier : la seconde ignore les lignes de la première au lieu d'échouer sur la clé unique) ; IFU et nom envoyés
--     séparément, le nom sert quand l'IFU ne correspond à aucune fiche ; dates acceptées en aaaa-mm-jj seulement
--     (jamais selon DateStyle) ; message distinct et valeur citée pour une date ou un montant illisible.
--  3. Annulation d'un lot : refus explicite (QG041) quand une facture est rattachée aux frais d'un dossier d'import.

-- 1. Intégrité
CREATE OR REPLACE FUNCTION public.gl_integrity_checks()
 RETURNS TABLE(check_code text, label text, status text, issues bigint, detail text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  c AS (
    SELECT 'BALANCED'::text AS check_code, 'Écritures comptabilisées équilibrées (débit = crédit)'::text AS label,
           (SELECT count(*) FROM public.journal_entries je, t WHERE je.tenant_id = t.id AND je.status IN ('posted', 'reversed')
              AND (SELECT COALESCE(SUM(debit - credit), 0) FROM public.journal_lines l WHERE l.entry_id = je.id) <> 0) AS issues,
           'fail'::text AS level, 'Toute écriture comptabilisée doit être équilibrée.'::text AS detail
    UNION ALL
    SELECT 'NOT_EMPTY', 'Aucune écriture comptabilisée sans ligne',
           (SELECT count(*) FROM public.journal_entries je, t WHERE je.tenant_id = t.id AND je.status IN ('posted', 'reversed')
              AND NOT EXISTS (SELECT 1 FROM public.journal_lines l WHERE l.entry_id = je.id)), 'fail', 'Une pièce sans ligne ne justifie rien.'
    UNION ALL
    SELECT 'PIECE_SEQUENCE', 'Numérotation continue des pièces par journal et par année',
           (SELECT COALESCE(SUM(pc.last_value - (SELECT count(*) FROM public.journal_entries je
                     WHERE je.tenant_id = pc.tenant_id AND je.journal_code = pc.journal_code
                       AND je.piece_number LIKE pc.journal_code || '-' || pc.year || '-%')), 0)
              FROM public.journal_piece_counters pc, t WHERE pc.tenant_id = t.id),
           'warning', 'Numéros attribués puis disparus (brouillons supprimés) : trous à justifier.'
    UNION ALL
    SELECT 'AUDIT_TRAIL', 'Chaque écriture comptabilisée a sa trace d''audit',
           (SELECT count(*) FROM public.journal_entries je, t WHERE je.tenant_id = t.id AND je.status IN ('posted', 'reversed')
              AND NOT EXISTS (SELECT 1 FROM public.gl_audit_logs a WHERE a.entry_id = je.id AND a.action = 'Posted')),
           'warning', 'Écritures sans événement « Posted » dans la piste d''audit (données antérieures au journal d''audit).'
    UNION ALL
    SELECT 'SUBLEDGER_LINKS', 'Pièces des livres auxiliaires reliées à leur écriture',
           (SELECT count(*) FROM public.ar_invoices i, t WHERE i.tenant_id = t.id AND i.status NOT IN ('draft', 'cancelled') AND i.journal_entry_id IS NULL)
           + (SELECT count(*) FROM public.ap_invoices i, t WHERE i.tenant_id = t.id AND i.approval_status = 'approved' AND i.journal_entry_id IS NULL
                AND i.opening_batch_id IS NULL)
           + (SELECT count(*) FROM public.payments p, t WHERE p.tenant_id = t.id AND p.payment_type IN ('ar_receipt', 'ap_payment') AND p.journal_entry_id IS NULL),
           'fail', 'Factures émises ou approuvées et règlements sans écriture comptable (dettes reprises exclues : leur solde vient de l''à-nouveau).'
    UNION ALL
    SELECT 'AUDIT_CHAIN', 'Chaîne de la piste d''audit intacte (SHA-256)',
           (SELECT count(*) FROM public.gl_audit_chain_breaks()),
           'fail', 'Événement modifié, supprimé ou inséré hors du journal : voir Contrôle → Piste d''audit (contrôle non désactivable).'
    UNION ALL
    SELECT 'CHART', 'Plan comptable conforme au référentiel (erreurs)',
           (SELECT count(*) FROM public.chart_of_accounts_issues() x WHERE x.severity = 'error'),
           'warning', 'Détail et corrections : Grand livre → Données de base → Contrôle du plan.'
  )
  SELECT c.check_code, c.label, CASE WHEN c.issues = 0 THEN 'pass' ELSE c.level END, c.issues, c.detail
    FROM c, public.gl_control_setting() s
   WHERE c.check_code = 'AUDIT_CHAIN' OR NOT (c.check_code = ANY (s.disabled_checks))
$function$;

-- 2. Reprise d'un fichier
CREATE OR REPLACE FUNCTION public.import_ap_opening_balances(_cutoff date, _file_name text, _rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _r jsonb; _ord bigint; _line integer; _sup_text text; _tax_text text; _raw text; _number text; _inv_date date; _due date; _amount numeric; _orig numeric;
  _sup uuid; _matches integer; _existing public.ap_invoices%ROWTYPE; _batch_status text;
  _anomalies jsonb := '[]'::jsonb; _todo jsonb := '[]'::jsonb; _skipped integer := 0; _seen text[] := '{}';
  _batch uuid; _total numeric := 0; _count integer := 0; _id uuid; _key text; _seq integer;
BEGIN
  PERFORM public.require_company_module('AP');
  IF _tenant IS NULL THEN RAISE EXCEPTION 'Aucune société active' USING ERRCODE = '42501'; END IF;
  IF NOT public.has_permission(auth.uid(), 'ap.opening_import') THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = 'ap.opening_import')
      USING ERRCODE = '42501';
  END IF;
  IF _cutoff IS NULL THEN RAISE EXCEPTION 'Date de reprise obligatoire' USING ERRCODE = 'QG041'; END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' OR jsonb_array_length(_rows) = 0 THEN
    RAISE EXCEPTION 'Aucune ligne à reprendre' USING ERRCODE = 'QG041';
  END IF;
  IF jsonb_array_length(_rows) > 5000 THEN
    RAISE EXCEPTION 'Au plus 5 000 lignes par fichier de reprise' USING ERRCODE = 'QG041';
  END IF;

  -- Verrou pris AVANT la lecture des factures existantes : deux reprises simultanées du même fichier se suivent,
  -- et la seconde voit les factures de la première (ignorées) au lieu d'échouer sur la clé unique.
  PERFORM pg_advisory_xact_lock(hashtext('ap_opening_batches'), hashtext(_tenant::text));

  FOR _r, _ord IN SELECT e.value, e.ord FROM jsonb_array_elements(_rows) WITH ORDINALITY AS e(value, ord) LOOP
    _line := COALESCE(CASE WHEN _r->>'line' ~ '^\d{1,9}$' THEN (_r->>'line')::integer END, _ord::integer);
    _sup_text := NULLIF(btrim(_r->>'supplier'), '');
    _tax_text := NULLIF(btrim(_r->>'supplier_tax_id'), '');
    _number := NULLIF(btrim(_r->>'invoice_number'), '');
    -- Dates attendues en aaaa-mm-jj (le navigateur les convertit) : toute autre forme est refusée, jamais
    -- interprétée selon le réglage DateStyle du serveur (03/04 lu tantôt 3 avril, tantôt 4 mars).
    BEGIN
      _raw := NULLIF(btrim(_r->>'invoice_date'), '');
      IF _raw !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE invalid_datetime_format; END IF;
      _inv_date := _raw::date;
      _raw := NULLIF(btrim(_r->>'due_date'), '');
      IF _raw !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE invalid_datetime_format; END IF;
      _due := COALESCE(_raw::date, _inv_date);
    EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line, 'message', format('Date « %s » illisible : écrire jj/mm/aaaa', _raw));
      CONTINUE;
    END;
    BEGIN
      _raw := NULLIF(btrim(_r->>'amount'), '');
      _amount := round(_raw::numeric, 2);
      _raw := NULLIF(btrim(_r->>'original_total'), '');
      _orig := round(_raw::numeric, 2);
    EXCEPTION WHEN invalid_text_representation THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line, 'message', format('Montant « %s » illisible', _raw));
      CONTINUE;
    END;
    _sup_text := COALESCE(_sup_text, _tax_text);
    IF _sup_text IS NULL OR _number IS NULL OR _inv_date IS NULL OR _amount IS NULL THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line,
        'message', 'Fournisseur, n° de facture, date et reste dû sont obligatoires');
      CONTINUE;
    END IF;
    -- L'IFU désigne une seule fiche ; s'il ne correspond à aucune (non saisi dans l'ERP), le nom prend le relais.
    _matches := 0;
    IF _tax_text IS NOT NULL THEN
      SELECT count(*), min(s.id::text)::uuid INTO _matches, _sup FROM public.suppliers s
       WHERE s.tenant_id = _tenant AND lower(btrim(COALESCE(s.tax_id, ''))) = lower(_tax_text);
    END IF;
    IF _matches = 0 THEN
      SELECT count(*), min(s.id::text)::uuid INTO _matches, _sup FROM public.suppliers s
       WHERE s.tenant_id = _tenant
         AND (lower(btrim(s.name)) = lower(_sup_text) OR lower(btrim(COALESCE(s.legal_name, ''))) = lower(_sup_text)
              OR lower(btrim(COALESCE(s.tax_id, ''))) = lower(_sup_text));
    END IF;
    IF _matches = 0 THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line, 'message', format('Fournisseur « %s » inconnu dans la société', _sup_text));
      CONTINUE;
    ELSIF _matches > 1 THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line,
        'message', format('Fournisseur « %s » ambigu (%s fiches) : utiliser l''IFU / NIF', _sup_text, _matches));
      CONTINUE;
    END IF;
    IF _amount <= 0 THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line,
        'message', 'Le reste dû doit être positif (une avance au fournisseur se reprend comme avance)');
      CONTINUE;
    END IF;
    IF _orig IS NOT NULL AND _orig < _amount THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line, 'message', 'Le montant d''origine est inférieur au reste dû');
      CONTINUE;
    END IF;
    IF _inv_date > _cutoff THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line,
        'message', format('Facture datée du %s, après la date de reprise', to_char(_inv_date, 'DD/MM/YYYY')));
      CONTINUE;
    END IF;
    IF _due < _inv_date THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line, 'message', 'Échéance antérieure à la date de facture');
      CONTINUE;
    END IF;
    _key := _sup::text || '|' || lower(_number);
    IF _key = ANY(_seen) THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line, 'message', format('Facture « %s » en double dans le fichier', _number));
      CONTINUE;
    END IF;
    _seen := _seen || _key;
    SELECT * INTO _existing FROM public.ap_invoices i
     WHERE i.tenant_id = _tenant AND i.supplier_id = _sup AND lower(btrim(i.invoice_number)) = lower(_number);
    IF FOUND THEN
      SELECT b.status INTO _batch_status FROM public.ap_opening_batches b WHERE b.id = _existing.opening_batch_id;
      IF _existing.opening_batch_id IS NOT NULL AND _batch_status = 'imported' AND _existing.total = _amount THEN
        _skipped := _skipped + 1;
      ELSIF _existing.opening_batch_id IS NOT NULL THEN
        _anomalies := _anomalies || jsonb_build_object('line', _line,
          'message', format('Facture « %s » déjà reprise pour %s : annuler son lot pour la reprendre autrement', _number, _existing.total));
      ELSE
        _anomalies := _anomalies || jsonb_build_object('line', _line,
          'message', format('Facture « %s » déjà saisie dans l''ERP (hors reprise)', _number));
      END IF;
      CONTINUE;
    END IF;
    _todo := _todo || jsonb_build_object('supplier_id', _sup, 'number', _number, 'invoice_date', _inv_date,
      'due_date', _due, 'amount', _amount, 'original_total', _orig);
    _count := _count + 1;
    _total := _total + _amount;
  END LOOP;

  IF jsonb_array_length(_anomalies) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'batch_id', NULL, 'created', 0, 'skipped', _skipped, 'anomalies', _anomalies);
  END IF;
  IF _count = 0 THEN
    RETURN jsonb_build_object('ok', true, 'batch_id', NULL, 'created', 0, 'skipped', _skipped, 'anomalies', '[]'::jsonb);
  END IF;

  -- Numéro de lot lisible et unique par société : REPF-AAAAMMJJ-n (n = rang des lots de cette date de reprise).
  SELECT count(*) + 1 INTO _seq FROM public.ap_opening_batches WHERE tenant_id = _tenant AND cutoff_date = _cutoff;
  INSERT INTO public.ap_opening_batches(tenant_id, batch_number, cutoff_date, file_name, item_count, total_amount, created_by)
  VALUES (_tenant, format('REPF-%s-%s', to_char(_cutoff, 'YYYYMMDD'), _seq), _cutoff, NULLIF(btrim(_file_name), ''),
          _count, _total, auth.uid())
  RETURNING id INTO _batch;

  FOR _r IN SELECT value FROM jsonb_array_elements(_todo) LOOP
    -- Créée en brouillon, retenue retirée (déjà comprise dans le solde), puis ouverte : on_ap_invoice_posted
    -- l'ignore, aucune écriture n'est passée.
    INSERT INTO public.ap_invoices(tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount,
                                   total, amount_paid, status, approval_status, created_by, opening_batch_id,
                                   opening_original_total)
    VALUES (_tenant, _r->>'number', (_r->>'supplier_id')::uuid, (_r->>'invoice_date')::date, (_r->>'due_date')::date,
            (_r->>'amount')::numeric, 0, (_r->>'amount')::numeric, 0, 'draft', 'draft', auth.uid(), _batch,
            NULLIF(_r->>'original_total', '')::numeric)
    RETURNING id INTO _id;
    UPDATE public.ap_invoices SET withholding_rate_id = NULL WHERE id = _id;
    UPDATE public.ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = _id;
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'batch_id', _batch, 'created', _count, 'skipped', _skipped,
                            'total', _total, 'anomalies', '[]'::jsonb);
END $$;

-- 3. Annulation d'un lot
CREATE OR REPLACE FUNCTION public.cancel_ap_opening_batch(_batch_id uuid, _reason text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _b public.ap_opening_batches%ROWTYPE;
  _used integer; _deleted integer;
BEGIN
  PERFORM public.require_company_module('AP');
  IF _tenant IS NULL THEN RAISE EXCEPTION 'Aucune société active' USING ERRCODE = '42501'; END IF;
  IF NOT public.has_permission(auth.uid(), 'ap.opening_import') THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = 'ap.opening_import')
      USING ERRCODE = '42501';
  END IF;
  IF _reason IS NULL OR btrim(_reason) = '' THEN
    RAISE EXCEPTION 'Motif d''annulation obligatoire' USING ERRCODE = 'QG041';
  END IF;
  SELECT * INTO _b FROM public.ap_opening_batches WHERE id = _batch_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot de reprise introuvable dans la société' USING ERRCODE = 'QG041'; END IF;
  IF _b.status <> 'imported' THEN RAISE EXCEPTION 'Lot % déjà annulé', _b.batch_number USING ERRCODE = 'QG041'; END IF;
  PERFORM 1 FROM public.ap_invoices WHERE opening_batch_id = _b.id FOR UPDATE;
  SELECT count(*) INTO _used FROM public.ap_invoices i
   WHERE i.opening_batch_id = _b.id
     AND (EXISTS (SELECT 1 FROM public.payments p WHERE p.ap_invoice_id = i.id)
          OR EXISTS (SELECT 1 FROM public.ap_credit_notes c WHERE c.invoice_id = i.id));
  IF _used > 0 THEN
    RAISE EXCEPTION 'Lot % : % facture(s) déjà réglée(s) ou avoirée(s), le lot ne s''annule plus', _b.batch_number, _used
      USING ERRCODE = 'QG041';
  END IF;
  SELECT count(*) INTO _used FROM public.ap_invoices i
   WHERE i.opening_batch_id = _b.id AND EXISTS (SELECT 1 FROM public.import_file_costs c WHERE c.ap_invoice_id = i.id);
  IF _used > 0 THEN
    RAISE EXCEPTION 'Lot % : % facture(s) rattachée(s) aux frais d''un dossier d''import, détachez-les avant d''annuler le lot',
      _b.batch_number, _used USING ERRCODE = 'QG041';
  END IF;
  DELETE FROM public.ap_invoices WHERE opening_batch_id = _b.id;
  GET DIAGNOSTICS _deleted = ROW_COUNT;
  UPDATE public.ap_opening_batches
     SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = btrim(_reason)
   WHERE id = _b.id;
  RETURN jsonb_build_object('batch_id', _b.id, 'deleted', _deleted);
END $$;
