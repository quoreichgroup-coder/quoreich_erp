-- V478 — Grand livre + Maintenance (audit 65, D8 et D10). Lecture seule : aucune écriture, aucune table.
-- D8.  Concordance entre le coût réel des ordres de maintenance et le grand livre, par ordre et par nature
--      (pièces, main-d'œuvre), sur une période. Le rapprochement suit les LIENS DE PIÈCE existants
--      (stock_movements.journal_entry_id, eam_confirmations.labour_entry_id), pas la section analytique :
--      plusieurs ordres partagent la section de leur équipement. Les écarts dus à un réglage sont nommés.
--      Les prestations ne sont pas rapprochées ici : leur charge est la facture fournisseur elle-même.
--      La période s'applique aux DEUX côtés : une écriture liée mais datée hors période (clôture financière,
--      contre-passation après clôture de période) est montrée à part et l'écart est nommé.
-- D10. Ordres de maintenance liés à une écriture du journal.
-- Les deux fonctions lisent sous les droits de l'appelant : les coûts de la maintenance restent masqués aux
-- membres sans accès au module (décision D-D du gel Maintenance, V404). La concordance le dit par un refus ;
-- le lien depuis l'écriture ne rend alors aucune ligne.

CREATE FUNCTION public.maintenance_gl_reconciliation(_from date, _to date)
RETURNS TABLE(order_id uuid, order_number text, nature text, order_amount numeric, gl_amount numeric,
              pending_amount numeric, other_period_amount numeric, unvalued_hours numeric, reason text)
