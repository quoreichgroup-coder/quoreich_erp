-- V655 : évaluation des fournisseurs (audit-erp/83, modèle SAP « vendor evaluation ») : note sur 100 des douze derniers mois, calculée à la lecture.
--
-- Quatre critères, chacun un pourcentage que l'acheteur peut refaire à la main : délai, quantité, qualité, prix. Le poids de chacun appartient à la
-- société, 0 le retire. Un critère sans donnée ne compte ni pour ni contre ; trop peu de livraisons, aucune note. La note informe, elle ne bloque rien.

ALTER TABLE public.procurement_settings
  ADD COLUMN score_weight_delay integer NOT NULL DEFAULT 40 CHECK (score_weight_delay BETWEEN 0 AND 100),
  ADD COLUMN score_weight_quantity integer NOT NULL DEFAULT 20 CHECK (score_weight_quantity BETWEEN 0 AND 100),
  ADD COLUMN score_weight_quality integer NOT NULL DEFAULT 30 CHECK (score_weight_quality BETWEEN 0 AND 100),
  ADD COLUMN score_weight_price integer NOT NULL DEFAULT 10 CHECK (score_weight_price BETWEEN 0 AND 100),
  ADD COLUMN score_min_receipts integer NOT NULL DEFAULT 3 CHECK (score_min_receipts BETWEEN 1 AND 100),
  ADD COLUMN score_good integer NOT NULL DEFAULT 80 CHECK (score_good BETWEEN 1 AND 100),
  ADD COLUMN score_fair integer NOT NULL DEFAULT 60 CHECK (score_fair BETWEEN 0 AND 100);
SELECT qerp_module_internal.patch_function('public.procurement_setting(uuid)'::regprocedure, $a$_s.followup_grace_days := 0;$a$,
  $b$_s.followup_grace_days := 0; _s.score_weight_delay := 40; _s.score_weight_quantity := 20; _s.score_weight_quality := 30; _s.score_weight_price := 10; _s.score_min_receipts := 3; _s.score_good := 80; _s.score_fair := 60;$b$);

-- ─── Cause d'un retour : seuls le défaut et l'erreur de livraison comptent contre le fournisseur ───
ALTER TABLE public.supplier_returns ADD COLUMN cause text CHECK (cause IN ('defect', 'delivery_error', 'our_error', 'other'));
COMMENT ON COLUMN public.supplier_returns.cause IS 'NULL : retour d''avant V655, cause non précisée ; il ne compte pas dans la note de qualité.';

