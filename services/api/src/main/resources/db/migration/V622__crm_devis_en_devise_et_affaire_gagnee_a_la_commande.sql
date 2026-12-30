-- V622 : CRM, lot 1 « Chaîne fiable » (3/3) : devis dans la devise de l'affaire, avec ses lignes ; affaire gagnée à la commande.
--
-- 1. Le devis se crée depuis toute affaire ouverte (plus seulement « Gagné »), dans la devise de l'affaire, avec articles, remises et TVA.
-- 2. Le montant de l'affaire suit ensuite celui du devis.
-- 3. La commande issue du devis, une fois confirmée, passe l'affaire à « Gagné » (réglable).

DROP FUNCTION public.convert_opportunity_to_quote(uuid, uuid, date);
DROP FUNCTION qerp_module_internal.convert_opportunity_to_quote(uuid, uuid, date);

CREATE FUNCTION qerp_module_internal.convert_opportunity_to_quote(_opp_id uuid, _customer_id uuid, _valid_until date, _lines jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $fn$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _opp public.crm_opportunities%ROWTYPE;
  _customer uuid; _until date; _quote_id uuid; _quote_number text;
BEGIN
  SELECT * INTO _opp FROM public.crm_opportunities WHERE id = _opp_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'opportunity_not_found'; END IF;
  IF _opp.converted_quotation_id IS NOT NULL THEN RETURN _opp.converted_quotation_id; END IF;
  IF _opp.stage = 'lost' OR _opp.status = 'archived' THEN RAISE EXCEPTION 'opportunity_closed'; END IF;
  _customer := COALESCE(_customer_id, _opp.customer_id);
  IF _customer IS NULL THEN RAISE EXCEPTION 'customer_required'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = _customer AND tenant_id = _tenant) THEN
    RAISE EXCEPTION 'customer_invalid_tenant';
  END IF;
  _until := COALESCE(_valid_until, CURRENT_DATE + COALESCE((SELECT s.quote_validity_days FROM public.crm_settings s WHERE s.tenant_id = _tenant), 30));
  IF _until < CURRENT_DATE THEN RAISE EXCEPTION 'valid_until_in_past'; END IF;
  IF _lines IS NOT NULL THEN PERFORM public.sales_check_lines(_tenant, _lines, 'du devis'); END IF;

  -- La devise est toujours donnée : sans elle, le devis prendrait celle du client et 10 000 USD deviendraient 10 000 XOF.
  INSERT INTO public.quotations (tenant_id, quote_number, customer_id, quote_date, valid_until, total, status, created_by, currency)
  VALUES (_tenant, '', _customer, CURRENT_DATE, _until, 0, 'draft', auth.uid(), _opp.currency)
  RETURNING id, quote_number INTO _quote_id, _quote_number;
  INSERT INTO public.quote_lines (quotation_id, item_id, description, quantity, unit_price, discount_pct, tax_code_id,
      price_amount, price_unit, price_currency, price_source, supplier_item_id)
  SELECT _quote_id, NULLIF(l->>'item_id', '')::uuid, btrim(l->>'description'), (l->>'quantity')::numeric,
         (l->>'unit_price')::numeric, COALESCE(NULLIF(l->>'discount_pct', '')::numeric, 0), NULLIF(l->>'tax_code_id', '')::uuid,
         trim_scale((l->>'unit_price')::numeric)::text, l->>'price_unit', l->>'price_currency', l->>'price_source', NULLIF(l->>'supplier_item_id', '')::uuid
    FROM jsonb_array_elements(COALESCE(_lines, jsonb_build_array(jsonb_build_object('description', _opp.name, 'quantity', 1, 'unit_price', _opp.amount))))
         WITH ORDINALITY AS t(l, n) ORDER BY n;

  UPDATE public.crm_opportunities o
     SET converted_quotation_id = _quote_id, customer_id = _customer, amount = COALESCE(q.fx_total, q.total)
    FROM public.quotations q WHERE q.id = _quote_id AND o.id = _opp_id;
  -- Sans montant : les activités se lisent sans le droit « données sensibles ».
  INSERT INTO public.crm_activities (tenant_id, opportunity_id, contact_id, type, subject, notes, created_by, completed_at)
  VALUES (_tenant, _opp_id, _opp.contact_id, 'conversion', 'Converti en devis ' || _quote_number, 'Quotation ' || _quote_id::text, auth.uid(), now());
  RETURN _quote_id;
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.convert_opportunity_to_quote(uuid, uuid, date, jsonb) FROM PUBLIC, anon, authenticated;
UPDATE public.crm_activities SET notes = regexp_replace(notes, ' · Montant .*$', '') WHERE type = 'conversion' AND notes LIKE '% · Montant %';

