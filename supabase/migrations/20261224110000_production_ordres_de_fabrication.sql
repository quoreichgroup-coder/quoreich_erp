-- V381 : Production, exécution des ordres de fabrication (audit 49, lot PP-1).
-- Gate B accordée par le propriétaire le 19/12/2026 sur le périmètre discret manuel :
--   * ordre créé depuis une version approuvée, active et valide à la date (nomenclature et gamme copiées) ;
--   * lancement (taux horaires photographiés, coût prévu figé, disponibilité des composants) ;
--   * sorties et retours de composants (mouvements de stock « production_issue » / « production_return »),
--     manuels par défaut, consommation automatique à la confirmation activable par société et par article ;
--   * confirmations par opération (quantités bonnes / rebutées, minutes), contre-passables ;
--   * entrée du produit fini au coût prévu unitaire (« production_receipt ») ;
--   * fin technique, puis clôture financière : coût réel = matières sorties − retours + activité, l'écart avec la
--     valeur entrée corrige le coût moyen de la part encore en stock (DR / CR stock contre variation de stock du jeu
--     de comptes de l'article) ; la part déjà sortie du stock n'appelle aucune écriture.
-- Comptabilisation des sorties et entrées : mécanisme existant des mouvements de stock (on_stock_movement_je, jeux de
-- comptes d'article). Aucun numéro de compte n'est codé ici.

-- 1. Droits (aucun d'office, sauf l'administrateur).
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('production.order','production','order','Créer, lancer et annuler les ordres de fabrication'),
 ('production.execute','production','execute','Sortir les composants, confirmer et entrer la production'),
 ('production.close','production','close','Terminer et clôturer les ordres de fabrication');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES
 ('admin','production.order'),('admin','production.execute'),('admin','production.close');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.permission_code FROM public.erp_roles r
JOIN public.erp_system_role_permissions p ON p.role_code=r.code
WHERE r.is_system AND p.permission_code IN ('production.order','production.execute','production.close')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- 2. Paramètres d'exécution (tout paramétrable, valeurs par défaut prudentes).
ALTER TABLE public.production_settings
 ADD COLUMN backflush_default boolean NOT NULL DEFAULT false,
 ADD COLUMN over_receipt_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (over_receipt_pct>=0 AND over_receipt_pct<=100),
 ADD COLUMN require_activity_rate boolean NOT NULL DEFAULT true,
 ADD COLUMN release_requires_availability boolean NOT NULL DEFAULT false;

-- Consommation automatique par article : prime sur la valeur de la société.
CREATE TABLE public.production_item_policies (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
 item_id uuid NOT NULL,
 backflush boolean NOT NULL,
 updated_by uuid NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,item_id),
 FOREIGN KEY (item_id,tenant_id) REFERENCES public.items(id,tenant_id)
);

-- 3. Ordres de fabrication.
CREATE TABLE public.production_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id),
 number text NOT NULL,
 status text NOT NULL DEFAULT 'created' CHECK (status IN ('created','released','completed','closed','cancelled')),
 row_version integer NOT NULL DEFAULT 1 CHECK (row_version>0),
 version_id uuid NOT NULL,
 version_snapshot jsonb NOT NULL,
 site_id uuid NOT NULL, item_id uuid NOT NULL, unit_id uuid NOT NULL,
 quantity numeric NOT NULL CHECK (quantity>0 AND quantity<1e18 AND scale(quantity)<=9),
 start_date date NOT NULL, due_date date,
 issue_warehouse_id uuid NOT NULL, receipt_warehouse_id uuid NOT NULL,
 planned_unit_cost numeric(24,4), planned_cost numeric(22,2),
 issued_value numeric(24,4) NOT NULL DEFAULT 0,
 returned_value numeric(24,4) NOT NULL DEFAULT 0,
 activity_value numeric(22,2) NOT NULL DEFAULT 0,
 received_quantity numeric NOT NULL DEFAULT 0 CHECK (received_quantity>=0),
 received_value numeric(24,4) NOT NULL DEFAULT 0,
 actual_cost numeric(22,2), variance numeric(22,2), variance_to_stock numeric(22,2),
 close_entry_id uuid, close_date date, cancel_reason text,
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 released_by uuid, released_at timestamptz,
 completed_by uuid, completed_at timestamptz,
 closed_by uuid, closed_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK (due_date IS NULL OR due_date>=start_date),
 CHECK (returned_value<=issued_value),
 UNIQUE (tenant_id,id), UNIQUE (tenant_id,number),
 FOREIGN KEY (tenant_id,version_id) REFERENCES public.production_versions(tenant_id,id),
 FOREIGN KEY (site_id,tenant_id) REFERENCES public.core_sites(id,tenant_id),
 FOREIGN KEY (item_id,tenant_id) REFERENCES public.items(id,tenant_id),
 FOREIGN KEY (unit_id,tenant_id) REFERENCES public.inventory_units(id,tenant_id),
 FOREIGN KEY (issue_warehouse_id,tenant_id) REFERENCES public.warehouses(id,tenant_id),
 FOREIGN KEY (receipt_warehouse_id,tenant_id) REFERENCES public.warehouses(id,tenant_id)
);
CREATE INDEX production_orders_status ON public.production_orders(tenant_id,status,number);

CREATE TABLE public.production_order_components (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, order_id uuid NOT NULL,
 position integer NOT NULL CHECK (position>0),
 item_id uuid NOT NULL, unit_id uuid NOT NULL,
 planned_quantity numeric NOT NULL CHECK (planned_quantity>0),
 backflush boolean NOT NULL,
 issued_quantity numeric NOT NULL DEFAULT 0, issued_value numeric(24,4) NOT NULL DEFAULT 0,
 returned_quantity numeric NOT NULL DEFAULT 0, returned_value numeric(24,4) NOT NULL DEFAULT 0,
 CHECK (returned_quantity>=0 AND returned_quantity<=issued_quantity AND returned_value<=issued_value),
 UNIQUE (order_id,position), UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,order_id) REFERENCES public.production_orders(tenant_id,id),
 FOREIGN KEY (item_id,tenant_id) REFERENCES public.items(id,tenant_id),
 FOREIGN KEY (unit_id,tenant_id) REFERENCES public.inventory_units(id,tenant_id)
);

CREATE TABLE public.production_order_operations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, order_id uuid NOT NULL,
 position integer NOT NULL CHECK (position>0),
 name text NOT NULL,
 work_center_id uuid NOT NULL,
 planned_minutes numeric NOT NULL CHECK (planned_minutes>=0),
 hourly_rate numeric(18,2),
 confirmed_minutes numeric NOT NULL DEFAULT 0 CHECK (confirmed_minutes>=0),
 yield_quantity numeric NOT NULL DEFAULT 0 CHECK (yield_quantity>=0),
 scrap_quantity numeric NOT NULL DEFAULT 0 CHECK (scrap_quantity>=0),
 final boolean NOT NULL DEFAULT false,
 UNIQUE (order_id,position), UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,order_id) REFERENCES public.production_orders(tenant_id,id),
 FOREIGN KEY (tenant_id,work_center_id) REFERENCES public.eam_work_centers(tenant_id,id)
);