DO $$
DECLARE _f record; _def text;
BEGIN
  FOR _f IN SELECT p.oid, p.oid::regprocedure::text AS sig, n.nspname AS schema, pg_get_functiondef(p.oid) AS def, coalesce(p.proacl::text, '') AS acl
              FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.proname = 'create_supplier_return' LOOP
    -- Un paramètre de plus : l'ancienne signature part, sinon un appel à sept arguments serait ambigu.
    _def := replace(_f.def, '_supplier_reference text DEFAULT NULL::text)', '_supplier_reference text DEFAULT NULL::text, _cause text DEFAULT NULL::text)');
    IF _f.schema = 'public' THEN
      _def := replace(_def, '($1,$2,$3,$4,$5,$6,$7)', '($1,$2,$3,$4,$5,$6,$7,$8)');
    ELSE
      _def := replace(replace(_def, 'replacement_expected, created_by)', 'replacement_expected, created_by, cause)'),
        'COALESCE(_replacement_expected, false), auth.uid());', 'COALESCE(_replacement_expected, false), auth.uid(), _cause);');
    END IF;
    IF length(_def) - length(_f.def) <> (CASE _f.schema WHEN 'public' THEN 35 ELSE 47 END) THEN
      RAISE EXCEPTION 'V655 : % ne correspond pas à la définition attendue (%)', _f.sig, length(_def) - length(_f.def);
    END IF;
    EXECUTE 'DROP FUNCTION ' || _f.sig;
    EXECUTE _def;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.create_supplier_return(uuid, text, date, jsonb, boolean, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_supplier_return(uuid, text, date, jsonb, boolean, uuid, text, text) TO authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.create_supplier_return(uuid, text, date, jsonb, boolean, uuid, text, text) FROM PUBLIC, anon, authenticated, service_role;

-- ─── Livraison complète d'une commande : une première livraison partielle ne vaut plus « livrée à l'heure » ───
CREATE VIEW public.purchase_order_delivery WITH (security_invoker=on) AS
SELECT o.tenant_id, o.id AS po_id, max(g.receipt_date) AS delivered_on
  FROM public.purchase_orders o JOIN public.goods_receipts g ON g.po_id = o.id AND g.status = 'completed'
 WHERE o.status = 'received' OR o.status = 'closed'
 GROUP BY o.tenant_id, o.id;
REVOKE ALL ON public.purchase_order_delivery FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.purchase_order_delivery TO authenticated;
DO $$
DECLARE _p record;
BEGIN
  FOR _p IN SELECT * FROM (VALUES
    ($a$(SELECT min(r.receipt_date) FROM public.goods_receipts r WHERE r.po_id = p.id AND r.status = 'completed') AS received_date$a$,
     $b$(SELECT d.delivered_on FROM public.purchase_order_delivery d WHERE d.po_id = p.id) AS received_date$b$),
    ('première réception, au plus tard à la date prévue', 'livraison complète, au plus tard à la date prévue')
  ) x(ancien, nouveau) LOOP
    PERFORM qerp_module_internal.patch_function('public.supplier_overview(uuid)'::regprocedure, _p.ancien, _p.nouveau);
  END LOOP;
END $$;

-- ─── Avis du service, en plus de la note ───
CREATE TABLE public.purchase_supplier_opinions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
  rating integer NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment text CHECK (char_length(comment) <= 1000),
  created_by uuid NOT NULL, author_name text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX purchase_supplier_opinions_supplier ON public.purchase_supplier_opinions(supplier_id, created_at DESC);
ALTER TABLE public.purchase_supplier_opinions ENABLE ROW LEVEL SECURITY;
CREATE POLICY company_module_read ON public.purchase_supplier_opinions AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('Procurement')));
CREATE POLICY company_module_insert ON public.purchase_supplier_opinions AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('Procurement')));
CREATE POLICY company_module_update ON public.purchase_supplier_opinions AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('Procurement'))) WITH CHECK ((SELECT public.company_module_active('Procurement')));
CREATE POLICY company_module_delete ON public.purchase_supplier_opinions AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('Procurement')));
CREATE POLICY "Lecture acheteurs" ON public.purchase_supplier_opinions FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.can_access_alert_module('Procurement')));
REVOKE ALL ON public.purchase_supplier_opinions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.purchase_supplier_opinions TO authenticated;

