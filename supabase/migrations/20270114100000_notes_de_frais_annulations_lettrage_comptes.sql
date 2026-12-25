-- V470 : notes de frais et grand livre, première tranche de l'audit 61 (décisions D1, D4, D6).
--
-- D1. Une note comptabilisée, un remboursement, une avance versée n'avaient aucun retour : le grand livre et la
--     Trésorerie renvoyaient au module, qui renvoyait au grand livre. Trois fonctions annulent, avec motif, droit
--     propre (expenses.cancel) et période ouverte : le remboursement (la note redevient « comptabilisée », les avances
--     imputées sont rendues), la comptabilisation ou l'approbation (la note redevient « rejetée », modifiable et
--     soumise de nouveau), une avance non utilisée. Chaque annulation contre-passe l'écriture : rien n'est modifié.
-- D4. La dette de la note se lettre avec son remboursement et ses imputations d'avance ; elle se délettre à l'annulation.
-- D6. Le compte de la dette ou des avances ne se remplace pas tant qu'il porte un solde de notes de frais ; réglage pour
--     réserver ces comptes aux écritures du module.
--
-- Aucun taux, aucun compte, aucun délai n'est imposé : chaque règle est un réglage de la société.

-- ─── 1. Droit et réglages ───
INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('expenses.cancel', 'expenses', 'cancel', 'Annuler une comptabilisation, un remboursement ou une avance de notes de frais');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code) VALUES
  ('admin', 'expenses.cancel'), ('accountant', 'expenses.cancel');
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'expenses.cancel' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin', 'accountant')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

ALTER TABLE public.expense_settings
  ADD COLUMN cancel_second_person boolean NOT NULL DEFAULT true,
  ADD COLUMN auto_lettering boolean NOT NULL DEFAULT true,
  ADD COLUMN reserve_gl_accounts boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.expense_settings.cancel_second_person IS 'Un remboursement ou une avance s''annule par une autre personne que celle qui l''a payé (V470)';
COMMENT ON COLUMN public.expense_settings.auto_lettering IS 'Lettrer la dette d''une note soldée avec son remboursement (V470)';
COMMENT ON COLUMN public.expense_settings.reserve_gl_accounts IS 'Refuser la saisie manuelle sur les comptes de dette et d''avances de frais non partagés avec la paie (V470)';

-- Réglages lus par les fonctions : une société sans ligne garde les valeurs par défaut des colonnes.
CREATE FUNCTION qerp_module_internal.expense_ledger_flags(_tenant uuid)
 RETURNS TABLE(cancel_second_person boolean, auto_lettering boolean, reserve_gl_accounts boolean)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE(s.cancel_second_person, true), COALESCE(s.auto_lettering, true), COALESCE(s.reserve_gl_accounts, false)
    FROM (SELECT 1) one LEFT JOIN public.expense_settings s ON s.tenant_id = _tenant
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.expense_ledger_flags(uuid) FROM PUBLIC;

-- ─── 2. Journal des annulations ───
ALTER TABLE public.expense_advances
  ADD COLUMN cancelled_at date,
  ADD COLUMN cancelled_by uuid,
  ADD COLUMN cancel_reason text,
  ADD COLUMN cancel_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT;
ALTER TABLE public.expense_advance_movements
  ADD COLUMN reversed_at date,
  ADD COLUMN reversal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT;

CREATE TABLE public.expense_cancellations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('payment', 'advance_application', 'posting', 'approval', 'advance')),
  report_id uuid REFERENCES public.expense_reports(id) ON DELETE CASCADE,
  advance_id uuid REFERENCES public.expense_advances(id) ON DELETE CASCADE,
  -- Montant et date de la pièce annulée : la concordance à une date passée les relit sans dépendre de l'état courant.
  amount numeric(18,2) NOT NULL DEFAULT 0,
  original_date date,
  original_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  reversal_entry_id uuid REFERENCES public.journal_entries(id) ON DELETE RESTRICT,
  cancel_date date NOT NULL,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 3 AND 500),
  cancelled_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (report_id IS NOT NULL OR advance_id IS NOT NULL)
);
CREATE INDEX expense_cancellations_report_idx ON public.expense_cancellations (report_id);
CREATE INDEX expense_cancellations_advance_idx ON public.expense_cancellations (advance_id);
CREATE INDEX expense_cancellations_reversal_idx ON public.expense_cancellations (reversal_entry_id) WHERE reversal_entry_id IS NOT NULL;
COMMENT ON TABLE public.expense_cancellations IS 'Annulations des notes de frais (remboursement, comptabilisation, approbation, avance) : écrites par les seules fonctions de la base (V470)';
ALTER TABLE public.expense_cancellations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture habilitée" ON public.expense_cancellations FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid())
         AND (public.has_permission(auth.uid(), 'expenses.view_all') OR public.has_permission(auth.uid(), 'expenses.pay')
              OR public.has_permission(auth.uid(), 'expenses.cancel')
              OR EXISTS (SELECT 1 FROM public.expense_reports r WHERE r.id = report_id AND r.created_by = auth.uid())));
