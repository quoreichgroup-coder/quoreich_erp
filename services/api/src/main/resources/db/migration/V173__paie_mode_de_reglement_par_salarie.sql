-- V173 — Mode de règlement des salaires par salarié (revue RH du 3 déc. 2026, référence Sage Paie & RH i7).
-- Avant : un lot de virement couvrait tout le cycle et un seul salarié sans RIB le bloquait ; les salariés payés en
-- espèces, par chèque ou par mobile money ne pouvaient pas être soldés. Désormais chaque salarié a un mode de règlement
-- (virement par défaut : comportement inchangé pour l'existant) et le lot prend le mode du compte de trésorerie choisi :
-- compte bancaire + format de fichier = virements ; compte bancaire sans format = chèques ; caisse = espèces ;
-- mobile money = mobile money (numéro de téléphone exigé). Seul un lot de virement produit un fichier ; les autres se
-- soldent par la saisie des règlements après approbation (même écriture 422 / compte de trésorerie, même séparation
-- des tâches). Signatures inchangées. Retour arrière : les colonnes ajoutées ont des valeurs par défaut sans effet.

ALTER TABLE public.employees ADD COLUMN payment_method text NOT NULL DEFAULT 'bank_transfer'
  CONSTRAINT employees_payment_method_check CHECK (payment_method IN ('bank_transfer', 'cheque', 'cash', 'mobile_money'));
ALTER TABLE public.payroll_payment_batches ADD COLUMN payment_method text NOT NULL DEFAULT 'bank_transfer'
  CONSTRAINT payroll_payment_batches_payment_method_check CHECK (payment_method IN ('bank_transfer', 'cheque', 'cash', 'mobile_money'));
ALTER TABLE public.payroll_payment_batches ALTER COLUMN profile_id DROP NOT NULL;
ALTER TABLE public.payroll_payment_batches ADD CONSTRAINT payroll_payment_batches_profile_for_transfer
  CHECK ((payment_method = 'bank_transfer') = (profile_id IS NOT NULL));

-- Fiche salarié : mode de règlement, même droit que les coordonnées bancaires.
CREATE OR REPLACE FUNCTION qerp_module_internal.save_hr_employee(_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _id uuid := NULLIF(_payload ->> 'id', '')::uuid;
  _employee public.employees%ROWTYPE;
  _state jsonb;
  _manage_compensation boolean := public.has_hr_perm(auth.uid(), 'manage_compensation');
  _manage_bank boolean := public.has_hr_perm(auth.uid(), 'manage_bank_details');
  _salary numeric := NULLIF(_payload ->> 'base_salary', '')::numeric;
  _bank text := NULLIF(btrim(_payload ->> 'bank_account'), '');
  _method text := NULLIF(btrim(_payload ->> 'payment_method'), '');
  _matricule text := NULLIF(btrim(_payload ->> 'matricule'), '');
  _pay_currency text := public.payroll_tenant_currency(public.get_user_tenant_id(auth.uid()));
  _dependents integer := COALESCE(NULLIF(_payload ->> 'tax_dependents', '')::integer, 0);
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'manage_employees') THEN
    RAISE EXCEPTION 'Permission refusee : hr.manage_employees' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(btrim(_payload ->> 'first_name'), '') IS NULL
     OR NULLIF(btrim(_payload ->> 'last_name'), '') IS NULL
     OR NULLIF(btrim(_payload ->> 'contract_type'), '') IS NULL THEN
    RAISE EXCEPTION 'Prenom, nom et contrat sont obligatoires' USING ERRCODE = 'QG028';
  END IF;
  IF _salary IS NOT NULL AND _salary < 0 THEN
    RAISE EXCEPTION 'La remuneration ne peut pas etre negative' USING ERRCODE = 'QG028';
  END IF;
  IF NOT _manage_bank AND _bank IS NOT NULL THEN
    RAISE EXCEPTION 'Permission refusee : hr.manage_bank_details' USING ERRCODE = '42501';
  END IF;
  IF _method IS NOT NULL AND _method NOT IN ('bank_transfer', 'cheque', 'cash', 'mobile_money') THEN
    RAISE EXCEPTION 'Mode de règlement inconnu : virement, chèque, espèces ou mobile money' USING ERRCODE = 'QG028';
  END IF;
  IF _id IS NULL THEN
    IF _salary IS NOT NULL AND _salary <> 0 AND NOT _manage_compensation THEN
      RAISE EXCEPTION 'Permission refusee : hr.manage_compensation' USING ERRCODE = '42501';
    END IF;
    IF _pay_currency IS NULL THEN
      RAISE EXCEPTION 'Devise de paie non configurée : renseigner d''abord les règles de paie (Paramètres RH → Règles de paie)' USING ERRCODE = 'QG028';
    END IF;
    IF _matricule IS NULL THEN _matricule := public.next_hr_employee_number(_tenant); END IF;
    INSERT INTO public.employees (
      tenant_id, matricule, first_name, last_name, email, phone, job_title, department,
      contract_type, hire_date, end_date, base_salary, currency, bank_account, status, payroll_category, tax_dependents, payment_method
    ) VALUES (
      _tenant, _matricule, btrim(_payload ->> 'first_name'), btrim(_payload ->> 'last_name'),
      NULLIF(lower(btrim(_payload ->> 'email')), ''), NULLIF(btrim(_payload ->> 'phone'), ''),
      NULLIF(btrim(_payload ->> 'job_title'), ''), NULLIF(btrim(_payload ->> 'department'), ''),
      btrim(_payload ->> 'contract_type'), COALESCE(NULLIF(_payload ->> 'hire_date', '')::date, CURRENT_DATE),
      NULLIF(_payload ->> 'end_date', '')::date, COALESCE(_salary, 0),
      CASE WHEN _manage_compensation THEN upper(COALESCE(NULLIF(_payload ->> 'currency', ''), _pay_currency)) ELSE _pay_currency END,
      CASE WHEN _manage_bank THEN _bank ELSE NULL END,
      COALESCE((SELECT s.default_status FROM public.hr_employee_number_settings s WHERE s.tenant_id = _tenant), 'active'),
      NULLIF(btrim(_payload ->> 'payroll_category'), ''), _dependents,
      CASE WHEN _manage_bank THEN COALESCE(_method, 'bank_transfer') ELSE 'bank_transfer' END
    ) RETURNING id INTO _id;
    RETURN _id;
  END IF;

  SELECT * INTO _employee FROM public.employees e WHERE e.id = _id AND e.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Employe introuvable dans la societe courante' USING ERRCODE = '42501'; END IF;
  IF NOT _manage_compensation AND _salary IS NOT NULL AND _salary IS DISTINCT FROM _employee.base_salary THEN
    RAISE EXCEPTION 'Permission refusee : hr.manage_compensation' USING ERRCODE = '42501';
  END IF;
  IF _manage_compensation AND _salary IS NOT NULL AND _salary IS DISTINCT FROM _employee.base_salary THEN
    RAISE EXCEPTION 'Une modification de remuneration doit etre enregistree comme mouvement RH effectif-date' USING ERRCODE = 'QG028';
  END IF;
  _state := public.hr_employee_state_at(_id, CURRENT_DATE);
  IF (_payload ? 'currency' AND upper(_payload->>'currency') IS DISTINCT FROM upper(_state->>'currency'))
     OR (_payload ? 'job_title' AND NULLIF(btrim(_payload->>'job_title'), '') IS DISTINCT FROM _state->>'job_title')
     OR (_payload ? 'department' AND NULLIF(btrim(_payload->>'department'), '') IS DISTINCT FROM _state->>'department')
     OR (_payload ? 'contract_type' AND btrim(_payload->>'contract_type') IS DISTINCT FROM _state->>'contract_type')
     OR (_payload ? 'hire_date' AND NULLIF(_payload->>'hire_date', '')::date IS DISTINCT FROM NULLIF(_state->>'hire_date', '')::date)
     OR (_payload ? 'end_date' AND NULLIF(_payload->>'end_date', '')::date IS DISTINCT FROM NULLIF(_state->>'end_date', '')::date)
     OR (_payload ? 'status' AND _payload->>'status' IS DISTINCT FROM _state->>'status')
     OR (_payload ? 'payroll_category' AND NULLIF(btrim(_payload->>'payroll_category'), '') IS DISTINCT FROM _state->>'payroll_category')
     OR (_payload ? 'tax_dependents' AND COALESCE(NULLIF(_payload->>'tax_dependents', '')::integer, 0)
           IS DISTINCT FROM COALESCE(NULLIF(_state->>'tax_dependents', '')::integer, 0)) THEN
    RAISE EXCEPTION 'Les changements de paie, poste, service, contrat, catégorie, charges de famille, dates ou statut doivent passer par un mouvement RH' USING ERRCODE = 'QG028';
  END IF;
  UPDATE public.employees SET
    matricule = COALESCE(_matricule, _employee.matricule), first_name = btrim(_payload ->> 'first_name'),
    last_name = btrim(_payload ->> 'last_name'), email = NULLIF(lower(btrim(_payload ->> 'email')), ''),
    phone = NULLIF(btrim(_payload ->> 'phone'), ''), base_salary = _employee.base_salary, currency = _employee.currency,
    bank_account = CASE WHEN _manage_bank THEN _bank ELSE _employee.bank_account END,
    payment_method = CASE WHEN _manage_bank AND _method IS NOT NULL THEN _method ELSE _employee.payment_method END,
    updated_at = now()
   WHERE id = _id AND tenant_id = _tenant;
  RETURN _id;
END
$function$;

-- Lot : mode déduit du compte de trésorerie, salariés de ce mode seulement.
CREATE OR REPLACE FUNCTION qerp_module_internal.create_payroll_payment_batch(_run_id uuid, _bank_account_id uuid, _profile_id uuid, _payment_date date, _reference text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.payroll_runs%ROWTYPE;
  _bank public.bank_accounts%ROWTYPE;
  _missing text;
  _id uuid;
  _n integer;
  _method text;
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'payroll_payment') THEN
    RAISE EXCEPTION 'Permission refusée : hr.payroll_payment' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _run FROM public.payroll_runs WHERE id = _run_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cycle introuvable dans la société courante' USING ERRCODE = '42501'; END IF;
  IF _run.status <> 'posted' THEN RAISE EXCEPTION 'Seul un cycle comptabilisé se paie' USING ERRCODE = 'QG028'; END IF;
  SELECT * INTO _bank FROM public.bank_accounts WHERE id = _bank_account_id AND tenant_id = _tenant AND is_active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Compte de trésorerie de la société introuvable ou inactif' USING ERRCODE = 'QG028';
  END IF;
  -- Le compte choisi fixe le mode du lot : banque + format = virements, banque sans format = chèques,
  -- caisse = espèces, mobile money = mobile money.
  _method := CASE COALESCE(_bank.account_type, 'bank')
    WHEN 'bank' THEN CASE WHEN _profile_id IS NULL THEN 'cheque' ELSE 'bank_transfer' END
    WHEN 'cash' THEN 'cash' WHEN 'mobile_money' THEN 'mobile_money' END;
  IF _method IS NULL THEN
    RAISE EXCEPTION 'Compte de trésorerie non utilisable pour la paie' USING ERRCODE = 'QG028';
  END IF;
  IF _method <> 'bank_transfer' AND _profile_id IS NOT NULL THEN
    RAISE EXCEPTION 'Un format de fichier bancaire ne s''utilise qu''avec un compte bancaire' USING ERRCODE = 'QG028';
  END IF;
  IF upper(btrim(_bank.currency)) IS DISTINCT FROM upper(btrim(_run.payroll_currency_code)) THEN
    RAISE EXCEPTION 'Devise du compte (%) différente de celle de la paie (%)', _bank.currency, _run.payroll_currency_code USING ERRCODE = 'QG028';
  END IF;
  IF _method = 'bank_transfer' AND NOT EXISTS (SELECT 1 FROM public.payroll_bank_file_profiles p WHERE p.id = _profile_id AND p.tenant_id = _tenant AND p.active) THEN
    RAISE EXCEPTION 'Format de fichier bancaire introuvable ou inactif' USING ERRCODE = 'QG028';
  END IF;
  IF _payment_date IS NULL THEN RAISE EXCEPTION 'Date de paiement obligatoire' USING ERRCODE = 'QG028'; END IF;
  SELECT string_agg(e.matricule || ' ' || e.first_name || ' ' || e.last_name, ', ' ORDER BY e.matricule) INTO _missing
    FROM public.payroll_lines l JOIN public.employees e ON e.id = l.employee_id
   WHERE l.run_id = _run_id AND l.net > 0 AND e.payment_method = _method
     AND _method IN ('bank_transfer', 'mobile_money')
     AND NULLIF(btrim(CASE WHEN _method = 'mobile_money' THEN e.phone ELSE e.bank_account END), '') IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.payroll_payment_lines p WHERE p.run_id = _run_id AND p.employee_id = l.employee_id
       AND p.status IN ('pending', 'paid'));
  IF _missing IS NOT NULL THEN
    IF _method = 'mobile_money' THEN
      RAISE EXCEPTION 'Numéro de téléphone mobile money manquant pour : %', _missing USING ERRCODE = 'QG028';
    END IF;
    RAISE EXCEPTION 'Coordonnées bancaires manquantes pour : %', _missing USING ERRCODE = 'QG028';
  END IF;
  INSERT INTO public.payroll_payment_batches (tenant_id, batch_number, run_id, bank_account_id, profile_id, payment_date, currency,
    reference, created_by, payment_method)
  VALUES (_tenant, CASE _method WHEN 'bank_transfer' THEN 'VIR-' WHEN 'cheque' THEN 'CHQ-' WHEN 'cash' THEN 'ESP-' ELSE 'MOB-' END || _run.period || '-' || lpad(((SELECT count(*) FROM public.payroll_payment_batches b
      WHERE b.tenant_id = _tenant AND b.run_id = _run_id) + 1)::text, 2, '0') || '-' || substr(_run_id::text, 1, 4),
    _run_id, _bank_account_id, _profile_id, _payment_date, upper(btrim(_bank.currency)), NULLIF(btrim(_reference), ''), auth.uid(), _method)
  RETURNING id INTO _id;
  INSERT INTO public.payroll_payment_lines (tenant_id, batch_id, run_id, employee_id, line_number, amount, beneficiary_name, bank_account_snapshot)
  SELECT _tenant, _id, _run_id, x.employee_id, row_number() OVER (ORDER BY x.matricule), x.net, x.name, x.rib
    FROM (SELECT l.employee_id, e.matricule, sum(l.net) net, e.last_name || ' ' || e.first_name name,
                 CASE _method WHEN 'bank_transfer' THEN btrim(e.bank_account) WHEN 'mobile_money' THEN btrim(e.phone)
                   WHEN 'cheque' THEN 'Chèque' ELSE 'Espèces' END rib
            FROM public.payroll_lines l JOIN public.employees e ON e.id = l.employee_id
           WHERE l.run_id = _run_id AND e.payment_method = _method
             AND NOT EXISTS (SELECT 1 FROM public.payroll_payment_lines p WHERE p.run_id = _run_id AND p.employee_id = l.employee_id
               AND p.status IN ('pending', 'paid'))
           GROUP BY l.employee_id, e.matricule, e.last_name, e.first_name, e.bank_account, e.phone) x
   WHERE x.net > 0;
  GET DIAGNOSTICS _n = ROW_COUNT;
  IF _n = 0 THEN RAISE EXCEPTION 'Aucun net restant à payer pour ce cycle par ce mode de règlement' USING ERRCODE = 'QG028'; END IF;
  UPDATE public.payroll_payment_batches SET line_count = _n,
         total_amount = (SELECT sum(amount) FROM public.payroll_payment_lines WHERE batch_id = _id) WHERE id = _id;
  RETURN _id;
