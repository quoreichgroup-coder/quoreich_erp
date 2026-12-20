-- V362 — Grand livre, lot GL-3 (D-GL-SF-001 §26 Migration, audit docs/audit-erp/48, G-06).
--
-- Reprise des soldes d'ouverture (SAP « legacy data transfer » de balance au jour de bascule, Sage 300 « opening
-- balances » par écriture, D365 « opening transactions »). Décision D4 : par ÉCRITURE datée, pas par soldes hors
-- journal : depuis V121 les soldes de bilan sont le cumul des lignes d'écriture, un solde hors journal serait ignoré
-- des états.
--
-- Circuit (modèle de l'import du plan, V65) : préparation ligne par ligne (droit accounting.import) → validation par
-- une seconde personne (droit accounting.import_validate, règle chart_import_settings.require_second_person) →
-- UNE écriture d'origine « opening_balance », datée de la date des soldes = la veille du début d'un exercice.
-- Elle précède donc tout exercice de la société : aucun flux de période (compte de résultat, tableau des flux,
-- budgets, contrôles) ne la compte, seuls les soldes cumulés l'intègrent. Comptes de bilan seulement : le
-- résultat de l'exercice précédent se reprend en 12 / 13.
-- La fonction de validation comptabilise hors exercice par le passe-droit de V121 (qerp.year_end_close), posé et
-- retiré dans la même transaction. Une reprise erronée se contre-passe (reverse_journal_entry), puis se refait.

CREATE TABLE public.gl_opening_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  balance_date date NOT NULL,
  file_name text,
  status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared', 'validated', 'cancelled')),
  row_count integer NOT NULL DEFAULT 0,
  error_count integer NOT NULL DEFAULT 0,
  total_debit numeric(18, 2) NOT NULL DEFAULT 0,
  total_credit numeric(18, 2) NOT NULL DEFAULT 0,
  blocking text,
  entry_id uuid REFERENCES public.journal_entries(id),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  validated_by uuid,
  validated_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz
);
CREATE INDEX gl_opening_imports_tenant ON public.gl_opening_imports (tenant_id, created_at DESC);
COMMENT ON TABLE public.gl_opening_imports IS
  'Reprises de soldes d''ouverture (V362) : préparées, validées par une seconde personne, ou annulées. Lecture seule.';

CREATE TABLE public.gl_opening_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL REFERENCES public.gl_opening_imports(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  row_no integer NOT NULL,
  account_code text,
  account_id uuid REFERENCES public.gl_accounts(id),
  label text,
  debit numeric(18, 2) NOT NULL DEFAULT 0,
  credit numeric(18, 2) NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('ok', 'error', 'ignored')),
  message text,
  UNIQUE (import_id, row_no)
);
CREATE INDEX gl_opening_import_rows_account ON public.gl_opening_import_rows (account_id);

ALTER TABLE public.gl_opening_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gl_opening_import_rows ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture habilitée" ON public.gl_opening_imports FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid())
         AND (public.has_permission(auth.uid(), 'accounting.import') OR public.has_permission(auth.uid(), 'accounting.import_validate')));
CREATE POLICY "Lecture habilitée" ON public.gl_opening_import_rows FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid())
         AND (public.has_permission(auth.uid(), 'accounting.import') OR public.has_permission(auth.uid(), 'accounting.import_validate')));
REVOKE ALL ON public.gl_opening_imports, public.gl_opening_import_rows FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gl_opening_imports, public.gl_opening_import_rows TO authenticated;

DO $company_module_policies$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['gl_opening_imports', 'gl_opening_import_rows'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''GL''))) WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
  END LOOP;
END $company_module_policies$;

