-- V624 : alertes d'achat dans la cloche (modèle V601) : commande en retard, expédition en retard ou repoussée, pièce obligatoire
-- manquante avant l'arrivée, facture fournisseur à échéance ou échue.
--
-- Une pièce jointe obligatoire n'était signalée qu'au moment où son absence bloquait le dédouanement : trop tard pour la demander.
-- Une alerte par pièce : une alerte groupée, une fois résolue à la main, cacherait la pièce suivante. Elle se ferme avec sa cause.

ALTER TABLE public.procurement_settings
  ADD COLUMN alert_late_orders boolean NOT NULL DEFAULT true,
  ADD COLUMN alert_late_shipments boolean NOT NULL DEFAULT true,
  ADD COLUMN alert_missing_document_days integer DEFAULT 7 CHECK (alert_missing_document_days BETWEEN 0 AND 365),
  ADD COLUMN alerts_since date NOT NULL DEFAULT CURRENT_DATE;
ALTER TABLE public.ap_general_settings
  ADD COLUMN alert_due_days integer DEFAULT 3 CHECK (alert_due_days BETWEEN 0 AND 365),
  ADD COLUMN alerts_since date NOT NULL DEFAULT CURRENT_DATE;
COMMENT ON COLUMN public.procurement_settings.alerts_since IS
  'Les retards antérieurs à cette date n''alertent pas : ils sont déjà dans le suivi des livraisons. Évite une rafale à la mise en service.';
COMMENT ON COLUMN public.ap_general_settings.alerts_since IS
  'Les échéances antérieures à cette date n''alertent pas : elles sont déjà dans la balance âgée.';

SELECT qerp_module_internal.patch_function('public.procurement_setting(uuid)'::regprocedure,
  $a$_s.followup_grace_days := 0;$a$,
  $b$_s.followup_grace_days := 0; _s.alert_late_orders := true; _s.alert_late_shipments := true; _s.alert_missing_document_days := 7; _s.alerts_since := CURRENT_DATE;$b$);