END $function$;

-- Fichier bancaire : virements seulement.
CREATE OR REPLACE FUNCTION qerp_module_internal.generate_payroll_payment_file(_batch_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _b public.payroll_payment_batches%ROWTYPE;
  _p public.payroll_bank_file_profiles%ROWTYPE;
  _company text;
  _company_account text;
  _period text;
  _sep text;
  _lines text[] := '{}';
  _l record;
  _c jsonb;
  _cells text[];
  _v text;
  _content text;
  _name text;
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'payroll_payment') THEN
    RAISE EXCEPTION 'Permission refusée : hr.payroll_payment' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _b FROM public.payroll_payment_batches WHERE id = _batch_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot introuvable dans la société courante' USING ERRCODE = '42501'; END IF;
  IF _b.file_content IS NOT NULL THEN
    RETURN jsonb_build_object('file_name', _b.file_name, 'encoding', _b.file_encoding, 'content', _b.file_content, 'sha256', _b.file_sha256);
  END IF;
  IF _b.payment_method <> 'bank_transfer' THEN
    RAISE EXCEPTION 'Seul un lot de virement produit un fichier bancaire' USING ERRCODE = 'QG028';
  END IF;
  IF _b.status <> 'approved' THEN RAISE EXCEPTION 'Le fichier se génère sur un lot approuvé' USING ERRCODE = 'QG028'; END IF;
  SELECT * INTO _p FROM public.payroll_bank_file_profiles WHERE id = _b.profile_id;
  SELECT COALESCE(t.legal_name, t.name) INTO _company FROM public.tenants t WHERE t.id = _tenant;
  SELECT a.account_number INTO _company_account FROM public.bank_accounts a WHERE a.id = _b.bank_account_id;
  SELECT r.period INTO _period FROM public.payroll_runs r WHERE r.id = _b.run_id;
  _sep := CASE _p.separator WHEN 'TAB' THEN E'\t' ELSE _p.separator END;
  IF _p.header_row THEN
    SELECT array_agg(public.payroll_file_value(c ->> 'header', _sep) ORDER BY o) INTO _cells
      FROM jsonb_array_elements(_p.columns) WITH ORDINALITY AS t(c, o);
    _lines := _lines || array_to_string(_cells, _sep);
  END IF;
  FOR _l IN SELECT pl.*, e.matricule FROM public.payroll_payment_lines pl JOIN public.employees e ON e.id = pl.employee_id
     WHERE pl.batch_id = _batch_id AND pl.status = 'pending' ORDER BY pl.line_number LOOP
    _cells := '{}';
    FOR _c IN SELECT c FROM jsonb_array_elements(_p.columns) WITH ORDINALITY AS t(c, o) ORDER BY o LOOP
      _v := CASE WHEN _c ? 'value' THEN _c ->> 'value' ELSE CASE _c ->> 'field'
        WHEN 'line_number' THEN _l.line_number::text
        WHEN 'matricule' THEN _l.matricule
        WHEN 'employee_name' THEN _l.beneficiary_name
        WHEN 'bank_account' THEN _l.bank_account_snapshot
        WHEN 'amount' THEN replace(to_char(round(_l.amount, _p.amount_decimals),
            'FM9999999999990' || CASE WHEN _p.amount_decimals > 0 THEN '.' || repeat('0', _p.amount_decimals) ELSE '' END), '.', _p.decimal_separator)
        WHEN 'currency' THEN _b.currency
        WHEN 'payment_date' THEN to_char(_b.payment_date, CASE _p.date_format WHEN 'YYYY-MM-DD' THEN 'YYYY-MM-DD'
            WHEN 'DDMMYYYY' THEN 'DDMMYYYY' WHEN 'YYYYMMDD' THEN 'YYYYMMDD' ELSE 'DD/MM/YYYY' END)
        WHEN 'reference' THEN COALESCE(_b.reference, _b.batch_number)
        WHEN 'label' THEN 'Salaire ' || _period
        WHEN 'company_name' THEN _company
        WHEN 'company_account' THEN _company_account
        WHEN 'period' THEN _period
      END END;
      _cells := _cells || public.payroll_file_value(_v, _sep);
    END LOOP;
    _lines := _lines || array_to_string(_cells, _sep);
  END LOOP;
  _content := array_to_string(_lines, E'\r\n') || E'\r\n';
  _name := _b.batch_number || '.' || CASE WHEN _p.separator = 'TAB' THEN 'txt' ELSE 'csv' END;
  UPDATE public.payroll_payment_batches SET status = 'sent', sent_by = auth.uid(), sent_at = now(), file_name = _name,
         file_encoding = _p.encoding, file_content = _content, file_sha256 = encode(sha256(convert_to(_content, 'UTF8')), 'hex')
   WHERE id = _batch_id;
  RETURN jsonb_build_object('file_name', _name, 'encoding', _p.encoding, 'content', _content,
    'sha256', encode(sha256(convert_to(_content, 'UTF8')), 'hex'));
