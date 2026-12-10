-- Physical equipment identities are distinct from catalogue articles and from fixed assets.
CREATE TABLE public.inventory_equipment (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  manufacturer_serial text,
  model text,
  origin text NOT NULL CHECK (origin IN ('administrative','capitalized','stock')),
  item_id uuid REFERENCES public.items(id),
  item_code text,
  item_name text,
  asset_id uuid REFERENCES public.assets(id),
  asset_code text,
  base_quantity numeric(18,2),
  base_unit text,
  base_unit_id uuid,
  park_id uuid,
  park_label text,
  warehouse_id uuid,
  warehouse_label text,
  condition text NOT NULL CHECK (condition IN ('serviceable','damaged','unserviceable')),
  location text,
  accessories text,
  custody_event_id uuid,
  version integer NOT NULL CHECK (version>0),
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  UNIQUE (tenant_id,code),
  UNIQUE (tenant_id,asset_id),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (park_id,tenant_id) REFERENCES public.warehouses(id,tenant_id),
  FOREIGN KEY (warehouse_id,tenant_id) REFERENCES public.warehouses(id,tenant_id),
  CHECK (asset_id IS NULL OR origin='capitalized'),
  CHECK (
    (origin='stock' AND item_id IS NOT NULL AND base_quantity IS NOT NULL AND base_quantity>0
      AND base_unit IS NOT NULL AND park_id IS NOT NULL AND warehouse_id IS NOT NULL
      AND (warehouse_id=park_id OR (custody_event_id IS NULL AND condition='serviceable')))
    OR (origin<>'stock' AND base_quantity IS NULL AND base_unit IS NULL AND park_id IS NULL AND warehouse_id IS NULL)
  )
);

CREATE TABLE public.inventory_equipment_events (
  id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  equipment_id uuid NOT NULL,
  version integer NOT NULL,
  action text NOT NULL CHECK (action IN ('save','handover','reassign','return','inspect')),
  occurred_on date NOT NULL,
  recorded_at timestamptz NOT NULL,
  actor_id uuid NOT NULL,
  actor_name text NOT NULL,
  company_name text NOT NULL,
  previous_custody_event_id uuid,
  previous_holder jsonb,
  holder jsonb,
  due_on date,
  location text,
  condition text NOT NULL,
  reason text,
  accessories text,
  transfer_id uuid UNIQUE,
  transfer_date date,
  from_warehouse_label text,
  to_warehouse_label text,
  equipment_snapshot jsonb NOT NULL,
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id) ON DELETE CASCADE,
  UNIQUE (tenant_id,equipment_id,id),
  UNIQUE (tenant_id,equipment_id,version)
);
ALTER TABLE public.inventory_equipment ADD FOREIGN KEY (tenant_id,id,custody_event_id)
  REFERENCES public.inventory_equipment_events(tenant_id,equipment_id,id);
ALTER TABLE public.inventory_equipment_events ADD FOREIGN KEY (tenant_id,equipment_id,previous_custody_event_id)
  REFERENCES public.inventory_equipment_events(tenant_id,equipment_id,id);

CREATE TABLE qerp_module_internal.inventory_equipment_requests (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  request_hash bytea NOT NULL,
  response jsonb NOT NULL,
  PRIMARY KEY (tenant_id,request_id)
);

CREATE INDEX inventory_equipment_park_claim ON public.inventory_equipment(tenant_id,warehouse_id,item_id)
  WHERE warehouse_id=park_id;
