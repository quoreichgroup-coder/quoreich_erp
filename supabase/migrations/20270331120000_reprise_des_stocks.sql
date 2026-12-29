-- V571 : reprise des stocks par fichier (audit 74, lot B ; S1 acceptée le 28/12/2026).
--
-- Avant : le stock de départ se saisissait par des ajustements, et chaque ajustement passait en variation de stock (603) :
-- le résultat de l'exercice portait la valeur du stock de l'ancien logiciel.
-- Maintenant : un fichier (article, dépôt, quantité, coût ou valeur, lot, série, emplacement) est contrôlé et montré, puis repris
-- en entier ou pas du tout. Les mouvements « stock initial » ne passent jamais au résultat :
--   * sans compte de contrepartie (réglage par défaut), la valeur est déjà dans les soldes d'ouverture : aucune écriture ;
--   * avec un compte de bilan choisi par la société, une seule écriture : comptes de stock contre ce compte.
-- La concordance avec le grand livre est calculée compte par compte à la date de reprise, avant et après.

-- ─── 1. Droit, réglages, lots ───
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
  ('inventory.opening_import','inventory','opening_import','Reprendre le stock de départ par fichier');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code)
  SELECT r,'inventory.opening_import' FROM unnest(ARRAY['admin','accountant','inventory_manager']) r ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
  SELECT r.id,'inventory.opening_import' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin','accountant','inventory_manager')
  ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

ALTER TABLE public.inventory_settings
  ADD COLUMN opening_counterpart_account_id uuid REFERENCES public.gl_accounts(id),
  ADD COLUMN opening_concordance text NOT NULL DEFAULT 'warn' CHECK (opening_concordance IN ('off','warn','block'));
COMMENT ON COLUMN public.inventory_settings.opening_counterpart_account_id IS
  'Compte de bilan crédité par la reprise des stocks ; vide = valeur déjà dans les soldes d''ouverture, aucune écriture (V571)';
COMMENT ON COLUMN public.inventory_settings.opening_concordance IS
  'Écart entre le stock repris et le grand livre : off = non contrôlé, warn = signalé, block = reprise refusée (V571)';

CREATE FUNCTION public.guard_stock_opening_account() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE _a public.gl_accounts%ROWTYPE;
BEGIN
  IF NEW.opening_counterpart_account_id IS NULL
     OR (TG_OP='UPDATE' AND NEW.opening_counterpart_account_id IS NOT DISTINCT FROM OLD.opening_counterpart_account_id) THEN RETURN NEW; END IF;
  SELECT * INTO _a FROM public.gl_accounts g WHERE g.id=NEW.opening_counterpart_account_id AND g.tenant_id=NEW.tenant_id;
  IF NOT FOUND OR NOT _a.is_active OR coalesce(_a.is_header,false) THEN
    RAISE EXCEPTION 'Compte de contrepartie de la reprise des stocks introuvable, inactif ou de regroupement' USING ERRCODE='QG015'; END IF;
  IF _a.account_type NOT IN ('asset','liability','equity') THEN
    RAISE EXCEPTION 'Le compte % est un compte de résultat : la reprise des stocks se fait contre un compte de bilan',_a.code USING ERRCODE='QG015'; END IF;
  IF EXISTS(SELECT 1 FROM public.tenant_posting_accounts t WHERE t.tenant_id=NEW.tenant_id AND t.gl_account_id=_a.id AND t.role_code IN ('INVENTORY','GOODS_IN_TRANSIT'))
     OR EXISTS(SELECT 1 FROM public.posting_account_set_lines l WHERE l.tenant_id=NEW.tenant_id AND l.gl_account_id=_a.id AND l.role_code IN ('INVENTORY','GOODS_IN_TRANSIT')) THEN
    RAISE EXCEPTION 'Le compte % est un compte de stock : choisissez un autre compte de bilan',_a.code USING ERRCODE='QG015'; END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_stock_opening_account() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_stock_opening_account BEFORE INSERT OR UPDATE ON public.inventory_settings
  FOR EACH ROW EXECUTE FUNCTION public.guard_stock_opening_account();