CREATE POLICY company_module_read ON public.expense_cancellations AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Expenses')));
CREATE POLICY company_module_insert ON public.expense_cancellations AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Expenses')));
CREATE POLICY company_module_update ON public.expense_cancellations AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Expenses'))) WITH CHECK ((SELECT public.company_module_active('Expenses')));
CREATE POLICY company_module_delete ON public.expense_cancellations AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Expenses')));
REVOKE ALL ON public.expense_cancellations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.expense_cancellations TO authenticated;

-- ─── 3. D4 : lettrage de la dette d'une note ───
ALTER TABLE public.gl_letterings ADD COLUMN expense_report_id uuid REFERENCES public.expense_reports(id) ON DELETE SET NULL;
ALTER TABLE public.gl_letterings DROP CONSTRAINT gl_letterings_source_check;
ALTER TABLE public.gl_letterings ADD CONSTRAINT gl_letterings_source_check CHECK (source IN ('manual', 'ap_auto', 'expense_auto'));
CREATE INDEX gl_letterings_expense_report_idx ON public.gl_letterings (expense_report_id) WHERE expense_report_id IS NOT NULL;

-- Écritures d'une note depuis sa comptabilisation courante : elle-même, son remboursement, ses imputations d'avance,
-- et les pièces annulées depuis avec leurs contre-passations (elles se soldent entre elles).
CREATE FUNCTION qerp_module_internal.expense_report_entries(_report uuid) RETURNS uuid[]
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT array_agg(DISTINCT x.e) FROM (
    SELECT r.journal_entry_id AS e FROM public.expense_reports r WHERE r.id = _report
    UNION ALL SELECT r.payment_journal_entry_id FROM public.expense_reports r WHERE r.id = _report
    UNION ALL SELECT m.journal_entry_id FROM public.expense_advance_movements m
     WHERE m.report_id = _report AND m.kind = 'application' AND m.reversed_at IS NULL
    UNION ALL SELECT u.e FROM public.expense_cancellations c JOIN public.expense_reports r ON r.id = c.report_id,
         LATERAL (VALUES (c.original_entry_id), (c.reversal_entry_id)) u(e)
     WHERE c.report_id = _report AND c.kind IN ('payment', 'advance_application')
       AND c.created_at >= COALESCE(r.posted_at, '-infinity'::timestamptz)
  ) x WHERE x.e IS NOT NULL
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.expense_report_entries(uuid) FROM PUBLIC;

CREATE FUNCTION qerp_module_internal.letter_expense_report(_report uuid) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _r public.expense_reports%ROWTYPE; _acc uuid; _entries uuid[]; _lines uuid[];
  _debit numeric; _credit numeric; _date date; _n integer; _code text; _id uuid;
