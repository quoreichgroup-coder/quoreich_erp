-- V370 — Pièces d'achat numérotées par la base dans le registre V340 (ST-20, ST-21 ; audit 45, lot CODIF-1).
--   * ST-20 : le numéro de réception était construit par le navigateur (« GR-2026-<6 derniers chiffres de l'horloge> »)
--     ou par receive_import_file : pièce de stock et de FNP sans numéro fiable, collision possible ;
--   * ST-21 : demandes et commandes prenaient « PR-00012 » / « PO-00012 » dans une séquence commune à toutes les
--     sociétés : trous dans chaque société, contraire à la numérotation continue et à l'isolation.
-- Désormais chaque insertion, quel que soit le chemin (écran, API, conversion de demande, attribution de demande de
-- prix, commande de transport, réapprovisionnement, maintenance, réception d'un dossier d'import), reçoit le numéro
-- suivant de la série de la société (registre, paramétrable dans Paramètres → Numérotation) ; un numéro envoyé par le
-- client est ignoré, un numéro attribué ne change plus (QG058). Les numéros existants sont conservés tels quels.

INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order) VALUES
  ('purchase_requisition','Procurement','Demande d''achat','PR-','PR-YYYY-#####','yearly',30),
  ('purchase_order','Procurement','Commande d''achat','PO-','PO-YYYY-#####','yearly',31),
  ('goods_receipt','Procurement','Réception d''achat','GR-','GR-YYYY-#####','yearly',32);

-- SECURITY DEFINER : next_document_number est fermée aux utilisateurs, et l'écran insère les pièces directement.
CREATE FUNCTION public.assign_purchase_document_number() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $function$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF TG_TABLE_NAME = 'purchase_requisitions' THEN
      IF NEW.pr_number IS DISTINCT FROM OLD.pr_number THEN
        RAISE EXCEPTION 'Le numéro % est attribué par la base et ne se modifie pas', OLD.pr_number USING ERRCODE = 'QG058'; END IF;
    ELSIF TG_TABLE_NAME = 'purchase_orders' THEN
      IF NEW.po_number IS DISTINCT FROM OLD.po_number THEN
        RAISE EXCEPTION 'Le numéro % est attribué par la base et ne se modifie pas', OLD.po_number USING ERRCODE = 'QG058'; END IF;
    ELSE
      IF NEW.gr_number IS DISTINCT FROM OLD.gr_number THEN
        RAISE EXCEPTION 'Le numéro % est attribué par la base et ne se modifie pas', OLD.gr_number USING ERRCODE = 'QG058'; END IF;
    END IF;
    RETURN NEW;
  END IF;
  -- Une branche par table : PL/pgSQL prépare chaque expression pour la table qui déclenche (piège V30).
  IF TG_TABLE_NAME = 'purchase_requisitions' THEN
    NEW.pr_number := public.next_document_number(NEW.tenant_id, 'purchase_requisition', coalesce(NEW.request_date, CURRENT_DATE));
  ELSIF TG_TABLE_NAME = 'purchase_orders' THEN
    NEW.po_number := public.next_document_number(NEW.tenant_id, 'purchase_order', coalesce(NEW.order_date, CURRENT_DATE));
  ELSE
    NEW.gr_number := public.next_document_number(NEW.tenant_id, 'goods_receipt', coalesce(NEW.receipt_date, CURRENT_DATE));
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.assign_purchase_document_number() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_a_purchase_requisition_number BEFORE INSERT OR UPDATE OF pr_number ON public.purchase_requisitions
  FOR EACH ROW EXECUTE FUNCTION public.assign_purchase_document_number();
CREATE TRIGGER trg_a_purchase_order_number BEFORE INSERT OR UPDATE OF po_number ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.assign_purchase_document_number();
CREATE TRIGGER trg_a_goods_receipt_number BEFORE INSERT OR UPDATE OF gr_number ON public.goods_receipts
  FOR EACH ROW EXECUTE FUNCTION public.assign_purchase_document_number();

-- La séquence commune n'attribue plus rien ; les colonnes restent obligatoires (le déclencheur les remplit).
ALTER TABLE public.purchase_requisitions ALTER COLUMN pr_number DROP DEFAULT;
ALTER TABLE public.purchase_orders ALTER COLUMN po_number DROP DEFAULT;

-- Un numéro par société (aucun doublon dans la copie des données réelles ni dans le nuage au 19/12/2026).
CREATE UNIQUE INDEX purchase_requisitions_tenant_number ON public.purchase_requisitions (tenant_id, pr_number);
CREATE UNIQUE INDEX purchase_orders_tenant_number ON public.purchase_orders (tenant_id, po_number);
CREATE UNIQUE INDEX goods_receipts_tenant_number ON public.goods_receipts (tenant_id, gr_number);
