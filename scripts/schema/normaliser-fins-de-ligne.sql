-- À jouer UNE FOIS sur Supabase avant V634, avec le rôle propriétaire (postgres) :
--   psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction -f scripts/schema/normaliser-fins-de-ligne.sql
--
-- Des migrations jouées depuis Windows ont laissé un retour chariot (CR) en fin de ligne dans le corps de quelques fonctions.
-- qerp_module_internal.patch_function cherche un texte exact, écrit en LF : V634 y échouait (asset_depreciation_amount).
-- Seuls les CR sont retirés. Tout est annulé si un corps, un propriétaire ou un droit change autrement. Rejouable sans effet.
CREATE TEMP TABLE fonctions_cr ON COMMIT DROP AS
SELECT p.oid, p.proowner, p.proacl::text AS acl, md5(replace(p.prosrc, chr(13), '')) AS corps
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
 WHERE n.nspname IN ('public', 'qerp_module_internal') AND p.prokind = 'f' AND strpos(p.prosrc, chr(13)) > 0;

DO $$
DECLARE _oid oid; _ecarts int; _total int;
BEGIN
  FOR _oid IN SELECT oid FROM fonctions_cr LOOP
    EXECUTE replace(pg_get_functiondef(_oid), chr(13), '');
  END LOOP;
  SELECT count(*), count(*) FILTER (WHERE md5(p.prosrc) <> f.corps OR p.proowner <> f.proowner OR p.proacl::text IS DISTINCT FROM f.acl)
    INTO _total, _ecarts FROM fonctions_cr f JOIN pg_proc p USING (oid);
  IF _ecarts > 0 THEN RAISE EXCEPTION '% fonction(s) modifiée(s) au-delà des fins de ligne : rien n''est appliqué', _ecarts; END IF;
  RAISE NOTICE '% fonction(s) normalisée(s)', _total;
END $$;