END $function$;

-- Règlements : saisis dès l'approbation pour les modes sans fichier.
CREATE OR REPLACE FUNCTION qerp_module_internal.record_payroll_payment_results(_batch_id uuid, _results jsonb, _result_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _b public.payroll_payment_batches%ROWTYPE;
  _r jsonb;
  _line public.payroll_payment_lines%ROWTYPE;
  _paid numeric := 0;
  _paid_count integer := 0;
  _rejected integer := 0;
  _ids uuid[] := '{}';
  _entry uuid;
  _txn uuid;
  _bank_gl uuid;
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'payroll_payment') THEN
    RAISE EXCEPTION 'Permission refusée : hr.payroll_payment' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _b FROM public.payroll_payment_batches WHERE id = _batch_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot introuvable dans la société courante' USING ERRCODE = '42501'; END IF;
  -- Virement : après l'émission du fichier ; chèque, espèces, mobile money : dès l'approbation (pas de fichier).
  IF NOT (_b.status = 'sent' OR (_b.status = 'approved' AND _b.payment_method <> 'bank_transfer')) THEN
    RAISE EXCEPTION '%', CASE WHEN _b.payment_method = 'bank_transfer' THEN 'Les retours se saisissent sur un lot émis à la banque'
      ELSE 'Les règlements se saisissent sur un lot approuvé' END USING ERRCODE = 'QG028';
  END IF;
  IF _result_date IS NULL OR jsonb_typeof(_results) <> 'array' OR jsonb_array_length(_results) = 0 THEN
    RAISE EXCEPTION 'Date et liste des retours obligatoires' USING ERRCODE = 'QG028';
  END IF;
  FOR _r IN SELECT value FROM jsonb_array_elements(_results) LOOP
    SELECT * INTO _line FROM public.payroll_payment_lines
     WHERE batch_id = _batch_id AND (id = NULLIF(_r ->> 'line_id', '')::uuid
        OR employee_id = (SELECT e.id FROM public.employees e WHERE e.tenant_id = _tenant AND e.matricule = _r ->> 'matricule'))
     FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ligne de retour inconnue dans le lot : %', COALESCE(_r ->> 'matricule', _r ->> 'line_id') USING ERRCODE = 'QG028'; END IF;
    IF _line.status <> 'pending' THEN
      RAISE EXCEPTION 'Ligne % déjà décidée (%)', _line.line_number, _line.status USING ERRCODE = 'QG028';
    END IF;
    IF _r ->> 'status' = 'paid' THEN
      _paid := _paid + _line.amount; _paid_count := _paid_count + 1; _ids := _ids || _line.id;
    ELSIF _r ->> 'status' = 'rejected' THEN
      IF length(btrim(COALESCE(_r ->> 'reason', ''))) < 3 THEN
        RAISE EXCEPTION 'Motif de rejet obligatoire (ligne %)', _line.line_number USING ERRCODE = 'QG028';
      END IF;
      UPDATE public.payroll_payment_lines SET status = 'rejected', result_date = _result_date, rejection_reason = btrim(_r ->> 'reason'),
             decided_by = auth.uid(), decided_at = now() WHERE id = _line.id;
      _rejected := _rejected + 1;
    ELSE
      RAISE EXCEPTION 'Statut de retour inconnu (payé ou rejeté attendu)' USING ERRCODE = 'QG028';
    END IF;
  END LOOP;
  IF _paid > 0 THEN
    PERFORM public.assert_fiscal_period_open(_tenant, _result_date, 'TREASURY');
    _bank_gl := public.treasury_gl_account(_tenant, _b.bank_account_id, NULL);
    _entry := public.post_two_line_entry(_tenant, _result_date, 'payroll_payment', CASE _b.payment_method WHEN 'bank_transfer' THEN 'Virement des salaires ' WHEN 'cheque' THEN 'Chèques de salaires ' WHEN 'cash' THEN 'Salaires payés en espèces ' ELSE 'Salaires payés par mobile money ' END || _b.batch_number,
      public.require_posting_account(_tenant, 'PAYROLL_NET_PAYABLE'), _bank_gl, _paid);
    _txn := public.record_treasury_line(_tenant, _b.bank_account_id, _result_date, -_paid, 'payroll',
      CASE _b.payment_method WHEN 'bank_transfer' THEN 'Virement des salaires ' WHEN 'cheque' THEN 'Chèques de salaires ' WHEN 'cash' THEN 'Salaires payés en espèces ' ELSE 'Salaires payés par mobile money ' END || _b.batch_number || ' (' || _paid_count || ' salarié(s))', _b.batch_number, _entry, NULL,
      public.require_posting_account(_tenant, 'PAYROLL_NET_PAYABLE'));
    UPDATE public.payroll_payment_lines SET status = 'paid', result_date = _result_date, journal_entry_id = _entry,
           bank_transaction_id = _txn, decided_by = auth.uid(), decided_at = now() WHERE id = ANY(_ids);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.payroll_payment_lines WHERE batch_id = _batch_id AND status = 'pending') THEN
    UPDATE public.payroll_payment_batches SET status = 'closed' WHERE id = _batch_id;
  END IF;
  RETURN jsonb_build_object('paid_count', _paid_count, 'paid_amount', _paid, 'rejected_count', _rejected, 'journal_entry_id', _entry);
