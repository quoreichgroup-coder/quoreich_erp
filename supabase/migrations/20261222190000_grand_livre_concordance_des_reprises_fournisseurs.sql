-- V369 — Grand livre, lot GL-9 (coordination Achats ↔ GL, point C-1 ; décision du propriétaire du 20/12/2026 :
-- « avertissement par défaut », paramétrable par société).
--
-- La reprise des dettes fournisseurs (V330, option A) ne passe aucune écriture : le 401 vient de la reprise des soldes
-- d'ouverture du grand livre (V362). Rien ne vérifiait que les deux reprises disent la même chose. Contrôle de
-- concordance (SAP : rapprochement des reprises de comptes collectifs avec les postes ouverts repris ; Sage 300 :
-- « opening balances » du sous-journal égaux au compte de contrôle) : pour chaque compte fournisseurs (rôle
-- AP_PAYABLE de la société et des jeux de comptes), solde repris au grand livre (crédit − débit) = total des factures
-- fournisseurs reprises à la même date ; un lot de reprise daté autrement est signalé. La date des soldes est la veille
-- de l'exercice (V362) ; un lot de dettes daté du premier jour de l'exercice désigne la même ouverture et compte aussi.
-- Paramètre `gl_opening_settings.ap_concordance` : off / warn (défaut) / block, droit accounting.controls.
-- Au moment de valider la reprise des soldes : « block » refuse si la concordance échoue, « warn » la renvoie avec le
-- résultat. Lecture `gl_opening_ap_concordance(date)` pour l'écran du grand livre et pour celui de la reprise des dettes.
-- Les créances clients (411) n'ont pas encore de reprise de factures : le contrôle les ajoutera avec elle.

-- ─── Paramètre de la société ───
CREATE TABLE public.gl_opening_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  ap_concordance text NOT NULL DEFAULT 'warn' CHECK (ap_concordance IN ('off', 'warn', 'block')),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.gl_opening_settings IS
  'Concordance des reprises (V369) : off / warn / block entre le 401 repris au GL et les factures fournisseurs reprises.';
ALTER TABLE public.gl_opening_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_opening_settings FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.gl_opening_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gl_opening_settings TO authenticated;
CREATE POLICY company_module_read ON public.gl_opening_settings AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_insert ON public.gl_opening_settings AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_update ON public.gl_opening_settings AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('GL'))) WITH CHECK ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_delete ON public.gl_opening_settings AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('GL')));

CREATE FUNCTION public.set_gl_opening_settings(_ap_concordance text) RETURNS public.gl_opening_settings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _row public.gl_opening_settings;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.controls') THEN
    RAISE EXCEPTION 'Droit requis : contrôles du grand livre (accounting.controls)' USING ERRCODE = '42501';
  END IF;
  IF _ap_concordance IS NULL OR _ap_concordance NOT IN ('off', 'warn', 'block') THEN
    RAISE EXCEPTION 'Valeur attendue : off, warn ou block' USING ERRCODE = 'QG044';
  END IF;
  INSERT INTO public.gl_opening_settings (tenant_id, ap_concordance, updated_by, updated_at)
  VALUES (_tenant, _ap_concordance, auth.uid(), now())
  ON CONFLICT (tenant_id) DO UPDATE SET ap_concordance = EXCLUDED.ap_concordance, updated_by = EXCLUDED.updated_by, updated_at = now()
  RETURNING * INTO _row;
  RETURN _row;
