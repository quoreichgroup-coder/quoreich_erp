-- V543 — Comptes clients : reprise des factures ouvertes (audit docs/audit-erp/72, R3). Miroir de la reprise des dettes
-- fournisseurs (V330, V336, V369, V393) : jusqu'ici les soldes clients se reprenaient au grand livre, mais pas le détail par
-- facture (échéancier, relances, encaissement et lettrage impossibles sur l'antérieur).
--
-- Une facture reprise n'est pas comptabilisée : son montant est déjà dans l'à-nouveau. Son numéro d'origine est conservé,
-- la numérotation automatique saute un numéro déjà porté par une facture reprise. Le fichier est repris en entier ou pas du
-- tout ; repris deux fois, il ne crée rien. SAP (transfert des postes ouverts), Sage 300 (lot d'ouverture) font de même.

INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('ar.opening_import', 'ar', 'opening_import', 'Reprendre les créances clients (factures non réglées à l''ouverture)');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code) VALUES ('admin', 'ar.opening_import'), ('accountant', 'ar.opening_import')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'ar.opening_import' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin', 'accountant')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

CREATE TABLE public.ar_opening_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  batch_number text NOT NULL,
  cutoff_date date NOT NULL,
  file_name text,
  status text NOT NULL DEFAULT 'imported' CHECK (status IN ('imported', 'cancelled')),
  item_count integer NOT NULL DEFAULT 0,
  total_amount numeric(18,2) NOT NULL DEFAULT 0,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  UNIQUE (tenant_id, batch_number)
);
CREATE INDEX idx_ar_opening_batches_tenant ON public.ar_opening_batches (tenant_id, created_at DESC);
ALTER TABLE public.ar_opening_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.ar_opening_batches FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
REVOKE ALL ON public.ar_opening_batches FROM anon, authenticated;
GRANT SELECT ON public.ar_opening_batches TO authenticated;
DO $company_module_policies$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['ar_opening_batches'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''AR'')))', _table);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''AR'')))', _table);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''AR''))) WITH CHECK ((SELECT public.company_module_active(''AR'')))', _table);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''AR'')))', _table);
  END LOOP;
END $company_module_policies$;

ALTER TABLE public.ar_invoices
  ADD COLUMN opening_batch_id uuid REFERENCES public.ar_opening_batches(id),
  ADD COLUMN opening_original_total numeric(18,2);
CREATE INDEX ar_invoices_opening_batch_idx ON public.ar_invoices (opening_batch_id) WHERE opening_batch_id IS NOT NULL;
COMMENT ON COLUMN public.ar_invoices.opening_batch_id IS 'Facture reprise à l''ouverture : jamais comptabilisée, son solde vient de l''à-nouveau (V543)';
COMMENT ON COLUMN public.ar_invoices.opening_original_total IS 'Montant d''origine de la facture reprise, pour information (V543)';
ALTER TABLE public.ar_general_settings ADD COLUMN opening_date_from_gl boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.ar_general_settings.opening_date_from_gl IS
  'La date de reprise des créances suit celle des soldes du grand livre (jour même ou lendemain) (V543)';

CREATE FUNCTION public.guard_ar_opening_invoice()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api') THEN RETURN NEW; END IF;
  IF (TG_OP = 'INSERT' AND (NEW.opening_batch_id IS NOT NULL OR NEW.opening_original_total IS NOT NULL))
     OR (TG_OP = 'UPDATE' AND (NEW.opening_batch_id, NEW.opening_original_total)
                               IS DISTINCT FROM (OLD.opening_batch_id, OLD.opening_original_total)) THEN
    RAISE EXCEPTION 'Une facture reprise se crée uniquement par la reprise des créances clients' USING ERRCODE = 'QG041';
  END IF;
  RETURN NEW;
END $function$;

REVOKE EXECUTE ON FUNCTION public.guard_ar_opening_invoice() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_ar_opening_invoice BEFORE INSERT OR UPDATE ON public.ar_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_ar_opening_invoice();

CREATE FUNCTION public.guard_ar_opening_batch_gl_date()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _ref date;
BEGIN
  IF NOT coalesce((SELECT s.opening_date_from_gl FROM public.ar_general_settings s WHERE s.tenant_id = NEW.tenant_id), true) THEN
    RETURN NEW;
  END IF;
  SELECT i.balance_date INTO _ref
    FROM public.gl_opening_imports i
   WHERE i.tenant_id = NEW.tenant_id
     AND (i.status = 'prepared' OR (i.status = 'validated'
          AND EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = i.entry_id AND e.status = 'posted')))
   ORDER BY (i.status = 'validated') DESC, coalesce(i.validated_at, i.created_at) DESC
   LIMIT 1;
  IF _ref IS NOT NULL AND NEW.cutoff_date NOT IN (_ref, _ref + 1) THEN
    RAISE EXCEPTION 'Date de reprise % refusée : les soldes du grand livre sont repris au % (date admise : % ou %)',
      to_char(NEW.cutoff_date, 'DD/MM/YYYY'), to_char(_ref, 'DD/MM/YYYY'), to_char(_ref, 'DD/MM/YYYY'), to_char(_ref + 1, 'DD/MM/YYYY')
      USING ERRCODE = 'QG041';
  END IF;
  RETURN NEW;
END $function$;

REVOKE EXECUTE ON FUNCTION public.guard_ar_opening_batch_gl_date() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ar_opening_batch_gl_date BEFORE INSERT ON public.ar_opening_batches
  FOR EACH ROW EXECUTE FUNCTION public.guard_ar_opening_batch_gl_date();

