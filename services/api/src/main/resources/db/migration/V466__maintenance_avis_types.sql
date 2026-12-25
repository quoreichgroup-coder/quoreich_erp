-- V466 : Maintenance, avis typés (lot WM-1, première tranche ; audit de la gestion des travaux du 25/12/2026).
--
--   1. Types d'avis par société (demande, panne, compte rendu d'activité par défaut, modifiables) : le type propose le type
--      d'ordre, dit si l'équipement est proposé « à l'arrêt » et si l'avis se clôt avec son ordre.
--   2. Délais par priorité, par société, sans aucune valeur pré-remplie : ils calculent les dates souhaitées de l'avis.
--   3. L'avis se clôt : avec la clôture technique de son ordre, ou à la main sans ordre (motif obligatoire).
--   4. La panne se déclare dès l'avis (équipement à l'arrêt, début de l'arrêt) ; sa fin peut être donnée à la clôture de l'ordre.
--   6. Fiche de l'avis (lecture avec historique) et modification d'un avis avant son ordre.
--   5. S1 de l'audit : les coûts d'un ordre ne sont plus renvoyés à qui n'a pas le droit maintenance.reports.
--
-- Le répartiteur public.maintenance n'est pas redéfini : les corps restent dans qerp_module_internal.

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Types d'avis et délais par priorité.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.eam_notification_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9_]{1,10}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=100),
  category text NOT NULL CHECK (category IN ('request','malfunction','activity')),
  default_order_type text CHECK (default_order_type IS NULL OR default_order_type IN ('corrective','preventive','inspection')),
  breakdown_default boolean NOT NULL DEFAULT false,
  closes_with_order boolean NOT NULL DEFAULT true,
  is_default boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0 CHECK (sort_order BETWEEN 0 AND 9999),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,code),
  CHECK (NOT is_default OR active),
  CHECK (NOT breakdown_default OR category='malfunction')
);
CREATE UNIQUE INDEX eam_notification_types_default ON public.eam_notification_types(tenant_id) WHERE is_default;

CREATE TABLE public.eam_priority_delays (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  priority text NOT NULL CHECK (priority IN ('low','medium','high','urgent')),
  start_days integer CHECK (start_days IS NULL OR start_days BETWEEN 0 AND 3650),
  end_days integer CHECK (end_days IS NULL OR end_days BETWEEN 0 AND 3650),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,priority),
  CHECK (start_days IS NULL OR end_days IS NULL OR end_days>=start_days)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['eam_notification_types','eam_priority_delays'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()))',t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Maintenance''))) WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))',t);
    EXECUTE format('CREATE POLICY eam_access_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.can_access_alert_module(''Maintenance'')))',t);
  END LOOP;
END $$;

ALTER TABLE public.eam_notifications
  ADD COLUMN type_id uuid,
  ADD COLUMN desired_start date,
  ADD COLUMN desired_end date,
  ADD COLUMN closed_at timestamptz,
  ADD COLUMN closed_by uuid,
  ADD COLUMN closing_note text CHECK (closing_note IS NULL OR (btrim(closing_note)<>'' AND length(closing_note)<=1000)),
  ADD CONSTRAINT eam_notifications_type_fk FOREIGN KEY (tenant_id,type_id) REFERENCES public.eam_notification_types(tenant_id,id),
  ADD CONSTRAINT eam_notifications_desired_window CHECK (desired_start IS NULL OR desired_end IS NULL OR desired_end>=desired_start);
CREATE INDEX eam_notifications_type_idx ON public.eam_notifications(tenant_id,type_id) WHERE type_id IS NOT NULL;

-- Le statut s'élargit à « closed » : aucune ligne existante n'est touchée.
ALTER TABLE public.eam_notifications DROP CONSTRAINT eam_notifications_status_check;
ALTER TABLE public.eam_notifications ADD CONSTRAINT eam_notifications_status_check
  CHECK (status IN ('new','qualified','rejected','converted','closed'));
ALTER TABLE public.eam_notifications ADD CONSTRAINT eam_notifications_closed
  CHECK ((status='closed')=(closed_at IS NOT NULL));

