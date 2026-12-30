-- V640 : CRM, lot 2 « Paramètres » (1/2) : étapes, sources, motifs de perte et types d'activité choisis par chaque société.
--
-- 1. crm_list_values : la liste d'une société. Sans ligne, la liste de départ s'applique (crm_list_defaults) : une société neuve
--    travaille tout de suite et rien n'est copié chez elle.
-- 2. crm_list_save remplace une liste entière. Une valeur déjà utilisée ne se supprime pas : on la désactive. Désactivée, elle
--    reste lisible là où elle sert et ne se choisit plus.
-- 3. « Gagné » et « Perdu » se renomment mais restent : les règles de vente s'appuient sur elles.
-- 4. Le motif de perte se choisit dans la liste (lost_reason_code) ; lost_reason devient la précision facultative.

CREATE TABLE public.crm_list_values (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('stage','source','lost_reason','activity_type')),
  code text NOT NULL CHECK (code ~ '^[a-z][a-z0-9_]{0,39}$'),
  label text NOT NULL CHECK (btrim(label) <> '' AND length(label) <= 60),
  position integer NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  probability integer CHECK (probability BETWEEN 0 AND 100),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, kind, code),
  CHECK ((kind = 'stage') = (probability IS NOT NULL))
);
CREATE UNIQUE INDEX crm_list_values_label ON public.crm_list_values (tenant_id, kind, lower(btrim(label)));
COMMENT ON TABLE public.crm_list_values IS 'Listes du CRM par société ; sans ligne pour une liste, crm_list_defaults() s''applique (V640)';
ALTER TABLE public.crm_list_values ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_list_values FROM anon, authenticated;
GRANT SELECT ON public.crm_list_values TO authenticated;
CREATE POLICY crm_list_values_select ON public.crm_list_values FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'crm.view')));
CREATE POLICY company_module_read ON public.crm_list_values AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_insert ON public.crm_list_values AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_update ON public.crm_list_values AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('CRM'))) WITH CHECK ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_delete ON public.crm_list_values AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('CRM')));

CREATE FUNCTION public.crm_list_defaults() RETURNS TABLE(kind text, code text, label text, "position" integer, probability integer)
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
  VALUES ('stage','lead','Prospect',1,10), ('stage','qualified','Qualifié',2,30), ('stage','proposal','Proposition',3,60),
    ('stage','negotiation','Négociation',4,80), ('stage','won','Gagné',5,100), ('stage','lost','Perdu',6,0),
    ('source','referral','Recommandation',1,NULL), ('source','customer','Client existant',2,NULL), ('source','website','Site web',3,NULL),
    ('source','phone','Appel entrant',4,NULL), ('source','event','Salon ou événement',5,NULL), ('source','partner','Partenaire',6,NULL), ('source','other','Autre',7,NULL),
    ('lost_reason','price','Prix',1,NULL), ('lost_reason','competitor','Concurrent choisi',2,NULL), ('lost_reason','no_budget','Pas de budget',3,NULL),
    ('lost_reason','deadline','Délai trop long',4,NULL), ('lost_reason','no_answer','Sans réponse du client',5,NULL), ('lost_reason','other','Autre',6,NULL),
    ('activity_type','task','Tâche',1,NULL), ('activity_type','call','Appel',2,NULL), ('activity_type','email','E-mail',3,NULL),
    ('activity_type','meeting','Réunion',4,NULL), ('activity_type','note','Note',5,NULL)
$fn$;

-- Liste en vigueur. Sous les règles d'accès de l'appelant : la liste d'une autre société n'est jamais lisible.
CREATE FUNCTION public.crm_list_rows(_tenant uuid) RETURNS TABLE(kind text, code text, label text, "position" integer, is_active boolean, probability integer)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT v.kind, v.code, v.label, v.position, v.is_active, v.probability FROM public.crm_list_values v WHERE v.tenant_id = _tenant
  UNION ALL
  SELECT d.kind, d.code, d.label, d.position, true, d.probability FROM public.crm_list_defaults() d
   WHERE NOT EXISTS (SELECT 1 FROM public.crm_list_values v WHERE v.tenant_id = _tenant AND v.kind = d.kind)