END $function$;

-- Lecture : lots sans format (chèques, espèces, mobile money).
CREATE OR REPLACE FUNCTION qerp_module_internal.list_payroll_payment_batches(_run_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _sensitive boolean := public.has_hr_perm(auth.uid(), 'view_sensitive') OR public.has_hr_perm(auth.uid(), 'payroll_payment');
BEGIN
  IF _tenant IS NULL OR NOT (public.has_hr_perm(auth.uid(), 'payroll_payment') OR public.has_hr_perm(auth.uid(), 'payroll_payment_approve')
      OR public.has_hr_perm(auth.uid(), 'view_payroll')) THEN
    RAISE EXCEPTION 'Permission refusée : hr.payroll_payment' USING ERRCODE = '42501';
  END IF;
  RETURN COALESCE((SELECT jsonb_agg(to_jsonb(b) - 'tenant_id' - 'file_content' || jsonb_build_object(
      'period', r.period, 'bank_account_name', a.name, 'profile_label', p.label,
      'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', l.id, 'line_number', l.line_number, 'employee_id', l.employee_id,
          'matricule', e.matricule, 'beneficiary_name', l.beneficiary_name, 'amount', l.amount, 'status', l.status,
          'bank_account', CASE WHEN _sensitive OR b.payment_method IN ('cheque', 'cash') THEN l.bank_account_snapshot ELSE '•••• ' || right(l.bank_account_snapshot, 4) END,
          'rejection_reason', l.rejection_reason, 'result_date', l.result_date) ORDER BY l.line_number)
        FROM public.payroll_payment_lines l JOIN public.employees e ON e.id = l.employee_id WHERE l.batch_id = b.id), '[]'::jsonb))
      ORDER BY b.created_at DESC)
    FROM public.payroll_payment_batches b
    JOIN public.payroll_runs r ON r.id = b.run_id
    JOIN public.bank_accounts a ON a.id = b.bank_account_id
    LEFT JOIN public.payroll_bank_file_profiles p ON p.id = b.profile_id
   WHERE b.tenant_id = _tenant AND (_run_id IS NULL OR b.run_id = _run_id)), '[]'::jsonb);
