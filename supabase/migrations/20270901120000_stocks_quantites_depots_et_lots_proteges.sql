-- V740 : Stocks, rien ne change hors d'un mouvement (audit 86 : S-01, S-02, S-03, S-19, S-23).

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Quantités par dépôt : écrites par les mouvements seulement, comme stock_movements (S-01).
-- ───────────────────────────────────────────────────────────────────────────────
DROP POLICY IF EXISTS "Écriture habilitée" ON public.item_locations;
REVOKE INSERT, UPDATE, DELETE ON public.item_locations FROM authenticated;

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Un dépôt utilisé ne se supprime pas (S-02). NO ACTION, et non RESTRICT : la suppression d'une société entière reste possible,
--    le contrôle se fait à la fin de l'instruction.
-- ───────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT k.conrelid::regclass AS tab,k.conname,pg_get_constraintdef(k.oid) AS def FROM pg_constraint k
      WHERE k.contype='f' AND k.confrelid='public.warehouses'::regclass AND k.confdeltype IN ('c','n')
        AND k.conrelid IN ('public.item_locations'::regclass,'public.stock_movements'::regclass,'public.stock_valuation_layers'::regclass,
          'public.item_batch_stock'::regclass,'public.item_bin_stock'::regclass,'public.inventory_counts'::regclass) LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I',c.tab,c.conname);
    EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I %s',c.tab,c.conname,regexp_replace(c.def,' ON DELETE (CASCADE|SET NULL)',''));
  END LOOP;
END $$;

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Un dépôt se désactive vide et sans réservation ouverte (S-03).
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION qerp_module_internal.guard_warehouse_deactivation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _item text;
BEGIN
  IF NEW.status='active' OR OLD.status<>'active' THEN RETURN NEW; END IF;
  SELECT i.code INTO _item FROM public.item_locations l JOIN public.items i ON i.tenant_id=l.tenant_id AND i.id=l.item_id
   WHERE l.tenant_id=OLD.tenant_id AND l.warehouse_id=OLD.id AND l.quantity_on_hand<>0 ORDER BY i.code LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Dépôt % : il reste du stock (article %). Transférez ou sortez ce stock avant de désactiver le dépôt',OLD.code,_item USING ERRCODE='QG015';
  END IF;
  SELECT r.document_number INTO _item FROM public.stock_reservations r
   WHERE r.tenant_id=OLD.tenant_id AND r.warehouse_id=OLD.id AND r.status='open' ORDER BY r.document_number LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Dépôt % : la réservation % est encore ouverte. Servez-la ou annulez-la avant de désactiver le dépôt',OLD.code,_item USING ERRCODE='QG015';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.guard_warehouse_deactivation() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_warehouse_deactivation BEFORE UPDATE OF status ON public.warehouses
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_warehouse_deactivation();