ALTER TABLE public.eam_events DROP CONSTRAINT IF EXISTS eam_events_object_type_check;
ALTER TABLE public.eam_events ADD CONSTRAINT eam_events_object_type_check CHECK (object_type = ANY (ARRAY['notification','work_order',
  'object','location','reference','settings','class','characteristic','work_center','task_list','installation','plan','measuring_point',
  'alert','shutdown','baseline','calendar','cost','reliability','crew','rotation','warranty','warranty_claim','notification_type']));

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Types par défaut : le module doit fonctionner sans paramétrage, la société les modifie ensuite.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_ensure_notification_types(_tenant uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.eam_notification_types t WHERE t.tenant_id=_tenant) THEN RETURN; END IF;
  INSERT INTO public.eam_notification_types(tenant_id,code,name,category,default_order_type,breakdown_default,is_default,sort_order) VALUES
    (_tenant,'DEM','Demande de travaux','request','corrective',false,true,10),
    (_tenant,'PAN','Panne','malfunction','corrective',true,false,20),
    (_tenant,'CRA','Compte rendu d''activité','activity',NULL,false,false,30)
  ON CONFLICT DO NOTHING;
END $$;

SELECT qerp_module_internal.eam_ensure_notification_types(t.id) FROM public.tenants t;

-- Type d'un nouvel avis : celui demandé (actif, de la société), sinon le type par défaut, sinon le premier actif.
CREATE FUNCTION qerp_module_internal.eam_notification_type(_tenant uuid,_id uuid) RETURNS public.eam_notification_types
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _t public.eam_notification_types%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_ensure_notification_types(_tenant);
  IF _id IS NOT NULL THEN
    SELECT * INTO _t FROM public.eam_notification_types t WHERE t.tenant_id=_tenant AND t.id=_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Type d''avis introuvable dans la société active' USING ERRCODE='42501'; END IF;
    IF NOT _t.active THEN RAISE EXCEPTION 'Type d''avis % désactivé',_t.code USING ERRCODE='QG050'; END IF;
    RETURN _t;
  END IF;
  SELECT * INTO _t FROM public.eam_notification_types t WHERE t.tenant_id=_tenant AND t.active
   ORDER BY t.is_default DESC,t.sort_order,t.code LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Aucun type d''avis actif : activez-en un dans les paramètres' USING ERRCODE='QG050'; END IF;
  RETURN _t;
END $$;

