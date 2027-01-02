-- V814 : audit Achats, Fournisseurs et Notes de frais. Aucune nouvelle table ni nouveau droit.
-- A1  Rapprochement : deux lignes de facture sur la même ligne de commande se contrôlent ensemble (quantité et prix).
-- A2, A3 Le contrôle global de la commande compte aussi les montants sans ligne de commande : facture d'en-tête, ligne libre.
-- A4  Réception : deux lignes de réception sur la même ligne de commande ne dépassent pas, ensemble, le reste à recevoir.
-- A5  Commande issue d'une attribution de prix : la demande est retrouvée par ses lignes, pas seulement par son lien unique.
-- A6  Commande annulée sans réception : sa demande redevient approuvée et reconvertible, avec trace.
-- A7  Avance en devise imputée : dette au cours de la facture, avance à son propre cours, différence en gain ou perte de change.
-- A8  Avoir d'un retour en devise : au cours de la facture créditée.
-- A9, A10 Factures non parvenues : une réception n'engage que ce qui n'est pas déjà facturé.
-- A11 Retour crédité : la quantité créditée n'est plus comptée comme facturée, le remplacement se facture.
-- A12 Notes de frais : une personne qui a modifié la note ne l'approuve pas.
-- A13 Ligne de frais « sans TVA » : choix explicite, la catégorie ne remet pas son code par défaut.
-- A17 Soumission d'une facture : la commande est verrouillée, puis la facture (même ordre que les retours et les réceptions).

-- Quantités et montants facturés d'une commande ---------------------------------------------------------------
-- Quantité retournée et déjà créditée sur une facture rattachée à cette ligne de commande.
CREATE FUNCTION public.po_line_credited(_po_line uuid) RETURNS numeric
 LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT COALESCE(sum(rl.quantity), 0) FROM public.supplier_return_lines rl
    JOIN public.supplier_returns r ON r.id = rl.return_id JOIN public.ap_credit_notes c ON c.id = r.credit_note_id
   WHERE rl.po_line_id = _po_line AND EXISTS (SELECT 1 FROM public.ap_invoice_lines l WHERE l.invoice_id = c.invoice_id AND l.po_line_id = _po_line)
