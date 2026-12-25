-- V476 — Grand livre + Budget (audit 63), états, notes de frais, facture sans commande, dérogation.
-- D7.  État des engagements ouverts d'un exercice (à reporter à sa clôture). Aucune écriture.
-- D9.  Concordance : charges et produits du grand livre, couverts ou non par une ligne de budget ; écritures
--      d'une ligne de budget.
-- D10. Notes de frais contrôlées à la soumission, sur réglage (désactivé par défaut).
-- D11. Facture sans commande : cumul par ligne de budget, avertissement enregistré, dérogation possible.
--      Une dérogation vaut pour le montant dérogé : au-delà, elle est à redemander.

ALTER TABLE public.budget_settings ADD COLUMN control_expense_reports boolean NOT NULL DEFAULT false;
ALTER TABLE public.purchase_orders ADD COLUMN budget_override_amount numeric(18, 2);
ALTER TABLE public.purchase_requisitions ADD COLUMN budget_override_amount numeric(18, 2);
ALTER TABLE public.ap_invoices ADD COLUMN budget_warning text, ADD COLUMN budget_override_reason text,
  ADD COLUMN budget_override_by uuid, ADD COLUMN budget_override_at timestamptz, ADD COLUMN budget_override_amount numeric(18, 2);
ALTER TABLE public.expense_reports ADD COLUMN budget_warning text, ADD COLUMN budget_override_reason text,
  ADD COLUMN budget_override_by uuid, ADD COLUMN budget_override_at timestamptz, ADD COLUMN budget_override_amount numeric(18, 2);
UPDATE public.purchase_orders SET budget_override_amount = total WHERE budget_override_reason IS NOT NULL;
UPDATE public.purchase_requisitions SET budget_override_amount = estimated_total WHERE budget_override_reason IS NOT NULL;

CREATE OR REPLACE FUNCTION public.budget_setting(_tenant uuid) RETURNS budget_settings
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT s FROM public.budget_settings s WHERE s.tenant_id = _tenant),
                  ROW(_tenant, 'off', 'year', now(), true, true, true, 90, false, 0, 'prudent', 'even', ARRAY['expense', 'revenue'], false)::public.budget_settings)
$function$;

-- La dérogation ne s'écrit que par budget_override_document. Pas SECURITY DEFINER : le rôle de l'appelant compte.
CREATE FUNCTION public.guard_budget_override() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api') THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.budget_override_reason := NULL; NEW.budget_override_by := NULL; NEW.budget_override_at := NULL; NEW.budget_override_amount := NULL;
  ELSIF (NEW.budget_override_reason, NEW.budget_override_by, NEW.budget_override_at, NEW.budget_override_amount)
        IS DISTINCT FROM (OLD.budget_override_reason, OLD.budget_override_by, OLD.budget_override_at, OLD.budget_override_amount) THEN
    RAISE EXCEPTION 'Une dérogation budgétaire s''accorde par « Autoriser le dépassement », avec le droit correspondant' USING ERRCODE = 'QG024';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_budget_override BEFORE INSERT OR UPDATE ON public.purchase_orders FOR EACH ROW EXECUTE FUNCTION public.guard_budget_override();
CREATE TRIGGER trg_guard_budget_override BEFORE INSERT OR UPDATE ON public.purchase_requisitions FOR EACH ROW EXECUTE FUNCTION public.guard_budget_override();
CREATE TRIGGER trg_guard_budget_override BEFORE INSERT OR UPDATE ON public.ap_invoices FOR EACH ROW EXECUTE FUNCTION public.guard_budget_override();
CREATE TRIGGER trg_guard_budget_override BEFORE INSERT OR UPDATE ON public.expense_reports FOR EACH ROW EXECUTE FUNCTION public.guard_budget_override();

SELECT qerp_module_internal.patch_function('public.check_budget_on_po()'::regprocedure,
  $a$OR NEW.budget_override_reason IS NOT NULL THEN$a$,
  $b$OR (NEW.budget_override_reason IS NOT NULL AND NEW.total <= COALESCE(NEW.budget_override_amount, NEW.total)) THEN$b$);