CREATE FUNCTION public.import_ar_opening_balances(_cutoff date, _file_name text, _rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _anomalies jsonb; _todo jsonb; _skipped integer; _count integer; _total numeric;
  _batch uuid; _seq integer;
BEGIN
  PERFORM public.require_company_module('AR');
  IF _tenant IS NULL THEN RAISE EXCEPTION 'Aucune société active' USING ERRCODE = '42501'; END IF;
  IF NOT public.has_permission(auth.uid(), 'ar.opening_import') THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = 'ar.opening_import')
      USING ERRCODE = '42501';
  END IF;
  IF _cutoff IS NULL THEN RAISE EXCEPTION 'Date de reprise obligatoire' USING ERRCODE = 'QG041'; END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows) <> 'array' OR jsonb_array_length(_rows) = 0 THEN
    RAISE EXCEPTION 'Aucune ligne à reprendre' USING ERRCODE = 'QG041';
  END IF;
  IF jsonb_array_length(_rows) > 2000 THEN
    RAISE EXCEPTION 'Au plus 2 000 lignes par fichier de reprise : découpez le fichier (chaque fichier est repris en entier ou pas du tout, une facture déjà reprise est ignorée)'
      USING ERRCODE = 'QG041';
  END IF;

  -- Verrou pris AVANT la lecture des factures existantes : deux reprises simultanées du même fichier se suivent,
  -- et la seconde voit les factures de la première (ignorées) au lieu d'échouer sur la clé unique.
  PERFORM pg_advisory_xact_lock(hashtext('ar_opening_batches'), hashtext(_tenant::text));

  WITH src AS (
    SELECT e.ord,
           COALESCE(CASE WHEN e.value->>'line' ~ '^\d{1,9}$' THEN (e.value->>'line')::integer END, e.ord::integer) AS line,
           NULLIF(btrim(e.value->>'customer'), '') AS sup0,
           NULLIF(btrim(e.value->>'customer_tax_id'), '') AS tax_text,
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
  -- Index des fiches de la société : par IFU d'abord, sinon par nom ou IFU.
  tax_idx AS (
    SELECT lower(btrim(s.tax_id)) AS k, count(*)::integer AS n, min(s.id::text)::uuid AS id
      FROM public.customers s
     WHERE s.tenant_id = _tenant AND btrim(COALESCE(s.tax_id, '')) <> ''
     GROUP BY 1
  ),
  name_idx AS (
    SELECT v.k, count(DISTINCT s.id)::integer AS n, min(s.id::text)::uuid AS id
      FROM public.customers s
     CROSS JOIN LATERAL (VALUES (lower(btrim(s.name))), (lower(btrim(COALESCE(s.tax_id, ''))))) AS v(k)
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
               'Client, n° de facture, date et reste dû sont obligatoires'
             WHEN r.matches = 0 THEN format('Client « %s » inconnu dans la société', r.sup_text)
             WHEN r.matches > 1 THEN
               format('Client « %s » ambigu (%s fiches) : utiliser l''IFU / NIF', r.sup_text, r.matches)
             WHEN r.amount <= 0 THEN 'Le reste dû doit être positif (un acompte ou un avoir du client se reprend à part)'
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
                THEN row_number() OVER (PARTITION BY st.early_error IS NULL, lower(st.number) ORDER BY st.ord) END AS rank_in_file
      FROM staged st
  ),
  classified AS (
    SELECT k.ord, k.line, k.sup, k.number, k.inv_date, k.due, k.amount, k.orig,
           CASE
             WHEN k.early_error IS NOT NULL THEN k.early_error
             WHEN k.rank_in_file > 1 THEN format('Facture « %s » en double dans le fichier', k.number)
             WHEN x.id IS NOT NULL AND x.opening_batch_id IS NOT NULL AND b.status = 'imported' AND x.total = k.amount AND x.customer_id = k.sup THEN NULL
             WHEN x.id IS NOT NULL AND x.opening_batch_id IS NOT NULL THEN
               format('Facture « %s » déjà reprise pour %s : annuler son lot pour la reprendre autrement', k.number, x.total)
             WHEN x.id IS NOT NULL THEN format('Facture « %s » déjà saisie dans l''ERP (hors reprise)', k.number)
           END AS message,
           (k.early_error IS NULL AND k.rank_in_file = 1 AND x.id IS NOT NULL
             AND x.opening_batch_id IS NOT NULL AND b.status = 'imported' AND x.total = k.amount AND x.customer_id = k.sup) AS skipped,
           (k.early_error IS NULL AND k.rank_in_file = 1 AND x.id IS NULL) AS todo
      FROM ranked k
      LEFT JOIN public.ar_invoices x
        ON k.early_error IS NULL AND k.rank_in_file = 1
       AND x.tenant_id = _tenant AND lower(btrim(x.invoice_number)) = lower(k.number)
      LEFT JOIN public.ar_opening_batches b ON b.id = x.opening_batch_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('line', c.line, 'message', c.message) ORDER BY c.ord)
                    FILTER (WHERE c.message IS NOT NULL), '[]'::jsonb),
         count(*) FILTER (WHERE c.skipped)::integer,
         COALESCE(jsonb_agg(jsonb_build_object('ord', c.ord, 'customer_id', c.sup, 'number', c.number,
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

  -- Numéro de lot lisible et unique par société : REPC-AAAAMMJJ-n (n = rang des lots de cette date de reprise).
  SELECT count(*) + 1 INTO _seq FROM public.ar_opening_batches WHERE tenant_id = _tenant AND cutoff_date = _cutoff;
  INSERT INTO public.ar_opening_batches(tenant_id, batch_number, cutoff_date, file_name, item_count, total_amount, created_by)
  VALUES (_tenant, format('REPC-%s-%s', to_char(_cutoff, 'YYYYMMDD'), _seq), _cutoff, NULLIF(btrim(_file_name), ''),
          _count, _total, auth.uid())
  RETURNING id INTO _batch;

  -- Créées en brouillon puis émises : on_ar_invoice_posted, la numérotation et le lot du mois les ignorent ; aucune
  -- écriture n'est passée, le solde vient de l'à-nouveau.
  INSERT INTO public.ar_invoices(tenant_id, invoice_number, customer_id, invoice_date, due_date, subtotal, tax_amount,
                                 total, amount_paid, status, created_by, opening_batch_id, opening_original_total)
  SELECT _tenant, t.number, t.customer_id, t.invoice_date, t.due_date, t.amount, 0, t.amount, 0, 'draft', auth.uid(), _batch, t.original_total
    FROM jsonb_to_recordset(_todo) AS t(ord bigint, customer_id uuid, number text, invoice_date date, due_date date,
                                        amount numeric, original_total numeric)
   ORDER BY t.ord;
  UPDATE public.ar_invoices SET status = 'sent' WHERE opening_batch_id = _batch;

  RETURN jsonb_build_object('ok', true, 'batch_id', _batch, 'created', _count, 'skipped', _skipped,
                            'total', _total, 'anomalies', '[]'::jsonb);
END $function$;

REVOKE EXECUTE ON FUNCTION public.import_ar_opening_balances(date, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_ar_opening_balances(date, text, jsonb) TO authenticated;

CREATE FUNCTION public.cancel_ar_opening_batch(_batch_id uuid, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _b public.ar_opening_batches%ROWTYPE;
  _used integer; _deleted integer;
BEGIN
  PERFORM public.require_company_module('AR');
  IF _tenant IS NULL THEN RAISE EXCEPTION 'Aucune société active' USING ERRCODE = '42501'; END IF;
  IF NOT public.has_permission(auth.uid(), 'ar.opening_import') THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = 'ar.opening_import')
      USING ERRCODE = '42501';
  END IF;
  IF _reason IS NULL OR btrim(_reason) = '' THEN
    RAISE EXCEPTION 'Motif d''annulation obligatoire' USING ERRCODE = 'QG041';
  END IF;
  SELECT * INTO _b FROM public.ar_opening_batches WHERE id = _batch_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot de reprise introuvable dans la société' USING ERRCODE = 'QG041'; END IF;
  IF _b.status <> 'imported' THEN RAISE EXCEPTION 'Lot % déjà annulé', _b.batch_number USING ERRCODE = 'QG041'; END IF;
  PERFORM 1 FROM public.ar_invoices WHERE opening_batch_id = _b.id FOR UPDATE;
  SELECT count(*) INTO _used FROM public.ar_invoices i
   WHERE i.opening_batch_id = _b.id
     AND (EXISTS (SELECT 1 FROM public.payments p WHERE p.ar_invoice_id = i.id)
          OR EXISTS (SELECT 1 FROM public.ar_credit_notes c WHERE c.invoice_id = i.id));
  IF _used > 0 THEN
    RAISE EXCEPTION 'Lot % : % facture(s) déjà réglée(s) ou avoirée(s), le lot ne s''annule plus', _b.batch_number, _used
      USING ERRCODE = 'QG041';
  END IF;
  SELECT count(*) INTO _used FROM public.ar_invoices i
   WHERE i.opening_batch_id = _b.id
     AND (EXISTS (SELECT 1 FROM public.ar_dunning_events d WHERE d.invoice_id = i.id)
          OR EXISTS (SELECT 1 FROM public.issued_documents d WHERE d.ar_invoice_id = i.id));
  IF _used > 0 THEN
    RAISE EXCEPTION 'Lot % : % facture(s) déjà relancée(s) ou éditée(s), le lot ne s''annule plus', _b.batch_number, _used
      USING ERRCODE = 'QG041';
  END IF;
  DELETE FROM public.ar_invoices WHERE opening_batch_id = _b.id;
  GET DIAGNOSTICS _deleted = ROW_COUNT;
  UPDATE public.ar_opening_batches
     SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = btrim(_reason)
   WHERE id = _b.id;
  RETURN jsonb_build_object('batch_id', _b.id, 'deleted', _deleted);
END $function$;

REVOKE EXECUTE ON FUNCTION public.cancel_ar_opening_batch(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_ar_opening_batch(uuid, text) TO authenticated;

-- ─── Ce qu'une facture reprise ne déclenche pas : écriture, contrôle de période, numéro automatique, lot du mois ───
CREATE OR REPLACE FUNCTION public.on_ar_invoice_posted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _entry_id uuid; _entry_number text; _line uuid;
  _ar uuid; _rev uuid; _vat uuid;
  _has_lines boolean;
  _manquants text[] := '{}';
  _g record;
BEGIN
  IF NEW.journal_entry_id IS NOT NULL OR NEW.opening_batch_id IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.status NOT IN ('sent','open','posted') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN RETURN NEW; END IF;

  _has_lines := EXISTS (SELECT 1 FROM public.ar_invoice_lines WHERE invoice_id = NEW.id);
  _ar  := public.posting_account_for(NEW.tenant_id, 'AR_RECEIVABLE', public.customer_account_set(NEW.customer_id));
  _rev := public.posting_account_for(NEW.tenant_id, 'SALES_REVENUE', public.customer_account_set(NEW.customer_id));
  _vat := public.posting_account(NEW.tenant_id, 'VAT_OUTPUT');

  IF _ar IS NULL THEN _manquants := _manquants || 'AR_RECEIVABLE'::text; END IF;
  -- Le rôle Ventes n'est requis que si une ligne (ou l'en-tête) n'a pas son propre compte.
  IF _rev IS NULL AND (NOT _has_lines OR EXISTS (
       SELECT 1 FROM public.ar_invoice_lines WHERE invoice_id = NEW.id AND revenue_account_id IS NULL)) THEN
    _manquants := _manquants || 'SALES_REVENUE'::text;
  END IF;
  -- Même logique pour la TVA : requise si un montant de TVA n'a pas de compte propre.
  IF _vat IS NULL AND (
       (NOT _has_lines AND COALESCE(NEW.tax_amount,0) > 0)
    OR EXISTS (SELECT 1 FROM public.ar_invoice_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id
               WHERE l.invoice_id = NEW.id AND l.tax_amount > 0 AND t.gl_account_id IS NULL)) THEN
    _manquants := _manquants || 'VAT_OUTPUT'::text;
  END IF;
  IF cardinality(_manquants) > 0 THEN
    RAISE EXCEPTION 'Paramétrage comptable incomplet : % ; la facture % ne peut pas être émise',
      public.posting_roles_label(_manquants), NEW.invoice_number
      USING ERRCODE = 'QG001',
            HINT = 'errors:posting.account_missing',
            DETAIL = jsonb_build_object('roles', to_jsonb(_manquants), 'document', NEW.invoice_number)::text;
  END IF;

  _entry_number := 'JE-AR-' || to_char(now(),'YYYYMMDD') || '-' || substr(NEW.id::text,1,8);
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (NEW.tenant_id, _entry_number, NEW.invoice_date, 'Facture ' || NEW.invoice_number || COALESCE(', ' || (SELECT c.name FROM public.customers c WHERE c.id = NEW.customer_id), ''), 'ar_invoice', 'draft', NEW.created_by)
  RETURNING id INTO _entry_id;

  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  VALUES (_entry_id, _ar, NEW.total, 0, 'DR Clients');

  IF _has_lines THEN
    -- Produits : une ligne d'écriture par compte de vente.
    FOR _g IN
      SELECT COALESCE(l.revenue_account_id, _rev) AS account, SUM(l.net_amount) AS amount
      FROM public.ar_invoice_lines l WHERE l.invoice_id = NEW.id
      GROUP BY 1 HAVING SUM(l.net_amount) <> 0 ORDER BY 1
    LOOP
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, _g.account, 0, _g.amount, 'CR Ventes HT')
      RETURNING id INTO _line;
      PERFORM public.impute_ar_revenue_line(_line, NEW);
    END LOOP;
    -- TVA : une ligne d'écriture par compte de TVA.
    FOR _g IN
      SELECT COALESCE(t.gl_account_id, _vat) AS account, SUM(l.tax_amount) AS amount
      FROM public.ar_invoice_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id
      WHERE l.invoice_id = NEW.id AND l.tax_amount > 0
      GROUP BY 1 ORDER BY 1
    LOOP
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, _g.account, 0, _g.amount, 'CR TVA collectée');
    END LOOP;
  ELSE
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry_id, _rev, 0, NEW.subtotal, 'CR Ventes HT')
    RETURNING id INTO _line;
    PERFORM public.impute_ar_revenue_line(_line, NEW);
    IF COALESCE(NEW.tax_amount,0) > 0 THEN
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, _vat, 0, NEW.tax_amount, 'CR TVA collectée');
    END IF;
  END IF;

  UPDATE public.journal_entries
    SET status = 'posted', posted_by = NEW.created_by, posted_at = now()
    WHERE id = _entry_id;

  NEW.journal_entry_id := _entry_id;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.enforce_fiscal_period()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid;