BEGIN
  SELECT * INTO _r FROM public.expense_reports WHERE id = _report;
  IF NOT FOUND OR _r.status <> 'paid' OR _r.journal_entry_id IS NULL
     OR NOT (SELECT f.auto_lettering FROM qerp_module_internal.expense_ledger_flags(_r.tenant_id) f)
     OR EXISTS (SELECT 1 FROM public.gl_letterings g WHERE g.expense_report_id = _report AND g.ended_on IS NULL) THEN
    RETURN NULL;
  END IF;
  -- Le compte de la dette est celui que la note a crédité, même si le rôle a été redirigé depuis.
  SELECT jl.account_id INTO _acc FROM public.journal_lines jl WHERE jl.entry_id = _r.journal_entry_id AND jl.credit > 0
   ORDER BY jl.credit DESC LIMIT 1;
  _entries := qerp_module_internal.expense_report_entries(_report);
  IF _acc IS NULL OR _entries IS NULL THEN RETURN NULL; END IF;
  SELECT array_agg(l.id), COALESCE(sum(l.debit), 0), COALESCE(sum(l.credit), 0), max(e.entry_date)
    INTO _lines, _debit, _credit, _date
    FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
   WHERE l.entry_id = ANY (_entries) AND l.account_id = _acc AND l.lettering_code IS NULL
     AND e.tenant_id = _r.tenant_id AND e.status IN ('posted', 'reversed');
  -- Exact seulement : une écriture en attente de passage au grand livre ou une ligne lettrée à la main reste au comptable.
  IF _credit = 0 OR _debit <> _credit THEN RETURN NULL; END IF;
  INSERT INTO public.ar_lettering_counters (tenant_id) VALUES (_r.tenant_id) ON CONFLICT DO NOTHING;
  UPDATE public.ar_lettering_counters SET next_number = next_number + 1 WHERE tenant_id = _r.tenant_id
  RETURNING next_number - 1 INTO _n;
  _code := public.lettering_code_of(_n);
  INSERT INTO public.gl_letterings (tenant_id, account_id, code, kind, source, lettered_on, debit_total, credit_total, note, created_by, expense_report_id)
  VALUES (_r.tenant_id, _acc, _code, 'full', 'expense_auto', _date, _debit, _credit,
          'Note de frais ' || _r.report_number || ' soldée', auth.uid(), _report)
  RETURNING id INTO _id;
  INSERT INTO public.gl_lettering_lines (lettering_id, line_id, tenant_id) SELECT _id, x, _r.tenant_id FROM unnest(_lines) x;
  UPDATE public.journal_lines SET lettering_code = _code WHERE id = ANY (_lines);
  RETURN _code;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.letter_expense_report(uuid) FROM PUBLIC;

CREATE FUNCTION qerp_module_internal.unletter_expense_report(_report uuid, _reason text) RETURNS integer
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _g record; _n integer := 0;
BEGIN
  FOR _g IN SELECT id, code FROM public.gl_letterings WHERE expense_report_id = _report AND ended_on IS NULL FOR UPDATE LOOP
    UPDATE public.gl_letterings
       SET ended_on = CURRENT_DATE, end_reason = 'cancelled', cancel_reason = left(btrim(_reason), 500), cancelled_by = auth.uid(), cancelled_at = now()
     WHERE id = _g.id;
    UPDATE public.journal_lines SET lettering_code = NULL
     WHERE lettering_code = _g.code AND id IN (SELECT line_id FROM public.gl_lettering_lines WHERE lettering_id = _g.id);
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.unletter_expense_report(uuid, text) FROM PUBLIC;

CREATE FUNCTION public.on_expense_report_lettering() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.status = 'paid' AND OLD.status IS DISTINCT FROM 'paid' THEN
    PERFORM qerp_module_internal.letter_expense_report(NEW.id);
  END IF;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.on_expense_report_lettering() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_zz_expense_report_lettering AFTER UPDATE OF status ON public.expense_reports
  FOR EACH ROW EXECUTE FUNCTION public.on_expense_report_lettering();