LANGUAGE plpgsql STABLE SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _permanent boolean; _post boolean;
BEGIN
  IF NOT public.can_access_alert_module('Maintenance') THEN
    RAISE EXCEPTION 'Concordance de la maintenance : accès au module Maintenance requis' USING ERRCODE = '42501';
  END IF;
  -- Sans le grand livre, les écritures sont masquées : chaque ligne paraîtrait sans écriture.
  IF NOT public.company_module_active('GL') THEN
    RAISE EXCEPTION 'Concordance de la maintenance : le module Grand livre n''est pas actif' USING ERRCODE = '42501';
  END IF;
  IF _from IS NULL OR _to IS NULL OR _from > _to THEN
    RAISE EXCEPTION 'Période invalide' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE((SELECT s.auto_je_on_movement FROM public.inventory_settings s WHERE s.tenant_id = _tenant), true),
         COALESCE((SELECT s.post_labour_cost FROM public.eam_settings s WHERE s.tenant_id = _tenant), false)
    INTO _permanent, _post;
  RETURN QUERY
  WITH parts AS (
    -- Une sortie ou un retour = un mouvement de stock = au plus une écriture.
    SELECT i.work_order_id,
           CASE i.kind WHEN 'return' THEN -1 ELSE 1 END * round(i.quantity * i.unit_cost, 2) AS amount,
           e.id AS entry_id, e.status, (e.entry_date BETWEEN _from AND _to) AS in_period,
           CASE i.kind WHEN 'return' THEN -1 ELSE 1 END
             * COALESCE((SELECT sum(l.debit) FROM public.journal_lines l WHERE l.entry_id = e.id), 0) AS entry_amount
      FROM public.eam_work_order_issues i
      LEFT JOIN public.stock_movements m ON m.id = i.stock_movement_id
      LEFT JOIN public.journal_entries e ON e.id = m.journal_entry_id AND e.status IN ('posted', 'reversed', 'consolidated', 'pending')
     WHERE i.tenant_id = _tenant AND i.movement_date BETWEEN _from AND _to),
  parts_by_order AS (
    SELECT p.work_order_id, sum(p.amount) AS order_amount,
           COALESCE(sum(p.entry_amount) FILTER (WHERE p.status <> 'pending' AND p.in_period), 0) AS gl_amount,
           COALESCE(sum(p.entry_amount) FILTER (WHERE p.status = 'pending'), 0) AS pending_amount,
           COALESCE(sum(p.entry_amount) FILTER (WHERE p.status <> 'pending' AND NOT p.in_period), 0) AS other_period_amount,
           bool_or(p.entry_id IS NULL AND p.amount <> 0) AS has_unposted
      FROM parts p GROUP BY p.work_order_id),
  rated AS (
    -- Taux d'un temps : le taux figé à la saisie ; sinon, comme sur l'ordre et à la clôture financière, le taux du
    -- poste de l'opération, ou le taux unique des opérations pour un temps saisi sur l'ordre entier.
    SELECT c.id, c.work_order_id, c.work_date, c.hours, c.labour_entry_id,
           COALESCE(c.hourly_rate, CASE WHEN c.operation_id IS NULL THEN
             (SELECT CASE WHEN count(*) > 0 AND count(*) = count(wc.hourly_rate) AND count(DISTINCT wc.hourly_rate) = 1 THEN max(wc.hourly_rate) END
                FROM public.eam_work_order_operations o
                LEFT JOIN public.eam_work_centers wc ON wc.tenant_id = o.tenant_id AND wc.id = o.work_center_id
               WHERE o.tenant_id = c.tenant_id AND o.work_order_id = c.work_order_id)
             ELSE (SELECT wc.hourly_rate FROM public.eam_work_order_operations o
                     JOIN public.eam_work_centers wc ON wc.tenant_id = o.tenant_id AND wc.id = o.work_center_id
                    WHERE o.id = c.operation_id) END) AS rate
      FROM public.eam_confirmations c WHERE c.tenant_id = _tenant),
  entry_totals AS (
    -- Une écriture de main-d'œuvre peut regrouper plusieurs temps (clôture financière) : sa valeur est répartie
    -- au prorata des temps qu'elle porte ; son signe est celui de leur somme (une contre-passation inverse les comptes).
    SELECT r.labour_entry_id AS entry_id, sum(r.hours * r.rate) AS total
      FROM rated r WHERE r.labour_entry_id IS NOT NULL GROUP BY r.labour_entry_id),
  labour AS (
    SELECT r.work_order_id, r.hours, r.rate,
           round(COALESCE(r.hours * r.rate, 0), 2) AS amount,
           e.id AS entry_id, e.status, (e.entry_date BETWEEN _from AND _to) AS in_period,
           CASE WHEN e.id IS NULL OR COALESCE(t.total, 0) = 0 THEN 0
                ELSE sign(t.total) * (SELECT sum(l.debit) FROM public.journal_lines l WHERE l.entry_id = e.id)
                     * (r.hours * r.rate) / t.total END AS entry_amount
      FROM rated r
      LEFT JOIN public.journal_entries e ON e.id = r.labour_entry_id AND e.status IN ('posted', 'reversed', 'consolidated', 'pending')
      LEFT JOIN entry_totals t ON t.entry_id = e.id
     WHERE r.work_date BETWEEN _from AND _to),
  labour_by_order AS (
    SELECT b.work_order_id, sum(b.amount) AS order_amount,
           round(COALESCE(sum(b.entry_amount) FILTER (WHERE b.status <> 'pending' AND b.in_period), 0), 2) AS gl_amount,
           round(COALESCE(sum(b.entry_amount) FILTER (WHERE b.status = 'pending'), 0), 2) AS pending_amount,
           round(COALESCE(sum(b.entry_amount) FILTER (WHERE b.status <> 'pending' AND NOT b.in_period), 0), 2) AS other_period_amount,
           COALESCE(sum(b.hours) FILTER (WHERE b.rate IS NULL), 0) AS unvalued_hours,
           bool_or(b.entry_id IS NULL AND b.amount <> 0) AS has_unposted
      FROM labour b GROUP BY b.work_order_id)
  SELECT w.id, w.number, 'parts'::text, p.order_amount, p.gl_amount, p.pending_amount, p.other_period_amount, 0::numeric,
         CASE WHEN p.order_amount - p.gl_amount - p.pending_amount = 0
                THEN CASE WHEN p.pending_amount <> 0 THEN 'pending_transfer' END
              WHEN p.has_unposted THEN CASE WHEN _permanent THEN 'no_entry' ELSE 'periodic_inventory' END
              WHEN p.order_amount - p.gl_amount - p.pending_amount - p.other_period_amount = 0 THEN 'entry_other_period'
              ELSE 'amount_differs' END
    FROM parts_by_order p JOIN public.eam_work_orders w ON w.id = p.work_order_id
  UNION ALL
  SELECT w.id, w.number, 'labour'::text, b.order_amount, b.gl_amount, b.pending_amount, b.other_period_amount, b.unvalued_hours,
         CASE WHEN b.order_amount - b.gl_amount - b.pending_amount = 0
                THEN CASE WHEN b.unvalued_hours <> 0 THEN 'no_rate' WHEN b.pending_amount <> 0 THEN 'pending_transfer' END
              WHEN b.has_unposted THEN CASE WHEN _post THEN 'labour_awaiting_close' ELSE 'labour_not_posted' END
              WHEN b.order_amount - b.gl_amount - b.pending_amount - b.other_period_amount = 0 THEN 'entry_other_period'
              ELSE 'amount_differs' END
    FROM labour_by_order b JOIN public.eam_work_orders w ON w.id = b.work_order_id
   ORDER BY 2, 3;
END $$;
REVOKE ALL ON FUNCTION public.maintenance_gl_reconciliation(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.maintenance_gl_reconciliation(date, date) TO authenticated;

CREATE FUNCTION public.journal_entry_maintenance_orders(_entry uuid)
RETURNS TABLE(order_id uuid, order_number text, order_title text, nature text)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT DISTINCT w.id, w.number, w.title, x.nature
    FROM (
      SELECT c.work_order_id, 'labour'::text AS nature FROM public.eam_confirmations c WHERE c.labour_entry_id = _entry
      UNION
      SELECT m.reference_id, 'parts'::text FROM public.stock_movements m
       WHERE m.journal_entry_id = _entry AND m.reference_type = 'eam_work_order') x
    JOIN public.eam_work_orders w ON w.id = x.work_order_id
   WHERE w.tenant_id = public.get_user_tenant_id(auth.uid())
   ORDER BY 2, 4
$$;
REVOKE ALL ON FUNCTION public.journal_entry_maintenance_orders(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.journal_entry_maintenance_orders(uuid) TO authenticated;
