-- V515 : rapprochement groupé, automatique, et écarts (audit 69, lot B ; décisions D1 et D3 du propriétaire, 27/12/2026).
-- Un rapprochement réunit une ligne et plusieurs mouvements, ou un mouvement et plusieurs lignes. Ses deux côtés sont
-- toujours égaux : l'écart toléré est comptabilisé, l'écart plus grand est refusé.

ALTER TABLE public.treasury_settings
  ADD COLUMN auto_match_statements boolean NOT NULL DEFAULT true,
  ADD COLUMN match_difference_account_id uuid REFERENCES public.gl_accounts(id);
COMMENT ON COLUMN public.treasury_settings.auto_match_statements IS 'Rapprocher automatiquement à l''import d''un relevé et à l''enregistrement d''un mouvement (V515)';
COMMENT ON COLUMN public.treasury_settings.match_difference_account_id IS 'Compte des écarts de rapprochement, dans la limite de match_amount_tolerance (V515)';

CREATE TABLE public.bank_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  bank_account_id uuid NOT NULL REFERENCES public.bank_accounts(id) ON DELETE CASCADE,
  method text NOT NULL CHECK (method IN ('auto', 'manual', 'posted')),
  difference numeric NOT NULL DEFAULT 0,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.bank_matches IS 'Rapprochements ligne(s) de relevé / mouvement(s) de trésorerie (V515) : écrits par les seules fonctions';
CREATE INDEX bank_matches_account_idx ON public.bank_matches (bank_account_id);
ALTER TABLE public.bank_matches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.bank_matches FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.bank_matches AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_insert ON public.bank_matches AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_update ON public.bank_matches AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Treasury'))) WITH CHECK ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_delete ON public.bank_matches AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Treasury')));
REVOKE ALL ON public.bank_matches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bank_matches TO authenticated;

ALTER TABLE public.bank_statement_lines ADD COLUMN match_id uuid REFERENCES public.bank_matches(id), ADD COLUMN auto_excluded boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.bank_statement_lines.auto_excluded IS 'Rapprochement défait par un utilisateur : l''automatisme ne le refait pas (V515)';
ALTER TABLE public.bank_transactions ADD COLUMN match_id uuid REFERENCES public.bank_matches(id);
CREATE INDEX bank_statement_lines_match_idx ON public.bank_statement_lines (match_id) WHERE match_id IS NOT NULL;
CREATE INDEX bank_transactions_match_idx ON public.bank_transactions (match_id) WHERE match_id IS NOT NULL;
CREATE INDEX bank_transactions_open_idx ON public.bank_transactions (bank_account_id, transaction_date) WHERE NOT is_reconciled;
COMMENT ON COLUMN public.bank_statement_lines.matched_transaction_id IS 'Premier mouvement du rapprochement ; la liste complète se lit par match_id (V515)';
-- Plusieurs lignes peuvent citer un même mouvement ; l'unicité est désormais celle du rapprochement.
DROP INDEX public.bank_statement_lines_one_match;
DROP TRIGGER trg_bsl_match_sync ON public.bank_statement_lines;
DROP FUNCTION public.trg_bsl_match_sync();

-- Rapprochements existants : une ligne, un mouvement. Un écart ancien reste visible dans « difference ».
ALTER TABLE public.bank_statement_lines DISABLE TRIGGER USER;
ALTER TABLE public.bank_transactions DISABLE TRIGGER USER;
INSERT INTO public.bank_matches (id, tenant_id, bank_account_id, method, difference, created_by, created_at)
SELECT l.id, l.tenant_id, t.bank_account_id, CASE WHEN t.source = 'statement' THEN 'posted' ELSE 'manual' END, l.amount - t.amount, l.matched_by, COALESCE(l.matched_at, l.created_at)
  FROM public.bank_statement_lines l JOIN public.bank_transactions t ON t.id = l.matched_transaction_id;
UPDATE public.bank_transactions t SET match_id = l.id FROM public.bank_statement_lines l WHERE l.matched_transaction_id = t.id;
UPDATE public.bank_statement_lines SET match_id = id WHERE matched_transaction_id IS NOT NULL;
ALTER TABLE public.bank_statement_lines ENABLE TRIGGER USER;
ALTER TABLE public.bank_transactions ENABLE TRIGGER USER;