CREATE TABLE public.stock_opening_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  batch_number text NOT NULL,
  cutoff_date date NOT NULL,
  file_name text,
  status text NOT NULL DEFAULT 'imported' CHECK (status IN ('imported','cancelled')),
  line_count integer NOT NULL,
  item_count integer NOT NULL,
  total_value numeric(22,2) NOT NULL,
  counterpart_account_id uuid REFERENCES public.gl_accounts(id),
  journal_entry_id uuid REFERENCES public.journal_entries(id),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by uuid,
  cancelled_at timestamptz,
  cancel_reason text,
  cancel_entry_id uuid REFERENCES public.journal_entries(id),
  UNIQUE (tenant_id,batch_number)
);
CREATE INDEX stock_opening_batches_entry ON public.stock_opening_batches(journal_entry_id) WHERE journal_entry_id IS NOT NULL;
CREATE INDEX stock_opening_batches_cancel_entry ON public.stock_opening_batches(cancel_entry_id) WHERE cancel_entry_id IS NOT NULL;
CREATE INDEX stock_movements_opening ON public.stock_movements(reference_id) WHERE reference_type='stock_opening';
ALTER TABLE public.stock_opening_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.stock_opening_batches FOR SELECT TO authenticated USING (tenant_id=(SELECT public.get_user_tenant_id(auth.uid())));
CREATE POLICY company_module_read ON public.stock_opening_batches AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_insert ON public.stock_opening_batches AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_update ON public.stock_opening_batches AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Inventory'))) WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_delete ON public.stock_opening_batches AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Inventory')));
REVOKE ALL ON public.stock_opening_batches FROM PUBLIC,anon;
REVOKE INSERT,UPDATE,DELETE,TRUNCATE ON public.stock_opening_batches FROM authenticated;
GRANT SELECT ON public.stock_opening_batches TO authenticated;
SELECT public.install_tenant_isolation_triggers();

