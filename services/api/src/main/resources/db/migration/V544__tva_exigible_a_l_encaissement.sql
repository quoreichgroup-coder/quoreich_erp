-- V544 — TVA exigible à l'encaissement (audit docs/audit-erp/72, R4).
--
-- Texte lu : Code général des impôts du Burkina Faso (édition 2023), art. 316 (la TVA des professions libérales est exigible à
-- l'encaissement ; celle des livraisons aux comptables publics peut l'être au paiement) et art. 326 (le droit à déduction naît
-- quand la taxe devient exigible chez le fournisseur). SAP : code « taxe différée » avec compte d'attente et code cible,
-- transfert au règlement. Même principe ici, par code TVA de la société, « débit » (à la facture) par défaut : sans code
-- « encaissement », aucune écriture ne change.
--
-- À la facture, la TVA va au compte d'attente du code. À chaque règlement, avance imputée, avoir ou annulation, la part exigible
-- est recalculée et seule la différence est transférée vers le compte de TVA : le calcul se rejoue sans jamais compter deux fois.
-- La déclaration lit les transferts à leur date. Restent immédiats : notes de frais, mouvements de trésorerie, avoirs fournisseurs
-- sans facture. La TVA d'un acompte reçu est exigible chez QUOREICH à son imputation sur la facture (limite déclarée, audit 72).

ALTER TABLE public.tax_codes
  ADD COLUMN exigibility text NOT NULL DEFAULT 'debit' CHECK (exigibility IN ('debit', 'receipt')),
  ADD COLUMN deferred_account_id uuid,
  ADD CONSTRAINT tax_codes_deferred_account_fkey FOREIGN KEY (deferred_account_id, tenant_id) REFERENCES public.gl_accounts(id, tenant_id),
  ADD CONSTRAINT tax_codes_deferred_account_required CHECK (exigibility = 'debit' OR (deferred_account_id IS NOT NULL AND rate > 0));
CREATE INDEX tax_codes_deferred_account_idx ON public.tax_codes (deferred_account_id) WHERE deferred_account_id IS NOT NULL;
COMMENT ON COLUMN public.tax_codes.exigibility IS 'debit = exigible à la facture ; receipt = exigible à l''encaissement (V544)';
COMMENT ON COLUMN public.tax_codes.deferred_account_id IS 'Compte d''attente de la TVA non encore exigible ; choix du comptable, aucun compte proposé (V544)';

CREATE FUNCTION public.guard_tax_code_exigibility() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.exigibility = 'debit' THEN NEW.deferred_account_id := NULL; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW.exigibility, NEW.deferred_account_id) IS NOT DISTINCT FROM (OLD.exigibility, OLD.deferred_account_id) THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM public.ar_invoice_lines l JOIN public.ar_invoices i ON i.id = l.invoice_id WHERE l.tax_code_id = NEW.id AND i.journal_entry_id IS NOT NULL)
       OR EXISTS (SELECT 1 FROM public.ap_invoice_lines l JOIN public.ap_invoices i ON i.id = l.invoice_id WHERE l.tax_code_id = NEW.id AND i.journal_entry_id IS NOT NULL) THEN
      RAISE EXCEPTION 'Le code TVA % a déjà servi : son exigibilité et son compte d''attente sont figés, créez un nouveau code', OLD.code
        USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.exigibility = 'receipt' THEN
    IF NEW.deferred_account_id IS NULL THEN
      RAISE EXCEPTION 'Un code TVA exigible à l''encaissement demande un compte d''attente' USING ERRCODE = '23514';
    END IF;
    IF NEW.rate <= 0 THEN
      RAISE EXCEPTION 'Un code TVA à taux nul n''a pas de TVA à différer' USING ERRCODE = '23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.gl_accounts a WHERE a.id = NEW.deferred_account_id AND a.tenant_id = NEW.tenant_id
                      AND a.is_active AND NOT a.is_header AND a.account_type IN ('asset', 'liability')) THEN
      RAISE EXCEPTION 'Le compte d''attente de la TVA doit être un compte de bilan de la société, actif et ouvert aux écritures' USING ERRCODE = '23514';
    END IF;
    IF NEW.deferred_account_id IS NOT DISTINCT FROM NEW.gl_account_id
       OR EXISTS (SELECT 1 FROM public.tenant_posting_accounts p WHERE p.tenant_id = NEW.tenant_id AND p.gl_account_id = NEW.deferred_account_id)
       OR EXISTS (SELECT 1 FROM public.posting_account_set_lines p WHERE p.tenant_id = NEW.tenant_id AND p.gl_account_id = NEW.deferred_account_id)
       OR EXISTS (SELECT 1 FROM public.tax_codes t WHERE t.tenant_id = NEW.tenant_id AND t.gl_account_id = NEW.deferred_account_id) THEN
      RAISE EXCEPTION 'Le compte d''attente de la TVA doit être réservé à cet usage : il sert déjà de compte de TVA ou de compte de comptabilisation'
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.guard_tax_code_exigibility() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_tax_code_exigibility BEFORE INSERT OR UPDATE ON public.tax_codes
  FOR EACH ROW EXECUTE FUNCTION public.guard_tax_code_exigibility();

INSERT INTO public.gl_transfer_sources(source, module_code) VALUES ('ar_vat_exigibility', 'AR'), ('ap_vat_exigibility', 'AP');

CREATE TABLE public.gl_vat_exigibility (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  side text NOT NULL CHECK (side IN ('output', 'input')),
  ar_invoice_id uuid REFERENCES public.ar_invoices(id),
  ap_invoice_id uuid REFERENCES public.ap_invoices(id),
  tax_code_id uuid NOT NULL REFERENCES public.tax_codes(id),
  payment_id uuid REFERENCES public.payments(id),
  movement_date date NOT NULL,
  base numeric(18,2) NOT NULL,
  vat numeric(18,2) NOT NULL CHECK (vat <> 0),
  journal_entry_id uuid NOT NULL REFERENCES public.journal_entries(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((side = 'output' AND ar_invoice_id IS NOT NULL AND ap_invoice_id IS NULL) OR (side = 'input' AND ap_invoice_id IS NOT NULL AND ar_invoice_id IS NULL))
);
COMMENT ON TABLE public.gl_vat_exigibility IS 'TVA devenue exigible par un règlement : un mouvement par facture, code et événement ; écrite par la base seule (V544)';
CREATE INDEX gl_vat_exigibility_ar_idx ON public.gl_vat_exigibility (ar_invoice_id, tax_code_id) WHERE ar_invoice_id IS NOT NULL;
CREATE INDEX gl_vat_exigibility_ap_idx ON public.gl_vat_exigibility (ap_invoice_id, tax_code_id) WHERE ap_invoice_id IS NOT NULL;
CREATE INDEX gl_vat_exigibility_entry_idx ON public.gl_vat_exigibility (journal_entry_id);
CREATE INDEX gl_vat_exigibility_tenant_idx ON public.gl_vat_exigibility (tenant_id, movement_date);
CREATE INDEX gl_vat_exigibility_payment_idx ON public.gl_vat_exigibility (payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX gl_vat_exigibility_code_idx ON public.gl_vat_exigibility (tax_code_id);
ALTER TABLE public.gl_vat_exigibility ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_vat_exigibility FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
REVOKE ALL ON public.gl_vat_exigibility FROM anon, authenticated;
GRANT SELECT ON public.gl_vat_exigibility TO authenticated;
DO $company_module_policies$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['gl_vat_exigibility'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''GL''))) WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
  END LOOP;
END $company_module_policies$;

