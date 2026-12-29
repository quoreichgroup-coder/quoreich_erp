-- V573 : Stocks et Grand livre, clôture comptable du stock (audit 74, lot D ; S5 et S7 acceptées le 28/12/2026, constat T19).
--
-- 1. T19 : la part du stock en route (381) était déduite du coût moyen de la société, alors que chaque entrée était passée à son propre
--    coût. Elle est maintenant suivie : chaque écriture déplace exactement ce que la concordance montre, compte par compte.
-- 2. S5 : en inventaire intermittent, l'écriture de clôture (stock initial annulé, stock final constaté) est proposée depuis la
--    clôture de stock figée, puis passée après validation. La clôture de l'exercice signale ou refuse son absence, au choix.
-- 3. S7 : dépréciation par article (valeur comptable moins valeur de réalisation), ajustée à chaque clôture par dotation ou reprise.
--    Aucun compte n'est prérempli : seule la classe 39 a été vérifiée dans une source, la société choisit les autres.
-- Aucun historique n'est réécrit : la part en route d'un article déjà en stock est reprise telle qu'elle était montrée.

-- ─── 1. Part du stock en route, suivie ───
ALTER TABLE public.items ADD COLUMN transit_value numeric(22,2);
COMMENT ON COLUMN public.items.transit_value IS 'Part de stock_value en dépôt de regroupement ou de transit (381) ; vide = pas encore suivie (V573)';
ALTER TABLE public.stock_movements ADD COLUMN transit_value numeric(22,2);
COMMENT ON COLUMN public.stock_movements.transit_value IS
  'Part de la variation portée par le stock en route ; vide = tout le montant si le dépôt est en route, zéro sinon (V573)';

-- Colonne tenue par la base, comme quantité, coût moyen et valeur.
CREATE FUNCTION public.guard_item_transit_value() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
BEGIN
  IF current_user IN ('authenticated','anon','qerp_api') AND NEW.transit_value IS DISTINCT FROM (CASE WHEN TG_OP='UPDATE' THEN OLD.transit_value END) THEN
    RAISE EXCEPTION 'La valeur du stock en route est calculée par les mouvements de stock' USING ERRCODE='QG015'; END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_item_transit_value() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_item_transit_value BEFORE INSERT OR UPDATE ON public.items FOR EACH ROW EXECUTE FUNCTION public.guard_item_transit_value();

-- Quantité en route et valeur correspondante d'un article, avant une opération. À appeler article verrouillé.
CREATE FUNCTION qerp_module_internal.stock_transit(_tenant uuid,_item uuid,OUT qty numeric,OUT value numeric)
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $fn$
DECLARE _i public.items%ROWTYPE; _layers numeric; _layered numeric; _total numeric;
BEGIN
  SELECT * INTO _i FROM public.items i WHERE i.tenant_id=_tenant AND i.id=_item;
  SELECT coalesce(sum(l.quantity_on_hand),0) INTO qty FROM public.item_locations l JOIN public.warehouses w ON w.id=l.warehouse_id
   WHERE l.tenant_id=_tenant AND l.item_id=_item AND w.kind IN ('consolidation','transit');
  IF _i.transit_value IS NOT NULL THEN value:=_i.transit_value; RETURN; END IF;
  _total:=coalesce(_i.stock_value,round(_i.quantity_on_hand*coalesce(_i.average_cost,0),2));
  IF qty=0 THEN value:=0; RETURN; END IF;
  IF qty=_i.quantity_on_hand THEN value:=_total; RETURN; END IF;
  IF _i.valuation_method='FIFO' THEN
    SELECT coalesce(sum(l.qty_remaining*l.cost_in),0),coalesce(sum(l.qty_remaining),0) INTO _layers,_layered
      FROM public.stock_valuation_layers l JOIN public.warehouses w ON w.id=l.warehouse_id
     WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.qty_remaining>0 AND w.kind IN ('consolidation','transit');
    value:=round(_layers+(qty-_layered)*coalesce(_i.average_cost,0),2);
  ELSE value:=round(qty*coalesce(_i.average_cost,0),2); END IF;
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_transit(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$_fifo boolean; _cost numeric:=0;$o$,
$n$_fifo boolean; _route boolean; _tq numeric; _tv numeric; _tq2 numeric; _tv2 numeric; _sq numeric; _sq2 numeric; _cost numeric:=0;$n$);
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$  IF NOT coalesce(_paired,false) THEN
$o$,
$n$  IF NOT coalesce(_paired,false) THEN
    SELECT x.qty,x.value INTO _tq,_tv FROM qerp_module_internal.stock_transit(NEW.tenant_id,NEW.item_id) x;