CREATE FUNCTION qerp_module_internal.eam_notification_types_json(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object(
    'types',coalesce((SELECT jsonb_agg(to_jsonb(t)-'tenant_id'||jsonb_build_object('used',
        EXISTS (SELECT 1 FROM public.eam_notifications n WHERE n.tenant_id=t.tenant_id AND n.type_id=t.id))
        ORDER BY t.sort_order,t.code) FROM public.eam_notification_types t WHERE t.tenant_id=_tenant),'[]'),
    'delays',coalesce((SELECT jsonb_agg(to_jsonb(d)-'tenant_id' ORDER BY d.priority)
        FROM public.eam_priority_delays d WHERE d.tenant_id=_tenant),'[]'))
$$;

CREATE FUNCTION qerp_module_internal.eam_read_notification_types(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
  RETURN qerp_module_internal.eam_notification_types_json(_tenant);
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_notification_type(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _t public.eam_notification_types%ROWTYPE; _id uuid; _code text; _name text; _category text; _order_type text;
  _breakdown boolean; _closes boolean; _default boolean; _active boolean; _sort numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','category','default_order_type',
    'breakdown_default','closes_with_order','is_default','active','sort_order']);
  PERFORM qerp_module_internal.eam_ensure_notification_types(_tenant);
  -- Les types d'une société se modifient un par un : « un seul type par défaut » se décide sous ce verrou.
  PERFORM pg_advisory_xact_lock(hashtextextended('eam-notification-types:'||_tenant::text,0));
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NOT NULL THEN
    SELECT * INTO _t FROM public.eam_notification_types t WHERE t.tenant_id=_tenant AND t.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Type d''avis introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_t.version);
  END IF;
  _code:=upper(btrim(coalesce(qerp_module_internal.eam_text(_data,'code',10,_id IS NULL),_t.code)));
  IF _code !~ '^[A-Z0-9_]{1,10}$' THEN
    RAISE EXCEPTION 'Code du type : 1 à 10 lettres majuscules, chiffres ou tiret bas' USING ERRCODE='22023';
  END IF;
  _name:=coalesce(qerp_module_internal.eam_text(_data,'name',100,_id IS NULL),_t.name);
  _category:=qerp_module_internal.eam_choice(_data,'category',ARRAY['request','malfunction','activity'],coalesce(_t.category,'request'));
  _order_type:=CASE WHEN _data ? 'default_order_type' THEN
      qerp_module_internal.eam_choice(_data,'default_order_type',ARRAY['corrective','preventive','inspection'],NULL)
    ELSE _t.default_order_type END;
  _breakdown:=qerp_module_internal.eam_bool(_data,'breakdown_default',coalesce(_t.breakdown_default,false));
  _closes:=qerp_module_internal.eam_bool(_data,'closes_with_order',coalesce(_t.closes_with_order,true));
  _default:=qerp_module_internal.eam_bool(_data,'is_default',coalesce(_t.is_default,false));
  _active:=qerp_module_internal.eam_bool(_data,'active',coalesce(_t.active,true));
  _sort:=coalesce(qerp_module_internal.eam_number(_data,'sort_order'),_t.sort_order,0);
  IF _sort<>trunc(_sort) OR _sort<0 OR _sort>9999 THEN RAISE EXCEPTION 'Ordre d''affichage : entier de 0 à 9999' USING ERRCODE='22023'; END IF;
  IF _breakdown AND _category<>'malfunction' THEN
    RAISE EXCEPTION 'Seul un type « panne » propose l''équipement à l''arrêt' USING ERRCODE='QG050';
  END IF;
  IF _id IS NOT NULL AND (_code<>_t.code OR _category<>_t.category)
     AND EXISTS (SELECT 1 FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.type_id=_id) THEN
    RAISE EXCEPTION 'Type % déjà utilisé : son code et sa nature sont figés',_t.code USING ERRCODE='QG050';
  END IF;
  IF _default AND NOT _active THEN RAISE EXCEPTION 'Le type par défaut doit rester actif' USING ERRCODE='QG050'; END IF;
  IF EXISTS (SELECT 1 FROM public.eam_notification_types o WHERE o.tenant_id=_tenant AND o.code=_code AND o.id IS DISTINCT FROM _id) THEN
    RAISE EXCEPTION 'Le code % existe déjà',_code USING ERRCODE='QG050';
  END IF;
  -- Il reste toujours un type actif : sans lui, plus aucun avis ne se déclare.
  IF NOT _active AND NOT EXISTS (SELECT 1 FROM public.eam_notification_types o
       WHERE o.tenant_id=_tenant AND o.active AND o.id IS DISTINCT FROM _id) THEN
    RAISE EXCEPTION 'Au moins un type d''avis doit rester actif' USING ERRCODE='QG050';
  END IF;
  IF _default THEN
    UPDATE public.eam_notification_types SET is_default=false,version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND is_default AND id IS DISTINCT FROM _id;
  END IF;
  IF _id IS NULL THEN
    _id:=gen_random_uuid();
    INSERT INTO public.eam_notification_types(id,tenant_id,code,name,category,default_order_type,breakdown_default,closes_with_order,
      is_default,active,sort_order)
    VALUES (_id,_tenant,_code,_name,_category,_order_type,_breakdown,_closes,_default,_active,_sort::integer);
  ELSE
    UPDATE public.eam_notification_types SET code=_code,name=_name,category=_category,default_order_type=_order_type,
      breakdown_default=_breakdown,closes_with_order=_closes,is_default=_default,active=_active,sort_order=_sort::integer,
      version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_id;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification_type',_id,'save',_data-'expected_version'-'id');
  RETURN qerp_module_internal.eam_notification_types_json(_tenant);
END $$;