-- TVA différée d'une facture, par code : montants facturés, part annulée par ses avoirs, comptes d'attente et définitif.
-- Côté fournisseurs l'avoir n'a pas de code TVA : sa part est lue dans son écriture, puis répartie au prorata sans perte de centime.
CREATE FUNCTION qerp_module_internal.vat_deferred_codes(_side text, _invoice uuid)
RETURNS TABLE(tax_code_id uuid, final_account uuid, deferred_account uuid, net numeric, vat numeric, credited numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT t.id, t.gl_account_id, t.deferred_account_id, sum(l.net_amount), sum(l.tax_amount),
         coalesce((SELECT sum(cl.tax_amount) FROM public.ar_credit_note_lines cl JOIN public.ar_credit_notes c ON c.id = cl.credit_note_id
                    WHERE c.invoice_id = _invoice AND cl.tax_code_id = t.id), 0)
    FROM public.ar_invoice_lines l JOIN public.tax_codes t ON t.id = l.tax_code_id
   WHERE _side = 'output' AND l.invoice_id = _invoice AND t.exigibility = 'receipt'
   GROUP BY t.id HAVING sum(l.tax_amount) <> 0
  UNION ALL
  SELECT x.id, x.gl_account_id, x.deferred_account_id, x.net, x.vat,
         round(x.gone * x.cum / x.whole, 2) - round(x.gone * (x.cum - x.vat) / x.whole, 2)
    FROM (SELECT g.*, sum(g.vat) OVER (PARTITION BY g.deferred_account_id ORDER BY g.id) AS cum, sum(g.vat) OVER (PARTITION BY g.deferred_account_id) AS whole,
                 coalesce((SELECT sum(j.credit - j.debit) FROM public.ap_credit_notes c JOIN public.journal_lines j ON j.entry_id = c.journal_entry_id
                            WHERE c.invoice_id = _invoice AND j.account_id = g.deferred_account_id), 0) AS gone
            FROM (SELECT t.id, t.gl_account_id, t.deferred_account_id, sum(l.net_amount) AS net, sum(l.tax_amount) AS vat
                    FROM public.ap_invoice_lines l JOIN public.tax_codes t ON t.id = l.tax_code_id
                   WHERE _side = 'input' AND l.invoice_id = _invoice AND t.exigibility = 'receipt'
                   GROUP BY t.id HAVING sum(l.tax_amount) <> 0) g) x
$$;
REVOKE EXECUTE ON FUNCTION qerp_module_internal.vat_deferred_codes(text, uuid) FROM PUBLIC, anon, authenticated;

-- Amène la TVA exigible d'une facture à sa cible : part réglée × (TVA facturée − TVA des avoirs). Seule la différence est
-- comptabilisée ; un encaissement annulé ou un avoir la ramène en arrière.
CREATE FUNCTION qerp_module_internal.vat_exigibility_sync(_side text, _invoice uuid, _date date, _payment uuid, _actor uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid; _total numeric; _number text; _entry uuid; _credits numeric; _cash numeric; _ratio numeric;
  _r record; _target numeric; _base numeric; _done_vat numeric; _done_base numeric; _delta numeric; _final uuid; _je uuid;
  _source text := CASE _side WHEN 'output' THEN 'ar_vat_exigibility' ELSE 'ap_vat_exigibility' END;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM qerp_module_internal.vat_deferred_codes(_side, _invoice)) THEN RETURN; END IF;
  IF _side = 'output' THEN
    SELECT i.tenant_id, i.total, i.invoice_number, i.journal_entry_id INTO _tenant, _total, _number, _entry FROM public.ar_invoices i WHERE i.id = _invoice FOR UPDATE;
    SELECT coalesce(sum(c.total), 0) INTO _credits FROM public.ar_credit_notes c WHERE c.invoice_id = _invoice;
    -- L'avoir de la facture elle-même réduit la dette, il n'encaisse rien ; celui d'une autre facture la règle.
    SELECT coalesce(sum(p.amount), 0) INTO _cash FROM public.payments p LEFT JOIN public.ar_credit_notes c ON c.id = p.source_credit_note_id
     WHERE p.ar_invoice_id = _invoice AND p.payment_type IN ('ar_receipt', 'ar_advance', 'ar_credit') AND c.invoice_id IS DISTINCT FROM _invoice;
  ELSE
    SELECT i.tenant_id, i.total, i.invoice_number, i.journal_entry_id INTO _tenant, _total, _number, _entry FROM public.ap_invoices i WHERE i.id = _invoice FOR UPDATE;
    SELECT coalesce(sum(c.total), 0) INTO _credits FROM public.ap_credit_notes c WHERE c.invoice_id = _invoice;
    SELECT coalesce(sum(p.amount), 0) INTO _cash FROM public.payments p LEFT JOIN public.ap_credit_notes c ON c.id = p.source_ap_credit_note_id
     WHERE p.ap_invoice_id = _invoice AND p.payment_type IN ('ap_payment', 'ap_advance', 'ap_credit') AND c.invoice_id IS DISTINCT FROM _invoice;
  END IF;
  IF _entry IS NULL THEN RETURN; END IF;
  _ratio := CASE WHEN _total - _credits > 0 THEN least(greatest(_cash / (_total - _credits), 0), 1) ELSE 0 END;

  FOR _r IN SELECT * FROM qerp_module_internal.vat_deferred_codes(_side, _invoice) ORDER BY 1 LOOP
    _target := round((_r.vat - _r.credited) * _ratio, 2);
    _base := round(_r.net * _target / _r.vat, 2);
    SELECT coalesce(sum(m.vat), 0), coalesce(sum(m.base), 0) INTO _done_vat, _done_base FROM public.gl_vat_exigibility m
     WHERE m.tax_code_id = _r.tax_code_id AND CASE _side WHEN 'output' THEN m.ar_invoice_id = _invoice ELSE m.ap_invoice_id = _invoice END;
    _delta := _target - _done_vat;
    CONTINUE WHEN _delta = 0;
    _final := coalesce(_r.final_account, public.require_posting_account(_tenant, CASE _side WHEN 'output' THEN 'VAT_OUTPUT' ELSE 'VAT_INPUT' END));
    -- Vente : attente → TVA collectée. Achat : TVA récupérable ← attente. Sens inverse quand la part exigible recule.
    _je := public.post_two_line_entry_as(_tenant, _date, _source,
      CASE WHEN _delta > 0 THEN 'TVA exigible sur règlement, facture ' ELSE 'TVA redevenue non exigible, facture ' END || _number,
      CASE WHEN (_side = 'output') = (_delta > 0) THEN _r.deferred_account ELSE _final END,
      CASE WHEN (_side = 'output') = (_delta > 0) THEN _final ELSE _r.deferred_account END, abs(_delta), _actor);
    INSERT INTO public.gl_vat_exigibility (tenant_id, side, ar_invoice_id, ap_invoice_id, tax_code_id, payment_id, movement_date, base, vat, journal_entry_id)
    VALUES (_tenant, _side, CASE WHEN _side = 'output' THEN _invoice END, CASE WHEN _side = 'input' THEN _invoice END, _r.tax_code_id, _payment,
            _date, _base - _done_base, _delta, _je);
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION qerp_module_internal.vat_exigibility_sync(text, uuid, date, uuid, uuid) FROM PUBLIC, anon, authenticated;

-- Une seule fonction pour les trois tables : chaque colonne propre à une table n'est lue que dans sa branche (V30).
CREATE FUNCTION public.on_vat_exigibility() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_TABLE_NAME = 'payments' THEN
    IF NEW.ar_invoice_id IS NOT NULL THEN
      PERFORM qerp_module_internal.vat_exigibility_sync('output', NEW.ar_invoice_id, NEW.payment_date, NEW.id, NEW.created_by);
    ELSIF NEW.ap_invoice_id IS NOT NULL THEN
      PERFORM qerp_module_internal.vat_exigibility_sync('input', NEW.ap_invoice_id, NEW.payment_date, NEW.id, NEW.created_by);
    END IF;
  ELSIF TG_TABLE_NAME = 'ar_credit_notes' THEN
    PERFORM qerp_module_internal.vat_exigibility_sync('output', NEW.invoice_id, NEW.credit_date, NULL, NEW.created_by);
  ELSIF TG_TABLE_NAME = 'ap_credit_notes' THEN
    IF NEW.invoice_id IS NOT NULL THEN
      PERFORM qerp_module_internal.vat_exigibility_sync('input', NEW.invoice_id, NEW.credit_date, NULL, NEW.created_by);
    END IF;
  END IF;
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION public.on_vat_exigibility() FROM PUBLIC, anon, authenticated;
-- « trg_vat… » passe après l'écriture du règlement et le recalcul de la facture (ordre alphabétique).
CREATE TRIGGER trg_vat_exigibility AFTER INSERT ON public.payments FOR EACH ROW EXECUTE FUNCTION public.on_vat_exigibility();
CREATE TRIGGER trg_vat_exigibility AFTER UPDATE OF total ON public.ar_credit_notes FOR EACH ROW EXECUTE FUNCTION public.on_vat_exigibility();
CREATE TRIGGER trg_vat_exigibility AFTER INSERT ON public.ap_credit_notes FOR EACH ROW EXECUTE FUNCTION public.on_vat_exigibility();

-- ─── Écritures de facture et d'avoir : la TVA « à l'encaissement » va au compte d'attente ───
CREATE OR REPLACE FUNCTION public.on_ar_invoice_posted()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _entry_id uuid; _entry_number text; _line uuid;
  _ar uuid; _rev uuid; _vat uuid;
  _has_lines boolean;
  _manquants text[] := '{}';
  _g record;
BEGIN
  IF NEW.journal_entry_id IS NOT NULL OR NEW.opening_batch_id IS NOT NULL THEN RETURN NEW; END IF;
  IF NEW.status NOT IN ('sent','open','posted') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = NEW.status THEN RETURN NEW; END IF;

  _has_lines := EXISTS (SELECT 1 FROM public.ar_invoice_lines WHERE invoice_id = NEW.id);
  _ar  := public.posting_account_for(NEW.tenant_id, 'AR_RECEIVABLE', public.customer_account_set(NEW.customer_id));
  _rev := public.posting_account_for(NEW.tenant_id, 'SALES_REVENUE', public.customer_account_set(NEW.customer_id));
  _vat := public.posting_account(NEW.tenant_id, 'VAT_OUTPUT');

  IF _ar IS NULL THEN _manquants := _manquants || 'AR_RECEIVABLE'::text; END IF;
  -- Le rôle Ventes n'est requis que si une ligne (ou l'en-tête) n'a pas son propre compte.
  IF _rev IS NULL AND (NOT _has_lines OR EXISTS (
       SELECT 1 FROM public.ar_invoice_lines WHERE invoice_id = NEW.id AND revenue_account_id IS NULL)) THEN
    _manquants := _manquants || 'SALES_REVENUE'::text;
  END IF;
  -- Même logique pour la TVA : requise si un montant de TVA n'a pas de compte propre.
  IF _vat IS NULL AND (
       (NOT _has_lines AND COALESCE(NEW.tax_amount,0) > 0)
    OR EXISTS (SELECT 1 FROM public.ar_invoice_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id
               WHERE l.invoice_id = NEW.id AND l.tax_amount > 0 AND t.gl_account_id IS NULL)) THEN
    _manquants := _manquants || 'VAT_OUTPUT'::text;
  END IF;
  IF cardinality(_manquants) > 0 THEN
    RAISE EXCEPTION 'Paramétrage comptable incomplet : % ; la facture % ne peut pas être émise',
      public.posting_roles_label(_manquants), NEW.invoice_number
      USING ERRCODE = 'QG001',
            HINT = 'errors:posting.account_missing',
            DETAIL = jsonb_build_object('roles', to_jsonb(_manquants), 'document', NEW.invoice_number)::text;
  END IF;

  _entry_number := 'JE-AR-' || to_char(now(),'YYYYMMDD') || '-' || substr(NEW.id::text,1,8);
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (NEW.tenant_id, _entry_number, NEW.invoice_date, 'Facture ' || NEW.invoice_number || COALESCE(', ' || (SELECT c.name FROM public.customers c WHERE c.id = NEW.customer_id), ''), 'ar_invoice', 'draft', NEW.created_by)
  RETURNING id INTO _entry_id;

  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  VALUES (_entry_id, _ar, NEW.total, 0, 'DR Clients');

  IF _has_lines THEN
    -- Produits : une ligne d'écriture par compte de vente.
    FOR _g IN
      SELECT COALESCE(l.revenue_account_id, _rev) AS account, SUM(l.net_amount) AS amount
      FROM public.ar_invoice_lines l WHERE l.invoice_id = NEW.id
      GROUP BY 1 HAVING SUM(l.net_amount) <> 0 ORDER BY 1
    LOOP
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, _g.account, 0, _g.amount, 'CR Ventes HT')
      RETURNING id INTO _line;
      PERFORM public.impute_ar_revenue_line(_line, NEW);
    END LOOP;
    -- TVA : une ligne d'écriture par compte de TVA.
    FOR _g IN
      SELECT CASE WHEN t.exigibility = 'receipt' THEN t.deferred_account_id ELSE COALESCE(t.gl_account_id, _vat) END AS account, SUM(l.tax_amount) AS amount
      FROM public.ar_invoice_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id
      WHERE l.invoice_id = NEW.id AND l.tax_amount > 0
      GROUP BY 1 ORDER BY 1
    LOOP
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, _g.account, 0, _g.amount, 'CR TVA collectée');
    END LOOP;
  ELSE
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry_id, _rev, 0, NEW.subtotal, 'CR Ventes HT')
    RETURNING id INTO _line;
    PERFORM public.impute_ar_revenue_line(_line, NEW);
    IF COALESCE(NEW.tax_amount,0) > 0 THEN
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry_id, _vat, 0, NEW.tax_amount, 'CR TVA collectée');
    END IF;
  END IF;

  UPDATE public.journal_entries
    SET status = 'posted', posted_by = NEW.created_by, posted_at = now()
    WHERE id = _entry_id;

  NEW.journal_entry_id := _entry_id;
  RETURN NEW;
