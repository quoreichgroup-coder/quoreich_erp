-- V624 : CRM, lot 2 « Paramètres » (2/2) : chaque affaire porte un numéro du registre commun (V340), réglable dans
-- Paramètres → Numérotation des pièces. Le numéro est attribué par la base à la création et ne change plus.

INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order) VALUES
  ('crm_opportunity','CRM','Affaire commerciale','AFF-','AFF-YYYY-#####','yearly',19);

ALTER TABLE public.crm_opportunities ADD COLUMN opportunity_number text;
COMMENT ON COLUMN public.crm_opportunities.opportunity_number IS 'Numéro attribué par le registre, immuable (V624)';
GRANT SELECT (opportunity_number) ON public.crm_opportunities TO authenticated;

-- Affaires existantes : numérotées dans l'ordre de création, sans toucher à leur date de modification ni à leur journal.
ALTER TABLE public.crm_opportunities DISABLE TRIGGER USER;
DO $do$
DECLARE _o record;
BEGIN
  FOR _o IN SELECT o.id, o.tenant_id, o.created_at::date AS day FROM public.crm_opportunities o ORDER BY o.tenant_id, o.created_at, o.id LOOP
    UPDATE public.crm_opportunities SET opportunity_number = public.next_document_number(_o.tenant_id, 'crm_opportunity', _o.day) WHERE id = _o.id;
  END LOOP;
END $do$;
ALTER TABLE public.crm_opportunities ENABLE TRIGGER USER;
ALTER TABLE public.crm_opportunities ALTER COLUMN opportunity_number SET NOT NULL;
CREATE UNIQUE INDEX crm_opportunities_tenant_number ON public.crm_opportunities (tenant_id, opportunity_number);

-- SECURITY DEFINER : next_document_number est fermée aux utilisateurs. Un numéro envoyé par le client est ignoré.
CREATE FUNCTION qerp_module_internal.assign_crm_opportunity_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.opportunity_number := public.next_document_number(NEW.tenant_id, 'crm_opportunity', CURRENT_DATE);
  ELSIF NEW.opportunity_number IS DISTINCT FROM OLD.opportunity_number THEN
    RAISE EXCEPTION 'Le numéro % est attribué par la base et ne se modifie pas', OLD.opportunity_number USING ERRCODE = 'QG058';
  END IF;
  RETURN NEW;
END $fn$;
-- Après guard_crm_opportunity (ordre alphabétique) : une saisie refusée ne prend pas de numéro.
CREATE TRIGGER trg_crm_opportunity_number BEFORE INSERT OR UPDATE OF opportunity_number ON public.crm_opportunities
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.assign_crm_opportunity_number();
REVOKE ALL ON FUNCTION qerp_module_internal.assign_crm_opportunity_number() FROM PUBLIC, anon, authenticated;
