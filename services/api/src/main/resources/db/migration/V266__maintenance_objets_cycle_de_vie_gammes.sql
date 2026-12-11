-- V266 : Maintenance (EAM) — objets techniques, cycle de vie et ingénierie de maintenance (FC-01, FC-02, FC-03).
-- Classes et caractéristiques dynamiques, import des données techniques, documents, installation / démontage datés
-- sans chevauchement, mise en service et déclassement contrôlé, équipements mobiles, postes de travail, gammes
-- génériques et spécifiques versionnées (opérations, instructions, contrôles, pièces), nomenclatures techniques et
-- génération des opérations d'un ordre depuis une gamme. L'équipement physique reste celui de Stocks (V171).
-- Le point d'entrée reste public.maintenance(action, données) ; les nouvelles actions passent par un registre interne.

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 1. Droit du catalogue.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
 ('maintenance.engineering','maintenance','engineering','Gérer les gammes, nomenclatures, classes et postes de travail de maintenance');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES ('admin','maintenance.engineering');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,'maintenance.engineering' FROM public.erp_roles r WHERE r.is_system AND r.code='admin'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 2. Classes et caractéristiques (FC-01-P0-04 / 05).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.eam_classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=200),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id)
);
CREATE UNIQUE INDEX eam_classes_code ON public.eam_classes(tenant_id,upper(code));

CREATE TABLE public.eam_characteristics (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  label text NOT NULL CHECK (btrim(label)<>'' AND length(label)<=200),
  data_type text NOT NULL CHECK (data_type IN ('number','text','choice','boolean','date')),
  unit text CHECK (unit IS NULL OR length(unit)<=20),
  choices text[],
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  CHECK ((data_type='choice')=(choices IS NOT NULL AND cardinality(choices)>0))
);
CREATE UNIQUE INDEX eam_characteristics_code ON public.eam_characteristics(tenant_id,upper(code));

CREATE TABLE public.eam_class_characteristics (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  class_id uuid NOT NULL,
  characteristic_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq BETWEEN 1 AND 999),
  required boolean NOT NULL DEFAULT false,
  default_value jsonb,
  PRIMARY KEY (tenant_id,class_id,characteristic_id),
  FOREIGN KEY (tenant_id,class_id) REFERENCES public.eam_classes(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,characteristic_id) REFERENCES public.eam_characteristics(tenant_id,id)
);

ALTER TABLE public.eam_technical_objects
  ADD COLUMN class_id uuid,
  ADD COLUMN is_mobile boolean NOT NULL DEFAULT false,
  ADD COLUMN commissioned_on date,
  ADD COLUMN decommissioned_on date,
  ADD COLUMN decommission_reason text CHECK (decommission_reason IS NULL OR length(decommission_reason)<=1000),
  ADD FOREIGN KEY (tenant_id,class_id) REFERENCES public.eam_classes(tenant_id,id);
ALTER TABLE public.eam_technical_objects DROP CONSTRAINT eam_technical_objects_technical_status_check;
ALTER TABLE public.eam_technical_objects ADD CONSTRAINT eam_technical_objects_technical_status_check
  CHECK (technical_status IN ('planned','in_service','out_of_service','decommissioned'));
ALTER TABLE public.eam_technical_objects ADD CONSTRAINT eam_technical_objects_decommission
  CHECK ((technical_status='decommissioned')=(decommissioned_on IS NOT NULL AND decommission_reason IS NOT NULL));

CREATE TABLE public.eam_object_values (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  equipment_id uuid NOT NULL,
  characteristic_id uuid NOT NULL,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,equipment_id,characteristic_id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.eam_technical_objects(tenant_id,equipment_id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,characteristic_id) REFERENCES public.eam_characteristics(tenant_id,id)
);

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 3. Installations et affectations datées (FC-02-P0-02 / 03 / 04). Une seule installation ouverte par équipement ;
--    une nouvelle installation commence au plus tôt à la fin de la précédente (aucun chevauchement).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.eam_installations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  equipment_id uuid NOT NULL,
  functional_location_id uuid,
  parent_equipment_id uuid,
  installed_at timestamptz NOT NULL,
  removed_at timestamptz,
  install_reason text CHECK (install_reason IS NULL OR length(install_reason)<=1000),
  removal_reason text CHECK (removal_reason IS NULL OR length(removal_reason)<=1000),
  installed_by uuid NOT NULL,
  installed_by_name text NOT NULL,
  removed_by uuid,
  removed_by_name text,
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.eam_technical_objects(tenant_id,equipment_id),
  FOREIGN KEY (tenant_id,functional_location_id) REFERENCES public.eam_functional_locations(tenant_id,id),
  FOREIGN KEY (tenant_id,parent_equipment_id) REFERENCES public.eam_technical_objects(tenant_id,equipment_id),
  CHECK (num_nonnulls(functional_location_id,parent_equipment_id)=1),
  CHECK (parent_equipment_id IS DISTINCT FROM equipment_id),
  CHECK (removed_at IS NULL OR removed_at>=installed_at),
  CHECK ((removed_at IS NULL)=(removed_by IS NULL))
);
CREATE UNIQUE INDEX eam_installations_open ON public.eam_installations(tenant_id,equipment_id) WHERE removed_at IS NULL;
CREATE INDEX eam_installations_equipment ON public.eam_installations(tenant_id,equipment_id,installed_at);

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 4. Ingénierie : postes de travail, gammes versionnées, nomenclatures (FC-03).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.eam_work_centers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=200),
  hours_per_day numeric(6,2) NOT NULL DEFAULT 8 CHECK (hours_per_day>0 AND hours_per_day<=24),
  headcount integer NOT NULL DEFAULT 1 CHECK (headcount BETWEEN 1 AND 1000),
  hourly_rate numeric(18,2) CHECK (hourly_rate IS NULL OR hourly_rate>=0),
  active boolean NOT NULL DEFAULT true,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id)
);
CREATE UNIQUE INDEX eam_work_centers_code ON public.eam_work_centers(tenant_id,upper(code));

CREATE TABLE public.eam_task_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision BETWEEN 1 AND 999),
  name text NOT NULL CHECK (btrim(name)<>'' AND length(name)<=200),
  kind text NOT NULL CHECK (kind IN ('generic','specific')),
  equipment_id uuid,
  class_id uuid,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','released','obsolete')),
  supersedes_id uuid,
  created_by uuid NOT NULL,
  created_by_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  released_by uuid,
  released_at timestamptz,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id),
  FOREIGN KEY (tenant_id,class_id) REFERENCES public.eam_classes(tenant_id,id),
  FOREIGN KEY (tenant_id,supersedes_id) REFERENCES public.eam_task_lists(tenant_id,id),
  CHECK ((kind='specific')=(equipment_id IS NOT NULL)),
  CHECK (kind='generic' OR class_id IS NULL),
  CHECK (status='draft' OR released_at IS NOT NULL)
);
CREATE UNIQUE INDEX eam_task_lists_revision ON public.eam_task_lists(tenant_id,upper(code),revision);
CREATE UNIQUE INDEX eam_task_lists_released ON public.eam_task_lists(tenant_id,upper(code)) WHERE status='released';
CREATE UNIQUE INDEX eam_task_lists_draft ON public.eam_task_lists(tenant_id,upper(code)) WHERE status='draft';

CREATE TABLE public.eam_task_list_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  task_list_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq BETWEEN 1 AND 999),
  description text NOT NULL CHECK (btrim(description)<>'' AND length(description)<=500),
  instructions text CHECK (instructions IS NULL OR length(instructions)<=4000),
  planned_hours numeric(10,2) NOT NULL DEFAULT 0 CHECK (planned_hours>=0 AND planned_hours<=10000),
  work_center_id uuid,
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,task_list_id,seq),
  FOREIGN KEY (tenant_id,task_list_id) REFERENCES public.eam_task_lists(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,work_center_id) REFERENCES public.eam_work_centers(tenant_id,id)
);

-- Contrôles simples (checklist) d'une opération : constat conforme / non conforme, ou valeur mesurée dans un intervalle.
CREATE TABLE public.eam_task_list_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq BETWEEN 1 AND 999),
  label text NOT NULL CHECK (btrim(label)<>'' AND length(label)<=300),
  kind text NOT NULL CHECK (kind IN ('pass_fail','value')),
  unit text CHECK (unit IS NULL OR length(unit)<=20),
  min_value numeric,
  max_value numeric,
  UNIQUE (tenant_id,operation_id,seq),
  FOREIGN KEY (tenant_id,operation_id) REFERENCES public.eam_task_list_operations(tenant_id,id) ON DELETE CASCADE,
  CHECK (kind='value' OR (min_value IS NULL AND max_value IS NULL)),
  CHECK (min_value IS NULL OR max_value IS NULL OR min_value<=max_value)
);

CREATE TABLE public.eam_task_list_materials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  task_list_id uuid NOT NULL,
  item_id uuid NOT NULL REFERENCES public.items(id),
  quantity numeric(18,2) NOT NULL CHECK (quantity>0),
  UNIQUE (tenant_id,task_list_id,item_id),
  FOREIGN KEY (tenant_id,task_list_id) REFERENCES public.eam_task_lists(tenant_id,id) ON DELETE CASCADE
);

-- Nomenclature technique : pièces de rechange d'un équipement (référence, pas un mouvement de stock).
CREATE TABLE public.eam_equipment_bom (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  equipment_id uuid NOT NULL,
  item_id uuid NOT NULL REFERENCES public.items(id),
  quantity numeric(18,2) NOT NULL CHECK (quantity>0),
  note text CHECK (note IS NULL OR length(note)<=500),
  PRIMARY KEY (tenant_id,equipment_id,item_id),
  FOREIGN KEY (tenant_id,equipment_id) REFERENCES public.inventory_equipment(tenant_id,id) ON DELETE CASCADE
);

ALTER TABLE public.eam_work_orders DROP CONSTRAINT eam_work_orders_order_type_check;
ALTER TABLE public.eam_work_orders ADD CONSTRAINT eam_work_orders_order_type_check
  CHECK (order_type IN ('corrective','preventive','inspection'));
ALTER TABLE public.eam_work_orders
  ADD COLUMN task_list_id uuid,
  ADD FOREIGN KEY (tenant_id,task_list_id) REFERENCES public.eam_task_lists(tenant_id,id);
ALTER TABLE public.eam_work_order_operations
  ADD COLUMN instructions text CHECK (instructions IS NULL OR length(instructions)<=4000),
  ADD COLUMN work_center_id uuid,
  ADD COLUMN task_list_operation_id uuid,
  ADD FOREIGN KEY (tenant_id,work_center_id) REFERENCES public.eam_work_centers(tenant_id,id),
  ADD FOREIGN KEY (tenant_id,task_list_operation_id) REFERENCES public.eam_task_list_operations(tenant_id,id);