END; $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.create_ar_credit_note(_invoice_id uuid, _reason text, _credit_date date DEFAULT CURRENT_DATE, _lines jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _inv public.ar_invoices%ROWTYPE;
  _id uuid := gen_random_uuid();
  _date date := COALESCE(_credit_date, CURRENT_DATE);
  _has_lines boolean;
  _line jsonb;
  _il public.ar_invoice_lines%ROWTYPE;
  _qty numeric; _credited numeric; _net numeric; _tax numeric; _rate numeric;
  _n integer := 0;
  _sub numeric; _vat_total numeric; _total numeric;
  _already numeric;
  _number text;
  _ar uuid; _rev uuid; _vat uuid;
  _entry uuid; _jl uuid;
  _g record;
  _alloc numeric;
BEGIN
  IF NOT public.has_permission(auth.uid(), 'ar.credit_note') THEN
    RAISE EXCEPTION 'Droit insuffisant : émettre un avoir client' USING ERRCODE = '42501';
  END IF;
  IF NULLIF(btrim(_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Motif de l''avoir obligatoire' USING ERRCODE = 'QG011';
  END IF;
  SELECT * INTO _inv FROM public.ar_invoices WHERE id = _invoice_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Facture introuvable dans la société active' USING ERRCODE = 'QG011'; END IF;
  IF _inv.status IN ('draft', 'cancelled') THEN
    RAISE EXCEPTION 'Seule une facture émise se corrige par un avoir (un brouillon se modifie ou se supprime)'
      USING ERRCODE = 'QG011';
  END IF;
  IF _date < _inv.invoice_date THEN
    RAISE EXCEPTION 'L''avoir ne peut pas précéder la facture (%)', _inv.invoice_date USING ERRCODE = 'QG011';
  END IF;
  PERFORM public.assert_fiscal_period_open(_tenant, _date, 'AR');

  SELECT COALESCE(SUM(total), 0) INTO _already FROM public.ar_credit_notes WHERE invoice_id = _invoice_id;
  _has_lines := EXISTS (SELECT 1 FROM public.ar_invoice_lines WHERE invoice_id = _invoice_id);

  INSERT INTO public.ar_credit_notes (id, tenant_id, credit_note_number, invoice_id, customer_id, credit_date, reason, created_by)
  VALUES (_id, _tenant, 'AV-PROVISOIRE-' || _id::text, _invoice_id, _inv.customer_id, _date, btrim(_reason), auth.uid());

  IF _has_lines THEN
    -- Sans liste : tout ce qui reste à créditer, ligne par ligne.
    IF _lines IS NULL THEN
      SELECT jsonb_agg(jsonb_build_object('invoice_line_id', l.id, 'quantity', l.quantity - COALESCE(c.q, 0)) ORDER BY l.line_no)
        INTO _lines
        FROM public.ar_invoice_lines l
        LEFT JOIN (SELECT invoice_line_id, SUM(quantity) q FROM public.ar_credit_note_lines GROUP BY 1) c ON c.invoice_line_id = l.id
       WHERE l.invoice_id = _invoice_id AND l.quantity - COALESCE(c.q, 0) > 0;
    END IF;
    IF _lines IS NULL OR jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) = 0 THEN
      RAISE EXCEPTION 'Rien à créditer sur cette facture' USING ERRCODE = 'QG011';
    END IF;
    FOR _line IN SELECT value FROM jsonb_array_elements(_lines) WITH ORDINALITY AS t(value, k) ORDER BY k LOOP
      SELECT * INTO _il FROM public.ar_invoice_lines
       WHERE id = NULLIF(_line->>'invoice_line_id', '')::uuid AND invoice_id = _invoice_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'La ligne ne fait pas partie de cette facture' USING ERRCODE = 'QG011'; END IF;
      _qty := NULLIF(_line->>'quantity', '')::numeric;
      IF _qty IS NULL OR _qty <= 0 THEN
        RAISE EXCEPTION 'La quantité créditée doit être positive (%)', _il.description USING ERRCODE = 'QG011';
      END IF;
      SELECT COALESCE(SUM(quantity), 0) INTO _credited FROM public.ar_credit_note_lines WHERE invoice_line_id = _il.id;
      IF _credited + _qty > _il.quantity THEN
        RAISE EXCEPTION 'Quantité supérieure au facturé non encore crédité pour « % » (reste %)', _il.description,
          _il.quantity - _credited USING ERRCODE = 'QG011';
      END IF;
      SELECT rate INTO _rate FROM public.tax_codes WHERE id = _il.tax_code_id;
      -- Totalité de la ligne : montants de la facture à l'identique ; sinon même formule (V21).
      IF _credited = 0 AND _qty = _il.quantity THEN
        _net := _il.net_amount; _tax := _il.tax_amount;
      ELSE
        _net := ROUND(_qty * _il.unit_price * (1 - _il.discount_pct / 100), 2);
        _tax := ROUND(_net * COALESCE(_rate, 0) / 100, 2);
      END IF;
      _n := _n + 1;
      INSERT INTO public.ar_credit_note_lines (tenant_id, credit_note_id, line_no, invoice_line_id, description, quantity,
                                              unit_price, discount_pct, tax_code_id, revenue_account_id, net_amount, tax_amount)
      VALUES (_tenant, _id, _n, _il.id, _il.description, _qty, _il.unit_price, _il.discount_pct, _il.tax_code_id,
              _il.revenue_account_id, _net, _tax);
    END LOOP;
  ELSE
    -- Facture d'en-tête : avoir total uniquement.
    IF _lines IS NOT NULL THEN
      RAISE EXCEPTION 'Facture sans lignes : seul un avoir total est possible' USING ERRCODE = 'QG011';
    END IF;
    IF _already > 0 THEN
      RAISE EXCEPTION 'Cette facture a déjà été créditée' USING ERRCODE = 'QG011';
    END IF;
    INSERT INTO public.ar_credit_note_lines (tenant_id, credit_note_id, line_no, description, quantity, unit_price,
                                            net_amount, tax_amount)
    VALUES (_tenant, _id, 1, 'Annulation de la facture ' || _inv.invoice_number, 1, _inv.subtotal, _inv.subtotal, _inv.tax_amount);
  END IF;

  SELECT COALESCE(SUM(net_amount), 0), COALESCE(SUM(tax_amount), 0) INTO _sub, _vat_total
    FROM public.ar_credit_note_lines WHERE credit_note_id = _id;
  _total := _sub + _vat_total;
  IF _total <= 0 THEN RAISE EXCEPTION 'Avoir de montant nul' USING ERRCODE = 'QG011'; END IF;
  IF _already + _total > _inv.total THEN
    RAISE EXCEPTION 'Le total des avoirs (%) dépasserait la facture (%)', _already + _total, _inv.total USING ERRCODE = 'QG011';
  END IF;

  -- Numéro légal (série « credit_note », créée par défaut si la société n'en a pas).
  INSERT INTO public.ar_numbering_series (tenant_id, doc_type, prefix, format, next_number, reset_frequency)
  SELECT _tenant, 'credit_note', 'AV-', 'AV-YYYY-####', 1, 'yearly'
   WHERE NOT EXISTS (SELECT 1 FROM public.ar_numbering_series WHERE tenant_id = _tenant AND doc_type = 'credit_note');
  _number := public.next_document_number(_tenant, 'credit_note', _date);

  -- Écriture miroir de la facture.
  _ar := public.posting_account_for(_tenant, 'AR_RECEIVABLE', public.customer_account_set(_inv.customer_id));
  _rev := public.posting_account_for(_tenant, 'SALES_REVENUE', public.customer_account_set(_inv.customer_id));
  _vat := public.posting_account(_tenant, 'VAT_OUTPUT');
  IF _ar IS NULL
     OR (_rev IS NULL AND EXISTS (SELECT 1 FROM public.ar_credit_note_lines WHERE credit_note_id = _id AND revenue_account_id IS NULL))
     OR (_vat IS NULL AND EXISTS (SELECT 1 FROM public.ar_credit_note_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id
                                  WHERE l.credit_note_id = _id AND l.tax_amount > 0 AND t.gl_account_id IS NULL)) THEN
    RAISE EXCEPTION 'Paramétrage comptable incomplet : l''avoir ne peut pas être comptabilisé' USING ERRCODE = 'QG001',
      HINT = 'Associer un compte aux rôles Clients, Ventes et TVA collectée dans le paramétrage comptable.';
  END IF;
  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_tenant, 'JE-AV-' || to_char(now(), 'YYYYMMDD') || '-' || substr(_id::text, 1, 8), _date,
          'Avoir ' || _number || ' sur facture ' || _inv.invoice_number || ' — ' || btrim(_reason),
          'ar_credit_note', 'draft', auth.uid())
  RETURNING id INTO _entry;
  FOR _g IN
    SELECT COALESCE(revenue_account_id, _rev) AS account, SUM(net_amount) AS amount
      FROM public.ar_credit_note_lines WHERE credit_note_id = _id
     GROUP BY 1 HAVING SUM(net_amount) <> 0 ORDER BY 1
  LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry, _g.account, _g.amount, 0, 'DR Ventes (avoir)') RETURNING id INTO _jl;
    PERFORM public.impute_ar_revenue_line(_jl, _inv);
  END LOOP;
  FOR _g IN
    SELECT CASE WHEN t.exigibility = 'receipt' THEN t.deferred_account_id ELSE COALESCE(t.gl_account_id, _vat) END AS account, SUM(l.tax_amount) AS amount
      FROM public.ar_credit_note_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id
     WHERE l.credit_note_id = _id AND l.tax_amount > 0
     GROUP BY 1 ORDER BY 1
  LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry, _g.account, _g.amount, 0, 'DR TVA collectée (avoir)');
  END LOOP;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  VALUES (_entry, _ar, 0, _total, 'CR Clients (avoir)');
  UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _entry;

  -- Imputation sur le reste dû de la facture. L'avoir est complété AVANT la ligne de règlement :
  -- le lettrage automatique (V49) le lit quand la facture devient soldée.
  _alloc := LEAST(_total, GREATEST(_inv.total - _inv.amount_paid, 0));
  UPDATE public.ar_credit_notes
     SET credit_note_number = _number, subtotal = _sub, tax_amount = _vat_total, total = _total,
         amount_allocated = _alloc, journal_entry_id = _entry
   WHERE id = _id;
  IF _alloc > 0 THEN
    INSERT INTO public.payments (tenant_id, payment_type, ar_invoice_id, amount, payment_date, payment_method,
                                 reference, journal_entry_id, created_by, source_credit_note_id)
    VALUES (_tenant, 'ar_credit', _invoice_id, _alloc, _date, 'credit_note', _number, _entry, auth.uid(), _id);
  END IF;
  RETURN _id;
