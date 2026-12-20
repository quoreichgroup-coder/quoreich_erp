-- V403 : Maintenance, audit approfondi du 20/12/2026, tranche D (listes).
-- M-12 : les listes d'avis et d'ordres renvoyaient tout l'historique de la société, avec des sous-requêtes par ligne.
--        read_orders et read_notifications acceptent maintenant des filtres (statut, recherche, période) et une borne
--        (limit, 500 par défaut, 2 000 au plus) ; la réponse donne aussi le total filtré (total) pour que l'écran dise
--        quand la liste est tronquée. Les montants d'un ordre sont agrégés une fois par table, pas par ligne.
--        Sans paramètre, la réponse garde sa forme (orders / notifications) : l'écran existant continue de fonctionner.

CREATE FUNCTION qerp_module_internal.eam_list_statuses(_data jsonb,_allowed text[]) RETURNS text[]
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog,public AS $$
DECLARE _s text[];
BEGIN
  IF NOT _data ? 'status' OR jsonb_typeof(_data->'status')='null' THEN RETURN NULL; END IF;
  IF jsonb_typeof(_data->'status')='string' THEN _s:=ARRAY[_data->>'status'];
  ELSIF jsonb_typeof(_data->'status')='array' THEN SELECT array_agg(x) INTO _s FROM jsonb_array_elements_text(_data->'status') x;
  ELSE RAISE EXCEPTION 'status : texte ou liste attendu' USING ERRCODE='22023';
  END IF;
  IF _s IS NULL OR NOT _s<@_allowed THEN RAISE EXCEPTION 'status : valeur inconnue' USING ERRCODE='22023'; END IF;
  RETURN _s;
END $$;

CREATE FUNCTION qerp_module_internal.eam_list_limit(_data jsonb) RETURNS integer
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _n numeric:=qerp_module_internal.eam_number(_data,'limit');
BEGIN
  IF _n IS NULL THEN RETURN 500; END IF;
  IF _n<1 OR _n>2000 OR _n<>trunc(_n) THEN RAISE EXCEPTION 'limit : entier de 1 à 2 000' USING ERRCODE='22023'; END IF;
  RETURN _n::integer;
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_orders(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _status text[]; _search text; _from date; _to date; _limit integer; _total integer; _rows jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['status','search','from','to','limit']);
  _status:=qerp_module_internal.eam_list_statuses(_data,ARRAY['draft','released','in_progress','technically_closed','cancelled']);
  _search:=nullif(btrim(qerp_module_internal.eam_text(_data,'search',100)),'');
  _from:=qerp_module_internal.eam_date(_data,'from',NULL); _to:=qerp_module_internal.eam_date(_data,'to',NULL);
  _limit:=qerp_module_internal.eam_list_limit(_data);
  WITH f AS (
    SELECT w.id,w.created_at FROM public.eam_work_orders w
      JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
     WHERE w.tenant_id=_tenant AND (_status IS NULL OR w.status=ANY(_status))
       AND (_from IS NULL OR w.created_at::date>=_from) AND (_to IS NULL OR w.created_at::date<=_to)
       AND (_search IS NULL OR w.number ILIKE '%'||_search||'%' OR w.title ILIKE '%'||_search||'%'
            OR e.code ILIKE '%'||_search||'%' OR e.name ILIKE '%'||_search||'%')),
  page AS (SELECT f.id FROM f ORDER BY f.created_at DESC,f.id LIMIT _limit),
  c AS (SELECT c.work_order_id,sum(c.hours) AS h FROM public.eam_confirmations c JOIN page p ON p.id=c.work_order_id
         WHERE c.tenant_id=_tenant GROUP BY 1),
  o AS (SELECT o.work_order_id,sum(o.planned_hours) AS h FROM public.eam_work_order_operations o JOIN page p ON p.id=o.work_order_id
         WHERE o.tenant_id=_tenant GROUP BY 1),
  m AS (SELECT m.work_order_id,sum(m.issued_value-m.returned_value) AS v FROM public.eam_work_order_materials m JOIN page p ON p.id=m.work_order_id
         WHERE m.tenant_id=_tenant GROUP BY 1)
  SELECT (SELECT count(*) FROM f),
    coalesce((SELECT jsonb_agg(to_jsonb(w)-'tenant_id'||jsonb_build_object('equipment_code',e.code,'equipment_name',e.name,
        'notification_number',n.number,'actual_hours',coalesce(c.h,0),'planned_hours',coalesce(o.h,0),'parts_value',coalesce(m.v,0))
      ORDER BY w.created_at DESC,w.id)
    FROM page p JOIN public.eam_work_orders w ON w.tenant_id=_tenant AND w.id=p.id
    JOIN public.inventory_equipment e ON e.tenant_id=w.tenant_id AND e.id=w.equipment_id
    LEFT JOIN public.eam_notifications n ON n.tenant_id=w.tenant_id AND n.id=w.notification_id
    LEFT JOIN c ON c.work_order_id=w.id LEFT JOIN o ON o.work_order_id=w.id LEFT JOIN m ON m.work_order_id=w.id),'[]')
    INTO _total,_rows;
  RETURN jsonb_build_object('orders',_rows,'total',_total,'limit',_limit);
END $$;

CREATE FUNCTION qerp_module_internal.eam_read_notifications(_tenant uuid,_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $$
DECLARE _status text[]; _search text; _from date; _to date; _limit integer; _total integer; _rows jsonb;
BEGIN
  PERFORM qerp_module_internal.eam_only(_data,ARRAY['status','search','from','to','limit']);
  _status:=qerp_module_internal.eam_list_statuses(_data,ARRAY['new','qualified','rejected','converted']);
  _search:=nullif(btrim(qerp_module_internal.eam_text(_data,'search',100)),'');
  _from:=qerp_module_internal.eam_date(_data,'from',NULL); _to:=qerp_module_internal.eam_date(_data,'to',NULL);
  _limit:=qerp_module_internal.eam_list_limit(_data);
  WITH f AS (
    SELECT n.id,n.reported_at FROM public.eam_notifications n
      JOIN public.inventory_equipment e ON e.tenant_id=n.tenant_id AND e.id=n.equipment_id
     WHERE n.tenant_id=_tenant AND (_status IS NULL OR n.status=ANY(_status))
       AND (_from IS NULL OR n.reported_at::date>=_from) AND (_to IS NULL OR n.reported_at::date<=_to)
       AND (_search IS NULL OR n.number ILIKE '%'||_search||'%' OR n.title ILIKE '%'||_search||'%'
            OR e.code ILIKE '%'||_search||'%' OR e.name ILIKE '%'||_search||'%'))
  SELECT (SELECT count(*) FROM f),
         coalesce((SELECT jsonb_agg(qerp_module_internal.eam_notification_json(_tenant,p.id) ORDER BY p.reported_at DESC,p.id)
           FROM (SELECT f.id,f.reported_at FROM f ORDER BY f.reported_at DESC,f.id LIMIT _limit) p),'[]')
    INTO _total,_rows;
  RETURN jsonb_build_object('notifications',_rows,'total',_total,'limit',_limit);
END $$;

-- Lectures enregistrées : le registre l'emporte sur les lectures V265 du même nom.
INSERT INTO qerp_module_internal.eam_handlers(action,handler,is_read) VALUES
 ('read_orders','eam_read_orders',true),
 ('read_notifications','eam_read_notifications',true);

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
