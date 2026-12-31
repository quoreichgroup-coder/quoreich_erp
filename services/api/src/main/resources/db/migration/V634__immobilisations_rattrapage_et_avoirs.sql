-- V634 : Immobilisations (audit 76, lot D, constats I1, I2, I4, I5, I7, I8).
-- I1 (E5) : fiche saisie en retard, mois manqués rattrapés au calcul suivant (ou à la sortie), sur une ligne distincte.
-- I2 (E6) : avoir sur une facture immobilisée, coût de la fiche réduit, suite de l'amortissement recalculée.
-- I4 : annulation d'une acquisition contre-passée à la date du reclassement si elle est ouverte, sinon au premier jour ouvert.
-- I5 : montants du registre réservés aux droits « montants des immobilisations » ou « contrôles du grand livre ».
-- I7 : dotations de l'année sur l'exercice de la société. I8 : index de lecture.

-- ─── I1 : rattrapage ───

ALTER TABLE public.depreciation_entries DROP CONSTRAINT depreciation_entries_kind_check;
ALTER TABLE public.depreciation_entries ADD CONSTRAINT depreciation_entries_kind_check CHECK (kind IN ('periodic', 'disposal', 'catch_up'));
ALTER TABLE public.depreciation_entries ADD COLUMN charge_date date;
COMMENT ON COLUMN public.depreciation_entries.charge_date IS
  'V634 : date de la charge quand elle diffère du mois amorti (rattrapage) ; vide = mois amorti';

CREATE INDEX IF NOT EXISTS depreciation_entries_run_idx ON public.depreciation_entries (run_id) WHERE run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS depreciation_entries_journal_idx ON public.depreciation_entries (journal_entry_id) WHERE journal_entry_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS depreciation_entries_tenant_period_idx ON public.depreciation_entries (tenant_id, period_date);
CREATE INDEX IF NOT EXISTS assets_tenant_status_idx ON public.assets (tenant_id, status);
CREATE INDEX IF NOT EXISTS assets_category_idx ON public.assets (category_id) WHERE category_id IS NOT NULL;

-- La période contrôlée est celle de l'écriture : le mois rattrapé est justement clos ou déjà calculé.
SELECT qerp_module_internal.patch_function('public.enforce_fiscal_period()'::regprocedure,
$a$    IF TG_OP = 'INSERT' OR OLD.period_date IS DISTINCT FROM NEW.period_date THEN
      SELECT tenant_id INTO _tenant FROM public.assets WHERE id = NEW.asset_id;
      PERFORM public.assert_fiscal_period_open(_tenant, NEW.period_date, 'ASSETS');$a$,
$b$    IF TG_OP = 'INSERT' OR OLD.period_date IS DISTINCT FROM NEW.period_date THEN
      SELECT tenant_id INTO _tenant FROM public.assets WHERE id = NEW.asset_id;
      PERFORM public.assert_fiscal_period_open(_tenant, COALESCE(NEW.charge_date, NEW.period_date), 'ASSETS');$b$);

-- Un mois ne se calcule plus : calcul déjà comptabilisé, période Immobilisations ou Grand livre close, exercice clos.
CREATE FUNCTION qerp_module_internal.asset_month_settled(_tenant uuid, _month date) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT EXISTS (SELECT 1 FROM public.depreciation_runs r WHERE r.tenant_id = _tenant AND r.status = 'posted' AND r.period = to_char(_month, 'YYYY-MM'))
      OR EXISTS (SELECT 1 FROM public.period_locks p WHERE p.tenant_id = _tenant AND p.period = to_char(_month, 'YYYY-MM')
                    AND p.module IN ('ASSETS', 'GL') AND p.status = 'closed')
      OR EXISTS (SELECT 1 FROM public.fiscal_years y WHERE y.tenant_id = _tenant AND y.status = 'closed'
                    AND (_month + interval '1 month - 1 day')::date BETWEEN y.start_date AND y.end_date)
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.asset_month_settled(uuid, date) FROM PUBLIC;