BEGIN
  IF TG_TABLE_NAME = 'ar_invoices' THEN
    -- Émission (sortie du brouillon) ou changement de date d'une facture émise ; les mises à jour
    -- de règlement (montant payé, statut) d'une facture d'une période close restent possibles.
    -- V543 : une facture reprise n'est pas comptabilisée ; sa date d'origine précède souvent le premier exercice.
    IF NEW.status = 'draft' OR NEW.opening_batch_id IS NOT NULL THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' OR OLD.status = 'draft' OR OLD.invoice_date IS DISTINCT FROM NEW.invoice_date THEN
      PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.invoice_date, 'AR');
    END IF;
  ELSIF TG_TABLE_NAME = 'ap_invoices' THEN
    -- V330 : une facture reprise n'est pas comptabilisée ; sa date d'origine précède souvent le premier exercice.
    IF NEW.opening_batch_id IS NULL AND NEW.approval_status = 'approved' THEN
      IF TG_OP = 'INSERT' THEN
        PERFORM public.assert_fiscal_period_open(NEW.tenant_id, COALESCE(NEW.posting_date, NEW.invoice_date), 'AP');
      ELSIF OLD.approval_status IS DISTINCT FROM 'approved' THEN
        PERFORM public.assert_fiscal_period_open(NEW.tenant_id, COALESCE(NEW.posting_date, NEW.invoice_date), 'AP');
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'payments' THEN
    IF TG_OP = 'INSERT' OR OLD.payment_date IS DISTINCT FROM NEW.payment_date THEN
      IF NEW.payment_type = 'ar_receipt' THEN
        PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.payment_date, 'AR');
      ELSIF NEW.payment_type = 'ap_payment' THEN
        PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.payment_date, 'AP');
      END IF;
    END IF;
  ELSIF TG_TABLE_NAME = 'purchase_orders' THEN
    IF TG_OP = 'INSERT' OR OLD.order_date IS DISTINCT FROM NEW.order_date THEN
      PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.order_date, 'PURCHASING');
    END IF;
  ELSIF TG_TABLE_NAME = 'bank_transactions' THEN
    IF TG_OP = 'INSERT' OR OLD.transaction_date IS DISTINCT FROM NEW.transaction_date THEN
      PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.transaction_date, 'TREASURY');
    END IF;
  ELSIF TG_TABLE_NAME = 'payroll_runs' THEN
    IF TG_OP = 'INSERT' OR OLD.pay_date IS DISTINCT FROM NEW.pay_date OR OLD.status IS DISTINCT FROM NEW.status THEN
      PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.pay_date, 'PAYROLL');
    END IF;
  ELSIF TG_TABLE_NAME = 'depreciation_entries' THEN
    IF TG_OP = 'INSERT' OR OLD.period_date IS DISTINCT FROM NEW.period_date THEN
      SELECT tenant_id INTO _tenant FROM public.assets WHERE id = NEW.asset_id;
      PERFORM public.assert_fiscal_period_open(_tenant, NEW.period_date, 'ASSETS');
    END IF;
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.assign_ar_invoice_batch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _period text := to_char(COALESCE(NEW.invoice_date, CURRENT_DATE), 'YYYY-MM');
  _batch public.ar_invoice_batches%ROWTYPE;
