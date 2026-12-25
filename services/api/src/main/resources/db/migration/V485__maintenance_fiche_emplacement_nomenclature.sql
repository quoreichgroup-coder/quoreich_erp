-- V485 — Maintenance : fiche d'un emplacement fonctionnel et nomenclature éclatée.
--
-- Demande du propriétaire (25/12/2026), comparée à SAP : la fiche d'un poste technique montre sa structure (postes
-- inférieurs, équipements installés, sous-équipements) et ses pièces, l'arborescence étant dépliée jusqu'aux composants
-- des sous-ensembles. SAP a trois nomenclatures de maintenance : équipement (déjà là, V266), poste technique, article.
--
--   1. eam_object_bom : pièces d'un emplacement, ou composants d'un article qui est lui-même un ensemble.
--   2. eam_structure : l'arborescence dépliée, d'un emplacement ou d'un équipement, avec quantités cumulées et stock.
--   3. read_location : la fiche. read_structure : l'arborescence d'un équipement. read_assembly, save_object_bom.

CREATE TABLE public.eam_object_bom (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  functional_location_id uuid,
  assembly_item_id uuid REFERENCES public.items(id),
  item_id uuid NOT NULL REFERENCES public.items(id),
  quantity numeric NOT NULL CHECK (quantity>0),
  note text CHECK (note IS NULL OR length(note)<=500),
  CHECK (num_nonnulls(functional_location_id,assembly_item_id)=1),
  CHECK (assembly_item_id IS NULL OR assembly_item_id<>item_id),
  FOREIGN KEY (tenant_id,functional_location_id) REFERENCES public.eam_functional_locations(tenant_id,id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX eam_object_bom_line ON public.eam_object_bom(tenant_id,coalesce(functional_location_id,assembly_item_id),item_id);
CREATE INDEX eam_object_bom_location ON public.eam_object_bom(tenant_id,functional_location_id) WHERE functional_location_id IS NOT NULL;
CREATE INDEX eam_object_bom_assembly ON public.eam_object_bom(assembly_item_id) WHERE assembly_item_id IS NOT NULL;
CREATE INDEX eam_object_bom_item ON public.eam_object_bom(item_id);

ALTER TABLE public.eam_object_bom ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.eam_object_bom FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.eam_object_bom TO authenticated;
CREATE POLICY "Lecture société" ON public.eam_object_bom FOR SELECT TO authenticated USING (tenant_id=public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.eam_object_bom AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_insert ON public.eam_object_bom AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_update ON public.eam_object_bom AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Maintenance'))) WITH CHECK ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY company_module_delete ON public.eam_object_bom AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Maintenance')));
CREATE POLICY eam_access_read ON public.eam_object_bom AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.can_access_alert_module('Maintenance')));

-- Le journal suit aussi les ensembles.
ALTER TABLE public.eam_events DROP CONSTRAINT eam_events_object_type_check;
ALTER TABLE public.eam_events ADD CONSTRAINT eam_events_object_type_check CHECK (object_type IN ('notification','work_order','object','location',
  'reference','settings','class','characteristic','work_center','task_list','installation','plan','measuring_point','alert','shutdown','baseline',
  'calendar','cost','reliability','crew','rotation','warranty','warranty_claim','notification_type','assembly'));

/*
 * Arborescence dépliée. Un équipement monté sur un autre se lit sous celui-ci ; sinon, sous son emplacement.
 * Quantité cumulée d'un composant = produit des quantités depuis l'objet qui le porte.
 */
