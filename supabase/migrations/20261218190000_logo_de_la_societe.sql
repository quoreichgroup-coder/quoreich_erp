-- V331 : logo de la société, imprimé en tête de toutes les pièces (décision D-02 du gel RH : logo employeur sur le
-- bulletin ; le moteur d'impression est commun, toutes les pièces en profitent).
-- Le logo est une image PNG ou JPEG gardée dans tenants.logo sous forme d'URL « data: » (base64), plafonnée à
-- 400 000 caractères (environ 290 Ko d'image) : pas de compartiment de fichiers à créer, même comportement dans le
-- nuage et sur site, et l'image arrive avec l'identité déjà lue pour l'impression.
-- set_company_identity garde son contrôle (administrateur de la société) ; la clé « logo » est facultative :
-- absente, le logo ne change pas (les écrans existants et l'assistant de création n'envoient pas la clé) ;
-- présente et vide, le logo est retiré.

ALTER TABLE public.tenants ADD COLUMN logo text;
ALTER TABLE public.tenants ADD CONSTRAINT tenants_logo_format CHECK (
  logo IS NULL OR (length(logo) <= 400000 AND logo ~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$'));

CREATE OR REPLACE FUNCTION public.set_company_identity(_identity jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _v text;
  _logo text;
BEGIN
  IF _tenant IS NULL OR NOT public.is_tenant_admin() THEN
    RAISE EXCEPTION 'Droit insuffisant : seul l''administrateur de la société modifie son identité légale' USING ERRCODE = '42501';
  END IF;
  _v := NULLIF(btrim(_identity->>'email'), '');
  IF _v IS NOT NULL AND _v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
    RAISE EXCEPTION 'Adresse électronique invalide' USING ERRCODE = '22023';
  END IF;
  _logo := NULLIF(btrim(_identity->>'logo'), '');
  IF _identity ? 'logo' AND _logo IS NOT NULL
     AND (length(_logo) > 400000 OR _logo !~ '^data:image/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$') THEN
    RAISE EXCEPTION 'Logo refusé : image PNG ou JPEG de 290 Ko au plus' USING ERRCODE = '22023';
  END IF;
  UPDATE public.tenants SET
    legal_name   = NULLIF(btrim(_identity->>'legal_name'), ''),
    address      = NULLIF(btrim(_identity->>'address'), ''),
    phone        = NULLIF(btrim(_identity->>'phone'), ''),
    email        = _v,
    rccm         = NULLIF(btrim(_identity->>'rccm'), ''),
    tax_id       = NULLIF(btrim(_identity->>'tax_id'), ''),
    tax_regime   = NULLIF(btrim(_identity->>'tax_regime'), ''),
    tax_office   = NULLIF(btrim(_identity->>'tax_office'), ''),
    bank_details = NULLIF(btrim(_identity->>'bank_details'), ''),
    logo         = CASE WHEN _identity ? 'logo' THEN _logo ELSE logo END,
    updated_at   = now()
  WHERE id = _tenant;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_company_identity(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_company_identity(jsonb) TO authenticated;
