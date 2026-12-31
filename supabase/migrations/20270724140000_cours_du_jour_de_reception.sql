-- V694 — audit 85, lot D (R10) : une réception en devise prend le cours du jour de réception.
--   Réglage par société : « receipt » (défaut) ou « order » (cours de la commande, comportement précédent).
--   Le coût retenu est figé sur la ligne de réception ; stock, factures non parvenues, retours et dossiers d'import le lisent.
--   Les réceptions déjà validées gardent le coût de la commande.

ALTER TABLE public.procurement_settings ADD COLUMN receipt_rate_basis text NOT NULL DEFAULT 'receipt'
  CONSTRAINT procurement_settings_receipt_rate_check CHECK (receipt_rate_basis IN ('receipt', 'order'));
COMMENT ON COLUMN public.procurement_settings.receipt_rate_basis IS 'Cours d''une réception en devise : jour de réception, ou commande.';
SELECT qerp_module_internal.patch_function('public.procurement_setting(uuid)',
$o$_s.import_cost_close_control := 'warning';$o$, $n$_s.import_cost_close_control := 'warning'; _s.receipt_rate_basis := 'receipt';$n$);

ALTER TABLE public.gr_lines ADD COLUMN receipt_unit_cost numeric, ADD COLUMN receipt_rate numeric;
COMMENT ON COLUMN public.gr_lines.receipt_unit_cost IS 'Coût unitaire en devise de la société, figé à la validation ; vide = coût de la commande.';
COMMENT ON COLUMN public.gr_lines.receipt_rate IS 'Cours appliqué à la validation d''une réception en devise.';

-- Écrits par la base seulement : ce que l'écran envoie est ignoré, et la validation les calcule.
CREATE FUNCTION public.guard_receipt_cost() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $function$
BEGIN
  IF current_setting('qerp.receipt_cost', true) = 'on' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN NEW.receipt_unit_cost := NULL; NEW.receipt_rate := NULL;
  ELSE NEW.receipt_unit_cost := OLD.receipt_unit_cost; NEW.receipt_rate := OLD.receipt_rate; END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_receipt_cost() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_receipt_cost BEFORE INSERT OR UPDATE ON public.gr_lines FOR EACH ROW EXECUTE FUNCTION public.guard_receipt_cost();