CREATE INDEX inventory_equipment_park ON public.inventory_equipment(tenant_id,park_id) WHERE park_id IS NOT NULL;
CREATE INDEX inventory_equipment_warehouse ON public.inventory_equipment(tenant_id,warehouse_id) WHERE warehouse_id IS NOT NULL;
ALTER TABLE public.inventory_equipment ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_equipment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE qerp_module_internal.inventory_equipment_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.inventory_equipment,public.inventory_equipment_events,qerp_module_internal.inventory_equipment_requests
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION qerp_module_internal.equipment_park_claimed(_tenant uuid,_park uuid,_item uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(sum(e.base_quantity),0)
  FROM public.inventory_equipment e
  WHERE e.tenant_id=_tenant AND e.warehouse_id=_park AND e.park_id=_park AND e.item_id=_item
$$;

CREATE FUNCTION qerp_module_internal.equipment_park_traceable(_tenant uuid,_park uuid,_item uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT coalesce(sum(l.qty_remaining),0)
  FROM public.stock_valuation_layers l
  WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.warehouse_id=_park AND l.qty_remaining>0
$$;

-- Call under the V166 warehouse/item locks, after any incoming transfer has posted.
CREATE FUNCTION qerp_module_internal.require_equipment_park_capacity(_tenant uuid,_park uuid,_item uuid,_incoming numeric)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE physical numeric;
BEGIN
  SELECT l.quantity_on_hand INTO physical FROM public.item_locations l
  WHERE l.tenant_id=_tenant AND l.warehouse_id=_park AND l.item_id=_item FOR UPDATE;
  IF least(coalesce(physical,0),qerp_module_internal.equipment_park_traceable(_tenant,_park,_item))
    <qerp_module_internal.equipment_park_claimed(_tenant,_park,_item)+_incoming THEN
    RAISE EXCEPTION 'Quantité traçable non affectée insuffisante dans ce parc' USING ERRCODE='55000';
  END IF;
END $$;

-- V166 has already consumed or moved the layers when it changes the per-warehouse balance.
-- Test the remaining physical and traceable quantity for every write path, including ordinary
-- transfers, adjustments and inventory counts. The custody RPC changes its own claim atomically.
CREATE FUNCTION qerp_module_internal.guard_equipment_park_balance() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  claimed numeric;
  remaining numeric:=0;
BEGIN
  IF TG_OP='UPDATE' AND (NEW.tenant_id,NEW.warehouse_id,NEW.item_id)=(OLD.tenant_id,OLD.warehouse_id,OLD.item_id) THEN
    IF NEW.quantity_on_hand>=OLD.quantity_on_hand THEN RETURN NEW; END IF;
    remaining:=NEW.quantity_on_hand;
  END IF;
  claimed:=qerp_module_internal.equipment_park_claimed(OLD.tenant_id,OLD.warehouse_id,OLD.item_id);
  IF claimed>0 AND (remaining<claimed
      OR qerp_module_internal.equipment_park_traceable(OLD.tenant_id,OLD.warehouse_id,OLD.item_id)<claimed) THEN
    RAISE EXCEPTION 'Quantité réservée au registre des équipements : utilisez une opération de garde'
      USING ERRCODE='55000';
  END IF;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_equipment_park_balance BEFORE UPDATE OR DELETE ON public.item_locations
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_equipment_park_balance();

CREATE FUNCTION qerp_module_internal.guard_equipment_warehouse() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF (NEW.purpose<>'equipment_custody' OR NEW.kind<>'standard' OR NEW.status<>'active')
    AND EXISTS (SELECT FROM public.inventory_equipment e WHERE e.tenant_id=OLD.tenant_id AND e.park_id=OLD.id) THEN
    RAISE EXCEPTION 'Ce parc est utilisé par le registre des équipements' USING ERRCODE='55000';
  END IF;
  IF (NEW.purpose<>'stock' OR NEW.kind<>'standard') AND EXISTS (
    SELECT FROM public.inventory_equipment e
    WHERE e.tenant_id=OLD.tenant_id AND e.warehouse_id=OLD.id AND e.park_id<>OLD.id
  ) THEN
    RAISE EXCEPTION 'Des équipements sont suivis dans ce dépôt de stock' USING ERRCODE='55000';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER guard_equipment_warehouse BEFORE UPDATE OF purpose,kind,status ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_equipment_warehouse();

CREATE FUNCTION qerp_module_internal.equipment_warehouse(_tenant uuid,_id uuid,_purpose text)
RETURNS public.warehouses LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE w public.warehouses%ROWTYPE;
BEGIN
  SELECT d.* INTO w FROM public.warehouses d
  WHERE d.id=_id AND d.tenant_id=_tenant AND d.status='active' AND d.kind='standard' AND d.purpose=_purpose
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sélectionnez un dépôt actif de la société avec le bon usage (stock ou parc)'
      USING ERRCODE='QG015';
  END IF;
  RETURN w;
END $$;

CREATE FUNCTION qerp_module_internal.equipment_record(_equipment public.inventory_equipment) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT (to_jsonb(_equipment)-ARRAY['tenant_id','base_unit_id','custody_event_id']) || jsonb_build_object(
    'base_quantity',_equipment.base_quantity::text,
    'availability',CASE WHEN _equipment.custody_event_id IS NOT NULL THEN 'assigned'
      WHEN _equipment.condition<>'serviceable' THEN 'blocked' ELSE 'available' END,
    'current_custody',(
      SELECT jsonb_build_object('event_id',e.id,'holder',e.holder,'occurred_on',e.occurred_on,'due_on',e.due_on)
      FROM public.inventory_equipment_events e WHERE e.id=_equipment.custody_event_id))
$$;

CREATE FUNCTION qerp_module_internal.equipment_options(_tenant uuid,_assign boolean,_assets boolean) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
  SELECT jsonb_build_object(
    'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',i.id,'code',i.code,'name',i.name,
      'unit',i.unit,'item_type',i.item_type) ORDER BY i.code,i.id)
      FROM public.items i WHERE i.tenant_id=_tenant AND i.status='active' AND _assign),'[]'),
    'warehouses',coalesce((SELECT jsonb_agg(jsonb_build_object('id',w.id,'code',w.code,'name',w.name,'purpose',w.purpose)
      ORDER BY w.code,w.id) FROM public.warehouses w
      WHERE w.tenant_id=_tenant AND w.status='active' AND w.kind='standard' AND _assign),'[]'),
    'assets',coalesce((SELECT jsonb_agg(jsonb_build_object('id',a.id,'code',a.asset_code,'name',a.name) ORDER BY a.asset_code,a.id)
      FROM public.assets a WHERE a.tenant_id=_tenant AND a.status='active' AND _assets),'[]'),
    'people',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.full_name) ORDER BY p.full_name,p.id)
      FROM public.profiles p WHERE p.tenant_id=_tenant AND nullif(btrim(p.full_name),'') IS NOT NULL AND _assign),'[]'))
