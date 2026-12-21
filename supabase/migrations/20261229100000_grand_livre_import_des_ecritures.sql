-- V420 — Grand livre, WP32 (D-GL-SF-001, audit docs/audit-erp/48 §22) : import d'écritures courantes depuis un fichier.
--
-- Références : SAP Fiori « Upload General Journal Entries » (modèle, contrôle, puis comptabilisation), Sage 300
-- « Import de lots » du grand livre, D365 entité de données des journaux.
--
-- Circuit (modèle de la reprise des soldes, V362) : préparation ligne par ligne et pièce par pièce (droit
-- accounting.import) ; rien n'est comptabilisé → validation par une seconde personne par défaut (droit
-- accounting.import_validate, règle chart_import_settings.require_second_person ; décision du propriétaire du
-- 20/12/2026) → une écriture par pièce, créée par create_journal_entry (V360 / V361) SOUS LES DROITS DE L'APPELANT :
-- origine « manual », donc l'approbation des écritures manuelles (V361), les périodes (V33), l'analytique obligatoire
-- (QG002) et les contrôles de comptes s'appliquent sans exception. Tout ou rien : un refus annule l'import entier.
-- À la préparation, chaque pièce équilibrée est aussi passée À BLANC (écriture créée puis annulée dans une
-- sous-transaction) : un refus que seule la comptabilisation révèle (analytique obligatoire, compte, période…) est
-- montré sur la pièce, avant la validation. Une référence de pièce déjà présente au journal est refusée (un même
-- fichier importé deux fois ne passe pas deux fois). Journal : celui de l'origine « manual » (OD) ; le fichier ne
-- choisit pas de journal (écart déclaré, audit 48 §22). Erreurs : QG060.

CREATE TABLE public.gl_entry_imports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  file_name text,
  status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared', 'validated', 'cancelled')),
  row_count integer NOT NULL DEFAULT 0,
  error_count integer NOT NULL DEFAULT 0,
  piece_count integer NOT NULL DEFAULT 0,
  total_debit numeric(18, 2) NOT NULL DEFAULT 0,
  total_credit numeric(18, 2) NOT NULL DEFAULT 0,
  blocking text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  validated_by uuid,
  validated_at timestamptz,
  cancelled_by uuid,
  cancelled_at timestamptz
);
CREATE INDEX gl_entry_imports_tenant ON public.gl_entry_imports (tenant_id, created_at DESC);
COMMENT ON TABLE public.gl_entry_imports IS
  'Imports d''écritures courantes (V420) : préparés, validés (une écriture par pièce), ou annulés. Lecture seule.';

CREATE TABLE public.gl_entry_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  import_id uuid NOT NULL REFERENCES public.gl_entry_imports(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  row_no integer NOT NULL,
  piece text,
  entry_date date,
  label text,
  account_code text,
  account_id uuid REFERENCES public.gl_accounts(id),
  debit numeric(18, 2) NOT NULL DEFAULT 0,
  credit numeric(18, 2) NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('ok', 'error', 'ignored')),
  message text,
  entry_id uuid REFERENCES public.journal_entries(id),
  UNIQUE (import_id, row_no)
);
CREATE INDEX gl_entry_import_rows_account ON public.gl_entry_import_rows (account_id);
CREATE INDEX gl_entry_import_rows_entry ON public.gl_entry_import_rows (entry_id);

ALTER TABLE public.gl_entry_imports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gl_entry_import_rows ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture habilitée" ON public.gl_entry_imports FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid())
         AND (public.has_permission(auth.uid(), 'accounting.import') OR public.has_permission(auth.uid(), 'accounting.import_validate')));
CREATE POLICY "Lecture habilitée" ON public.gl_entry_import_rows FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid())
         AND (public.has_permission(auth.uid(), 'accounting.import') OR public.has_permission(auth.uid(), 'accounting.import_validate')));
REVOKE ALL ON public.gl_entry_imports, public.gl_entry_import_rows FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gl_entry_imports, public.gl_entry_import_rows TO authenticated;

DO $company_module_policies$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['gl_entry_imports', 'gl_entry_import_rows'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''GL''))) WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
  END LOOP;
END $company_module_policies$;

