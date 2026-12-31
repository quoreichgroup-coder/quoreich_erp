-- V628 : fichier de virements fournisseurs selon le modèle de chaque banque, puis réponse de la banque, virement par virement.
--
-- Le numéro complet d'un compte ne sort de la table fermée (V616) que dans le fichier, généré une fois et rangé dans le schéma fermé.
-- Une société sans modèle imprime l'ordre de virement et le marque transmis. Payé : un règlement par facture, à la date de la banque.
-- Rejeté : les factures redeviennent payables. Retenue, escompte et comptes sont contrôlés avant le départ de l'ordre, jamais après :
-- une sortie d'argent réelle doit toujours pouvoir s'enregistrer.

CREATE TABLE public.ap_transfer_formats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[a-z0-9][a-z0-9._-]{0,39}$'),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 120),
  encoding text NOT NULL DEFAULT 'UTF-8' CHECK (encoding IN ('UTF-8', 'ISO-8859-1', 'WINDOWS-1252')),
  separator text NOT NULL DEFAULT ';' CHECK (separator IN (';', ',', '|', 'TAB')),
  header_row boolean NOT NULL DEFAULT true,
  date_format text NOT NULL DEFAULT 'DD/MM/YYYY' CHECK (date_format IN ('DD/MM/YYYY', 'YYYY-MM-DD', 'DDMMYYYY', 'YYYYMMDD')),
  decimal_separator text NOT NULL DEFAULT ',' CHECK (decimal_separator IN (',', '.')),
  amount_decimals integer NOT NULL DEFAULT 0 CHECK (amount_decimals BETWEEN 0 AND 3),
  columns jsonb NOT NULL CHECK (jsonb_typeof(columns) = 'array' AND jsonb_array_length(columns) BETWEEN 1 AND 40),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (id, tenant_id)
);
-- Le modèle d'une banque se choisit sur le compte bancaire de la société : l'utilisateur ne le choisit pas à chaque fois.
CREATE TABLE public.ap_transfer_format_accounts (
  bank_account_id uuid PRIMARY KEY REFERENCES public.bank_accounts(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL,
  format_id uuid NOT NULL,
  FOREIGN KEY (format_id, tenant_id) REFERENCES public.ap_transfer_formats(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX ap_transfer_format_accounts_format ON public.ap_transfer_format_accounts(format_id);

DO $close$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ap_transfer_formats', 'ap_transfer_format_accounts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())))', t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''AP'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''AP'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''AP''))) WITH CHECK ((SELECT public.company_module_active(''AP'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''AP'')))', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
  END LOOP;
END $close$;