CREATE TABLE public.production_order_confirmations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, order_id uuid NOT NULL, operation_id uuid NOT NULL,
 confirmation_date date NOT NULL,
 yield_quantity numeric NOT NULL, scrap_quantity numeric NOT NULL, minutes numeric NOT NULL,
 activity_value numeric(22,2) NOT NULL,
 final boolean NOT NULL DEFAULT false,
 reversal_of uuid UNIQUE,
 reversed boolean NOT NULL DEFAULT false,
 reason text,
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (reversal_of IS NULL OR btrim(coalesce(reason,''))<>''),
 UNIQUE (tenant_id,id),
 FOREIGN KEY (tenant_id,order_id) REFERENCES public.production_orders(tenant_id,id),
 FOREIGN KEY (tenant_id,operation_id) REFERENCES public.production_order_operations(tenant_id,id),
 FOREIGN KEY (tenant_id,reversal_of) REFERENCES public.production_order_confirmations(tenant_id,id)
);

CREATE TABLE public.production_order_movements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL, order_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('issue','return','receipt')),
 component_id uuid, confirmation_id uuid,
 quantity numeric NOT NULL CHECK (quantity>0),
 unit_cost numeric(24,4) NOT NULL CHECK (unit_cost>=0),
 value numeric(24,4) NOT NULL,
 movement_date date NOT NULL,
 stock_movement_id uuid NOT NULL UNIQUE REFERENCES public.stock_movements(id),
 created_by uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK ((kind='receipt')=(component_id IS NULL)),
 FOREIGN KEY (tenant_id,order_id) REFERENCES public.production_orders(tenant_id,id),
 FOREIGN KEY (tenant_id,component_id) REFERENCES public.production_order_components(tenant_id,id),
 FOREIGN KEY (tenant_id,confirmation_id) REFERENCES public.production_order_confirmations(tenant_id,id)
);
CREATE INDEX production_order_movements_order ON public.production_order_movements(tenant_id,order_id,created_at);

CREATE TABLE public.production_order_events (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 tenant_id uuid NOT NULL, order_id uuid NOT NULL,
 action text NOT NULL, actor_id uuid NOT NULL, data jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY (tenant_id,order_id) REFERENCES public.production_orders(tenant_id,id)
);
CREATE INDEX production_order_events_order ON public.production_order_events(tenant_id,order_id,seq);

-- Idempotence : un double clic ou une reprise réseau ne sort jamais deux fois le stock.
CREATE TABLE public.production_order_requests (
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
 actor_id uuid NOT NULL, request_id uuid NOT NULL,
 payload jsonb NOT NULL, response jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (tenant_id,actor_id,request_id)
);

-- Comme les autres tables Production : aucune lecture ni écriture directe, tout passe par les fonctions.
DO $mig$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['production_item_policies','production_orders','production_order_components','production_order_operations',
   'production_order_confirmations','production_order_movements','production_order_events','production_order_requests'] LOOP
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated', t);
  EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Production'')))', t);
  EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Production'')))', t);
  EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Production''))) WITH CHECK ((SELECT public.company_module_active(''Production'')))', t);
  EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Production'')))', t);
 END LOOP;
END $mig$;

-- 4. Fonctions internes.
CREATE FUNCTION qerp_module_internal.pp_exec_settings(_tenant uuid) RETURNS public.production_settings
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $fn$
DECLARE s public.production_settings;
BEGIN
 SELECT x.* INTO s FROM public.production_settings x WHERE x.tenant_id=_tenant;
 IF NOT FOUND THEN
  s.tenant_id:=_tenant; s.approval_second_person:=true; s.backflush_default:=false; s.over_receipt_pct:=0;
  s.require_activity_rate:=true; s.release_requires_availability:=false;
 END IF;
 RETURN s;
END $fn$;

-- Quantité positive ou nulle (confirmations) ; pp_quantity refuse zéro.
CREATE FUNCTION qerp_module_internal.pp_nonnegative(_value text,_label text) RETURNS numeric
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $fn$
BEGIN
 IF _value IS NULL THEN RETURN 0; END IF;
 IF _value !~ '^[0-9]{1,18}([.][0-9]{1,9})?$' THEN
  RAISE EXCEPTION '% : nombre positif ou nul requis (9 décimales maximum)',_label USING ERRCODE='22023'; END IF;
 RETURN _value::numeric;
END $fn$;

CREATE FUNCTION qerp_module_internal.pp_iso_date(_value text,_label text) RETURNS date
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $fn$
BEGIN
 IF coalesce(_value,'') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION '% : date AAAA-MM-JJ requise',_label USING ERRCODE='22023'; END IF;
 RETURN _value::date;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN
 RAISE EXCEPTION '% : date invalide',_label USING ERRCODE='22023';
END $fn$;

CREATE FUNCTION qerp_module_internal.pp_order_next_number(_tenant uuid) RETURNS text
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
BEGIN
 INSERT INTO public.ar_numbering_series(tenant_id,doc_type,prefix,format,next_number,reset_frequency)
 SELECT _tenant,'production_order','OF-','OF-YYYY-####',1,'yearly'
 WHERE NOT EXISTS (SELECT 1 FROM public.ar_numbering_series s WHERE s.tenant_id=_tenant AND s.doc_type='production_order');
 RETURN public.next_document_number(_tenant,'production_order',CURRENT_DATE);
END $fn$;

CREATE FUNCTION qerp_module_internal.pp_order_log(_tenant uuid,_order uuid,_action text,_data jsonb DEFAULT '{}') RETURNS void
LANGUAGE sql SET search_path=pg_catalog AS $fn$
 INSERT INTO public.production_order_events(tenant_id,order_id,action,actor_id,data)
 VALUES (_tenant,_order,_action,auth.uid(),coalesce(_data,'{}'))
$fn$;

