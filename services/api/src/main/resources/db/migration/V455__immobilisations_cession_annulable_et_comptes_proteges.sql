-- V455 : immobilisations, cession annulable et comptes protégés (audit 59, décisions D2, D5, D6 du 23/12/2026).
--
-- IM-5 : la cession « encaissée en banque » débitait le compte général de banque sans mouvement de trésorerie : le
--   compte 521 bougeait, pas le solde du compte de trésorerie, et la ligne Trésorerie de la concordance cassait. Le prix
--   passe désormais toujours par la créance sur cession (485) ; l'encaissement est un mouvement de trésorerie sur le
--   compte choisi (485 → banque), comme SAP ABAON suivi de l'encaissement.
-- IM-6 : une cession ne s'annulait pas (le grand livre refuse la contre-passation, QG040, et la fiche cédée est figée).
--   cancel_asset_disposal contre-passe l'écriture, reprend l'encaissement, retire la dotation du mois de sortie et
--   remet la fiche en service. Refusée pour une cession issue d'une facture client (V209) et quand un calcul
--   d'amortissements existe depuis le mois de la cession (la fiche aurait un mois sans dotation). Comme SAP AB08.
-- IM-7 : les trois comptes d'une catégorie se modifiaient après usage ; la cession soldait alors un compte qui n'avait
--   jamais été mouvementé. Ils sont figés dès qu'une fiche de la catégorie a une écriture.
-- IM-8 : réglage « comptes d'immobilisations réservés au module » (asset_settings.reserve_gl_accounts, V454, désactivé
--   par défaut) : activé, une écriture manuelle sur un compte 2x ou 28x d'une catégorie est refusée. Les écritures
--   de reprise (source opening_balance) et celles des modules restent admises.

-- ─── 1. Journal des cessions annulées ───
CREATE TABLE public.asset_disposal_cancellations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  asset_id uuid NOT NULL REFERENCES public.assets(id) ON DELETE RESTRICT,
  disposal_date date NOT NULL,
  disposal_type text NOT NULL,
  sale_price numeric NOT NULL DEFAULT 0,
  net_book_value_at_disposal numeric NOT NULL DEFAULT 0,
  journal_entry_id uuid REFERENCES public.journal_entries(id),
  reversal_entry_id uuid REFERENCES public.journal_entries(id),
  reason text NOT NULL CHECK (btrim(reason) <> ''),
  disposed_by uuid,
  cancelled_by uuid NOT NULL DEFAULT auth.uid(),
  cancelled_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_asset_disposal_cancellations_asset ON public.asset_disposal_cancellations (asset_id);
CREATE INDEX idx_asset_disposal_cancellations_tenant ON public.asset_disposal_cancellations (tenant_id);
ALTER TABLE public.asset_disposal_cancellations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.asset_disposal_cancellations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.asset_disposal_cancellations TO authenticated;
CREATE POLICY "Lecture société" ON public.asset_disposal_cancellations FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'assets.view_sensitive'));
-- Les quatre politiques restrictives du module, comme toute table d'un module activable.
CREATE POLICY company_module_read ON public.asset_disposal_cancellations AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.company_module_active('FixedAssets')));
CREATE POLICY company_module_insert ON public.asset_disposal_cancellations AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.company_module_active('FixedAssets')));
CREATE POLICY company_module_update ON public.asset_disposal_cancellations AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.company_module_active('FixedAssets'))) WITH CHECK ((SELECT public.company_module_active('FixedAssets')));
CREATE POLICY company_module_delete ON public.asset_disposal_cancellations AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.company_module_active('FixedAssets')));

ALTER TABLE public.asset_disposals ADD COLUMN treasury_transaction_id uuid REFERENCES public.bank_transactions(id);

-- ─── 2. Cession : encaissement par un mouvement de trésorerie ───
-- Le compte de trésorerie s'ajoute à la signature : les quatre étages (appel public, masque des montants, garde du
-- module, corps) sont recréés avec le septième paramètre.
DROP FUNCTION public.dispose_asset(uuid, date, text, numeric, text, text);
DROP FUNCTION qerp_module_internal.dispose_asset_public_body(uuid, date, text, numeric, text, text);
DROP FUNCTION public.dispose_asset_internal(uuid, date, text, numeric, text, text);
DROP FUNCTION qerp_module_internal.dispose_asset(uuid, date, text, numeric, text, text);