CREATE FUNCTION public.freeze_receipt_cost() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _currency text; _rate numeric;
BEGIN
  IF (public.procurement_setting(NEW.tenant_id)).receipt_rate_basis = 'order' THEN RETURN NEW; END IF;
  SELECT po.currency INTO _currency FROM public.purchase_orders po WHERE po.id = NEW.po_id;
  IF _currency IS NULL OR _currency = (SELECT t.currency FROM public.tenants t WHERE t.id = NEW.tenant_id) THEN RETURN NEW; END IF;
  _rate := public.exchange_rate_at(NEW.tenant_id, _currency, COALESCE(NEW.receipt_date, CURRENT_DATE));
  -- Sans cours connu, le cours de la commande reste : une réception n'attend pas une saisie de cours.
  IF _rate IS NULL THEN RETURN NEW; END IF;
  PERFORM set_config('qerp.receipt_cost', 'on', true);
  UPDATE public.gr_lines gl SET receipt_unit_cost = round(pl.fx_unit_cost * _rate, 4), receipt_rate = _rate
    FROM public.po_lines pl WHERE gl.gr_id = NEW.id AND pl.id = gl.po_line_id AND pl.fx_unit_cost IS NOT NULL;
  PERFORM set_config('qerp.receipt_cost', 'off', true);
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.freeze_receipt_cost() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_freeze_receipt_cost BEFORE UPDATE OF status ON public.goods_receipts
  FOR EACH ROW WHEN (NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed') EXECUTE FUNCTION public.freeze_receipt_cost();

-- Coût moyen reçu d'une ligne de commande : sert de référence à la facture.
CREATE FUNCTION public.po_line_receipt_cost(_po_line uuid) RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public' AS $function$
  SELECT COALESCE((SELECT sum(gl.quantity_received * COALESCE(gl.receipt_unit_cost, pl.unit_cost)) / nullif(sum(gl.quantity_received), 0)
                     FROM public.gr_lines gl JOIN public.goods_receipts g ON g.id = gl.gr_id AND g.status = 'completed' WHERE gl.po_line_id = pl.id), pl.unit_cost)
    FROM public.po_lines pl WHERE pl.id = _po_line
$function$;
REVOKE ALL ON FUNCTION public.po_line_receipt_cost(uuid) FROM PUBLIC, anon, authenticated;

-- Stock.
SELECT qerp_module_internal.patch_function('public.on_gr_completed()',
$o$'receipt', gl.quantity_received, COALESCE(pl.unit_cost, 0),$o$, $n$'receipt', gl.quantity_received, COALESCE(gl.receipt_unit_cost, pl.unit_cost, 0),$n$);
-- Factures non parvenues.
SELECT qerp_module_internal.patch_function('public.on_gr_grni()',
$o$AND COALESCE(pl.unit_cost, 0) > 0) THEN RETURN NULL; END IF;$o$, $n$AND COALESCE(gl.receipt_unit_cost, pl.unit_cost, 0) > 0) THEN RETURN NULL; END IF;$n$);
SELECT qerp_module_internal.patch_function('public.on_gr_grni()',
$o$round(sum(gl.quantity_received * COALESCE(pl.unit_cost, 0)), 2) AS m$o$, $n$round(sum(gl.quantity_received * COALESCE(gl.receipt_unit_cost, pl.unit_cost, 0)), 2) AS m$n$);
SELECT qerp_module_internal.patch_function('public.on_gr_grni()',
$o$round(sum(gl.quantity_received * COALESCE(pl.unit_cost, 0)), 2), _entry$o$, $n$round(sum(gl.quantity_received * COALESCE(gl.receipt_unit_cost, pl.unit_cost, 0)), 2), _entry$n$);
-- La facture solde la réception à son coût ; la dernière quantité reçue solde tout le reste, sans reliquat de cours ou d'arrondi.
SELECT qerp_module_internal.patch_function('public.ap_invoice_journal_entry(public.ap_invoices)',
$o$        _clear := greatest(0, least(round(_l.quantity * COALESCE(_l.unit_cost, 0), 2), public.grni_open(_l.po_line_id)));$o$,
$n$        _clear := greatest(0, CASE WHEN _l.quantity >= public.po_line_received(_l.po_line_id) - COALESCE((SELECT sum(x.quantity) FROM public.ap_invoice_lines x
                                               JOIN public.ap_invoices i ON i.id = x.invoice_id AND i.approval_status = 'approved' WHERE x.po_line_id = _l.po_line_id AND i.id <> _inv.id), 0)
                                   THEN public.grni_open(_l.po_line_id)
                                   ELSE least(round(_l.quantity * COALESCE(public.po_line_receipt_cost(_l.po_line_id), 0), 2), public.grni_open(_l.po_line_id)) END);$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.ap_price_variance_to_stock(uuid,date,uuid,numeric)',
$o$l.net_amount-round(l.quantity*coalesce(pl.unit_cost,0),2) AS v$o$, $n$l.net_amount-round(l.quantity*coalesce(public.po_line_receipt_cost(pl.id),0),2) AS v$n$);
-- Rapprochement à 3 voies sur le total d'une facture sans lignes de commande.
SELECT qerp_module_internal.patch_function('qerp_module_internal.ap_invoice_submit(uuid)',
$o$SELECT COALESCE(sum(gl.quantity_received * pl.unit_cost), 0)$o$, $n$SELECT COALESCE(sum(gl.quantity_received * COALESCE(gl.receipt_unit_cost, pl.unit_cost)), 0)$n$);
-- Retours fournisseurs : l'engagement se reprend au coût reçu.
SELECT qerp_module_internal.patch_function('qerp_module_internal.create_supplier_return(uuid,text,date,jsonb,boolean,uuid,text,text)',
$o$pl.item_id AS po_item, pl.unit_cost, pl.description$o$, $n$pl.item_id AS po_item, COALESCE(gl.receipt_unit_cost, pl.unit_cost) AS unit_cost, pl.description$n$);
-- Dossiers d'import : valeur reçue et valeur en douane.
SELECT qerp_module_internal.patch_function('public.import_file_received_lines(uuid)',
$o$gl.quantity_received, pl.unit_cost,
         round(gl.quantity_received * pl.unit_cost, 2)$o$, $n$gl.quantity_received, COALESCE(gl.receipt_unit_cost, pl.unit_cost),
         round(gl.quantity_received * COALESCE(gl.receipt_unit_cost, pl.unit_cost), 2)$n$);
SELECT qerp_module_internal.patch_function('public.import_file_customs_lines(uuid)',
$o$sum(round(g.quantity_received * l.unit_cost, 2)) AS value$o$, $n$sum(round(g.quantity_received * COALESCE(g.receipt_unit_cost, l.unit_cost), 2)) AS value$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.ap_missing_sections(uuid)',
$o$round(l.quantity * COALESCE(pl.unit_cost, 0), 2)$o$, $n$round(l.quantity * COALESCE(public.po_line_receipt_cost(pl.id), 0), 2)$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.purchase_receipts_uninvoiced(date)',
$o$sum(gl.quantity_received * COALESCE(pl.unit_cost, 0)) AS value$o$, $n$sum(gl.quantity_received * COALESCE(gl.receipt_unit_cost, pl.unit_cost, 0)) AS value$n$);

