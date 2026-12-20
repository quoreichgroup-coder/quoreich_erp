-- V374 — Codes articles structurés (ST-32 ; compteurs à segments de Sage X3, plages de numéros SAP).
-- Une série d'articles peut porter un format à segments : {PREFIX} (préfixe de la série), {CAT} (code de la
-- catégorie de l'article) et un seul {SEQn} (séquence sur n chiffres), avec des caractères fixes (A-Z 0-9 . _ / -).
-- Exemple : « {CAT}-{SEQ4} » → QUI-0001, ELC-0001. Un format avec {CAT} tient un compteur par catégorie
-- (category_next) ; sans format, la série garde son comportement (préfixe + largeur + prochain numéro). Les codes
-- déjà attribués ne changent jamais ; un code saisi à la main reste accepté tel quel.

ALTER TABLE public.inventory_item_series
  ADD COLUMN format text,
  ADD COLUMN category_next jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.inventory_item_series.format IS
  'Format à segments ({PREFIX}, {CAT}, {SEQn}) ; NULL = préfixe + largeur (V167).';
COMMENT ON COLUMN public.inventory_item_series.category_next IS
  'Prochain numéro par catégorie (clé = id de catégorie) quand le format contient {CAT} ; écrit par la base seule.';

-- Format normalisé et vérifié ; le compteur par catégorie n'est jamais écrit par un utilisateur.
CREATE FUNCTION public.guard_item_series_format() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $function$
DECLARE _seq integer;
BEGIN
  NEW.format := nullif(upper(btrim(NEW.format)), '');
  IF NEW.format IS NOT NULL THEN
    IF NEW.format !~ '^([A-Z0-9._/-]|\{PREFIX\}|\{CAT\}|\{SEQ([1-9]|1[0-5])\})+$' THEN
      RAISE EXCEPTION 'Format de série invalide : segments {PREFIX}, {CAT}, {SEQn} (n de 1 à 15) et caractères A-Z 0-9 . _ / -'
        USING ERRCODE = 'QG015';
    END IF;
    _seq := (length(NEW.format) - length(replace(NEW.format, '{SEQ', ''))) / 4;
    IF _seq <> 1 THEN
      RAISE EXCEPTION 'Le format de série doit contenir exactement un segment {SEQn}' USING ERRCODE = 'QG015';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.category_next := '{}'::jsonb;
  ELSIF NEW.category_next IS DISTINCT FROM OLD.category_next
        AND coalesce(current_setting('qerp.item_series_alloc', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Les compteurs par catégorie sont tenus par la base' USING ERRCODE = 'QG015';
  END IF;
  RETURN NEW;
END $function$;

CREATE TRIGGER trg_guard_item_series_format BEFORE INSERT OR UPDATE ON public.inventory_item_series
  FOR EACH ROW EXECUTE FUNCTION public.guard_item_series_format();

-- Attribution du prochain code d'une série (appelée par inventory_catalog_item_guard, sous son verrou de société).
CREATE FUNCTION public.inventory_series_allocate(_series uuid, _category uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE
  s public.inventory_item_series%ROWTYPE;
  _cat text; _width integer; _next bigint; _candidate text; _key text;
BEGIN
  SELECT * INTO STRICT s FROM public.inventory_item_series WHERE id = _series FOR UPDATE;
  IF s.format IS NULL THEN
    _next := s.next_number;
    LOOP
      IF length(_next::text) > s.width THEN
        RAISE EXCEPTION 'Série article épuisée : %', s.code USING ERRCODE = 'QG015';
      END IF;
      _candidate := s.prefix || lpad(_next::text, s.width, '0');
      _next := _next + 1;
      EXIT WHEN NOT EXISTS (SELECT FROM public.items i WHERE i.tenant_id = s.tenant_id AND i.code = _candidate);
    END LOOP;
    UPDATE public.inventory_item_series SET next_number = _next WHERE id = s.id;
    RETURN _candidate;
  END IF;

  _width := substring(s.format FROM '\{SEQ([0-9]+)\}')::integer;
  IF position('{CAT}' IN s.format) > 0 THEN
    IF _category IS NULL THEN
      RAISE EXCEPTION 'La série % code les articles par catégorie : choisissez une catégorie', s.code USING ERRCODE = 'QG015';
    END IF;
    SELECT upper(btrim(c.code)) INTO STRICT _cat FROM public.inventory_categories c
     WHERE c.id = _category AND c.tenant_id = s.tenant_id;
    IF _cat !~ '^[A-Z0-9._/-]+$' THEN
      RAISE EXCEPTION 'Le code de catégorie % ne peut pas entrer dans un code article (A-Z 0-9 . _ / -)', _cat USING ERRCODE = 'QG015';
    END IF;
    _key := _category::text;
    _next := coalesce((s.category_next ->> _key)::bigint, 1);
  ELSE
    _next := s.next_number;
  END IF;
  LOOP
    IF length(_next::text) > _width THEN
      RAISE EXCEPTION 'Série article épuisée : %', s.code USING ERRCODE = 'QG015';
    END IF;
    _candidate := replace(replace(regexp_replace(s.format, '\{SEQ[0-9]+\}', lpad(_next::text, _width, '0')),
                                  '{PREFIX}', btrim(s.prefix)), '{CAT}', coalesce(_cat, ''));
    _next := _next + 1;
    EXIT WHEN NOT EXISTS (SELECT FROM public.items i WHERE i.tenant_id = s.tenant_id AND i.code = _candidate);
  END LOOP;
  PERFORM set_config('qerp.item_series_alloc', 'on', true);
  IF _key IS NOT NULL THEN
    UPDATE public.inventory_item_series SET category_next = category_next || jsonb_build_object(_key, _next) WHERE id = s.id;
  ELSE
    UPDATE public.inventory_item_series SET next_number = _next WHERE id = s.id;
  END IF;
  PERFORM set_config('qerp.item_series_alloc', '', true);
  RETURN _candidate;
END $function$;
REVOKE ALL ON FUNCTION public.inventory_series_allocate(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- L'article sans code prend le code de sa série par la fonction d'attribution.
DO $migration$
DECLARE _def text := pg_get_functiondef('public.inventory_catalog_item_guard()'::regprocedure);
  _old text := $q$      sequence_value:=series_row.next_number;
      LOOP
        IF length(sequence_value::text)>series_row.width THEN
          RAISE EXCEPTION 'Série article épuisée : %',series_row.code USING ERRCODE='QG015';
        END IF;
        candidate:=series_row.prefix||lpad(sequence_value::text,series_row.width,'0');
        sequence_value:=sequence_value+1;
        EXIT WHEN NOT EXISTS (SELECT FROM public.items i WHERE i.tenant_id=NEW.tenant_id AND i.code=candidate);
      END LOOP;
      NEW.code:=candidate;
      NEW.series_id:=series_row.id;
      UPDATE public.inventory_item_series SET next_number=sequence_value WHERE id=series_row.id;$q$;
  _new text := $q$      candidate:=public.inventory_series_allocate(series_row.id,NEW.category_id);
      NEW.code:=candidate;
      NEW.series_id:=series_row.id;$q$;
BEGIN
  IF position(_old IN _def) = 0 THEN RAISE EXCEPTION 'V374 : inventory_catalog_item_guard ne correspond pas à la définition attendue'; END IF;
  EXECUTE replace(_def, _old, _new);
END $migration$;

-- Le format se saisit depuis le catalogue (droit inventory.settings) ; vide = comportement V167.
DO $migration$
DECLARE _def text := pg_get_functiondef('public.inventory_catalog_save(text,jsonb,uuid)'::regprocedure);
  _a text := $q$fields:=fields||ARRAY['prefix','width','next_number','is_default'];$q$;
  _b text := $q$'external_id','sales_price_currency','selling_price','max_stock'$q$;
BEGIN
  IF position(_a IN _def) = 0 OR position(_b IN _def) = 0 THEN
    RAISE EXCEPTION 'V374 : inventory_catalog_save ne correspond pas à la définition attendue';
  END IF;
  _def := replace(_def, _a, $q$fields:=fields||ARRAY['prefix','width','next_number','is_default','format'];$q$);
  _def := replace(_def, _b, $q$'external_id','sales_price_currency','selling_price','max_stock','format'$q$);
  EXECUTE _def;
END $migration$;