CREATE FUNCTION qerp_module_internal.dispose_asset(_asset uuid, _date date, _type text, _price numeric, _proceeds text DEFAULT 'receivable'::text, _notes text DEFAULT NULL::text, _bank_account uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _a public.assets%ROWTYPE; _c public.asset_categories%ROWTYPE; _start date := date_trunc('month', _date)::date;
  _partial numeric; _accum numeric; _nbv numeric; _entry uuid; _price2 numeric := round(COALESCE(_price, 0), 2); _receivable uuid; _bank_gl uuid; _cash_entry uuid; _txn uuid; _disposal uuid; _label text;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'assets.dispose') THEN
    RAISE EXCEPTION 'Droit insuffisant : céder une immobilisation' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _a FROM public.assets WHERE id = _asset AND tenant_id = _tenant FOR UPDATE;
  IF _a.id IS NULL THEN RAISE EXCEPTION 'Immobilisation introuvable' USING ERRCODE = 'QG025'; END IF;
  IF _a.status = 'disposed' THEN RAISE EXCEPTION 'Immobilisation déjà cédée' USING ERRCODE = 'QG025'; END IF;
  IF _type NOT IN ('sale', 'scrap') THEN RAISE EXCEPTION 'Type de sortie : cession ou mise au rebut' USING ERRCODE = 'QG025'; END IF;
  IF _date IS NULL OR _date < _a.in_service_date THEN RAISE EXCEPTION 'Date de sortie postérieure à la mise en service requise' USING ERRCODE = 'QG025'; END IF;
  IF _price2 < 0 OR (_type = 'scrap' AND _price2 > 0) THEN RAISE EXCEPTION 'Prix de cession : positif pour une cession, nul pour une mise au rebut' USING ERRCODE = 'QG025'; END IF;
  IF _price2 > 0 AND _proceeds = 'bank' AND NOT EXISTS (SELECT 1 FROM public.bank_accounts b WHERE b.id = _bank_account AND b.tenant_id = _tenant AND b.is_active) THEN
    RAISE EXCEPTION 'Cession encaissée : choisissez le compte de trésorerie qui reçoit le prix' USING ERRCODE = 'QG025';
  END IF;
  SELECT * INTO _c FROM public.asset_categories WHERE id = _a.category_id;
  IF _c.id IS NULL THEN RAISE EXCEPTION 'Immobilisation sans catégorie : comptes inconnus' USING ERRCODE = 'QG025'; END IF;
  IF EXISTS (SELECT 1 FROM public.depreciation_entries WHERE asset_id = _a.id AND period_date >= _start) THEN
    RAISE EXCEPTION 'Le mois de la sortie est déjà amorti : contre-passer le calcul de ce mois avant de céder' USING ERRCODE = 'QG025';
  END IF;
  -- Les mois précédant la sortie sont amortis (dernier amortissement, reprise d'ouverture ou mois d'avant la mise en service).
  IF _a.net_book_value > _a.salvage_value AND greatest(
       COALESCE((SELECT max(e.period_date) FROM public.depreciation_entries e WHERE e.asset_id = _a.id), '0001-01-01'::date),
       COALESCE(date_trunc('month', _a.opening_date)::date, '0001-01-01'::date),
       (date_trunc('month', _a.in_service_date) - interval '1 month')::date) < (_start - interval '1 month')::date THEN
    RAISE EXCEPTION 'Calculer d''abord les amortissements jusqu''au mois précédant la sortie' USING ERRCODE = 'QG025';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'ASSETS');

  _partial := public.asset_depreciation_amount(_a, _start, _date);
  _accum := _a.accumulated_depreciation + _partial;
  _nbv := _a.acquisition_cost - _accum;
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, 'JE-CESS-' || to_char(_date, 'YYYYMMDD') || '-' || substr(gen_random_uuid()::text, 1, 6), _date,
          CASE WHEN _type = 'sale' THEN 'Cession de l''immobilisation ' ELSE 'Mise au rebut de l''immobilisation ' END || _a.asset_code || ' — ' || _a.name, 'asset_disposal', 'draft', auth.uid())
  RETURNING id INTO _entry;
  IF _partial > 0 THEN
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES
      (_entry, _c.gl_expense_account_id, _partial, 0, 'Dotation du mois de sortie'), (_entry, _c.gl_depreciation_account_id, 0, _partial, 'Dotation du mois de sortie');
    INSERT INTO public.depreciation_entries (tenant_id, asset_id, period_date, amount, accumulated, net_book_value, journal_entry_id, kind)
    VALUES (_tenant, _a.id, _start, _partial, _accum, _nbv, _entry, 'disposal');
  END IF;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES
    (_entry, _c.gl_depreciation_account_id, _accum, 0, 'Sortie : amortissements cumulés'),
    (_entry, public.require_posting_account(_tenant, 'DISPOSAL_BOOK_VALUE'), _nbv, 0, 'Sortie : valeur nette comptable'),
    (_entry, _c.gl_asset_account_id, 0, _a.acquisition_cost, 'Sortie : coût d''acquisition');
  IF _price2 > 0 THEN
    -- V455 : le prix passe toujours par la créance sur cession ; l'encaissement est un mouvement de trésorerie à part.
    _receivable := public.require_posting_account(_tenant, 'DISPOSAL_RECEIVABLE');
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES
      (_entry, _receivable, _price2, 0, 'Prix de cession'), (_entry, public.require_posting_account(_tenant, 'DISPOSAL_PROCEEDS'), 0, _price2, 'Produit de cession');
  END IF;
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  INSERT INTO public.asset_disposals (tenant_id, asset_id, disposal_date, disposal_type, sale_price, net_book_value_at_disposal, gain_loss, journal_entry_id, notes, created_by)
  VALUES (_tenant, _a.id, _date, _type, _price2, _nbv, _price2 - _nbv, _entry, NULLIF(btrim(_notes), ''), auth.uid())
  RETURNING id INTO _disposal;
  IF _price2 > 0 AND _proceeds = 'bank' THEN
    _bank_gl := public.treasury_gl_account(_tenant, _bank_account, NULL);
    _label := 'Encaissement de la cession ' || _a.asset_code;
    PERFORM public.assert_fiscal_period_open(_tenant, _date, 'TREASURY');
    _cash_entry := public.post_two_line_entry(_tenant, _date, 'treasury', _label, _bank_gl, _receivable, _price2);
    _txn := public.record_treasury_line(_tenant, _bank_account, _date, _price2, 'manual', _label, _a.asset_code, _cash_entry, NULL, _receivable);
    UPDATE public.asset_disposals SET treasury_transaction_id = _txn WHERE id = _disposal;
  END IF;
  UPDATE public.assets SET status = 'disposed', disposal_date = _date, disposal_amount = _price2 WHERE id = _a.id;
  RETURN jsonb_build_object('valeur_nette', _nbv, 'prix', _price2, 'plus_ou_moins_value', _price2 - _nbv, 'ecriture', _entry);