$n$);
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$    UPDATE public.items SET quantity_on_hand=quantity_on_hand+_qty,stock_value=_target WHERE id=NEW.item_id;
$o$,
$n$    -- V573 : part en route (381). Une entrée la touche à son coût ; une sortie reprend le coût moyen de son propre côté, et l'écart
    -- avec le coût moyen de la société passe de l'autre côté : chaque compte se vide avec son stock.
    _route:=public.warehouse_stock_role(NEW.warehouse_id)='GOODS_IN_TRANSIT';
    _sq:=_item.quantity_on_hand-_tq; _tq2:=_tq+CASE WHEN _route THEN _qty ELSE 0 END; _sq2:=_new_qty-_tq2;
    IF _tq2=0 THEN _tv2:=0;
    ELSIF _sq2=0 THEN _tv2:=_target;
    ELSIF _fifo THEN
      SELECT round(coalesce(sum(l.qty_remaining*l.cost_in),0)+(_tq2-coalesce(sum(l.qty_remaining),0))*_avg,2) INTO _tv2
        FROM public.stock_valuation_layers l JOIN public.warehouses w ON w.id=l.warehouse_id
       WHERE l.tenant_id=NEW.tenant_id AND l.item_id=NEW.item_id AND l.qty_remaining>0 AND w.kind IN ('consolidation','transit');
    ELSIF _route AND _qty>0 AND _tq>=0 AND _item.quantity_on_hand>=0 THEN _tv2:=_tv+_target-_book;
    ELSIF _route AND _qty<0 AND _tq2>0 THEN _tv2:=round(_tv*_tq2/_tq,2);
    ELSIF NOT _route AND _qty>0 AND _sq>=0 THEN _tv2:=_tv;
    ELSIF NOT _route AND _qty<0 AND _sq2>0 THEN _tv2:=_target-round((_book-_tv)*_sq2/_sq,2);
    ELSE _tv2:=round(_tq2*(SELECT coalesce(i.average_cost,0) FROM public.items i WHERE i.id=NEW.item_id),2); END IF;
    UPDATE public.items SET quantity_on_hand=quantity_on_hand+_qty,stock_value=_target,transit_value=_tv2 WHERE id=NEW.item_id;
    IF _tv2-_tv IS DISTINCT FROM (CASE WHEN _route THEN _target-_book ELSE 0 END) THEN
      UPDATE public.stock_movements SET transit_value=_tv2-_tv WHERE id=NEW.id; END IF;
$n$);

-- Écriture d'un mouvement : la part en route sur 381, le reste sur 311, la contrepartie inchangée.
SELECT qerp_module_internal.patch_function('public.on_stock_movement_je()',
$o$  _increase boolean;
$o$,
$n$  _increase boolean;
  _split numeric; _other uuid;
$n$);
SELECT qerp_module_internal.patch_function('public.on_stock_movement_je()',
$o$  UPDATE public.journal_entries SET status = 'posted', posted_by = NEW.created_by, posted_at = now() WHERE id = _entry_id;$o$,
$n$  -- V573 : ce que ce mouvement déplace entre le stock en magasin et le stock en route (T19).
  SELECT m.transit_value - CASE WHEN public.warehouse_stock_role(m.warehouse_id) = 'GOODS_IN_TRANSIT'
      THEN COALESCE(m.book_value, sign(m.quantity) * COALESCE(m.total_value, 0)) ELSE 0 END INTO _split FROM public.stock_movements m WHERE m.id = NEW.id;
  IF COALESCE(_split, 0) <> 0 THEN
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    SELECT _entry_id, public.require_posting_account(NEW.tenant_id, r.role, public.item_account_set(NEW.item_id)), greatest(r.amount, 0), greatest(-r.amount, 0),
           'Répartition du coût entre magasin et stock en route'
      FROM (VALUES ('GOODS_IN_TRANSIT', _split), ('INVENTORY', -_split)) r(role, amount);
  END IF;

  UPDATE public.journal_entries SET status = 'posted', posted_by = NEW.created_by, posted_at = now() WHERE id = _entry_id;$n$);

-- Transfert entre magasin et stock en route : le montant déplacé est celui du côté de départ, et le vide quand il se vide.
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$_unit numeric; _fifo boolean;
$o$,
$n$_unit numeric; _fifo boolean; _crossing boolean; _route boolean; _tq numeric; _tv numeric; _side numeric; _side_qty numeric;
$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$  PERFORM public.assert_fiscal_period_open(_tenant,_date,'INVENTORY');
$o$,
$n$  PERFORM public.assert_fiscal_period_open(_tenant,_date,'INVENTORY');
  _route:=public.warehouse_stock_role(_from)='GOODS_IN_TRANSIT';
  _crossing:=_route IS DISTINCT FROM (public.warehouse_stock_role(_to)='GOODS_IN_TRANSIT');
  SELECT x.qty,x.value INTO _tq,_tv FROM qerp_module_internal.stock_transit(_tenant,_item) x;
$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$  PERFORM set_config('qerp.stock_transfer_pair',_id::text,true);$o$,
$n$  IF _crossing THEN
    _side:=CASE WHEN _route THEN _tv ELSE coalesce(_i.stock_value,round(_i.quantity_on_hand*coalesce(_i.average_cost,0),2))-_tv END;
    _side_qty:=CASE WHEN _route THEN _tq ELSE _i.quantity_on_hand-_tq END;
    IF _side_qty=_qty THEN _value:=_side;
    ELSIF _fifo THEN
      SELECT _side-round(coalesce(sum(l.qty_remaining*l.cost_in),0)+(_side_qty-_qty-coalesce(sum(l.qty_remaining),0))*coalesce(_i.average_cost,0),2) INTO _value
        FROM public.stock_valuation_layers l LEFT JOIN public.warehouses w ON w.id=l.warehouse_id
       WHERE l.tenant_id=_tenant AND l.item_id=_item AND l.qty_remaining>0 AND (coalesce(w.kind,'') IN ('consolidation','transit'))=_route;
    ELSIF _side_qty>_qty THEN _value:=round(_side*_qty/_side_qty,2);
    END IF;
    _value:=greatest(round(_value,2),0);
    UPDATE public.items SET transit_value=_tv+CASE WHEN _route THEN -_value ELSE _value END WHERE id=_item;
  END IF;
  PERFORM set_config('qerp.stock_transfer_pair',_id::text,true);$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$CASE WHEN _fifo THEN -_value END$o$,$n$CASE WHEN _fifo OR _crossing THEN -_value END$n$);
