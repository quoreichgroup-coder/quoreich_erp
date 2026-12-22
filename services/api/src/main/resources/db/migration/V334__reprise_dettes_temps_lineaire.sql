-- V334 : reprise des dettes fournisseurs en temps linéaire (BL-PRC-11, constat 9 de la revue de code).
-- V332 contrôlait les lignes une à une en accumulant tableaux et jsonb (copie complète à chaque ligne), puis créait
-- chaque facture en trois ordres : 5 000 lignes demandaient 40 s, au-delà du délai de 8 s de Supabase.
-- Mêmes contrôles, même ordre de priorité par ligne, mêmes messages et même réponse ; ils sont désormais calculés en
-- une requête (pg_input_is_valid remplace les blocs d'exception), puis les factures sont créées en trois ordres pour
-- tout le lot : insertion en brouillon, retenue retirée, ouverture. Aucune écriture comptable (option A inchangée).

CREATE OR REPLACE FUNCTION public.import_ap_opening_balances(_cutoff date, _file_name text, _rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _anomalies jsonb; _todo jsonb; _skipped integer; _count integer; _total numeric;
  _batch uuid; _seq integer;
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

  WITH src AS (
    SELECT e.ord,
           COALESCE(CASE WHEN e.value->>'line' ~ '^\d{1,9}$' THEN (e.value->>'line')::integer END, e.ord::integer) AS line,
           NULLIF(btrim(e.value->>'supplier'), '') AS sup0,
           NULLIF(btrim(e.value->>'supplier_tax_id'), '') AS tax_text,
           NULLIF(btrim(e.value->>'invoice_number'), '') AS number,
           NULLIF(btrim(e.value->>'invoice_date'), '') AS inv_raw,
           NULLIF(btrim(e.value->>'due_date'), '') AS due_raw,
           NULLIF(btrim(e.value->>'amount'), '') AS amt_raw,
           NULLIF(btrim(e.value->>'original_total'), '') AS orig_raw
      FROM jsonb_array_elements(_rows) WITH ORDINALITY AS e(value, ord)
  ),
  -- Dates attendues en aaaa-mm-jj (le navigateur les convertit) : toute autre forme est refusée, jamais
  -- interprétée selon le réglage DateStyle du serveur.
  checked AS (
    SELECT s.*,
           (s.inv_raw IS NOT NULL AND NOT (s.inv_raw ~ '^\d{4}-\d{2}-\d{2}$' AND pg_input_is_valid(s.inv_raw, 'date'))) AS inv_bad,
           (s.due_raw IS NOT NULL AND NOT (s.due_raw ~ '^\d{4}-\d{2}-\d{2}$' AND pg_input_is_valid(s.due_raw, 'date'))) AS due_bad,
           (s.amt_raw IS NOT NULL AND NOT pg_input_is_valid(s.amt_raw, 'numeric')) AS amt_bad,
           (s.orig_raw IS NOT NULL AND NOT pg_input_is_valid(s.orig_raw, 'numeric')) AS orig_bad,
           COALESCE(s.sup0, s.tax_text) AS sup_text
      FROM src s
  ),
  parsed AS (
    SELECT c.*,
           CASE WHEN NOT (c.inv_bad OR c.due_bad) THEN c.inv_raw::date END AS inv_date,
           CASE WHEN NOT (c.inv_bad OR c.due_bad) THEN COALESCE(c.due_raw::date, c.inv_raw::date) END AS due,
           CASE WHEN NOT (c.amt_bad OR c.orig_bad) THEN round(c.amt_raw::numeric, 2) END AS amount,
           CASE WHEN NOT (c.amt_bad OR c.orig_bad) THEN round(c.orig_raw::numeric, 2) END AS orig
      FROM checked c
  ),
  -- Index des fiches de la société : par IFU d'abord, sinon par nom, raison sociale ou IFU (une fiche ne compte
  -- qu'une fois même si plusieurs de ses champs correspondent).
  tax_idx AS (
    SELECT lower(btrim(s.tax_id)) AS k, count(*)::integer AS n, min(s.id::text)::uuid AS id
      FROM public.suppliers s
     WHERE s.tenant_id = _tenant AND btrim(COALESCE(s.tax_id, '')) <> ''
     GROUP BY 1
  ),
  name_idx AS (
    SELECT v.k, count(DISTINCT s.id)::integer AS n, min(s.id::text)::uuid AS id
      FROM public.suppliers s
     CROSS JOIN LATERAL (VALUES (lower(btrim(s.name))), (lower(btrim(COALESCE(s.legal_name, '')))),
                                (lower(btrim(COALESCE(s.tax_id, ''))))) AS v(k)
     WHERE s.tenant_id = _tenant AND COALESCE(v.k, '') <> ''
     GROUP BY v.k
  ),
  resolved AS (
    SELECT p.*,
           CASE WHEN COALESCE(ti.n, 0) > 0 THEN ti.n ELSE COALESCE(ni.n, 0) END AS matches,
           CASE WHEN COALESCE(ti.n, 0) > 0 THEN ti.id ELSE ni.id END AS sup
      FROM parsed p
      LEFT JOIN tax_idx ti ON p.tax_text IS NOT NULL AND ti.k = lower(p.tax_text)
      LEFT JOIN name_idx ni ON ni.k = lower(p.sup_text)
  ),
  -- Premier contrôle en échec par ligne, dans l'ordre de V332.
  staged AS (
    SELECT r.*,
           CASE
             WHEN r.inv_bad OR r.due_bad THEN
               format('Date « %s » illisible : écrire jj/mm/aaaa', CASE WHEN r.inv_bad THEN r.inv_raw ELSE r.due_raw END)
             WHEN r.amt_bad OR r.orig_bad THEN
               format('Montant « %s » illisible', CASE WHEN r.amt_bad THEN r.amt_raw ELSE r.orig_raw END)
             WHEN r.sup_text IS NULL OR r.number IS NULL OR r.inv_date IS NULL OR r.amount IS NULL THEN
               'Fournisseur, n° de facture, date et reste dû sont obligatoires'
             WHEN r.matches = 0 THEN format('Fournisseur « %s » inconnu dans la société', r.sup_text)
             WHEN r.matches > 1 THEN
               format('Fournisseur « %s » ambigu (%s fiches) : utiliser l''IFU / NIF', r.sup_text, r.matches)
             WHEN r.amount <= 0 THEN 'Le reste dû doit être positif (une avance au fournisseur se reprend comme avance)'
             WHEN r.orig IS NOT NULL AND r.orig < r.amount THEN 'Le montant d''origine est inférieur au reste dû'
             WHEN r.inv_date > _cutoff THEN
               format('Facture datée du %s, après la date de reprise', to_char(r.inv_date, 'DD/MM/YYYY'))
             WHEN r.due < r.inv_date THEN 'Échéance antérieure à la date de facture'
           END AS early_error
      FROM resolved r
  ),
  ranked AS (
    SELECT st.*,
           CASE WHEN st.early_error IS NULL
                THEN row_number() OVER (PARTITION BY st.early_error IS NULL, st.sup, lower(st.number) ORDER BY st.ord) END AS rank_in_file
      FROM staged st
  ),
  classified AS (
    SELECT k.ord, k.line, k.sup, k.number, k.inv_date, k.due, k.amount, k.orig,
           CASE
             WHEN k.early_error IS NOT NULL THEN k.early_error
             WHEN k.rank_in_file > 1 THEN format('Facture « %s » en double dans le fichier', k.number)
             WHEN x.id IS NOT NULL AND x.opening_batch_id IS NOT NULL AND b.status = 'imported' AND x.total = k.amount THEN NULL
             WHEN x.id IS NOT NULL AND x.opening_batch_id IS NOT NULL THEN
               format('Facture « %s » déjà reprise pour %s : annuler son lot pour la reprendre autrement', k.number, x.total)
             WHEN x.id IS NOT NULL THEN format('Facture « %s » déjà saisie dans l''ERP (hors reprise)', k.number)
           END AS message,
           (k.early_error IS NULL AND k.rank_in_file = 1 AND x.id IS NOT NULL
             AND x.opening_batch_id IS NOT NULL AND b.status = 'imported' AND x.total = k.amount) AS skipped,
           (k.early_error IS NULL AND k.rank_in_file = 1 AND x.id IS NULL) AS todo
      FROM ranked k
      LEFT JOIN public.ap_invoices x
        ON k.early_error IS NULL AND k.rank_in_file = 1
       AND x.tenant_id = _tenant AND x.supplier_id = k.sup AND lower(btrim(x.invoice_number)) = lower(k.number)
      LEFT JOIN public.ap_opening_batches b ON b.id = x.opening_batch_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('line', c.line, 'message', c.message) ORDER BY c.ord)
                    FILTER (WHERE c.message IS NOT NULL), '[]'::jsonb),
         count(*) FILTER (WHERE c.skipped)::integer,
         COALESCE(jsonb_agg(jsonb_build_object('ord', c.ord, 'supplier_id', c.sup, 'number', c.number,
                                               'invoice_date', c.inv_date, 'due_date', c.due, 'amount', c.amount,
                                               'original_total', c.orig) ORDER BY c.ord)
                    FILTER (WHERE c.todo), '[]'::jsonb),
         count(*) FILTER (WHERE c.todo)::integer,
         COALESCE(sum(c.amount) FILTER (WHERE c.todo), 0)
    INTO _anomalies, _skipped, _todo, _count, _total
    FROM classified c;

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

  -- Créées en brouillon, retenue retirée (déjà comprise dans le solde), puis ouvertes : on_ap_invoice_posted les
  -- ignore, aucune écriture n'est passée.
  INSERT INTO public.ap_invoices(tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount,
                                 total, amount_paid, status, approval_status, created_by, opening_batch_id,
                                 opening_original_total)
  SELECT _tenant, t.number, t.supplier_id, t.invoice_date, t.due_date, t.amount, 0, t.amount, 0, 'draft', 'draft',
         auth.uid(), _batch, t.original_total
    FROM jsonb_to_recordset(_todo) AS t(ord bigint, supplier_id uuid, number text, invoice_date date, due_date date,
                                        amount numeric, original_total numeric)
   ORDER BY t.ord;
  UPDATE public.ap_invoices SET withholding_rate_id = NULL
   WHERE opening_batch_id = _batch AND withholding_rate_id IS NOT NULL;
  UPDATE public.ap_invoices SET approval_status = 'approved', status = 'open' WHERE opening_batch_id = _batch;

  RETURN jsonb_build_object('ok', true, 'batch_id', _batch, 'created', _count, 'skipped', _skipped,
                            'total', _total, 'anomalies', '[]'::jsonb);
END $$;
