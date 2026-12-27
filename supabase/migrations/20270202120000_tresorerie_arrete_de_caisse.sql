-- V519 : arrêté de caisse (audit 69, lot G ; décision D9 du propriétaire, 27/12/2026).
-- Les espèces se comptent par coupures ; la différence avec le solde comptable se justifie et se comptabilise. Le
-- procès-verbal s'imprime. Un mouvement ne s'enregistre plus avant le dernier arrêté de la caisse.

INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('treasury.cash_count', 'treasury', 'cash_count', 'Arrêter une caisse (comptage et écart)');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code) VALUES
  ('admin', 'treasury.cash_count'), ('cash_admin', 'treasury.cash_count'), ('treasury_manager', 'treasury.cash_count'), ('treasury_clerk', 'treasury.cash_count');
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'treasury.cash_count' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin', 'cash_admin', 'treasury_manager', 'treasury_clerk') ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);
INSERT INTO public.numbering_document_types (code, module, label, default_prefix, default_format, default_reset, sort_order)
VALUES ('cash_count', 'Treasury', 'Arrêté de caisse', 'ARC-', 'ARC-YYYY-####', 'yearly', 45);

ALTER TABLE public.treasury_settings
  ADD COLUMN cash_shortage_account_id uuid REFERENCES public.gl_accounts(id),
  ADD COLUMN cash_surplus_account_id uuid REFERENCES public.gl_accounts(id),
  ADD COLUMN cash_denominations numeric[] NOT NULL DEFAULT '{10000,5000,2000,1000,500,250,200,100,50,25,10,5,1}'
    CHECK (0 < ALL (cash_denominations) AND cardinality(cash_denominations) BETWEEN 1 AND 40);
COMMENT ON COLUMN public.treasury_settings.cash_denominations IS 'Coupures proposées à l''arrêté de caisse (V519), modifiables par la société';
SELECT qerp_module_internal.patch_function('public.guard_treasury_setting_accounts()', $o$ARRAY[NEW.match_difference_account_id]$o$,
  $n$ARRAY[NEW.match_difference_account_id, NEW.cash_shortage_account_id, NEW.cash_surplus_account_id]$n$);

CREATE TABLE public.cash_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  count_number text NOT NULL,
  bank_account_id uuid NOT NULL REFERENCES public.bank_accounts(id),
  count_date date NOT NULL,
  book_balance numeric NOT NULL,
  counted numeric NOT NULL CHECK (counted >= 0),
  difference numeric GENERATED ALWAYS AS (counted - book_balance) STORED,
  details jsonb NOT NULL,
  reason text,
  transaction_id uuid REFERENCES public.bank_transactions(id),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid REFERENCES auth.users(id),
  cancelled_at timestamptz,
  cancel_reason text,
  UNIQUE (tenant_id, count_number)
);
COMMENT ON TABLE public.cash_counts IS 'Arrêtés de caisse (V519) : écrits par les seules fonctions ; un arrêté faux s''annule avec un motif';
-- La table suit l'activation du module Trésorerie de la société.
SELECT qerp_module_internal.patch_function('public.company_resource_module(text)'::regprocedure, '(treasury|bank_|cashflow|settlement)', '(treasury|bank_|cash_count|cashflow|settlement)');
CREATE INDEX cash_counts_account_idx ON public.cash_counts (bank_account_id, count_date DESC) WHERE cancelled_at IS NULL;
ALTER TABLE public.cash_counts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.cash_counts FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.cash_counts AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_insert ON public.cash_counts AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_update ON public.cash_counts AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Treasury'))) WITH CHECK ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_delete ON public.cash_counts AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Treasury')));
REVOKE ALL ON public.cash_counts FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.cash_counts TO authenticated;

CREATE FUNCTION public.record_cash_count(_account uuid, _date date, _details jsonb, _reason text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid()); _id uuid := gen_random_uuid(); _d date := COALESCE(_date, CURRENT_DATE);
  _b public.bank_accounts%ROWTYPE; _s public.treasury_settings%ROWTYPE; _book numeric; _counted numeric; _diff numeric; _number text; _t uuid; _last date; _acc uuid;