-- ─── 4. D1 : annulations ───
-- Contre-passe une écriture du module et, si elle porte un mouvement de trésorerie, passe le mouvement inverse.
-- Rend l'écriture de contre-passation, ou NULL si l'écriture attendait encore son passage au grand livre (elle est
-- alors simplement annulée).
CREATE FUNCTION qerp_module_internal.expense_reverse_entry(_tenant uuid, _entry uuid, _date date, _label text) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _e public.journal_entries%ROWTYPE; _rev uuid; _m public.bank_transactions%ROWTYPE; _new uuid;
BEGIN
  SELECT * INTO _e FROM public.journal_entries WHERE id = _entry AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Écriture introuvable dans la société active' USING ERRCODE = 'QG027'; END IF;
  IF _date < _e.entry_date THEN
    RAISE EXCEPTION 'L''annulation ne peut pas être datée avant la pièce (%)', to_char(_e.entry_date, 'DD/MM/YYYY') USING ERRCODE = 'QG027';
  END IF;
  -- Un mouvement rapproché d'un relevé a été exécuté par la banque : il ne s'annule pas ici.
  IF EXISTS (SELECT 1 FROM public.bank_transactions t WHERE t.journal_entry_id = _entry AND t.tenant_id = _tenant
              AND (t.is_reconciled OR EXISTS (SELECT 1 FROM public.bank_statement_lines sl WHERE sl.matched_transaction_id = t.id))) THEN
    RAISE EXCEPTION 'Le mouvement de trésorerie de cette pièce est rapproché d''un relevé : la banque l''a exécuté. Détachez d''abord la ligne de relevé dans Trésorerie → Contrôle si le rapprochement est faux.'
      USING ERRCODE = 'QG023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bank_transactions t WHERE t.journal_entry_id = _entry AND t.tenant_id = _tenant) THEN
    PERFORM public.assert_fiscal_period_open(_tenant, _date, 'TREASURY');
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'GL');
  _rev := qerp_module_internal.reverse_journal_entry(_entry, _date, _label);
  FOR _m IN SELECT * FROM public.bank_transactions WHERE journal_entry_id = _entry AND tenant_id = _tenant AND reversal_of IS NULL ORDER BY id LOOP
    _new := public.record_treasury_line(_tenant, _m.bank_account_id, _date, -_m.amount, _m.source,
                                        'Annulation : ' || COALESCE(_m.description, ''), _m.reference, NULLIF(_rev, _entry), NULL, _m.counterpart_account_id);
    UPDATE public.bank_transactions SET reversal_of = _m.id, reversal_reason = left(_label, 500) WHERE id = _new;
  END LOOP;
  RETURN NULLIF(_rev, _entry);
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.expense_reverse_entry(uuid, uuid, date, text) FROM PUBLIC;

CREATE FUNCTION public.expense_payment_cancel(_id uuid, _reason text, _date date DEFAULT CURRENT_DATE) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _r public.expense_reports%ROWTYPE; _motif text := btrim(COALESCE(_reason, '')); _d date := COALESCE(_date, CURRENT_DATE);
  _cash public.journal_entries%ROWTYPE; _m record; _rev uuid; _last uuid; _label text;
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('Expenses');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'expenses.cancel') THEN
    RAISE EXCEPTION 'Droit insuffisant : « expenses.cancel » requis' USING ERRCODE = '42501';
  END IF;
  IF length(_motif) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Motif de l''annulation obligatoire' USING ERRCODE = 'QG027'; END IF;
  SELECT * INTO _r FROM public.expense_reports WHERE id = _id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Note de frais introuvable dans la société active' USING ERRCODE = 'QG027'; END IF;
  IF _r.status <> 'paid' THEN RAISE EXCEPTION 'Seul un remboursement enregistré s''annule' USING ERRCODE = 'QG027'; END IF;
  IF (SELECT f.cancel_second_person FROM qerp_module_internal.expense_ledger_flags(_tenant) f)
     AND EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = _r.payment_journal_entry_id AND e.created_by = auth.uid()) THEN
    RAISE EXCEPTION 'Séparation des tâches : l''annulation revient à une autre personne que celle qui a remboursé la note' USING ERRCODE = 'QG027';
  END IF;
  _label := 'Annulation du remboursement de la note ' || _r.report_number || ' : ' || _motif;
  PERFORM qerp_module_internal.unletter_expense_report(_id, _label);
  -- Imputations d'avance : chaque avance retrouve son solde.
  FOR _m IN SELECT m.* FROM public.expense_advance_movements m
             WHERE m.report_id = _id AND m.kind = 'application' AND m.reversed_at IS NULL AND m.tenant_id = _tenant ORDER BY m.created_at FOR UPDATE LOOP
    _rev := qerp_module_internal.expense_reverse_entry(_tenant, _m.journal_entry_id, _d, _label);
    UPDATE public.expense_advance_movements SET reversed_at = _d, reversal_entry_id = _rev WHERE id = _m.id;
    UPDATE public.expense_advances SET amount_applied = amount_applied - _m.amount WHERE id = _m.advance_id;
    INSERT INTO public.expense_cancellations (tenant_id, kind, report_id, advance_id, amount, original_date, original_entry_id, reversal_entry_id, cancel_date, reason)
    VALUES (_tenant, 'advance_application', _id, _m.advance_id, _m.amount, _m.movement_date, _m.journal_entry_id, _rev, _d, _motif);
    _last := COALESCE(_rev, _last);
  END LOOP;
  -- Part payée par la trésorerie.
  SELECT * INTO _cash FROM public.journal_entries e WHERE e.id = _r.payment_journal_entry_id AND e.source = 'expense_payment';
  IF FOUND THEN
    _rev := qerp_module_internal.expense_reverse_entry(_tenant, _cash.id, _d, _label);
    INSERT INTO public.expense_cancellations (tenant_id, kind, report_id, amount, original_date, original_entry_id, reversal_entry_id, cancel_date, reason)
    VALUES (_tenant, 'payment', _id, _r.total - COALESCE(_r.advance_applied, 0), _cash.entry_date, _cash.id, _rev, _d, _motif);
    _last := COALESCE(_rev, _last);
  END IF;
  PERFORM set_config('qerp.expense_system', 'on', true);
  UPDATE public.expense_reports SET status = 'posted', paid_at = NULL, payment_journal_entry_id = NULL, bank_account_id = NULL, advance_applied = 0
   WHERE id = _id;
  PERFORM set_config('qerp.expense_system', 'off', true);
  RETURN _last;
