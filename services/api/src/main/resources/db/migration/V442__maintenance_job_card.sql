-- V442 : Maintenance après MVP, lot E5 : job card (fiche d'intervention terrain).
--
-- Décisions du propriétaire (22/12/2026) : nombre de personnes facultatif par opération (comme le « nombre » d'une
-- opération SAP : travail = nombre × durée), case des heures réelles laissée vide sur la fiche.
-- Ajouts seulement : deux colonnes facultatives, une fonction d'aide, une lecture enregistrée dans eam_handlers.
-- Le répartiteur public.maintenance n'est pas modifié.

ALTER TABLE public.eam_work_order_operations ADD COLUMN crew_size smallint CHECK (crew_size BETWEEN 1 AND 99);
ALTER TABLE public.eam_task_list_operations ADD COLUMN crew_size smallint CHECK (crew_size BETWEEN 1 AND 99);
COMMENT ON COLUMN public.eam_work_order_operations.crew_size IS 'Nombre de personnes prévu (facultatif, vide = non précisé) ; heures par personne = planned_hours / crew_size.';
COMMENT ON COLUMN public.eam_task_list_operations.crew_size IS 'Nombre de personnes prévu, recopié sur l''ordre avec la gamme.';

CREATE FUNCTION qerp_module_internal.eam_crew(_data jsonb) RETURNS smallint
 LANGUAGE plpgsql IMMUTABLE SET search_path TO 'pg_catalog','public' AS $$
DECLARE _n numeric;
BEGIN
  IF _data->'crew_size' IS NULL OR jsonb_typeof(_data->'crew_size')='null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(_data->'crew_size')<>'number' THEN
    RAISE EXCEPTION 'Nombre de personnes : un entier de 1 à 99' USING ERRCODE='22023';
  END IF;
  _n:=(_data->>'crew_size')::numeric;
  IF _n<>trunc(_n) OR _n<1 OR _n>99 THEN
    RAISE EXCEPTION 'Nombre de personnes : un entier de 1 à 99' USING ERRCODE='22023';
  END IF;
  RETURN _n::smallint;
END $$;

-- Corps actuels repris tels quels ; seules les lignes « crew_size » changent.
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_order(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
      PERFORM qerp_module_internal.eam_only(_line,ARRAY['id','description','planned_hours','crew_size','instructions','work_center_id']);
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
          instructions=qerp_module_internal.eam_text(_line,'instructions',4000),work_center_id=_wc,
          crew_size=CASE WHEN _line ? 'crew_size' THEN qerp_module_internal.eam_crew(_line) ELSE crew_size END
         WHERE tenant_id=_tenant AND work_order_id=_w.id AND id=_op_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Opération étrangère à l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
      ELSE
        INSERT INTO public.eam_work_order_operations(tenant_id,work_order_id,seq,description,planned_hours,instructions,work_center_id,crew_size)
        VALUES (_tenant,_w.id,_seq,qerp_module_internal.eam_text(_line,'description',500,true),
                coalesce(qerp_module_internal.eam_number(_line,'planned_hours'),0),qerp_module_internal.eam_text(_line,'instructions',4000),_wc,qerp_module_internal.eam_crew(_line))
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
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_write_task_list_lines(_tenant uuid, _id uuid, _data jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
      PERFORM qerp_module_internal.eam_only(_op,ARRAY['description','instructions','planned_hours','crew_size','work_center_id','checks']);
      _wc:=qerp_module_internal.eam_uuid(_op,'work_center_id');
      IF _wc IS NOT NULL THEN
        PERFORM 1 FROM public.eam_work_centers w WHERE w.tenant_id=_tenant AND w.id=_wc AND w.active;
        IF NOT FOUND THEN RAISE EXCEPTION 'Poste de travail inconnu ou inactif' USING ERRCODE='QG050'; END IF;
      END IF;
      _seq:=_seq+1;
      INSERT INTO public.eam_task_list_operations(tenant_id,task_list_id,seq,description,instructions,planned_hours,work_center_id,crew_size)
      VALUES (_tenant,_id,_seq,qerp_module_internal.eam_text(_op,'description',500,true),qerp_module_internal.eam_text(_op,'instructions',4000),
        coalesce(qerp_module_internal.eam_number(_op,'planned_hours'),0),_wc,qerp_module_internal.eam_crew(_op)) RETURNING id INTO _op_id;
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
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_copy_task_list(_tenant uuid, _order uuid, _task_list uuid, _warehouse uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _seq integer; _op record; _new_op uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM public.eam_task_list_materials m WHERE m.tenant_id=_tenant AND m.task_list_id=_task_list) THEN
    PERFORM 1 FROM public.warehouses h WHERE h.tenant_id=_tenant AND h.id=_warehouse AND h.status='active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Dépôt de sortie des pièces requis (actif, dans la société)' USING ERRCODE='QG050'; END IF;
  END IF;
  SELECT coalesce(max(o.seq),0) INTO _seq FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_order;
  FOR _op IN SELECT * FROM public.eam_task_list_operations o WHERE o.tenant_id=_tenant AND o.task_list_id=_task_list ORDER BY o.seq LOOP
    _seq:=_seq+1;
    IF _seq>999 THEN RAISE EXCEPTION 'Trop d''opérations sur l''ordre' USING ERRCODE='QG050'; END IF;
    INSERT INTO public.eam_work_order_operations(tenant_id,work_order_id,seq,description,planned_hours,instructions,work_center_id,task_list_operation_id,crew_size)
    VALUES (_tenant,_order,_seq,_op.description,_op.planned_hours,_op.instructions,_op.work_center_id,_op.id,_op.crew_size) RETURNING id INTO _new_op;
    INSERT INTO public.eam_work_order_checks(tenant_id,operation_id,seq,label,kind,unit,min_value,max_value)
    SELECT _tenant,_new_op,k.seq,k.label,k.kind,k.unit,k.min_value,k.max_value FROM public.eam_task_list_checks k
     WHERE k.tenant_id=_tenant AND k.operation_id=_op.id;
  END LOOP;
  INSERT INTO public.eam_work_order_materials(tenant_id,work_order_id,item_id,warehouse_id,planned_quantity)
  SELECT _tenant,_order,m.item_id,_warehouse,m.quantity FROM public.eam_task_list_materials m WHERE m.tenant_id=_tenant AND m.task_list_id=_task_list
  ON CONFLICT (tenant_id,work_order_id,item_id,warehouse_id) DO UPDATE
    SET planned_quantity=eam_work_order_materials.planned_quantity+EXCLUDED.planned_quantity;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_add_order_lines(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _seq integer; _item public.items%ROWTYPE; _wh uuid; _qty numeric;
  _wc uuid; _reason text; _ops jsonb:=coalesce(_data->'operations','[]'); _mats jsonb:=coalesce(_data->'materials','[]');
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','reason','operations','materials']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['released','in_progress']);
  _reason:=qerp_module_internal.eam_text(_data,'reason',1000);
  IF _reason IS NULL THEN
    RAISE EXCEPTION 'Ordre % : motif de l''ajout requis (pièce ou opération découverte pendant l''intervention)',_w.number
      USING ERRCODE='QG050';
  END IF;
  IF jsonb_typeof(_ops)<>'array' OR jsonb_typeof(_mats)<>'array' THEN
    RAISE EXCEPTION 'Opérations et pièces attendues sous forme de listes' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(_ops)+jsonb_array_length(_mats)=0 THEN
    RAISE EXCEPTION 'Au moins une opération ou une pièce à ajouter' USING ERRCODE='QG050';
  END IF;
  IF jsonb_array_length(_ops)>100 OR jsonb_array_length(_mats)>100 THEN
    RAISE EXCEPTION 'Cent opérations et cent pièces au plus par ajout' USING ERRCODE='22023';
  END IF;
  SELECT coalesce(max(o.seq),0) INTO _seq FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id;
  FOR _line IN SELECT x FROM jsonb_array_elements(_ops) x LOOP
    IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Opération invalide' USING ERRCODE='22023'; END IF;
    PERFORM qerp_module_internal.eam_only(_line,ARRAY['description','planned_hours','crew_size','instructions','work_center_id']);
    _seq:=_seq+1;
    IF _seq>999 THEN RAISE EXCEPTION 'Trop d''opérations sur l''ordre %',_w.number USING ERRCODE='QG050'; END IF;
    _wc:=qerp_module_internal.eam_uuid(_line,'work_center_id');
    IF _wc IS NOT NULL THEN
      PERFORM 1 FROM public.eam_work_centers c WHERE c.tenant_id=_tenant AND c.id=_wc AND c.active;
      IF NOT FOUND THEN RAISE EXCEPTION 'Poste de travail inconnu ou inactif' USING ERRCODE='QG050'; END IF;
    END IF;
    INSERT INTO public.eam_work_order_operations(tenant_id,work_order_id,seq,description,planned_hours,instructions,work_center_id,
      added_after_release,crew_size)
    VALUES (_tenant,_w.id,_seq,qerp_module_internal.eam_text(_line,'description',500,true),
      coalesce(qerp_module_internal.eam_number(_line,'planned_hours'),0),qerp_module_internal.eam_text(_line,'instructions',4000),_wc,true,qerp_module_internal.eam_crew(_line));
  END LOOP;
  FOR _line IN SELECT x FROM jsonb_array_elements(_mats) x LOOP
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
    IF _qty<=0 OR round(_qty,2)<>_qty THEN
      RAISE EXCEPTION 'Quantité positive à deux décimales au plus requise (article %)',_item.code USING ERRCODE='QG050';
    END IF;
    INSERT INTO public.eam_work_order_materials(tenant_id,work_order_id,item_id,warehouse_id,planned_quantity,added_quantity)
    VALUES (_tenant,_w.id,_item.id,_wh,_qty,_qty)
    ON CONFLICT (tenant_id,work_order_id,item_id,warehouse_id) DO UPDATE
      SET planned_quantity=eam_work_order_materials.planned_quantity+EXCLUDED.planned_quantity,
          added_quantity=eam_work_order_materials.added_quantity+EXCLUDED.added_quantity;
  END LOOP;
  UPDATE public.eam_work_orders SET version=version+1,updated_at=now() WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'add_lines',
    jsonb_build_object('reason',_reason,'operations',_ops,'materials',_mats));
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.eam_new_task_list_revision(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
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
    INSERT INTO public.eam_task_list_operations(tenant_id,task_list_id,seq,description,instructions,planned_hours,work_center_id,crew_size)
    VALUES (_tenant,_new,_op.seq,_op.description,_op.instructions,_op.planned_hours,_op.work_center_id,_op.crew_size) RETURNING id INTO _new_op;
    INSERT INTO public.eam_task_list_checks(tenant_id,operation_id,seq,label,kind,unit,min_value,max_value)
    SELECT _tenant,_new_op,k.seq,k.label,k.kind,k.unit,k.min_value,k.max_value FROM public.eam_task_list_checks k
     WHERE k.tenant_id=_tenant AND k.operation_id=_op.id;
  END LOOP;
  INSERT INTO public.eam_task_list_materials(tenant_id,task_list_id,item_id,quantity)
  SELECT _tenant,_new,m.item_id,m.quantity FROM public.eam_task_list_materials m WHERE m.tenant_id=_tenant AND m.task_list_id=_src.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'task_list',_new,'new_revision',jsonb_build_object('code',_src.code,'from',_src.revision));
  RETURN jsonb_build_object('task_list',qerp_module_internal.eam_task_list_json(_tenant,_new));
END $function$;

-- Données de la job card absentes du détail de l'ordre : emplacement (chemin), plan et appel, panne de l'avis,
-- compteurs de l'équipement avec leur dernier relevé non annulé, noms des personnes affectées. Aucun coût.
CREATE FUNCTION qerp_module_internal.eam_read_job_card(_tenant uuid,_data jsonb) RETURNS jsonb
 LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog','public' AS $$
DECLARE _w public.eam_work_orders%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=qerp_module_internal.eam_uuid(_data,'id',true);
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre de travail introuvable' USING ERRCODE='QG050'; END IF;
  RETURN jsonb_build_object(
    'order_id',_w.id,
    'location',(WITH RECURSIVE up AS (
        SELECT l.id,l.code,l.name,l.parent_id,0 AS depth FROM public.eam_functional_locations l
         WHERE l.tenant_id=_tenant AND l.id=_w.functional_location_id
        UNION ALL
        SELECT p.id,p.code,p.name,p.parent_id,up.depth+1 FROM public.eam_functional_locations p
          JOIN up ON p.id=up.parent_id WHERE p.tenant_id=_tenant AND up.depth<20)
      SELECT jsonb_build_object('code',(SELECT code FROM up WHERE depth=0),'name',(SELECT name FROM up WHERE depth=0),
        'path',string_agg(up.name,' / ' ORDER BY up.depth DESC)) FROM up HAVING count(*)>0),
    'plan',(SELECT jsonb_build_object('code',p.code,'name',p.name,
        'due_date',(SELECT c.due_date FROM public.eam_plan_calls c WHERE c.tenant_id=_tenant AND c.work_order_id=_w.id ORDER BY c.due_date DESC LIMIT 1))
      FROM public.eam_maintenance_plans p WHERE p.tenant_id=_tenant AND p.id=_w.plan_id),
    'breakdown',(SELECT jsonb_build_object('start',n.breakdown_start,'end',n.breakdown_end)
      FROM public.eam_notifications n WHERE n.tenant_id=_tenant AND n.id=_w.notification_id AND n.breakdown),
    'counters',coalesce((SELECT jsonb_agg(jsonb_build_object('code',m.code,'label',m.label,'kind',m.kind,'unit',m.unit,
        'last_value',r.value,'last_reading_at',r.reading_at) ORDER BY m.code)
      FROM public.eam_measuring_points m
      LEFT JOIN LATERAL (SELECT x.value,x.reading_at FROM public.eam_measurements x
        WHERE x.tenant_id=_tenant AND x.point_id=m.id AND x.cancelled_at IS NULL ORDER BY x.reading_at DESC,x.created_at DESC LIMIT 1) r ON true
      WHERE m.tenant_id=_tenant AND m.equipment_id=_w.equipment_id AND m.active),'[]'),
    'assignees',coalesce((SELECT jsonb_object_agg(o.id,qerp_module_internal.eam_person_name(o.assigned_to))
      FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id AND o.assigned_to IS NOT NULL),'{}'));
END $$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES ('read_job_card','eam_read_job_card',true);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
