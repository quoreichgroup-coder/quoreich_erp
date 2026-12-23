-- V456 — Grand livre et paie (audit 60, décisions D1, D3, D4 ; constats 1, 3, 4, 9, 10).
--
--   1. D1 : un cycle dont un salaire est payé, ou dont un lot de paiement est en cours, ne se contrepasse
--      plus (l'écriture inverse laissait le net payé au débit du 422 et un second paiement possible). Un lot
--      d'un cycle qui n'est plus comptabilisé ne se paie pas.
--   2. Constats 9 et 10 : la contre-passation d'un cycle est rattachée au cycle dans le grand livre (elle ne
--      se contrepasse plus seule), sa date ne précède pas l'écriture du cycle, et la période Paie doit être
--      ouverte à cette date.
--   3. D3 : concordance paie / grand livre (net à payer, avances, organismes sociaux, impôt).
--   4. D4 : étape « Paie » du cockpit de clôture, niveau réglé par la société (information, avertissement,
--      blocage ; avertissement par défaut).

-- ─── 1. Paramètres comptables de la paie ───
-- Table à part de hr_payroll_settings : un changement de niveau de contrôle ne doit pas toucher la
-- confirmation des règles de paie.
CREATE TABLE public.payroll_ledger_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  close_control text NOT NULL DEFAULT 'warning' CHECK (close_control IN ('off', 'info', 'warning', 'block')),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.payroll_ledger_settings IS 'Paie et grand livre : niveau du contrôle de clôture (V456)';
ALTER TABLE public.payroll_ledger_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.payroll_ledger_settings FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Écriture paramètres de paie" ON public.payroll_ledger_settings FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'hr.payroll_settings'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'hr.payroll_settings'));
CREATE POLICY company_module_read ON public.payroll_ledger_settings AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_insert ON public.payroll_ledger_settings AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_update ON public.payroll_ledger_settings AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('HR'))) WITH CHECK ((SELECT public.company_module_active('HR')));
CREATE POLICY company_module_delete ON public.payroll_ledger_settings AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('HR')));
REVOKE ALL ON public.payroll_ledger_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.payroll_ledger_settings TO authenticated;

CREATE FUNCTION public.stamp_payroll_ledger_settings() RETURNS trigger
 LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  NEW.updated_at := now();
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.stamp_payroll_ledger_settings() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_stamp_payroll_ledger_settings BEFORE INSERT OR UPDATE ON public.payroll_ledger_settings
  FOR EACH ROW EXECUTE FUNCTION public.stamp_payroll_ledger_settings();

-- Niveau pour une société : réservé au code de la base (aucun droit accordé aux utilisateurs).
CREATE FUNCTION qerp_module_internal.payroll_close_control_of(_tenant uuid) RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT s.close_control FROM public.payroll_ledger_settings s WHERE s.tenant_id = _tenant), 'warning')
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.payroll_close_control_of(uuid) FROM PUBLIC;

CREATE FUNCTION public.payroll_close_control() RETURNS text
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
/* company_module_guard : rend NULL quand le module Ressources humaines est inactif */
  SELECT CASE WHEN public.company_module_active('HR')
              THEN qerp_module_internal.payroll_close_control_of(public.get_user_tenant_id(auth.uid())) END
$function$;
REVOKE ALL ON FUNCTION public.payroll_close_control() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_close_control() TO authenticated;