BEGIN
  PERFORM public.require_company_module('Treasury');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'treasury.cash_count') THEN
    RAISE EXCEPTION 'Droit requis : arrêter une caisse (treasury.cash_count)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _b FROM public.bank_accounts WHERE id = _account AND tenant_id = _tenant AND is_active FOR UPDATE;
  IF _b.id IS NULL OR _b.account_type <> 'cash' THEN RAISE EXCEPTION 'Caisse introuvable ou inactive' USING ERRCODE = 'QG023'; END IF;
  IF _d > CURRENT_DATE THEN RAISE EXCEPTION 'Une caisse ne s''arrête pas à une date future' USING ERRCODE = 'QG023'; END IF;
  IF jsonb_typeof(_details) IS DISTINCT FROM 'array' OR jsonb_array_length(_details) NOT BETWEEN 1 AND 60
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(_details) v WHERE COALESCE((v ->> 'value')::numeric, 0) <= 0 OR COALESCE((v ->> 'quantity')::numeric, -1) < 0
                 OR (v ->> 'quantity')::numeric <> trunc((v ->> 'quantity')::numeric)) THEN
    RAISE EXCEPTION 'Comptage : indiquer pour chaque coupure une valeur et un nombre entier' USING ERRCODE = 'QG023';
  END IF;
  SELECT max(c.count_date) INTO _last FROM public.cash_counts c WHERE c.bank_account_id = _account AND c.cancelled_at IS NULL;
  IF _d < _last THEN RAISE EXCEPTION 'Cette caisse est déjà arrêtée au %', to_char(_last, 'DD/MM/YYYY') USING ERRCODE = 'QG023'; END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _d, 'TREASURY');
  _book := round(public.treasury_balance_at(_account, _d), 2);
  SELECT round(sum((v ->> 'value')::numeric * (v ->> 'quantity')::numeric), 2) INTO _counted FROM jsonb_array_elements(_details) v;
  _diff := _counted - _book;
  IF _diff <> 0 THEN
    IF COALESCE(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'Écart de caisse de % : indiquez-en le motif', _diff USING ERRCODE = 'QG023'; END IF;
    SELECT * INTO _s FROM public.treasury_settings WHERE tenant_id = _tenant;
    _acc := CASE WHEN _diff < 0 THEN _s.cash_shortage_account_id ELSE _s.cash_surplus_account_id END;
    IF _acc IS NULL THEN
      RAISE EXCEPTION 'Écart de caisse : choisissez d''abord le compte des % (Trésorerie → Paramètres)', CASE WHEN _diff < 0 THEN 'manquants' ELSE 'excédents' END USING ERRCODE = 'QG023';
    END IF;
  END IF;
  _number := public.next_document_number(_tenant, 'cash_count', _d);
  IF _diff <> 0 THEN
    _t := qerp_module_internal.post_treasury_entry(_tenant, _account, _d, CASE WHEN _diff < 0 THEN 'Manquant' ELSE 'Excédent' END || ' de caisse ' || _number, _number, NULL,
      jsonb_build_array(jsonb_build_object('account_id', _acc, 'amount', _diff, 'description', btrim(_reason))), 'cash_count');
  END IF;
  INSERT INTO public.cash_counts (id, tenant_id, count_number, bank_account_id, count_date, book_balance, counted, details, reason, transaction_id, created_by)
  VALUES (_id, _tenant, _number, _account, _d, _book, _counted, _details, NULLIF(btrim(_reason), ''), _t, auth.uid());
  RETURN _id;
END $function$;
REVOKE ALL ON FUNCTION public.record_cash_count(uuid, date, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_cash_count(uuid, date, jsonb, text) TO authenticated;

CREATE FUNCTION public.cancel_cash_count(_count uuid, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _c public.cash_counts%ROWTYPE; _t public.bank_transactions%ROWTYPE; _rev uuid; _new uuid;
BEGIN
  PERFORM public.require_company_module('Treasury');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'treasury.reverse_txn') THEN
    RAISE EXCEPTION 'Droit requis : annuler un mouvement de trésorerie (treasury.reverse_txn)' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'Motif d''annulation obligatoire' USING ERRCODE = 'QG023'; END IF;
  SELECT * INTO _c FROM public.cash_counts WHERE id = _count AND tenant_id = _tenant FOR UPDATE;
  IF _c.id IS NULL OR _c.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Arrêté de caisse introuvable ou déjà annulé' USING ERRCODE = 'QG023'; END IF;
  PERFORM 1 FROM public.bank_accounts WHERE id = _c.bank_account_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.cash_counts x WHERE x.bank_account_id = _c.bank_account_id AND x.cancelled_at IS NULL AND (x.count_date, x.created_at) > (_c.count_date, _c.created_at)) THEN
    RAISE EXCEPTION 'Seul le dernier arrêté de la caisse s''annule' USING ERRCODE = 'QG023';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _c.count_date, 'TREASURY');
  UPDATE public.cash_counts SET cancelled_by = auth.uid(), cancelled_at = now(), cancel_reason = btrim(_reason) WHERE id = _c.id;
  IF _c.transaction_id IS NOT NULL THEN
    SELECT * INTO _t FROM public.bank_transactions WHERE id = _c.transaction_id;
    _rev := qerp_module_internal.reverse_journal_entry(_t.journal_entry_id, _c.count_date, 'Annulation de l''arrêté ' || _c.count_number || ' : ' || btrim(_reason));
    _new := public.record_treasury_line(_tenant, _t.bank_account_id, _c.count_date, -COALESCE(_t.base_amount, _t.amount), 'cash_count', 'Annulation : ' || _t.description, _t.reference,
      _rev, NULL, _t.counterpart_account_id, _fx_amount => -_t.amount, _rate => _t.exchange_rate);
    UPDATE public.bank_transactions SET reversal_of = _t.id, reversal_reason = btrim(_reason) WHERE id = _new;
  END IF;
