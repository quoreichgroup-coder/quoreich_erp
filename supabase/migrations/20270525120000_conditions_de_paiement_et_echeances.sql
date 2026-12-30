-- V625 : conditions de paiement et échéances multiples des factures fournisseurs.
--
-- Une condition se décrit une fois par société (« 30 % à réception, 70 % à 60 jours »), se rattache au fournisseur ou à la facture,
-- et la base calcule les échéances. Sans condition, rien ne change : délai en jours du fournisseur, une seule échéance (V390).
-- Un règlement partiel solde la plus ancienne échéance d'abord. Rien n'est cumulé par échéance : le réglé se déduit des règlements,
-- ce qui permet de relire une situation à une date passée. Une échéance saisie à la main l'emporte sur la condition.

CREATE TABLE public.ap_payment_terms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code = upper(btrim(code)) AND code ~ '^[A-Z0-9][A-Z0-9_-]{0,19}$'),
  label text NOT NULL CHECK (btrim(label) <> ''),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code),
  UNIQUE (id, tenant_id)
);
CREATE TABLE public.ap_payment_term_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  term_id uuid NOT NULL,
  line_no integer NOT NULL CHECK (line_no BETWEEN 1 AND 24),
  percentage numeric(7,4) NOT NULL CHECK (percentage > 0 AND percentage <= 100),
  days integer NOT NULL CHECK (days BETWEEN 0 AND 3650),
  end_of_month boolean NOT NULL DEFAULT false,
  FOREIGN KEY (term_id, tenant_id) REFERENCES public.ap_payment_terms(id, tenant_id) ON DELETE CASCADE,
  UNIQUE (term_id, line_no)
);
CREATE INDEX ap_payment_term_lines_tenant ON public.ap_payment_term_lines(tenant_id);

ALTER TABLE public.suppliers ADD COLUMN payment_term_id uuid;
ALTER TABLE public.suppliers ADD CONSTRAINT suppliers_payment_term_fkey FOREIGN KEY (payment_term_id, tenant_id) REFERENCES public.ap_payment_terms(id, tenant_id);
CREATE INDEX suppliers_payment_term ON public.suppliers(payment_term_id) WHERE payment_term_id IS NOT NULL;
ALTER TABLE public.ap_invoices ADD COLUMN payment_term_id uuid;
ALTER TABLE public.ap_invoices ADD CONSTRAINT ap_invoices_payment_term_fkey FOREIGN KEY (payment_term_id, tenant_id) REFERENCES public.ap_payment_terms(id, tenant_id);
CREATE INDEX ap_invoices_payment_term ON public.ap_invoices(payment_term_id) WHERE payment_term_id IS NOT NULL;
COMMENT ON COLUMN public.ap_invoices.due_date IS
  'Prochaine échéance non soldée quand la facture a plusieurs échéances (V625) ; sinon l''échéance de la facture.';

ALTER TABLE public.ap_general_settings ADD COLUMN payment_rounding_step numeric NOT NULL DEFAULT 1 CHECK (payment_rounding_step >= 0.01);
COMMENT ON COLUMN public.ap_general_settings.payment_rounding_step IS
  'Pas d''arrondi des échéances et de l''escompte (1 = franc entier). La dernière échéance prend toujours le reste.';

