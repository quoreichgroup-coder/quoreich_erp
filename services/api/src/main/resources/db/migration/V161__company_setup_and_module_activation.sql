-- V161: resumable setup for new companies and tenant-scoped, confirmed module activation.
-- The constant below mirrors module-catalog.json; CompanySetupIT compares codes/dependencies/aliases.
CREATE FUNCTION public.company_module_catalog() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
 SELECT jsonb_object_agg(x->>'code', x) FROM jsonb_array_elements($catalog$[
  { "code": "GL", "label": "Grand livre", "description": "Comptabilité générale, plans de comptes et écritures comptables.", "icon": "BookOpen", "dependencies": [], "aliases": ["General Ledger", "GeneralLedger", "Comptabilité générale"], "settingsPath": "/journal/settings" },
  { "code": "AR", "label": "Comptes clients", "description": "Facturation clients, encaissements et suivi des créances.", "icon": "ArrowDownLeft", "dependencies": ["GL"], "aliases": ["Accounts Receivable", "AccountsReceivable", "Receivables"], "settingsPath": "/receivables/settings" },
  { "code": "AP", "label": "Comptes fournisseurs", "description": "Factures fournisseurs, règlements et suivi des dettes.", "icon": "ArrowUpRight", "dependencies": ["GL"], "aliases": ["Accounts Payable", "AccountsPayable", "Payables"], "settingsPath": "/payables/settings" },
  { "code": "Treasury", "label": "Trésorerie", "description": "Comptes bancaires, rapprochements et prévisions de trésorerie.", "icon": "Wallet", "dependencies": ["GL"], "aliases": ["Cash Management"], "settingsPath": "/treasury/settings" },
  { "code": "FixedAssets", "label": "Immobilisations", "description": "Registre des immobilisations, amortissements et comptabilisation.", "icon": "Landmark", "dependencies": ["GL"], "aliases": ["Fixed Assets", "Assets"], "settingsPath": "/assets/settings" },
  { "code": "Reporting", "label": "Centre de rapports", "description": "États financiers, analyses et cockpits de pilotage.", "icon": "BarChart3", "dependencies": ["GL"], "aliases": ["Reporting Center", "Financial Reporting", "Reports"], "settingsPath": "/settings?tab=document-templates" },
  { "code": "Admin", "label": "Administration", "description": "Société, utilisateurs, rôles et paramètres de la plateforme.", "icon": "Settings", "dependencies": [], "aliases": ["Administration"], "settingsPath": "/settings?tab=company" },
  { "code": "Budget", "label": "Budget et prévisions", "description": "Budgets, prévisions et analyse des écarts.", "icon": "Target", "dependencies": ["GL", "Reporting"], "aliases": ["Budget & Forecast", "Budget and Forecast", "Budget & Forecasting"], "settingsPath": "/budget/settings" },
  { "code": "Compliance", "label": "Conformité", "description": "Contrôles internes, obligations de conformité et pistes d’audit.", "icon": "Shield", "dependencies": ["GL", "Admin"], "aliases": [], "settingsPath": "/compliance/settings" },
  { "code": "ProjectAccounting", "label": "Comptabilité de projets", "description": "Coûts des projets, revenus et travaux en cours.", "icon": "FolderKanban", "dependencies": ["GL", "AR", "AP"], "aliases": ["Project Accounting", "Projects", "Projets"], "settingsPath": "/projects/settings" },
  { "code": "RiskManagement", "label": "Gestion des risques", "description": "Évaluation des risques financiers et suivi des risques opérationnels.", "icon": "AlertTriangle", "dependencies": ["GL", "Reporting"], "aliases": ["Risk Management", "Risks", "Risk"], "settingsPath": "/risk/settings" },
  { "code": "Procurement", "label": "Approvisionnement", "description": "Demandes d’achat, commandes et relations fournisseurs.", "icon": "ShoppingCart", "dependencies": ["AP"], "aliases": ["Purchasing"], "settingsPath": "/procurement/settings" },
  { "code": "Inventory", "label": "Gestion des stocks", "description": "Articles, entrepôts, mouvements et valorisation des stocks.", "icon": "Package", "dependencies": ["GL"], "aliases": ["Inventory Control", "Stock Management"], "settingsPath": "/inventory/settings" },
  { "code": "Sales", "label": "Commandes de vente", "description": "Devis, commandes, livraisons et facturation des ventes.", "icon": "ShoppingBag", "dependencies": ["GL", "AR"], "aliases": ["Sales Orders", "SalesOrders"], "settingsPath": "/sales/settings" },
  { "code": "Expenses", "label": "Notes de frais", "description": "Dépenses des collaborateurs, remboursements et règles de frais.", "icon": "Receipt", "dependencies": ["GL", "AP"], "aliases": ["Expense Management", "ExpenseManagement", "Expense"], "settingsPath": "/expenses/settings" },
  { "code": "HR", "label": "RH et paie", "description": "Collaborateurs, temps, absences et traitement de la paie.", "icon": "UsersRound", "dependencies": ["GL"], "aliases": ["Human Resources", "HumanResources", "Payroll", "HR & Payroll", "HR and Payroll"], "settingsPath": "/hr/settings" },
  { "code": "CRM", "label": "CRM", "description": "Contacts, opportunités commerciales et activités clients.", "icon": "Handshake", "dependencies": [], "aliases": ["Customer Relationship Management"], "settingsPath": "/crm/settings" }
]$catalog$::jsonb) x
$function$;