$fn$;

-- { stage: { seen, rows: [{ code, label, standard, is_active, probability }] }, … } ; standard = libellé de départ, que l'écran traduit.
CREATE FUNCTION public.crm_lists_get() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_object_agg(k.kind, jsonb_build_object('seen', md5(k.rows::text), 'rows', k.rows)) FROM (
    SELECT r.kind, jsonb_agg(jsonb_build_object('code', r.code, 'label', r.label, 'standard', d.label IS NOT NULL AND d.label = r.label,
        'is_active', r.is_active, 'probability', r.probability) ORDER BY r.position, r.code) AS rows
      FROM public.crm_list_rows(public.get_user_tenant_id(auth.uid())) r
      LEFT JOIN public.crm_list_defaults() d ON d.kind = r.kind AND d.code = r.code
     GROUP BY r.kind) k
$fn$;

-- Remplace une liste. _rows : [{ code (absent = nouvelle valeur), label (vide = libellé de départ), is_active, probability }], dans l'ordre voulu.
CREATE FUNCTION public.crm_list_save(_kind text, _rows jsonb, _seen text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard */
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _reserved constant text[] := ARRAY['stage_change','assignment','conversion','so_conversion','export','won','lost'];
  _known text[]; _kept text[] := '{}'; _new jsonb := '[]'; _row jsonb; _code text; _base text; _label text; _n integer; _used text; _active integer := 0;
BEGIN
  PERFORM public.require_company_module('CRM');
  IF public.has_permission(auth.uid(), 'crm.settings') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit « Paramétrer le CRM » requis' USING ERRCODE = '42501';
  END IF;
  IF _kind IS NULL OR _kind NOT IN ('stage','source','lost_reason','activity_type') THEN RAISE EXCEPTION 'Liste inconnue' USING ERRCODE = 'QG100'; END IF;
  IF jsonb_typeof(_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(_rows) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Une liste compte de 1 à 50 valeurs' USING ERRCODE = 'QG100';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('crm_list:' || _tenant || ':' || _kind, 0));
  IF _seen IS DISTINCT FROM public.crm_lists_get()->_kind->>'seen' THEN
    RAISE EXCEPTION 'Cette liste a été modifiée entre-temps : rechargez la page' USING ERRCODE = '40001';
  END IF;
  SELECT array_agg(r.code) INTO _known FROM public.crm_list_rows(_tenant) r WHERE r.kind = _kind;
  SELECT coalesce(array_agg(e->>'code'), '{}') INTO _kept FROM jsonb_array_elements(_rows) e WHERE nullif(e->>'code', '') IS NOT NULL;
  IF NOT _kept <@ _known OR cardinality(_kept) <> (SELECT count(DISTINCT c) FROM unnest(_kept) c) THEN
    RAISE EXCEPTION 'Valeur inconnue ou en double dans la liste' USING ERRCODE = 'QG100';
  END IF;
  IF _kind = 'stage' AND NOT ARRAY['won','lost'] <@ _kept THEN
    RAISE EXCEPTION '« Gagné » et « Perdu » se renomment mais ne se suppriment pas' USING ERRCODE = 'QG100';
  END IF;

  -- Une valeur retirée ne doit servir nulle part (affaires archivées comprises).
  SELECT r.label INTO _used FROM public.crm_list_rows(_tenant) r
   WHERE r.kind = _kind AND r.code <> ALL (_kept) AND CASE _kind
     WHEN 'stage' THEN EXISTS (SELECT 1 FROM public.crm_opportunities o WHERE o.tenant_id = _tenant AND o.stage = r.code)
     WHEN 'lost_reason' THEN EXISTS (SELECT 1 FROM public.crm_opportunities o WHERE o.tenant_id = _tenant AND o.lost_reason_code = r.code)
     WHEN 'source' THEN EXISTS (SELECT 1 FROM public.crm_contacts c WHERE c.tenant_id = _tenant AND c.source = r.code)
     ELSE EXISTS (SELECT 1 FROM public.crm_activities a WHERE a.tenant_id = _tenant AND a.type = r.code) END
   ORDER BY r.position LIMIT 1;
  IF _used IS NOT NULL THEN RAISE EXCEPTION '« % » est déjà utilisé : désactivez cette valeur au lieu de la supprimer', _used USING ERRCODE = 'QG100'; END IF;

  FOR _row IN SELECT e.value FROM jsonb_array_elements(_rows) WITH ORDINALITY e
      ORDER BY _kind = 'stage' AND coalesce(e.value->>'code', '') IN ('won','lost'), CASE WHEN _kind = 'stage' AND e.value->>'code' = 'lost' THEN 1 ELSE 0 END, e.ordinality LOOP
    _code := nullif(_row->>'code', '');
    _label := coalesce(nullif(btrim(_row->>'label'), ''), (SELECT d.label FROM public.crm_list_defaults() d WHERE d.kind = _kind AND d.code = _code));
    IF _label IS NULL OR length(_label) > 60 THEN RAISE EXCEPTION 'Chaque valeur porte un libellé de 60 caractères au plus' USING ERRCODE = 'QG100'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(_new) x WHERE lower(x->>'label') = lower(_label)) THEN
      RAISE EXCEPTION 'Le libellé « % » figure deux fois dans la liste', _label USING ERRCODE = 'QG100';
    END IF;
    IF _code IS NULL THEN
      _base := left(btrim(regexp_replace(translate(lower(_label), 'àâäáãåçèéêëìíîïñòóôöõùúûüýÿ', 'aaaaaaceeeeiiiinooooouuuuyy'), '[^a-z0-9]+', '_', 'g'), '_'), 30);
      IF _base !~ '^[a-z]' THEN _base := btrim('v_' || _base, '_'); END IF;
      _code := _base; _n := 1;
      -- Un code déjà porté (même retiré à l'instant) ou réservé n'est pas repris : il changerait le sens de l'historique.
      WHILE _code = ANY (_known || _kept || _reserved) LOOP _n := _n + 1; _code := _base || '_' || _n; END LOOP;
      _kept := _kept || _code;
    END IF;
    IF _kind = 'stage' THEN
      IF _code IN ('won','lost') THEN
        _row := _row || jsonb_build_object('is_active', true, 'probability', CASE _code WHEN 'won' THEN 100 ELSE 0 END);
      ELSIF coalesce(_row->>'probability', '') !~ '^\d{1,3}$' OR (_row->>'probability')::integer > 100 THEN
        RAISE EXCEPTION 'Étape « % » : la probabilité est un nombre entier entre 0 et 100', _label USING ERRCODE = 'QG100';
      END IF;
    END IF;
    IF coalesce((_row->>'is_active')::boolean, true) AND NOT (_kind = 'stage' AND _code IN ('won','lost')) THEN _active := _active + 1; END IF;
    _new := _new || jsonb_build_object('code', _code, 'label', _label, 'is_active', coalesce((_row->>'is_active')::boolean, true),
      'probability', CASE WHEN _kind = 'stage' THEN (_row->>'probability')::integer END);
  END LOOP;
  IF _active = 0 THEN
    RAISE EXCEPTION '%', CASE _kind WHEN 'stage' THEN 'Gardez au moins une étape ouverte active' ELSE 'Gardez au moins une valeur active' END USING ERRCODE = 'QG100';
  END IF;

  DELETE FROM public.crm_list_values v WHERE v.tenant_id = _tenant AND v.kind = _kind;
  INSERT INTO public.crm_list_values(tenant_id, kind, code, label, position, is_active, probability, updated_by)
  SELECT _tenant, _kind, e.value->>'code', e.value->>'label', e.ordinality, (e.value->>'is_active')::boolean, (e.value->>'probability')::integer, auth.uid()
    FROM jsonb_array_elements(_new) WITH ORDINALITY e;
  RETURN public.crm_lists_get();
END $fn$;
REVOKE ALL ON FUNCTION public.crm_list_defaults(), public.crm_list_rows(uuid), public.crm_lists_get(), public.crm_list_save(text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_list_defaults(), public.crm_list_rows(uuid), public.crm_lists_get(), public.crm_list_save(text, jsonb, text) TO authenticated;

-- ─── Affaires : étape, probabilité et motif lus dans les listes ───
ALTER TABLE public.crm_opportunities ADD COLUMN lost_reason_code text, ALTER COLUMN stage DROP DEFAULT;
COMMENT ON COLUMN public.crm_opportunities.lost_reason_code IS 'Motif de perte choisi dans la liste de la société (V640)';
COMMENT ON COLUMN public.crm_opportunities.lost_reason IS 'Précision libre du motif ; vidée à la réouverture, elle reste au journal (V621, V640)';
GRANT SELECT (lost_reason_code) ON public.crm_opportunities TO authenticated;

CREATE OR REPLACE FUNCTION qerp_module_internal.guard_crm_opportunity() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE
  _user boolean := row_security_active(TG_RELID);
  _insert boolean := TG_OP = 'INSERT';
  _was_closed boolean := false;
  _set public.crm_settings%ROWTYPE;
  _base text;
  _stage_probability integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF _user AND OLD.converted_quotation_id IS NOT NULL THEN
      RAISE EXCEPTION 'Cette affaire a un devis : archivez-la, elle ne se supprime pas' USING ERRCODE = 'QG100';
    END IF;
    RETURN OLD;
  END IF;

  -- ─ Valeurs (quel que soit l'auteur) ─
  IF nullif(btrim(NEW.name), '') IS NULL THEN RAISE EXCEPTION 'L''affaire doit avoir un nom' USING ERRCODE = 'QG100'; END IF;
  IF _insert AND NEW.stage IS NULL THEN
    SELECT r.code INTO NEW.stage FROM public.crm_list_rows(NEW.tenant_id) r
     WHERE r.kind = 'stage' AND r.is_active AND r.code NOT IN ('won','lost') ORDER BY r.position LIMIT 1;
  END IF;
  IF _insert OR NEW.stage IS DISTINCT FROM OLD.stage THEN
    SELECT r.probability INTO _stage_probability FROM public.crm_list_rows(NEW.tenant_id) r WHERE r.kind = 'stage' AND r.code = NEW.stage AND r.is_active;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Étape inconnue ou désactivée : %', coalesce(NEW.stage, '(vide)') USING ERRCODE = 'QG100';
    END IF;
    IF NEW.stage IN ('won', 'lost') OR NEW.probability IS NULL OR (NOT _insert AND NEW.probability IS NOT DISTINCT FROM OLD.probability) THEN
      NEW.probability := _stage_probability;
    END IF;
  END IF;
  IF NEW.probability IS NULL AND NOT _insert THEN NEW.probability := OLD.probability; END IF;
  IF (_insert OR NEW.probability IS DISTINCT FROM OLD.probability) AND NEW.probability NOT BETWEEN 0 AND 100 THEN
    RAISE EXCEPTION 'La probabilité est comprise entre 0 et 100 %%' USING ERRCODE = 'QG100';
  END IF;
  NEW.amount := coalesce(NEW.amount, 0);
  IF (_insert OR NEW.amount IS DISTINCT FROM OLD.amount) AND NEW.amount < 0 THEN
    RAISE EXCEPTION 'Le montant d''une affaire ne peut pas être négatif' USING ERRCODE = 'QG100';
  END IF;
  IF _insert OR NEW.currency IS DISTINCT FROM OLD.currency THEN
    SELECT t.currency INTO _base FROM public.tenants t WHERE t.id = NEW.tenant_id;
    NEW.currency := upper(btrim(NEW.currency));
    IF nullif(NEW.currency, '') IS NULL THEN
      SELECT c.currency INTO NEW.currency FROM public.customers c WHERE c.id = NEW.customer_id AND c.tenant_id = NEW.tenant_id;
      NEW.currency := coalesce(nullif(NEW.currency, ''), _base);
    END IF;
    IF NEW.currency !~ '^[A-Z]{3}$' OR (NEW.currency IS DISTINCT FROM _base
        AND public.exchange_rate_at(NEW.tenant_id, NEW.currency, CURRENT_DATE) IS NULL) THEN
      RAISE EXCEPTION 'Aucun cours % / % : enregistrez-le dans Paramètres → Devises et cours', NEW.currency, _base USING ERRCODE = 'QG030';
    END IF;
  END IF;
  IF _insert AND _user AND NEW.owner_id IS NULL THEN NEW.owner_id := auth.uid(); END IF;
  IF NEW.owner_id IS NOT NULL AND (_insert OR NEW.owner_id IS DISTINCT FROM OLD.owner_id)
     AND NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = NEW.owner_id AND p.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Le responsable doit être un membre de la société' USING ERRCODE = 'QG100';
  END IF;
  IF NEW.status IS NULL OR NEW.status NOT IN ('open','paused','closed','archived') THEN
    RAISE EXCEPTION 'Statut inconnu : %', coalesce(NEW.status, '(vide)') USING ERRCODE = 'QG100';
  END IF;
  -- « Clos » se déduit de l'étape ; seuls la pause et l'archivage se choisissent.
  IF NEW.status <> 'archived' THEN
    NEW.status := CASE WHEN NEW.stage IN ('won','lost') THEN 'closed' WHEN NEW.status = 'closed' THEN 'open' ELSE NEW.status END;
  END IF;
  NEW.lost_reason := CASE WHEN NEW.stage = 'lost' THEN nullif(btrim(NEW.lost_reason), '') END;
  NEW.lost_reason_code := CASE WHEN NEW.stage = 'lost' THEN nullif(btrim(NEW.lost_reason_code), '') END;
  IF NEW.lost_reason_code IS NOT NULL AND (_insert OR NEW.lost_reason_code IS DISTINCT FROM OLD.lost_reason_code)
     AND NOT EXISTS (SELECT 1 FROM public.crm_list_rows(NEW.tenant_id) r WHERE r.kind = 'lost_reason' AND r.code = NEW.lost_reason_code AND r.is_active) THEN
    RAISE EXCEPTION 'Motif de perte inconnu ou désactivé : %', NEW.lost_reason_code USING ERRCODE = 'QG100';
  END IF;
  IF NEW.stage NOT IN ('won','lost') THEN NEW.closed_at := NULL;
  ELSIF _insert OR NEW.stage IS DISTINCT FROM OLD.stage THEN NEW.closed_at := now();
  ELSE NEW.closed_at := OLD.closed_at; END IF;

  IF NOT _user THEN RETURN NEW; END IF;

  -- ─ Règles de l'utilisateur ─
  IF _insert THEN
    NEW.created_by := auth.uid();
  ELSE
    NEW.created_by := OLD.created_by;
    _was_closed := OLD.stage IN ('won','lost');
    IF _was_closed AND (NEW.stage, NEW.amount, NEW.currency, NEW.customer_id, NEW.contact_id, NEW.name, NEW.probability, NEW.expected_close_date, NEW.lost_reason, NEW.lost_reason_code)
        IS DISTINCT FROM (OLD.stage, OLD.amount, OLD.currency, OLD.customer_id, OLD.contact_id, OLD.name, OLD.probability, OLD.expected_close_date, nullif(btrim(OLD.lost_reason), ''), OLD.lost_reason_code) THEN
      RAISE EXCEPTION 'Affaire close : rouvrez-la avec un motif avant de la modifier' USING ERRCODE = 'QG100';
    END IF;
    IF OLD.converted_quotation_id IS NOT NULL AND (NEW.amount, NEW.currency, NEW.customer_id) IS DISTINCT FROM (OLD.amount, OLD.currency, OLD.customer_id) THEN
      RAISE EXCEPTION 'Montant, devise et client suivent le devis de l''affaire : modifiez le devis' USING ERRCODE = 'QG100';
    END IF;
    IF coalesce(OLD.owner_id, OLD.created_by) IS DISTINCT FROM auth.uid() AND public.has_permission(auth.uid(), 'crm.view_sensitive') IS NOT TRUE THEN
      IF (NEW.amount, NEW.currency) IS DISTINCT FROM (OLD.amount, OLD.currency) THEN
        RAISE EXCEPTION 'Seuls le responsable de l''affaire et les titulaires du droit « données sensibles » changent son montant' USING ERRCODE = '42501';
      END IF;
      -- Sans cette règle, se nommer responsable suffirait pour lire le montant d'un collègue.
      IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
        RAISE EXCEPTION 'Seuls le responsable de l''affaire et les titulaires du droit « données sensibles » la réaffectent' USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  IF NEW.stage IN ('won','lost') AND NOT _was_closed THEN
    SELECT * INTO _set FROM public.crm_settings s WHERE s.tenant_id = NEW.tenant_id;
    IF NEW.stage = 'lost' AND NEW.lost_reason_code IS NULL AND coalesce(_set.lost_reason_required, true) THEN
      RAISE EXCEPTION 'Choisissez le motif de la perte' USING ERRCODE = 'QG100';
    END IF;
    IF NEW.stage = 'won' AND NEW.converted_quotation_id IS NULL AND coalesce(_set.won_requires_quote, true) AND public.company_module_active('Sales') THEN
      RAISE EXCEPTION 'Établissez d''abord le devis : une affaire se gagne sur un devis' USING ERRCODE = 'QG100';
    END IF;
  END IF;
  RETURN NEW;
END $fn$;

-- Journal : libellés de la société au moment du changement, motif et précision.
CREATE OR REPLACE FUNCTION public.crm_audit_stage_change() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $fn$
DECLARE _names jsonb;
BEGIN
  IF NEW.stage IS DISTINCT FROM OLD.stage THEN
    SELECT jsonb_object_agg(r.kind || ':' || r.code, r.label) INTO _names FROM public.crm_list_rows(NEW.tenant_id) r WHERE r.kind IN ('stage', 'lost_reason');
    INSERT INTO public.crm_activities(tenant_id, opportunity_id, contact_id, type, subject, notes, completed_at, created_by)
    VALUES (NEW.tenant_id, NEW.id, NEW.contact_id, 'stage_change',
            'Étape : ' || coalesce(_names->>('stage:' || OLD.stage), OLD.stage) || ' → ' || coalesce(_names->>('stage:' || NEW.stage), NEW.stage),
            coalesce(nullif(current_setting('qerp.crm_reason', true), ''),
              nullif(concat_ws(' — ', coalesce(_names->>('lost_reason:' || NEW.lost_reason_code), NEW.lost_reason_code), NEW.lost_reason), '')), now(), auth.uid());
  END IF;
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    INSERT INTO public.crm_activities(tenant_id, opportunity_id, contact_id, type, subject, completed_at, created_by)
    VALUES (NEW.tenant_id, NEW.id, NEW.contact_id, 'assignment',
            'Responsable : ' || coalesce((SELECT p.full_name FROM public.profiles p WHERE p.id = OLD.owner_id), '—')
              || ' → ' || coalesce((SELECT p.full_name FROM public.profiles p WHERE p.id = NEW.owner_id), '—'), now(), auth.uid());
  END IF;
  RETURN NEW;
END $fn$;

CREATE OR REPLACE FUNCTION public.crm_opportunity_save(_data jsonb) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE
  _allowed constant text[] := ARRAY['contact_id','name','stage','amount','currency','probability','expected_close_date','owner_id','status','notes','customer_id','lost_reason','lost_reason_code'];
  _cols text[]; _id uuid := nullif(_data->>'id', '')::uuid; _n integer;
BEGIN
  SELECT array_agg(k ORDER BY k) INTO _cols FROM jsonb_object_keys(_data) k WHERE k = ANY (_allowed);
  IF _cols IS NULL THEN RAISE EXCEPTION 'Aucune donnée modifiable fournie' USING ERRCODE = '22023'; END IF;
  IF _id IS NULL THEN
    _id := gen_random_uuid();
    EXECUTE format('INSERT INTO public.crm_opportunities(id, tenant_id, %s) SELECT $1, public.get_user_tenant_id(auth.uid()), %s FROM jsonb_populate_record(NULL::public.crm_opportunities, $2) r',
      (SELECT string_agg(quote_ident(c), ',') FROM unnest(_cols) c),
      (SELECT string_agg(CASE c WHEN 'status' THEN 'coalesce(r.status,''open'')' ELSE 'r.' || quote_ident(c) END, ',') FROM unnest(_cols) c))
      USING _id, _data;
  ELSE
    EXECUTE format('UPDATE public.crm_opportunities o SET %s FROM jsonb_populate_record(NULL::public.crm_opportunities, $2) r WHERE o.id = $1',
      (SELECT string_agg(format('%1$I = r.%1$I', c), ',') FROM unnest(_cols) c)) USING _id, _data;
    GET DIAGNOSTICS _n = ROW_COUNT;
    IF _n = 0 THEN RAISE EXCEPTION 'Affaire introuvable ou droit de modification insuffisant' USING ERRCODE = '42501'; END IF;
  END IF;
  RETURN _id;
END $fn$;

CREATE OR REPLACE FUNCTION public.crm_opportunities_bulk(_ids uuid[], _patch jsonb) RETURNS integer
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE _one uuid; _n integer := 0; _clean jsonb;
BEGIN
  SELECT jsonb_object_agg(e.key, e.value) INTO _clean FROM jsonb_each(_patch) e WHERE e.key IN ('stage','owner_id','status','probability','lost_reason','lost_reason_code');
  IF _clean IS NULL OR coalesce(cardinality(_ids), 0) = 0 THEN RAISE EXCEPTION 'Aucun élément sélectionné' USING ERRCODE = '22023'; END IF;
  FOR _one IN SELECT DISTINCT u FROM unnest(_ids) u ORDER BY u LOOP
    PERFORM public.crm_opportunity_save(_clean || jsonb_build_object('id', _one));
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $fn$;

CREATE OR REPLACE FUNCTION public.crm_opportunity_reopen(_id uuid, _stage text, _reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _o public.crm_opportunities%ROWTYPE; _order text;
BEGIN
  PERFORM public.require_company_module('CRM');
  IF public.has_permission(auth.uid(), 'crm.convert') IS NOT TRUE THEN
    RAISE EXCEPTION 'Rouvrir une affaire demande le droit « Convertir une opportunité »' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(_reason), '') IS NULL THEN RAISE EXCEPTION 'Indiquez le motif de la réouverture' USING ERRCODE = 'QG100'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.crm_list_rows(_tenant) r WHERE r.kind = 'stage' AND r.code = _stage AND r.is_active AND r.code NOT IN ('won','lost')) THEN
    RAISE EXCEPTION 'Choisissez une étape ouverte' USING ERRCODE = 'QG100';
  END IF;
  SELECT * INTO _o FROM public.crm_opportunities o WHERE o.id = _id AND o.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'opportunity_not_found' USING ERRCODE = 'QG100'; END IF;
  IF _o.stage NOT IN ('won','lost') THEN RAISE EXCEPTION 'Cette affaire est déjà ouverte' USING ERRCODE = 'QG100'; END IF;
  SELECT s.so_number INTO _order FROM public.sales_orders s
   WHERE s.tenant_id = _tenant AND s.quotation_id = _o.converted_quotation_id AND s.status NOT IN ('draft','cancelled') ORDER BY s.created_at LIMIT 1;
  IF _order IS NOT NULL THEN RAISE EXCEPTION 'La commande % est confirmée : l''affaire reste gagnée', _order USING ERRCODE = 'QG100'; END IF;
  PERFORM set_config('qerp.crm_reason', 'Réouverture : ' || btrim(_reason), true);
  UPDATE public.crm_opportunities SET stage = _stage, status = CASE status WHEN 'archived' THEN 'archived' ELSE 'open' END WHERE id = _id;
  PERFORM set_config('qerp.crm_reason', '', true);
END $fn$;

-- ─── Activités et contacts : type et source pris dans les listes ───
CREATE OR REPLACE FUNCTION qerp_module_internal.guard_crm_activity() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE _journal constant text[] := ARRAY['stage_change','assignment','conversion','so_conversion','export'];
BEGIN
  -- Les fonctions de la base écrivent hors règles d'accès : seules les écritures directes d'un utilisateur sont contrôlées ici.
  IF NOT row_security_active(TG_RELID) THEN RETURN coalesce(NEW, OLD); END IF;
  IF (TG_OP <> 'INSERT' AND OLD.type = ANY (_journal)) OR (TG_OP <> 'DELETE' AND NEW.type = ANY (_journal)) THEN
    RAISE EXCEPTION 'Le journal du CRM est tenu par la base : il ne se saisit pas et ne se modifie pas' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF nullif(btrim(NEW.subject), '') IS NULL THEN RAISE EXCEPTION 'L''activité doit avoir un objet' USING ERRCODE = 'QG100'; END IF;
  IF (TG_OP = 'INSERT' OR NEW.type IS DISTINCT FROM OLD.type)
     AND NOT EXISTS (SELECT 1 FROM public.crm_list_rows(NEW.tenant_id) r WHERE r.kind = 'activity_type' AND r.code = NEW.type AND r.is_active) THEN
    RAISE EXCEPTION 'Type d''activité inconnu ou désactivé : %', coalesce(NEW.type, '(vide)') USING ERRCODE = 'QG100';
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := auth.uid(); NEW.created_at := now();
  ELSE
    NEW.created_by := OLD.created_by; NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END $fn$;

-- Code ou libellé acceptés ; les textes saisis avant V640 restent tant qu'on ne les change pas.
CREATE FUNCTION qerp_module_internal.guard_crm_contact_source() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE _code text;
BEGIN
  NEW.source := nullif(btrim(NEW.source), '');
  IF NEW.source IS NULL OR (TG_OP = 'UPDATE' AND NEW.source IS NOT DISTINCT FROM nullif(btrim(OLD.source), '')) THEN RETURN NEW; END IF;
  SELECT r.code INTO _code FROM public.crm_list_rows(NEW.tenant_id) r
   WHERE r.kind = 'source' AND r.is_active AND (r.code = lower(NEW.source) OR lower(r.label) = lower(NEW.source)) ORDER BY r.code = lower(NEW.source) DESC LIMIT 1;
  IF _code IS NULL THEN
    RAISE EXCEPTION 'Source inconnue ou désactivée : « % ». Les sources se règlent dans CRM → Paramètres', NEW.source USING ERRCODE = 'QG100';
  END IF;
  NEW.source := _code;
  RETURN NEW;
END $fn$;
CREATE TRIGGER guard_crm_contact_source BEFORE INSERT OR UPDATE OF source ON public.crm_contacts
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_crm_contact_source();
REVOKE ALL ON FUNCTION qerp_module_internal.guard_crm_contact_source() FROM PUBLIC, anon, authenticated;
