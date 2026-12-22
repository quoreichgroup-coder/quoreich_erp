-- V385 : Production, lots et généalogie (VS-09, audit 49 §9).
--
-- Décisions du propriétaire du 22/12/2026 (référence SAP : détermination des lots, lot d'ordre, MB56) :
--   * sortie : lot proposé par FEFO (V343), l'opérateur peut nommer le lot sur la ligne (batch_id) ;
--   * retour d'un composant : il rentre dans le lot nommé, sinon dans les lots sortis pour cet ordre (péremption la
--     plus lointaine d'abord, réparti si besoin), jamais dans un lot nouveau ;
--   * entrée du produit : numéro LOT- automatique (V343), ou numéro saisi (batch_number), unique par article ; un numéro
--     déjà utilisé n'est accepté que s'il vient d'une entrée précédente du même ordre ;
--   * généalogie à plusieurs niveaux dans les deux sens, déduite des mouvements (rien n'est ressaisi) ;
--   * un produit suivi par numéro de série n'est pas fabriqué dans le MVP : création, conversion et entrée refusées.

-- 1. Le mouvement de l'ordre porte le lot choisi (carte article → lot posée par le point d'entrée pour la transaction).
CREATE OR REPLACE FUNCTION qerp_module_internal.pp_order_stock(_o public.production_orders,_item uuid,_warehouse uuid,_qty numeric,
 _cost numeric,_type text,_date date) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE m uuid:=gen_random_uuid();
BEGIN
 INSERT INTO public.stock_movements(id,tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,
  reference_type,reference_id,created_by,status,reason,batch_id)
 VALUES (m,_o.tenant_id,_item,_type,_qty,_cost,_warehouse,_date,'production_order',_o.id,auth.uid(),'posted','Production '||_o.number,
  (nullif(current_setting('qerp.pp_batches',true),'')::jsonb->>_item::text)::uuid);
 RETURN m;
END $fn$;

-- Retour sans lot nommé (manuel ou contre-passation d'une consommation automatique) : il rentre dans les lots sortis pour
-- l'ordre, péremption la plus lointaine d'abord (inverse du FEFO de la sortie), jamais dans un lot nouveau. Ajout contrôlé au déclencheur de V343,
-- même méthode que V344.
DO $migration$
DECLARE _def text := pg_get_functiondef('public.apply_stock_movement_batches()'::regprocedure); _new text;
 _anchor text := $a$    _batch := NEW.batch_id;
    IF _batch IS NULL THEN$a$;
 _branch text := $b$    IF NEW.reference_type = 'production_order' AND NEW.movement_type = 'production_return' AND NEW.batch_id IS NULL THEN
      _remaining := NEW.quantity; _skip := false;
      FOR _row IN SELECT x.batch_id, x.net AS quantity FROM (
          SELECT smb.batch_id, -sum(smb.quantity) AS net FROM public.stock_movement_batches smb
            JOIN public.stock_movements sm ON sm.id = smb.movement_id
           WHERE sm.tenant_id = NEW.tenant_id AND sm.reference_type = 'production_order' AND sm.reference_id = NEW.reference_id
             AND sm.item_id = NEW.item_id AND sm.movement_type IN ('production_issue','production_return') AND sm.id <> NEW.id
           GROUP BY smb.batch_id) x JOIN public.stock_batches b ON b.id = x.batch_id
         WHERE x.net > 0 ORDER BY b.expiry_date DESC NULLS LAST, b.created_at DESC, b.id LOOP
        EXIT WHEN _remaining <= 0;
        _take := least(_remaining, _row.quantity);
        PERFORM public.stock_batch_post(NEW.tenant_id, NEW.item_id, NEW.warehouse_id, _row.batch_id, _take, NEW.id);
        _remaining := _remaining - _take; _skip := true;
      END LOOP;
      IF _skip THEN
        IF _remaining > 0 THEN
          RAISE EXCEPTION 'Retour supérieur au net sorti par lots pour cet ordre (manque %)', _remaining USING ERRCODE = 'QG053';
        END IF;
        RETURN NEW;
      END IF;
    END IF;
$b$;
BEGIN
  IF position(_anchor IN _def) = 0 THEN
    RAISE EXCEPTION 'V385 : apply_stock_movement_batches ne correspond pas à la définition attendue de V343';
  END IF;
  _new := replace(_def, _anchor, _branch || _anchor);
  IF length(_new) - length(_def) <> length(_branch) THEN
    RAISE EXCEPTION 'V385 : point d''insertion ambigu dans apply_stock_movement_batches';
  END IF;
  EXECUTE _new;
END $migration$;

-- 2. Liens de généalogie : lots consommés (net des retours) et lots produits par ordre.
CREATE FUNCTION qerp_module_internal.pp_batch_links(_tenant uuid)
RETURNS TABLE(order_id uuid, kind text, batch_id uuid, quantity numeric)
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT sm.reference_id, CASE WHEN sm.movement_type='production_receipt' THEN 'output' ELSE 'input' END, smb.batch_id,
  CASE WHEN sm.movement_type='production_receipt' THEN sum(smb.quantity) ELSE -sum(smb.quantity) END
 FROM public.stock_movement_batches smb JOIN public.stock_movements sm ON sm.id=smb.movement_id
 WHERE sm.tenant_id=_tenant AND smb.tenant_id=_tenant AND sm.reference_type='production_order'
   AND sm.movement_type IN ('production_issue','production_return','production_receipt')
 GROUP BY sm.reference_id, sm.movement_type='production_receipt', smb.batch_id
 HAVING (CASE WHEN sm.movement_type='production_receipt' THEN sum(smb.quantity) ELSE -sum(smb.quantity) END)>0
$fn$;

-- Arbre depuis un lot : « down » = de quoi il est fait (composants, puis leurs composants) ; « up » = où il a servi.
CREATE FUNCTION qerp_module_internal.pp_batch_genealogy(_tenant uuid,_batch uuid,_direction text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 WITH RECURSIVE links AS (SELECT * FROM qerp_module_internal.pp_batch_links(_tenant)),
 tree(level,batch_id,parent_batch_id,order_id,quantity,path) AS (
  SELECT 0,_batch,NULL::uuid,NULL::uuid,NULL::numeric,ARRAY[_batch]
  UNION ALL
  SELECT t.level+1,n.batch_id,t.batch_id,n.order_id,n.quantity,t.path||n.batch_id
  FROM tree t
  JOIN links f ON f.batch_id=t.batch_id AND f.kind=CASE WHEN _direction='down' THEN 'output' ELSE 'input' END
  JOIN links n ON n.order_id=f.order_id AND n.kind=CASE WHEN _direction='down' THEN 'input' ELSE 'output' END
  WHERE NOT n.batch_id=ANY(t.path) AND t.level<20)
 SELECT coalesce(jsonb_agg(jsonb_build_object('level',t.level,'batch_id',t.batch_id,'batch_number',b.batch_number,
   'item_code',i.code,'item_name',i.name,'expiry_date',b.expiry_date,'parent_batch_id',t.parent_batch_id,
   'order_id',t.order_id,'order_number',o.number,'quantity',t.quantity) ORDER BY t.level,i.code,b.batch_number),'[]'::jsonb)
 FROM tree t JOIN public.stock_batches b ON b.tenant_id=_tenant AND b.id=t.batch_id
 JOIN public.items i ON i.tenant_id=_tenant AND i.id=b.item_id
 LEFT JOIN public.production_orders o ON o.tenant_id=_tenant AND o.id=t.order_id
$fn$;

-- 3. Point d'entrée : lots sur les lignes de sortie / retour, numéro de lot à l'entrée, refus des séries, généalogie.
ALTER FUNCTION public.production_order(text,jsonb) SET SCHEMA qerp_module_internal;
ALTER FUNCTION qerp_module_internal.production_order(text,jsonb) RENAME TO pp_order_before_batches_v385;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_order_before_batches_v385(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.production_order(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE t uuid:=public.get_user_tenant_id(auth.uid()); actor uuid:=auth.uid();
 o public.production_orders; it public.items; line jsonb; lines jsonb:='[]'::jsonb; bmap jsonb:='{}'::jsonb; has_batch boolean:=false;
 item uuid; batch uuid; number text; day date; net numeric; req uuid; payload jsonb; prior public.production_order_requests;
 result jsonb; tracking text;
BEGIN
 IF _action IS NULL OR _action NOT IN ('create','convert','issue','return','receive','batches','genealogy','batch_options') THEN
  RETURN qerp_module_internal.pp_order_before_batches_v385(_action,_data);
 END IF;
 IF t IS NULL OR actor IS NULL OR jsonb_typeof(_data) IS DISTINCT FROM 'object' OR (_data->>'expected_tenant')::uuid IS DISTINCT FROM t THEN
  RAISE EXCEPTION 'Société inaccessible' USING ERRCODE='42501'; END IF;

 IF _action IN ('batches','genealogy','batch_options') THEN
  PERFORM public.require_company_module('Production'); PERFORM public.require_company_module('Inventory');
  IF NOT (coalesce(public.has_permission(actor,'production.read'),false) OR coalesce(public.has_permission(actor,'production.manage'),false)
    OR coalesce(public.has_permission(actor,'production.order'),false) OR coalesce(public.has_permission(actor,'production.execute'),false)) THEN
   RAISE EXCEPTION 'Droit Production requis' USING ERRCODE='42501'; END IF;
  IF _action='batch_options' THEN
   -- Choix offerts sur l'ordre : lots en stock du dépôt de sortie par composant, lots déjà sortis pour l'ordre.
   IF _data-ARRAY['expected_tenant','id']<>'{}'::jsonb THEN RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
   SELECT x.* INTO o FROM public.production_orders x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid;
   IF NOT FOUND THEN RAISE EXCEPTION 'Ordre introuvable' USING ERRCODE='22023'; END IF;
   RETURN jsonb_build_object('tenant_id',t,'order_id',o.id,
    'product_tracking',(SELECT i.tracking_mode FROM public.items i WHERE i.tenant_id=t AND i.id=o.item_id),
    'components',coalesce((SELECT jsonb_agg(jsonb_build_object('component_id',c.id,'tracking',i.tracking_mode,
      'available',coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id',b.id,'batch_number',b.batch_number,'expiry_date',b.expiry_date,
         'quantity',s.quantity) ORDER BY b.expiry_date NULLS LAST,b.created_at,b.id)
        FROM public.item_batch_stock s JOIN public.stock_batches b ON b.tenant_id=t AND b.id=s.batch_id
        WHERE s.tenant_id=t AND s.item_id=c.item_id AND s.warehouse_id=o.issue_warehouse_id AND s.quantity>0),'[]'::jsonb),
      'issued',coalesce((SELECT jsonb_agg(jsonb_build_object('batch_id',b.id,'batch_number',b.batch_number,'quantity',l.quantity) ORDER BY b.batch_number)
        FROM qerp_module_internal.pp_batch_links(t) l JOIN public.stock_batches b ON b.tenant_id=t AND b.id=l.batch_id
        WHERE l.order_id=o.id AND l.kind='input' AND b.item_id=c.item_id),'[]'::jsonb)) ORDER BY c.position)
     FROM public.production_order_components c JOIN public.items i ON i.tenant_id=t AND i.id=c.item_id
     WHERE c.tenant_id=t AND c.order_id=o.id),'[]'::jsonb));
  END IF;
  IF _action='batches' THEN
   IF _data-ARRAY['expected_tenant','query']<>'{}'::jsonb OR length(coalesce(_data->>'query',''))>40 THEN
    RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
   RETURN jsonb_build_object('tenant_id',t,'rows',coalesce((SELECT jsonb_agg(x ORDER BY x->>'batch_number' DESC) FROM (
    SELECT jsonb_build_object('batch_id',b.id,'batch_number',b.batch_number,'item_code',i.code,'item_name',i.name,
      'expiry_date',b.expiry_date,'from_production',EXISTS(SELECT 1 FROM qerp_module_internal.pp_batch_links(t) l WHERE l.batch_id=b.id)) x
    FROM public.stock_batches b JOIN public.items i ON i.tenant_id=t AND i.id=b.item_id
    WHERE b.tenant_id=t AND (coalesce(btrim(_data->>'query'),'')='' OR b.batch_number ILIKE '%'||btrim(_data->>'query')||'%'
      OR i.code ILIKE '%'||btrim(_data->>'query')||'%' OR i.name ILIKE '%'||btrim(_data->>'query')||'%')
    ORDER BY b.created_at DESC LIMIT 50) s),'[]'::jsonb));
  END IF;
  IF _data-ARRAY['expected_tenant','batch_id','direction']<>'{}'::jsonb OR coalesce(_data->>'direction','') NOT IN ('down','up') THEN
   RAISE EXCEPTION 'Paramètre inconnu' USING ERRCODE='22023'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id=t AND b.id=(_data->>'batch_id')::uuid) THEN
   RAISE EXCEPTION 'Lot introuvable' USING ERRCODE='22023'; END IF;
  RETURN jsonb_build_object('tenant_id',t,'direction',_data->>'direction',
   'rows',qerp_module_internal.pp_batch_genealogy(t,(_data->>'batch_id')::uuid,_data->>'direction'));
 END IF;

 IF _action IN ('create','convert') THEN
  SELECT i.tracking_mode INTO tracking FROM public.production_versions v
  JOIN public.production_boms b ON b.tenant_id=t AND b.id=v.bom_id JOIN public.items i ON i.tenant_id=t AND i.id=b.item_id
  WHERE v.tenant_id=t AND v.id=(_data->>'version_id')::uuid;
  IF tracking='serial' THEN
   RAISE EXCEPTION 'Un produit suivi par numéro de série ne se fabrique pas encore dans QERP (hors MVP)' USING ERRCODE='22023'; END IF;
  RETURN qerp_module_internal.pp_order_before_batches_v385(_action,_data);
 END IF;

 SELECT x.* INTO o FROM public.production_orders x WHERE x.tenant_id=t AND x.id=(_data->>'id')::uuid;
 IF NOT FOUND THEN RETURN qerp_module_internal.pp_order_before_batches_v385(_action,_data); END IF;
 day:=CASE WHEN _data->>'date' ~ '^\d{4}-\d{2}-\d{2}$' THEN (_data->>'date')::date ELSE CURRENT_DATE END;

 IF _action='receive' THEN
  SELECT i.* INTO it FROM public.items i WHERE i.tenant_id=t AND i.id=o.item_id;
  IF it.tracking_mode='serial' THEN
   RAISE EXCEPTION 'Un produit suivi par numéro de série ne se fabrique pas encore dans QERP (hors MVP)' USING ERRCODE='22023'; END IF;
  IF NOT _data ? 'batch_number' THEN RETURN qerp_module_internal.pp_order_before_batches_v385(_action,_data); END IF;
  has_batch:=true; number:=btrim(coalesce(_data->>'batch_number',''));
 ELSE
  IF jsonb_typeof(_data->'lines') IS DISTINCT FROM 'array' THEN RETURN qerp_module_internal.pp_order_before_batches_v385(_action,_data); END IF;
  FOR line IN SELECT x.value FROM jsonb_array_elements(_data->'lines') x LOOP
   IF jsonb_typeof(line)='object' AND line ? 'batch_id' THEN has_batch:=true; END IF;
   lines:=lines||jsonb_build_array(CASE WHEN jsonb_typeof(line)='object' THEN line-'batch_id' ELSE line END);
  END LOOP;
  IF NOT has_batch THEN RETURN qerp_module_internal.pp_order_before_batches_v385(_action,_data); END IF;
 END IF;

 -- Lot nommé : la requête garde sa propre clé de rejeu (le lot fait partie de la demande).
 IF _data->>'request_id' IS NULL THEN RAISE EXCEPTION 'Contrat de requête invalide' USING ERRCODE='22023'; END IF;
 req:=(_data->>'request_id')::uuid; payload:=jsonb_build_object('action',_action,'data',_data-'request_id');
 PERFORM x.id FROM public.tenants x WHERE x.id=t FOR NO KEY UPDATE;
 SELECT x.* INTO prior FROM public.production_order_requests x WHERE x.tenant_id=t AND x.actor_id=actor AND x.request_id=req;
 IF FOUND THEN
  IF prior.payload IS DISTINCT FROM payload THEN RAISE EXCEPTION 'Clé de requête déjà utilisée' USING ERRCODE='22023'; END IF;
  RETURN prior.response;
 END IF;
 IF public.has_permission(actor,'production.execute') IS NOT TRUE THEN RAISE EXCEPTION 'Droit production.execute requis' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM public.production_orders x WHERE x.id=o.id FOR UPDATE;

 IF _action='receive' THEN
  IF it.tracking_mode<>'batch' THEN RAISE EXCEPTION 'L''article % n''est pas suivi par lot',it.code USING ERRCODE='22023'; END IF;
  IF number !~ '^[A-Za-z0-9][A-Za-z0-9.\-/_]{0,39}$' THEN
   RAISE EXCEPTION 'Numéro de lot invalide : lettres, chiffres et . - / _, 40 caractères au plus' USING ERRCODE='22023'; END IF;
  SELECT b.id INTO batch FROM public.stock_batches b WHERE b.tenant_id=t AND b.item_id=it.id AND b.batch_number=number;
  IF FOUND THEN
   IF NOT EXISTS (SELECT 1 FROM qerp_module_internal.pp_batch_links(t) l WHERE l.batch_id=batch AND l.order_id=o.id AND l.kind='output') THEN
    RAISE EXCEPTION 'Le lot % existe déjà pour l''article %',number,it.code USING ERRCODE='22023'; END IF;
  ELSE
   INSERT INTO public.stock_batches(tenant_id,item_id,batch_number,production_date,expiry_date)
   VALUES (t,it.id,number,day,CASE WHEN it.shelf_life_days IS NOT NULL THEN day+it.shelf_life_days END) RETURNING id INTO batch;
  END IF;
  bmap:=jsonb_build_object(it.id::text,batch);
 ELSE
  FOR line IN SELECT x.value FROM jsonb_array_elements(_data->'lines') x WHERE jsonb_typeof(x.value)='object' AND x.value ? 'batch_id' LOOP
   SELECT c.item_id INTO item FROM public.production_order_components c
   WHERE c.tenant_id=t AND c.order_id=o.id AND c.id=(line->>'component_id')::uuid;
   IF NOT FOUND THEN RAISE EXCEPTION 'Composant absent de l''ordre %',o.number USING ERRCODE='22023'; END IF;
   batch:=(line->>'batch_id')::uuid;
   IF NOT EXISTS (SELECT 1 FROM public.stock_batches b WHERE b.tenant_id=t AND b.id=batch AND b.item_id=item) THEN
    RAISE EXCEPTION 'Lot inconnu pour ce composant' USING ERRCODE='22023'; END IF;
   IF bmap ? item::text AND bmap->>item::text<>batch::text THEN
    RAISE EXCEPTION 'Deux lots différents pour le même article dans une seule demande' USING ERRCODE='22023'; END IF;
   IF _action='return' THEN
    SELECT coalesce(l.quantity,0) INTO net FROM qerp_module_internal.pp_batch_links(t) l
    WHERE l.order_id=o.id AND l.kind='input' AND l.batch_id=batch;
    IF coalesce(net,0)<qerp_module_internal.pp_quantity(line->>'quantity') THEN
     RAISE EXCEPTION 'Retour supérieur au net sorti de ce lot pour l''ordre (%)',coalesce(net,0) USING ERRCODE='22023'; END IF;
   END IF;
   bmap:=bmap||jsonb_build_object(item::text,batch);
  END LOOP;
 END IF;

 PERFORM set_config('qerp.pp_batches',bmap::text,true);
 result:=qerp_module_internal.pp_order_before_batches_v385(_action,
  CASE WHEN _action='receive' THEN _data-'batch_number' ELSE jsonb_set(_data,'{lines}',lines) END
  ||jsonb_build_object('request_id',md5(req::text||':batch')::uuid));
 PERFORM set_config('qerp.pp_batches','',true);
 INSERT INTO public.production_order_requests(tenant_id,actor_id,request_id,payload,response) VALUES (t,actor,req,payload,result);
 RETURN result;
END $fn$;
REVOKE ALL ON FUNCTION public.production_order(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.production_order(text,jsonb) TO authenticated;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