END $function$;

CREATE FUNCTION public.dispose_asset_internal(_asset uuid, _date date, _type text, _price numeric, _proceeds text DEFAULT 'receivable'::text, _notes text DEFAULT NULL::text, _bank_account uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('FixedAssets'); RETURN qerp_module_internal.dispose_asset($1,$2,$3,$4,$5,$6,$7); END;$function$;

CREATE FUNCTION qerp_module_internal.dispose_asset_public_body(_asset uuid, _date date, _type text, _price numeric, _proceeds text DEFAULT 'receivable'::text, _notes text DEFAULT NULL::text, _bank_account uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE _result jsonb;
BEGIN
  _result := public.dispose_asset_internal(_asset, _date, _type, _price, _proceeds, _notes, _bank_account);
  IF public.has_permission(auth.uid(), 'assets.view_sensitive') IS NOT TRUE THEN
    _result := _result || jsonb_build_object('valeur_nette', NULL, 'prix', NULL, 'plus_ou_moins_value', NULL);
  END IF;
  RETURN _result;
END $function$;

CREATE FUNCTION public.dispose_asset(_asset uuid, _date date, _type text, _price numeric, _proceeds text DEFAULT 'receivable'::text, _notes text DEFAULT NULL::text, _bank_account uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('FixedAssets'); RETURN qerp_module_internal.dispose_asset_public_body($1,$2,$3,$4,$5,$6,$7); END;$function$;

REVOKE ALL ON FUNCTION qerp_module_internal.dispose_asset(uuid, date, text, numeric, text, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION qerp_module_internal.dispose_asset_public_body(uuid, date, text, numeric, text, text, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.dispose_asset_internal(uuid, date, text, numeric, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.dispose_asset(uuid, date, text, numeric, text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.dispose_asset(uuid, date, text, numeric, text, text, uuid) TO authenticated;

-- ─── 3. Annulation d'une cession ───
CREATE FUNCTION qerp_module_internal.cancel_asset_disposal(_disposal uuid, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _d public.asset_disposals%ROWTYPE; _a public.assets%ROWTYPE; _t public.bank_transactions%ROWTYPE;
  _run text; _reversal uuid; _cash_entry uuid; _receivable uuid; _label text;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'assets.dispose') THEN
    RAISE EXCEPTION 'Droit insuffisant : céder une immobilisation' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(btrim(_reason), '') = '' THEN RAISE EXCEPTION 'Motif obligatoire' USING ERRCODE = 'QG025'; END IF;
  SELECT * INTO _d FROM public.asset_disposals WHERE id = _disposal AND tenant_id = _tenant FOR UPDATE;
  IF _d.id IS NULL THEN RAISE EXCEPTION 'Cession introuvable' USING ERRCODE = 'QG025'; END IF;
  IF _d.source_ar_invoice_line_id IS NOT NULL THEN
    RAISE EXCEPTION 'Cession issue d''une facture client : elle suit la facture et ne s''annule pas ici' USING ERRCODE = 'QG025';
  END IF;
  SELECT * INTO _a FROM public.assets WHERE id = _d.asset_id AND tenant_id = _tenant FOR UPDATE;
  SELECT max(r.period) INTO _run FROM public.depreciation_runs r
   WHERE r.tenant_id = _tenant AND r.status = 'posted' AND r.period >= to_char(_d.disposal_date, 'YYYY-MM');
  IF _run IS NOT NULL THEN
    RAISE EXCEPTION 'Des amortissements ont été calculés jusqu''à % : contre-passez ces calculs avant d''annuler la cession, la fiche aurait sinon un mois sans dotation', _run
      USING ERRCODE = 'QG025';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _d.disposal_date, 'ASSETS');

  IF _d.journal_entry_id IS NOT NULL THEN
    _reversal := qerp_module_internal.reverse_journal_entry(_d.journal_entry_id, _d.disposal_date, 'Annulation de cession : ' || btrim(_reason));
  END IF;
  IF _d.treasury_transaction_id IS NOT NULL THEN
    SELECT * INTO _t FROM public.bank_transactions WHERE id = _d.treasury_transaction_id AND tenant_id = _tenant FOR UPDATE;
    -- L'encaissement a pu être annulé depuis la Trésorerie (V421) : il n'est alors pas repris une seconde fois.
    IF NOT EXISTS (SELECT 1 FROM public.bank_transactions r WHERE r.reversal_of = _t.id) THEN
      IF _t.is_reconciled OR EXISTS (SELECT 1 FROM public.bank_statement_lines l WHERE l.matched_transaction_id = _t.id) THEN
        RAISE EXCEPTION 'L''encaissement de cette cession est rapproché d''une ligne de relevé : la banque l''a exécuté. Détachez la ligne dans Trésorerie → Contrôle avant d''annuler la cession'
          USING ERRCODE = 'QG025';
      END IF;
      _label := 'Annulation de l''encaissement de la cession ' || _a.asset_code;
      PERFORM public.assert_fiscal_period_open(_tenant, _d.disposal_date, 'TREASURY');
      -- Même forme que l'annulation d'un mouvement en Trésorerie : écriture contre-passée, mouvement opposé lié à l'original.
      _cash_entry := qerp_module_internal.reverse_journal_entry(_t.journal_entry_id, _d.disposal_date, 'Annulation de cession : ' || btrim(_reason));
      _receivable := public.record_treasury_line(_tenant, _t.bank_account_id, _d.disposal_date, -_t.amount, _t.source, _label, _t.reference,
                                                 _cash_entry, NULL, _t.counterpart_account_id);
      UPDATE public.bank_transactions SET reversal_of = _t.id, reversal_reason = btrim(_reason) WHERE id = _receivable;
    END IF;
  END IF;

  INSERT INTO public.asset_disposal_cancellations (tenant_id, asset_id, disposal_date, disposal_type, sale_price, net_book_value_at_disposal,
                                                   journal_entry_id, reversal_entry_id, reason, disposed_by, cancelled_by)
  VALUES (_tenant, _a.id, _d.disposal_date, _d.disposal_type, _d.sale_price, _d.net_book_value_at_disposal,
          _d.journal_entry_id, _reversal, btrim(_reason), _d.created_by, auth.uid());
  DELETE FROM public.asset_disposals WHERE id = _d.id;
  UPDATE public.assets SET status = 'active', disposal_date = NULL, disposal_amount = NULL WHERE id = _a.id;
  -- La dotation du mois de sortie portait sur l'écriture de cession, contre-passée : le cumul de la fiche est recalculé.
  DELETE FROM public.depreciation_entries WHERE asset_id = _a.id AND kind = 'disposal' AND journal_entry_id = _d.journal_entry_id;
  UPDATE public.assets a SET status = CASE WHEN a.net_book_value <= a.salvage_value THEN 'fully_depreciated' ELSE 'active' END WHERE a.id = _a.id;
  RETURN jsonb_build_object('immobilisation', _a.asset_code, 'ecriture', _reversal);
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.cancel_asset_disposal(uuid, text) FROM PUBLIC;

CREATE FUNCTION public.cancel_asset_disposal(_disposal uuid, _reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('FixedAssets'); RETURN qerp_module_internal.cancel_asset_disposal($1,$2); END;$function$;
REVOKE ALL ON FUNCTION public.cancel_asset_disposal(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_asset_disposal(uuid, text) TO authenticated;

-- ─── 4. Comptes d'une catégorie figés après usage ───
CREATE FUNCTION public.guard_asset_category_accounts() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
BEGIN
  IF (NEW.gl_asset_account_id, NEW.gl_depreciation_account_id, NEW.gl_expense_account_id)
       IS NOT DISTINCT FROM (OLD.gl_asset_account_id, OLD.gl_depreciation_account_id, OLD.gl_expense_account_id) THEN
    RETURN NEW;
  END IF;
  -- Un compte remplacé (replace_gl_account, migration de plan) se suit : l'ancien est inactif et désigne le nouveau.
  IF (SELECT bool_and(o = n OR EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.id = o AND NOT g.is_active AND g.replaced_by = n))
        FROM (VALUES (OLD.gl_asset_account_id, NEW.gl_asset_account_id), (OLD.gl_depreciation_account_id, NEW.gl_depreciation_account_id),
                     (OLD.gl_expense_account_id, NEW.gl_expense_account_id)) v(o, n)) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM public.assets a WHERE a.category_id = OLD.id AND (a.source_ap_invoice_line_id IS NOT NULL
               OR EXISTS (SELECT 1 FROM public.depreciation_entries e WHERE e.asset_id = a.id)
               OR EXISTS (SELECT 1 FROM public.asset_disposals d WHERE d.asset_id = a.id)
               OR EXISTS (SELECT 1 FROM public.asset_disposal_cancellations x WHERE x.asset_id = a.id))) THEN
    RAISE EXCEPTION 'Catégorie % : ses comptes sont figés, des immobilisations de la catégorie ont des écritures. Créez une nouvelle catégorie pour d''autres comptes.', OLD.name
      USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_asset_category_accounts() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_asset_category_accounts BEFORE UPDATE ON public.asset_categories
  FOR EACH ROW EXECUTE FUNCTION public.guard_asset_category_accounts();

-- ─── 5. Comptes réservés au module (réglage) ───
CREATE FUNCTION public.guard_reserved_asset_account() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _e record; _code text;
BEGIN
  SELECT je.tenant_id, je.source INTO _e FROM public.journal_entries je WHERE je.id = NEW.entry_id;
  IF _e.source IS DISTINCT FROM 'manual' THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.asset_categories c WHERE c.tenant_id = _e.tenant_id
                  AND NEW.account_id IN (c.gl_asset_account_id, c.gl_depreciation_account_id)) THEN
    RETURN NEW;
  END IF;
  IF NOT (public.asset_setting(_e.tenant_id)).reserve_gl_accounts THEN RETURN NEW; END IF;
  SELECT g.code INTO _code FROM public.gl_accounts g WHERE g.id = NEW.account_id;
  RAISE EXCEPTION 'Compte % : réservé au module Immobilisations (acquisitions, dotations, cessions), écriture manuelle refusée', _code
    USING ERRCODE = 'QG019', HINT = 'Passer par la fiche d''immobilisation, ou désactiver le réglage dans Immobilisations → Paramètres.';
END $function$;
REVOKE ALL ON FUNCTION public.guard_reserved_asset_account() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_reserved_asset_account BEFORE INSERT OR UPDATE OF account_id ON public.journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_reserved_asset_account();

SELECT public.install_tenant_isolation_triggers() AS tables_protegees;
