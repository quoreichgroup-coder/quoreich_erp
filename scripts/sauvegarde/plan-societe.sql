-- Plan d'une société : quelles tables, quelles lignes, quelles colonnes. Lu par dump-societe.sh ET
-- charger-societe.sh, DANS leur transaction (tables temporaires, rien d'autre n'est écrit).
-- La liste vient du catalogue, jamais d'une liste recopiée : une table ajoutée par une migration est prise
-- en compte seule, et une table qu'on ne sait pas rattacher à une société ARRÊTE le script.
--
-- Variable psql : societe (uuid). Résultat : _plan(tbl, niveau, cond, cols, types) où cond est la condition
-- des lignes de la société, l'alias de la table y étant noté %A%.
SELECT set_config('qerp.societe', :'societe', true) IS NOT NULL AS ok \gset plan_
-- Représentation texte identique des deux côtés (empreintes de lignes).
SET LOCAL timezone = 'UTC'; SET LOCAL datestyle = 'ISO, YMD'; SET LOCAL intervalstyle = 'postgres';
SET LOCAL bytea_output = 'hex'; SET LOCAL extra_float_digits = 1; SET LOCAL search_path = public, pg_catalog;
SET LOCAL client_min_messages = warning;

CREATE TEMP TABLE _plan (oid oid PRIMARY KEY, tbl text, niveau int, cond text, cols text, types text) ON COMMIT DROP;

DO $plan$
DECLARE
  _s text := current_setting('qerp.societe')::uuid::text;
  _r record; _n int := 0; _reste text;
  -- Référentiels fournis par les migrations de la cible : jamais exportés.
  _globales text[] := ARRAY['accounting_framework_accounts','accounting_framework_role_defaults','accounting_frameworks',
    'accounting_journals','annex_note_groups','annex_notes','bank_statement_rule_defaults','erp_permission_catalog',
    'erp_system_role_permissions','erp_system_roles','fiscal_modules','flyway_schema_history','framework_keyword_hints',
    'framework_quality_rules','framework_reference_accounts','framework_role_expectations','framework_versions',
    'gl_transfer_modules','gl_transfer_sources','languages','numbering_document_types','posting_role_set_kinds',
    'posting_roles','report_layouts','report_line_rules','report_lines','shipment_event_codes','supported_locales',
    'syscohada_keyword_hints','syscohada_reference_accounts','eam_handlers','catalog','catalog_modules'];
  -- Schémas portant des données de société. qerp_capabilities et qerp_notes (V575) : schémas fermés, données de la société.
  _schemas text[] := ARRAY['public','qerp_module_internal','qerp_capabilities','qerp_notes'];
