-- Catalogue import staging is private. The authenticated RPC is the only entry point.
CREATE TABLE public.inventory_import_batches (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  payload_sha256 bytea NOT NULL,
  payload jsonb,
  preview_result jsonb,
  apply_result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_at timestamptz,
  PRIMARY KEY (tenant_id, actor_id, batch_id)
);

ALTER TABLE public.inventory_import_batches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.inventory_import_batches FROM PUBLIC, anon, authenticated, service_role;

-- Same outer whitespace as the CSV/XLSX and Java numeric import paths.
CREATE FUNCTION public.inventory_import_trim(_value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog AS $$
  SELECT btrim(_value, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
$$;

CREATE FUNCTION public.inventory_import_decimal(_value jsonb, _format text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE
  v text := _value #>> '{}';
  amount numeric;
BEGIN
  -- Lexically identical to the declared formats used by the import clients.
  IF jsonb_typeof(_value) = 'number' THEN
    NULL;
  ELSIF jsonb_typeof(_value) IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Format de nombre invalide' USING ERRCODE='22023';
  ELSIF _format = 'fr' AND v ~ '^[+-]?([0-9]+|[0-9]{1,3}([   ][0-9]{3})+)(,[0-9]+)?$' THEN
    v := replace(translate(v,'   ',''),',','.');
  ELSIF _format = 'en' AND v ~ '^[+-]?([0-9]+|[0-9]{1,3}(,[0-9]{3})+)([.][0-9]+)?$' THEN
    v := replace(v,',','');
  ELSE
    RAISE EXCEPTION 'Format de nombre invalide' USING ERRCODE='22023';
  END IF;
  amount := v::numeric;
  IF amount < 0 OR amount >= 1e16 OR amount <> trunc(amount,2) THEN
    RAISE EXCEPTION 'Valeur positive ou nulle, avec au plus deux décimales et 16 chiffres entiers' USING ERRCODE='22023';
  END IF;
  RETURN amount::text;
END $$;

CREATE FUNCTION public.inventory_import_error(_row integer, _field text, _message text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
  SELECT jsonb_build_array(jsonb_build_object('row',_row,'field',_field,'message',_message))
$$;

-- Returns a guarded save payload. A blank cell is never a request to clear data.
CREATE FUNCTION public.inventory_import_prepare_row(
  _row jsonb, _number integer, _tenant uuid, _mode text, _format text, _currency text
) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  attrs jsonb := '{}';
  errors jsonb := '[]';
  k text;
  v jsonb;
  value text;
  item_by_code uuid;
  item_by_external uuid;
  item_id uuid;
  ref record;
  ref_count integer;
  ref_field text;
  ref_id uuid;
  ref_active boolean;
  error_message text;
BEGIN
  IF jsonb_typeof(_row) IS DISTINCT FROM 'object' THEN
    RETURN jsonb_build_object('errors',public.inventory_import_error(_number,'row','Ligne invalide'));
  END IF;
  FOR k,v IN SELECT e.key,e.value FROM jsonb_each(_row) e LOOP
    value := public.inventory_import_trim(v #>> '{}');
    IF NOT (k = ANY (ARRAY['code','external_id','name','unit','unit_of_measure','unit_code','unit_id',
       'category','category_code','category_id','item_type','procurement_mode','status',
       'unit_cost','selling_price','sales_price_currency','reorder_level'])) THEN
      errors := errors || public.inventory_import_error(_number,k,'Colonne non admise dans le catalogue');
    ELSIF coalesce(value,'') = '' THEN
      CONTINUE;
    ELSIF length(value) > 4096 THEN
      errors := errors || public.inventory_import_error(_number,k,'Valeur trop longue');
    ELSIF k IN ('unit_cost','selling_price','reorder_level') THEN
      BEGIN
        attrs := attrs || jsonb_build_object(k,public.inventory_import_decimal(
          CASE WHEN jsonb_typeof(v)='string' THEN to_jsonb(value) ELSE v END,_format));
      EXCEPTION WHEN data_exception THEN
        GET STACKED DIAGNOSTICS error_message=MESSAGE_TEXT;
        errors := errors || public.inventory_import_error(_number,k,error_message);
      END;
    ELSIF jsonb_typeof(v) <> 'string' THEN
      errors := errors || public.inventory_import_error(_number,k,'Saisissez une valeur textuelle');
    ELSIF k='item_type' AND lower(value) NOT IN ('stock','non_stock','service') THEN
      errors := errors || public.inventory_import_error(_number,k,'Valeurs admises : stock, non_stock, service');
    ELSIF k='procurement_mode' AND lower(value) NOT IN ('purchased','manufactured','mixed') THEN
      errors := errors || public.inventory_import_error(_number,k,'Valeurs admises : purchased, manufactured, mixed');
    ELSIF k='status' AND lower(value) NOT IN ('active','inactive') THEN
      errors := errors || public.inventory_import_error(_number,k,'Valeurs admises : active, inactive');
    ELSIF k='sales_price_currency' AND upper(value) !~ '^[A-Z]{3}$' THEN
      errors := errors || public.inventory_import_error(_number,k,'Saisissez un code devise à trois lettres');
    ELSE
      attrs := attrs || jsonb_build_object(k,CASE
        WHEN k IN ('item_type','procurement_mode','status') THEN lower(value)
        WHEN k='sales_price_currency' THEN upper(value)
        WHEN k IN ('code','external_id','unit','unit_of_measure','unit_code','category','category_code') THEN v #>> '{}'
        ELSE value END);
    END IF;
  END LOOP;

  IF _mode='create' AND NOT (attrs ? 'name') THEN
    errors := errors || public.inventory_import_error(_number,'name','Le nom est requis pour créer un article');
  ELSIF _mode='update' THEN
    IF attrs ? 'code' THEN
      SELECT i.id INTO item_by_code FROM public.items i WHERE i.tenant_id=_tenant AND i.code=attrs->>'code' FOR UPDATE;
      IF item_by_code IS NULL THEN
        errors := errors || public.inventory_import_error(_number,'code','Code article introuvable dans la société');
      END IF;
    END IF;
    IF attrs ? 'external_id' THEN
      SELECT i.id INTO item_by_external FROM public.items i
       WHERE i.tenant_id=_tenant AND i.external_id=attrs->>'external_id' FOR UPDATE;
      IF item_by_external IS NULL THEN
        errors := errors || public.inventory_import_error(_number,'external_id','Référence externe introuvable dans la société');
      END IF;
    END IF;
    IF item_by_code IS NOT NULL AND item_by_external IS NOT NULL AND item_by_code <> item_by_external THEN
      errors := errors || public.inventory_import_error(_number,'external_id','Le code et la référence désignent deux articles différents');
    ELSIF NOT (attrs ?| ARRAY['code','external_id']) THEN
      errors := errors || public.inventory_import_error(_number,'code','Le code ou la référence externe est requis pour modifier un article');
    END IF;
    item_id := coalesce(item_by_code,item_by_external);
    attrs := attrs - ARRAY['code','external_id'];
    IF attrs='{}' AND errors='[]' THEN
      errors := errors || public.inventory_import_error(_number,'row','Aucune donnée à modifier sur cette ligne');
    END IF;
  END IF;

  IF attrs ? 'selling_price' AND NOT (attrs ? 'sales_price_currency')
     AND coalesce(public.inventory_import_trim(_row->>'sales_price_currency'),'')='' THEN
    IF _mode='create' AND _currency IS NOT NULL THEN
      attrs := attrs || jsonb_build_object('sales_price_currency',_currency);
    ELSE
      errors := errors || public.inventory_import_error(_number,'sales_price_currency','Renseignez la devise du prix de vente');
    END IF;
  ELSIF attrs ? 'sales_price_currency' AND coalesce(public.inventory_import_trim(_row->>'selling_price'),'')='' THEN
    errors := errors || public.inventory_import_error(_number,'selling_price','Renseignez le montant avec sa devise');
  END IF;

  -- An ID, a catalogue code and a historical label are distinct identifiers.
  -- Historical labels match the exact, case-sensitive name so mW and MW stay distinct.
  FOR ref IN SELECT * FROM (VALUES
    ('category','inventory_categories',ARRAY['category_id','category_code','category']),
    ('unit','inventory_units',ARRAY['unit_id','unit_code','unit','unit_of_measure'])
  ) AS refs(kind, tab, fields) LOOP
    SELECT count(*),min(f) INTO ref_count,ref_field FROM unnest(ref.fields) f WHERE attrs ? f;
    IF ref_count=0 THEN CONTINUE; END IF;
    IF ref_count>1 THEN
      errors := errors || public.inventory_import_error(_number,ref.kind,'Utilisez une seule colonne de référence');
      CONTINUE;
    END IF;
    value := attrs->>ref_field;
    IF ref_field=ref.kind||'_id' THEN
      IF value ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
        EXECUTE format('SELECT r.id,r.active FROM public.%I r WHERE r.tenant_id=$1 AND r.id=$2::uuid FOR SHARE',ref.tab)
          INTO ref_id,ref_active USING _tenant,value;
      ELSE
        ref_id := NULL;
      END IF;
    ELSE
      EXECUTE format('SELECT r.id,r.active FROM public.%I r WHERE r.tenant_id=$1 AND r.%I=$2 FOR SHARE',
        ref.tab, CASE WHEN ref_field=ref.kind||'_code' THEN 'code' ELSE 'name' END)
        INTO ref_id,ref_active USING _tenant,value;
    END IF;
    IF ref_id IS NULL OR NOT ref_active THEN
      errors := errors || public.inventory_import_error(_number,ref_field,'Référence inconnue ou inactive dans la société');
    ELSE
      attrs := (attrs - ref.fields) || jsonb_build_object(ref.kind||'_id',ref_id);
    END IF;
  END LOOP;

  IF item_id IS NOT NULL THEN attrs := attrs || jsonb_build_object('id',item_id); END IF;
  RETURN jsonb_build_object('patch',attrs,'errors',errors);
END $$;

-- Catalogue guards run in a subtransaction. Dry runs and failed batches roll back
-- both the writes and any transactional code allocations, while keeping row diagnostics.
CREATE FUNCTION public.inventory_import_check_batch(_tenant uuid,_payload jsonb,_preview jsonb DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE
  mode text := _payload->>'mode';
  default_currency text := _payload->>'default_sales_currency';
  company_currency text;
  rows jsonb := '[]';
  errors jsonb := '[]';
  seen uuid[] := '{}';
  entry record;
  validation jsonb;
  patch jsonb;
  saved jsonb;
  display_row jsonb;
  expected jsonb;
  field text;
  reason text;
  err_state text;
  violated_constraint text;
  constraint_column text;
BEGIN
  BEGIN
    IF mode='create' AND default_currency IS NOT NULL THEN
      SELECT t.currency INTO company_currency FROM public.tenants t WHERE t.id=_tenant FOR SHARE;
    END IF;
    -- Insert explicit codes first so automatic codes cannot take one from this batch.
    FOR entry IN SELECT e.value AS data,e.ordinality::integer AS n
      FROM jsonb_array_elements(_payload->'rows') WITH ORDINALITY e
      ORDER BY (mode='create' AND nullif(public.inventory_import_trim(e.value->>'code'),'') IS NULL), e.ordinality
    LOOP
      validation := public.inventory_import_prepare_row(
        entry.data,entry.n,_tenant,mode,_payload->>'number_format',default_currency);
      IF mode='create' AND default_currency IS NOT NULL AND default_currency IS DISTINCT FROM company_currency
          AND validation->'patch' ? 'selling_price'
          AND coalesce(public.inventory_import_trim(entry.data->>'sales_price_currency'),'')='' THEN
        errors := errors || public.inventory_import_error(entry.n,'sales_price_currency',
          'La devise par défaut ne correspond plus à la devise de la société. Confirmez-la dans un nouvel aperçu.');
        CONTINUE;
      END IF;
      IF validation->'errors' <> '[]' THEN
        errors := errors || (validation->'errors');
        CONTINUE;
      END IF;
      patch := validation->'patch';
      IF mode='update' THEN
        IF (patch->>'id')::uuid=ANY(seen) THEN
          errors := errors || public.inventory_import_error(entry.n,'code','Article déjà présent dans ce lot');
          CONTINUE;
        END IF;
        seen := array_append(seen,(patch->>'id')::uuid);
      END IF;

      BEGIN
        saved := public.inventory_catalog('save_item',patch);
        display_row := jsonb_build_object(
          'row',entry.n,
          'item_id',CASE WHEN mode='update' THEN saved->>'id' END,
          'code',CASE WHEN mode='update' OR patch ? 'code' THEN saved->>'code' END,
          'external_id',saved->>'external_id',
          'name',saved->>'name',
          'unit',saved->>'unit','unit_id',saved->>'unit_id',
          'category',saved->>'category','category_id',saved->>'category_id',
          'series_id',saved->>'series_id',
          'item_type',saved->>'item_type','procurement_mode',saved->>'procurement_mode',
          'status',saved->>'status','default_warehouse_id',saved->>'default_warehouse_id',
          'account_set_id',saved->>'account_set_id',
          'selling_price',CASE WHEN patch ? 'selling_price' THEN saved->>'selling_price' END,
          'sales_price_currency',CASE WHEN patch ? 'selling_price' THEN saved->>'sales_price_currency' END,
          'unit_cost',CASE WHEN patch ? 'unit_cost' THEN saved->>'unit_cost' END,
          'reorder_level',CASE WHEN patch ? 'reorder_level' THEN saved->>'reorder_level' END
        );
        IF _preview IS NOT NULL THEN
          expected := _preview->'rows'->(entry.n-1);
          IF expected IS DISTINCT FROM display_row THEN
            RAISE EXCEPTION 'Les données ou références ont changé depuis l’aperçu. Vérifiez le fichier dans un nouvel aperçu.'
              USING ERRCODE='QG017';
          END IF;
        END IF;
        rows := rows || jsonb_build_array(display_row);
      EXCEPTION WHEN integrity_constraint_violation OR data_exception OR insufficient_privilege
        OR SQLSTATE 'QG015' OR SQLSTATE 'QG017' OR SQLSTATE 'QG026' OR SQLSTATE 'QG037' THEN
        GET STACKED DIAGNOSTICS err_state=RETURNED_SQLSTATE,reason=MESSAGE_TEXT,
          violated_constraint=CONSTRAINT_NAME,constraint_column=COLUMN_NAME;
        field := CASE
          WHEN err_state='23505' AND violated_constraint='items_catalog_external' THEN 'external_id'
          WHEN err_state='23505' AND violated_constraint LIKE '%code%' THEN 'code'
          WHEN constraint_column=ANY(ARRAY['name','code','external_id','unit_id','category_id','selling_price',
            'sales_price_currency','unit_cost','reorder_level','item_type','status','procurement_mode']) THEN constraint_column
          WHEN err_state='42501' AND reason LIKE '%manage_prices%' THEN CASE WHEN patch ? 'selling_price' THEN 'selling_price' ELSE 'unit_cost' END
          ELSE 'row' END;
        reason := CASE
          WHEN field='external_id' AND err_state='23505' THEN 'Référence externe déjà utilisée'
          WHEN field='code' AND err_state='23505' THEN 'Code article déjà utilisé'
          WHEN err_state LIKE '23%' THEN 'Cette valeur ne respecte pas les règles du catalogue'
          WHEN err_state='42501' AND field IN ('selling_price','unit_cost') THEN 'Vous ne disposez pas du droit de modifier les prix'
          ELSE reason END;
        errors := errors || public.inventory_import_error(entry.n,field,reason);
      END;
    END LOOP;
    IF _preview IS NULL OR errors <> '[]' THEN RAISE EXCEPTION USING ERRCODE='P0168',MESSAGE='Annulation des écritures de contrôle'; END IF;
  EXCEPTION WHEN SQLSTATE 'P0168' THEN NULL;
  END;

  RETURN jsonb_build_object(
    'mode',mode,'total',jsonb_array_length(_payload->'rows'),'valid',jsonb_array_length(rows),
    'errors',coalesce((SELECT jsonb_agg(e ORDER BY (e->>'row')::integer,e->>'field') FROM jsonb_array_elements(errors) e),'[]'),
    'rows',coalesce((SELECT jsonb_agg(e ORDER BY (e->>'row')::integer) FROM jsonb_array_elements(rows) e),'[]'));
END $$;

CREATE FUNCTION public.inventory_import(_action text, _data jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  actor uuid := auth.uid();
  tenant uuid;
  batch uuid;
  payload jsonb;
  fingerprint bytea;
  staged public.inventory_import_batches%ROWTYPE;
  checked jsonb;
  output jsonb;
  successful_count integer;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Société active requise' USING ERRCODE='42501'; END IF;
  -- Catalogue saves resolve the active company again. Hold the profile stable
  -- across those calls and across waits on the batch/numbering locks.
  PERFORM FROM public.profiles p WHERE p.id=actor FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Société active requise' USING ERRCODE='42501'; END IF;
  tenant := public.get_user_tenant_id(actor);
  IF tenant IS NULL THEN RAISE EXCEPTION 'Société active requise' USING ERRCODE='42501'; END IF;
  PERFORM public.require_company_module('Inventory');
  IF NOT coalesce(public.can_access_alert_module('Inventory'),false)
     OR NOT coalesce(public.has_permission(actor,'inventory.import'),false)
     OR NOT coalesce(public.has_permission(actor,'inventory.manage_catalog'),false) THEN
    RAISE EXCEPTION 'Droits d’import et de gestion du catalogue Stocks requis' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(_data) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Objet de lot requis' USING ERRCODE='22023'; END IF;
  IF (_data->>'expected_tenant_id')::uuid IS DISTINCT FROM tenant THEN
    RAISE EXCEPTION 'La société active a changé. Rouvrez l’import dans la société souhaitée.' USING ERRCODE='42501';
  END IF;
  batch := (_data->>'batch_id')::uuid;
  IF batch IS NULL THEN RAISE EXCEPTION 'Identifiant de lot requis' USING ERRCODE='22023'; END IF;

  IF _action='preview' THEN
    IF _data - ARRAY['batch_id','expected_tenant_id','mode','number_format','rows','default_sales_currency'] <> '{}'
      OR coalesce(_data->>'mode','') NOT IN ('create','update')
      OR coalesce(_data->>'number_format','') NOT IN ('fr','en')
      OR jsonb_typeof(_data->'rows') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Le mode, le format des nombres et les lignes du lot sont requis' USING ERRCODE='22023';
    END IF;
    IF jsonb_array_length(_data->'rows') NOT BETWEEN 1 AND 500 OR octet_length(_data::text)>2097152 THEN
      RAISE EXCEPTION 'Un lot doit contenir de 1 à 500 lignes et tenir dans 2 Mo' USING ERRCODE='22023';
    END IF;
    IF _data->>'default_sales_currency' IS NOT NULL AND
       (jsonb_typeof(_data->'default_sales_currency') <> 'string' OR _data->>'default_sales_currency' !~ '^[A-Z]{3}$') THEN
      RAISE EXCEPTION 'Devise par défaut invalide' USING ERRCODE='22023';
    END IF;
    payload := _data - ARRAY['batch_id','expected_tenant_id'];
    fingerprint := sha256(convert_to(payload::text,'UTF8'));
    INSERT INTO public.inventory_import_batches(tenant_id,actor_id,batch_id,payload_sha256,payload)
      VALUES (tenant,actor,batch,fingerprint,payload) ON CONFLICT DO NOTHING;

    SELECT b.* INTO STRICT staged FROM public.inventory_import_batches b
      WHERE b.tenant_id=tenant AND b.actor_id=actor AND b.batch_id=batch FOR UPDATE;
    IF staged.payload_sha256 <> fingerprint THEN
      RAISE EXCEPTION 'Cet identifiant est déjà associé à un autre contenu de lot' USING ERRCODE='23505';
    END IF;
    IF staged.preview_result IS NOT NULL THEN RETURN staged.preview_result; END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('inventory-import:'||tenant::text,0));
    checked := public.inventory_import_check_batch(tenant,payload) || jsonb_build_object('batch_id',batch);
    UPDATE public.inventory_import_batches b SET preview_result=checked
      WHERE b.tenant_id=tenant AND b.actor_id=actor AND b.batch_id=batch;
    RETURN checked;
  ELSIF _action='apply' THEN
    IF _data - ARRAY['batch_id','expected_tenant_id'] <> '{}' THEN
      RAISE EXCEPTION 'Seul un lot déjà prévisualisé peut être appliqué' USING ERRCODE='22023';
    END IF;
    SELECT b.* INTO staged FROM public.inventory_import_batches b
      WHERE b.tenant_id=tenant AND b.actor_id=actor AND b.batch_id=batch FOR UPDATE;
    IF staged.preview_result IS NULL THEN RAISE EXCEPTION 'Aperçu du lot introuvable' USING ERRCODE='22023'; END IF;
    IF staged.apply_result IS NOT NULL THEN RETURN staged.apply_result || '{"replayed":true}'::jsonb; END IF;

    IF staged.preview_result->'errors' <> '[]' THEN
      checked := staged.preview_result;
    ELSE
      PERFORM pg_advisory_xact_lock(hashtextextended('inventory-import:'||tenant::text,0));
      checked := public.inventory_import_check_batch(tenant,staged.payload,staged.preview_result);
    END IF;
    successful_count := CASE WHEN checked->'errors'='[]' THEN (checked->>'valid')::integer ELSE 0 END;
    output := jsonb_build_object('batch_id',batch,'replayed',false,'errors',checked->'errors',
      'inserted',CASE WHEN checked->>'mode'='create' THEN successful_count ELSE 0 END,
      'updated',CASE WHEN checked->>'mode'='update' THEN successful_count ELSE 0 END);
    IF checked->'errors'='[]' THEN
      UPDATE public.inventory_import_batches b SET apply_result=output,applied_at=now(),payload=NULL
       WHERE b.tenant_id=tenant AND b.actor_id=actor AND b.batch_id=batch;
    END IF;
    RETURN output;
  ELSE
    RAISE EXCEPTION 'Action d’import inconnue' USING ERRCODE='22023';
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.inventory_import_trim(text),
  public.inventory_import_decimal(jsonb,text),
  public.inventory_import_error(integer,text,text),
  public.inventory_import_prepare_row(jsonb,integer,uuid,text,text,text),
  public.inventory_import_check_batch(uuid,jsonb,jsonb),
  public.inventory_import(text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.inventory_import(text,jsonb) TO authenticated;
