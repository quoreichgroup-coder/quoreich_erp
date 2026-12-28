-- V550 : Production, lot périmé nommé et lecture des liens de lots (audit du 28/12/2026, D17 et D18).

-- 1. Un lot nommé suit la même règle que la sortie automatique : si les Stocks excluent les lots périmés de toutes les
--    sorties (« block_all »), il est refusé. Les deux autres réglages gardent le choix de l'opérateur.
CREATE OR REPLACE FUNCTION qerp_module_internal.pp_order_stock(_o public.production_orders,_item uuid,_warehouse uuid,_qty numeric,
 _cost numeric,_type text,_date date) RETURNS uuid
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE m uuid:=gen_random_uuid(); batch uuid:=(nullif(current_setting('qerp.pp_batches',true),'')::jsonb->>_item::text)::uuid; expired record;
BEGIN
 IF batch IS NOT NULL AND _type='production_issue' THEN
  SELECT b.batch_number,b.expiry_date INTO expired FROM public.stock_batches b
  JOIN public.inventory_settings s ON s.tenant_id=b.tenant_id AND s.expired_batch_policy='block_all'
  WHERE b.tenant_id=_o.tenant_id AND b.id=batch AND b.expiry_date<_date;
  IF FOUND THEN
   RAISE EXCEPTION 'Lot % périmé depuis le % : les Stocks excluent les lots périmés de toutes les sorties',
    expired.batch_number,to_char(expired.expiry_date,'DD/MM/YYYY') USING ERRCODE='QG053',HINT='Réglage : Stocks → Paramètres → Traitement.'; END IF;
 END IF;
 INSERT INTO public.stock_movements(id,tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,
  reference_type,reference_id,created_by,status,reason,batch_id)
 VALUES (m,_o.tenant_id,_item,_type,_qty,_cost,_warehouse,_date,'production_order',_o.id,auth.uid(),'posted','Production '||_o.number,batch);
 RETURN m;
END $fn$;

-- 2. Liens de lots : la fonction n'a plus de clause SET. PostgreSQL peut donc l'intégrer à la requête appelante et ne lire
--    que l'ordre ou le lot demandé. Tous les noms y sont qualifiés, le search_path de l'appelant est sans effet.
CREATE INDEX stock_movements_production_order ON public.stock_movements(reference_id) WHERE reference_type='production_order';
CREATE OR REPLACE FUNCTION qerp_module_internal.pp_batch_links(_tenant uuid)
RETURNS TABLE(order_id uuid, kind text, batch_id uuid, quantity numeric)
LANGUAGE sql STABLE AS $fn$
 SELECT sm.reference_id, CASE WHEN sm.movement_type='production_receipt' THEN 'output' ELSE 'input' END, smb.batch_id,
  CASE WHEN sm.movement_type='production_receipt' THEN sum(smb.quantity) ELSE -sum(smb.quantity) END
 FROM public.stock_movement_batches smb JOIN public.stock_movements sm ON sm.id=smb.movement_id
 WHERE sm.tenant_id=_tenant AND smb.tenant_id=_tenant AND sm.reference_type='production_order'
   AND sm.movement_type IN ('production_issue','production_return','production_receipt')
 GROUP BY sm.reference_id, sm.movement_type='production_receipt', smb.batch_id
 HAVING (CASE WHEN sm.movement_type='production_receipt' THEN sum(smb.quantity) ELSE -sum(smb.quantity) END)>0
$fn$;

REVOKE ALL ON FUNCTION qerp_module_internal.pp_order_stock(public.production_orders,uuid,uuid,numeric,numeric,text,date) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION qerp_module_internal.pp_batch_links(uuid) FROM PUBLIC,anon,authenticated,service_role;