-- Une dotation par mois manqué : le mois amorti reste lisible, la charge porte la date de l'écriture.
-- Un mois encore ouvert et non calculé n'est pas rattrapé : son propre calcul le portera.
CREATE FUNCTION qerp_module_internal.asset_catch_up(_asset uuid, _before date, _charge date, _entry uuid, _run uuid) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _a public.assets%ROWTYPE; _m date; _amt numeric; _total numeric := 0;
BEGIN
  SELECT * INTO _a FROM public.assets WHERE id = _asset;
  IF _a.in_service_date IS NULL OR _a.status <> 'active' THEN RETURN 0; END IF;
  FOR _m IN
    SELECT g::date FROM generate_series(
        greatest(date_trunc('month', _a.in_service_date), date_trunc('month', _a.opening_date) + interval '1 month'),
        date_trunc('month', _before) - interval '1 month', interval '1 month') g
     WHERE NOT EXISTS (SELECT 1 FROM public.depreciation_entries e WHERE e.asset_id = _asset AND e.period_date = g::date)
       AND qerp_module_internal.asset_month_settled(_a.tenant_id, g::date)
     ORDER BY 1
  LOOP
    SELECT * INTO _a FROM public.assets WHERE id = _asset;
    _amt := public.asset_depreciation_amount(_a, _m);
    CONTINUE WHEN _amt <= 0;
    INSERT INTO public.depreciation_entries (tenant_id, asset_id, period_date, amount, accumulated, net_book_value, journal_entry_id, run_id, kind, charge_date)
    VALUES (_a.tenant_id, _asset, _m, _amt, _a.accumulated_depreciation + _amt, _a.acquisition_cost - _a.accumulated_depreciation - _amt, _entry, _run, 'catch_up', _charge);
    _total := _total + _amt;
  END LOOP;
  RETURN _total;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.asset_catch_up(uuid, date, date, uuid, uuid) FROM PUBLIC;

SELECT qerp_module_internal.patch_function('qerp_module_internal.run_depreciation(text)'::regprocedure,
$a$_n int := 0; _total numeric := 0; _missing text;$a$,
$b$_n int := 0; _total numeric := 0; _missing text; _late numeric; _late_total numeric := 0;$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.run_depreciation(text)'::regprocedure,
$a$pg_temp.dotations (expense uuid, accum uuid, amount numeric) ON COMMIT DROP;$a$,
$b$pg_temp.dotations (expense uuid, accum uuid, amount numeric, late boolean) ON COMMIT DROP;$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.run_depreciation(text)'::regprocedure,
$a$    _amt := public.asset_depreciation_amount((SELECT x FROM public.assets x WHERE x.id = _a.id), _start);
    CONTINUE WHEN _amt <= 0;$a$,
$b$    -- V634 : mois manqués d'une fiche saisie en retard, sur une ligne distincte de l'écriture.
    _late := qerp_module_internal.asset_catch_up(_a.id, _start, _end, _entry, _run);
    IF _late > 0 THEN
      INSERT INTO pg_temp.dotations VALUES (_a.gl_expense_account_id, _a.gl_depreciation_account_id, _late, true);
      _late_total := _late_total + _late; _total := _total + _late;
    END IF;
    _amt := public.asset_depreciation_amount((SELECT x FROM public.assets x WHERE x.id = _a.id), _start);
    IF _late > 0 OR _amt > 0 THEN _n := _n + 1; END IF;
    CONTINUE WHEN _amt <= 0;$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.run_depreciation(text)'::regprocedure,
$a$_amt, _a.accumulated_depreciation + _amt, _a.acquisition_cost - _a.accumulated_depreciation - _amt, _entry, _run);$a$,
$b$_amt, _a.accumulated_depreciation + _late + _amt, _a.acquisition_cost - _a.accumulated_depreciation - _late - _amt, _entry, _run);$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.run_depreciation(text)'::regprocedure,
$a$_a.gl_depreciation_account_id, _amt);
    _n := _n + 1; _total := _total + _amt;$a$,
$b$_a.gl_depreciation_account_id, _amt, false);
    _total := _total + _amt;$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.run_depreciation(text)'::regprocedure,
$a$sum(amount), 0, 'Dotations aux amortissements ' || _period FROM pg_temp.dotations GROUP BY expense;$a$,
$b$sum(amount), 0, CASE WHEN late THEN 'Rattrapage de dotations antérieures ' ELSE 'Dotations aux amortissements ' END || _period
    FROM pg_temp.dotations GROUP BY expense, late;$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.run_depreciation(text)'::regprocedure,
$a$0, sum(amount), 'Amortissements ' || _period FROM pg_temp.dotations GROUP BY accum;$a$,
$b$0, sum(amount), CASE WHEN late THEN 'Rattrapage d''amortissements antérieurs ' ELSE 'Amortissements ' END || _period
    FROM pg_temp.dotations GROUP BY accum, late;$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.run_depreciation(text)'::regprocedure,
$a$RETURN jsonb_build_object('immobilisations', _n, 'total', _total, 'ecriture', _entry);$a$,
$b$RETURN jsonb_build_object('immobilisations', _n, 'total', _total, 'rattrapage', _late_total, 'ecriture', _entry);$b$);