END $function$;

-- Annule la comptabilisation (ou la seule approbation) : la note redevient « rejetée » avec le motif, donc
-- modifiable par son auteur et soumise de nouveau au circuit d'approbation.
CREATE FUNCTION public.expense_report_reopen(_id uuid, _reason text, _date date DEFAULT CURRENT_DATE) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _r public.expense_reports%ROWTYPE; _motif text := btrim(COALESCE(_reason, '')); _d date := COALESCE(_date, CURRENT_DATE);
  _e public.journal_entries%ROWTYPE; _rev uuid; _acc uuid; _lines uuid[]; _debit numeric; _credit numeric; _n integer; _code text; _lid uuid;
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('Expenses');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'expenses.cancel') THEN
    RAISE EXCEPTION 'Droit insuffisant : « expenses.cancel » requis' USING ERRCODE = '42501';
  END IF;
  IF length(_motif) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Motif de l''annulation obligatoire' USING ERRCODE = 'QG027'; END IF;
  SELECT * INTO _r FROM public.expense_reports WHERE id = _id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Note de frais introuvable dans la société active' USING ERRCODE = 'QG027'; END IF;
  IF _r.status = 'paid' THEN
    RAISE EXCEPTION 'Note remboursée : annulez d''abord le remboursement' USING ERRCODE = 'QG027';
  ELSIF _r.status NOT IN ('approved', 'posted') THEN
    RAISE EXCEPTION 'Seule une note approuvée ou comptabilisée se renvoie à son auteur' USING ERRCODE = 'QG027';
  END IF;
  IF _r.status = 'posted' THEN
    SELECT * INTO _e FROM public.journal_entries WHERE id = _r.journal_entry_id;
    _rev := qerp_module_internal.expense_reverse_entry(_tenant, _r.journal_entry_id, _d,
              'Annulation de la note de frais ' || _r.report_number || ' : ' || _motif);
    INSERT INTO public.expense_cancellations (tenant_id, kind, report_id, amount, original_date, original_entry_id, reversal_entry_id, cancel_date, reason)
    VALUES (_tenant, 'posting', _id, _r.total, _e.entry_date, _r.journal_entry_id, _rev, _d, _motif);
    -- La dette et sa contre-passation se soldent : elles sont lettrées ensemble, le compte ne garde aucun poste ouvert.
    IF _rev IS NOT NULL AND (SELECT f.auto_lettering FROM qerp_module_internal.expense_ledger_flags(_tenant) f) THEN
      SELECT jl.account_id INTO _acc FROM public.journal_lines jl WHERE jl.entry_id = _r.journal_entry_id AND jl.credit > 0 ORDER BY jl.credit DESC LIMIT 1;
      SELECT array_agg(l.id), COALESCE(sum(l.debit), 0), COALESCE(sum(l.credit), 0) INTO _lines, _debit, _credit
        FROM public.journal_lines l
       WHERE l.account_id = _acc AND l.lettering_code IS NULL
         AND l.entry_id = ANY (array_append(array_append(COALESCE(qerp_module_internal.expense_report_entries(_id), '{}'), _r.journal_entry_id), _rev));
      IF _credit > 0 AND _debit = _credit THEN
        INSERT INTO public.ar_lettering_counters (tenant_id) VALUES (_tenant) ON CONFLICT DO NOTHING;
        UPDATE public.ar_lettering_counters SET next_number = next_number + 1 WHERE tenant_id = _tenant RETURNING next_number - 1 INTO _n;
        _code := public.lettering_code_of(_n);
        INSERT INTO public.gl_letterings (tenant_id, account_id, code, kind, source, lettered_on, debit_total, credit_total, note, created_by, expense_report_id)
        VALUES (_tenant, _acc, _code, 'full', 'expense_auto', _d, _debit, _credit, 'Note de frais ' || _r.report_number || ' annulée', auth.uid(), _id)
        RETURNING id INTO _lid;
        INSERT INTO public.gl_lettering_lines (lettering_id, line_id, tenant_id) SELECT _lid, x, _tenant FROM unnest(_lines) x;
        UPDATE public.journal_lines SET lettering_code = _code WHERE id = ANY (_lines);
        -- Ce lettrage clôt l'histoire de l'ancienne comptabilisation : il ne doit pas empêcher celui de la suivante.
        UPDATE public.gl_letterings SET expense_report_id = NULL, note = note || ' (' || _id::text || ')' WHERE id = _lid;
      END IF;
    END IF;
  ELSE
    INSERT INTO public.expense_cancellations (tenant_id, kind, report_id, amount, cancel_date, reason)
    VALUES (_tenant, 'approval', _id, _r.total, _d, _motif);
  END IF;
  PERFORM set_config('qerp.expense_system', 'on', true);
  UPDATE public.expense_reports
     SET status = 'rejected', rejection_reason = _motif, journal_entry_id = NULL, posted_at = NULL, approved_at = NULL
   WHERE id = _id;
  PERFORM set_config('qerp.expense_system', 'off', true);
  RETURN _rev;