-- Délais d'une priorité. Deux valeurs vides = plus de délai : la ligne est retirée, rien n'est calculé.
CREATE FUNCTION qerp_module_internal.eam_save_priority_delay(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _priority text; _start numeric; _end numeric; _d public.eam_priority_delays%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['priority','start_days','end_days','expected_version']);
  _priority:=qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],NULL);
  IF _priority IS NULL THEN RAISE EXCEPTION 'Priorité requise' USING ERRCODE='22023'; END IF;
  _start:=qerp_module_internal.eam_number(_data,'start_days'); _end:=qerp_module_internal.eam_number(_data,'end_days');
  IF _start<>trunc(_start) OR _start<0 OR _start>3650 OR _end<>trunc(_end) OR _end<0 OR _end>3650 THEN
    RAISE EXCEPTION 'Délais : nombres entiers de jours, de 0 à 3650' USING ERRCODE='22023';
  END IF;
  IF _end<_start THEN RAISE EXCEPTION 'La fin souhaitée ne peut pas précéder le début souhaité' USING ERRCODE='QG050'; END IF;
  SELECT * INTO _d FROM public.eam_priority_delays d WHERE d.tenant_id=_tenant AND d.priority=_priority FOR UPDATE;
  IF FOUND THEN PERFORM qerp_module_internal.eam_version(_data,_d.version); END IF;
  IF _start IS NULL AND _end IS NULL THEN
    DELETE FROM public.eam_priority_delays WHERE tenant_id=_tenant AND priority=_priority;
  ELSE
    INSERT INTO public.eam_priority_delays(tenant_id,priority,start_days,end_days) VALUES (_tenant,_priority,_start::integer,_end::integer)
    ON CONFLICT (tenant_id,priority) DO UPDATE SET start_days=EXCLUDED.start_days,end_days=EXCLUDED.end_days,
      version=public.eam_priority_delays.version+1,updated_at=now();
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save_priority_delay',_data-'expected_version');
  RETURN qerp_module_internal.eam_notification_types_json(_tenant);
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. L'avis : type, panne dès la déclaration, dates souhaitées.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_notification_json(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT to_jsonb(n)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,
    'type_code',t.code,'type_name',t.name,'type_category',t.category,'type_order_type',t.default_order_type,
    'work_order_id',(SELECT w.id FROM public.eam_work_orders w WHERE w.tenant_id=n.tenant_id AND w.notification_id=n.id AND w.status<>'cancelled'),
    'work_order_number',(SELECT w.number FROM public.eam_work_orders w WHERE w.tenant_id=n.tenant_id AND w.notification_id=n.id AND w.status<>'cancelled'))
  FROM public.eam_notifications n JOIN public.inventory_equipment e ON e.tenant_id=n.tenant_id AND e.id=n.equipment_id
  LEFT JOIN public.eam_notification_types t ON t.tenant_id=n.tenant_id AND t.id=n.type_id
  WHERE n.tenant_id=_tenant AND n.id=_id
$$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_notify(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _eq uuid; _location uuid; _observed timestamptz; _id uuid:=gen_random_uuid(); _number text; _raw jsonb;
  _type public.eam_notification_types%ROWTYPE; _priority text; _delay public.eam_priority_delays%ROWTYPE;
  _breakdown boolean; _start timestamptz;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.notify');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','title','description','priority','observed_at','symptom_id',
    'type_id','breakdown','breakdown_start']);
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
  _type:=qerp_module_internal.eam_notification_type(_tenant,qerp_module_internal.eam_uuid(_data,'type_id'));
  _priority:=qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],'medium');
  -- Panne dès la déclaration : seul un type « panne » la porte ; le début de l'arrêt est le constat s'il n'est pas donné.
  _breakdown:=qerp_module_internal.eam_bool(_data,'breakdown',false);
  IF _breakdown AND _type.category<>'malfunction' THEN
    RAISE EXCEPTION 'Type % : l''arrêt de l''équipement se déclare sur un avis de panne',_type.code USING ERRCODE='QG050';
  END IF;
  IF _breakdown THEN
    _start:=CASE WHEN _data->>'breakdown_start' IS NULL THEN least(_observed,now()) ELSE qerp_module_internal.eam_moment(_data,'breakdown_start') END;
    IF EXISTS (SELECT 1 FROM public.eam_notifications o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq
        AND o.breakdown AND o.status<>'rejected' AND tstzrange(o.breakdown_start,coalesce(o.breakdown_end,'infinity'))
          && tstzrange(_start,'infinity')) THEN
      RAISE EXCEPTION 'Une autre panne de cet équipement couvre déjà cette période' USING ERRCODE='QG050';
    END IF;
  ELSIF _data->>'breakdown_start' IS NOT NULL THEN
    RAISE EXCEPTION 'Début de panne sans équipement à l''arrêt' USING ERRCODE='QG050';
  END IF;
  SELECT * INTO _delay FROM public.eam_priority_delays d WHERE d.tenant_id=_tenant AND d.priority=_priority;
  _number:=qerp_module_internal.eam_next_number(_tenant,'eam_notification');
  INSERT INTO public.eam_notifications(id,tenant_id,number,equipment_id,functional_location_id,title,description,priority,symptom_id,
    observed_at,reported_by,reported_by_name,type_id,breakdown,breakdown_start,desired_start,desired_end)
  VALUES (_id,_tenant,_number,_eq,_location,qerp_module_internal.eam_text(_data,'title',200,true),
    qerp_module_internal.eam_text(_data,'description',4000),_priority,
    qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'symptom_id'),'symptom'),
    _observed,auth.uid(),qerp_module_internal.eam_actor_name(),_type.id,_breakdown,_start,
    _observed::date+_delay.start_days,_observed::date+_delay.end_days);
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_id,'create',
    jsonb_build_object('number',_number,'equipment_id',_eq,'type',_type.code));
  RETURN jsonb_build_object('notification',qerp_module_internal.eam_notification_json(_tenant,_id));
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_read_notifications(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _status text[]; _search text; _from date; _to date; _limit integer; _total integer; _rows jsonb; _type uuid;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['status','search','from','to','limit','type_id']);
  _status:=qerp_module_internal.eam_list_statuses(_data,ARRAY['new','qualified','rejected','converted','closed']);
  _search:=nullif(btrim(qerp_module_internal.eam_text(_data,'search',100)),'');
  _from:=qerp_module_internal.eam_date(_data,'from',NULL); _to:=qerp_module_internal.eam_date(_data,'to',NULL);
  _type:=qerp_module_internal.eam_uuid(_data,'type_id');
  _limit:=qerp_module_internal.eam_list_limit(_data);
  WITH f AS (
    SELECT n.id,n.reported_at FROM public.eam_notifications n
      JOIN public.inventory_equipment e ON e.tenant_id=n.tenant_id AND e.id=n.equipment_id
     WHERE n.tenant_id=_tenant AND (_status IS NULL OR n.status=ANY(_status))
       AND (_type IS NULL OR n.type_id=_type)
       AND (_from IS NULL OR n.reported_at::date>=_from) AND (_to IS NULL OR n.reported_at::date<=_to)
       AND (_search IS NULL OR n.number ILIKE '%'||_search||'%' OR n.title ILIKE '%'||_search||'%'
            OR e.code ILIKE '%'||_search||'%' OR e.name ILIKE '%'||_search||'%'))
  SELECT (SELECT count(*) FROM f),
         coalesce((SELECT jsonb_agg(qerp_module_internal.eam_notification_json(_tenant,p.id) ORDER BY p.reported_at DESC,p.id)
           FROM (SELECT f.id,f.reported_at FROM f ORDER BY f.reported_at DESC,f.id LIMIT _limit) p),'[]')
    INTO _total,_rows;
  RETURN jsonb_build_object('notifications',_rows,'total',_total,'limit',_limit);
