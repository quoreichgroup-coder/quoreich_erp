-- Sales document reads use the same active-company module access as the Sales workspace.
-- Existing tenant, parent-line and module policies still apply independently.
DO $migration$
DECLARE source_name text;
BEGIN
  FOREACH source_name IN ARRAY ARRAY[
    'quotations','quote_lines','sales_orders','so_lines','delivery_notes','dn_lines',
    'customer_returns','customer_return_lines','sales_role_audit','sales_settings','sales_numbering_series'
  ] LOOP
    EXECUTE format('CREATE POLICY sales_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated
      USING ((SELECT public.can_access_alert_module(''Sales'')))', source_name);
  END LOOP;
END $migration$;

-- These two invoker views also read AR / tenant rows independently of any Sales document.
CREATE OR REPLACE VIEW public.sales_pipeline_view WITH (security_invoker=true) AS
  SELECT q.tenant_id, 'quote'::text AS stage, count(*) AS docs, coalesce(sum(q.total),0) AS amount
    FROM public.quotations q WHERE q.status NOT IN ('converted','rejected','expired') GROUP BY q.tenant_id
  UNION ALL
  SELECT s.tenant_id, 'sales_order', count(*), coalesce(sum(s.total),0)
    FROM public.sales_orders s WHERE s.status IN ('draft','confirmed','partially_delivered') GROUP BY s.tenant_id
  UNION ALL
  SELECT d.tenant_id, 'delivered', count(*), 0::numeric
    FROM public.delivery_notes d WHERE d.status='completed' GROUP BY d.tenant_id
  UNION ALL
  SELECT i.tenant_id, 'invoiced', count(*), coalesce(sum(i.total),0)
    FROM public.ar_invoices i WHERE i.so_id IS NOT NULL
      AND i.tenant_id=(SELECT public.get_user_tenant_id(auth.uid()))
      AND (SELECT public.can_access_alert_module('Sales')) GROUP BY i.tenant_id;

CREATE OR REPLACE VIEW public.sales_kpis_view WITH (security_invoker=true) AS
  SELECT t.id AS tenant_id,
    (SELECT coalesce(sum(a.total),0) FROM public.ar_invoices a
      WHERE a.tenant_id=t.id AND a.invoice_date>=date_trunc('month',current_date)) AS revenue_mtd,
    (SELECT coalesce(sum(s.total),0) FROM public.sales_orders s
      WHERE s.tenant_id=t.id AND s.status IN ('confirmed','partially_delivered')) AS backlog,
    (SELECT count(*) FROM public.quotations q WHERE q.tenant_id=t.id AND q.status='sent') AS open_quotes,
    (SELECT count(*) FROM public.sales_orders s WHERE s.tenant_id=t.id AND s.status='confirmed') AS open_sos
    FROM public.tenants t WHERE t.id=(SELECT public.get_user_tenant_id(auth.uid()))
      AND (SELECT public.can_access_alert_module('Sales'));

-- Historical pointers were writable by CRM editors. Preserve them for review without
-- treating a pointer, an editable conversion activity, or matching timestamps as proof.
ALTER TABLE public.crm_opportunities ADD COLUMN conversion_link_verified boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT crm_verified_link_has_quote CHECK (NOT conversion_link_verified OR converted_quotation_id IS NOT NULL);

CREATE FUNCTION qerp_module_internal.guard_crm_conversion_link() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE changed boolean;
BEGIN
  changed:=CASE WHEN TG_OP='INSERT' THEN NEW.converted_quotation_id IS NOT NULL
           ELSE NEW.converted_quotation_id IS DISTINCT FROM OLD.converted_quotation_id END;
  IF row_security_active(TG_RELID) THEN
    IF changed OR NEW.conversion_link_verified IS DISTINCT FROM
        (CASE WHEN TG_OP='INSERT' THEN false ELSE OLD.conversion_link_verified END) THEN
      RAISE EXCEPTION 'Le lien de conversion est géré par la conversion du devis' USING ERRCODE='42501';
    END IF;
  ELSIF changed THEN
    NEW.conversion_link_verified:=false;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_crm_conversion_link BEFORE INSERT OR UPDATE ON public.crm_opportunities
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_crm_conversion_link();

-- Keep the V40 business logic and source rows. Attest only the quote freshly created by this
-- call, under the same opportunity lock. The legacy idempotent return cannot attest a pointer.
CREATE OR REPLACE FUNCTION public.convert_opportunity_to_quote(_opp_id uuid,_customer_id uuid DEFAULT NULL,
  _valid_until date DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tenant uuid:=public.get_user_tenant_id(auth.uid()); previous uuid; verified boolean; result uuid;
BEGIN
  IF public.has_permission(auth.uid(),'crm.convert') IS NOT TRUE THEN
    RAISE EXCEPTION 'insufficient_role' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('CRM');
  PERFORM public.require_company_module('Sales');
  SELECT o.converted_quotation_id,o.conversion_link_verified INTO previous,verified
    FROM public.crm_opportunities o WHERE o.id=_opp_id AND o.tenant_id=tenant FOR UPDATE;
  IF previous IS NOT NULL AND NOT verified THEN
    RAISE EXCEPTION 'Le lien historique de cette opportunité doit être vérifié' USING ERRCODE='22023';
  END IF;
  result:=qerp_module_internal.convert_opportunity_to_quote(_opp_id,_customer_id,_valid_until);
  IF previous IS NULL THEN
    UPDATE public.crm_opportunities o SET conversion_link_verified=true
      WHERE o.id=_opp_id AND o.tenant_id=tenant AND o.converted_quotation_id=result;
  END IF;
  RETURN result;
END $$;

-- Resolve only the exact pre-upgrade pair reviewed by the administrator. Discarding a bad
-- link preserves both business documents and allows normal opportunity conversion again.
CREATE FUNCTION public.review_crm_conversion_link(_opportunity_id uuid,_expected_quote_id uuid,_confirm boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE tenant uuid:=public.get_user_tenant_id(auth.uid()); candidate uuid; verified boolean;
BEGIN
  IF auth.uid() IS NULL OR tenant IS NULL OR NOT public.is_tenant_admin() THEN
    RAISE EXCEPTION 'Administrateur de la société requis' USING ERRCODE='42501';
  END IF;
  PERFORM public.require_company_module('CRM');
  PERFORM public.require_company_module('Sales');
  SELECT o.converted_quotation_id,o.conversion_link_verified INTO candidate,verified
    FROM public.crm_opportunities o WHERE o.tenant_id=tenant AND o.id=_opportunity_id FOR UPDATE;
  IF candidate IS NULL OR candidate IS DISTINCT FROM _expected_quote_id OR verified OR _confirm IS NULL THEN
    RAISE EXCEPTION 'Aucun lien historique correspondant à vérifier' USING ERRCODE='22023';
  END IF;
  IF _confirm AND NOT EXISTS (SELECT FROM public.quotations q WHERE q.tenant_id=tenant AND q.id=candidate) THEN
    RAISE EXCEPTION 'Le devis doit appartenir à la société active' USING ERRCODE='22023';
  END IF;
  UPDATE public.crm_opportunities o SET converted_quotation_id=CASE WHEN _confirm THEN candidate END,
    conversion_link_verified=_confirm WHERE o.tenant_id=tenant AND o.id=_opportunity_id;
END $$;
COMMENT ON FUNCTION public.review_crm_conversion_link(uuid,uuid,boolean) IS
  'Après vérification indépendante du couple opportunité/devis par un administrateur, true confirme le lien, false le retire sans modifier le devis.';

CREATE FUNCTION public.crm_opportunity_quote(_opportunity_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object(
    'quote', jsonb_build_object('id',q.id,'quote_number',q.quote_number,'customer_id',q.customer_id,
      'quote_date',q.quote_date,'valid_until',q.valid_until,'status',q.status,
      'total',CASE WHEN rights.sensitive THEN q.total END),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.id,'description',l.description,
      'quantity',l.quantity,'unit_price',CASE WHEN rights.sensitive THEN l.unit_price END,
      'total',CASE WHEN rights.sensitive THEN l.total END) ORDER BY l.created_at,l.id)
      FROM public.quote_lines l WHERE l.quotation_id=q.id),'[]'::jsonb),
    'salesOrder',(SELECT jsonb_build_object('id',s.id,'so_number',s.so_number,'status',s.status)
      FROM public.sales_orders s WHERE s.tenant_id=q.tenant_id AND s.quotation_id=q.id
      ORDER BY s.created_at,s.id LIMIT 1))
  FROM public.crm_opportunities o
  JOIN public.quotations q ON q.id=o.converted_quotation_id AND q.tenant_id=o.tenant_id
  CROSS JOIN (SELECT public.has_crm_perm(auth.uid(),'view_sensitive') AS sensitive) rights
  WHERE o.id=_opportunity_id AND o.conversion_link_verified AND o.tenant_id=public.get_user_tenant_id(auth.uid())
    AND public.company_module_active('Sales') AND public.company_module_active('CRM')
    AND public.has_crm_perm(auth.uid(),'view')
