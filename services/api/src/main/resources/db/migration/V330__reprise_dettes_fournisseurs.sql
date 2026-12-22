-- V330 — BL-PRC-11 / GAP-007 : reprise des dettes fournisseurs (solde d'ouverture des factures non réglées).
--
-- Option A du propriétaire (17/12/2026) : la reprise ne passe AUCUNE écriture. Le solde du 401 vient du solde
-- d'ouverture du grand livre, chargé à part ; la balance âgée à la date de reprise (V240) le rapproche du 401.
-- Une facture reprise est une pièce ouverte approuvée (elle se règle, se lettre et vieillit comme les autres) qui
-- ne crée aucune charge : on_ap_invoice_posted l'ignore, comme la vérification de période (rien n'est comptabilisé)
-- et la retenue à la source (déjà comprise dans le solde repris).
--
-- Rejouable sans doublon : la clé société × fournisseur × n° de facture existe déjà (ap_invoices_supplier_number_key).
-- Une ligne déjà reprise avec le même montant est ignorée ; avec un autre montant, ou déjà saisie hors reprise, c'est
-- une anomalie. Tout ou rien : un fichier avec une anomalie n'écrit rien et liste les lignes à corriger.

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. Droit du catalogue.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
 ('ap.opening_import', 'ap', 'opening_import', 'Reprendre les dettes fournisseurs (factures non réglées à l''ouverture)');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code) VALUES
 ('admin', 'ap.opening_import'), ('accountant', 'ap.opening_import');
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'ap.opening_import' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin', 'accountant')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2. Lots de reprise et rattachement des factures reprises.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.ap_opening_batches (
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
CREATE INDEX idx_ap_opening_batches_tenant ON public.ap_opening_batches(tenant_id, created_at DESC);

ALTER TABLE public.ap_invoices
  ADD COLUMN opening_batch_id uuid REFERENCES public.ap_opening_batches(id),
  ADD COLUMN opening_original_total numeric(18,2);
CREATE INDEX idx_ap_invoices_opening_batch ON public.ap_invoices(opening_batch_id) WHERE opening_batch_id IS NOT NULL;

