-- V542 — Grand livre : l'import d'écritures accepte le journal et les sections analytiques (audit 72, R2 ; écart déclaré
-- par V420). Deux colonnes facultatives : « Journal » (code ou libellé d'un journal actif de la société) et « Section »
-- (CODE quand il est unique, sinon AXE/CODE ; plusieurs axes séparés par « | »). Sans elles, rien ne change : journal de
-- l'origine « manual » (V366) et sections vides.
--
-- Le journal devient un choix de create_journal_entry (clé facultative journal_code) : numéro de pièce et lot suivent le
-- journal choisi. SAP (type de pièce choisi à la saisie), Sage 100 et Sage 300 (code journal / source) font de même.

ALTER TABLE public.gl_entry_import_rows
  ADD COLUMN journal_code text,
  ADD COLUMN sections text,
  ADD COLUMN analytics jsonb;
COMMENT ON COLUMN public.gl_entry_import_rows.analytics IS 'Sections reconnues : objet axe (uuid) → valeur (uuid) (V542)';

-- Journal utilisable par la société : son journal actif, sinon un journal commun ; par code, à défaut par libellé.
CREATE FUNCTION public.usable_journal_code(_tenant uuid, _text text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH j AS (
    SELECT t.code, t.label, t.active FROM public.tenant_journals t WHERE t.tenant_id = _tenant
    UNION ALL
    SELECT a.code, a.label, true FROM public.accounting_journals a
     WHERE NOT EXISTS (SELECT 1 FROM public.tenant_journals t WHERE t.tenant_id = _tenant AND t.code = a.code)
  )
  SELECT j.code FROM j WHERE j.active AND (upper(j.code) = upper(btrim(_text)) OR lower(j.label) = lower(btrim(_text)))
   ORDER BY (upper(j.code) = upper(btrim(_text))) DESC, j.code LIMIT 1
$$;
REVOKE EXECUTE ON FUNCTION public.usable_journal_code(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assign_journal_batch()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || NEW.tenant_id::text, 0));
  -- V542 : une écriture manuelle peut choisir son journal ; celui d'une pièce de module reste déterminé par son origine.
  IF NEW.source = 'manual' AND nullif(btrim(NEW.journal_code), '') IS NOT NULL THEN
    IF public.usable_journal_code(NEW.tenant_id, NEW.journal_code) IS NULL THEN
      RAISE EXCEPTION 'Journal « % » inconnu ou inactif dans la société', NEW.journal_code USING ERRCODE = '22023';
    END IF;
    NEW.journal_code := public.usable_journal_code(NEW.tenant_id, NEW.journal_code);
  ELSE
    NEW.journal_code := public.journal_for_source(NEW.tenant_id, NEW.source);
  END IF;
  NEW.batch_id := public.period_batch(NEW.tenant_id, NEW.journal_code, NEW.entry_date);
  -- Écriture d'un module transféré à la demande : numéro provisoire, le définitif est attribué au transfert
  -- dans l'ordre chronologique (pas de trou). La fonction de transfert numérote ses propres écritures.
  IF current_setting('qerp.gl_transfer', true) IS DISTINCT FROM 'on' AND public.gl_transfer_deferred(NEW.tenant_id, NEW.source) THEN
    NEW.piece_number := 'ATT-' || NEW.journal_code || '-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 12));
  ELSIF NEW.source = 'manual' AND NEW.status = 'draft' THEN
    -- V496 : numéro définitif à la comptabilisation (number_manual_journal_entry).
    NEW.piece_number := 'BR-' || NEW.journal_code || '-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 8));
  ELSE
    NEW.piece_number := public.next_piece_number(NEW.tenant_id, NEW.journal_code, NEW.entry_date);
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.create_journal_entry(_entry jsonb, _lines jsonb, _post boolean DEFAULT false, _request_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _number text := nullif(btrim(_entry->>'entry_number'), '');
  _id uuid;
  _line jsonb;
  _line_id uuid;
  _n integer;
  _e public.journal_entries;
BEGIN
  IF auth.uid() IS NULL OR _tenant IS NULL THEN
    RAISE EXCEPTION 'Session et société requises' USING ERRCODE = '42501';
  END IF;
  IF _request_id IS NOT NULL THEN
    SELECT * INTO _e FROM public.journal_entries WHERE tenant_id = _tenant AND client_request_id = _request_id;
    IF FOUND THEN RETURN to_jsonb(_e) || jsonb_build_object('replayed', true); END IF;
  END IF;
  IF _number IS NULL THEN
    RAISE EXCEPTION 'Référence de l''écriture obligatoire' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) < 2 THEN
    RAISE EXCEPTION 'Une écriture comporte au moins deux lignes' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by, client_request_id, entry_batch_id, journal_code)
  VALUES (_tenant, _number, coalesce((_entry->>'entry_date')::date, current_date), nullif(btrim(_entry->>'description'), ''),
          'manual', 'draft', auth.uid(), _request_id, nullif(_entry->>'entry_batch_id', '')::uuid, nullif(btrim(_entry->>'journal_code'), ''))
  ON CONFLICT (tenant_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
  RETURNING id INTO _id;
  IF _id IS NULL THEN
    -- Requête identique concurrente, validée entre la lecture et l'insertion.
    SELECT * INTO _e FROM public.journal_entries WHERE tenant_id = _tenant AND client_request_id = _request_id;
    RETURN to_jsonb(_e) || jsonb_build_object('replayed', true);
  END IF;

  PERFORM public.replace_journal_entry_lines(_id, _lines);

  IF _post THEN
    IF public.manual_entry_needs_approval(_id) THEN
      -- V361 : comptabiliser une écriture à approuver = la soumettre ; elle sera comptabilisée à l'approbation.
      PERFORM public.submit_journal_entry(_id);
    ELSE
      UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _id;
      GET DIAGNOSTICS _n = ROW_COUNT;
      -- La RLS filtre sans erreur : zéro ligne touchée est un refus, pas un brouillon silencieux.
      IF _n = 0 THEN RAISE EXCEPTION 'Comptabilisation refusée : droit insuffisant' USING ERRCODE = '42501'; END IF;
    END IF;
  END IF;

  SELECT * INTO _e FROM public.journal_entries WHERE id = _id;
  RETURN to_jsonb(_e) || jsonb_build_object('replayed', false);
END $function$;

-- Sections d'un texte « SITE/OUAGA | PROJ-12 » : objet axe → valeur, ou le motif du refus.
CREATE FUNCTION public.gl_import_sections(_tenant uuid, _text text, OUT analytics jsonb, OUT problem text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _part text; _axis text; _code text; _n integer; _a uuid; _v uuid;
BEGIN
  analytics := '{}'::jsonb;
  FOR _part IN SELECT btrim(x) FROM regexp_split_to_table(coalesce(_text, ''), '[|;]') x WHERE btrim(x) <> '' LOOP
    _axis := CASE WHEN _part ~ '[/:]' THEN lower(btrim(regexp_replace(_part, '[/:].*$', ''))) END;
    _code := lower(btrim(CASE WHEN _part ~ '[/:]' THEN regexp_replace(_part, '^[^/:]*[/:]', '') ELSE _part END));
    SELECT count(*), min(v.axis_id::text)::uuid, min(v.id::text)::uuid INTO _n, _a, _v
      FROM public.analytic_values v JOIN public.analytic_axes x ON x.id = v.axis_id
     WHERE v.tenant_id = _tenant AND v.is_active AND x.is_active AND lower(v.code) = _code
       AND (_axis IS NULL OR _axis IN (lower(x.code), lower(x.name)));
    IF _n = 0 THEN problem := format('Section « %s » inconnue ou inactive', _part); RETURN; END IF;
    IF _n > 1 THEN problem := format('Section « %s » présente sur plusieurs axes : écrivez AXE/CODE', _part); RETURN; END IF;
    IF analytics ? _a::text THEN problem := format('Section « %s » : deux sections du même axe sur la ligne', _part); RETURN; END IF;
    analytics := analytics || jsonb_build_object(_a::text, _v::text);
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_import_sections(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.prepare_gl_entry_import(_file_name text, _rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _run public.gl_entry_imports;
  _r jsonb; _no bigint;
  _piece text; _date date; _code text; _a public.gl_accounts; _debit numeric; _credit numeric; _status text; _msg text;
  _p record;
  _lines jsonb;
  _journal_text text; _journal text; _sections text; _s record;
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
    _journal_text := nullif(btrim(_r->>'journal'), '');
    _journal := CASE WHEN _journal_text IS NOT NULL THEN public.usable_journal_code(_tenant, _journal_text) END;
    _sections := nullif(btrim(_r->>'sections'), '');
    SELECT * INTO _s FROM public.gl_import_sections(_tenant, _sections);
    IF _code IS NOT NULL THEN
      SELECT * INTO _a FROM public.gl_accounts WHERE id = public.resolve_gl_account(_tenant, _code);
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
    ELSIF _journal_text IS NOT NULL AND _journal IS NULL THEN _status := 'error'; _msg := format('Journal « %s » inconnu ou inactif', _journal_text);
    ELSIF _s.problem IS NOT NULL THEN _status := 'error'; _msg := _s.problem;
    END IF;
    INSERT INTO public.gl_entry_import_rows (import_id, tenant_id, row_no, piece, entry_date, label, account_code, account_id, debit, credit, status, message,
                                             journal_code, sections, analytics)
    VALUES (_run.id, _tenant, _no, _piece, _date, coalesce(nullif(btrim(_r->>'label'), ''), _a.name), _code, _a.id,
            coalesce(greatest(_debit, 0), 0), coalesce(greatest(_credit, 0), 0), _status, _msg,
            coalesce(_journal, _journal_text), _sections, nullif(_s.analytics, '{}'::jsonb));
  END LOOP;

  -- Contrôles par pièce, sur ses lignes valides : une date, deux lignes, équilibre, période ouverte.
  FOR _p IN SELECT piece, count(*) AS n, count(DISTINCT entry_date) AS dates, min(entry_date) AS d,
                   sum(debit) AS deb, sum(credit) AS cre, count(DISTINCT journal_code) AS journals, max(journal_code) AS journal
              FROM public.gl_entry_import_rows WHERE import_id = _run.id AND status = 'ok' GROUP BY piece LOOP
    _msg := NULL;
    IF EXISTS (SELECT 1 FROM public.gl_entry_import_rows WHERE import_id = _run.id AND piece = _p.piece AND status = 'error') THEN
      _msg := format('Pièce %s : une autre de ses lignes est en erreur', _p.piece);
    ELSIF _p.dates > 1 THEN _msg := format('Pièce %s : plusieurs dates', _p.piece);
    ELSIF _p.journals > 1 THEN _msg := format('Pièce %s : plusieurs journaux', _p.piece);
    ELSIF _p.n < 2 THEN _msg := format('Pièce %s : une écriture comporte au moins deux lignes', _p.piece);
    ELSIF _p.deb <> _p.cre THEN _msg := format('Pièce %s déséquilibrée : débit %s, crédit %s', _p.piece, _p.deb, _p.cre);
    ELSIF EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.tenant_id = _tenant AND e.entry_number = _p.piece) THEN
      _msg := format('Pièce %s déjà présente au journal : référence à changer, ou fichier déjà importé', _p.piece);
    ELSE
      SELECT jsonb_agg(jsonb_build_object('account_id', r.account_id, 'description', r.label, 'debit', r.debit, 'credit', r.credit,
                                          'analytics', r.analytics) ORDER BY r.row_no)
        INTO _lines FROM public.gl_entry_import_rows r WHERE r.import_id = _run.id AND r.piece = _p.piece AND r.status = 'ok';
      -- Passage à blanc : tout est annulé par la sous-transaction (écriture, numéro de pièce, piste d'audit).
      BEGIN
        PERFORM public.assert_fiscal_period_open(_tenant, _p.d, 'GL');
        PERFORM public.create_journal_entry(jsonb_build_object('entry_number', _p.piece, 'entry_date', _p.d, 'journal_code', _p.journal), _lines, true, NULL);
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
END $function$;

CREATE OR REPLACE FUNCTION public.validate_gl_entry_import(_import_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  _run public.gl_entry_imports;
  _p record;
  _entry jsonb;
  _done jsonb := '[]'::jsonb;
BEGIN
  _run := public.gl_entry_import_claim(_import_id);
  FOR _p IN SELECT r.piece, min(r.entry_date) AS d, min(r.row_no) AS first_row, max(r.journal_code) AS journal,
                   jsonb_agg(jsonb_build_object('account_id', r.account_id, 'description', r.label,
                                                'debit', r.debit, 'credit', r.credit, 'analytics', r.analytics) ORDER BY r.row_no) AS lines
              FROM public.gl_entry_import_rows r
             WHERE r.import_id = _import_id AND r.status = 'ok'
             GROUP BY r.piece ORDER BY min(r.entry_date), min(r.row_no) LOOP
    BEGIN
      _entry := public.create_journal_entry(
        jsonb_build_object('entry_number', _p.piece, 'entry_date', _p.d, 'journal_code', _p.journal,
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
END $function$;
