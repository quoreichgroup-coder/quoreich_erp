-- VS-01 initial increment: shared sites and BOM drafts. No stock or productive approval.
CREATE OR REPLACE FUNCTION public.company_module_catalog() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
SELECT jsonb_object_agg(x->>'code',x) FROM jsonb_array_elements($catalog$[{"code":"GL","label":"Grand livre","description":"Comptabilité générale, plans de comptes et écritures comptables.","icon":"BookOpen","dependencies":[],"aliases":["General Ledger","GeneralLedger","Comptabilité générale"],"settingsPath":"/journal/settings"},{"code":"AR","label":"Comptes clients","description":"Facturation clients, encaissements et suivi des créances.","icon":"ArrowDownLeft","dependencies":["GL"],"aliases":["Accounts Receivable","AccountsReceivable","Receivables"],"settingsPath":"/receivables/settings"},{"code":"AP","label":"Comptes fournisseurs","description":"Factures fournisseurs, règlements et suivi des dettes.","icon":"ArrowUpRight","dependencies":["GL"],"aliases":["Accounts Payable","AccountsPayable","Payables"],"settingsPath":"/payables/settings"},{"code":"Treasury","label":"Trésorerie","description":"Comptes bancaires, rapprochements et prévisions de trésorerie.","icon":"Wallet","dependencies":["GL"],"aliases":["Cash Management"],"settingsPath":"/treasury/settings"},{"code":"FixedAssets","label":"Immobilisations","description":"Registre des immobilisations, amortissements et comptabilisation.","icon":"Landmark","dependencies":["GL"],"aliases":["Fixed Assets","Assets"],"settingsPath":"/assets/settings"},{"code":"Reporting","label":"Centre de rapports","description":"États financiers, analyses et cockpits de pilotage.","icon":"BarChart3","dependencies":["GL"],"aliases":["Reporting Center","Financial Reporting","Reports"],"settingsPath":"/settings?tab=document-templates"},{"code":"Admin","label":"Administration","description":"Société, utilisateurs, rôles et paramètres de la plateforme.","icon":"Settings","dependencies":[],"aliases":["Administration"],"settingsPath":"/settings?tab=company"},{"code":"Budget","label":"Budget et prévisions","description":"Budgets, prévisions et analyse des écarts.","icon":"Target","dependencies":["GL","Reporting"],"aliases":["Budget & Forecast","Budget and Forecast","Budget & Forecasting"],"settingsPath":"/budget/settings"},{"code":"Compliance","label":"Conformité","description":"Contrôles internes, obligations de conformité et pistes d’audit.","icon":"Shield","dependencies":["GL","Admin"],"aliases":[],"settingsPath":"/compliance/settings"},{"code":"ProjectAccounting","label":"Comptabilité de projets","description":"Coûts des projets, revenus et travaux en cours.","icon":"FolderKanban","dependencies":["GL","AR","AP"],"aliases":["Project Accounting","Projects","Projets"],"settingsPath":"/projects/settings"},{"code":"RiskManagement","label":"Gestion des risques","description":"Évaluation des risques financiers et suivi des risques opérationnels.","icon":"AlertTriangle","dependencies":["GL","Reporting"],"aliases":["Risk Management","Risks","Risk"],"settingsPath":"/risk/settings"},{"code":"Procurement","label":"Approvisionnement","description":"Demandes d’achat, commandes et relations fournisseurs.","icon":"ShoppingCart","dependencies":["AP"],"aliases":["Purchasing"],"settingsPath":"/procurement/settings"},{"code":"Inventory","label":"Gestion des stocks","description":"Articles, entrepôts, mouvements et valorisation des stocks.","icon":"Package","dependencies":["GL"],"aliases":["Inventory Control","Stock Management"],"settingsPath":"/inventory/settings"},{"code":"Sales","label":"Commandes de vente","description":"Devis, commandes, livraisons et facturation des ventes.","icon":"ShoppingBag","dependencies":["GL","AR"],"aliases":["Sales Orders","SalesOrders"],"settingsPath":"/sales/settings"},{"code":"Expenses","label":"Notes de frais","description":"Dépenses des collaborateurs, remboursements et règles de frais.","icon":"Receipt","dependencies":["GL","AP"],"aliases":["Expense Management","ExpenseManagement","Expense"],"settingsPath":"/expenses/settings"},{"code":"HR","label":"RH et paie","description":"Collaborateurs, temps, absences et traitement de la paie.","icon":"UsersRound","dependencies":["GL"],"aliases":["Human Resources","HumanResources","Payroll","HR & Payroll","HR and Payroll"],"settingsPath":"/hr/settings"},{"code":"CRM","label":"CRM","description":"Contacts, opportunités commerciales et activités clients.","icon":"Handshake","dependencies":[],"aliases":["Customer Relationship Management"],"settingsPath":"/crm/settings"},{"code":"Production","label":"Production","description":"Nomenclatures de fabrication et préparation de la production.","icon":"Blocks","dependencies":["Inventory"],"aliases":["PP"],"settingsPath":"/production"},{"code":"Maintenance","label":"Maintenance (en développement)","description":"Équipements, emplacements fonctionnels, demandes et ordres de travail de maintenance.","icon":"Wrench","dependencies":["GL","Inventory"],"aliases":["EAM","Enterprise Asset Management","Maintenance industrielle"],"settingsPath":"/maintenance/settings"}]$catalog$::jsonb) x;
$fn$;

INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('production.read','production','read','Consulter les nomenclatures'),
 ('production.manage','production','manage','Préparer les nomenclatures'),
 ('core.sites_manage','core','sites_manage','Gérer les sites communs');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code)
SELECT 'admin',p.code FROM public.erp_permission_catalog p
WHERE p.code IN ('production.read','production.manage','core.sites_manage');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.permission_code FROM public.erp_roles r
JOIN public.erp_system_role_permissions p ON p.role_code=r.code
WHERE r.is_system AND p.permission_code IN ('production.read','production.manage','core.sites_manage')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

CREATE TABLE public.core_sites (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 code text NOT NULL, name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 160),
 timezone text NOT NULL, active boolean NOT NULL DEFAULT true,
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,tenant_id), UNIQUE(tenant_id,code), UNIQUE(tenant_id,name)
);
COMMENT ON TABLE public.core_sites IS 'Core/SIS shared site identity. A site is not a warehouse.';
CREATE UNIQUE INDEX IF NOT EXISTS items_pp_tenant_identity ON public.items(id,tenant_id);
CREATE TABLE public.production_boms (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 code text NOT NULL, revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 source_id uuid, site_id uuid NOT NULL, item_id uuid NOT NULL, unit_id uuid NOT NULL,
 base_quantity numeric NOT NULL CHECK(base_quantity>0 AND base_quantity<1e18 AND scale(base_quantity)<=9),
 state text NOT NULL DEFAULT 'draft' CHECK(state='draft'),
 row_version integer NOT NULL DEFAULT 1 CHECK(row_version>0),
 created_by uuid NOT NULL, updated_by uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,tenant_id), UNIQUE(tenant_id,code,revision),
 FOREIGN KEY(source_id,tenant_id) REFERENCES public.production_boms(id,tenant_id),
 FOREIGN KEY(site_id,tenant_id) REFERENCES public.core_sites(id,tenant_id),
 FOREIGN KEY(item_id,tenant_id) REFERENCES public.items(id,tenant_id),
 FOREIGN KEY(unit_id,tenant_id) REFERENCES public.inventory_units(id,tenant_id)
);
CREATE TABLE public.production_bom_lines (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
 bom_id uuid NOT NULL, position integer NOT NULL CHECK(position>0),
 item_id uuid NOT NULL, unit_id uuid NOT NULL,
 quantity numeric NOT NULL CHECK(quantity>0 AND quantity<1e18 AND scale(quantity)<=9),
 UNIQUE(bom_id,position),
 FOREIGN KEY(bom_id,tenant_id) REFERENCES public.production_boms(id,tenant_id),
 FOREIGN KEY(item_id,tenant_id) REFERENCES public.items(id,tenant_id),
 FOREIGN KEY(unit_id,tenant_id) REFERENCES public.inventory_units(id,tenant_id)
);
CREATE TABLE public.production_bom_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
 bom_id uuid NOT NULL, actor_id uuid NOT NULL, action text NOT NULL,
 snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(bom_id,tenant_id) REFERENCES public.production_boms(id,tenant_id)
);
CREATE TABLE public.production_bom_requests (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id), actor_id uuid NOT NULL,
 request_id uuid NOT NULL, payload jsonb NOT NULL, response jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant_id,actor_id,request_id)
);
-- Private, append-only RPC audit of shared site creation, usable by future Core consumers.
CREATE TABLE public.core_site_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant_id uuid NOT NULL,
 site_id uuid NOT NULL, actor_id uuid NOT NULL, snapshot jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(site_id,tenant_id) REFERENCES public.core_sites(id,tenant_id)
);
DO $fn$
DECLARE tab text;
BEGIN
 FOREACH tab IN ARRAY ARRAY['core_sites','production_boms','production_bom_lines','production_bom_events','production_bom_requests','core_site_events'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',tab);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',tab);
 END LOOP;
