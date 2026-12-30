-- V619 : date de départ des dossiers d'import dans la vue de suivi (liste des expéditions : départ, arrivée, retard).
--
-- Départ réel d'abord (le premier : un transbordement repart plus tard), sinon la dernière estimation, sinon la dernière prévision,
-- sinon la date `etd` du dossier (V131), qui ne garde que l'estimation et jamais le départ réel.
-- Colonnes ajoutées en fin de vue : les lectures existantes ne changent pas.
CREATE OR REPLACE VIEW public.shipment_tracking_status WITH (security_invoker = true) AS
SELECT f.id AS import_file_id, f.tenant_id, f.file_number, f.status, f.initial_eta, f.eta, f.arrival_date,
       last.event_code AS last_event_code, last.label AS last_event_label, last.event_at AS last_event_at, last.location AS last_event_location,
       CASE WHEN f.initial_eta IS NOT NULL AND COALESCE(f.arrival_date, f.eta) IS NOT NULL THEN COALESCE(f.arrival_date, f.eta) - f.initial_eta END AS delay_days,
       CASE
         WHEN EXISTS (SELECT 1 FROM public.shipment_events e WHERE e.import_file_id = f.id AND e.event_code = 'DELIVERED' AND e.event_class = 'actual')
           OR f.status IN ('allocated', 'closed') THEN 'delivered'
         WHEN f.arrival_date IS NOT NULL OR f.status IN ('arrived', 'cleared') THEN 'arrived'
         WHEN f.eta IS NOT NULL AND f.eta < CURRENT_DATE THEN 'overdue'
         WHEN f.initial_eta IS NOT NULL AND f.eta > f.initial_eta THEN 'delayed'
         ELSE 'on_time'
       END AS tracking_state,
       COALESCE(departure.event_at::date, f.etd) AS departure_date,
       COALESCE(departure.event_class, CASE WHEN f.etd IS NOT NULL THEN 'estimated' END) AS departure_class
  FROM public.import_files f
  LEFT JOIN LATERAL (
    SELECT e.event_code, c.label, e.event_at, e.location FROM public.shipment_events e JOIN public.shipment_event_codes c ON c.code = e.event_code
     WHERE e.import_file_id = f.id AND e.event_class = 'actual' ORDER BY e.event_at DESC, c.stage DESC LIMIT 1) last ON true
  LEFT JOIN LATERAL (
    SELECT e.event_at, e.event_class FROM public.shipment_events e
     WHERE e.import_file_id = f.id AND e.event_code = 'DEPARTED'
     ORDER BY array_position(ARRAY['actual', 'estimated', 'planned'], e.event_class),
              CASE WHEN e.event_class = 'actual' THEN e.event_at END, e.created_at DESC LIMIT 1) departure ON true;