END; $function$;

CREATE OR REPLACE FUNCTION public.ap_invoice_journal_entry(_inv ap_invoices)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _entry_id uuid;
  _payable uuid := public.posting_account_for(_inv.tenant_id, 'AP_PAYABLE', public.supplier_account_set(_inv.supplier_id));
  _purchases uuid := public.posting_account_for(_inv.tenant_id, 'PURCHASES', public.supplier_account_set(_inv.supplier_id));
  _vat uuid := public.posting_account(_inv.tenant_id, 'VAT_INPUT');
  _grni uuid := public.posting_account_for(_inv.tenant_id, 'GRNI', public.supplier_account_set(_inv.supplier_id));
  _grni_on boolean := COALESCE((public.procurement_setting(_inv.tenant_id)).grni_on_receipt, false);
  _has_lines boolean := EXISTS (SELECT 1 FROM public.ap_invoice_lines WHERE invoice_id = _inv.id);
  _tax numeric := COALESCE(_inv.tax_amount, 0);
  _net numeric := COALESCE(_inv.subtotal, 0);
  _total numeric := round(COALESCE(_inv.subtotal, 0) + COALESCE(_inv.tax_amount, 0), 2);
  _manquants text[] := '{}';
  _l record; _clear numeric; _left numeric; _acc uuid[] := '{}'; _amt numeric[] := '{}'; _lbl text[] := '{}';
  _sec text[] := '{}'; _g record; _jl uuid; _hdr text := public.analytic_key(public.document_analytic_values('AP', _inv.id));