-- Lignes de relevé : écrites par les seules fonctions.
DROP POLICY "Import habilité" ON public.bank_statement_lines;
DROP POLICY "Rapprochement habilité" ON public.bank_statement_lines;
DROP POLICY "Suppression habilitée" ON public.bank_statement_lines;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.bank_statement_lines FROM PUBLIC, anon, authenticated;

ALTER TABLE public.bank_transactions DROP CONSTRAINT bank_transactions_source_check;
ALTER TABLE public.bank_transactions ADD CONSTRAINT bank_transactions_source_check
  CHECK (source IN ('manual', 'payment', 'advance', 'refund', 'transfer', 'statement', 'expense', 'payroll', 'ledger', 'difference'));

-- Le compte d'écart est un compte de charge ou de produit utilisable, jamais un compte de tiers ou de trésorerie.
CREATE FUNCTION public.guard_treasury_setting_accounts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _a uuid;
BEGIN
  FOREACH _a IN ARRAY ARRAY[NEW.match_difference_account_id] LOOP
    CONTINUE WHEN _a IS NULL;
    IF NOT EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.id = _a AND g.tenant_id = NEW.tenant_id AND g.is_active AND NOT COALESCE(g.is_header, false)
                    AND g.account_type IN ('expense', 'revenue')) THEN
      RAISE EXCEPTION 'Compte d''écart : choisir un compte de charge ou de produit actif et imputable de la société' USING ERRCODE = 'QG023';
    END IF;
  END LOOP;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_treasury_setting_accounts() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_treasury_setting_accounts BEFORE INSERT OR UPDATE ON public.treasury_settings
  FOR EACH ROW EXECUTE FUNCTION public.guard_treasury_setting_accounts();

-- ─── Cœur : un rapprochement équilibré ───
CREATE FUNCTION qerp_module_internal.bank_match_create(_lines uuid[], _movements uuid[], _method text, _allow_difference boolean) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _tenant uuid; _account uuid; _nl integer; _nm integer; _sl numeric; _sm numeric; _d date; _diff numeric;
  _s public.treasury_settings%ROWTYPE; _b public.bank_accounts%ROWTYPE; _bank_gl uuid; _entry uuid; _mvt uuid; _id uuid; _movs uuid[] := _movements;