-- Montant lu d'un fichier : nombre, ou texte « 1 234,56 » (espaces, espaces insécables, virgule décimale) ;
-- vide = 0 ; illisible = NULL.
CREATE FUNCTION public.gl_opening_amount(_v jsonb) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE _t text;
BEGIN
  IF _v IS NULL OR jsonb_typeof(_v) = 'null' THEN RETURN 0; END IF;
  IF jsonb_typeof(_v) = 'number' THEN RETURN (_v #>> '{}')::numeric; END IF;
  _t := regexp_replace(_v #>> '{}', '[\s\u00a0\u202f]', '', 'g');
  IF _t = '' THEN RETURN 0; END IF;
  _t := replace(_t, ',', '.');
  IF _t !~ '^-?[0-9]+(\.[0-9]+)?$' THEN RETURN NULL; END IF;
  RETURN _t::numeric;
END $$;
GRANT EXECUTE ON FUNCTION public.gl_opening_amount(jsonb) TO authenticated;

-- Conditions d'une reprise à cette date (interne).
CREATE FUNCTION public.gl_opening_assert_allowed(_tenant uuid, _balance_date date) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fiscal_years
                  WHERE tenant_id = _tenant AND start_date = _balance_date + 1 AND status <> 'closed') THEN
    RAISE EXCEPTION 'La date des soldes doit être la veille du début d''un exercice non clôturé (ex. 31/12/2041 pour un exercice ouvert au 01/01/2042) : créez d''abord l''exercice'
      USING ERRCODE = 'QG044';
  END IF;
  IF EXISTS (SELECT 1 FROM public.journal_entries
              WHERE tenant_id = _tenant AND entry_date <= _balance_date AND status IN ('posted', 'pending', 'consolidated', 'reversed')
                AND source <> 'opening_balance') THEN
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

-- ─── Préparation : contrôle ligne par ligne, rien n'est comptabilisé ───
CREATE FUNCTION public.prepare_gl_opening_import(_balance_date date, _file_name text, _rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_opening_imports;
  _r jsonb; _no bigint;
  _code text; _a public.gl_accounts; _debit numeric; _credit numeric; _status text; _msg text;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.import') THEN
    RAISE EXCEPTION 'Droit requis : préparer un import (accounting.import)' USING ERRCODE = '42501';
  END IF;
  IF _balance_date IS NULL OR jsonb_typeof(_rows) IS DISTINCT FROM 'array'
     OR jsonb_array_length(_rows) < 1 OR jsonb_array_length(_rows) > 5000 THEN
    RAISE EXCEPTION 'Date des soldes et 1 à 5 000 lignes requises' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('gl_opening:' || _tenant::text));
  PERFORM public.gl_opening_assert_allowed(_tenant, _balance_date);

  INSERT INTO public.gl_opening_imports (tenant_id, balance_date, file_name, created_by)
  VALUES (_tenant, _balance_date, nullif(btrim(_file_name), ''), auth.uid()) RETURNING * INTO _run;

  FOR _r, _no IN SELECT value, ordinality FROM jsonb_array_elements(_rows) WITH ORDINALITY LOOP
    _code := nullif(btrim(_r->>'code'), '');
    _debit := public.gl_opening_amount(_r->'debit');
    _credit := public.gl_opening_amount(_r->'credit');
    _a := NULL; _status := 'ok'; _msg := NULL;
    IF _code IS NOT NULL THEN
      SELECT * INTO _a FROM public.gl_accounts WHERE tenant_id = _tenant AND code = _code;
    END IF;
    IF _debit IS NULL OR _credit IS NULL THEN _status := 'error'; _msg := 'Montant illisible';
    ELSIF _debit < 0 OR _credit < 0 THEN _status := 'error'; _msg := 'Montant négatif : portez-le dans l''autre colonne';
    ELSIF _debit = 0 AND _credit = 0 THEN _status := 'ignored'; _msg := 'Ligne sans montant';
    ELSIF _code IS NULL THEN _status := 'error'; _msg := 'Compte manquant';
    ELSIF _a.id IS NULL THEN _status := 'error'; _msg := 'Compte inconnu dans le plan de la société';
    ELSIF NOT _a.is_active THEN _status := 'error'; _msg := 'Compte inactif';
    ELSIF _a.is_header THEN _status := 'error'; _msg := 'Compte de regroupement : non imputable';
    ELSIF _a.posting_mode = 'blocked' THEN _status := 'error'; _msg := 'Compte bloqué';
    ELSIF _a.account_type IN ('revenue', 'expense') THEN
      _status := 'error'; _msg := 'Compte de gestion : seuls les comptes de bilan se reprennent (résultat en 12 / 13)';
    ELSIF _debit > 0 AND _credit > 0 THEN _status := 'error'; _msg := 'Débit et crédit sur la même ligne';
    END IF;
    INSERT INTO public.gl_opening_import_rows (import_id, tenant_id, row_no, account_code, account_id, label, debit, credit, status, message)
    VALUES (_run.id, _tenant, _no, _code, _a.id, coalesce(nullif(btrim(_r->>'label'), ''), _a.name),
            CASE WHEN _status = 'ok' THEN _debit ELSE coalesce(greatest(_debit, 0), 0) END,
            CASE WHEN _status = 'ok' THEN _credit ELSE coalesce(greatest(_credit, 0), 0) END, _status, _msg);
  END LOOP;

  UPDATE public.gl_opening_imports i SET
    row_count = s.n, error_count = s.e, total_debit = s.d, total_credit = s.c,
    blocking = CASE WHEN s.e > 0 THEN 'Corrigez les lignes en erreur'
                    WHEN s.d = 0 THEN 'Aucun montant à reprendre'
                    WHEN s.d <> s.c THEN format('Balance déséquilibrée : débit %s, crédit %s', s.d, s.c) END
    FROM (SELECT count(*) FILTER (WHERE status <> 'ignored') AS n, count(*) FILTER (WHERE status = 'error') AS e,
                 coalesce(sum(debit) FILTER (WHERE status = 'ok'), 0) AS d, coalesce(sum(credit) FILTER (WHERE status = 'ok'), 0) AS c
            FROM public.gl_opening_import_rows WHERE import_id = _run.id) s
   WHERE i.id = _run.id RETURNING i.* INTO _run;
  RETURN to_jsonb(_run);
END $$;
REVOKE EXECUTE ON FUNCTION public.prepare_gl_opening_import(date, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prepare_gl_opening_import(date, text, jsonb) TO authenticated;

-- ─── Validation : une seconde personne, une écriture ───
CREATE FUNCTION public.validate_gl_opening_import(_import_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_opening_imports;
  _entry uuid;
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
  RETURN to_jsonb(_run);
END $$;
REVOKE EXECUTE ON FUNCTION public.validate_gl_opening_import(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_gl_opening_import(uuid) TO authenticated;

CREATE FUNCTION public.cancel_gl_opening_import(_import_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_opening_imports;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL
     OR NOT (public.has_permission(auth.uid(), 'accounting.import') OR public.has_permission(auth.uid(), 'accounting.import_validate')) THEN
    RAISE EXCEPTION 'Droit requis : import (accounting.import)' USING ERRCODE = '42501';
  END IF;
  UPDATE public.gl_opening_imports SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now()
   WHERE id = _import_id AND tenant_id = _tenant AND status = 'prepared' RETURNING * INTO _run;
  IF NOT FOUND THEN RAISE EXCEPTION 'Seule une reprise préparée de votre société s''annule' USING ERRCODE = 'QG044'; END IF;
  RETURN to_jsonb(_run);
END $$;
REVOKE EXECUTE ON FUNCTION public.cancel_gl_opening_import(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_gl_opening_import(uuid) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