ALTER TABLE public.ap_opening_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.ap_opening_batches FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.ap_opening_batches AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_insert ON public.ap_opening_batches AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_update ON public.ap_opening_batches AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.company_module_active('AP'))) WITH CHECK ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_delete ON public.ap_opening_batches AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.company_module_active('AP')));
-- Les privilèges par défaut du schéma donnent tout à authenticated : seule la lecture reste.
REVOKE ALL ON public.ap_opening_batches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ap_opening_batches TO authenticated;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3. Seule la fonction de reprise rattache une facture à un lot (sinon un utilisateur échapperait à la charge).
--    Pas SECURITY DEFINER : elle regarde current_user, comme guard_ap_invoice_lifecycle.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.guard_ap_opening_invoice() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api') THEN RETURN NEW; END IF;
  IF (TG_OP = 'INSERT' AND (NEW.opening_batch_id IS NOT NULL OR NEW.opening_original_total IS NOT NULL))
     OR (TG_OP = 'UPDATE' AND (NEW.opening_batch_id, NEW.opening_original_total)
                               IS DISTINCT FROM (OLD.opening_batch_id, OLD.opening_original_total)) THEN
    RAISE EXCEPTION 'Une facture reprise se crée uniquement par la reprise des dettes fournisseurs' USING ERRCODE = 'QG041';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_ap_opening_invoice BEFORE INSERT OR UPDATE ON public.ap_invoices
  FOR EACH ROW EXECUTE FUNCTION public.guard_ap_opening_invoice();

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 4. Une facture reprise ne passe aucune écriture et ne dépend d'aucune période ouverte.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.on_ap_invoice_posted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.journal_entry_id IS NOT NULL THEN RETURN NEW; END IF;
  -- V330 : dette reprise, déjà au 401 par le solde d'ouverture du grand livre.
  IF NEW.opening_batch_id IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.approval_status <> 'approved' THEN RETURN NEW; END IF;
  IF NEW.status NOT IN ('approved', 'open', 'posted') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = NEW.status AND OLD.approval_status = NEW.approval_status THEN RETURN NEW; END IF;
  NEW.journal_entry_id := public.ap_invoice_journal_entry(NEW);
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
    IF NEW.status = 'draft' THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' OR OLD.status = 'draft' OR OLD.invoice_date IS DISTINCT FROM NEW.invoice_date THEN
      PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.invoice_date, 'AR');
    END IF;
  ELSIF TG_TABLE_NAME = 'ap_invoices' THEN
    -- V330 : une facture reprise n'est pas comptabilisée ; sa date d'origine précède souvent le premier exercice.
    IF NEW.opening_batch_id IS NULL AND (TG_OP = 'INSERT' OR OLD.invoice_date IS DISTINCT FROM NEW.invoice_date) THEN
      PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.invoice_date, 'AP');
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

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 5. Reprise d'un fichier : tout ou rien, anomalies listées par ligne, lignes déjà reprises ignorées.
--    _rows : [{line, supplier, invoice_number, invoice_date, due_date, amount, original_total}]
--    supplier = nom, raison sociale ou IFU / NIF du fournisseur de la société ; amount = reste dû à la date de reprise.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.import_ap_opening_balances(_cutoff date, _file_name text, _rows jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _r jsonb; _ord bigint; _line integer; _sup_text text; _number text; _inv_date date; _due date; _amount numeric; _orig numeric;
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

  FOR _r, _ord IN SELECT e.value, e.ord FROM jsonb_array_elements(_rows) WITH ORDINALITY AS e(value, ord) LOOP
    _line := COALESCE(CASE WHEN _r->>'line' ~ '^\d{1,9}$' THEN (_r->>'line')::integer END, _ord::integer);
    BEGIN
      _sup_text := NULLIF(btrim(_r->>'supplier'), '');
      _number := NULLIF(btrim(_r->>'invoice_number'), '');
      _inv_date := NULLIF(_r->>'invoice_date', '')::date;
      _due := COALESCE(NULLIF(_r->>'due_date', '')::date, _inv_date);
      _amount := round(NULLIF(_r->>'amount', '')::numeric, 2);
      _orig := round(NULLIF(_r->>'original_total', '')::numeric, 2);
    EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line, 'message', 'Date ou montant illisible');
      CONTINUE;
    END;
    IF _sup_text IS NULL OR _number IS NULL OR _inv_date IS NULL OR _amount IS NULL THEN
      _anomalies := _anomalies || jsonb_build_object('line', _line,
        'message', 'Fournisseur, n° de facture, date et reste dû sont obligatoires');
      CONTINUE;
    END IF;
    SELECT count(*), min(s.id::text)::uuid INTO _matches, _sup FROM public.suppliers s
     WHERE s.tenant_id = _tenant
       AND (lower(btrim(s.name)) = lower(_sup_text) OR lower(btrim(COALESCE(s.legal_name, ''))) = lower(_sup_text)
            OR lower(btrim(COALESCE(s.tax_id, ''))) = lower(_sup_text));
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
  PERFORM pg_advisory_xact_lock(hashtext('ap_opening_batches'), hashtext(_tenant::text));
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

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 6. Annulation d'un lot tant qu'aucune de ses factures n'a été réglée, avoirée ou imputée.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.cancel_ap_opening_batch(_batch_id uuid, _reason text)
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
  DELETE FROM public.ap_invoices WHERE opening_batch_id = _b.id;
  GET DIAGNOSTICS _deleted = ROW_COUNT;
  UPDATE public.ap_opening_batches
     SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = btrim(_reason)
   WHERE id = _b.id;
  RETURN jsonb_build_object('batch_id', _b.id, 'deleted', _deleted);
END $$;

REVOKE ALL ON FUNCTION public.import_ap_opening_balances(date, text, jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_ap_opening_batch(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.import_ap_opening_balances(date, text, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_ap_opening_batch(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION public.guard_ap_opening_invoice() FROM PUBLIC, anon;

SELECT public.install_tenant_isolation_triggers();
