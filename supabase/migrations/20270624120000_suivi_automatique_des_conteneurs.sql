-- V656 — Suivi automatique des conteneurs : QERP interroge lui-même la compagnie maritime ou un prestataire.
--
-- V134 savait recevoir des événements poussés, mais personne ne demandait le suivi, et un serveur sur site n'est pas joignable
-- depuis Internet. Ici QERP lit : une même lecture au format DCSA 2.2 sert plusieurs compagnies, ShipsGo est un prestataire payant.
--   shipment_tracking_providers  référence commune, en lecture seule. Les adresses viennent d'ici et jamais d'une saisie : une société
--                                ne peut pas faire appeler une adresse de son choix par le serveur ;
--   shipment_tracking_sources    par société : source activée et clés, jamais relues par un utilisateur ;
--   shipment_trackings           un suivi par dossier, source et référence (connaissement, sinon conteneur), avec son état lisible.
-- Corrige V134 : une arrivée ou un déchargement à un port de transbordement marquait le dossier « arrivé ».

-- ─── Sources ───
CREATE TABLE public.shipment_tracking_providers (
  code text PRIMARY KEY CHECK (code ~ '^[a-z_]{2,30}$'),
  label text NOT NULL,
  protocol text NOT NULL CHECK (protocol IN ('dcsa', 'shipsgo')),
  base_url text NOT NULL CHECK (base_url ~ '^https://'),
  token_url text CHECK (token_url ~ '^https://'),
  key_header text NOT NULL,
  secret_header text,
  needs_secret boolean NOT NULL DEFAULT false,
  signup_url text NOT NULL,
  carrier_pattern text,
  paid_per_shipment boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0
);
INSERT INTO public.shipment_tracking_providers (code, label, protocol, base_url, token_url, key_header, secret_header, needs_secret, signup_url, carrier_pattern, paid_per_shipment, sort_order) VALUES
  ('maersk', 'Maersk', 'dcsa', 'https://api.maersk.com/track-and-trace-private/events', 'https://api.maersk.com/customer-identity/oauth/v2/access_token',
   'Consumer-Key', NULL, true, 'https://developer.maersk.com', 'maersk|maeu|sealand|safmarine', false, 10),
  ('cma_cgm', 'CMA CGM', 'dcsa', 'https://apis.cma-cgm.net/operation/trackandtrace/v1/events', NULL, 'KeyId', NULL, false, 'https://api-portal.cma-cgm.com', 'cma|cgm|cmdu', false, 20),
  ('hapag_lloyd', 'Hapag-Lloyd', 'dcsa', 'https://api.hlag.com/hlag/external/v2/events', NULL, 'X-IBM-Client-Id', 'X-IBM-Client-Secret', true, 'https://api-portal.hlag.com', 'hapag|hlcu', false, 30),
  ('shipsgo', 'ShipsGo', 'shipsgo', 'https://api.shipsgo.com/v2/ocean/shipments', NULL, 'X-Shipsgo-User-Token', NULL, false, 'https://shipsgo.com', NULL, true, 90);
CREATE POLICY "Lecture commune" ON public.shipment_tracking_providers FOR SELECT TO authenticated USING (true);

CREATE TABLE public.shipment_tracking_sources (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  provider_code text NOT NULL REFERENCES public.shipment_tracking_providers(code),
  enabled boolean NOT NULL DEFAULT false,
  api_key text,
  api_secret text,
  -- Clé refusée par la source : plus aucun appel avant une nouvelle clé.
  blocked boolean NOT NULL DEFAULT false,
  last_success_at timestamptz,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  PRIMARY KEY (tenant_id, provider_code)
);

CREATE TABLE public.shipment_trackings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  import_file_id uuid NOT NULL REFERENCES public.import_files(id) ON DELETE CASCADE,
  provider_code text NOT NULL REFERENCES public.shipment_tracking_providers(code),
  reference_type text NOT NULL CHECK (reference_type IN ('bill_of_lading', 'container')),
  reference text NOT NULL,
  external_id text,
  status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'active', 'not_found', 'no_credit', 'refused', 'error', 'stopped', 'finished')),
  message text,
  failures integer NOT NULL DEFAULT 0,
  requested_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_checked_at timestamptz,
  next_check_at timestamptz DEFAULT now(),
  -- Lecture en cours : une seule à la fois, et seule la lecture qui tient le bail peut enregistrer.
  lease uuid,
  lease_until timestamptz,
  UNIQUE (import_file_id, provider_code, reference)
);
CREATE INDEX shipment_trackings_due ON public.shipment_trackings(next_check_at) WHERE next_check_at IS NOT NULL;
CREATE INDEX shipment_trackings_tenant ON public.shipment_trackings(tenant_id);