BEGIN
  IF _payable IS NULL THEN _manquants := _manquants || 'AP_PAYABLE'::text; END IF;
  IF _purchases IS NULL AND (NOT _has_lines OR EXISTS (SELECT 1 FROM public.ap_invoice_lines WHERE invoice_id = _inv.id AND expense_account_id IS NULL)) THEN
    _manquants := _manquants || 'PURCHASES'::text;
  END IF;
  IF _tax <> 0 AND _vat IS NULL AND (NOT _has_lines OR EXISTS (
       SELECT 1 FROM public.ap_invoice_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id
        WHERE l.invoice_id = _inv.id AND l.tax_amount <> 0 AND t.gl_account_id IS NULL)) THEN
    _manquants := _manquants || 'VAT_INPUT'::text;
  END IF;
  IF _grni_on AND _grni IS NULL AND _inv.po_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM public.grni_ledger g JOIN public.po_lines pl ON pl.id = g.po_line_id WHERE pl.po_id = _inv.po_id) THEN
    _manquants := _manquants || 'GRNI'::text;
  END IF;
  IF cardinality(_manquants) > 0 THEN
    RAISE EXCEPTION 'Paramétrage comptable incomplet : % ; la facture fournisseur % ne peut pas être comptabilisée',
      public.posting_roles_label(_manquants), _inv.invoice_number
      USING ERRCODE = 'QG001', HINT = 'Associer un compte actif à chaque rôle dans le paramétrage comptable.';
  END IF;
  PERFORM set_config('qerp.ap_posting', 'on', true);

  IF _has_lines THEN
    FOR _l IN SELECT l.*, pl.unit_cost FROM public.ap_invoice_lines l LEFT JOIN public.po_lines pl ON pl.id = l.po_line_id
               WHERE l.invoice_id = _inv.id ORDER BY l.line_no LOOP
      _clear := 0;
      IF _grni_on AND _l.po_line_id IS NOT NULL THEN
        _clear := greatest(0, least(round(_l.quantity * COALESCE(_l.unit_cost, 0), 2), public.grni_open(_l.po_line_id)));
        IF _clear > 0 THEN
          INSERT INTO public.grni_ledger (tenant_id, po_line_id, source, source_id, amount) VALUES (_inv.tenant_id, _l.po_line_id, 'invoice', _inv.id, -_clear);
          UPDATE public.ap_invoice_lines SET grni_cleared = _clear WHERE id = _l.id;
          _acc := _acc || _grni; _amt := _amt || _clear; _lbl := _lbl || 'DR Factures non parvenues'::text; _sec := _sec || ''::text;
        END IF;
      END IF;
      IF _l.net_amount - _clear <> 0 THEN
        _acc := _acc || COALESCE(_l.expense_account_id, _purchases); _amt := _amt || (_l.net_amount - _clear);
        _lbl := _lbl || CASE WHEN _clear > 0 THEN 'Écart de prix / quantité' ELSE 'DR Achats HT' END;
        _sec := _sec || public.analytic_key(public.line_effective_analytics('AP', _l.id));
      END IF;
    END LOOP;
    FOR _l IN SELECT CASE WHEN t.exigibility = 'receipt' THEN t.deferred_account_id ELSE COALESCE(t.gl_account_id, _vat) END AS acc, sum(l.tax_amount) AS tax FROM public.ap_invoice_lines l
                LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id WHERE l.invoice_id = _inv.id AND l.tax_amount <> 0 GROUP BY 1 LOOP
      _acc := _acc || _l.acc; _amt := _amt || _l.tax; _lbl := _lbl || 'DR TVA déductible'::text; _sec := _sec || ''::text;
    END LOOP;
  ELSE
    _clear := 0;
    IF _grni_on AND _inv.po_id IS NOT NULL THEN
      _left := _net;
      FOR _l IN SELECT pl.id, public.grni_open(pl.id) AS open FROM public.po_lines pl WHERE pl.po_id = _inv.po_id ORDER BY pl.id LOOP
        EXIT WHEN _left <= 0;
        IF _l.open > 0 THEN
          INSERT INTO public.grni_ledger (tenant_id, po_line_id, source, source_id, amount) VALUES (_inv.tenant_id, _l.id, 'invoice', _inv.id, -least(_l.open, _left));
          _clear := _clear + least(_l.open, _left); _left := _left - least(_l.open, _left);
        END IF;
      END LOOP;
    END IF;
    IF _clear > 0 THEN _acc := _acc || _grni; _amt := _amt || _clear; _lbl := _lbl || 'DR Factures non parvenues'::text; _sec := _sec || ''::text; END IF;
    IF _net - _clear <> 0 THEN _acc := _acc || _purchases; _amt := _amt || (_net - _clear); _lbl := _lbl || 'DR Achats HT'::text; _sec := _sec || _hdr; END IF;
    IF _tax <> 0 THEN _acc := _acc || _vat; _amt := _amt || _tax; _lbl := _lbl || 'DR TVA déductible'::text; _sec := _sec || ''::text; END IF;
  END IF;

  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES (_inv.tenant_id, 'JE-AP-' || to_char(now(), 'YYYYMMDD') || '-' || substr(_inv.id::text, 1, 8),
          COALESCE(_inv.posting_date, _inv.invoice_date), 'Facture fournisseur ' || _inv.invoice_number, 'ap_invoice', 'draft', _inv.created_by)
  RETURNING id INTO _entry_id;
  -- Une ligne d'écriture par compte × ensemble de sections (V78), imputée avant la comptabilisation.
  FOR _g IN SELECT x.a, x.s, sum(x.m) AS m, min(x.l) AS l FROM unnest(_acc, _amt, _lbl, _sec) AS x(a, m, l, s)
             GROUP BY x.a, x.s HAVING sum(x.m) <> 0 ORDER BY min(x.l), x.s LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
    VALUES (_entry_id, _g.a, greatest(_g.m, 0), greatest(-_g.m, 0), _g.l) RETURNING id INTO _jl;
    IF _g.s <> '' THEN PERFORM public.impute_line_analytics(_jl, string_to_array(_g.s, ',')::uuid[]); END IF;
  END LOOP;
  INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
  VALUES (_entry_id, _payable, 0, _total, 'CR Fournisseurs');
  UPDATE public.grni_ledger SET journal_entry_id = _entry_id WHERE source = 'invoice' AND source_id = _inv.id AND journal_entry_id IS NULL;
  UPDATE public.journal_entries SET status = 'posted', posted_by = _inv.created_by, posted_at = now() WHERE id = _entry_id;
  PERFORM set_config('qerp.ap_posting', 'off', true);
  RETURN _entry_id;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.ap_credit_note_split(_invoice uuid, _subtotal numeric, _tax numeric)
 RETURNS TABLE(kind text, account_id uuid, sections text, amount numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _inv public.ap_invoices%ROWTYPE;
  _purchases uuid; _vat uuid; _missing text[];
BEGIN
  SELECT * INTO STRICT _inv FROM public.ap_invoices WHERE id = _invoice;
  _purchases := public.posting_account_for(_inv.tenant_id, 'PURCHASES', public.supplier_account_set(_inv.supplier_id));
  _vat := public.posting_account(_inv.tenant_id, 'VAT_INPUT');
  RETURN QUERY
  WITH w AS (
    SELECT 'net'::text AS k, COALESCE(l.expense_account_id, _purchases) AS acc,
           public.analytic_key(public.line_effective_analytics('AP', l.id)) AS sec,
           l.net_amount - least(COALESCE(l.grni_cleared, 0), l.net_amount) AS w
      FROM public.ap_invoice_lines l WHERE l.invoice_id = _invoice
    UNION ALL
    SELECT 'net', _purchases, public.analytic_key(public.line_effective_analytics('AP', l.id)), least(l.grni_cleared, l.net_amount)
      FROM public.ap_invoice_lines l WHERE l.invoice_id = _invoice AND l.grni_cleared > 0
    UNION ALL
    SELECT 'tax', CASE WHEN t.exigibility = 'receipt' THEN t.deferred_account_id ELSE COALESCE(t.gl_account_id, _vat) END, '', l.tax_amount
      FROM public.ap_invoice_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id WHERE l.invoice_id = _invoice
    UNION ALL
    SELECT v.k, v.acc, v.sec, 1 FROM (VALUES ('net', _purchases, public.analytic_key(public.document_analytic_values('AP', _invoice))),
                                             ('tax', _vat, '')) AS v(k, acc, sec)
     WHERE NOT EXISTS (SELECT 1 FROM public.ap_invoice_lines WHERE invoice_id = _invoice)
  ), g AS (
    SELECT w.k, w.acc, COALESCE(w.sec, '') AS sec, sum(w.w) AS w, CASE w.k WHEN 'net' THEN _subtotal ELSE _tax END AS base
      FROM w WHERE w.w > 0 GROUP BY 1, 2, 3
  ), a AS (
    SELECT g.*, round(g.base * g.w / sum(g.w) OVER (PARTITION BY g.k), 2) AS amt,
           row_number() OVER (PARTITION BY g.k ORDER BY g.w DESC, g.acc, g.sec) AS rn
      FROM g WHERE g.base > 0
  )
  SELECT a.k, a.acc, a.sec, a.amt + CASE WHEN a.rn = 1 THEN a.base - sum(a.amt) OVER (PARTITION BY a.k) ELSE 0 END
    FROM a ORDER BY a.k, a.w DESC, a.acc, a.sec;
END $function$;

CREATE OR REPLACE FUNCTION qerp_module_internal.journal_entry_document(_entry uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _ref record; _found boolean;
BEGIN
  FOR _ref IN SELECT * FROM (VALUES
      ('ar_invoices', 'journal_entry_id', 'une facture client (Comptes clients : émettre un avoir)'),
      ('ar_credit_notes', 'journal_entry_id', 'un avoir client (Comptes clients)'),
      ('ar_customer_advances', 'journal_entry_id', 'un acompte client (Comptes clients)'),
      ('ar_customer_refunds', 'journal_entry_id', 'un remboursement client (Comptes clients)'),
      ('ap_invoices', 'journal_entry_id', 'une facture fournisseur (Comptes fournisseurs : établir un avoir)'),
      ('ap_credit_notes', 'journal_entry_id', 'un avoir fournisseur (Comptes fournisseurs)'),
      ('ap_supplier_advances', 'journal_entry_id', 'une avance fournisseur (Comptes fournisseurs)'),
      ('ap_supplier_refunds', 'journal_entry_id', 'un remboursement fournisseur (Comptes fournisseurs)'),
      ('payments', 'journal_entry_id', 'un règlement (annuler le règlement dans son module)'),
      ('gl_vat_exigibility', 'journal_entry_id', 'une TVA devenue exigible par un règlement (annuler le règlement dans son module)'),
      ('stock_movements', 'journal_entry_id', 'un mouvement de stock (Stocks)'),
      ('grni_ledger', 'journal_entry_id', 'une réception non facturée (Approvisionnement)'),
      ('import_file_transfers', 'journal_entry_id', 'un transfert de dossier d''import (Approvisionnement)'),
      ('import_files', 'allocation_entry_id', 'une répartition de frais d''approche (Approvisionnement : dossier d''import)'),
      ('payroll_runs', 'journal_entry_id', 'un cycle de paie (Ressources humaines : contrepasser le cycle)'),
      ('payroll_runs', 'reversal_entry_id', 'la contre-passation d''un cycle de paie (Ressources humaines : créer un nouveau cycle ou une régularisation)'),
      ('payroll_payment_lines', 'journal_entry_id', 'un paiement de paie (Ressources humaines : annuler le paiement)'),
      ('payroll_payment_lines', 'cancel_entry_id', 'l''annulation d''un paiement de paie (Ressources humaines : payer de nouveau le salaire)'),
      ('payroll_declaration_payments', 'journal_entry_id', 'le règlement d''une déclaration de paie (Ressources humaines : annuler le règlement)'),
      ('payroll_declaration_payments', 'cancel_entry_id', 'l''annulation du règlement d''une déclaration de paie (Ressources humaines)'),
      ('payroll_salary_advances', 'journal_entry_id', 'une avance sur salaire (Ressources humaines)'),
      ('payroll_salary_advances', 'reversal_entry_id', 'l''annulation d''une avance sur salaire (Ressources humaines)'),
      ('depreciation_runs', 'journal_entry_id', 'un calcul d''amortissements (Immobilisations)'),
      ('depreciation_entries', 'journal_entry_id', 'un amortissement (Immobilisations)'),
      ('asset_disposals', 'journal_entry_id', 'une cession d''immobilisation (Immobilisations)'),
      ('assets', 'source_reclass_entry_id', 'le reclassement d''une acquisition d''immobilisation (Immobilisations : annuler l''acquisition)'),
      ('asset_disposal_cancellations', 'journal_entry_id', 'une cession d''immobilisation annulée (Immobilisations)'),
      ('asset_disposal_cancellations', 'reversal_entry_id', 'l''annulation d''une cession d''immobilisation (Immobilisations)'),
      ('expense_reports', 'journal_entry_id', 'une note de frais (Notes de frais : annuler la comptabilisation)'),
      ('expense_reports', 'payment_journal_entry_id', 'le remboursement d''une note de frais (Notes de frais : annuler le remboursement)'),
      ('expense_advances', 'journal_entry_id', 'une avance de frais (Notes de frais : annuler l''avance)'),
      ('expense_advances', 'cancel_entry_id', 'l''annulation d''une avance de frais (Notes de frais)'),
      ('expense_advance_movements', 'reversal_entry_id', 'l''annulation d''une imputation d''avance de frais (Notes de frais)'),
      ('expense_cancellations', 'reversal_entry_id', 'l''annulation d''une pièce de notes de frais (Notes de frais)'),
      ('expense_advance_movements', 'journal_entry_id', 'une imputation ou une restitution d''avance de frais (Notes de frais : annuler le remboursement de la note)'),
      ('project_costs', 'journal_entry_id', 'un coût de projet (Projets)')
    ) AS v(tbl, col, label)
  LOOP
    -- Une table absente (module non installé sur cette base) est ignorée, jamais une erreur.
    CONTINUE WHEN to_regclass('public.' || _ref.tbl) IS NULL;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I = $1)', _ref.tbl, _ref.col) INTO _found USING _entry;
    IF _found THEN RETURN _ref.label; END IF;
  END LOOP;
  RETURN NULL;
END $function$;

-- ─── Déclaration : la TVA différée compte à la date de son transfert, pas à celle de la facture ───
CREATE OR REPLACE FUNCTION public.vat_return_documents(_tenant uuid, _from date, _to date)
 RETURNS TABLE(side text, origin text, tax_code_id uuid, base numeric, vat numeric, entry_status text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  -- Factures clients : lignes, sinon en-tête.
  SELECT 'output', 'ar_invoice', l.tax_code_id, l.net_amount, l.tax_amount, e.status
    FROM public.ar_invoices i JOIN public.journal_entries e ON e.id = i.journal_entry_id
    JOIN public.ar_invoice_lines l ON l.invoice_id = i.id
   WHERE i.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.tax_codes x WHERE x.id = l.tax_code_id AND x.exigibility = 'receipt')
  UNION ALL
  SELECT 'output', 'ar_invoice', NULL, i.subtotal, i.tax_amount, e.status
    FROM public.ar_invoices i JOIN public.journal_entries e ON e.id = i.journal_entry_id
   WHERE i.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.ar_invoice_lines l WHERE l.invoice_id = i.id)
  -- Avoirs clients : en négatif.
  UNION ALL
  SELECT 'output', 'ar_credit_note', l.tax_code_id, -l.net_amount, -l.tax_amount, e.status
    FROM public.ar_credit_notes c JOIN public.journal_entries e ON e.id = c.journal_entry_id
    JOIN public.ar_credit_note_lines l ON l.credit_note_id = c.id
   WHERE c.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.tax_codes x WHERE x.id = l.tax_code_id AND x.exigibility = 'receipt')
  UNION ALL
  SELECT 'output', 'ar_credit_note', NULL, -c.subtotal, -c.tax_amount, e.status
    FROM public.ar_credit_notes c JOIN public.journal_entries e ON e.id = c.journal_entry_id
   WHERE c.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.ar_credit_note_lines l WHERE l.credit_note_id = c.id)
  -- Factures fournisseurs : lignes, sinon en-tête.
  UNION ALL
  SELECT 'input', 'ap_invoice', l.tax_code_id, l.net_amount, l.tax_amount, e.status
    FROM public.ap_invoices i JOIN public.journal_entries e ON e.id = i.journal_entry_id
    JOIN public.ap_invoice_lines l ON l.invoice_id = i.id
   WHERE i.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.tax_codes x WHERE x.id = l.tax_code_id AND x.exigibility = 'receipt')
  UNION ALL
  SELECT 'input', 'ap_invoice', NULL, i.subtotal, i.tax_amount, e.status
    FROM public.ap_invoices i JOIN public.journal_entries e ON e.id = i.journal_entry_id
   WHERE i.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.ap_invoice_lines l WHERE l.invoice_id = i.id)
  -- Avoirs fournisseurs (en-tête seulement) : en négatif.
  UNION ALL
  SELECT 'input', 'ap_credit_note', l.tax_code_id, -l.net_amount, -l.tax_amount, e.status
    FROM public.ap_credit_notes c JOIN public.journal_entries e ON e.id = c.journal_entry_id
    JOIN public.ap_credit_note_lines l ON l.credit_note_id = c.id
   WHERE c.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
  UNION ALL
  -- V544 : sans la part passée par un compte d'attente (TVA à l'encaissement, déclarée au règlement).
  SELECT 'input', 'ap_credit_note', NULL, -(c.subtotal - CASE WHEN c.tax_amount = 0 THEN 0 ELSE round(c.subtotal * w.v / c.tax_amount, 2) END), -(c.tax_amount - w.v), e.status
    FROM public.ap_credit_notes c JOIN public.journal_entries e ON e.id = c.journal_entry_id
    CROSS JOIN LATERAL (SELECT coalesce(sum(j.credit - j.debit), 0) AS v FROM public.journal_lines j
                         WHERE j.entry_id = c.journal_entry_id AND j.account_id IN (SELECT t.deferred_account_id FROM public.tax_codes t
                                 WHERE t.tenant_id = _tenant AND t.exigibility = 'receipt')) w
   WHERE c.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND NOT EXISTS (SELECT 1 FROM public.ap_credit_note_lines l WHERE l.credit_note_id = c.id)
     AND (c.tax_amount = 0 OR w.v <> c.tax_amount)
  -- V544 : TVA devenue exigible par un encaissement ou un paiement.
  UNION ALL
  SELECT m.side, CASE m.side WHEN 'output' THEN 'ar_vat_exigibility' ELSE 'ap_vat_exigibility' END, m.tax_code_id, m.base, m.vat, e.status
    FROM public.gl_vat_exigibility m JOIN public.journal_entries e ON e.id = m.journal_entry_id
   WHERE m.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
  -- Notes de frais : TVA déductible des lignes.
  UNION ALL
  SELECT 'input', 'expense_report', l.tax_code_id, l.net_amount, l.tax_amount, e.status
    FROM public.expense_reports r JOIN public.journal_entries e ON e.id = r.journal_entry_id
    JOIN public.expense_lines l ON l.report_id = r.id
   WHERE r.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
     AND coalesce(l.tax_amount, 0) <> 0
  -- Mouvements de trésorerie (V518) : frais bancaires, produits encaissés ; une annulation porte les montants opposés.
  UNION ALL
  SELECT l.vat_side, 'treasury', l.tax_code_id, CASE l.vat_side WHEN 'input' THEN -l.net_amount ELSE l.net_amount END,
         CASE l.vat_side WHEN 'input' THEN -l.tax_amount ELSE l.tax_amount END, e.status
    FROM public.bank_transaction_lines l JOIN public.bank_transactions t ON t.id = l.transaction_id JOIN public.journal_entries e ON e.id = t.journal_entry_id
   WHERE l.tenant_id = _tenant AND l.tax_code_id IS NOT NULL AND e.entry_date BETWEEN _from AND _to AND e.status NOT IN ('draft', 'cancelled')