$$;

CREATE FUNCTION qerp_module_internal.equipment_text(_data jsonb,_field text,_max integer,_required boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE value text:=nullif(btrim(_data->>_field),'');
BEGIN
  IF coalesce(jsonb_typeof(_data->_field),'null') NOT IN ('string','null') OR length(value)>_max
    OR (_required AND (value IS NULL OR value !~ '[^[:space:]]')) THEN
    RAISE EXCEPTION 'Champ équipement invalide ou obligatoire : %',_field USING ERRCODE='22023';
  END IF;
  RETURN value;
END $$;

CREATE FUNCTION public.inventory_equipment(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid:=auth.uid();
  tenant_scope uuid;
  actor_label text;
  company_label text;
  can_assign boolean;
  can_transfer boolean;
  can_link_asset boolean;
  permissions jsonb;
  allowed text[];
  unit_id uuid;
  request_key uuid;
  content_hash bytea;
  saved qerp_module_internal.inventory_equipment_requests%ROWTYPE;
  unit public.inventory_equipment%ROWTYPE;
  prior public.inventory_equipment_events%ROWTYPE;
  history public.inventory_equipment_events%ROWTYPE;
  item public.items%ROWTYPE;
  fixed_asset public.assets%ROWTYPE;
  source public.warehouses%ROWTYPE;
  destination public.warehouses%ROWTYPE;
  park public.warehouses%ROWTYPE;
  event_id uuid:=gen_random_uuid();
  event_time timestamptz:=clock_timestamp();
  event_day date:=CURRENT_DATE;
  last_event_day date;
  holder jsonb;
  holder_type text;
  holder_label text;
  holder_profile uuid;
  due_day date;
  reason text;
  destination_id uuid;
  transfer_id uuid;
  quantity_text text;
  reply jsonb;
BEGIN
  -- Hold the current profile and module row so a company switch or module deactivation waits.
  SELECT p.tenant_id,coalesce(nullif(btrim(p.full_name),''),p.id::text)
    INTO tenant_scope,actor_label FROM public.profiles p WHERE p.id=actor FOR SHARE;
  IF tenant_scope IS NULL THEN RAISE EXCEPTION 'Société active requise' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(_data) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Objet équipement requis' USING ERRCODE='22023';
  END IF;
  IF (_action IS DISTINCT FROM 'read' OR _data ? 'expected_tenant_id')
    AND (_data->>'expected_tenant_id')::uuid IS DISTINCT FROM tenant_scope THEN
    RAISE EXCEPTION 'La société active a changé' USING ERRCODE='42501';
  END IF;
  PERFORM FROM public.tenant_modules m WHERE m.tenant_id=tenant_scope AND m.module_name='Inventory' FOR SHARE;
  PERFORM public.require_company_module('Inventory');
  IF NOT public.can_access_alert_module('Inventory') THEN
    RAISE EXCEPTION 'Accès Stocks requis' USING ERRCODE='42501';
  END IF;

  can_assign:=public.has_inventory_perm(actor,'assign_equipment');
  can_transfer:=public.has_inventory_perm(actor,'transfer');
  can_link_asset:=can_assign AND public.can_access_alert_module('FixedAssets');
  permissions:=jsonb_build_object('assign',can_assign,'transfer',can_transfer,'link_asset',can_link_asset);
  unit_id:=(_data->>'id')::uuid;

  IF _action='read' THEN
    IF _data-ARRAY['expected_tenant_id','id','options']<>'{}'
      OR (_data ? 'options' AND jsonb_typeof(_data->'options') IS DISTINCT FROM 'boolean')
      OR (unit_id IS NOT NULL AND coalesce((_data->>'options')::boolean,false)) THEN
      RAISE EXCEPTION 'Filtre du registre invalide' USING ERRCODE='22023';
    END IF;
    reply:=jsonb_build_object('tenant_id',tenant_scope,'permissions',permissions,'today',CURRENT_DATE);
    IF coalesce((_data->>'options')::boolean,false) THEN
      RETURN reply||jsonb_build_object('options',qerp_module_internal.equipment_options(tenant_scope,can_assign,can_link_asset));
    END IF;
    IF unit_id IS NULL THEN
      RETURN reply||jsonb_build_object('equipment',coalesce((
        SELECT jsonb_agg(qerp_module_internal.equipment_record(e) ORDER BY e.code,e.id)
        FROM public.inventory_equipment e WHERE e.tenant_id=tenant_scope),'[]'));
    END IF;
    SELECT reply||jsonb_build_object('equipment',qerp_module_internal.equipment_record(e),'events',coalesce((
      SELECT jsonb_agg(to_jsonb(h)-'tenant_id' ORDER BY h.version DESC)
      FROM public.inventory_equipment_events h WHERE h.tenant_id=e.tenant_id AND h.equipment_id=e.id),'[]'))
    INTO reply FROM public.inventory_equipment e WHERE e.tenant_id=tenant_scope AND e.id=unit_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
    RETURN reply;
  END IF;

  IF NOT can_assign THEN RAISE EXCEPTION 'Droit requis : inventory.assign_equipment' USING ERRCODE='42501'; END IF;
  allowed:=ARRAY['expected_tenant_id','request_id','id','expected_version','reason'];
  CASE _action
    WHEN 'save' THEN
      allowed:=allowed||ARRAY['name','manufacturer_serial','model'];
      IF unit_id IS NULL THEN allowed:=allowed||ARRAY['code','origin','item_id','asset_id','park_id','warehouse_id',
        'base_quantity','base_unit','condition','location','accessories']; END IF;
    WHEN 'handover','reassign' THEN
      allowed:=allowed||ARRAY['occurred_on','condition','location','accessories','holder_kind','holder_name','holder_profile_id','due_on'];
    WHEN 'return','inspect' THEN
      allowed:=allowed||ARRAY['occurred_on','condition','location','accessories','warehouse_id'];
    ELSE RAISE EXCEPTION 'Action équipement inconnue' USING ERRCODE='22023';
  END CASE;
  request_key:=(_data->>'request_id')::uuid;
  IF request_key IS NULL OR (_action<>'save' AND unit_id IS NULL)
    OR (unit_id IS NULL AND _data ? 'expected_version') OR _data-allowed<>'{}' THEN
    RAISE EXCEPTION 'Champs équipement ou référence de requête invalides' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('inventory-equipment:'||tenant_scope::text||':'||request_key::text,0));
  content_hash:=sha256(convert_to(jsonb_build_array(_action,_data)::text,'UTF8'));
  SELECT r.* INTO saved FROM qerp_module_internal.inventory_equipment_requests r
  WHERE r.tenant_id=tenant_scope AND r.request_id=request_key;
  IF FOUND THEN
    IF saved.actor_id<>actor THEN RAISE EXCEPTION 'Référence de requête indisponible' USING ERRCODE='42501'; END IF;
    IF saved.request_hash<>content_hash THEN
      RAISE EXCEPTION 'Une requête déjà enregistrée ne peut pas changer' USING ERRCODE='22023';
    END IF;
    RETURN saved.response;
  END IF;

  SELECT coalesce(nullif(btrim(t.legal_name),''),t.name) INTO company_label FROM public.tenants t WHERE t.id=tenant_scope;
  IF unit_id IS NOT NULL THEN
    SELECT e.* INTO unit FROM public.inventory_equipment e WHERE e.tenant_id=tenant_scope AND e.id=unit_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
    IF (_data->>'expected_version')::integer IS DISTINCT FROM unit.version THEN
      RAISE EXCEPTION 'Cet équipement a changé. Rechargez sa fiche' USING ERRCODE='55000';
    END IF;
    SELECT e.* INTO prior FROM public.inventory_equipment_events e WHERE e.id=unit.custody_event_id;
    unit.version:=unit.version+1;
  END IF;
  unit.updated_at:=event_time;
  reason:=qerp_module_internal.equipment_text(_data,'reason',500,_action<>'save');

  IF _action='save' THEN
    unit.name:=qerp_module_internal.equipment_text(_data,'name',160,true);
    unit.manufacturer_serial:=qerp_module_internal.equipment_text(_data,'manufacturer_serial',120);
    unit.model:=qerp_module_internal.equipment_text(_data,'model',120);
    IF unit_id IS NULL THEN
      unit.id:=gen_random_uuid();
      unit.tenant_id:=tenant_scope;
      unit.code:=coalesce(upper(qerp_module_internal.equipment_text(_data,'code',64)),'EQ-'||upper(replace(unit.id::text,'-','')));
      unit.origin:=_data->>'origin';
      unit.condition:=coalesce(_data->>'condition','serviceable');
      unit.location:=qerp_module_internal.equipment_text(_data,'location',160);
      unit.accessories:=qerp_module_internal.equipment_text(_data,'accessories',500);
      unit.version:=1;
      unit.created_at:=event_time;

      IF coalesce(unit.origin,'') NOT IN ('administrative','capitalized','stock')
        OR unit.condition NOT IN ('serviceable','damaged','unserviceable')
        OR (unit.origin<>'capitalized' AND _data->>'asset_id' IS NOT NULL)
        OR (unit.origin<>'stock' AND _data ?| ARRAY['park_id','warehouse_id','base_quantity','base_unit']) THEN
        RAISE EXCEPTION 'Origine, état ou lien physique et comptable incompatibles' USING ERRCODE='22023';
      END IF;
      IF _data->>'asset_id' IS NOT NULL THEN
        IF NOT can_link_asset THEN RAISE EXCEPTION 'Accès Immobilisations requis pour lier une fiche' USING ERRCODE='42501'; END IF;
        SELECT a.* INTO fixed_asset FROM public.assets a
        WHERE a.id=(_data->>'asset_id')::uuid AND a.tenant_id=tenant_scope AND a.status='active' FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Immobilisation active introuvable dans la société' USING ERRCODE='42501'; END IF;
        unit.asset_id:=fixed_asset.id;
        unit.asset_code:=fixed_asset.asset_code;
      END IF;

      unit.item_id:=(_data->>'item_id')::uuid;
      IF unit.origin='stock' THEN
        IF NOT can_transfer THEN RAISE EXCEPTION 'Droit requis : inventory.transfer' USING ERRCODE='42501'; END IF;
        quantity_text:=_data->>'base_quantity';
        IF coalesce(quantity_text,'') !~ '^[0-9]{1,16}([.][0-9]{1,2})?$' OR quantity_text::numeric<=0 THEN
          RAISE EXCEPTION 'Quantité de base positive requise, avec deux décimales au maximum' USING ERRCODE='22023';
        END IF;
        unit.base_quantity:=quantity_text::numeric;
        unit.park_id:=(_data->>'park_id')::uuid;
        unit.warehouse_id:=(_data->>'warehouse_id')::uuid;
        park:=qerp_module_internal.equipment_warehouse(tenant_scope,unit.park_id,'equipment_custody');
        source:=qerp_module_internal.equipment_warehouse(tenant_scope,unit.warehouse_id,
          CASE WHEN unit.warehouse_id=unit.park_id THEN 'equipment_custody' ELSE 'stock' END);
        PERFORM public.lock_inventory_scope(tenant_scope,ARRAY[park.id,source.id],ARRAY[unit.item_id]);
        SELECT i.* INTO item FROM public.items i WHERE i.id=unit.item_id AND i.tenant_id=tenant_scope
          AND i.item_type='stock' AND i.status='active';
        IF NOT FOUND OR nullif(btrim(item.unit),'') IS NULL OR (_data->>'base_unit') IS DISTINCT FROM item.unit THEN
          RAISE EXCEPTION 'Article stocké actif et unité de base affichée requis' USING ERRCODE='QG015';
        END IF;
        IF source.id=park.id THEN
          PERFORM qerp_module_internal.require_equipment_park_capacity(tenant_scope,park.id,item.id,unit.base_quantity);
        ELSIF unit.condition<>'serviceable' THEN
          RAISE EXCEPTION 'Un équipement endommagé ou hors service doit se trouver dans le parc de garde' USING ERRCODE='22023';
        END IF;
        unit.park_label:=park.code||' · '||park.name;
        unit.warehouse_label:=source.code||' · '||source.name;
        unit.base_unit:=item.unit;
        unit.base_unit_id:=item.unit_id;
      ELSIF unit.item_id IS NOT NULL THEN
        SELECT i.* INTO item FROM public.items i WHERE i.id=unit.item_id AND i.tenant_id=tenant_scope FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
      END IF;
      unit.item_code:=item.code;
      unit.item_name:=item.name;
      INSERT INTO public.inventory_equipment SELECT (unit).*;
    END IF;
    holder:=prior.holder;
    due_day:=prior.due_on;
  ELSE
    IF coalesce(_data->>'occurred_on','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
      RAISE EXCEPTION 'Date de l’événement requise' USING ERRCODE='22023';
    END IF;
    event_day:=(_data->>'occurred_on')::date;
    SELECT max(e.occurred_on) INTO last_event_day FROM public.inventory_equipment_events e
    WHERE e.tenant_id=tenant_scope AND e.equipment_id=unit.id AND e.action<>'save';
    IF event_day>CURRENT_DATE OR event_day<last_event_day THEN
      RAISE EXCEPTION 'Date future ou antérieure à la dernière opération de garde' USING ERRCODE='22023';
    END IF;
    unit.location:=qerp_module_internal.equipment_text(_data,'location',160,true);
    IF _data ? 'accessories' THEN unit.accessories:=qerp_module_internal.equipment_text(_data,'accessories',500); END IF;
    unit.condition:=coalesce(_data->>'condition','');
    IF unit.condition NOT IN ('serviceable','damaged','unserviceable') THEN
      RAISE EXCEPTION 'État technique requis' USING ERRCODE='22023';
    END IF;
    holder:=prior.holder;
    due_day:=prior.due_on;

    IF _action IN ('handover','reassign') THEN
      IF (_action='handover' AND prior.id IS NOT NULL) OR (_action='reassign' AND prior.id IS NULL) THEN
        RAISE EXCEPTION 'La garde en cours ne permet pas cette opération' USING ERRCODE='55000';
      END IF;
      IF unit.condition<>'serviceable' OR
        EXISTS (SELECT FROM public.inventory_equipment e WHERE e.id=unit.id AND e.condition<>'serviceable') THEN
        RAISE EXCEPTION 'Un contrôle en état de service est requis avant une remise' USING ERRCODE='55000';
      END IF;
      holder_type:=coalesce(_data->>'holder_kind','');
      holder_profile:=(_data->>'holder_profile_id')::uuid;
      holder_label:=qerp_module_internal.equipment_text(_data,'holder_name',160,holder_profile IS NULL);
      IF holder_type NOT IN ('person','service') OR (holder_type='service' AND holder_profile IS NOT NULL) THEN
        RAISE EXCEPTION 'Détenteur personne ou service requis' USING ERRCODE='22023';
      END IF;
      IF holder_profile IS NOT NULL THEN
        SELECT nullif(btrim(p.full_name),'') INTO holder_label
        FROM public.profiles p WHERE p.id=holder_profile AND p.tenant_id=tenant_scope FOR SHARE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Référence de détenteur hors de la société active' USING ERRCODE='42501'; END IF;
        IF holder_label IS NULL OR holder_label !~ '[^[:space:]]' OR length(holder_label)>160 THEN
          RAISE EXCEPTION 'Le compte associé doit avoir un nom utilisable' USING ERRCODE='22023';
        END IF;
      END IF;
      holder:=jsonb_build_object('kind',holder_type,'name',holder_label,'profile_id',holder_profile);
      due_day:=(_data->>'due_on')::date;
      IF due_day<event_day THEN RAISE EXCEPTION 'Échéance antérieure à la date de remise' USING ERRCODE='22023'; END IF;
      unit.custody_event_id:=event_id;
    ELSIF _action='return' THEN
      IF prior.id IS NULL THEN RAISE EXCEPTION 'Aucune garde à clôturer' USING ERRCODE='55000'; END IF;
      unit.custody_event_id:=NULL;
    END IF;

    destination_id:=(_data->>'warehouse_id')::uuid;
    IF destination_id IS NOT NULL AND (
      unit.origin<>'stock' OR unit.condition<>'serviceable' OR unit.custody_event_id IS NOT NULL
      OR unit.warehouse_id<>unit.park_id OR destination_id=unit.park_id
    ) THEN
      RAISE EXCEPTION 'Seul un équipement de stock libre et en état de service peut sortir du parc' USING ERRCODE='22023';
    END IF;

    IF unit.origin='stock' THEN
      IF _action='return' AND unit.condition='serviceable' AND destination_id IS NULL THEN
        RAISE EXCEPTION 'Dépôt de restitution requis pour un équipement en état de service' USING ERRCODE='22023';
      END IF;
      IF unit.warehouse_id<>unit.park_id AND (_action='handover' OR unit.condition<>'serviceable') THEN
        destination_id:=unit.park_id;
      END IF;
      IF destination_id IS NOT NULL THEN
        IF NOT can_transfer THEN RAISE EXCEPTION 'Droit requis : inventory.transfer' USING ERRCODE='42501'; END IF;
        source:=qerp_module_internal.equipment_warehouse(tenant_scope,unit.warehouse_id,
          CASE WHEN unit.warehouse_id=unit.park_id THEN 'equipment_custody' ELSE 'stock' END);
        destination:=qerp_module_internal.equipment_warehouse(tenant_scope,destination_id,
          CASE WHEN destination_id=unit.park_id THEN 'equipment_custody' ELSE 'stock' END);
        PERFORM public.lock_inventory_scope(tenant_scope,ARRAY[source.id,destination.id],ARRAY[unit.item_id]);
        SELECT i.* INTO item FROM public.items i WHERE i.id=unit.item_id AND i.tenant_id=tenant_scope;
        IF NOT FOUND OR item.item_type<>'stock' OR item.unit_id IS DISTINCT FROM unit.base_unit_id
          OR (unit.base_unit_id IS NULL AND item.unit IS DISTINCT FROM unit.base_unit)
          OR (_action='handover' AND item.status<>'active') THEN
          RAISE EXCEPTION 'Article ou unité physique du registre modifiés' USING ERRCODE='QG015';
        END IF;
        unit.warehouse_id:=destination.id;
        unit.warehouse_label:=destination.code||' · '||destination.name;
        IF source.id=unit.park_id THEN
          -- Release only this claim under the same V166 locks as the transfer. Other claims still guard the balance.
          UPDATE public.inventory_equipment e SET warehouse_id=unit.warehouse_id,warehouse_label=unit.warehouse_label,
            custody_event_id=NULL,condition=unit.condition WHERE e.id=unit.id AND e.tenant_id=tenant_scope;
        END IF;
        -- Record the operator's date separately; the physical transfer posts in the current open period.
        transfer_id:=(public.inventory_transfer_pair(tenant_scope,unit.item_id,source.id,destination.id,unit.base_quantity,
          CURRENT_DATE,'Garde équipement '||unit.code)->>'id')::uuid;
        IF destination.id=unit.park_id THEN
          PERFORM qerp_module_internal.require_equipment_park_capacity(tenant_scope,destination.id,unit.item_id,unit.base_quantity);
        END IF;
      END IF;
    END IF;
  END IF;

  INSERT INTO public.inventory_equipment_events (id,tenant_id,equipment_id,version,action,occurred_on,recorded_at,
    actor_id,actor_name,company_name,previous_custody_event_id,previous_holder,holder,due_on,location,condition,reason,
    accessories,transfer_id,transfer_date,from_warehouse_label,to_warehouse_label,equipment_snapshot)
  VALUES (event_id,tenant_scope,unit.id,unit.version,_action,event_day,event_time,
    actor,actor_label,company_label,prior.id,prior.holder,holder,due_day,unit.location,unit.condition,reason,
    unit.accessories,transfer_id,CASE WHEN transfer_id IS NOT NULL THEN CURRENT_DATE END,
    CASE WHEN transfer_id IS NOT NULL THEN source.code||' · '||source.name END,
    CASE WHEN transfer_id IS NOT NULL THEN destination.code||' · '||destination.name END,
    qerp_module_internal.equipment_record(unit)-'current_custody')
  RETURNING * INTO history;

  UPDATE public.inventory_equipment e SET name=unit.name,manufacturer_serial=unit.manufacturer_serial,model=unit.model,
    warehouse_id=unit.warehouse_id,warehouse_label=unit.warehouse_label,condition=unit.condition,location=unit.location,
    accessories=unit.accessories,custody_event_id=unit.custody_event_id,version=unit.version,updated_at=unit.updated_at
  WHERE e.id=unit.id AND e.tenant_id=tenant_scope;
  reply:=jsonb_build_object('tenant_id',tenant_scope,'equipment',qerp_module_internal.equipment_record(unit),
    'event',to_jsonb(history)-'tenant_id');
  INSERT INTO qerp_module_internal.inventory_equipment_requests(tenant_id,request_id,actor_id,request_hash,response)
    VALUES(tenant_scope,request_key,actor,content_hash,reply);
  RETURN reply;
END $$;

REVOKE ALL ON FUNCTION
  qerp_module_internal.equipment_park_claimed(uuid,uuid,uuid),
  qerp_module_internal.equipment_park_traceable(uuid,uuid,uuid),
  qerp_module_internal.require_equipment_park_capacity(uuid,uuid,uuid,numeric),
  qerp_module_internal.guard_equipment_park_balance(),
  qerp_module_internal.guard_equipment_warehouse(),
  qerp_module_internal.equipment_warehouse(uuid,uuid,text),
  qerp_module_internal.equipment_record(public.inventory_equipment),
  qerp_module_internal.equipment_options(uuid,boolean,boolean),
  qerp_module_internal.equipment_text(jsonb,text,integer,boolean)
  FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.inventory_equipment(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.inventory_equipment(text,jsonb) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