CREATE FUNCTION qerp_module_internal.eam_structure(_tenant uuid,_location uuid,_equipment uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  WITH RECURSIVE loc AS (
    SELECT l.id,l.code,l.name,l.active,ARRAY[l.id] AS path,ARRAY['3'||l.code] AS sort
      FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_location
    UNION ALL
    SELECT l.id,l.code,l.name,l.active,p.path||l.id,p.sort||('3'||l.code)
      FROM loc p JOIN public.eam_functional_locations l ON l.tenant_id=_tenant AND l.parent_id=p.id
     WHERE NOT l.id=ANY(p.path) AND cardinality(p.path)<50
  ), eq AS (
    SELECT e.id,e.code,e.name,e.item_id,o.technical_status,o.criticality,coalesce(p.path,'{}')||e.id AS path,coalesce(p.sort,'{}')||('2'||e.code) AS sort
      FROM public.inventory_equipment e LEFT JOIN public.eam_technical_objects o ON o.tenant_id=e.tenant_id AND o.equipment_id=e.id
      LEFT JOIN loc p ON p.id=o.functional_location_id
     WHERE e.tenant_id=_tenant AND (e.id=_equipment OR (p.id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.eam_technical_objects x WHERE x.tenant_id=_tenant AND x.equipment_id=o.parent_equipment_id
         AND x.functional_location_id=o.functional_location_id)))
    UNION ALL
    SELECT e.id,e.code,e.name,e.item_id,o.technical_status,o.criticality,p.path||e.id,p.sort||('2'||e.code)
      FROM eq p JOIN public.eam_technical_objects o ON o.tenant_id=_tenant AND o.parent_equipment_id=p.id
      JOIN public.inventory_equipment e ON e.tenant_id=_tenant AND e.id=o.equipment_id
     WHERE NOT e.id=ANY(p.path) AND cardinality(p.path)<80
       -- Déjà lu sous son propre emplacement quand celui-ci fait partie de l'arborescence et diffère du parent.
       AND NOT EXISTS (SELECT 1 FROM loc l WHERE l.id=o.functional_location_id AND NOT l.id=ANY(p.path))
  ), lines AS (
    SELECT q.path,q.sort,b.item_id,b.quantity,b.note FROM eq q JOIN public.eam_equipment_bom b ON b.tenant_id=_tenant AND b.equipment_id=q.id
    UNION ALL
    SELECT l.path,l.sort,b.item_id,b.quantity,b.note FROM loc l JOIN public.eam_object_bom b ON b.tenant_id=_tenant AND b.functional_location_id=l.id
  ), part AS (
    SELECT x.item_id,x.quantity,x.quantity AS total,x.note,x.path||x.item_id AS path,x.sort||('1'||i.code) AS sort,ARRAY[x.item_id] AS chain
      FROM lines x JOIN public.items i ON i.tenant_id=_tenant AND i.id=x.item_id
    UNION ALL
    SELECT b.item_id,b.quantity,p.total*b.quantity,b.note,p.path||b.item_id,p.sort||('1'||i.code),p.chain||b.item_id
      FROM part p JOIN public.eam_object_bom b ON b.tenant_id=_tenant AND b.assembly_item_id=p.item_id
      JOIN public.items i ON i.tenant_id=_tenant AND i.id=b.item_id
     WHERE NOT b.item_id=ANY(p.chain) AND cardinality(p.chain)<20
  ), nodes AS (
    SELECT 'location' AS kind,l.id,l.code,l.name,CASE WHEN l.active THEN 'active' ELSE 'inactive' END AS status,NULL::text AS criticality,
        NULL::numeric AS quantity,NULL::numeric AS total,NULL::text AS unit,NULL::numeric AS on_hand,NULL::text AS note,false AS assembly,l.path,l.sort FROM loc l
    UNION ALL
    SELECT 'equipment',q.id,q.code,q.name,q.technical_status,q.criticality,NULL,NULL,NULL,NULL,NULL,false,q.path,q.sort FROM eq q
    UNION ALL
    SELECT 'item',i.id,i.code,i.name,NULL,NULL,p.quantity,p.total,i.unit,i.quantity_on_hand,p.note,
        EXISTS (SELECT 1 FROM public.eam_object_bom b WHERE b.tenant_id=_tenant AND b.assembly_item_id=i.id),p.path,p.sort
      FROM part p JOIN public.items i ON i.id=p.item_id
  ), counted AS (SELECT n.*,row_number() OVER (ORDER BY n.sort) AS rank,count(*) OVER () AS total_nodes FROM nodes n)
  SELECT jsonb_build_object('total',coalesce(max(total_nodes),0),'nodes',coalesce(jsonb_agg(jsonb_build_object(
      'key',array_to_string(path,'/'),'parent_key',nullif(array_to_string(path[1:cardinality(path)-1],'/'),''),'depth',cardinality(path)-1,
      'kind',kind,'id',id,'code',code,'name',name,'status',status,'criticality',criticality,'quantity',quantity,'total',total,'unit',unit,
      'on_hand',on_hand,'note',note,'assembly',assembly) ORDER BY rank) FILTER (WHERE rank<=2000),'[]')) FROM counted
$$;