-- Disponible d'un article dans un dépôt (emplacements du dépôt).
CREATE FUNCTION qerp_module_internal.pp_available(_tenant uuid,_item uuid,_warehouse uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT coalesce(sum(l.quantity_on_hand),0) FROM public.item_locations l
 WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.warehouse_id=_warehouse
$fn$;

CREATE FUNCTION qerp_module_internal.pp_order_document(_tenant uuid,_id uuid,_detail boolean DEFAULT true) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT (to_jsonb(o)-'version_snapshot')||jsonb_build_object(
  'item_code',i.code,'item_name',i.name,'unit_name',u.name,'site_name',s.name,
  'issue_warehouse_name',wi.name,'receipt_warehouse_name',wr.name,
  'version_code',o.version_snapshot->>'code','version_name',o.version_snapshot->>'name')
 ||CASE WHEN NOT _detail THEN '{}'::jsonb ELSE jsonb_build_object(
  'components',coalesce((SELECT jsonb_agg(to_jsonb(c)||jsonb_build_object('item_code',ci.code,'item_name',ci.name,'unit_name',cu.name,
     'available',qerp_module_internal.pp_available(_tenant,c.item_id,o.issue_warehouse_id),'average_cost',coalesce(ci.average_cost,0))
     ORDER BY c.position)
   FROM public.production_order_components c JOIN public.items ci ON ci.tenant_id=_tenant AND ci.id=c.item_id
   JOIN public.inventory_units cu ON cu.tenant_id=_tenant AND cu.id=c.unit_id
   WHERE c.tenant_id=_tenant AND c.order_id=o.id),'[]'::jsonb),
  'operations',coalesce((SELECT jsonb_agg(to_jsonb(p)||jsonb_build_object('work_center_code',w.code,'work_center_name',w.name) ORDER BY p.position)
   FROM public.production_order_operations p JOIN public.eam_work_centers w ON w.tenant_id=_tenant AND w.id=p.work_center_id
   WHERE p.tenant_id=_tenant AND p.order_id=o.id),'[]'::jsonb),
  'confirmations',coalesce((SELECT jsonb_agg(to_jsonb(f)||jsonb_build_object('actor_name',pr.full_name) ORDER BY f.created_at,f.id)
   FROM public.production_order_confirmations f LEFT JOIN public.profiles pr ON pr.tenant_id=_tenant AND pr.id=f.created_by
   WHERE f.tenant_id=_tenant AND f.order_id=o.id),'[]'::jsonb),
  'movements',coalesce((SELECT jsonb_agg(to_jsonb(m)||jsonb_build_object('item_code',mi.code,'item_name',mi.name) ORDER BY m.created_at,m.id)
   FROM public.production_order_movements m
   LEFT JOIN public.production_order_components mc ON mc.tenant_id=_tenant AND mc.id=m.component_id
   JOIN public.items mi ON mi.tenant_id=_tenant AND mi.id=coalesce(mc.item_id,o.item_id)
   WHERE m.tenant_id=_tenant AND m.order_id=o.id),'[]'::jsonb),
  'events',coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('actor_name',pe.full_name) ORDER BY e.seq)
   FROM public.production_order_events e LEFT JOIN public.profiles pe ON pe.tenant_id=_tenant AND pe.id=e.actor_id
   WHERE e.tenant_id=_tenant AND e.order_id=o.id),'[]'::jsonb)) END
 FROM public.production_orders o
 JOIN public.items i ON i.tenant_id=_tenant AND i.id=o.item_id
 JOIN public.inventory_units u ON u.tenant_id=_tenant AND u.id=o.unit_id
 JOIN public.core_sites s ON s.tenant_id=_tenant AND s.id=o.site_id
 JOIN public.warehouses wi ON wi.tenant_id=_tenant AND wi.id=o.issue_warehouse_id
 JOIN public.warehouses wr ON wr.tenant_id=_tenant AND wr.id=o.receipt_warehouse_id
 WHERE o.tenant_id=_tenant AND o.id=_id
$fn$;

CREATE FUNCTION qerp_module_internal.pp_order_stock(_o public.production_orders,_item uuid,_warehouse uuid,_qty numeric,
 _cost numeric,_type text,_date date) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE m uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.stock_movements(id,tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,
  reference_type,reference_id,created_by,status,reason)
 VALUES (m,_o.tenant_id,_item,_type,_qty,_cost,_warehouse,_date,'production_order',_o.id,auth.uid(),'posted','Production '||_o.number);
 RETURN m;
END $fn$;

