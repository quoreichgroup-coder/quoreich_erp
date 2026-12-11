-- V265 : Maintenance (EAM) — socle et première tranche de maintenance corrective.
-- Équipement existant (inventory_equipment, V171) → notification → ordre de travail → opérations et pièces →
-- libération (séparation des tâches paramétrable) → sorties / retours de pièces (mouvements Stocks) → temps réels →
-- clôture technique. Module « Maintenance » activable par société, affiché « en développement ».
-- Aucune table existante n'est modifiée ; Stocks garde la garde des équipements, la valorisation et la comptabilisation.

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. Module : catalogue partagé (module-catalog.json) et frontière des tables eam_* (avant les règles par motif de
--    V163, sinon « eam_..._stock... » tomberait sur Stocks et « ..._asset... » sur Immobilisations).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.company_module_catalog() RETURNS jsonb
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
  { "code": "CRM", "label": "CRM", "description": "Contacts, opportunités commerciales et activités clients.", "icon": "Handshake", "dependencies": [], "aliases": ["Customer Relationship Management"], "settingsPath": "/crm/settings" },
  { "code": "Maintenance", "label": "Maintenance (en développement)", "description": "Équipements, emplacements fonctionnels, demandes et ordres de travail de maintenance.", "icon": "Wrench", "dependencies": ["GL", "Inventory"], "aliases": ["EAM", "Enterprise Asset Management", "Maintenance industrielle"], "settingsPath": "/maintenance/settings" }
]$catalog$::jsonb) x
$function$;

CREATE OR REPLACE FUNCTION public.company_resource_module(_name text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $function$
 SELECT CASE
 WHEN _name ~ '^eam_' OR _name='maintenance' THEN 'Maintenance'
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
 WHEN _name ~ '(accounting|^gl_|chart|journal|fiscal|period|analytic|tax_code|posting|framework|syscohada|^currency|^exchange_rate|^fx_|^payments?$|^mapping_|quality_rule|^import_profiles$|^import_settings$)' THEN 'GL'
 WHEN _name IN ('issued_documents','document_attachments') THEN 'Reporting'
 ELSE NULL END
$function$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2. Droits du catalogue (assignables aux rôles personnalisés). Par défaut : administrateur seulement.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('maintenance.notify','maintenance','notify','Déclarer une anomalie de maintenance'),
 ('maintenance.plan','maintenance','plan','Préparer les ordres de travail de maintenance'),
 ('maintenance.release','maintenance','release','Libérer les ordres de travail de maintenance'),
 ('maintenance.execute','maintenance','execute','Exécuter les ordres de travail (pièces et temps)'),
 ('maintenance.close','maintenance','close','Clôturer techniquement les ordres de travail'),
 ('maintenance.master_data','maintenance','master_data','Gérer les emplacements fonctionnels et objets techniques'),
 ('maintenance.settings','maintenance','settings','Paramétrer la maintenance'),
 ('maintenance.export','maintenance','export','Exporter les données de maintenance');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code)
SELECT 'admin',p.code FROM public.erp_permission_catalog p WHERE p.code LIKE 'maintenance.%';
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code=r.code
WHERE r.is_system AND p.permission_code LIKE 'maintenance.%'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3. Tables. Toutes portent tenant_id et des clés composites (tenant_id, id) : une ligne ne peut citer qu'un objet
--    de sa société. Lecture par les membres de la société (module actif) ; aucune écriture directe : tout passe par
--    public.maintenance(action, données).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.eam_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  release_second_person boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);

CREATE TABLE public.eam_functional_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=200),
  parent_id uuid,
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,parent_id) REFERENCES public.eam_functional_locations(tenant_id,id),
  CHECK (parent_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX eam_functional_locations_code ON public.eam_functional_locations(tenant_id,upper(code));

-- Extension technique de l'équipement physique (inventory_equipment, V171) : même identifiant, garde et lien
-- immobilisation restent la propriété de Stocks.
CREATE TABLE public.eam_technical_objects (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  equipment_id uuid NOT NULL,
  functional_location_id uuid,
  parent_equipment_id uuid,
  criticality text NOT NULL DEFAULT 'medium' CHECK (criticality IN ('low','medium','high')),
  technical_status text NOT NULL DEFAULT 'in_service' CHECK (technical_status IN ('in_service','out_of_service','decommissioned')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,equipment_id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,functional_location_id) REFERENCES public.eam_functional_locations(tenant_id,id),
  FOREIGN KEY (tenant_id,parent_equipment_id) REFERENCES public.eam_technical_objects(tenant_id,equipment_id),
  CHECK (parent_equipment_id IS DISTINCT FROM equipment_id)
);

-- Référentiels de la société : symptômes, causes, motifs de refus. Désactivables, jamais supprimés.
CREATE TABLE public.eam_references (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('symptom','cause','rejection_reason')),
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  label text NOT NULL CHECK (btrim(label)<>'' AND length(label)<=200),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id)
);
CREATE UNIQUE INDEX eam_references_code ON public.eam_references(tenant_id,kind,upper(code));

CREATE TABLE public.eam_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  number text NOT NULL,
  equipment_id uuid NOT NULL,
  functional_location_id uuid,
  title text NOT NULL CHECK (btrim(title)<>'' AND length(title)<=200),
  description text CHECK (description IS NULL OR length(description)<=4000),
  priority text NOT NULL CHECK (priority IN ('low','medium','high','urgent')),
  symptom_id uuid,
  cause_id uuid,
  observed_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','qualified','rejected','converted')),
  rejection_reason text CHECK (rejection_reason IS NULL OR length(rejection_reason)<=1000),
  reported_by uuid NOT NULL,
  reported_by_name text NOT NULL,
  reported_at timestamptz NOT NULL DEFAULT now(),
  qualified_by uuid,
  qualified_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,number),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id),
  FOREIGN KEY (tenant_id,functional_location_id) REFERENCES public.eam_functional_locations(tenant_id,id),
  FOREIGN KEY (tenant_id,symptom_id) REFERENCES public.eam_references(tenant_id,id),
  FOREIGN KEY (tenant_id,cause_id) REFERENCES public.eam_references(tenant_id,id),
  CHECK (status<>'rejected' OR rejection_reason IS NOT NULL)
);
CREATE INDEX eam_notifications_equipment ON public.eam_notifications(tenant_id,equipment_id);

CREATE TABLE public.eam_work_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  number text NOT NULL,
  order_type text NOT NULL DEFAULT 'corrective' CHECK (order_type IN ('corrective')),
  notification_id uuid,
  equipment_id uuid NOT NULL,
  functional_location_id uuid,
  title text NOT NULL CHECK (btrim(title)<>'' AND length(title)<=200),
  description text CHECK (description IS NULL OR length(description)<=4000),
  priority text NOT NULL CHECK (priority IN ('low','medium','high','urgent')),
  planned_start date,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','released','in_progress','technically_closed','cancelled')),
  created_by uuid NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  released_by uuid,
  released_at timestamptz,
  started_at timestamptz,
  closed_by uuid,
  closed_at timestamptz,
  closing_notes text CHECK (closing_notes IS NULL OR length(closing_notes)<=4000),
  cause_id uuid,
  equipment_condition text CHECK (equipment_condition IN ('serviceable','degraded','unserviceable')),
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text CHECK (cancel_reason IS NULL OR length(cancel_reason)<=1000),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,number),
  FOREIGN KEY (tenant_id,notification_id) REFERENCES public.eam_notifications(tenant_id,id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id),
  FOREIGN KEY (tenant_id,functional_location_id) REFERENCES public.eam_functional_locations(tenant_id,id),
  FOREIGN KEY (tenant_id,cause_id) REFERENCES public.eam_references(tenant_id,id),
  CHECK (status NOT IN ('released','in_progress','technically_closed') OR released_at IS NOT NULL),
  CHECK (status<>'technically_closed' OR (closed_at IS NOT NULL AND closing_notes IS NOT NULL AND equipment_condition IS NOT NULL)),
  CHECK (status<>'cancelled' OR cancel_reason IS NOT NULL)
);
-- Une notification ne nourrit qu'un ordre vivant ; un ordre annulé la libère.
CREATE UNIQUE INDEX eam_work_orders_notification ON public.eam_work_orders(tenant_id,notification_id)
  WHERE notification_id IS NOT NULL AND status<>'cancelled';