$$;

CREATE FUNCTION public.crm_converted_quotations() RETURNS TABLE(quotation_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT DISTINCT q.id FROM public.crm_opportunities o
  JOIN public.quotations q ON q.id=o.converted_quotation_id AND q.tenant_id=o.tenant_id
  JOIN public.sales_orders s ON s.quotation_id=q.id AND s.tenant_id=q.tenant_id
  WHERE o.conversion_link_verified AND o.tenant_id=public.get_user_tenant_id(auth.uid())
    AND public.company_module_active('Sales') AND public.company_module_active('CRM')
    AND public.has_crm_perm(auth.uid(),'view')
$$;

CREATE FUNCTION public.ar_advance_order_options(_customer_id uuid) RETURNS TABLE(id uuid,so_number text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT s.id,s.so_number FROM public.sales_orders s
  JOIN public.customers c ON c.id=s.customer_id AND c.tenant_id=s.tenant_id
  WHERE s.customer_id=_customer_id AND s.tenant_id=public.get_user_tenant_id(auth.uid())
    AND s.status NOT IN ('cancelled','draft') AND public.company_module_active('Sales')
    AND public.company_module_active('AR') AND public.has_permission(auth.uid(),'ar.receipt')
  ORDER BY s.created_at DESC,s.id
$$;

REVOKE ALL ON FUNCTION public.crm_opportunity_quote(uuid),public.crm_converted_quotations(),
  public.ar_advance_order_options(uuid),public.review_crm_conversion_link(uuid,uuid,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.crm_opportunity_quote(uuid),public.crm_converted_quotations(),
  public.ar_advance_order_options(uuid),public.review_crm_conversion_link(uuid,uuid,boolean) TO authenticated;