-- Sortie d'une fiche saisie en retard : sans rattrapage ici, le mois précédent déjà calculé rendait la cession impossible.
CREATE FUNCTION qerp_module_internal.asset_catch_up_before_exit(_asset uuid, _date date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _a public.assets%ROWTYPE; _c public.asset_categories%ROWTYPE; _entry uuid; _amount numeric;
BEGIN
  SELECT * INTO _a FROM public.assets WHERE id = _asset;
  SELECT * INTO _c FROM public.asset_categories WHERE id = _a.category_id;
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_a.tenant_id, 'JE-AMORT-' || to_char(_date, 'YYYYMMDD') || '-' || substr(gen_random_uuid()::text, 1, 6), _date,
          'Rattrapage de dotations avant la sortie de ' || _a.asset_code, 'depreciation', 'draft', auth.uid())
  RETURNING id INTO _entry;
  _amount := qerp_module_internal.asset_catch_up(_asset, _date, _date, _entry, NULL);
  IF _amount = 0 THEN
    DELETE FROM public.journal_entries WHERE id = _entry;
    RETURN;
  END IF;
  PERFORM public.assert_fiscal_period_open(_a.tenant_id, _date, 'ASSETS');
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES
    (_entry, _c.gl_expense_account_id, _amount, 0, 'Rattrapage de dotations antérieures'),
    (_entry, _c.gl_depreciation_account_id, 0, _amount, 'Rattrapage d''amortissements antérieurs');
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.asset_catch_up_before_exit(uuid, date) FROM PUBLIC;

SELECT qerp_module_internal.patch_function((SELECT oid::regprocedure FROM pg_proc WHERE pronamespace = 'qerp_module_internal'::regnamespace AND proname = 'dispose_asset'),
$a$  IF EXISTS (SELECT 1 FROM public.depreciation_entries WHERE asset_id = _a.id AND period_date >= _start) THEN$a$,
$b$  PERFORM qerp_module_internal.asset_catch_up_before_exit(_a.id, _date);
  SELECT * INTO _a FROM public.assets WHERE id = _asset AND tenant_id = _tenant;
  IF EXISTS (SELECT 1 FROM public.depreciation_entries WHERE asset_id = _a.id AND period_date >= _start) THEN$b$);
SELECT qerp_module_internal.patch_function((SELECT oid::regprocedure FROM pg_proc WHERE pronamespace = 'qerp_module_internal'::regnamespace AND proname = 'dispose_asset_from_ar_line_public_body'),
$a$  IF EXISTS(SELECT 1 FROM public.depreciation_entries e WHERE e.asset_id=_asset AND e.period_date>=_start) THEN$a$,
$b$  PERFORM qerp_module_internal.asset_catch_up_before_exit(_asset, _src.invoice_date);
  SELECT a.* INTO _a FROM public.assets a WHERE a.id=_asset AND a.tenant_id=_tenant;
  IF EXISTS(SELECT 1 FROM public.depreciation_entries e WHERE e.asset_id=_asset AND e.period_date>=_start) THEN$b$);

-- ─── I2 : avoir fournisseur sur une facture immobilisée ───

CREATE TABLE public.asset_cost_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES public.assets(id) ON DELETE CASCADE,
  ap_credit_note_id uuid NOT NULL REFERENCES public.ap_credit_notes(id),
  adjustment_date date NOT NULL,
  amount numeric(18,2) NOT NULL CHECK (amount > 0),
  depreciation_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (depreciation_amount >= 0),
  reclass_entry_id uuid REFERENCES public.journal_entries(id),
  depreciation_entry_id uuid REFERENCES public.journal_entries(id),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (asset_id, ap_credit_note_id)
);
COMMENT ON TABLE public.asset_cost_adjustments IS
  'V634 : réduction du coût d''une immobilisation par un avoir fournisseur, et amortissement repris si le cumul dépasse la nouvelle base ; écrit par les fonctions seulement';
CREATE INDEX asset_cost_adjustments_credit_idx ON public.asset_cost_adjustments (ap_credit_note_id);
CREATE INDEX asset_cost_adjustments_tenant_idx ON public.asset_cost_adjustments (tenant_id, adjustment_date);
CREATE INDEX asset_cost_adjustments_reclass_idx ON public.asset_cost_adjustments (reclass_entry_id) WHERE reclass_entry_id IS NOT NULL;
CREATE INDEX asset_cost_adjustments_depreciation_idx ON public.asset_cost_adjustments (depreciation_entry_id) WHERE depreciation_entry_id IS NOT NULL;
ALTER TABLE public.asset_cost_adjustments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture montants habilitée" ON public.asset_cost_adjustments FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.company_module_active('FixedAssets'))
         AND (SELECT public.has_permission(auth.uid(), 'assets.view_sensitive')));
CREATE POLICY company_module_read ON public.asset_cost_adjustments AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Assets')));
CREATE POLICY company_module_insert ON public.asset_cost_adjustments AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Assets')));
CREATE POLICY company_module_update ON public.asset_cost_adjustments AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Assets'))) WITH CHECK ((SELECT public.company_module_active('Assets')));
CREATE POLICY company_module_delete ON public.asset_cost_adjustments AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Assets')));
REVOKE ALL ON public.asset_cost_adjustments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.asset_cost_adjustments TO authenticated;