$$;
REVOKE ALL ON FUNCTION public.po_line_credited(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.po_line_credited(uuid) TO authenticated;

-- HT facturé sur une commande sans citer ses lignes : facture d'en-tête, ou lignes libres. Un écart accepté par un tiers
-- (dérogation) sur les lignes libres d'une facture rattachée n'entame pas le reste à facturer ; un retour crédité le rouvre.
CREATE FUNCTION public.po_unlinked_invoiced(_po uuid, _except uuid) RETURNS numeric
 LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT COALESCE(sum(CASE
           WHEN NOT k.linked THEN greatest(i.subtotal - COALESCE((SELECT sum(r.total_value) FROM public.ap_credit_notes c
                                                 JOIN public.supplier_returns r ON r.credit_note_id = c.id WHERE c.invoice_id = i.id), 0), 0)
           WHEN i.match_waived_by IS NOT NULL AND i.match_waived_subtotal IS NOT DISTINCT FROM i.subtotal THEN 0
           ELSE k.free END), 0)
    FROM public.ap_invoices i
    CROSS JOIN LATERAL (SELECT COALESCE(bool_or(l.po_line_id IS NOT NULL), false) AS linked,
                               COALESCE(sum(l.net_amount) FILTER (WHERE l.po_line_id IS NULL), 0) AS free
                          FROM public.ap_invoice_lines l WHERE l.invoice_id = i.id) k
   WHERE i.po_id = _po AND i.approval_status IN ('submitted', 'approved') AND (_except IS NULL OR i.id <> _except)
$$;
REVOKE ALL ON FUNCTION public.po_unlinked_invoiced(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.po_unlinked_invoiced(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.po_line_invoiced(_po_line uuid, _except uuid DEFAULT NULL::uuid)
 RETURNS numeric
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE(sum(l.quantity), 0) - public.po_line_credited(_po_line) FROM public.ap_invoice_lines l JOIN public.ap_invoices i ON i.id = l.invoice_id
   WHERE l.po_line_id = _po_line AND i.approval_status IN ('submitted', 'approved') AND (_except IS NULL OR i.id <> _except)
$function$;

-- Le coût de réception d'une ligne se lit sous RLS, comme les quantités.
GRANT EXECUTE ON FUNCTION public.po_line_receipt_cost(uuid) TO authenticated;

-- Le montant déjà facturé sans ligne de commande réduit ce qui reste à reprendre, dans l'ordre des lignes.
CREATE OR REPLACE FUNCTION public.ap_po_lines_to_invoice(_po uuid, _except uuid DEFAULT NULL::uuid)
 RETURNS TABLE(po_line_id uuid, description text, unit_cost numeric, ordered numeric, received numeric, invoiced numeric, remaining numeric, fx_unit_cost numeric, currency text, item_id uuid, price_amount text, price_currency text, price_unit text, price_source text, supplier_item_id uuid, base_unit_cost_text text, entry_unit_id uuid, entry_unit_code text, base_unit_code text, entry_quantity numeric, entry_unit_price text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  SELECT pl.id, COALESCE(pl.description, i.name, 'Ligne'), pl.unit_cost, pl.quantity, public.po_line_received(pl.id), public.po_line_invoiced(pl.id, _except),
         CASE WHEN f.libre <= 0 OR f.cout <= 0 THEN f.reste
              ELSE round(f.reste - least(f.reste, greatest(f.libre - COALESCE(sum(f.reste * f.cout) OVER (ORDER BY pl.line_seq, pl.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0), 0) / f.cout), 3) END, pl.fx_unit_cost, po.currency, pl.item_id,
         coalesce(pl.price_amount, coalesce(pl.fx_unit_cost,pl.unit_cost)::text), pl.price_currency, pl.price_unit, pl.price_source, pl.supplier_item_id, pl.unit_cost::text,
         pl.entry_unit_id, pl.entry_unit_code, pl.base_unit_code, pl.entry_quantity, trim_scale(pl.entry_unit_price)::text
    FROM public.po_lines pl JOIN public.purchase_orders po ON po.id = pl.po_id
    LEFT JOIN public.items i ON i.id = pl.item_id
    CROSS JOIN (SELECT public.po_unlinked_invoiced(_po, _except) AS libre) u
    CROSS JOIN LATERAL (SELECT greatest(public.po_line_received(pl.id) - public.po_line_invoiced(pl.id, _except), 0) AS reste,
                               COALESCE(public.po_line_receipt_cost(pl.id), 0) AS cout, u.libre) f
   WHERE pl.po_id = _po AND po.tenant_id = public.get_user_tenant_id(auth.uid())
   ORDER BY pl.line_seq
$function$;

-- Soumission d'une facture (A1, A2, A3, A17) ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION qerp_module_internal.ap_invoice_submit(_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _inv public.ap_invoices%ROWTYPE := public.ap_invoice_for_caller(_id);
  _po_required text;
  _three_way boolean;
  _gr_required boolean;
  _tol_pct numeric;
  _tol_amount numeric;
  _recu numeric;
  _deja numeric;
  _reste numeric;
  _tol numeric;
  _t record;
  _n integer := 0;
  _lines_po boolean;
  _l record;
  _recu_q numeric;
  _fact_q numeric;
  _ecart numeric;
  _libre boolean := false;
  _montant numeric;
BEGIN
  -- Deux factures de la même commande se soumettent l'une après l'autre : commande d'abord, facture ensuite.
  IF _inv.po_id IS NOT NULL THEN PERFORM 1 FROM public.purchase_orders WHERE id = _inv.po_id FOR UPDATE; END IF;
  SELECT * INTO _inv FROM public.ap_invoices WHERE id = _id FOR UPDATE;
  IF public.has_permission(auth.uid(), 'ap.invoice') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit de saisie des factures fournisseurs requis pour soumettre cette facture' USING ERRCODE = '42501';
  END IF;
  IF _inv.approval_status NOT IN ('draft', 'rejected', 'pending') THEN
    RAISE EXCEPTION 'La facture % est « % » : seule une facture en brouillon ou rejetée se soumet',
      _inv.invoice_number, _inv.approval_status USING ERRCODE = 'QG008';
  END IF;
  IF COALESCE(_inv.subtotal, 0) <= 0 THEN
    RAISE EXCEPTION 'La facture % n''a pas de montant HT', _inv.invoice_number USING ERRCODE = 'QG008';
  END IF;

  IF _inv.control_total IS NOT NULL AND round(_inv.control_total, 2) <> round(COALESCE(_inv.fx_total, _inv.total), 2) THEN
    RAISE EXCEPTION 'Facture % : montant TTC de contrôle % différent du total des lignes %', _inv.invoice_number, _inv.control_total, COALESCE(_inv.fx_total, _inv.total)
      USING ERRCODE = 'QG008', HINT = 'Corriger les lignes ou le montant TTC de la facture papier.';
  END IF;
  _lines_po := EXISTS (SELECT 1 FROM public.ap_invoice_lines WHERE invoice_id = _id AND po_line_id IS NOT NULL);
  IF qerp_module_internal.ap_missing_sections(_id) IS NOT NULL THEN
    RAISE EXCEPTION 'Facture % : section analytique obligatoire absente (%)', _inv.invoice_number, qerp_module_internal.ap_missing_sections(_id)
      USING ERRCODE = 'QG002', HINT = 'Choisissez la section sur la ligne ou sur la facture.';
  END IF;

  SELECT g.po_required, g.three_way_match INTO _po_required, _three_way
    FROM public.ap_general_settings g WHERE g.tenant_id = _inv.tenant_id;
  _po_required := COALESCE(_po_required, 'mandatory'); _three_way := COALESCE(_three_way, true)
    AND NOT (_inv.match_waived_by IS NOT NULL AND _inv.match_waived_subtotal IS NOT DISTINCT FROM _inv.subtotal);
  SELECT s.require_gr_before_ap, s.three_way_tolerance_pct, s.three_way_tolerance_amount
    INTO _gr_required, _tol_pct, _tol_amount
    FROM public.procurement_settings s WHERE s.tenant_id = _inv.tenant_id;
  _gr_required := COALESCE(_gr_required, true);

  IF COALESCE(_po_required, 'optional') = 'mandatory' AND _inv.po_id IS NULL THEN
    RAISE EXCEPTION 'La société exige un bon de commande : la facture % doit citer la commande du fournisseur', _inv.invoice_number
      USING ERRCODE = 'QG008', HINT = 'Paramètres fournisseurs : « bon de commande requis ».';
  END IF;

  IF _inv.po_id IS NOT NULL THEN
    -- Reçu facturable : net de tous les retours fournisseurs (V52).
    SELECT COALESCE(sum(gl.quantity_received * COALESCE(gl.receipt_unit_cost, pl.unit_cost)), 0)
           - COALESCE((SELECT sum(rl.quantity * rl.unit_cost) FROM public.supplier_return_lines rl
                         JOIN public.supplier_returns sr ON sr.id = rl.return_id WHERE sr.po_id = _inv.po_id), 0) INTO _recu
      FROM public.gr_lines gl
      JOIN public.goods_receipts g ON g.id = gl.gr_id AND g.status = 'completed'
      JOIN public.po_lines pl ON pl.id = gl.po_line_id
     WHERE g.po_id = _inv.po_id;
    IF COALESCE(_gr_required, false) AND _recu = 0 THEN
      RAISE EXCEPTION 'La société exige une réception avant la facture : la commande citée par % n''a aucune réception validée',
        _inv.invoice_number USING ERRCODE = 'QG008', HINT = 'Paramètres des achats : « réception avant facture ».';
    END IF;
    -- Contrôle global dès qu'un montant ne cite aucune ligne de la commande, sur cette facture ou sur une autre. Les lignes
    -- rattachées y comptent à leur coût de réception ; leur prix se contrôle plus bas, ligne à ligne.
    _deja := public.po_unlinked_invoiced(_inv.po_id, _id);
    _libre := _lines_po AND EXISTS (SELECT 1 FROM public.ap_invoice_lines WHERE invoice_id = _id AND po_line_id IS NULL AND net_amount <> 0);
    IF COALESCE(_three_way, false) AND (NOT _lines_po OR _libre OR _deja > 0) THEN
      _deja := _deja + COALESCE((SELECT sum(round(public.po_line_invoiced(pl.id, _id) * COALESCE(public.po_line_receipt_cost(pl.id), 0), 2))
                                   FROM public.po_lines pl WHERE pl.po_id = _inv.po_id), 0);
      _montant := CASE WHEN NOT _lines_po THEN _inv.subtotal ELSE (
        SELECT sum(CASE WHEN l.po_line_id IS NULL THEN l.net_amount ELSE round(l.quantity * COALESCE(public.po_line_receipt_cost(l.po_line_id), 0), 2) END)
          FROM public.ap_invoice_lines l WHERE l.invoice_id = _id) END;
      _reste := _recu - _deja;
      _tol := greatest(COALESCE(_tol_amount, 0), _reste * COALESCE(_tol_pct, 0) / 100);
      IF _montant > _reste + _tol THEN
        IF _libre THEN
          RAISE EXCEPTION 'Rapprochement à 3 voies : % HT facturé, lignes hors commande comprises, pour % reçu non encore facturé (tolérance %) sur la commande. Au-delà, une personne qui n''a ni saisi ni modifié la facture peut accepter l''écart avec un motif',
            _montant, greatest(_reste, 0), round(_tol, 2) USING ERRCODE = 'QG008',
            HINT = 'Facturer au plus la valeur reçue, réceptionner le reste, ou faire accepter l''écart.';
        END IF;
        RAISE EXCEPTION 'Rapprochement à 3 voies : % HT facturé pour % reçu non encore facturé (tolérance %) sur la commande',
          _montant, _reste, round(_tol, 2) USING ERRCODE = 'QG008',
          HINT = 'Facturer au plus la valeur reçue, ou réceptionner le reste de la commande.';
      END IF;
    END IF;
  END IF;

  -- Rapprochement à 3 voies par ligne de commande : les lignes de facture qui citent la même se contrôlent ensemble.
  IF _lines_po THEN
    FOR _l IN SELECT l.po_line_id, min(l.line_no) AS line_no, (array_agg(l.description ORDER BY l.line_no))[1] AS description,
                      sum(l.quantity) AS quantity, sum(l.unit_price * (1 - l.discount_pct / 100) * l.quantity) AS montant, CASE WHEN po.currency IS NOT NULL AND po.currency = _inv.currency AND pl.fx_unit_cost IS NOT NULL
                                 THEN round(pl.fx_unit_cost * _inv.exchange_rate, 4) ELSE pl.unit_cost END AS unit_cost
                 FROM public.ap_invoice_lines l JOIN public.po_lines pl ON pl.id = l.po_line_id JOIN public.purchase_orders po ON po.id = pl.po_id
               WHERE l.invoice_id = _id GROUP BY l.po_line_id, pl.id, po.id ORDER BY 2 LOOP
      _recu_q := public.po_line_received(_l.po_line_id);
      IF COALESCE(_gr_required, false) AND _recu_q <= 0 THEN
        RAISE EXCEPTION 'Ligne % (« % ») : aucune réception validée, la société exige la réception avant la facture', _l.line_no, _l.description
          USING ERRCODE = 'QG008', HINT = 'Paramètres des achats : « réception avant facture ».';
      END IF;
      IF COALESCE(_three_way, false) THEN
        _fact_q := public.po_line_invoiced(_l.po_line_id, _id);
        IF _l.quantity > (_recu_q - _fact_q) * (1 + COALESCE(_tol_pct, 0) / 100) THEN
          RAISE EXCEPTION 'Rapprochement à 3 voies, ligne % (« % ») : % facturé pour % reçu non encore facturé', _l.line_no, _l.description,
            _l.quantity, greatest(_recu_q - _fact_q, 0) USING ERRCODE = 'QG008', HINT = 'Facturer au plus la quantité reçue, ou réceptionner le reste.';
        END IF;
        _ecart := round(_l.montant - COALESCE(_l.unit_cost, 0) * _l.quantity, 2);
        IF _ecart > greatest(COALESCE(_tol_amount, 0), round(COALESCE(_l.unit_cost, 0) * _l.quantity * COALESCE(_tol_pct, 0) / 100, 2)) THEN
          RAISE EXCEPTION 'Rapprochement à 3 voies, ligne % (« % ») : prix % au-dessus du prix commandé % (écart % hors tolérance)', _l.line_no, _l.description,
            round(_l.montant / nullif(_l.quantity, 0), 2), _l.unit_cost, _ecart USING ERRCODE = 'QG008',
            HINT = 'Corriger le prix, ou faire modifier la commande.';
        END IF;
      END IF;
    END LOOP;
  END IF;

  DELETE FROM public.ap_invoice_approvals WHERE invoice_id = _id;
  FOR _t IN
    SELECT * FROM public.ap_approval_thresholds
     WHERE tenant_id = _inv.tenant_id AND (doc_types ILIKE '%facture%' OR doc_types ILIKE '%tous%')
     ORDER BY max_amount NULLS LAST, level
  LOOP
    _n := _n + 1;
    INSERT INTO public.ap_invoice_approvals (tenant_id, invoice_id, level_order, level_label, approver_label, amount)
    VALUES (_inv.tenant_id, _id, _n, _t.level, _t.approver, _inv.total);
    EXIT WHEN _t.max_amount IS NULL OR _inv.total <= _t.max_amount OR _n = 9;
  END LOOP;
  IF _n = 0 THEN
    INSERT INTO public.ap_invoice_approvals (tenant_id, invoice_id, level_order, level_label, approver_label, amount)
    VALUES (_inv.tenant_id, _id, 1, 'L1', 'Approbateur niveau 1', _inv.total);
    _n := 1;
  END IF;

  UPDATE public.ap_invoices SET approval_status = 'submitted' WHERE id = _id;
  RETURN _n;
END $function$;

-- Réception (A4) ----------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.on_gr_completed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _po public.purchase_orders%ROWTYPE;
  _ligne record;
  _lignes integer;
  _restant numeric;
BEGIN
  -- En-tête figé et création « en attente » : garde_goods_receipt (BEFORE). Ici, la validation.
  IF TG_OP <> 'UPDATE' OR NEW.status <> 'completed' OR OLD.status = 'completed' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO _po FROM public.purchase_orders WHERE id = NEW.po_id FOR UPDATE;
  IF NOT FOUND OR _po.tenant_id <> NEW.tenant_id THEN
    RAISE EXCEPTION 'Réception % : commande introuvable', NEW.gr_number USING ERRCODE = 'QG004';
  END IF;
  IF _po.status NOT IN ('approved', 'ordered', 'partially_received') THEN
    RAISE EXCEPTION 'Réception refusée : la commande % est « % » (approuvée, commandée ou partiellement reçue requise)',
      _po.po_number, _po.status USING ERRCODE = 'QG004';
  END IF;

  -- La réception est datée : elle tombe dans une période ouverte des achats (calendrier V33).
  PERFORM public.assert_fiscal_period_open(NEW.tenant_id, NEW.receipt_date, 'PURCHASING');

  SELECT count(*) INTO _lignes FROM public.gr_lines WHERE gr_id = NEW.id;
  IF _lignes = 0 THEN
    RAISE EXCEPTION 'Réception % sans ligne', NEW.gr_number USING ERRCODE = 'QG004';
  END IF;

  -- Chaque ligne reçue se rapporte à une ligne de CETTE commande, sans dépasser le restant dû.
  FOR _ligne IN
    SELECT gl.id, gl.po_line_id, gl.item_id AS gr_item, gl.quantity_received, gl.quantity_rejected,
           sum(gl.quantity_received) OVER (PARTITION BY gl.po_line_id) AS recu_ici, pl.quantity_closed AS soldee, pl.po_id, pl.quantity AS commande,
           pl.item_id, pl.unit_cost, pl.description,
           COALESCE((SELECT sum(g2.quantity_received) FROM public.gr_lines g2
                       JOIN public.goods_receipts r2 ON r2.id = g2.gr_id
                      WHERE g2.po_line_id = gl.po_line_id AND r2.status = 'completed' AND r2.id <> NEW.id), 0)
             - public.po_line_returned(gl.po_line_id, true) AS deja_recu
    FROM public.gr_lines gl
    LEFT JOIN public.po_lines pl ON pl.id = gl.po_line_id
    WHERE gl.gr_id = NEW.id
  LOOP
    IF _ligne.po_line_id IS NULL OR _ligne.po_id IS DISTINCT FROM NEW.po_id THEN
      RAISE EXCEPTION 'Réception % : chaque ligne doit se rapporter à une ligne de la commande %', NEW.gr_number, _po.po_number
        USING ERRCODE = 'QG004';
    END IF;
    IF _ligne.gr_item IS NOT NULL AND _ligne.item_id IS NOT NULL AND _ligne.gr_item <> _ligne.item_id THEN
      RAISE EXCEPTION 'Réception % : l''article reçu diffère de celui de la ligne de commande « % »', NEW.gr_number,
        COALESCE(_ligne.description, 'ligne') USING ERRCODE = 'QG004';
    END IF;
    IF COALESCE(_ligne.quantity_received, 0) < 0 OR COALESCE(_ligne.quantity_rejected, 0) < 0 THEN
      RAISE EXCEPTION 'Réception % : quantités négatives refusées', NEW.gr_number USING ERRCODE = 'QG004';
    END IF;
    _restant := _ligne.commande - _ligne.soldee - _ligne.deja_recu;
    IF _ligne.recu_ici > greatest(_restant, 0) AND _ligne.soldee > 0 THEN
      RAISE EXCEPTION 'Réception refusée (« % ») : le reliquat de % est soldé. Rouvrez la commande %',
        COALESCE(_ligne.description, 'ligne'), _ligne.soldee, _po.po_number USING ERRCODE = 'QG004';
    END IF;
    IF _ligne.recu_ici > _restant THEN
      RAISE EXCEPTION 'Sur-réception refusée (« % ») : commandé %, déjà reçu %, reçu maintenant %',
        COALESCE(_ligne.description, 'ligne'), _ligne.commande, _ligne.deja_recu, _ligne.recu_ici
        USING ERRCODE = 'QG004';
    END IF;
  END LOOP;

  -- Stock : un seul mouvement par ligne, valorisé au coût de la commande ; apply_stock_movement met
  -- à jour la quantité et le coût moyen (plus de mise à jour directe de items).
  INSERT INTO public.stock_movements (tenant_id, item_id, movement_type, quantity, unit_cost, movement_date,
                                      reference_type, reference_id, created_by, warehouse_id, bin_id)
  SELECT NEW.tenant_id, COALESCE(gl.item_id, pl.item_id), 'receipt', gl.quantity_received, COALESCE(gl.receipt_unit_cost, pl.unit_cost, 0),
         COALESCE(NEW.receipt_date, CURRENT_DATE), 'goods_receipt', NEW.id, NEW.received_by, NEW.warehouse_id, gl.bin_id
  FROM public.gr_lines gl
  JOIN public.po_lines pl ON pl.id = gl.po_line_id
  WHERE gl.gr_id = NEW.id AND COALESCE(gl.item_id, pl.item_id) IS NOT NULL AND gl.quantity_received > 0;

  -- Statut de la commande : entièrement reçue ou partiellement reçue.
  UPDATE public.purchase_orders p
     SET status = CASE WHEN NOT EXISTS (
           SELECT 1 FROM public.po_lines pl
            WHERE pl.po_id = p.id
              AND pl.quantity - pl.quantity_closed > COALESCE((SELECT sum(g.quantity_received) FROM public.gr_lines g
                                            JOIN public.goods_receipts r ON r.id = g.gr_id
                                           WHERE g.po_line_id = pl.id AND r.status = 'completed'), 0)
                                - public.po_line_returned(pl.id, true)
         ) THEN 'received' ELSE 'partially_received' END
   WHERE p.id = NEW.po_id;
  RETURN NEW;
END;
$function$;

-- Factures non parvenues (A9, A10) -----------------------------------------------------------------------------
-- Valeur à engager par ligne de commande pour une réception validée : le reçu (net des retours) qui n'est pas déjà facturé.
-- Les factures d'en-tête comptent en valeur, dans l'ordre des lignes. Les lignes libres (frais) n'engagent ni ne libèrent rien.
CREATE FUNCTION qerp_module_internal.receipt_to_accrue(_gr uuid) RETURNS TABLE(po_line_id uuid, amount numeric)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH l AS (
    SELECT gl.po_line_id AS id, pl.po_id, pl.line_seq, sum(gl.quantity_received) AS qty,
           sum(gl.quantity_received * COALESCE(gl.receipt_unit_cost, pl.unit_cost, 0)) AS value
      FROM public.gr_lines gl JOIN public.po_lines pl ON pl.id = gl.po_line_id
     WHERE gl.gr_id = _gr AND gl.quantity_received > 0 GROUP BY 1, 2, 3
  ), o AS (SELECT DISTINCT l.po_id FROM l
  ), p AS (
    -- Par ligne de commande : facturé approuvé net des retours crédités, et reçu avant cette réception net des retours.
    SELECT pl.id, COALESCE((SELECT sum(x.quantity) FROM public.ap_invoice_lines x JOIN public.ap_invoices i ON i.id = x.invoice_id AND i.approval_status = 'approved'
                             WHERE x.po_line_id = pl.id), 0) - public.po_line_credited(pl.id) AS facture,
           public.po_line_received(pl.id) - COALESCE((SELECT l.qty FROM l WHERE l.id = pl.id), 0) AS avant,
           COALESCE(public.po_line_receipt_cost(pl.id), 0) AS cout
      FROM public.po_lines pl JOIN o ON o.po_id = pl.po_id
  ), h AS (
    SELECT greatest(
      COALESCE((SELECT sum(greatest(i.subtotal - COALESCE((SELECT sum(r.total_value) FROM public.ap_credit_notes c
                                       JOIN public.supplier_returns r ON r.credit_note_id = c.id WHERE c.invoice_id = i.id), 0), 0))
                  FROM public.ap_invoices i JOIN o ON o.po_id = i.po_id
                 WHERE i.approval_status = 'approved' AND NOT EXISTS (SELECT 1 FROM public.ap_invoice_lines x WHERE x.invoice_id = i.id)), 0)
      - (SELECT sum(greatest(p.avant - p.facture, 0) * p.cout) FROM p), 0) AS reste
  ), a AS (
    SELECT l.id, l.line_seq, round(l.value * greatest(l.qty - greatest(p.facture - p.avant, 0), 0) / l.qty, 2) AS v FROM l JOIN p ON p.id = l.id
  )
  SELECT a.id, a.v - least(a.v, greatest(h.reste - COALESCE(sum(a.v) OVER (ORDER BY a.line_seq, a.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0), 0))
    FROM a CROSS JOIN h
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.receipt_to_accrue(uuid) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.on_gr_grni()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE _entry uuid; _who uuid; _g record; _jl uuid; _label text; _sum numeric := 0; _purchases uuid; _grni uuid;
BEGIN
  IF TG_OP <> 'UPDATE' OR NEW.status <> 'completed' OR OLD.status = 'completed' THEN RETURN NULL; END IF;
  IF NOT COALESCE((public.procurement_setting(NEW.tenant_id)).grni_on_receipt, false) THEN RETURN NULL; END IF;
  IF NOT EXISTS (SELECT 1 FROM qerp_module_internal.receipt_to_accrue(NEW.id) a WHERE a.amount > 0) THEN RETURN NULL; END IF;
  _purchases := public.require_posting_account(NEW.tenant_id, 'PURCHASES', public.supplier_account_set((SELECT po.supplier_id FROM public.purchase_orders po WHERE po.id = NEW.po_id)));
  _grni := public.require_posting_account(NEW.tenant_id, 'GRNI', public.supplier_account_set((SELECT po.supplier_id FROM public.purchase_orders po WHERE po.id = NEW.po_id)));
  _who := COALESCE(auth.uid(), NEW.received_by);
  _label := 'Réception ' || NEW.gr_number || ' — factures non parvenues';
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (NEW.tenant_id, 'JE-GOODS_-' || to_char(now(), 'YYYYMMDDHH24MISSMS') || '-' || substr(gen_random_uuid()::text, 1, 6),
          COALESCE(NEW.receipt_date, CURRENT_DATE), _label, 'goods_receipt', 'draft', _who)
  RETURNING id INTO _entry;
  FOR _g IN
    SELECT public.analytic_key(public.line_effective_analytics('PO', a.po_line_id)) AS k, sum(a.amount) AS m
      FROM qerp_module_internal.receipt_to_accrue(NEW.id) a GROUP BY 1
  LOOP
    CONTINUE WHEN _g.m = 0;
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES (_entry, _purchases, _g.m, 0, _label) RETURNING id INTO _jl;
    IF _g.k <> '' THEN PERFORM public.impute_line_analytics(_jl, string_to_array(_g.k, ',')::uuid[]); END IF;
    _sum := _sum + _g.m;
  END LOOP;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES (_entry, _grni, 0, _sum, _label);
  UPDATE public.journal_entries SET status = 'posted', posted_by = _who, posted_at = now() WHERE id = _entry;
  INSERT INTO public.grni_ledger (tenant_id, po_line_id, source, source_id, amount, journal_entry_id)
  SELECT NEW.tenant_id, a.po_line_id, 'receipt', NEW.id, a.amount, _entry FROM qerp_module_internal.receipt_to_accrue(NEW.id) a WHERE a.amount > 0;
  RETURN NULL;
END $function$;

-- La facture du remplacement ne reprend que sa part des factures non parvenues (A11).
SELECT qerp_module_internal.patch_function('public.ap_invoice_journal_entry(public.ap_invoices)'::regprocedure,
  $a$WHERE x.po_line_id = _l.po_line_id AND i.id <> _inv.id), 0)
$a$, $b$WHERE x.po_line_id = _l.po_line_id AND i.id <> _inv.id), 0) + public.po_line_credited(_l.po_line_id)
$b$);

-- Demandes et commandes (A5, A6) -------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION qerp_module_internal.procurement_submit(_doc_type text, _doc_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _d record;
  _lines integer;
  _levels integer;
BEGIN
  SELECT * INTO _d FROM public.procurement_doc(_doc_type, _doc_id);
  IF public.has_permission(auth.uid(), CASE _doc_type WHEN 'PR' THEN 'procurement.requisition' ELSE 'procurement.order' END) IS NOT TRUE THEN
    RAISE EXCEPTION '%', CASE _doc_type WHEN 'PR' THEN 'Droit de saisie des demandes d''achat requis pour soumettre cette pièce'
      ELSE 'Droit de saisie des commandes fournisseurs requis pour soumettre cette pièce' END USING ERRCODE = '42501';
  END IF;
  IF _d.status NOT IN ('draft', 'rejected') THEN
    RAISE EXCEPTION 'La pièce % est « % » : seule une pièce en brouillon ou rejetée se soumet', _d.number, _d.status
      USING ERRCODE = 'QG007';
  END IF;
  IF _doc_type = 'PR' THEN
    SELECT count(*) INTO _lines FROM public.requisition_lines WHERE requisition_id = _doc_id;
  ELSE
    SELECT count(*) INTO _lines FROM public.po_lines WHERE po_id = _doc_id;
    IF COALESCE((SELECT s.require_pr_before_po FROM public.procurement_settings s WHERE s.tenant_id = _d.tenant_id), false)
       AND NOT EXISTS (SELECT 1 FROM public.purchase_requisitions r WHERE r.po_id = _doc_id)
       -- Attribution à plusieurs fournisseurs : chaque commande cite les lignes de la demande, une seule porte le lien.
       AND NOT EXISTS (SELECT 1 FROM public.po_lines l JOIN public.requisition_lines q ON q.id = l.requisition_line_id WHERE l.po_id = _doc_id) THEN
      RAISE EXCEPTION 'La société exige une demande d''achat avant toute commande : la commande % doit venir d''une demande convertie',
        _d.number USING ERRCODE = 'QG007',
        HINT = 'Paramètres des achats : « demande obligatoire avant commande ».';
    END IF;
  END IF;
  IF _lines = 0 THEN
    RAISE EXCEPTION 'La pièce % n''a aucune ligne' , _d.number USING ERRCODE = 'QG007';
  END IF;

  IF _doc_type = 'PO' THEN PERFORM qerp_module_internal.check_po_contracts(_doc_id); END IF;

  -- Une resoumission repart d'une file vierge.
  DELETE FROM public.procurement_approvals WHERE doc_type = _doc_type AND doc_id = _doc_id;
  PERFORM public.procurement_set_status(_doc_type, _doc_id, 'pending_approval');   -- seed_procurement_approval_queue

  SELECT count(*) INTO _levels FROM public.procurement_approvals WHERE doc_type = _doc_type AND doc_id = _doc_id;
  IF _levels = 0 THEN
    INSERT INTO public.procurement_approvals (tenant_id, doc_type, doc_id, level_order, level_label, approver_role,
                                              sla_hours, sla_due_at, amount)
    VALUES (_d.tenant_id, _doc_type, _doc_id, 1, 'L1', 'Approbateur niveau 1', 24, now() + interval '24 hours', _d.amount);
    _levels := 1;
  END IF;
  RETURN _levels;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.procurement_cancel(_doc_type text, _doc_id uuid, _reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _d record;
  _r record;
BEGIN
  SELECT * INTO _d FROM public.procurement_doc(_doc_type, _doc_id);
  IF _reason IS NULL OR btrim(_reason) = '' THEN
    RAISE EXCEPTION 'Motif d''annulation obligatoire' USING ERRCODE = '22023';
  END IF;
  IF auth.uid() IS DISTINCT FROM _d.creator AND NOT public.has_permission(auth.uid(), 'procurement.approve_l1') THEN
    RAISE EXCEPTION 'Seul l''auteur ou un approbateur annule la pièce %', _d.number USING ERRCODE = '42501';
  END IF;
  IF _doc_type = 'PR' THEN
    IF _d.status NOT IN ('draft', 'pending_approval', 'rejected', 'approved')
       OR EXISTS (SELECT 1 FROM public.purchase_requisitions WHERE id = _doc_id AND po_id IS NOT NULL) THEN
      RAISE EXCEPTION 'La demande % est « % » ou déjà convertie : elle ne s''annule plus', _d.number, _d.status
        USING ERRCODE = 'QG007';
    END IF;
  ELSE
    IF _d.status NOT IN ('draft', 'pending_approval', 'rejected', 'approved', 'ordered')
       OR EXISTS (SELECT 1 FROM public.goods_receipts g WHERE g.po_id = _doc_id AND g.status = 'completed') THEN
      RAISE EXCEPTION 'La commande % est « % » ou déjà réceptionnée : elle ne s''annule plus', _d.number, _d.status
        USING ERRCODE = 'QG007';
    END IF;
  END IF;
  UPDATE public.procurement_approvals SET status = 'skipped', decided_at = now(), comment = btrim(_reason)
   WHERE doc_type = _doc_type AND doc_id = _doc_id AND status = 'pending';
  PERFORM public.procurement_set_status(_doc_type, _doc_id, 'cancelled');

  -- La demande d'une commande annulée redevient approuvée quand plus aucune de ses commandes n'est active. Une commande rejetée
  -- reste active : elle se corrige et se soumet de nouveau. Un article devenu inactif laisse la demande convertie.
  IF _doc_type = 'PO' THEN
    FOR _r IN SELECT r.id, r.tenant_id, r.estimated_total FROM public.purchase_requisitions r
               WHERE r.status = 'converted' AND r.tenant_id = _d.tenant_id
                 AND (r.po_id = _doc_id OR r.id IN (SELECT q.requisition_id FROM public.po_lines l JOIN public.requisition_lines q ON q.id = l.requisition_line_id WHERE l.po_id = _doc_id))
               ORDER BY r.id FOR UPDATE LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM public.purchase_requisitions r JOIN public.purchase_orders h ON h.id = r.po_id WHERE r.id = _r.id AND h.status <> 'cancelled')
                 OR EXISTS (SELECT 1 FROM public.requisition_lines q JOIN public.po_lines l ON l.requisition_line_id = q.id JOIN public.purchase_orders h ON h.id = l.po_id
                             WHERE q.requisition_id = _r.id AND h.status <> 'cancelled')
                 OR EXISTS (SELECT 1 FROM public.requisition_lines q JOIN public.items i ON i.id = q.item_id WHERE q.requisition_id = _r.id AND i.status <> 'active');
      UPDATE public.purchase_requisitions SET status = 'approved', po_id = NULL WHERE id = _r.id;
      -- Trace dans l'historique de la demande (journal des achats) : étape sans décision, jamais en attente.
      INSERT INTO public.procurement_approvals (tenant_id, doc_type, doc_id, level_order, level_label, approver_role, status, decided_by, decided_at, comment, amount)
      VALUES (_r.tenant_id, 'PR', _r.id, 1 + COALESCE((SELECT max(a.level_order) FROM public.procurement_approvals a WHERE a.doc_type = 'PR' AND a.doc_id = _r.id), 0),
              'Commande annulée', 'Demande à reconvertir', 'skipped', auth.uid(), now(), 'Commande ' || _d.number || ' annulée : ' || btrim(_reason), COALESCE(_r.estimated_total, 0));
    END LOOP;
  END IF;
END $function$;

-- Retour d'une demande convertie à l'état approuvé : son budget était déjà engagé, il ne se contrôle pas une seconde fois.
SELECT qerp_module_internal.patch_function('public.check_budget_on_pr()'::regprocedure,
  $a$OLD.status IN ('pending_approval', 'approved') THEN$a$, $b$OLD.status IN ('pending_approval', 'approved', 'converted') THEN$b$);

-- Devises (A7, A8) ---------------------------------------------------------------------------------------------
-- _amount = part de l'avance consommée, à sa valeur comptable. Même devise que la facture : la dette se solde au cours de la
-- facture pour le même montant en devise, et la différence va en perte ou gain de change, comme pour un règlement.
CREATE OR REPLACE FUNCTION qerp_module_internal.apply_supplier_advance(_invoice_id uuid, _advance_id uuid, _amount numeric, _apply_date date DEFAULT CURRENT_DATE)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _inv public.ap_invoices%ROWTYPE;
  _adv public.ap_supplier_advances%ROWTYPE;
  _date date := COALESCE(_apply_date, CURRENT_DATE);
  _entry uuid;
  _pay uuid := gen_random_uuid();
  _reste numeric; _dispo numeric; _solde numeric := _amount; _fx numeric; _fx_reste numeric; _role text; _fx_account uuid; _label text;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ap.pay') THEN
    RAISE EXCEPTION 'Droit insuffisant : payer les fournisseurs' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _inv FROM public.ap_invoices WHERE id = _invoice_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Facture introuvable dans la société active' USING ERRCODE = 'QG031'; END IF;
  IF _inv.approval_status IS DISTINCT FROM 'approved' OR _inv.status NOT IN ('open', 'partially_paid', 'overdue') THEN
    RAISE EXCEPTION 'La facture % n''est pas approuvée et ouverte (statut %)', _inv.invoice_number, _inv.status USING ERRCODE = 'QG031';
  END IF;
  SELECT * INTO _adv FROM public.ap_supplier_advances WHERE id = _advance_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Avance introuvable dans la société active' USING ERRCODE = 'QG031'; END IF;
  IF _adv.supplier_id <> _inv.supplier_id THEN RAISE EXCEPTION 'L''avance a été versée à un autre fournisseur' USING ERRCODE = 'QG031'; END IF;
  IF _amount IS NULL OR _amount <= 0 THEN RAISE EXCEPTION 'Le montant imputé doit être positif' USING ERRCODE = 'QG031'; END IF;
  _reste := _inv.total - _inv.amount_paid;
  _dispo := _adv.amount - _adv.amount_applied - _adv.amount_refunded;
  IF _amount > _dispo THEN
    RAISE EXCEPTION 'Montant supérieur au disponible de l''avance (%)', _dispo USING ERRCODE = 'QG031';
  END IF;
  IF _inv.currency IS NOT NULL AND _adv.currency = _inv.currency AND _adv.exchange_rate <> _inv.exchange_rate THEN
    _fx := round(_amount / _adv.exchange_rate, 2);
    _fx_reste := round(_reste / _inv.exchange_rate, 2);
    IF _fx > _fx_reste THEN
      RAISE EXCEPTION 'Montant (% %) supérieur au reste dû de la facture (% %)', _fx, _inv.currency, _fx_reste, _inv.currency USING ERRCODE = 'QG031';
    END IF;
    _solde := CASE WHEN _fx = _fx_reste THEN _reste ELSE least(round(_fx * _inv.exchange_rate, 2), _reste) END;
  ELSIF _amount > _reste THEN
    RAISE EXCEPTION 'Montant (%) supérieur au reste dû de la facture (%)', _amount, _reste USING ERRCODE = 'QG031';
  END IF;
  IF _date < _adv.paid_date THEN
    RAISE EXCEPTION 'L''imputation (%) ne peut pas précéder l''avance % (%)', to_char(_date, 'DD/MM/YYYY'), _adv.advance_number,
      to_char(_adv.paid_date, 'DD/MM/YYYY') USING ERRCODE = 'QG031';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AP');
  _label := 'Imputation de l''avance ' || _adv.advance_number || ' sur ' || _inv.invoice_number;
  IF _solde = _amount THEN
    _entry := public.post_two_line_entry(_tenant, _date, 'ap_advance_application', _label,
      public.require_posting_account(_tenant, 'AP_PAYABLE', public.supplier_account_set(_inv.supplier_id)),
      public.require_posting_account(_tenant, 'SUPPLIER_ADVANCE', public.supplier_account_set(_inv.supplier_id)), _amount);
  ELSE
    _role := CASE WHEN _amount > _solde THEN 'FX_LOSS' ELSE 'FX_GAIN' END;
    _fx_account := public.require_posting_account(_tenant, _role);
    INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
    VALUES (_tenant, 'JE-AP_ADV-' || to_char(now(), 'YYYYMMDDHH24MISSMS') || '-' || substr(gen_random_uuid()::text, 1, 6),
            _date, _label, 'ap_advance_application', 'draft', auth.uid())
    RETURNING id INTO _entry;
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description) VALUES
      (_entry, public.require_posting_account(_tenant, 'AP_PAYABLE', public.supplier_account_set(_inv.supplier_id)), _solde, 0, _label),
      (_entry, public.require_posting_account(_tenant, 'SUPPLIER_ADVANCE', public.supplier_account_set(_inv.supplier_id)), 0, _amount, _label),
      (_entry, _fx_account, greatest(_amount - _solde, 0), greatest(_solde - _amount, 0),
       CASE _role WHEN 'FX_LOSS' THEN 'DR Perte de change ' ELSE 'CR Gain de change ' END || _inv.currency);
    UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;
  END IF;
  UPDATE public.ap_supplier_advances SET amount_applied = amount_applied + _amount WHERE id = _adv.id;
  INSERT INTO public.payments (id, tenant_id, payment_type, ap_invoice_id, amount, payment_date, payment_method, reference,
                               journal_entry_id, created_by, source_supplier_advance_id, currency, fx_amount, exchange_rate, cash_amount)
  VALUES (_pay, _tenant, 'ap_advance', _invoice_id, _solde, _date, 'advance', _adv.advance_number, _entry, auth.uid(), _adv.id,
          -- Avec un écart de cours : ce que l'imputation consomme sur l'avance (gardé par payment_currency, V818).
          CASE WHEN _solde <> _amount THEN _inv.currency END, CASE WHEN _solde <> _amount THEN _fx END,
          CASE WHEN _solde <> _amount THEN _adv.exchange_rate END, CASE WHEN _solde <> _amount THEN _amount END);
  RETURN _pay;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.credit_supplier_return(_return_id uuid, _invoice_id uuid, _supplier_reference text DEFAULT NULL::text, _credit_date date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _r public.supplier_returns%ROWTYPE;
  _inv public.ap_invoices%ROWTYPE;
  _tax numeric; _cn uuid; _net numeric;
BEGIN
  SELECT * INTO _r FROM public.supplier_returns WHERE id = _return_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Retour fournisseur introuvable dans la société active' USING ERRCODE = 'QG014'; END IF;
  IF _r.credit_note_id IS NOT NULL THEN
    RAISE EXCEPTION 'Le retour % a déjà son avoir', _r.return_number USING ERRCODE = 'QG014';
  END IF;
  IF _r.total_value <= 0 THEN
    RAISE EXCEPTION 'Le retour % n''a pas de valeur à créditer', _r.return_number USING ERRCODE = 'QG014';
  END IF;
  SELECT * INTO _inv FROM public.ap_invoices WHERE id = _invoice_id AND tenant_id = _tenant;
  IF NOT FOUND OR _inv.po_id IS DISTINCT FROM _r.po_id THEN
    RAISE EXCEPTION 'La facture à créditer doit être une facture de la commande du retour' USING ERRCODE = 'QG014';
  END IF;
  -- Retour valorisé au coût de réception (stock) ; l'avoir, lui, reprend la dette au cours de la facture (V814).
  _net := _r.total_value;
  IF _inv.currency IS NOT NULL AND EXISTS (SELECT 1 FROM public.purchase_orders po WHERE po.id = _r.po_id AND po.currency = _inv.currency)
     AND NOT EXISTS (SELECT 1 FROM public.supplier_return_lines rl LEFT JOIN public.po_lines pl ON pl.id = rl.po_line_id WHERE rl.return_id = _r.id AND pl.fx_unit_cost IS NULL) THEN
    SELECT sum(round(round(rl.quantity * pl.fx_unit_cost, 2) * _inv.exchange_rate, 2)) INTO _net
      FROM public.supplier_return_lines rl JOIN public.po_lines pl ON pl.id = rl.po_line_id WHERE rl.return_id = _r.id;
  END IF;
  _tax := CASE WHEN _inv.subtotal > 0 THEN ROUND(_net * _inv.tax_amount / _inv.subtotal, 2) ELSE 0 END;
  PERFORM set_config('qerp.supplier_return_credit', 'on', true);
  _cn := public.create_ap_credit_note(_invoice_id, 'Retour ' || _r.return_number || ' — ' || _r.reason,
                                      CASE WHEN _credit_date IS DISTINCT FROM _r.return_date AND _credit_date IS NOT NULL THEN _credit_date
                                           ELSE greatest(_r.return_date, COALESCE(_inv.posting_date, _inv.invoice_date)) END, _net, _tax, _supplier_reference);
  PERFORM set_config('qerp.supplier_return_credit', 'off', true);
  UPDATE public.ap_credit_notes SET supplier_return_id = _r.id WHERE id = _cn;
  UPDATE public.supplier_returns SET credit_note_id = _cn WHERE id = _r.id;
  RETURN _cn;
END; $function$;

-- Notes de frais (A12, A13) ------------------------------------------------------------------------------------
ALTER TABLE public.expense_reports ADD COLUMN edited_by uuid[] NOT NULL DEFAULT '{}';
COMMENT ON COLUMN public.expense_reports.edited_by IS 'Personnes, autres que l''auteur, qui ont modifié la note ou ses lignes : elles ne l''approuvent pas (V814).';
ALTER TABLE public.expense_lines ADD COLUMN no_tax boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN public.expense_lines.no_tax IS 'Ligne saisie sans TVA : le code par défaut de la catégorie ne s''applique pas (V814).';

-- Mêmes fonctions que les pièces d'achat (V610) : la base écrit l'auteur et les modificateurs, jamais l'écran.
CREATE TRIGGER trg_a0_document_author BEFORE INSERT OR UPDATE ON public.expense_reports
  FOR EACH ROW EXECUTE FUNCTION public.guard_document_author('created_by');
CREATE TRIGGER trg_document_editor AFTER INSERT OR DELETE OR UPDATE ON public.expense_lines
  FOR EACH ROW WHEN (current_user IN ('authenticated', 'anon', 'qerp_api'))
  EXECUTE FUNCTION qerp_module_internal.record_document_editor('expense_reports', 'created_by', 'report_id');

CREATE OR REPLACE FUNCTION qerp_module_internal.expense_report_decide(_approval uuid, _approve boolean, _comment text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _a public.expense_report_approvals%ROWTYPE; _r public.expense_reports%ROWTYPE; _next integer;
BEGIN
  SELECT * INTO _a FROM public.expense_report_approvals WHERE id = _approval AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Étape d''approbation introuvable dans la société active' USING ERRCODE = 'QG027'; END IF;
  SELECT * INTO _r FROM public.expense_reports WHERE id = _a.report_id FOR UPDATE;
  IF _r.status <> 'submitted' OR _a.status <> 'pending' THEN RAISE EXCEPTION 'Cette étape n''est plus en attente' USING ERRCODE = 'QG027'; END IF;
  IF EXISTS (SELECT 1 FROM public.expense_report_approvals WHERE report_id = _a.report_id AND status = 'pending' AND level_order < _a.level_order) THEN
    RAISE EXCEPTION 'Les niveaux s''approuvent dans l''ordre' USING ERRCODE = 'QG027';
  END IF;
  IF _r.created_by = auth.uid() THEN RAISE EXCEPTION 'L''auteur d''une note ne l''approuve pas' USING ERRCODE = '42501'; END IF;
  IF auth.uid() = ANY (_r.edited_by) THEN RAISE EXCEPTION 'Une personne qui a modifié la note ne l''approuve pas' USING ERRCODE = '42501'; END IF;
  IF _approve THEN PERFORM qerp_module_internal.assert_not_beneficiary(_tenant, _r.employee_id, 'Expenses', 'approuver sa propre note de frais'); END IF;
  IF EXISTS (SELECT 1 FROM public.expense_report_approvals WHERE report_id = _a.report_id AND status = 'approved' AND decided_by = auth.uid()) THEN
    RAISE EXCEPTION 'Une même personne n''approuve pas deux niveaux' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_permission(auth.uid(), 'expenses.approve_l' || least(_a.level_order, 3)) THEN
    RAISE EXCEPTION 'Droit insuffisant : « expenses.approve_l% » requis', least(_a.level_order, 3) USING ERRCODE = '42501';
  END IF;
  IF NOT _approve AND btrim(COALESCE(_comment, '')) = '' THEN RAISE EXCEPTION 'Motif du rejet obligatoire' USING ERRCODE = 'QG027'; END IF;

  UPDATE public.expense_report_approvals SET status = CASE WHEN _approve THEN 'approved' ELSE 'rejected' END,
         decided_by = auth.uid(), decided_at = now(), comment = NULLIF(btrim(_comment), '') WHERE id = _approval;
  PERFORM set_config('qerp.expense_system', 'on', true);
  IF NOT _approve THEN
    UPDATE public.expense_report_approvals SET status = 'skipped' WHERE report_id = _a.report_id AND status = 'pending';
    UPDATE public.expense_reports SET status = 'rejected', rejection_reason = btrim(_comment) WHERE id = _a.report_id;
    PERFORM set_config('qerp.expense_system', 'off', true);
    RETURN 'rejected';
  END IF;
  SELECT min(level_order) INTO _next FROM public.expense_report_approvals WHERE report_id = _a.report_id AND status = 'pending';
  IF _next IS NULL THEN
    UPDATE public.expense_reports SET status = 'approved', approved_at = now() WHERE id = _a.report_id;
    PERFORM set_config('qerp.expense_system', 'off', true);
    RETURN 'approved';
  END IF;
  PERFORM set_config('qerp.expense_system', 'off', true);
  RETURN 'pending';
END $function$;

CREATE OR REPLACE FUNCTION public.compute_expense_line()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
DECLARE _rate numeric; _b record;
BEGIN
  SELECT tenant_id INTO NEW.tenant_id FROM public.expense_reports WHERE id = NEW.report_id;
  IF NEW.rate_id IS NOT NULL THEN
    SELECT rate, category_id INTO _b FROM public.expense_rates WHERE id = NEW.rate_id;
    NEW.category_id := _b.category_id;
    NEW.amount := round(COALESCE(NEW.quantity, 0) * _b.rate, 2);
    NEW.tax_code_id := NULL; NEW.no_tax := false;
    NEW.original_currency := NULL; NEW.original_amount := NULL; NEW.exchange_rate := NULL;
  ELSIF NEW.original_amount IS NOT NULL THEN
    NEW.amount := round(NEW.original_amount * NEW.exchange_rate, 2);
  END IF;
  IF NEW.no_tax THEN NEW.tax_code_id := NULL; END IF;
  IF NOT NEW.no_tax AND NEW.tax_code_id IS NULL AND NEW.category_id IS NOT NULL AND NEW.rate_id IS NULL THEN
    SELECT default_tax_code_id INTO NEW.tax_code_id FROM public.expense_categories WHERE id = NEW.category_id;
  END IF;
  IF NEW.category_id IS NOT NULL THEN SELECT name INTO NEW.category FROM public.expense_categories WHERE id = NEW.category_id; END IF;
  NEW.category := COALESCE(NEW.category, '');
  SELECT rate INTO _rate FROM public.tax_codes WHERE id = NEW.tax_code_id;
  NEW.tax_amount := CASE WHEN COALESCE(_rate, 0) > 0 THEN round(NEW.amount * _rate / (100 + _rate), 2) ELSE 0 END;
  NEW.net_amount := NEW.amount - NEW.tax_amount;
  RETURN NEW;
END $function$;
