-- V360 — Grand livre, lot GL-1 (D-GL-SF-001, audit docs/audit-erp/48).
--
-- G-01 : deux origines d'écriture n'étaient pas rattachées au passage au grand livre (V162) :
--   payroll_advance (avances sur salaire, V219) et maintenance_labour (main-d'œuvre de maintenance, V269).
--   Elles passaient donc toujours à la validation, même quand la Paie ou la Maintenance était réglée
--   « à la demande ». La maintenance devient un module de transfert ; son module société est « Maintenance ».
--   OriginesEtSaisieGrandLivreIT refuse désormais toute origine littérale non classée.
--
-- G-03 : la saisie manuelle du nuage enchaînait quatre écritures depuis le navigateur (en-tête, lignes,
--   analytique, comptabilisation) sans transaction ni clé d'idempotence. create_journal_entry fait tout en
--   une transaction, avec les droits de l'appelant (SECURITY INVOKER : RLS, gardes et contrôles inchangés).
--   Un refus n'en laisse rien. Une relance avec la même clé de requête rend l'écriture déjà créée.

-- ─── G-01 : origines rattachées ───
INSERT INTO public.gl_transfer_modules (code, label, sort_order) VALUES ('MAINTENANCE', 'Maintenance', 90)
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.gl_transfer_sources (source, module_code) VALUES
  ('payroll_advance', 'PAYROLL'), ('maintenance_labour', 'MAINTENANCE')
ON CONFLICT (source) DO NOTHING;

CREATE OR REPLACE FUNCTION public.require_gl_transfer_access(_module text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); m text;
BEGIN
  IF t IS NULL OR NOT public.has_permission(auth.uid(),'accounting.transfer') THEN
    RAISE EXCEPTION 'Droit requis : passage au grand livre (accounting.transfer)' USING ERRCODE='42501'; END IF;
  SELECT CASE code WHEN 'PURCHASING' THEN 'Procurement' WHEN 'INVENTORY' THEN 'Inventory'
    WHEN 'TREASURY' THEN 'Treasury' WHEN 'EXPENSES' THEN 'Expenses' WHEN 'PAYROLL' THEN 'HR'
    WHEN 'ASSETS' THEN 'FixedAssets' WHEN 'MAINTENANCE' THEN 'Maintenance' ELSE code END INTO m
    FROM public.gl_transfer_modules WHERE code=_module;
  IF m IS NULL THEN RAISE EXCEPTION 'Module inconnu' USING ERRCODE='22023'; END IF;
  PERFORM public.require_company_module('GL');
  PERFORM public.require_company_module(m);
  RETURN t;
END $$;
REVOKE ALL ON FUNCTION public.require_gl_transfer_access(text) FROM PUBLIC,anon,authenticated;

-- ─── G-03 : clé de requête ───
ALTER TABLE public.journal_entries ADD COLUMN client_request_id uuid;
COMMENT ON COLUMN public.journal_entries.client_request_id IS
  'Clé de requête de la saisie manuelle (V360) : une relance avec la même clé rend l''écriture existante. Figée.';
CREATE UNIQUE INDEX journal_entries_client_request_key ON public.journal_entries (tenant_id, client_request_id)
  WHERE client_request_id IS NOT NULL;

-- Pas SECURITY DEFINER : la clé est figée pour tout rédacteur, propriétaire compris.
CREATE FUNCTION public.guard_journal_request_id() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.client_request_id IS DISTINCT FROM OLD.client_request_id THEN
    RAISE EXCEPTION 'Écriture % : la clé de requête ne se modifie pas', OLD.entry_number USING ERRCODE = 'QG042';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.guard_journal_request_id() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_journal_request_id BEFORE UPDATE OF client_request_id ON public.journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.guard_journal_request_id();

-- ─── G-03 : saisie manuelle en un appel ───
-- _entry : { entry_number, entry_date, description } ; _lines : [{ account_id, description, debit, credit,
-- cost_center, department, project, analytics: { <axe>: <section> } }] ; _post : comptabiliser ;
-- _request_id : clé d'idempotence (NULL = aucune). Retour : l'écriture + replayed.
CREATE FUNCTION public.create_journal_entry(_entry jsonb, _lines jsonb, _post boolean DEFAULT false, _request_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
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

  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by, client_request_id)
  VALUES (_tenant, _number, coalesce((_entry->>'entry_date')::date, current_date), nullif(btrim(_entry->>'description'), ''),
          'manual', 'draft', auth.uid(), _request_id)
  ON CONFLICT (tenant_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
  RETURNING id INTO _id;
  IF _id IS NULL THEN
    -- Requête identique concurrente, validée entre la lecture et l'insertion.
    SELECT * INTO _e FROM public.journal_entries WHERE tenant_id = _tenant AND client_request_id = _request_id;
    RETURN to_jsonb(_e) || jsonb_build_object('replayed', true);
  END IF;

  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, description, debit, credit, cost_center, department, project)
    VALUES (_id, (_line->>'account_id')::uuid, nullif(btrim(_line->>'description'), ''),
            coalesce((_line->>'debit')::numeric, 0), coalesce((_line->>'credit')::numeric, 0),
            nullif(btrim(_line->>'cost_center'), ''), nullif(btrim(_line->>'department'), ''), nullif(btrim(_line->>'project'), ''))
    RETURNING id INTO _line_id;
    IF jsonb_typeof(_line->'analytics') = 'object' THEN
      INSERT INTO public.journal_line_analytics (line_id, axis_id, value_id)
      SELECT _line_id, a.key::uuid, a.value::uuid
        FROM jsonb_each_text(_line->'analytics') AS a(key, value)
       WHERE nullif(btrim(a.value), '') IS NOT NULL;
    END IF;
  END LOOP;

  IF _post THEN
    UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _id;
    GET DIAGNOSTICS _n = ROW_COUNT;
    -- La RLS filtre sans erreur : zéro ligne touchée est un refus, pas un brouillon silencieux.
    IF _n = 0 THEN RAISE EXCEPTION 'Comptabilisation refusée : droit insuffisant' USING ERRCODE = '42501'; END IF;
  END IF;

  SELECT * INTO _e FROM public.journal_entries WHERE id = _id;
  RETURN to_jsonb(_e) || jsonb_build_object('replayed', false);
END $$;
REVOKE EXECUTE ON FUNCTION public.create_journal_entry(jsonb, jsonb, boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_journal_entry(jsonb, jsonb, boolean, uuid) TO authenticated;