END $function$;

CREATE FUNCTION public.expense_advance_cancel(_advance uuid, _reason text, _date date DEFAULT CURRENT_DATE) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _a public.expense_advances%ROWTYPE; _motif text := btrim(COALESCE(_reason, '')); _d date := COALESCE(_date, CURRENT_DATE); _rev uuid;
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('Expenses');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'expenses.cancel') THEN
    RAISE EXCEPTION 'Droit insuffisant : « expenses.cancel » requis' USING ERRCODE = '42501';
  END IF;
  IF length(_motif) NOT BETWEEN 3 AND 500 THEN RAISE EXCEPTION 'Motif de l''annulation obligatoire' USING ERRCODE = 'QG027'; END IF;
  SELECT * INTO _a FROM public.expense_advances WHERE id = _advance AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Avance introuvable dans la société active' USING ERRCODE = 'QG027'; END IF;
  IF _a.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Avance % déjà annulée', _a.advance_number USING ERRCODE = 'QG027'; END IF;
  IF _a.amount_applied <> 0 OR _a.amount_refunded <> 0 THEN
    RAISE EXCEPTION 'Avance % déjà imputée ou restituée : annulez d''abord le remboursement de la note, ou faites restituer le solde', _a.advance_number
      USING ERRCODE = 'QG027';
  END IF;
  IF (SELECT f.cancel_second_person FROM qerp_module_internal.expense_ledger_flags(_tenant) f) AND _a.created_by = auth.uid() THEN
    RAISE EXCEPTION 'Séparation des tâches : l''annulation revient à une autre personne que celle qui a versé l''avance' USING ERRCODE = 'QG027';
  END IF;
  _rev := qerp_module_internal.expense_reverse_entry(_tenant, _a.journal_entry_id, _d, 'Annulation de l''avance sur frais ' || _a.advance_number || ' : ' || _motif);
  UPDATE public.expense_advances SET cancelled_at = _d, cancelled_by = auth.uid(), cancel_reason = _motif, cancel_entry_id = _rev WHERE id = _advance;
  INSERT INTO public.expense_cancellations (tenant_id, kind, advance_id, amount, original_date, original_entry_id, reversal_entry_id, cancel_date, reason)
  VALUES (_tenant, 'advance', _advance, _a.amount, _a.advance_date, _a.journal_entry_id, _rev, _d, _motif);
  RETURN _rev;
END $function$;