END $$;

-- L'ordre prend le type d'ordre proposé par le type de l'avis.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_create_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _n public.eam_notifications%ROWTYPE; _id uuid:=gen_random_uuid(); _number text; _order_type text;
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
  SELECT t.default_order_type INTO _order_type FROM public.eam_notification_types t WHERE t.tenant_id=_tenant AND t.id=_n.type_id;
  _number:=qerp_module_internal.eam_next_number(_tenant,'eam_work_order');
  INSERT INTO public.eam_work_orders(id,tenant_id,number,order_type,notification_id,equipment_id,functional_location_id,title,description,
    priority,planned_start,cause_id,created_by,created_by_name)
  VALUES (_id,_tenant,_number,coalesce(_order_type,'corrective'),_n.id,_n.equipment_id,_n.functional_location_id,
    coalesce(qerp_module_internal.eam_text(_data,'title',200),_n.title),_n.description,_n.priority,
    qerp_module_internal.eam_date(_data,'planned_start',NULL),_n.cause_id,auth.uid(),qerp_module_internal.eam_actor_name());
  UPDATE public.eam_notifications SET status='converted',qualified_by=coalesce(qualified_by,auth.uid()),
    qualified_at=coalesce(qualified_at,now()),version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_n.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_n.id,'convert',jsonb_build_object('work_order_id',_id,'number',_number));
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_id,'create',jsonb_build_object('number',_number,'notification',_n.number));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_id));
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 4. Clôture de l'avis : avec l'ordre, ou à la main sans ordre.
-- ───────────────────────────────────────────────────────────────────────────────
-- Clôture technique de l'ordre (V435), plus : fin de panne facultative, puis clôture de l'avis si son type le prévoit.
-- Une panne restée ouverte garde l'avis ouvert : l'indisponibilité de l'équipement court encore.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_close_order(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _notes text; _cause uuid; _condition text; _open integer[];
  _n public.eam_notifications%ROWTYPE; _end timestamptz; _closes boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.close');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','closing_notes','cause_id','equipment_condition','breakdown_end']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data-'breakdown_end',ARRAY['in_progress']);
  -- Clôture technique seulement : toutes les opérations terminées, l'ordre étant verrouillé.
  PERFORM 1 FROM public.eam_confirmations c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id AND c.is_final AND c.reversal_of IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.eam_confirmations r WHERE r.tenant_id=_tenant AND r.reversal_of=c.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre % : confirmation finale requise avant la clôture technique',_w.number USING ERRCODE='QG050'; END IF;
  _open:=qerp_module_internal.eam_unfinished_operations(_tenant,_w.id);
  IF cardinality(_open)>0 THEN
    RAISE EXCEPTION 'Ordre % : terminez chaque opération avant la clôture technique ; opérations restantes : %',
      _w.number,array_to_string(_open,', ') USING ERRCODE='QG050';
  END IF;
  IF (qerp_module_internal.eam_settings_of(_tenant)->>'checks_required_for_final')::boolean
     AND qerp_module_internal.eam_missing_checks(_tenant,_w.id,NULL)>0 THEN
    RAISE EXCEPTION 'Ordre % : des contrôles de la checklist sont sans réponse',_w.number USING ERRCODE='QG050';
  END IF;
  _notes:=qerp_module_internal.eam_text(_data,'closing_notes',4000,true);
  _cause:=CASE WHEN _data ? 'cause_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'cause_id'),'cause') ELSE _w.cause_id END;
  _condition:=qerp_module_internal.eam_choice(_data,'equipment_condition',ARRAY['serviceable','degraded','unserviceable'],NULL);
  IF _w.notification_id IS NOT NULL THEN
    SELECT * INTO _n FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=_w.notification_id FOR UPDATE;
  END IF;
  IF _data->>'breakdown_end' IS NOT NULL THEN
    IF _n.id IS NULL OR NOT _n.breakdown THEN
      RAISE EXCEPTION 'Ordre % : aucune panne déclarée, la fin de panne est sans objet',_w.number USING ERRCODE='QG050';
    END IF;
    IF _n.breakdown_end IS NOT NULL THEN
      RAISE EXCEPTION 'Ordre % : la fin de la panne est déjà enregistrée',_w.number USING ERRCODE='QG050';
    END IF;
    _end:=qerp_module_internal.eam_moment(_data,'breakdown_end'); -- refuse une date future (QG050)
    IF _end<_n.breakdown_start THEN RAISE EXCEPTION 'Fin de panne antérieure à son début' USING ERRCODE='QG050'; END IF;
    IF EXISTS (SELECT 1 FROM public.eam_notifications o WHERE o.tenant_id=_tenant AND o.equipment_id=_n.equipment_id AND o.id<>_n.id
        AND o.breakdown AND o.status<>'rejected' AND tstzrange(o.breakdown_start,coalesce(o.breakdown_end,'infinity'))
          && tstzrange(_n.breakdown_start,_end)) THEN
      RAISE EXCEPTION 'Une autre panne de cet équipement couvre déjà cette période' USING ERRCODE='QG050';
    END IF;
  END IF;
  UPDATE public.eam_work_orders SET status='technically_closed',closed_by=auth.uid(),closed_at=now(),closing_notes=_notes,cause_id=_cause,
    equipment_condition=_condition,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'close_technical',
    jsonb_build_object('equipment_condition',_condition,'cause_id',_cause));
  IF _n.id IS NOT NULL THEN
    SELECT coalesce((SELECT t.closes_with_order FROM public.eam_notification_types t WHERE t.tenant_id=_tenant AND t.id=_n.type_id),false)
      INTO _closes;
    _closes:=_closes AND _n.status='converted' AND NOT (_n.breakdown AND coalesce(_end,_n.breakdown_end) IS NULL);
    IF _end IS NOT NULL OR _closes THEN
      UPDATE public.eam_notifications SET breakdown_end=coalesce(_end,breakdown_end),
        status=CASE WHEN _closes THEN 'closed' ELSE status END,
        closed_at=CASE WHEN _closes THEN now() ELSE closed_at END,closed_by=CASE WHEN _closes THEN auth.uid() ELSE closed_by END,
        version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_n.id;
      IF _closes THEN
        PERFORM qerp_module_internal.eam_log(_tenant,'notification',_n.id,'close',jsonb_build_object('work_order',_w.number));
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- Clôture à la main d'un avis sans ordre vivant : compte rendu d'activité, demande réglée sans ordre. Motif obligatoire.
CREATE FUNCTION qerp_module_internal.eam_close_notification(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _n public.eam_notifications%ROWTYPE; _note text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','closing_note']);
  SELECT * INTO _n FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Avis introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_n.version);
  IF _n.status NOT IN ('new','qualified') THEN
    RAISE EXCEPTION 'Avis % : seul un avis nouveau ou qualifié se clôt sans ordre',_n.number USING ERRCODE='QG050';
  END IF;
  IF _n.breakdown AND _n.breakdown_end IS NULL THEN
    RAISE EXCEPTION 'Avis % : enregistrez la fin de la panne avant de clore l''avis',_n.number USING ERRCODE='QG050';
  END IF;
  _note:=qerp_module_internal.eam_text(_data,'closing_note',1000,true);
  UPDATE public.eam_notifications SET status='closed',closed_at=now(),closed_by=auth.uid(),closing_note=_note,
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_n.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_n.id,'close',jsonb_build_object('closing_note',_note));
  RETURN jsonb_build_object('notification',qerp_module_internal.eam_notification_json(_tenant,_n.id));
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 5. Audit S1 : les coûts de l'ordre suivent le droit maintenance.reports, comme les coûts de l'arborescence (V462).
-- ───────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_order_extra(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object(
    'planned_end',w.planned_end,'requires_shutdown',w.requires_shutdown,'shutdown_id',w.shutdown_id,'shutdown_code',s.code,
    'scheduled_operations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',o.id,'scheduled_on',o.scheduled_on) ORDER BY o.seq)
      FROM public.eam_work_order_operations o WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),'[]'),
    'reschedules',coalesce((SELECT jsonb_agg(to_jsonb(r)-'tenant_id'||jsonb_build_object('reason_label',f.label) ORDER BY r.created_at)
      FROM public.eam_order_reschedules r LEFT JOIN public.eam_references f ON f.tenant_id=r.tenant_id AND f.id=r.reason_id
      WHERE r.tenant_id=w.tenant_id AND r.work_order_id=w.id),'[]'),
    'services',coalesce((SELECT jsonb_agg(to_jsonb(v)-'tenant_id'||jsonb_build_object('supplier_name',p.name) ORDER BY v.description)
      FROM public.eam_work_order_services v LEFT JOIN public.suppliers p ON p.tenant_id=v.tenant_id AND p.id=v.supplier_id
      WHERE v.tenant_id=w.tenant_id AND v.work_order_id=w.id),'[]'),
    'requisitions',coalesce((SELECT jsonb_agg(DISTINCT jsonb_build_object('id',r.id,'pr_number',r.pr_number,'status',r.status))
      FROM public.eam_order_requisitions x JOIN public.purchase_requisitions r ON r.id=x.requisition_id
      WHERE x.tenant_id=w.tenant_id AND x.work_order_id=w.id),'[]'),
    'availability',qerp_module_internal.eam_availability(w.tenant_id,w.id),
    'costs',CASE WHEN public.has_permission(auth.uid(),'maintenance.reports') IS TRUE
      THEN coalesce(w.financial_costs,qerp_module_internal.eam_costs_with_totals(qerp_module_internal.eam_order_costs(w.tenant_id,w.id))) END,
    'analytic_code',v.code,'analytic_name',v.name,
    'labour_entry_piece',(SELECT j.piece_number FROM public.journal_entries j WHERE j.id=w.labour_entry_id))
  FROM public.eam_work_orders w LEFT JOIN public.eam_shutdowns s ON s.tenant_id=w.tenant_id AND s.id=w.shutdown_id
  LEFT JOIN public.analytic_values v ON v.id=w.analytic_value_id
  WHERE w.tenant_id=_tenant AND w.id=_id