-- Qui a un droit d'approvisionnement peut donner son avis ; il est daté, signé, et ne se modifie pas.
CREATE FUNCTION public.purchase_supplier_opinion_add(_supplier uuid, _rating integer, _comment text DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _id uuid;
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement');
  IF _tenant IS NULL OR public.can_access_alert_module('Procurement') IS NOT TRUE THEN RAISE EXCEPTION 'Droit insuffisant : avis sur un fournisseur' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (SELECT FROM public.suppliers s WHERE s.id = _supplier AND s.tenant_id = _tenant) THEN RAISE EXCEPTION 'Fournisseur introuvable dans la société active' USING ERRCODE = 'QG033'; END IF;
  IF _rating IS NULL OR _rating NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'Donnez une note de 1 à 5' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.purchase_supplier_opinions(tenant_id, supplier_id, rating, comment, created_by, author_name)
  VALUES (_tenant, _supplier, _rating, nullif(btrim(_comment), ''), auth.uid(), (SELECT p.full_name FROM public.profiles p WHERE p.id = auth.uid()))
  RETURNING id INTO _id;
  RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.purchase_supplier_opinion_add(uuid, integer, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.purchase_supplier_opinion_add(uuid, integer, text) TO authenticated;

-- ─── Note des fournisseurs, avec les droits de l'appelant ───
CREATE FUNCTION public.purchase_supplier_scores(_supplier uuid DEFAULT NULL)
RETURNS TABLE (supplier_id uuid, supplier_name text, period_from date, period_to date, receipts integer, enough boolean, score numeric, level text,
  delay_rate numeric, lines_due integer, lines_on_time integer, quantity_rate numeric, lines_settled integer, lines_complete integer,
  quality_rate numeric, received_value numeric, returned_value numeric, price_rate numeric, invoiced_value numeric, overcharged_value numeric,
  opinion numeric, opinions integer)
LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog' AS $$
#variable_conflict use_column
DECLARE _t uuid := public.get_user_tenant_id(auth.uid()); _s public.procurement_settings; _from date := (CURRENT_DATE - interval '1 year' + interval '1 day')::date;
BEGIN /* company_module_guard : module et droit vérifiés ensemble ci-dessous */
  IF public.can_access_alert_module('Procurement') IS NOT TRUE THEN RAISE EXCEPTION 'Droit insuffisant : évaluation des fournisseurs' USING ERRCODE = '42501'; END IF;
  -- Une société sans ligne de réglages suit les valeurs par défaut des colonnes.
  SELECT s.* INTO _s FROM public.procurement_settings s WHERE s.tenant_id = _t;
  IF NOT FOUND THEN
    _s.followup_grace_days := 0; _s.score_weight_delay := 40; _s.score_weight_quantity := 20; _s.score_weight_quality := 30; _s.score_weight_price := 10;
    _s.score_min_receipts := 3; _s.score_good := 80; _s.score_fair := 60;
  END IF;

  RETURN QUERY
  WITH po AS MATERIALIZED (
    SELECT o.id, o.supplier_id, o.expected_date FROM public.purchase_orders o
     WHERE o.tenant_id = _t AND (_supplier IS NULL OR o.supplier_id = _supplier) AND o.status IN ('approved', 'ordered', 'partially_received', 'received', 'closed')),
  due AS MATERIALIZED (
    SELECT l.id, po.supplier_id, l.quantity, l.quantity_closed, coalesce(l.expected_date, po.expected_date) + _s.followup_grace_days AS deadline
      FROM po JOIN public.po_lines l ON l.po_id = po.id WHERE coalesce(l.expected_date, po.expected_date) >= _from AND l.quantity > 0),
  got AS (
    SELECT d.id, coalesce(sum(g.quantity_received), 0) AS total, coalesce(sum(g.quantity_received) FILTER (WHERE r.receipt_date <= d.deadline), 0) AS in_time
      FROM due d LEFT JOIN (public.gr_lines g JOIN public.goods_receipts r ON r.id = g.gr_id AND r.status = 'completed') ON g.po_line_id = d.id GROUP BY d.id),
  -- Une ligne livrée en avance compte tout de suite. Pas encore échue avec la tolérance et pas encore livrée : trop tôt pour la juger. Ligne soldée sans rien recevoir : jugée en quantité.
  line AS (
    SELECT d.supplier_id, got.total >= d.quantity - d.quantity_closed AS settled, got.total >= d.quantity AS complete, got.in_time >= d.quantity - d.quantity_closed AS on_time,
           d.quantity > d.quantity_closed AND (got.total >= d.quantity - d.quantity_closed OR d.deadline < CURRENT_DATE) AS judged
      FROM due d JOIN got ON got.id = d.id),
  punctual AS (
    SELECT x.supplier_id, count(*) FILTER (WHERE x.judged) AS due, count(*) FILTER (WHERE x.judged AND x.on_time) AS on_time,
           count(*) FILTER (WHERE x.settled) AS settled, count(*) FILTER (WHERE x.settled AND x.complete) AS complete FROM line x GROUP BY x.supplier_id),
  receipt AS (
    SELECT po.supplier_id, count(DISTINCT r.id) AS receipts, sum(g.quantity_received * l.unit_cost) AS value
      FROM public.goods_receipts r JOIN po ON po.id = r.po_id JOIN public.gr_lines g ON g.gr_id = r.id JOIN public.po_lines l ON l.id = g.po_line_id
     WHERE r.status = 'completed' AND r.receipt_date BETWEEN _from AND CURRENT_DATE GROUP BY po.supplier_id),
  returned AS (
    SELECT v.supplier_id, sum(v.total_value) AS value FROM public.supplier_returns v
     WHERE v.tenant_id = _t AND (_supplier IS NULL OR v.supplier_id = _supplier) AND v.cause IN ('defect', 'delivery_error') AND v.return_date BETWEEN _from AND CURRENT_DATE GROUP BY v.supplier_id),
  -- Prix facturé contre prix commandé, dans la devise des deux pièces : une variation de cours n'est pas une hausse de prix.
  billed AS (
    SELECT i.supplier_id, sum(x.expected) AS expected, sum(greatest(x.net - x.expected, 0)) AS over
      FROM public.ap_invoices i JOIN public.ap_invoice_lines a ON a.invoice_id = i.id JOIN public.po_lines l ON l.id = a.po_line_id
      CROSS JOIN LATERAL (SELECT a.net_amount AS net, CASE WHEN a.fx_net_amount IS NOT NULL AND l.fx_unit_cost IS NOT NULL AND a.fx_net_amount <> 0
             THEN round(a.quantity * l.fx_unit_cost, 2) * a.net_amount / a.fx_net_amount ELSE round(a.quantity * l.unit_cost, 2) END AS expected) x
     WHERE i.tenant_id = _t AND (_supplier IS NULL OR i.supplier_id = _supplier) AND i.approval_status = 'approved' AND i.invoice_date BETWEEN _from AND CURRENT_DATE GROUP BY i.supplier_id),
  -- Le dernier avis de chaque personne.
  told AS (
    SELECT y.supplier_id, round(avg(y.rating), 1) AS rating, count(*) AS n
      FROM (SELECT DISTINCT ON (o.supplier_id, o.created_by) o.supplier_id, o.rating FROM public.purchase_supplier_opinions o
             WHERE o.tenant_id = _t AND (_supplier IS NULL OR o.supplier_id = _supplier) ORDER BY o.supplier_id, o.created_by, o.created_at DESC) y GROUP BY y.supplier_id),
  rate AS (
    SELECT s.id, s.name, coalesce(r.receipts, 0)::integer AS receipts, p.due, p.on_time, p.settled, p.complete, r.value AS received, coalesce(v.value, 0) AS sent_back, b.expected, b.over, t.rating, t.n,
           round(100.0 * p.on_time / nullif(p.due, 0), 1) AS delay, round(100.0 * p.complete / nullif(p.settled, 0), 1) AS quantity,
           -- Sans réception ni facture, pas de taux : greatest() rendrait 0 au lieu de rien.
           CASE WHEN r.value > 0 THEN round(greatest(100 - 100 * coalesce(v.value, 0) / r.value, 0), 1) END AS quality,
           CASE WHEN b.expected > 0 THEN round(greatest(100 - 100 * b.over / b.expected, 0), 1) END AS price
      FROM public.suppliers s LEFT JOIN punctual p ON p.supplier_id = s.id LEFT JOIN receipt r ON r.supplier_id = s.id LEFT JOIN returned v ON v.supplier_id = s.id
      LEFT JOIN billed b ON b.supplier_id = s.id LEFT JOIN told t ON t.supplier_id = s.id
     WHERE s.tenant_id = _t AND (s.id = _supplier OR (_supplier IS NULL AND (r.receipts > 0 OR p.due > 0 OR t.n > 0)))),
  graded AS (
    SELECT q.*, q.receipts >= _s.score_min_receipts AS enough, (SELECT round(sum(w.rate * w.weight) / nullif(sum(w.weight), 0), 0) FROM (VALUES (q.delay, _s.score_weight_delay), (q.quantity, _s.score_weight_quantity),
           (q.quality, _s.score_weight_quality), (q.price, _s.score_weight_price)) w(rate, weight) WHERE w.rate IS NOT NULL) AS mark
      FROM rate q)
  SELECT g.id, g.name, _from, CURRENT_DATE, g.receipts, g.enough, CASE WHEN g.enough THEN g.mark END,
         CASE WHEN NOT g.enough OR g.mark IS NULL THEN 'none' WHEN g.mark >= _s.score_good THEN 'good' WHEN g.mark >= _s.score_fair THEN 'fair' ELSE 'poor' END,
         g.delay, coalesce(g.due, 0)::integer, coalesce(g.on_time, 0)::integer, g.quantity, coalesce(g.settled, 0)::integer, coalesce(g.complete, 0)::integer,
         g.quality, round(coalesce(g.received, 0), 2), round(g.sent_back, 2), g.price, round(coalesce(g.expected, 0), 2), round(coalesce(g.over, 0), 2), g.rating, coalesce(g.n, 0)::integer
    FROM graded g ORDER BY CASE WHEN g.enough THEN g.mark END DESC NULLS LAST, g.name;
END $$;
REVOKE ALL ON FUNCTION public.purchase_supplier_scores(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.purchase_supplier_scores(uuid) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