-- Cumul de la fiche = reprise + dotations − amortissements repris par un avoir.
CREATE OR REPLACE FUNCTION public.refresh_asset_depreciation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _id uuid := COALESCE(NEW.asset_id, OLD.asset_id); _done numeric;
BEGIN
  SELECT COALESCE((SELECT sum(e.amount) FROM public.depreciation_entries e WHERE e.asset_id = _id), 0)
       - COALESCE((SELECT sum(x.depreciation_amount) FROM public.asset_cost_adjustments x WHERE x.asset_id = _id), 0) INTO _done;
  UPDATE public.assets a SET
    accumulated_depreciation = a.opening_accumulated + _done,
    net_book_value = a.acquisition_cost - a.opening_accumulated - _done,
    status = CASE WHEN a.status = 'disposed' THEN 'disposed'
                  WHEN a.acquisition_cost - a.opening_accumulated - _done <= a.salvage_value THEN 'fully_depreciated' ELSE 'active' END
   WHERE a.id = _id;
  RETURN NULL;
END $function$;
CREATE TRIGGER trg_refresh_asset_cost_adjustment AFTER INSERT OR UPDATE OR DELETE ON public.asset_cost_adjustments
  FOR EACH ROW EXECUTE FUNCTION public.refresh_asset_depreciation();

-- Après un avoir, la valeur restante s'étale sur la durée restante ; avant sa date, l'ancien coût reste la base.
SELECT qerp_module_internal.patch_function('public.asset_depreciation_amount(assets, date, date)'::regprocedure,
$a$  _base numeric := _a.acquisition_cost - _a.salvage_value;
$a$,
$b$  _cost numeric := _a.acquisition_cost + COALESCE((SELECT sum(x.amount) FROM public.asset_cost_adjustments x WHERE x.asset_id = _a.id AND x.adjustment_date > _end), 0);
  _adjusted boolean := EXISTS (SELECT 1 FROM public.asset_cost_adjustments x WHERE x.asset_id = _a.id AND x.adjustment_date <= _end);
  _base numeric := _cost - _a.salvage_value;
$b$);
SELECT qerp_module_internal.patch_function('public.asset_depreciation_amount(assets, date, date)'::regprocedure,
$a$e.asset_id = _a.id AND e.period_date < _start), 0);$a$,
$b$e.asset_id = _a.id AND e.period_date < _start), 0)
    - COALESCE((SELECT sum(x.depreciation_amount) FROM public.asset_cost_adjustments x WHERE x.asset_id = _a.id AND x.adjustment_date <= _end), 0);$b$);
SELECT qerp_module_internal.patch_function('public.asset_depreciation_amount(assets, date, date)'::regprocedure,
$a$trunc(least(_left, _base - _a.accumulated_depreciation), 2);$a$,
$b$trunc(least(_left, _a.acquisition_cost - _a.salvage_value - _a.accumulated_depreciation), 2);$b$);
SELECT qerp_module_internal.patch_function('public.asset_depreciation_amount(assets, date, date)'::regprocedure,
$a$greatest((_a.acquisition_cost - _done) * _coef$a$, $b$greatest((_cost - _done) * _coef$b$);
SELECT qerp_module_internal.patch_function('public.asset_depreciation_amount(assets, date, date)'::regprocedure,
$a$    _monthly := _base / _a.useful_life_months;$a$,
$b$    _monthly := CASE WHEN _adjusted THEN _left / _remaining ELSE _base / _a.useful_life_months END;$b$);

SELECT qerp_module_internal.patch_function('public.get_asset_depreciation_plan_internal(uuid)'::regprocedure,
$a$    SELECT m.period_date, m.charge, _a.opening_accumulated + sum(m.charge) OVER (ORDER BY m.period_date) AS accumulated
      FROM monthly m$a$,
$b$    SELECT m.period_date, m.charge, _a.opening_accumulated + sum(m.charge) OVER (ORDER BY m.period_date) - x.depreciation AS accumulated,
           _a.acquisition_cost + x.later AS cost
      FROM monthly m CROSS JOIN LATERAL (
        SELECT COALESCE(sum(c.depreciation_amount) FILTER (WHERE c.adjustment_date <= (m.period_date + interval '1 month - 1 day')::date), 0) AS depreciation,
               COALESCE(sum(c.amount) FILTER (WHERE c.adjustment_date > (m.period_date + interval '1 month - 1 day')::date), 0) AS later
          FROM public.asset_cost_adjustments c WHERE c.asset_id = _asset) x$b$);
SELECT qerp_module_internal.patch_function('public.get_asset_depreciation_plan_internal(uuid)'::regprocedure,
$a$'openingNBV', _a.acquisition_cost - b.accumulated + b.charge,$a$, $b$'openingNBV', b.cost - b.accumulated + b.charge,$b$);
SELECT qerp_module_internal.patch_function('public.get_asset_depreciation_plan_internal(uuid)'::regprocedure,
$a$'closingNBV', _a.acquisition_cost - b.accumulated, 'origin', 'posted')$a$, $b$'closingNBV', b.cost - b.accumulated, 'origin', 'posted')$b$);
SELECT qerp_module_internal.patch_function('public.get_asset_depreciation_plan_internal(uuid)'::regprocedure,
$a$    _a.opening_accumulated + COALESCE(sum(b.charge), 0),$a$,
$b$    _a.opening_accumulated + COALESCE(sum(b.charge), 0)
      - COALESCE((SELECT sum(c.depreciation_amount) FROM public.asset_cost_adjustments c WHERE c.asset_id = _asset), 0),$b$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.asset_depreciation_gaps(uuid, text)'::regprocedure,
$a$e.asset_id = a.id AND e.period_date < p.d_from), 0) AS remaining) d$a$,
$b$e.asset_id = a.id AND e.period_date < p.d_from), 0)
        + COALESCE((SELECT SUM(x.depreciation_amount) FROM public.asset_cost_adjustments x WHERE x.asset_id = a.id), 0) AS remaining) d$b$);