$$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 6. Fiche de l'avis et modification avant l'ordre.
-- ───────────────────────────────────────────────────────────────────────────────
-- Un avis se corrige tant qu'aucun ordre n'en est né : par le préparateur, ou par son auteur tant qu'il est « nouveau ».
-- Il ne se supprime pas : il se refuse ou se clôt, avec un motif, et son historique reste.
CREATE FUNCTION qerp_module_internal.eam_update_notification(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _n public.eam_notifications%ROWTYPE; _type public.eam_notification_types%ROWTYPE; _priority text; _observed timestamptz;
  _delay public.eam_priority_delays%ROWTYPE; _title text;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','title','description','priority','observed_at','symptom_id','type_id']);
  SELECT * INTO _n FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Avis introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF public.has_permission(auth.uid(),'maintenance.plan') IS NOT TRUE THEN
    PERFORM qerp_module_internal.eam_require('maintenance.notify');
    IF _n.reported_by IS DISTINCT FROM auth.uid() OR _n.status<>'new' THEN
      RAISE EXCEPTION 'Avis % : seul son auteur le corrige, tant qu''il est nouveau',_n.number USING ERRCODE='42501';
    END IF;
  END IF;
  PERFORM qerp_module_internal.eam_version(_data,_n.version);
  IF _n.status NOT IN ('new','qualified') THEN
    RAISE EXCEPTION 'Avis % : il ne se modifie plus une fois traité',_n.number USING ERRCODE='QG050';
  END IF;
  _title:=coalesce(qerp_module_internal.eam_text(_data,'title',200),_n.title);
  _priority:=qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],_n.priority);
  _observed:=CASE WHEN _data->>'observed_at' IS NULL THEN _n.observed_at ELSE qerp_module_internal.eam_moment(_data,'observed_at') END;
  IF _data->>'type_id' IS NOT NULL AND qerp_module_internal.eam_uuid(_data,'type_id') IS DISTINCT FROM _n.type_id THEN
    _type:=qerp_module_internal.eam_notification_type(_tenant,qerp_module_internal.eam_uuid(_data,'type_id'));
    IF _n.breakdown AND _type.category<>'malfunction' THEN
      RAISE EXCEPTION 'Avis % : une panne est déclarée, le type doit rester un type de panne',_n.number USING ERRCODE='QG050';
    END IF;
  END IF;
  SELECT * INTO _delay FROM public.eam_priority_delays d WHERE d.tenant_id=_tenant AND d.priority=_priority;
  UPDATE public.eam_notifications SET title=_title,
    description=CASE WHEN _data ? 'description' THEN qerp_module_internal.eam_text(_data,'description',4000) ELSE description END,
    priority=_priority,observed_at=_observed,
    symptom_id=CASE WHEN _data ? 'symptom_id' THEN qerp_module_internal.eam_reference(_tenant,qerp_module_internal.eam_uuid(_data,'symptom_id'),'symptom') ELSE symptom_id END,
    type_id=coalesce(_type.id,type_id),
    desired_start=_observed::date+_delay.start_days,desired_end=_observed::date+_delay.end_days,
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_n.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'notification',_n.id,'update',_data-'expected_version'-'id');
  RETURN jsonb_build_object('notification',qerp_module_internal.eam_notification_json(_tenant,_n.id));