BEGIN
  IF NEW.opening_batch_id IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'draft' THEN
      -- Une facture comptabilisée ne change plus de lot (les factures d'avant V492 restent sans lot).
      IF NEW.entry_batch_id IS DISTINCT FROM OLD.entry_batch_id THEN
        RAISE EXCEPTION 'La facture % est comptabilisée : elle ne change plus de lot', OLD.invoice_number USING ERRCODE = 'QG070';
      END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.entry_batch_id IS NOT NULL THEN
    SELECT * INTO _batch FROM public.ar_invoice_batches WHERE id = NEW.entry_batch_id AND tenant_id = NEW.tenant_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070'; END IF;
    IF _batch.auto_period IS NULL OR _batch.auto_period = _period THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' OR NEW.entry_batch_id IS DISTINCT FROM OLD.entry_batch_id THEN
      RAISE EXCEPTION 'Le lot % reçoit les factures de % : la date de la facture est en %', _batch.batch_number, _batch.auto_period, _period
        USING ERRCODE = 'QG070', HINT = 'Changer la date, ou créer un lot.';
    END IF;
  END IF;
  -- Sans lot choisi, ou date passée à un autre mois : lot du mois de la facture.
  NEW.entry_batch_id := qerp_module_internal.ar_month_batch(NEW.tenant_id, _period, NEW.created_by);
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.assign_ar_invoice_number()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _auto boolean;
  _emise boolean := NEW.status NOT IN ('draft');
  _etait_emise boolean := TG_OP = 'UPDATE' AND OLD.status NOT IN ('draft');
BEGIN
  IF _etait_emise THEN
    IF NEW.invoice_number IS DISTINCT FROM OLD.invoice_number THEN
      RAISE EXCEPTION 'Le numéro d''une facture émise ne se modifie pas (%)', OLD.invoice_number
        USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT _emise OR NEW.opening_batch_id IS NOT NULL THEN RETURN NEW; END IF;

  SELECT auto_numbering INTO _auto FROM public.ar_general_settings WHERE tenant_id = NEW.tenant_id;
  IF COALESCE(_auto, true) THEN
    -- Un numéro déjà porté par une facture reprise est sauté : la suite légale continue après elle.
    LOOP
      NEW.invoice_number := public.next_document_number(NEW.tenant_id, 'invoice', COALESCE(NEW.invoice_date, CURRENT_DATE));
      EXIT WHEN NOT EXISTS (SELECT 1 FROM public.ar_invoices i
                             WHERE i.tenant_id = NEW.tenant_id AND i.invoice_number = NEW.invoice_number AND i.opening_batch_id IS NOT NULL);
    END LOOP;
  END IF;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION public.gl_integrity_checks()
 RETURNS TABLE(check_code text, label text, status text, issues bigint, detail text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  WITH t AS MATERIALIZED (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  je AS MATERIALIZED (
    SELECT j.id, j.status, j.journal_code, j.piece_number FROM public.journal_entries j WHERE j.tenant_id = (SELECT id FROM t)
  ),
  li AS MATERIALIZED (
    SELECT je.id, count(l.id) AS n, COALESCE(SUM(l.debit - l.credit), 0) AS ecart
      FROM je LEFT JOIN public.journal_lines l ON l.entry_id = je.id WHERE je.status IN ('posted', 'reversed') GROUP BY je.id
  ),
  num AS (
    SELECT je.journal_code, left(je.piece_number, length(je.journal_code) + 6) AS prefix, count(*) AS n FROM je GROUP BY 1, 2
  ),
  c AS (
    SELECT 'BALANCED'::text AS check_code, 'Écritures comptabilisées équilibrées (débit = crédit)'::text AS label,
           (SELECT count(*) FROM li WHERE li.ecart <> 0) AS issues,
           'fail'::text AS level, 'Toute écriture comptabilisée doit être équilibrée.'::text AS detail
    UNION ALL
    SELECT 'NOT_EMPTY', 'Aucune écriture comptabilisée sans ligne',
           (SELECT count(*) FROM li WHERE li.n = 0), 'fail', 'Une pièce sans ligne ne justifie rien.'
    UNION ALL
    SELECT 'PIECE_SEQUENCE', 'Numérotation continue des pièces par journal et par année',
           (SELECT COALESCE(SUM(pc.last_value - COALESCE((SELECT num.n FROM num
                     WHERE num.journal_code = pc.journal_code AND num.prefix = pc.journal_code || '-' || pc.year || '-'), 0)), 0)::bigint
              FROM public.journal_piece_counters pc, t WHERE pc.tenant_id = t.id),
           'warning', 'Numéros attribués puis disparus (brouillons supprimés) : trous à justifier.'
    UNION ALL
    SELECT 'AUDIT_TRAIL', 'Chaque écriture comptabilisée a sa trace d''audit',
           (SELECT count(*) FROM je WHERE je.status IN ('posted', 'reversed')
              AND NOT EXISTS (SELECT 1 FROM public.gl_audit_logs a WHERE a.entry_id = je.id AND a.action = 'Posted')),
           'warning', 'Écritures sans événement « Posted » dans la piste d''audit (données antérieures au journal d''audit).'
    UNION ALL
    SELECT 'SUBLEDGER_LINKS', 'Pièces des livres auxiliaires reliées à leur écriture',
           (SELECT count(*) FROM public.ar_invoices i, t WHERE i.tenant_id = t.id AND i.status NOT IN ('draft', 'cancelled') AND i.journal_entry_id IS NULL
                AND i.opening_batch_id IS NULL)
           + (SELECT count(*) FROM public.ap_invoices i, t WHERE i.tenant_id = t.id AND i.approval_status = 'approved' AND i.journal_entry_id IS NULL
                AND i.opening_batch_id IS NULL)
           + (SELECT count(*) FROM public.payments p, t WHERE p.tenant_id = t.id AND p.payment_type IN ('ar_receipt', 'ap_payment') AND p.journal_entry_id IS NULL),
           'fail', 'Factures émises ou approuvées et règlements sans écriture comptable (créances et dettes reprises exclues : leur solde vient de l''à-nouveau).'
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

-- L'original d'une facture reprise a été émis par l'ancien logiciel : QUOREICH n'en édite pas un second.
CREATE OR REPLACE FUNCTION qerp_module_internal.request_document_edition(_invoice uuid, _template uuid DEFAULT NULL::uuid, _replace uuid DEFAULT NULL::uuid, _reason text DEFAULT NULL::text, _language text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  _actor uuid := auth.uid();
  _tenant uuid := public.document_actor_tenant(_actor, 'ar.invoice');
  _inv public.ar_invoices;
  _edition public.issued_documents;
  _successor public.issued_documents;
  _version uuid;
  _reason_clean text := nullif(btrim(_reason), '');
  _reference text;
  _snapshot jsonb;
  _lang text;
  _locale text;
BEGIN
  -- La facture est le verrou commun, même si aucun travail n’a encore été créé.
  SELECT i.* INTO _inv FROM public.ar_invoices i WHERE i.tenant_id = _tenant AND i.id = _invoice FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Facture client introuvable' USING ERRCODE = 'QG038'; END IF;

  SELECT d.* INTO _edition FROM public.issued_documents d
    WHERE d.tenant_id = _tenant AND d.ar_invoice_id = _inv.id AND NOT EXISTS (
      SELECT 1 FROM public.issued_documents n WHERE n.replaces_id = d.id AND n.tenant_id = _tenant);
  IF _replace IS NULL AND _edition.id IS NOT NULL THEN RETURN to_jsonb(_edition); END IF;
  IF _replace IS NOT NULL THEN
    IF _reason_clean IS NULL OR char_length(_reason_clean) > 500 THEN
      RAISE EXCEPTION 'Indiquez le motif du remplacement (500 caractères maximum)' USING ERRCODE = 'QG038';
    END IF;
    SELECT d.* INTO _successor FROM public.issued_documents d JOIN public.document_template_versions v ON v.id = d.template_version_id
      WHERE d.tenant_id = _tenant AND d.ar_invoice_id = _inv.id AND d.replaces_id = _replace
        AND d.replacement_reason = _reason_clean AND (_template IS NULL OR v.template_id = _template);
    IF FOUND THEN RETURN to_jsonb(_successor); END IF;
    IF _edition.id IS DISTINCT FROM _replace OR _edition.status IS DISTINCT FROM 'ready' THEN
      RAISE EXCEPTION 'Seule la dernière édition archivée de cette facture peut être remplacée' USING ERRCODE = 'QG038';
    END IF;
  END IF;

  IF _inv.opening_batch_id IS NOT NULL THEN
    RAISE EXCEPTION 'La facture % a été reprise de l''ancien logiciel : son original ne se réédite pas ici', _inv.invoice_number USING ERRCODE = 'QG038';
  END IF;
  IF _inv.status NOT IN ('sent', 'open', 'posted', 'partially_paid', 'partial', 'overdue', 'paid') THEN
    RAISE EXCEPTION 'Seule une facture client émise peut être archivée' USING ERRCODE = 'QG038';
  END IF;

  -- Langue : choix explicite > modèle choisi > édition remplacée > client > société > source.
  _lang := coalesce(nullif(btrim(_language), ''),
    (SELECT t.language FROM public.document_templates t WHERE t.id = _template AND t.tenant_id = _tenant),
    (SELECT t.language FROM public.issued_documents d JOIN public.document_template_versions v ON v.id = d.template_version_id
       JOIN public.document_templates t ON t.id = v.template_id WHERE d.id = _replace AND d.tenant_id = _tenant),
    (SELECT c.document_language FROM public.customers c WHERE c.id = _inv.customer_id AND c.tenant_id = _tenant),
    (SELECT t.default_language FROM public.tenants t WHERE t.id = _tenant),
    (SELECT l.code FROM public.languages l WHERE l.is_source));
  IF NOT public.language_allowed(_tenant, _lang) THEN
    RAISE EXCEPTION 'Langue non autorisée pour cette société : %', left(_lang, 16) USING ERRCODE = 'QG039',
      HINT = 'errors:i18n.language_not_allowed', DETAIL = jsonb_build_object('language', left(_lang, 16))::text;
  END IF;
  _locale := coalesce(
    (SELECT s.code FROM public.tenants t JOIN public.supported_locales s ON s.code = t.default_locale
      WHERE t.id = _tenant AND s.language = _lang AND s.is_active),
    (SELECT l.default_locale FROM public.languages l WHERE l.code = _lang));

  SELECT v.id INTO _version FROM public.document_templates t JOIN public.document_template_versions v
    ON v.id = t.current_version_id AND v.template_id = t.id AND v.tenant_id = t.tenant_id
    WHERE t.tenant_id = _tenant AND t.doc_type = 'ar_invoice' AND v.published_at IS NOT NULL AND t.language = _lang
      AND (_template IS NULL OR t.id = _template)
    ORDER BY CASE WHEN _template IS NULL AND t.is_default THEN 0 ELSE 1 END, v.published_at DESC, t.id LIMIT 1;
  IF NOT FOUND THEN
    IF EXISTS (SELECT 1 FROM public.document_templates t WHERE t.tenant_id = _tenant AND t.doc_type = 'ar_invoice'
                 AND t.current_version_id IS NOT NULL AND (_template IS NULL OR t.id = _template)) THEN
      RAISE EXCEPTION 'Aucun modèle de facture publié dans la langue « % »', _lang USING ERRCODE = 'QG038',
        HINT = 'errors:documents.template_missing_language', DETAIL = jsonb_build_object('language', _lang)::text;
    END IF;
    RAISE EXCEPTION 'Aucun modèle de facture publié disponible' USING ERRCODE = 'QG038';
  END IF;

  SELECT _inv.invoice_number || '/ED-' || (count(*) + 1) INTO _reference
    FROM public.issued_documents d WHERE d.ar_invoice_id = _inv.id AND d.tenant_id = _tenant;
  _snapshot := public.document_invoice_snapshot(_inv, _reference);
  IF _snapshot IS NULL OR _snapshot #>> '{document,total}' IS NULL THEN
    RAISE EXCEPTION 'Les données nécessaires à l’édition de la facture sont incomplètes' USING ERRCODE = 'QG038';
  END IF;
  _snapshot := _snapshot || jsonb_build_object('meta', jsonb_build_object('language', _lang, 'locale', _locale,
    'template_version_id', _version));
  INSERT INTO public.issued_documents (tenant_id, ar_invoice_id, template_version_id, context, context_sha256,
    reference, created_by, replaces_id, replacement_reason, language, locale)
  VALUES (_tenant, _inv.id, _version, _snapshot, public.document_hash(_snapshot::text), _reference, _actor, _replace,
    CASE WHEN _replace IS NOT NULL THEN _reason_clean END, _lang, _locale) RETURNING * INTO _edition;
  RETURN to_jsonb(_edition);
END $function$;

-- ─── Concordance avec les soldes d'ouverture du grand livre (comme V369 côté fournisseurs) ───
ALTER TABLE public.gl_opening_settings ADD COLUMN ar_concordance text NOT NULL DEFAULT 'warn'
  CHECK (ar_concordance IN ('off', 'warn', 'block'));

CREATE FUNCTION public.gl_opening_ar_concordance_for(_tenant uuid, _date date, _import uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _mode text := coalesce((SELECT ar_concordance FROM public.gl_opening_settings WHERE tenant_id = _tenant), 'warn');
  _tol numeric := coalesce((SELECT subledger_tolerance FROM public.gl_control_settings WHERE tenant_id = _tenant), 0);
  _accounts jsonb; _others jsonb; _gl numeric; _ar numeric; _bad integer;
  _posted boolean := EXISTS (SELECT 1 FROM public.journal_entries
                              WHERE tenant_id = _tenant AND source = 'opening_balance' AND status = 'posted' AND entry_date = _date);
BEGIN
  WITH receivables AS (
    SELECT gl_account_id AS id FROM public.tenant_posting_accounts WHERE tenant_id = _tenant AND role_code = 'AR_RECEIVABLE'
    UNION SELECT gl_account_id FROM public.posting_account_set_lines WHERE tenant_id = _tenant AND role_code = 'AR_RECEIVABLE'
  ), gl AS (
    SELECT l.account_id, sum(l.debit - l.credit) AS amount
      FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
     WHERE e.tenant_id = _tenant AND e.source = 'opening_balance' AND e.status = 'posted' AND e.entry_date = _date
       AND l.account_id IN (SELECT id FROM receivables)
     GROUP BY l.account_id
    UNION ALL
    SELECT r.account_id, sum(r.debit - r.credit)
      FROM public.gl_opening_import_rows r JOIN public.gl_opening_imports i ON i.id = r.import_id
     WHERE NOT _posted AND _import IS NOT NULL AND i.id = _import AND i.tenant_id = _tenant AND i.status = 'prepared' AND i.balance_date = _date
       AND r.status = 'ok' AND r.account_id IN (SELECT id FROM receivables)
     GROUP BY r.account_id
  ), ar AS (
    SELECT public.posting_account_for(_tenant, 'AR_RECEIVABLE', public.customer_account_set(i.customer_id)) AS account_id,
           sum(i.total) AS amount, count(*) AS invoices
      FROM public.ar_invoices i JOIN public.ar_opening_batches b ON b.id = i.opening_batch_id
     WHERE i.tenant_id = _tenant AND b.tenant_id = _tenant AND b.status = 'imported' AND b.cutoff_date IN (_date, _date + 1)
       AND i.status <> 'cancelled'
     GROUP BY 1
  ), joined AS (
    SELECT coalesce(g.account_id, a.account_id) AS account_id, round(coalesce(g.amount, 0), 2) AS gl,
           round(coalesce(a.amount, 0), 2) AS ar, coalesce(a.invoices, 0) AS invoices
      FROM (SELECT account_id, sum(amount) AS amount FROM gl GROUP BY account_id) g
      FULL JOIN ar a ON a.account_id = g.account_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('account_id', j.account_id, 'code', coalesce(ga.code, '—'),
           'name', coalesce(ga.name, 'Compte clients non paramétré (jeu de comptes ou rôle AR_RECEIVABLE)'),
           'gl', j.gl, 'ar', j.ar, 'invoices', j.invoices, 'gap', j.gl - j.ar) ORDER BY ga.code NULLS FIRST), '[]'::jsonb),
         coalesce(sum(j.gl), 0), coalesce(sum(j.ar), 0),
         count(*) FILTER (WHERE abs(j.gl - j.ar) > _tol OR j.account_id IS NULL)
    INTO _accounts, _gl, _ar, _bad
    FROM joined j LEFT JOIN public.gl_accounts ga ON ga.id = j.account_id;

  -- Lots de reprise des créances datés ni à la date des soldes ni au lendemain : à corriger d'un côté ou de l'autre.
  SELECT coalesce(jsonb_agg(jsonb_build_object('batch_number', b.batch_number, 'cutoff_date', b.cutoff_date,
           'total', b.total_amount) ORDER BY b.cutoff_date, b.batch_number), '[]'::jsonb)
    INTO _others
    FROM public.ar_opening_batches b WHERE b.tenant_id = _tenant AND b.status = 'imported' AND b.cutoff_date NOT IN (_date, _date + 1);

  RETURN jsonb_build_object('balance_date', _date, 'mode', _mode, 'tolerance', _tol, 'accounts', _accounts,
    'gl_total', _gl, 'ar_total', _ar, 'gap', _gl - _ar, 'other_dates', _others,
    'concordant', _bad = 0 AND jsonb_array_length(_others) = 0);
END $function$;

REVOKE EXECUTE ON FUNCTION public.gl_opening_ar_concordance_for(uuid, date, uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.gl_opening_ar_concordance(_balance_date date, _import_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT (public.has_permission(auth.uid(), 'accounting.import')
       OR public.has_permission(auth.uid(), 'accounting.import_validate') OR public.has_permission(auth.uid(), 'ar.opening_import')
       OR public.has_permission(auth.uid(), 'accounting.controls')) THEN
    RAISE EXCEPTION 'Droit requis : reprise des soldes (accounting.import), reprise des créances (ar.opening_import) ou contrôles du grand livre (accounting.controls)'
      USING ERRCODE = '42501';
  END IF;
  IF _balance_date IS NULL THEN RAISE EXCEPTION 'Date des soldes requise' USING ERRCODE = 'QG044'; END IF;
  RETURN public.gl_opening_ar_concordance_for(_tenant, _balance_date, _import_id);
END $function$;

REVOKE EXECUTE ON FUNCTION public.gl_opening_ar_concordance(date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_opening_ar_concordance(date, uuid) TO authenticated;

CREATE FUNCTION public.set_gl_opening_ar_concordance(_ar_concordance text)
 RETURNS gl_opening_settings
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _row public.gl_opening_settings;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.controls') THEN
    RAISE EXCEPTION 'Droit requis : contrôles du grand livre (accounting.controls)' USING ERRCODE = '42501';
  END IF;
  IF _ar_concordance IS NULL OR _ar_concordance NOT IN ('off', 'warn', 'block') THEN
    RAISE EXCEPTION 'Valeur attendue : off, warn ou block' USING ERRCODE = 'QG044';
  END IF;
  INSERT INTO public.gl_opening_settings (tenant_id, ar_concordance, updated_by, updated_at)
  VALUES (_tenant, _ar_concordance, auth.uid(), now())
  ON CONFLICT (tenant_id) DO UPDATE SET ar_concordance = EXCLUDED.ar_concordance, updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING * INTO _row;
  RETURN _row;
END $function$;

REVOKE EXECUTE ON FUNCTION public.set_gl_opening_ar_concordance(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_gl_opening_ar_concordance(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.gl_opening_reference()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _r jsonb;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT (public.has_permission(auth.uid(), 'accounting.import')
       OR public.has_permission(auth.uid(), 'accounting.import_validate') OR public.has_permission(auth.uid(), 'ap.opening_import') OR public.has_permission(auth.uid(), 'ar.opening_import')
       OR public.has_permission(auth.uid(), 'accounting.controls')) THEN
    RAISE EXCEPTION 'Droit requis : reprise des soldes (accounting.import), reprise des dettes (ap.opening_import) ou des créances (ar.opening_import), ou contrôles du grand livre (accounting.controls)'
      USING ERRCODE = '42501';
  END IF;
  SELECT jsonb_build_object('balance_date', i.balance_date, 'import_id', i.id, 'status', i.status) INTO _r
    FROM public.gl_opening_imports i
   WHERE i.tenant_id = _tenant
     -- Une reprise validée n'est active que si son écriture est comptabilisée (contre-passée = remplacée, comme V362).
     AND (i.status = 'prepared' OR (i.status = 'validated' AND EXISTS (SELECT 1 FROM public.journal_entries e
                                                                         WHERE e.id = i.entry_id AND e.status = 'posted')))
   ORDER BY (i.status = 'validated') DESC, coalesce(i.validated_at, i.created_at) DESC
   LIMIT 1;
  RETURN _r;
END $function$;

CREATE OR REPLACE FUNCTION public.validate_gl_opening_import(_import_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_opening_imports;
  _entry uuid;
  _conc jsonb; _conc_ar jsonb;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.import_validate') THEN
    RAISE EXCEPTION 'Droit requis : valider un import (accounting.import_validate)' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('gl_opening:' || _tenant::text));
  SELECT * INTO _run FROM public.gl_opening_imports WHERE id = _import_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reprise introuvable dans votre société' USING ERRCODE = '42501'; END IF;
  IF _run.status <> 'prepared' THEN
    RAISE EXCEPTION 'Seule une reprise préparée se valide' USING ERRCODE = 'QG044';
  END IF;
  IF (public.chart_import_setting(_tenant)).require_second_person AND _run.created_by = auth.uid() THEN
    RAISE EXCEPTION 'La reprise se valide par une autre personne que celle qui l''a préparée' USING ERRCODE = 'QG044';
  END IF;
  IF _run.blocking IS NOT NULL THEN
    RAISE EXCEPTION 'Reprise non validable : %', _run.blocking USING ERRCODE = 'QG044';
  END IF;
  PERFORM public.gl_opening_assert_allowed(_tenant, _run.balance_date);

  -- V369 : concordance avec les dettes fournisseurs reprises (C-1).
  _conc := public.gl_opening_ap_concordance_for(_tenant, _run.balance_date, _run.id);
  IF _conc->>'mode' = 'block' AND NOT (_conc->>'concordant')::boolean THEN
    RAISE EXCEPTION 'Les comptes fournisseurs repris (%) ne concordent pas avec les factures fournisseurs reprises au % (%), ou un lot de reprise est daté autrement : corrigez l''une des reprises, ou passez le contrôle en avertissement',
      _conc->>'gl_total', to_char(_run.balance_date, 'DD/MM/YYYY'), _conc->>'ap_total' USING ERRCODE = 'QG044';
  END IF;

  -- V543 : même contrôle avec les créances clients reprises, si le module Comptes clients est actif.
  IF public.company_module_active('AR') THEN
    _conc_ar := public.gl_opening_ar_concordance_for(_tenant, _run.balance_date, _run.id);
    IF _conc_ar->>'mode' = 'block' AND NOT (_conc_ar->>'concordant')::boolean THEN
      RAISE EXCEPTION 'Les comptes clients repris (%) ne concordent pas avec les factures clients reprises au % (%), ou un lot de reprise est daté autrement : corrigez l''une des reprises, ou passez le contrôle en avertissement',
        _conc_ar->>'gl_total', to_char(_run.balance_date, 'DD/MM/YYYY'), _conc_ar->>'ar_total' USING ERRCODE = 'QG044';
    END IF;
  END IF;

  -- Date antérieure à tout exercice : passe-droit V121, limité à cette société, cette date, cette transaction.
  PERFORM set_config('qerp.year_end_close', _tenant::text || ':' || _run.balance_date::text, true);
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, 'AN-' || to_char(_run.balance_date, 'YYYYMMDD'), _run.balance_date,
          'Reprise des soldes d''ouverture au ' || to_char(_run.balance_date, 'DD/MM/YYYY'), 'opening_balance', 'draft', _run.created_by)
  RETURNING id INTO _entry;
  INSERT INTO public.journal_lines (entry_id, account_id, description, debit, credit)
  SELECT _entry, r.account_id, r.label, r.debit, r.credit
    FROM public.gl_opening_import_rows r WHERE r.import_id = _run.id AND r.status = 'ok' ORDER BY r.row_no;
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  PERFORM set_config('qerp.year_end_close', '', true);

  UPDATE public.gl_opening_imports
     SET status = 'validated', entry_id = _entry, validated_by = auth.uid(), validated_at = now()
   WHERE id = _run.id RETURNING * INTO _run;
  RETURN to_jsonb(_run) || CASE WHEN _conc->>'mode' = 'off' THEN '{}'::jsonb ELSE jsonb_build_object('ap_concordance', _conc) END
    || CASE WHEN _conc_ar IS NULL OR _conc_ar->>'mode' = 'off' THEN '{}'::jsonb ELSE jsonb_build_object('ar_concordance', _conc_ar) END;
END $function$;

SELECT public.install_tenant_isolation_triggers();
