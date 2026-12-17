-- V264 — Import du plan comptable : codes complétés de zéros, type non reconnu, corrections groupées, rôles.
--
-- Constat (simulation du 11/12/2026 sur PLAN_COMPTABLE_SYSCOHADA_REVISE_COMPLET.xlsx, 1 468 comptes à 6 chiffres) :
--  1. la hiérarchie exigeait un préfixe littéral : 101000 n'était pas le parent de 101100 (1 304 lignes refusées).
--     Odoo rattache un compte à un groupe par préfixe significatif (131200 sous 131000) ; on fait de même :
--     account_code_root = code sans ses zéros finaux, au moins deux chiffres (100000 → 10, 101000 → 101), et un
--     compte de même longueur regroupe ceux dont la racine prolonge la sienne. Le préfixe littéral (41 → 411) reste.
--  2. une colonne « Type » d'un autre logiciel (G, GD de Sage) bloquait tout le fichier : une valeur non reconnue
--     devient un avertissement et le type est déduit du référentiel ; l'erreur ne reste que si rien ne le déduit.
--     Classe 9 (engagements hors bilan, analytique) : message explicite, la ligne est à ignorer.
--  3. corriger 209 lignes une à une relançait 209 fois le contrôle complet (plus de 5 minutes) :
--     update_chart_import_rows applique un lot de corrections puis contrôle une seule fois.
--  4. les rôles comptables restaient sur les comptes courts du référentiel (411, 521…) : les écritures n'allaient
--     pas sur le plan importé. À la validation (paramètre remap_posting_roles, actif par défaut, désactivable), un
--     rôle ou une ligne de jeu de comptes sur un compte jamais mouvementé passe au compte importé de même racine
--     (411 → 411000) ; le compte court, devenu sans usage, est désactivé avec replaced_by.

CREATE OR REPLACE FUNCTION public.account_code_root(_code text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN _code ~ '^[0-9]+$' THEN left(_code, greatest(2, length(rtrim(_code, '0')))) ELSE _code END
$$;

CREATE OR REPLACE FUNCTION public.account_code_is_ancestor(_parent text, _child text) RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = pg_catalog, public AS $$
  SELECT _parent IS NOT NULL AND _child IS NOT NULL AND _parent <> _child AND (
    (left(_child, length(_parent)) = _parent AND length(_child) > length(_parent))
    OR (length(_child) = length(_parent)
        AND length(public.account_code_root(_child)) > length(public.account_code_root(_parent))
        AND left(public.account_code_root(_child), length(public.account_code_root(_parent))) = public.account_code_root(_parent)))
$$;
GRANT EXECUTE ON FUNCTION public.account_code_root(text), public.account_code_is_ancestor(text, text) TO authenticated;

ALTER TABLE public.chart_import_settings ADD COLUMN IF NOT EXISTS remap_posting_roles boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.chart_import_setting(_tenant uuid)
 RETURNS chart_import_settings
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT s FROM public.chart_import_settings s WHERE s.tenant_id = _tenant),
                  ROW(_tenant, true, true, now(), true, true, true)::public.chart_import_settings)
$function$;

-- Un compte est-il cité par une autre table (clé étrangère vers gl_accounts.id), hors hiérarchie et historique ?
CREATE OR REPLACE FUNCTION public.gl_account_referenced(_account uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _fk record; _found boolean;
BEGIN
  FOR _fk IN
    SELECT c.conrelid::regclass AS tbl, a.attname AS col
      FROM pg_constraint c
      CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(src, dst)
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.src
      JOIN pg_attribute d ON d.attrelid = c.confrelid AND d.attnum = k.dst AND d.attname = 'id'
     WHERE c.contype = 'f' AND c.confrelid = 'public.gl_accounts'::regclass
       AND NOT (c.conrelid = 'public.gl_accounts'::regclass AND a.attname IN ('parent_id', 'replaced_by'))
       AND c.conrelid NOT IN ('public.chart_import_rows'::regclass, 'public.gl_account_history'::regclass)
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE %I = $1)', _fk.tbl, _fk.col) INTO _found USING _account;
    IF _found THEN RETURN true; END IF;
  END LOOP;
  RETURN false;
END $$;
REVOKE ALL ON FUNCTION public.gl_account_referenced(uuid) FROM PUBLIC, anon, authenticated;

