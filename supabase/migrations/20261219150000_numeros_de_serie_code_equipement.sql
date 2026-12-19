-- V345 — Numéros de série : code de l'équipement créé à la réception, lisible par la société.
-- Le registre des équipements (V171) ne se lit que par sa fonction : la table inventory_equipment n'est pas ouverte
-- aux utilisateurs, donc l'écran des numéros de série ne pouvait pas joindre son code. Le code est copié à la création.
ALTER TABLE public.stock_serials ADD COLUMN equipment_code text;

CREATE OR REPLACE FUNCTION public.serial_equipment_on_receipt(_tenant uuid, _item public.items, _warehouse uuid, _serial uuid, _number text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _response jsonb;
BEGIN
  _response := public.inventory_equipment('save', jsonb_build_object(
    'expected_tenant_id', _tenant, 'request_id', gen_random_uuid(), 'name', _item.name, 'manufacturer_serial', _number,
    'origin', 'stock', 'item_id', _item.id, 'park_id', _warehouse, 'warehouse_id', _warehouse,
    'base_quantity', '1', 'base_unit', _item.unit, 'condition', 'serviceable'));
  UPDATE public.stock_serials
     SET equipment_id = (_response->'equipment'->>'id')::uuid, equipment_code = _response->'equipment'->>'code'
   WHERE id = _serial;
END $function$;
REVOKE ALL ON FUNCTION public.serial_equipment_on_receipt(uuid, public.items, uuid, uuid, text) FROM PUBLIC, anon, authenticated;

UPDATE public.stock_serials s SET equipment_code = e.code FROM public.inventory_equipment e
 WHERE e.tenant_id = s.tenant_id AND e.id = s.equipment_id AND s.equipment_code IS NULL;