INSERT INTO public.gl_transfer_sources(source,module_code) VALUES('stock_opening','INVENTORY');
-- Avant les mouvements, qui portent la même écriture : le message doit nommer le lot à annuler.
SELECT qerp_module_internal.patch_function('qerp_module_internal.journal_entry_document(uuid)',
$o$      ('stock_movements', 'journal_entry_id',$o$,
$n$      ('stock_opening_batches', 'journal_entry_id', 'une reprise du stock de départ (Stocks)'),
      ('stock_opening_batches', 'cancel_entry_id', 'l''annulation d''une reprise du stock de départ (Stocks)'),
      ('stock_movements', 'journal_entry_id',$n$);

-- L'annulation d'une reprise vient du module : elle ne compte pas parmi les écritures passées hors des Stocks.
SELECT qerp_module_internal.patch_function('public.stock_account_reconciliation(date)',
$o$LEFT JOIN public.gl_transfer_sources s ON s.source=e.source
$o$,
$n$LEFT JOIN public.gl_transfer_sources s ON s.source=CASE WHEN e.source='reversal'
        AND EXISTS(SELECT 1 FROM public.stock_opening_batches b WHERE b.cancel_entry_id=e.id) THEN 'stock_opening' ELSE e.source END
$n$);

-- ─── 2. Le stock initial n'est ni une variation de stock, ni une consommation ───
SELECT qerp_module_internal.patch_function('public.on_stock_movement_je()',
$o$  IF NEW.movement_type LIKE 'transfer%' THEN RETURN NEW; END IF;$o$,
$n$  IF NEW.movement_type LIKE 'transfer%' THEN RETURN NEW; END IF;
  -- V571 : la reprise passe sa propre écriture, ou aucune si la valeur vient des soldes d'ouverture.
  IF NEW.reference_type = 'stock_opening' THEN RETURN NEW; END IF;$n$);
SELECT qerp_module_internal.patch_function(p.oid::regprocedure,
$o$m.movement_type NOT IN ('adjustment','adjust_in','adjust_out')$o$,$n$m.movement_type NOT IN ('adjustment','adjust_in','adjust_out','opening')$n$)
  FROM pg_proc p WHERE p.proname='inventory_cycle_ranked_items' AND p.pronamespace='public'::regnamespace;
DO $views$
DECLARE _v text; _def text; _new text;
BEGIN
  FOREACH _v IN ARRAY ARRAY['inventory_abc_view','inventory_slow_moving_view','inventory_turnover_view'] LOOP
    _def:=pg_get_viewdef(('public.'||_v)::regclass);
    _new:=replace(_def,'''transfer''::text','''transfer''::text, ''opening''::text');
    IF _new=_def THEN RAISE EXCEPTION 'Vue % : liste des mouvements hors consommation introuvable',_v; END IF;
    EXECUTE format('CREATE OR REPLACE VIEW public.%I WITH (security_invoker=on) AS %s',_v,_new);
  END LOOP;
END $views$;

-- La date des soldes du grand livre sert à proposer celle du stock.
SELECT qerp_module_internal.patch_function('public.gl_opening_reference()',
$o$public.has_permission(auth.uid(), 'ar.opening_import')$o$,
$n$public.has_permission(auth.uid(), 'ar.opening_import') OR public.has_permission(auth.uid(), 'inventory.opening_import')$n$);
SELECT qerp_module_internal.patch_function('public.gl_opening_reference()',
$o$ou des créances (ar.opening_import), ou$o$,$n$, des créances (ar.opening_import) ou du stock (inventory.opening_import), ou$n$);

-- ─── 3. Contrôle et reprise d'un fichier (aperçu et reprise : même calcul) ───
CREATE FUNCTION qerp_module_internal.stock_opening(_cutoff date,_file_name text,_rows jsonb,_apply boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE
  _tenant uuid:=public.get_user_tenant_id(auth.uid()); _s public.inventory_settings%ROWTYPE; _gl boolean; _counter public.gl_accounts%ROWTYPE;
  _anomalies jsonb; _todo jsonb; _skipped integer; _count integer; _items integer; _total numeric; _accounts jsonb:='[]'; _tol numeric;
  _mode text; _concordant boolean; _batch uuid; _entry uuid; _number text; _label text; _result jsonb;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(),'inventory.opening_import') THEN
    RAISE EXCEPTION 'Droit insuffisant : reprendre le stock de départ par fichier' USING ERRCODE='42501'; END IF;
  IF _cutoff IS NULL THEN RAISE EXCEPTION 'Date de reprise obligatoire' USING ERRCODE='QG015'; END IF;
  IF _cutoff>CURRENT_DATE THEN RAISE EXCEPTION 'La date de reprise ne peut pas être future' USING ERRCODE='QG015'; END IF;
  IF _rows IS NULL OR jsonb_typeof(_rows)<>'array' OR jsonb_array_length(_rows)=0 THEN
    RAISE EXCEPTION 'Aucune ligne à reprendre' USING ERRCODE='QG015'; END IF;
  IF jsonb_array_length(_rows)>2000 THEN
    RAISE EXCEPTION 'Au plus 2 000 lignes par fichier : découpez-le, sans répartir un même article sur deux fichiers' USING ERRCODE='QG015'; END IF;
  PERFORM public.assert_fiscal_period_open(_tenant,_cutoff,'INVENTORY');
  IF _apply THEN
    PERFORM pg_advisory_xact_lock(hashtext('stock_opening_batches'),hashtext(_tenant::text));
    PERFORM public.lock_inventory_scope(_tenant,ARRAY(SELECT w.id FROM public.warehouses w WHERE w.tenant_id=_tenant),
      ARRAY(SELECT i.id FROM public.items i WHERE i.tenant_id=_tenant AND lower(i.code) IN (SELECT lower(btrim(e.value->>'item')) FROM jsonb_array_elements(_rows) e)));
  END IF;
  SELECT * INTO _s FROM public.inventory_settings s WHERE s.tenant_id=_tenant;

  WITH src AS (
    SELECT e.ord,coalesce(CASE WHEN e.value->>'line' ~ '^\d{1,9}$' THEN (e.value->>'line')::integer END,e.ord::integer) AS line,
      nullif(btrim(e.value->>'item'),'') AS item,nullif(btrim(e.value->>'warehouse'),'') AS depot,nullif(btrim(e.value->>'bin'),'') AS bin,
      nullif(btrim(e.value->>'batch'),'') AS lot,nullif(btrim(e.value->>'expiry_date'),'') AS expiry,nullif(btrim(e.value->>'unit'),'') AS unit,
      (SELECT array_agg(btrim(x)) FROM regexp_split_to_table(e.value->>'serials','[;,\n]') x WHERE btrim(x)<>'') AS serials,
      nullif(btrim(e.value->>'quantity'),'') AS qty_raw,nullif(btrim(e.value->>'unit_cost'),'') AS cost_raw,nullif(btrim(e.value->>'value'),'') AS value_raw
    FROM jsonb_array_elements(_rows) WITH ORDINALITY e(value,ord)
  ), nums AS (
    SELECT s.*,CASE WHEN s.qty_raw ~ '^-?\d{1,15}(\.\d+)?$' THEN s.qty_raw::numeric END AS qty,
      CASE WHEN s.cost_raw ~ '^-?\d{1,15}(\.\d+)?$' THEN s.cost_raw::numeric END AS cost,
      CASE WHEN s.value_raw ~ '^-?\d{1,17}(\.\d+)?$' THEN s.value_raw::numeric END AS val,
      (s.expiry IS NOT NULL AND NOT (s.expiry ~ '^\d{4}-\d{2}-\d{2}$' AND pg_input_is_valid(s.expiry,'date'))) AS expiry_bad
    FROM src s
  ), found AS (
    SELECT n.*,i.id AS item_id,i.code,i.unit AS item_unit,i.status AS item_status,coalesce(i.item_type,'stock') AS item_type,i.tracking_mode,
      i.quantity_on_hand AS on_hand,i.account_set_id,w.id AS warehouse_id,w.matches,wh.code AS depot_code,wh.status AS depot_status,wh.purpose,wh.bin_managed,
      b.id AS bin_id,count(*) OVER (PARTITION BY i.id,w.id,upper(n.bin),upper(n.lot) ORDER BY n.ord) AS rang
    FROM nums n
    LEFT JOIN LATERAL (SELECT x.* FROM public.items x WHERE x.tenant_id=_tenant AND lower(x.code)=lower(n.item) ORDER BY x.code=n.item DESC LIMIT 1) i ON true
    -- Dépôt par code, sinon par nom ; absent du fichier : dépôt habituel de l'article, de la société, ou dépôt par défaut.
    LEFT JOIN LATERAL (
      SELECT min(x.id::text)::uuid AS id,count(*) AS matches FROM public.warehouses x WHERE x.tenant_id=_tenant AND CASE
        WHEN n.depot IS NULL THEN x.id=coalesce(i.default_warehouse_id,_s.default_warehouse_id,
          (SELECT y.id FROM public.warehouses y WHERE y.tenant_id=_tenant AND y.is_default AND y.status='active' ORDER BY y.code LIMIT 1))
        WHEN EXISTS(SELECT 1 FROM public.warehouses y WHERE y.tenant_id=_tenant AND lower(y.code)=lower(n.depot)) THEN lower(x.code)=lower(n.depot)
        ELSE lower(btrim(x.name))=lower(n.depot) END) w ON true
    LEFT JOIN public.warehouses wh ON wh.id=w.id AND w.matches=1
    LEFT JOIN LATERAL (SELECT z.id FROM public.warehouse_bins z WHERE z.tenant_id=_tenant AND z.warehouse_id=wh.id AND z.active
      AND upper(z.code)=upper(n.bin) ORDER BY z.code=n.bin DESC LIMIT 1) b ON n.bin IS NOT NULL
  ), opened AS (
    -- Lignes déjà reprises, groupées une fois par article : le rejeu d'un gros fichier reste rapide.
    SELECT m.item_id,min(o.batch_number) AS batch_number,jsonb_agg(jsonb_build_object('depot',m.warehouse_id,'bin',m.bin_id,'lot',upper(k.batch_number),
        'qty',m.quantity,'value',m.total_value)) AS lines
      FROM public.stock_opening_batches o JOIN public.stock_movements m ON m.reference_type='stock_opening' AND m.reference_id=o.id AND m.quantity>0
      LEFT JOIN public.stock_batches k ON k.id=m.batch_id
     WHERE o.tenant_id=_tenant AND o.status='imported' GROUP BY m.item_id
  ), valued AS (
    SELECT f.*,CASE WHEN f.val IS NOT NULL AND f.qty>0 THEN f.val/f.qty ELSE f.cost END AS unit_cost,
      o.batch_number AS taken,o.lines AS taken_lines,
      EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.item_id=f.item_id AND m.reference_type IS DISTINCT FROM 'stock_opening') AS moved
    FROM found f LEFT JOIN opened o ON o.item_id=f.item_id
  ), judged AS (
    SELECT v.*,CASE
      WHEN v.item IS NULL OR v.qty_raw IS NULL THEN 'Article et quantité sont obligatoires'
      WHEN v.cost_raw IS NULL AND v.value_raw IS NULL THEN 'Coût unitaire ou valeur obligatoire (0 pour un article sans valeur)'
      WHEN v.qty IS NULL THEN format('Quantité « %s » illisible',v.qty_raw)
      WHEN v.cost_raw IS NOT NULL AND v.cost IS NULL THEN format('Coût unitaire « %s » illisible',v.cost_raw)
      WHEN v.value_raw IS NOT NULL AND v.val IS NULL THEN format('Valeur « %s » illisible',v.value_raw)
      WHEN v.expiry_bad THEN format('Date de péremption « %s » illisible : écrire jj/mm/aaaa',v.expiry)
      WHEN v.item_id IS NULL THEN format('Article « %s » inconnu : créez-le d''abord dans le catalogue',v.item)
      WHEN v.item_type<>'stock' THEN format('L''article %s n''est pas géré en stock',v.code)
      WHEN v.item_status<>'active' THEN format('L''article %s est inactif',v.code)
      WHEN v.unit IS NOT NULL AND lower(v.unit)<>lower(btrim(coalesce(v.item_unit,''))) THEN
        format('Unité « %s » : l''article %s est géré en « %s », convertissez la quantité et le coût',v.unit,v.code,v.item_unit)
      WHEN v.matches=0 AND v.depot IS NULL THEN 'Dépôt obligatoire : aucun dépôt par défaut n''est défini'
      WHEN v.matches=0 THEN format('Dépôt « %s » inconnu',v.depot)
      WHEN v.matches>1 THEN format('Dépôt « %s » ambigu : utilisez son code',v.depot)
      WHEN v.depot_status<>'active' THEN format('Le dépôt %s est inactif',v.depot_code)
      WHEN v.purpose<>'stock' THEN format('Le dépôt %s garde des équipements, pas du stock',v.depot_code)
      WHEN v.qty<=0 THEN 'La quantité doit être positive (une ligne à zéro s''enlève du fichier)'
      WHEN v.qty<>round(v.qty,2) THEN format('Quantité « %s » : au plus 2 décimales',v.qty_raw)
      WHEN v.cost<0 OR v.val<0 THEN 'Le coût et la valeur ne peuvent pas être négatifs'
      WHEN v.cost IS NOT NULL AND v.val IS NOT NULL AND abs(v.val-v.qty*v.cost)>greatest(1,v.qty*0.005) THEN
        format('Valeur %s différente de quantité × coût (%s)',v.value_raw,round(v.qty*v.cost,2))
      WHEN v.bin IS NOT NULL AND NOT v.bin_managed THEN format('Le dépôt %s n''est pas géré par emplacement',v.depot_code)
      WHEN v.bin IS NOT NULL AND v.bin_id IS NULL THEN format('Emplacement « %s » inconnu ou inactif dans le dépôt %s',v.bin,v.depot_code)
      WHEN (v.lot IS NOT NULL OR v.expiry IS NOT NULL) AND v.tracking_mode<>'batch' THEN format('L''article %s n''est pas suivi par lot',v.code)
      WHEN v.expiry IS NOT NULL AND v.lot IS NULL THEN 'Une date de péremption demande un numéro de lot'
      WHEN v.serials IS NOT NULL AND v.tracking_mode<>'serial' THEN format('L''article %s n''est pas suivi par numéro de série',v.code)
      WHEN v.tracking_mode='serial' AND v.qty<>trunc(v.qty) THEN format('Article %s suivi par numéro de série : quantité entière obligatoire',v.code)
      WHEN v.serials IS NOT NULL AND (cardinality(v.serials)<>v.qty OR (SELECT count(DISTINCT upper(x)) FROM unnest(v.serials) x)<>v.qty) THEN
        format('Il faut %s numéros de série distincts, le fichier en donne %s',v.qty_raw,(SELECT count(DISTINCT upper(x)) FROM unnest(v.serials) x))
      WHEN v.rang>1 THEN format('Article %s en double pour le dépôt %s : regroupez les lignes',v.code,v.depot_code)
      WHEN v.taken IS NULL AND (v.moved OR coalesce(v.on_hand,0)<>0) THEN
        format('L''article %s a déjà du stock ou des mouvements : passez par un ajustement ou un inventaire',v.code)
      END AS error
    FROM valued v
  ), checked AS (
    -- Lot ou emplacement absent du fichier : la base l'a choisi, il ne compte pas comme une différence.
    SELECT j.*,j.error IS NULL AND j.taken IS NOT NULL AND EXISTS(
        SELECT 1 FROM jsonb_to_recordset(j.taken_lines) l(depot uuid,bin uuid,lot text,qty numeric,value numeric)
         WHERE l.depot=j.warehouse_id AND l.qty=j.qty AND l.value=round(j.qty*j.unit_cost,2)
           AND (j.bin_id IS NULL OR l.bin=j.bin_id) AND (j.lot IS NULL OR l.lot=upper(j.lot))) AS same
    FROM judged j
  ), final AS (
    SELECT c.*,coalesce(c.error,CASE WHEN c.taken IS NOT NULL AND NOT c.same THEN
        format('Article %s déjà repris dans le lot %s : annulez ce lot pour le reprendre autrement',c.code,c.taken) END) AS message
    FROM checked c
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object('line',f.line,'message',f.message) ORDER BY f.ord) FILTER (WHERE f.message IS NOT NULL),'[]'),
    count(*) FILTER (WHERE f.same),
    coalesce(jsonb_agg(jsonb_build_object('ord',f.ord,'item_id',f.item_id,'set_id',f.account_set_id,'warehouse_id',f.warehouse_id,'bin_id',f.bin_id,'lot',f.lot,
      'expiry',f.expiry,'serials',to_jsonb(f.serials),'qty',f.qty,'cost',f.unit_cost,'value',round(f.qty*f.unit_cost,2)) ORDER BY f.ord)
      FILTER (WHERE f.message IS NULL AND NOT f.same),'[]'),
    count(*) FILTER (WHERE f.message IS NULL AND NOT f.same),count(DISTINCT f.item_id) FILTER (WHERE f.message IS NULL AND NOT f.same),
    coalesce(sum(round(f.qty*f.unit_cost,2)) FILTER (WHERE f.message IS NULL AND NOT f.same),0)
  INTO _anomalies,_skipped,_todo,_count,_items,_total FROM final f;

  _result:=jsonb_build_object('ok',jsonb_array_length(_anomalies)=0,'anomalies',_anomalies,'lines',_count,'items',_items,'skipped',_skipped,'total',_total,'batch_id',NULL);
  IF jsonb_array_length(_anomalies)>0 OR _count=0 THEN RETURN _result; END IF;

  -- ─── Comptes : valeur reprise, solde du grand livre et écart à la date de reprise ───
  _gl:=public.company_module_active('GL');
  IF _s.opening_counterpart_account_id IS NOT NULL THEN
    IF NOT _gl THEN RAISE EXCEPTION 'Une contrepartie est choisie pour la reprise des stocks, mais le module Grand livre n''est pas actif' USING ERRCODE='QG001'; END IF;
    SELECT * INTO _counter FROM public.gl_accounts g WHERE g.id=_s.opening_counterpart_account_id AND g.tenant_id=_tenant AND g.is_active AND NOT coalesce(g.is_header,false);
    IF NOT FOUND THEN RAISE EXCEPTION 'Compte de contrepartie de la reprise des stocks inactif : choisissez-en un autre dans les paramètres des stocks' USING ERRCODE='QG001'; END IF;
  END IF;
  _mode:=CASE WHEN _gl THEN coalesce(_s.opening_concordance,'warn') ELSE 'off' END;
  IF _counter.id IS NOT NULL OR _mode<>'off' THEN
    SELECT coalesce((SELECT c.subledger_tolerance FROM public.gl_control_settings c WHERE c.tenant_id=_tenant),0) INTO _tol;
    WITH it AS (
      SELECT x.item_id,x.set_id,sum(x.qty) AS qty,sum(x.value) AS value,coalesce(sum(x.qty) FILTER (WHERE public.warehouse_stock_role(x.warehouse_id)='GOODS_IN_TRANSIT'),0) AS route
        FROM jsonb_to_recordset(_todo) x(item_id uuid,warehouse_id uuid,set_id uuid,qty numeric,value numeric) GROUP BY 1,2
    ), t AS (
      -- Un article n'a qu'un coût moyen, tous dépôts confondus : sa valeur se partage entre stock et stock en route à ce coût.
      SELECT public.require_posting_account(_tenant,p.role,p.set_id) AS account_id,sum(p.value) AS value FROM (
        SELECT i.set_id,'GOODS_IN_TRANSIT'::text AS role,CASE WHEN i.route=i.qty THEN i.value ELSE round(i.route*round(i.value/i.qty,4),2) END AS value FROM it i WHERE i.route>0
        UNION ALL
        SELECT i.set_id,'INVENTORY',i.value-CASE WHEN i.route=0 THEN 0 ELSE round(i.route*round(i.value/i.qty,4),2) END FROM it i WHERE i.route<i.qty
      ) p GROUP BY 1
    ), r AS (SELECT * FROM qerp_module_internal.stock_regularisation_lines(_tenant,_cutoff)
    ), j AS (
      SELECT coalesce(t.account_id,r.account_id) AS account_id,coalesce(t.value,0) AS taken,coalesce(r.stock_value,0) AS stock,coalesce(r.ledger,0) AS ledger
        FROM t FULL JOIN r ON r.account_id=t.account_id
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('account_id',j.account_id,'code',g.code,'name',g.name,'taken',j.taken,'stock',j.stock,'ledger',j.ledger,
        'gap',j.stock+j.taken-j.ledger-CASE WHEN _counter.id IS NULL THEN 0 ELSE j.taken END) ORDER BY g.code),'[]')
      INTO _accounts FROM j LEFT JOIN public.gl_accounts g ON g.id=j.account_id;
    _concordant:=NOT EXISTS(SELECT 1 FROM jsonb_array_elements(_accounts) a WHERE abs((a->>'gap')::numeric)>_tol);
    -- Le stock est déjà dans les soldes d'ouverture : une écriture de plus le compterait deux fois.
    IF _counter.id IS NOT NULL AND EXISTS(SELECT 1 FROM public.journal_lines l JOIN public.journal_entries e ON e.id=l.entry_id
        WHERE e.tenant_id=_tenant AND e.source='opening_balance' AND e.status='posted' AND e.entry_date<=_cutoff
          AND l.account_id IN (SELECT (a->>'account_id')::uuid FROM jsonb_array_elements(_accounts) a) AND l.debit<>l.credit) THEN
      RAISE EXCEPTION 'Les soldes d''ouverture portent déjà la valeur du stock : videz le compte de contrepartie dans les paramètres des stocks, sinon elle serait comptée deux fois' USING ERRCODE='QG015'; END IF;
  END IF;
  _result:=_result||jsonb_build_object('accounts',_accounts,'concordance',_mode,'concordant',_concordant,
    'counterpart',CASE WHEN _counter.id IS NULL THEN NULL ELSE jsonb_build_object('code',_counter.code,'name',_counter.name) END);
  IF NOT _apply THEN RETURN _result; END IF;

  -- ─── Reprise ───
  _batch:=gen_random_uuid();
  SELECT format('REPS-%s-%s',to_char(_cutoff,'YYYYMMDD'),count(*)+1) INTO _number FROM public.stock_opening_batches b WHERE b.tenant_id=_tenant AND b.cutoff_date=_cutoff;
  INSERT INTO public.stock_opening_batches(id,tenant_id,batch_number,cutoff_date,file_name,line_count,item_count,total_value,counterpart_account_id,journal_entry_id,created_by)
  VALUES(_batch,_tenant,_number,_cutoff,nullif(btrim(_file_name),''),_count,_items,_total,_counter.id,NULL,auth.uid());
  INSERT INTO public.stock_batches(tenant_id,item_id,batch_number,expiry_date)
  SELECT DISTINCT ON (x.item_id,upper(x.lot)) _tenant,x.item_id,x.lot,x.expiry FROM jsonb_to_recordset(_todo) x(item_id uuid,lot text,expiry date)
   WHERE x.lot IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.stock_batches k WHERE k.tenant_id=_tenant AND k.item_id=x.item_id AND upper(k.batch_number)=upper(x.lot))
   ORDER BY x.item_id,upper(x.lot),x.expiry;
  INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,bin_id,batch_id,serial_numbers,movement_date,
    reference_type,reference_id,document_number,created_by,status,reason)
  SELECT _tenant,x.item_id,'opening',x.qty,x.cost,x.warehouse_id,x.bin_id,
    (SELECT k.id FROM public.stock_batches k WHERE x.lot IS NOT NULL AND k.tenant_id=_tenant AND k.item_id=x.item_id AND upper(k.batch_number)=upper(x.lot) ORDER BY k.created_at LIMIT 1),
    x.serials,_cutoff,'stock_opening',_batch,_number,auth.uid(),'posted','Stock de départ'
    FROM jsonb_to_recordset(_todo) x(ord bigint,item_id uuid,warehouse_id uuid,bin_id uuid,lot text,serials text[],qty numeric,cost numeric) ORDER BY x.ord;

  -- Les comptes suivent la valeur que le stock porte vraiment, arrondis du coût moyen compris.
  IF jsonb_array_length(_accounts)>0 THEN
    SELECT jsonb_agg(jsonb_build_object('account_id',x.id,'code',g.code,'name',g.name,'taken',x.taken,'stock',x.stock,'ledger',x.ledger,
        'gap',x.stock+x.taken-x.ledger-CASE WHEN _counter.id IS NULL THEN 0 ELSE x.taken END) ORDER BY g.code)
      INTO _accounts FROM (
        SELECT coalesce(l.account_id,b.account_id) AS id,coalesce(l.stock_value,0)-coalesce(b.stock,0) AS taken,coalesce(b.stock,0) AS stock,coalesce(l.ledger,b.ledger,0) AS ledger
          FROM qerp_module_internal.stock_regularisation_lines(_tenant,_cutoff) l
          FULL JOIN jsonb_to_recordset(_accounts) b(account_id uuid,stock numeric,ledger numeric) ON b.account_id=l.account_id) x
      LEFT JOIN public.gl_accounts g ON g.id=x.id;
    _concordant:=NOT EXISTS(SELECT 1 FROM jsonb_array_elements(_accounts) a WHERE abs((a->>'gap')::numeric)>_tol);
    _result:=_result||jsonb_build_object('accounts',_accounts,'concordant',_concordant);
  END IF;
  IF _mode='block' AND NOT _concordant THEN
    RAISE EXCEPTION 'Le stock repris ne concorde pas avec le grand livre au % : corrigez le fichier ou les soldes, ou passez le contrôle en avertissement',to_char(_cutoff,'DD/MM/YYYY') USING ERRCODE='QG015'; END IF;
  IF _counter.id IS NOT NULL AND _total<>0 THEN
    _entry:=gen_random_uuid(); _label:='Reprise du stock de départ '||_number;
    INSERT INTO public.journal_entries(id,tenant_id,entry_number,entry_date,description,source,status,created_by)
    VALUES(_entry,_tenant,'JE-'||_number,_cutoff,_label,'stock_opening','draft',auth.uid());
    INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description)
    SELECT _entry,(a->>'account_id')::uuid,(a->>'taken')::numeric,0,_label FROM jsonb_array_elements(_accounts) a WHERE (a->>'taken')::numeric<>0
    UNION ALL SELECT _entry,_counter.id,0,_total,_label;
    UPDATE public.journal_entries SET status='posted',posted_by=auth.uid(),posted_at=now() WHERE id=_entry;
    UPDATE public.stock_movements SET journal_entry_id=_entry WHERE reference_type='stock_opening' AND reference_id=_batch;
    UPDATE public.stock_opening_batches SET journal_entry_id=_entry WHERE id=_batch;
  END IF;
  RETURN _result||jsonb_build_object('batch_id',_batch,'batch_number',_number,'entry_id',_entry);
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.stock_opening(date,text,jsonb,boolean) FROM PUBLIC,anon,authenticated,service_role;