CREATE FUNCTION qerp_module_internal.eam_object_bom_json(_tenant uuid,_location uuid,_assembly uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object(
    'lines',coalesce((SELECT jsonb_agg(jsonb_build_object('item_id',b.item_id,'item_code',i.code,'item_name',i.name,'unit',i.unit,'quantity',b.quantity,'note',b.note) ORDER BY i.code)
      FROM public.eam_object_bom b JOIN public.items i ON i.id=b.item_id
      WHERE b.tenant_id=_tenant AND coalesce(b.functional_location_id,b.assembly_item_id)=coalesce(_location,_assembly)),'[]'),
    'version',(SELECT count(*)::integer FROM public.eam_events e WHERE e.tenant_id=_tenant AND e.action='save_bom'
      AND e.object_type=CASE WHEN _location IS NULL THEN 'assembly' ELSE 'location' END AND e.object_id=coalesce(_location,_assembly)))
$$;

CREATE FUNCTION qerp_module_internal.eam_read_assembly(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _item uuid;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['item_id']);
  _item:=qerp_module_internal.eam_uuid(_data,'item_id',true);
  PERFORM 1 FROM public.items i WHERE i.tenant_id=_tenant AND i.id=_item;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN qerp_module_internal.eam_object_bom_json(_tenant,NULL,_item);
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_structure(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _eq uuid;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['equipment_id']);
  _eq:=qerp_module_internal.eam_uuid(_data,'equipment_id',true);
  PERFORM 1 FROM public.inventory_equipment e WHERE e.tenant_id=_tenant AND e.id=_eq;
  IF NOT FOUND THEN RAISE EXCEPTION 'Équipement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  RETURN qerp_module_internal.eam_structure(_tenant,NULL,_eq);
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_location(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _l public.eam_functional_locations%ROWTYPE; _tree jsonb; _places uuid[]; _equipment uuid[];
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  SELECT * INTO _l FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=qerp_module_internal.eam_uuid(_data,'id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Emplacement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  _tree:=qerp_module_internal.eam_structure(_tenant,_l.id,NULL);
  -- Emplacements et équipements du dessous : lus directement, l'arborescence affichée étant plafonnée.
  WITH RECURSIVE x AS (SELECT _l.id AS id,1 AS depth UNION SELECT l.id,x.depth+1 FROM public.eam_functional_locations l JOIN x ON l.parent_id=x.id
      WHERE l.tenant_id=_tenant AND x.depth<50)
    SELECT array_agg(DISTINCT id) INTO _places FROM x;
  WITH RECURSIVE x AS (SELECT o.equipment_id AS id,1 AS depth FROM public.eam_technical_objects o WHERE o.tenant_id=_tenant AND o.functional_location_id=ANY(_places)
      UNION SELECT o.equipment_id,x.depth+1 FROM public.eam_technical_objects o JOIN x ON o.parent_equipment_id=x.id WHERE o.tenant_id=_tenant AND x.depth<50)
    SELECT coalesce(array_agg(DISTINCT id),'{}') INTO _equipment FROM x;
  RETURN jsonb_build_object(
    'location',to_jsonb(_l)-'tenant_id',
    'path',(WITH RECURSIVE up AS (SELECT l.id,l.code,l.name,l.parent_id,0 AS n FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_l.parent_id
        UNION ALL SELECT l.id,l.code,l.name,l.parent_id,up.n+1 FROM public.eam_functional_locations l JOIN up ON l.id=up.parent_id WHERE l.tenant_id=_tenant AND up.n<50)
      SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code,'name',name) ORDER BY n DESC),'[]') FROM up),
    'structure',_tree,
    'bom',qerp_module_internal.eam_object_bom_json(_tenant,_l.id,NULL),
    'counts',jsonb_build_object('locations',cardinality(_places)-1,'equipment',cardinality(_equipment),
      'open_orders',(SELECT count(*) FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.status IN ('draft','released','in_progress')
        AND (w.functional_location_id=ANY(_places) OR w.equipment_id=ANY(_equipment))),
      'open_notifications',(SELECT count(*) FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.status IN ('new','qualified')
        AND (n.functional_location_id=ANY(_places) OR n.equipment_id=ANY(_equipment)))),
    'orders',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC),'[]') FROM (
      SELECT w.id,w.number,w.title,w.status,w.priority,w.order_type,w.planned_start,w.created_at,e.code AS equipment_code
        FROM public.eam_work_orders w LEFT JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
       WHERE w.tenant_id=_tenant AND (w.functional_location_id=ANY(_places) OR w.equipment_id=ANY(_equipment)) ORDER BY w.created_at DESC LIMIT 50) x),
    'notifications',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.reported_at DESC),'[]') FROM (
      SELECT n.id,n.number,n.title,n.status,n.priority,n.reported_at,e.code AS equipment_code
        FROM public.eam_notifications n LEFT JOIN public.inventory_equipment e ON e.tenant_id=n.tenant_id AND e.id=n.equipment_id
       WHERE n.tenant_id=_tenant AND (n.functional_location_id=ANY(_places) OR n.equipment_id=ANY(_equipment)) ORDER BY n.reported_at DESC LIMIT 50) x),
    'plans',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'code',p.code,'name',p.name,'status',p.status,'equipment_code',e.code) ORDER BY p.code),'[]')
        FROM public.eam_maintenance_plans p JOIN public.inventory_equipment e ON e.tenant_id=p.tenant_id AND e.id=p.equipment_id
       WHERE p.tenant_id=_tenant AND p.equipment_id=ANY(_equipment)),
    'events',(SELECT coalesce(jsonb_agg(to_jsonb(v)-'tenant_id' ORDER BY v.seq DESC),'[]') FROM public.eam_events v
      WHERE v.tenant_id=_tenant AND v.object_type='location' AND v.object_id=_l.id));