-- Pièces obligatoires absentes d'un document : une seule règle pour le blocage (V138) et pour l'alerte.
CREATE FUNCTION qerp_module_internal.missing_attachments(_tenant uuid, _type text, _doc uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT string_agg(c.label, ', ' ORDER BY c.sort_order, c.label)
    FROM public.attachment_categories c
   WHERE c.tenant_id = _tenant AND c.is_active AND _type = ANY (c.required_for)
     AND NOT EXISTS (SELECT 1 FROM public.document_attachments a
                      WHERE a.tenant_id = _tenant AND a.doc_type = _type AND a.doc_id = _doc AND a.category_id = c.id AND a.deleted_at IS NULL)
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.missing_attachments(uuid, text, uuid) FROM PUBLIC, anon, authenticated, service_role;
SELECT qerp_module_internal.patch_function('public.assert_required_attachments()'::regprocedure,
  $a$SELECT string_agg(c.label, ', ' ORDER BY c.sort_order, c.label) INTO _missing
    FROM public.attachment_categories c
   WHERE c.tenant_id = NEW.tenant_id AND c.is_active AND _type = ANY (c.required_for)
     AND NOT EXISTS (SELECT 1 FROM public.document_attachments a
                      WHERE a.tenant_id = NEW.tenant_id AND a.doc_type = _type AND a.doc_id = NEW.id AND a.category_id = c.id AND a.deleted_at IS NULL);$a$,
  $b$_missing := qerp_module_internal.missing_attachments(NEW.tenant_id, _type, NEW.id);$b$);

-- ─── Ce qui mérite une alerte maintenant, pour une société. Aucune personne connectée ici : chaque lecture filtre la société. ───
CREATE FUNCTION qerp_module_internal.purchasing_alerts(_tenant uuid)
RETURNS TABLE (module text, source_key text, alert_type text, severity text, title text, message text, link text, params jsonb)
LANGUAGE sql STABLE SET search_path TO 'pg_catalog' AS $$
  WITH active AS (SELECT m.module_name AS name FROM public.tenant_modules m WHERE m.tenant_id = _tenant AND m.status = 'active'),
  buy AS (SELECT s.followup_grace_days, s.alert_late_orders, s.alert_late_shipments, s.alert_missing_document_days, s.alerts_since FROM public.procurement_setting(_tenant) s WHERE EXISTS (SELECT 1 FROM active WHERE name = 'Procurement')),
  -- Société sans ligne de réglages : valeurs par défaut des colonnes.
  pay AS (SELECT CASE WHEN g.tenant_id IS NULL THEN 3 ELSE g.alert_due_days END AS due_days, coalesce(g.alerts_since, CURRENT_DATE) AS since
            FROM (SELECT 1) k LEFT JOIN public.ap_general_settings g ON g.tenant_id = _tenant WHERE EXISTS (SELECT 1 FROM active WHERE name = 'AP')),
  late_order AS (
    SELECT po.id, po.po_number, s.name AS supplier, coalesce(po.supplier_confirmed_date, po.expected_date) AS day
      FROM buy JOIN public.purchase_orders po ON po.tenant_id = _tenant AND po.status IN ('approved', 'ordered', 'partially_received')
      LEFT JOIN public.suppliers s ON s.tenant_id = _tenant AND s.id = po.supplier_id
     WHERE buy.alert_late_orders AND coalesce(po.supplier_confirmed_date, po.expected_date) + coalesce(buy.followup_grace_days, 0) BETWEEN buy.alerts_since AND CURRENT_DATE - 1
       AND EXISTS (SELECT 1 FROM public.po_lines l WHERE l.po_id = po.id AND public.po_line_open(l.id) > 0)
  ),
  shipment AS (
    SELECT f.id, f.file_number, s.name AS supplier, f.eta, f.initial_eta, f.status, f.arrival_date
      FROM buy JOIN public.import_files f ON f.tenant_id = _tenant AND f.status IN ('open', 'in_transit', 'arrived')
      LEFT JOIN public.suppliers s ON s.tenant_id = _tenant AND s.id = f.supplier_id
  ),
  -- En route : ni arrivé ni livré, au sens du suivi (V131).
  moving AS (
    SELECT x.* FROM shipment x WHERE x.status <> 'arrived' AND x.arrival_date IS NULL AND x.eta IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.shipment_events e WHERE e.import_file_id = x.id AND e.event_code = 'DELIVERED' AND e.event_class = 'actual')
  ),
  lacking AS (
    SELECT x.id, x.file_number, x.eta, qerp_module_internal.missing_attachments(_tenant, 'import_file', x.id) AS documents
      FROM buy JOIN shipment x ON x.status = 'arrived' OR x.arrival_date IS NOT NULL OR x.eta <= CURRENT_DATE + buy.alert_missing_document_days
     WHERE buy.alert_missing_document_days IS NOT NULL
  ),
  -- Même reste à payer que la balance âgée fournisseurs (ap_aging_at).
  due AS (
    SELECT i.id, i.invoice_number, s.name AS supplier, i.due_date AS day
      FROM pay JOIN public.ap_invoices i ON i.tenant_id = _tenant AND i.approval_status = 'approved' AND coalesce(i.posting_date, i.invoice_date) <= CURRENT_DATE
      LEFT JOIN public.suppliers s ON s.tenant_id = _tenant AND s.id = i.supplier_id
     WHERE pay.due_days IS NOT NULL AND i.due_date BETWEEN pay.since AND CURRENT_DATE + pay.due_days
       AND i.total > coalesce((SELECT sum(p.amount) FROM public.payments p WHERE p.tenant_id = _tenant AND p.ap_invoice_id = i.id
                                  AND p.payment_type IN ('ap_payment', 'ap_credit', 'ap_advance') AND p.payment_date <= CURRENT_DATE), 0)
  )
  -- La date fait partie de la clé : une nouvelle date promise, dépassée à son tour, alerte de nouveau.
  SELECT 'procurement', 'purchase-order-late:' || id || ':' || day, 'purchase_order_late', 'warning', 'Commande en retard : ' || po_number,
         coalesce(supplier, 'Fournisseur') || ' devait livrer le ' || to_char(day, 'DD/MM/YYYY') || '. Relancez le fournisseur ou replanifiez la livraison.',
         '/procurement/transactions?tab=po&po=' || id, jsonb_build_object('number', po_number, 'supplier', coalesce(supplier, ''), 'day', day) FROM late_order
  UNION ALL
  SELECT 'procurement', 'purchase-shipment-late:' || id || ':' || eta, 'purchase_shipment_late', 'warning', 'Expédition en retard : ' || file_number,
         'Arrivée attendue le ' || to_char(eta, 'DD/MM/YYYY') || ', toujours pas enregistrée.',
         '/procurement/transactions?tab=imports&file=' || id || '&section=tracking', jsonb_build_object('number', file_number, 'day', eta)
    FROM moving, buy WHERE buy.alert_late_shipments AND eta BETWEEN buy.alerts_since AND CURRENT_DATE - 1
  UNION ALL
  SELECT 'procurement', 'purchase-shipment-delayed:' || id || ':' || eta, 'purchase_shipment_delayed', 'info', 'Arrivée repoussée : ' || file_number,
         'Nouvelle arrivée prévue le ' || to_char(eta, 'DD/MM/YYYY') || '.',
         '/procurement/transactions?tab=imports&file=' || id || '&section=tracking', jsonb_build_object('number', file_number, 'day', eta)
    FROM moving, buy WHERE buy.alert_late_shipments AND eta >= CURRENT_DATE AND eta > initial_eta
  UNION ALL
  SELECT 'procurement', 'purchase-document-missing:' || id, 'purchase_document_missing', 'warning', 'Pièce manquante : ' || file_number,
         'Exigée avant le dédouanement : ' || documents || '.',
         '/procurement/transactions?tab=imports&file=' || id || '&section=documents', jsonb_build_object('number', file_number, 'documents', documents) FROM lacking WHERE documents IS NOT NULL
  UNION ALL
  SELECT 'ap', 'purchase-invoice-due:' || id || ':' || day, 'ap_invoice_due', 'info', 'Facture à payer : ' || invoice_number,
         coalesce(supplier, 'Fournisseur') || ', échéance le ' || to_char(day, 'DD/MM/YYYY') || '.',
         '/payables/transactions?invoice=' || id, jsonb_build_object('number', invoice_number, 'supplier', coalesce(supplier, ''), 'day', day) FROM due WHERE day >= CURRENT_DATE
  UNION ALL
  SELECT 'ap', 'purchase-invoice-overdue:' || id || ':' || day, 'ap_invoice_overdue', 'warning', 'Facture échue : ' || invoice_number,
         coalesce(supplier, 'Fournisseur') || ', échéance dépassée depuis le ' || to_char(day, 'DD/MM/YYYY') || '.',
         '/payables/transactions?invoice=' || id, jsonb_build_object('number', invoice_number, 'supplier', coalesce(supplier, ''), 'day', day) FROM due WHERE day < CURRENT_DATE
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.purchasing_alerts(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- ─── Passage régulier (API sur site, pg_cron dans le nuage) ───
CREATE FUNCTION qerp_jobs.purchasing_alert_tick() RETURNS TABLE (tenant_id uuid, opened integer, closed integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
#variable_conflict use_column
DECLARE _company uuid; _added integer; _ended integer;
BEGIN
  -- Deux passages simultanés (API relancée, tâche en retard) : le second n'a rien à ajouter.
  IF NOT pg_try_advisory_xact_lock(hashtext('qerp_jobs.purchasing_alert_tick')) THEN RETURN; END IF;
  FOR _company IN SELECT DISTINCT m.tenant_id FROM public.tenant_modules m WHERE m.module_name IN ('Procurement', 'AP') ORDER BY 1 LOOP
    WITH now_due AS MATERIALIZED (SELECT * FROM qerp_module_internal.purchasing_alerts(_company)),
    added AS (
      INSERT INTO public.erp_alerts (tenant_id, module, alert_type, severity, title, message, action_required, source_key, link, params)
      SELECT _company, w.module, w.alert_type, w.severity, w.title, w.message, true, w.source_key, w.link, w.params FROM now_due w
      -- Fermée par une personne, elle le reste ; fermée par le système, elle revient si la cause revient.
      ON CONFLICT (tenant_id, source_key) WHERE source_key IS NOT NULL DO UPDATE
        SET is_resolved = false, resolved_at = NULL, resolved_by = NULL, read_at = NULL, created_at = now(), title = excluded.title, message = excluded.message, params = excluded.params
        WHERE erp_alerts.is_resolved AND erp_alerts.resolved_by = 'system'
      RETURNING 1),
    -- Une pièce déposée sur deux : le texte suit, sans prévenir de nouveau.
    refreshed AS (
      UPDATE public.erp_alerts a SET title = w.title, message = w.message, params = w.params FROM now_due w
       WHERE a.tenant_id = _company AND a.source_key = w.source_key AND NOT a.is_resolved AND a.params IS DISTINCT FROM w.params RETURNING 1),
    ended AS (
      UPDATE public.erp_alerts a SET is_resolved = true, resolved_at = now(), resolved_by = 'system'
       WHERE a.tenant_id = _company AND a.source_key LIKE 'purchase-%' AND NOT a.is_resolved AND NOT EXISTS (SELECT 1 FROM now_due w WHERE w.source_key = a.source_key) RETURNING 1)
    SELECT (SELECT count(*) FROM added), (SELECT count(*) FROM ended) INTO _added, _ended;
    RETURN QUERY SELECT _company, _added, _ended;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION qerp_jobs.purchasing_alert_tick() FROM PUBLIC, anon, authenticated, service_role;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'qerp_api') THEN GRANT EXECUTE ON FUNCTION qerp_jobs.purchasing_alert_tick() TO qerp_api; END IF;
END $$;