-- ───────────────────────────────────────────────────────────────────────────────
-- 4. Dates d'un lot déjà mouvementé : motif obligatoire, droit « Changer le type de stock », et trace conservée (S-19).
-- ───────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.stock_batch_corrections (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  batch_id uuid NOT NULL REFERENCES public.stock_batches(id) ON DELETE CASCADE,
  old_production_date date, new_production_date date, old_expiry_date date, new_expiry_date date,
  reason text CHECK (reason IS NULL OR length(reason) BETWEEN 3 AND 500),
  created_by uuid, created_by_name text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_batch_corrections_batch ON public.stock_batch_corrections(tenant_id,batch_id,id);
ALTER TABLE public.stock_batch_corrections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.stock_batch_corrections FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.stock_batch_corrections TO authenticated;

CREATE FUNCTION qerp_module_internal.correct_stock_batch(_batch uuid, _production_date date, _expiry_date date, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _b public.stock_batches%ROWTYPE; _moved boolean; _why text := nullif(btrim(_reason),'');
BEGIN
  SELECT * INTO _b FROM public.stock_batches b WHERE b.tenant_id=_tenant AND b.id=_batch FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot introuvable dans la société' USING ERRCODE='42501'; END IF;
  _moved := EXISTS (SELECT 1 FROM public.stock_movement_batches m WHERE m.batch_id=_b.id);
  IF public.has_permission(auth.uid(),CASE WHEN _moved THEN 'inventory.stock_status' ELSE 'inventory.move' END) IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit requis : %',CASE WHEN _moved THEN 'inventory.stock_status' ELSE 'inventory.move' END USING ERRCODE='42501';
  END IF;
  IF _b.production_date IS NOT DISTINCT FROM _production_date AND _b.expiry_date IS NOT DISTINCT FROM _expiry_date THEN RETURN to_jsonb(_b)-'tenant_id'; END IF;
  IF _expiry_date<_production_date THEN RAISE EXCEPTION 'Lot % : la péremption précède la production',_b.batch_number USING ERRCODE='QG053'; END IF;
  IF _moved AND (_why IS NULL OR length(_why) NOT BETWEEN 3 AND 500) THEN
    RAISE EXCEPTION 'Lot % déjà mouvementé : donnez le motif de la correction (3 à 500 caractères)',_b.batch_number USING ERRCODE='QG053';
  END IF;
  UPDATE public.stock_batches SET production_date=_production_date,expiry_date=_expiry_date WHERE id=_b.id;
  INSERT INTO public.stock_batch_corrections(tenant_id,batch_id,old_production_date,new_production_date,old_expiry_date,new_expiry_date,reason,created_by,created_by_name)
    VALUES (_tenant,_b.id,_b.production_date,_production_date,_b.expiry_date,_expiry_date,left(_why,500),auth.uid(),
      (SELECT p.full_name FROM public.profiles p WHERE p.id=auth.uid()));
  RETURN (SELECT to_jsonb(b)-'tenant_id' FROM public.stock_batches b WHERE b.id=_b.id);
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.correct_stock_batch(uuid,date,date,text) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.correct_stock_batch(_batch uuid, _production_date date, _expiry_date date, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS
$$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.correct_stock_batch($1,$2,$3,$4); END;$$;
REVOKE ALL ON FUNCTION public.correct_stock_batch(uuid,date,date,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.correct_stock_batch(uuid,date,date,text) TO authenticated;

-- Un lot se crée encore directement ; ses dates, son numéro et son article ne se changent plus que par la fonction.
REVOKE UPDATE ON public.stock_batches FROM authenticated;

-- ───────────────────────────────────────────────────────────────────────────────
-- 5. Mouvements, coûts, couches, lots et quantités : lus par les métiers qui s'en servent, pas par tout membre (S-23).
--    Approvisionnement, Ventes, Production, Maintenance et Comptabilité y lisent leurs propres pièces.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.can_read_quantities_and_costs() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
  SELECT auth.uid() IS NOT NULL AND (public.is_tenant_admin() OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(public.my_access()->'permissions') p(code)
    WHERE split_part(p.code,'.',1) IN ('inventory','procurement','sales','production','maintenance','accounting')))
$$;
REVOKE ALL ON FUNCTION public.can_read_quantities_and_costs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_quantities_and_costs() TO authenticated;
DO $$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['stock_movements','stock_valuation_layers','stock_batches','item_batch_stock','item_locations','stock_batch_corrections'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS "Lecture société" ON public.%I',_t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id=(SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.can_read_quantities_and_costs()))',_t);
  END LOOP;
END $$;
CREATE POLICY company_module_read ON public.stock_batch_corrections AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_insert ON public.stock_batch_corrections AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_update ON public.stock_batch_corrections AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Inventory'))) WITH CHECK ((SELECT public.company_module_active('Inventory')));
CREATE POLICY company_module_delete ON public.stock_batch_corrections AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Inventory')));

SELECT public.install_tenant_isolation_triggers();