$function$;

CREATE OR REPLACE FUNCTION public.vat_ledger_movements(_tenant uuid, _from date, _to date)
 RETURNS TABLE(entry_id uuid, piece_number text, entry_date date, source text, description text, account_id uuid, side text, debit numeric, credit numeric, explained boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT e.id, e.piece_number, e.entry_date, e.source, e.description, l.account_id, s.side,
         sum(l.debit), sum(l.credit),
         e.source IN ('ar_invoice', 'ar_credit_note', 'ap_invoice', 'ap_credit_note', 'expense_report', 'ar_vat_exigibility', 'ap_vat_exigibility')
           OR EXISTS (SELECT 1 FROM public.gl_transfer_links k WHERE k.consolidated_entry_id = e.id)
           OR EXISTS (SELECT 1 FROM public.bank_transactions t JOIN public.bank_transaction_lines b ON b.transaction_id = t.id WHERE t.journal_entry_id = e.id AND b.tax_code_id IS NOT NULL)
    FROM public.journal_lines l
    JOIN public.journal_entries e ON e.id = l.entry_id
    JOIN public.vat_account_sides(_tenant) s ON s.account_id = l.account_id
   WHERE e.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status IN ('posted', 'reversed')
     AND e.source NOT IN ('vat_settlement', 'year_end_result')
     AND NOT EXISTS (SELECT 1 FROM public.gl_vat_returns v WHERE v.tenant_id = _tenant AND v.settlement_reversal_entry_id = e.id)
     -- Contre-passation d'une liquidation faite hors annulation (reverse_journal_entry direct) : hors déclaration aussi.
     AND NOT (e.source = 'reversal' AND EXISTS (
           SELECT 1 FROM public.gl_vat_returns v JOIN public.journal_entries s ON s.id = v.settlement_entry_id
            WHERE v.tenant_id = _tenant AND e.entry_number LIKE 'REV-' || s.entry_number || '-%'))
   GROUP BY e.id, e.piece_number, e.entry_date, e.source, e.description, l.account_id, s.side
$function$;

CREATE OR REPLACE FUNCTION public.vat_return_compute(_tenant uuid, _from date, _to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _lines jsonb; _accounts jsonb; _unexplained jsonb;
  _out numeric; _in numeric; _prev numeric; _net numeric; _pending integer; _tol numeric;
  _gl_out numeric; _gl_in numeric; _gl_net numeric; _explained numeric; _mixed integer;
  _gap numeric;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('side', d.side, 'origin', d.origin, 'tax_code_id', d.tax_code_id,
           'tax_code', t.code, 'tax_name', t.name, 'rate', t.rate, 'documents', d.n, 'base', d.base, 'vat', d.vat)
           ORDER BY d.side DESC, d.origin, t.code NULLS LAST), '[]'::jsonb)
    INTO _lines
    FROM (SELECT side, origin, tax_code_id, count(*) AS n, round(sum(base), 2) AS base, round(sum(vat), 2) AS vat
            FROM public.vat_return_documents(_tenant, _from, _to) GROUP BY side, origin, tax_code_id) d
    LEFT JOIN public.tax_codes t ON t.id = d.tax_code_id;

  SELECT round(coalesce(sum(vat) FILTER (WHERE side = 'output'), 0), 2), round(coalesce(sum(vat) FILTER (WHERE side = 'input'), 0), 2),
         (SELECT count(*) FROM public.journal_entries e WHERE e.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status = 'pending'
             AND e.source IN ('ar_invoice', 'ar_credit_note', 'ap_invoice', 'ap_credit_note', 'expense_report', 'ar_vat_exigibility', 'ap_vat_exigibility')) + (SELECT count(*) FROM public.journal_entries e JOIN public.bank_transactions t ON t.journal_entry_id = e.id
             WHERE e.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status = 'pending'
               AND EXISTS (SELECT 1 FROM public.bank_transaction_lines b WHERE b.transaction_id = t.id AND b.tax_code_id IS NOT NULL))
    INTO _out, _in, _pending FROM public.vat_return_documents(_tenant, _from, _to);

  SELECT coalesce(jsonb_agg(jsonb_build_object('account_id', a.id, 'code', a.code, 'name', a.name, 'side', s.side,
           'debit', coalesce(m.d, 0), 'credit', coalesce(m.c, 0), 'explained', coalesce(m.x, 0)) ORDER BY a.code), '[]'::jsonb),
         round(coalesce(sum(m.c - m.d) FILTER (WHERE s.side = 'output'), 0), 2),
         round(coalesce(sum(m.d - m.c) FILTER (WHERE s.side = 'input'), 0), 2),
         round(coalesce(sum(m.c - m.d), 0), 2),
         round(coalesce(sum(m.x), 0), 2),
         count(*) FILTER (WHERE s.side = 'mixed')
    INTO _accounts, _gl_out, _gl_in, _gl_net, _explained, _mixed
    FROM public.vat_account_sides(_tenant) s
    JOIN public.gl_accounts a ON a.id = s.account_id
    LEFT JOIN (SELECT account_id, round(sum(debit), 2) AS d, round(sum(credit), 2) AS c,
                      round(coalesce(sum(credit - debit) FILTER (WHERE explained), 0), 2) AS x
                 FROM public.vat_ledger_movements(_tenant, _from, _to) GROUP BY account_id) m ON m.account_id = s.account_id;

  -- Écritures sur un compte de TVA qui ne viennent d'aucune pièce déclarée : à justifier (saisie manuelle, extourne…).
  SELECT coalesce(jsonb_agg(x ORDER BY x->>'entry_date', x->>'piece_number'), '[]'::jsonb) INTO _unexplained
    FROM (SELECT jsonb_build_object('entry_id', m.entry_id, 'piece_number', m.piece_number, 'entry_date', m.entry_date,
                   'source', m.source, 'description', m.description, 'account_code', a.code,
                   'amount', round(m.credit - m.debit, 2)) AS x
            FROM public.vat_ledger_movements(_tenant, _from, _to) m JOIN public.gl_accounts a ON a.id = m.account_id
           WHERE NOT m.explained
           LIMIT 500) q;

  SELECT v.credit_to_carry INTO _prev FROM public.gl_vat_returns v
   WHERE v.tenant_id = _tenant AND v.status = 'frozen' AND v.period_to < _from
   ORDER BY v.period_to DESC LIMIT 1;
  _prev := coalesce(_prev, 0);
  SELECT subledger_tolerance INTO _tol FROM public.gl_control_settings WHERE tenant_id = _tenant;
  _tol := coalesce(_tol, 0);

  _net := _out - _in - _prev;
  _gap := round((_out - _in) - _gl_net, 2);

  RETURN jsonb_build_object(
    'period_from', _from, 'period_to', _to, 'lines', _lines,
    'output_vat', _out, 'input_vat', _in, 'previous_credit', _prev,
    'vat_due', greatest(_net, 0), 'credit_to_carry', greatest(-_net, 0),
    'gl', jsonb_build_object('output', _gl_out, 'input', _gl_in, 'net', _gl_net, 'explained_net', _explained,
                             'accounts', _accounts, 'mixed_accounts', _mixed),
    'gap', _gap,
    'gap_output', CASE WHEN _mixed = 0 THEN round(_out - _gl_out, 2) END,
    'gap_input', CASE WHEN _mixed = 0 THEN round(_in - _gl_in, 2) END,
    'tolerance', _tol, 'pending_documents', _pending, 'unexplained_entries', _unexplained,
    'concordant', abs(_gap) <= _tol AND _pending = 0 AND jsonb_array_length(_unexplained) = 0,
    'computed_at', now());