END $$;

-- Fiche d'un avis : ses données, les libellés de ses références et son historique.
CREATE FUNCTION qerp_module_internal.eam_read_notification(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _r jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  _id:=qerp_module_internal.eam_uuid(_data,'id',true);
  SELECT qerp_module_internal.eam_notification_json(_tenant,n.id)||jsonb_build_object(
      'symptom_label',(SELECT r.label FROM public.eam_references r WHERE r.tenant_id=n.tenant_id AND r.id=n.symptom_id),
      'cause_label',(SELECT r.label FROM public.eam_references r WHERE r.tenant_id=n.tenant_id AND r.id=n.cause_id),
      'damage_label',(SELECT r.label FROM public.eam_references r WHERE r.tenant_id=n.tenant_id AND r.id=n.damage_id),
      'object_part_label',(SELECT r.label FROM public.eam_references r WHERE r.tenant_id=n.tenant_id AND r.id=n.object_part_id),
      'location_code',(SELECT l.code FROM public.eam_functional_locations l WHERE l.tenant_id=n.tenant_id AND l.id=n.functional_location_id),
      'location_name',(SELECT l.name FROM public.eam_functional_locations l WHERE l.tenant_id=n.tenant_id AND l.id=n.functional_location_id),
      'events',coalesce((SELECT jsonb_agg(to_jsonb(v)-'tenant_id'-'actor_id' ORDER BY v.seq)
        FROM public.eam_events v WHERE v.tenant_id=n.tenant_id AND v.object_type='notification' AND v.object_id=n.id),'[]'))
    INTO _r FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=_id;
  IF _r IS NULL THEN RAISE EXCEPTION 'Avis introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN jsonb_build_object('notification',_r);
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('read_notification_types','eam_read_notification_types',true),
  ('save_notification_type','eam_save_notification_type',false),
  ('save_priority_delay','eam_save_priority_delay',false),
  ('close_notification','eam_close_notification',false),
  ('update_notification','eam_update_notification',false),
  ('read_notification','eam_read_notification',true);

SELECT public.install_tenant_isolation_triggers();

-- Comme V436 à V465 : les fonctions internes ne sont exécutables que par le dispatcher (SECURITY DEFINER).
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