DO $$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['shipment_tracking_providers', 'shipment_tracking_sources', 'shipment_trackings'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', _t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Procurement''))) WITH CHECK ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Procurement'')))', _t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', _t);
  END LOOP;
END $$;
-- Les clés ne sont lisibles par personne : aucune lecture directe de la table des sources, shipment_tracking_options() dit seulement
-- si une clé est posée.
CREATE POLICY "Lecture société" ON public.shipment_trackings FOR SELECT TO authenticated USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
GRANT SELECT ON public.shipment_tracking_providers, public.shipment_trackings TO authenticated;

ALTER TABLE public.import_settings
  ADD COLUMN tracking_refresh_hours integer NOT NULL DEFAULT 6 CHECK (tracking_refresh_hours BETWEEN 1 AND 72),
  -- Chaque suivi ShipsGo coûte un crédit : rien ne s'inscrit seul tant que la société ne l'a pas voulu.
  ADD COLUMN tracking_auto_start boolean NOT NULL DEFAULT false;

-- ─── Réglage et état des sources ───
CREATE FUNCTION public.shipment_tracking_options() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  IF NOT (public.has_permission(auth.uid(), 'procurement.import') OR public.has_permission(auth.uid(), 'procurement.settings')) THEN
    RAISE EXCEPTION 'Droit insuffisant : dossiers d''importation' USING ERRCODE = '42501';
  END IF;
  RETURN (SELECT jsonb_agg(jsonb_build_object('code', p.code, 'label', p.label, 'needs_secret', p.needs_secret, 'signup_url', p.signup_url,
                 'paid_per_shipment', p.paid_per_shipment, 'has_key', s.api_key IS NOT NULL, 'enabled', coalesce(s.enabled, false),
                 'blocked', coalesce(s.blocked, false), 'last_success_at', s.last_success_at, 'last_error', s.last_error) ORDER BY p.sort_order)
            FROM public.shipment_tracking_providers p
            LEFT JOIN public.shipment_tracking_sources s ON s.provider_code = p.code AND s.tenant_id = _tenant);
END $$;

CREATE FUNCTION public.shipment_tracking_source_save(_provider text, _enabled boolean, _api_key text DEFAULT NULL, _api_secret text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _p public.shipment_tracking_providers; _s public.shipment_tracking_sources;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  IF NOT public.has_permission(auth.uid(), 'procurement.settings') THEN
    RAISE EXCEPTION 'Droit insuffisant : paramètres des achats' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _p FROM public.shipment_tracking_providers WHERE code = _provider;
  IF NOT FOUND THEN RAISE EXCEPTION 'Source de suivi inconnue' USING ERRCODE = 'QG033'; END IF;
  _api_key := nullif(btrim(_api_key), ''); _api_secret := nullif(btrim(_api_secret), '');
  -- Une clé part dans un en-tête HTTP : ni espace, ni retour à la ligne.
  IF coalesce(_api_key, '') ~ '[^[:graph:]]' OR coalesce(_api_secret, '') ~ '[^[:graph:]]' THEN
    RAISE EXCEPTION 'La clé contient un espace ou un caractère invisible. Copiez-la de nouveau' USING ERRCODE = 'QG033';
  END IF;
  INSERT INTO public.shipment_tracking_sources AS s (tenant_id, provider_code, enabled, api_key, api_secret, updated_by)
  VALUES (_tenant, _provider, coalesce(_enabled, false), _api_key, _api_secret, auth.uid())
  ON CONFLICT (tenant_id, provider_code) DO UPDATE SET enabled = excluded.enabled,
    api_key = coalesce(excluded.api_key, s.api_key), api_secret = coalesce(excluded.api_secret, s.api_secret),
    blocked = s.blocked AND excluded.api_key IS NULL AND excluded.api_secret IS NULL,
    last_error = CASE WHEN excluded.api_key IS NULL AND excluded.api_secret IS NULL THEN s.last_error END,
    updated_at = now(), updated_by = auth.uid()
  RETURNING * INTO _s;
  IF _s.enabled AND (_s.api_key IS NULL OR (_p.needs_secret AND _s.api_secret IS NULL)) THEN
    RAISE EXCEPTION 'Saisissez % avant d''activer %', CASE WHEN _p.needs_secret THEN 'la clé et le code secret' ELSE 'la clé' END, _p.label USING ERRCODE = 'QG033';
  END IF;
  -- Nouvelle clé : les suivis refusés repartent.
  IF _s.enabled AND NOT _s.blocked THEN
    UPDATE public.shipment_trackings SET status = 'waiting', message = NULL, failures = 0, next_check_at = now()
     WHERE tenant_id = _tenant AND provider_code = _provider AND status = 'refused';
  END IF;
END $$;

-- Source proposée pour un dossier : celle de sa compagnie, sinon la seule activée.
CREATE FUNCTION qerp_module_internal.tracking_provider_for(_file public.import_files) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
  WITH ready AS (SELECT p.code, p.carrier_pattern, p.sort_order FROM public.shipment_tracking_sources s JOIN public.shipment_tracking_providers p ON p.code = s.provider_code
                  WHERE s.tenant_id = _file.tenant_id AND s.enabled AND NOT s.blocked AND s.api_key IS NOT NULL)
  SELECT coalesce((SELECT code FROM ready WHERE carrier_pattern IS NOT NULL AND lower(coalesce(_file.carrier, '')) ~ carrier_pattern ORDER BY sort_order LIMIT 1),
                  -- Une compagnie ne connaît que ses propres conteneurs : sans correspondance, seul un prestataire généraliste convient.
                  (SELECT code FROM ready WHERE carrier_pattern IS NULL ORDER BY sort_order LIMIT 1),
                  (SELECT min(code) FROM ready WHERE nullif(btrim(_file.carrier), '') IS NULL HAVING count(*) = 1))
$$;

-- Références à suivre. Le connaissement couvre tous les conteneurs : un seul suivi, donc un seul crédit.
CREATE FUNCTION qerp_module_internal.tracking_references(_bill text, _containers text) RETURNS TABLE (kind text, reference text)
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT x.kind, x.reference FROM (
    SELECT 'bill_of_lading' AS kind, upper(regexp_replace(_bill, '\s', '', 'g')) AS reference WHERE nullif(btrim(_bill), '') IS NOT NULL
    UNION
    SELECT 'container', m[1] FROM regexp_matches(upper(regexp_replace(coalesce(_containers, ''), '[\s-]', '', 'g')), '([A-Z]{3}[UJZ][0-9]{7})', 'g') m
     WHERE nullif(btrim(_bill), '') IS NULL) x
   WHERE x.reference ~ '^[A-Z0-9/-]{4,40}$'
$$;

CREATE FUNCTION qerp_module_internal.tracking_start(_file public.import_files, _provider text, _user uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _n integer;
BEGIN
  INSERT INTO public.shipment_trackings AS t (tenant_id, import_file_id, provider_code, reference_type, reference, requested_by)
  SELECT _file.tenant_id, _file.id, _provider, x.kind, x.reference, _user FROM qerp_module_internal.tracking_references(_file.bill_of_lading, _file.containers) x
  ON CONFLICT (import_file_id, provider_code, reference) DO UPDATE SET status = 'waiting', message = NULL, failures = 0, next_check_at = now(), requested_by = excluded.requested_by
   WHERE t.status IN ('stopped', 'finished', 'not_found', 'no_credit', 'error', 'refused');
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;

-- Dossier modifiable par l'appelant, verrouillé.
CREATE FUNCTION qerp_module_internal.tracking_file(_id uuid) RETURNS public.import_files
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _f public.import_files;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'procurement.import') THEN
    RAISE EXCEPTION 'Droit insuffisant : dossiers d''importation' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _f FROM public.import_files WHERE id = _id AND tenant_id = public.get_user_tenant_id(auth.uid()) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dossier d''importation introuvable dans la société' USING ERRCODE = 'QG033'; END IF;
  RETURN _f;
END $$;

CREATE FUNCTION public.shipment_tracking_start(_import_file uuid, _provider text DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _f public.import_files; _code text; _n integer;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  _f := qerp_module_internal.tracking_file(_import_file);
  IF _f.status IN ('allocated', 'closed') THEN RAISE EXCEPTION 'Dossier % terminé : il ne se suit plus', _f.file_number USING ERRCODE = 'QG033'; END IF;
  _code := coalesce(nullif(_provider, ''), qerp_module_internal.tracking_provider_for(_f));
  IF _code IS NULL OR NOT EXISTS (SELECT FROM public.shipment_tracking_sources s WHERE s.tenant_id = _f.tenant_id AND s.provider_code = _code AND s.enabled AND NOT s.blocked) THEN
    RAISE EXCEPTION 'Aucune source de suivi prête pour ce dossier. Réglez-la dans Paramètres → Achats internationaux' USING ERRCODE = 'QG033';
  END IF;
  _n := qerp_module_internal.tracking_start(_f, _code, auth.uid());
  IF _n = 0 AND NOT EXISTS (SELECT FROM public.shipment_trackings t WHERE t.import_file_id = _f.id AND t.provider_code = _code AND t.status <> 'stopped') THEN
    RAISE EXCEPTION 'Saisissez le connaissement ou un numéro de conteneur (quatre lettres, sept chiffres) sur le dossier' USING ERRCODE = 'QG033';
  END IF;
  RETURN _n;
END $$;

CREATE FUNCTION public.shipment_tracking_stop(_import_file uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _f public.import_files; _n integer;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  _f := qerp_module_internal.tracking_file(_import_file);
  UPDATE public.shipment_trackings SET status = 'stopped', next_check_at = NULL, message = NULL WHERE import_file_id = _f.id AND status NOT IN ('stopped', 'finished');
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;

CREATE FUNCTION public.shipment_tracking_refresh(_import_file uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _f public.import_files; _n integer;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  _f := qerp_module_internal.tracking_file(_import_file);
  -- Une minute entre deux demandes : les sources limitent le nombre d'appels.
  UPDATE public.shipment_trackings SET next_check_at = now()
   WHERE import_file_id = _f.id AND status NOT IN ('stopped', 'finished', 'refused') AND (last_checked_at IS NULL OR last_checked_at < now() - interval '1 minute');
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;

-- ─── Lecture des réponses ───
-- Lieu lisible d'un événement DCSA : code UN/LOCODE, à défaut nom.
CREATE FUNCTION qerp_module_internal.tracking_dcsa_place(_e jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT nullif(btrim(coalesce(_e #>> '{transportCall,UNLocationCode}', _e #>> '{transportCall,location,UNLocationCode}', _e #>> '{eventLocation,UNLocationCode}',
                               _e #>> '{transportCall,location,locationName}', _e #>> '{eventLocation,locationName}')), '')
$$;

CREATE FUNCTION qerp_module_internal.tracking_rows(_protocol text, _payload jsonb)
RETURNS TABLE (key text, code text, class text, at timestamptz, location text, vessel text, voyage text, container text)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  WITH raw AS (
    -- Conteneur vide : retrait avant le voyage ou restitution après, aucune étape du dossier.
    SELECT CASE WHEN e ->> 'emptyIndicatorCode' = 'EMPTY' THEN NULL ELSE public.dcsa_event_code(e) END AS code,
           CASE e ->> 'eventClassifierCode' WHEN 'PLN' THEN 'planned' WHEN 'EST' THEN 'estimated' WHEN 'ACT' THEN 'actual' END AS class,
           e ->> 'eventDateTime' AS at, qerp_module_internal.tracking_dcsa_place(e) AS location, NULL::text AS last_port,
           e #>> '{transportCall,vessel,vesselName}' AS vessel,
           coalesce(e #>> '{transportCall,exportVoyageNumber}', e #>> '{transportCall,carrierVoyageNumber}') AS voyage,
           upper(regexp_replace(coalesce(e ->> 'equipmentReference', ''), '\s', '', 'g')) AS container,
           coalesce(e ->> 'eventCreatedDateTime', '') AS published
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_payload) = 'array' THEN _payload WHEN jsonb_typeof(_payload -> 'events') = 'array' THEN _payload -> 'events' ELSE '[]' END) e
     WHERE _protocol = 'dcsa'
    UNION ALL
    SELECT CASE m ->> 'event' WHEN 'GTIN' THEN 'GATE_IN' WHEN 'LOAD' THEN 'LOADED' WHEN 'DEPA' THEN 'DEPARTED' WHEN 'ARRV' THEN 'ARRIVED' WHEN 'DISC' THEN 'DISCHARGED' WHEN 'GTOT' THEN 'GATE_OUT' END,
           CASE m ->> 'status' WHEN 'EST' THEN 'estimated' WHEN 'ACT' THEN 'actual' END,
           m ->> 'timestamp', coalesce(m #>> '{location,code}', m #>> '{location,name}'), _payload #>> '{shipment,route,port_of_discharge,location,code}',
           m #>> '{vessel,name}', m ->> 'voyage', upper(regexp_replace(coalesce(c ->> 'number', ''), '\s', '', 'g')), ''
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_payload #> '{shipment,containers}') = 'array' THEN _payload #> '{shipment,containers}' ELSE '[]' END) c,
           jsonb_array_elements(CASE WHEN jsonb_typeof(c -> 'movements') = 'array' THEN c -> 'movements' ELSE '[]' END) m
     WHERE _protocol = 'shipsgo'
  ), dated AS (
    SELECT r.code, r.class, r.at::timestamptz AS at, r.location, r.last_port, r.vessel, r.voyage, CASE WHEN r.container ~ '^[A-Z]{4}[0-9]{7}$' THEN r.container END AS container, r.published
      FROM raw r WHERE r.code IS NOT NULL AND r.class IS NOT NULL AND r.at ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}' AND pg_input_is_valid(r.at, 'timestamptz')
  ), staged AS (
    -- Un départ postérieur prouve que l'arrivée n'était pas la dernière. Le port final annoncé par la source fait foi quand il existe.
    SELECT d.*, d.code IN ('ARRIVED', 'DISCHARGED') AND CASE WHEN d.last_port IS NOT NULL THEN d.location IS DISTINCT FROM d.last_port
             ELSE EXISTS (SELECT FROM dated n WHERE n.code IN ('LOADED', 'DEPARTED') AND n.at > d.at AND (n.container IS NULL OR n.container = d.container)
                             AND (n.location IS NULL OR d.location IS NULL OR n.location = d.location)) END AS transit
      FROM dated d
     -- Une sortie de terminal n'est la fin du voyage qu'après un trajet en mer.
     WHERE d.code <> 'GATE_OUT' OR EXISTS (SELECT FROM dated n WHERE n.code IN ('LOADED', 'DEPARTED', 'ARRIVED', 'DISCHARGED') AND n.at <= d.at
                                            AND (n.container IS NULL OR d.container IS NULL OR n.container = d.container))
  ), final AS (
    SELECT DISTINCT ON (md5(concat_ws('|', s.code, s.location, s.vessel, s.voyage, s.container)))
           md5(concat_ws('|', s.code, s.location, s.vessel, s.voyage, s.container)) AS key,
           CASE WHEN s.transit THEN 'TRANSSHIPMENT' ELSE s.code END AS code, s.class, s.at, s.location, s.vessel, s.voyage, s.container
      FROM staged s
     -- Même étape annoncée plusieurs fois : le réel d'abord, sinon la dernière estimation publiée.
     ORDER BY md5(concat_ws('|', s.code, s.location, s.vessel, s.voyage, s.container)), array_position(ARRAY['actual', 'estimated', 'planned'], s.class), s.published DESC, s.at DESC
  )
  SELECT f.key, f.code, f.class, f.at, f.location, f.vessel, f.voyage, f.container FROM final f
$$;

-- Une arrivée que la suite a démentie : le dossier repart « en transit », seulement si c'est cette arrivée qui l'avait fixée.
CREATE FUNCTION qerp_module_internal.tracking_undo_arrival(_file uuid, _date date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
BEGIN
  PERFORM set_config('qerp.import_tracking', 'on', true);
  UPDATE public.import_files f SET arrival_date = NULL, status = CASE WHEN f.status = 'arrived' THEN 'in_transit' ELSE f.status END
   WHERE f.id = _file AND f.status IN ('open', 'in_transit', 'arrived') AND (f.arrival_date = _date OR f.arrival_date IS NULL)
     AND NOT EXISTS (SELECT FROM public.shipment_events e WHERE e.import_file_id = _file AND e.event_class = 'actual' AND e.event_code IN ('ARRIVED', 'DISCHARGED', 'GATE_OUT', 'DELIVERED'));
  PERFORM set_config('qerp.import_tracking', 'off', true);
END $$;

-- ─── Tâche du serveur ───
-- Rend les suivis à lire, clés comprises, et les réserve quinze minutes : deux serveurs ne lisent pas le même.
CREATE FUNCTION public.shipment_tracking_claim(_limit integer DEFAULT 20, _import_file uuid DEFAULT NULL) RETURNS SETOF jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _f public.import_files; _code text;
BEGIN
  FOR _f IN SELECT f.* FROM public.import_files f JOIN public.import_settings s ON s.tenant_id = f.tenant_id AND s.tracking_auto_start
             WHERE f.status IN ('open', 'in_transit') AND (nullif(btrim(f.bill_of_lading), '') IS NOT NULL OR nullif(btrim(f.containers), '') IS NOT NULL)
               AND NOT EXISTS (SELECT FROM public.shipment_trackings t WHERE t.import_file_id = f.id)
               -- Filtré avant la limite : les dossiers sans source ou sans référence d'une société ne retardent pas les autres.
               AND EXISTS (SELECT FROM qerp_module_internal.tracking_references(f.bill_of_lading, f.containers))
               AND qerp_module_internal.tracking_provider_for(f) IS NOT NULL
             ORDER BY f.created_at LIMIT 50 LOOP
    _code := qerp_module_internal.tracking_provider_for(_f);
    IF _code IS NOT NULL THEN PERFORM qerp_module_internal.tracking_start(_f, _code, NULL); END IF;
  END LOOP;

  UPDATE public.shipment_trackings t SET status = 'finished', next_check_at = NULL, message = NULL FROM public.import_files f
   WHERE f.id = t.import_file_id AND f.status IN ('allocated', 'closed') AND t.next_check_at IS NOT NULL;

  RETURN QUERY
  WITH due AS (
    SELECT t.id FROM public.shipment_trackings t
      JOIN public.shipment_tracking_sources s ON s.tenant_id = t.tenant_id AND s.provider_code = t.provider_code AND s.enabled AND NOT s.blocked
     WHERE t.next_check_at <= now() AND (t.lease_until IS NULL OR t.lease_until < now()) AND (_import_file IS NULL OR t.import_file_id = _import_file)
       AND EXISTS (SELECT FROM public.tenant_modules m WHERE m.tenant_id = t.tenant_id AND m.module_name = 'Procurement' AND m.status = 'active')
     ORDER BY t.next_check_at LIMIT least(greatest(_limit, 1), 100) FOR UPDATE OF t SKIP LOCKED
  ), taken AS (
    UPDATE public.shipment_trackings t SET lease = gen_random_uuid(), lease_until = now() + interval '15 minutes' FROM due WHERE t.id = due.id RETURNING t.*
  )
  SELECT jsonb_build_object('id', t.id, 'lease', t.lease, 'reference_type', t.reference_type, 'reference', t.reference, 'external_id', t.external_id, 'provider', p.code, 'protocol', p.protocol,
           'base_url', p.base_url, 'token_url', p.token_url, 'key_header', p.key_header, 'secret_header', p.secret_header, 'api_key', s.api_key, 'api_secret', s.api_secret)
    FROM taken t JOIN public.shipment_tracking_providers p ON p.code = t.provider_code
    JOIN public.shipment_tracking_sources s ON s.tenant_id = t.tenant_id AND s.provider_code = t.provider_code;
END $$;

-- Enregistre une lecture : {lease, outcome: ok | not_found | no_credit | refused | error, external_id, message, payload}.
CREATE FUNCTION public.shipment_tracking_store(_tracking uuid, _result jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE
  _t public.shipment_trackings; _p public.shipment_tracking_providers; _outcome text := _result ->> 'outcome'; _hours integer; _prefix text;
  _r record; _added integer := 0; _removed integer := 0; _warning text; _undone date; _done boolean;
BEGIN
  SELECT * INTO _t FROM public.shipment_trackings WHERE id = _tracking FOR UPDATE;
  -- Bail perdu ou repris par une autre lecture : cette réponse est trop vieille.
  IF NOT FOUND OR _t.lease IS NULL OR _t.lease::text IS DISTINCT FROM _result ->> 'lease' THEN RETURN jsonb_build_object('added', 0, 'removed', 0, 'status', _t.status); END IF;
  UPDATE public.shipment_trackings SET lease = NULL, lease_until = NULL, external_id = coalesce(_result ->> 'external_id', external_id) WHERE id = _t.id;
  -- Suivi arrêté pendant la lecture : la réponse tardive ne le relance pas.
  IF _t.status IN ('stopped', 'finished') THEN RETURN jsonb_build_object('added', 0, 'removed', 0, 'status', _t.status); END IF;
  SELECT * INTO _p FROM public.shipment_tracking_providers WHERE code = _t.provider_code;
  _hours := coalesce((SELECT s.tracking_refresh_hours FROM public.import_settings s WHERE s.tenant_id = _t.tenant_id), 6);

  IF _outcome IS DISTINCT FROM 'ok' THEN
    -- Clé remplacée pendant la lecture : ce refus visait l'ancienne.
    IF _outcome = 'refused' AND EXISTS (SELECT FROM public.shipment_tracking_sources s WHERE s.tenant_id = _t.tenant_id AND s.provider_code = _t.provider_code
                                           AND s.updated_at > _t.lease_until - interval '15 minutes') THEN
      UPDATE public.shipment_trackings SET status = 'waiting', message = NULL, next_check_at = now() WHERE id = _t.id;
      RETURN jsonb_build_object('added', 0, 'removed', 0, 'status', 'waiting');
    END IF;
    IF _outcome IS NULL OR _outcome NOT IN ('not_found', 'no_credit', 'refused') THEN _outcome := 'error'; END IF;
    UPDATE public.shipment_trackings SET status = _outcome, message = left(_result ->> 'message', 300), failures = failures + 1, last_checked_at = now(),
           -- Crédit épuisé ou clé refusée : une personne doit agir. Autre panne : on espace, trois jours au plus.
           next_check_at = CASE WHEN _outcome IN ('no_credit', 'refused') THEN NULL ELSE now() + make_interval(hours => least(_hours * (failures + 1), 72)) END
     WHERE id = _t.id;
    UPDATE public.shipment_tracking_sources SET last_error = left(_result ->> 'message', 300), blocked = blocked OR _outcome = 'refused'
     WHERE tenant_id = _t.tenant_id AND provider_code = _t.provider_code AND _outcome <> 'not_found';
    IF _outcome = 'refused' THEN
      UPDATE public.shipment_trackings SET status = 'refused', next_check_at = NULL, message = left(_result ->> 'message', 300)
       WHERE tenant_id = _t.tenant_id AND provider_code = _t.provider_code AND next_check_at IS NOT NULL;
    END IF;
    RETURN jsonb_build_object('added', 0, 'removed', 0, 'status', _outcome);
  END IF;

  _prefix := 'trk:' || _t.id || ':';
  -- L'étape a changé (date, estimation devenue réelle, arrivée devenue transbordement) : l'ancienne ligne laisse la place.
  FOR _r IN SELECT e.id, e.event_code, e.event_class, e.event_at FROM public.shipment_events e
             WHERE e.import_file_id = _t.import_file_id AND e.source = 'provider' AND starts_with(e.external_ref, _prefix)
               AND NOT EXISTS (SELECT FROM qerp_module_internal.tracking_rows(_p.protocol, _result -> 'payload') n
                                WHERE _prefix || n.key = e.external_ref AND n.code = e.event_code AND n.class = e.event_class AND n.at = e.event_at) LOOP
    -- Une réponse vide ou partielle n'efface pas un fait réel, sauf s'il est corrigé.
    CONTINUE WHEN _r.event_class = 'actual' AND NOT EXISTS (SELECT FROM qerp_module_internal.tracking_rows(_p.protocol, _result -> 'payload') n
      JOIN public.shipment_events e ON e.id = _r.id WHERE _prefix || n.key = e.external_ref);
    DELETE FROM public.shipment_events WHERE id = _r.id;
    _removed := _removed + 1;
    IF _r.event_class = 'actual' AND _r.event_code IN ('ARRIVED', 'DISCHARGED') THEN _undone := least(_undone, _r.event_at::date); END IF;
  END LOOP;
  IF _undone IS NOT NULL THEN PERFORM qerp_module_internal.tracking_undo_arrival(_t.import_file_id, _undone); END IF;

  -- Les transferts de transit automatiques (V132) exigent un droit : ils se font au nom de la personne qui a demandé le suivi.
  IF _t.requested_by IS NOT NULL THEN PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', _t.requested_by, 'role', 'authenticated')::text, true); END IF;
  FOR _r IN SELECT n.* FROM qerp_module_internal.tracking_rows(_p.protocol, _result -> 'payload') n ORDER BY n.at, n.code LOOP
    -- Étape déjà connue : la réinsérer rejouerait ses effets sur le dossier et écraserait une correction faite à la main.
    CONTINUE WHEN EXISTS (SELECT FROM public.shipment_events e WHERE e.import_file_id = _t.import_file_id AND e.source = 'provider' AND e.external_ref = _prefix || _r.key);
    BEGIN
      INSERT INTO public.shipment_events (tenant_id, import_file_id, event_code, event_class, event_at, location, vessel, voyage, container_number, source, external_ref, notes, created_by)
      VALUES (_t.tenant_id, _t.import_file_id, _r.code, _r.class, _r.at, _r.location, _r.vessel, _r.voyage, _r.container, 'provider', _prefix || _r.key, _p.label, NULL)
      ON CONFLICT (tenant_id, (COALESCE(import_file_id, po_id)), source, external_ref) WHERE external_ref IS NOT NULL DO NOTHING;
      IF FOUND THEN _added := _added + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      -- Un refus métier (pièce exigée avant la sortie, transfert impossible) ne bloque pas les autres étapes ; il sera réessayé.
      IF SQLSTATE NOT LIKE 'QG%' AND SQLSTATE <> 'P0001' THEN RAISE; END IF;
      _warning := coalesce(_warning, SQLERRM);
    END;
  END LOOP;

  PERFORM set_config('request.jwt.claims', '', true);

  IF _added > 0 THEN
    -- Plusieurs conteneurs, plusieurs dates : l'arrivée prévue est la plus tardive, le départ le premier.
    PERFORM set_config('qerp.import_tracking', 'on', true);
    UPDATE public.import_files f SET eta = coalesce(CASE WHEN f.arrival_date IS NULL THEN d.eta END, f.eta), etd = coalesce(d.etd, f.etd)
      FROM (SELECT max(e.event_at) FILTER (WHERE e.event_code = 'ARRIVED' AND e.event_class <> 'actual')::date AS eta, min(e.event_at) FILTER (WHERE e.event_code = 'DEPARTED')::date AS etd
              FROM public.shipment_events e WHERE e.import_file_id = _t.import_file_id AND e.source = 'provider') d
     WHERE f.id = _t.import_file_id AND f.status NOT IN ('allocated', 'closed');
    PERFORM set_config('qerp.import_tracking', 'off', true);
  END IF;

  -- Terminé quand chaque conteneur annoncé est sorti et que plus rien n'est prévu.
  SELECT coalesce(bool_and(c.out), false) INTO _done FROM (
    SELECT bool_or(e.event_code IN ('GATE_OUT', 'DELIVERED') AND e.event_class = 'actual') AS out
      FROM public.shipment_events e WHERE e.import_file_id = _t.import_file_id AND starts_with(e.external_ref, _prefix)
       AND (e.container_number IS NOT NULL OR NOT EXISTS (SELECT FROM public.shipment_events x WHERE x.import_file_id = _t.import_file_id AND starts_with(x.external_ref, _prefix) AND x.container_number IS NOT NULL))
     GROUP BY e.container_number) c;
  _done := _done AND _warning IS NULL
    AND NOT EXISTS (SELECT FROM public.shipment_events e WHERE e.import_file_id = _t.import_file_id AND starts_with(e.external_ref, _prefix) AND e.event_class <> 'actual');
  UPDATE public.shipment_trackings SET status = CASE WHEN _done THEN 'finished' ELSE 'active' END, message = left(_warning, 300), failures = 0, last_checked_at = now(), next_check_at = CASE WHEN NOT _done THEN now() + make_interval(hours => _hours) END
   WHERE id = _t.id;
  UPDATE public.shipment_tracking_sources SET last_success_at = now(), last_error = NULL WHERE tenant_id = _t.tenant_id AND provider_code = _t.provider_code;
  RETURN jsonb_build_object('added', _added, 'removed', _removed, 'status', CASE WHEN _done THEN 'finished' ELSE 'active' END);
END $$;

-- ─── Réception poussée (V134) : même règle de transbordement, références sans dossier gardées ───
CREATE OR REPLACE FUNCTION public.ingest_tracking_events(_token text, _payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _c public.tracking_connections%ROWTYPE;
  _e jsonb; _code text; _class text; _at timestamptz; _file uuid; _bl text; _container text; _added integer := 0; _unmatched integer := 0; _ignored integer := 0; _result jsonb;
  _lost text[] := '{}'; _old record; _place text;
BEGIN
  SELECT * INTO _c FROM public.tracking_connections WHERE webhook_token = _token AND enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'Connexion de suivi inconnue ou désactivée' USING ERRCODE = '42501'; END IF;
  FOR _e IN SELECT x.e FROM jsonb_array_elements(CASE WHEN jsonb_typeof(_payload -> 'events') = 'array' THEN _payload -> 'events'
                                                    WHEN jsonb_typeof(_payload) = 'array' THEN _payload ELSE jsonb_build_array(_payload) END) AS x(e)
             ORDER BY x.e ->> 'eventDateTime' LOOP
    _code := public.dcsa_event_code(_e);
    IF _code IS NULL OR _e ->> 'emptyIndicatorCode' = 'EMPTY' OR COALESCE(_e ->> 'eventDateTime', '') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}'
       OR NOT pg_input_is_valid(_e ->> 'eventDateTime', 'timestamptz') THEN _ignored := _ignored + 1; CONTINUE; END IF;
    _bl := COALESCE(_e ->> 'transportDocumentReference', _e -> 'documentReferences' -> 0 ->> 'documentReferenceValue', _payload ->> 'billOfLading');
    _container := upper(regexp_replace(COALESCE(_e ->> 'equipmentReference', ''), '\s', '', 'g'));
    SELECT f.id INTO _file FROM public.import_files f
     WHERE f.tenant_id = _c.tenant_id AND f.status <> 'closed'
       AND ((_bl IS NOT NULL AND upper(btrim(f.bill_of_lading)) = upper(btrim(_bl)))
            OR (_container ~ '^[A-Z]{4}[0-9]{7}$' AND strpos(regexp_replace(upper(COALESCE(f.containers, '')), '\s', '', 'g'), _container) > 0))
     ORDER BY f.created_at DESC LIMIT 1;
    IF _file IS NULL THEN
      _unmatched := _unmatched + 1;
      IF cardinality(_lost) < 20 AND NOT COALESCE(_bl, NULLIF(_container, ''), '?') = ANY (_lost) THEN _lost := _lost || COALESCE(_bl, NULLIF(_container, ''), '?'); END IF;
      CONTINUE;
    END IF;
    _class := CASE _e ->> 'eventClassifierCode' WHEN 'PLN' THEN 'planned' WHEN 'EST' THEN 'estimated' ELSE 'actual' END;
    _at := (_e ->> 'eventDateTime')::timestamptz;
    -- Renvoi du prestataire : la réinsertion rejouerait les effets sur le dossier.
    IF EXISTS (SELECT 1 FROM public.shipment_events n WHERE n.import_file_id = _file AND n.source = 'provider' AND n.external_ref = COALESCE(_e ->> 'eventID', md5(_e::text))) THEN
      _ignored := _ignored + 1; CONTINUE;
    END IF;
    _container := CASE WHEN _container ~ '^[A-Z]{4}[0-9]{7}$' THEN _container END; _place := qerp_module_internal.tracking_dcsa_place(_e);
    IF _code IN ('ARRIVED', 'DISCHARGED') AND EXISTS (SELECT 1 FROM public.shipment_events n WHERE n.import_file_id = _file AND n.source = 'provider' AND n.event_code IN ('LOADED', 'DEPARTED') AND n.event_at > _at
         AND (n.container_number IS NULL OR n.container_number = _container) AND (n.location IS NULL OR _place IS NULL OR n.location = _place)) THEN
      _code := 'TRANSSHIPMENT';
    END IF;
    INSERT INTO public.shipment_events (tenant_id, import_file_id, event_code, event_class, event_at, location, vessel, voyage, container_number, source, external_ref, notes, created_by)
    VALUES (_c.tenant_id, _file, _code, _class, _at, _place,
            _e -> 'transportCall' -> 'vessel' ->> 'vesselName', _e -> 'transportCall' ->> 'exportVoyageNumber',
            _container, 'provider', COALESCE(_e ->> 'eventID', md5(_e::text)), _c.provider, NULL)
    ON CONFLICT (tenant_id, COALESCE(import_file_id, po_id), source, external_ref) WHERE external_ref IS NOT NULL DO NOTHING;
    IF NOT FOUND THEN _ignored := _ignored + 1; CONTINUE; END IF;
    _added := _added + 1;
    -- Le navire repart : les arrivées poussées avant ce départ étaient des escales.
    IF _code IN ('LOADED', 'DEPARTED') THEN
      FOR _old IN UPDATE public.shipment_events n SET event_code = 'TRANSSHIPMENT'
                   WHERE n.import_file_id = _file AND n.source = 'provider' AND n.event_code IN ('ARRIVED', 'DISCHARGED') AND n.event_at < _at
                     AND (_container IS NULL OR n.container_number = _container) AND (n.location IS NULL OR _place IS NULL OR n.location = _place)
                  RETURNING n.event_class, n.event_at::date AS day LOOP
        IF _old.event_class = 'actual' THEN PERFORM qerp_module_internal.tracking_undo_arrival(_file, _old.day); END IF;
      END LOOP;
    END IF;
  END LOOP;
  _result := jsonb_build_object('added', _added, 'unmatched', _unmatched, 'ignored', _ignored, 'unmatched_references', to_jsonb(_lost));
  UPDATE public.tracking_connections SET last_received_at = now(), last_result = _result WHERE tenant_id = _c.tenant_id;
  RETURN _result;
END $$;

-- ─── Droits d'exécution ───
DO $$
DECLARE _f text; _role text;
BEGIN
  FOR _f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'qerp_module_internal' AND p.proname ~ '^tracking_' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', _f);
  END LOOP;
  FOR _f IN SELECT p.oid::regprocedure::text FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname ~ '^shipment_tracking_' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated, service_role', _f);
    IF _f !~ '(claim|store)\(' THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', _f); END IF;
  END LOOP;
  -- Les clés sortent par claim : la tâche du serveur seulement, jamais un utilisateur.
  FOR _role IN SELECT r.rolname FROM pg_catalog.pg_roles r WHERE r.rolname IN ('service_role', 'qerp_api') LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.shipment_tracking_claim(integer, uuid), public.shipment_tracking_store(uuid, jsonb) TO %I', _role);
  END LOOP;
END $$;

SELECT public.install_tenant_isolation_triggers();