CREATE INDEX eam_work_orders_equipment ON public.eam_work_orders(tenant_id,equipment_id);

CREATE TABLE public.eam_work_order_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  work_order_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq BETWEEN 1 AND 999),
  description text NOT NULL CHECK (btrim(description)<>'' AND length(description)<=500),
  planned_hours numeric(10,2) NOT NULL DEFAULT 0 CHECK (planned_hours>=0 AND planned_hours<=10000),
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,work_order_id,seq),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id) ON DELETE CASCADE
);

CREATE TABLE public.eam_work_order_materials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  work_order_id uuid NOT NULL,
  item_id uuid NOT NULL REFERENCES public.items(id),
  warehouse_id uuid NOT NULL,
  planned_quantity numeric(18,2) NOT NULL CHECK (planned_quantity>0),
  issued_quantity numeric(18,2) NOT NULL DEFAULT 0 CHECK (issued_quantity>=0),
  returned_quantity numeric(18,2) NOT NULL DEFAULT 0 CHECK (returned_quantity>=0),
  issued_value numeric(20,4) NOT NULL DEFAULT 0 CHECK (issued_value>=0),
  returned_value numeric(20,4) NOT NULL DEFAULT 0 CHECK (returned_value>=0),
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,work_order_id,item_id,warehouse_id),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (warehouse_id,tenant_id) REFERENCES public.warehouses(id,tenant_id),
  CHECK (returned_quantity<=issued_quantity)
);

-- Une ligne par mouvement de stock : sortie (quantité sortie du stock) ou retour.
CREATE TABLE public.eam_work_order_issues (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  work_order_id uuid NOT NULL,
  material_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('issue','return')),
  quantity numeric(18,2) NOT NULL CHECK (quantity>0),
  unit_cost numeric(20,4) NOT NULL CHECK (unit_cost>=0),
  movement_date date NOT NULL,
  stock_movement_id uuid NOT NULL UNIQUE REFERENCES public.stock_movements(id),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id),
  FOREIGN KEY (tenant_id,material_id) REFERENCES public.eam_work_order_materials(tenant_id,id)
);

-- Temps réels. Une correction est une contre-passation (heures négatives), jamais une modification.
CREATE TABLE public.eam_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  work_order_id uuid NOT NULL,
  operation_id uuid,
  work_date date NOT NULL,
  hours numeric(10,2) NOT NULL CHECK (hours<>0 AND abs(hours)<=24),
  is_final boolean NOT NULL DEFAULT false,
  technician_name text NOT NULL CHECK (btrim(technician_name)<>'' AND length(technician_name)<=200),
  notes text CHECK (notes IS NULL OR length(notes)<=2000),
  reversal_of uuid,
  created_by uuid NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,work_order_id) REFERENCES public.eam_work_orders(tenant_id,id),
  FOREIGN KEY (tenant_id,operation_id) REFERENCES public.eam_work_order_operations(tenant_id,id),
  FOREIGN KEY (tenant_id,reversal_of) REFERENCES public.eam_confirmations(tenant_id,id),
  CHECK ((reversal_of IS NULL AND hours>0) OR (reversal_of IS NOT NULL AND hours<0 AND NOT is_final))
);
CREATE UNIQUE INDEX eam_confirmations_reversal ON public.eam_confirmations(tenant_id,reversal_of) WHERE reversal_of IS NOT NULL;

-- Journal des événements, ordonné par seq (identité) et jamais réécrit par les utilisateurs.
CREATE TABLE public.eam_events (
  seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  object_type text NOT NULL CHECK (object_type IN ('settings','location','object','reference','notification','work_order')),
  object_id uuid NOT NULL,
  action text NOT NULL,
  actor_id uuid NOT NULL,
  actor_name text NOT NULL,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  data jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX eam_events_object ON public.eam_events(tenant_id,object_type,object_id);

CREATE TABLE qerp_module_internal.eam_requests (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  request_hash bytea NOT NULL,
  response jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,request_id)
);
ALTER TABLE qerp_module_internal.eam_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON qerp_module_internal.eam_requests FROM PUBLIC,anon,authenticated,service_role;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['eam_settings','eam_functional_locations','eam_technical_objects','eam_references',
    'eam_notifications','eam_work_orders','eam_work_order_operations','eam_work_order_materials',
    'eam_work_order_issues','eam_confirmations','eam_events'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()))', t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Maintenance''))) WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))', t);
  END LOOP;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 4. Outils internes (schéma fermé, exécutés dans le contexte de public.maintenance).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_only(_data jsonb,_allowed text[]) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE extra text;
BEGIN
  SELECT string_agg(k,', ' ORDER BY k) INTO extra FROM jsonb_object_keys(_data) k WHERE NOT (k=ANY(_allowed));
  IF extra IS NOT NULL THEN RAISE EXCEPTION 'Champs non autorisés pour cette action : %',extra USING ERRCODE='22023'; END IF;
END $$;