BEGIN
  INSERT INTO _plan(oid, tbl, niveau, cond)
  SELECT 'public.tenants'::regclass, 'public.tenants', 0, format('%%A%%.id = %L', _s);
  INSERT INTO _plan(oid, tbl, niveau, cond)
  SELECT c.oid, format('%I.%I', n.nspname, c.relname), 0, format('%%A%%.tenant_id = %L', _s)
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped
   WHERE c.relkind = 'r' AND n.nspname = ANY (_schemas);

  -- Anciennes lignes sans société (tenant_id facultatif) : rattachées par leur pièce parente.
  FOR _r IN
    SELECT DISTINCT ON (k.conrelid) k.conrelid, a.attname AS col, p.tbl AS ptbl, pa.attname AS pcol, p.cond AS pcond
      FROM pg_constraint k JOIN _plan e ON e.oid = k.conrelid JOIN _plan p ON p.oid = k.confrelid AND p.oid <> e.oid
      JOIN pg_attribute t ON t.attrelid = k.conrelid AND t.attname = 'tenant_id' AND NOT t.attnotnull
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1] AND a.attnotnull
      JOIN pg_attribute pa ON pa.attrelid = k.confrelid AND pa.attnum = k.confkey[1]
     WHERE k.contype = 'f' AND cardinality(k.conkey) = 1 AND p.tbl <> 'public.tenants'
     ORDER BY k.conrelid, (k.confdeltype = 'c') DESC, a.attname
  LOOP
    _n := _n + 1;
    UPDATE _plan SET niveau = 1, cond = format('(%s OR (%%A%%.tenant_id IS NULL AND EXISTS (SELECT 1 FROM %s p%s WHERE p%s.%I = %%A%%.%I AND %s)))',
      cond, _r.ptbl, _n, _n, _r.pcol, _r.col, replace(_r.pcond, '%A%', 'p' || _n)) WHERE oid = _r.conrelid;
  END LOOP;

  -- Lignes sans tenant_id : par la clé étrangère obligatoire vers une table déjà rattachée (autant d'étapes que nécessaire).
  LOOP
    SELECT k.conrelid, format('%I.%I', n.nspname, c.relname) AS tbl, a.attname AS col, p.tbl AS ptbl, pa.attname AS pcol,
           p.cond AS pcond, p.niveau AS pniveau INTO _r
      FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN _plan p ON p.oid = k.confrelid
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1] AND a.attnotnull
      JOIN pg_attribute pa ON pa.attrelid = k.confrelid AND pa.attnum = k.confkey[1]
     WHERE k.contype = 'f' AND cardinality(k.conkey) = 1 AND c.relkind = 'r'
       AND n.nspname = ANY (_schemas) AND c.relname <> ALL (_globales)
       AND NOT EXISTS (SELECT 1 FROM _plan d WHERE d.oid = k.conrelid)
     ORDER BY (k.confdeltype = 'c') DESC, c.relname, a.attname LIMIT 1;
    EXIT WHEN NOT FOUND;
    _n := _n + 1;
    INSERT INTO _plan(oid, tbl, niveau, cond) VALUES (_r.conrelid, _r.tbl, _r.pniveau + 1,
      format('EXISTS (SELECT 1 FROM %s p%s WHERE p%s.%I = %%A%%.%I AND %s)', _r.ptbl, _n, _n, _r.pcol, _r.col, replace(_r.pcond, '%A%', 'p' || _n)));
  END LOOP;

  -- Deux tables internes rattachées sans clé étrangère.
  IF to_regclass('qerp_module_internal.accepted_supplier_price') IS NOT NULL THEN
    INSERT INTO _plan(oid, tbl, niveau, cond) VALUES ('qerp_module_internal.accepted_supplier_price'::regclass,
      'qerp_module_internal.accepted_supplier_price', 5, format('(EXISTS (SELECT 1 FROM public.purchase_orders q1 WHERE q1.id = %%A%%.po_id AND q1.tenant_id = %1$L)'
      ' OR EXISTS (SELECT 1 FROM public.ap_invoices q2 WHERE q2.id = %%A%%.invoice_id AND q2.tenant_id = %1$L))', _s)) ON CONFLICT DO NOTHING;
  END IF;
  IF to_regclass('qerp_module_internal.accepted_requisition_supplier_price') IS NOT NULL THEN
    INSERT INTO _plan(oid, tbl, niveau, cond) VALUES ('qerp_module_internal.accepted_requisition_supplier_price'::regclass,
      'qerp_module_internal.accepted_requisition_supplier_price', 5, format('EXISTS (SELECT 1 FROM public.purchase_requisitions q1 WHERE q1.id = %%A%%.requisition_id AND q1.tenant_id = %L)', _s)) ON CONFLICT DO NOTHING;
  END IF;

  SELECT string_agg(format('%I.%I', n.nspname, c.relname), ', ') INTO _reste
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE c.relkind IN ('r', 'p') AND n.nspname = ANY (_schemas) AND c.relname <> ALL (_globales)
     AND NOT EXISTS (SELECT 1 FROM _plan p WHERE p.oid = c.oid);
  IF _reste IS NOT NULL THEN
    RAISE EXCEPTION 'Tables non classées : %. Les rattacher à une société ou les déclarer globales dans plan-societe.sql.', _reste;
  END IF;

  -- Colonnes par nom (l'ordre physique peut différer), sans les colonnes générées.
  UPDATE _plan p SET cols = x.cols, types = x.types FROM (
    SELECT a.attrelid, string_agg(quote_ident(a.attname), ',' ORDER BY a.attname COLLATE "C") AS cols,
           string_agg(format_type(a.atttypid, a.atttypmod), ',' ORDER BY a.attname COLLATE "C") AS types
      FROM pg_attribute a WHERE a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '' GROUP BY 1) x WHERE x.attrelid = p.oid;
END $plan$;

-- Constat : lignes et empreinte de contenu par table (indépendante de l'ordre des lignes).
CREATE FUNCTION pg_temp.constat() RETURNS TABLE (tbl text, lignes bigint, empreinte text) LANGUAGE plpgsql AS $$
DECLARE _p record;
BEGIN
  FOR _p IN SELECT * FROM _plan ORDER BY _plan.tbl COLLATE "C" LOOP
    RETURN QUERY EXECUTE format('SELECT %L::text, count(*), coalesce(md5(string_agg(h, '''' ORDER BY h COLLATE "C")), ''-'') FROM '
      '(SELECT md5(ROW(%s)::text) AS h FROM %s t WHERE %s) x', _p.tbl,
      (SELECT string_agg('t.' || c, ',') FROM unnest(string_to_array(_p.cols, ',')) c), _p.tbl, replace(_p.cond, '%A%', 't'));
  END LOOP;
END $$;

-- Utilisateurs cités par la société (toutes les clés étrangères vers auth.users), membres actuels ou non.
CREATE FUNCTION pg_temp.utilisateurs() RETURNS SETOF uuid LANGUAGE plpgsql AS $$
DECLARE _p record; _q text := '';
BEGIN
  FOR _p IN SELECT p.tbl, p.cond, a.attname FROM pg_constraint k JOIN _plan p ON p.oid = k.conrelid
             JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
            WHERE k.contype = 'f' AND k.confrelid = 'auth.users'::regclass LOOP
    _q := _q || CASE WHEN _q = '' THEN '' ELSE ' UNION ' END
       || format('SELECT t.%I FROM %s t WHERE t.%I IS NOT NULL AND %s', _p.attname, _p.tbl, _p.attname, replace(_p.cond, '%A%', 't'));
  END LOOP;
  RETURN QUERY EXECUTE 'SELECT u FROM (' || _q || ') x(u) ORDER BY 1';
END $$;

-- Anomalies de la société : écritures déséquilibrées, piste d'audit rompue (même calcul que gl_audit_chain_breaks,
-- sans avoir besoin d'un membre de la société).
CREATE FUNCTION pg_temp.anomalies() RETURNS TABLE (code text, n bigint) LANGUAGE sql AS $$
  SELECT 'ECRITURES_DESEQUILIBREES', count(*) FROM (SELECT e.id FROM public.journal_entries e JOIN public.journal_lines l ON l.entry_id = e.id
    WHERE e.tenant_id = current_setting('qerp.societe')::uuid AND e.status = 'posted' GROUP BY e.id HAVING sum(l.debit) <> sum(l.credit)) x
  UNION ALL
  SELECT 'PISTE_AUDIT', count(*) FROM (SELECT a.*, lag(a.hash, 1, repeat('0', 64)) OVER (ORDER BY a.seq) AS attendu
    FROM public.gl_audit_logs a WHERE a.tenant_id = current_setting('qerp.societe')::uuid) b
   WHERE b.prev_hash IS DISTINCT FROM b.attendu OR b.hash IS DISTINCT FROM
     public.gl_audit_hash(b.tenant_id, b.seq, b.batch_id, b.entry_id, b.action, b.user_name, b.details, b.snapshot, b.created_at, b.prev_hash)
$$;
