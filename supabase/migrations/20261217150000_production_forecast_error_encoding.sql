-- Normalize user-facing French errors from earlier forecast wrappers and any legacy database text.
ALTER FUNCTION public.production_forecast(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_forecast(text,jsonb) RENAME TO pp_forecast_before_error_encoding;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_forecast_before_error_encoding(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.production_forecast(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE state text; message text; corrected text;
BEGIN
 BEGIN
  RETURN qerp_module_internal.pp_forecast_before_error_encoding(_action,_data);
 EXCEPTION WHEN OTHERS THEN
  GET STACKED DIAGNOSTICS state=RETURNED_SQLSTATE,message=MESSAGE_TEXT;
  IF state='42501' AND message='Soci'||chr(195)||chr(169)||'t'||chr(195)||chr(169)||' inaccessible' THEN
   corrected:='Soci'||chr(233)||'t'||chr(233)||' inaccessible';
  ELSIF state='22023' AND message='Param'||chr(195)||chr(168)||'tre inconnu' THEN
   corrected:='Param'||chr(232)||'tre inconnu';
  ELSIF state='42501' AND message='Gestion Production et acc'||chr(195)||chr(168)||'s Ventes requis' THEN
   corrected:='Gestion Production et acc'||chr(232)||'s Ventes requis';
  ELSIF state='55000' AND message='Cette ligne de commande est d'||chr(195)||chr(169)||'j'||chr(195)||chr(160)||' affect'||chr(195)||chr(169)||'e '||chr(195)||chr(160)||' un autre besoin de cette pr'||chr(195)||chr(169)||'vision.' THEN
   corrected:='Cette ligne de commande est d'||chr(233)||'j'||chr(224)||' affect'||chr(233)||'e '||chr(224)||' un autre besoin de cette pr'||chr(233)||'vision.';
  END IF;
  IF corrected IS NOT NULL THEN RAISE EXCEPTION USING MESSAGE=corrected, ERRCODE=state; END IF;
  RAISE;
 END;
END $fn$;
REVOKE ALL ON FUNCTION public.production_forecast(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_forecast(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