BEGIN
  IF COALESCE(cardinality(_lines), 0) = 0 OR COALESCE(cardinality(_movements), 0) = 0 THEN
    RAISE EXCEPTION 'Choisir au moins une ligne de relevé et un mouvement' USING ERRCODE = 'QG023';
  END IF;
  IF cardinality(_lines) > 1 AND cardinality(_movements) > 1 THEN
    RAISE EXCEPTION 'Rapprocher une ligne avec plusieurs mouvements, ou un mouvement avec plusieurs lignes' USING ERRCODE = 'QG023';
  END IF;
  SELECT s.tenant_id, s.bank_account_id INTO _tenant, _account FROM public.bank_statement_lines l JOIN public.bank_statements s ON s.id = l.statement_id WHERE l.id = _lines[1];
  -- Le compte sert de verrou : deux rapprochements simultanés ne prennent pas le même mouvement.
  SELECT * INTO _b FROM public.bank_accounts WHERE id = _account FOR UPDATE;
  SELECT count(*), sum(l.amount), max(l.line_date) INTO _nl, _sl, _d FROM public.bank_statement_lines l JOIN public.bank_statements s ON s.id = l.statement_id
   WHERE l.id = ANY (_lines) AND s.bank_account_id = _account AND s.status = 'imported' AND l.match_id IS NULL;
  IF _nl <> cardinality(_lines) THEN RAISE EXCEPTION 'Ligne de relevé introuvable, déjà rapprochée ou d''un autre compte' USING ERRCODE = 'QG023'; END IF;
  SELECT count(*), sum(t.amount) INTO _nm, _sm FROM public.bank_transactions t
   WHERE t.id = ANY (_movements) AND t.bank_account_id = _account AND NOT t.is_reconciled AND t.match_id IS NULL AND t.reversal_of IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.bank_transactions r WHERE r.reversal_of = t.id);
  IF _nm <> cardinality(_movements) THEN RAISE EXCEPTION 'Mouvement introuvable, déjà rapproché, annulé ou d''un autre compte' USING ERRCODE = 'QG023'; END IF;

  _diff := round(_sl - _sm, 2);
  IF _diff <> 0 THEN
    SELECT * INTO _s FROM public.treasury_settings WHERE tenant_id = _tenant;
    IF NOT _allow_difference OR abs(_diff) > COALESCE(_s.match_amount_tolerance, 0) THEN
      RAISE EXCEPTION 'Montants différents : relevé %, mouvement(s) %, écart %. Tolérance de la société : %', round(_sl, 2), round(_sm, 2), _diff, COALESCE(_s.match_amount_tolerance, 0)
        USING ERRCODE = 'QG023', HINT = 'Ajoutez les mouvements manquants, ou comptabilisez la ligne avec sa vraie contrepartie.';
    END IF;
    IF _s.match_difference_account_id IS NULL THEN
      RAISE EXCEPTION 'Écart de % : choisissez d''abord le compte des écarts de rapprochement (Trésorerie → Paramètres)', _diff USING ERRCODE = 'QG023';
    END IF;
    _bank_gl := public.treasury_gl_account(_tenant, _account, NULL);
    _entry := public.post_two_line_entry(_tenant, _d, 'treasury', 'Écart de rapprochement — ' || _b.name,
      CASE WHEN _diff > 0 THEN _bank_gl ELSE _s.match_difference_account_id END, CASE WHEN _diff > 0 THEN _s.match_difference_account_id ELSE _bank_gl END, abs(_diff));
    _mvt := public.record_treasury_line(_tenant, _account, _d, _diff, 'difference', 'Écart de rapprochement', NULL, _entry, NULL, _s.match_difference_account_id);
    _movs := _movs || _mvt;
  END IF;

  INSERT INTO public.bank_matches (tenant_id, bank_account_id, method, difference, created_by) VALUES (_tenant, _account, _method, _diff, auth.uid()) RETURNING id INTO _id;
  UPDATE public.bank_transactions SET match_id = _id, is_reconciled = true WHERE id = ANY (_movs);
  UPDATE public.bank_statement_lines SET match_id = _id, matched_transaction_id = _movements[1], matched_by = auth.uid(), matched_at = now() WHERE id = ANY (_lines);
  RETURN _id;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.bank_match_create(uuid[], uuid[], text, boolean) FROM PUBLIC;

CREATE FUNCTION public.match_bank_lines(_lines uuid[], _transactions uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('Treasury');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'treasury.match') THEN
    RAISE EXCEPTION 'Droit insuffisant : rapprocher les relevés' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(_lines) x(id) WHERE NOT EXISTS (SELECT 1 FROM public.bank_statement_lines l WHERE l.id = x.id AND l.tenant_id = _tenant))
     OR EXISTS (SELECT 1 FROM unnest(_transactions) x(id) WHERE NOT EXISTS (SELECT 1 FROM public.bank_transactions t WHERE t.id = x.id AND t.tenant_id = _tenant)) THEN
    RAISE EXCEPTION 'Ligne de relevé ou mouvement introuvable dans la société' USING ERRCODE = 'QG023';
  END IF;
  RETURN qerp_module_internal.bank_match_create(ARRAY(SELECT DISTINCT unnest(_lines)), ARRAY(SELECT DISTINCT unnest(_transactions)), 'manual', true);