END $fn$;

-- Exact decimal input: reject rounding, exponent notation, non-finite and oversized values.
CREATE FUNCTION qerp_module_internal.pp_quantity(_value text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $fn$
BEGIN
 IF _value IS NULL OR _value !~ '^[0-9]{1,18}([.][0-9]{1,9})?$' OR _value::numeric<=0 THEN
  RAISE EXCEPTION 'Quantité positive requise (18 chiffres, 9 décimales maximum)' USING ERRCODE='22023';
 END IF;
 RETURN _value::numeric;
END $fn$;

CREATE FUNCTION qerp_module_internal.pp_bom_document(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
 SELECT to_jsonb(b)||jsonb_build_object('base_quantity',b.base_quantity::text,
  'lines',coalesce((SELECT jsonb_agg(to_jsonb(l)||jsonb_build_object('quantity',l.quantity::text) ORDER BY l.position)
    FROM public.production_bom_lines l WHERE l.bom_id=b.id AND l.tenant_id=_tenant),'[]'::jsonb))
 FROM public.production_boms b WHERE b.id=_id AND b.tenant_id=_tenant;
$fn$;

CREATE FUNCTION public.production_bom(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 tenant uuid:=public.get_user_tenant_id(auth.uid());
 actor uuid:=auth.uid(); request uuid; payload jsonb; previous public.production_bom_requests;
 doc public.production_boms; source public.production_boms; item public.items;
 site public.core_sites; new_id uuid; seq integer; line jsonb; pos integer:=0;
 result jsonb; lines jsonb; allowed text[]; n numeric;
BEGIN
 IF tenant IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object'
    OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM tenant THEN
  RAISE EXCEPTION 'Société inaccessible ou différente de la sélection' USING ERRCODE='42501';
 END IF;
 PERFORM public.require_company_module('Production');
 PERFORM public.require_company_module('Inventory');
 IF public.has_permission(actor,'production.read') IS NOT TRUE
    AND public.has_permission(actor,'production.manage') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501';
 END IF;
 IF _action='context' THEN
  IF _data-ARRAY['expected_tenant']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('tenant_id',tenant,
   'sites',coalesce((SELECT jsonb_agg(to_jsonb(s) ORDER BY s.code) FROM public.core_sites s WHERE s.tenant_id=tenant),'[]'::jsonb),
   'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'code',i.code,'name',i.name,'unit_id',i.unit_id,'unit',u.name,
      'status',i.status,'item_type',i.item_type,'procurement_mode',i.procurement_mode) ORDER BY i.code,i.id)
      FROM public.items i JOIN public.inventory_units u ON u.id=i.unit_id AND u.tenant_id=tenant
      WHERE i.tenant_id=tenant AND u.active),'[]'::jsonb),
   'can_manage',public.has_permission(actor,'production.manage'),
   'can_manage_sites',public.has_permission(actor,'core.sites_manage'));
 ELSIF _action='list' THEN
  IF _data-ARRAY['expected_tenant','offset']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  pos:=coalesce((_data->>'offset')::integer,0);
  IF pos<0 THEN RAISE EXCEPTION 'Pagination invalide' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('tenant_id',tenant,'rows',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.code,p.revision,p.id)
   FROM (SELECT b.id,b.code,b.revision,b.site_id,b.item_id,b.row_version,b.state,b.updated_at
    FROM public.production_boms b WHERE b.tenant_id=tenant ORDER BY b.code,b.revision,b.id LIMIT 100 OFFSET pos) p),'[]'::jsonb));
 ELSIF _action='read' THEN
  IF _data-ARRAY['expected_tenant','id']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  result:=qerp_module_internal.pp_bom_document(tenant,(_data->>'id')::uuid);
  IF result IS NULL THEN RAISE EXCEPTION 'Nomenclature inaccessible' USING ERRCODE='42501'; END IF;
  RETURN result||jsonb_build_object('events',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at,e.id)
    FROM public.production_bom_events e WHERE e.tenant_id=tenant AND e.bom_id=(_data->>'id')::uuid),'[]'::jsonb));
 END IF;
 IF _action='site_create' THEN
  IF public.has_permission(actor,'core.sites_manage') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de gestion des sites requis' USING ERRCODE='42501'; END IF;
  allowed:=ARRAY['expected_tenant','request_id','name','timezone'];
 ELSE
  IF public.has_permission(actor,'production.manage') IS NOT TRUE THEN RAISE EXCEPTION 'Droit de préparation requis' USING ERRCODE='42501'; END IF;
  IF _action='create' THEN allowed:=ARRAY['expected_tenant','request_id','site_id','item_id','base_quantity','lines'];
  ELSIF _action='save' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','base_quantity','lines'];
  ELSIF _action='revise' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version'];
  ELSE RAISE EXCEPTION 'Action Production inconnue' USING ERRCODE='22023'; END IF;
 END IF;
 IF _data-allowed<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
 request:=(_data->>'request_id')::uuid;
 IF request IS NULL THEN RAISE EXCEPTION 'Clé de reprise requise' USING ERRCODE='22023'; END IF;
 -- Serialize tenant writes: numbering, replay and simultaneous graph edits are consistent.
 PERFORM t.id FROM public.tenants t WHERE t.id=tenant FOR UPDATE;
 payload:=jsonb_build_object('action',_action,'data',_data);
 SELECT r.* INTO previous FROM public.production_bom_requests r
  WHERE r.tenant_id=tenant AND r.actor_id=actor AND r.request_id=request;
 IF FOUND THEN
  IF previous.payload<>payload THEN RAISE EXCEPTION 'Clé de reprise déjà utilisée pour une autre demande' USING ERRCODE='22023'; END IF;
  RETURN previous.response;
 END IF;
 IF _action='site_create' THEN
  IF nullif(btrim(_data->>'name'),'') IS NULL OR length(btrim(_data->>'name'))>160
    OR NOT EXISTS(SELECT FROM pg_timezone_names z WHERE z.name=_data->>'timezone') THEN
   RAISE EXCEPTION 'Nom du site et fuseau IANA valides requis' USING ERRCODE='22023';
  END IF;
  SELECT count(*)+1 INTO seq FROM public.core_sites s WHERE s.tenant_id=tenant;
  INSERT INTO public.core_sites(tenant_id,code,name,timezone,created_by)
   VALUES(tenant,'SITE-'||lpad(seq::text,6,'0'),btrim(_data->>'name'),_data->>'timezone',actor) RETURNING * INTO site;
  result:=to_jsonb(site);
  INSERT INTO public.core_site_events(tenant_id,site_id,actor_id,snapshot) VALUES(tenant,site.id,actor,result);
 ELSE
  IF _action IN ('save','revise') THEN
   SELECT b.* INTO source FROM public.production_boms b WHERE b.id=(_data->>'id')::uuid AND b.tenant_id=tenant FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Nomenclature inaccessible' USING ERRCODE='42501'; END IF;
   IF (_data->>'row_version')::integer IS DISTINCT FROM source.row_version THEN RAISE EXCEPTION 'Nomenclature modifiée : recharger avant de continuer' USING ERRCODE='40001'; END IF;
   IF _action='save' AND EXISTS(SELECT FROM public.production_boms b WHERE b.source_id=source.id AND b.tenant_id=tenant) THEN
    RAISE EXCEPTION 'Cette révision a une révision suivante : modifier la plus récente' USING ERRCODE='55000';
   END IF;
   SELECT i.* INTO item FROM public.items i WHERE i.id=source.item_id AND i.tenant_id=tenant;
   SELECT s.* INTO site FROM public.core_sites s WHERE s.id=source.site_id AND s.tenant_id=tenant;
  ELSE
   SELECT i.* INTO item FROM public.items i WHERE i.id=(_data->>'item_id')::uuid AND i.tenant_id=tenant;
   SELECT s.* INTO site FROM public.core_sites s WHERE s.id=(_data->>'site_id')::uuid AND s.tenant_id=tenant;
  END IF;
  IF item.id IS NULL OR site.id IS NULL THEN RAISE EXCEPTION 'Article ou site inaccessible' USING ERRCODE='42501'; END IF;
  IF NOT site.active OR item.status<>'active' OR item.item_type<>'stock' OR item.procurement_mode NOT IN ('manufactured','mixed')
    OR NOT EXISTS(SELECT FROM public.inventory_units u WHERE u.id=item.unit_id AND u.tenant_id=tenant AND u.active) THEN
   RAISE EXCEPTION 'Site actif et produit stocké fabriqué ou mixte avec unité active requis' USING ERRCODE='22023';
  END IF;
  IF _action='revise' THEN
   n:=source.base_quantity;
   SELECT coalesce(jsonb_agg(jsonb_build_object('item_id',l.item_id,'quantity',l.quantity::text) ORDER BY l.position),'[]'::jsonb) INTO lines
    FROM public.production_bom_lines l WHERE l.tenant_id=tenant AND l.bom_id=source.id;
  ELSE
   n:=qerp_module_internal.pp_quantity(_data->>'base_quantity'); lines:=_data->'lines';
  END IF;
  IF jsonb_typeof(lines) IS DISTINCT FROM 'array' OR jsonb_array_length(lines)<1 OR jsonb_array_length(lines)>500 THEN
   RAISE EXCEPTION 'Entre 1 et 500 composants sont requis' USING ERRCODE='22023';
  END IF;
  FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
   IF jsonb_typeof(line)<>'object' OR line-ARRAY['item_id','quantity']<>'{}'::jsonb THEN
    RAISE EXCEPTION 'Ligne de composant invalide' USING ERRCODE='22023';
   END IF;
   PERFORM qerp_module_internal.pp_quantity(line->>'quantity');
   IF (line->>'item_id')::uuid=item.id THEN RAISE EXCEPTION 'Un produit ne peut pas être son propre composant' USING ERRCODE='22023'; END IF;
   IF NOT EXISTS(SELECT FROM public.items i JOIN public.inventory_units u ON u.id=i.unit_id AND u.tenant_id=tenant
      WHERE i.id=(line->>'item_id')::uuid AND i.tenant_id=tenant AND i.status='active' AND i.item_type='stock' AND u.active) THEN
    RAISE EXCEPTION 'Composant stocké actif avec unité active requis' USING ERRCODE='22023';
   END IF;
  END LOOP;
  IF _action='save' THEN
   UPDATE public.production_boms b SET base_quantity=n,row_version=b.row_version+1,updated_by=actor,updated_at=clock_timestamp()
    WHERE b.id=source.id AND b.tenant_id=tenant RETURNING * INTO doc;
   DELETE FROM public.production_bom_lines l WHERE l.bom_id=doc.id AND l.tenant_id=tenant;
  ELSE
   IF _action='create' THEN
    SELECT count(DISTINCT b.code)+1 INTO seq FROM public.production_boms b WHERE b.tenant_id=tenant;
    INSERT INTO public.production_boms(tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by)
     VALUES(tenant,'BOM-'||lpad(seq::text,6,'0'),site.id,item.id,item.unit_id,n,actor,actor) RETURNING * INTO doc;
   ELSE
    SELECT max(b.revision)+1 INTO seq FROM public.production_boms b WHERE b.tenant_id=tenant AND b.code=source.code;
    INSERT INTO public.production_boms(tenant_id,code,revision,source_id,site_id,item_id,unit_id,base_quantity,created_by,updated_by)
     VALUES(tenant,source.code,seq,source.id,site.id,item.id,item.unit_id,n,actor,actor) RETURNING * INTO doc;
   END IF;
  END IF;
  pos:=0;
  FOR line IN SELECT value FROM jsonb_array_elements(lines) LOOP
   pos:=pos+1;
   INSERT INTO public.production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity)
    SELECT tenant,doc.id,pos,i.id,i.unit_id,qerp_module_internal.pp_quantity(line->>'quantity')
    FROM public.items i WHERE i.id=(line->>'item_id')::uuid AND i.tenant_id=tenant;
  END LOOP;
  result:=qerp_module_internal.pp_bom_document(tenant,doc.id);
  INSERT INTO public.production_bom_events(tenant_id,bom_id,actor_id,action,snapshot) VALUES(tenant,doc.id,actor,_action,result);
 END IF;
 INSERT INTO public.production_bom_requests(tenant_id,actor_id,request_id,payload,response) VALUES(tenant,actor,request,payload,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_quantity(text),qerp_module_internal.pp_bom_document(uuid,uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.production_bom(text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.production_bom(text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';

