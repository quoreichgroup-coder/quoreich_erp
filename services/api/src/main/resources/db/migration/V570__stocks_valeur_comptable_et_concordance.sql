-- V570 : Stocks et Grand livre, la valeur du stock est suivie au centime (audit 74, lot A ; S3, S4 et S6 acceptées le 28/12/2026).
--
-- Avant : la valeur du stock était « quantité × coût moyen arrondi ». Elle s'écartait du grand livre après des arrondis ou un
-- stock négatif, ne se comparait qu'à la date du jour, et le passage en inventaire permanent ne disait rien de l'écart créé.
-- Maintenant :
--   1. items.stock_value porte la valeur comptable de l'article ; la sortie qui vide le stock solde le reste d'arrondi.
--   2. Un stock négatif est réévalué par l'entrée qui le couvre.
--   3. La valeur du stock se lit par compte et à toute date passée, en retirant les mouvements postérieurs.
--   4. Le changement de régime d'inventaire passe par une fonction qui écrit la régularisation.

-- ─── 1. Valeur comptable ───
ALTER TABLE public.items ADD COLUMN stock_value numeric(22,2);
COMMENT ON COLUMN public.items.stock_value IS 'Valeur comptable du stock ; vide = quantité × coût moyen, jusqu''au premier mouvement (V570)';
ALTER TABLE public.stock_movements ADD COLUMN book_value numeric(22,2);
COMMENT ON COLUMN public.stock_movements.book_value IS 'Variation signée de la valeur du stock ; vide = quantité × coût unitaire (V570)';
CREATE INDEX stock_movements_tenant_date ON public.stock_movements(tenant_id,movement_date);

SELECT qerp_module_internal.patch_function('public.guard_item_stock_fields()',
$o$COALESCE(NEW.average_cost, 0) <> 0 THEN$o$,
$n$COALESCE(NEW.average_cost, 0) <> 0 OR COALESCE(NEW.stock_value, 0) <> 0 THEN$n$);
SELECT qerp_module_internal.patch_function('public.guard_item_stock_fields()',
$o$OR NEW.average_cost IS DISTINCT FROM OLD.average_cost
$o$,
$n$OR NEW.average_cost IS DISTINCT FROM OLD.average_cost
        OR NEW.stock_value IS DISTINCT FROM OLD.stock_value
$n$);

SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$  _available numeric; _new_qty numeric;$o$,
$n$  _available numeric; _new_qty numeric; _book numeric; _target numeric; _avg numeric;$n$);
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$      IF _new_qty>0 THEN
        UPDATE public.items SET average_cost=round((_item.quantity_on_hand*coalesce(_item.average_cost,0)+_qty*NEW.unit_cost)/_new_qty,4)$o$,
$n$      IF _new_qty>0 THEN
        -- V570 : le reste d'une entrée qui couvre un stock négatif vaut le coût de cette entrée.
        UPDATE public.items SET average_cost=CASE WHEN _item.quantity_on_hand<0 THEN round(NEW.unit_cost,4)
          ELSE round((_item.quantity_on_hand*coalesce(_item.average_cost,0)+_qty*NEW.unit_cost)/_new_qty,4) END$n$);
SELECT qerp_module_internal.patch_function('public.apply_stock_movement()',
$o$    UPDATE public.items SET quantity_on_hand=quantity_on_hand+_qty WHERE id=NEW.item_id;
$o$,
$n$    _avg:=coalesce(_item.average_cost,0);
    _new_qty:=_item.quantity_on_hand+_qty;
    _book:=coalesce(_item.stock_value,round(_item.quantity_on_hand*_avg,2));
    _target:=CASE
      WHEN _new_qty=0 THEN 0
      WHEN _new_qty<0 THEN round(_new_qty*_avg,2)
      WHEN _qty<0 THEN _book-round(_abs*_avg,2)
      WHEN _item.quantity_on_hand<0 THEN round(_new_qty*NEW.unit_cost,2)
      ELSE _book+round(_qty*NEW.unit_cost,2) END;
    UPDATE public.items SET quantity_on_hand=quantity_on_hand+_qty,stock_value=_target WHERE id=NEW.item_id;
    IF _target-_book IS DISTINCT FROM sign(_qty)*coalesce(NEW.total_value,0) THEN
      UPDATE public.stock_movements SET book_value=_target-_book WHERE id=NEW.id;
    END IF;
$n$);

