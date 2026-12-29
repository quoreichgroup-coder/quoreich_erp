-- V576 : Smart Notes, calculatrice (lot WP04) — historique personnel des calculs.
--
-- Le calcul se fait dans le navigateur ; la base ne garde que l'expression normalisée (chiffres et opérateurs), le résultat
-- décimal en texte et son unité. Un calcul enregistré ne se modifie pas : il se réutilise ou s'efface. Résultat indicatif,
-- jamais un montant officiel. Mêmes règles d'accès que les notes (V575) : l'auteur seul, dans sa société, depuis un module
-- où Smart Notes est en service. Les 100 calculs les plus récents sont conservés.

CREATE TABLE qerp_notes.calculations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants (id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('standard', 'commercial', 'percent', 'time', 'conversion')),
  expression text NOT NULL CHECK (char_length(expression) <= 500 AND expression ~ '^[-0-9.+*/()%]+$'),
  result text NOT NULL CHECK (result ~ '^-?[0-9]{1,40}(\.[0-9]{1,10})?$'),
  rounded boolean NOT NULL DEFAULT false,
  unit text CHECK (unit ~ '^[A-Za-z0-9%]{1,5}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX calculations_owner ON qerp_notes.calculations (tenant_id, owner_id, created_at DESC);

CREATE FUNCTION public.smart_calculations_list(_module text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_notes.context(_module);
BEGIN
  PERFORM public.require_company_module(_module);
  RETURN coalesce((SELECT jsonb_agg(to_jsonb(c) - 'tenant_id' - 'owner_id' ORDER BY c.created_at DESC, c.id)
    FROM qerp_notes.calculations c WHERE c.tenant_id = _tenant AND c.owner_id = auth.uid()), '[]');
END $$;

CREATE FUNCTION public.smart_calculation_add(_module text, _entry jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_notes.context(_module); _user uuid := auth.uid(); _id uuid;
BEGIN
  PERFORM public.require_company_module(_module);
  -- Les valeurs reçues ne sont jamais reprises dans le message.
  IF _entry IS NULL OR jsonb_typeof(_entry) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(_entry) k WHERE k NOT IN ('mode', 'expression', 'result', 'rounded', 'unit'))
     OR coalesce(_entry ->> 'mode', '') NOT IN ('standard', 'commercial', 'percent', 'time', 'conversion')
     OR char_length(coalesce(_entry ->> 'expression', '')) > 500 OR coalesce(_entry ->> 'expression', '') !~ '^[-0-9.+*/()%]+$'
     OR coalesce(_entry ->> 'result', '') !~ '^-?[0-9]{1,40}(\.[0-9]{1,10})?$'
     OR jsonb_typeof(coalesce(_entry -> 'rounded', 'false'::jsonb)) <> 'boolean'
     OR coalesce(_entry ->> 'unit', '%') !~ '^[A-Za-z0-9%]{1,5}$' THEN
    RAISE EXCEPTION 'Calcul invalide' USING ERRCODE = '22023';
  END IF;
  INSERT INTO qerp_notes.calculations (tenant_id, owner_id, mode, expression, result, rounded, unit)
  VALUES (_tenant, _user, _entry ->> 'mode', _entry ->> 'expression', _entry ->> 'result',
          coalesce((_entry ->> 'rounded')::boolean, false), _entry ->> 'unit') RETURNING id INTO _id;
  DELETE FROM qerp_notes.calculations c WHERE c.id IN (
    SELECT o.id FROM qerp_notes.calculations o WHERE o.tenant_id = _tenant AND o.owner_id = _user
     ORDER BY o.created_at DESC, o.id OFFSET 100);
  RETURN _id;
END $$;

-- Un calcul, ou tout l'historique de l'appelant si _calculation_id est vide. Rend le nombre de calculs effacés.
CREATE FUNCTION public.smart_calculations_clear(_module text, _calculation_id uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _tenant uuid := qerp_notes.context(_module); _count integer;
BEGIN
  PERFORM public.require_company_module(_module);
  DELETE FROM qerp_notes.calculations c WHERE c.tenant_id = _tenant AND c.owner_id = auth.uid()
     AND (_calculation_id IS NULL OR c.id = _calculation_id);
  GET DIAGNOSTICS _count = ROW_COUNT;
  RETURN _count;
END $$;

REVOKE ALL ON qerp_notes.calculations FROM PUBLIC;
REVOKE ALL ON FUNCTION public.smart_calculations_list(text), public.smart_calculation_add(text, jsonb),
  public.smart_calculations_clear(text, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.smart_calculations_list(text), public.smart_calculation_add(text, jsonb),
  public.smart_calculations_clear(text, uuid) TO authenticated;
DO $droits$
DECLARE _r text;
BEGIN
  FOREACH _r IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'qerp_api'] LOOP
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = _r) THEN
      EXECUTE format('REVOKE ALL ON qerp_notes.calculations FROM %I', _r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON FUNCTION public.smart_calculations_list(text), public.smart_calculation_add(text, jsonb),
      public.smart_calculations_clear(text, uuid) FROM anon;
  END IF;
END $droits$;