SELECT qerp_module_internal.patch_function('public.inventory_transfer_pair(uuid,uuid,uuid,uuid,numeric,date,text)',
$o$CASE WHEN _fifo THEN _value END);$o$,$n$CASE WHEN _fifo OR _crossing THEN _value END);$n$);

-- Valeur par compte à une date : part suivie, moins les variations postérieures.
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_values_at(uuid,date)',
$o$    SELECT x.id,x.account_set_id,$o$,$n$    SELECT x.id,x.account_set_id,x.transit_value AS tracked,$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_values_at(uuid,date)',
$o$           CASE WHEN t.only THEN i.value ELSE round(coalesce(c.value,t.qty*i.avg_cost),2) END AS value
      FROM i JOIN transit t ON t.item_id=i.id LEFT JOIN layers c ON c.item_id=i.id WHERE coalesce(t.qty,0)<>0
    UNION ALL
    SELECT i.account_set_id,'INVENTORY',i.value-CASE WHEN coalesce(t.qty,0)=0$o$,
$n$           CASE WHEN i.tracked IS NOT NULL THEN i.tracked WHEN t.only THEN i.value ELSE round(coalesce(c.value,t.qty*i.avg_cost),2) END AS value
      FROM i LEFT JOIN transit t ON t.item_id=i.id LEFT JOIN layers c ON c.item_id=i.id WHERE i.tracked IS NOT NULL OR coalesce(t.qty,0)<>0
    UNION ALL
    SELECT i.account_set_id,'INVENTORY',i.value-CASE WHEN i.tracked IS NOT NULL THEN i.tracked WHEN coalesce(t.qty,0)=0$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_values_at(uuid,date)',
$o$    SELECT i.account_set_id,CASE WHEN w.kind IN ('consolidation','transit') THEN 'GOODS_IN_TRANSIT' ELSE 'INVENTORY' END,
           -coalesce(m.book_value,sign(m.quantity)*coalesce(m.total_value,0))
      FROM public.stock_movements m JOIN i ON i.id=m.item_id LEFT JOIN public.warehouses w ON w.id=m.warehouse_id
$o$,
$n$    SELECT i.account_set_id,z.role,-z.amount
      FROM public.stock_movements m JOIN i ON i.id=m.item_id LEFT JOIN public.warehouses w ON w.id=m.warehouse_id
      CROSS JOIN LATERAL (SELECT coalesce(m.book_value,sign(m.quantity)*coalesce(m.total_value,0)) AS b) v
      CROSS JOIN LATERAL (SELECT coalesce(m.transit_value,CASE WHEN w.kind IN ('consolidation','transit') THEN v.b ELSE 0 END) AS t) p
      CROSS JOIN LATERAL (VALUES ('GOODS_IN_TRANSIT',p.t),('INVENTORY',v.b-p.t)) z(role,amount)
$n$);

-- Reprise du stock de départ : 311 et 381 reçoivent la valeur du fichier pour leurs dépôts, quelle que soit la méthode.
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_opening(date,text,jsonb,boolean)',
$o$          CASE WHEN (SELECT z.valuation_method FROM public.items z WHERE z.id=x.item_id)='FIFO'
            THEN coalesce(sum(x.value) FILTER (WHERE public.warehouse_stock_role(x.warehouse_id)='GOODS_IN_TRANSIT'),0) END AS route_layers$o$,
$n$          coalesce(sum(x.value) FILTER (WHERE public.warehouse_stock_role(x.warehouse_id)='GOODS_IN_TRANSIT'),0) AS route_layers$n$);

-- ─── 2. Droit et réglages ───
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
  ('inventory.valuation_close','inventory','valuation_close','Passer les écritures de clôture du stock (variation, dépréciation)');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code)
  SELECT r,'inventory.valuation_close' FROM unnest(ARRAY['admin','accountant']) r ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
  SELECT r.id,'inventory.valuation_close' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin','accountant') ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

ALTER TABLE public.inventory_settings
  ADD COLUMN closing_entry_control text NOT NULL DEFAULT 'warn' CHECK (closing_entry_control IN ('off','warn','block')),
  ADD COLUMN realisable_basis text NOT NULL DEFAULT 'manual' CHECK (realisable_basis IN ('manual','selling_price')),
  ADD COLUMN realisable_selling_cost_pct numeric(5,2) NOT NULL DEFAULT 0 CHECK (realisable_selling_cost_pct BETWEEN 0 AND 100);
COMMENT ON COLUMN public.inventory_settings.closing_entry_control IS
  'Inventaire intermittent, clôture d''exercice sans écriture de stock : off = ignorée, warn = signalée, block = refusée (V573)';