-- Rôles par défaut et lignes de jeux de comptes : compte court jamais mouvementé → compte importé de même racine.
CREATE OR REPLACE FUNCTION public.chart_import_remap_roles(_run uuid, _tenant uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _m record; _n integer := 0; _c integer;
BEGIN
  FOR _m IN
    SELECT s.id AS source_id, t.id AS target_id
      FROM public.gl_accounts s
      CROSS JOIN LATERAL (
        SELECT g.id FROM public.chart_import_rows i JOIN public.gl_accounts g ON g.id = i.account_id
         WHERE i.run_id = _run AND i.action = 'create' AND g.is_active AND NOT g.is_header
           AND length(g.code) > length(s.code) AND public.account_code_root(g.code) = public.account_code_root(s.code)
         ORDER BY g.code LIMIT 1) t
     WHERE s.tenant_id = _tenant AND s.is_active
       AND NOT EXISTS (SELECT 1 FROM public.journal_lines l WHERE l.account_id = s.id)
       AND NOT EXISTS (SELECT 1 FROM public.chart_import_rows o WHERE o.run_id = _run AND o.account_id = s.id)
       AND (EXISTS (SELECT 1 FROM public.tenant_posting_accounts p WHERE p.tenant_id = _tenant AND p.gl_account_id = s.id)
            OR EXISTS (SELECT 1 FROM public.posting_account_set_lines p WHERE p.tenant_id = _tenant AND p.gl_account_id = s.id))
  LOOP
    UPDATE public.tenant_posting_accounts SET gl_account_id = _m.target_id, updated_at = now(), updated_by = auth.uid()
     WHERE tenant_id = _tenant AND gl_account_id = _m.source_id;
    GET DIAGNOSTICS _c = ROW_COUNT; _n := _n + _c;
    UPDATE public.posting_account_set_lines SET gl_account_id = _m.target_id, updated_at = now(), updated_by = auth.uid()
     WHERE tenant_id = _tenant AND gl_account_id = _m.source_id;
    GET DIAGNOSTICS _c = ROW_COUNT; _n := _n + _c;
    -- Désactivé seulement si plus rien ne le cite (catégories d'immobilisations, codes TVA, trésorerie…).
    IF NOT public.gl_account_referenced(_m.source_id) THEN
      UPDATE public.gl_accounts SET is_active = false, replaced_by = _m.target_id WHERE id = _m.source_id;
    END IF;
  END LOOP;
  RETURN _n;
END $$;
REVOKE ALL ON FUNCTION public.chart_import_remap_roles(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.chart_import_check(_run uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _r public.chart_import_runs%ROWTYPE;
  _p public.import_profiles%ROWTYPE;
  _s public.chart_import_settings;
  _fw text; _pattern text; _row record; _m text[]; _err boolean; _warn boolean;
  _type text; _ref public.framework_reference_accounts%ROWTYPE; _ex public.gl_accounts%ROWTYPE; _used boolean; _action text;
  _parent text; _required text;
BEGIN
  SELECT * INTO _r FROM public.chart_import_runs WHERE id = _run;
  SELECT * INTO _p FROM public.import_profiles WHERE id = _r.profile_id;
  _s := public.chart_import_setting(_r.tenant_id);
  _fw := public.chart_framework(_r.tenant_id);
  IF public.quality_rule_severity(_r.tenant_id, _fw, 'CODE_FORMAT') = 'error' THEN
    SELECT q.params ->> 'pattern' INTO _pattern FROM public.framework_quality_rules q WHERE q.framework_code = _fw AND q.rule_code = 'CODE_FORMAT';
  END IF;
  SELECT string_agg(d.label, ', ') INTO _required FROM public.gl_account_attribute_definitions d
   WHERE d.tenant_id = _r.tenant_id AND d.is_active AND d.required;

  FOR _row IN SELECT * FROM public.chart_import_rows WHERE run_id = _run ORDER BY line_no LOOP
    _m := '{}'; _err := false; _warn := false; _action := _row.action; _ex := NULL; _ref := NULL;
    IF _action = 'skip' AND _row.messages @> ARRAY['Ignorée à la demande'] THEN
      UPDATE public.chart_import_rows SET status = 'ok', messages = ARRAY['Ignorée à la demande'] WHERE id = _row.id;
      CONTINUE;
    END IF;
    _action := 'create';
    IF COALESCE(btrim(_row.code), '') = '' THEN _m := array_append(_m, 'Code manquant'::text); _err := true;
    ELSIF _pattern IS NOT NULL AND _row.code !~ _pattern THEN _m := array_append(_m, ('Code hors format du référentiel (' || _pattern || ')')::text); _err := true;
    END IF;
    IF COALESCE(btrim(_row.name), '') = '' THEN _m := array_append(_m, 'Intitulé manquant'::text); _err := true; END IF;
    IF btrim(COALESCE(_row.code, '')) <> '' AND EXISTS (SELECT 1 FROM public.chart_import_rows o WHERE o.run_id = _run AND o.id <> _row.id AND o.code = _row.code
                 AND NOT (o.action = 'skip' AND o.messages @> ARRAY['Ignorée à la demande'])) THEN
      _m := array_append(_m, 'Code en double dans le fichier'::text); _err := true;
    END IF;

    _type := _row.account_type;
    IF _type IS NULL AND _row.raw_type IS NOT NULL THEN _type := public.import_account_type(_row.raw_type, COALESCE(_p.type_map, '{}')); END IF;
    IF _type = '?' THEN _m := array_append(_m, ('Type « ' || _row.raw_type || ' » non reconnu : ignoré')::text); _warn := true; _type := NULL; END IF;
    IF _row.code IS NOT NULL THEN _ref := public.framework_reference_of(_fw, _row.code); END IF;
    IF _type IS NULL THEN
      SELECT r.account_type INTO _type FROM public.framework_reference_accounts r
       WHERE r.framework_code = _fw AND _row.code LIKE r.code || '%' AND r.account_type IS NOT NULL ORDER BY length(r.code) DESC LIMIT 1;
      IF _type IS NULL AND NOT _err AND left(_row.code, 1) = '9' THEN
        _m := array_append(_m, 'Classe 9 (engagements hors bilan, analytique) : non tenue au grand livre, ignorez la ligne'::text); _err := true;
      ELSIF _type IS NULL AND NOT _err THEN _m := array_append(_m, 'Type à préciser (le référentiel ne le déduit pas)'::text); _err := true;
      ELSIF _type IS NOT NULL THEN _m := array_append(_m, 'Type déduit du référentiel'::text); END IF;
    ELSIF _ref.account_type IS NOT NULL AND _ref.account_type <> _type THEN
      _m := array_append(_m, ('Type différent du référentiel (' || _ref.code || ' : ' || _ref.account_type || ')')::text); _warn := true;
    END IF;
    IF _row.code IS NOT NULL AND _ref.code IS NULL THEN _m := array_append(_m, 'Code hors plan du référentiel'::text); _warn := true; END IF;

    IF _row.code IS NOT NULL THEN
      SELECT * INTO _ex FROM public.gl_accounts g WHERE g.tenant_id = _r.tenant_id AND g.code = _row.code;
    END IF;
    IF _ex.id IS NOT NULL THEN
      _used := EXISTS (SELECT 1 FROM public.journal_lines l WHERE l.account_id = _ex.id);
      IF _type IS NOT NULL AND _type <> _ex.account_type THEN
        IF _used THEN _m := array_append(_m, 'Compte existant mouvementé : son type ne change pas'::text); _err := true;
        ELSE _m := array_append(_m, 'Compte existant : type mis à jour'::text); _warn := true; _action := 'update'; END IF;
      END IF;
      IF public.normalize_account_label(_ex.name) <> public.normalize_account_label(_row.name) THEN
        IF _s.allow_label_updates THEN _m := array_append(_m, 'Compte existant : intitulé mis à jour'::text); _warn := true; _action := 'update';
        ELSE _m := array_append(_m, 'Compte existant : intitulé conservé (mise à jour désactivée)'::text); END IF;
      END IF;
      IF _action = 'create' THEN _action := 'skip'; _m := array_append(_m, 'Compte déjà présent, inchangé'::text); END IF;
    ELSIF _required IS NOT NULL AND NOT _row.is_header THEN
      _m := array_append(_m, ('Attributs obligatoires à renseigner : ' || _required)::text); _err := true;
    END IF;

    _parent := NULLIF(btrim(COALESCE(_row.parent_code, '')), '');
    IF _parent IS NOT NULL AND _row.code IS NOT NULL THEN
      IF NOT public.account_code_is_ancestor(_parent, _row.code) THEN
        _m := array_append(_m, ('Parent ' || _parent || ' : n''est pas un compte de regroupement de ce code')::text); _err := true;
      ELSIF NOT EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.tenant_id = _r.tenant_id AND g.code = _parent)
            AND NOT EXISTS (SELECT 1 FROM public.chart_import_rows o WHERE o.run_id = _run AND o.code = _parent) THEN
        _m := array_append(_m, ('Parent ' || _parent || ' absent du plan et du fichier')::text); _err := true;
      END IF;
    END IF;

    UPDATE public.chart_import_rows SET account_type = COALESCE(_type, account_type), action = _action,
           status = CASE WHEN _err THEN 'error' WHEN _warn THEN 'warning' ELSE 'ok' END, messages = _m
     WHERE id = _row.id;
  END LOOP;

  UPDATE public.chart_import_runs SET summary = (
    SELECT jsonb_build_object('lignes', count(*), 'erreurs', count(*) FILTER (WHERE status = 'error'),
             'avertissements', count(*) FILTER (WHERE status = 'warning'), 'a_creer', count(*) FILTER (WHERE action = 'create'),
             'a_mettre_a_jour', count(*) FILTER (WHERE action = 'update'), 'ignorees', count(*) FILTER (WHERE action = 'skip'))
      FROM public.chart_import_rows WHERE run_id = _run)
   WHERE id = _run;
  RETURN (SELECT summary FROM public.chart_import_runs WHERE id = _run);
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.validate_chart_import(_run uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _r public.chart_import_runs%ROWTYPE := public.chart_import_run_for(_run, 'accounting.import_validate');
  _summary jsonb; _row record; _id uuid; _n_create int := 0; _n_update int := 0; _n_link int := 0; _n_roles int := 0;
BEGIN
  IF (public.chart_import_setting(_r.tenant_id)).require_second_person AND _r.created_by = auth.uid() THEN
    RAISE EXCEPTION 'Séparation des tâches : l''import doit être validé par une autre personne que celle qui l''a préparé'
      USING ERRCODE = 'QG020', HINT = 'Paramètre « Validation par une autre personne » (Plans et référentiels → Import).';
  END IF;
  _summary := public.chart_import_check(_run);
  IF (_summary ->> 'erreurs')::int > 0 THEN
    RAISE EXCEPTION 'Import refusé : % ligne(s) en erreur à corriger ou ignorer', _summary ->> 'erreurs' USING ERRCODE = 'QG020';
  END IF;

  FOR _row IN SELECT * FROM public.chart_import_rows WHERE run_id = _run AND action = 'create' ORDER BY length(code), code LOOP
    INSERT INTO public.gl_accounts (tenant_id, code, name, account_type, is_header, normal_balance)
    VALUES (_r.tenant_id, _row.code, _row.name, _row.account_type, _row.is_header, _row.normal_balance) RETURNING id INTO _id;
    UPDATE public.chart_import_rows SET account_id = _id WHERE id = _row.id;
    _n_create := _n_create + 1;
  END LOOP;
  FOR _row IN SELECT i.*, g.id AS gid FROM public.chart_import_rows i JOIN public.gl_accounts g ON g.tenant_id = _r.tenant_id AND g.code = i.code
               WHERE i.run_id = _run AND i.action = 'update' LOOP
    UPDATE public.gl_accounts SET name = CASE WHEN (public.chart_import_setting(_r.tenant_id)).allow_label_updates THEN _row.name ELSE name END,
           account_type = _row.account_type
     WHERE id = _row.gid;
    UPDATE public.chart_import_rows SET account_id = _row.gid WHERE id = _row.id;
    _n_update := _n_update + 1;
  END LOOP;
  -- Rôles comptables (paramétrage par défaut et jeux de comptes) : un compte court du référentiel jamais mouvementé
  -- (411) passe au compte détaillé équivalent du fichier (411000, même racine significative), comme les comptes par
  -- défaut d'une société Odoo / la détermination de comptes SAP pointent sur le compte du plan réellement tenu.
  IF (public.chart_import_setting(_r.tenant_id)).remap_posting_roles THEN
    _n_roles := public.chart_import_remap_roles(_run, _r.tenant_id);
  END IF;
  -- Parents : celui du fichier, sinon le regroupement existant le plus proche (actif et non remplacé d'abord).
  FOR _row IN SELECT i.account_id, COALESCE(
                 (SELECT p.id FROM public.gl_accounts p WHERE p.tenant_id = _r.tenant_id AND p.code = i.parent_code),
                 (SELECT p.id FROM public.gl_accounts p WHERE p.tenant_id = _r.tenant_id AND public.account_code_is_ancestor(p.code, i.code)
                   ORDER BY (p.is_active AND p.replaced_by IS NULL) DESC, length(public.account_code_root(p.code)) DESC, length(p.code) DESC LIMIT 1)) AS pid
                FROM public.chart_import_rows i
               WHERE i.run_id = _run AND i.action IN ('create', 'update') LOOP
    IF _row.pid IS NOT NULL THEN
      UPDATE public.gl_accounts SET parent_id = _row.pid WHERE id = _row.account_id AND parent_id IS DISTINCT FROM _row.pid;
      IF FOUND THEN _n_link := _n_link + 1; END IF;
    END IF;
  END LOOP;

  _summary := _summary || jsonb_build_object('crees', _n_create, 'mis_a_jour', _n_update, 'rattaches', _n_link, 'roles_rattaches', _n_roles);
  UPDATE public.chart_import_runs SET status = 'validated', validated_by = auth.uid(), validated_at = now(), summary = _summary WHERE id = _run;
  RETURN _summary;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.link_gl_account_parents()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.require_chart_right();
  _n integer;
BEGIN
  UPDATE public.gl_accounts g SET parent_id = (
      SELECT p.id FROM public.gl_accounts p
       WHERE p.tenant_id = _tenant AND p.id <> g.id AND public.account_code_is_ancestor(p.code, g.code)
       ORDER BY (p.is_active AND p.replaced_by IS NULL) DESC, length(public.account_code_root(p.code)) DESC, length(p.code) DESC LIMIT 1)
   WHERE g.tenant_id = _tenant AND g.parent_id IS NULL
     AND EXISTS (SELECT 1 FROM public.gl_accounts p WHERE p.tenant_id = _tenant AND p.id <> g.id
                  AND public.account_code_is_ancestor(p.code, g.code));
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_gl_account()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE
  _app boolean := current_user IN ('authenticated', 'anon', 'qerp_api');
  _used boolean;
  _parent_code text;
  _fw text;
  _pattern text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM public.journal_lines WHERE account_id = OLD.id) THEN
      RAISE EXCEPTION 'Compte % mouvementé : il ne se supprime pas (désactivez-le ou remplacez-le)', OLD.code USING ERRCODE = 'QG019';
    END IF;
    RETURN OLD;
  END IF;
  IF _app AND (TG_OP = 'INSERT' OR NEW.code IS DISTINCT FROM OLD.code) THEN
    _fw := public.chart_framework(NEW.tenant_id);
    IF public.quality_rule_severity(NEW.tenant_id, _fw, 'CODE_FORMAT') = 'error' THEN
      SELECT r.params ->> 'pattern' INTO _pattern FROM public.framework_quality_rules r WHERE r.framework_code = _fw AND r.rule_code = 'CODE_FORMAT';
      IF _pattern IS NOT NULL AND NEW.code !~ _pattern THEN
        RAISE EXCEPTION 'Code de compte « % » : format du référentiel non respecté (%)', NEW.code, _pattern
          USING ERRCODE = 'QG019', HINT = 'Le format se règle dans les règles de qualité du plan comptable.';
      END IF;
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    _used := EXISTS (SELECT 1 FROM public.journal_lines WHERE account_id = OLD.id);
    IF _used AND (NEW.code IS DISTINCT FROM OLD.code OR NEW.account_type IS DISTINCT FROM OLD.account_type) THEN
      RAISE EXCEPTION 'Compte % mouvementé : son code et son type sont figés (l''historique en dépend) ; créer le compte correct et reclasser le solde', OLD.code
        USING ERRCODE = 'QG019';
    END IF;
    IF _used AND NEW.is_header AND NOT OLD.is_header THEN
      RAISE EXCEPTION 'Compte % mouvementé : il ne peut pas devenir un compte de regroupement', OLD.code USING ERRCODE = 'QG019';
    END IF;
  END IF;
  IF NEW.parent_id IS NOT NULL THEN
    SELECT code INTO _parent_code FROM public.gl_accounts WHERE id = NEW.parent_id AND tenant_id = NEW.tenant_id;
    IF _parent_code IS NULL OR NEW.parent_id = NEW.id OR NOT public.account_code_is_ancestor(_parent_code, NEW.code) THEN
      RAISE EXCEPTION 'Compte parent invalide pour % : le parent doit être un compte de la société qui regroupe ce code (ex. 41 pour 411, 410000 pour 411000)', NEW.code
        USING ERRCODE = 'QG019';
    END IF;
  END IF;
  IF NEW.replaced_by = NEW.id THEN RAISE EXCEPTION 'Un compte ne se remplace pas par lui-même' USING ERRCODE = 'QG019'; END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.chart_of_accounts_issues()
 RETURNS TABLE(account_id uuid, code text, name text, severity text, issue text, detail text, suggested_code text, suggested_name text, suggested_type text, lines bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _fw text; _fw_name text; _sev text; _pattern text;
  _a record; _ref public.framework_reference_accounts%ROWTYPE; _typed public.framework_reference_accounts%ROWTYPE;
  _hint record; _n bigint; _parent text; _solde numeric;
BEGIN
  IF _tenant IS NULL THEN RETURN; END IF;
  _fw := public.chart_framework(_tenant);
  SELECT COALESCE(f.short_label, f.name) INTO _fw_name FROM public.accounting_frameworks f WHERE f.code = _fw;
  SELECT r.params ->> 'pattern' INTO _pattern FROM public.framework_quality_rules r WHERE r.framework_code = _fw AND r.rule_code = 'CODE_FORMAT';

  FOR _a IN SELECT * FROM public.gl_accounts g WHERE g.tenant_id = _tenant AND g.is_active ORDER BY g.code LOOP
    SELECT count(*) INTO _n FROM public.journal_lines l WHERE l.account_id = _a.id;
    _ref := public.framework_reference_of(_fw, _a.code);
    SELECT r.* INTO _typed FROM public.framework_reference_accounts r
     WHERE r.framework_code = _fw AND _a.code LIKE r.code || '%' AND r.account_type IS NOT NULL ORDER BY length(r.code) DESC LIMIT 1;
    _hint := NULL;
    SELECT h.code AS hcode, r.name AS hname, r.account_type AS htype INTO _hint
      FROM public.framework_keyword_hints h JOIN public.framework_reference_accounts r ON r.framework_code = h.framework_code AND r.code = h.code
     WHERE h.framework_code = _fw AND public.normalize_account_label(_a.name) ~ h.pattern ORDER BY h.priority, length(h.code) DESC LIMIT 1;

    _sev := public.quality_rule_severity(_tenant, _fw, 'CODE_FORMAT');
    IF _sev IS NOT NULL AND _pattern IS NOT NULL AND _a.code !~ _pattern THEN
      account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Format du code de compte';
      detail := 'Le code ne respecte pas le format du référentiel ' || COALESCE(_fw_name, _fw);
      suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
    END IF;

    IF _ref.code IS NULL OR (length(_ref.code) = 1 AND _a.code <> _ref.code) THEN
      _sev := public.quality_rule_severity(_tenant, _fw, 'CODE_OUTSIDE_PLAN');
      IF _sev IS NOT NULL THEN
        account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Code hors plan ' || COALESCE(_fw_name, _fw);
        detail := 'Aucun compte du référentiel ne correspond au préfixe ' || left(_a.code, 2);
        suggested_code := _hint.hcode; suggested_name := _hint.hname; suggested_type := COALESCE(_hint.htype, _a.account_type); lines := _n; RETURN NEXT;
      END IF;
    ELSE
      IF (_ref.account_type IS NULL AND _a.account_type <> ALL (COALESCE(_ref.allowed_types, ARRAY['asset', 'liability'])))
         OR (_ref.account_type IS NOT NULL AND _a.account_type <> _ref.account_type)
         OR (_ref.account_type IS NULL AND _typed.code IS NOT NULL AND length(_typed.code) > 1 AND _typed.account_type <> _a.account_type) THEN
        _sev := public.quality_rule_severity(_tenant, _fw, 'TYPE_MISMATCH');
        IF _sev IS NOT NULL THEN
          account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Classe et type incohérents';
          detail := 'Le compte ' || _ref.code || ' « ' || _ref.name || ' » du référentiel est de type ' || COALESCE(_ref.account_type, array_to_string(COALESCE(_ref.allowed_types, ARRAY['asset', 'liability']), ' ou '))
            || ', le compte est déclaré ' || _a.account_type;
          suggested_code := _hint.hcode; suggested_name := _hint.hname; suggested_type := COALESCE(_hint.htype, _a.account_type); lines := _n; RETURN NEXT;
        END IF;
      ELSIF NOT public.labels_compatible(_a.name, _ref.name) THEN
        _sev := public.quality_rule_severity(_tenant, _fw, 'LABEL_MISMATCH');
        IF _sev IS NOT NULL THEN
          account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Intitulé différent du compte ' || COALESCE(_fw_name, _fw);
          detail := 'Le code ' || _a.code || ' relève de ' || _ref.code || ' « ' || _ref.name || ' »';
          suggested_code := _hint.hcode; suggested_name := _hint.hname; suggested_type := COALESCE(_hint.htype, _a.account_type); lines := _n; RETURN NEXT;
        END IF;
      END IF;
    END IF;

    _sev := public.quality_rule_severity(_tenant, _fw, 'DUPLICATE_LABEL');
    IF _sev IS NOT NULL AND EXISTS (SELECT 1 FROM public.gl_accounts o WHERE o.tenant_id = _tenant AND o.is_active AND o.id <> _a.id
                AND public.normalize_account_label(o.name) = public.normalize_account_label(_a.name)) THEN
      account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Doublon d''intitulé';
      SELECT string_agg(o.code, ', ' ORDER BY o.code) INTO detail FROM public.gl_accounts o
       WHERE o.tenant_id = _tenant AND o.is_active AND o.id <> _a.id AND public.normalize_account_label(o.name) = public.normalize_account_label(_a.name);
      detail := 'Même intitulé que ' || detail; suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
    END IF;

    IF _a.parent_id IS NOT NULL THEN
      SELECT p.code INTO _parent FROM public.gl_accounts p WHERE p.id = _a.parent_id;
      _sev := public.quality_rule_severity(_tenant, _fw, 'PARENT_MISMATCH');
      IF _sev IS NOT NULL AND NOT public.account_code_is_ancestor(_parent, _a.code) THEN
        account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Compte parent incohérent';
        detail := 'Parent ' || _parent || ' qui ne regroupe pas ce code'; suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
      END IF;
    ELSIF EXISTS (SELECT 1 FROM public.gl_accounts p WHERE p.tenant_id = _tenant AND p.id <> _a.id AND _a.code LIKE p.code || '%' AND length(p.code) < length(_a.code)) THEN
      _sev := public.quality_rule_severity(_tenant, _fw, 'UNLINKED_SUBACCOUNT');
      IF _sev IS NOT NULL THEN
        account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Sous-compte non rattaché';
        detail := 'Un compte de regroupement existe : lancer « Rattacher les sous-comptes »'; suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
      END IF;
    END IF;

    IF _n > 0 AND NOT _a.is_header THEN
      _sev := public.quality_rule_severity(_tenant, _fw, 'ABNORMAL_BALANCE');
      IF _sev IS NOT NULL THEN
        SELECT COALESCE(sum(l.debit - l.credit), 0) INTO _solde FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
         WHERE l.account_id = _a.id AND e.status IN ('posted', 'reversed');
        IF (_a.normal_balance = 'debit' AND _solde < 0) OR (_a.normal_balance = 'credit' AND _solde > 0) THEN
          account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Solde anormal';
          detail := 'Solde ' || CASE WHEN _solde < 0 THEN 'créditeur ' ELSE 'débiteur ' END || to_char(abs(_solde), 'FM999G999G999G990D00')
            || ' pour un compte de sens normal ' || CASE _a.normal_balance WHEN 'debit' THEN 'débiteur' ELSE 'créditeur' END;
          suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
        END IF;
      END IF;
    END IF;

    IF _a.is_header AND _n > 0 THEN
      _sev := public.quality_rule_severity(_tenant, _fw, 'HEADER_POSTED');
      IF _sev IS NOT NULL THEN
        account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Compte de regroupement mouvementé';
        detail := _n || ' ligne(s) d''écriture sur un compte non imputable'; suggested_code := NULL; suggested_name := NULL; suggested_type := NULL; lines := _n; RETURN NEXT;
      END IF;
    END IF;
  END LOOP;

  _sev := public.quality_rule_severity(_tenant, _fw, 'ROLE_OUTSIDE_CLASS');
  IF _sev IS NULL THEN RETURN; END IF;
  FOR _a IN
    SELECT g.id, g.code, g.name, r.code AS role, r.label, x.prefixes
      FROM public.tenant_posting_accounts t JOIN public.posting_roles r ON r.code = t.role_code
      JOIN public.framework_role_expectations x ON x.framework_code = _fw AND x.role_code = r.code
      JOIN public.gl_accounts g ON g.id = t.gl_account_id
     WHERE t.tenant_id = _tenant AND NOT EXISTS (SELECT 1 FROM unnest(x.prefixes) p WHERE g.code LIKE p || '%')
  LOOP
    SELECT count(*) INTO _n FROM public.journal_lines l WHERE l.account_id = _a.id;
    account_id := _a.id; code := _a.code; name := _a.name; severity := _sev; issue := 'Imputation automatique hors classe attendue';
    detail := 'Le rôle « ' || _a.label || ' » attend un compte ' || array_to_string(_a.prefixes, ' ou ') || 'x';
    suggested_code := NULL; suggested_name := NULL; suggested_type := NULL;
    SELECT r.code, r.name, r.account_type INTO suggested_code, suggested_name, suggested_type
      FROM public.framework_reference_accounts r WHERE r.framework_code = _fw AND r.code = (
        SELECT d.account_code FROM public.accounting_framework_role_defaults d WHERE d.framework_code = _fw AND d.role_code = _a.role);
    lines := _n; RETURN NEXT;
  END LOOP;
END $function$;

-- Corrections groupées : [{id, type, skip}] puis un seul contrôle (au lieu d'un par ligne).
CREATE OR REPLACE FUNCTION public.update_chart_import_rows(_run uuid, _changes jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _c jsonb; _type text; _n integer := 0;
BEGIN
  /* company_module_guard */ PERFORM public.require_company_module('GL');
  PERFORM public.chart_import_run_for(_run, 'accounting.import');
  IF jsonb_typeof(_changes) <> 'array' OR jsonb_array_length(_changes) = 0 THEN
    RAISE EXCEPTION 'Aucune ligne à corriger' USING ERRCODE = 'QG020';
  END IF;
  FOR _c IN SELECT * FROM jsonb_array_elements(_changes) LOOP
    _type := NULLIF(_c ->> 'type', '');
    IF _type IS NOT NULL AND _type NOT IN ('asset', 'liability', 'equity', 'revenue', 'expense') THEN
      RAISE EXCEPTION 'Type invalide : %', _type USING ERRCODE = 'QG020';
    END IF;
    UPDATE public.chart_import_rows
       SET account_type = CASE WHEN COALESCE((_c ->> 'skip')::boolean, false) THEN account_type ELSE COALESCE(_type, account_type) END,
           raw_type = CASE WHEN _type IS NOT NULL THEN NULL ELSE raw_type END,
           action = CASE WHEN COALESCE((_c ->> 'skip')::boolean, false) THEN 'skip' ELSE 'create' END,
           messages = CASE WHEN COALESCE((_c ->> 'skip')::boolean, false) THEN ARRAY['Ignorée à la demande'] ELSE '{}' END
     WHERE id = (_c ->> 'id')::uuid AND run_id = _run;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ligne introuvable dans cet import' USING ERRCODE = 'QG020'; END IF;
    _n := _n + 1;
  END LOOP;
  RETURN public.chart_import_check(_run) || jsonb_build_object('corrigees', _n);
END $$;
REVOKE ALL ON FUNCTION public.update_chart_import_rows(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_chart_import_rows(uuid, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