-- ─── 4. Annulation : tant que rien d'autre n'a touché aux articles du lot ───
CREATE FUNCTION qerp_module_internal.cancel_stock_opening(_batch_id uuid,_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _b public.stock_opening_batches%ROWTYPE; _used text; _n integer; _reversal uuid;
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(),'inventory.opening_import') THEN
    RAISE EXCEPTION 'Droit insuffisant : reprendre le stock de départ par fichier' USING ERRCODE='42501'; END IF;
  IF btrim(coalesce(_reason,''))='' THEN RAISE EXCEPTION 'Motif d''annulation obligatoire' USING ERRCODE='QG015'; END IF;
  SELECT * INTO _b FROM public.stock_opening_batches b WHERE b.id=_batch_id AND b.tenant_id=_tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot de reprise introuvable dans la société' USING ERRCODE='QG015'; END IF;
  IF _b.status<>'imported' THEN RAISE EXCEPTION 'Lot % déjà annulé',_b.batch_number USING ERRCODE='QG015'; END IF;
  PERFORM public.lock_inventory_scope(_tenant,ARRAY(SELECT m.warehouse_id FROM public.stock_movements m WHERE m.reference_type='stock_opening' AND m.reference_id=_b.id),
    ARRAY(SELECT m.item_id FROM public.stock_movements m WHERE m.reference_type='stock_opening' AND m.reference_id=_b.id));
  SELECT string_agg(x.code,', '),count(*) INTO _used,_n FROM (
    SELECT i.code FROM public.items i WHERE i.id IN (SELECT m.item_id FROM public.stock_movements m WHERE m.reference_type='stock_opening' AND m.reference_id=_b.id)
      AND (EXISTS(SELECT 1 FROM public.stock_movements m WHERE m.item_id=i.id AND m.reference_type IS DISTINCT FROM 'stock_opening')
        OR EXISTS(SELECT 1 FROM public.stock_revaluations v WHERE v.item_id=i.id)) ORDER BY i.code LIMIT 5) x;
  IF _n>0 THEN RAISE EXCEPTION 'Lot % : des articles ont bougé depuis la reprise (%), il ne s''annule plus. Corrigez par un ajustement ou un inventaire.',_b.batch_number,_used USING ERRCODE='QG015'; END IF;
  -- Mouvements inverses, au même jour : l'historique garde la reprise et son annulation.
  INSERT INTO public.stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,bin_id,batch_id,serial_numbers,movement_date,
    reference_type,reference_id,document_number,created_by,status,reason)
  SELECT _tenant,m.item_id,'opening',-m.quantity,m.unit_cost,m.warehouse_id,
    (SELECT z.bin_id FROM public.stock_movement_bins z WHERE z.movement_id=m.id LIMIT 1),
    (SELECT z.batch_id FROM public.stock_movement_batches z WHERE z.movement_id=m.id LIMIT 1),
    (SELECT array_agg(s.serial_number) FROM public.stock_movement_serials z JOIN public.stock_serials s ON s.id=z.serial_id WHERE z.movement_id=m.id),
    m.movement_date,'stock_opening',_b.id,_b.batch_number,auth.uid(),'posted',btrim(_reason)
    FROM public.stock_movements m WHERE m.reference_type='stock_opening' AND m.reference_id=_b.id ORDER BY m.posting_seq;
  GET DIAGNOSTICS _n=ROW_COUNT;
  IF _b.journal_entry_id IS NOT NULL THEN
    -- Écriture encore en attente de transfert : elle est retirée, il n'y a pas de contre-passation à retenir.
    _reversal:=nullif(qerp_module_internal.reverse_journal_entry(_b.journal_entry_id,_b.cutoff_date,btrim(_reason)),_b.journal_entry_id); END IF;
  UPDATE public.stock_opening_batches SET status='cancelled',cancelled_by=auth.uid(),cancelled_at=now(),cancel_reason=btrim(_reason),cancel_entry_id=_reversal WHERE id=_b.id;
  RETURN jsonb_build_object('batch_id',_b.id,'lines',_n);
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.cancel_stock_opening(uuid,text) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.preview_stock_opening(_cutoff date,_file_name text,_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.stock_opening($1,$2,$3,false); END $fn$;
CREATE FUNCTION public.import_stock_opening(_cutoff date,_file_name text,_rows jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.stock_opening($1,$2,$3,true); END $fn$;
CREATE FUNCTION public.cancel_stock_opening_batch(_batch_id uuid,_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.cancel_stock_opening($1,$2); END $fn$;
REVOKE ALL ON FUNCTION public.preview_stock_opening(date,text,jsonb),public.import_stock_opening(date,text,jsonb),public.cancel_stock_opening_batch(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.preview_stock_opening(date,text,jsonb),public.import_stock_opening(date,text,jsonb),public.cancel_stock_opening_batch(uuid,text) TO authenticated;
