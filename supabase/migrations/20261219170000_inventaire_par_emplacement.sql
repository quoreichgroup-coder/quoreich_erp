-- V347 — Inventaire par emplacement (lot STK-LOT, étape 4 ; docs/audit-erp/45 §11 ; SAP inventaire physique par
-- emplacement comme référence). Les campagnes d'inventaire (V91–V100) restent la seule pièce d'inventaire :
--   * dans un dépôt géré par emplacements, le compteur peut saisir un article emplacement par emplacement
--     (inventory_campaign_save_bin_counts) ; le total devient la quantité comptée de la ligne, par la fonction de
--     saisie existante (mêmes règles : comptage à l'aveugle, un seul compteur par article, droit inventory.count) ;
--   * à la validation, l'écart est passé comme aujourd'hui ; puis, en fin de transaction, le stock de chaque emplacement de ces articles est
--     aligné sur le comptage (journal inventory_campaign_bin_adjustments). Si un recomptage a changé le total, le
--     détail ne correspond plus au stock : il n'est pas appliqué et le journal le dit.

CREATE TABLE public.inventory_campaign_bin_counts (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL REFERENCES public.inventory_campaigns(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.items(id),
  bin_id uuid NOT NULL REFERENCES public.warehouse_bins(id),
  quantity numeric NOT NULL CHECK (quantity >= 0 AND quantity = trunc(quantity, 2)),
  counted_by uuid NOT NULL,
  counted_at timestamptz NOT NULL DEFAULT now(),
  revealed boolean NOT NULL DEFAULT false,
  UNIQUE (campaign_id, item_id, bin_id)
);
CREATE INDEX inventory_campaign_bin_counts_item ON public.inventory_campaign_bin_counts (campaign_id, item_id);

CREATE TABLE public.inventory_campaign_bin_adjustments (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  campaign_id uuid NOT NULL REFERENCES public.inventory_campaigns(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.items(id),
  bin_id uuid REFERENCES public.warehouse_bins(id),
  before_qty numeric,
  after_qty numeric,
  applied boolean NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_campaign_bin_adjustments_campaign ON public.inventory_campaign_bin_adjustments (campaign_id);

-- Saisie du détail d'un article : remplace son détail, puis enregistre le total par la saisie de campagne existante.
CREATE FUNCTION qerp_module_internal.inventory_campaign_save_bin_counts(_campaign uuid, _item uuid, _bins jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _actor uuid := auth.uid(); _tenant uuid := public.get_user_tenant_id(auth.uid()); _campaign_row public.inventory_campaigns%ROWTYPE;
  _total numeric;
BEGIN
  IF _actor IS NULL OR _tenant IS NULL OR public.has_permission(_actor, 'inventory.count') IS NOT TRUE THEN
    RAISE EXCEPTION 'Comptage non autorisé' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _campaign_row FROM public.inventory_campaigns c WHERE c.id = _campaign AND c.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campagne introuvable' USING ERRCODE = 'P0002'; END IF;
  IF _campaign_row.state <> 'counting' THEN RAISE EXCEPTION 'La campagne ne permet plus cette saisie' USING ERRCODE = '55000'; END IF;
  IF NOT EXISTS (SELECT FROM public.warehouses w WHERE w.tenant_id = _tenant AND w.id = _campaign_row.warehouse_id AND w.bin_managed) THEN
    RAISE EXCEPTION 'Le dépôt de la campagne n''est pas géré par emplacements' USING ERRCODE = 'QG052'; END IF;
  IF jsonb_typeof(_bins) IS DISTINCT FROM 'array' OR jsonb_array_length(_bins) NOT BETWEEN 1 AND 500
     OR (SELECT count(DISTINCT e.bin_id) FROM jsonb_to_recordset(_bins) e(bin_id uuid, quantity numeric)) <> jsonb_array_length(_bins)
     OR EXISTS (SELECT FROM jsonb_to_recordset(_bins) e(bin_id uuid, quantity numeric)
                 WHERE e.bin_id IS NULL OR e.quantity IS NULL OR e.quantity < 0 OR e.quantity <> trunc(e.quantity, 2)
                    OR NOT EXISTS (SELECT FROM public.warehouse_bins b WHERE b.tenant_id = _tenant AND b.id = e.bin_id
                                     AND b.warehouse_id = _campaign_row.warehouse_id)) THEN
    RAISE EXCEPTION 'Emplacements du dépôt distincts et quantités positives requis' USING ERRCODE = '22023'; END IF;
  IF EXISTS (SELECT FROM public.inventory_campaign_lines l WHERE l.tenant_id = _tenant AND l.campaign_id = _campaign AND l.item_id = _item
               AND l.counted_by IS NOT NULL AND l.counted_by <> _actor) THEN
    RAISE EXCEPTION 'Cet article a déjà été saisi par un autre compteur' USING ERRCODE = '42501'; END IF;
  DELETE FROM public.inventory_campaign_bin_counts WHERE campaign_id = _campaign AND item_id = _item;
  INSERT INTO public.inventory_campaign_bin_counts (tenant_id, campaign_id, item_id, bin_id, quantity, counted_by)
  SELECT _tenant, _campaign, _item, e.bin_id, e.quantity, _actor FROM jsonb_to_recordset(_bins) e(bin_id uuid, quantity numeric);
  SELECT sum(quantity) INTO _total FROM public.inventory_campaign_bin_counts WHERE campaign_id = _campaign AND item_id = _item;
  RETURN qerp_module_internal.inventory_campaign_save_counts(_campaign, 'first',
    jsonb_build_array(jsonb_build_object('item_id', _item, 'quantity', _total)));
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.inventory_campaign_save_bin_counts(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.inventory_campaign_save_bin_counts(_campaign uuid, _item uuid, _bins jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public
AS $function$BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.inventory_campaign_save_bin_counts($1,$2,$3); END;$function$;
REVOKE ALL ON FUNCTION public.inventory_campaign_save_bin_counts(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_campaign_save_bin_counts(uuid, uuid, jsonb) TO authenticated;

-- Validation : alignement du stock par emplacement sur le détail compté.
CREATE FUNCTION public.apply_campaign_bin_counts() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
DECLARE _item record; _on_hand numeric; _bin record;
BEGIN
  IF NEW.state NOT IN ('validated', 'cancelled') OR OLD.state = NEW.state THEN RETURN NEW; END IF;
  UPDATE public.inventory_campaign_bin_counts SET revealed = true WHERE campaign_id = NEW.id;
  IF NEW.state = 'cancelled' THEN RETURN NEW; END IF;
  FOR _item IN SELECT bc.item_id, sum(bc.quantity) AS total FROM public.inventory_campaign_bin_counts bc
                WHERE bc.campaign_id = NEW.id GROUP BY bc.item_id LOOP
    SELECT coalesce(max(l.quantity_on_hand), 0) INTO _on_hand FROM public.item_locations l
     WHERE l.tenant_id = NEW.tenant_id AND l.item_id = _item.item_id AND l.warehouse_id = NEW.warehouse_id;
    IF _on_hand <> _item.total THEN
      INSERT INTO public.inventory_campaign_bin_adjustments (tenant_id, campaign_id, item_id, applied, note)
      VALUES (NEW.tenant_id, NEW.id, _item.item_id, false,
              format('Détail par emplacement non appliqué : %s compté par emplacement, %s retenu après recomptage', _item.total, _on_hand));
      CONTINUE;
    END IF;
    FOR _bin IN
      SELECT b.id AS bin_id, coalesce(s.quantity, 0) AS before_qty, coalesce(bc.quantity, 0) AS after_qty
        FROM public.warehouse_bins b
        LEFT JOIN public.item_bin_stock s ON s.tenant_id = NEW.tenant_id AND s.item_id = _item.item_id AND s.bin_id = b.id
        LEFT JOIN public.inventory_campaign_bin_counts bc ON bc.campaign_id = NEW.id AND bc.item_id = _item.item_id AND bc.bin_id = b.id
       WHERE b.tenant_id = NEW.tenant_id AND b.warehouse_id = NEW.warehouse_id
         AND (s.quantity IS NOT NULL OR bc.quantity IS NOT NULL) LOOP
      IF _bin.before_qty <> _bin.after_qty THEN
        INSERT INTO public.item_bin_stock (tenant_id, item_id, warehouse_id, bin_id, quantity, first_in_at)
        VALUES (NEW.tenant_id, _item.item_id, NEW.warehouse_id, _bin.bin_id, _bin.after_qty, now())
        ON CONFLICT (bin_id, item_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now();
        INSERT INTO public.inventory_campaign_bin_adjustments (tenant_id, campaign_id, item_id, bin_id, before_qty, after_qty, applied)
        VALUES (NEW.tenant_id, NEW.id, _item.item_id, _bin.bin_id, _bin.before_qty, _bin.after_qty, true);
      END IF;
    END LOOP;
  END LOOP;
  RETURN NEW;
END $function$;
-- Différé à la fin de la transaction : la validation change l'état AVANT de passer les écarts de stock.
CREATE CONSTRAINT TRIGGER trg_campaign_bin_counts AFTER UPDATE OF state ON public.inventory_campaigns
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.apply_campaign_bin_counts();

-- Droits : lecture par la société, sauf le détail compté pendant le comptage (comptage à l'aveugle : un compteur ne
-- voit que son propre détail ; « revealed » passe à vrai quand la campagne est validée ou annulée).
ALTER TABLE public.inventory_campaign_bin_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_campaign_bin_adjustments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.inventory_campaign_bin_counts FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid())
         AND (counted_by = auth.uid() OR revealed));
CREATE POLICY "Lecture société" ON public.inventory_campaign_bin_adjustments FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.inventory_campaign_bin_counts, public.inventory_campaign_bin_adjustments FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON public.inventory_campaign_bin_counts, public.inventory_campaign_bin_adjustments FROM authenticated;
GRANT SELECT ON public.inventory_campaign_bin_counts, public.inventory_campaign_bin_adjustments TO authenticated;

DO $migration$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['inventory_campaign_bin_counts','inventory_campaign_bin_adjustments'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(%L))) WITH CHECK ((SELECT public.company_module_active(%L)))', _t, 'Inventory', 'Inventory');
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(%L)))', _t, 'Inventory');
  END LOOP;
END $migration$;

SELECT public.install_tenant_isolation_triggers();
