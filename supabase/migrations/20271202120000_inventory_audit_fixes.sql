-- V811 : corrections de l'audit des Stocks et des Immobilisations.
-- 1. Une sortie sur réservation porte déjà son motif : elle n'exige plus un motif de la liste de la société.
-- 2. Un lot périmé peut quitter le stock par rebut, ajustement négatif ou écart d'inventaire, même quand la société
--    bloque les lots périmés partout ; livraison, production, maintenance, transfert et réservation restent refusés.
-- 3. Ajustement négatif et rebut : lot ou numéros de série choisis, facultatifs (à défaut, FEFO et numéros les plus anciens).
-- 4. Clôture mensuelle : chaque mouvement porte son rang d'application (V553), même heure n'est plus « ordre indéterminé ».
-- 9. Messages du mouvement d'immobilisation (V207) : accents rétablis.

SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_reservation(text,jsonb)'::regprocedure,
  $old$    PERFORM qerp_module_internal.create_stock_adjustment(_row.item_id, _row.warehouse_id, -_qty, 0,
      coalesce((_data->>'date')::date, CURRENT_DATE), 'Sortie sur réservation ' || _row.document_number || ' : ' || _row.reason);$old$,
  $new$    PERFORM set_config('qerp.reservation_issue', _row.document_number, true);
    PERFORM qerp_module_internal.create_stock_adjustment(_row.item_id, _row.warehouse_id, -_qty, 0,
      coalesce((_data->>'date')::date, CURRENT_DATE), 'Sortie sur réservation ' || _row.document_number || ' : ' || _row.reason);
    PERFORM set_config('qerp.reservation_issue', '', true);$new$);

