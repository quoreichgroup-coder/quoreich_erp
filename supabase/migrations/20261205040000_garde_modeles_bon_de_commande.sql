-- V189 — rétablit la garde de module sur install_purchase_order_templates (revue de la PR #23).
-- V187 avait fait CREATE OR REPLACE sur public.install_purchase_order_templates : cela remplaçait l'enveloppe
-- company_module_guard posée par V161 / V163 par le corps brut, et qerp_module_internal gardait le corps de V143.
-- Comme V164–V166 : le corps de V187 va dans qerp_module_internal, l'enveloppe publique vérifie le module (Admin).
-- Corrige aussi V188 : le déclencheur default_po_supply_type tournait sous l'utilisateur et appelait po_supply_type,
-- retirée aux utilisateurs : toute création de commande depuis l'écran était refusée (42501).

CREATE OR REPLACE FUNCTION qerp_module_internal.install_purchase_order_templates() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 _tenant uuid := public.document_actor_tenant(auth.uid(),'reports.templates');
 _preset text; _id uuid; _name text; _saved jsonb; _layout jsonb; _html text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('qerp:po-defaults:'||_tenant::text,0));
 FOREACH _preset IN ARRAY ARRAY['standard','reference-PO0004821'] LOOP
   SELECT t.id, t.name, v.layout, v.content_html INTO _id, _name, _layout, _html
     FROM public.document_templates t LEFT JOIN public.document_template_versions v
       ON v.id = t.current_version_id AND v.template_id = t.id AND v.tenant_id = t.tenant_id
     WHERE t.tenant_id=_tenant AND t.doc_type='purchase_order' AND t.preset_key=_preset;
   IF NOT FOUND THEN
     _layout := jsonb_build_object('doc_type','purchase_order','preset',_preset,'title','BON DE COMMANDE','intro','',
       'footer','Merci de rappeler le numéro du bon de commande sur toute correspondance.',
       'accent_color','#17324d','font_size',CASE WHEN _preset='standard' THEN 9 ELSE 8 END);
     _saved := public.save_document_template(NULL,CASE WHEN _preset='standard' THEN 'PO standard' ELSE 'PO paysage - PO0004821' END,_layout,'Installation des deux modeles PO demandes');
     _id := (_saved->'template'->>'id')::uuid;
     UPDATE public.document_templates t SET preset_key=_preset WHERE t.id=_id AND t.tenant_id=_tenant;
     PERFORM public.publish_document_template((_saved->'version'->>'id')::uuid,'Publication initiale du modele PO');
   ELSIF _layout IS NOT NULL AND strpos(coalesce(_html,''),'data-po-gabarit="2"') = 0 THEN
     -- Modèle fourni dont la version courante précède V187 : même présentation, nouveau gabarit.
     IF _layout->>'footer' = 'Merci de rappeler le numero du bon de commande sur toute correspondance.' THEN
       _layout := _layout || jsonb_build_object('footer','Merci de rappeler le numéro du bon de commande sur toute correspondance.');
     END IF;
     _saved := public.save_document_template(_id,_name,_layout,'Mise à jour du gabarit : champs vides masqués (V187)');
     PERFORM public.publish_document_template((_saved->'version'->>'id')::uuid,'Publication du gabarit mis à jour (V187)');
   END IF;
 END LOOP;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object('versions',
   (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.version_no DESC),'[]'::jsonb) FROM public.document_template_versions v WHERE v.template_id=t.id AND v.tenant_id=_tenant))
   ORDER BY CASE WHEN t.preset_key='standard' THEN 0 ELSE 1 END),'[]'::jsonb)
   FROM public.document_templates t WHERE t.tenant_id=_tenant AND t.doc_type='purchase_order' AND t.preset_key IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.install_purchase_order_templates() FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.install_purchase_order_templates() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Admin'); RETURN qerp_module_internal.install_purchase_order_templates(); END;
$$;
REVOKE ALL ON FUNCTION public.install_purchase_order_templates() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.install_purchase_order_templates() TO authenticated;

ALTER FUNCTION public.default_po_supply_type() SECURITY DEFINER;
ALTER FUNCTION public.default_po_supply_type() SET search_path = public;
REVOKE ALL ON FUNCTION public.default_po_supply_type() FROM PUBLIC, anon, authenticated, service_role;