END $function$;

-- Liste des salariés : le mode de règlement s'ajoute en dernière colonne (type de retour modifié : DROP puis CREATE,
-- mêmes droits qu'avant : la fonction interne n'est exécutable par aucun rôle applicatif).
DROP FUNCTION public.list_hr_employees();
DROP FUNCTION qerp_module_internal.list_hr_employees();
CREATE OR REPLACE FUNCTION qerp_module_internal.list_hr_employees()
 RETURNS TABLE(id uuid, tenant_id uuid, matricule text, first_name text, last_name text, email text, phone text, job_title text, department text, contract_type text, hire_date date, end_date date, base_salary numeric, currency text, bank_account text, status text, created_at timestamp with time zone, updated_at timestamp with time zone, payroll_category text, tax_dependents integer, payment_method text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _sensitive boolean := public.has_hr_perm(auth.uid(), 'view_sensitive');
BEGIN
  IF _tenant IS NULL OR NOT public.has_hr_perm(auth.uid(), 'view_employees') THEN
    RAISE EXCEPTION 'Permission refusee : hr.view_employees' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT e.id, e.tenant_id, e.matricule, e.first_name, e.last_name, e.email, e.phone,
           COALESCE(s.state->>'job_title', e.job_title), COALESCE(s.state->>'department', e.department),
           COALESCE(s.state->>'contract_type', e.contract_type),
           COALESCE(NULLIF(s.state->>'hire_date', '')::date, e.hire_date),
           NULLIF(s.state->>'end_date', '')::date,
           CASE WHEN _sensitive THEN NULLIF(s.state->>'base_salary', '')::numeric ELSE NULL END,
           COALESCE(s.state->>'currency', e.currency),
           CASE WHEN _sensitive THEN e.bank_account ELSE NULL END,
           COALESCE(s.state->>'status', e.status), e.created_at, e.updated_at,
           NULLIF(s.state->>'payroll_category', ''),
           CASE WHEN _sensitive THEN COALESCE(NULLIF(s.state->>'tax_dependents', '')::integer, 0) ELSE NULL END,
           e.payment_method
      FROM public.employees e
      CROSS JOIN LATERAL (SELECT public.hr_employee_state_at(e.id, CURRENT_DATE) AS state) s
     WHERE e.tenant_id = _tenant ORDER BY e.matricule, e.id;
END
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.list_hr_employees() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.list_hr_employees()
 RETURNS TABLE(id uuid, tenant_id uuid, matricule text, first_name text, last_name text, email text, phone text, job_title text, department text, contract_type text, hire_date date, end_date date, base_salary numeric, currency text, bank_account text, status text, created_at timestamp with time zone, updated_at timestamp with time zone, payroll_category text, tax_dependents integer, payment_method text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('HR'); RETURN QUERY SELECT * FROM qerp_module_internal.list_hr_employees(); END;$function$;
REVOKE ALL ON FUNCTION public.list_hr_employees() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_hr_employees() TO authenticated;