-- Contrôles d'un ordre, copiés de la gamme ; le résultat est saisi à l'exécution (V267).
CREATE TABLE public.eam_work_order_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  operation_id uuid NOT NULL,
  seq integer NOT NULL CHECK (seq BETWEEN 1 AND 999),
  label text NOT NULL CHECK (btrim(label)<>'' AND length(label)<=300),
  kind text NOT NULL CHECK (kind IN ('pass_fail','value')),
  unit text CHECK (unit IS NULL OR length(unit)<=20),
  min_value numeric,
  max_value numeric,
  UNIQUE (tenant_id,id),
  UNIQUE (tenant_id,operation_id,seq),
  FOREIGN KEY (tenant_id,operation_id) REFERENCES public.eam_work_order_operations(tenant_id,id) ON DELETE CASCADE
);

ALTER TABLE public.eam_events DROP CONSTRAINT eam_events_object_type_check;
ALTER TABLE public.eam_events ADD CONSTRAINT eam_events_object_type_check CHECK (object_type IN
  ('settings','location','object','reference','notification','work_order','class','characteristic','work_center','task_list',
   'installation','plan','measuring_point','alert','shutdown','baseline'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['eam_classes','eam_characteristics','eam_class_characteristics','eam_object_values','eam_installations',
    'eam_work_centers','eam_task_lists','eam_task_list_operations','eam_task_list_checks','eam_task_list_materials',
    'eam_equipment_bom','eam_work_order_checks'] LOOP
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
-- 5. Registre des actions : une migration ajoute ses actions sans réécrire celles des précédentes.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE qerp_module_internal.eam_handlers (
  action text PRIMARY KEY CHECK (action ~ '^[a-z_]{1,40}$'),
  handler text NOT NULL CHECK (handler ~ '^eam_[a-z_0-9]{1,60}$'),
  is_read boolean NOT NULL
);
ALTER TABLE qerp_module_internal.eam_handlers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON qerp_module_internal.eam_handlers FROM PUBLIC,anon,authenticated,service_role;

-- Un équipement déclassé ne reçoit plus d'anomalie ni d'ordre.
CREATE FUNCTION qerp_module_internal.eam_refuse_decommissioned() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.eam_technical_objects o WHERE o.tenant_id=NEW.tenant_id AND o.equipment_id=NEW.equipment_id
             AND o.technical_status='decommissioned') THEN
    RAISE EXCEPTION 'Équipement déclassé : aucune anomalie ni ordre de travail' USING ERRCODE='QG050';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_eam_notification_active_equipment BEFORE INSERT ON public.eam_notifications
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_refuse_decommissioned();
CREATE TRIGGER trg_eam_order_active_equipment BEFORE INSERT ON public.eam_work_orders
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_refuse_decommissioned();

-- Valeur d'une caractéristique, contrôlée selon son type ; rend la valeur normalisée.
CREATE FUNCTION qerp_module_internal.eam_characteristic_value(_c public.eam_characteristics,_v jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE s text;
BEGIN
  IF _v IS NULL OR jsonb_typeof(_v)='null' THEN RETURN NULL; END IF;
  CASE _c.data_type
    WHEN 'number' THEN
      IF jsonb_typeof(_v)='number' THEN RETURN _v; END IF;
      s:=replace(btrim(_v#>>'{}'),',','.');
      IF s !~ '^-?\d{1,15}(\.\d{1,6})?$' THEN RAISE EXCEPTION 'Caractéristique % : nombre attendu',_c.code USING ERRCODE='QG050'; END IF;
      RETURN to_jsonb(s::numeric);
    WHEN 'boolean' THEN
      IF jsonb_typeof(_v)='boolean' THEN RETURN _v; END IF;
      s:=lower(btrim(_v#>>'{}'));
      IF s IN ('oui','true','1','yes') THEN RETURN 'true'::jsonb; END IF;
      IF s IN ('non','false','0','no') THEN RETURN 'false'::jsonb; END IF;
      RAISE EXCEPTION 'Caractéristique % : oui / non attendu',_c.code USING ERRCODE='QG050';
    WHEN 'date' THEN
      s:=btrim(_v#>>'{}');
      IF s !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'Caractéristique % : date AAAA-MM-JJ attendue',_c.code USING ERRCODE='QG050'; END IF;
      BEGIN PERFORM s::date; EXCEPTION WHEN others THEN
        RAISE EXCEPTION 'Caractéristique % : date invalide',_c.code USING ERRCODE='QG050'; END;
      RETURN to_jsonb(s);
    WHEN 'choice' THEN
      s:=btrim(_v#>>'{}');
      IF NOT (s=ANY(_c.choices)) THEN RAISE EXCEPTION 'Caractéristique % : valeur hors de la liste',_c.code USING ERRCODE='QG050'; END IF;
      RETURN to_jsonb(s);
    ELSE
      s:=nullif(btrim(_v#>>'{}'),'');
      IF s IS NULL THEN RETURN NULL; END IF;
      IF length(s)>500 THEN RAISE EXCEPTION 'Caractéristique % : 500 caractères au plus',_c.code USING ERRCODE='QG050'; END IF;
      RETURN to_jsonb(s);
  END CASE;
END $$;

-- Enregistre les valeurs d'un objet. La classe complète les valeurs absentes par ses valeurs par défaut et impose ses
-- caractéristiques obligatoires ; une caractéristique étrangère à la classe est refusée quand l'objet a une classe.
CREATE FUNCTION qerp_module_internal.eam_apply_values(_tenant uuid,_eq uuid,_class uuid,_values jsonb,_replace boolean)
RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _key text; _c public.eam_characteristics%ROWTYPE; _v jsonb; _cc record;
BEGIN
  IF _values IS NOT NULL AND jsonb_typeof(_values)<>'object' THEN
    RAISE EXCEPTION 'Caractéristiques attendues sous forme d''objet (code : valeur)' USING ERRCODE='22023';
  END IF;
  IF _replace THEN DELETE FROM public.eam_object_values WHERE tenant_id=_tenant AND equipment_id=_eq; END IF;
  FOR _key IN SELECT jsonb_object_keys(coalesce(_values,'{}')) LOOP
    SELECT * INTO _c FROM public.eam_characteristics c WHERE c.tenant_id=_tenant AND upper(c.code)=upper(_key) AND c.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Caractéristique inconnue ou inactive : %',_key USING ERRCODE='QG050'; END IF;
    IF _class IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.eam_class_characteristics x
        WHERE x.tenant_id=_tenant AND x.class_id=_class AND x.characteristic_id=_c.id) THEN
      RAISE EXCEPTION 'Caractéristique % étrangère à la classe de l''objet',_c.code USING ERRCODE='QG050';
    END IF;
    _v:=qerp_module_internal.eam_characteristic_value(_c,_values->_key);
    -- Vider une valeur obligatoire est refusé, même si la classe a une valeur par défaut (elle ne la remet pas en silence).
    IF _v IS NULL AND _class IS NOT NULL AND EXISTS (SELECT 1 FROM public.eam_class_characteristics x
        WHERE x.tenant_id=_tenant AND x.class_id=_class AND x.characteristic_id=_c.id AND x.required) THEN
      RAISE EXCEPTION 'Caractéristique obligatoire de la classe : % ne peut pas être vidée',_c.code USING ERRCODE='QG050';
    END IF;
    IF _v IS NULL THEN
      DELETE FROM public.eam_object_values WHERE tenant_id=_tenant AND equipment_id=_eq AND characteristic_id=_c.id;
    ELSE
      INSERT INTO public.eam_object_values(tenant_id,equipment_id,characteristic_id,value) VALUES (_tenant,_eq,_c.id,_v)
      ON CONFLICT (tenant_id,equipment_id,characteristic_id) DO UPDATE SET value=EXCLUDED.value,updated_at=now();
    END IF;
  END LOOP;
  IF _class IS NOT NULL THEN
    FOR _cc IN SELECT x.*,c.code,c.label FROM public.eam_class_characteristics x JOIN public.eam_characteristics c
        ON c.tenant_id=x.tenant_id AND c.id=x.characteristic_id WHERE x.tenant_id=_tenant AND x.class_id=_class LOOP
      IF NOT EXISTS (SELECT 1 FROM public.eam_object_values v WHERE v.tenant_id=_tenant AND v.equipment_id=_eq
                     AND v.characteristic_id=_cc.characteristic_id) THEN
        IF _cc.default_value IS NOT NULL THEN
          INSERT INTO public.eam_object_values(tenant_id,equipment_id,characteristic_id,value)
          VALUES (_tenant,_eq,_cc.characteristic_id,_cc.default_value);
        ELSIF _cc.required THEN
          RAISE EXCEPTION 'Caractéristique obligatoire de la classe : % (%)',_cc.label,_cc.code USING ERRCODE='QG050';
        END IF;
      END IF;
    END LOOP;
  END IF;
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 6. Données de base techniques.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_save_class(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_classes%ROWTYPE; _line jsonb; _seq integer:=0; _c public.eam_characteristics%ROWTYPE; _def jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','active','characteristics']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NULL THEN
    INSERT INTO public.eam_classes(tenant_id,code,name,active)
    VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),
      qerp_module_internal.eam_bool(_data,'active',true)) RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_classes c WHERE c.tenant_id=_tenant AND c.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Classe introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF _data ? 'code' AND upper(qerp_module_internal.eam_text(_data,'code',30,true))<>upper(_row.code) THEN
      RAISE EXCEPTION 'Le code d''une classe ne change pas' USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_classes SET name=qerp_module_internal.eam_text(_data,'name',200,true),
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  IF _data ? 'characteristics' THEN
    IF jsonb_typeof(_data->'characteristics')<>'array' THEN RAISE EXCEPTION 'Liste de caractéristiques attendue' USING ERRCODE='22023'; END IF;
    DELETE FROM public.eam_class_characteristics WHERE tenant_id=_tenant AND class_id=_row.id;
    FOR _line IN SELECT x FROM jsonb_array_elements(_data->'characteristics') x LOOP
      PERFORM qerp_module_internal.eam_only(_line,ARRAY['characteristic_id','required','default_value']);
      SELECT * INTO _c FROM public.eam_characteristics c WHERE c.tenant_id=_tenant AND c.id=qerp_module_internal.eam_uuid(_line,'characteristic_id',true);
      IF NOT FOUND THEN RAISE EXCEPTION 'Caractéristique introuvable dans la société' USING ERRCODE='QG050'; END IF;
      _def:=qerp_module_internal.eam_characteristic_value(_c,_line->'default_value');
      _seq:=_seq+1;
      BEGIN
        INSERT INTO public.eam_class_characteristics(tenant_id,class_id,characteristic_id,seq,required,default_value)
        VALUES (_tenant,_row.id,_c.id,_seq,qerp_module_internal.eam_bool(_line,'required',false),_def);
      EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'Caractéristique % citée deux fois',_c.code USING ERRCODE='QG050';
      END;
    END LOOP;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'class',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'name',_row.name));
  RETURN jsonb_build_object('class',to_jsonb(_row)-'tenant_id');
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_characteristic(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_characteristics%ROWTYPE; _type text; _choices text[];
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','label','data_type','unit','choices','active']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _data ? 'choices' AND jsonb_typeof(_data->'choices')='array' THEN
    SELECT array_agg(DISTINCT btrim(x)) INTO _choices FROM jsonb_array_elements_text(_data->'choices') x WHERE btrim(x)<>'';
  END IF;
  IF _id IS NULL THEN
    _type:=qerp_module_internal.eam_choice(_data,'data_type',ARRAY['number','text','choice','boolean','date'],NULL);
    IF _type<>'choice' THEN _choices:=NULL;
    ELSIF _choices IS NULL THEN RAISE EXCEPTION 'Liste de valeurs requise pour une caractéristique à choix' USING ERRCODE='QG050'; END IF;
    INSERT INTO public.eam_characteristics(tenant_id,code,label,data_type,unit,choices,active)
    VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'label',200,true),
      _type,qerp_module_internal.eam_text(_data,'unit',20),_choices,qerp_module_internal.eam_bool(_data,'active',true))
    RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_characteristics c WHERE c.tenant_id=_tenant AND c.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Caractéristique introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF (_data ? 'data_type' AND qerp_module_internal.eam_text(_data,'data_type',40)<>_row.data_type)
       OR (_data ? 'code' AND upper(qerp_module_internal.eam_text(_data,'code',30,true))<>upper(_row.code)) THEN
      RAISE EXCEPTION 'Le code et le type d''une caractéristique ne changent pas' USING ERRCODE='QG050';
    END IF;
    -- Une valeur déjà retenue ne peut pas sortir de la liste.
    IF _row.data_type='choice' AND _choices IS NOT NULL AND EXISTS (SELECT 1 FROM public.eam_object_values v
        WHERE v.tenant_id=_tenant AND v.characteristic_id=_id AND NOT ((v.value#>>'{}')=ANY(_choices))) THEN
      RAISE EXCEPTION 'Une valeur déjà utilisée ne peut pas être retirée de la liste' USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_characteristics SET label=qerp_module_internal.eam_text(_data,'label',200,true),
      unit=CASE WHEN _data ? 'unit' THEN qerp_module_internal.eam_text(_data,'unit',20) ELSE unit END,
      choices=CASE WHEN data_type='choice' THEN coalesce(_choices,choices) ELSE NULL END,
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'characteristic',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'label',_row.label,'data_type',_row.data_type));
  RETURN jsonb_build_object('characteristic',to_jsonb(_row)-'tenant_id');
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_work_center(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_work_centers%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','hours_per_day','headcount','hourly_rate','active']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NULL THEN
    INSERT INTO public.eam_work_centers(tenant_id,code,name,hours_per_day,headcount,hourly_rate,active)
    VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),
      coalesce(qerp_module_internal.eam_number(_data,'hours_per_day'),8),coalesce(qerp_module_internal.eam_number(_data,'headcount'),1),
      qerp_module_internal.eam_number(_data,'hourly_rate'),qerp_module_internal.eam_bool(_data,'active',true))
    RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_work_centers w WHERE w.tenant_id=_tenant AND w.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Poste de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF _data ? 'code' AND upper(qerp_module_internal.eam_text(_data,'code',30,true))<>upper(_row.code) THEN
      RAISE EXCEPTION 'Le code d''un poste de travail ne change pas' USING ERRCODE='QG050';
    END IF;
    UPDATE public.eam_work_centers SET name=qerp_module_internal.eam_text(_data,'name',200,true),
      hours_per_day=coalesce(qerp_module_internal.eam_number(_data,'hours_per_day'),hours_per_day),
      headcount=coalesce(qerp_module_internal.eam_number(_data,'headcount'),headcount),
      hourly_rate=CASE WHEN _data ? 'hourly_rate' THEN qerp_module_internal.eam_number(_data,'hourly_rate') ELSE hourly_rate END,
      active=qerp_module_internal.eam_bool(_data,'active',_row.active),version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_center',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'hourly_rate',_row.hourly_rate));
  RETURN jsonb_build_object('work_center',to_jsonb(_row)-'tenant_id');
END $$;

-- Objet technique : remplace la version V265 (classe, caractéristiques, mobilité). Le statut technique ne passe plus
-- à « déclassé » ni n'en sort ici : le déclassement a son action contrôlée. L'emplacement et le parent se changent par
-- installation / démontage dès qu'une installation est ouverte.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_object(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _eq uuid; _parent uuid; _location uuid; _row public.eam_technical_objects%ROWTYPE; _walk uuid; _depth integer:=0;
  _criticality text; _status text; _exists boolean; _class uuid; _mobile boolean;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','expected_version','functional_location_id',
    'parent_equipment_id','criticality','technical_status','class_id','characteristics','is_mobile']);
  _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
  PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_eq;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  SELECT * INTO _row FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq FOR UPDATE;
  _exists:=FOUND;
  PERFORM qerp_module_internal.eam_version(_data,CASE WHEN _exists THEN _row.version ELSE 0 END);
  _location:=qerp_module_internal.eam_uuid(_data,'functional_location_id');
  _parent:=qerp_module_internal.eam_uuid(_data,'parent_equipment_id');
  IF _exists AND EXISTS (SELECT 1 FROM public.eam_installations i WHERE i.tenant_id=_tenant AND i.equipment_id=_eq AND i.removed_at IS NULL)
     AND (_location IS DISTINCT FROM _row.functional_location_id OR _parent IS DISTINCT FROM _row.parent_equipment_id) THEN
    RAISE EXCEPTION 'Équipement installé : changez son emplacement par démontage puis installation' USING ERRCODE='QG050';
  END IF;
  IF _location IS NOT NULL AND _location IS DISTINCT FROM _row.functional_location_id THEN
    PERFORM 1 FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_location AND l.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Emplacement fonctionnel inconnu ou inactif' USING ERRCODE='QG050'; END IF;
  END IF;
  IF _parent IS NOT NULL THEN
    PERFORM 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_parent;
    IF NOT FOUND THEN RAISE EXCEPTION 'L''équipement parent doit d''abord être décrit en maintenance' USING ERRCODE='QG050'; END IF;
    _walk:=_parent;
    WHILE _walk IS NOT NULL LOOP
      IF _walk=_eq THEN RAISE EXCEPTION 'Hiérarchie en boucle refusée' USING ERRCODE='QG050'; END IF;
      _depth:=_depth+1;
      IF _depth>50 THEN RAISE EXCEPTION 'Hiérarchie trop profonde (50 niveaux au plus)' USING ERRCODE='QG050'; END IF;
      SELECT o.parent_equipment_id INTO _walk FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_walk;
    END LOOP;
  END IF;
  _class:=CASE WHEN _data ? 'class_id' THEN qerp_module_internal.eam_uuid(_data,'class_id') ELSE _row.class_id END;
  IF _class IS NOT NULL AND _class IS DISTINCT FROM _row.class_id THEN
    PERFORM 1 FROM public.eam_classes c WHERE c.tenant_id=_tenant AND c.id=_class AND c.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Classe inconnue ou inactive' USING ERRCODE='QG050'; END IF;
  END IF;
  _criticality:=qerp_module_internal.eam_choice(_data,'criticality',ARRAY['low','medium','high'],coalesce(_row.criticality,'medium'));
  _status:=qerp_module_internal.eam_choice(_data,'technical_status',ARRAY['planned','in_service','out_of_service','decommissioned'],
    coalesce(_row.technical_status,'in_service'));
  IF _status IS DISTINCT FROM coalesce(_row.technical_status,'in_service')
     AND ('decommissioned' IN (_status,coalesce(_row.technical_status,'')) OR _row.technical_status='planned') THEN
    RAISE EXCEPTION 'Mise en service et déclassement se font par leur action dédiée' USING ERRCODE='QG050';
  END IF;
  IF NOT _exists AND _status='decommissioned' THEN RAISE EXCEPTION 'Un objet nouveau ne peut pas être déclassé' USING ERRCODE='QG050'; END IF;
  _mobile:=qerp_module_internal.eam_bool(_data,'is_mobile',coalesce(_row.is_mobile,false));
  IF _exists THEN
    UPDATE public.eam_technical_objects SET functional_location_id=_location,parent_equipment_id=_parent,criticality=_criticality,
      technical_status=_status,class_id=_class,is_mobile=_mobile,version=version+1,updated_at=now()
     WHERE tenant_id=_tenant AND equipment_id=_eq RETURNING * INTO _row;
  ELSE
    INSERT INTO public.eam_technical_objects(tenant_id,equipment_id,functional_location_id,parent_equipment_id,criticality,
      technical_status,class_id,is_mobile)
    VALUES (_tenant,_eq,_location,_parent,_criticality,_status,_class,_mobile) RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_apply_values(_tenant,_eq,_class,_data->'characteristics',_data ? 'class_id' AND _exists AND _class IS DISTINCT FROM _row.class_id);
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_eq,CASE WHEN _exists THEN 'update' ELSE 'create' END,
    jsonb_build_object('functional_location_id',_location,'parent_equipment_id',_parent,'criticality',_criticality,
      'technical_status',_status,'class_id',_class,'is_mobile',_mobile,'characteristics',_data->'characteristics'));
  RETURN jsonb_build_object('object',to_jsonb(_row)-'tenant_id');
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 7. Cycle de vie : installation, démontage, mise en service, déclassement.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_moment(_data jsonb,_field text) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE v jsonb:=_data->_field; t timestamptz;
BEGIN
  IF v IS NULL OR jsonb_typeof(v)='null' OR v='""'::jsonb THEN RETURN now(); END IF;
  IF jsonb_typeof(v)<>'string' THEN RAISE EXCEPTION 'Date et heure attendues : %',_field USING ERRCODE='22023'; END IF;
  BEGIN t:=(v#>>'{}')::timestamptz; EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'Date et heure invalides : %',_field USING ERRCODE='22023'; END;
  IF t>now()+interval '5 minutes' THEN RAISE EXCEPTION 'Date dans le futur refusée : %',_field USING ERRCODE='QG050'; END IF;
  RETURN t;
END $$;

CREATE FUNCTION qerp_module_internal.eam_lock_object(_tenant uuid,_data jsonb) RETURNS public.eam_technical_objects
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _row public.eam_technical_objects%ROWTYPE;
BEGIN
  SELECT * INTO _row FROM public.eam_technical_objects o
   WHERE o.tenant_id=_tenant AND o.equipment_id=qerp_module_internal.eam_uuid(_data,'equipment_id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Objet technique introuvable : décrivez d''abord l''équipement en maintenance' USING ERRCODE='QG050'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_row.version);
  RETURN _row;
END $$;

CREATE FUNCTION qerp_module_internal.eam_install(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _o public.eam_technical_objects%ROWTYPE; _at timestamptz; _location uuid; _parent uuid; _last timestamptz; _walk uuid; _depth integer:=0;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','expected_version','functional_location_id','parent_equipment_id',
    'installed_at','reason']);
  _o:=qerp_module_internal.eam_lock_object(_tenant,_data);
  IF _o.technical_status='decommissioned' THEN RAISE EXCEPTION 'Équipement déclassé : installation refusée' USING ERRCODE='QG050'; END IF;
  IF EXISTS (SELECT 1 FROM public.eam_installations i WHERE i.tenant_id=_tenant AND i.equipment_id=_o.equipment_id AND i.removed_at IS NULL) THEN
    RAISE EXCEPTION 'Équipement déjà installé : démontez-le d''abord' USING ERRCODE='QG050';
  END IF;
  _location:=qerp_module_internal.eam_uuid(_data,'functional_location_id');
  _parent:=qerp_module_internal.eam_uuid(_data,'parent_equipment_id');
  IF num_nonnulls(_location,_parent)<>1 THEN
    RAISE EXCEPTION 'Indiquez un emplacement fonctionnel ou un équipement parent (un seul)' USING ERRCODE='QG050';
  END IF;
  IF _location IS NOT NULL THEN
    PERFORM 1 FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_location AND l.active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Emplacement fonctionnel inconnu ou inactif' USING ERRCODE='QG050'; END IF;
  ELSE
    PERFORM 1 FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_parent AND o.technical_status<>'decommissioned';
    IF NOT FOUND THEN RAISE EXCEPTION 'Équipement parent inconnu ou déclassé' USING ERRCODE='QG050'; END IF;
    _walk:=_parent;
    WHILE _walk IS NOT NULL LOOP
      IF _walk=_o.equipment_id THEN RAISE EXCEPTION 'Hiérarchie en boucle refusée' USING ERRCODE='QG050'; END IF;
      _depth:=_depth+1;
      IF _depth>50 THEN RAISE EXCEPTION 'Hiérarchie trop profonde (50 niveaux au plus)' USING ERRCODE='QG050'; END IF;
      SELECT o.parent_equipment_id INTO _walk FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_walk;
    END LOOP;
  END IF;
  _at:=qerp_module_internal.eam_moment(_data,'installed_at');
  SELECT max(i.removed_at) INTO _last FROM public.eam_installations i WHERE i.tenant_id=_tenant AND i.equipment_id=_o.equipment_id;
  IF _last IS NOT NULL AND _at<_last THEN
    RAISE EXCEPTION 'Installation antérieure au dernier démontage (%) : chevauchement refusé',to_char(_last,'DD/MM/YYYY HH24:MI') USING ERRCODE='QG050';
  END IF;
  INSERT INTO public.eam_installations(tenant_id,equipment_id,functional_location_id,parent_equipment_id,installed_at,install_reason,
    installed_by,installed_by_name)
  VALUES (_tenant,_o.equipment_id,_location,_parent,_at,qerp_module_internal.eam_text(_data,'reason',1000),auth.uid(),
    qerp_module_internal.eam_actor_name());
  UPDATE public.eam_technical_objects SET functional_location_id=_location,parent_equipment_id=_parent,version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND equipment_id=_o.equipment_id;
  PERFORM qerp_module_internal.eam_log(_tenant,'installation',_o.equipment_id,'install',
    jsonb_build_object('functional_location_id',_location,'parent_equipment_id',_parent,'installed_at',_at));
  RETURN qerp_module_internal.eam_equipment_detail(_tenant,_o.equipment_id);
END $$;

CREATE FUNCTION qerp_module_internal.eam_dismantle(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _o public.eam_technical_objects%ROWTYPE; _i public.eam_installations%ROWTYPE; _at timestamptz; _reason text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','expected_version','removed_at','reason']);
  _o:=qerp_module_internal.eam_lock_object(_tenant,_data);
  SELECT * INTO _i FROM public.eam_installations i WHERE i.tenant_id=_tenant AND i.equipment_id=_o.equipment_id AND i.removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement non installé' USING ERRCODE='QG050'; END IF;
  IF EXISTS (SELECT 1 FROM public.eam_installations c WHERE c.tenant_id=_tenant AND c.parent_equipment_id=_o.equipment_id AND c.removed_at IS NULL) THEN
    RAISE EXCEPTION 'Des sous-équipements sont installés sur cet équipement : démontez-les d''abord' USING ERRCODE='QG050';
  END IF;
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  _at:=qerp_module_internal.eam_moment(_data,'removed_at');
  IF _at<_i.installed_at THEN RAISE EXCEPTION 'Démontage antérieur à l''installation' USING ERRCODE='QG050'; END IF;
  UPDATE public.eam_installations SET removed_at=_at,removal_reason=_reason,removed_by=auth.uid(),removed_by_name=qerp_module_internal.eam_actor_name()
   WHERE id=_i.id;
  UPDATE public.eam_technical_objects SET functional_location_id=NULL,parent_equipment_id=NULL,version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND equipment_id=_o.equipment_id;
  PERFORM qerp_module_internal.eam_log(_tenant,'installation',_o.equipment_id,'dismantle',jsonb_build_object('removed_at',_at,'reason',_reason));
  RETURN qerp_module_internal.eam_equipment_detail(_tenant,_o.equipment_id);
END $$;

CREATE FUNCTION qerp_module_internal.eam_commission(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _o public.eam_technical_objects%ROWTYPE; _on date;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','expected_version','commissioned_on']);
  _o:=qerp_module_internal.eam_lock_object(_tenant,_data);
  IF _o.technical_status NOT IN ('planned','out_of_service') THEN
    RAISE EXCEPTION 'Seul un équipement prévu ou hors service peut être mis en service' USING ERRCODE='QG050';
  END IF;
  _on:=qerp_module_internal.eam_date(_data,'commissioned_on',CURRENT_DATE);
  IF _on>CURRENT_DATE THEN RAISE EXCEPTION 'Date de mise en service dans le futur refusée' USING ERRCODE='QG050'; END IF;
  UPDATE public.eam_technical_objects SET technical_status='in_service',commissioned_on=coalesce(commissioned_on,_on),
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND equipment_id=_o.equipment_id;
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_o.equipment_id,'commission',jsonb_build_object('commissioned_on',_on));
  RETURN qerp_module_internal.eam_equipment_detail(_tenant,_o.equipment_id);
END $$;

CREATE FUNCTION qerp_module_internal.eam_decommission(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _o public.eam_technical_objects%ROWTYPE; _on date; _reason text; _open text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','expected_version','decommissioned_on','reason']);
  _o:=qerp_module_internal.eam_lock_object(_tenant,_data);
  IF _o.technical_status='decommissioned' THEN RAISE EXCEPTION 'Équipement déjà déclassé' USING ERRCODE='QG050'; END IF;
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000,true);
  _on:=qerp_module_internal.eam_date(_data,'decommissioned_on',CURRENT_DATE);
  IF _on>CURRENT_DATE THEN RAISE EXCEPTION 'Date de déclassement dans le futur refusée' USING ERRCODE='QG050'; END IF;
  SELECT string_agg(w.number,', ' ORDER BY w.number) INTO _open FROM public.eam_work_orders w
   WHERE w.tenant_id=_tenant AND w.equipment_id=_o.equipment_id AND w.status IN ('draft','released','in_progress');
  IF _open IS NOT NULL THEN RAISE EXCEPTION 'Ordres encore ouverts : % (clôturez-les ou annulez-les)',_open USING ERRCODE='QG050'; END IF;
  IF EXISTS (SELECT 1 FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.equipment_id=_o.equipment_id AND n.status IN ('new','qualified')) THEN
    RAISE EXCEPTION 'Anomalies encore ouvertes sur l''équipement : traitez-les ou refusez-les' USING ERRCODE='QG050';
  END IF;
  IF EXISTS (SELECT 1 FROM public.eam_installations i WHERE i.tenant_id=_tenant AND (i.equipment_id=_o.equipment_id OR i.parent_equipment_id=_o.equipment_id)
             AND i.removed_at IS NULL) THEN
    RAISE EXCEPTION 'Équipement ou sous-équipements encore installés : démontez-les d''abord' USING ERRCODE='QG050';
  END IF;
  PERFORM qerp_module_internal.eam_before_decommission(_tenant,_o.equipment_id);
  UPDATE public.eam_technical_objects SET technical_status='decommissioned',decommissioned_on=_on,decommission_reason=_reason,
    version=version+1,updated_at=now() WHERE tenant_id=_tenant AND equipment_id=_o.equipment_id;
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_o.equipment_id,'decommission',jsonb_build_object('decommissioned_on',_on,'reason',_reason));
  RETURN qerp_module_internal.eam_equipment_detail(_tenant,_o.equipment_id);
END $$;

-- Point d'extension : les plans préventifs (V267) y ajoutent leur contrôle.
CREATE FUNCTION qerp_module_internal.eam_before_decommission(_tenant uuid,_equipment uuid) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$ BEGIN RETURN; END $$;

-- Import tout ou rien des emplacements puis des données techniques d'équipements existants (Stocks garde la création
-- de l'équipement physique). Chaque anomalie est listée avec sa ligne ; aucune écriture tant qu'il en reste une.
CREATE FUNCTION qerp_module_internal.eam_import_master_data(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _row jsonb; _n integer:=0; _errors text[]:='{}'; _loc uuid; _parent uuid; _eq uuid; _class uuid; _created integer:=0;
  _updated integer:=0; _objects integer:=0; _code text; _crit text; _pending jsonb:='[]'; _p jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.master_data');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['locations','objects']);
  IF jsonb_typeof(coalesce(_data->'locations','[]'))<>'array' OR jsonb_typeof(coalesce(_data->'objects','[]'))<>'array' THEN
    RAISE EXCEPTION 'Listes attendues : locations, objects' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(coalesce(_data->'locations','[]'))+jsonb_array_length(coalesce(_data->'objects','[]'))>5000 THEN
    RAISE EXCEPTION '5 000 lignes au plus par import' USING ERRCODE='22023';
  END IF;
  -- Emplacements dans l'ordre du fichier : un parent doit exister ou précéder son enfant.
  FOR _row IN SELECT x FROM jsonb_array_elements(coalesce(_data->'locations','[]')) x LOOP
    _n:=_n+1;
    BEGIN
      PERFORM qerp_module_internal.eam_only(_row,ARRAY['code','name','parent_code']);
      _code:=qerp_module_internal.eam_text(_row,'code',40,true);
      IF _code !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{0,39}$' THEN RAISE EXCEPTION 'code invalide' USING ERRCODE='QG050'; END IF;
      _parent:=NULL;
      IF qerp_module_internal.eam_text(_row,'parent_code',40) IS NOT NULL THEN
        SELECT l.id INTO _parent FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND upper(l.code)=upper(_row->>'parent_code');
        IF _parent IS NULL THEN RAISE EXCEPTION 'emplacement parent % inconnu',_row->>'parent_code' USING ERRCODE='QG050'; END IF;
      END IF;
      SELECT l.id INTO _loc FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND upper(l.code)=upper(_code) FOR UPDATE;
      IF _loc IS NULL THEN
        INSERT INTO public.eam_functional_locations(tenant_id,code,name,parent_id)
        VALUES (_tenant,_code,qerp_module_internal.eam_text(_row,'name',200,true),_parent);
        _created:=_created+1;
      ELSE
        IF _parent=_loc THEN RAISE EXCEPTION 'emplacement parent de lui-même' USING ERRCODE='QG050'; END IF;
        UPDATE public.eam_functional_locations SET name=qerp_module_internal.eam_text(_row,'name',200,true),parent_id=_parent,
          version=version+1,updated_at=now() WHERE id=_loc;
        _updated:=_updated+1;
      END IF;
    EXCEPTION WHEN sqlstate 'QG050' OR sqlstate '22023' OR check_violation OR unique_violation THEN
      _errors:=_errors||format('Emplacement ligne %s : %s',_n,SQLERRM);
    END;
  END LOOP;
  _n:=0;
  FOR _row IN SELECT x FROM jsonb_array_elements(coalesce(_data->'objects','[]')) x LOOP
    _n:=_n+1;
    BEGIN
      PERFORM qerp_module_internal.eam_only(_row,ARRAY['equipment_code','functional_location_code','parent_code','class_code',
        'criticality','is_mobile','characteristics']);
      SELECT e.id INTO _eq FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND upper(e.code)=upper(qerp_module_internal.eam_text(_row,'equipment_code',60,true));
      IF _eq IS NULL THEN RAISE EXCEPTION 'équipement % inconnu (créez-le d''abord dans Stocks)',_row->>'equipment_code' USING ERRCODE='QG050'; END IF;
      _loc:=NULL; _class:=NULL;
      IF qerp_module_internal.eam_text(_row,'functional_location_code',40) IS NOT NULL THEN
        SELECT l.id INTO _loc FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND upper(l.code)=upper(_row->>'functional_location_code') AND l.active;
        IF _loc IS NULL THEN RAISE EXCEPTION 'emplacement % inconnu ou inactif',_row->>'functional_location_code' USING ERRCODE='QG050'; END IF;
      END IF;
      IF qerp_module_internal.eam_text(_row,'class_code',30) IS NOT NULL THEN
        SELECT c.id INTO _class FROM public.eam_classes c WHERE c.tenant_id=_tenant AND upper(c.code)=upper(_row->>'class_code') AND c.active;
        IF _class IS NULL THEN RAISE EXCEPTION 'classe % inconnue ou inactive',_row->>'class_code' USING ERRCODE='QG050'; END IF;
      END IF;
      _crit:=qerp_module_internal.eam_choice(_row,'criticality',ARRAY['low','medium','high'],'medium');
      INSERT INTO public.eam_technical_objects(tenant_id,equipment_id,functional_location_id,criticality,class_id,is_mobile)
      VALUES (_tenant,_eq,_loc,_crit,_class,qerp_module_internal.eam_bool(_row,'is_mobile',false))
      ON CONFLICT (tenant_id,equipment_id) DO UPDATE SET functional_location_id=coalesce(EXCLUDED.functional_location_id,eam_technical_objects.functional_location_id),
        criticality=EXCLUDED.criticality,class_id=coalesce(EXCLUDED.class_id,eam_technical_objects.class_id),is_mobile=EXCLUDED.is_mobile,
        version=eam_technical_objects.version+1,updated_at=now();
      PERFORM qerp_module_internal.eam_apply_values(_tenant,_eq,(SELECT o.class_id FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_eq),
        _row->'characteristics',false);
      _pending:=_pending||jsonb_build_object('equipment',_eq,'parent_code',_row->>'parent_code','line',_n);
      _objects:=_objects+1;
    EXCEPTION WHEN sqlstate 'QG050' OR sqlstate '22023' OR check_violation OR unique_violation THEN
      _errors:=_errors||format('Équipement ligne %s : %s',_n,SQLERRM);
    END;
  END LOOP;
  -- Parents des équipements, une fois tous les objets créés (l'ordre du fichier n'importe pas).
  FOR _p IN SELECT x FROM jsonb_array_elements(_pending) x WHERE nullif(btrim(x->>'parent_code'),'') IS NOT NULL LOOP
    SELECT o.equipment_id INTO _parent FROM public.eam_technical_objects o JOIN public.inventory_equipment e ON e.tenant_id=o.tenant_id AND e.id=o.equipment_id
     WHERE o.tenant_id=_tenant AND upper(e.code)=upper(_p->>'parent_code');
    IF _parent IS NULL OR _parent=(_p->>'equipment')::uuid THEN
      _errors:=_errors||format('Équipement ligne %s : parent %s inconnu en maintenance',_p->>'line',_p->>'parent_code');
    ELSE
      UPDATE public.eam_technical_objects SET parent_equipment_id=_parent WHERE tenant_id=_tenant AND equipment_id=(_p->>'equipment')::uuid;
    END IF;
  END LOOP;
  IF cardinality(_errors)>0 THEN
    RAISE EXCEPTION 'Import refusé, rien n''est enregistré : %',array_to_string(_errors[1:50],' ; ') USING ERRCODE='QG050';
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_tenant,'import',
    jsonb_build_object('locations_created',_created,'locations_updated',_updated,'objects',_objects));
  RETURN jsonb_build_object('locations_created',_created,'locations_updated',_updated,'objects',_objects);
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 8. Gammes, nomenclatures, génération des opérations d'un ordre.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_task_list_json(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT to_jsonb(t)-'tenant_id'||jsonb_build_object(
    'equipment_code',e.code,'equipment_name',e.name,'class_code',c.code,
    'operations',coalesce((SELECT jsonb_agg(to_jsonb(o)-'tenant_id'||jsonb_build_object('work_center_code',w.code,
        'checks',coalesce((SELECT jsonb_agg(to_jsonb(k)-'tenant_id' ORDER BY k.seq) FROM public.eam_task_list_checks k
                           WHERE k.tenant_id=o.tenant_id AND k.operation_id=o.id),'[]')) ORDER BY o.seq)
      FROM public.eam_task_list_operations o LEFT JOIN public.eam_work_centers w ON w.tenant_id=o.tenant_id AND w.id=o.work_center_id
      WHERE o.tenant_id=t.tenant_id AND o.task_list_id=t.id),'[]'),
    'materials',coalesce((SELECT jsonb_agg(to_jsonb(m)-'tenant_id'||jsonb_build_object('item_code',i.code,'item_name',i.name,'unit',i.unit) ORDER BY i.code)
      FROM public.eam_task_list_materials m JOIN public.items i ON i.id=m.item_id WHERE m.tenant_id=t.tenant_id AND m.task_list_id=t.id),'[]'),
    'planned_hours',(SELECT coalesce(sum(o.planned_hours),0) FROM public.eam_task_list_operations o WHERE o.tenant_id=t.tenant_id AND o.task_list_id=t.id))
  FROM public.eam_task_lists t
  LEFT JOIN public.inventory_equipment e ON e.tenant_id=t.tenant_id AND e.id=t.equipment_id
  LEFT JOIN public.eam_classes c ON c.tenant_id=t.tenant_id AND c.id=t.class_id
  WHERE t.tenant_id=_tenant AND t.id=_id
$$;

CREATE FUNCTION qerp_module_internal.eam_write_task_list_lines(_tenant uuid,_id uuid,_data jsonb) RETURNS void
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _op jsonb; _check jsonb; _seq integer:=0; _cseq integer; _op_id uuid; _wc uuid; _kind text; _item public.items%ROWTYPE; _m jsonb;
BEGIN
  IF jsonb_typeof(coalesce(_data->'operations','[]'))<>'array' OR jsonb_typeof(coalesce(_data->'materials','[]'))<>'array' THEN
    RAISE EXCEPTION 'Opérations et pièces attendues sous forme de listes' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(coalesce(_data->'operations','[]'))>100 OR jsonb_array_length(coalesce(_data->'materials','[]'))>100 THEN
    RAISE EXCEPTION 'Cent opérations et cent pièces au plus par gamme' USING ERRCODE='22023';
  END IF;
  IF _data ? 'operations' THEN
    DELETE FROM public.eam_task_list_operations WHERE tenant_id=_tenant AND task_list_id=_id;
    FOR _op IN SELECT x FROM jsonb_array_elements(_data->'operations') x LOOP
      IF jsonb_typeof(_op)<>'object' THEN RAISE EXCEPTION 'Opération invalide' USING ERRCODE='22023'; END IF;
      PERFORM qerp_module_internal.eam_only(_op,ARRAY['description','instructions','planned_hours','work_center_id','checks']);
      _wc:=qerp_module_internal.eam_uuid(_op,'work_center_id');
      IF _wc IS NOT NULL THEN
        PERFORM 1 FROM public.eam_work_centers w WHERE w.tenant_id=_tenant AND w.id=_wc AND w.active;
        IF NOT FOUND THEN RAISE EXCEPTION 'Poste de travail inconnu ou inactif' USING ERRCODE='QG050'; END IF;
      END IF;
      _seq:=_seq+1;
      INSERT INTO public.eam_task_list_operations(tenant_id,task_list_id,seq,description,instructions,planned_hours,work_center_id)
      VALUES (_tenant,_id,_seq,qerp_module_internal.eam_text(_op,'description',500,true),qerp_module_internal.eam_text(_op,'instructions',4000),
        coalesce(qerp_module_internal.eam_number(_op,'planned_hours'),0),_wc) RETURNING id INTO _op_id;
      IF jsonb_typeof(coalesce(_op->'checks','[]'))<>'array' OR jsonb_array_length(coalesce(_op->'checks','[]'))>50 THEN
        RAISE EXCEPTION 'Cinquante contrôles au plus par opération' USING ERRCODE='22023';
      END IF;
      _cseq:=0;
      FOR _check IN SELECT x FROM jsonb_array_elements(coalesce(_op->'checks','[]')) x LOOP
        PERFORM qerp_module_internal.eam_only(_check,ARRAY['label','kind','unit','min_value','max_value']);
        _kind:=qerp_module_internal.eam_choice(_check,'kind',ARRAY['pass_fail','value'],'pass_fail');
        _cseq:=_cseq+1;
        INSERT INTO public.eam_task_list_checks(tenant_id,operation_id,seq,label,kind,unit,min_value,max_value)
        VALUES (_tenant,_op_id,_cseq,qerp_module_internal.eam_text(_check,'label',300,true),_kind,
          CASE WHEN _kind='value' THEN qerp_module_internal.eam_text(_check,'unit',20) END,
          CASE WHEN _kind='value' THEN qerp_module_internal.eam_number(_check,'min_value') END,
          CASE WHEN _kind='value' THEN qerp_module_internal.eam_number(_check,'max_value') END);
      END LOOP;
    END LOOP;
  END IF;
  IF _data ? 'materials' THEN
    DELETE FROM public.eam_task_list_materials WHERE tenant_id=_tenant AND task_list_id=_id;
    FOR _m IN SELECT x FROM jsonb_array_elements(_data->'materials') x LOOP
      PERFORM qerp_module_internal.eam_only(_m,ARRAY['item_id','quantity']);
      SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=qerp_module_internal.eam_uuid(_m,'item_id',true);
      IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
      IF coalesce(_item.item_type,'stock')<>'stock' THEN
        RAISE EXCEPTION 'Article % : seule une pièce stockée peut figurer dans une gamme',_item.code USING ERRCODE='QG050';
      END IF;
      IF qerp_module_internal.eam_number(_m,'quantity',true)<=0 THEN RAISE EXCEPTION 'Quantité positive requise' USING ERRCODE='QG050'; END IF;
      BEGIN
        INSERT INTO public.eam_task_list_materials(tenant_id,task_list_id,item_id,quantity)
        VALUES (_tenant,_id,_item.id,qerp_module_internal.eam_number(_m,'quantity',true));
      EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Article % cité deux fois',_item.code USING ERRCODE='QG050'; END;
    END LOOP;
  END IF;
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_task_list(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _id uuid; _row public.eam_task_lists%ROWTYPE; _kind text; _eq uuid; _class uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','code','name','kind','equipment_id','class_id','operations','materials']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NULL THEN
    _kind:=qerp_module_internal.eam_choice(_data,'kind',ARRAY['generic','specific'],NULL);
    _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id');
    _class:=qerp_module_internal.eam_uuid(_data,'class_id');
    IF _kind='specific' THEN
      PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_eq;
      IF NOT FOUND THEN RAISE EXCEPTION 'Gamme spécifique : équipement requis dans la société' USING ERRCODE='QG050'; END IF;
      _class:=NULL;
    ELSE
      _eq:=NULL;
      IF _class IS NOT NULL THEN
        PERFORM 1 FROM public.eam_classes c WHERE c.tenant_id=_tenant AND c.id=_class AND c.active;
        IF NOT FOUND THEN RAISE EXCEPTION 'Classe inconnue ou inactive' USING ERRCODE='QG050'; END IF;
      END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND upper(t.code)=upper(qerp_module_internal.eam_text(_data,'code',30,true))) THEN
      RAISE EXCEPTION 'Code de gamme déjà utilisé : créez une nouvelle version de la gamme existante' USING ERRCODE='QG050';
    END IF;
    INSERT INTO public.eam_task_lists(tenant_id,code,name,kind,equipment_id,class_id,created_by,created_by_name)
    VALUES (_tenant,qerp_module_internal.eam_text(_data,'code',30,true),qerp_module_internal.eam_text(_data,'name',200,true),_kind,_eq,_class,
      auth.uid(),qerp_module_internal.eam_actor_name()) RETURNING * INTO _row;
  ELSE
    SELECT * INTO _row FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND t.id=_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Gamme introuvable dans la société active' USING ERRCODE='42501'; END IF;
    PERFORM qerp_module_internal.eam_version(_data,_row.version);
    IF _row.status<>'draft' THEN
      RAISE EXCEPTION 'Gamme % version % libérée : créez une nouvelle version pour la modifier',_row.code,_row.revision USING ERRCODE='QG050';
    END IF;
    IF (_data ? 'kind' AND _data->>'kind'<>_row.kind) OR (_data ? 'code' AND upper(_data->>'code')<>upper(_row.code))
       OR (_data ? 'equipment_id' AND qerp_module_internal.eam_uuid(_data,'equipment_id') IS DISTINCT FROM _row.equipment_id) THEN
      RAISE EXCEPTION 'Le code, le type et l''équipement d''une gamme ne changent pas' USING ERRCODE='QG050';
    END IF;
    _class:=CASE WHEN _data ? 'class_id' THEN qerp_module_internal.eam_uuid(_data,'class_id') ELSE _row.class_id END;
    IF _row.kind='specific' THEN _class:=NULL; END IF;
    UPDATE public.eam_task_lists SET name=coalesce(qerp_module_internal.eam_text(_data,'name',200),name),class_id=_class,
      version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_id RETURNING * INTO _row;
  END IF;
  PERFORM qerp_module_internal.eam_write_task_list_lines(_tenant,_row.id,_data);
  PERFORM qerp_module_internal.eam_log(_tenant,'task_list',_row.id,CASE WHEN _id IS NULL THEN 'create' ELSE 'update' END,
    jsonb_build_object('code',_row.code,'revision',_row.revision));
  RETURN jsonb_build_object('task_list',qerp_module_internal.eam_task_list_json(_tenant,_row.id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_release_task_list(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _row public.eam_task_lists%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version']);
  SELECT * INTO _row FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND t.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gamme introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_row.version);
  IF _row.status<>'draft' THEN RAISE EXCEPTION 'Seule une gamme en préparation se libère' USING ERRCODE='QG050'; END IF;
  PERFORM 1 FROM public.eam_task_list_operations o WHERE o.tenant_id=_tenant AND o.task_list_id=_row.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gamme sans opération' USING ERRCODE='QG050'; END IF;
  -- La version libérée précédente devient obsolète : un code n'a qu'une version applicable.
  UPDATE public.eam_task_lists SET status='obsolete',version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND upper(code)=upper(_row.code) AND status='released';
  UPDATE public.eam_task_lists SET status='released',released_by=auth.uid(),released_at=now(),version=version+1,updated_at=now()
   WHERE id=_row.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'task_list',_row.id,'release',jsonb_build_object('code',_row.code,'revision',_row.revision));
  RETURN jsonb_build_object('task_list',qerp_module_internal.eam_task_list_json(_tenant,_row.id));
END $$;

-- Nouvelle version : copie complète de la dernière version, en préparation. Les ordres gardent la version appliquée.
CREATE FUNCTION qerp_module_internal.eam_new_task_list_revision(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _src public.eam_task_lists%ROWTYPE; _new uuid:=gen_random_uuid(); _op record; _new_op uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version']);
  SELECT * INTO _src FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND t.id=qerp_module_internal.eam_uuid(_data,'id',true) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gamme introuvable dans la société active' USING ERRCODE='42501'; END IF;
  PERFORM qerp_module_internal.eam_version(_data,_src.version);
  IF _src.status='draft' THEN RAISE EXCEPTION 'Cette version est encore en préparation' USING ERRCODE='QG050'; END IF;
  IF EXISTS (SELECT 1 FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND upper(t.code)=upper(_src.code) AND t.status='draft') THEN
    RAISE EXCEPTION 'Une version en préparation existe déjà pour la gamme %',_src.code USING ERRCODE='QG050';
  END IF;
  INSERT INTO public.eam_task_lists(id,tenant_id,code,revision,name,kind,equipment_id,class_id,supersedes_id,created_by,created_by_name)
  VALUES (_new,_tenant,_src.code,(SELECT max(t.revision)+1 FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND upper(t.code)=upper(_src.code)),
    _src.name,_src.kind,_src.equipment_id,_src.class_id,_src.id,auth.uid(),qerp_module_internal.eam_actor_name());
  FOR _op IN SELECT * FROM public.eam_task_list_operations o WHERE o.tenant_id=_tenant AND o.task_list_id=_src.id ORDER BY o.seq LOOP
    INSERT INTO public.eam_task_list_operations(tenant_id,task_list_id,seq,description,instructions,planned_hours,work_center_id)
    VALUES (_tenant,_new,_op.seq,_op.description,_op.instructions,_op.planned_hours,_op.work_center_id) RETURNING id INTO _new_op;
    INSERT INTO public.eam_task_list_checks(tenant_id,operation_id,seq,label,kind,unit,min_value,max_value)
    SELECT _tenant,_new_op,k.seq,k.label,k.kind,k.unit,k.min_value,k.max_value FROM public.eam_task_list_checks k
     WHERE k.tenant_id=_tenant AND k.operation_id=_op.id;
  END LOOP;
  INSERT INTO public.eam_task_list_materials(tenant_id,task_list_id,item_id,quantity)
  SELECT _tenant,_new,m.item_id,m.quantity FROM public.eam_task_list_materials m WHERE m.tenant_id=_tenant AND m.task_list_id=_src.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'task_list',_new,'new_revision',jsonb_build_object('code',_src.code,'from',_src.revision));
  RETURN jsonb_build_object('task_list',qerp_module_internal.eam_task_list_json(_tenant,_new));
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_bom(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _eq uuid; _line jsonb; _item public.items%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id','lines']);
  _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
  PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_eq FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'lines')>500 THEN
    RAISE EXCEPTION 'Liste de pièces attendue (500 au plus)' USING ERRCODE='22023';
  END IF;
  DELETE FROM public.eam_equipment_bom WHERE tenant_id=_tenant AND equipment_id=_eq;
  FOR _line IN SELECT x FROM jsonb_array_elements(_data->'lines') x LOOP
    PERFORM qerp_module_internal.eam_only(_line,ARRAY['item_id','quantity','note']);
    SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=qerp_module_internal.eam_uuid(_line,'item_id',true);
    IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
    IF qerp_module_internal.eam_number(_line,'quantity',true)<=0 THEN RAISE EXCEPTION 'Quantité positive requise' USING ERRCODE='QG050'; END IF;
    BEGIN
      INSERT INTO public.eam_equipment_bom(tenant_id,equipment_id,item_id,quantity,note)
      VALUES (_tenant,_eq,_item.id,qerp_module_internal.eam_number(_line,'quantity',true),qerp_module_internal.eam_text(_line,'note',500));
    EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Article % cité deux fois',_item.code USING ERRCODE='QG050'; END;
  END LOOP;
  PERFORM qerp_module_internal.eam_log(_tenant,'object',_eq,'save_bom',jsonb_build_object('lines',jsonb_array_length(_data->'lines')));
  RETURN qerp_module_internal.eam_equipment_detail(_tenant,_eq);
END $$;

-- Opérations, contrôles et pièces d'une gamme libérée ajoutés à un ordre en préparation, sans ressaisie. Les pièces
-- sortent du dépôt indiqué (une ligne existante du même article et dépôt est augmentée).
CREATE FUNCTION qerp_module_internal.eam_apply_task_list(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _t public.eam_task_lists%ROWTYPE; _wh uuid; _seq integer; _op record; _new_op uuid; _class uuid;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','task_list_id','warehouse_id']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft']);
  SELECT * INTO _t FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND t.id=qerp_module_internal.eam_uuid(_data,'task_list_id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Gamme introuvable dans la société active' USING ERRCODE='42501'; END IF;
  IF _t.status<>'released' THEN RAISE EXCEPTION 'Gamme % : seule la version libérée s''applique',_t.code USING ERRCODE='QG050'; END IF;
  IF _t.kind='specific' AND _t.equipment_id<>_w.equipment_id THEN
    RAISE EXCEPTION 'Gamme spécifique d''un autre équipement' USING ERRCODE='QG050';
  END IF;
  IF _t.class_id IS NOT NULL THEN
    SELECT o.class_id INTO _class FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.equipment_id=_w.equipment_id;
    IF _class IS DISTINCT FROM _t.class_id THEN RAISE EXCEPTION 'Gamme réservée à une autre classe d''équipement' USING ERRCODE='QG050'; END IF;
  END IF;
  _wh:=qerp_module_internal.eam_uuid(_data,'warehouse_id');
  IF EXISTS (SELECT 1 FROM public.eam_task_list_materials m WHERE m.tenant_id=_tenant AND m.task_list_id=_t.id) THEN
    PERFORM 1 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.id=_wh AND h.status='active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Dépôt de sortie des pièces requis (actif, dans la société)' USING ERRCODE='QG050'; END IF;
  END IF;
  SELECT coalesce(max(o.seq),0) INTO _seq FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id;
  FOR _op IN SELECT * FROM public.eam_task_list_operations o WHERE o.tenant_id=_tenant AND o.task_list_id=_t.id ORDER BY o.seq LOOP
    _seq:=_seq+1;
    IF _seq>999 THEN RAISE EXCEPTION 'Trop d''opérations sur l''ordre' USING ERRCODE='QG050'; END IF;
    INSERT INTO public.eam_work_order_operations(tenant_id,work_order_id,seq,description,planned_hours,instructions,work_center_id,task_list_operation_id)
    VALUES (_tenant,_w.id,_seq,_op.description,_op.planned_hours,_op.instructions,_op.work_center_id,_op.id) RETURNING id INTO _new_op;
    INSERT INTO public.eam_work_order_checks(tenant_id,operation_id,seq,label,kind,unit,min_value,max_value)
    SELECT _tenant,_new_op,k.seq,k.label,k.kind,k.unit,k.min_value,k.max_value FROM public.eam_task_list_checks k
     WHERE k.tenant_id=_tenant AND k.operation_id=_op.id;
  END LOOP;
  INSERT INTO public.eam_work_order_materials(tenant_id,work_order_id,item_id,warehouse_id,planned_quantity)
  SELECT _tenant,_w.id,m.item_id,_wh,m.quantity FROM public.eam_task_list_materials m WHERE m.tenant_id=_tenant AND m.task_list_id=_t.id
  ON CONFLICT (tenant_id,work_order_id,item_id,warehouse_id) DO UPDATE
    SET planned_quantity=eam_work_order_materials.planned_quantity+EXCLUDED.planned_quantity;
  UPDATE public.eam_work_orders SET task_list_id=_t.id,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'apply_task_list',jsonb_build_object('code',_t.code,'revision',_t.revision));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $$;

-- Préparation d'un ordre : remplace V265 pour garder instructions, poste de travail et contrôles des opérations.
-- Une opération déjà connue (id fourni) garde ses contrôles ; une opération retirée les perd avec elle.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_order(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _seq integer:=0; _item public.items%ROWTYPE; _wh uuid; _qty numeric;
  _keep uuid[]:='{}'; _op_id uuid; _wc uuid;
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
    -- Numérotation temporaire pour éviter les collisions de séquence pendant la réécriture.
    UPDATE public.eam_work_order_operations SET seq=seq+500 WHERE tenant_id=_tenant AND work_order_id=_w.id AND seq<=499;
    FOR _line IN SELECT x FROM jsonb_array_elements(_data->'operations') x LOOP
      IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Opération invalide' USING ERRCODE='22023'; END IF;
      PERFORM qerp_module_internal.eam_only(_line,ARRAY['id','description','planned_hours','instructions','work_center_id']);
      _seq:=_seq+1;
      _wc:=qerp_module_internal.eam_uuid(_line,'work_center_id');
      IF _wc IS NOT NULL THEN
        PERFORM 1 FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=_wc AND c.active;
        IF NOT FOUND THEN RAISE EXCEPTION 'Poste de travail inconnu ou inactif' USING ERRCODE='QG050'; END IF;
      END IF;
      _op_id:=qerp_module_internal.eam_uuid(_line,'id');
      IF _op_id IS NOT NULL THEN
        UPDATE public.eam_work_order_operations SET seq=_seq,description=qerp_module_internal.eam_text(_line,'description',500,true),
          planned_hours=coalesce(qerp_module_internal.eam_number(_line,'planned_hours'),0),
          instructions=qerp_module_internal.eam_text(_line,'instructions',4000),work_center_id=_wc
         WHERE tenant_id=_tenant AND work_order_id=_w.id AND id=_op_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Opération étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
      ELSE
        INSERT INTO public.eam_work_order_operations(tenant_id,work_order_id,seq,description,planned_hours,instructions,work_center_id)
        VALUES (_tenant,_w.id,_seq,qerp_module_internal.eam_text(_line,'description',500,true),
                coalesce(qerp_module_internal.eam_number(_line,'planned_hours'),0),qerp_module_internal.eam_text(_line,'instructions',4000),_wc)
        RETURNING id INTO _op_id;
      END IF;
      IF _op_id=ANY(_keep) THEN RAISE EXCEPTION 'Opération citée deux fois' USING ERRCODE='QG050'; END IF;
      _keep:=_keep||_op_id;
    END LOOP;
    DELETE FROM public.eam_work_order_operations WHERE tenant_id=_tenant AND work_order_id=_w.id AND NOT (id=ANY(_keep));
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

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 9. Lectures : fiche Asset 360°, gammes, détail d'ordre enrichi.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.eam_equipment_detail(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
    'equipment',(SELECT x FROM jsonb_array_elements(qerp_module_internal.eam_equipment_json(_tenant)) x WHERE x->>'id'=_id::text),
    'object',(SELECT to_jsonb(o)-'tenant_id'||jsonb_build_object('class_code',c.code,'class_name',c.name)
              FROM public.eam_technical_objects o LEFT JOIN public.eam_classes c ON c.tenant_id=o.tenant_id AND c.id=o.class_id
              WHERE o.tenant_id=_tenant AND o.equipment_id=_id),
    'characteristics',coalesce((SELECT jsonb_agg(jsonb_build_object('characteristic_id',c.id,'code',c.code,'label',c.label,'unit',c.unit,
        'data_type',c.data_type,'value',v.value) ORDER BY c.code)
      FROM public.eam_object_values v JOIN public.eam_characteristics c ON c.tenant_id=v.tenant_id AND c.id=v.characteristic_id
      WHERE v.tenant_id=_tenant AND v.equipment_id=_id),'[]'),
    'installations',coalesce((SELECT jsonb_agg(to_jsonb(i)-'tenant_id'||jsonb_build_object('location_code',l.code,'location_name',l.name,
        'parent_code',p.code,'parent_name',p.name) ORDER BY i.installed_at DESC)
      FROM public.eam_installations i LEFT JOIN public.eam_functional_locations l ON l.tenant_id=i.tenant_id AND l.id=i.functional_location_id
      LEFT JOIN public.inventory_equipment p ON p.tenant_id=i.tenant_id AND p.id=i.parent_equipment_id
      WHERE i.tenant_id=_tenant AND i.equipment_id=_id),'[]'),
    'children',coalesce((SELECT jsonb_agg(jsonb_build_object('id',e.id,'code',e.code,'name',e.name) ORDER BY e.code)
      FROM public.eam_technical_objects o JOIN public.inventory_equipment e ON e.tenant_id=o.tenant_id AND e.id=o.equipment_id
      WHERE o.tenant_id=_tenant AND o.parent_equipment_id=_id),'[]'),
    'bom',coalesce((SELECT jsonb_agg(jsonb_build_object('item_id',b.item_id,'item_code',i.code,'item_name',i.name,'unit',i.unit,
        'quantity',b.quantity,'note',b.note) ORDER BY i.code)
      FROM public.eam_equipment_bom b JOIN public.items i ON i.id=b.item_id WHERE b.tenant_id=_tenant AND b.equipment_id=_id),'[]'),
    'task_lists',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'code',t.code,'revision',t.revision,'name',t.name,'status',t.status,'kind',t.kind)
        ORDER BY t.code,t.revision)
      FROM public.eam_task_lists t WHERE t.tenant_id=_tenant AND t.status='released'
        AND (t.equipment_id=_id OR (t.kind='generic' AND (t.class_id IS NULL OR t.class_id=(SELECT o.class_id FROM public.eam_technical_objects o
             WHERE o.tenant_id=_tenant AND o.equipment_id=_id))))),'[]'),
    'custody',coalesce((SELECT jsonb_agg(jsonb_build_object('version',h.version,'action',h.action,'occurred_on',h.occurred_on,
        'holder',h.holder,'location',h.location,'condition',h.condition,'reason',h.reason,'actor_name',h.actor_name) ORDER BY h.version DESC)
      FROM public.inventory_equipment_events h WHERE h.tenant_id=_tenant AND h.equipment_id=_id),'[]'),
    'notifications',coalesce((SELECT jsonb_agg(qerp_module_internal.eam_notification_json(_tenant,n.id) ORDER BY n.reported_at DESC)
      FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.equipment_id=_id),'[]'),
    'orders',coalesce((SELECT jsonb_agg(o) FROM jsonb_array_elements(qerp_module_internal.eam_order_summary(_tenant)) o
      WHERE o->>'equipment_id'=_id::text),'[]'),
    'attachments',(SELECT count(*) FROM public.document_attachments a WHERE a.tenant_id=_tenant AND a.doc_type='eam_equipment'
      AND a.doc_id=_id AND a.deleted_at IS NULL),
    'events',coalesce((SELECT jsonb_agg(to_jsonb(v)-'tenant_id' ORDER BY v.seq DESC) FROM public.eam_events v
      WHERE v.tenant_id=_tenant AND v.object_type IN ('object','installation') AND v.object_id=_id),'[]'))
  INTO r;
  IF r->'equipment' IS NULL OR r->'equipment'='null'::jsonb THEN
    RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501';
  END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_equipment_json(_tenant uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id',e.id,'code',e.code,'name',e.name,'model',e.model,'manufacturer_serial',e.manufacturer_serial,
      'asset_id',e.asset_id,'asset_code',e.asset_code,'location',e.location,'condition',e.condition,'origin',e.origin,
      'functional_location_id',o.functional_location_id,'parent_equipment_id',o.parent_equipment_id,
      'criticality',o.criticality,'technical_status',o.technical_status,'class_id',o.class_id,'is_mobile',coalesce(o.is_mobile,false),
      'commissioned_on',o.commissioned_on,'decommissioned_on',o.decommissioned_on,'object_version',coalesce(o.version,0))
    ORDER BY e.code,e.id),'[]')
  FROM public.inventory_equipment e
  LEFT JOIN public.eam_technical_objects o ON o.tenant_id=e.tenant_id AND o.equipment_id=e.id
  WHERE e.tenant_id=_tenant
