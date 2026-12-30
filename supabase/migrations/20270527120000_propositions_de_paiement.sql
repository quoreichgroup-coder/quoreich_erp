-- V627 : propositions de paiement fournisseurs (modèle SAP F110).
--
-- La base propose les factures à payer jusqu'à une date, garde les factures écartées avec leur raison, puis une autre personne approuve.
-- Une ligne par facture, jamais par échéance : un règlement solde toujours la plus ancienne échéance d'abord.
-- L'approbation crée un virement par fournisseur et réserve les factures : elles ne se règlent plus ailleurs tant que la banque n'a
-- pas répondu. Rien n'est comptabilisé avant sa réponse (V628). Le règlement un par un ne change pas.

INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('ap.pay_approve', 'ap', 'pay_approve', 'Approuver les propositions de paiement fournisseurs');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code)
SELECT code, 'ap.pay_approve' FROM public.erp_system_roles WHERE code IN ('admin', 'treasury_manager');
SELECT set_config('qerp.system_roles_seed', 'on', true) IS NOT NULL AS alimentation;
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT id, 'ap.pay_approve' FROM public.erp_roles WHERE code IN ('admin', 'treasury_manager') ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true) IS NOT NULL AS fin_alimentation;

INSERT INTO public.numbering_document_types(code, module, label, default_prefix, default_format, default_reset, sort_order)
VALUES ('ap_payment_proposal', 'AP', 'Proposition de paiement', 'PP-', 'PP-YYYY-####', 'yearly', 36);

ALTER TABLE public.ap_general_settings ADD COLUMN payment_separation text NOT NULL DEFAULT 'author_and_editors'
  CHECK (payment_separation IN ('author_and_editors', 'author', 'none'));
COMMENT ON COLUMN public.ap_general_settings.payment_separation IS 'Qui ne peut pas approuver une proposition de paiement : le préparateur et ceux qui l''ont modifiée, le préparateur seul, personne.';

-- Même garde que la séparation des approbations (V610) : l'administrateur seul, et le changement est tracé.
CREATE FUNCTION public.guard_payment_separation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _old text := 'author_and_editors';
BEGIN
  IF TG_OP = 'UPDATE' THEN _old := OLD.payment_separation; END IF;
  IF NEW.payment_separation IS NOT DISTINCT FROM _old THEN RETURN NEW; END IF;
  IF public.is_tenant_admin() IS NOT TRUE THEN
    RAISE EXCEPTION 'Seul l''administrateur de la société change la règle de séparation entre préparation et approbation' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.erp_authorization_audit (tenant_id, actor_id, action, role_name)
  VALUES (NEW.tenant_id, auth.uid(), 'approval_separation_changed', 'Paiements fournisseurs : ' || _old || ' → ' || NEW.payment_separation);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_payment_separation() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_payment_separation BEFORE INSERT OR UPDATE ON public.ap_general_settings
  FOR EACH ROW EXECUTE FUNCTION public.guard_payment_separation();

CREATE TABLE public.ap_payment_proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  proposal_number text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'submitted', 'approved', 'sent', 'closed', 'cancelled')),
  due_until date NOT NULL,
  execution_date date NOT NULL,
  bank_account_id uuid NOT NULL REFERENCES public.bank_accounts(id),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  include_discounts boolean NOT NULL DEFAULT true,
  total_amount numeric NOT NULL DEFAULT 0,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  edited_by uuid[] NOT NULL DEFAULT '{}',
  submitted_by uuid, submitted_at timestamptz,
  approved_by uuid, approved_at timestamptz,
  sent_by uuid, sent_at timestamptz,
  closed_at timestamptz,
  decision_reason text,
  request_id uuid,
  version integer NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, proposal_number),
  UNIQUE (id, tenant_id)
);
CREATE UNIQUE INDEX ap_payment_proposals_request ON public.ap_payment_proposals(tenant_id, request_id) WHERE request_id IS NOT NULL;
CREATE INDEX ap_payment_proposals_bank ON public.ap_payment_proposals(bank_account_id);

