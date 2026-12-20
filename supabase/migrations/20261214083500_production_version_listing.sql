-- Repair the cursor expression in the already deployed version contract.
-- Regenerating only this expression preserves the public function's identity and grants.
DO $migration$
DECLARE
 definition text := pg_get_functiondef('public.production_version(text,jsonb)'::regprocedure);
 broken text := $expr$_data->'after'-ARRAY['code','id']$expr$;
 corrected text := $expr$(_data->'after')-ARRAY['code','id']$expr$;
BEGIN
 IF strpos(definition,broken)=0 THEN RAISE EXCEPTION 'Expected V286 version cursor not found'; END IF;
 EXECUTE replace(definition,broken,corrected);
END $migration$;