CREATE FUNCTION public.canonical_company_module(_module text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
 SELECT c.key FROM jsonb_each(public.company_module_catalog()) c
 WHERE regexp_replace(lower(_module), '[^a-z0-9]', '', 'g') = regexp_replace(lower(c.key), '[^a-z0-9]', '', 'g')
    OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(c.value->'aliases') a(value)
        WHERE regexp_replace(lower(_module), '[^a-z0-9]', '', 'g') = regexp_replace(lower(a.value), '[^a-z0-9]', '', 'g'))
 LIMIT 1
$function$;

-- Refuse unknown or conflicting aliases instead of choosing a status and silently changing access.
DO $migration$
DECLARE _bad text;
BEGIN
 SELECT string_agg(DISTINCT m.module_name, ', ') INTO _bad FROM public.tenant_modules m
 WHERE public.canonical_company_module(m.module_name) IS NULL;
 IF _bad IS NOT NULL THEN RAISE EXCEPTION 'Unknown existing company modules: %', _bad USING ERRCODE='22023'; END IF;
 SELECT string_agg(x.module, ', ') INTO _bad FROM (
   SELECT m.tenant_id, public.canonical_company_module(m.module_name) AS module FROM public.tenant_modules m
   GROUP BY m.tenant_id, public.canonical_company_module(m.module_name) HAVING count(*) > 1
 ) x;
 IF _bad IS NOT NULL THEN RAISE EXCEPTION 'Conflicting existing company module aliases: %', _bad USING ERRCODE='23505'; END IF;
 UPDATE public.tenant_modules m SET module_name=public.canonical_company_module(m.module_name)
 WHERE m.module_name IS DISTINCT FROM public.canonical_company_module(m.module_name);
END $migration$;