-- Le calcul d'un mois qu'un avoir a déjà corrigé ne se retire plus : le cumul deviendrait négatif.
SELECT qerp_module_internal.patch_function('qerp_module_internal.reverse_last_depreciation(text)'::regprocedure,
$a$  -- V454 : la période Immobilisations du calcul doit être ouverte$a$,
$b$  IF EXISTS (SELECT 1 FROM public.depreciation_entries e JOIN public.asset_cost_adjustments x ON x.asset_id = e.asset_id
              WHERE e.run_id = _r.id AND x.depreciation_amount > 0) THEN
    RAISE EXCEPTION 'Un avoir fournisseur a repris une partie des amortissements d''une immobilisation du calcul : contre-passation refusée' USING ERRCODE = 'QG025';
  END IF;
  -- V454 : la période Immobilisations du calcul doit être ouverte$b$);

-- Le coût issu d'une facture reste figé, sauf pour l'avoir de cette facture.
SELECT qerp_module_internal.patch_function('public.guard_asset_acquisition()'::regprocedure,
$a$     OR (OLD.source_ap_invoice_line_id IS NOT NULL
       AND$a$,
$b$     OR (OLD.source_ap_invoice_line_id IS NOT NULL
       AND NOT (current_setting('qerp.asset_credit', true) IS NOT DISTINCT FROM 'on' AND current_user NOT IN ('authenticated', 'anon', 'qerp_api'))
       AND$b$);
SELECT qerp_module_internal.patch_function('public.guard_asset_acquisition_journal()'::regprocedure,
$a$    WHERE x.consolidated_entry_id = OLD.id AND x.tenant_id = OLD.tenant_id
  ) THEN$a$,
$b$    WHERE x.consolidated_entry_id = OLD.id AND x.tenant_id = OLD.tenant_id
  ) OR EXISTS (
    SELECT 1 FROM public.asset_cost_adjustments c WHERE c.tenant_id = OLD.tenant_id AND OLD.id IN (c.reclass_entry_id, c.depreciation_entry_id)
  ) THEN$b$);