-- ─── 2. Écriture → pièce : la contre-passation d'un cycle ou d'une avance appartient à sa pièce ───
CREATE OR REPLACE FUNCTION qerp_module_internal.journal_entry_document(_entry uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _ref record; _found boolean;
BEGIN
  FOR _ref IN SELECT * FROM (VALUES
      ('ar_invoices', 'journal_entry_id', 'une facture client (Comptes clients : émettre un avoir)'),
      ('ar_credit_notes', 'journal_entry_id', 'un avoir client (Comptes clients)'),
      ('ar_customer_advances', 'journal_entry_id', 'un acompte client (Comptes clients)'),
      ('ar_customer_refunds', 'journal_entry_id', 'un remboursement client (Comptes clients)'),
      ('ap_invoices', 'journal_entry_id', 'une facture fournisseur (Comptes fournisseurs : établir un avoir)'),
      ('ap_credit_notes', 'journal_entry_id', 'un avoir fournisseur (Comptes fournisseurs)'),
      ('ap_supplier_advances', 'journal_entry_id', 'une avance fournisseur (Comptes fournisseurs)'),
      ('payments', 'journal_entry_id', 'un règlement (annuler le règlement dans son module)'),
      ('stock_movements', 'journal_entry_id', 'un mouvement de stock (Stocks)'),
      ('grni_ledger', 'journal_entry_id', 'une réception non facturée (Approvisionnement)'),
      ('import_file_transfers', 'journal_entry_id', 'un transfert de dossier d''import (Approvisionnement)'),
      ('import_files', 'allocation_entry_id', 'une répartition de frais d''approche (Approvisionnement : dossier d''import)'),
      ('payroll_runs', 'journal_entry_id', 'un cycle de paie (Ressources humaines : contrepasser le cycle)'),
      ('payroll_runs', 'reversal_entry_id', 'la contre-passation d''un cycle de paie (Ressources humaines : créer un nouveau cycle ou une régularisation)'),
      ('payroll_payment_lines', 'journal_entry_id', 'un paiement de paie (Ressources humaines)'),
      ('payroll_salary_advances', 'journal_entry_id', 'une avance sur salaire (Ressources humaines)'),
      ('payroll_salary_advances', 'reversal_entry_id', 'l''annulation d''une avance sur salaire (Ressources humaines)'),
      ('depreciation_runs', 'journal_entry_id', 'un calcul d''amortissements (Immobilisations)'),
      ('depreciation_entries', 'journal_entry_id', 'un amortissement (Immobilisations)'),
      ('asset_disposals', 'journal_entry_id', 'une cession d''immobilisation (Immobilisations)'),
      ('assets', 'source_reclass_entry_id', 'le reclassement d''une acquisition d''immobilisation (Immobilisations : annuler l''acquisition)'),
      ('asset_disposal_cancellations', 'journal_entry_id', 'une cession d''immobilisation annulée (Immobilisations)'),
      ('asset_disposal_cancellations', 'reversal_entry_id', 'l''annulation d''une cession d''immobilisation (Immobilisations)'),
      ('expense_reports', 'journal_entry_id', 'une note de frais (Notes de frais)'),
      ('expense_reports', 'payment_journal_entry_id', 'le paiement d''une note de frais (Notes de frais)'),
      ('expense_advances', 'journal_entry_id', 'une avance de frais (Notes de frais)'),
      ('expense_advance_movements', 'journal_entry_id', 'une avance de frais (Notes de frais)'),
      ('project_costs', 'journal_entry_id', 'un coût de projet (Projets)')
    ) AS v(tbl, col, label)
  LOOP
    -- Une table absente (module non installé sur cette base) est ignorée, jamais une erreur.
    CONTINUE WHEN to_regclass('public.' || _ref.tbl) IS NULL;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I = $1)', _ref.tbl, _ref.col) INTO _found USING _entry;
    IF _found THEN RETURN _ref.label; END IF;
  END LOOP;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.journal_entry_document(uuid) FROM PUBLIC;

-- ─── 3. Contre-passation d'un cycle : jamais après un paiement, jamais avant l'écriture du cycle ───
CREATE OR REPLACE FUNCTION qerp_module_internal.reverse_payroll_run(_run_id uuid, _reason text, _reverse_date date DEFAULT CURRENT_DATE)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.payroll_runs%ROWTYPE;
  _entry uuid;
  _entry_date date;
  _reversal uuid;
  _n bigint;
  _txt text;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'hr.reverse_payroll') THEN
    RAISE EXCEPTION 'Permission refusée : hr.reverse_payroll' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(COALESCE(_reason, ''))) < 3 OR _reverse_date IS NULL THEN
    RAISE EXCEPTION 'Motif et date de contrepassation obligatoires' USING ERRCODE = 'QG028';
  END IF;
  SELECT * INTO _run FROM public.payroll_runs WHERE id = _run_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cycle introuvable dans la société courante' USING ERRCODE = '42501'; END IF;
  IF _run.status <> 'posted' THEN RAISE EXCEPTION 'Seul un cycle comptabilisé se contrepasse' USING ERRCODE = 'QG028'; END IF;
  IF EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.tenant_id = _tenant AND r.period = _run.period
      AND r.run_kind = 'regularization' AND r.status = 'posted' AND r.created_at > _run.created_at) THEN
    RAISE EXCEPTION 'Une régularisation comptabilisée postérieure existe : contrepasser d''abord la plus récente' USING ERRCODE = 'QG028';
  END IF;

  -- V456 (D1) : un salaire payé a soldé le net à payer du salarié. Contrepasser le cycle remettrait ce net
  -- au débit du 422 sans annuler la sortie de banque, et un nouveau cycle le paierait une seconde fois.
  SELECT count(*), string_agg(DISTINCT b.batch_number, ', ') INTO _n, _txt
    FROM public.payroll_payment_lines l JOIN public.payroll_payment_batches b ON b.id = l.batch_id
   WHERE l.tenant_id = _tenant AND l.run_id = _run_id AND l.status = 'paid';
  IF _n > 0 THEN
    RAISE EXCEPTION 'Contre-passation refusée : % salaire payé sur ce cycle (lot %). Annulez d''abord le paiement, ou corrigez par une régularisation.', _n, _txt
      USING ERRCODE = 'QG028';
  END IF;
  SELECT count(*), string_agg(b.batch_number, ', ') INTO _n, _txt
    FROM public.payroll_payment_batches b
   WHERE b.tenant_id = _tenant AND b.run_id = _run_id AND b.status IN ('draft', 'approved', 'sent');
  IF _n > 0 THEN
    RAISE EXCEPTION 'Contre-passation refusée : lot de paiement en cours sur ce cycle (%). Annulez le lot, ou saisissez d''abord les retours de la banque.', _txt
      USING ERRCODE = 'QG028';
  END IF;

  _entry := COALESCE(_run.journal_entry_id, (SELECT j.id FROM public.journal_entries j WHERE j.tenant_id = _tenant
    AND j.entry_number = 'JE-PAY-' || _run.period || '-' || substr(_run.id::text, 1, 8)));
  IF _entry IS NULL THEN RAISE EXCEPTION 'Écriture du cycle introuvable' USING ERRCODE = 'QG028'; END IF;
  -- V456 (constat 10) : l'écriture inverse ne peut pas précéder l'écriture qu'elle annule, et la période
  -- Paie doit être ouverte à sa date (comme pour comptabiliser le cycle).
  SELECT j.entry_date INTO _entry_date FROM public.journal_entries j WHERE j.id = _entry;
  IF _reverse_date < _entry_date THEN
    RAISE EXCEPTION 'La date de contre-passation (%) précède la date de l''écriture du cycle (%)', to_char(_reverse_date, 'DD/MM/YYYY'), to_char(_entry_date, 'DD/MM/YYYY')
      USING ERRCODE = 'QG028';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _reverse_date, 'PAYROLL');
  _reversal := qerp_module_internal.reverse_journal_entry(_entry, _reverse_date, 'Contrepassation paie ' || _run.period || ' : ' || btrim(_reason));
  UPDATE public.payroll_runs SET status = 'reversed', reversed_at = now(), reversed_by = auth.uid(),
         reversal_reason = btrim(_reason), reversal_entry_id = _reversal
   WHERE id = _run_id;
  RETURN _reversal;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.reverse_payroll_run(uuid, text, date) FROM PUBLIC;