-- L'écriture prend la variation de valeur calculée ci-dessus : le déclencheur d'application passe avant celui de l'écriture.
SELECT qerp_module_internal.patch_function('public.on_stock_movement_je()',
$o$BEGIN
  IF NEW.journal_entry_id IS NOT NULL OR NEW.status <> 'posted' OR _value <= 0 THEN RETURN NEW; END IF;$o$,
$n$  _increase boolean;
BEGIN
  IF NEW.journal_entry_id IS NOT NULL OR NEW.status <> 'posted' THEN RETURN NEW; END IF;
  SELECT COALESCE(m.book_value, sign(NEW.quantity) * _value) INTO _value FROM public.stock_movements m WHERE m.id = NEW.id;
  IF COALESCE(_value, 0) = 0 THEN RETURN NEW; END IF;
  _increase := _value > 0; _value := abs(_value);$n$);
SELECT qerp_module_internal.patch_function('public.on_stock_movement_je()',
$o$  IF _is_in THEN
    INSERT INTO public.journal_lines$o$,
$n$  IF _increase THEN
    INSERT INTO public.journal_lines$n$);

SELECT qerp_module_internal.patch_function('qerp_module_internal.allocate_import_costs(uuid,date)',
$o$                                   + (SELECT sum(to_stock) FROM public.import_file_allocations WHERE import_file_id = _file AND item_id = _i.item_id)) / _i.on_hand, 4)
$o$,
$n$                                   + (SELECT sum(to_stock) FROM public.import_file_allocations WHERE import_file_id = _file AND item_id = _i.item_id)) / _i.on_hand, 4),
             stock_value = COALESCE(stock_value, round(quantity_on_hand * COALESCE(average_cost, 0), 2))
                           + (SELECT sum(to_stock) FROM public.import_file_allocations WHERE import_file_id = _file AND item_id = _i.item_id)
$n$);
SELECT qerp_module_internal.patch_function('public.revalue_receipt_layers(uuid,uuid,text,uuid,numeric,date,text,uuid)',
$o$+_amount)/x.quantity_on_hand,4)
$o$,
$n$+_amount)/x.quantity_on_hand,4),
  stock_value=coalesce(x.stock_value,round(x.quantity_on_hand*coalesce(x.average_cost,0),2))+_amount
$n$);

-- ─── 2. Changements de régime et régularisations ───
CREATE TABLE public.stock_regularisations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
 kind text NOT NULL CHECK (kind IN ('mode_change')),
 permanent boolean NOT NULL,
 effective_date date NOT NULL,
 amount numeric(22,2) NOT NULL DEFAULT 0,
 reason text NOT NULL CHECK (btrim(reason)<>''),
 journal_entry_id uuid REFERENCES public.journal_entries(id),
 created_by uuid,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE public.stock_regularisations IS 'Régularisations du compte de stock : changement de régime d''inventaire (V570)';
CREATE INDEX stock_regularisations_tenant ON public.stock_regularisations(tenant_id,effective_date);
ALTER TABLE public.stock_regularisations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.stock_regularisations FOR SELECT TO authenticated USING (tenant_id=(SELECT public.get_user_tenant_id(auth.uid())));
CREATE POLICY company_module_read ON public.stock_regularisations AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_insert ON public.stock_regularisations AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_update ON public.stock_regularisations AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Inventory'))) WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_delete ON public.stock_regularisations AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Inventory')));
REVOKE ALL ON public.stock_regularisations FROM PUBLIC,anon;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.stock_regularisations FROM authenticated;
GRANT SELECT ON public.stock_regularisations TO authenticated;
SELECT public.install_tenant_isolation_triggers();