CREATE TABLE public.company_setup (
 tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
 status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','complete')),
 step integer NOT NULL DEFAULT 2 CHECK (step BETWEEN 1 AND 4),
 version integer NOT NULL DEFAULT 1 CHECK (version=1),
 completed_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.company_setup ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_setup_read ON public.company_setup FOR SELECT TO authenticated
 USING (tenant_id=public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.company_setup FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.company_setup TO authenticated;

-- Existing companies are grandfathered. Only those with no historical module choices receive all modules.
INSERT INTO public.company_setup(tenant_id,status,step,completed_at)
 SELECT t.id,'complete',4,now() FROM public.tenants t;
INSERT INTO public.tenant_modules(tenant_id,module_name,status,activated_at)
 SELECT t.id,c.key,'active',now() FROM public.tenants t CROSS JOIN jsonb_each(public.company_module_catalog()) c
 WHERE NOT EXISTS (SELECT 1 FROM public.tenant_modules m WHERE m.tenant_id=t.id);
INSERT INTO public.tenant_modules(tenant_id,module_name,status,activated_at)
 SELECT t.id,'Admin','active',now() FROM public.tenants t
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active';
ALTER TABLE public.tenant_modules ADD CONSTRAINT tenant_modules_canonical_name
 CHECK (public.canonical_company_module(module_name) IS NOT NULL AND public.canonical_company_module(module_name)=module_name);
-- Both APIs must use the atomic dependency RPCs, even for an administrator.
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.tenant_modules FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.seed_company_setup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public AS $function$
BEGIN
 INSERT INTO public.company_setup(tenant_id) VALUES (NEW.id);
 INSERT INTO public.tenant_modules(tenant_id,module_name,status,activated_at) VALUES (NEW.id,'Admin','active',now());
 RETURN NEW;
END $function$;
CREATE TRIGGER trg_company_setup AFTER INSERT ON public.tenants FOR EACH ROW EXECUTE FUNCTION public.seed_company_setup();

CREATE FUNCTION public.company_setup_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog,public AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _state jsonb;
BEGIN
 IF auth.uid() IS NULL OR _tenant IS NULL THEN RAISE EXCEPTION 'Session et société requises' USING ERRCODE='42501'; END IF;
 SELECT jsonb_build_object('tenant_id',t.id,'is_admin',public.is_tenant_admin(),'status',s.status,'step',s.step,'version',s.version,
   'company',jsonb_build_object('name',t.name,'legal_name',t.legal_name,'address',t.address,'phone',t.phone,'email',t.email,
     'rccm',t.rccm,'tax_id',t.tax_id,'bank_details',t.bank_details,'currency',t.currency),
   'regional',jsonb_build_object('language',t.default_language,'locale',t.default_locale,'timezone',t.timezone,
     'languages',coalesce((SELECT jsonb_agg(l.language ORDER BY l.language) FROM public.tenant_languages l WHERE l.tenant_id=t.id),'[]'::jsonb)))
 INTO _state FROM public.tenants t JOIN public.company_setup s ON s.tenant_id=t.id WHERE t.id=_tenant;
 IF _state IS NULL THEN RAISE EXCEPTION 'Configuration de société introuvable' USING ERRCODE='22023'; END IF;
 RETURN _state;
END $function$;

CREATE FUNCTION public.save_company_setup_step(_step integer,_values jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public AS $function$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _company public.tenants; _languages text[];
BEGIN
 IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.is_tenant_admin() THEN
   RAISE EXCEPTION 'Administrateur de la société requis' USING ERRCODE='42501'; END IF;
 IF _values IS NULL OR jsonb_typeof(_values)<>'object' OR _step NOT IN (1,2,3) OR _step IS NULL THEN
   RAISE EXCEPTION 'Étape de configuration invalide' USING ERRCODE='22023'; END IF;
 SELECT * INTO _company FROM public.tenants t WHERE t.id=_tenant FOR UPDATE;
 IF NOT EXISTS (SELECT 1 FROM public.company_setup s WHERE s.tenant_id=_tenant AND s.status='in_progress') THEN
   RAISE EXCEPTION 'La configuration initiale est déjà terminée' USING ERRCODE='22023'; END IF;
 IF _step=1 THEN
   IF nullif(btrim(_values->>'name'),'') IS NULL THEN RAISE EXCEPTION 'Nom de société requis' USING ERRCODE='22023'; END IF;
   UPDATE public.tenants SET name=btrim(_values->>'name'),updated_at=now() WHERE id=_tenant;
 ELSIF _step=2 THEN
   IF nullif(btrim(_values->>'legal_name'),'') IS NULL OR nullif(btrim(_values->>'address'),'') IS NULL THEN
     RAISE EXCEPTION 'Raison sociale et adresse requises' USING ERRCODE='22023'; END IF;
   PERFORM public.set_company_identity(to_jsonb(_company)||_values);
 ELSE
   IF nullif(btrim(_company.legal_name),'') IS NULL OR nullif(btrim(_company.address),'') IS NULL THEN
     RAISE EXCEPTION 'Complétez d’abord l’identité de la société' USING ERRCODE='22023'; END IF;
   IF coalesce(_values->>'currency','') !~ '^[A-Z]{3}$'
      OR nullif(btrim(_values->>'language'),'') IS NULL OR nullif(btrim(_values->>'locale'),'') IS NULL
      OR nullif(btrim(_values->>'timezone'),'') IS NULL OR jsonb_typeof(_values->'languages') IS DISTINCT FROM 'array' THEN
     RAISE EXCEPTION 'Devise, langue, formats et fuseau horaire requis' USING ERRCODE='22023'; END IF;
   SELECT coalesce(array_agg(x.value),'{}'::text[]) INTO _languages FROM jsonb_array_elements_text(_values->'languages') x(value);
   PERFORM public.set_company_language_settings(_values->>'language',_values->>'locale',_values->>'timezone',_languages);
   UPDATE public.tenants SET currency=_values->>'currency',updated_at=now() WHERE id=_tenant;
 END IF;
 UPDATE public.company_setup SET step=greatest(step,_step+1),updated_at=now() WHERE tenant_id=_tenant;
 RETURN public.company_setup_state();
END $function$;

CREATE FUNCTION public.finish_company_setup() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public AS $function$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _company public.tenants; _setup public.company_setup;
BEGIN
 IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.is_tenant_admin() THEN
   RAISE EXCEPTION 'Administrateur de la société requis' USING ERRCODE='42501'; END IF;
 SELECT * INTO _company FROM public.tenants t WHERE t.id=_tenant FOR UPDATE;
 SELECT * INTO _setup FROM public.company_setup s WHERE s.tenant_id=_tenant;
 IF _setup.status='complete' THEN RETURN public.company_setup_state(); END IF;
 IF _setup.step<>4 OR nullif(btrim(_company.name),'') IS NULL OR nullif(btrim(_company.legal_name),'') IS NULL
    OR nullif(btrim(_company.address),'') IS NULL OR _company.currency !~ '^[A-Z]{3}$'
    OR _company.default_language IS NULL OR NOT public.language_allowed(_tenant,_company.default_language)
    OR NOT EXISTS (SELECT 1 FROM public.supported_locales l WHERE l.code=_company.default_locale AND l.is_active)
    OR nullif(btrim(_company.timezone),'') IS NULL OR NOT public.is_known_timezone(_company.timezone) THEN
   RAISE EXCEPTION 'Complétez l’identité et les paramètres régionaux avant de terminer' USING ERRCODE='22023'; END IF;
 UPDATE public.company_setup SET status='complete',step=4,completed_at=now(),updated_at=now() WHERE tenant_id=_tenant;
 RETURN public.company_setup_state();
END $function$;

CREATE FUNCTION public.company_module_active(_module text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog,public AS $function$
 SELECT auth.uid() IS NOT NULL AND public.get_user_tenant_id(auth.uid()) IS NOT NULL
   AND (public.canonical_company_module(_module)='Admin' OR EXISTS (
     SELECT 1 FROM public.tenant_modules m JOIN public.company_setup s ON s.tenant_id=m.tenant_id
     WHERE m.tenant_id=public.get_user_tenant_id(auth.uid()) AND s.status='complete'
       AND m.module_name=public.canonical_company_module(_module) AND m.status='active'))
$function$;

CREATE FUNCTION public.preview_module_activation(_module text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog,public AS $function$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _canonical text:=public.canonical_company_module(_module); _modules text[];
BEGIN
 IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.is_tenant_admin() THEN
   RAISE EXCEPTION 'Administrateur de la société requis' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.company_setup s WHERE s.tenant_id=_tenant AND s.status='complete') THEN
   RAISE EXCEPTION 'Terminez la configuration de la société avant d’activer un module' USING ERRCODE='22023'; END IF;
 IF _canonical IS NULL OR _canonical='Admin' THEN RAISE EXCEPTION 'Module inconnu ou module Administration permanent' USING ERRCODE='22023'; END IF;
 WITH RECURSIVE dependencies(code) AS (
   SELECT _canonical UNION
   SELECT d.value FROM dependencies c
   CROSS JOIN LATERAL jsonb_array_elements_text(public.company_module_catalog()->c.code->'dependencies') d(value)
 ) SELECT array_agg(code ORDER BY code) INTO _modules FROM dependencies;
 RETURN jsonb_build_object('requested',_canonical,'modules',to_jsonb(_modules),'already_active',
   coalesce((SELECT jsonb_agg(x.code ORDER BY x.code) FROM unnest(_modules) x(code)
      WHERE x.code='Admin' OR EXISTS (SELECT 1 FROM public.tenant_modules m WHERE m.tenant_id=_tenant AND m.module_name=x.code AND m.status='active')),'[]'::jsonb));
END $function$;

CREATE FUNCTION public.activate_module_group(_module text,_modules text[]) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public AS $function$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _preview jsonb; _expected text[]; _confirmed text[];
BEGIN
 IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.is_tenant_admin() THEN
   RAISE EXCEPTION 'Administrateur de la société requis' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.tenants t WHERE t.id=_tenant FOR UPDATE;
 _preview:=public.preview_module_activation(_module);
 SELECT array_agg(x.value ORDER BY x.value) INTO _expected FROM jsonb_array_elements_text(_preview->'modules') x(value);
 IF _modules IS NULL OR EXISTS (SELECT 1 FROM unnest(_modules) x WHERE public.canonical_company_module(x) IS NULL) THEN
   RAISE EXCEPTION 'Confirmez le groupe complet de modules et de dépendances' USING ERRCODE='22023'; END IF;
 SELECT array_agg(DISTINCT public.canonical_company_module(x) ORDER BY public.canonical_company_module(x)) INTO _confirmed FROM unnest(_modules) x;
 IF _confirmed IS DISTINCT FROM _expected OR cardinality(_confirmed)<>cardinality(_modules) THEN
   RAISE EXCEPTION 'Le groupe confirmé ne correspond pas aux dépendances requises ; vérifiez la proposition' USING ERRCODE='22023'; END IF;
 INSERT INTO public.tenant_modules(tenant_id,module_name,status,activated_at,deactivated_at,activated_by)
 SELECT _tenant,x,'active',now(),NULL,auth.uid()::text FROM unnest(_expected) x
 ON CONFLICT(tenant_id,module_name) DO UPDATE SET status='active',
   activated_at=CASE WHEN tenant_modules.status='active' THEN tenant_modules.activated_at ELSE now() END,
   deactivated_at=NULL,activated_by=auth.uid()::text,updated_at=now();
 RETURN public.preview_module_activation(_module);
END $function$;

CREATE FUNCTION public.deactivate_company_module(_module text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog,public AS $function$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _canonical text:=public.canonical_company_module(_module); _dependents text[];
BEGIN
 IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.is_tenant_admin() THEN
   RAISE EXCEPTION 'Administrateur de la société requis' USING ERRCODE='42501'; END IF;
 IF _canonical IS NULL OR _canonical='Admin' THEN RAISE EXCEPTION 'Module inconnu ou module Administration permanent' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM public.tenants t WHERE t.id=_tenant FOR UPDATE;
 WITH RECURSIVE dependencies(root,code) AS (
   SELECT m.module_name,d.value FROM public.tenant_modules m
   CROSS JOIN LATERAL jsonb_array_elements_text(public.company_module_catalog()->m.module_name->'dependencies') d(value)
   WHERE m.tenant_id=_tenant AND m.status='active' AND m.module_name<>_canonical
   UNION
   SELECT c.root,d.value FROM dependencies c
   CROSS JOIN LATERAL jsonb_array_elements_text(public.company_module_catalog()->c.code->'dependencies') d(value)
 ) SELECT array_agg(DISTINCT root ORDER BY root) INTO _dependents FROM dependencies WHERE code=_canonical;
 IF cardinality(_dependents)>0 THEN RAISE EXCEPTION 'Désactivez d’abord les modules dépendants : %',array_to_string(_dependents,', ') USING ERRCODE='22023'; END IF;
 UPDATE public.tenant_modules SET status='inactive',deactivated_at=now(),updated_at=now() WHERE tenant_id=_tenant AND module_name=_canonical;
 RETURN jsonb_build_object('module',_canonical,'status','inactive');
END $function$;

-- Deterministic business resource ownership, shared by generated policies and RPC guards.
-- NULL denotes bootstrap/authorization/platform metadata, never a business table.
CREATE FUNCTION public.company_resource_module(_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
 SELECT CASE
 WHEN _name IN ('attachment_categories','attachment_settings','document_templates','document_template_versions','document_counters') THEN 'Admin'
 WHEN _name IN ('request_document_edition','retry_document_edition') THEN 'AR'
 WHEN _name IN ('save_document_template','publish_document_template','set_default_document_template','install_purchase_order_templates','ensure_attachment_categories') THEN 'Admin'
 WHEN _name IN ('workflow_rules','workflow_instances') THEN 'AP'
 WHEN _name IN ('pr','po','gr') THEN 'Procurement'
 WHEN _name IN ('so','dn') THEN 'Sales'
 WHEN _name ~ '(crm|opportunit|contact)' THEN 'CRM'
 WHEN _name ~ '(^|_)(hr|payroll|employee|employees|my_time|time_request)(_|$)' THEN 'HR'
 WHEN _name ~ '(budget)' THEN 'Budget'
 WHEN _name ~ '(inventory|stock|^items$|^item_|warehouse|replenishment)' THEN 'Inventory'
 WHEN _name ~ '(treasury|bank_|cashflow|settlement)' THEN 'Treasury'
 WHEN _name ~ '(asset|depreciation)' THEN 'FixedAssets'
 WHEN _name ~ '(procurement|purchase|^po_|_po$|^gr_|grni|goods_receipt|requisition|rfq|import_file|tracking|shipment|landed_cost|customs)' THEN 'Procurement'
 WHEN _name ~ '(sales|quotation|quote|delivery|^so_|^dn_|customer_return)' THEN 'Sales'
 WHEN _name ~ '(expense)' THEN 'Expenses'
 WHEN _name ~ '(project)' THEN 'ProjectAccounting'
 WHEN _name ~ '(risk)' THEN 'RiskManagement'
 WHEN _name ~ '(compliance)' THEN 'Compliance'
 WHEN _name ~ '(^ar_|_ar_|customer|dunning|receivable)' THEN 'AR'
 WHEN _name ~ '(^ap_|_ap_|supplier|payable|withholding)' THEN 'AP'
 WHEN _name ~ '(report|annex|consolidated_cfo|ai_analysis)' THEN 'Reporting'
 WHEN _name ~ '(accounting|^gl_|chart|journal|fiscal|period|analytic|tax_code|posting|framework|syscohada|^currency|^exchange_rate|^fx_|^payments$|^mapping_|quality_rule|^import_profiles$|^import_settings$)' THEN 'GL'
 WHEN _name IN ('issued_documents','document_attachments') THEN 'Reporting'
 ELSE NULL END
$function$;

CREATE FUNCTION public.require_company_module(_module text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog,public AS $function$
BEGIN
 -- Owner migrations and service workers are internal operations, not authenticated user RPCs.
 IF auth.uid() IS NULL AND (current_setting('role',true)='service_role'
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles r WHERE r.rolname=session_user AND r.rolsuper)) THEN RETURN; END IF;
 IF public.company_module_active(_module) IS NOT TRUE THEN
   RAISE EXCEPTION 'module_inactive: activez le module % dans la société courante',coalesce(_module,'inconnu') USING ERRCODE='42501'; END IF;
END $function$;

-- Keep existing tenant/permission policies: restrictive predicates can only narrow them.
DO $migration$
DECLARE _table record; _module text; _read text; _write text;
BEGIN
 FOR _table IN SELECT c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='public' AND c.relkind IN ('r','p') AND c.relrowsecurity ORDER BY c.relname
 LOOP
   _module:=public.company_resource_module(_table.relname);
   IF _module IS NULL OR _module='Admin' THEN CONTINUE; END IF;
   -- An uncorrelated subquery lets PostgreSQL resolve a fixed module once per statement.
   _write:=format('(SELECT public.company_module_active(%L))',_module); _read:=_write;
   IF _table.relname IN ('items','warehouses') THEN
     _read:='((SELECT public.company_module_active(''Inventory'')) OR (SELECT public.company_module_active(''Procurement'')) OR (SELECT public.company_module_active(''Sales'')))';
   ELSIF _table.relname='document_attachments' THEN
     _write:='public.company_module_active(public.company_resource_module(doc_type))'; _read:=_write;
   ELSIF _table.relname='issued_documents' THEN
     _write:='public.company_module_active(CASE WHEN po_id IS NULL THEN ''AR'' ELSE ''Procurement'' END)'; _read:=_write;
   ELSIF _table.relname='workflow_rules' THEN
     _write:='public.company_module_active(module)'; _read:=_write;
   ELSIF _table.relname='workflow_instances' THEN
     _write:='public.company_module_active(public.company_resource_module(reference_type))'; _read:=_write;
   END IF;
   EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (%s)',_table.relname,_read);
   EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (%s)',_table.relname,_write);
   EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)',_table.relname,_write,_write);
   EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (%s)',_table.relname,_write);
 END LOOP;
END $migration$;

-- Alert reads and definer mutations already share this predicate; add activation to its existing rights check.
CREATE OR REPLACE FUNCTION public.can_access_alert_module(_module text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog,public AS $function$
 SELECT public.company_module_active(_module) AND auth.uid() IS NOT NULL AND (public.is_tenant_admin() OR EXISTS (
   SELECT 1 FROM jsonb_array_elements_text(public.my_access()->'permissions') p(code)
   WHERE split_part(p.code,'.',1)=CASE public.canonical_company_module(_module)
    WHEN 'GL' THEN 'accounting' WHEN 'FixedAssets' THEN 'assets' WHEN 'ProjectAccounting' THEN 'projects'
    WHEN 'RiskManagement' THEN 'risks' WHEN 'HR' THEN 'hr' ELSE lower(public.canonical_company_module(_module)) END))
$function$;

-- Definer functions bypass RLS. Retain their public OID, signature and ACL while guarding entry.
-- Original bodies live in an owner-only schema. Triggers and owner accounting calls are not forced through RLS.
CREATE SCHEMA qerp_module_internal;
REVOKE ALL ON SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
DO $migration$
DECLARE _fn record; _definition text; _module text; _call text; _body text; _guard text; _out text;
BEGIN
 FOR _fn IN SELECT p.*,pg_get_functiondef(p.oid) AS definition,pg_get_function_arguments(p.oid) AS arguments,
     pg_get_function_result(p.oid) AS result
   FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.prokind='f' AND p.prosecdef AND p.prorettype NOT IN ('trigger'::regtype,'event_trigger'::regtype)
     AND has_function_privilege('authenticated',p.oid,'EXECUTE')
     AND p.proname NOT LIKE 'company_%'
     AND p.proname NOT LIKE 'has_%' AND p.proname NOT LIKE 'legacy_has_%'
     AND p.proname NOT IN ('get_user_tenant_id','get_accessible_tenants','is_tenant_admin','my_access','tenant_has_any_role',
       'set_erp_role_permissions',
       'module_role_held','module_role_tenant','module_role_set','caller_tenant_matches','language_allowed',
       'create_tenant_for_user','join_tenant','create_tenant_invitation','revoke_tenant_invitation',
       'set_company_identity','set_company_language_settings','set_my_language_preferences','my_language_context',
       'save_company_setup_step','finish_company_setup','preview_module_activation','activate_module_group','deactivate_company_module',
       'canonical_company_module','require_company_module','can_access_alert_module','mark_all_erp_alerts_read','resolve_all_erp_alerts','resolve_erp_alert')
   ORDER BY p.oid
 LOOP
   _module:=coalesce(public.company_resource_module(_fn.proname),'GL');
   _guard:=format('PERFORM public.require_company_module(%L);',_module);
   IF _fn.proname IN ('register_attachment','attachment_doc_in_my_tenant') THEN
     _guard:='PERFORM public.require_company_module(public.company_resource_module($1));';
   ELSIF _fn.proname='delete_attachment' THEN
     _guard:='PERFORM public.require_company_module((SELECT public.company_resource_module(a.doc_type) FROM public.document_attachments a WHERE a.id=$1 AND a.tenant_id=public.get_user_tenant_id(auth.uid())));';
   END IF;
   _definition:=regexp_replace(_fn.definition,'^CREATE OR REPLACE FUNCTION public\.','CREATE OR REPLACE FUNCTION qerp_module_internal.');
   EXECUTE _definition;
   SELECT string_agg('$'||x.i,',' ORDER BY x.i) INTO _call FROM generate_series(1,_fn.pronargs) x(i);
   _call:=format('qerp_module_internal.%I(%s)',_fn.proname,coalesce(_call,''));
   IF _fn.proretset THEN _body:='RETURN QUERY SELECT * FROM '||_call||';';
   ELSIF _fn.prorettype='void'::regtype THEN _body:='PERFORM '||_call||'; RETURN;';
   ELSIF _fn.proargmodes IS NOT NULL AND EXISTS (SELECT 1 FROM unnest(_fn.proargmodes) m WHERE m IN ('o','b')) THEN
     SELECT string_agg(quote_ident(_fn.proargnames[i]),',' ORDER BY i) INTO _out
       FROM generate_subscripts(_fn.proargmodes,1) i WHERE _fn.proargmodes[i] IN ('o','b');
     _body:='SELECT * INTO '||_out||' FROM '||_call||'; RETURN;';
   ELSE _body:='RETURN '||_call||';'; END IF;
   EXECUTE format('CREATE OR REPLACE FUNCTION public.%I(%s) RETURNS %s LANGUAGE plpgsql %s SECURITY DEFINER %s PARALLEL UNSAFE SET search_path=pg_catalog,public AS %L',
     _fn.proname,_fn.arguments,_fn.result,CASE WHEN _fn.provolatile='v' THEN 'VOLATILE' ELSE 'STABLE' END,
     CASE WHEN _fn.proisstrict THEN 'STRICT' ELSE 'CALLED ON NULL INPUT' END,
     'BEGIN /* company_module_guard */ '||_guard||' '||_body||' END;');
 END LOOP;
END $migration$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;

REVOKE ALL ON FUNCTION public.company_module_catalog(),public.canonical_company_module(text),public.seed_company_setup(),
 public.company_setup_state(),public.save_company_setup_step(integer,jsonb),public.finish_company_setup(),public.company_module_active(text),
 public.preview_module_activation(text),public.activate_module_group(text,text[]),public.deactivate_company_module(text),
 public.company_resource_module(text),public.require_company_module(text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.company_module_catalog(),public.canonical_company_module(text),public.company_setup_state(),
 public.save_company_setup_step(integer,jsonb),public.finish_company_setup(),public.company_module_active(text),
 public.preview_module_activation(text),public.activate_module_group(text,text[]),public.deactivate_company_module(text),
 public.company_resource_module(text) TO authenticated;