END $$;
REVOKE EXECUTE ON FUNCTION public.set_gl_opening_settings(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_gl_opening_settings(text) TO authenticated;

-- ─── Calcul (interne) ───
-- Grand livre : l'écriture de reprise comptabilisée à cette date ; à défaut seulement, les lignes de la reprise
-- préparée `_import` (une reprise préparée restée en attente ne s'ajoute jamais à l'écriture comptabilisée).
-- Achats : factures reprises (lots « imported ») à cette date ou au lendemain, au compte fournisseurs de leur jeu de
-- comptes ; un fournisseur sans compte actif donne une ligne sans compte, toujours en écart.
CREATE FUNCTION public.gl_opening_ap_concordance_for(_tenant uuid, _date date, _import uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _mode text := coalesce((SELECT ap_concordance FROM public.gl_opening_settings WHERE tenant_id = _tenant), 'warn');
  _tol numeric := coalesce((SELECT subledger_tolerance FROM public.gl_control_settings WHERE tenant_id = _tenant), 0);
  _accounts jsonb; _others jsonb; _gl numeric; _ap numeric; _bad integer;
  _posted boolean := EXISTS (SELECT 1 FROM public.journal_entries
                              WHERE tenant_id = _tenant AND source = 'opening_balance' AND status = 'posted' AND entry_date = _date);
BEGIN
  WITH payables AS (
    SELECT gl_account_id AS id FROM public.tenant_posting_accounts WHERE tenant_id = _tenant AND role_code = 'AP_PAYABLE'
    UNION SELECT gl_account_id FROM public.posting_account_set_lines WHERE tenant_id = _tenant AND role_code = 'AP_PAYABLE'
  ), gl AS (
    SELECT l.account_id, sum(l.credit - l.debit) AS amount
      FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
     WHERE e.tenant_id = _tenant AND e.source = 'opening_balance' AND e.status = 'posted' AND e.entry_date = _date
       AND l.account_id IN (SELECT id FROM payables)
     GROUP BY l.account_id
    UNION ALL
    SELECT r.account_id, sum(r.credit - r.debit)
      FROM public.gl_opening_import_rows r JOIN public.gl_opening_imports i ON i.id = r.import_id
     WHERE NOT _posted AND _import IS NOT NULL AND i.id = _import AND i.tenant_id = _tenant AND i.status = 'prepared' AND i.balance_date = _date
       AND r.status = 'ok' AND r.account_id IN (SELECT id FROM payables)
     GROUP BY r.account_id
  ), ap AS (
    SELECT public.posting_account_for(_tenant, 'AP_PAYABLE', public.supplier_account_set(i.supplier_id)) AS account_id,
           sum(i.total) AS amount, count(*) AS invoices
      FROM public.ap_invoices i JOIN public.ap_opening_batches b ON b.id = i.opening_batch_id
     WHERE i.tenant_id = _tenant AND b.tenant_id = _tenant AND b.status = 'imported' AND b.cutoff_date IN (_date, _date + 1)
       AND i.status <> 'cancelled'
     GROUP BY 1
  ), joined AS (
    SELECT coalesce(g.account_id, a.account_id) AS account_id, round(coalesce(g.amount, 0), 2) AS gl,
           round(coalesce(a.amount, 0), 2) AS ap, coalesce(a.invoices, 0) AS invoices
      FROM (SELECT account_id, sum(amount) AS amount FROM gl GROUP BY account_id) g
      FULL JOIN ap a ON a.account_id = g.account_id
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('account_id', j.account_id, 'code', coalesce(ga.code, '—'),
           'name', coalesce(ga.name, 'Compte fournisseurs non paramétré (jeu de comptes ou rôle AP_PAYABLE)'),
           'gl', j.gl, 'ap', j.ap, 'invoices', j.invoices, 'gap', j.gl - j.ap) ORDER BY ga.code NULLS FIRST), '[]'::jsonb),
         coalesce(sum(j.gl), 0), coalesce(sum(j.ap), 0),
         count(*) FILTER (WHERE abs(j.gl - j.ap) > _tol OR j.account_id IS NULL)
    INTO _accounts, _gl, _ap, _bad
    FROM joined j LEFT JOIN public.gl_accounts ga ON ga.id = j.account_id;

  -- Lots de reprise des dettes datés ni à la date des soldes ni au lendemain : à corriger d'un côté ou de l'autre.
  SELECT coalesce(jsonb_agg(jsonb_build_object('batch_number', b.batch_number, 'cutoff_date', b.cutoff_date,
           'total', b.total_amount) ORDER BY b.cutoff_date, b.batch_number), '[]'::jsonb)
    INTO _others
    FROM public.ap_opening_batches b WHERE b.tenant_id = _tenant AND b.status = 'imported' AND b.cutoff_date NOT IN (_date, _date + 1);

  RETURN jsonb_build_object('balance_date', _date, 'mode', _mode, 'tolerance', _tol, 'accounts', _accounts,
    'gl_total', _gl, 'ap_total', _ap, 'gap', _gl - _ap, 'other_dates', _others,
    'concordant', _bad = 0 AND jsonb_array_length(_others) = 0);
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_opening_ap_concordance_for(uuid, date, uuid) FROM PUBLIC, anon, authenticated;

-- ─── Lecture (société de l'appelant) : écran du grand livre et écran de la reprise des dettes ───
CREATE FUNCTION public.gl_opening_ap_concordance(_balance_date date, _import_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT (public.has_permission(auth.uid(), 'accounting.import')
       OR public.has_permission(auth.uid(), 'accounting.import_validate') OR public.has_permission(auth.uid(), 'ap.opening_import')
       OR public.has_permission(auth.uid(), 'accounting.controls')) THEN
    RAISE EXCEPTION 'Droit requis : reprise des soldes (accounting.import), reprise des dettes (ap.opening_import) ou contrôles du grand livre (accounting.controls)'
      USING ERRCODE = '42501';
  END IF;
  IF _balance_date IS NULL THEN RAISE EXCEPTION 'Date des soldes requise' USING ERRCODE = 'QG044'; END IF;
  RETURN public.gl_opening_ap_concordance_for(_tenant, _balance_date, _import_id);
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_opening_ap_concordance(date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_opening_ap_concordance(date, uuid) TO authenticated;

-- ─── Date de référence de la reprise des soldes, lisible par la reprise des dettes (écran Achats) ───
-- gl_opening_imports n'est lisible qu'avec accounting.import / import_validate : l'écran de reprise des dettes (droit
-- ap.opening_import) trouve ainsi seul la date des soldes. Reprise validée active (écriture comptabilisée), sinon préparée ;
-- NULL sans reprise.
CREATE FUNCTION public.gl_opening_reference() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _r jsonb;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT (public.has_permission(auth.uid(), 'accounting.import')
       OR public.has_permission(auth.uid(), 'accounting.import_validate') OR public.has_permission(auth.uid(), 'ap.opening_import')
       OR public.has_permission(auth.uid(), 'accounting.controls')) THEN
    RAISE EXCEPTION 'Droit requis : reprise des soldes (accounting.import), reprise des dettes (ap.opening_import) ou contrôles du grand livre (accounting.controls)'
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
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_opening_reference() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_opening_reference() TO authenticated;

-- ─── Validation de la reprise des soldes (V362) : contrôle de concordance selon le paramètre ───
CREATE OR REPLACE FUNCTION public.validate_gl_opening_import(_import_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_opening_imports;
  _entry uuid;
  _conc jsonb;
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
  RETURN to_jsonb(_run) || CASE WHEN _conc->>'mode' = 'off' THEN '{}'::jsonb ELSE jsonb_build_object('ap_concordance', _conc) END;
END $$;
REVOKE EXECUTE ON FUNCTION public.validate_gl_opening_import(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_gl_opening_import(uuid) TO authenticated;

-- ─── Contre-passation d'une reprise des soldes validée (correctif de V362) ───
-- V362 annonçait « une reprise erronée se contre-passe, puis se refait », mais reverse_journal_entry échoue sur l'écriture
-- AN : elle est datée avant tout exercice et sa mise à l'état « contre-passée » est refusée par assert_fiscal_period_open.
-- Cette fonction contre-passe l'écriture à la MÊME date (aucun flux de période touché), par le passe-droit de V121 limité à
-- cette société, cette date et cette transaction, puis marque la reprise annulée : une nouvelle reprise devient possible.
CREATE FUNCTION public.reverse_gl_opening_import(_import_id uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_opening_imports;
  _reversal uuid;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.import_validate') THEN
    RAISE EXCEPTION 'Droit requis : valider un import (accounting.import_validate)' USING ERRCODE = '42501';
  END IF;
  IF _reason IS NULL OR btrim(_reason) = '' THEN
    RAISE EXCEPTION 'Indiquez le motif de la contre-passation de la reprise' USING ERRCODE = 'QG044';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('gl_opening:' || _tenant::text));
  SELECT * INTO _run FROM public.gl_opening_imports WHERE id = _import_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Reprise introuvable dans votre société' USING ERRCODE = '42501'; END IF;
  IF _run.status <> 'validated' OR NOT EXISTS (SELECT 1 FROM public.journal_entries
                                                WHERE id = _run.entry_id AND tenant_id = _tenant AND status = 'posted') THEN
    RAISE EXCEPTION 'Seule une reprise comptabilisée se contre-passe' USING ERRCODE = 'QG044';
  END IF;
  PERFORM set_config('qerp.year_end_close', _tenant::text || ':' || _run.balance_date::text, true);
  _reversal := public.reverse_journal_entry(_run.entry_id, _run.balance_date,
                                            'Reprise des soldes contre-passée : ' || btrim(_reason));
  PERFORM set_config('qerp.year_end_close', '', true);
  UPDATE public.gl_opening_imports SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now()
   WHERE id = _run.id RETURNING * INTO _run;
  RETURN to_jsonb(_run) || jsonb_build_object('reversal_entry_id', _reversal);
END $$;
REVOKE EXECUTE ON FUNCTION public.reverse_gl_opening_import(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reverse_gl_opening_import(uuid, text) TO authenticated;

-- Conditions d'une reprise (V362), redéfinies : la contre-passation d'une écriture AN (même date) ne compte pas comme
-- historique antérieur, sinon une reprise contre-passée ne pourrait jamais être refaite.
CREATE OR REPLACE FUNCTION public.gl_opening_assert_allowed(_tenant uuid, _balance_date date) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_years
                  WHERE tenant_id = _tenant AND start_date = _balance_date + 1 AND status <> 'closed') THEN
    RAISE EXCEPTION 'La date des soldes doit être la veille du début d''un exercice non clôturé (ex. 31/12/2041 pour un exercice ouvert au 01/01/2042) : créez d''abord l''exercice'
      USING ERRCODE = 'QG044';
  END IF;
  IF EXISTS (SELECT 1 FROM public.journal_entries e
              WHERE e.tenant_id = _tenant AND e.entry_date <= _balance_date AND e.status IN ('posted', 'pending', 'consolidated', 'reversed')
                AND e.source <> 'opening_balance'
                AND NOT (e.source = 'reversal' AND EXISTS (SELECT 1 FROM public.journal_entries o
                                                            WHERE o.tenant_id = _tenant AND o.source = 'opening_balance'
                                                              AND o.status = 'reversed'
                                                              AND e.entry_number LIKE 'REV-' || o.entry_number || '-%'))) THEN
    RAISE EXCEPTION 'Des écritures existent déjà au % ou avant : la reprise des soldes précède tout historique',
      to_char(_balance_date, 'DD/MM/YYYY') USING ERRCODE = 'QG044';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gl_opening_imports i JOIN public.journal_entries e ON e.id = i.entry_id
              WHERE i.tenant_id = _tenant AND i.status = 'validated' AND e.status = 'posted') THEN
    RAISE EXCEPTION 'Une reprise des soldes est déjà comptabilisée : contre-passez-la avant d''en valider une autre'
      USING ERRCODE = 'QG044';
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_opening_assert_allowed(uuid, date) FROM PUBLIC, anon, authenticated;

SELECT public.install_tenant_isolation_triggers();
