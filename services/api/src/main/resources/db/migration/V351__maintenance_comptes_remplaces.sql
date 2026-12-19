-- V351 : Maintenance, audit 47 (EAM-2). Les comptes de main-d'œuvre et de pièces du paramétrage de la maintenance sont
-- des identifiants de comptes, hors des rôles de comptabilisation : remplacer un compte (replace_gl_account) ou migrer
-- le plan (apply_chart_migration) ne les redirigeait pas, et la comptabilisation suivante était refusée (compte
-- inactif). Les deux chemins posent gl_accounts.replaced_by sur l'ancien compte : un déclencheur reporte alors le
-- remplacement dans eam_settings, comme ils le font pour tenant_posting_accounts, et le trace dans le journal.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_follow_replaced_account()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE _s public.eam_settings%ROWTYPE; _fields text[];
BEGIN
  SELECT * INTO _s FROM public.eam_settings WHERE tenant_id=NEW.tenant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  _fields := array_remove(ARRAY[
    CASE WHEN _s.labour_expense_account_id=NEW.id THEN 'labour_expense_account_id' END,
    CASE WHEN _s.labour_absorption_account_id=NEW.id THEN 'labour_absorption_account_id' END,
    CASE WHEN _s.parts_consumption_account_id=NEW.id THEN 'parts_consumption_account_id' END], NULL);
  IF cardinality(_fields)=0 THEN RETURN NULL; END IF;
  UPDATE public.eam_settings SET
    labour_expense_account_id=CASE WHEN labour_expense_account_id=NEW.id THEN NEW.replaced_by ELSE labour_expense_account_id END,
    labour_absorption_account_id=CASE WHEN labour_absorption_account_id=NEW.id THEN NEW.replaced_by ELSE labour_absorption_account_id END,
    parts_consumption_account_id=CASE WHEN parts_consumption_account_id=NEW.id THEN NEW.replaced_by ELSE parts_consumption_account_id END,
    version=version+1
  WHERE tenant_id=NEW.tenant_id;
  PERFORM qerp_module_internal.eam_log(NEW.tenant_id,'settings',NEW.tenant_id,'account_replaced',
    jsonb_build_object('fields',to_jsonb(_fields),'old_account_id',NEW.id,'new_account_id',NEW.replaced_by));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.eam_follow_replaced_account() FROM PUBLIC,anon,authenticated,service_role;

CREATE TRIGGER trg_eam_follow_replaced_account
  AFTER UPDATE OF replaced_by ON public.gl_accounts
  FOR EACH ROW WHEN (NEW.replaced_by IS NOT NULL AND OLD.replaced_by IS DISTINCT FROM NEW.replaced_by)
  EXECUTE FUNCTION qerp_module_internal.eam_follow_replaced_account();