END $function$;
REVOKE ALL ON FUNCTION public.cancel_cash_count(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_cash_count(uuid, text) TO authenticated;

ALTER TABLE public.bank_transactions DROP CONSTRAINT bank_transactions_source_check;
ALTER TABLE public.bank_transactions ADD CONSTRAINT bank_transactions_source_check
  CHECK (source IN ('manual', 'payment', 'advance', 'refund', 'transfer', 'statement', 'expense', 'payroll', 'ledger', 'difference', 'revaluation', 'cash_count'));

-- Une caisse arrêtée ne reçoit plus de mouvement antérieur ; le jour même reste ouvert (on compte aussi en cours de journée).
SELECT qerp_module_internal.patch_function('public.record_treasury_line(uuid,uuid,date,numeric,text,text,text,uuid,uuid,uuid,numeric,text,numeric)',
$o$  PERFORM qerp_module_internal.assert_cash_available(_account, _date, _own);$o$,
$n$  IF EXISTS (SELECT 1 FROM public.cash_counts c WHERE c.bank_account_id = _account AND c.cancelled_at IS NULL AND c.count_date > _date) THEN
    RAISE EXCEPTION 'Caisse arrêtée au % : un mouvement du % n''est plus possible', (SELECT to_char(max(c.count_date), 'DD/MM/YYYY') FROM public.cash_counts c
      WHERE c.bank_account_id = _account AND c.cancelled_at IS NULL), to_char(_date, 'DD/MM/YYYY') USING ERRCODE = 'QG023', HINT = 'Datez le mouvement après l''arrêté, ou annulez l''arrêté avec un motif.';
  END IF;
  PERFORM qerp_module_internal.assert_cash_available(_account, _date, _own);$n$);

-- Clôture : une caisse mouvementée dans le mois est attendue arrêtée au dernier jour où elle a bougé, ou après.
SELECT qerp_module_internal.patch_function('public.treasury_close_issues(text)',
$o$  ORDER BY 3, 4;$o$,
$n$  UNION ALL
  SELECT _level, b.id, b.name, 'cash_not_counted', 1, public.treasury_balance_at(b.id, _to), c.last_count, qerp_module_internal.treasury_issue_label('cash_not_counted') FROM b
    CROSS JOIN LATERAL (SELECT max(x.count_date) AS last_count FROM public.cash_counts x WHERE x.bank_account_id = b.id AND x.cancelled_at IS NULL) c
   WHERE b.account_type = 'cash' AND COALESCE(c.last_count, '-infinity'::date) < (SELECT max(t.transaction_date) FROM public.bank_transactions t
           WHERE t.bank_account_id = b.id AND t.transaction_date BETWEEN to_date(_period || '-01', 'YYYY-MM-DD') AND _to)
  ORDER BY 3, 4;$n$);

SELECT public.install_tenant_isolation_triggers();
