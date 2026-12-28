-- V553 : un mouvement de stock antidaté ne bloque plus la clôture mensuelle.
-- Le coût moyen et les couches sont calculés dans l'ordre de saisie, mais la clôture rejouait l'historique dans l'ordre des dates.
-- Désormais chaque fait porte son rang d'application et la clôture le rejoue dans cet ordre. Aucun coût passé n'est modifié.
-- Réglage par société : accepter (défaut) ou refuser les mouvements antidatés.

ALTER TABLE public.inventory_settings ADD COLUMN backdated_movements text NOT NULL DEFAULT 'allow'
  CONSTRAINT inventory_settings_backdated_movements CHECK (backdated_movements IN ('allow','block'));

CREATE SEQUENCE public.stock_posting_seq;
REVOKE ALL ON SEQUENCE public.stock_posting_seq FROM PUBLIC,anon,authenticated,service_role;
ALTER TABLE public.stock_movements ADD COLUMN posting_seq bigint;
ALTER TABLE public.stock_revaluations ADD COLUMN posting_seq bigint;
ALTER TABLE public.import_files ADD COLUMN allocation_seq bigint;

-- Historique : l'heure d'enregistrement donne l'ordre d'application ; à égalité, l'ordre que suivait la clôture.
ALTER TABLE public.stock_movements DISABLE TRIGGER USER;
ALTER TABLE public.stock_revaluations DISABLE TRIGGER USER;
ALTER TABLE public.import_files DISABLE TRIGGER USER;
CREATE TEMP TABLE v553_rank ON COMMIT DROP AS
  SELECT x.kind,x.id,row_number() OVER (ORDER BY x.applied_at,x.event_date,x.kind,x.id) AS seq FROM (
    SELECT 0 AS kind,m.id,m.created_at AS applied_at,m.movement_date AS event_date FROM public.stock_movements m
    UNION ALL
    SELECT 1,f.id,coalesce(j.created_at,f.created_at),f.allocation_date FROM public.import_files f
      LEFT JOIN public.journal_entries j ON j.id=f.allocation_entry_id AND j.tenant_id=f.tenant_id WHERE f.status IN ('allocated','closed')
    UNION ALL
    SELECT 2,v.id,v.created_at,v.revaluation_date FROM public.stock_revaluations v) x;
UPDATE public.stock_movements m SET posting_seq=r.seq FROM v553_rank r WHERE r.kind=0 AND r.id=m.id;
UPDATE public.import_files f SET allocation_seq=r.seq FROM v553_rank r WHERE r.kind=1 AND r.id=f.id;
UPDATE public.stock_revaluations v SET posting_seq=r.seq FROM v553_rank r WHERE r.kind=2 AND r.id=v.id;
SELECT setval('public.stock_posting_seq',(SELECT coalesce(max(r.seq),0)+1 FROM v553_rank r),false);
DROP TABLE v553_rank;
ALTER TABLE public.stock_movements ENABLE TRIGGER USER;
ALTER TABLE public.stock_revaluations ENABLE TRIGGER USER;
ALTER TABLE public.import_files ENABLE TRIGGER USER;
ALTER TABLE public.stock_movements ALTER COLUMN posting_seq SET NOT NULL;
ALTER TABLE public.stock_revaluations ALTER COLUMN posting_seq SET NOT NULL;

-- Le rang est pris après le verrou de l'article : deux saisies simultanées sont rangées comme elles sont appliquées.
CREATE FUNCTION public.assign_stock_posting_seq() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN
  IF TG_OP='UPDATE' THEN NEW.posting_seq:=OLD.posting_seq; RETURN NEW; END IF;
  PERFORM 1 FROM public.items i WHERE i.id=NEW.item_id AND i.tenant_id=NEW.tenant_id FOR UPDATE;
  NEW.posting_seq:=nextval('public.stock_posting_seq');
  RETURN NEW;
END $fn$;
CREATE TRIGGER trg_stock_mov_posting_seq BEFORE INSERT OR UPDATE ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION public.assign_stock_posting_seq();
CREATE TRIGGER trg_stock_reval_posting_seq BEFORE INSERT OR UPDATE ON public.stock_revaluations FOR EACH ROW EXECUTE FUNCTION public.assign_stock_posting_seq();