-- Contient des comptes bancaires complets : aucun rôle ne lit cette table, seulement generate_ap_payment_file.
CREATE TABLE qerp_module_internal.ap_payment_files (
  proposal_id uuid PRIMARY KEY REFERENCES public.ap_payment_proposals(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  file_name text NOT NULL, encoding text NOT NULL, content text NOT NULL, sha256 text NOT NULL,
  created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ap_payment_files_tenant ON qerp_module_internal.ap_payment_files(tenant_id);
REVOKE ALL ON qerp_module_internal.ap_payment_files FROM PUBLIC;

CREATE FUNCTION qerp_module_internal.save_ap_transfer_format(_id uuid, _data jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _t uuid := public.get_user_tenant_id(auth.uid()); _x uuid := _id; _c jsonb := _data -> 'columns'; _bad text;
BEGIN
  IF _t IS NULL OR NOT public.has_permission(auth.uid(), 'ap.settings') THEN RAISE EXCEPTION 'Droit insuffisant : paramètres fournisseurs' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(_c) IS DISTINCT FROM 'array' OR jsonb_array_length(_c) = 0 THEN RAISE EXCEPTION 'Le modèle a au moins une colonne' USING ERRCODE = 'QG093'; END IF;
  SELECT string_agg(COALESCE(c ->> 'field', '?'), ', ') INTO _bad FROM jsonb_array_elements(_c) c
   WHERE NOT (c ? 'value') AND COALESCE(c ->> 'field', '') NOT IN ('line_number', 'supplier_name', 'bank_account', 'bank_name', 'bank_swift', 'amount', 'currency',
                                                                    'payment_date', 'reference', 'label', 'company_name', 'company_account');
  IF _bad IS NOT NULL THEN RAISE EXCEPTION 'Champ inconnu dans le modèle : %', _bad USING ERRCODE = 'QG093'; END IF;
  -- Sans compte, montant ni référence, la banque ne peut pas payer ou la société ne peut pas relire sa réponse.
  SELECT string_agg(v.label, ', ') INTO _bad FROM (VALUES ('bank_account', 'compte du fournisseur'), ('amount', 'montant'), ('reference', 'référence')) v(field, label)
   WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(_c) c WHERE c ->> 'field' = v.field);
  IF _bad IS NOT NULL THEN RAISE EXCEPTION 'Colonnes obligatoires absentes : %', _bad USING ERRCODE = 'QG093'; END IF;
  IF _x IS NULL THEN
    INSERT INTO public.ap_transfer_formats(tenant_id, code, label, columns, created_by) VALUES (_t, lower(btrim(_data ->> 'code')), btrim(_data ->> 'label'), _c, auth.uid()) RETURNING id INTO _x;
  END IF;
  UPDATE public.ap_transfer_formats SET code = lower(btrim(_data ->> 'code')), label = btrim(_data ->> 'label'), columns = _c,
         encoding = COALESCE(_data ->> 'encoding', encoding), separator = COALESCE(_data ->> 'separator', separator), header_row = COALESCE((_data ->> 'header_row')::boolean, header_row),
         date_format = COALESCE(_data ->> 'date_format', date_format), decimal_separator = COALESCE(_data ->> 'decimal_separator', decimal_separator),
         amount_decimals = COALESCE((_data ->> 'amount_decimals')::integer, amount_decimals), is_active = COALESCE((_data ->> 'is_active')::boolean, is_active), updated_at = now()
   WHERE id = _x AND tenant_id = _t;
  IF NOT FOUND THEN RAISE EXCEPTION 'Modèle introuvable dans la société active' USING ERRCODE = 'QG093'; END IF;
  IF jsonb_typeof(_data -> 'bank_account_ids') = 'array' THEN
    DELETE FROM public.ap_transfer_format_accounts WHERE format_id = _x;
    INSERT INTO public.ap_transfer_format_accounts(bank_account_id, tenant_id, format_id)
    SELECT b.id, _t, _x FROM public.bank_accounts b WHERE b.tenant_id = _t AND b.account_type = 'bank' AND b.id IN (SELECT v::uuid FROM jsonb_array_elements_text(_data -> 'bank_account_ids') v)
    ON CONFLICT (bank_account_id) DO UPDATE SET format_id = EXCLUDED.format_id;
  END IF;
  RETURN _x;
END $$;

-- Première demande : le fichier est créé et la proposition passe à « transmise ». Demandes suivantes : le même fichier.
CREATE FUNCTION qerp_module_internal.generate_ap_payment_file(_id uuid, _expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _t uuid := public.get_user_tenant_id(auth.uid()); _p public.ap_payment_proposals%ROWTYPE; _f public.ap_transfer_formats%ROWTYPE; _file qerp_module_internal.ap_payment_files%ROWTYPE;
        _company text; _company_account text; _sep text; _rows text[] := '{}'; _cells text[]; _l record; _c jsonb; _v text; _content text;
BEGIN
  IF NOT (public.has_permission(auth.uid(), 'ap.pay') AND public.has_permission(auth.uid(), 'suppliers.view_bank')) THEN
    RAISE EXCEPTION 'Droit insuffisant : payer les fournisseurs et voir leurs comptes bancaires' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _file FROM qerp_module_internal.ap_payment_files WHERE proposal_id = _id AND tenant_id = _t;
  IF NOT FOUND THEN
    _p := qerp_module_internal.lock_ap_payment_proposal(_id, _expected_version);
    IF _p.status <> 'approved' THEN RAISE EXCEPTION 'Le fichier se crée sur une proposition approuvée' USING ERRCODE = 'QG093'; END IF;
    PERFORM qerp_module_internal.assert_ap_transfer_accounts(_id);
    SELECT f.* INTO _f FROM public.ap_transfer_format_accounts a JOIN public.ap_transfer_formats f ON f.id = a.format_id AND f.is_active WHERE a.bank_account_id = _p.bank_account_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Aucun modèle de fichier pour ce compte bancaire : créez-le dans Paramètres → Paiements, ou imprimez l''ordre de virement' USING ERRCODE = 'QG093'; END IF;
    SELECT string_agg(reference, ', ') INTO _v FROM public.ap_payment_transfers WHERE proposal_id = _id AND amount <> round(amount, _f.amount_decimals);
    IF _v IS NOT NULL THEN
      RAISE EXCEPTION 'Le modèle « % » accepte % décimale(s) ; ces virements en ont plus : %', _f.label, _f.amount_decimals, _v USING ERRCODE = 'QG093';
    END IF;
    SELECT COALESCE(legal_name, name) INTO _company FROM public.tenants WHERE id = _t;
    SELECT account_number INTO _company_account FROM public.bank_accounts WHERE id = _p.bank_account_id;
    _sep := CASE _f.separator WHEN 'TAB' THEN E'\t' ELSE _f.separator END;
    IF _f.header_row THEN
      SELECT array_agg(public.payroll_file_value(c ->> 'header', _sep) ORDER BY o) INTO _cells FROM jsonb_array_elements(_f.columns) WITH ORDINALITY x(c, o);
      _rows := _rows || array_to_string(_cells, _sep, '');
    END IF;
    FOR _l IN SELECT t.*, a.account FROM public.ap_payment_transfers t JOIN qerp_module_internal.supplier_bank_accounts a ON a.id = t.account_id WHERE t.proposal_id = _id ORDER BY t.line_number LOOP
      _cells := '{}';
      FOR _c IN SELECT c FROM jsonb_array_elements(_f.columns) WITH ORDINALITY x(c, o) ORDER BY o LOOP
        _v := CASE WHEN _c ? 'value' THEN _c ->> 'value' ELSE CASE _c ->> 'field'
          WHEN 'line_number' THEN _l.line_number::text WHEN 'supplier_name' THEN _l.beneficiary_name WHEN 'bank_account' THEN _l.account
          WHEN 'bank_name' THEN _l.bank_name WHEN 'bank_swift' THEN _l.bank_swift
          WHEN 'amount' THEN replace(to_char(_l.amount, 'FM9999999999990' || CASE WHEN _f.amount_decimals > 0 THEN '.' || repeat('0', _f.amount_decimals) ELSE '' END), '.', _f.decimal_separator)
          WHEN 'currency' THEN _p.currency WHEN 'payment_date' THEN to_char(_p.execution_date, _f.date_format)
          WHEN 'reference' THEN _l.reference WHEN 'label' THEN 'Paiement ' || _p.proposal_number
          WHEN 'company_name' THEN _company WHEN 'company_account' THEN _company_account END END;
        _cells := _cells || public.payroll_file_value(_v, _sep);
      END LOOP;
      _rows := _rows || array_to_string(_cells, _sep, '');
    END LOOP;
    _content := array_to_string(_rows, E'\r\n') || E'\r\n';
    INSERT INTO qerp_module_internal.ap_payment_files(proposal_id, tenant_id, file_name, encoding, content, sha256, created_by)
    VALUES (_id, _t, _p.proposal_number || CASE WHEN _f.separator = 'TAB' THEN '.txt' ELSE '.csv' END, _f.encoding, _content, encode(sha256(convert_to(_content, 'UTF8')), 'hex'), auth.uid())
    RETURNING * INTO _file;
    UPDATE public.ap_payment_proposals SET status = 'sent', sent_by = auth.uid(), sent_at = now(), version = version + 1 WHERE id = _id;
  END IF;
  RETURN jsonb_build_object('file_name', _file.file_name, 'encoding', _file.encoding, 'content', _file.content, 'sha256', _file.sha256);
END $$;

-- Sans modèle de fichier : l'ordre de virement s'imprime. Même droit et même contrôle que le fichier.
CREATE FUNCTION qerp_module_internal.ap_transfer_order(_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _p public.ap_payment_proposals%ROWTYPE;
BEGIN
  IF NOT (public.has_permission(auth.uid(), 'ap.pay') AND public.has_permission(auth.uid(), 'suppliers.view_bank')) THEN
    RAISE EXCEPTION 'Droit insuffisant : payer les fournisseurs et voir leurs comptes bancaires' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _p FROM public.ap_payment_proposals WHERE id = _id AND tenant_id = public.get_user_tenant_id(auth.uid());
  IF NOT FOUND THEN RAISE EXCEPTION 'Proposition de paiement introuvable dans la société active' USING ERRCODE = 'QG093'; END IF;
  IF _p.status NOT IN ('approved', 'sent', 'closed') THEN RAISE EXCEPTION 'L''ordre de virement s''imprime sur une proposition approuvée' USING ERRCODE = 'QG093'; END IF;
  IF _p.status = 'approved' THEN PERFORM qerp_module_internal.assert_ap_transfer_accounts(_id); END IF;
  RETURN (SELECT jsonb_agg(jsonb_build_object('reference', t.reference, 'beneficiary_name', t.beneficiary_name, 'bank_name', t.bank_name, 'bank_swift', t.bank_swift,
                                              'account', a.account, 'amount', t.amount) ORDER BY t.line_number)
            FROM public.ap_payment_transfers t JOIN qerp_module_internal.supplier_bank_accounts a ON a.id = t.account_id WHERE t.proposal_id = _id);
END $$;

-- _results : [{reference | transfer_id, status 'paid' | 'rejected', reason}]. Tout ou rien.
CREATE FUNCTION qerp_module_internal.record_ap_transfer_results(_id uuid, _results jsonb, _result_date date, _exchange_rate numeric, _expected_version integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _p public.ap_payment_proposals%ROWTYPE; _r jsonb; _t public.ap_payment_transfers%ROWTYPE; _l record; _pay uuid; _rate numeric; _paid integer := 0; _rejected integer := 0; _amount numeric := 0;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ap.pay') THEN RAISE EXCEPTION 'Droit insuffisant : payer les fournisseurs' USING ERRCODE = '42501'; END IF;
  _p := qerp_module_internal.lock_ap_payment_proposal(_id, _expected_version);
  IF _p.status <> 'sent' THEN RAISE EXCEPTION 'La réponse de la banque se saisit sur une proposition transmise' USING ERRCODE = 'QG093'; END IF;
  IF jsonb_typeof(_results) IS DISTINCT FROM 'array' OR jsonb_array_length(_results) = 0 THEN RAISE EXCEPTION 'Aucune réponse à enregistrer' USING ERRCODE = 'QG093'; END IF;
  -- Un jour de marge : la société et le serveur peuvent être de part et d'autre de minuit.
  IF _result_date IS NULL OR _result_date > CURRENT_DATE + 1 THEN RAISE EXCEPTION 'Indiquez la date de la banque, au plus tard aujourd''hui' USING ERRCODE = 'QG093'; END IF;
  PERFORM 1 FROM public.ap_invoices WHERE id IN (SELECT invoice_id FROM public.ap_payment_proposal_lines WHERE proposal_id = _id AND included) ORDER BY id FOR UPDATE;
  FOR _r IN SELECT value FROM jsonb_array_elements(_results) LOOP
    SELECT * INTO _t FROM public.ap_payment_transfers WHERE proposal_id = _id AND (id = (_r ->> 'transfer_id')::uuid OR reference = btrim(_r ->> 'reference'));
    IF NOT FOUND THEN RAISE EXCEPTION 'Virement inconnu dans cette proposition : %', COALESCE(_r ->> 'reference', _r ->> 'transfer_id', '?') USING ERRCODE = 'QG093'; END IF;
    IF _t.status <> 'pending' THEN RAISE EXCEPTION 'La réponse du virement % est déjà enregistrée', _t.reference USING ERRCODE = 'QG093'; END IF;
    IF _r ->> 'status' = 'rejected' THEN
      IF NULLIF(btrim(_r ->> 'reason'), '') IS NULL THEN RAISE EXCEPTION 'Indiquez le motif du rejet du virement %', _t.reference USING ERRCODE = 'QG093'; END IF;
      _rejected := _rejected + 1;
    ELSIF _r ->> 'status' = 'paid' THEN
      -- Montants, retenue et escompte figés à l'approbation ; comptes contrôlés au départ de l'ordre.
      PERFORM set_config('qerp.ap_transfer', 'on', true);
      FOR _l IN SELECT l.*, i.currency AS invoice_currency FROM public.ap_payment_proposal_lines l JOIN public.ap_invoices i ON i.id = l.invoice_id
                 WHERE l.transfer_id = _t.id AND l.included ORDER BY l.due_date, l.id LOOP
        _rate := CASE WHEN _l.invoice_currency IS NOT NULL THEN COALESCE(_exchange_rate, public.exchange_rate_at(_p.tenant_id, _l.invoice_currency, _result_date)) END;
        INSERT INTO public.payments(tenant_id, payment_type, ap_invoice_id, amount, payment_date, payment_method, reference, created_by, bank_account_id, fx_amount, exchange_rate, withholding_amount, discount_amount)
        VALUES (_p.tenant_id, 'ap_payment', _l.invoice_id, _l.base_amount, _result_date, 'bank_transfer', _t.reference, auth.uid(), _p.bank_account_id,
                CASE WHEN _l.invoice_currency IS NOT NULL THEN _l.amount END, _rate, _l.withholding_amount,
                CASE WHEN _l.invoice_currency IS NULL THEN _l.discount_amount ELSE round(_l.discount_amount * COALESCE(_rate, 0), 2) END)
        RETURNING id INTO _pay;
        UPDATE public.ap_payment_proposal_lines SET payment_id = _pay WHERE id = _l.id;
      END LOOP;
      PERFORM set_config('qerp.ap_transfer', 'off', true);
      _paid := _paid + 1; _amount := _amount + _t.amount;
    ELSE
      RAISE EXCEPTION 'Réponse inconnue pour le virement % : payé ou rejeté attendu', _t.reference USING ERRCODE = 'QG093';
    END IF;
    UPDATE public.ap_payment_transfers SET status = _r ->> 'status', result_date = _result_date, decided_by = auth.uid(), decided_at = now(),
           rejection_reason = CASE WHEN _r ->> 'status' = 'rejected' THEN btrim(_r ->> 'reason') END WHERE id = _t.id;
  END LOOP;
  UPDATE public.ap_payment_proposals SET version = version + 1,
         status = CASE WHEN EXISTS (SELECT 1 FROM public.ap_payment_transfers WHERE proposal_id = _id AND status = 'pending') THEN 'sent' ELSE 'closed' END,
         closed_at = CASE WHEN EXISTS (SELECT 1 FROM public.ap_payment_transfers WHERE proposal_id = _id AND status = 'pending') THEN NULL ELSE now() END WHERE id = _id;
  RETURN jsonb_build_object('paid', _paid, 'rejected', _rejected, 'amount', _amount, 'version', _p.version + 1);
END $$;

-- Le compte a été contrôlé au départ de l'ordre : une fiche modifiée depuis ne doit pas empêcher d'enregistrer un paiement déjà fait.
SELECT qerp_module_internal.patch_function('public.guard_supplier_bank_payment()'::regprocedure,
  $a$  IF NEW.payment_type <> 'ap_payment' OR$a$, $b$  IF current_setting('qerp.ap_transfer', true) = 'on' THEN RETURN NEW; END IF;
  IF NEW.payment_type <> 'ap_payment' OR$b$);

DO $wrap$
DECLARE f record;
BEGIN
  FOR f IN SELECT * FROM (VALUES ('save_ap_transfer_format', '_id uuid, _data jsonb', 'uuid,jsonb', '$1,$2', 'uuid'),
      ('generate_ap_payment_file', '_id uuid, _expected_version integer', 'uuid,integer', '$1,$2', 'jsonb'),
      ('ap_transfer_order', '_id uuid', 'uuid', '$1', 'jsonb'),
      ('record_ap_transfer_results', '_id uuid, _results jsonb, _result_date date, _exchange_rate numeric, _expected_version integer', 'uuid,jsonb,date,numeric,integer', '$1,$2,$3,$4,$5', 'jsonb')) v(name, args, types, call, ret) LOOP
    EXECUTE format('CREATE FUNCTION public.%1$I(%2$s) RETURNS %5$s LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''pg_catalog'', ''public'' AS $f$BEGIN /* company_module_guard */ PERFORM public.require_company_module(''AP''); RETURN qerp_module_internal.%1$I(%4$s); END;$f$',
      f.name, f.args, f.types, f.call, f.ret);
    EXECUTE format('REVOKE ALL ON FUNCTION qerp_module_internal.%I(%s) FROM PUBLIC, anon, authenticated', f.name, f.types);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon', f.name, f.types);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated', f.name, f.types);
  END LOOP;
END $wrap$;

SELECT public.install_tenant_isolation_triggers();