END $$;

CREATE FUNCTION qerp_module_internal.eam_save_object_bom(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _loc uuid; _asm uuid; _line jsonb; _item public.items%ROWTYPE; _qty numeric;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.engineering');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['functional_location_id','assembly_item_id','expected_version','lines']);
  _loc:=qerp_module_internal.eam_uuid(_data,'functional_location_id');
  _asm:=qerp_module_internal.eam_uuid(_data,'assembly_item_id');
  IF num_nonnulls(_loc,_asm)<>1 THEN RAISE EXCEPTION 'Indiquez un emplacement ou un ensemble (un seul)' USING ERRCODE='22023'; END IF;
  IF _loc IS NOT NULL THEN
    PERFORM 1 FROM public.eam_functional_locations l WHERE l.tenant_id=_tenant AND l.id=_loc FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Emplacement introuvable dans la société active' USING ERRCODE='42501'; END IF;
  ELSE
    -- Un seul enregistrement d'ensemble à la fois dans la société : le contrôle de boucle lit toutes les lignes.
    PERFORM pg_advisory_xact_lock(hashtextextended('eam_object_bom:'||_tenant,0));
    PERFORM 1 FROM public.items i WHERE i.tenant_id=_tenant AND i.id=_asm;
    IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
  END IF;
  PERFORM qerp_module_internal.eam_version(_data,(qerp_module_internal.eam_object_bom_json(_tenant,_loc,_asm)->>'version')::integer);
  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(_data->'lines')>500 THEN
    RAISE EXCEPTION 'Liste de pièces attendue (500 au plus)' USING ERRCODE='22023';
  END IF;
  DELETE FROM public.eam_object_bom b WHERE b.tenant_id=_tenant AND coalesce(b.functional_location_id,b.assembly_item_id)=coalesce(_loc,_asm);
  FOR _line IN SELECT x FROM jsonb_array_elements(_data->'lines') x LOOP
    PERFORM qerp_module_internal.eam_only(_line,ARRAY['item_id','quantity','note']);
    SELECT * INTO _item FROM public.items i WHERE i.tenant_id=_tenant AND i.id=qerp_module_internal.eam_uuid(_line,'item_id',true);
    IF NOT FOUND THEN RAISE EXCEPTION 'Article introuvable dans la société active' USING ERRCODE='42501'; END IF;
    _qty:=qerp_module_internal.eam_number(_line,'quantity',true);
    IF _qty<=0 THEN RAISE EXCEPTION 'Quantité positive requise' USING ERRCODE='QG050'; END IF;
    IF _item.id=_asm THEN RAISE EXCEPTION 'L''article % ne peut pas se contenir lui-même',_item.code USING ERRCODE='QG050'; END IF;
    BEGIN
      INSERT INTO public.eam_object_bom(tenant_id,functional_location_id,assembly_item_id,item_id,quantity,note)
      VALUES (_tenant,_loc,_asm,_item.id,_qty,qerp_module_internal.eam_text(_line,'note',500));
    EXCEPTION WHEN unique_violation THEN RAISE EXCEPTION 'Article % cité deux fois',_item.code USING ERRCODE='QG050'; END;
  END LOOP;
  IF _asm IS NOT NULL AND EXISTS (
    WITH RECURSIVE down AS (SELECT b.item_id FROM public.eam_object_bom b WHERE b.tenant_id=_tenant AND b.assembly_item_id=_asm
      UNION SELECT b.item_id FROM public.eam_object_bom b JOIN down d ON b.assembly_item_id=d.item_id WHERE b.tenant_id=_tenant)
    SELECT 1 FROM down WHERE item_id=_asm) THEN
    RAISE EXCEPTION 'Boucle refusée : un composant contient déjà cet ensemble' USING ERRCODE='QG050';
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,CASE WHEN _loc IS NULL THEN 'assembly' ELSE 'location' END,coalesce(_loc,_asm),'save_bom',
    jsonb_build_object('lines',jsonb_array_length(_data->'lines')));
  RETURN qerp_module_internal.eam_object_bom_json(_tenant,_loc,_asm);
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('read_location','eam_read_location',true),('read_structure','eam_read_structure',true),
  ('read_assembly','eam_read_assembly',true),('save_object_bom','eam_save_object_bom',false);

SELECT public.install_tenant_isolation_triggers();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