CREATE FUNCTION qerp_module_internal.eam_uuid(_data jsonb,_field text,_required boolean DEFAULT false) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v jsonb:=_data->_field;
BEGIN
  IF v IS NULL OR jsonb_typeof(v)='null' OR v='""'::jsonb THEN
    IF _required THEN RAISE EXCEPTION 'Champ requis : %',_field USING ERRCODE='22023'; END IF;
    RETURN NULL;
  END IF;
  IF jsonb_typeof(v)<>'string' OR (v#>>'{}') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'Identifiant invalide : %',_field USING ERRCODE='22023';
  END IF;
  RETURN (v#>>'{}')::uuid;
END $$;

CREATE FUNCTION qerp_module_internal.eam_text(_data jsonb,_field text,_max integer,_required boolean DEFAULT false) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v jsonb:=_data->_field; s text;
BEGIN
  IF v IS NOT NULL AND jsonb_typeof(v) NOT IN ('string','null') THEN
    RAISE EXCEPTION 'Texte attendu : %',_field USING ERRCODE='22023';
  END IF;
  s:=nullif(btrim(v#>>'{}'),'');
  IF s IS NULL AND _required THEN RAISE EXCEPTION 'Champ requis : %',_field USING ERRCODE='22023'; END IF;
  IF length(s)>_max THEN RAISE EXCEPTION 'Texte trop long : % (% caractères au plus)',_field,_max USING ERRCODE='22023'; END IF;
  RETURN s;
END $$;

CREATE FUNCTION qerp_module_internal.eam_number(_data jsonb,_field text,_required boolean DEFAULT false) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v jsonb:=_data->_field;
BEGIN
  IF v IS NULL OR jsonb_typeof(v)='null' THEN
    IF _required THEN RAISE EXCEPTION 'Champ requis : %',_field USING ERRCODE='22023'; END IF;
    RETURN NULL;
  END IF;
  IF jsonb_typeof(v)<>'number' THEN RAISE EXCEPTION 'Nombre attendu : %',_field USING ERRCODE='22023'; END IF;
  IF abs((v#>>'{}')::numeric)>=1e15 THEN RAISE EXCEPTION 'Nombre hors limites : %',_field USING ERRCODE='22023'; END IF;
  RETURN (v#>>'{}')::numeric;
END $$;

CREATE FUNCTION qerp_module_internal.eam_bool(_data jsonb,_field text,_default boolean) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v jsonb:=_data->_field;
BEGIN
  IF v IS NULL OR jsonb_typeof(v)='null' THEN RETURN _default; END IF;
  IF jsonb_typeof(v)<>'boolean' THEN RAISE EXCEPTION 'Oui / non attendu : %',_field USING ERRCODE='22023'; END IF;
  RETURN (v#>>'{}')::boolean;
END $$;

CREATE FUNCTION qerp_module_internal.eam_date(_data jsonb,_field text,_default date) RETURNS date
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE v jsonb:=_data->_field; d date;
BEGIN
  IF v IS NULL OR jsonb_typeof(v)='null' OR v='""'::jsonb THEN RETURN _default; END IF;
  IF jsonb_typeof(v)<>'string' OR (v#>>'{}') !~ '^\d{4}-\d{2}-\d{2}$' THEN
    RAISE EXCEPTION 'Date attendue (AAAA-MM-JJ) : %',_field USING ERRCODE='22023';
  END IF;
  BEGIN d:=(v#>>'{}')::date; EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'Date invalide : %',_field USING ERRCODE='22023'; END;
  RETURN d;
END $$;

CREATE FUNCTION qerp_module_internal.eam_choice(_data jsonb,_field text,_values text[],_default text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE s text:=qerp_module_internal.eam_text(_data,_field,40,_default IS NULL);
BEGIN
  s:=coalesce(s,_default);
  IF NOT (s=ANY(_values)) THEN RAISE EXCEPTION 'Valeur non admise pour % : %',_field,s USING ERRCODE='22023'; END IF;
  RETURN s;
END $$;

CREATE FUNCTION qerp_module_internal.eam_version(_data jsonb,_current integer) RETURNS void
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE v jsonb:=_data->'expected_version';
BEGIN
  IF v IS NULL OR jsonb_typeof(v)<>'number' THEN
    RAISE EXCEPTION 'Version attendue requise (expected_version)' USING ERRCODE='22023';
  END IF;
  IF (v#>>'{}')::numeric IS DISTINCT FROM _current::numeric THEN
    RAISE EXCEPTION 'Donnée modifiée entre-temps par un autre utilisateur : rechargez puis recommencez' USING ERRCODE='40001';
  END IF;
END $$;

CREATE FUNCTION qerp_module_internal.eam_require(_code text) RETURNS void
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.has_permission(auth.uid(),_code) IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit requis : % (%)',(SELECT c.label FROM public.erp_permission_catalog c WHERE c.code=_code),_code
      USING ERRCODE='42501';
  END IF;
END $$;

CREATE FUNCTION qerp_module_internal.eam_actor_name() RETURNS text
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce((SELECT nullif(btrim(p.full_name),'') FROM public.profiles p WHERE p.id=auth.uid()),auth.uid()::text)
$$;

CREATE FUNCTION qerp_module_internal.eam_log(_tenant uuid,_type text,_id uuid,_action text,_data jsonb DEFAULT '{}')
RETURNS void LANGUAGE sql SET search_path=pg_catalog,public AS $$
  INSERT INTO public.eam_events(tenant_id,object_type,object_id,action,actor_id,actor_name,data)
  VALUES (_tenant,_type,_id,_action,auth.uid(),qerp_module_internal.eam_actor_name(),coalesce(_data,'{}'))
$$;

CREATE FUNCTION qerp_module_internal.eam_next_number(_tenant uuid,_kind text) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  INSERT INTO public.ar_numbering_series(tenant_id,doc_type,prefix,format,next_number,reset_frequency)
  SELECT _tenant,_kind,CASE _kind WHEN 'eam_notification' THEN 'AVM-' ELSE 'OTM-' END,
         CASE _kind WHEN 'eam_notification' THEN 'AVM-YYYY-####' ELSE 'OTM-YYYY-####' END,1,'yearly'
  WHERE NOT EXISTS (SELECT 1 FROM public.ar_numbering_series s WHERE s.tenant_id=_tenant AND s.doc_type=_kind);
  RETURN public.next_document_number(_tenant,_kind,CURRENT_DATE);
END $$;

CREATE FUNCTION qerp_module_internal.eam_reference(_tenant uuid,_id uuid,_kind text) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
BEGIN
  IF _id IS NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.eam_references r WHERE r.tenant_id=_tenant AND r.id=_id AND r.kind=_kind AND r.active;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Référence % inconnue ou inactive dans la société',
      CASE _kind WHEN 'symptom' THEN 'de symptôme' WHEN 'cause' THEN 'de cause' ELSE 'de motif' END USING ERRCODE='QG050';
  END IF;
  RETURN _id;
END $$;

CREATE FUNCTION qerp_module_internal.eam_settings_of(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce((SELECT jsonb_build_object('release_second_person',s.release_second_person,'version',s.version)
                     FROM public.eam_settings s WHERE s.tenant_id=_tenant),
                  jsonb_build_object('release_second_person',true,'version',0))
$$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 5. Lectures.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_equipment_json(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',e.id,'code',e.code,'name',e.name,'model',e.model,'manufacturer_serial',e.manufacturer_serial,
      'asset_code',e.asset_code,'location',e.location,'condition',e.condition,'origin',e.origin,
      'functional_location_id',o.functional_location_id,'parent_equipment_id',o.parent_equipment_id,
      'criticality',o.criticality,'technical_status',o.technical_status,'object_version',coalesce(o.version,0))
    ORDER BY e.code,e.id),'[]')
  FROM public.inventory_equipment e
  LEFT JOIN public.eam_technical_objects o ON o.tenant_id=e.tenant_id AND o.equipment_id=e.id
  WHERE e.tenant_id=_tenant
$$;

CREATE FUNCTION qerp_module_internal.eam_notification_json(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT to_jsonb(n)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,
    'work_order_id',(SELECT w.id FROM public.eam_work_orders w WHERE w.tenant_id=n.tenant_id AND w.notification_id=n.id AND w.status<>'cancelled'),
    'work_order_number',(SELECT w.number FROM public.eam_work_orders w WHERE w.tenant_id=n.tenant_id AND w.notification_id=n.id AND w.status<>'cancelled'))
  FROM public.eam_notifications n JOIN public.inventory_equipment e ON e.tenant_id=n.tenant_id AND e.id=n.equipment_id
  WHERE n.tenant_id=_tenant AND n.id=_id
$$;

CREATE FUNCTION qerp_module_internal.eam_order_summary(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(w)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,
      'notification_number',n.number,
      'actual_hours',(SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c WHERE c.tenant_id=w.tenant_id AND c.work_order_id=w.id),
      'planned_hours',(SELECT coalesce(sum(o.planned_hours),0) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),
      'parts_value',(SELECT coalesce(sum(m.issued_value-m.returned_value),0) FROM public.eam_work_order_materials m WHERE m.tenant_id=w.tenant_id AND m.work_order_id=w.id))
    ORDER BY w.created_at DESC,w.id),'[]')
  FROM public.eam_work_orders w
  JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
  LEFT JOIN public.eam_notifications n ON n.tenant_id=w.tenant_id AND n.id=w.notification_id
  WHERE w.tenant_id=_tenant
$$;

CREATE FUNCTION qerp_module_internal.eam_order_detail(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE r jsonb;
BEGIN
  SELECT to_jsonb(w)-'tenant_id'||jsonb_build_object(
    'equipment_code',e.code,'equipment_name',e.name,'notification_number',n.number,
    'operations',coalesce((SELECT jsonb_agg(to_jsonb(o)-'tenant_id'||jsonb_build_object('actual_hours',
        (SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c WHERE c.tenant_id=o.tenant_id AND c.operation_id=o.id))
        ORDER BY o.seq) FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),'[]'),
    'materials',coalesce((SELECT jsonb_agg(to_jsonb(m)-'tenant_id'||jsonb_build_object('item_code',i.code,'item_name',i.name,'unit',i.unit,
        'warehouse_name',h.name,
        'available',(SELECT coalesce(sum(l.quantity_on_hand),0) FROM public.item_locations l
                      WHERE l.tenant_id=m.tenant_id AND l.item_id=m.item_id AND l.warehouse_id=m.warehouse_id))
        ORDER BY i.code,m.id)
      FROM public.eam_work_order_materials m JOIN public.items i ON i.id=m.item_id
      JOIN public.warehouses h ON h.id=m.warehouse_id
      WHERE m.tenant_id=w.tenant_id AND m.work_order_id=w.id),'[]'),
    'issues',coalesce((SELECT jsonb_agg(to_jsonb(x)-'tenant_id' ORDER BY x.created_at,x.id)
      FROM public.eam_work_order_issues x WHERE x.tenant_id=w.tenant_id AND x.work_order_id=w.id),'[]'),
    'confirmations',coalesce((SELECT jsonb_agg(to_jsonb(c)-'tenant_id' ORDER BY c.created_at,c.id)
      FROM public.eam_confirmations c WHERE c.tenant_id=w.tenant_id AND c.work_order_id=w.id),'[]'),
    'events',coalesce((SELECT jsonb_agg(to_jsonb(v)-'tenant_id' ORDER BY v.seq)
      FROM public.eam_events v WHERE v.tenant_id=w.tenant_id AND v.object_type='work_order' AND v.object_id=w.id),'[]'))
  INTO r
  FROM public.eam_work_orders w
  JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
  LEFT JOIN public.eam_notifications n ON n.tenant_id=w.tenant_id AND n.id=w.notification_id
  WHERE w.tenant_id=_tenant AND w.id=_id;
  IF r IS NULL THEN RAISE EXCEPTION 'Ordre de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN r;
END $$;

CREATE FUNCTION qerp_module_internal.eam_read(_tenant uuid,_action text,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; r jsonb;
BEGIN
  CASE _action
    WHEN 'read_setup' THEN
      PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
      RETURN jsonb_build_object('tenant_id',_tenant,'today',CURRENT_DATE,
        'settings',qerp_module_internal.eam_settings_of(_tenant),
        'permissions',(SELECT jsonb_object_agg(p.code,public.has_permission(auth.uid(),p.code))
                         FROM public.erp_permission_catalog p WHERE p.code LIKE 'maintenance.%'),
        'locations',coalesce((SELECT jsonb_agg(to_jsonb(l)-'tenant_id' ORDER BY l.code)
                                FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant),'[]'),
        'references',coalesce((SELECT jsonb_agg(to_jsonb(x)-'tenant_id' ORDER BY x.kind,x.code)
                                 FROM public.eam_references x WHERE x.tenant_id=_tenant),'[]'),
        'equipment',qerp_module_internal.eam_equipment_json(_tenant),
        'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'code',i.code,'name',i.name,'unit',i.unit) ORDER BY i.code)
                            FROM public.items i WHERE i.tenant_id=_tenant AND i.status='active' AND coalesce(i.item_type,'stock')='stock'),'[]'),
        'warehouses',coalesce((SELECT jsonb_agg(jsonb_build_object('id',h.id,'name',h.name) ORDER BY h.name)
                                 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.status='active'),'[]'));
    WHEN 'read_notifications' THEN
      PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
      RETURN jsonb_build_object('notifications',coalesce((SELECT jsonb_agg(qerp_module_internal.eam_notification_json(_tenant,n.id)
               ORDER BY n.reported_at DESC,n.id) FROM public.eam_notifications n WHERE n.tenant_id=_tenant),'[]'));
    WHEN 'read_orders' THEN
      PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
      RETURN jsonb_build_object('orders',qerp_module_internal.eam_order_summary(_tenant));
    WHEN 'read_order' THEN
      PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
      RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,qerp_module_internal.eam_uuid(_data,'id',true)));
    WHEN 'read_equipment' THEN
      PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
      _id:=qerp_module_internal.eam_uuid(_data,'id',true);
      SELECT jsonb_build_object(
        'equipment',(SELECT x FROM jsonb_array_elements(qerp_module_internal.eam_equipment_json(_tenant)) x WHERE x->>'id'=_id::text),
        'custody',coalesce((SELECT jsonb_agg(jsonb_build_object('version',h.version,'action',h.action,'occurred_on',h.occurred_on,
            'holder',h.holder,'location',h.location,'condition',h.condition,'reason',h.reason,'actor_name',h.actor_name) ORDER BY h.version DESC)
          FROM public.inventory_equipment_events h WHERE h.tenant_id=_tenant AND h.equipment_id=_id),'[]'),
        'notifications',coalesce((SELECT jsonb_agg(qerp_module_internal.eam_notification_json(_tenant,n.id) ORDER BY n.reported_at DESC)
          FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.equipment_id=_id),'[]'),
        'orders',coalesce((SELECT jsonb_agg(o) FROM jsonb_array_elements(qerp_module_internal.eam_order_summary(_tenant)) o
          WHERE o->>'equipment_id'=_id::text),'[]'))
      INTO r;
      IF r->'equipment' IS NULL OR r->'equipment'='null'::jsonb THEN
        RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501';
      END IF;
      RETURN r;
    ELSE RAISE EXCEPTION 'Lecture inconnue : %',_action USING ERRCODE='22023';
  END CASE;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 6. Données de base et paramètres.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_save_settings(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE s public.eam_settings%ROWTYPE; _flag boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['release_second_person','expected_version']);
  _flag:=qerp_module_internal.eam_bool(_data,'release_second_person',true);
  SELECT * INTO s FROM public.eam_settings x WHERE x.tenant_id=_tenant FOR UPDATE;
  IF FOUND THEN
    PERFORM qerp_module_internal.eam_version(_data,s.version);
    UPDATE public.eam_settings SET release_second_person=_flag,version=version+1,updated_at=now(),updated_by=auth.uid()
     WHERE tenant_id=_tenant;
  ELSE
    PERFORM qerp_module_internal.eam_version(_data,0);
    INSERT INTO public.eam_settings(tenant_id,release_second_person,updated_by) VALUES (_tenant,_flag,auth.uid());
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save',jsonb_build_object('release_second_person',_flag));
  RETURN jsonb_build_object('settings',qerp_module_internal.eam_settings_of(_tenant));
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_location(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _parent uuid; _row public.eam_functional_locations%ROWTYPE; _walk uuid; _depth integer:=0;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','parent_id','active']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  _parent:=qerp_module_internal.eam_uuid(_data,'parent_id');
  IF _parent IS NOT NULL THEN
    PERFORM 1 FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_parent;
    IF NOT FOUND THEN RAISE EXCEPTION 'Emplacement parent introuvable dans la société' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _id IS NULL THEN
    INSERT INTO public.eam_functional_locations(tenant_id,code,name,parent_id,active)
    VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',40,true),qerp_module_internal.eam_text(_data,'name',200,true),
            _parent,qerp_module_internal.eam_bool(_data,'active',true))
    RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Emplacement introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF _data ? 'code' AND upper(qerp_module_internal.eam_text(_data,'code',40,true))<>upper(_row.code) THEN
      RAISE EXCEPTION 'Le code d''un emplacement ne change pas : créez-en un autre' USING ERRCODE='QG050';
    END IF;
    -- Refuse une boucle : le nouveau parent ne peut pas descendre de l'emplacement.
    _walk:=_parent;
    WHILE _walk IS NOT NULL LOOP
      IF _walk=_id THEN RAISE EXCEPTION 'Hiérarchie en boucle refusée' USING ERRCODE='QG050'; END IF;
      _depth:=_depth+1;
      IF _depth>50 THEN RAISE EXCEPTION 'Hiérarchie trop profonde (50 niveaux au plus)' USING ERRCODE='QG050'; END IF;
      SELECT l.parent_id INTO _walk FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_walk;
    END LOOP;
    UPDATE public.eam_functional_locations SET name=qerp_module_internal.eam_text(_data,'name',200,true),parent_id=_parent,
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'location',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'name',_row.name,'parent_id',_row.parent_id,'active',_row.active));
  RETURN jsonb_build_object('location',to_jsonb(_row)-'tenant_id');
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_object(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _eq uuid; _parent uuid; _location uuid; _row public.eam_technical_objects%ROWTYPE; _walk uuid; _depth integer:=0;
  _criticality text; _status text; _exists boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','expected_version','functional_location_id',
    'parent_equipment_id','criticality','technical_status']);
  _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
  PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_eq;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  _location:=qerp_module_internal.eam_uuid(_data,'functional_location_id');
  IF _location IS NOT NULL THEN
    PERFORM 1 FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_location AND l.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Emplacement fonctionnel inconnu ou inactif' USING ERRCODE='QG050'; END IF;
  END IF;
  _parent:=qerp_module_internal.eam_uuid(_data,'parent_equipment_id');
  IF _parent IS NOT NULL THEN
    PERFORM 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_parent;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'L''équipement parent doit d''abord être décrit en maintenance' USING ERRCODE='QG050';
    END IF;
    _walk:=_parent;
    WHILE _walk IS NOT NULL LOOP
      IF _walk=_eq THEN RAISE EXCEPTION 'Hiérarchie en boucle refusée' USING ERRCODE='QG050'; END IF;
      _depth:=_depth+1;
      IF _depth>50 THEN RAISE EXCEPTION 'Hiérarchie trop profonde (50 niveaux au plus)' USING ERRCODE='QG050'; END IF;
      SELECT o.parent_equipment_id INTO _walk FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_walk;
    END LOOP;
  END IF;
  _criticality:=qerp_module_internal.eam_choice(_data,'criticality',ARRAY['low','medium','high'],'medium');
  _status:=qerp_module_internal.eam_choice(_data,'technical_status',ARRAY['in_service','out_of_service','decommissioned'],'in_service');
  SELECT * INTO _row FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq FOR UPDATE;
  _exists:=FOUND;
  PERFORM qerp_module_internal.eam_version(_data,CASE WHEN _exists THEN _row.version ELSE 0 END);
  IF _exists THEN
    UPDATE public.eam_technical_objects SET functional_location_id=_location,parent_equipment_id=_parent,criticality=_criticality,
      technical_status=_status,version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND equipment_id=_eq RETURNING * INTO _row;
  ELSE
    INSERT INTO public.eam_technical_objects(tenant_id,equipment_id,functional_location_id,parent_equipment_id,criticality,technical_status)
    VALUES (_tenant,_eq,_location,_parent,_criticality,_status) RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_eq,CASE WHEN _exists THEN 'update' ELSE 'create' END,
    jsonb_build_object('functional_location_id',_location,'parent_equipment_id',_parent,'criticality',_criticality,'technical_status',_status));
  RETURN jsonb_build_object('object',to_jsonb(_row)-'tenant_id');
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_reference(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_references%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','kind','code','label','active']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NULL THEN
    INSERT INTO public.eam_references(tenant_id,kind,code,label,active)
    VALUES (_tenant,qerp_module_internal.eam_choice(_data,'kind',ARRAY['symptom','cause','rejection_reason'],NULL),
            qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'label',200,true),
            qerp_module_internal.eam_bool(_data,'active',true))
    RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_references r WHERE r.tenant_id=_tenant AND r.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Référence introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF (_data ? 'kind' AND qerp_module_internal.eam_text(_data,'kind',40)<>_row.kind)
       OR (_data ? 'code' AND upper(qerp_module_internal.eam_text(_data,'code',30,true))<>upper(_row.code)) THEN
      RAISE EXCEPTION 'Le type et le code d''une référence ne changent pas : désactivez-la et créez-en une autre' USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_references SET label=qerp_module_internal.eam_text(_data,'label',200,true),
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'reference',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('kind',_row.kind,'code',_row.code,'label',_row.label,'active',_row.active));
  RETURN jsonb_build_object('reference',to_jsonb(_row)-'tenant_id');
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 7. Notifications.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_notify(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _eq uuid; _location uuid; _observed timestamptz; _id uuid:=gen_random_uuid(); _number text; _raw jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.notify');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','title','description','priority','observed_at','symptom_id']);
  _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
  PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_eq;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  SELECT o.functional_location_id INTO _location FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq;
  _raw:=_data->'observed_at';
  IF _raw IS NULL OR jsonb_typeof(_raw)='null' THEN _observed:=now();
  ELSIF jsonb_typeof(_raw)<>'string' THEN RAISE EXCEPTION 'Date de constat invalide' USING ERRCODE='22023';
  ELSE
    BEGIN _observed:=(_raw#>>'{}')::timestamptz; EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'Date de constat invalide' USING ERRCODE='22023'; END;
  END IF;
  IF _observed>now()+interval '5 minutes' THEN
    RAISE EXCEPTION 'La date de constat ne peut pas être dans le futur' USING ERRCODE='QG050';
  END IF;
  _number:=qerp_module_internal.eam_next_number(_tenant,'eam_notification');
  INSERT INTO public.eam_notifications(id,tenant_id,number,equipment_id,functional_location_id,title,description,priority,symptom_id,
    observed_at,reported_by,reported_by_name)
  VALUES (_id,_tenant,_number,_eq,_location,qerp_module_internal.eam_text(_data,'title',200,true),
    qerp_module_internal.eam_text(_data,'description',4000),
    qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],'medium'),
    qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'symptom_id'),'symptom'),
    _observed,auth.uid(),qerp_module_internal.eam_actor_name());
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_id,'create',jsonb_build_object('number',_number,'equipment_id',_eq));
  RETURN jsonb_build_object('notification',qerp_module_internal.eam_notification_json(_tenant,_id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_qualify_notification(_tenant uuid,_data jsonb,_reject boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _n public.eam_notifications%ROWTYPE; _reason text; _reason_id uuid; _label text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  IF _reject THEN
    PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','reason','reason_id']);
  ELSE
    PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','priority','symptom_id','cause_id']);
  END IF;
  _id:=qerp_module_internal.eam_uuid(_data,'id',true);
  SELECT * INTO _n FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Notification introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_n.version);
  IF _n.status NOT IN ('new','qualified') THEN
    RAISE EXCEPTION 'Notification % : seule une notification nouvelle ou qualifiée peut être traitée',_n.number USING ERRCODE='QG050';
  END IF;
  IF _reject THEN
    _reason_id:=qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'reason_id'),'rejection_reason');
    SELECT r.label INTO _label FROM public.eam_references r WHERE r.tenant_id=_tenant AND r.id=_reason_id;
    _reason:=coalesce(qerp_module_internal.eam_text(_data,'reason',1000),_label);
    IF _reason IS NULL THEN RAISE EXCEPTION 'Motif du refus obligatoire' USING ERRCODE='QG050'; END IF;
    IF _label IS NOT NULL AND _reason<>_label THEN _reason:=_label||' — '||_reason; END IF;
    UPDATE public.eam_notifications SET status='rejected',rejection_reason=left(_reason,1000),qualified_by=auth.uid(),qualified_at=now(),
      version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_id;
    PERFORM qerp_module_internal.eam_log(_tenant,'notification',_id,'reject',jsonb_build_object('reason',_reason));
  ELSE
    UPDATE public.eam_notifications SET status='qualified',
      priority=qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],_n.priority),
      symptom_id=CASE WHEN _data ? 'symptom_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'symptom_id'),'symptom') ELSE _n.symptom_id END,
      cause_id=CASE WHEN _data ? 'cause_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'cause_id'),'cause') ELSE _n.cause_id END,
      qualified_by=auth.uid(),qualified_at=now(),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id;
    PERFORM qerp_module_internal.eam_log(_tenant,'notification',_id,'qualify','{}');
  END IF;
  RETURN jsonb_build_object('notification',qerp_module_internal.eam_notification_json(_tenant,_id));
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 8. Ordres de travail.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_lock_order(_tenant uuid,_data jsonb,_states text[]) RETURNS public.eam_work_orders
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE;
BEGIN
  SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_w.version);
  IF NOT (_w.status=ANY(_states)) THEN
    RAISE EXCEPTION 'Ordre % au statut « % » : action impossible',_w.number,
      CASE _w.status WHEN 'draft' THEN 'brouillon' WHEN 'released' THEN 'libéré' WHEN 'in_progress' THEN 'en cours'
        WHEN 'technically_closed' THEN 'clôturé techniquement' ELSE 'annulé' END USING ERRCODE='QG050';
  END IF;
  RETURN _w;
