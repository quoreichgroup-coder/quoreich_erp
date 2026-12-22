-- V426 — Grand livre + Clients (audit 54, point 3) : les retards qui font monter le score de risque d'un client sont des
-- paramètres de la société (règle « tout paramétrable »), non plus des nombres de la vue. Valeurs par défaut = valeurs
-- de V425 : aucun score ne change tant que la société ne modifie rien. Les notes (95 limite dépassée, 80 / 60 / 40, 15 à
-- jour) restent une échelle fixe : l'écran et le blocage des commandes lisent des niveaux, la société règle les seuils.

ALTER TABLE public.ar_general_settings
  ADD COLUMN IF NOT EXISTS risk_watch_days integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS risk_medium_days integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS risk_high_days integer NOT NULL DEFAULT 60;

ALTER TABLE public.ar_general_settings
  ADD CONSTRAINT ar_general_settings_risk_days_order
  CHECK (risk_watch_days >= 0 AND risk_watch_days < risk_medium_days AND risk_medium_days < risk_high_days AND risk_high_days <= 3650);

COMMENT ON COLUMN public.ar_general_settings.risk_watch_days IS 'Retard (jours après échéance) au-delà duquel le client passe en surveillance (score 40).';
COMMENT ON COLUMN public.ar_general_settings.risk_medium_days IS 'Retard au-delà duquel le risque est modéré (score 60).';
COMMENT ON COLUMN public.ar_general_settings.risk_high_days IS 'Retard au-delà duquel le risque est élevé (score 80).';

CREATE OR REPLACE VIEW public.ar_credit_exposure_view WITH (security_invoker='true') AS
 WITH ouvertes AS (
   SELECT i.customer_id, i.total - i.amount_paid AS reste, i.invoice_date, i.due_date
     FROM public.ar_invoices i
    WHERE i.status NOT IN ('draft', 'paid', 'cancelled') AND i.total > i.amount_paid
 ), credits AS (
   SELECT a.customer_id, SUM(a.amount - a.amount_applied - a.amount_refunded) AS montant
     FROM public.ar_customer_advances a GROUP BY a.customer_id
   UNION ALL
   SELECT n.customer_id, SUM(n.total - n.amount_allocated - n.amount_refunded)
     FROM public.ar_credit_notes n GROUP BY n.customer_id
 )
 SELECT c.tenant_id,
    c.id AS customer_id,
    c.name AS customer_name,
    COALESCE(c.credit_limit, 0::numeric) AS credit_limit,
    COALESCE((SELECT SUM(o.reste) FROM ouvertes o WHERE o.customer_id = c.id), 0)
      - COALESCE((SELECT SUM(k.montant) FROM credits k WHERE k.customer_id = c.id), 0) AS outstanding,
    COALESCE((SELECT SUM(o.reste) FROM ouvertes o WHERE o.customer_id = c.id AND o.due_date < CURRENT_DATE), 0) AS overdue,
    COALESCE((SELECT round(avg(CURRENT_DATE - o.invoice_date))::integer FROM ouvertes o WHERE o.customer_id = c.id), 0) AS dso,
    CASE
      WHEN COALESCE(c.credit_limit, 0) > 0
           AND COALESCE((SELECT SUM(o.reste) FROM ouvertes o WHERE o.customer_id = c.id), 0)
             - COALESCE((SELECT SUM(k.montant) FROM credits k WHERE k.customer_id = c.id), 0) > c.credit_limit THEN 95
      WHEN EXISTS (SELECT 1 FROM ouvertes o WHERE o.customer_id = c.id AND o.due_date < CURRENT_DATE - p.jours_eleve) THEN 80
      WHEN EXISTS (SELECT 1 FROM ouvertes o WHERE o.customer_id = c.id AND o.due_date < CURRENT_DATE - p.jours_modere) THEN 60
      WHEN EXISTS (SELECT 1 FROM ouvertes o WHERE o.customer_id = c.id AND o.due_date < CURRENT_DATE - p.jours_surveille) THEN 40
      ELSE 15
    END AS risk_score
   FROM public.customers c
   -- Société sans ligne de paramètres (ou module Clients inactif) : valeurs par défaut des colonnes, 0 / 30 / 60 jours.
   CROSS JOIN LATERAL (SELECT COALESCE(s.risk_watch_days, 0) AS jours_surveille, COALESCE(s.risk_medium_days, 30) AS jours_modere,
                              COALESCE(s.risk_high_days, 60) AS jours_eleve
                         FROM (SELECT 1) un LEFT JOIN public.ar_general_settings s ON s.tenant_id = c.tenant_id) p;