SELECT qerp_module_internal.patch_function('public.apply_stock_movement_batches()'::regprocedure,
  $old$(_policy = 'block_all' OR (_policy$old$,
  $new$((_policy = 'block_all' AND (NEW.movement_type <> 'adjustment' OR coalesce(current_setting('qerp.reservation_issue', true), '') <> ''))
               OR (_policy$new$);

SELECT qerp_module_internal.patch_function('public.inventory_month_end_replay(uuid,date,uuid)'::regprocedure,
  $old$    IF EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted'
      GROUP BY m.movement_date,m.created_at HAVING count(DISTINCT m.reference_id) FILTER(WHERE m.reference_type='stock_transfer')>1
        OR (bool_or(m.quantity<0 AND m.reference_type IS DISTINCT FROM 'stock_transfer') AND bool_or(m.quantity>0))) THEN
      RAISE EXCEPTION 'Clôture refusée : ordre de l’historique des mouvements indéterminé pour %',_item.code USING ERRCODE='55000'; END IF;
$old$, '');

DROP FUNCTION public.scrap_restricted_stock(uuid,uuid,numeric,text,text);
DROP FUNCTION qerp_module_internal.scrap_restricted_stock(uuid,uuid,numeric,text,text);
DROP FUNCTION public.create_stock_adjustment_in_unit(uuid,uuid,numeric,uuid,numeric,date,text,uuid,uuid[]);
DROP FUNCTION public.create_stock_adjustment(uuid,uuid,numeric,numeric,date,text,uuid,uuid[]);
DROP FUNCTION qerp_module_internal.create_stock_adjustment_in_unit(uuid,uuid,numeric,uuid,numeric,date,text,uuid,uuid[]);
DROP FUNCTION qerp_module_internal.create_stock_adjustment(uuid,uuid,numeric,numeric,date,text,uuid,uuid[]);

CREATE FUNCTION qerp_module_internal.create_stock_adjustment(_item_id uuid, _warehouse_id uuid, _quantity numeric, _unit_cost numeric, _movement_date date, _reason text, _reason_id uuid DEFAULT NULL::uuid, _analytic_values uuid[] DEFAULT NULL::uuid[], _batch_id uuid DEFAULT NULL::uuid, _serial_numbers text[] DEFAULT NULL::text[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _i public.items%ROWTYPE; _r public.stock_adjustment_reasons%ROWTYPE;
  _s public.inventory_settings%ROWTYPE; _cost numeric; _id uuid:=gen_random_uuid(); _text text:=nullif(btrim(coalesce(_reason,'')),''); _date date:=coalesce(_movement_date,CURRENT_DATE);
  _scrap boolean:=coalesce(current_setting('qerp.stock_type_issue',true),'')<>'';
  _reservation boolean:=coalesce(current_setting('qerp.reservation_issue',true),'')<>'';
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(),'inventory.adjust') THEN
    RAISE EXCEPTION 'Droit insuffisant : ajustement de stock' USING ERRCODE='42501'; END IF;
  SELECT * INTO _s FROM public.inventory_settings s WHERE s.tenant_id=_tenant;
  IF _quantity IS NULL OR _quantity=0 OR abs(_quantity)>=10000000000000000 THEN
    RAISE EXCEPTION 'Quantité d''ajustement nulle ou invalide' USING ERRCODE='QG015'; END IF;
  IF _date>CURRENT_DATE AND NOT coalesce(_s.future_adjustments,false) THEN
    RAISE EXCEPTION 'Un ajustement ne peut pas être daté dans le futur (Paramètres des stocks)' USING ERRCODE='QG015'; END IF;
  IF _reason_id IS NOT NULL THEN
    SELECT * INTO _r FROM public.stock_adjustment_reasons r WHERE r.id=_reason_id AND r.tenant_id=_tenant AND r.is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Motif d''ajustement inactif ou inconnu' USING ERRCODE='QG015'; END IF;
    IF (_r.direction='in' AND _quantity<0) OR (_r.direction='out' AND _quantity>0) THEN
      RAISE EXCEPTION 'Le motif « % » ne vaut que pour %',_r.label,CASE _r.direction WHEN 'in' THEN 'un excédent' ELSE 'un manquant' END USING ERRCODE='QG015'; END IF;
    _text:=_r.label||coalesce(' : '||_text,'');
  ELSIF coalesce(_s.adjustment_reason_from_list,false) AND NOT _scrap AND NOT _reservation THEN
    RAISE EXCEPTION 'Choisissez le motif de l''ajustement dans la liste de la société' USING ERRCODE='QG015';
  END IF;
  IF coalesce(_s.adjustment_reason_required,true) AND _text IS NULL THEN
    RAISE EXCEPTION 'Motif de l''ajustement obligatoire' USING ERRCODE='QG015'; END IF;
  IF cardinality(_serial_numbers)=0 THEN _serial_numbers:=NULL; END IF;
  IF _warehouse_id IS NULL AND (_batch_id IS NOT NULL OR _serial_numbers IS NOT NULL) THEN
    RAISE EXCEPTION 'Choisir le dépôt du lot ou des numéros de série' USING ERRCODE='QG015'; END IF;
  IF cardinality(_analytic_values)=0 THEN _analytic_values:=NULL; END IF;
  IF _analytic_values IS NOT NULL AND (SELECT count(DISTINCT v.axis_id) FROM public.analytic_values v JOIN public.analytic_axes a ON a.id=v.axis_id AND a.is_active
      WHERE v.id=ANY(_analytic_values) AND v.tenant_id=_tenant AND v.is_active AND coalesce(v.valid_from,_date)<=_date AND coalesce(v.valid_to,_date)>=_date)<>cardinality(_analytic_values) THEN
    RAISE EXCEPTION 'Section analytique inconnue, inactive à cette date, ou deux sections du même axe' USING ERRCODE='QG002'; END IF;
  PERFORM public.lock_inventory_scope(_tenant,ARRAY[_warehouse_id],ARRAY[_item_id]);
  _i:=public.stock_item_of_tenant(_tenant,_item_id,_warehouse_id);
  _cost:=CASE WHEN _quantity<0 OR coalesce(_unit_cost,0)<=0 THEN coalesce(_i.average_cost,0) ELSE _unit_cost END;
  INSERT INTO public.stock_movements(id,tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,
    reference_type,created_by,status,reason,reason_id,analytic_value_ids,batch_id,serial_numbers)
  VALUES(_id,_tenant,_item_id,'adjustment',_quantity,_cost,_warehouse_id,_date,'adjustment',auth.uid(),'posted',_text,_reason_id,_analytic_values,_batch_id,_serial_numbers);
  RETURN _id;
END $function$;

CREATE FUNCTION qerp_module_internal.create_stock_adjustment_in_unit(_item_id uuid, _warehouse_id uuid, _quantity numeric, _unit_id uuid, _unit_cost numeric, _movement_date date, _reason text, _reason_id uuid DEFAULT NULL::uuid, _analytic_values uuid[] DEFAULT NULL::uuid[], _batch_id uuid DEFAULT NULL::uuid, _serial_numbers text[] DEFAULT NULL::text[])
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _base numeric := qerp_module_internal.item_unit_to_base(_item_id, _unit_id, _quantity);
  _factor numeric := qerp_module_internal.item_unit_factor(_item_id, _unit_id); _result uuid;
BEGIN
  IF _factor <> 1 THEN PERFORM set_config('qerp.entry_unit', _item_id || '|' || _unit_id || '|' || _quantity, true); END IF;
  _result := qerp_module_internal.create_stock_adjustment(_item_id, _warehouse_id, _base,
    CASE WHEN _unit_cost IS NULL THEN NULL ELSE _unit_cost / _factor END, _movement_date, _reason, _reason_id, _analytic_values, _batch_id, _serial_numbers);
  PERFORM set_config('qerp.entry_unit', '', true);
  RETURN _result;
END $function$;

CREATE FUNCTION qerp_module_internal.scrap_restricted_stock(_item uuid, _warehouse uuid, _quantity numeric, _from text, _reason text, _batch_id uuid DEFAULT NULL::uuid, _serial_numbers text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _movement uuid; _posting public.stock_type_postings%ROWTYPE;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'inventory.stock_status') THEN
    RAISE EXCEPTION 'Droit requis : inventory.stock_status' USING ERRCODE = '42501'; END IF;
  IF _from NOT IN ('quality','blocked') OR coalesce(_quantity, 0) <= 0 OR nullif(btrim(_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Type contrôle qualité ou bloqué, quantité positive et motif requis' USING ERRCODE = 'QG055'; END IF;
  PERFORM set_config('qerp.stock_type_issue', _from, true);
  _movement := qerp_module_internal.create_stock_adjustment(_item, _warehouse, -_quantity, 0, CURRENT_DATE, btrim(_reason),
    _batch_id => _batch_id, _serial_numbers => _serial_numbers);
  PERFORM set_config('qerp.stock_type_issue', '', true);
  INSERT INTO public.stock_type_postings (tenant_id, document_number, item_id, warehouse_id, quantity, from_type, to_type, reason, movement_id, created_by)
  VALUES (_tenant, public.next_document_number(_tenant, 'stock_type_change', CURRENT_DATE), _item, _warehouse, _quantity, _from, 'scrapped',
          btrim(_reason), _movement, auth.uid())
  RETURNING * INTO _posting;
  RETURN to_jsonb(_posting);
END $function$;

CREATE FUNCTION public.create_stock_adjustment(_item_id uuid, _warehouse_id uuid, _quantity numeric, _unit_cost numeric, _movement_date date, _reason text, _reason_id uuid DEFAULT NULL::uuid, _analytic_values uuid[] DEFAULT NULL::uuid[], _batch_id uuid DEFAULT NULL::uuid, _serial_numbers text[] DEFAULT NULL::text[])
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.create_stock_adjustment($1,$2,$3,$4,$5,$6,$7,$8,$9,$10); END $function$;

CREATE FUNCTION public.create_stock_adjustment_in_unit(_item_id uuid, _warehouse_id uuid, _quantity numeric, _unit_id uuid, _unit_cost numeric, _movement_date date, _reason text, _reason_id uuid DEFAULT NULL::uuid, _analytic_values uuid[] DEFAULT NULL::uuid[], _batch_id uuid DEFAULT NULL::uuid, _serial_numbers text[] DEFAULT NULL::text[])
 RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.create_stock_adjustment_in_unit($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11); END $function$;

CREATE FUNCTION public.scrap_restricted_stock(_item uuid, _warehouse uuid, _quantity numeric, _from text, _reason text, _batch_id uuid DEFAULT NULL::uuid, _serial_numbers text[] DEFAULT NULL::text[])
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.scrap_restricted_stock($1,$2,$3,$4,$5,$6,$7); END $function$;

REVOKE ALL ON FUNCTION qerp_module_internal.create_stock_adjustment(uuid,uuid,numeric,numeric,date,text,uuid,uuid[],uuid,text[]),
  qerp_module_internal.create_stock_adjustment_in_unit(uuid,uuid,numeric,uuid,numeric,date,text,uuid,uuid[],uuid,text[]),
  qerp_module_internal.scrap_restricted_stock(uuid,uuid,numeric,text,text,uuid,text[]) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.create_stock_adjustment(uuid,uuid,numeric,numeric,date,text,uuid,uuid[],uuid,text[]),
  public.create_stock_adjustment_in_unit(uuid,uuid,numeric,uuid,numeric,date,text,uuid,uuid[],uuid,text[]),
  public.scrap_restricted_stock(uuid,uuid,numeric,text,text,uuid,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_stock_adjustment(uuid,uuid,numeric,numeric,date,text,uuid,uuid[],uuid,text[]),
  public.create_stock_adjustment_in_unit(uuid,uuid,numeric,uuid,numeric,date,text,uuid,uuid[],uuid,text[]),
  public.scrap_restricted_stock(uuid,uuid,numeric,text,text,uuid,text[]) TO authenticated;

CREATE OR REPLACE FUNCTION qerp_module_internal.record_asset_movement_public_body(_asset uuid, _movement_date date, _to_location text, _to_assigned_to text, _reason text, _expected_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _a public.assets; _location text; _custodian text; _kind text;
BEGIN
  IF _tenant IS NULL OR _expected_tenant IS DISTINCT FROM _tenant
     OR public.company_module_active('FixedAssets') IS NOT TRUE
     OR public.has_permission(auth.uid(), 'assets.manage') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant ou société sélectionnée différente' USING ERRCODE = '42501';
  END IF;
  _location := NULLIF(btrim(_to_location), ''); _custodian := NULLIF(btrim(_to_assigned_to), '');
  IF length(_location) > 160 OR length(_custodian) > 160 OR length(btrim(COALESCE(_reason, ''))) > 500 THEN
    RAISE EXCEPTION 'Valeur de mouvement trop longue' USING ERRCODE = 'QG025';
  END IF;
  SELECT * INTO _a FROM public.assets WHERE id = _asset AND tenant_id = _tenant FOR UPDATE;
  IF _to_assigned_to IS NULL THEN _custodian := _a.assigned_to; END IF;
  IF NOT FOUND OR _a.status = 'disposed' THEN RAISE EXCEPTION 'Immobilisation inaccessible ou cédée' USING ERRCODE = 'QG025'; END IF;
  IF EXISTS (SELECT 1 FROM public.inventory_equipment WHERE tenant_id = _tenant AND asset_id = _asset) THEN
    RAISE EXCEPTION 'Actif géré par le matériel : enregistrer le mouvement dans Stocks' USING ERRCODE = 'QG025';
  END IF;
  IF _a.location IS NOT DISTINCT FROM _location AND _a.assigned_to IS NOT DISTINCT FROM _custodian THEN
    RAISE EXCEPTION 'Le mouvement doit modifier la localisation ou le responsable' USING ERRCODE = 'QG025';
  END IF;
  _kind := CASE WHEN _a.location IS DISTINCT FROM _location THEN 'transfer' ELSE 'assignment' END;
  -- L'UPDATE ci-dessous est journalisé exactement une fois par audit_asset_movement_update.
  PERFORM set_config('qerp.asset_movement_date', COALESCE(_movement_date, CURRENT_DATE)::text, true);
  PERFORM set_config('qerp.asset_movement_reason', COALESCE(NULLIF(btrim(_reason), ''), 'Mouvement enregistré'), true);
  UPDATE public.assets SET location = _location, assigned_to = _custodian WHERE id = _asset AND tenant_id = _tenant;
  PERFORM set_config('qerp.asset_movement_date', '', true);
  PERFORM set_config('qerp.asset_movement_reason', '', true);
  RETURN jsonb_build_object('asset_id', _asset, 'tenant_id', _tenant, 'movement_type', _kind,
    'location', _location, 'assigned_to', _custodian);
END $function$;