END $$;

CREATE FUNCTION qerp_module_internal.eam_create_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _n public.eam_notifications%ROWTYPE; _id uuid:=gen_random_uuid(); _number text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['notification_id','expected_version','title','planned_start']);
  SELECT * INTO _n FROM public.eam_notifications n
   WHERE n.tenant_id=_tenant AND n.id=qerp_module_internal.eam_uuid(_data,'notification_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Notification introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_n.version);
  IF _n.status NOT IN ('new','qualified') THEN
    RAISE EXCEPTION 'Notification % : un ordre ne se crée que depuis une notification nouvelle ou qualifiée',_n.number USING ERRCODE='QG050';
  END IF;
  _number:=qerp_module_internal.eam_next_number(_tenant,'eam_work_order');
  INSERT INTO public.eam_work_orders(id,tenant_id,number,notification_id,equipment_id,functional_location_id,title,description,priority,
    planned_start,cause_id,created_by,created_by_name)
  VALUES (_id,_tenant,_number,_n.id,_n.equipment_id,_n.functional_location_id,
    coalesce(qerp_module_internal.eam_text(_data,'title',200),_n.title),_n.description,_n.priority,
    qerp_module_internal.eam_date(_data,'planned_start',NULL),_n.cause_id,auth.uid(),qerp_module_internal.eam_actor_name());
  UPDATE public.eam_notifications SET status='converted',qualified_by=coalesce(qualified_by,auth.uid()),
    qualified_at=coalesce(qualified_at,now()),version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_n.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_n.id,'convert',jsonb_build_object('work_order_id',_id,'number',_number));
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_id,'create',jsonb_build_object('number',_number,'notification',_n.number));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _seq integer:=0; _item public.items%ROWTYPE; _wh uuid; _qty numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','title','description','priority','planned_start',
    'operations','materials']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft']);
  IF jsonb_typeof(coalesce(_data->'operations','[]'))<>'array' OR jsonb_typeof(coalesce(_data->'materials','[]'))<>'array' THEN
    RAISE EXCEPTION 'Opérations et pièces attendues sous forme de listes' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(coalesce(_data->'operations','[]'))>100 OR jsonb_array_length(coalesce(_data->'materials','[]'))>100 THEN
    RAISE EXCEPTION 'Cent opérations et cent pièces au plus par ordre' USING ERRCODE='22023';
  END IF;
  UPDATE public.eam_work_orders SET
    title=coalesce(qerp_module_internal.eam_text(_data,'title',200),_w.title),
    description=CASE WHEN _data ? 'description' THEN qerp_module_internal.eam_text(_data,'description',4000) ELSE _w.description END,
    priority=qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],_w.priority),
    planned_start=CASE WHEN _data ? 'planned_start' THEN qerp_module_internal.eam_date(_data,'planned_start',NULL) ELSE _w.planned_start END,
    version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  IF _data ? 'operations' THEN
    DELETE FROM public.eam_work_order_operations WHERE tenant_id=_tenant AND work_order_id=_w.id;
    FOR _line IN SELECT x FROM jsonb_array_elements(_data->'operations') x LOOP
      IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Opération invalide' USING ERRCODE='22023'; END IF;
      PERFORM qerp_module_internal.eam_only(_line,ARRAY['description','planned_hours']);
      _seq:=_seq+1;
      INSERT INTO public.eam_work_order_operations(tenant_id,work_order_id,seq,description,planned_hours)
      VALUES (_tenant,_w.id,_seq,qerp_module_internal.eam_text(_line,'description',500,true),
              coalesce(qerp_module_internal.eam_number(_line,'planned_hours'),0));
    END LOOP;
  END IF;
  IF _data ? 'materials' THEN
    DELETE FROM public.eam_work_order_materials WHERE tenant_id=_tenant AND work_order_id=_w.id;
    FOR _line IN SELECT x FROM jsonb_array_elements(_data->'materials') x LOOP
      IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Pièce invalide' USING ERRCODE='22023'; END IF;
      PERFORM qerp_module_internal.eam_only(_line,ARRAY['item_id','warehouse_id','planned_quantity']);
      SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=qerp_module_internal.eam_uuid(_line,'item_id',true);
      IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
      IF _item.status IS DISTINCT FROM 'active' OR coalesce(_item.item_type,'stock')<>'stock' THEN
        RAISE EXCEPTION 'Article % : seule une pièce stockée et active peut être prévue',_item.code USING ERRCODE='QG050';
      END IF;
      _wh:=qerp_module_internal.eam_uuid(_line,'warehouse_id',true);
      PERFORM 1 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.id=_wh AND h.status='active';
      IF NOT FOUND THEN RAISE EXCEPTION 'Dépôt inconnu ou inactif dans la société' USING ERRCODE='QG050'; END IF;
      _qty:=qerp_module_internal.eam_number(_line,'planned_quantity',true);
      IF _qty<=0 THEN RAISE EXCEPTION 'Quantité prévue positive requise (article %)',_item.code USING ERRCODE='QG050'; END IF;
      BEGIN
        INSERT INTO public.eam_work_order_materials(tenant_id,work_order_id,item_id,warehouse_id,planned_quantity)
        VALUES (_tenant,_w.id,_item.id,_wh,_qty);
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'Article % prévu deux fois dans le même dépôt',_item.code USING ERRCODE='QG050';
      END;
    END LOOP;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'update','{}');
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_release_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.release');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft']);
  IF (qerp_module_internal.eam_settings_of(_tenant)->>'release_second_person')::boolean AND _w.created_by=auth.uid() THEN
    RAISE EXCEPTION 'Séparation des tâches : l''auteur de l''ordre % ne peut pas le libérer',_w.number USING ERRCODE='QG050';
  END IF;
  PERFORM 1 FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre % sans opération : préparez au moins une opération',_w.number USING ERRCODE='QG050'; END IF;
  UPDATE public.eam_work_orders SET status='released',released_by=auth.uid(),released_at=now(),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'release','{}');
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- Sortie (_return=false) ou retour de pièces. Un mouvement de stock par ligne, rattaché à l'ordre ; Stocks garde la
-- valorisation (coût moyen) et la comptabilisation (on_stock_movement_je, sortie = variation / stock).
CREATE FUNCTION qerp_module_internal.eam_move_parts(_tenant uuid,_data jsonb,_return boolean) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _m public.eam_work_order_materials%ROWTYPE; _qty numeric; _cost numeric;
  _date date; _movement uuid; _seen uuid[]:='{}'; _item public.items%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','movement_date','lines']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,CASE WHEN _return THEN ARRAY['in_progress'] ELSE ARRAY['released','in_progress'] END);
  _date:=qerp_module_internal.eam_date(_data,'movement_date',CURRENT_DATE);
  IF _date>CURRENT_DATE THEN RAISE EXCEPTION 'La date du mouvement ne peut pas être dans le futur' USING ERRCODE='QG050'; END IF;
  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'lines') NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Une à cent lignes de pièces requises' USING ERRCODE='22023';
  END IF;
  FOR _line IN SELECT x FROM jsonb_array_elements(_data->'lines') x LOOP
    IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Ligne de pièce invalide' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_line,ARRAY['material_id','quantity']);
    SELECT * INTO _m FROM public.eam_work_order_materials m
     WHERE m.tenant_id=_tenant AND m.work_order_id=_w.id AND m.id=qerp_module_internal.eam_uuid(_line,'material_id',true) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Pièce non prévue sur l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
    IF _m.id=ANY(_seen) THEN RAISE EXCEPTION 'Même pièce citée deux fois' USING ERRCODE='QG050'; END IF;
    _seen:=_seen||_m.id;
    _qty:=qerp_module_internal.eam_number(_line,'quantity',true);
    IF _qty<=0 OR round(_qty,2)<>_qty THEN RAISE EXCEPTION 'Quantité positive à deux décimales au plus requise' USING ERRCODE='QG050'; END IF;
    PERFORM public.lock_inventory_scope(_tenant,ARRAY[_m.warehouse_id],ARRAY[_m.item_id]);
    SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=_m.item_id;
    IF _return THEN
      IF _qty>_m.issued_quantity-_m.returned_quantity THEN
        RAISE EXCEPTION 'Article % : retour supérieur à la quantité sortie non retournée (%)',_item.code,
          _m.issued_quantity-_m.returned_quantity USING ERRCODE='QG050';
      END IF;
      -- Un retour revient au coût moyen de ses sorties : la valeur rendue ne dépasse jamais la valeur sortie.
      _cost:=CASE WHEN _m.issued_quantity>0 THEN round(_m.issued_value/_m.issued_quantity,4) ELSE 0 END;
    ELSE
      _cost:=coalesce(_item.average_cost,0);
    END IF;
    _movement:=gen_random_uuid();
    INSERT INTO public.stock_movements(id,tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,
      reference_type,reference_id,created_by,status,reason)
    VALUES (_movement,_tenant,_m.item_id,CASE WHEN _return THEN 'maintenance_return' ELSE 'maintenance_issue' END,
      CASE WHEN _return THEN _qty ELSE -_qty END,_cost,_m.warehouse_id,_date,'eam_work_order',_w.id,auth.uid(),'posted',
      'Maintenance '||_w.number);
    INSERT INTO public.eam_work_order_issues(tenant_id,work_order_id,material_id,kind,quantity,unit_cost,movement_date,stock_movement_id,created_by)
    VALUES (_tenant,_w.id,_m.id,CASE WHEN _return THEN 'return' ELSE 'issue' END,_qty,_cost,_date,_movement,auth.uid());
    IF _return THEN
      UPDATE public.eam_work_order_materials SET returned_quantity=returned_quantity+_qty,
        returned_value=least(issued_value,returned_value+round(_qty*_cost,4)) WHERE id=_m.id;
    ELSE
      UPDATE public.eam_work_order_materials SET issued_quantity=issued_quantity+_qty,issued_value=issued_value+round(_qty*_cost,4)
       WHERE id=_m.id;
    END IF;
  END LOOP;
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,CASE WHEN _return THEN 'return_parts' ELSE 'issue_parts' END,
    jsonb_build_object('lines',_data->'lines','movement_date',_date));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_confirm(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _op uuid; _hours numeric; _date date;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','operation_id','work_date','hours','technician_name','final','notes']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['released','in_progress']);
  _op:=qerp_module_internal.eam_uuid(_data,'operation_id');
  IF _op IS NOT NULL THEN
    PERFORM 1 FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id AND o.id=_op;
    IF NOT FOUND THEN RAISE EXCEPTION 'Opération étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
  END IF;
  -- Le temps réel est toujours saisi : il n'est jamais recopié depuis le temps prévu.
  _hours:=qerp_module_internal.eam_number(_data,'hours',true);
  IF _hours<=0 OR _hours>24 OR round(_hours,2)<>_hours THEN
    RAISE EXCEPTION 'Durée réelle entre 0,01 et 24 heures requise' USING ERRCODE='QG050';
  END IF;
  _date:=qerp_module_internal.eam_date(_data,'work_date',CURRENT_DATE);
  IF _date>CURRENT_DATE THEN RAISE EXCEPTION 'La date des travaux ne peut pas être dans le futur' USING ERRCODE='QG050'; END IF;
  INSERT INTO public.eam_confirmations(tenant_id,work_order_id,operation_id,work_date,hours,is_final,technician_name,notes,created_by,created_by_name)
  VALUES (_tenant,_w.id,_op,_date,_hours,qerp_module_internal.eam_bool(_data,'final',false),
    coalesce(qerp_module_internal.eam_text(_data,'technician_name',200),qerp_module_internal.eam_actor_name()),
    qerp_module_internal.eam_text(_data,'notes',2000),auth.uid(),qerp_module_internal.eam_actor_name());
  UPDATE public.eam_work_orders SET status='in_progress',started_at=coalesce(started_at,now()),version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'confirm',
    jsonb_build_object('hours',_hours,'final',qerp_module_internal.eam_bool(_data,'final',false),'work_date',_date));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_reverse_confirmation(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _c public.eam_confirmations%ROWTYPE; _reason text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.execute');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','confirmation_id','reason']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['in_progress']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  SELECT * INTO _c FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id
     AND c.id=qerp_module_internal.eam_uuid(_data,'confirmation_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Confirmation étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
  IF _c.reversal_of IS NOT NULL OR EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=_tenant AND r.reversal_of=_c.id) THEN
    RAISE EXCEPTION 'Confirmation déjà contre-passée ou elle-même une contre-passation' USING ERRCODE='QG050';
  END IF;
  INSERT INTO public.eam_confirmations(tenant_id,work_order_id,operation_id,work_date,hours,is_final,technician_name,notes,reversal_of,
    created_by,created_by_name)
  VALUES (_tenant,_w.id,_c.operation_id,_c.work_date,-_c.hours,false,_c.technician_name,'Contre-passation : '||_reason,_c.id,
    auth.uid(),qerp_module_internal.eam_actor_name());
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'reverse_confirmation',jsonb_build_object('confirmation_id',_c.id,'reason',_reason));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_close_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _notes text; _cause uuid; _condition text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.close');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','closing_notes','cause_id','equipment_condition']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['in_progress']);
  -- Clôture technique seulement : il faut une confirmation finale encore valable (non contre-passée).
  PERFORM 1 FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id AND c.is_final AND c.reversal_of IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=_tenant AND r.reversal_of=c.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre % : confirmation finale requise avant la clôture technique',_w.number USING ERRCODE='QG050'; END IF;
  _notes:=qerp_module_internal.eam_text(_data,'closing_notes',4000,true);
  _cause:=CASE WHEN _data ? 'cause_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'cause_id'),'cause') ELSE _w.cause_id END;
  _condition:=qerp_module_internal.eam_choice(_data,'equipment_condition',ARRAY['serviceable','degraded','unserviceable'],NULL);
  UPDATE public.eam_work_orders SET status='technically_closed',closed_by=auth.uid(),closed_at=now(),closing_notes=_notes,cause_id=_cause,
    equipment_condition=_condition,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'close_technical',
    jsonb_build_object('equipment_condition',_condition,'cause_id',_cause));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_cancel_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _reason text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','reason']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft','released']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  IF EXISTS (SELECT 1 FROM public.eam_work_order_issues x WHERE x.tenant_id=_tenant AND x.work_order_id=_w.id)
     OR EXISTS (SELECT 1 FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id) THEN
    RAISE EXCEPTION 'Ordre % : pièces sorties ou temps saisis, annulation impossible',_w.number USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_work_orders SET status='cancelled',cancelled_by=auth.uid(),cancelled_at=now(),cancel_reason=_reason,
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  -- La notification redevient disponible pour un autre ordre.
  UPDATE public.eam_notifications SET status='qualified',version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.notification_id AND status='converted';
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'cancel',jsonb_build_object('reason',_reason));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 9. Point d'entrée unique, nuage (PostgREST rpc) et sur site (API Java).
--    Écritures : expected_tenant_id (société affichée) et request_id (idempotence) obligatoires.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.maintenance(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
/* company_module_guard : contrôle du module dans le corps */
DECLARE
  _actor uuid:=auth.uid(); _tenant uuid; _key uuid; _hash bytea;
  _saved qerp_module_internal.eam_requests%ROWTYPE; _reply jsonb;
BEGIN
  SELECT p.tenant_id INTO _tenant FROM public.profiles p WHERE p.id=_actor FOR SHARE;
  IF _actor IS NULL OR _tenant IS NULL THEN RAISE EXCEPTION 'Société active requise' USING ERRCODE='42501'; END IF;
  IF _data IS NULL OR jsonb_typeof(_data)<>'object' THEN RAISE EXCEPTION 'Objet de données requis' USING ERRCODE='22023'; END IF;
  IF _action IS NULL OR _action !~ '^[a-z_]{1,40}$' THEN RAISE EXCEPTION 'Action inconnue' USING ERRCODE='22023'; END IF;
  IF (_action NOT LIKE 'read%' OR _data ? 'expected_tenant_id')
     AND qerp_module_internal.eam_uuid(_data,'expected_tenant_id') IS DISTINCT FROM _tenant THEN
    RAISE EXCEPTION 'La société active a changé : rechargez la page' USING ERRCODE='42501';
  END IF;
  -- Tient la ligne d'activation : une désactivation concurrente attend la fin de l'opération.
  PERFORM 1 FROM public.tenant_modules m WHERE m.tenant_id=_tenant AND m.module_name='Maintenance' FOR SHARE;
  PERFORM public.require_company_module('Maintenance');
  IF NOT public.can_access_alert_module('Maintenance') THEN
    RAISE EXCEPTION 'Accès Maintenance requis' USING ERRCODE='42501';
  END IF;
  _data:=_data-'expected_tenant_id';
  IF _action LIKE 'read%' THEN RETURN qerp_module_internal.eam_read(_tenant,_action,_data); END IF;

  _key:=qerp_module_internal.eam_uuid(_data,'request_id',true);
  _data:=_data-'request_id';
  PERFORM pg_advisory_xact_lock(hashtextextended('eam-request:'||_tenant::text||':'||_key::text,0));
  _hash:=sha256(convert_to(jsonb_build_array(_action,_data)::text,'UTF8'));
  SELECT r.* INTO _saved FROM qerp_module_internal.eam_requests r WHERE r.tenant_id=_tenant AND r.request_id=_key;
  IF FOUND THEN
    IF _saved.actor_id<>_actor THEN RAISE EXCEPTION 'Référence de requête indisponible' USING ERRCODE='42501'; END IF;
    IF _saved.request_hash<>_hash THEN
      RAISE EXCEPTION 'Une requête déjà enregistrée ne peut pas changer' USING ERRCODE='22023';
    END IF;
    RETURN _saved.response;
  END IF;

  _reply:=CASE _action
    WHEN 'save_settings' THEN qerp_module_internal.eam_save_settings(_tenant,_data)
    WHEN 'save_location' THEN qerp_module_internal.eam_save_location(_tenant,_data)
    WHEN 'save_object' THEN qerp_module_internal.eam_save_object(_tenant,_data)
    WHEN 'save_reference' THEN qerp_module_internal.eam_save_reference(_tenant,_data)
    WHEN 'notify' THEN qerp_module_internal.eam_notify(_tenant,_data)
    WHEN 'qualify_notification' THEN qerp_module_internal.eam_qualify_notification(_tenant,_data,false)
    WHEN 'reject_notification' THEN qerp_module_internal.eam_qualify_notification(_tenant,_data,true)
    WHEN 'create_order' THEN qerp_module_internal.eam_create_order(_tenant,_data)
    WHEN 'save_order' THEN qerp_module_internal.eam_save_order(_tenant,_data)
    WHEN 'release_order' THEN qerp_module_internal.eam_release_order(_tenant,_data)
    WHEN 'issue_parts' THEN qerp_module_internal.eam_move_parts(_tenant,_data,false)
    WHEN 'return_parts' THEN qerp_module_internal.eam_move_parts(_tenant,_data,true)
    WHEN 'confirm' THEN qerp_module_internal.eam_confirm(_tenant,_data)
    WHEN 'reverse_confirmation' THEN qerp_module_internal.eam_reverse_confirmation(_tenant,_data)
    WHEN 'close_technical' THEN qerp_module_internal.eam_close_order(_tenant,_data)
    WHEN 'cancel_order' THEN qerp_module_internal.eam_cancel_order(_tenant,_data)
  END;
  IF _reply IS NULL THEN RAISE EXCEPTION 'Action inconnue : %',_action USING ERRCODE='22023'; END IF;
  INSERT INTO qerp_module_internal.eam_requests(tenant_id,request_id,actor_id,request_hash,response)
  VALUES (_tenant,_key,_actor,_hash,_reply);
  RETURN _reply;
END $function$;
REVOKE ALL ON FUNCTION public.maintenance(text,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.maintenance(text,jsonb) TO authenticated;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;

SELECT public.install_tenant_isolation_triggers();
