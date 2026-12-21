-- V415 : achats, délais du circuit en jours et commandes reçues non facturées (audit 51, S-04).
-- 1. procurement_sla_view divisait des secondes par 24 : un jour s'affichait 3 600 jours, toute réception
--    ultérieure à la commande passait donc en alerte. Mêmes colonnes, mêmes types.
CREATE OR REPLACE VIEW public.procurement_sla_view WITH (security_invoker='true') AS
 SELECT po.id AS po_id, po.tenant_id, po.po_number, pr.pr_number, pr.request_date AS pr_date, pr.approved_at AS pr_approved_at,
        po.order_date AS po_date, r.gr_date, f.ap_date,
        (EXTRACT(epoch FROM (pr.approved_at - ((pr.request_date)::timestamp without time zone)::timestamp with time zone)) / (3600)::numeric) AS pr_cycle_hours,
        (EXTRACT(epoch FROM (((po.order_date)::timestamp without time zone)::timestamp with time zone - pr.approved_at)) / (3600)::numeric) AS pr_to_po_hours,
        (r.gr_date - po.order_date)::numeric AS po_to_gr_days,
        (f.ap_date - r.gr_date)::numeric AS gr_to_ap_days,
        po.status AS po_status, pr.status AS pr_status
   FROM public.purchase_orders po
   LEFT JOIN public.purchase_requisitions pr ON pr.po_id = po.id
   LEFT JOIN LATERAL (SELECT min(g.receipt_date) AS gr_date FROM public.goods_receipts g WHERE g.po_id = po.id AND g.status = 'completed') r ON true
   LEFT JOIN LATERAL (SELECT min(a.invoice_date) AS ap_date FROM public.ap_invoices a WHERE a.po_id = po.id) f ON true;

-- 2. Reçu non facturé, par commande : reçu net des retours moins facturé (factures soumises ou approuvées), au prix commandé.
--    L'attente court depuis la plus ancienne réception non couverte (les factures couvrent les réceptions dans l'ordre).
--    Le seuil est celui des délais du circuit (procurement_settings.sla_gr_to_ap_days).
CREATE VIEW public.purchase_received_not_invoiced_view WITH (security_invoker='true') AS
 WITH receptions AS (
   SELECT l.po_line_id, g.receipt_date,
          sum(l.quantity_received) OVER (PARTITION BY l.po_line_id ORDER BY g.receipt_date, g.id, l.id) AS cumul
     FROM public.gr_lines l JOIN public.goods_receipts g ON g.id = l.gr_id AND g.status = 'completed'
    WHERE l.po_line_id IS NOT NULL
 ), couvert AS (
   SELECT pl.id AS po_line_id, pl.po_id, pl.unit_cost,
          public.po_line_returned(pl.id, false) + public.po_line_invoiced(pl.id) AS quantite
     FROM public.po_lines pl WHERE EXISTS (SELECT 1 FROM receptions r WHERE r.po_line_id = pl.id)
 ), lignes AS (
   SELECT c.po_id, (max(r.cumul) - c.quantite) * c.unit_cost AS montant, min(r.receipt_date) AS depuis
     FROM couvert c JOIN receptions r ON r.po_line_id = c.po_line_id AND r.cumul > c.quantite
    GROUP BY c.po_id, c.po_line_id, c.quantite, c.unit_cost
 ), commandes AS (
   SELECT po_id, sum(montant) AS montant, min(depuis) AS depuis FROM lignes GROUP BY po_id
 )
 SELECT po.tenant_id, po.id AS po_id, po.po_number, po.supplier_id, s.name AS supplier_name, po.order_date, po.status,
        c.depuis AS waiting_since, (CURRENT_DATE - c.depuis) AS days_waiting,
        COALESCE(ps.sla_gr_to_ap_days, 7)::integer AS threshold_days,
        (CURRENT_DATE - c.depuis) > COALESCE(ps.sla_gr_to_ap_days, 7) AS overdue,
        round(c.montant - e.montant, 2) AS amount_to_invoice,
        e.en_saisie AS invoices_in_entry
   FROM commandes c
   JOIN public.purchase_orders po ON po.id = c.po_id AND po.status <> 'cancelled'
   LEFT JOIN public.suppliers s ON s.id = po.supplier_id
   LEFT JOIN public.procurement_settings ps ON ps.tenant_id = po.tenant_id
   -- Une facture sans ligne rattachée à la commande la couvre pour son montant hors taxes.
   CROSS JOIN LATERAL (
     SELECT COALESCE(sum(i.subtotal) FILTER (WHERE i.approval_status IN ('submitted', 'approved') AND i.status <> 'cancelled'
                       AND NOT EXISTS (SELECT 1 FROM public.ap_invoice_lines l WHERE l.invoice_id = i.id AND l.po_line_id IS NOT NULL)), 0) AS montant,
            count(*) FILTER (WHERE i.approval_status NOT IN ('submitted', 'approved') AND i.status <> 'cancelled')::integer AS en_saisie
       FROM public.ap_invoices i WHERE i.po_id = po.id) e
  WHERE round(c.montant - e.montant, 2) > 0
    -- Module Factures fournisseurs désactivé : ses factures sont invisibles, tout paraîtrait non facturé.
    AND (SELECT public.company_module_active('AP'));
REVOKE ALL ON public.purchase_received_not_invoiced_view FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.purchase_received_not_invoiced_view TO authenticated;