SELECT qerp_module_internal.patch_function('public.check_budget_on_pr()'::regprocedure,
  $a$OR NEW.budget_override_reason IS NOT NULL THEN$a$,
  $b$OR (NEW.budget_override_reason IS NOT NULL AND NEW.estimated_total <= COALESCE(NEW.budget_override_amount, NEW.estimated_total)) THEN$b$);

CREATE OR REPLACE FUNCTION qerp_module_internal.budget_override_document(_doc_type text, _id uuid, _reason text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _why text := btrim(COALESCE(_reason, ''));
BEGIN
  IF NOT public.has_permission(auth.uid(), 'budget.override') THEN RAISE EXCEPTION 'Droit insuffisant : autoriser un dépassement de budget' USING ERRCODE = '42501'; END IF;
  IF _why = '' THEN RAISE EXCEPTION 'Motif obligatoire' USING ERRCODE = 'QG024'; END IF;
  IF _doc_type = 'PO' THEN
    UPDATE public.purchase_orders SET budget_override_reason = _why, budget_override_by = auth.uid(), budget_override_at = now(), budget_override_amount = total
     WHERE id = _id AND tenant_id = _tenant AND status IN ('draft', 'rejected', 'pending_approval');
  ELSIF _doc_type = 'PR' THEN
    UPDATE public.purchase_requisitions SET budget_override_reason = _why, budget_override_by = auth.uid(), budget_override_at = now(), budget_override_amount = estimated_total
     WHERE id = _id AND tenant_id = _tenant AND status IN ('draft', 'rejected', 'pending_approval');
  ELSIF _doc_type = 'AP' THEN
    UPDATE public.ap_invoices SET budget_override_reason = _why, budget_override_by = auth.uid(), budget_override_at = now(), budget_override_amount = subtotal
     WHERE id = _id AND tenant_id = _tenant AND approval_status IN ('draft', 'rejected');
  ELSIF _doc_type = 'NDF' THEN
    UPDATE public.expense_reports SET budget_override_reason = _why, budget_override_by = auth.uid(), budget_override_at = now(), budget_override_amount = subtotal
     WHERE id = _id AND tenant_id = _tenant AND status IN ('draft', 'rejected');
  ELSE
    RAISE EXCEPTION 'Type de pièce inconnu : %', _doc_type USING ERRCODE = '22023';
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Pièce introuvable ou déjà approuvée' USING ERRCODE = 'QG024'; END IF;
END $function$;

-- ─── D11 : facture sans commande, cumul par ligne de budget ───
CREATE OR REPLACE FUNCTION public.check_budget_on_ap_invoice() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _mode text := (public.budget_setting(NEW.tenant_id)).control_mode; _r record; _a record; _v uuid[]; _amt numeric; _k text;
  _need jsonb := '{}'; _info jsonb := '{}'; _w text[] := '{}';
  _purchases uuid := public.posting_account_for(NEW.tenant_id, 'PURCHASES', public.supplier_account_set(NEW.supplier_id));
  _lines boolean := EXISTS (SELECT 1 FROM public.ap_invoice_lines WHERE invoice_id = NEW.id);
BEGIN
  IF _mode = 'off' OR NOT qerp_module_internal.tenant_module_active(NEW.tenant_id, 'Budget') OR NEW.po_id IS NOT NULL
     OR NEW.approval_status <> 'submitted' OR OLD.approval_status = 'submitted' THEN RETURN NEW; END IF;
  _v := public.document_all_values('AP', NEW.id);
  FOR _r IN
    SELECT COALESCE(l.expense_account_id, _purchases) AS acc, sum(l.net_amount) AS amount
      FROM public.ap_invoice_lines l WHERE l.invoice_id = NEW.id GROUP BY 1
    UNION ALL
    SELECT _purchases, NEW.subtotal WHERE NOT _lines
  LOOP
    CONTINUE WHEN _r.acc IS NULL;
    FOR _a IN SELECT * FROM public.budget_availability(NEW.tenant_id, _r.acc, NEW.invoice_date, NULL, NULL, _v) LOOP
      IF _a.analytic_value_id IS NULL THEN _amt := _r.amount;
      ELSIF _lines THEN
        SELECT COALESCE(sum(l.net_amount), 0) INTO _amt FROM public.ap_invoice_lines l
         WHERE l.invoice_id = NEW.id AND COALESCE(l.expense_account_id, _purchases) = _r.acc
           AND public.line_effective_analytics('AP', l.id) && public.analytic_value_scope(_a.analytic_value_id);
      ELSE _amt := public.document_amount_in_scope('AP', NEW.id, _a.analytic_value_id);
      END IF;
      -- Plusieurs comptes de la facture peuvent relever de la même ligne de budget : leurs montants s'ajoutent.
      _k := _a.budget_code || '|' || COALESCE(_a.analytic_value_id::text, '');
      _need := jsonb_set(_need, ARRAY[_k], to_jsonb(COALESCE((_need ->> _k)::numeric, 0) + _amt));
      _info := jsonb_set(_info, ARRAY[_k], jsonb_build_object('label', _a.budget_code || COALESCE(' / ' || _a.analytic_label, ''),
                 'available', _a.available, 'from', _a.period_from, 'to', _a.period_to));
    END LOOP;
  END LOOP;
  FOR _k IN SELECT jsonb_object_keys(_need) ORDER BY 1 LOOP
    IF (_need ->> _k)::numeric > 0 AND (_need ->> _k)::numeric > (_info -> _k ->> 'available')::numeric THEN
      _w := array_append(_w, format('budget %s (du %s au %s) : facture %s pour %s disponibles', _info -> _k ->> 'label',
              _info -> _k ->> 'from', _info -> _k ->> 'to', _need ->> _k, _info -> _k ->> 'available'));
    END IF;
  END LOOP;
  IF cardinality(_w) = 0 THEN NEW.budget_warning := NULL; RETURN NEW; END IF;
  IF _mode = 'warn' OR (NEW.budget_override_reason IS NOT NULL AND NEW.subtotal <= COALESCE(NEW.budget_override_amount, NEW.subtotal)) THEN
    NEW.budget_warning := 'Dépassement du ' || array_to_string(_w, ' ; ');
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Budget dépassé : %', array_to_string(_w, ' ; ')
    USING ERRCODE = 'QG024', HINT = 'Réviser le budget, rattacher la facture à une commande autorisée, ou faire autoriser le dépassement.';
END $function$;

-- ─── D10 : note de frais, à la soumission ───
CREATE FUNCTION public.check_budget_on_expense_report() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _s public.budget_settings := public.budget_setting(NEW.tenant_id); _r record; _a record; _amt numeric; _k text;
  _need jsonb := '{}'; _info jsonb := '{}'; _w text[] := '{}'; _d date := COALESCE(NEW.period_end, NEW.submission_date, CURRENT_DATE);
BEGIN
  IF _s.control_mode = 'off' OR NOT _s.control_expense_reports OR NOT qerp_module_internal.tenant_module_active(NEW.tenant_id, 'Budget')
     OR NEW.status <> 'submitted' OR OLD.status = 'submitted' THEN RETURN NEW; END IF;
  FOR _r IN
    SELECT c.gl_account_id AS acc, p.analytic_value_id AS val, sum(l.net_amount) AS amount
      FROM public.expense_lines l JOIN public.expense_categories c ON c.id = l.category_id
      LEFT JOIN public.projects p ON p.id = l.project_id
     WHERE l.report_id = NEW.id AND c.gl_account_id IS NOT NULL GROUP BY 1, 2
  LOOP
    FOR _a IN SELECT * FROM public.budget_availability(NEW.tenant_id, _r.acc, _d, NULL, NULL,
                                                       CASE WHEN _r.val IS NULL THEN '{}'::uuid[] ELSE ARRAY[_r.val] END) LOOP
      _amt := _r.amount;
      _k := _a.budget_code || '|' || COALESCE(_a.analytic_value_id::text, '');
      _need := jsonb_set(_need, ARRAY[_k], to_jsonb(COALESCE((_need ->> _k)::numeric, 0) + _amt));
      _info := jsonb_set(_info, ARRAY[_k], jsonb_build_object('label', _a.budget_code || COALESCE(' / ' || _a.analytic_label, ''), 'available', _a.available));
    END LOOP;
  END LOOP;
  FOR _k IN SELECT jsonb_object_keys(_need) ORDER BY 1 LOOP
    IF (_need ->> _k)::numeric > 0 AND (_need ->> _k)::numeric > (_info -> _k ->> 'available')::numeric THEN
      _w := array_append(_w, format('budget %s : note de frais %s pour %s disponibles', _info -> _k ->> 'label', _need ->> _k, _info -> _k ->> 'available'));
    END IF;
  END LOOP;
  IF cardinality(_w) = 0 THEN NEW.budget_warning := NULL; RETURN NEW; END IF;
  IF _s.control_mode = 'warn' OR (NEW.budget_override_reason IS NOT NULL AND NEW.subtotal <= COALESCE(NEW.budget_override_amount, NEW.subtotal)) THEN
    NEW.budget_warning := 'Dépassement du ' || array_to_string(_w, ' ; ');
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Budget dépassé : %', array_to_string(_w, ' ; ')
    USING ERRCODE = 'QG024', HINT = 'Réduire la note, réviser le budget, ou faire autoriser le dépassement.';
END $function$;
CREATE TRIGGER trg_check_budget_on_expense_report BEFORE UPDATE OF status ON public.expense_reports
  FOR EACH ROW EXECUTE FUNCTION public.check_budget_on_expense_report();

-- ─── D7 : engagements ouverts d'un exercice ───
CREATE FUNCTION qerp_module_internal.budget_open_commitments(_fiscal_year text)
RETURNS TABLE(po_id uuid, po_number text, supplier_name text, order_date date, total numeric, invoiced numeric, received_not_invoiced numeric, remaining numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS tenant),
  y AS (SELECT yb.year_from, yb.year_to FROM t, public.budget_year_bounds(t.tenant, _fiscal_year) yb),
  c AS (
    SELECT po.id, po.po_number, s.name, po.order_date, po.total,
           COALESCE((SELECT sum(i.subtotal) FROM public.ap_invoices i WHERE i.po_id = po.id AND i.approval_status = 'approved'), 0) AS inv,
           COALESCE((SELECT sum(greatest(public.grni_open(pl.id), 0)) FROM public.po_lines pl WHERE pl.po_id = po.id), 0) AS grni
      FROM public.purchase_orders po JOIN t ON po.tenant_id = t.tenant CROSS JOIN y
      LEFT JOIN public.suppliers s ON s.id = po.supplier_id
     WHERE _fiscal_year ~ '^\d{4}$' AND po.status IN ('approved', 'ordered', 'partially_received', 'received')
       AND po.order_date BETWEEN y.year_from AND y.year_to)
  SELECT c.id, c.po_number, c.name, c.order_date, c.total, c.inv, c.grni, greatest(c.total - c.inv - c.grni, 0)
    FROM c WHERE greatest(c.total - c.inv - c.grni, 0) > 0 ORDER BY c.order_date, c.po_number
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.budget_open_commitments(text) FROM PUBLIC;
CREATE FUNCTION public.budget_open_commitments(_fiscal_year text)
RETURNS TABLE(po_id uuid, po_number text, supplier_name text, order_date date, total numeric, invoiced numeric, received_not_invoiced numeric, remaining numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Budget'); RETURN QUERY SELECT * FROM qerp_module_internal.budget_open_commitments($1); END;$$;
REVOKE ALL ON FUNCTION public.budget_open_commitments(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.budget_open_commitments(text) TO authenticated;

-- ─── D9 : concordance avec le grand livre (lecture sous les droits de l'appelant) ───
CREATE FUNCTION public.budget_gl_reconciliation(_fiscal_year text)
RETURNS TABLE(account_code text, account_name text, nature text, budget_code text, gl_amount numeric, pending_amount numeric)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS tenant),
  y AS (SELECT yb.year_from, yb.year_to FROM t, public.budget_year_bounds(t.tenant, _fiscal_year) yb),
  ref AS (SELECT b.id FROM public.budgets b, t
           WHERE b.tenant_id = t.tenant AND b.fiscal_year = _fiscal_year AND ((b.is_control AND b.status = 'approved') OR b.status = 'closed')
           ORDER BY (b.is_control AND b.status = 'approved') DESC, b.approved_at DESC NULLS LAST, b.created_at DESC LIMIT 1),
  codes AS (SELECT DISTINCT g.code FROM public.budget_lines l JOIN ref ON ref.id = l.budget_id JOIN public.gl_accounts g ON g.id = l.gl_account_id),
  m AS (
    SELECT g.code, g.name, g.account_type,
           sum(CASE WHEN e.status = 'pending' THEN 0 WHEN g.normal_balance = 'credit' THEN l.credit - l.debit ELSE l.debit - l.credit END) AS gl,
           sum(CASE WHEN e.status <> 'pending' THEN 0 WHEN g.normal_balance = 'credit' THEN l.credit - l.debit ELSE l.debit - l.credit END) AS pending
      FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
      JOIN public.gl_accounts g ON g.id = l.account_id JOIN t ON e.tenant_id = t.tenant CROSS JOIN y
     WHERE _fiscal_year ~ '^\d{4}$' AND e.status IN ('posted', 'reversed', 'pending') AND e.source <> 'year_end_result'
       AND e.entry_date BETWEEN y.year_from AND y.year_to AND g.account_type IN ('expense', 'revenue')
     GROUP BY g.code, g.name, g.account_type)
  SELECT m.code, m.name, m.account_type,
         (SELECT c.code FROM codes c WHERE m.code LIKE c.code || '%' ORDER BY length(c.code) DESC LIMIT 1), m.gl, m.pending
    FROM m WHERE m.gl <> 0 OR m.pending <> 0 ORDER BY m.code
$$;
REVOKE ALL ON FUNCTION public.budget_gl_reconciliation(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.budget_gl_reconciliation(text) TO authenticated;

CREATE FUNCTION public.budget_line_entries(_line uuid)
RETURNS TABLE(entry_id uuid, piece_number text, entry_date date, entry_status text, source text, account_code text, description text, amount numeric)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH ln AS (
    SELECT l.period, l.analytic_value_id, g.code, b.tenant_id, b.fiscal_year
      FROM public.budget_lines l JOIN public.budgets b ON b.id = l.budget_id JOIN public.gl_accounts g ON g.id = l.gl_account_id
     WHERE l.id = _line AND b.tenant_id = public.get_user_tenant_id(auth.uid())),
  p AS (
    SELECT ln.*, CASE WHEN length(ln.period) = 4 THEN yb.year_from ELSE to_date(ln.period || '-01', 'YYYY-MM-DD') END AS f,
           CASE WHEN length(ln.period) = 4 THEN yb.year_to ELSE (to_date(ln.period || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date END AS t
      FROM ln, public.budget_year_bounds(ln.tenant_id, ln.fiscal_year) yb)
  SELECT e.id, e.piece_number, e.entry_date, e.status, e.source, g.code, e.description,
         CASE WHEN g.normal_balance = 'credit' THEN l.credit - l.debit ELSE l.debit - l.credit END
    FROM p JOIN public.journal_entries e ON e.tenant_id = p.tenant_id AND e.entry_date BETWEEN p.f AND p.t
     AND e.status IN ('posted', 'reversed', 'pending') AND e.source <> 'year_end_result'
    JOIN public.journal_lines l ON l.entry_id = e.id JOIN public.gl_accounts g ON g.id = l.account_id AND g.code LIKE p.code || '%'
   WHERE p.analytic_value_id IS NULL
      OR EXISTS (SELECT 1 FROM public.journal_line_analytics la WHERE la.line_id = l.id AND la.value_id = ANY (public.analytic_value_scope(p.analytic_value_id)))
   ORDER BY e.entry_date, e.piece_number LIMIT 2000
$$;
REVOKE ALL ON FUNCTION public.budget_line_entries(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.budget_line_entries(uuid) TO authenticated;