COMMENT ON COLUMN public.inventory_settings.realisable_basis IS
  'Valeur de réalisation : manual = saisie par article ; selling_price = prix de vente moins frais, à défaut de saisie (V573)';

INSERT INTO public.posting_roles(code,label,module,description,expected_prefixes,open_items,optional,account_types) VALUES
  ('STOCK_WRITEDOWN','Dépréciation des stocks','STK','Crédité quand la valeur de réalisation passe sous la valeur comptable',ARRAY['39'],false,true,ARRAY['asset']),
  ('STOCK_WRITEDOWN_EXPENSE','Dotation pour dépréciation des stocks','STK','Débité de la hausse de la dépréciation à la clôture ; compte à choisir avec le comptable',ARRAY['6'],false,true,ARRAY['expense']),
  ('STOCK_WRITEDOWN_INCOME','Reprise sur dépréciation des stocks','STK','Crédité de la baisse de la dépréciation à la clôture ; compte à choisir avec le comptable',ARRAY['7'],false,true,ARRAY['revenue']);
INSERT INTO public.posting_role_set_kinds(kind,role_code,control) VALUES
  ('item','STOCK_WRITEDOWN',false),('item','STOCK_WRITEDOWN_EXPENSE',false),('item','STOCK_WRITEDOWN_INCOME',false);

-- ─── 3. Écriture de clôture en inventaire intermittent ───
ALTER TABLE public.stock_regularisations DROP CONSTRAINT stock_regularisations_kind_check;
ALTER TABLE public.stock_regularisations ADD CONSTRAINT stock_regularisations_kind_check CHECK (kind IN ('mode_change','period_stock')),
  ADD COLUMN detail jsonb;
COMMENT ON TABLE public.stock_regularisations IS 'Régularisations du compte de stock : changement de régime (V570), clôture en inventaire intermittent (V573)';