INSERT INTO public.gl_transfer_sources(source,module_code) VALUES('stock_regularisation','INVENTORY');
SELECT qerp_module_internal.patch_function('qerp_module_internal.journal_entry_document(uuid)',
$o$      ('grni_ledger', 'journal_entry_id',$o$,
$n$      ('stock_regularisations', 'journal_entry_id', 'une régularisation de stock (Stocks)'),
      ('grni_ledger', 'journal_entry_id',$n$);

-- ─── 3. Valeur du stock par compte, à une date ───
-- Valeur d'aujourd'hui moins les variations datées après _as_of. Le stock en route a son propre compte (V132).
CREATE FUNCTION qerp_module_internal.stock_values_at(_tenant uuid,_as_of date) RETURNS TABLE(account_id uuid,stock_value numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
  WITH i AS (
    SELECT x.id,x.account_set_id,coalesce(x.average_cost,0) AS avg_cost,
           coalesce(x.stock_value,round(coalesce(x.quantity_on_hand,0)*coalesce(x.average_cost,0),2)) AS value
      FROM public.items x WHERE x.tenant_id=_tenant AND coalesce(x.item_type,'stock')='stock'
  ), transit AS (
    SELECT l.item_id,sum(l.quantity_on_hand) FILTER (WHERE w.kind IN ('consolidation','transit')) AS qty,
           coalesce(bool_and(w.kind IN ('consolidation','transit')) FILTER (WHERE l.quantity_on_hand<>0),false) AS only
      FROM public.item_locations l JOIN public.warehouses w ON w.id=l.warehouse_id WHERE l.tenant_id=_tenant GROUP BY l.item_id
  ), parts AS (
    SELECT i.account_set_id,'GOODS_IN_TRANSIT'::text AS role,
           CASE WHEN t.only THEN i.value ELSE round(t.qty*i.avg_cost,2) END AS value
      FROM i JOIN transit t ON t.item_id=i.id WHERE coalesce(t.qty,0)<>0
    UNION ALL
    SELECT i.account_set_id,'INVENTORY',i.value-CASE WHEN coalesce(t.qty,0)=0 THEN 0 WHEN t.only THEN i.value ELSE round(t.qty*i.avg_cost,2) END
      FROM i LEFT JOIN transit t ON t.item_id=i.id
    UNION ALL
    SELECT i.account_set_id,CASE WHEN w.kind IN ('consolidation','transit') THEN 'GOODS_IN_TRANSIT' ELSE 'INVENTORY' END,
           -coalesce(m.book_value,sign(m.quantity)*coalesce(m.total_value,0))
      FROM public.stock_movements m JOIN i ON i.id=m.item_id LEFT JOIN public.warehouses w ON w.id=m.warehouse_id
     WHERE m.tenant_id=_tenant AND m.status='posted' AND m.movement_date>_as_of
    UNION ALL
    SELECT i.account_set_id,'INVENTORY',-v.amount FROM public.stock_revaluations v JOIN i ON i.id=v.item_id
     WHERE v.tenant_id=_tenant AND v.revaluation_date>_as_of
    UNION ALL
    SELECT i.account_set_id,'INVENTORY',-a.to_stock FROM public.import_file_allocations a JOIN public.import_files f ON f.id=a.import_file_id
      JOIN i ON i.id=a.item_id WHERE a.tenant_id=_tenant AND a.to_stock>0 AND f.status IN ('allocated','closed') AND f.allocation_date>_as_of
  ), sums AS (SELECT p.account_set_id,p.role,sum(p.value) AS value FROM parts p GROUP BY 1,2 HAVING sum(p.value)<>0)
  SELECT public.posting_account_for(_tenant,s.role,s.account_set_id),sum(s.value) FROM sums s GROUP BY 1
$fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_values_at(uuid,date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.stock_account_values(_as_of date DEFAULT CURRENT_DATE) RETURNS TABLE(account_id uuid,stock_value numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
  /* company_module_guard : module inactif = aucune ligne */
  SELECT v.account_id,v.stock_value FROM qerp_module_internal.stock_values_at(public.get_user_tenant_id(auth.uid()),_as_of) v
   WHERE public.company_module_active('Inventory')
$fn$;

-- Régime en vigueur à une date : le premier changement postérieur dit le régime d'avant.
CREATE FUNCTION public.stock_permanent_at(_as_of date DEFAULT CURRENT_DATE) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
  /* company_module_guard : lecture d'un réglage de la société de l'appelant */
  SELECT coalesce(
    (SELECT NOT r.permanent FROM public.stock_regularisations r WHERE r.tenant_id=public.get_user_tenant_id(auth.uid())
      AND r.kind='mode_change' AND r.effective_date>_as_of ORDER BY r.effective_date,r.created_at LIMIT 1),
    (SELECT s.auto_je_on_movement FROM public.inventory_settings s WHERE s.tenant_id=public.get_user_tenant_id(auth.uid())),true)
$fn$;

-- Lecture sous les droits de l'appelant pour le grand livre. « Hors module » : écritures sans document auxiliaire.
CREATE FUNCTION public.stock_account_reconciliation(_as_of date DEFAULT CURRENT_DATE)
RETURNS TABLE(account_id uuid,code text,name text,stock_value numeric,ledger numeric,pending numeric,difference numeric,other_entries bigint,other_amount numeric)
LANGUAGE sql STABLE SET search_path=pg_catalog,public AS $fn$
  WITH a AS (
    SELECT public.posting_role_accounts('INVENTORY') AS id UNION SELECT public.posting_role_accounts('GOODS_IN_TRANSIT')
  ), v AS (SELECT x.account_id,x.stock_value FROM public.stock_account_values(_as_of) x
  ), l AS (
    SELECT jl.account_id,sum(jl.debit-jl.credit) FILTER (WHERE e.status IN ('posted','reversed')) AS ledger,
           sum(jl.debit-jl.credit) FILTER (WHERE e.status='pending') AS pending,
           count(DISTINCT e.id) FILTER (WHERE s.source IS NULL) AS n,sum(jl.debit-jl.credit) FILTER (WHERE s.source IS NULL) AS other
      FROM public.journal_lines jl JOIN public.journal_entries e ON e.id=jl.entry_id
      LEFT JOIN public.gl_transfer_sources s ON s.source=e.source
     WHERE e.tenant_id=public.get_user_tenant_id(auth.uid()) AND e.status IN ('posted','reversed','pending') AND e.entry_date<=_as_of
       AND jl.account_id IN (SELECT a.id FROM a) GROUP BY jl.account_id
  )
  SELECT g.id,g.code,g.name,coalesce(v.stock_value,0),coalesce(l.ledger,0),coalesce(l.pending,0),
         coalesce(v.stock_value,0)-coalesce(l.ledger,0)-coalesce(l.pending,0),coalesce(l.n,0),coalesce(l.other,0)
    FROM a JOIN public.gl_accounts g ON g.id=a.id LEFT JOIN v ON v.account_id=a.id LEFT JOIN l ON l.account_id=a.id
   WHERE public.company_module_active('Inventory') AND public.company_module_active('GL')
   ORDER BY g.code
$fn$;
REVOKE ALL ON FUNCTION public.stock_account_values(date),public.stock_permanent_at(date),public.stock_account_reconciliation(date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.stock_account_values(date),public.stock_permanent_at(date),public.stock_account_reconciliation(date) TO authenticated;

-- ─── 4. Concordance du grand livre : comparable à toute date, compte par compte ───
SELECT qerp_module_internal.patch_function('public.gl_subledger_reconciliation_ledgers(date)',
$o$    SELECT 'STK', 'Stock : valeur (quantité × coût moyen) / comptes de stock et de stock en route',
      (SELECT COALESCE(SUM(COALESCE(it.quantity_on_hand, 0) * COALESCE(it.average_cost, 0)), 0) FROM public.items it, t
        WHERE it.tenant_id = t.id AND COALESCE(it.item_type, 'stock') = 'stock'),$o$,
$n$    SELECT 'STK', 'Stock : valeur comptable / comptes de stock et de stock en route',
      (SELECT COALESCE(SUM(v.stock_value), 0) FROM public.stock_account_values(_as_of) v),$n$);
SELECT qerp_module_internal.patch_function('public.gl_subledger_reconciliation_ledgers(date)',
$o$           WHEN _as_of < CURRENT_DATE
             THEN 'La valeur du stock n''est connue qu''au jour : comparez le stock au grand livre à la date du jour (comme SAP MB5L, Sage 300 I/C).'
           ELSE 'Valeur des articles stockés au jour ; grand livre : rôles « Stock » et « Stock en route ».' END
      FROM (SELECT COALESCE((SELECT st.auto_je_on_movement FROM public.inventory_settings st, t WHERE st.tenant_id = t.id), true) AS permanent) perm$o$,
$n$           ELSE 'Valeur des articles stockés à cette date ; grand livre : rôles « Stock » et « Stock en route ».'
             || COALESCE((SELECT ' Écart par compte : ' || string_agg(x.code || ' ' || round(x.difference, 2), ' ; ' ORDER BY x.code) || '.'
                            FROM public.stock_account_reconciliation(_as_of) x, s WHERE abs(x.difference) > s.subledger_tolerance), '') END
      FROM (SELECT public.stock_permanent_at(_as_of) AS permanent) perm$n$);
SELECT qerp_module_internal.patch_function('public.gl_subledger_reconciliation_ledgers(date)',
$o$         CASE WHEN r.area = 'STK' AND (_as_of < CURRENT_DATE OR NOT COALESCE((SELECT st.auto_je_on_movement FROM public.inventory_settings st, t
                     WHERE st.tenant_id = t.id), true)) THEN 'info'$o$,
$n$         CASE WHEN r.area = 'STK' AND NOT public.stock_permanent_at(_as_of) THEN 'info'
              -- Deux comptes de stock dont les écarts se compensent ne concordent pas.
              WHEN r.area = 'STK' AND EXISTS (SELECT 1 FROM public.stock_account_reconciliation(_as_of) x WHERE abs(x.difference) > s.subledger_tolerance)
                THEN 'warning'$n$);

-- ─── 5. Changement de régime d'inventaire ───
CREATE FUNCTION public.guard_stock_accounting_mode() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $fn$
DECLARE _old boolean:=true;
BEGIN
  IF current_user NOT IN ('authenticated','anon','qerp_api') THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' THEN _old:=OLD.auto_je_on_movement;
  -- Un « upsert » passe d'abord ici : la ligne existante sera contrôlée par la mise à jour.
  ELSIF EXISTS(SELECT 1 FROM public.inventory_settings s WHERE s.tenant_id=NEW.tenant_id) THEN RETURN NEW; END IF;
  IF NEW.auto_je_on_movement IS DISTINCT FROM _old AND EXISTS(SELECT 1 FROM public.items i WHERE i.tenant_id=NEW.tenant_id
      AND (coalesce(i.quantity_on_hand,0)<>0 OR coalesce(i.stock_value,0)<>0)) THEN
    RAISE EXCEPTION 'Du stock existe : le régime d''inventaire se change avec son écriture de régularisation' USING ERRCODE='QG015',
      HINT='Stocks → Paramètres → Comptabilité : « Changer de régime ».';
  END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_stock_accounting_mode() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_stock_accounting_mode BEFORE INSERT OR UPDATE ON public.inventory_settings FOR EACH ROW EXECUTE FUNCTION public.guard_stock_accounting_mode();

-- Écriture qui ramène chaque compte de stock à la valeur du stock ; la contrepartie est la variation de stock.
CREATE FUNCTION qerp_module_internal.stock_regularisation_lines(_tenant uuid,_date date)
RETURNS TABLE(account_id uuid,stock_value numeric,ledger numeric,amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
  WITH a AS (
    SELECT t.gl_account_id AS id FROM public.tenant_posting_accounts t WHERE t.tenant_id=_tenant AND t.role_code IN ('INVENTORY','GOODS_IN_TRANSIT')
    UNION SELECT l.gl_account_id FROM public.posting_account_set_lines l WHERE l.tenant_id=_tenant AND l.role_code IN ('INVENTORY','GOODS_IN_TRANSIT')
  ), v AS (SELECT * FROM qerp_module_internal.stock_values_at(_tenant,_date)
  ), g AS (
    SELECT jl.account_id,sum(jl.debit-jl.credit) AS value FROM public.journal_lines jl JOIN public.journal_entries e ON e.id=jl.entry_id
     WHERE e.tenant_id=_tenant AND e.status IN ('posted','reversed','pending') AND e.entry_date<=_date AND jl.account_id IN (SELECT a.id FROM a)
     GROUP BY jl.account_id
  )
  SELECT x.id,coalesce(x.sv,0),coalesce(x.gv,0),coalesce(x.sv,0)-coalesce(x.gv,0) FROM (
    SELECT coalesce(v.account_id,g.account_id) AS id,v.stock_value AS sv,g.value AS gv,v.stock_value IS NOT NULL AND v.account_id IS NULL AS missing
      FROM v FULL JOIN g ON g.account_id=v.account_id) x
   WHERE x.missing OR coalesce(x.sv,0)<>0 OR coalesce(x.gv,0)<>0
$fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_regularisation_lines(uuid,date) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION qerp_module_internal.stock_accounting_mode(_permanent boolean,_date date,_reason text,_apply boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _day date:=coalesce(_date,CURRENT_DATE); _last date; _current boolean;
  _lines jsonb:='[]'; _total numeric:=0; _entry uuid; _label text;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(),'inventory.settings') THEN
    RAISE EXCEPTION 'Droit insuffisant : paramètres des stocks' USING ERRCODE='42501'; END IF;
  IF _permanent IS NULL THEN RAISE EXCEPTION 'Choisir le régime d''inventaire' USING ERRCODE='22023'; END IF;
  IF _apply THEN
    INSERT INTO public.inventory_settings(tenant_id) VALUES(_tenant) ON CONFLICT(tenant_id) DO NOTHING;
    PERFORM 1 FROM public.inventory_settings s WHERE s.tenant_id=_tenant FOR UPDATE;
    PERFORM public.lock_inventory_scope(_tenant,ARRAY(SELECT w.id FROM public.warehouses w WHERE w.tenant_id=_tenant),
      ARRAY(SELECT i.id FROM public.items i WHERE i.tenant_id=_tenant));
  END IF;
  _current:=coalesce((SELECT s.auto_je_on_movement FROM public.inventory_settings s WHERE s.tenant_id=_tenant),true);
  IF _current=_permanent THEN RAISE EXCEPTION 'Ce régime d''inventaire est déjà en vigueur' USING ERRCODE='22023'; END IF;
  IF _day>CURRENT_DATE THEN RAISE EXCEPTION 'La date du changement ne peut pas être future' USING ERRCODE='22023'; END IF;
  _last:=greatest((SELECT max(m.movement_date) FROM public.stock_movements m WHERE m.tenant_id=_tenant AND m.status='posted'),
    (SELECT max(r.effective_date) FROM public.stock_regularisations r WHERE r.tenant_id=_tenant AND r.kind='mode_change'));
  IF _day<_last THEN RAISE EXCEPTION 'Date antérieure au dernier mouvement ou changement de régime : choisissez le % ou une date suivante',to_char(_last,'DD/MM/YYYY')
    USING ERRCODE='22023'; END IF;
  -- De permanent à intermittent, le compte garde la valeur du jour : elle devient le stock initial de l'exercice.
  IF _permanent THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('account_id',l.account_id,'code',g.code,'name',g.name,'stock_value',l.stock_value,
        'ledger',l.ledger,'amount',l.amount) ORDER BY g.code),'[]'),coalesce(sum(l.amount),0) INTO _lines,_total
      FROM qerp_module_internal.stock_regularisation_lines(_tenant,_day) l LEFT JOIN public.gl_accounts g ON g.id=l.account_id;
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(_lines) x WHERE x->>'account_id' IS NULL) THEN
      PERFORM public.require_posting_account(_tenant,'INVENTORY',NULL);
      PERFORM public.require_posting_account(_tenant,'GOODS_IN_TRANSIT',NULL);
      RAISE EXCEPTION 'Un jeu de comptes d''article désigne un compte de stock inactif' USING ERRCODE='QG001'; END IF;
  END IF;
  IF _apply THEN
    IF btrim(coalesce(_reason,''))='' THEN RAISE EXCEPTION 'Indiquer le motif du changement de régime' USING ERRCODE='22023'; END IF;
    PERFORM public.assert_fiscal_period_open(_tenant,_day,'INVENTORY');
    IF EXISTS(SELECT 1 FROM jsonb_array_elements(_lines) x WHERE (x->>'amount')::numeric<>0) THEN
      _entry:=gen_random_uuid(); _label:='Régularisation du stock : passage en inventaire permanent';
      INSERT INTO public.journal_entries(id,tenant_id,entry_number,entry_date,description,source,status,created_by)
      VALUES(_entry,_tenant,'JE-REG-'||to_char(_day,'YYYYMMDD')||'-'||substr(_entry::text,1,8),_day,_label,'stock_regularisation','draft',auth.uid());
      INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description)
      SELECT _entry,(x->>'account_id')::uuid,greatest((x->>'amount')::numeric,0),greatest(-(x->>'amount')::numeric,0),_label
        FROM jsonb_array_elements(_lines) x WHERE (x->>'amount')::numeric<>0;
      IF _total<>0 THEN
        INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description)
        VALUES(_entry,public.require_posting_account(_tenant,'STOCK_VARIATION',NULL),greatest(-_total,0),greatest(_total,0),_label);
      END IF;
      UPDATE public.journal_entries SET status='posted',posted_by=auth.uid(),posted_at=now() WHERE id=_entry;
    END IF;
    UPDATE public.inventory_settings SET auto_je_on_movement=_permanent,updated_at=now() WHERE tenant_id=_tenant;
    INSERT INTO public.stock_regularisations(tenant_id,kind,permanent,effective_date,amount,reason,journal_entry_id,created_by)
    VALUES(_tenant,'mode_change',_permanent,_day,_total,btrim(_reason),_entry,auth.uid());
  END IF;
  RETURN jsonb_build_object('permanent',_permanent,'date',_day,'lines',_lines,'total',_total,'entry_id',_entry,
    'variation_account',(SELECT g.code||' '||g.name FROM public.gl_accounts g WHERE g.id=public.posting_account(_tenant,'STOCK_VARIATION')));
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_accounting_mode(boolean,date,text,boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.preview_stock_accounting_mode(_permanent boolean,_date date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.stock_accounting_mode($1,$2,NULL,false); END $fn$;
CREATE FUNCTION public.set_stock_accounting_mode(_permanent boolean,_date date,_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.stock_accounting_mode($1,$2,$3,true); END $fn$;
REVOKE ALL ON FUNCTION public.preview_stock_accounting_mode(boolean,date),public.set_stock_accounting_mode(boolean,date,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.preview_stock_accounting_mode(boolean,date),public.set_stock_accounting_mode(boolean,date,text) TO authenticated;