END $function$;
REVOKE ALL ON FUNCTION public.match_bank_lines(uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.match_bank_lines(uuid[], uuid[]) TO authenticated;

-- Défaire : tout le rapprochement de la ligne. L'écart comptabilisé est contre-passé avec lui.
CREATE FUNCTION public.unmatch_bank_line(_line uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _m public.bank_matches%ROWTYPE; _t public.bank_transactions%ROWTYPE; _first date; _d date; _rev uuid; _new uuid;
BEGIN
  PERFORM public.require_company_module('Treasury');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'treasury.match') THEN
    RAISE EXCEPTION 'Droit insuffisant : rapprocher les relevés' USING ERRCODE = '42501';
  END IF;
  SELECT m.* INTO _m FROM public.bank_matches m JOIN public.bank_statement_lines l ON l.match_id = m.id WHERE l.id = _line AND l.tenant_id = _tenant;
  IF _m.id IS NULL THEN RAISE EXCEPTION 'Ligne de relevé introuvable ou non rapprochée' USING ERRCODE = 'QG023'; END IF;
  PERFORM 1 FROM public.bank_accounts WHERE id = _m.bank_account_id FOR UPDATE;
  SELECT min(line_date) INTO _first FROM public.bank_statement_lines WHERE match_id = _m.id;
  IF EXISTS (SELECT 1 FROM public.bank_reconciliations r WHERE r.bank_account_id = _m.bank_account_id AND r.status = 'validated' AND r.period_end >= _first) THEN
    RAISE EXCEPTION 'Rapprochement validé : ses lignes sont figées. Rouvrez d''abord le dernier rapprochement, avec un motif' USING ERRCODE = 'QG023';
  END IF;
  UPDATE public.bank_statement_lines SET match_id = NULL, matched_transaction_id = NULL, matched_by = NULL, matched_at = NULL, auto_excluded = true WHERE match_id = _m.id;
  UPDATE public.bank_transactions SET match_id = NULL, is_reconciled = false WHERE match_id = _m.id AND source <> 'difference';
  FOR _t IN SELECT * FROM public.bank_transactions WHERE match_id = _m.id AND source = 'difference' LOOP
    _d := _t.transaction_date;
    BEGIN PERFORM public.assert_fiscal_period_open(_tenant, _d, 'TREASURY'); PERFORM public.assert_fiscal_period_open(_tenant, _d, 'GL');
    EXCEPTION WHEN SQLSTATE 'QG003' THEN _d := CURRENT_DATE; END;
    UPDATE public.bank_transactions SET match_id = NULL, is_reconciled = false WHERE id = _t.id;
    _rev := qerp_module_internal.reverse_journal_entry(_t.journal_entry_id, _d, 'Rapprochement défait');
    _new := public.record_treasury_line(_tenant, _t.bank_account_id, _d, -_t.amount, 'difference', 'Annulation : ' || _t.description, NULL, _rev, NULL, _t.counterpart_account_id);
    UPDATE public.bank_transactions SET reversal_of = _t.id, reversal_reason = 'Rapprochement défait' WHERE id = _new;
  END LOOP;
  DELETE FROM public.bank_matches WHERE id = _m.id;
END $function$;
REVOKE ALL ON FUNCTION public.unmatch_bank_line(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unmatch_bank_line(uuid) TO authenticated;

-- ─── Ce qui peut correspondre à une ligne ───
-- single : un mouvement ; settlement : les factures d'un même règlement (même tiers, même enregistrement) ;
-- reference : une remise, c'est-à-dire les mouvements d'un même jour et d'une même référence.
CREATE FUNCTION qerp_module_internal.bank_match_units(_account uuid, _from date, _to date)
RETURNS TABLE(kind text, ids uuid[], day date, total numeric, refs text[], label text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  WITH m AS (
    SELECT t.id, t.transaction_date AS d, t.amount, public.bank_rule_text(NULLIF(btrim(t.reference), '')) AS ref, t.description, t.created_at,
           COALESCE(ai.customer_id, pi.supplier_id) AS party, COALESCE(c.name, s.name) AS party_name
      FROM public.bank_transactions t
      LEFT JOIN public.payments p ON p.id = t.payment_id
      LEFT JOIN public.ar_invoices ai ON ai.id = p.ar_invoice_id LEFT JOIN public.customers c ON c.id = ai.customer_id
      LEFT JOIN public.ap_invoices pi ON pi.id = p.ap_invoice_id LEFT JOIN public.suppliers s ON s.id = pi.supplier_id
     WHERE t.bank_account_id = _account AND NOT t.is_reconciled AND t.match_id IS NULL AND t.amount <> 0 AND t.reversal_of IS NULL
       AND (_from IS NULL OR t.transaction_date >= _from) AND (_to IS NULL OR t.transaction_date <= _to)
       AND NOT EXISTS (SELECT 1 FROM public.bank_transactions r WHERE r.reversal_of = t.id)),
  g AS (
    SELECT 'settlement' AS kind, array_agg(id ORDER BY id) AS ids, d, sum(amount) AS total, array_remove(array_agg(DISTINCT ref), '') AS refs,
           min(party_name) || ' (' || count(*) || ')' AS label
      FROM m WHERE party IS NOT NULL GROUP BY party, d, created_at HAVING count(*) > 1),
  r AS (
    SELECT 'reference' AS kind, array_agg(id ORDER BY id) AS ids, d, sum(amount) AS total, ARRAY[ref] AS refs, ref || ' (' || count(*) || ')' AS label
      FROM m WHERE ref <> '' GROUP BY ref, d HAVING count(*) > 1)
  SELECT 'single', ARRAY[id], d, amount, array_remove(ARRAY[ref], ''), description FROM m
  UNION ALL SELECT g.kind, g.ids, g.d, g.total, g.refs, g.label FROM g
  UNION ALL SELECT r.kind, r.ids, r.d, r.total, r.refs, r.label FROM r WHERE NOT EXISTS (SELECT 1 FROM g WHERE g.ids = r.ids)
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.bank_match_units(uuid, date, date) FROM PUBLIC;

-- 2 = la référence du mouvement est dans la ligne ; 1 = rien ne s'y oppose ; 0 = les deux références diffèrent.
CREATE FUNCTION qerp_module_internal.bank_match_rank(_refs text[], _line_reference text, _line_label text) RETURNS integer
LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM unnest(_refs) r(v) WHERE length(r.v) >= 3
                  AND ' ' || regexp_replace(public.bank_rule_text(COALESCE(_line_reference, '') || ' ' || COALESCE(_line_label, '')), '[^A-Z0-9]+', ' ', 'g') || ' '
                      LIKE '% ' || btrim(regexp_replace(r.v, '[^A-Z0-9]+', ' ', 'g')) || ' %') THEN 2
    WHEN NULLIF(btrim(_line_reference), '') IS NULL OR COALESCE(cardinality(_refs), 0) = 0 THEN 1
    ELSE 0 END
$function$;
REVOKE ALL ON FUNCTION qerp_module_internal.bank_match_rank(text[], text, text) FROM PUBLIC;

-- ─── Rapprochement automatique ───
-- Seulement sans doute possible : une seule proposition au meilleur rang, montant exact, dans la fenêtre de dates. Un écart
-- toléré n'est accepté que pour un mouvement seul, avec un compte d'écart réglé, et jamais au fil de l'eau.
CREATE FUNCTION qerp_module_internal.bank_auto_match(_account uuid, _statement uuid, _allow_difference boolean) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _s public.treasury_settings%ROWTYPE; _tol numeric; _win integer; _l record; _n integer := 0; _k integer; _best record; _g record; _id uuid;
BEGIN
  SELECT s.* INTO _s FROM public.treasury_settings s JOIN public.bank_accounts b ON b.tenant_id = s.tenant_id WHERE b.id = _account;
  _win := COALESCE(_s.match_date_window_days, 3);
  _tol := CASE WHEN _allow_difference AND _s.match_difference_account_id IS NOT NULL THEN COALESCE(_s.match_amount_tolerance, 0) ELSE 0 END;
  FOR _l IN SELECT l.id, l.line_date, l.amount, l.reference, l.description FROM public.bank_statement_lines l JOIN public.bank_statements x ON x.id = l.statement_id
             WHERE x.bank_account_id = _account AND x.status = 'imported' AND l.match_id IS NULL AND NOT l.auto_excluded AND (_statement IS NULL OR l.statement_id = _statement)
             ORDER BY l.line_date, l.line_no LOOP
    SELECT u.ids, u.rang, count(*) OVER (PARTITION BY u.rang) AS n INTO _best
      FROM (SELECT x.ids, qerp_module_internal.bank_match_rank(x.refs, _l.reference, _l.description) * 2 + (x.total = _l.amount)::int AS rang, x.total
              FROM qerp_module_internal.bank_match_units(_account, _l.line_date - _win, _l.line_date + _win) x
             WHERE x.total = _l.amount OR (x.kind = 'single' AND sign(x.total) = sign(_l.amount) AND abs(x.total - _l.amount) <= _tol)) u
     WHERE u.rang >= 2 ORDER BY u.rang DESC LIMIT 1;
    IF _best.ids IS NULL OR _best.n <> 1 THEN CONTINUE; END IF;
    -- Sans référence, deux lignes semblables pour un seul mouvement : l'utilisateur tranche.
    IF _best.rang < 4 THEN
      SELECT count(*) INTO _k FROM public.bank_statement_lines o JOIN public.bank_statements x ON x.id = o.statement_id
       WHERE x.bank_account_id = _account AND x.status = 'imported' AND o.match_id IS NULL AND o.id <> _l.id AND o.amount = _l.amount
         AND abs(o.line_date - _l.line_date) <= _win;
      IF _k > 0 THEN CONTINUE; END IF;
    END IF;
    PERFORM qerp_module_internal.bank_match_create(ARRAY[_l.id], _best.ids, 'auto', _allow_difference);
    _n := _n + 1;
  END LOOP;
  -- Un mouvement passé en plusieurs lignes de même référence.
  FOR _g IN SELECT array_agg(l.id) AS ids, sum(l.amount) AS total, min(l.line_date) AS d1, max(l.line_date) AS d2, l.reference
              FROM public.bank_statement_lines l JOIN public.bank_statements x ON x.id = l.statement_id
             WHERE x.bank_account_id = _account AND x.status = 'imported' AND l.match_id IS NULL AND NOT l.auto_excluded AND NULLIF(btrim(l.reference), '') IS NOT NULL
               AND (_statement IS NULL OR l.statement_id = _statement)
             GROUP BY l.statement_id, l.reference HAVING count(*) > 1 LOOP
    SELECT count(*), min(u.ids[1]::text)::uuid INTO _k, _id FROM qerp_module_internal.bank_match_units(_account, _g.d1 - _win, _g.d2 + _win) u
     WHERE u.kind = 'single' AND u.total = _g.total AND qerp_module_internal.bank_match_rank(u.refs, _g.reference, NULL) = 2;
    IF _k = 1 THEN
      PERFORM qerp_module_internal.bank_match_create(_g.ids, ARRAY[_id], 'auto', false);
      _n := _n + cardinality(_g.ids);
    END IF;
  END LOOP;
  RETURN _n;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.bank_auto_match(uuid, uuid, boolean) FROM PUBLIC;

CREATE OR REPLACE FUNCTION qerp_module_internal.auto_match_statement(_statement uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _s public.bank_statements%ROWTYPE;
BEGIN
  SELECT * INTO _s FROM public.bank_statements WHERE id = _statement AND tenant_id = public.get_user_tenant_id(auth.uid());
  IF _s.id IS NULL THEN RAISE EXCEPTION 'Relevé introuvable' USING ERRCODE = 'QG023'; END IF;
  IF NOT (public.has_permission(auth.uid(), 'treasury.match') OR public.has_permission(auth.uid(), 'treasury.import_statement')) THEN
    RAISE EXCEPTION 'Droit insuffisant : rapprocher les relevés' USING ERRCODE = '42501';
  END IF;
  RETURN qerp_module_internal.bank_auto_match(_s.bank_account_id, _statement, true);
END $function$;
SELECT qerp_module_internal.patch_function('qerp_module_internal.import_bank_statement(uuid,text,date,date,numeric,numeric,jsonb)',
$o$  _auto := public.auto_match_statement(_id);$o$,
$n$  IF COALESCE((SELECT s.auto_match_statements FROM public.treasury_settings s WHERE s.tenant_id = _tenant), true) THEN
    _auto := public.auto_match_statement(_id);
  END IF;$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.import_bank_statement(uuid,text,date,date,numeric,numeric,jsonb)',
$o$'rapprochees', _auto)$o$, $n$'rapprochees', COALESCE(_auto, 0))$n$);

-- Un seul geste pour tout le compte : tous les relevés ouverts, puis les règles d'affectation si l'utilisateur peut comptabiliser.
CREATE FUNCTION public.auto_reconcile_account(_account uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _n integer; _posted integer := 0; _refused integer := 0; _s record; _r jsonb; _left integer;
BEGIN
  PERFORM public.require_company_module('Treasury');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'treasury.match') THEN
    RAISE EXCEPTION 'Droit insuffisant : rapprocher les relevés' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.bank_accounts WHERE id = _account AND tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Compte de trésorerie introuvable' USING ERRCODE = 'QG023';
  END IF;
  _n := qerp_module_internal.bank_auto_match(_account, NULL, true);
  IF public.has_permission(auth.uid(), 'treasury.create_txn') AND public.company_module_active('GL')
     AND COALESCE((SELECT s.auto_apply_statement_rules FROM public.treasury_settings s WHERE s.tenant_id = _tenant), false) THEN
    FOR _s IN SELECT DISTINCT x.id FROM public.bank_statements x JOIN public.bank_statement_lines l ON l.statement_id = x.id AND l.match_id IS NULL
               WHERE x.bank_account_id = _account AND x.status = 'imported' LOOP
      _r := public.apply_bank_statement_rules(_s.id);
      _posted := _posted + (_r ->> 'posted')::int;
      _refused := _refused + jsonb_array_length(_r -> 'failed');
    END LOOP;
  END IF;
  SELECT count(*) INTO _left FROM public.bank_statement_lines l JOIN public.bank_statements x ON x.id = l.statement_id
   WHERE x.bank_account_id = _account AND x.status = 'imported' AND l.match_id IS NULL;
  RETURN jsonb_build_object('matched', _n, 'posted', _posted, 'refused', _refused, 'remaining', _left);
END $function$;
REVOKE ALL ON FUNCTION public.auto_reconcile_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.auto_reconcile_account(uuid) TO authenticated;

-- Au fil de l'eau : un mouvement enregistré après son relevé rejoint sa ligne en fin de transaction (les factures d'un même
-- règlement sont alors toutes là). Jamais d'écriture ni de refus ici : une panne laisse le mouvement à rapprocher.
CREATE FUNCTION public.auto_match_new_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _key text := txid_current()::text || ':' || NEW.bank_account_id::text;
BEGIN
  IF position(_key IN COALESCE(current_setting('qerp.bank_auto_match', true), '')) > 0 THEN RETURN NULL; END IF;
  PERFORM set_config('qerp.bank_auto_match', COALESCE(current_setting('qerp.bank_auto_match', true), '') || _key || ',', true);
  IF NOT COALESCE((SELECT s.auto_match_statements FROM public.treasury_settings s WHERE s.tenant_id = NEW.tenant_id), true)
     OR NOT EXISTS (SELECT 1 FROM public.bank_statement_lines l JOIN public.bank_statements x ON x.id = l.statement_id
                     WHERE x.bank_account_id = NEW.bank_account_id AND x.status = 'imported' AND l.match_id IS NULL) THEN
    RETURN NULL;
  END IF;
  BEGIN
    PERFORM qerp_module_internal.bank_auto_match(NEW.bank_account_id, NULL, false);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'Rapprochement automatique non effectué (%) : %', SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END $function$;