CREATE FUNCTION qerp_module_internal.stock_closing_date(_tenant uuid,_period text) RETURNS date
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $fn$
DECLARE _day date;
BEGIN
  IF _period IS NULL OR _period!~'^\d{4}-(0[1-9]|1[0-2])$' THEN RAISE EXCEPTION 'Période invalide : format AAAA-MM attendu' USING ERRCODE='22023'; END IF;
  _day:=(to_date(_period||'-01','YYYY-MM-DD')+interval '1 month - 1 day')::date;
  IF NOT EXISTS(SELECT 1 FROM public.inventory_period_closes c WHERE c.tenant_id=_tenant AND c.period=_period) THEN
    RAISE EXCEPTION 'Clôturez d''abord le stock de % : l''écriture part du stock figé',_period USING ERRCODE='QG015'; END IF;
  RETURN _day;
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_closing_date(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

-- Compte de variation d'un compte de stock : celui de son jeu de comptes s'il est unique, sinon celui de la société.
CREATE FUNCTION qerp_module_internal.stock_variation_account(_tenant uuid,_account uuid) RETURNS uuid
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,public AS $fn$
DECLARE _found uuid[];
BEGIN
  SELECT array_agg(DISTINCT v.gl_account_id) INTO _found FROM public.posting_account_set_lines l
    JOIN public.posting_account_set_lines v ON v.tenant_id=l.tenant_id AND v.set_id=l.set_id AND v.role_code='STOCK_VARIATION'
   WHERE l.tenant_id=_tenant AND l.gl_account_id=_account AND l.role_code IN ('INVENTORY','GOODS_IN_TRANSIT');
  IF cardinality(_found)=1 AND NOT EXISTS(SELECT 1 FROM public.tenant_posting_accounts t WHERE t.tenant_id=_tenant AND t.gl_account_id=_account
      AND t.role_code IN ('INVENTORY','GOODS_IN_TRANSIT')) THEN RETURN _found[1]; END IF;
  RETURN public.require_posting_account(_tenant,'STOCK_VARIATION',NULL);
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_variation_account(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION qerp_module_internal.stock_closing_entry(_period text,_apply boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _day date; _lines jsonb; _opening numeric; _closing numeric; _frozen numeric; _entry uuid; _label text; _done boolean;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(),'inventory.valuation_close') THEN
    RAISE EXCEPTION 'Droit insuffisant : écritures de clôture du stock' USING ERRCODE='42501'; END IF;
  IF _apply THEN PERFORM 1 FROM public.inventory_settings s WHERE s.tenant_id=_tenant FOR UPDATE; END IF;
  _day:=qerp_module_internal.stock_closing_date(_tenant,_period);
  IF public.stock_permanent_at(_day) THEN
    RAISE EXCEPTION 'Inventaire permanent au % : chaque mouvement a déjà son écriture',to_char(_day,'DD/MM/YYYY') USING ERRCODE='QG015'; END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('account_id',l.account_id,'code',g.code,'name',g.name,'opening',l.ledger,'closing',l.stock_value,
      'variation_id',v.id,'variation',(SELECT x.code||' '||x.name FROM public.gl_accounts x WHERE x.id=v.id)) ORDER BY g.code),'[]'),
      coalesce(sum(l.ledger),0),coalesce(sum(l.stock_value),0)
    INTO _lines,_opening,_closing
    FROM qerp_module_internal.stock_regularisation_lines(_tenant,_day) l LEFT JOIN public.gl_accounts g ON g.id=l.account_id
    CROSS JOIN LATERAL (SELECT CASE WHEN l.account_id IS NULL THEN NULL ELSE qerp_module_internal.stock_variation_account(_tenant,l.account_id) END AS id) v;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(_lines) x WHERE x->>'account_id' IS NULL) THEN
    PERFORM public.require_posting_account(_tenant,'INVENTORY',NULL);
    PERFORM public.require_posting_account(_tenant,'GOODS_IN_TRANSIT',NULL);
    RAISE EXCEPTION 'Un jeu de comptes d''article désigne un compte de stock inactif' USING ERRCODE='QG001'; END IF;
  SELECT c.total_value INTO _frozen FROM public.inventory_period_closes c WHERE c.tenant_id=_tenant AND c.period=_period;
  _done:=NOT EXISTS(SELECT 1 FROM jsonb_array_elements(_lines) x WHERE (x->>'opening')::numeric<>(x->>'closing')::numeric);
  IF _apply THEN
    IF _done THEN RAISE EXCEPTION 'Rien à passer : les comptes de stock portent déjà le stock du %',to_char(_day,'DD/MM/YYYY') USING ERRCODE='QG015'; END IF;
    IF EXISTS(SELECT 1 FROM public.stock_regularisations r WHERE r.tenant_id=_tenant AND r.effective_date>_day) THEN
      RAISE EXCEPTION 'Une régularisation du stock existe après le % : elle partait de l''ancien solde',to_char(_day,'DD/MM/YYYY') USING ERRCODE='QG015'; END IF;
    _entry:=gen_random_uuid(); _label:='Stock au '||to_char(_day,'DD/MM/YYYY')||' : inventaire intermittent';
    INSERT INTO public.journal_entries(id,tenant_id,entry_number,entry_date,description,source,status,created_by)
    VALUES(_entry,_tenant,'JE-STKC-'||replace(_period,'-','')||'-'||substr(_entry::text,1,8),_day,_label,'stock_regularisation','draft',auth.uid());
    -- Présentation usuelle : le stock initial est annulé, puis le stock final constaté.
    INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description)
    SELECT _entry,z.account,greatest(z.amount,0),greatest(-z.amount,0),z.text FROM jsonb_array_elements(_lines) WITH ORDINALITY x(l,n)
      CROSS JOIN LATERAL (VALUES
        (1,(l->>'variation_id')::uuid,(l->>'opening')::numeric,'Annulation du stock initial'),(2,(l->>'account_id')::uuid,-(l->>'opening')::numeric,'Annulation du stock initial'),
        (3,(l->>'account_id')::uuid,(l->>'closing')::numeric,'Constatation du stock final'),(4,(l->>'variation_id')::uuid,-(l->>'closing')::numeric,'Constatation du stock final')
      ) z(k,account,amount,text) WHERE z.amount<>0 ORDER BY x.n,z.k;
    UPDATE public.journal_entries SET status='posted',posted_by=auth.uid(),posted_at=now() WHERE id=_entry;
    INSERT INTO public.stock_regularisations(tenant_id,kind,permanent,effective_date,amount,reason,journal_entry_id,created_by,detail)
    VALUES(_tenant,'period_stock',false,_day,_closing-_opening,_label,_entry,auth.uid(),_lines);
  END IF;
  RETURN jsonb_build_object('period',_period,'date',_day,'lines',_lines,'opening',_opening,'closing',_closing,'variation',_closing-_opening,
    'frozen',_frozen,'up_to_date',_done OR _apply,'entry_id',_entry);
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_closing_entry(text,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- Clôture d'exercice : absence de l'écriture de stock en inventaire intermittent. NULL = rien à dire.
CREATE FUNCTION public.stock_closing_entry_missing(_day date) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
  /* company_module_guard : module inactif = aucun contrôle */
  SELECT s.closing_entry_control FROM public.inventory_settings s
   WHERE s.tenant_id=public.get_user_tenant_id(auth.uid()) AND s.closing_entry_control<>'off' AND public.company_module_active('Inventory')
     AND NOT public.stock_permanent_at(_day)
     AND EXISTS(SELECT 1 FROM qerp_module_internal.stock_regularisation_lines(s.tenant_id,_day) l WHERE l.amount<>0)
$fn$;
REVOKE ALL ON FUNCTION public.stock_closing_entry_missing(date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.stock_closing_entry_missing(date) TO authenticated;
SELECT qerp_module_internal.patch_function('public.fiscal_year_close_preview(uuid)',
$o$'draft_entries', _drafts,$o$,
$n$'draft_entries', _drafts,
    'stock_entry_missing', public.stock_closing_entry_missing(_fy.end_date),$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.close_fiscal_year(uuid)',
$o$  SELECT COALESCE((SELECT s.post_result_entry FROM$o$,
$n$  -- V573 : inventaire intermittent sans écriture de stock, selon le réglage de la société.
  IF public.stock_closing_entry_missing(_fy.end_date) = 'block' THEN
    RAISE EXCEPTION 'L''exercice % se clôture en inventaire intermittent sans écriture de stock au % : passez-la dans Stocks → Contrôle, ou changez le réglage des stocks',
      _fy.code, to_char(_fy.end_date, 'DD/MM/YYYY') USING ERRCODE = 'QG003';
  END IF;

  SELECT COALESCE((SELECT s.post_result_entry FROM$n$);

-- ─── 4. Dépréciation des stocks ───
CREATE TABLE public.item_realisable_values (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.items(id) ON DELETE CASCADE,
  value_date date NOT NULL,
  unit_value numeric(22,6) CHECK (unit_value>=0),
  reason text NOT NULL CHECK (btrim(reason)<>''),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  seq bigint GENERATED ALWAYS AS IDENTITY
);
COMMENT ON TABLE public.item_realisable_values IS 'Valeur nette de réalisation par article et par date ; la dernière saisie l''emporte ; valeur vide = saisie retirée (V573)';
CREATE INDEX item_realisable_values_item ON public.item_realisable_values(tenant_id,item_id,value_date DESC,seq DESC);
CREATE INDEX item_realisable_values_item_fk ON public.item_realisable_values(item_id);
CREATE TABLE public.stock_writedown_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  period text NOT NULL,
  effective_date date NOT NULL,
  required numeric(22,2) NOT NULL,
  increase numeric(22,2) NOT NULL,
  decrease numeric(22,2) NOT NULL,
  journal_entry_id uuid REFERENCES public.journal_entries(id),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  seq bigint GENERATED ALWAYS AS IDENTITY
);
COMMENT ON TABLE public.stock_writedown_runs IS 'Ajustements de la dépréciation des stocks, une écriture par ajustement (V573)';
CREATE INDEX stock_writedown_runs_tenant ON public.stock_writedown_runs(tenant_id,seq DESC);
CREATE INDEX stock_writedown_runs_entry ON public.stock_writedown_runs(journal_entry_id);
CREATE TABLE public.stock_writedown_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES public.stock_writedown_runs(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.items(id),
  quantity numeric NOT NULL,
  book_value numeric(22,2) NOT NULL,
  unit_value numeric(22,6),
  basis text,
  previous numeric(22,2) NOT NULL,
  required numeric(22,2) NOT NULL,
  account_id uuid REFERENCES public.gl_accounts(id)
);
COMMENT ON TABLE public.stock_writedown_lines IS 'Dépréciation par article à chaque ajustement (V573)';
CREATE INDEX stock_writedown_lines_run ON public.stock_writedown_lines(run_id);
CREATE INDEX stock_writedown_lines_item ON public.stock_writedown_lines(item_id);
CREATE INDEX stock_writedown_lines_account ON public.stock_writedown_lines(account_id);
DO $do$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['item_realisable_values','stock_writedown_runs','stock_writedown_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',_t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id=(SELECT public.get_user_tenant_id(auth.uid())))',_t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Inventory'')))',_t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Inventory'')))',_t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Inventory''))) WITH CHECK ((SELECT public.company_module_active(''Inventory'')))',_t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Inventory'')))',_t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',_t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated',_t);
  END LOOP;