$$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_order_detail(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE r jsonb;
BEGIN
  SELECT to_jsonb(w)-'tenant_id'||jsonb_build_object(
    'equipment_code',e.code,'equipment_name',e.name,'notification_number',n.number,
    'task_list_code',t.code,'task_list_revision',t.revision,
    'operations',coalesce((SELECT jsonb_agg(to_jsonb(o)-'tenant_id'||jsonb_build_object('actual_hours',
        (SELECT coalesce(sum(c.hours),0) FROM public.eam_confirmations c WHERE c.tenant_id=o.tenant_id AND c.operation_id=o.id),
        'work_center_code',wc.code,
        'checks',coalesce((SELECT jsonb_agg(to_jsonb(k)-'tenant_id' ORDER BY k.seq) FROM public.eam_work_order_checks k
                           WHERE k.tenant_id=o.tenant_id AND k.operation_id=o.id),'[]'))
        ORDER BY o.seq)
      FROM public.eam_work_order_operations o LEFT JOIN public.eam_work_centers wc ON wc.tenant_id=o.tenant_id AND wc.id=o.work_center_id
      WHERE o.tenant_id=w.tenant_id AND o.work_order_id=w.id),'[]'),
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
      FROM public.eam_events v WHERE v.tenant_id=w.tenant_id AND v.object_type='work_order' AND v.object_id=w.id),'[]'),
    'extra',qerp_module_internal.eam_order_extra(_tenant,w.id))
  INTO r
  FROM public.eam_work_orders w
  JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
  LEFT JOIN public.eam_notifications n ON n.tenant_id=w.tenant_id AND n.id=w.notification_id
  LEFT JOIN public.eam_task_lists t ON t.tenant_id=w.tenant_id AND t.id=w.task_list_id
  WHERE w.tenant_id=_tenant AND w.id=_id;
  IF r IS NULL THEN RAISE EXCEPTION 'Ordre de travail introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN r;