-- Date lue d'un fichier : AAAA-MM-JJ ou JJ/MM/AAAA ; vide ou illisible = NULL.
CREATE FUNCTION public.gl_import_date(_v text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path = public AS $$
DECLARE _t text := btrim(coalesce(_v, ''));
BEGIN
  IF _t ~ '^\d{4}-\d{2}-\d{2}$' THEN RETURN _t::date; END IF;
  IF _t ~ '^\d{1,2}/\d{1,2}/\d{4}$' THEN RETURN to_date(_t, 'DD/MM/YYYY'); END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_import_date(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_import_date(text) TO authenticated;

-- ─── Préparation : contrôle ligne par ligne puis pièce par pièce, rien n'est comptabilisé ───
-- _rows : [{ piece, date, label, code, debit, credit }] (montants : nombre ou texte « 1 234,56 », gl_opening_amount).
CREATE FUNCTION public.prepare_gl_entry_import(_file_name text, _rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_entry_imports;
  _r jsonb; _no bigint;
  _piece text; _date date; _code text; _a public.gl_accounts; _debit numeric; _credit numeric; _status text; _msg text;
  _p record;
  _lines jsonb;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.import') THEN
    RAISE EXCEPTION 'Droit requis : préparer un import (accounting.import)' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(_rows) < 1 OR jsonb_array_length(_rows) > 5000 THEN
    RAISE EXCEPTION '1 à 5 000 lignes requises' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.gl_entry_imports (tenant_id, file_name, created_by)
  VALUES (_tenant, nullif(btrim(_file_name), ''), auth.uid()) RETURNING * INTO _run;

  FOR _r, _no IN SELECT value, ordinality FROM jsonb_array_elements(_rows) WITH ORDINALITY LOOP
    _piece := nullif(btrim(_r->>'piece'), '');
    _date := public.gl_import_date(_r->>'date');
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
    ELSIF _piece IS NULL THEN _status := 'error'; _msg := 'Pièce manquante : elle regroupe les lignes d''une même écriture';
    ELSIF _date IS NULL THEN _status := 'error'; _msg := 'Date manquante ou illisible (JJ/MM/AAAA)';
    ELSIF _code IS NULL THEN _status := 'error'; _msg := 'Compte manquant';
    ELSIF _a.id IS NULL THEN _status := 'error'; _msg := 'Compte inconnu dans le plan de la société';
    ELSIF NOT _a.is_active THEN _status := 'error'; _msg := 'Compte inactif';
    ELSIF _a.is_header THEN _status := 'error'; _msg := 'Compte de regroupement : non imputable';
    ELSIF _a.posting_mode = 'blocked' THEN _status := 'error'; _msg := 'Compte bloqué';
    ELSIF _a.posting_mode = 'automatic_only' THEN _status := 'error'; _msg := 'Compte réservé aux écritures automatiques des modules';
    ELSIF _debit > 0 AND _credit > 0 THEN _status := 'error'; _msg := 'Débit et crédit sur la même ligne';
    END IF;
    INSERT INTO public.gl_entry_import_rows (import_id, tenant_id, row_no, piece, entry_date, label, account_code, account_id, debit, credit, status, message)
    VALUES (_run.id, _tenant, _no, _piece, _date, coalesce(nullif(btrim(_r->>'label'), ''), _a.name), _code, _a.id,
            coalesce(greatest(_debit, 0), 0), coalesce(greatest(_credit, 0), 0), _status, _msg);
  END LOOP;

  -- Contrôles par pièce, sur ses lignes valides : une date, deux lignes, équilibre, période ouverte.
  FOR _p IN SELECT piece, count(*) AS n, count(DISTINCT entry_date) AS dates, min(entry_date) AS d,
                   sum(debit) AS deb, sum(credit) AS cre
              FROM public.gl_entry_import_rows WHERE import_id = _run.id AND status = 'ok' GROUP BY piece LOOP
    _msg := NULL;
    IF EXISTS (SELECT 1 FROM public.gl_entry_import_rows WHERE import_id = _run.id AND piece = _p.piece AND status = 'error') THEN
      _msg := format('Pièce %s : une autre de ses lignes est en erreur', _p.piece);
    ELSIF _p.dates > 1 THEN _msg := format('Pièce %s : plusieurs dates', _p.piece);
    ELSIF _p.n < 2 THEN _msg := format('Pièce %s : une écriture comporte au moins deux lignes', _p.piece);
    ELSIF _p.deb <> _p.cre THEN _msg := format('Pièce %s déséquilibrée : débit %s, crédit %s', _p.piece, _p.deb, _p.cre);
    ELSIF EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.tenant_id = _tenant AND e.entry_number = _p.piece) THEN
      _msg := format('Pièce %s déjà présente au journal : référence à changer, ou fichier déjà importé', _p.piece);
    ELSE
      SELECT jsonb_agg(jsonb_build_object('account_id', r.account_id, 'description', r.label, 'debit', r.debit, 'credit', r.credit) ORDER BY r.row_no)
        INTO _lines FROM public.gl_entry_import_rows r WHERE r.import_id = _run.id AND r.piece = _p.piece AND r.status = 'ok';
      -- Passage à blanc : tout est annulé par la sous-transaction (écriture, numéro de pièce, piste d'audit).
      BEGIN
        PERFORM public.assert_fiscal_period_open(_tenant, _p.d, 'GL');
        PERFORM public.create_journal_entry(jsonb_build_object('entry_number', _p.piece, 'entry_date', _p.d), _lines, true, NULL);
        RAISE EXCEPTION 'passage à blanc' USING ERRCODE = 'QG06X';
      EXCEPTION
        WHEN SQLSTATE 'QG06X' THEN NULL;
        WHEN OTHERS THEN _msg := format('Pièce %s : %s', _p.piece, SQLERRM);
      END;
    END IF;
    IF _msg IS NOT NULL THEN
      UPDATE public.gl_entry_import_rows SET status = 'error', message = _msg
       WHERE import_id = _run.id AND piece = _p.piece AND status = 'ok';
    END IF;
  END LOOP;

  UPDATE public.gl_entry_imports i SET
    row_count = s.n, error_count = s.e, piece_count = s.p, total_debit = s.d, total_credit = s.c,
    blocking = CASE WHEN s.e > 0 THEN 'Corrigez les lignes en erreur'
                    WHEN s.p = 0 THEN 'Aucune écriture à importer' END
    FROM (SELECT count(*) FILTER (WHERE status <> 'ignored') AS n, count(*) FILTER (WHERE status = 'error') AS e,
                 count(DISTINCT piece) FILTER (WHERE status = 'ok') AS p,
                 coalesce(sum(debit) FILTER (WHERE status = 'ok'), 0) AS d, coalesce(sum(credit) FILTER (WHERE status = 'ok'), 0) AS c
            FROM public.gl_entry_import_rows WHERE import_id = _run.id) s
   WHERE i.id = _run.id RETURNING i.* INTO _run;
  RETURN to_jsonb(_run);
END $$;
REVOKE EXECUTE ON FUNCTION public.prepare_gl_entry_import(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.prepare_gl_entry_import(text, jsonb) TO authenticated;

-- ─── Validation, en trois temps dans UNE transaction ───
-- 1. gl_entry_import_claim (interne au circuit) : droit, import préparé et sans blocage, seconde personne, verrou.
CREATE FUNCTION public.gl_entry_import_claim(_import_id uuid) RETURNS public.gl_entry_imports
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_entry_imports;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.import_validate') THEN
    RAISE EXCEPTION 'Droit requis : valider un import (accounting.import_validate)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _run FROM public.gl_entry_imports WHERE id = _import_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Import introuvable dans votre société' USING ERRCODE = '42501'; END IF;
  IF _run.status <> 'prepared' THEN RAISE EXCEPTION 'Seul un import préparé se valide' USING ERRCODE = 'QG060'; END IF;
  IF (public.chart_import_setting(_tenant)).require_second_person AND _run.created_by = auth.uid() THEN
    RAISE EXCEPTION 'L''import se valide par une autre personne que celle qui l''a préparé' USING ERRCODE = 'QG060';
  END IF;
  IF _run.blocking IS NOT NULL THEN RAISE EXCEPTION 'Import non validable : %', _run.blocking USING ERRCODE = 'QG060'; END IF;
  -- Deux imports du même fichier préparés avant toute validation : le second est refusé ici.
  IF EXISTS (SELECT 1 FROM public.gl_entry_import_rows r JOIN public.journal_entries e ON e.tenant_id = _tenant AND e.entry_number = r.piece
              WHERE r.import_id = _import_id AND r.status = 'ok') THEN
    RAISE EXCEPTION 'Une pièce de l''import est déjà présente au journal (fichier déjà importé ?)' USING ERRCODE = 'QG060';
  END IF;
  RETURN _run;
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_entry_import_claim(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_entry_import_claim(uuid) TO authenticated;

-- 3. gl_entry_import_finish : refait les contrôles de la prise en charge (droit, seconde personne, blocage), puis
--    n'accepte que des écritures créées DANS CETTE TRANSACTION par l'appelant, d'origine « manual », une par pièce de
--    l'import ; puis marque l'import validé. Sans elles, rien n'est marqué.
CREATE FUNCTION public.gl_entry_import_finish(_import_id uuid, _entries jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_entry_imports;
  _expected integer;
  _given integer;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.import_validate') THEN
    RAISE EXCEPTION 'Droit requis : valider un import (accounting.import_validate)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _run FROM public.gl_entry_imports WHERE id = _import_id AND tenant_id = _tenant AND status = 'prepared' FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Seul un import préparé de votre société se valide' USING ERRCODE = 'QG060'; END IF;
  IF (public.chart_import_setting(_tenant)).require_second_person AND _run.created_by = auth.uid() THEN
    RAISE EXCEPTION 'L''import se valide par une autre personne que celle qui l''a préparé' USING ERRCODE = 'QG060';
  END IF;
  IF _run.blocking IS NOT NULL THEN RAISE EXCEPTION 'Import non validable : %', _run.blocking USING ERRCODE = 'QG060'; END IF;
  SELECT count(DISTINCT piece) INTO _expected FROM public.gl_entry_import_rows WHERE import_id = _import_id AND status = 'ok';
  SELECT count(*) INTO _given
    FROM jsonb_to_recordset(_entries) AS x(piece text, entry_id uuid)
    JOIN public.journal_entries e ON e.id = x.entry_id
   WHERE e.tenant_id = _tenant AND e.source = 'manual' AND e.created_by = auth.uid() AND e.created_at = now()
     AND e.entry_number = x.piece
     AND EXISTS (SELECT 1 FROM public.gl_entry_import_rows r WHERE r.import_id = _import_id AND r.status = 'ok' AND r.piece = x.piece);
  IF _given IS DISTINCT FROM _expected OR jsonb_array_length(_entries) <> _expected THEN
    RAISE EXCEPTION 'Écritures de l''import incomplètes (% sur %)', coalesce(_given, 0), _expected USING ERRCODE = 'QG060';
  END IF;
  UPDATE public.gl_entry_import_rows r SET entry_id = x.entry_id
    FROM jsonb_to_recordset(_entries) AS x(piece text, entry_id uuid)
   WHERE r.import_id = _import_id AND r.status = 'ok' AND r.piece = x.piece;
  UPDATE public.gl_entry_imports SET status = 'validated', validated_by = auth.uid(), validated_at = now()
   WHERE id = _import_id RETURNING * INTO _run;
  RETURN to_jsonb(_run);
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_entry_import_finish(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_entry_import_finish(uuid, jsonb) TO authenticated;

-- 2. validate_gl_entry_import (SECURITY INVOKER) : les écritures sont créées sous les droits de l'appelant, par
--    create_journal_entry, comme une saisie manuelle ; elles sont comptabilisées, ou soumises à approbation (V361).
CREATE FUNCTION public.validate_gl_entry_import(_import_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  _run public.gl_entry_imports;
  _p record;
  _entry jsonb;
  _done jsonb := '[]'::jsonb;
BEGIN
  _run := public.gl_entry_import_claim(_import_id);
  FOR _p IN SELECT r.piece, min(r.entry_date) AS d, min(r.row_no) AS first_row,
                   jsonb_agg(jsonb_build_object('account_id', r.account_id, 'description', r.label,
                                                'debit', r.debit, 'credit', r.credit) ORDER BY r.row_no) AS lines
              FROM public.gl_entry_import_rows r
             WHERE r.import_id = _import_id AND r.status = 'ok'
             GROUP BY r.piece ORDER BY min(r.entry_date), min(r.row_no) LOOP
    BEGIN
      _entry := public.create_journal_entry(
        jsonb_build_object('entry_number', _p.piece, 'entry_date', _p.d,
                           'description', coalesce((SELECT r.label FROM public.gl_entry_import_rows r
                                                     WHERE r.import_id = _import_id AND r.row_no = _p.first_row),
                                                   'Import ' || coalesce(_run.file_name, ''))),
        _p.lines, true, md5(_import_id::text || ':' || _p.piece)::uuid);
    EXCEPTION WHEN OTHERS THEN
      -- Tout ou rien : le refus annule l'import entier ; il nomme la pièce et garde son code (QG002, QG003, 42501…).
      RAISE EXCEPTION 'Pièce % : %', _p.piece, SQLERRM USING ERRCODE = SQLSTATE;
    END;
    _done := _done || jsonb_build_array(jsonb_build_object('piece', _p.piece, 'entry_id', _entry->>'id'));
  END LOOP;
  RETURN public.gl_entry_import_finish(_import_id, _done);
END $$;
REVOKE EXECUTE ON FUNCTION public.validate_gl_entry_import(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.validate_gl_entry_import(uuid) TO authenticated;

CREATE FUNCTION public.cancel_gl_entry_import(_import_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_entry_imports;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL
     OR NOT (public.has_permission(auth.uid(), 'accounting.import') OR public.has_permission(auth.uid(), 'accounting.import_validate')) THEN
    RAISE EXCEPTION 'Droit requis : import (accounting.import)' USING ERRCODE = '42501';
  END IF;
  UPDATE public.gl_entry_imports SET status = 'cancelled', cancelled_by = auth.uid(), cancelled_at = now()
   WHERE id = _import_id AND tenant_id = _tenant AND status = 'prepared' RETURNING * INTO _run;
  IF NOT FOUND THEN RAISE EXCEPTION 'Seul un import préparé de votre société s''annule' USING ERRCODE = 'QG060'; END IF;
  RETURN to_jsonb(_run);
END $$;
REVOKE EXECUTE ON FUNCTION public.cancel_gl_entry_import(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.cancel_gl_entry_import(uuid) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