END $do$;
SELECT public.install_tenant_isolation_triggers();
INSERT INTO public.gl_transfer_sources(source,module_code) VALUES('stock_writedown','INVENTORY');
SELECT qerp_module_internal.patch_function('qerp_module_internal.journal_entry_document(uuid)',
$o$      ('stock_regularisations', 'journal_entry_id',$o$,
$n$      ('stock_writedown_runs', 'journal_entry_id', 'un ajustement de la dépréciation des stocks (Stocks : corrigez la valeur de réalisation et relancez)'),
      ('stock_regularisations', 'journal_entry_id',$n$);

CREATE FUNCTION qerp_module_internal.save_realisable_values(_rows jsonb,_date date,_reason text) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _n integer;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(),'inventory.valuation_close') THEN
    RAISE EXCEPTION 'Droit insuffisant : écritures de clôture du stock' USING ERRCODE='42501'; END IF;
  IF btrim(coalesce(_reason,''))='' THEN RAISE EXCEPTION 'Indiquer la justification de la valeur de réalisation' USING ERRCODE='22023'; END IF;
  IF _date IS NULL OR _date>CURRENT_DATE THEN RAISE EXCEPTION 'La date de la valeur de réalisation ne peut pas être future' USING ERRCODE='22023'; END IF;
  IF jsonb_typeof(_rows) IS DISTINCT FROM 'array' OR jsonb_array_length(_rows)=0 THEN RAISE EXCEPTION 'Aucune valeur à enregistrer' USING ERRCODE='22023'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_to_recordset(_rows) r(item_id uuid,unit_value numeric) LEFT JOIN public.items i ON i.id=r.item_id AND i.tenant_id=_tenant AND i.item_type='stock'
     WHERE i.id IS NULL OR r.unit_value<0) THEN RAISE EXCEPTION 'Article inconnu ou valeur négative' USING ERRCODE='QG015'; END IF;
  INSERT INTO public.item_realisable_values(tenant_id,item_id,value_date,unit_value,reason,created_by)
  SELECT _tenant,r.item_id,_date,r.unit_value,btrim(_reason),auth.uid() FROM jsonb_to_recordset(_rows) r(item_id uuid,unit_value numeric);
  GET DIAGNOSTICS _n=ROW_COUNT; RETURN _n;
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.save_realisable_values(jsonb,date,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION qerp_module_internal.stock_writedown(_period text,_apply boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _day date; _s public.inventory_settings%ROWTYPE; _currency text; _last public.stock_writedown_runs%ROWTYPE;
  _lines jsonb; _required numeric; _up numeric; _down numeric; _moves boolean; _run uuid; _entry uuid; _label text; _tracked numeric; _ledger numeric;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(),'inventory.valuation_close') THEN
    RAISE EXCEPTION 'Droit insuffisant : écritures de clôture du stock' USING ERRCODE='42501'; END IF;
  IF _apply THEN
    INSERT INTO public.inventory_settings(tenant_id) VALUES(_tenant) ON CONFLICT(tenant_id) DO NOTHING;
    PERFORM 1 FROM public.inventory_settings s WHERE s.tenant_id=_tenant FOR UPDATE; END IF;
  _day:=qerp_module_internal.stock_closing_date(_tenant,_period);
  SELECT * INTO _s FROM public.inventory_settings s WHERE s.tenant_id=_tenant;
  SELECT t.currency INTO _currency FROM public.tenants t WHERE t.id=_tenant;
  SELECT * INTO _last FROM public.stock_writedown_runs r WHERE r.tenant_id=_tenant ORDER BY r.seq DESC LIMIT 1;
  IF _last.effective_date>_day THEN
    RAISE EXCEPTION 'La dépréciation est déjà ajustée au % : reprenez à partir de cette clôture',to_char(_last.effective_date,'DD/MM/YYYY') USING ERRCODE='QG015'; END IF;
  WITH frozen AS (
    SELECT x.item_id,x.qty,x.value FROM public.inventory_period_closes c,jsonb_to_recordset(c.snapshot->'lines') x(item_id uuid,qty numeric,value numeric)
     WHERE c.tenant_id=_tenant AND c.period=_period
  ), prior AS (SELECT l.item_id,l.required,l.account_id FROM public.stock_writedown_lines l WHERE l.run_id=_last.id AND l.required<>0
  ), base AS (
    SELECT i.id,i.code,i.name,i.unit,i.account_set_id,coalesce(f.qty,0) AS qty,coalesce(f.value,0) AS value,coalesce(p.required,0) AS previous,p.account_id AS old_account,
           CASE WHEN m.unit_value IS NOT NULL THEN m.unit_value
                WHEN _s.realisable_basis='selling_price' AND i.selling_price>0 AND coalesce(i.sales_price_currency,_currency)=_currency
                  THEN round(i.selling_price*(1-_s.realisable_selling_cost_pct/100),6) END AS unit_value,
           m.unit_value IS NOT NULL AS typed,m.reason
      FROM frozen f FULL JOIN prior p ON p.item_id=f.item_id JOIN public.items i ON i.id=coalesce(f.item_id,p.item_id) AND i.tenant_id=_tenant
      LEFT JOIN LATERAL (SELECT v.unit_value,v.reason FROM public.item_realisable_values v WHERE v.tenant_id=_tenant AND v.item_id=i.id AND v.value_date<=_day
        ORDER BY v.value_date DESC,v.seq DESC LIMIT 1) m ON true
  ), calc AS (
    SELECT b.*,CASE WHEN b.unit_value IS NULL OR b.qty<=0 THEN 0 ELSE greatest(0,round(b.value-b.qty*b.unit_value,2)) END AS required FROM base b
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('item_id',c.id,'code',c.code,'name',c.name,'unit',c.unit,'set_id',c.account_set_id,'quantity',trim_scale(c.qty),
      'book_value',c.value,'unit_value',trim_scale(c.unit_value),'basis',CASE WHEN c.typed THEN 'manual' WHEN c.unit_value IS NOT NULL THEN 'selling_price' END,'reason',c.reason,
      'previous',c.previous,'required',c.required,'old_account',c.old_account,'account',a.id) ORDER BY c.code),'[]'),
      coalesce(sum(c.required),0),coalesce(sum(greatest(c.required-c.previous,0)),0),coalesce(sum(greatest(c.previous-c.required,0)),0),
      coalesce(bool_or(c.required<>c.previous OR (c.required<>0 AND c.old_account IS DISTINCT FROM a.id)),false)
    INTO _lines,_required,_up,_down,_moves FROM calc c
    CROSS JOIN LATERAL (SELECT public.posting_account_for(_tenant,'STOCK_WRITEDOWN',c.account_set_id) AS id) a;
  -- Solde des comptes de dépréciation comparé à ce qui est suivi ici : une reprise d'ancien logiciel ou une écriture manuelle se voit.
  SELECT coalesce(sum(l.required),0) INTO _tracked FROM public.stock_writedown_lines l WHERE l.run_id=_last.id;
  SELECT coalesce(sum(l.credit-l.debit),0) INTO _ledger FROM public.journal_lines l JOIN public.journal_entries e ON e.id=l.entry_id
   WHERE e.tenant_id=_tenant AND e.status IN ('posted','reversed','pending') AND e.entry_date<=_day AND l.account_id IN (
     SELECT t.gl_account_id FROM public.tenant_posting_accounts t WHERE t.tenant_id=_tenant AND t.role_code='STOCK_WRITEDOWN'
     UNION SELECT z.gl_account_id FROM public.posting_account_set_lines z WHERE z.tenant_id=_tenant AND z.role_code='STOCK_WRITEDOWN');
  IF _apply THEN
    IF NOT _moves THEN RAISE EXCEPTION 'Rien à passer : la dépréciation est à jour au %',to_char(_day,'DD/MM/YYYY') USING ERRCODE='QG015'; END IF;
    _run:=gen_random_uuid(); _entry:=gen_random_uuid(); _label:='Dépréciation des stocks au '||to_char(_day,'DD/MM/YYYY');
    INSERT INTO public.journal_entries(id,tenant_id,entry_number,entry_date,description,source,status,created_by)
    VALUES(_entry,_tenant,'JE-DEPS-'||replace(_period,'-','')||'-'||substr(_entry::text,1,8),_day,_label,'stock_writedown','draft',auth.uid());
    INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description)
    WITH l AS (SELECT * FROM jsonb_to_recordset(_lines) x(set_id uuid,previous numeric,required numeric,old_account uuid,account uuid)
    ), parts AS (
      SELECT 1 AS k,public.require_posting_account(_tenant,'STOCK_WRITEDOWN_EXPENSE',l.set_id) AS account,l.required-l.previous AS amount,'Dotation' AS text FROM l WHERE l.required>l.previous
      UNION ALL SELECT 4,public.require_posting_account(_tenant,'STOCK_WRITEDOWN_INCOME',l.set_id),l.required-l.previous,'Reprise' FROM l WHERE l.required<l.previous
      UNION ALL SELECT 2,l.old_account,l.previous,'Dépréciation antérieure' FROM l WHERE l.previous<>0
      UNION ALL SELECT 2,public.require_posting_account(_tenant,'STOCK_WRITEDOWN',l.set_id),-l.required,'Dépréciation constatée' FROM l WHERE l.required<>0
    ), net AS (SELECT p.k,p.account,sum(p.amount) AS amount,CASE p.k WHEN 1 THEN 'Dotation' WHEN 4 THEN 'Reprise' ELSE 'Dépréciation' END AS text FROM parts p GROUP BY 1,2,4 HAVING sum(p.amount)<>0)
    SELECT _entry,n.account,greatest(n.amount,0),greatest(-n.amount,0),_label||' : '||n.text FROM net n ORDER BY n.k,n.account;
    UPDATE public.journal_entries SET status='posted',posted_by=auth.uid(),posted_at=now() WHERE id=_entry;
    INSERT INTO public.stock_writedown_runs(id,tenant_id,period,effective_date,required,increase,decrease,journal_entry_id,created_by)
    VALUES(_run,_tenant,_period,_day,_required,_up,_down,_entry,auth.uid());
    INSERT INTO public.stock_writedown_lines(tenant_id,run_id,item_id,quantity,book_value,unit_value,basis,previous,required,account_id)
    SELECT _tenant,_run,x.item_id,x.quantity,x.book_value,x.unit_value,x.basis,x.previous,x.required,CASE WHEN x.required<>0 THEN x.account END
      FROM jsonb_to_recordset(_lines) x(item_id uuid,quantity numeric,book_value numeric,unit_value numeric,basis text,previous numeric,required numeric,account uuid)
     WHERE x.previous<>0 OR x.required<>0;
  END IF;
  RETURN jsonb_build_object('period',_period,'date',_day,'basis',coalesce(_s.realisable_basis,'manual'),'lines',_lines,'required',_required,'increase',_up,'decrease',_down,
    'up_to_date',_apply OR NOT _moves,'unexplained',CASE WHEN _apply THEN 0 ELSE _ledger-_tracked END,'entry_id',_entry,
    'missing_accounts',(SELECT coalesce(jsonb_agg(r.label ORDER BY r.code),'[]') FROM public.posting_roles r WHERE r.code IN ('STOCK_WRITEDOWN','STOCK_WRITEDOWN_EXPENSE','STOCK_WRITEDOWN_INCOME')
      AND public.posting_account_for(_tenant,r.code,NULL) IS NULL));
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_writedown(text,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- ─── 5. Fonctions publiques ───
CREATE FUNCTION public.preview_stock_closing_entry(_period text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.stock_closing_entry($1,false); END $fn$;
CREATE FUNCTION public.post_stock_closing_entry(_period text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.stock_closing_entry($1,true); END $fn$;
CREATE FUNCTION public.preview_stock_writedown(_period text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.stock_writedown($1,false); END $fn$;
CREATE FUNCTION public.post_stock_writedown(_period text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.stock_writedown($1,true); END $fn$;
CREATE FUNCTION public.save_item_realisable_values(_rows jsonb,_date date,_reason text) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.save_realisable_values($1,$2,$3); END $fn$;
REVOKE ALL ON FUNCTION public.preview_stock_closing_entry(text),public.post_stock_closing_entry(text),public.preview_stock_writedown(text),public.post_stock_writedown(text),
  public.save_item_realisable_values(jsonb,date,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.preview_stock_closing_entry(text),public.post_stock_closing_entry(text),public.preview_stock_writedown(text),public.post_stock_writedown(text),
  public.save_item_realisable_values(jsonb,date,text) TO authenticated;