-- allocate_import_costs tient déjà les verrous de tous ses articles quand le dossier devient « allocated ».
CREATE FUNCTION public.assign_import_allocation_seq() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN
  IF TG_OP='INSERT' THEN NEW.allocation_seq:=CASE WHEN NEW.status IN ('allocated','closed') THEN nextval('public.stock_posting_seq') END;
  ELSIF NEW.status IN ('allocated','closed') AND OLD.status NOT IN ('allocated','closed') THEN NEW.allocation_seq:=nextval('public.stock_posting_seq');
  ELSE NEW.allocation_seq:=OLD.allocation_seq; END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER trg_import_file_allocation_seq BEFORE INSERT OR UPDATE ON public.import_files FOR EACH ROW EXECUTE FUNCTION public.assign_import_allocation_seq();

-- Corps de V166 et V551, rejoué dans l'ordre d'application ; _only limite le calcul à un article.
CREATE FUNCTION public.inventory_month_end_replay(_tenant uuid, _as_of date, _only uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  _item record; _event record; _layer record; _qty numeric; _avg numeric; _remaining numeric; _take numeric; _layer_qty numeric;
  _closing_qty numeric; _closing_value numeric; _value numeric; _method text; _currency text;
  _lines jsonb:='[]'; _stock_value numeric; _previous_value numeric;
BEGIN
  SELECT t.currency INTO _currency FROM public.tenants t WHERE t.id=_tenant;
  IF coalesce(btrim(_currency),'')='' THEN RAISE EXCEPTION 'Clôture refusée : devise de la société non renseignée' USING ERRCODE='55000'; END IF;
  DROP TABLE IF EXISTS pg_temp.qerp_inventory_history_layers;
  DROP TABLE IF EXISTS pg_temp.qerp_inventory_history_transfers;
  CREATE TEMP TABLE qerp_inventory_history_layers(id uuid DEFAULT gen_random_uuid(),origin uuid,warehouse uuid,qty numeric,cost numeric,
    layer_date date,created_at timestamptz,source_type text,source_id uuid) ON COMMIT DROP;
  CREATE TEMP TABLE qerp_inventory_history_transfers(pair uuid,origin uuid,qty numeric,cost numeric,layer_date date,
    created_at timestamptz,source_type text,source_id uuid) ON COMMIT DROP;
  FOR _item IN SELECT i.*,s.valuation_method AS default_method FROM public.items i
    LEFT JOIN public.inventory_settings s ON s.tenant_id=i.tenant_id WHERE i.tenant_id=_tenant AND i.item_type='stock' AND (_only IS NULL OR i.id=_only) ORDER BY i.id LOOP
    _method:=upper(coalesce(nullif(_item.valuation_method,''),_item.default_method,'CMP'));
    IF _method NOT IN ('CMP','FIFO') THEN RAISE EXCEPTION 'Clôture refusée : méthode de valorisation inconnue pour %',_item.code USING ERRCODE='55000'; END IF;
    IF coalesce((SELECT sum(m.quantity) FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted'),0)
      IS DISTINCT FROM _item.quantity_on_hand THEN
      RAISE EXCEPTION 'Clôture refusée : historique des quantités incomplet pour % ; rapprochez le solde d’ouverture',_item.code USING ERRCODE='55000'; END IF;
    IF EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted'
      AND m.movement_type IN ('transfer_out','transfer_in') AND (m.reference_type IS DISTINCT FROM 'stock_transfer' OR m.reference_id IS NULL)) THEN
      RAISE EXCEPTION 'Clôture refusée : historique des transferts sans paire traçable pour %',_item.code USING ERRCODE='55000'; END IF;
    IF EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted' AND m.reference_type='stock_transfer'
      GROUP BY m.reference_id HAVING count(*)<>2 OR count(DISTINCT m.movement_date)<>1 OR sum(m.quantity)<>0
        OR count(*) FILTER(WHERE m.movement_type='transfer_in')<>1 OR count(*) FILTER(WHERE m.movement_type='transfer_out')<>1) THEN
      RAISE EXCEPTION 'Clôture refusée : historique de transfert incomplet pour %',_item.code USING ERRCODE='55000'; END IF;
    IF EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted'
      GROUP BY m.movement_date,m.created_at HAVING count(DISTINCT m.reference_id) FILTER(WHERE m.reference_type='stock_transfer')>1
        OR (bool_or(m.quantity<0 AND m.reference_type IS DISTINCT FROM 'stock_transfer') AND bool_or(m.quantity>0))) THEN
      RAISE EXCEPTION 'Clôture refusée : ordre de l’historique des mouvements indéterminé pour %',_item.code USING ERRCODE='55000'; END IF;
    -- Original FIFO layer UUIDs and movement UUIDs have independent orders. Equal-time receipts
    -- with different costs/provenance cannot be replayed causally from movement UUIDs, even when
    -- later consumption emptied every current layer and the final reconciliation appears valid.
    IF _method='FIFO' AND EXISTS(SELECT 1 FROM public.stock_movements m
      WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted' AND m.quantity>0
        AND m.reference_type IS DISTINCT FROM 'stock_transfer'
      GROUP BY m.movement_date,m.created_at HAVING count(DISTINCT m.unit_cost)>1
        OR count(DISTINCT ROW(m.reference_type,m.reference_id))>1) THEN
      RAISE EXCEPTION 'Clôture refusée : historique FIFO ambigu pour % ; plusieurs entrées ont la même date et heure sans ordre de coût ou de réception démontrable',_item.code
        USING ERRCODE='55000'; END IF;
    IF EXISTS(SELECT 1 FROM public.import_file_allocations a JOIN public.import_files f ON f.id=a.import_file_id
      WHERE a.tenant_id=_tenant AND a.item_id=_item.id AND a.to_stock>0 AND f.status IN ('allocated','closed')
        AND (f.allocation_date IS NULL OR (f.allocation_entry_id IS NULL AND EXISTS(SELECT 1 FROM public.stock_movements m
          WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted' AND m.movement_date=f.allocation_date)))) THEN
      RAISE EXCEPTION 'Clôture refusée : date ou ordre de l’historique des frais indéterminé pour %',_item.code USING ERRCODE='55000'; END IF;
    TRUNCATE pg_temp.qerp_inventory_history_layers,pg_temp.qerp_inventory_history_transfers;
    _qty:=0; _avg:=0; _closing_qty:=0; _closing_value:=0; _previous_value:=0;
    FOR _event IN
      SELECT m.movement_date AS event_date,m.created_at AS event_time,0 AS kind,m.posting_seq,m.id,m.movement_type,m.quantity,m.unit_cost,
        m.warehouse_id,m.reference_type,m.reference_id,NULL::uuid AS receipt_id,0::numeric AS amount
        FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.status='posted'
      UNION ALL
      SELECT f.allocation_date,coalesce(j.created_at,f.created_at),1,f.allocation_seq,f.id,NULL::text,0::numeric,0::numeric,NULL::uuid,NULL::text,NULL::uuid,g.gr_id,sum(a.to_stock)
        FROM public.import_file_allocations a JOIN public.import_files f ON f.id=a.import_file_id JOIN public.gr_lines g ON g.id=a.gr_line_id
        LEFT JOIN public.journal_entries j ON j.id=f.allocation_entry_id AND j.tenant_id=_tenant
        WHERE a.tenant_id=_tenant AND a.item_id=_item.id AND a.to_stock>0 AND f.status IN ('allocated','closed')
        GROUP BY f.id,f.allocation_date,f.allocation_seq,j.created_at,f.created_at,g.gr_id
      UNION ALL
      SELECT v.revaluation_date,v.created_at,2,v.posting_seq,v.id,NULL::text,0::numeric,0::numeric,NULL::uuid,v.source_type,v.source_id,NULL::uuid,v.amount
        FROM public.stock_revaluations v WHERE v.tenant_id=_tenant AND v.item_id=_item.id
      -- Ordre réel d'application : coût moyen et couches ont été calculés dans cet ordre, pas dans celui des dates.
      ORDER BY posting_seq,id,receipt_id
    LOOP
      IF _event.kind=1 THEN
        IF _qty<=0 THEN RAISE EXCEPTION 'Clôture refusée : historique des frais sans quantité en stock pour %',_item.code USING ERRCODE='55000'; END IF;
        SELECT coalesce(sum(l.qty),0) INTO _layer_qty FROM pg_temp.qerp_inventory_history_layers l
          WHERE l.source_type='goods_receipt' AND l.source_id=_event.receipt_id AND l.qty>0;
        IF _layer_qty<=0 THEN RAISE EXCEPTION 'Clôture refusée : historique des couches de frais incomplet pour %',_item.code USING ERRCODE='55000'; END IF;
        UPDATE pg_temp.qerp_inventory_history_layers l SET cost=l.cost+_event.amount/_layer_qty
          WHERE l.source_type='goods_receipt' AND l.source_id=_event.receipt_id AND l.qty>0;
        _avg:=round((_qty*_avg+_event.amount)/_qty,4);
      ELSIF _event.kind=2 THEN
        SELECT coalesce(sum(l.qty),0) INTO _layer_qty FROM pg_temp.qerp_inventory_history_layers l
          WHERE l.source_type=_event.reference_type AND l.source_id=_event.reference_id AND l.qty>0;
        IF _qty<=0 OR _layer_qty<=0 THEN RAISE EXCEPTION 'Clôture refusée : revalorisation sans stock d’origine pour %',_item.code USING ERRCODE='55000'; END IF;
        UPDATE pg_temp.qerp_inventory_history_layers l SET cost=l.cost+_event.amount/_layer_qty
          WHERE l.source_type=_event.reference_type AND l.source_id=_event.reference_id AND l.qty>0;
        _avg:=round((_qty*_avg+_event.amount)/_qty,4);
      ELSIF _event.reference_type='stock_transfer' THEN
        -- UUID order is not a causal order between the two legs of one inserted pair. Replay
        -- the pair once, from its real source, whichever leg is encountered first.
        IF NOT EXISTS(SELECT 1 FROM pg_temp.qerp_inventory_history_transfers t WHERE t.pair=_event.reference_id) THEN
          _remaining:=abs(_event.quantity);
          FOR _layer IN SELECT l.* FROM pg_temp.qerp_inventory_history_layers l WHERE l.qty>0 AND l.warehouse IS NOT DISTINCT FROM
            (SELECT m.warehouse_id FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id AND m.reference_type='stock_transfer'
              AND m.reference_id=_event.reference_id AND m.movement_type='transfer_out') ORDER BY l.layer_date,l.created_at,l.origin,l.id LOOP
            EXIT WHEN _remaining<=0;
            _take:=least(_remaining,_layer.qty);
            UPDATE pg_temp.qerp_inventory_history_layers SET qty=qty-_take WHERE id=_layer.id;
            INSERT INTO pg_temp.qerp_inventory_history_layers(origin,warehouse,qty,cost,layer_date,created_at,source_type,source_id)
              VALUES(_layer.origin,(SELECT m.warehouse_id FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.item_id=_item.id
                AND m.reference_type='stock_transfer' AND m.reference_id=_event.reference_id AND m.movement_type='transfer_in'),
                _take,_layer.cost,_layer.layer_date,_layer.created_at,_layer.source_type,_layer.source_id);
            _remaining:=_remaining-_take;
          END LOOP;
          IF _remaining>0 THEN RAISE EXCEPTION 'Clôture refusée : historique des couches transférées incomplet pour %',_item.code USING ERRCODE='55000'; END IF;
          INSERT INTO pg_temp.qerp_inventory_history_transfers(pair) VALUES(_event.reference_id);
        END IF;
      ELSIF _event.quantity>0 THEN
        IF _event.unit_cost IS NULL OR _event.unit_cost<0 THEN
          RAISE EXCEPTION 'Clôture refusée : historique des coûts incomplet pour %',_item.code USING ERRCODE='55000'; END IF;
        _avg:=round((_qty*_avg+_event.quantity*_event.unit_cost)/(_qty+_event.quantity),4);
        _qty:=_qty+_event.quantity;
        INSERT INTO pg_temp.qerp_inventory_history_layers(origin,warehouse,qty,cost,layer_date,created_at,source_type,source_id)
        VALUES(_event.id,_event.warehouse_id,_event.quantity,_event.unit_cost,_event.event_date,_event.event_time,_event.reference_type,_event.reference_id);
      ELSIF _event.quantity<0 THEN
        IF _qty+_event.quantity<0 THEN RAISE EXCEPTION 'Clôture refusée : historique de stock négatif non reconstructible pour %',_item.code USING ERRCODE='55000'; END IF;
        _remaining:=-_event.quantity;
        FOR _layer IN SELECT l.* FROM pg_temp.qerp_inventory_history_layers l WHERE l.qty>0
          AND l.warehouse IS NOT DISTINCT FROM _event.warehouse_id ORDER BY l.layer_date,l.created_at,l.origin,l.id LOOP
          EXIT WHEN _remaining<=0;
          _take:=least(_remaining,_layer.qty);
          UPDATE pg_temp.qerp_inventory_history_layers SET qty=qty-_take WHERE id=_layer.id;
          _remaining:=_remaining-_take;
        END LOOP;
        IF _remaining>0 THEN RAISE EXCEPTION 'Clôture refusée : historique des quantités par dépôt incomplet pour %',_item.code USING ERRCODE='55000'; END IF;
        _qty:=_qty+_event.quantity;
      END IF;
      -- Chaque fait apporte sa variation de valeur au mois de sa date. Sans antidatage, la somme est la valeur du stock à cette date.
      IF _method='FIFO' THEN SELECT coalesce(sum(l.qty*l.cost),0) INTO _stock_value FROM pg_temp.qerp_inventory_history_layers l;
      ELSE _stock_value:=_qty*_avg; END IF;
      IF _event.event_date<=_as_of THEN
        _closing_qty:=_closing_qty+_event.quantity;
        _closing_value:=_closing_value+_stock_value-_previous_value;
      END IF;
      _previous_value:=_stock_value;
    END LOOP;
    IF _qty IS DISTINCT FROM _item.quantity_on_hand OR (_qty>0 AND abs(_avg-coalesce(_item.average_cost,0))>0.0001) THEN
      RAISE EXCEPTION 'Clôture refusée : historique des coûts ou des quantités non rapproché pour %',_item.code USING ERRCODE='55000'; END IF;
    -- A plausible CMP is insufficient when old FIFO layers lost their age, receipt provenance,
    -- depot or capitalized cost. Reconcile the whole remaining layer distribution as well.
    IF EXISTS(
      WITH actual AS (
        SELECT l.warehouse_id AS warehouse,l.layer_date,l.source_type,l.source_id,round(l.cost_in,12) AS cost,sum(l.qty_remaining) AS qty
        FROM public.stock_valuation_layers l WHERE l.tenant_id=_tenant AND l.item_id=_item.id AND l.qty_remaining>0
        GROUP BY l.warehouse_id,l.layer_date,l.source_type,l.source_id,round(l.cost_in,12)
      ), replay AS (
        SELECT l.warehouse,l.layer_date,l.source_type,l.source_id,round(l.cost,12) AS cost,sum(l.qty) AS qty
        FROM pg_temp.qerp_inventory_history_layers l WHERE l.qty>0
        GROUP BY l.warehouse,l.layer_date,l.source_type,l.source_id,round(l.cost,12)
      )
      SELECT 1 FROM actual a FULL JOIN replay r ON a.warehouse IS NOT DISTINCT FROM r.warehouse AND a.layer_date=r.layer_date
        AND a.source_type IS NOT DISTINCT FROM r.source_type AND a.source_id IS NOT DISTINCT FROM r.source_id AND a.cost=r.cost
      WHERE a.qty IS DISTINCT FROM r.qty
    ) THEN RAISE EXCEPTION 'Clôture refusée : historique des couches, âges ou frais non rapproché pour %',_item.code USING ERRCODE='55000'; END IF;
    IF _closing_qty<0 THEN
      RAISE EXCEPTION 'Stock de % négatif au % (%) : la sortie est datée avant l''entrée qui la couvre',_item.code,to_char(_as_of,'DD/MM/YYYY'),trim_scale(_closing_qty)
        USING ERRCODE='QG015'; END IF;
    IF _closing_value<-0.005 THEN
      RAISE EXCEPTION 'Valeur du stock de % négative au % (%) : le coût de l''article a augmenté depuis cette date',_item.code,to_char(_as_of,'DD/MM/YYYY'),round(_closing_value,2)
        USING ERRCODE='QG015'; END IF;
    IF _closing_qty<>0 THEN
      _lines:=_lines||jsonb_build_array(jsonb_build_object('item_id',_item.id,'code',_item.code,'name',_item.name,'category',_item.category,
        'unit',_item.unit,'qty',trim_scale(_closing_qty),'unit_cost',round(_closing_value/_closing_qty,4),'value',round(_closing_value,2)));
    END IF;
  END LOOP;
  RETURN jsonb_build_object('currency',_currency,'basis','month_end_movement_history','as_of',_as_of,'lines',_lines);
END $function$;

CREATE OR REPLACE FUNCTION public.inventory_month_end_snapshot(_tenant uuid, _as_of date) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
  SELECT public.inventory_month_end_replay(_tenant,_as_of,NULL::uuid)
$fn$;

-- Un mouvement est définitif : ce qui rendrait une fin de mois impossible est refusé à la saisie, pas à la clôture.
CREATE FUNCTION public.guard_backdated_stock_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $fn$
DECLARE _last date; _code text; _policy text; _negative boolean; _month date;
BEGIN
  IF NEW.status<>'posted' OR coalesce(NEW.quantity,0)=0 THEN RETURN NULL; END IF;
  -- Frais d'approche et revalorisations changent le coût sans mouvement : leur date compte aussi.
  _last:=greatest(
    (SELECT max(m.movement_date) FROM public.stock_movements m
      WHERE m.item_id=NEW.item_id AND m.tenant_id=NEW.tenant_id AND m.status='posted' AND m.posting_seq<NEW.posting_seq),
    (SELECT max(v.revaluation_date) FROM public.stock_revaluations v
      WHERE v.item_id=NEW.item_id AND v.tenant_id=NEW.tenant_id AND v.posting_seq<NEW.posting_seq),
    (SELECT max(f.allocation_date) FROM public.import_file_allocations a JOIN public.import_files f ON f.id=a.import_file_id
      WHERE a.item_id=NEW.item_id AND a.tenant_id=NEW.tenant_id AND a.to_stock>0 AND f.allocation_seq<NEW.posting_seq));
  IF _last IS NULL OR NEW.movement_date>=_last THEN RETURN NULL; END IF;
  SELECT i.code INTO _code FROM public.items i WHERE i.id=NEW.item_id;
  SELECT s.backdated_movements,s.negative_stock_allowed INTO _policy,_negative FROM public.inventory_settings s WHERE s.tenant_id=NEW.tenant_id;
  IF _policy='block' THEN
    RAISE EXCEPTION 'Mouvement antidaté refusé pour % : le dernier mouvement ou changement de coût date du %. Choisissez cette date ou une date suivante.',_code,to_char(_last,'DD/MM/YYYY')
      USING ERRCODE='QG015'; END IF;
  -- Un transfert ne change ni la quantité ni la valeur de l'article.
  IF NEW.quantity>0 OR coalesce(_negative,false) OR NEW.reference_type='stock_transfer' THEN RETURN NULL; END IF;
  _month:=date_trunc('month',NEW.movement_date)::date;
  WHILE _month<date_trunc('month',_last)::date LOOP
    BEGIN
      PERFORM public.inventory_month_end_replay(NEW.tenant_id,(_month+interval '1 month - 1 day')::date,NEW.item_id);
    EXCEPTION
      WHEN SQLSTATE 'QG015' THEN
        RAISE EXCEPTION 'Sortie du % refusée. %. Choisissez une date plus récente.',to_char(NEW.movement_date,'DD/MM/YYYY'),SQLERRM USING ERRCODE='QG015';
      -- Historique ancien non rapproché : la clôture le signale ; il ne bloque pas une saisie.
      WHEN SQLSTATE '55000' THEN NULL;
    END;
    _month:=(_month+interval '1 month')::date;
  END LOOP;
  RETURN NULL;
END $fn$;
-- Lue à chaque mouvement par le contrôle ci-dessus.
CREATE INDEX import_file_allocations_item ON public.import_file_allocations(tenant_id,item_id);
CREATE TRIGGER trg_stock_mov_zz_backdated AFTER INSERT ON public.stock_movements FOR EACH ROW EXECUTE FUNCTION public.guard_backdated_stock_movement();

REVOKE ALL ON FUNCTION public.assign_stock_posting_seq(),public.assign_import_allocation_seq(),public.guard_backdated_stock_movement(),
  public.inventory_month_end_replay(uuid,date,uuid),public.inventory_month_end_snapshot(uuid,date) FROM PUBLIC,anon,authenticated,service_role;