CREATE FUNCTION public.convert_opportunity_to_quote(_opp_id uuid, _customer_id uuid DEFAULT NULL, _valid_until date DEFAULT NULL, _lines jsonb DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard : contrôle du module dans le corps */
DECLARE tenant uuid := public.get_user_tenant_id(auth.uid()); previous uuid; verified boolean; result uuid;
BEGIN
  IF public.has_permission(auth.uid(), 'crm.convert') IS NOT TRUE THEN RAISE EXCEPTION 'insufficient_role' USING ERRCODE = '42501'; END IF;
  PERFORM public.require_company_module('CRM');
  PERFORM public.require_company_module('Sales');
  SELECT o.converted_quotation_id, o.conversion_link_verified INTO previous, verified
    FROM public.crm_opportunities o WHERE o.id = _opp_id AND o.tenant_id = tenant FOR UPDATE;
  IF previous IS NOT NULL AND NOT verified THEN
    RAISE EXCEPTION 'Le lien historique de cette opportunité doit être vérifié' USING ERRCODE = '22023';
  END IF;
  result := qerp_module_internal.convert_opportunity_to_quote(_opp_id, _customer_id, _valid_until, _lines);
  IF previous IS NULL THEN
    UPDATE public.crm_opportunities o SET conversion_link_verified = true
     WHERE o.id = _opp_id AND o.tenant_id = tenant AND o.converted_quotation_id = result;
  END IF;
  RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.convert_opportunity_to_quote(uuid, uuid, date, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.convert_opportunity_to_quote(uuid, uuid, date, jsonb) TO authenticated;

-- Le devis, lu depuis l'affaire : dans sa devise ; montants pour le responsable de l'affaire ou le droit « données sensibles ».
CREATE OR REPLACE FUNCTION public.crm_opportunity_quote(_opportunity_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$ /* company_module_guard : contrôle du module dans le corps */
  SELECT jsonb_build_object(
    'quote', jsonb_build_object('id',q.id,'quote_number',q.quote_number,'customer_id',q.customer_id,
      'quote_date',q.quote_date,'valid_until',q.valid_until,'status',q.status,
      'currency',coalesce(q.currency,(SELECT t.currency FROM public.tenants t WHERE t.id=q.tenant_id)),
      'total',CASE WHEN rights.sensitive THEN coalesce(q.fx_total,q.total) END,
      'tax_amount',CASE WHEN rights.sensitive THEN coalesce(q.fx_tax_amount,q.tax_amount) END),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'description',l.description,
      'quantity',l.quantity,'discount_pct',l.discount_pct,'unit_price',CASE WHEN rights.sensitive THEN coalesce(l.fx_unit_price,l.unit_price) END,
      'total',CASE WHEN rights.sensitive THEN coalesce(l.fx_total,l.total) END) ORDER BY l.created_at,l.id)
      FROM public.quote_lines l WHERE l.quotation_id=q.id),'[]'::jsonb),
    'salesOrder',(SELECT jsonb_build_object('id',s.id,'so_number',s.so_number,'status',s.status)
      FROM public.sales_orders s WHERE s.tenant_id=q.tenant_id AND s.quotation_id=q.id
      ORDER BY s.created_at,s.id LIMIT 1))
  FROM public.crm_opportunities o
  JOIN public.quotations q ON q.id=o.converted_quotation_id AND q.tenant_id=o.tenant_id
  CROSS JOIN LATERAL (SELECT public.has_crm_perm(auth.uid(),'view_sensitive') OR coalesce(coalesce(o.owner_id,o.created_by)=auth.uid(),false) AS sensitive) rights
  WHERE o.id=_opportunity_id AND o.conversion_link_verified AND o.tenant_id=public.get_user_tenant_id(auth.uid())
    AND public.company_module_active('Sales') AND public.company_module_active('CRM')
    AND public.has_crm_perm(auth.uid(),'view')
    AND (rights.sensitive OR coalesce((SELECT s.colleagues_visible FROM public.crm_settings s WHERE s.tenant_id=o.tenant_id),true))
$fn$;

CREATE FUNCTION qerp_module_internal.crm_follow_quotation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  UPDATE public.crm_opportunities o
     SET amount = coalesce(NEW.fx_total, NEW.total, 0), currency = coalesce(NEW.currency, (SELECT t.currency FROM public.tenants t WHERE t.id = NEW.tenant_id)),
         customer_id = NEW.customer_id
   WHERE o.converted_quotation_id = NEW.id AND o.tenant_id = NEW.tenant_id AND o.conversion_link_verified;
  RETURN NULL;
END $fn$;
CREATE TRIGGER trg_crm_follow_quotation AFTER UPDATE OF total, fx_total, currency, customer_id ON public.quotations
  FOR EACH ROW WHEN ((OLD.total, OLD.fx_total, OLD.currency, OLD.customer_id) IS DISTINCT FROM (NEW.total, NEW.fx_total, NEW.currency, NEW.customer_id))
  EXECUTE FUNCTION qerp_module_internal.crm_follow_quotation();

CREATE FUNCTION qerp_module_internal.crm_win_on_order() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  IF NOT coalesce((SELECT s.win_on_order FROM public.crm_settings s WHERE s.tenant_id = NEW.tenant_id), true) THEN RETURN NULL; END IF;
  PERFORM set_config('qerp.crm_reason', 'Commande ' || NEW.so_number || ' confirmée', true);
  UPDATE public.crm_opportunities o SET stage = 'won'
   WHERE o.converted_quotation_id = NEW.quotation_id AND o.tenant_id = NEW.tenant_id AND o.conversion_link_verified AND o.stage <> 'won';
  PERFORM set_config('qerp.crm_reason', '', true);
  RETURN NULL;
END $fn$;
CREATE TRIGGER trg_crm_win_on_order AFTER INSERT OR UPDATE OF status ON public.sales_orders
  FOR EACH ROW WHEN (NEW.status = 'confirmed' AND NEW.quotation_id IS NOT NULL) EXECUTE FUNCTION qerp_module_internal.crm_win_on_order();
REVOKE ALL ON FUNCTION qerp_module_internal.crm_follow_quotation(), qerp_module_internal.crm_win_on_order() FROM PUBLIC, anon, authenticated;