-- Un salaire ne se marque « payé » que si son cycle est encore comptabilisé (quel que soit le chemin).
CREATE FUNCTION public.guard_payroll_payment_line_run() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _status text; _period text;
BEGIN
  IF NEW.status <> 'paid' OR (TG_OP = 'UPDATE' AND OLD.status = 'paid') THEN RETURN NEW; END IF;
  SELECT r.status, r.period INTO _status, _period FROM public.payroll_runs r WHERE r.id = NEW.run_id;
  IF _status IS DISTINCT FROM 'posted' THEN
    RAISE EXCEPTION 'Paiement refusé : le cycle de paie % n''est plus comptabilisé. Annulez ce lot de paiement.', COALESCE(_period, '')
      USING ERRCODE = 'QG028';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_payroll_payment_line_run() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_payroll_payment_line_run BEFORE INSERT OR UPDATE OF status ON public.payroll_payment_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_payment_line_run();

-- ─── 4. Concordance paie / grand livre ───
-- Le côté « paie » vient des pièces (cycles, paiements, avances), jamais des lignes d'écriture : comparer le
-- grand livre à lui-même donnerait toujours zéro. Totaux seulement, aucun montant par salarié.
CREATE FUNCTION public.payroll_ledger_reconciliation(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
/* company_module_guard : lecture filtrée par company_module_active('HR') ci-dessous ; module inactif = aucune ligne */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _tol numeric; _off text[];
  _acc uuid[]; _doc numeric; _led numeric; _other numeric; _n bigint; _pend numeric; _nolink bigint;
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('HR') THEN RETURN; END IF;
  -- Totaux de paie réservés à qui voit la paie ou contrôle le grand livre : dans une société à un salarié,
  -- un total est un salaire.
  IF NOT (COALESCE(public.has_permission(auth.uid(), 'hr.view_payroll'), false)
       OR COALESCE(public.has_permission(auth.uid(), 'accounting.controls'), false)) THEN RETURN; END IF;
  SELECT s.subledger_tolerance, s.disabled_checks INTO _tol, _off FROM public.gl_control_setting() s;
  _tol := COALESCE(_tol, 0); _off := COALESCE(_off, '{}');
  _as_of := COALESCE(_as_of, current_date);

  -- 4.1 Net à payer : cycles comptabilisés, moins cycles contrepassés, moins salaires payés.
  IF NOT ('RECON_PAY_NET' = ANY (_off)) THEN
    SELECT COALESCE(array_agg(a), '{}') INTO _acc FROM public.posting_role_accounts('PAYROLL_NET_PAYABLE') a;
    SELECT COALESCE(SUM(x.amount), 0) INTO _doc FROM (
      SELECT (SELECT COALESCE(SUM(pl.net), 0) FROM public.payroll_lines pl WHERE pl.run_id = r.id) AS amount
        FROM public.payroll_runs r JOIN public.journal_entries je ON je.id = r.journal_entry_id
       WHERE r.tenant_id = _tenant AND je.entry_date <= _as_of
      UNION ALL
      SELECT -(SELECT COALESCE(SUM(pl.net), 0) FROM public.payroll_lines pl WHERE pl.run_id = r.id)
        FROM public.payroll_runs r JOIN public.journal_entries je ON je.id = r.reversal_entry_id
       WHERE r.tenant_id = _tenant AND je.entry_date <= _as_of
      UNION ALL
      SELECT -l.amount FROM public.payroll_payment_lines l
       WHERE l.tenant_id = _tenant AND l.status = 'paid' AND l.result_date <= _as_of
    ) x;
    -- Grand livre : lignes du compte portées par les écritures de paie et leurs contre-passations.
    -- Passage différé au grand livre (V162) : une écriture « pending » n'y est pas encore, une écriture
    -- « consolidated » y est par son écriture de regroupement, qui n'est donc pas recomptée ici.
    SELECT COALESCE(SUM(jl.credit - jl.debit) FILTER (WHERE p.is_payroll AND je.status <> 'pending'), 0),
           COALESCE(SUM(jl.credit - jl.debit) FILTER (WHERE NOT p.is_payroll AND je.status <> 'pending'), 0),
           count(*) FILTER (WHERE NOT p.is_payroll AND je.status <> 'pending'),
           COALESCE(SUM(jl.credit - jl.debit) FILTER (WHERE p.is_payroll AND je.status = 'pending'), 0)
      INTO _led, _other, _n, _pend
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
      CROSS JOIN LATERAL (SELECT je.source IN ('payroll', 'payroll_payment')
                              OR EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.reversal_entry_id = je.id) AS is_payroll) p
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed', 'consolidated', 'pending') AND je.entry_date <= _as_of
       AND NOT EXISTS (SELECT 1 FROM public.gl_transfer_links k WHERE k.consolidated_entry_id = je.id)
       AND jl.account_id = ANY (_acc);
    SELECT count(*) INTO _nolink FROM public.payroll_runs r
     WHERE r.tenant_id = _tenant AND r.status IN ('posted', 'reversed') AND r.journal_entry_id IS NULL;
    RETURN QUERY SELECT 'PAY_NET'::text, 'Paie : net à payer aux salariés / compte de rémunérations dues'::text,
      round(_doc, 2), round(_led, 2), round(_doc - _led, 2),
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'pass'
           WHEN _pend <> 0 AND abs(round(_doc - _led - _pend, 2)) <= _tol THEN 'pending' ELSE 'warning' END,
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'Cycles, paiements et grand livre concordent.'
           WHEN _pend <> 0 AND abs(round(_doc - _led - _pend, 2)) <= _tol THEN 'Cycles et paiements concordent avec leurs écritures.'
           ELSE 'Écart entre les cycles et paiements de paie et leurs écritures. Causes possibles : cycle comptabilisé avant la ventilation par salarié, écriture de paie modifiée, paiement marqué sans écriture.' END
        || CASE WHEN _pend <> 0 THEN format(' Dont %s en attente de passage au grand livre.', round(_pend, 2)) ELSE '' END
        || CASE WHEN _nolink > 0 THEN format(' %s cycle(s) comptabilisé(s) sans écriture liée ne sont pas comptés.', _nolink) ELSE '' END
        || CASE WHEN _other <> 0 OR _n > 0 THEN format(' Le compte porte aussi %s ligne(s) hors paie pour %s (notes de frais, écritures manuelles) : solde total du compte %s.', _n, round(_other, 2), round(_led + _other, 2)) ELSE '' END;
  END IF;

  -- 4.2 Avances sur salaire : information (le compte peut être partagé avec les avances de frais).
  IF NOT ('RECON_PAY_ADVANCES' = ANY (_off)) THEN
    SELECT COALESCE(array_agg(a), '{}') INTO _acc FROM public.posting_role_accounts('PAYROLL_ADVANCE_RECEIVABLE') a;
    -- Reste à récupérer : avance versée, moins les retenues approuvées des cycles comptabilisés à cette date.
    SELECT COALESCE(SUM(a.amount - COALESCE((
             SELECT SUM(v.amount) FROM public.payroll_salary_advance_recoveries rc
               JOIN public.payroll_run_variables v ON v.id = rc.variable_id AND v.tenant_id = rc.tenant_id AND v.status = 'approved'
               JOIN public.payroll_runs pr ON pr.id = rc.run_id AND pr.tenant_id = rc.tenant_id
               JOIN public.journal_entries pe ON pe.id = pr.journal_entry_id AND pe.entry_date <= _as_of
              WHERE rc.advance_id = a.id AND rc.tenant_id = _tenant
                AND NOT EXISTS (SELECT 1 FROM public.journal_entries rv WHERE rv.id = pr.reversal_entry_id AND rv.entry_date <= _as_of)), 0)), 0)
      INTO _doc FROM public.payroll_salary_advances a
     WHERE a.tenant_id = _tenant AND a.journal_entry_id IS NOT NULL AND a.paid_at <= _as_of
       AND (a.reversed_at IS NULL OR a.reversed_at > _as_of);
    SELECT COALESCE(SUM(jl.debit - jl.credit), 0) INTO _led
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc);
    RETURN QUERY SELECT 'PAY_ADVANCES'::text, 'Paie : avances sur salaire restant à récupérer / compte d''avances au personnel'::text,
      round(_doc, 2), round(_led, 2), round(_doc - _led, 2),
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'pass' ELSE 'info' END,
      'Avances versées, moins les retenues des cycles comptabilisés, face au solde du compte. Le compte peut aussi porter les avances de frais.'::text;
  END IF;

  -- 4.3 Organismes sociaux et 4.4 impôt sur salaires : information tant que le règlement des déclarations
  -- n'est pas une pièce (l'écart est ce qui a été réglé ou passé à la main).
  IF NOT ('RECON_PAY_SOCIAL' = ANY (_off)) THEN
    SELECT COALESCE(array_agg(a), '{}') INTO _acc FROM public.posting_role_accounts('PAYROLL_SOCIAL') a;
    SELECT COALESCE(SUM(c.amount), 0) INTO _doc
      FROM public.payroll_component_lines c JOIN public.payroll_runs r ON r.id = c.run_id
      JOIN public.journal_entries je ON je.id = r.journal_entry_id
     WHERE c.tenant_id = _tenant AND c.source_type = 'contribution' AND c.kind IN ('deduction', 'employer_charge')
       AND je.entry_date <= _as_of
       AND NOT EXISTS (SELECT 1 FROM public.journal_entries rv WHERE rv.id = r.reversal_entry_id AND rv.entry_date <= _as_of);
    SELECT COALESCE(SUM(jl.credit - jl.debit), 0) INTO _led
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc);
    RETURN QUERY SELECT 'PAY_SOCIAL'::text, 'Paie : cotisations constatées par les cycles / compte des organismes sociaux'::text,
      round(_doc, 2), round(_led, 2), round(_doc - _led, 2),
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'pass' ELSE 'info' END,
      'Cotisations salariales et patronales des cycles comptabilisés, face au solde du compte. L''écart correspond aux cotisations déjà versées, ou portées sur un compte propre à une cotisation.'::text;
  END IF;
  IF NOT ('RECON_PAY_TAX' = ANY (_off)) THEN
    SELECT COALESCE(array_agg(a), '{}') INTO _acc FROM public.posting_role_accounts('PAYROLL_TAX') a;
    SELECT COALESCE(SUM(pl.taxes), 0) INTO _doc
      FROM public.payroll_lines pl JOIN public.payroll_runs r ON r.id = pl.run_id
      JOIN public.journal_entries je ON je.id = r.journal_entry_id
     WHERE r.tenant_id = _tenant AND je.entry_date <= _as_of
       AND NOT EXISTS (SELECT 1 FROM public.journal_entries rv WHERE rv.id = r.reversal_entry_id AND rv.entry_date <= _as_of);
    SELECT COALESCE(SUM(jl.credit - jl.debit), 0) INTO _led
      FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
     WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of AND jl.account_id = ANY (_acc);
    RETURN QUERY SELECT 'PAY_TAX'::text, 'Paie : impôt sur salaires retenu par les cycles / compte de l''État'::text,
      round(_doc, 2), round(_led, 2), round(_doc - _led, 2),
      CASE WHEN abs(round(_doc - _led, 2)) <= _tol THEN 'pass' ELSE 'info' END,
      'Impôt retenu par les cycles comptabilisés, face au solde du compte. L''écart correspond à l''impôt déjà reversé.'::text;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.payroll_ledger_reconciliation(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_ledger_reconciliation(date) TO authenticated;

CREATE OR REPLACE FUNCTION public.gl_subledger_reconciliation(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $$
  SELECT * FROM public.gl_subledger_reconciliation_ledgers(_as_of)
  UNION ALL
  SELECT 'SALES', 'Ventes : livraisons non facturées (produits à rattacher à la période)',
         v.amount, 0::numeric, v.amount,
         CASE WHEN v.amount = 0 THEN 'pass' ELSE m.mode END,
         CASE WHEN v.amount = 0 THEN 'Toutes les livraisons validées à cette date sont facturées.'
              ELSE format('%s livraison(s) validée(s) sans facture émise à cette date : le coût est sorti du stock, le produit n''est pas au grand livre. Détail dans Ventes → Contrôle.', v.n) END
    FROM (SELECT COALESCE(SUM(x.amount), 0) AS amount, count(*) AS n FROM public.sales_delivered_not_invoiced(_as_of) x) v,
         (SELECT COALESCE((SELECT st.uninvoiced_delivery_control FROM public.sales_settings st
                            WHERE st.tenant_id = public.get_user_tenant_id(auth.uid())), 'info') AS mode) m,
         public.gl_control_setting() s
   WHERE m.mode <> 'off' AND NOT ('RECON_SALES' = ANY (s.disabled_checks))
  UNION ALL
  SELECT f.area, f.label, round(f.subledger, 2), round(f.ledger, 2), round(f.subledger - f.ledger, 2),
         CASE WHEN f.gaps = 0 THEN 'pass' WHEN f.gaps_after_pending = 0 THEN 'pending' ELSE 'warning' END,
         CASE WHEN f.gaps = 0 THEN 'Registre et comptes des catégories concordent, compte par compte.'
              ELSE 'Écart sur ' || f.accounts || '. Causes possibles : fiche créée ou reprise sans écriture de reprise au grand livre, '
                   || 'facture passée au compte d''immobilisation et non encore immobilisée, écriture manuelle sur le compte.' END
           || CASE WHEN f.pending <> 0 THEN format(' Dont %s en attente de transfert au grand livre.', round(f.pending, 2)) ELSE '' END
    FROM (
      SELECT CASE x.kind WHEN 'gross' THEN 'FA_GROSS' ELSE 'FA_DEPR' END AS area,
             CASE x.kind WHEN 'gross' THEN 'Immobilisations : valeur brute du registre / comptes d''immobilisations des catégories'
                         ELSE 'Immobilisations : amortissements cumulés du registre / comptes d''amortissements des catégories' END AS label,
             SUM(x.amount) AS subledger, SUM(x.ledger) AS ledger, SUM(x.pending) AS pending,
             count(*) FILTER (WHERE abs(round(x.amount - x.ledger, 2)) > x.tolerance) AS gaps,
             count(*) FILTER (WHERE abs(round(x.amount - x.ledger - x.pending, 2)) > x.tolerance) AS gaps_after_pending,
             string_agg(format('%s (registre %s, grand livre %s)', x.code, round(x.amount, 2), round(x.ledger, 2)), ' ; ' ORDER BY x.code)
               FILTER (WHERE abs(round(x.amount - x.ledger, 2)) > x.tolerance) AS accounts
        FROM (
          SELECT r.kind, r.code, r.amount, s.subledger_tolerance AS tolerance,
                 CASE r.kind WHEN 'gross' THEN 1 ELSE -1 END * COALESCE((
                   SELECT SUM(l.debit - l.credit) FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id
                    WHERE l.account_id = r.account_id AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of), 0) AS ledger,
                 CASE r.kind WHEN 'gross' THEN 1 ELSE -1 END * COALESCE((
                   SELECT SUM(l.debit - l.credit) FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id
                    WHERE l.account_id = r.account_id AND je.status = 'pending' AND je.entry_date <= _as_of), 0) AS pending
            FROM public.asset_register_accounts(_as_of) r, public.gl_control_setting() s
           WHERE NOT (('RECON_' || CASE r.kind WHEN 'gross' THEN 'FA_GROSS' ELSE 'FA_DEPR' END) = ANY (s.disabled_checks))
        ) x
       GROUP BY x.kind
    ) f
  UNION ALL
  -- V456 : lignes de la paie (aucune quand le module Ressources humaines est inactif).
  SELECT p.area, p.label, p.subledger, p.ledger, p.difference, p.status, p.detail
    FROM public.payroll_ledger_reconciliation(_as_of) p
$$;

-- ─── 5. Clôture : la paie du mois ───
-- Réservée au code de la base : compte ce qui manque à la paie d'une période pour une société.
CREATE FUNCTION qerp_module_internal.payroll_close_issues(_tenant uuid, _period text)
 RETURNS TABLE(code text, issues bigint, detail text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _from date := to_date(_period || '-01', 'YYYY-MM-DD');
  _to date := (to_date(_period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date;
  _n bigint; _m bigint; _amount numeric;
BEGIN
  -- Cycles de la période encore en brouillon ou approuvés : leur charge n'est pas au grand livre.
  SELECT count(*) INTO _n FROM public.payroll_runs r
   WHERE r.tenant_id = _tenant AND r.period = _period AND r.status IN ('draft', 'approved');
  RETURN QUERY SELECT 'UNPOSTED_RUN'::text, _n,
    CASE WHEN _n > 0 THEN format('%s cycle(s) de paie de %s non comptabilisé(s)', _n, _period) END;
  -- Aucun cycle pour la période (un cycle en cours est déjà compté ci-dessus) alors que des salariés actifs étaient en poste.
  SELECT count(*) INTO _n FROM public.employees e
   WHERE e.tenant_id = _tenant AND e.status = 'active' AND e.hire_date <= _to;
  SELECT count(*) INTO _m FROM public.payroll_runs r
   WHERE r.tenant_id = _tenant AND r.period = _period AND r.status IN ('draft', 'approved', 'posted');
  -- Seulement si la société tenait déjà sa paie ici à cette période : un mois antérieur à la première paie
  -- saisie ne manque de rien (les salariés sont comptés tels qu'ils sont aujourd'hui).
  IF NOT EXISTS (SELECT 1 FROM public.payroll_runs r WHERE r.tenant_id = _tenant AND r.period <= _period) THEN _n := 0; END IF;
  RETURN QUERY SELECT 'NO_RUN'::text, CASE WHEN _n > 0 AND _m = 0 THEN 1::bigint ELSE 0::bigint END,
    CASE WHEN _n > 0 AND _m = 0 THEN format('aucun cycle de paie pour %s alors que %s salarié(s) sont actifs', _period, _n) END;
  -- Net comptabilisé de la période non encore payé : à connaître, jamais bloquant (les salaires se paient souvent le mois suivant).
  SELECT COALESCE(SUM(x.due), 0), count(*) FILTER (WHERE x.due > 0) INTO _amount, _n FROM (
    SELECT (SELECT COALESCE(SUM(pl.net), 0) FROM public.payroll_lines pl WHERE pl.run_id = r.id)
         - (SELECT COALESCE(SUM(l.amount), 0) FROM public.payroll_payment_lines l WHERE l.run_id = r.id AND l.status = 'paid') AS due
      FROM public.payroll_runs r
     WHERE r.tenant_id = _tenant AND r.period = _period AND r.status = 'posted') x;
  RETURN QUERY SELECT 'UNPAID_NET'::text, _n,
    CASE WHEN _n > 0 THEN format('%s de net à payer non encore réglé sur %s cycle(s)', round(_amount, 2), _n) END;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.payroll_close_issues(uuid, text) FROM PUBLIC;

CREATE FUNCTION public.payroll_close_issues(_period text)
 RETURNS TABLE(code text, issues bigint, detail text, control text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
/* company_module_guard : lecture filtrée par company_module_active('HR') ci-dessous ; module inactif = aucune ligne */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  -- Le montant restant à payer n'est montré qu'à qui voit la paie ou contrôle le grand livre.
  _sees boolean := COALESCE(public.has_permission(auth.uid(), 'hr.view_payroll'), false)
                OR COALESCE(public.has_permission(auth.uid(), 'accounting.controls'), false);
BEGIN
  IF _tenant IS NULL OR NOT public.company_module_active('HR') THEN RETURN; END IF;
  IF _period IS NULL OR _period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période invalide : % (format AAAA-MM)', _period USING ERRCODE = '22023';
  END IF;
  RETURN QUERY SELECT i.code, i.issues,
                      CASE WHEN i.code = 'UNPAID_NET' AND i.issues > 0 AND NOT _sees
                           THEN format('net à payer non encore réglé sur %s cycle(s)', i.issues) ELSE i.detail END,
                      qerp_module_internal.payroll_close_control_of(_tenant)
                 FROM qerp_module_internal.payroll_close_issues(_tenant, _period) i;
END $function$;
REVOKE ALL ON FUNCTION public.payroll_close_issues(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payroll_close_issues(text) TO authenticated;

-- En « block », la période Paie ne se clôture pas tant qu'un cycle n'est pas comptabilisé.
CREATE FUNCTION public.guard_payroll_period_close() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _txt text;
BEGIN
  IF NEW.module <> 'PAYROLL' OR NEW.status <> 'closed' OR NEW.period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'closed' THEN RETURN NEW; END IF;
  IF qerp_module_internal.payroll_close_control_of(NEW.tenant_id) <> 'block' THEN RETURN NEW; END IF;
  SELECT string_agg(i.detail, ' ; ') INTO _txt FROM qerp_module_internal.payroll_close_issues(NEW.tenant_id, NEW.period) i
   WHERE i.code IN ('UNPOSTED_RUN', 'NO_RUN') AND i.issues > 0;
  IF _txt IS NOT NULL THEN
    RAISE EXCEPTION 'Période % : %. Comptabilisez la paie avant de clôturer.', NEW.period, _txt USING ERRCODE = 'QG028';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_payroll_period_close() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_payroll_before_close BEFORE INSERT OR UPDATE ON public.period_locks
  FOR EACH ROW EXECUTE FUNCTION public.guard_payroll_period_close();

CREATE OR REPLACE FUNCTION public.gl_close_checklist(_period text)
 RETURNS TABLE(seq integer, code text, label text, status text, blocking boolean, issues bigint, detail text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _from date; _to date;
  _strict boolean := (public.gl_control_setting()).close_checklist_blocking;
  _txt text; _n bigint; _m bigint; _d numeric; _c numeric; _mode text;
BEGIN
  IF _tenant IS NULL THEN RETURN; END IF;
  IF _period IS NULL OR _period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période invalide : % (format AAAA-MM)', _period USING ERRCODE = '22023';
  END IF;
  _from := to_date(_period || '-01', 'YYYY-MM-DD');
  _to := (_from + interval '1 month - 1 day')::date;

  -- 1. Ordre de clôture (V33) : tous les modules auxiliaires d'abord.
  SELECT string_agg(m.label, ', ' ORDER BY m.sort_order), count(*) INTO _txt, _n
    FROM public.fiscal_modules m
   WHERE NOT m.is_ledger
     AND NOT EXISTS (SELECT 1 FROM public.period_locks l WHERE l.tenant_id = _tenant AND l.period = _period
                       AND l.module = m.code AND l.status = 'closed');
  RETURN QUERY SELECT 1, 'SUBLEDGERS'::text, 'Modules auxiliaires clôturés'::text,
    CASE WHEN _n > 0 THEN 'fail' ELSE 'pass' END, _n > 0, _n,
    coalesce('Encore ouverts : ' || _txt, 'Tous les modules auxiliaires sont clôturés.');

  -- 2. Passages au grand livre en attente (V162).
  SELECT count(*) INTO _n FROM public.journal_entries
   WHERE tenant_id = _tenant AND entry_date BETWEEN _from AND _to AND status = 'pending';
  RETURN QUERY SELECT 2, 'GL_TRANSFER'::text, 'Passages au grand livre effectués'::text,
    CASE WHEN _n > 0 THEN 'fail' ELSE 'pass' END, _n > 0, _n,
    CASE WHEN _n > 0 THEN format('%s écriture(s) attendent leur lot de passage', _n) ELSE 'Aucune écriture en attente.' END;

  -- 3. Brouillons, dont écritures soumises à approbation (V361).
  SELECT count(*), count(*) FILTER (WHERE approval_status = 'submitted') INTO _n, _m FROM public.journal_entries
   WHERE tenant_id = _tenant AND entry_date BETWEEN _from AND _to AND status IN ('draft', 'validated');
  RETURN QUERY SELECT 3, 'DRAFTS'::text, 'Aucune écriture en brouillon ni à approuver'::text,
    CASE WHEN _n > 0 THEN 'fail' ELSE 'pass' END, _n > 0, _n,
    CASE WHEN _n > 0 THEN format('%s brouillon(s), dont %s à approuver : comptabilisez-les, rejetez-les ou supprimez-les', _n, _m)
         ELSE 'Aucun brouillon dans la période.' END;

  -- 4. Anomalies de la période non examinées (V106).
  SELECT count(*) FILTER (WHERE f.severity = 'critical'), count(*) FILTER (WHERE f.severity = 'warning') INTO _n, _m
    FROM public.gl_control_findings(_from, _to) f WHERE NOT f.reviewed;
  RETURN QUERY SELECT 4, 'ANOMALIES'::text, 'Anomalies de la période examinées'::text,
    CASE WHEN _n > 0 THEN 'fail' WHEN _m > 0 THEN 'warning' ELSE 'pass' END, _n > 0 AND _strict, _n + _m,
    CASE WHEN _n + _m > 0 THEN format('%s critique(s), %s avertissement(s) non examiné(s) : examinez-les dans Contrôle → Anomalies', _n, _m)
         ELSE 'Toutes les anomalies sont examinées.' END;

  -- 5. Intégrité du grand livre (V120 : chaîne d'audit, équilibre, numérotation…).
  SELECT count(*) FILTER (WHERE i.status = 'fail' AND i.issues > 0), count(*) FILTER (WHERE i.status = 'warning' AND i.issues > 0),
         string_agg(i.label, ' ; ') FILTER (WHERE i.status IN ('fail', 'warning') AND i.issues > 0)
    INTO _n, _m, _txt FROM public.gl_integrity_checks() i;
  RETURN QUERY SELECT 5, 'INTEGRITY'::text, 'Intégrité du grand livre'::text,
    CASE WHEN _n > 0 THEN 'fail' WHEN _m > 0 THEN 'warning' ELSE 'pass' END, _n > 0 AND _strict, _n + _m,
    coalesce('À traiter : ' || _txt, 'Tous les contrôles d''intégrité sont satisfaits.');

  -- 6. Concordance auxiliaires / grand livre à la fin de la période (V162).
  SELECT count(*) FILTER (WHERE r.status = 'warning'), string_agg(r.label, ' ; ') FILTER (WHERE r.status = 'warning')
    INTO _n, _txt FROM public.gl_subledger_reconciliation(_to) r;
  RETURN QUERY SELECT 6, 'RECONCILIATION'::text, format('Concordance des auxiliaires au %s', to_char(_to, 'DD/MM/YYYY')),
    CASE WHEN _n > 0 THEN 'warning' ELSE 'pass' END, false, _n,
    coalesce('Écart sur : ' || _txt, 'Auxiliaires et grand livre concordent.');

  -- 7. Balance de la période.
  SELECT coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0) INTO _d, _c
    FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
   WHERE e.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status IN ('posted', 'reversed');
  RETURN QUERY SELECT 7, 'BALANCE'::text, 'Balance de la période équilibrée'::text,
    CASE WHEN _d <> _c THEN 'fail' ELSE 'pass' END, _d <> _c AND _strict, CASE WHEN _d <> _c THEN 1::bigint ELSE 0::bigint END,
    format('Débit %s, crédit %s', _d, _c);

  -- 8. Dotations aux amortissements du mois (V454) : niveau réglé par la société, étape absente si « off » ou module inactif.
  _mode := public.asset_depreciation_close_control();
  IF _mode IS NOT NULL AND _mode <> 'off' THEN
    SELECT count(*), string_agg(g.asset_code, ', ' ORDER BY g.asset_code) INTO _n, _txt FROM public.asset_depreciation_gaps(_period) g;
    RETURN QUERY SELECT 8, 'ASSET_DEPRECIATION'::text, 'Dotations aux amortissements calculées'::text,
      CASE WHEN _n = 0 THEN 'pass' WHEN _mode = 'block' THEN 'fail' WHEN _mode = 'info' THEN 'info' ELSE 'warning' END,
      _n > 0 AND _mode = 'block', _n,
      CASE WHEN _n > 0 THEN format('%s immobilisation(s) amortissable(s) sans dotation ce mois : %s. Immobilisations → Transactions : calculer les amortissements.', _n, left(_txt, 300))
           ELSE 'Toutes les immobilisations amortissables ont leur dotation du mois.' END;
  END IF;

  -- 9. Paie du mois (V456) : niveau réglé par la société, étape absente si « off » ou module inactif.
  -- Un cycle non comptabilisé ou un mois sans paie compte ; le net non encore réglé est seulement signalé.
  _mode := public.payroll_close_control();
  IF _mode IS NOT NULL AND _mode <> 'off' THEN
    SELECT COALESCE(SUM(p.issues) FILTER (WHERE p.code IN ('UNPOSTED_RUN', 'NO_RUN')), 0),
           COALESCE(SUM(p.issues) FILTER (WHERE p.code = 'UNPAID_NET'), 0),
           string_agg(p.detail, ' ; ') FILTER (WHERE p.issues > 0)
      INTO _n, _m, _txt FROM public.payroll_close_issues(_period) p;
    RETURN QUERY SELECT 9, 'PAYROLL'::text, 'Paie du mois comptabilisée'::text,
      CASE WHEN _n > 0 AND _mode = 'block' THEN 'fail' WHEN _n > 0 AND _mode = 'warning' THEN 'warning'
           WHEN _n + _m > 0 THEN 'info' ELSE 'pass' END,
      _n > 0 AND _mode = 'block', _n + _m,
      CASE WHEN _n + _m > 0 THEN 'À traiter : ' || _txt || '. Ressources humaines → Transactions.'
           ELSE 'La paie du mois est comptabilisée et réglée.' END;
  END IF;
END $function$;

SELECT public.install_tenant_isolation_triggers();