END $$;

-- Point d'extension du détail d'ordre (résultats de contrôles, coûts, réservations… ajoutés par les tranches suivantes).
CREATE FUNCTION qerp_module_internal.eam_order_extra(_tenant uuid,_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$ SELECT '{}'::jsonb $$;

CREATE FUNCTION qerp_module_internal.eam_read_engineering(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY[]::text[]);
  RETURN jsonb_build_object(
    'classes',coalesce((SELECT jsonb_agg(to_jsonb(c)-'tenant_id'||jsonb_build_object('characteristics',
        coalesce((SELECT jsonb_agg(jsonb_build_object('characteristic_id',x.characteristic_id,'required',x.required,'default_value',x.default_value)
                  ORDER BY x.seq) FROM public.eam_class_characteristics x WHERE x.tenant_id=c.tenant_id AND x.class_id=c.id),'[]'))
        ORDER BY c.code) FROM public.eam_classes c WHERE c.tenant_id=_tenant),'[]'),
    'characteristics',coalesce((SELECT jsonb_agg(to_jsonb(c)-'tenant_id' ORDER BY c.code) FROM public.eam_characteristics c WHERE c.tenant_id=_tenant),'[]'),
    'work_centers',coalesce((SELECT jsonb_agg(to_jsonb(w)-'tenant_id' ORDER BY w.code) FROM public.eam_work_centers w WHERE w.tenant_id=_tenant),'[]'),
    'task_lists',coalesce((SELECT jsonb_agg(qerp_module_internal.eam_task_list_json(_tenant,t.id) ORDER BY t.code,t.revision DESC)
      FROM public.eam_task_lists t WHERE t.tenant_id=_tenant),'[]'));
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_equipment_detail(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','code']);
  IF _data ? 'code' THEN
    -- Recherche par code (scan QR ou saisie manuelle) : l'identifiant reste résolu dans la société active.
    RETURN qerp_module_internal.eam_equipment_detail(_tenant,(SELECT e.id FROM public.inventory_equipment e
      WHERE e.tenant_id=_tenant AND upper(e.code)=upper(qerp_module_internal.eam_text(_data,'code',80,true))));
  END IF;
  RETURN qerp_module_internal.eam_equipment_detail(_tenant,qerp_module_internal.eam_uuid(_data,'id',true));
END $$;

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 10. Documents techniques : équipements, notifications, ordres et gammes acceptent les pièces jointes (V138).
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.attachment_doc_info(_doc_type text, _doc_id uuid, OUT tenant_id uuid, OUT locked boolean)
 RETURNS record
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  CASE _doc_type
    WHEN 'purchase_requisition' THEN SELECT d.tenant_id, d.status NOT IN ('draft', 'rejected') INTO tenant_id, locked FROM public.purchase_requisitions d WHERE d.id = _doc_id;
    WHEN 'purchase_order' THEN SELECT d.tenant_id, d.status NOT IN ('draft', 'rejected') INTO tenant_id, locked FROM public.purchase_orders d WHERE d.id = _doc_id;
    WHEN 'goods_receipt' THEN SELECT d.tenant_id, d.status = 'completed' INTO tenant_id, locked FROM public.goods_receipts d WHERE d.id = _doc_id;
    WHEN 'ap_invoice' THEN SELECT d.tenant_id, d.approval_status = 'approved' INTO tenant_id, locked FROM public.ap_invoices d WHERE d.id = _doc_id;
    WHEN 'ap_credit_note' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.ap_credit_notes d WHERE d.id = _doc_id;
    WHEN 'supplier_return' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.supplier_returns d WHERE d.id = _doc_id;
    WHEN 'import_file' THEN SELECT d.tenant_id, d.status IN ('allocated', 'closed') INTO tenant_id, locked FROM public.import_files d WHERE d.id = _doc_id;
    WHEN 'supplier' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.suppliers d WHERE d.id = _doc_id;
    WHEN 'customer' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.customers d WHERE d.id = _doc_id;
    WHEN 'quotation' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.quotations d WHERE d.id = _doc_id;
    WHEN 'sales_order' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.sales_orders d WHERE d.id = _doc_id;
    WHEN 'delivery_note' THEN SELECT d.tenant_id, d.status = 'completed' INTO tenant_id, locked FROM public.delivery_notes d WHERE d.id = _doc_id;
    WHEN 'ar_invoice' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.ar_invoices d WHERE d.id = _doc_id;
    WHEN 'ar_credit_note' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.ar_credit_notes d WHERE d.id = _doc_id;
    WHEN 'customer_return' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.customer_returns d WHERE d.id = _doc_id;
    WHEN 'payment' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.payments d WHERE d.id = _doc_id;
    WHEN 'bank_statement' THEN SELECT d.tenant_id, true INTO tenant_id, locked FROM public.bank_statements d WHERE d.id = _doc_id;
    WHEN 'journal_entry' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.journal_entries d WHERE d.id = _doc_id;
    WHEN 'asset' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.assets d WHERE d.id = _doc_id;
    WHEN 'project' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.projects d WHERE d.id = _doc_id;
    WHEN 'employee' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.employees d WHERE d.id = _doc_id;
    WHEN 'employee_movement' THEN SELECT d.tenant_id, d.status <> 'pending' INTO tenant_id, locked FROM public.employee_movements d WHERE d.id = _doc_id;
    WHEN 'eam_equipment' THEN SELECT d.tenant_id, false INTO tenant_id, locked FROM public.inventory_equipment d WHERE d.id = _doc_id;
    WHEN 'eam_notification' THEN SELECT d.tenant_id, d.status IN ('rejected','converted') INTO tenant_id, locked FROM public.eam_notifications d WHERE d.id = _doc_id;
    WHEN 'eam_work_order' THEN SELECT d.tenant_id, d.status IN ('technically_closed','cancelled') INTO tenant_id, locked FROM public.eam_work_orders d WHERE d.id = _doc_id;
    WHEN 'eam_task_list' THEN SELECT d.tenant_id, d.status <> 'draft' INTO tenant_id, locked FROM public.eam_task_lists d WHERE d.id = _doc_id;
    ELSE RAISE EXCEPTION 'Type de pièce non pris en charge : %', _doc_type USING ERRCODE = 'QG035';
  END CASE;
  IF tenant_id IS NULL THEN
    RAISE EXCEPTION 'Document introuvable' USING ERRCODE = 'QG035';
  END IF;
END
$function$;

-- Pièces jointes de maintenance : réservées au module actif et aux détenteurs d'un droit maintenance (comme les pièces RH, V174).
-- La lecture est restreinte par une politique ; l'enregistrement et la suppression (fonctions V138) par un déclencheur.
CREATE FUNCTION qerp_module_internal.eam_attachment_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
BEGIN
  IF NEW.doc_type LIKE 'eam\_%' AND auth.uid() IS NOT NULL
     AND NOT (public.company_module_active('Maintenance') AND public.can_access_alert_module('Maintenance')) THEN
    RAISE EXCEPTION 'Accès Maintenance requis pour les pièces jointes de maintenance' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_eam_attachment_guard BEFORE INSERT OR UPDATE ON public.document_attachments
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.eam_attachment_guard();
CREATE POLICY "Pièces jointes maintenance : module et droit" ON public.document_attachments AS RESTRICTIVE FOR SELECT TO authenticated
  USING (doc_type NOT LIKE 'eam\_%'
         OR ((SELECT public.company_module_active('Maintenance')) AND (SELECT public.can_access_alert_module('Maintenance'))));

-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
-- 11. Point d'entrée : actions V265 inchangées, actions suivantes par le registre.
-- ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
 ('read_engineering','eam_read_engineering',true),
 ('read_equipment_detail','eam_read_equipment_detail',true),
 ('save_class','eam_save_class',false),
 ('save_characteristic','eam_save_characteristic',false),
 ('save_work_center','eam_save_work_center',false),
 ('install','eam_install',false),
 ('dismantle','eam_dismantle',false),
 ('commission','eam_commission',false),
 ('decommission','eam_decommission',false),
 ('import_master_data','eam_import_master_data',false),
 ('save_task_list','eam_save_task_list',false),
 ('release_task_list','eam_release_task_list',false),
 ('new_task_list_revision','eam_new_task_list_revision',false),
 ('save_bom','eam_save_bom',false),
 ('apply_task_list','eam_apply_task_list',false);

CREATE OR REPLACE FUNCTION public.maintenance(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $function$
/* company_module_guard : contrôle du module dans le corps */
DECLARE
  _actor uuid:=auth.uid(); _tenant uuid; _key uuid; _hash bytea; _handler qerp_module_internal.eam_handlers%ROWTYPE;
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
  SELECT * INTO _handler FROM qerp_module_internal.eam_handlers h WHERE h.action=_action;
  IF _action LIKE 'read%' THEN
    IF FOUND THEN
      IF NOT _handler.is_read THEN RAISE EXCEPTION 'Action inconnue : %',_action USING ERRCODE='22023'; END IF;
      -- Nom de fonction tiré du registre (contrainte ^eam_…$), jamais de la requête.
      EXECUTE format('SELECT qerp_module_internal.%I($1,$2)',_handler.handler) INTO _reply USING _tenant,_data;
      RETURN _reply;
    END IF;
    RETURN qerp_module_internal.eam_read(_tenant,_action,_data);
  END IF;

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
    ELSE NULL
  END;
  IF _reply IS NULL THEN
    SELECT * INTO _handler FROM qerp_module_internal.eam_handlers h WHERE h.action=_action AND NOT h.is_read;
    IF NOT FOUND THEN RAISE EXCEPTION 'Action inconnue : %',_action USING ERRCODE='22023'; END IF;
    EXECUTE format('SELECT qerp_module_internal.%I($1,$2)',_handler.handler) INTO _reply USING _tenant,_data;
  END IF;
  IF _reply IS NULL THEN RAISE EXCEPTION 'Action sans réponse : %',_action USING ERRCODE='22023'; END IF;
  INSERT INTO qerp_module_internal.eam_requests(tenant_id,request_id,actor_id,request_hash,response)
  VALUES (_tenant,_key,_actor,_hash,_reply);
  RETURN _reply;
END $function$;
REVOKE ALL ON FUNCTION public.maintenance(text,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.maintenance(text,jsonb) TO authenticated;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;

SELECT public.install_tenant_isolation_triggers();