END $function$;

-- Factures dont une part de TVA attend un règlement, avec le montant restant : à rapprocher du solde des comptes d'attente.
CREATE FUNCTION public.vat_deferred_items() RETURNS TABLE(side text, invoice_id uuid, invoice_number text, party text, invoice_date date,
  tax_code text, account_code text, vat_total numeric, vat_due numeric, vat_pending numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('GL');
  PERFORM public.vat_require_reader(_tenant);
  RETURN QUERY
  WITH codes AS MATERIALIZED (SELECT t.id FROM public.tax_codes t WHERE t.tenant_id = _tenant AND t.exigibility = 'receipt'),
  inv AS (
    SELECT DISTINCT 'output'::text AS s, i.id, i.invoice_number AS n, c.name AS p, i.invoice_date AS d
      FROM public.ar_invoice_lines l JOIN public.ar_invoices i ON i.id = l.invoice_id JOIN public.customers c ON c.id = i.customer_id
     WHERE l.tax_code_id IN (SELECT id FROM codes) AND i.tenant_id = _tenant AND i.journal_entry_id IS NOT NULL
    UNION ALL
    SELECT DISTINCT 'input', i.id, i.invoice_number, f.name, i.invoice_date
      FROM public.ap_invoice_lines l JOIN public.ap_invoices i ON i.id = l.invoice_id JOIN public.suppliers f ON f.id = i.supplier_id
     WHERE l.tax_code_id IN (SELECT id FROM codes) AND i.tenant_id = _tenant AND i.journal_entry_id IS NOT NULL
  )
  SELECT inv.s, inv.id, inv.n, inv.p, inv.d, t.code, a.code, k.vat - k.credited, x.due, k.vat - k.credited - x.due
    FROM inv CROSS JOIN LATERAL qerp_module_internal.vat_deferred_codes(inv.s, inv.id) k
    JOIN public.tax_codes t ON t.id = k.tax_code_id JOIN public.gl_accounts a ON a.id = k.deferred_account
    CROSS JOIN LATERAL (SELECT coalesce(sum(m.vat), 0) AS due FROM public.gl_vat_exigibility m
                         WHERE m.tax_code_id = k.tax_code_id AND CASE inv.s WHEN 'output' THEN m.ar_invoice_id = inv.id ELSE m.ap_invoice_id = inv.id END) x
   WHERE k.vat - k.credited - x.due <> 0
   ORDER BY inv.s DESC, inv.d, inv.n, t.code;
END $$;
REVOKE EXECUTE ON FUNCTION public.vat_deferred_items() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vat_deferred_items() TO authenticated;

SELECT public.install_tenant_isolation_triggers();