-- amount_before : cumul des échéances précédentes ; l'affectation « plus ancienne d'abord » se calcule sans relire les autres lignes.
CREATE TABLE public.ap_invoice_installments (
  invoice_id uuid NOT NULL REFERENCES public.ap_invoices(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  installment_no integer NOT NULL CHECK (installment_no > 0),
  due_date date NOT NULL,
  amount numeric NOT NULL CHECK (amount > 0),
  amount_before numeric NOT NULL CHECK (amount_before >= 0),
  PRIMARY KEY (invoice_id, installment_no)
);
CREATE INDEX ap_invoice_installments_tenant_due ON public.ap_invoice_installments(tenant_id, due_date);

DO $close$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ap_payment_terms', 'ap_payment_term_lines', 'ap_invoice_installments'] LOOP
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

CREATE FUNCTION qerp_module_internal.ap_due_date(_base date, _days integer, _end_of_month boolean) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE WHEN _end_of_month THEN (date_trunc('month', (_base + _days)::timestamp) + interval '1 month - 1 day')::date ELSE _base + _days END
$$;
CREATE FUNCTION qerp_module_internal.ap_round(_tenant uuid, _amount numeric) RETURNS numeric
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT round(_amount / s.step) * s.step FROM (SELECT coalesce((SELECT payment_rounding_step FROM public.ap_general_settings WHERE tenant_id = _tenant), 1) AS step) s
$$;
-- Première échéance d'une condition, NULL sans condition active.
CREATE FUNCTION qerp_module_internal.ap_first_due(_term uuid, _base date) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT min(qerp_module_internal.ap_due_date(_base, l.days, l.end_of_month)) FROM public.ap_payment_term_lines l WHERE l.term_id = _term
$$;
-- Prochaine échéance non soldée ; toutes soldées : la dernière ; sans échéances : NULL.
CREATE FUNCTION qerp_module_internal.ap_next_due(_invoice uuid, _paid numeric) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT coalesce(min(due_date) FILTER (WHERE amount_before + amount > coalesce(_paid, 0)), max(due_date))
    FROM public.ap_invoice_installments WHERE invoice_id = _invoice
$$;
-- Écrit l'échéance calculée. L'indicateur dit à la règle de date (V390) que ce n'est pas une échéance saisie.
CREATE FUNCTION qerp_module_internal.ap_sync_due(_invoice uuid, _paid numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _next date := qerp_module_internal.ap_next_due(_invoice, _paid);
BEGIN
  IF _next IS NULL OR current_setting('qerp.ap_due_sync', true) = 'on' THEN RETURN; END IF;
  PERFORM set_config('qerp.ap_due_sync', 'on', true);
  UPDATE public.ap_invoices SET due_date = _next WHERE id = _invoice AND due_date IS DISTINCT FROM _next;
  PERFORM set_config('qerp.ap_due_sync', 'off', true);
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_due_date(date, integer, boolean), qerp_module_internal.ap_round(uuid, numeric),
  qerp_module_internal.ap_first_due(uuid, date), qerp_module_internal.ap_next_due(uuid, numeric), qerp_module_internal.ap_sync_due(uuid, numeric) FROM PUBLIC, anon, authenticated, service_role;

-- ─── La date de base (V390) part de la condition quand il y en a une ───
SELECT qerp_module_internal.patch_function('public.ap_invoice_terms_date()'::regprocedure,
  $a$  IF NEW.opening_batch_id IS NOT NULL THEN$a$,
  $b$  IF current_setting('qerp.ap_due_sync', true) = 'on' THEN RETURN NEW; END IF;
  IF NEW.opening_batch_id IS NOT NULL THEN$b$);
SELECT qerp_module_internal.patch_function('public.ap_invoice_terms_date()'::regprocedure,
  $a$    NEW.due_date_manual := true;
    RETURN NEW;$a$,
  $b$    NEW.due_date_manual := true;
    NEW.payment_term_id := NULL;
    RETURN NEW;$b$);
SELECT qerp_module_internal.patch_function('public.ap_invoice_terms_date()'::regprocedure,
  $a$        NEW.due_date := NEW.terms_date + COALESCE(_days, 30);$a$,
  $b$        NEW.due_date := COALESCE(qerp_module_internal.ap_first_due(NEW.payment_term_id, NEW.terms_date), NEW.terms_date + COALESCE(_days, 30));$b$);
SELECT qerp_module_internal.patch_function('public.ap_invoice_terms_date()'::regprocedure,
  $a$  _computed := NEW.terms_date + _days;$a$,
  $b$  -- Condition du fournisseur, à la création ou quand le fournisseur change ; la facture peut en citer une autre.
  IF NEW.payment_term_id IS NULL OR (TG_OP = 'UPDATE' AND NEW.supplier_id IS DISTINCT FROM OLD.supplier_id
                                     AND NEW.payment_term_id IS NOT DISTINCT FROM OLD.payment_term_id) THEN
    SELECT t.id INTO NEW.payment_term_id FROM public.suppliers s JOIN public.ap_payment_terms t ON t.id = s.payment_term_id AND t.is_active
     WHERE s.id = NEW.supplier_id AND s.tenant_id = NEW.tenant_id;
  END IF;
  _computed := COALESCE(qerp_module_internal.ap_first_due(NEW.payment_term_id, NEW.terms_date), NEW.terms_date + _days);
  -- Un écran qui envoie encore « date de base + délai du fournisseur » ne saisit pas une échéance.
  IF NEW.due_date = NEW.terms_date + _days AND NEW.due_date_manual IS NOT TRUE THEN NEW.due_date := _computed; END IF;$b$);

-- ─── Calcul des échéances, après l'écriture de la facture ───
CREATE FUNCTION public.ap_invoice_build_installments() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _l record; _before numeric := 0; _amount numeric; _n integer; _i integer := 0;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW.payment_term_id, NEW.terms_date, NEW.total, NEW.due_date_manual)
                          IS NOT DISTINCT FROM (OLD.payment_term_id, OLD.terms_date, OLD.total, OLD.due_date_manual) THEN
    -- Une facture à préparer relue par la règle de date revient à la première échéance : on la remet sur la prochaine.
    IF NEW.approval_status <> 'approved' AND NEW.due_date IS DISTINCT FROM OLD.due_date THEN PERFORM qerp_module_internal.ap_sync_due(NEW.id, NEW.amount_paid); END IF;
    RETURN NULL;
  END IF;
  DELETE FROM public.ap_invoice_installments WHERE invoice_id = NEW.id;
  IF NEW.payment_term_id IS NULL OR NEW.due_date_manual OR COALESCE(NEW.total, 0) <= 0 THEN RETURN NULL; END IF;
  SELECT count(*) INTO _n FROM public.ap_payment_term_lines WHERE term_id = NEW.payment_term_id;
  FOR _l IN SELECT l.percentage, qerp_module_internal.ap_due_date(NEW.terms_date, l.days, l.end_of_month) AS due
              FROM public.ap_payment_term_lines l WHERE l.term_id = NEW.payment_term_id ORDER BY 2, l.line_no LOOP
    _i := _i + 1;
    _amount := CASE WHEN _i = _n THEN NEW.total - _before
                    ELSE least(qerp_module_internal.ap_round(NEW.tenant_id, NEW.total * _l.percentage / 100), NEW.total - _before) END;
    -- Un petit montant peut s'arrondir à zéro : la part passe à l'échéance suivante.
    IF _amount > 0 THEN
      INSERT INTO public.ap_invoice_installments(invoice_id, tenant_id, installment_no, due_date, amount, amount_before)
      VALUES (NEW.id, NEW.tenant_id, _i, _l.due, _amount, _before);
      _before := _before + _amount;
    END IF;
  END LOOP;
  PERFORM qerp_module_internal.ap_sync_due(NEW.id, NEW.amount_paid);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.ap_invoice_build_installments() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ap_invoice_installments AFTER INSERT OR UPDATE ON public.ap_invoices
  FOR EACH ROW EXECUTE FUNCTION public.ap_invoice_build_installments();

-- L'échéance de la facture suit les règlements : le retard et les alertes portent sur la prochaine échéance non soldée.
SELECT qerp_module_internal.patch_function('public.recompute_ap_invoice_from_payment()'::regprocedure,
  $a$  UPDATE public.ap_invoices
  SET amount_paid = _paid,$a$,
  $b$  _due := COALESCE(qerp_module_internal.ap_next_due(_inv_id, _paid), _due);
  UPDATE public.ap_invoices
  SET amount_paid = _paid, due_date = _due,$b$);

-- ─── Une ligne par échéance ; une facture sans condition en a une seule ───
CREATE VIEW public.ap_installment_status WITH (security_invoker = true) AS
SELECT i.tenant_id, i.id AS invoice_id, i.invoice_number, i.supplier_id, i.status, i.approval_status, i.currency,
       COALESCE(n.installment_no, 1) AS installment_no, COALESCE(n.due_date, i.due_date) AS due_date,
       COALESCE(n.amount, i.total) AS amount,
       CASE WHEN n.invoice_id IS NULL THEN COALESCE(i.amount_paid, 0) ELSE least(n.amount, greatest(COALESCE(i.amount_paid, 0) - n.amount_before, 0)) END AS settled,
       CASE WHEN n.invoice_id IS NULL THEN i.total - COALESCE(i.amount_paid, 0)
            ELSE n.amount - least(n.amount, greatest(COALESCE(i.amount_paid, 0) - n.amount_before, 0)) END AS outstanding,
       COALESCE(n.amount_before, 0) = 0 AS is_first
  FROM public.ap_invoices i LEFT JOIN public.ap_invoice_installments n ON n.invoice_id = i.id;
REVOKE ALL ON public.ap_installment_status FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ap_installment_status TO authenticated;

-- ─── Lecteurs : chaque montant à la date où il est dû ───
-- Balance âgée à une date : le réglé vient des règlements datés jusqu'à ce jour, affectés à la plus ancienne échéance.
-- Deux remplacements dans une même fonction SQL : la forme intermédiaire n'est pas valable seule.
SET LOCAL check_function_bodies = off;
SELECT qerp_module_internal.patch_function('public.ap_aging_at(date)'::regprocedure,
  $a$i.invoice_date, i.due_date,
         i.total, coalesce(pd.amount, 0), i.total - coalesce(pd.amount, 0),
         greatest(_as_of - i.due_date, 0), i.currency, i.fx_total$a$,
  $b$i.invoice_date, coalesce(n.due_date, i.due_date),
         coalesce(n.amount, i.total), p2.settled, coalesce(n.amount, i.total) - p2.settled,
         greatest(_as_of - coalesce(n.due_date, i.due_date), 0), i.currency,
         CASE WHEN n.invoice_id IS NULL THEN i.fx_total ELSE round(i.fx_total * n.amount / nullif(i.total, 0), 2) END$b$);
SELECT qerp_module_internal.patch_function('public.ap_aging_at(date)'::regprocedure,
  $a$    LEFT JOIN paid pd ON pd.invoice_id = i.id
   WHERE i.approval_status = 'approved' AND COALESCE(i.posting_date, i.invoice_date) <= _as_of
     AND i.total - coalesce(pd.amount, 0) <> 0$a$,
  $b$    LEFT JOIN paid pd ON pd.invoice_id = i.id
    LEFT JOIN public.ap_invoice_installments n ON n.invoice_id = i.id
    CROSS JOIN LATERAL (SELECT CASE WHEN n.invoice_id IS NULL THEN coalesce(pd.amount, 0)
                                    ELSE least(n.amount, greatest(coalesce(pd.amount, 0) - n.amount_before, 0)) END AS settled) p2
   WHERE i.approval_status = 'approved' AND COALESCE(i.posting_date, i.invoice_date) <= _as_of
     AND coalesce(n.amount, i.total) - p2.settled <> 0$b$);
SET LOCAL check_function_bodies = on;
-- Une facture à deux échéances dépassées reste une facture en retard.
SELECT qerp_module_internal.patch_function('public.supplier_overview(uuid)'::regprocedure,
  $a$(SELECT count(*) FROM due WHERE kind = 'invoice' AND due_date < CURRENT_DATE)$a$,
  $b$(SELECT count(DISTINCT document_id) FROM due WHERE kind = 'invoice' AND due_date < CURRENT_DATE)$b$);
SELECT qerp_module_internal.patch_function('public.pilotage_totals()'::regprocedure,
  $a$sum(total) AS total, sum(amount_paid) AS amount_paid, count(*) AS count
      FROM ap_invoices GROUP BY$a$,
  $b$sum(amount) AS total, sum(settled) AS amount_paid, count(*) FILTER (WHERE is_first) AS count
      FROM ap_installment_status GROUP BY$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.get_consolidated_cfo_kpis(uuid[])'::regprocedure,
  $a$COALESCE(SUM(CASE WHEN i.status <> 'paid' THEN i.total - i.amount_paid END), 0) AS outstanding,
      COALESCE(SUM(CASE WHEN i.status <> 'paid' AND i.due_date < CURRENT_DATE THEN i.total - i.amount_paid END), 0) AS overdue,
      COUNT(*) FILTER (WHERE i.status <> 'paid' AND i.due_date < CURRENT_DATE) AS overdue_count
    FROM public.ap_invoices i$a$,
  $b$COALESCE(SUM(CASE WHEN i.status <> 'paid' THEN i.outstanding END), 0) AS outstanding,
      COALESCE(SUM(CASE WHEN i.status <> 'paid' AND i.due_date < CURRENT_DATE THEN i.outstanding END), 0) AS overdue,
      COUNT(DISTINCT i.invoice_id) FILTER (WHERE i.status <> 'paid' AND i.due_date < CURRENT_DATE AND i.outstanding > 0) AS overdue_count
    FROM public.ap_installment_status i$b$);
-- Prévision de trésorerie à 13 semaines : seule la source fournisseurs change.
DO $view$
DECLARE _def text := pg_get_viewdef('public.treasury_13w_forecast_view'::regclass); _new text;
BEGIN
  _new := replace(_def, 'sum(GREATEST((i.total - COALESCE(i.amount_paid, (0)::numeric)), (0)::numeric)) AS amount
           FROM ap_invoices i', 'sum(GREATEST(i.outstanding, (0)::numeric)) AS amount
           FROM ap_installment_status i');
  IF _new = _def THEN RAISE EXCEPTION 'treasury_13w_forecast_view : définition inattendue'; END IF;
  EXECUTE 'CREATE OR REPLACE VIEW public.treasury_13w_forecast_view WITH (security_invoker = true) AS ' || _new;
END $view$;

-- ─── Écriture d'une condition ───
CREATE FUNCTION qerp_module_internal.save_ap_payment_term(_id uuid, _data jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE _t uuid := public.get_user_tenant_id(auth.uid()); _x uuid := _id; _lines jsonb := _data -> 'lines'; _sum numeric; _old jsonb;
BEGIN
  IF _t IS NULL OR NOT public.has_permission(auth.uid(), 'ap.settings') THEN
    RAISE EXCEPTION 'Droit insuffisant : paramètres fournisseurs' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) = 0 THEN
    RAISE EXCEPTION 'Une condition de paiement a au moins une échéance' USING ERRCODE = 'QG093';
  END IF;
  SELECT sum((l ->> 'percentage')::numeric) INTO _sum FROM jsonb_array_elements(_lines) l;
  IF _sum IS DISTINCT FROM 100 THEN
    RAISE EXCEPTION 'Les échéances font % %% : le total doit faire 100 %%', coalesce(_sum, 0) USING ERRCODE = 'QG093';
  END IF;
  IF _x IS NULL THEN
    INSERT INTO public.ap_payment_terms(tenant_id, code, label, is_active, created_by)
    VALUES (_t, upper(btrim(_data ->> 'code')), btrim(_data ->> 'label'), coalesce((_data ->> 'is_active')::boolean, true), auth.uid()) RETURNING id INTO _x;
  ELSE
    PERFORM 1 FROM public.ap_payment_terms WHERE id = _x AND tenant_id = _t FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Condition de paiement introuvable dans la société active' USING ERRCODE = 'QG093'; END IF;
    SELECT jsonb_agg(jsonb_build_array(percentage::numeric, days, end_of_month) ORDER BY line_no) INTO _old FROM public.ap_payment_term_lines WHERE term_id = _x;
    IF EXISTS (SELECT 1 FROM public.ap_invoices WHERE payment_term_id = _x)
       AND _old IS DISTINCT FROM (SELECT jsonb_agg(jsonb_build_array((l ->> 'percentage')::numeric(7,4), (l ->> 'days')::integer, coalesce((l ->> 'end_of_month')::boolean, false)) ORDER BY o)
                                    FROM jsonb_array_elements(_lines) WITH ORDINALITY x(l, o)) THEN
      RAISE EXCEPTION 'Des factures utilisent cette condition : ses échéances ne changent plus. Créez une nouvelle condition, puis désactivez celle-ci.' USING ERRCODE = 'QG093';
    END IF;
    UPDATE public.ap_payment_terms SET code = upper(btrim(_data ->> 'code')), label = btrim(_data ->> 'label'),
           is_active = coalesce((_data ->> 'is_active')::boolean, is_active), updated_at = now() WHERE id = _x;
    DELETE FROM public.ap_payment_term_lines WHERE term_id = _x;
  END IF;
  INSERT INTO public.ap_payment_term_lines(tenant_id, term_id, line_no, percentage, days, end_of_month)
  SELECT _t, _x, o, (l ->> 'percentage')::numeric, (l ->> 'days')::integer, coalesce((l ->> 'end_of_month')::boolean, false)
    FROM jsonb_array_elements(_lines) WITH ORDINALITY x(l, o);
  RETURN _x;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.save_ap_payment_term(uuid, jsonb) FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.save_ap_payment_term(_id uuid, _data jsonb) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$BEGIN /* company_module_guard */ PERFORM public.require_company_module('AP'); RETURN qerp_module_internal.save_ap_payment_term($1,$2); END;$$;
REVOKE ALL ON FUNCTION public.save_ap_payment_term(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_ap_payment_term(uuid, jsonb) TO authenticated;

SELECT qerp_module_internal.patch_function('public.save_document_draft(text,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure,
  $a$'due_date_manual','invoice_received_date'$a$, $b$'payment_term_id','due_date_manual','invoice_received_date'$b$);

SELECT public.install_tenant_isolation_triggers();