DO $do$
DECLARE _def text;
BEGIN
  _def := pg_get_viewdef('public.import_file_cost_report'::regclass);
  IF (length(_def) - length(replace(_def, 'gl.quantity_received * pl.unit_cost', ''))) / length('gl.quantity_received * pl.unit_cost') <> 2 THEN
    RAISE EXCEPTION 'import_file_cost_report : définition inattendue';
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.import_file_cost_report WITH (security_invoker = true) AS '
    || replace(_def, 'gl.quantity_received * pl.unit_cost', 'gl.quantity_received * COALESCE(gl.receipt_unit_cost, pl.unit_cost)');
END $do$;

-- Reçu non facturé (V415) : même calcul, au coût moyen reçu de la ligne.
CREATE OR REPLACE VIEW public.purchase_received_not_invoiced_view WITH (security_invoker = true) AS
 WITH receptions AS (
         SELECT l.po_line_id,
            g.receipt_date,
            sum(l.quantity_received) OVER (PARTITION BY l.po_line_id ORDER BY g.receipt_date, g.id, l.id) AS cumul,
            sum(l.quantity_received) OVER w AS recu,
            COALESCE(sum(l.quantity_received * l.receipt_unit_cost) OVER w, 0) AS valeur_au_cours_recu,
            COALESCE(sum(l.quantity_received) FILTER (WHERE l.receipt_unit_cost IS NULL) OVER w, 0) AS au_cout_commande
           FROM gr_lines l
             JOIN goods_receipts g ON g.id = l.gr_id AND g.status = 'completed'::text
          WHERE l.po_line_id IS NOT NULL
          WINDOW w AS (PARTITION BY l.po_line_id)
        ), couvert AS (
         SELECT pl.id AS po_line_id,
            pl.po_id,
            pl.unit_cost,
            po_line_returned(pl.id, false) + po_line_invoiced(pl.id) AS quantite
           FROM po_lines pl
          WHERE (EXISTS ( SELECT 1
                   FROM receptions r
                  WHERE r.po_line_id = pl.id))
        ), lignes AS (
         SELECT c_1.po_id,
            (max(r.cumul) - c_1.quantite) * (max(r.valeur_au_cours_recu) + max(r.au_cout_commande) * c_1.unit_cost) / NULLIF(max(r.recu), 0) AS montant,
            min(r.receipt_date) AS depuis
           FROM couvert c_1
             JOIN receptions r ON r.po_line_id = c_1.po_line_id AND r.cumul > c_1.quantite
          GROUP BY c_1.po_id, c_1.po_line_id, c_1.quantite, c_1.unit_cost
        ), commandes AS (
         SELECT lignes.po_id,
            sum(lignes.montant) AS montant,
            min(lignes.depuis) AS depuis
           FROM lignes
          GROUP BY lignes.po_id
        )
 SELECT po.tenant_id,
    po.id AS po_id,
    po.po_number,
    po.supplier_id,
    s.name AS supplier_name,
    po.order_date,
    po.status,
    c.depuis AS waiting_since,
    CURRENT_DATE - c.depuis AS days_waiting,
    COALESCE(ps.sla_gr_to_ap_days, 7) AS threshold_days,
    (CURRENT_DATE - c.depuis) > COALESCE(ps.sla_gr_to_ap_days, 7) AS overdue,
    round(c.montant - e.montant, 2) AS amount_to_invoice,
    e.en_saisie AS invoices_in_entry
   FROM commandes c
     JOIN purchase_orders po ON po.id = c.po_id AND po.status <> 'cancelled'::text
     LEFT JOIN suppliers s ON s.id = po.supplier_id
     LEFT JOIN procurement_settings ps ON ps.tenant_id = po.tenant_id
     CROSS JOIN LATERAL ( SELECT COALESCE(sum(i.subtotal) FILTER (WHERE (i.approval_status = ANY (ARRAY['submitted'::text, 'approved'::text])) AND i.status <> 'cancelled'::text AND NOT (EXISTS ( SELECT 1
                   FROM ap_invoice_lines l
                  WHERE l.invoice_id = i.id AND l.po_line_id IS NOT NULL))), 0::numeric) AS montant,
            count(*) FILTER (WHERE (i.approval_status <> ALL (ARRAY['submitted'::text, 'approved'::text])) AND i.status <> 'cancelled'::text)::integer AS en_saisie
           FROM ap_invoices i
          WHERE i.po_id = po.id) e
  WHERE round(c.montant - e.montant, 2) > 0::numeric AND ( SELECT company_module_active('AP'::text) AS company_module_active);