CREATE TABLE public.ap_payment_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  line_number integer NOT NULL,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id),
  reference text NOT NULL,
  beneficiary_name text NOT NULL,
  bank_name text, bank_swift text,
  account_id uuid NOT NULL,
  account_mask text,
  amount numeric NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'rejected')),
  result_date date, rejection_reason text, decided_by uuid, decided_at timestamptz,
  FOREIGN KEY (proposal_id, tenant_id) REFERENCES public.ap_payment_proposals(id, tenant_id) ON DELETE CASCADE,
  UNIQUE (proposal_id, line_number),
  UNIQUE (proposal_id, supplier_id),
  UNIQUE (id, tenant_id)
);
CREATE INDEX ap_payment_transfers_supplier ON public.ap_payment_transfers(supplier_id);
COMMENT ON COLUMN public.ap_payment_transfers.account_id IS
  'Compte du fournisseur au moment de l''approbation (table fermée V616). Le numéro complet ne sort que dans le fichier bancaire.';

-- Montants dans la devise de la proposition, sauf withholding_amount et base_amount (devise de la société).
CREATE TABLE public.ap_payment_proposal_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  proposal_id uuid NOT NULL,
  invoice_id uuid NOT NULL REFERENCES public.ap_invoices(id),
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id),
  included boolean NOT NULL,
  exclusion_code text CHECK (exclusion_code IN ('not_approved', 'currency', 'date', 'supplier_inactive', 'in_proposal', 'no_account', 'account_unverified', 'fx_withholding', 'manual')),
  exclusion_note text,
  due_date date NOT NULL,
  outstanding numeric NOT NULL,
  proposed_amount numeric NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  base_amount numeric NOT NULL,
  discount_amount numeric NOT NULL DEFAULT 0,
  withholding_amount numeric NOT NULL DEFAULT 0,
  cash_amount numeric NOT NULL,
  transfer_id uuid,
  payment_id uuid REFERENCES public.payments(id),
  CHECK (included = (exclusion_code IS NULL)),
  FOREIGN KEY (proposal_id, tenant_id) REFERENCES public.ap_payment_proposals(id, tenant_id) ON DELETE CASCADE,
  FOREIGN KEY (transfer_id, tenant_id) REFERENCES public.ap_payment_transfers(id, tenant_id) ON DELETE SET NULL (transfer_id),
  UNIQUE (proposal_id, invoice_id)
);
CREATE INDEX ap_payment_proposal_lines_invoice ON public.ap_payment_proposal_lines(invoice_id);
CREATE INDEX ap_payment_proposal_lines_transfer ON public.ap_payment_proposal_lines(transfer_id);
CREATE INDEX ap_payment_proposal_lines_supplier ON public.ap_payment_proposal_lines(supplier_id);
CREATE INDEX ap_payment_proposal_lines_payment ON public.ap_payment_proposal_lines(payment_id) WHERE payment_id IS NOT NULL;

DO $close$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ap_payment_proposals', 'ap_payment_transfers', 'ap_payment_proposal_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())))', t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''AP'')))', t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''AP'')))', t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''AP''))) WITH CHECK ((SELECT public.company_module_active(''AP'')))', t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''AP'')))', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
  END LOOP;
END $close$;

