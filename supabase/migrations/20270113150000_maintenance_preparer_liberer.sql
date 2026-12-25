-- V467 — Maintenance, gestion des travaux, lot WM-2 : préparer et libérer.
--
-- Référence : audit du 25/12/2026 (écarts O2, O3, O4). Modèle SAP : l'ordre se libère après des contrôles
-- (dates, poste, capacité, matières) dont chaque société choisit la rigueur.
--
--   1. Contrôles avant libération, par société : sans ligne, le contrôle n'existe pas ; « avertir » laisse passer
--      et garde la trace ; « bloquer » refuse la libération. Rien n'est imposé.
--   2. Préparation : fin prévue de l'ordre ; jour prévu et personne de chaque opération.
--   3. Lecture des constats d'un ordre avant de le libérer.

CREATE TABLE public.eam_release_checks (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  check_code text NOT NULL CHECK (check_code IN ('dates','work_center','scheduled_day','assignee','parts')),
  mode text NOT NULL CHECK (mode IN ('warn','block')),
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id,check_code)
);

DO $$
DECLARE t text:='eam_release_checks';
BEGIN
  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
  EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
  EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()))',t);
  EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))',t);
  EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))',t);
  EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Maintenance''))) WITH CHECK ((SELECT public.company_module_active(''Maintenance'')))',t);
  EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Maintenance'')))',t);
  EXECUTE format('CREATE POLICY eam_access_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.can_access_alert_module(''Maintenance'')))',t);
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Constats d'un ordre au regard des contrôles de la société.
-- ───────────────────────────────────────────────────────────────────────────────
-- Un constat = un contrôle actif que l'ordre ne satisfait pas : son code, sa rigueur et une phrase lisible.
CREATE FUNCTION qerp_module_internal.eam_release_findings(_tenant uuid,_order uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _w public.eam_work_orders%ROWTYPE; _c record; _out jsonb:='[]'; _msg text; _list text;
BEGIN
  SELECT * INTO _w FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_order;
  IF NOT FOUND THEN RETURN _out; END IF;
  FOR _c IN SELECT c.check_code,c.mode FROM public.eam_release_checks c WHERE c.tenant_id=_tenant
            ORDER BY array_position(ARRAY['dates','work_center','scheduled_day','assignee','parts'],c.check_code) LOOP
    _msg:=NULL;
    IF _c.check_code='dates' THEN
      IF _w.planned_start IS NULL OR _w.planned_end IS NULL THEN _msg:='Début et fin prévus à saisir'; END IF;
    ELSIF _c.check_code='work_center' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND o.work_center_id IS NULL;
      IF _list IS NOT NULL THEN _msg:='Poste de travail manquant (opération '||_list||')'; END IF;
    ELSIF _c.check_code='scheduled_day' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND o.scheduled_on IS NULL;
      IF _list IS NOT NULL THEN _msg:='Jour prévu manquant (opération '||_list||')';
      ELSE
        SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
         WHERE o.tenant_id=_tenant AND o.work_order_id=_order
           AND ((_w.planned_start IS NOT NULL AND o.scheduled_on<_w.planned_start) OR (_w.planned_end IS NOT NULL AND o.scheduled_on>_w.planned_end));
        IF _list IS NOT NULL THEN _msg:='Jour prévu hors des dates de l''ordre (opération '||_list||')'; END IF;
      END IF;
    ELSIF _c.check_code='assignee' THEN
      SELECT string_agg(o.seq::text,', ' ORDER BY o.seq) INTO _list FROM public.eam_work_order_operations o
       WHERE o.tenant_id=_tenant AND o.work_order_id=_order AND o.assigned_to IS NULL;
      IF _list IS NOT NULL THEN _msg:='Personne non affectée (opération '||_list||')'; END IF;
    ELSIF _c.check_code='parts' THEN
      SELECT string_agg(a->>'item_code',', ' ORDER BY a->>'item_code') INTO _list
        FROM jsonb_array_elements(qerp_module_internal.eam_availability(_tenant,_order)) a WHERE (a->>'shortage')::numeric>0;
      IF _list IS NOT NULL THEN _msg:='Pièces non disponibles ('||_list||')'; END IF;
    END IF;
    IF _msg IS NOT NULL THEN
      _out:=_out||jsonb_build_object('check',_c.check_code,'mode',_c.mode,'message',_msg);
    END IF;
  END LOOP;
  RETURN _out;
END $$;

-- Contrôles de la société, et constats d'un ordre quand son identifiant est donné.
CREATE FUNCTION qerp_module_internal.eam_read_release_checks(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _id uuid;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id']);
  _id:=qerp_module_internal.eam_uuid(_data,'id');
  IF _id IS NOT NULL THEN
    PERFORM 1 FROM public.eam_work_orders w WHERE w.tenant_id=_tenant AND w.id=_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Ordre introuvable dans la société active' USING ERRCODE='42501'; END IF;
  END IF;
  RETURN jsonb_build_object(
    'checks',coalesce((SELECT jsonb_agg(jsonb_build_object('check',c.check_code,'mode',c.mode,'version',c.version) ORDER BY c.check_code)
                         FROM public.eam_release_checks c WHERE c.tenant_id=_tenant),'[]'),
    'findings',CASE WHEN _id IS NULL THEN '[]'::jsonb ELSE qerp_module_internal.eam_release_findings(_tenant,_id) END);
END $$;

-- Rigueur d'un contrôle : « warn », « block », ou vide pour ne plus contrôler.
CREATE FUNCTION qerp_module_internal.eam_save_release_check(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _code text; _mode text; _row public.eam_release_checks%ROWTYPE;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.settings');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['check','mode','expected_version']);
  _code:=qerp_module_internal.eam_choice(_data,'check',ARRAY['dates','work_center','scheduled_day','assignee','parts'],NULL);
  _mode:=CASE WHEN _data->>'mode' IS NULL OR _data->>'mode'='' THEN NULL
              ELSE qerp_module_internal.eam_choice(_data,'mode',ARRAY['warn','block'],NULL) END;
  PERFORM pg_advisory_xact_lock(hashtext('eam_release_checks:'||_tenant::text));
  SELECT * INTO _row FROM public.eam_release_checks c WHERE c.tenant_id=_tenant AND c.check_code=_code FOR UPDATE;
  PERFORM qerp_module_internal.eam_version(_data,coalesce(_row.version,0));
  IF _mode IS NULL THEN
    DELETE FROM public.eam_release_checks WHERE tenant_id=_tenant AND check_code=_code;
  ELSIF _row.tenant_id IS NULL THEN
    INSERT INTO public.eam_release_checks(tenant_id,check_code,mode) VALUES (_tenant,_code,_mode);
  ELSE
    UPDATE public.eam_release_checks SET mode=_mode,version=version+1,updated_at=now() WHERE tenant_id=_tenant AND check_code=_code;
  END IF;
  PERFORM qerp_module_internal.eam_log(_tenant,'settings',_tenant,'save_release_check',jsonb_build_object('check',_code,'mode',_mode));
  RETURN qerp_module_internal.eam_read_release_checks(_tenant,'{}'::jsonb);
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Préparation : fin prévue, jour et personne de l'opération.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_save_order(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _line jsonb; _seq integer:=0; _item public.items%ROWTYPE; _wh uuid; _qty numeric;
  _keep uuid[]:='{}'; _op_id uuid; _wc uuid; _user uuid; _avail jsonb; _start date; _end date;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.plan');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','title','description','priority','planned_start','planned_end',
    'operations','materials']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft']);
  IF jsonb_typeof(coalesce(_data->'operations','[]'))<>'array' OR jsonb_typeof(coalesce(_data->'materials','[]'))<>'array' THEN
    RAISE EXCEPTION 'Opérations et pièces attendues sous forme de listes' USING ERRCODE='22023';
  END IF;
  IF jsonb_array_length(coalesce(_data->'operations','[]'))>100 OR jsonb_array_length(coalesce(_data->'materials','[]'))>100 THEN
    RAISE EXCEPTION 'Cent opérations et cent pièces au plus par ordre' USING ERRCODE='22023';
  END IF;
  _start:=CASE WHEN _data ? 'planned_start' THEN qerp_module_internal.eam_date(_data,'planned_start',NULL) ELSE _w.planned_start END;
  _end:=CASE WHEN _data ? 'planned_end' THEN qerp_module_internal.eam_date(_data,'planned_end',NULL) ELSE _w.planned_end END;
  IF _start IS NOT NULL AND _end IS NOT NULL AND _end<_start THEN
    RAISE EXCEPTION 'Ordre % : la fin prévue précède le début prévu',_w.number USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_work_orders SET
    title=coalesce(qerp_module_internal.eam_text(_data,'title',200),_w.title),
    description=CASE WHEN _data ? 'description' THEN qerp_module_internal.eam_text(_data,'description',4000) ELSE _w.description END,
    priority=qerp_module_internal.eam_choice(_data,'priority',ARRAY['low','medium','high','urgent'],_w.priority),
    planned_start=_start,planned_end=_end,
    version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  IF _data ? 'operations' THEN
    -- Numérotation temporaire pour éviter les collisions de séquence pendant la réécriture.
    UPDATE public.eam_work_order_operations SET seq=seq+500 WHERE tenant_id=_tenant AND work_order_id=_w.id AND seq<=499;
    FOR _line IN SELECT x FROM jsonb_array_elements(_data->'operations') x LOOP
      IF jsonb_typeof(_line)<>'object' THEN RAISE EXCEPTION 'Opération invalide' USING ERRCODE='22023'; END IF;
      PERFORM qerp_module_internal.eam_only(_line,ARRAY['id','description','planned_hours','crew_size','instructions','work_center_id','scheduled_on','assigned_to']);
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
      -- WM-2 : le jour et la personne de l'opération se préparent avec elle. Clé absente = valeur gardée.
      IF _line ? 'scheduled_on' THEN
        UPDATE public.eam_work_order_operations SET scheduled_on=qerp_module_internal.eam_date(_line,'scheduled_on',NULL)
         WHERE tenant_id=_tenant AND id=_op_id;
      END IF;
      IF _line ? 'assigned_to' THEN
        _user:=qerp_module_internal.eam_uuid(_line,'assigned_to');
        IF _user IS NOT NULL AND NOT qerp_module_internal.eam_member_with(_tenant,_user,ARRAY['maintenance.execute']) THEN
          RAISE EXCEPTION 'Technicien inconnu dans la société ou sans le droit d''exécuter la maintenance' USING ERRCODE='QG050';
        END IF;
        -- Même règle que l'affectation (E6) : indisponible au jour prévu, la société avertit ou bloque.
        _avail:=qerp_module_internal.eam_user_day(_tenant,_user,coalesce(
          (SELECT o.scheduled_on FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.id=_op_id),_start));
        IF _user IS NOT NULL AND _avail->>'state' IN ('absent','rest','holiday')
           AND (qerp_module_internal.eam_settings_of(_tenant)->>'block_unavailable_assignment')::boolean
           AND _user IS DISTINCT FROM (SELECT o.assigned_to FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.id=_op_id) THEN
          RAISE EXCEPTION 'Technicien indisponible le % (%)',to_char((_avail->>'day')::date,'DD/MM/YYYY'),
            CASE _avail->>'state' WHEN 'absent' THEN 'absent' WHEN 'rest' THEN 'repos' ELSE 'jour férié' END USING ERRCODE='QG050';
        END IF;
        UPDATE public.eam_work_order_operations SET
          assigned_at=CASE WHEN _user IS NULL THEN NULL WHEN assigned_to IS DISTINCT FROM _user THEN now() ELSE assigned_at END,
          assigned_by=CASE WHEN _user IS NULL THEN NULL WHEN assigned_to IS DISTINCT FROM _user THEN auth.uid() ELSE assigned_by END,
          assigned_to=_user
         WHERE tenant_id=_tenant AND id=_op_id;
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

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Libération : les contrôles en « bloquer » la refusent.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION qerp_module_internal.eam_release_order(_tenant uuid, _data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _w public.eam_work_orders%ROWTYPE; _g public.eam_warranties%ROWTYPE; _reason text; _findings jsonb; _blocked text;
BEGIN
  PERFORM qerp_module_internal.eam_require('maintenance.release');
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['id','expected_version','warranty_reason']);
  _w:=qerp_module_internal.eam_lock_order(_tenant,_data,ARRAY['draft']);
  IF (qerp_module_internal.eam_settings_of(_tenant)->>'release_second_person')::boolean AND _w.plan_id IS NULL
     AND _w.created_by=auth.uid() THEN
    RAISE EXCEPTION 'Séparation des tâches : l''auteur de l''ordre % ne peut pas le libérer',_w.number USING ERRCODE='QG050';
  END IF;
  PERFORM 1 FROM public.eam_work_order_operations o WHERE o.tenant_id=_tenant AND o.work_order_id=_w.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ordre % sans opération : préparez au moins une opération',_w.number USING ERRCODE='QG050'; END IF;
  -- WM-2 : contrôles choisis par la société. « Bloquer » refuse ; « avertir » laisse passer et reste dans l'historique.
  _findings:=qerp_module_internal.eam_release_findings(_tenant,_w.id);
  SELECT string_agg(f->>'message',' ; ') INTO _blocked FROM jsonb_array_elements(_findings) f WHERE f->>'mode'='block';
  IF _blocked IS NOT NULL THEN
    RAISE EXCEPTION 'Ordre % : libération bloquée. %',_w.number,_blocked USING ERRCODE='QG050';
  END IF;
  _reason:=qerp_module_internal.eam_text(_data,'warranty_reason',500);
  IF _w.equipment_id IS NOT NULL THEN
    SELECT * INTO _g FROM qerp_module_internal.eam_active_warranties(_tenant,_w.equipment_id,current_date) LIMIT 1;
  END IF;
  IF _g.id IS NULL THEN
    -- Sans garantie en cours, aucun motif n'est gardé : il n'aurait pas de sens sur l'ordre.
    _reason:=NULL;
  ELSIF _reason IS NULL AND qerp_module_internal.eam_settings_of(_tenant)->>'warranty_check'='reason' THEN
    RAISE EXCEPTION 'Équipement sous garantie (%, jusqu''au %) : saisissez le motif de l''intervention pour libérer l''ordre %',
      qerp_module_internal.eam_warranty_guarantor(_g),to_char(_g.ends_on,'DD/MM/YYYY'),_w.number USING ERRCODE='QG050';
  END IF;
  UPDATE public.eam_work_orders SET status='released',released_by=auth.uid(),released_at=now(),warranty_reason=_reason,
    version=version+1,updated_at=now()
   WHERE tenant_id=_tenant AND id=_w.id;
  PERFORM qerp_module_internal.eam_log(_tenant,'work_order',_w.id,'release',
    CASE WHEN _g.id IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('warranty_id',_g.id,'warranty_reason',_reason) END
    ||CASE WHEN jsonb_array_length(_findings)=0 THEN '{}'::jsonb
        ELSE jsonb_build_object('warnings',(SELECT jsonb_agg(f->>'check') FROM jsonb_array_elements(_findings) f)) END);
  RETURN jsonb_build_object('order',qerp_module_internal.eam_order_detail(_tenant,_w.id));
END $function$;

INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
  ('read_release_checks','eam_read_release_checks',true),
  ('save_release_check','eam_save_release_check',false);

SELECT public.install_tenant_isolation_triggers();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