-- Sortie d'un composant au coût moyen (manuelle, ou consommation automatique d'une confirmation).
CREATE FUNCTION qerp_module_internal.pp_order_issue(_o public.production_orders,_component uuid,_qty numeric,_date date,
 _confirmation uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE c public.production_order_components; cost numeric; val numeric; m uuid;
BEGIN
 SELECT x.* INTO c FROM public.production_order_components x
 WHERE x.tenant_id=_o.tenant_id AND x.order_id=_o.id AND x.id=_component FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Composant absent de l''ordre %',_o.number USING ERRCODE='22023'; END IF;
 PERFORM public.lock_inventory_scope(_o.tenant_id,ARRAY[_o.issue_warehouse_id],ARRAY[c.item_id]);
 SELECT coalesce(i.average_cost,0) INTO cost FROM public.items i WHERE i.tenant_id=_o.tenant_id AND i.id=c.item_id;
 val:=round(_qty*cost,4);
 m:=qerp_module_internal.pp_order_stock(_o,c.item_id,_o.issue_warehouse_id,-_qty,cost,'production_issue',_date);
 INSERT INTO public.production_order_movements(tenant_id,order_id,kind,component_id,confirmation_id,quantity,unit_cost,value,
  movement_date,stock_movement_id,created_by)
 VALUES (_o.tenant_id,_o.id,'issue',c.id,_confirmation,_qty,cost,val,_date,m,auth.uid());
 UPDATE public.production_order_components x SET issued_quantity=x.issued_quantity+_qty,issued_value=x.issued_value+val WHERE x.id=c.id;
 UPDATE public.production_orders x SET issued_value=x.issued_value+val WHERE x.id=_o.id;
END $fn$;

-- Retour d'un composant : au coût net de ses sorties (la valeur rendue ne dépasse jamais la valeur sortie),
-- ou au coût de la sortie annulée quand une confirmation est contre-passée.
CREATE FUNCTION qerp_module_internal.pp_order_return(_o public.production_orders,_component uuid,_qty numeric,_date date,
 _confirmation uuid,_cost numeric DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE c public.production_order_components; cost numeric; val numeric; m uuid; i_code text;
BEGIN
 SELECT x.* INTO c FROM public.production_order_components x
 WHERE x.tenant_id=_o.tenant_id AND x.order_id=_o.id AND x.id=_component FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Composant absent de l''ordre %',_o.number USING ERRCODE='22023'; END IF;
 IF _qty>c.issued_quantity-c.returned_quantity THEN
  SELECT i.code INTO i_code FROM public.items i WHERE i.tenant_id=_o.tenant_id AND i.id=c.item_id;
  RAISE EXCEPTION 'Article % : retour supérieur à la quantité sortie non retournée (%)',i_code,c.issued_quantity-c.returned_quantity
   USING ERRCODE='22023'; END IF;
 cost:=coalesce(_cost,round((c.issued_value-c.returned_value)/(c.issued_quantity-c.returned_quantity),4));
 val:=least(round(_qty*cost,4),c.issued_value-c.returned_value);
 PERFORM public.lock_inventory_scope(_o.tenant_id,ARRAY[_o.issue_warehouse_id],ARRAY[c.item_id]);
 m:=qerp_module_internal.pp_order_stock(_o,c.item_id,_o.issue_warehouse_id,_qty,cost,'production_return',_date);
 INSERT INTO public.production_order_movements(tenant_id,order_id,kind,component_id,confirmation_id,quantity,unit_cost,value,
  movement_date,stock_movement_id,created_by)
 VALUES (_o.tenant_id,_o.id,'return',c.id,_confirmation,_qty,cost,val,_date,m,auth.uid());
 UPDATE public.production_order_components x SET returned_quantity=x.returned_quantity+_qty,returned_value=x.returned_value+val WHERE x.id=c.id;
 UPDATE public.production_orders x SET returned_value=x.returned_value+val WHERE x.id=_o.id;
END $fn$;

-- 5. Point d'entrée des ordres de fabrication.
CREATE FUNCTION public.production_order(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid();
 o public.production_orders; v public.production_versions; b public.production_boms; r public.production_routings;
 s public.production_settings; prior public.production_order_requests; c public.production_order_components;
 op public.production_order_operations; cf public.production_order_confirmations; mv record;
 allowed text[]; right_code text; req uuid; payload jsonb; result jsonb; line jsonb; seen uuid[]:='{}';
 qty numeric; day date; due date; yield_q numeric; scrap_q numeric; minutes numeric; activity numeric; is_final boolean;
 new_id uuid; last_position integer; shortages jsonb; reason text; limit_qty numeric; m uuid; val numeric;
 comp_cost numeric; act_cost numeric; missing text; on_hand numeric; avg_cost numeric; share numeric; to_stock numeric;
 v_actual numeric; v_variance numeric; entry uuid; permanent boolean; stock_acc uuid; var_acc uuid;
BEGIN
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');

 IF _action IN ('context','list','read') THEN
  IF NOT (coalesce(public.has_permission(actor,'production.read'),false) OR coalesce(public.has_permission(actor,'production.manage'),false)
    OR coalesce(public.has_permission(actor,'production.order'),false) OR coalesce(public.has_permission(actor,'production.execute'),false)
    OR coalesce(public.has_permission(actor,'production.close'),false)) THEN
   RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
  IF _action='context' THEN
   IF _data-ARRAY['expected_tenant']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
   s:=qerp_module_internal.pp_exec_settings(t);
   RETURN jsonb_build_object('tenant_id',t,
    'can_order',coalesce(public.has_permission(actor,'production.order'),false),
    'can_execute',coalesce(public.has_permission(actor,'production.execute'),false),
    'can_close',coalesce(public.has_permission(actor,'production.close'),false),
    'settings',jsonb_build_object('backflush_default',s.backflush_default,'over_receipt_pct',s.over_receipt_pct,
      'require_activity_rate',s.require_activity_rate,'release_requires_availability',s.release_requires_availability),
    'versions',coalesce((SELECT jsonb_agg(jsonb_build_object('id',x.id,'code',x.code,'name',x.name,'row_version',x.row_version,
      'item_id',bb.item_id,'item_code',i.code,'item_name',i.name,'site_id',bb.site_id,'site_name',cs.name,'unit_name',u.name,
      'valid_from',x.valid_from,'valid_until',x.valid_until,'lot_min',x.lot_min,'lot_max',x.lot_max) ORDER BY x.code)
     FROM public.production_versions x JOIN public.production_boms bb ON bb.tenant_id=t AND bb.id=x.bom_id
     JOIN public.items i ON i.tenant_id=t AND i.id=bb.item_id JOIN public.core_sites cs ON cs.tenant_id=t AND cs.id=bb.site_id
     JOIN public.inventory_units u ON u.tenant_id=t AND u.id=bb.unit_id
     WHERE x.tenant_id=t AND x.state='approved' AND x.active),'[]'::jsonb),
    'warehouses',coalesce((SELECT jsonb_agg(jsonb_build_object('id',w.id,'code',w.code,'name',w.name) ORDER BY w.code)
     FROM public.warehouses w WHERE w.tenant_id=t AND w.status='active' AND w.purpose='stock' AND w.kind='standard'),'[]'::jsonb));
  ELSIF _action='list' THEN
   IF _data-ARRAY['expected_tenant','status']<>'{}'::jsonb
      OR (_data ? 'status' AND _data->>'status' NOT IN ('created','released','completed','closed','cancelled')) THEN
    RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
   RETURN jsonb_build_object('tenant_id',t,'rows',coalesce((SELECT jsonb_agg(qerp_module_internal.pp_order_document(t,x.id,false) ORDER BY x.number DESC)
    FROM (SELECT oo.id,oo.number FROM public.production_orders oo WHERE oo.tenant_id=t
      AND (NOT (_data ? 'status') OR oo.status=_data->>'status') ORDER BY oo.number DESC LIMIT 200) x),'[]'::jsonb));
  ELSE
   IF _data-ARRAY['expected_tenant','id']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
   result:=qerp_module_internal.pp_order_document(t,(_data->>'id')::uuid);
   IF result IS NULL THEN RAISE EXCEPTION 'Ordre inaccessible' USING ERRCODE='42501'; END IF;
   RETURN result;
  END IF;
 END IF;

 IF _action='create' THEN
  allowed:=ARRAY['expected_tenant','request_id','version_id','quantity','start_date','due_date','issue_warehouse_id','receipt_warehouse_id'];
  right_code:='production.order';
 ELSIF _action IN ('release','complete') THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version'];
  right_code:=CASE _action WHEN 'release' THEN 'production.order' ELSE 'production.close' END;
 ELSIF _action='cancel' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','reason']; right_code:='production.order';
 ELSIF _action='close' THEN allowed:=ARRAY['expected_tenant','request_id','id','row_version','date']; right_code:='production.close';
 ELSIF _action IN ('issue','return') THEN allowed:=ARRAY['expected_tenant','request_id','id','date','lines']; right_code:='production.execute';
 ELSIF _action='confirm' THEN
  allowed:=ARRAY['expected_tenant','request_id','id','operation_id','date','yield_quantity','scrap_quantity','minutes','final'];
  right_code:='production.execute';
 ELSIF _action='reverse_confirmation' THEN
  allowed:=ARRAY['expected_tenant','request_id','id','confirmation_id','date','reason']; right_code:='production.execute';
 ELSIF _action='receive' THEN allowed:=ARRAY['expected_tenant','request_id','id','date','quantity']; right_code:='production.execute';
 ELSE RAISE EXCEPTION 'Action inconnue' USING ERRCODE='22023'; END IF;
 IF _data-allowed<>'{}'::jsonb OR _data->>'request_id' IS NULL THEN RAISE EXCEPTION 'Contrat de requête invalide' USING ERRCODE='22023'; END IF;
 IF public.has_permission(actor,right_code) IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit % requis',right_code USING ERRCODE='42501'; END IF;

 req:=(_data->>'request_id')::uuid; payload:=jsonb_build_object('action',_action,'data',_data-'request_id');
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR NO KEY UPDATE;
 SELECT x.* INTO prior FROM public.production_order_requests x WHERE x.tenant_id=t AND x.actor_id=actor AND x.request_id=req;
 IF FOUND THEN
  IF prior.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Clé de requête déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN prior.response;
 END IF;
 s:=qerp_module_internal.pp_exec_settings(t);

 IF _action<>'create' THEN
  SELECT x.* INTO o FROM public.production_orders x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre inaccessible' USING ERRCODE='42501'; END IF;
  IF _action IN ('release','complete','cancel','close') AND o.row_version IS DISTINCT FROM (_data->>'row_version')::integer THEN
   RAISE EXCEPTION 'Ordre modifié : recharger' USING ERRCODE='40001'; END IF;
 END IF;

 IF _action='create' THEN
  SELECT x.* INTO v FROM public.production_versions x WHERE x.tenant_id=t AND x.id=(_data->>'version_id')::uuid FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Version inaccessible' USING ERRCODE='42501'; END IF;
  IF v.state<>'approved' OR NOT v.active THEN RAISE EXCEPTION 'Version approuvée active requise' USING ERRCODE='55000'; END IF;
  day:=qerp_module_internal.pp_iso_date(_data->>'start_date','Début');
  due:=CASE WHEN _data ? 'due_date' AND _data->>'due_date' IS NOT NULL THEN qerp_module_internal.pp_iso_date(_data->>'due_date','Fin prévue') END;
  IF due<day THEN RAISE EXCEPTION 'La fin prévue précède le début' USING ERRCODE='22023'; END IF;
  qty:=qerp_module_internal.pp_quantity(_data->>'quantity');
  IF day<v.valid_from OR (v.valid_until IS NOT NULL AND day>=v.valid_until) THEN
   RAISE EXCEPTION 'Version non valide au %',day USING ERRCODE='22023'; END IF;
  IF qty<coalesce(v.lot_min,qty) OR qty>coalesce(v.lot_max,qty) THEN
   RAISE EXCEPTION 'Quantité hors des tailles de lot de la version (% à %)',coalesce(v.lot_min::text,'—'),coalesce(v.lot_max::text,'—')
    USING ERRCODE='22023'; END IF;
  PERFORM qerp_module_internal.pp_version_require(t,v.id);
  IF NOT EXISTS (SELECT 1 FROM public.warehouses w WHERE w.tenant_id=t AND w.id=(_data->>'issue_warehouse_id')::uuid
      AND w.status='active' AND w.purpose='stock' AND w.kind='standard')
     OR NOT EXISTS (SELECT 1 FROM public.warehouses w WHERE w.tenant_id=t AND w.id=(_data->>'receipt_warehouse_id')::uuid
      AND w.status='active' AND w.purpose='stock' AND w.kind='standard') THEN
   RAISE EXCEPTION 'Dépôts de sortie et d''entrée : dépôts de stock actifs de la société requis' USING ERRCODE='22023'; END IF;
  SELECT x.* INTO STRICT b FROM public.production_boms x WHERE x.tenant_id=t AND x.id=v.bom_id;
  SELECT x.* INTO STRICT r FROM public.production_routings x WHERE x.tenant_id=t AND x.id=v.routing_id;
  INSERT INTO public.production_orders(tenant_id,number,version_id,version_snapshot,site_id,item_id,unit_id,quantity,start_date,due_date,
   issue_warehouse_id,receipt_warehouse_id,created_by)
  VALUES (t,qerp_module_internal.pp_order_next_number(t),v.id,qerp_module_internal.pp_version_document(t,v.id),b.site_id,b.item_id,b.unit_id,
   qty,day,due,(_data->>'issue_warehouse_id')::uuid,(_data->>'receipt_warehouse_id')::uuid,actor)
  RETURNING * INTO o;
  INSERT INTO public.production_order_components(tenant_id,order_id,position,item_id,unit_id,planned_quantity,backflush)
  SELECT t,o.id,l.position,l.item_id,l.unit_id,round(l.quantity*qty/b.base_quantity,9),coalesce(p.backflush,s.backflush_default)
  FROM public.production_bom_lines l
  LEFT JOIN public.production_item_policies p ON p.tenant_id=t AND p.item_id=l.item_id
  WHERE l.tenant_id=t AND l.bom_id=b.id;
  INSERT INTO public.production_order_operations(tenant_id,order_id,position,name,work_center_id,planned_minutes)
  SELECT t,o.id,ro.position,ro.name,wb.work_center_id,round(ro.setup_minutes+ro.run_minutes*qty/r.base_quantity,4)
  FROM public.production_routing_operations ro
  JOIN public.production_work_center_bindings wb ON wb.tenant_id=t AND wb.id=ro.binding_id
  WHERE ro.tenant_id=t AND ro.routing_id=r.id;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'create',jsonb_build_object('version',v.code,'quantity',qty));

 ELSIF _action='release' THEN
  IF o.status<>'created' THEN RAISE EXCEPTION 'Seul un ordre créé peut être lancé' USING ERRCODE='55000'; END IF;
  UPDATE public.production_order_operations p SET hourly_rate=w.hourly_rate
  FROM public.eam_work_centers w WHERE p.tenant_id=t AND p.order_id=o.id AND w.tenant_id=t AND w.id=p.work_center_id;
  IF s.require_activity_rate THEN
   SELECT string_agg(DISTINCT w.code,', ') INTO missing FROM public.production_order_operations p
   JOIN public.eam_work_centers w ON w.tenant_id=t AND w.id=p.work_center_id
   WHERE p.tenant_id=t AND p.order_id=o.id AND p.hourly_rate IS NULL;
   IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Taux horaire manquant pour le poste % : renseignez-le dans la Maintenance, ou désactivez cette exigence dans les paramètres de la Production',missing
     USING ERRCODE='22023'; END IF;
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('component_id',c2.id,'item_code',i.code,'required',c2.planned_quantity,
    'available',qerp_module_internal.pp_available(t,c2.item_id,o.issue_warehouse_id)) ORDER BY c2.position),'[]'::jsonb) INTO shortages
  FROM public.production_order_components c2 JOIN public.items i ON i.tenant_id=t AND i.id=c2.item_id
  WHERE c2.tenant_id=t AND c2.order_id=o.id AND qerp_module_internal.pp_available(t,c2.item_id,o.issue_warehouse_id)<c2.planned_quantity;
  IF s.release_requires_availability AND jsonb_array_length(shortages)>0 THEN
   RAISE EXCEPTION 'Composants indisponibles dans le dépôt de sortie : %',
    (SELECT string_agg(x.value->>'item_code',', ') FROM jsonb_array_elements(shortages) x) USING ERRCODE='55000'; END IF;
  SELECT coalesce(sum(c2.planned_quantity*coalesce(i.average_cost,0)),0) INTO comp_cost
  FROM public.production_order_components c2 JOIN public.items i ON i.tenant_id=t AND i.id=c2.item_id
  WHERE c2.tenant_id=t AND c2.order_id=o.id;
  SELECT coalesce(sum(p.planned_minutes/60*coalesce(p.hourly_rate,0)),0) INTO act_cost
  FROM public.production_order_operations p WHERE p.tenant_id=t AND p.order_id=o.id;
  UPDATE public.production_orders x SET status='released',released_by=actor,released_at=now(),
   planned_cost=round(comp_cost+act_cost,2),planned_unit_cost=round((comp_cost+act_cost)/o.quantity,4)
  WHERE x.id=o.id;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'release',jsonb_build_object('shortages',shortages,
   'material_cost',round(comp_cost,2),'activity_cost',round(act_cost,2)));

 ELSIF _action='cancel' THEN
  IF o.status NOT IN ('created','released') THEN RAISE EXCEPTION 'Seul un ordre créé ou lancé peut être annulé' USING ERRCODE='55000'; END IF;
  reason:=nullif(btrim(_data->>'reason'),'');
  IF reason IS NULL THEN RAISE EXCEPTION 'Motif requis' USING ERRCODE='22023'; END IF;
  IF EXISTS (SELECT 1 FROM public.production_order_movements x WHERE x.tenant_id=t AND x.order_id=o.id)
     OR EXISTS (SELECT 1 FROM public.production_order_confirmations x WHERE x.tenant_id=t AND x.order_id=o.id) THEN
   RAISE EXCEPTION 'Ordre déjà mouvementé : retournez les composants puis terminez-le' USING ERRCODE='55000'; END IF;
  UPDATE public.production_orders x SET status='cancelled',cancel_reason=reason WHERE x.id=o.id;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'cancel',jsonb_build_object('reason',reason));

 ELSIF _action IN ('issue','return') THEN
  IF o.status<>'released' THEN RAISE EXCEPTION 'Ordre lancé requis' USING ERRCODE='55000'; END IF;
  day:=qerp_module_internal.pp_iso_date(_data->>'date','Date du mouvement');
  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'lines') NOT BETWEEN 1 AND 200 THEN
   RAISE EXCEPTION 'Une à deux cents lignes requises' USING ERRCODE='22023'; END IF;
  FOR line IN SELECT x.value FROM jsonb_array_elements(_data->'lines') x LOOP
   IF jsonb_typeof(line) IS DISTINCT FROM 'object' OR line-ARRAY['component_id','quantity']<>'{}'::jsonb OR line->>'component_id' IS NULL THEN
    RAISE EXCEPTION 'Ligne invalide' USING ERRCODE='22023'; END IF;
   new_id:=(line->>'component_id')::uuid;
   IF new_id=ANY(seen) THEN RAISE EXCEPTION 'Même composant cité deux fois' USING ERRCODE='22023'; END IF;
   seen:=seen||new_id;
   qty:=qerp_module_internal.pp_quantity(line->>'quantity');
   IF _action='issue' THEN PERFORM qerp_module_internal.pp_order_issue(o,new_id,qty,day,NULL);
   ELSE PERFORM qerp_module_internal.pp_order_return(o,new_id,qty,day,NULL); END IF;
  END LOOP;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,_action,jsonb_build_object('date',day,'lines',_data->'lines'));

 ELSIF _action='confirm' THEN
  IF o.status<>'released' THEN RAISE EXCEPTION 'Ordre lancé requis' USING ERRCODE='55000'; END IF;
  day:=qerp_module_internal.pp_iso_date(_data->>'date','Date de confirmation');
  yield_q:=qerp_module_internal.pp_nonnegative(_data->>'yield_quantity','Quantité bonne');
  scrap_q:=qerp_module_internal.pp_nonnegative(_data->>'scrap_quantity','Quantité rebutée');
  minutes:=qerp_module_internal.pp_nonnegative(_data->>'minutes','Minutes');
  IF _data ? 'final' AND jsonb_typeof(_data->'final') IS DISTINCT FROM 'boolean' THEN
   RAISE EXCEPTION 'final doit être vrai ou faux' USING ERRCODE='22023'; END IF;
  is_final:=coalesce((_data->>'final')::boolean,false);
  IF yield_q=0 AND scrap_q=0 AND minutes=0 AND NOT is_final THEN RAISE EXCEPTION 'Confirmation vide' USING ERRCODE='22023'; END IF;
  SELECT x.* INTO op FROM public.production_order_operations x
  WHERE x.tenant_id=t AND x.order_id=o.id AND x.id=(_data->>'operation_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Opération absente de l''ordre' USING ERRCODE='22023'; END IF;
  IF op.final THEN RAISE EXCEPTION 'Opération % déjà confirmée en final : contre-passez d''abord',op.position USING ERRCODE='55000'; END IF;
  activity:=round(minutes/60*coalesce(op.hourly_rate,0),2);
  INSERT INTO public.production_order_confirmations(tenant_id,order_id,operation_id,confirmation_date,yield_quantity,scrap_quantity,
   minutes,activity_value,final,created_by)
  VALUES (t,o.id,op.id,day,yield_q,scrap_q,minutes,activity,is_final,actor) RETURNING * INTO cf;
  UPDATE public.production_order_operations x SET confirmed_minutes=x.confirmed_minutes+minutes,yield_quantity=x.yield_quantity+yield_q,
   scrap_quantity=x.scrap_quantity+scrap_q,final=is_final WHERE x.id=op.id;
  UPDATE public.production_orders x SET activity_value=x.activity_value+activity WHERE x.id=o.id;
  -- Consommation automatique : à la dernière opération, au prorata des quantités confirmées.
  SELECT max(x.position) INTO last_position FROM public.production_order_operations x WHERE x.tenant_id=t AND x.order_id=o.id;
  IF op.position=last_position AND yield_q+scrap_q>0 THEN
   FOR c IN SELECT x.* FROM public.production_order_components x WHERE x.tenant_id=t AND x.order_id=o.id AND x.backflush ORDER BY x.position LOOP
    qty:=round(c.planned_quantity/o.quantity*(yield_q+scrap_q),9);
    IF qty>0 THEN PERFORM qerp_module_internal.pp_order_issue(o,c.id,qty,day,cf.id); END IF;
   END LOOP;
  END IF;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'confirm',jsonb_build_object('operation',op.position,'yield',yield_q,'scrap',scrap_q,
   'minutes',minutes,'final',is_final));

 ELSIF _action='reverse_confirmation' THEN
  IF o.status<>'released' THEN RAISE EXCEPTION 'Ordre lancé requis' USING ERRCODE='55000'; END IF;
  day:=qerp_module_internal.pp_iso_date(_data->>'date','Date de contre-passation');
  reason:=nullif(btrim(_data->>'reason'),'');
  IF reason IS NULL THEN RAISE EXCEPTION 'Motif requis' USING ERRCODE='22023'; END IF;
  SELECT x.* INTO cf FROM public.production_order_confirmations x
  WHERE x.tenant_id=t AND x.order_id=o.id AND x.id=(_data->>'confirmation_id')::uuid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Confirmation absente de l''ordre' USING ERRCODE='22023'; END IF;
  IF cf.reversed OR cf.reversal_of IS NOT NULL THEN RAISE EXCEPTION 'Confirmation déjà contre-passée' USING ERRCODE='55000'; END IF;
  INSERT INTO public.production_order_confirmations(tenant_id,order_id,operation_id,confirmation_date,yield_quantity,scrap_quantity,
   minutes,activity_value,final,reversal_of,reason,created_by)
  VALUES (t,o.id,cf.operation_id,day,-cf.yield_quantity,-cf.scrap_quantity,-cf.minutes,-cf.activity_value,false,cf.id,reason,actor)
  RETURNING id INTO new_id;
  UPDATE public.production_order_confirmations x SET reversed=true WHERE x.id=cf.id;
  UPDATE public.production_order_operations x SET confirmed_minutes=x.confirmed_minutes-cf.minutes,yield_quantity=x.yield_quantity-cf.yield_quantity,
   scrap_quantity=x.scrap_quantity-cf.scrap_quantity,final=CASE WHEN cf.final THEN false ELSE x.final END WHERE x.id=cf.operation_id;
  UPDATE public.production_orders x SET activity_value=x.activity_value-cf.activity_value WHERE x.id=o.id;
  FOR mv IN SELECT x.component_id,x.quantity,x.unit_cost FROM public.production_order_movements x
    WHERE x.tenant_id=t AND x.order_id=o.id AND x.confirmation_id=cf.id AND x.kind='issue' ORDER BY x.created_at,x.id LOOP
   PERFORM qerp_module_internal.pp_order_return(o,mv.component_id,mv.quantity,day,new_id,mv.unit_cost);
  END LOOP;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'reverse_confirmation',jsonb_build_object('confirmation',cf.id,'reason',reason));

 ELSIF _action='receive' THEN
  IF o.status<>'released' THEN RAISE EXCEPTION 'Ordre lancé requis' USING ERRCODE='55000'; END IF;
  day:=qerp_module_internal.pp_iso_date(_data->>'date','Date d''entrée');
  qty:=qerp_module_internal.pp_quantity(_data->>'quantity');
  limit_qty:=o.quantity*(1+s.over_receipt_pct/100)-o.received_quantity;
  IF qty>limit_qty THEN
   RAISE EXCEPTION 'Entrée supérieure au reste autorisé (%) : ajustez la tolérance dans les paramètres si nécessaire',greatest(limit_qty,0)
    USING ERRCODE='22023'; END IF;
  PERFORM public.lock_inventory_scope(t,ARRAY[o.receipt_warehouse_id],ARRAY[o.item_id]);
  val:=round(qty*o.planned_unit_cost,4);
  m:=qerp_module_internal.pp_order_stock(o,o.item_id,o.receipt_warehouse_id,qty,o.planned_unit_cost,'production_receipt',day);
  INSERT INTO public.production_order_movements(tenant_id,order_id,kind,quantity,unit_cost,value,movement_date,stock_movement_id,created_by)
  VALUES (t,o.id,'receipt',qty,o.planned_unit_cost,val,day,m,actor);
  UPDATE public.production_orders x SET received_quantity=x.received_quantity+qty,received_value=x.received_value+val WHERE x.id=o.id;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'receive',jsonb_build_object('date',day,'quantity',qty));

 ELSIF _action='complete' THEN
  IF o.status<>'released' THEN RAISE EXCEPTION 'Ordre lancé requis' USING ERRCODE='55000'; END IF;
  UPDATE public.production_orders x SET status='completed',completed_by=actor,completed_at=now() WHERE x.id=o.id;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'complete');

 ELSIF _action='close' THEN
  IF o.status<>'completed' THEN RAISE EXCEPTION 'Seul un ordre terminé peut être clôturé' USING ERRCODE='55000'; END IF;
  day:=qerp_module_internal.pp_iso_date(_data->>'date','Date de clôture');
  v_actual:=round(o.issued_value-o.returned_value+o.activity_value,2);
  v_variance:=round(v_actual-o.received_value,2);
  to_stock:=0;
  IF o.received_quantity>0 AND v_variance<>0 THEN
   PERFORM public.lock_inventory_scope(t,ARRAY[o.receipt_warehouse_id],ARRAY[o.item_id]);
   SELECT i.quantity_on_hand,coalesce(i.average_cost,0) INTO on_hand,avg_cost FROM public.items i WHERE i.tenant_id=t AND i.id=o.item_id;
   IF on_hand>0 THEN
    share:=least(on_hand/o.received_quantity,1);
    to_stock:=round(v_variance*share,2);
    IF on_hand*avg_cost+to_stock<0 THEN
     RAISE EXCEPTION 'Écart négatif supérieur à la valeur du stock de l''article : vérifiez les mouvements de l''ordre' USING ERRCODE='22023'; END IF;
    IF to_stock<>0 THEN
     UPDATE public.items i SET average_cost=round((on_hand*avg_cost+to_stock)/on_hand,4) WHERE i.tenant_id=t AND i.id=o.item_id;
     SELECT coalesce(x.auto_je_on_movement,true) INTO permanent FROM public.inventory_settings x WHERE x.tenant_id=t;
     IF coalesce(permanent,true) THEN
      stock_acc:=public.require_posting_account(t,public.warehouse_stock_role(o.receipt_warehouse_id),public.item_account_set(o.item_id));
      var_acc:=public.require_posting_account(t,'STOCK_VARIATION',public.item_account_set(o.item_id));
      entry:=gen_random_uuid();
      INSERT INTO public.journal_entries(id,tenant_id,entry_number,entry_date,description,source,status,created_by)
      VALUES (entry,t,'JE-PP-'||to_char(day,'YYYYMMDD')||'-'||substr(entry::text,1,8),day,
       'Écart de coût de l''ordre de fabrication '||o.number,'production_variance','draft',actor);
      INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description)
      VALUES (entry,CASE WHEN to_stock>0 THEN stock_acc ELSE var_acc END,abs(to_stock),0,'Écart de coût '||o.number),
             (entry,CASE WHEN to_stock>0 THEN var_acc ELSE stock_acc END,0,abs(to_stock),'Écart de coût '||o.number);
      UPDATE public.journal_entries x SET status='posted',posted_by=actor,posted_at=now() WHERE x.id=entry;
     END IF;
    END IF;
   END IF;
  END IF;
  UPDATE public.production_orders x SET status='closed',closed_by=actor,closed_at=now(),close_date=day,actual_cost=v_actual,
   variance=v_variance,variance_to_stock=to_stock,close_entry_id=entry WHERE x.id=o.id;
  PERFORM qerp_module_internal.pp_order_log(t,o.id,'close',jsonb_build_object('actual_cost',v_actual,'variance',v_variance,'to_stock',to_stock));
 END IF;

 IF _action<>'create' THEN
  UPDATE public.production_orders x SET row_version=x.row_version+1,updated_at=now() WHERE x.id=o.id;
 END IF;
 result:=qerp_module_internal.pp_order_document(t,o.id);
 INSERT INTO public.production_order_requests(tenant_id,actor_id,request_id,payload,response) VALUES (t,actor,req,payload,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_order(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_order(text,jsonb) TO authenticated;

-- 6. Paramètres : la fonction de V380 gagne les paramètres d'exécution et la consommation automatique par article.
CREATE OR REPLACE FUNCTION public.production_settings(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid(); s public.production_settings;
 before_value jsonb; after_value jsonb; reason text; k text; pct numeric; item uuid; old_flag boolean;
BEGIN
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;
 PERFORM public.require_company_module('Production');
 IF _action='read' THEN
  IF _data-ARRAY['expected_tenant']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  IF public.has_permission(actor,'production.read') IS NOT TRUE AND public.has_permission(actor,'production.manage') IS NOT TRUE
     AND public.has_permission(actor,'production.settings') IS NOT TRUE THEN
   RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
  SELECT * INTO s FROM public.production_settings x WHERE x.tenant_id=t;
  RETURN jsonb_build_object('tenant_id',t,'approval_second_person',coalesce(s.approval_second_person,true),
   'backflush_default',coalesce(s.backflush_default,false),'over_receipt_pct',coalesce(s.over_receipt_pct,0),
   'require_activity_rate',coalesce(s.require_activity_rate,true),
   'release_requires_availability',coalesce(s.release_requires_availability,false),
   'updated_at',s.updated_at,'updated_by',s.updated_by,
   'can_edit',coalesce(public.has_permission(actor,'production.settings'),false),
   'item_policies',coalesce((SELECT jsonb_agg(jsonb_build_object('item_id',p.item_id,'item_code',i.code,'item_name',i.name,'backflush',p.backflush)
      ORDER BY i.code) FROM public.production_item_policies p JOIN public.items i ON i.tenant_id=t AND i.id=p.item_id
     WHERE p.tenant_id=t),'[]'::jsonb),
   'events',coalesce((SELECT jsonb_agg(jsonb_build_object('seq',e.seq,'actor_id',e.actor_id,'before',e.before_value,'after',e.after_value,
      'reason',e.reason,'occurred_at',e.occurred_at) ORDER BY e.seq DESC)
     FROM (SELECT * FROM public.production_settings_events x WHERE x.tenant_id=t ORDER BY x.seq DESC LIMIT 50) e),'[]'::jsonb));
 END IF;
 IF _action NOT IN ('save','item_policy') THEN RAISE EXCEPTION 'Action inconnue' USING ERRCODE='22023'; END IF;
 IF public.has_permission(actor,'production.settings') IS NOT TRUE THEN
  RAISE EXCEPTION 'Droit production.settings requis' USING ERRCODE='42501'; END IF;
 reason:=nullif(btrim(_data->>'reason'),'');
 IF _action='save' THEN
  IF _data-ARRAY['expected_tenant','reason','approval_second_person','backflush_default','over_receipt_pct','require_activity_rate',
     'release_requires_availability']<>'{}'::jsonb THEN
   RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  FOREACH k IN ARRAY ARRAY['approval_second_person','backflush_default','require_activity_rate','release_requires_availability'] LOOP
   IF _data ? k AND jsonb_typeof(_data->k) IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION '% doit être vrai ou faux',k USING ERRCODE='22023'; END IF;
  END LOOP;
  IF _data ? 'over_receipt_pct' THEN
   IF jsonb_typeof(_data->'over_receipt_pct') NOT IN ('number','string') OR (_data->>'over_receipt_pct') !~ '^[0-9]{1,3}([.][0-9]{1,2})?$'
      OR (_data->>'over_receipt_pct')::numeric>100 THEN
    RAISE EXCEPTION 'Tolérance d''entrée : pourcentage de 0 à 100 requis' USING ERRCODE='22023'; END IF;
   pct:=(_data->>'over_receipt_pct')::numeric;
  END IF;
  IF reason IS NULL THEN RAISE EXCEPTION 'Motif requis' USING ERRCODE='22023'; END IF;
  INSERT INTO public.production_settings(tenant_id) VALUES (t) ON CONFLICT (tenant_id) DO NOTHING;
  SELECT * INTO s FROM public.production_settings x WHERE x.tenant_id=t FOR UPDATE;
  before_value:=jsonb_build_object('approval_second_person',s.approval_second_person,'backflush_default',s.backflush_default,
   'over_receipt_pct',s.over_receipt_pct,'require_activity_rate',s.require_activity_rate,
   'release_requires_availability',s.release_requires_availability);
  after_value:=before_value||(_data-ARRAY['expected_tenant','reason','over_receipt_pct'])
   ||CASE WHEN pct IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('over_receipt_pct',pct) END;
  IF before_value<>after_value THEN
   UPDATE public.production_settings x SET approval_second_person=(after_value->>'approval_second_person')::boolean,
    backflush_default=(after_value->>'backflush_default')::boolean,over_receipt_pct=(after_value->>'over_receipt_pct')::numeric,
    require_activity_rate=(after_value->>'require_activity_rate')::boolean,
    release_requires_availability=(after_value->>'release_requires_availability')::boolean,
    updated_by=actor,updated_at=now() WHERE x.tenant_id=t;
   -- Le journal ne garde que les valeurs modifiées.
   INSERT INTO public.production_settings_events(tenant_id,actor_id,before_value,after_value,reason)
   SELECT t,actor,jsonb_object_agg(b.key,b.value),jsonb_object_agg(b.key,a.value),reason
   FROM jsonb_each(before_value) b JOIN jsonb_each(after_value) a ON a.key=b.key WHERE a.value<>b.value;
  END IF;
 ELSE
  IF _data-ARRAY['expected_tenant','reason','item_id','backflush']<>'{}'::jsonb OR _data->>'item_id' IS NULL
     OR NOT (_data ? 'backflush') OR jsonb_typeof(_data->'backflush') NOT IN ('boolean','null') THEN
   RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  IF reason IS NULL THEN RAISE EXCEPTION 'Motif requis' USING ERRCODE='22023'; END IF;
  item:=(_data->>'item_id')::uuid;
  PERFORM i.id FROM public.items i WHERE i.tenant_id=t AND i.id=item AND i.item_type='stock' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article stocké de la société requis' USING ERRCODE='22023'; END IF;
  SELECT p.backflush INTO old_flag FROM public.production_item_policies p WHERE p.tenant_id=t AND p.item_id=item FOR UPDATE;
  IF jsonb_typeof(_data->'backflush')='null' THEN
   DELETE FROM public.production_item_policies p WHERE p.tenant_id=t AND p.item_id=item;
  ELSE
   INSERT INTO public.production_item_policies(tenant_id,item_id,backflush,updated_by) VALUES (t,item,(_data->>'backflush')::boolean,actor)
   ON CONFLICT (tenant_id,item_id) DO UPDATE SET backflush=excluded.backflush,updated_by=excluded.updated_by,updated_at=now();
  END IF;
  IF old_flag IS DISTINCT FROM (_data->>'backflush')::boolean THEN
   INSERT INTO public.production_settings_events(tenant_id,actor_id,before_value,after_value,reason)
   VALUES (t,actor,jsonb_build_object('item_id',item,'backflush',old_flag),jsonb_build_object('item_id',item,'backflush',_data->'backflush'),reason);
  END IF;
 END IF;
 RETURN public.production_settings('read',jsonb_build_object('expected_tenant',t));
END $fn$;
REVOKE ALL ON FUNCTION public.production_settings(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_settings(text,jsonb) TO authenticated;

-- 7. Libellés des écritures de stock de la production.
DO $mig$
DECLARE f oid; def text; changed text;
BEGIN
 SELECT p.oid INTO STRICT f FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.proname='on_stock_movement_je';
 def:=pg_catalog.pg_get_functiondef(f);
 changed:=replace(def,'WHEN ''maintenance_return'' THEN ''Retour en stock — maintenance''',
  'WHEN ''maintenance_return'' THEN ''Retour en stock — maintenance''
              WHEN ''production_issue'' THEN ''Sortie de stock — ordre de fabrication''
              WHEN ''production_return'' THEN ''Retour en stock — ordre de fabrication''
              WHEN ''production_receipt'' THEN ''Entrée en stock — production''');
 IF changed=def THEN RAISE EXCEPTION 'V381 : libellé maintenance introuvable dans on_stock_movement_je'; END IF;
 EXECUTE changed;
END $mig$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
SELECT public.install_tenant_isolation_triggers();