-- ─── Réservation : une facture dont le virement est approuvé ne se règle plus ailleurs ───
CREATE FUNCTION qerp_module_internal.ap_reserved(_invoice uuid, OUT amount numeric, OUT withholding numeric, OUT proposal text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT COALESCE(sum(l.base_amount), 0), COALESCE(sum(l.withholding_amount), 0), max(p.proposal_number)
    FROM public.ap_payment_proposal_lines l JOIN public.ap_payment_transfers t ON t.id = l.transfer_id AND t.status = 'pending'
    JOIN public.ap_payment_proposals p ON p.id = l.proposal_id
   WHERE l.invoice_id = _invoice
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_reserved(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Pour tous les rôles, base comprise : avoirs et avances s'imputent par des fonctions qui écrivent au nom du propriétaire.
CREATE FUNCTION public.guard_ap_payment_reservation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _left numeric; _number text; _r record;
BEGIN
  IF NEW.ap_invoice_id IS NULL OR NEW.reversal_of IS NOT NULL OR current_setting('qerp.ap_transfer', true) = 'on' THEN RETURN NEW; END IF;
  SELECT total - amount_paid, invoice_number INTO _left, _number FROM public.ap_invoices WHERE id = NEW.ap_invoice_id FOR UPDATE;
  SELECT * INTO _r FROM qerp_module_internal.ap_reserved(NEW.ap_invoice_id);
  IF _r.amount > 0 AND NEW.amount > _left - _r.amount THEN
    RAISE EXCEPTION 'La facture % est dans la proposition de paiement % : attendez la réponse de la banque, ou renvoyez la proposition', _number, _r.proposal USING ERRCODE = 'QG093';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_ap_payment_reservation() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ac_ap_payment_reservation BEFORE INSERT ON public.payments FOR EACH ROW EXECUTE FUNCTION public.guard_ap_payment_reservation();

-- Un avoir reste possible : la part réservée n'est pas imputée et reste un crédit du fournisseur ; la retenue déjà figée ne baisse pas.
SELECT qerp_module_internal.patch_function('qerp_module_internal.create_ap_credit_note(uuid,text,date,numeric,numeric,text,jsonb)'::regprocedure,
  $a$  _alloc := LEAST(_total, GREATEST(_inv.total - _inv.amount_paid, 0));$a$,
  $b$  _alloc := LEAST(_total, GREATEST(_inv.total - _inv.amount_paid - (SELECT r.amount FROM qerp_module_internal.ap_reserved(_invoice_id) r), 0));$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.create_ap_credit_note(uuid,text,date,numeric,numeric,text,jsonb)'::regprocedure,
  $a$SELECT COALESCE(sum(p.withholding_amount), 0) INTO _wh_taken$a$,
  $b$SELECT COALESCE(sum(p.withholding_amount), 0) + (SELECT r.withholding FROM qerp_module_internal.ap_reserved(_invoice_id) r) INTO _wh_taken$b$);

-- ─── Factures à payer et factures écartées, avec la première raison qui empêche le virement ───
CREATE FUNCTION qerp_module_internal.ap_payment_candidates(_proposal uuid)
RETURNS TABLE (invoice_id uuid, supplier_id uuid, due_date date, outstanding numeric, amount numeric, exclusion_code text, exclusion_note text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH p AS (SELECT x.*, t.currency AS company_currency, (public.procurement_setting(x.tenant_id)).bank_dual_control AS dual_control
               FROM public.ap_payment_proposals x JOIN public.tenants t ON t.id = x.tenant_id WHERE x.id = _proposal),
  o AS (
    SELECT i.id, i.supplier_id, i.approval_status, i.currency, i.exchange_rate, i.total - i.amount_paid AS open_amount, i.withholding_amount,
           COALESCE(i.posting_date, i.invoice_date) AS posted_on, p.execution_date, p.currency AS wanted, p.company_currency, p.dual_control, p.tenant_id,
           p.include_discounts AND qerp_module_internal.ap_discount(i.id, i.total - i.amount_paid, p.execution_date) > 0 AS discount,
           s.due_amount, s.first_due
      FROM p JOIN public.ap_invoices i ON i.tenant_id = p.tenant_id AND i.approval_status IN ('draft', 'rejected', 'submitted', 'approved') AND i.total > i.amount_paid
        AND i.status NOT IN ('paid', 'cancelled', 'void')
      CROSS JOIN LATERAL (SELECT sum(n.outstanding) FILTER (WHERE n.due_date <= p.due_until) AS due_amount, min(n.due_date) FILTER (WHERE n.outstanding > 0) AS first_due
                            FROM public.ap_installment_status n WHERE n.invoice_id = i.id) s),
  c AS (
    -- Avec un escompte disponible, toute la facture se paie ; sinon, seulement ce qui est dû.
    SELECT o.*, CASE WHEN o.discount THEN o.open_amount ELSE o.due_amount END AS base FROM o WHERE o.discount OR o.due_amount > 0)
  SELECT c.id, c.supplier_id, c.first_due,
         CASE WHEN c.currency IS NULL THEN c.open_amount ELSE round(c.open_amount / c.exchange_rate, 2) END,
         CASE WHEN c.currency IS NULL THEN c.base ELSE round(c.base / c.exchange_rate, 2) END,
         CASE WHEN c.approval_status <> 'approved' THEN 'not_approved'
              WHEN COALESCE(c.currency, c.company_currency) <> c.wanted THEN 'currency'
              WHEN c.posted_on > c.execution_date THEN 'date'
              WHEN COALESCE(s.status, 'active') <> 'active' THEN 'supplier_inactive'
              WHEN other.number IS NOT NULL THEN 'in_proposal'
              WHEN a.id IS NULL THEN 'no_account'
              WHEN c.dual_control AND NOT s.bank_verified THEN 'account_unverified'
              WHEN c.currency IS NOT NULL AND c.withholding_amount > 0 THEN 'fx_withholding' END,
         CASE WHEN c.approval_status = 'approved' AND COALESCE(c.currency, c.company_currency) <> c.wanted THEN COALESCE(c.currency, c.company_currency) ELSE other.number END
    FROM c JOIN public.suppliers s ON s.id = c.supplier_id
    LEFT JOIN qerp_module_internal.supplier_bank_accounts a ON a.supplier_id = c.supplier_id AND a.replaced_at IS NULL
    LEFT JOIN LATERAL (SELECT max(q.proposal_number) AS number FROM public.ap_payment_proposal_lines l JOIN public.ap_payment_proposals q ON q.id = l.proposal_id
                          LEFT JOIN public.ap_payment_transfers t ON t.id = l.transfer_id
                        WHERE l.invoice_id = c.id AND l.included AND q.id <> _proposal
                          AND (q.status IN ('draft', 'submitted') OR t.status = 'pending')) other ON true
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_payment_candidates(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Montants d'une ligne : part de facture, escompte, retenue et décaissement.
CREATE FUNCTION qerp_module_internal.ap_proposal_amounts(_invoice uuid, _amount numeric, _date date, OUT base numeric, OUT discount numeric, OUT withholding numeric, OUT cash numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _i public.ap_invoices%ROWTYPE; _left numeric;
BEGIN
  SELECT * INTO _i FROM public.ap_invoices WHERE id = _invoice;
  _left := _i.total - _i.amount_paid;
  base := CASE WHEN _i.currency IS NULL THEN _amount WHEN _amount = round(_left / _i.exchange_rate, 2) THEN _left ELSE least(round(_amount * _i.exchange_rate, 2), _left) END;
  withholding := CASE WHEN _i.currency IS NULL THEN qerp_module_internal.ap_withholding_due(_invoice, base) ELSE 0 END;
  discount := least(qerp_module_internal.ap_discount(_invoice, _amount, _date), _amount - withholding);
  cash := _amount - discount - withholding;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_proposal_amounts(uuid, numeric, date) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION qerp_module_internal.ap_proposal_total(_proposal uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE public.ap_payment_proposals SET total_amount = COALESCE((SELECT sum(cash_amount) FROM public.ap_payment_proposal_lines WHERE proposal_id = _proposal AND included), 0)
   WHERE id = _proposal
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_proposal_total(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- (Re)calcule un brouillon. Ce que le préparateur a écarté ou réduit reste écarté ou réduit.
CREATE FUNCTION qerp_module_internal.fill_ap_payment_proposal(_proposal uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _p public.ap_payment_proposals%ROWTYPE;
BEGIN
  SELECT * INTO _p FROM public.ap_payment_proposals WHERE id = _proposal;
  WITH old AS (DELETE FROM public.ap_payment_proposal_lines WHERE proposal_id = _proposal RETURNING *),
  c AS (SELECT x.*, CASE WHEN o.amount < o.proposed_amount THEN least(o.amount, x.amount) ELSE x.amount END AS kept,
               CASE WHEN x.exclusion_code IS NULL AND o.exclusion_code = 'manual' THEN 'manual' ELSE x.exclusion_code END AS code,
               CASE WHEN x.exclusion_code IS NULL AND o.exclusion_code = 'manual' THEN o.exclusion_note ELSE x.exclusion_note END AS note
          FROM qerp_module_internal.ap_payment_candidates(_proposal) x LEFT JOIN old o ON o.invoice_id = x.invoice_id)
  INSERT INTO public.ap_payment_proposal_lines(tenant_id, proposal_id, invoice_id, supplier_id, included, exclusion_code, exclusion_note, due_date, outstanding,
                                               proposed_amount, amount, base_amount, discount_amount, withholding_amount, cash_amount)
  SELECT _p.tenant_id, _proposal, c.invoice_id, c.supplier_id, c.code IS NULL, c.code, c.note, c.due_date, c.outstanding, c.amount, c.kept, a.base, a.discount, a.withholding, a.cash
    FROM c CROSS JOIN LATERAL qerp_module_internal.ap_proposal_amounts(c.invoice_id, c.kept, _p.execution_date) a;
  PERFORM qerp_module_internal.ap_proposal_total(_proposal);
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.fill_ap_payment_proposal(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION qerp_module_internal.create_ap_payment_proposal(_data jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _t uuid := public.get_user_tenant_id(auth.uid()); _id uuid; _company text; _bank record; _cur text;
        _due date := (_data ->> 'due_until')::date; _exec date := (_data ->> 'execution_date')::date; _request uuid := (_data ->> 'request_id')::uuid;
BEGIN
  IF _t IS NULL OR NOT public.has_permission(auth.uid(), 'ap.pay') THEN RAISE EXCEPTION 'Droit insuffisant : payer les fournisseurs' USING ERRCODE = '42501'; END IF;
  SELECT id INTO _id FROM public.ap_payment_proposals WHERE tenant_id = _t AND request_id = _request;
  IF FOUND THEN RETURN _id; END IF;
  IF _due IS NULL OR _exec IS NULL THEN RAISE EXCEPTION 'Date limite d''échéance et date d''exécution obligatoires' USING ERRCODE = 'QG093'; END IF;
  SELECT currency INTO _company FROM public.tenants WHERE id = _t;
  SELECT upper(btrim(currency)) AS currency, account_type INTO _bank FROM public.bank_accounts WHERE id = (_data ->> 'bank_account_id')::uuid AND tenant_id = _t AND is_active;
  IF NOT FOUND OR _bank.account_type <> 'bank' THEN RAISE EXCEPTION 'Choisissez un compte bancaire actif de la société' USING ERRCODE = 'QG093'; END IF;
  _cur := upper(COALESCE(NULLIF(btrim(_data ->> 'currency'), ''), _bank.currency));
  -- Un compte en devise paie sa devise ; un compte dans la devise de la société paie toute devise, au cours de la banque.
  IF _bank.currency NOT IN (_cur, _company) THEN
    RAISE EXCEPTION 'Ce compte est en % : il ne peut pas payer des factures en %', _bank.currency, _cur USING ERRCODE = 'QG093';
  END IF;
  INSERT INTO public.ap_payment_proposals(tenant_id, proposal_number, due_until, execution_date, bank_account_id, currency, include_discounts, created_by, request_id)
  VALUES (_t, public.next_document_number(_t, 'ap_payment_proposal', CURRENT_DATE), _due, _exec, (_data ->> 'bank_account_id')::uuid, _cur,
          COALESCE((_data ->> 'include_discounts')::boolean, true), auth.uid(), _request) RETURNING id INTO _id;
  PERFORM qerp_module_internal.fill_ap_payment_proposal(_id);
  IF NOT EXISTS (SELECT 1 FROM public.ap_payment_proposal_lines WHERE proposal_id = _id) THEN
    RAISE EXCEPTION 'Aucune facture à payer jusqu''au %', to_char(_due, 'DD/MM/YYYY') USING ERRCODE = 'QG093';
  END IF;
  RETURN _id;
END $$;

-- Verrouille la proposition et vérifie que l'écran montre sa dernière version.
CREATE FUNCTION qerp_module_internal.lock_ap_payment_proposal(_id uuid, _version integer) RETURNS public.ap_payment_proposals
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _p public.ap_payment_proposals%ROWTYPE;
BEGIN
  SELECT * INTO _p FROM public.ap_payment_proposals WHERE id = _id AND tenant_id = public.get_user_tenant_id(auth.uid()) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Proposition de paiement introuvable dans la société active' USING ERRCODE = 'QG093'; END IF;
  IF _version IS DISTINCT FROM _p.version THEN
    RAISE EXCEPTION 'La proposition % a changé depuis son affichage : rechargez-la', _p.proposal_number USING ERRCODE = '40001';
  END IF;
  RETURN _p;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.lock_ap_payment_proposal(uuid, integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION qerp_module_internal.set_ap_payment_proposal_line(_line_id uuid, _included boolean, _amount numeric, _note text, _expected_version integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _l public.ap_payment_proposal_lines%ROWTYPE; _p public.ap_payment_proposals%ROWTYPE; _a record; _x numeric;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ap.pay') THEN RAISE EXCEPTION 'Droit insuffisant : payer les fournisseurs' USING ERRCODE = '42501'; END IF;
  SELECT * INTO _l FROM public.ap_payment_proposal_lines WHERE id = _line_id AND tenant_id = public.get_user_tenant_id(auth.uid());
  IF NOT FOUND THEN RAISE EXCEPTION 'Ligne introuvable dans la société active' USING ERRCODE = 'QG093'; END IF;
  _p := qerp_module_internal.lock_ap_payment_proposal(_l.proposal_id, _expected_version);
  IF _p.status <> 'draft' THEN RAISE EXCEPTION 'Seule une proposition en préparation se modifie' USING ERRCODE = 'QG093'; END IF;
  IF _l.exclusion_code IS NOT NULL AND _l.exclusion_code <> 'manual' THEN
    RAISE EXCEPTION 'Cette facture ne peut pas être payée ici tant que sa raison n''est pas levée' USING ERRCODE = 'QG093';
  END IF;
  IF NOT _included AND NULLIF(btrim(_note), '') IS NULL THEN RAISE EXCEPTION 'Indiquez pourquoi cette facture est écartée' USING ERRCODE = 'QG093'; END IF;
  _x := round(COALESCE(_amount, _l.amount), 2);
  IF _x <= 0 OR _x > _l.outstanding THEN RAISE EXCEPTION 'Le montant doit être positif et au plus égal au reste dû (%)', _l.outstanding USING ERRCODE = 'QG093'; END IF;
  SELECT * INTO _a FROM qerp_module_internal.ap_proposal_amounts(_l.invoice_id, _x, _p.execution_date);
  UPDATE public.ap_payment_proposal_lines SET included = _included, exclusion_code = CASE WHEN _included THEN NULL ELSE 'manual' END,
         exclusion_note = CASE WHEN _included THEN NULL ELSE btrim(_note) END, amount = _x, base_amount = _a.base, discount_amount = _a.discount,
         withholding_amount = _a.withholding, cash_amount = _a.cash WHERE id = _line_id;
  UPDATE public.ap_payment_proposals SET version = version + 1,
         edited_by = CASE WHEN auth.uid() = ANY (edited_by) THEN edited_by ELSE edited_by || auth.uid() END WHERE id = _p.id;
  PERFORM qerp_module_internal.ap_proposal_total(_p.id);
  RETURN _p.version + 1;
END $$;

-- Ce qui a changé depuis le calcul : une ligne retenue doit rester payable, au même montant.
CREATE FUNCTION qerp_module_internal.ap_proposal_changes(_proposal uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT string_agg(i.invoice_number, ', ' ORDER BY i.invoice_number)
    FROM public.ap_payment_proposal_lines l JOIN public.ap_payment_proposals p ON p.id = l.proposal_id JOIN public.ap_invoices i ON i.id = l.invoice_id
    LEFT JOIN qerp_module_internal.ap_payment_candidates(_proposal) c ON c.invoice_id = l.invoice_id
    CROSS JOIN LATERAL qerp_module_internal.ap_proposal_amounts(l.invoice_id, l.amount, p.execution_date) a
   WHERE l.proposal_id = _proposal AND l.included
     AND (c.invoice_id IS NULL OR c.exclusion_code IS NOT NULL OR l.amount > c.outstanding
          OR (a.base, a.discount, a.withholding, a.cash) IS DISTINCT FROM (l.base_amount, l.discount_amount, l.withholding_amount, l.cash_amount))
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_proposal_changes(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION qerp_module_internal.ap_payment_proposal_action(_id uuid, _action text, _reason text, _expected_version integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _p public.ap_payment_proposals%ROWTYPE; _rule text; _changes text; _why text := NULLIF(btrim(_reason), '');
        _right text := CASE WHEN _action IN ('approve', 'return') THEN 'ap.pay_approve' ELSE 'ap.pay' END;
BEGIN
  IF _action NOT IN ('refresh', 'submit', 'recall', 'approve', 'return', 'cancel', 'mark_sent') THEN RAISE EXCEPTION 'Action inconnue' USING ERRCODE = '22023'; END IF;
  -- Une proposition approuvée se renvoie en préparation aussi par celui qui paie : cela n'autorise aucune sortie d'argent.
  IF NOT (public.has_permission(auth.uid(), _right) OR (_action = 'return' AND public.has_permission(auth.uid(), 'ap.pay'))) THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = _right) USING ERRCODE = '42501';
  END IF;
  _p := qerp_module_internal.lock_ap_payment_proposal(_id, _expected_version);
  IF NOT (CASE _action WHEN 'refresh' THEN _p.status = 'draft' WHEN 'submit' THEN _p.status = 'draft' WHEN 'recall' THEN _p.status = 'submitted'
                      WHEN 'approve' THEN _p.status = 'submitted' WHEN 'return' THEN _p.status IN ('submitted', 'approved')
                      WHEN 'cancel' THEN _p.status = 'draft' ELSE _p.status = 'approved' END) THEN
    RAISE EXCEPTION 'Action impossible : la proposition % n''est plus dans cet état', _p.proposal_number USING ERRCODE = 'QG093';
  END IF;
  IF _action IN ('return', 'cancel') AND _why IS NULL THEN RAISE EXCEPTION 'Motif obligatoire' USING ERRCODE = 'QG093'; END IF;

  IF _action = 'refresh' THEN
    PERFORM qerp_module_internal.fill_ap_payment_proposal(_id);
  ELSIF _action IN ('submit', 'approve') THEN
    -- Mêmes verrous, dans le même ordre, que les règlements un par un : personne ne paie la facture pendant l'approbation.
    PERFORM 1 FROM public.ap_invoices WHERE id IN (SELECT invoice_id FROM public.ap_payment_proposal_lines WHERE proposal_id = _id AND included) ORDER BY id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Aucune facture retenue dans cette proposition' USING ERRCODE = 'QG093'; END IF;
    _changes := qerp_module_internal.ap_proposal_changes(_id);
    IF _changes IS NOT NULL THEN
      RAISE EXCEPTION 'Ces factures ont changé depuis le calcul : %. %', _changes,
        CASE _action WHEN 'submit' THEN 'Recalculez la proposition.' ELSE 'Renvoyez la proposition au préparateur, qui la recalculera.' END USING ERRCODE = 'QG093';
    END IF;
  END IF;

  IF _action = 'approve' THEN
    SELECT COALESCE((SELECT payment_separation FROM public.ap_general_settings WHERE tenant_id = _p.tenant_id), 'author_and_editors') INTO _rule;
    IF (_rule <> 'none' AND auth.uid() = _p.created_by) OR (_rule = 'author_and_editors' AND auth.uid() = ANY (_p.edited_by)) THEN
      RAISE EXCEPTION 'Séparation des tâches : une autre personne doit approuver cette proposition' USING ERRCODE = '42501';
    END IF;
    INSERT INTO public.ap_payment_transfers(tenant_id, proposal_id, line_number, supplier_id, reference, beneficiary_name, bank_name, bank_swift, account_id, account_mask, amount)
    SELECT _p.tenant_id, _id, x.n, s.id, _p.proposal_number || '-' || lpad(x.n::text, 3, '0'), COALESCE(NULLIF(btrim(s.legal_name), ''), s.name), s.bank_name, s.bank_swift, a.id, s.bank_account, x.cash
      FROM (SELECT l.supplier_id, sum(l.cash_amount) AS cash, row_number() OVER (ORDER BY min(z.name), l.supplier_id) AS n
              FROM public.ap_payment_proposal_lines l JOIN public.suppliers z ON z.id = l.supplier_id WHERE l.proposal_id = _id AND l.included GROUP BY l.supplier_id) x
      JOIN public.suppliers s ON s.id = x.supplier_id
      JOIN qerp_module_internal.supplier_bank_accounts a ON a.supplier_id = s.id AND a.replaced_at IS NULL;
    UPDATE public.ap_payment_proposal_lines l SET transfer_id = t.id FROM public.ap_payment_transfers t
     WHERE t.proposal_id = _id AND l.proposal_id = _id AND l.included AND t.supplier_id = l.supplier_id;
  ELSIF _action = 'return' THEN
    DELETE FROM public.ap_payment_transfers WHERE proposal_id = _id;
  ELSIF _action = 'mark_sent' THEN
    PERFORM qerp_module_internal.assert_ap_transfer_accounts(_id);
  END IF;

  UPDATE public.ap_payment_proposals SET version = version + 1,
         status = CASE _action WHEN 'submit' THEN 'submitted' WHEN 'recall' THEN 'draft' WHEN 'approve' THEN 'approved' WHEN 'return' THEN 'draft'
                               WHEN 'cancel' THEN 'cancelled' WHEN 'mark_sent' THEN 'sent' ELSE status END,
         submitted_by = CASE WHEN _action = 'submit' THEN auth.uid() WHEN _action IN ('recall', 'return') THEN NULL ELSE submitted_by END,
         submitted_at = CASE WHEN _action = 'submit' THEN now() WHEN _action IN ('recall', 'return') THEN NULL ELSE submitted_at END,
         approved_by = CASE WHEN _action = 'approve' THEN auth.uid() WHEN _action = 'return' THEN NULL ELSE approved_by END,
         approved_at = CASE WHEN _action = 'approve' THEN now() WHEN _action = 'return' THEN NULL ELSE approved_at END,
         sent_by = CASE WHEN _action = 'mark_sent' THEN auth.uid() ELSE sent_by END, sent_at = CASE WHEN _action = 'mark_sent' THEN now() ELSE sent_at END,
         edited_by = CASE WHEN _action = 'refresh' AND NOT auth.uid() = ANY (edited_by) THEN edited_by || auth.uid() ELSE edited_by END,
         decision_reason = CASE WHEN _action IN ('return', 'cancel') THEN _why WHEN _action IN ('submit', 'approve') THEN NULL ELSE decision_reason END
   WHERE id = _id;
  RETURN _p.version + 1;
END $$;

-- Dernier contrôle avant que l'ordre parte : même compte qu'à l'approbation, toujours validé. Après, la banque a pu payer.
CREATE FUNCTION qerp_module_internal.assert_ap_transfer_accounts(_proposal uuid) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _names text;
BEGIN
  SELECT string_agg(s.name, ', ' ORDER BY s.name) INTO _names
    FROM public.ap_payment_transfers t JOIN public.suppliers s ON s.id = t.supplier_id
    LEFT JOIN qerp_module_internal.supplier_bank_accounts a ON a.supplier_id = t.supplier_id AND a.replaced_at IS NULL
   WHERE t.proposal_id = _proposal AND (a.id IS DISTINCT FROM t.account_id OR (NOT s.bank_verified AND (public.procurement_setting(t.tenant_id)).bank_dual_control));
  IF _names IS NOT NULL THEN
    RAISE EXCEPTION 'Compte bancaire changé ou non validé depuis l''approbation : %. Renvoyez la proposition en préparation.', _names USING ERRCODE = 'QG018';
  END IF;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.assert_ap_transfer_accounts(uuid) FROM PUBLIC, anon, authenticated, service_role;

DO $wrap$
DECLARE f record;
BEGIN
  FOR f IN SELECT * FROM (VALUES ('create_ap_payment_proposal', '_data jsonb', 'jsonb', '$1', 'uuid'),
      ('set_ap_payment_proposal_line', '_line_id uuid, _included boolean, _amount numeric, _note text, _expected_version integer', 'uuid,boolean,numeric,text,integer', '$1,$2,$3,$4,$5', 'integer'),
      ('ap_payment_proposal_action', '_id uuid, _action text, _reason text, _expected_version integer', 'uuid,text,text,integer', '$1,$2,$3,$4', 'integer')) v(name, args, types, call, ret) LOOP
    EXECUTE format('CREATE FUNCTION public.%1$I(%2$s) RETURNS %5$s LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''pg_catalog'', ''public'' AS $f$BEGIN /* company_module_guard */ PERFORM public.require_company_module(''AP''); RETURN qerp_module_internal.%1$I(%4$s); END;$f$',
      f.name, f.args, f.types, f.call, f.ret);
    EXECUTE format('REVOKE ALL ON FUNCTION qerp_module_internal.%I(%s) FROM PUBLIC, anon, authenticated', f.name, f.types);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC, anon', f.name, f.types);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO authenticated', f.name, f.types);
  END LOOP;
END $wrap$;

SELECT public.install_tenant_isolation_triggers();