REVOKE ALL ON FUNCTION public.auto_match_new_movement() FROM PUBLIC, anon, authenticated;
CREATE CONSTRAINT TRIGGER trg_auto_match_new_movement AFTER INSERT ON public.bank_transactions DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.auto_match_new_movement();

-- ─── Propositions pour une ligne ───
CREATE FUNCTION public.suggest_bank_match_groups(_line uuid)
RETURNS TABLE(kind text, transaction_ids uuid[], transaction_date date, description text, reference text, amount numeric, difference numeric, same_reference boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE _l record; _s public.treasury_settings%ROWTYPE; _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('Treasury');
  SELECT l.*, x.bank_account_id AS account INTO _l FROM public.bank_statement_lines l JOIN public.bank_statements x ON x.id = l.statement_id
   WHERE l.id = _line AND l.tenant_id = _tenant;
  IF _l.id IS NULL THEN RETURN; END IF;
  SELECT * INTO _s FROM public.treasury_settings WHERE tenant_id = _tenant;
  -- Fenêtre élargie : un chèque se présente des semaines plus tard. Le meilleur rang, puis la date la plus proche, d'abord.
  RETURN QUERY SELECT u.kind, u.ids, u.day, u.label, array_to_string(u.refs, ', '), u.total, _l.amount - u.total,
         qerp_module_internal.bank_match_rank(u.refs, _l.reference, _l.description) = 2
    FROM qerp_module_internal.bank_match_units(_l.account, _l.line_date - GREATEST(COALESCE(_s.match_date_window_days, 3), 90), _l.line_date + GREATEST(COALESCE(_s.match_date_window_days, 3), 30)) u
   WHERE sign(u.total) = sign(_l.amount) AND abs(u.total - _l.amount) <= COALESCE(_s.match_amount_tolerance, 0)
   ORDER BY 8 DESC, abs(_l.amount - u.total), abs(u.day - _l.line_date), cardinality(u.ids) LIMIT 20;
END $function$;
REVOKE ALL ON FUNCTION public.suggest_bank_match_groups(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.suggest_bank_match_groups(uuid) TO authenticated;

-- ─── Ligne comptabilisée depuis le relevé, état de rapprochement ───
SELECT qerp_module_internal.patch_function('qerp_module_internal.post_statement_line(uuid,uuid,text)',
$o$  UPDATE public.bank_statement_lines SET matched_transaction_id = _t, matched_by = auth.uid() WHERE id = _line;$o$,
$n$  PERFORM qerp_module_internal.bank_match_create(ARRAY[_line], ARRAY[_t], 'posted', false);$n$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.prepare_bank_reconciliation(uuid,date)',
$o$        AND NOT EXISTS (SELECT 1 FROM public.bank_statement_lines l JOIN public.bank_statements x ON x.id = l.statement_id AND x.status = 'imported'
                        WHERE l.matched_transaction_id = t.id AND l.line_date <= _s.period_end)
    UNION ALL
    SELECT -l.amount FROM public.bank_statement_lines l JOIN public.bank_statements x ON x.id = l.statement_id AND x.status = 'imported'
      JOIN public.bank_transactions t ON t.id = l.matched_transaction_id
     WHERE l.bank_account_id = _account AND l.line_date <= _s.period_end AND t.transaction_date > _s.period_end)$o$,
$n$        AND t.match_id IS NULL
    UNION ALL
    -- Rapproché : ce que l'ERP a enregistré à cette date moins ce que la banque a passé (0 si tout est du même côté).
    SELECT COALESCE((SELECT sum(t.amount) FROM public.bank_transactions t WHERE t.match_id = m.id AND t.transaction_date <= _s.period_end), 0)
         - COALESCE((SELECT sum(l.amount) FROM public.bank_statement_lines l WHERE l.match_id = m.id AND l.line_date <= _s.period_end), 0)
      FROM public.bank_matches m WHERE m.bank_account_id = _account)$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.validate_bank_reconciliation(uuid)',
$o$  IF round(_r.bank_balance$o$,
$n$  -- Rapprochements antérieurs à V515 : un écart n'y était pas comptabilisé.
  IF EXISTS (SELECT 1 FROM public.bank_matches m WHERE m.bank_account_id = _r.bank_account_id
              AND (SELECT sum(l.amount) FROM public.bank_statement_lines l WHERE l.match_id = m.id) <> (SELECT sum(t.amount) FROM public.bank_transactions t WHERE t.match_id = m.id)
              AND (SELECT max(l.line_date) FROM public.bank_statement_lines l WHERE l.match_id = m.id) BETWEEN _r.period_start AND _r.period_end) THEN
    RAISE EXCEPTION 'Rapprochement refusé : une ligne est rapprochée d''un montant différent. Défaites-la puis rapprochez-la de nouveau, l''écart sera comptabilisé' USING ERRCODE = 'QG023';
  END IF;
  IF round(_r.bank_balance$n$);

SELECT public.install_tenant_isolation_triggers();