-- La fiche suit ce que l'avoir a crédité au compte d'immobilisation, au prorata des lignes de la facture.
-- Part réceptionnée (FNP) : l'avoir a crédité les achats, elle est reclassée vers le compte d'immobilisation.
CREATE FUNCTION qerp_module_internal.apply_ap_credit_to_assets(_credit uuid, _only_line uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _cn public.ap_credit_notes%ROWTYPE; _inv public.ap_invoices%ROWTYPE; _purchases uuid; _l record; _s record; _c public.asset_categories%ROWTYPE;
  _new numeric; _salvage numeric; _cut numeric; _dep numeric; _dep_total numeric; _done numeric; _reclass uuid; _dep_entry uuid;
BEGIN
  SELECT * INTO _cn FROM public.ap_credit_notes WHERE id = _credit;
  IF _cn.invoice_id IS NULL OR _cn.subtotal <= 0
     OR NOT EXISTS (SELECT 1 FROM public.assets a JOIN public.ap_invoice_lines l ON l.id = a.source_ap_invoice_line_id
                     WHERE l.invoice_id = _cn.invoice_id AND a.tenant_id = _cn.tenant_id) THEN RETURN; END IF;
  SELECT * INTO _inv FROM public.ap_invoices WHERE id = _cn.invoice_id;
  _purchases := public.posting_account_for(_cn.tenant_id, 'PURCHASES', public.supplier_account_set(_inv.supplier_id));
  FOR _l IN
    WITH parts AS (
      SELECT l.id, false AS received, COALESCE(l.expense_account_id, _purchases) AS account_id, l.net_amount - least(COALESCE(l.grni_cleared, 0), l.net_amount) AS w
        FROM public.ap_invoice_lines l WHERE l.invoice_id = _cn.invoice_id
      UNION ALL
      SELECT l.id, true, _purchases, least(l.grni_cleared, l.net_amount) FROM public.ap_invoice_lines l WHERE l.invoice_id = _cn.invoice_id AND l.grni_cleared > 0
    ), credited AS (
      SELECT jl.account_id, sum(jl.credit) AS amount FROM public.journal_lines jl WHERE jl.entry_id = _cn.journal_entry_id AND jl.credit > 0 GROUP BY 1
    ), shared AS (
      SELECT p.id, p.received, c.amount, round(c.amount * p.w / sum(p.w) OVER (PARTITION BY p.account_id), 2) AS part,
             p.account_id, row_number() OVER (PARTITION BY p.account_id ORDER BY p.w DESC, p.id, p.received) AS rn
        FROM parts p JOIN credited c ON c.account_id = p.account_id WHERE p.w > 0
    ), exact AS (
      SELECT s.id, s.received, s.part + CASE WHEN s.rn = 1 THEN s.amount - sum(s.part) OVER (PARTITION BY s.account_id) ELSE 0 END AS part FROM shared s
    )
    SELECT e.id, sum(e.part) AS cut, COALESCE(sum(e.part) FILTER (WHERE e.received), 0) AS received FROM exact e
     WHERE (_only_line IS NULL OR e.id = _only_line)
       AND EXISTS (SELECT 1 FROM public.assets a WHERE a.source_ap_invoice_line_id = e.id AND a.status <> 'disposed')
     GROUP BY e.id HAVING sum(e.part) > 0 ORDER BY e.id
  LOOP
    _done := 0; _dep_total := 0; _reclass := NULL; _dep_entry := NULL; _c := NULL;
    FOR _s IN
      SELECT a.*, round(_l.cut * a.acquisition_cost / sum(a.acquisition_cost) OVER (), 2) AS part, row_number() OVER (ORDER BY a.source_unit_no) AS rn, count(*) OVER () AS n
        FROM public.assets a WHERE a.source_ap_invoice_line_id = _l.id AND a.tenant_id = _cn.tenant_id AND a.acquisition_cost > 0 ORDER BY a.source_unit_no
    LOOP
      _cut := least(CASE WHEN _s.rn = _s.n THEN _l.cut - _done ELSE _s.part END, _s.acquisition_cost);
      _done := _done + _cut;
      CONTINUE WHEN _cut <= 0 OR _s.status = 'disposed'
        OR EXISTS (SELECT 1 FROM public.asset_cost_adjustments x WHERE x.asset_id = _s.id AND x.ap_credit_note_id = _credit);
      IF _c.id IS NULL THEN SELECT * INTO _c FROM public.asset_categories WHERE id = _s.category_id; END IF;
      _new := _s.acquisition_cost - _cut; _salvage := least(_s.salvage_value, _new);
      _dep := greatest(_s.accumulated_depreciation - (_new - _salvage), 0);
      _dep_total := _dep_total + _dep;
      PERFORM set_config('qerp.asset_credit', 'on', true);
      UPDATE public.assets SET acquisition_cost = _new, salvage_value = _salvage WHERE id = _s.id;
      PERFORM set_config('qerp.asset_credit', 'off', true);
      INSERT INTO public.asset_cost_adjustments (tenant_id, asset_id, ap_credit_note_id, adjustment_date, amount, depreciation_amount, created_by)
      VALUES (_cn.tenant_id, _s.id, _credit, _cn.credit_date, _cut, _dep, auth.uid());
    END LOOP;
    CONTINUE WHEN _c.id IS NULL;
    IF _l.received > 0 THEN
      _reclass := public.post_two_line_entry_as(_cn.tenant_id, _cn.credit_date, 'asset_acquisition',
        'Avoir ' || _cn.credit_note_number || ' : part réceptionnée retirée du coût des immobilisations',
        _purchases, _c.gl_asset_account_id, _l.received, _cn.created_by, public.line_effective_analytics('AP', _l.id));
    END IF;
    IF _dep_total > 0 THEN
      _dep_entry := public.post_two_line_entry_as(_cn.tenant_id, _cn.credit_date, 'depreciation',
        'Avoir ' || _cn.credit_note_number || ' : amortissements repris au-delà du nouveau coût',
        _c.gl_depreciation_account_id, _c.gl_expense_account_id, _dep_total, _cn.created_by);
    END IF;
    UPDATE public.asset_cost_adjustments x SET reclass_entry_id = _reclass, depreciation_entry_id = CASE WHEN x.depreciation_amount > 0 THEN _dep_entry END
      FROM public.assets a WHERE a.id = x.asset_id AND a.source_ap_invoice_line_id = _l.id AND x.ap_credit_note_id = _credit
       AND (_reclass IS NOT NULL OR _dep_entry IS NOT NULL);
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.apply_ap_credit_to_assets(uuid, uuid) FROM PUBLIC;

SELECT qerp_module_internal.patch_function((SELECT oid::regprocedure FROM pg_proc WHERE pronamespace = 'qerp_module_internal'::regnamespace AND proname = 'create_ap_credit_note'),
$a$  -- V574 : un avoir de prix reprend l'écart passé au stock ; un retour a déjà sorti la marchandise.$a$,
$b$  PERFORM qerp_module_internal.apply_ap_credit_to_assets(_id);
  -- V574 : un avoir de prix reprend l'écart passé au stock ; un retour a déjà sorti la marchandise.$b$);

-- Fiche créée après l'avoir : le coût de la ligne, puis les avoirs déjà émis.
SELECT qerp_module_internal.patch_function('public.create_asset_from_ap_line(uuid, uuid, date, boolean)'::regprocedure,
$a$  _created jsonb := '[]'::jsonb;
$a$, $b$  _created jsonb := '[]'::jsonb;
  _credit uuid;
$b$);
SELECT qerp_module_internal.patch_function('public.create_asset_from_ap_line(uuid, uuid, date, boolean)'::regprocedure,
$a$  RETURN jsonb_build_object('id', _created->0->>'id', 'asset_code', _created->0->>'asset_code', 'assets', _created);$a$,
$b$  FOR _credit IN SELECT n.id FROM public.ap_credit_notes n WHERE n.invoice_id = _src.invoice_id AND n.tenant_id = _tenant ORDER BY n.credit_date, n.created_at LOOP
    PERFORM qerp_module_internal.apply_ap_credit_to_assets(_credit, _line);
  END LOOP;
  RETURN jsonb_build_object('id', _created->0->>'id', 'asset_code', _created->0->>'asset_code', 'assets', _created);$b$);

-- ─── I4, et reclassements d'avoir d'une création annulée ───
SELECT qerp_module_internal.patch_function('public.cancel_asset_acquisition(uuid, text)'::regprocedure,
$a$  _codes jsonb := '[]'::jsonb;
$a$, $b$  _codes jsonb := '[]'::jsonb;
  _credits uuid[];
  _undo record;
$b$);
SELECT qerp_module_internal.patch_function('public.cancel_asset_acquisition(uuid, text)'::regprocedure,
$a$  DELETE FROM public.assets a WHERE$a$,
$b$  SELECT array_agg(DISTINCT x.reclass_entry_id) INTO _credits FROM public.asset_cost_adjustments x JOIN public.assets a ON a.id = x.asset_id
   WHERE a.source_ap_invoice_line_id = _first.source_ap_invoice_line_id AND x.reclass_entry_id IS NOT NULL;
  DELETE FROM public.assets a WHERE$b$);
SELECT qerp_module_internal.patch_function('public.cancel_asset_acquisition(uuid, text)'::regprocedure,
$a$  IF _reclass IS NOT NULL THEN
    PERFORM qerp_module_internal.reverse_journal_entry(_reclass, CURRENT_DATE, 'Annulation de l''immobilisation : ' || _reason_text);
  END IF;$a$,
$b$  -- À la date du reclassement si elle est ouverte : la fiche disparaît du registre à toutes les dates, l'écriture aussi.
  FOR _undo IN SELECT j.id, j.entry_date FROM public.journal_entries j
                WHERE j.id = _reclass OR j.id = ANY (COALESCE(_credits, '{}'::uuid[])) ORDER BY j.entry_date, j.id LOOP
    PERFORM qerp_module_internal.reverse_journal_entry(_undo.id, public.ap_first_open_date(_tenant, _undo.entry_date), 'Annulation de l''immobilisation : ' || _reason_text);
  END LOOP;$b$);

-- ─── Registre à une date (I2, I5) ───
SELECT qerp_module_internal.patch_function('public.asset_register_accounts(date)'::regprocedure,
$a$    SELECT a.category_id, a.acquisition_cost AS gross,
           a.opening_accumulated + COALESCE(($a$,
$b$    SELECT a.category_id,
           a.acquisition_cost + COALESCE((SELECT SUM(x.amount) FROM public.asset_cost_adjustments x WHERE x.asset_id = a.id AND x.adjustment_date > _as_of), 0) AS gross,
           a.opening_accumulated - COALESCE((SELECT SUM(x.depreciation_amount) FROM public.asset_cost_adjustments x WHERE x.asset_id = a.id AND x.adjustment_date <= _as_of), 0) + COALESCE(($b$);
SELECT qerp_module_internal.patch_function('public.asset_register_accounts(date)'::regprocedure,
$a$WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id WHERE public.company_module_active('FixedAssets')),$a$,
$b$WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id,
                    public.has_permission(auth.uid(), 'assets.view_sensitive') OR public.has_permission(auth.uid(), 'accounting.controls') AS visible
              WHERE public.company_module_active('FixedAssets')),$b$);
SELECT qerp_module_internal.patch_function('public.asset_register_accounts(date)'::regprocedure,
$a$g.code, COALESCE(SUM(r.gross), 0)$a$, $b$g.code, CASE WHEN bool_and(t.visible) THEN COALESCE(SUM(r.gross), 0) END$b$);
SELECT qerp_module_internal.patch_function('public.asset_register_accounts(date)'::regprocedure,
$a$g.code, COALESCE(SUM(r.accumulated), 0)$a$, $b$g.code, CASE WHEN bool_and(t.visible) THEN COALESCE(SUM(r.accumulated), 0) END$b$);

SELECT qerp_module_internal.patch_function('public.gl_subledger_reconciliation(date)'::regprocedure,
$a$         CASE WHEN f.gaps = 0 THEN 'pass' WHEN f.gaps_after_pending = 0 THEN 'pending' ELSE 'warning' END,
         CASE WHEN f.gaps = 0 THEN 'Registre et comptes$a$,
$b$         CASE WHEN f.subledger IS NULL THEN 'info' WHEN f.gaps = 0 THEN 'pass' WHEN f.gaps_after_pending = 0 THEN 'pending' ELSE 'warning' END,
         CASE WHEN f.subledger IS NULL THEN 'Montants du registre réservés : droit « montants des immobilisations » ou « contrôles du grand livre » requis.'
              WHEN f.gaps = 0 THEN 'Registre et comptes$b$);

SELECT qerp_module_internal.patch_function('public.get_asset_reporting_internal(date, date)'::regprocedure,
$a$SELECT date_trunc('month', d.period_date)::date AS period,$a$, $b$SELECT date_trunc('month', COALESCE(d.charge_date, d.period_date))::date AS period,$b$);
SELECT qerp_module_internal.patch_function('public.get_asset_reporting_internal(date, date)'::regprocedure,
$a$WHERE d.tenant_id = _tenant AND d.period_date BETWEEN _from AND _to GROUP BY 1$a$,
$b$WHERE d.tenant_id = _tenant AND COALESCE(d.charge_date, d.period_date) BETWEEN _from AND _to GROUP BY 1$b$);
SELECT qerp_module_internal.patch_function('public.get_asset_reporting_internal(date, date)'::regprocedure,
$a$SELECT COALESCE(sum(a.acquisition_cost), 0) AS gross,
        COALESCE(sum(a.opening_accumulated + COALESCE(($a$,
$b$SELECT COALESCE(sum(a.acquisition_cost + COALESCE((SELECT sum(x.amount) FROM public.asset_cost_adjustments x
                                                          WHERE x.asset_id = a.id AND x.adjustment_date > m.closing_date), 0)), 0) AS gross,
        COALESCE(sum(a.opening_accumulated - COALESCE((SELECT sum(x.depreciation_amount) FROM public.asset_cost_adjustments x
                                                        WHERE x.asset_id = a.id AND x.adjustment_date <= m.closing_date), 0) + COALESCE(($b$);
SELECT qerp_module_internal.patch_function('public.get_asset_reporting_internal(date, date)'::regprocedure,
$a$AND e.period_date <= m.closing_date$a$, $b$AND COALESCE(e.charge_date, e.period_date) <= m.closing_date$b$);

-- ─── I7 : exercice de la société, année civile sans exercice défini ───
SELECT qerp_module_internal.patch_function('public.asset_kpis_view_rows()'::regprocedure,
$a$d.period_date >= date_trunc('year'::text, CURRENT_DATE::timestamp with time zone)::date AND d.period_date <= CURRENT_DATE)$a$,
$b$COALESCE(d.charge_date, d.period_date) >= COALESCE((SELECT y.start_date FROM public.fiscal_years y WHERE y.tenant_id = a.tenant_id AND CURRENT_DATE BETWEEN y.start_date AND y.end_date),
                      date_trunc('year', CURRENT_DATE)::date) AND COALESCE(d.charge_date, d.period_date) <= (date_trunc('month', CURRENT_DATE) + interval '1 month - 1 day')::date)$b$);

SELECT public.install_tenant_isolation_triggers();