REVOKE ALL ON FUNCTION public.expense_payment_cancel(uuid, text, date), public.expense_report_reopen(uuid, text, date),
  public.expense_advance_cancel(uuid, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expense_payment_cancel(uuid, text, date), public.expense_report_reopen(uuid, text, date),
  public.expense_advance_cancel(uuid, text, date) TO authenticated;

-- Une avance annulée ne s'impute plus et ne se restitue plus. Remplacement contrôlé : un seul point d'ancrage.
DO $migration$
DECLARE
  _t record; _def text;
BEGIN
  FOR _t IN SELECT * FROM (VALUES
      ('qerp_module_internal.expense_report_pay(uuid,date,text,uuid,text,boolean)',
       'AND amount - amount_applied - amount_refunded > 0 ORDER BY',
       'AND amount - amount_applied - amount_refunded > 0 AND cancelled_at IS NULL ORDER BY'),
      ('qerp_module_internal.expense_advance_refund(uuid,date,numeric,text,uuid,text)',
       'IF _amount IS NULL OR _amount <= 0 OR _amount > _a.amount',
       'IF _a.cancelled_at IS NOT NULL THEN RAISE EXCEPTION ''Avance % annulée'', _a.advance_number USING ERRCODE = ''QG027''; END IF;
  IF _amount IS NULL OR _amount <= 0 OR _amount > _a.amount')
    ) AS v(fn, old, new) LOOP
    _def := pg_get_functiondef(_t.fn::regprocedure);
    IF (length(_def) - length(replace(_def, _t.old, ''))) / length(_t.old) <> 1 THEN
      RAISE EXCEPTION 'V470 : point d''ancrage introuvable ou multiple dans %', _t.fn;
    END IF;
    EXECUTE replace(_def, _t.old, _t.new);
  END LOOP;
END $migration$;

-- Les écritures d'annulation appartiennent au module : elles ne se contre-passent pas depuis le grand livre, et les
-- messages disent maintenant quelle annulation utiliser.
DO $migration$
DECLARE
  _def text := pg_get_functiondef('qerp_module_internal.journal_entry_document(uuid)'::regprocedure);
  _t record;
BEGIN
  FOR _t IN SELECT * FROM (VALUES
      ('(''expense_reports'', ''journal_entry_id'', ''une note de frais (Notes de frais)''),',
       '(''expense_reports'', ''journal_entry_id'', ''une note de frais (Notes de frais : annuler la comptabilisation)''),'),
      ('(''expense_reports'', ''payment_journal_entry_id'', ''le paiement d''''une note de frais (Notes de frais)''),',
       '(''expense_reports'', ''payment_journal_entry_id'', ''le remboursement d''''une note de frais (Notes de frais : annuler le remboursement)''),'),
      ('(''expense_advances'', ''journal_entry_id'', ''une avance de frais (Notes de frais)''),',
       '(''expense_advances'', ''journal_entry_id'', ''une avance de frais (Notes de frais : annuler l''''avance)''),
      (''expense_advances'', ''cancel_entry_id'', ''l''''annulation d''''une avance de frais (Notes de frais)''),
      (''expense_advance_movements'', ''reversal_entry_id'', ''l''''annulation d''''une imputation d''''avance de frais (Notes de frais)''),
      (''expense_cancellations'', ''reversal_entry_id'', ''l''''annulation d''''une pièce de notes de frais (Notes de frais)''),'),
      ('(''expense_advance_movements'', ''journal_entry_id'', ''une avance de frais (Notes de frais)''),',
       '(''expense_advance_movements'', ''journal_entry_id'', ''une imputation ou une restitution d''''avance de frais (Notes de frais : annuler le remboursement de la note)''),')
    ) AS v(old, new) LOOP
    IF (length(_def) - length(replace(_def, _t.old, ''))) / length(_t.old) <> 1 THEN
      RAISE EXCEPTION 'V470 : registre des pièces protégées, ligne introuvable : %', _t.old;
    END IF;
    _def := replace(_def, _t.old, _t.new);
  END LOOP;
  EXECUTE _def;
END $migration$;

-- ─── 5. D6 : comptes de la dette et des avances ───
-- Solde que les notes de frais ont laissé sur un compte (écritures du module et leurs annulations).
CREATE FUNCTION public.expense_account_balance(_account uuid) RETURNS numeric
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
/* company_module_guard : lecture limitée à la société de l'appelant, sans effet si elle n'a aucune note de frais comptabilisée */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _balance numeric;
BEGIN
  IF _tenant IS NULL THEN RETURN NULL; END IF;
  SELECT COALESCE(SUM(jl.credit - jl.debit), 0) INTO _balance
    FROM public.journal_lines jl JOIN public.journal_entries je ON je.id = jl.entry_id
   WHERE je.tenant_id = _tenant AND je.status IN ('posted', 'reversed', 'pending') AND jl.account_id = _account
     AND (je.source LIKE 'expense\_%'
          OR je.id IN (SELECT c.reversal_entry_id FROM public.expense_cancellations c WHERE c.tenant_id = _tenant));
  RETURN _balance;
END $function$;
REVOKE ALL ON FUNCTION public.expense_account_balance(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.expense_account_balance(uuid) TO authenticated;

-- Pas SECURITY DEFINER, comme les gardes de V105 et V457 : il regarde le rôle courant. Le remplacement de compte et
-- la migration du plan (fonctions de la base) passent, et reclassent le solde par leurs propres écritures.
CREATE FUNCTION public.guard_expense_account_mapping() RETURNS trigger
 LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
DECLARE _balance numeric; _code text;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api')
     OR OLD.role_code NOT IN ('EXPENSE_PAYABLE', 'EXPENSE_ADVANCE')
     OR (TG_OP = 'UPDATE' AND NEW.gl_account_id IS NOT DISTINCT FROM OLD.gl_account_id)
     OR NOT COALESCE((SELECT s.lock_control_accounts FROM public.posting_settings s WHERE s.tenant_id = OLD.tenant_id), true) THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF; RETURN NEW;
  END IF;
  _balance := public.expense_account_balance(OLD.gl_account_id);
  IF COALESCE(_balance, 0) <> 0 THEN
    SELECT g.code INTO _code FROM public.gl_accounts g WHERE g.id = OLD.gl_account_id;
    RAISE EXCEPTION 'Le compte % porte encore un solde de notes de frais de % : il ne peut pas être remplacé tant que les notes et les avances ouvertes ne sont pas soldées', _code, round(abs(_balance), 2)
      USING ERRCODE = 'QG026', HINT = 'Remboursez les notes et apurez les avances, ou reclassez le solde par le remplacement de compte du plan comptable.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_expense_account_mapping() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_expense_account_mapping BEFORE UPDATE OR DELETE ON public.tenant_posting_accounts
  FOR EACH ROW EXECUTE FUNCTION public.guard_expense_account_mapping();

-- Réglage : aucune écriture manuelle sur un compte de notes de frais. Un compte partagé avec la paie suit le réglage
-- de la paie (V457), pour ne pas avoir deux règles sur un même compte.
CREATE FUNCTION public.guard_reserved_expense_account() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _e record; _code text;
BEGIN
  SELECT je.tenant_id, je.source INTO _e FROM public.journal_entries je WHERE je.id = NEW.entry_id;
  IF _e.source IS DISTINCT FROM 'manual' THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.tenant_posting_accounts p WHERE p.tenant_id = _e.tenant_id AND p.gl_account_id = NEW.account_id
                  AND p.role_code IN ('EXPENSE_PAYABLE', 'EXPENSE_ADVANCE'))
     OR EXISTS (SELECT 1 FROM public.tenant_posting_accounts p WHERE p.tenant_id = _e.tenant_id AND p.gl_account_id = NEW.account_id
                 AND p.role_code LIKE 'PAYROLL\_%') THEN
    RETURN NEW;
  END IF;
  IF NOT (SELECT f.reserve_gl_accounts FROM qerp_module_internal.expense_ledger_flags(_e.tenant_id) f) THEN RETURN NEW; END IF;
  SELECT g.code INTO _code FROM public.gl_accounts g WHERE g.id = NEW.account_id;
  RAISE EXCEPTION 'Compte % : réservé aux notes de frais (notes, remboursements, avances), écriture manuelle refusée', _code
    USING ERRCODE = 'QG019', HINT = 'Passer par Notes de frais, ou désactiver le réglage dans Notes de frais → Paramètres.';
END $function$;
REVOKE ALL ON FUNCTION public.guard_reserved_expense_account() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_reserved_expense_account BEFORE INSERT OR UPDATE OF account_id ON public.journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_expense_account();

SELECT public.install_tenant_isolation_triggers();
