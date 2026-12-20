-- V391 — Achats / fournisseurs : lettrage automatique du compte fournisseur à la facture soldée.
--
-- Décision du propriétaire du 20/12/2026 (audit docs/audit-erp/51, point C-2 coordonné avec le grand livre).
-- Modèle SAP : le document de paiement (F-53 / F110) compense la facture payée ; F-44 reste le lettrage manuel
-- (ici V363). Le client avait déjà son lettrage automatique (V49, paramètre ar_general_settings.auto_lettering) ;
-- le fournisseur n'en avait aucun et le 401 n'était pas justifiable.
--
-- Choix :
--  - Le groupe est un lettrage du grand livre (gl_letterings de V363, origine « ap_auto », lien ap_invoice_id) : il
--    se délettre par unletter_gl comme un lettrage manuel, garde son historique, et gl_open_items l'exclut.
--  - Lettrage seulement s'il est exact sur le compte fournisseur résolu par le jeu de comptes du fournisseur
--    (V105) : lignes non lettrées de la facture, de ses règlements et annulations, de ses imputations d'avance et
--    de l'avoir entièrement imputé sur elle ; débit = crédit. Sinon rien : le comptable lettre à la main.
--  - Une facture reprise (opening_batch_id, V330) n'a pas d'écriture : elle se lettre à la main, en partiel contre la
--    ligne d'ouverture du grand livre (décision du 20/12/2026).
--  - La facture redevient due (annulation de règlement) : le groupe automatique est terminé (conservé), codes retirés.
--  - Paramètre ap_general_settings.auto_lettering (actif par défaut, droit ap.settings comme le reste de la table).

ALTER TABLE public.ap_general_settings ADD COLUMN auto_lettering boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.ap_general_settings.auto_lettering IS
  'V391 : lettrer automatiquement le compte fournisseur quand une facture est soldée (désactivable).';

ALTER TABLE public.gl_letterings DROP CONSTRAINT gl_letterings_source_check;
ALTER TABLE public.gl_letterings ADD CONSTRAINT gl_letterings_source_check CHECK (source IN ('manual', 'ap_auto'));
ALTER TABLE public.gl_letterings ADD COLUMN ap_invoice_id uuid REFERENCES public.ap_invoices(id);
ALTER TABLE public.gl_letterings ADD CONSTRAINT gl_letterings_ap_invoice_check CHECK ((source = 'ap_auto') = (ap_invoice_id IS NOT NULL));
CREATE UNIQUE INDEX gl_letterings_ap_invoice_active ON public.gl_letterings (ap_invoice_id) WHERE ended_on IS NULL;

-- ─── Lettrer une facture fournisseur soldée ───
CREATE FUNCTION public.letter_ap_invoice(_invoice_id uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _inv public.ap_invoices%ROWTYPE;
  _ap uuid;
  _entries uuid[];
  _lines uuid[];
  _debit numeric; _credit numeric; _date date;
  _n integer; _code text;
  _id uuid;
BEGIN
  SELECT * INTO _inv FROM public.ap_invoices WHERE id = _invoice_id;
  IF NOT FOUND OR _inv.status <> 'paid' OR _inv.opening_batch_id IS NOT NULL OR _inv.journal_entry_id IS NULL
     OR EXISTS (SELECT 1 FROM public.gl_letterings WHERE ap_invoice_id = _invoice_id AND ended_on IS NULL) THEN
    RETURN NULL;
  END IF;

  -- Écritures de la facture : elle-même, ses règlements (annulations comprises), ses imputations d'avance, et
  -- l'avoir s'il est entièrement imputé sur cette seule facture.
  SELECT array_agg(DISTINCT e) INTO _entries FROM (
    SELECT _inv.journal_entry_id AS e
    UNION ALL SELECT p.journal_entry_id FROM public.payments p
     WHERE p.ap_invoice_id = _invoice_id AND p.payment_type IN ('ap_payment', 'ap_advance') AND p.journal_entry_id IS NOT NULL
    UNION ALL SELECT c.journal_entry_id FROM public.payments p JOIN public.ap_credit_notes c ON c.id = p.source_ap_credit_note_id
     WHERE p.ap_invoice_id = _invoice_id AND p.payment_type = 'ap_credit' AND c.amount_allocated = c.total
       AND NOT EXISTS (SELECT 1 FROM public.payments q WHERE q.source_ap_credit_note_id = c.id AND q.ap_invoice_id <> _invoice_id)
  ) x WHERE e IS NOT NULL;

  _ap := public.posting_account_for(_inv.tenant_id, 'AP_PAYABLE', public.supplier_account_set(_inv.supplier_id));
  IF _ap IS NULL OR _entries IS NULL THEN RETURN NULL; END IF;

  SELECT array_agg(l.id), coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0), max(e.entry_date)
    INTO _lines, _debit, _credit, _date
    FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
   WHERE l.entry_id = ANY(_entries) AND l.account_id = _ap AND l.lettering_code IS NULL
     AND e.tenant_id = _inv.tenant_id AND e.status IN ('posted', 'reversed');
  -- Exact seulement : un écart (écriture manquante, ligne déjà lettrée à la main) reste au comptable.
  IF _credit = 0 OR _debit <> _credit THEN RETURN NULL; END IF;

  INSERT INTO public.ar_lettering_counters (tenant_id) VALUES (_inv.tenant_id) ON CONFLICT DO NOTHING;
  UPDATE public.ar_lettering_counters SET next_number = next_number + 1 WHERE tenant_id = _inv.tenant_id
  RETURNING next_number - 1 INTO _n;
  _code := public.lettering_code_of(_n);

  INSERT INTO public.gl_letterings (tenant_id, account_id, code, kind, source, lettered_on, debit_total, credit_total, note, created_by, ap_invoice_id)
  VALUES (_inv.tenant_id, _ap, _code, 'full', 'ap_auto', _date, _debit, _credit,
          'Facture fournisseur ' || _inv.invoice_number || ' soldée', auth.uid(), _invoice_id)
  RETURNING id INTO _id;
  INSERT INTO public.gl_lettering_lines (lettering_id, line_id, tenant_id) SELECT _id, x, _inv.tenant_id FROM unnest(_lines) x;
  UPDATE public.journal_lines SET lettering_code = _code WHERE id = ANY(_lines);
  RETURN _code;
END $$;
REVOKE EXECUTE ON FUNCTION public.letter_ap_invoice(uuid) FROM PUBLIC, anon, authenticated;

-- ─── Déclencheur : soldée → lettrage ; redevenue due → fin du groupe automatique ───
CREATE FUNCTION public.on_ap_invoice_lettering() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _g public.gl_letterings%ROWTYPE;
BEGIN
  IF NEW.status = 'paid' AND OLD.status IS DISTINCT FROM 'paid'
     AND coalesce((SELECT s.auto_lettering FROM public.ap_general_settings s WHERE s.tenant_id = NEW.tenant_id), true) THEN
    PERFORM public.letter_ap_invoice(NEW.id);
  ELSIF OLD.status = 'paid' AND NEW.status IS DISTINCT FROM 'paid' THEN
    SELECT * INTO _g FROM public.gl_letterings WHERE ap_invoice_id = NEW.id AND ended_on IS NULL FOR UPDATE;
    IF FOUND THEN
      UPDATE public.gl_letterings
         SET ended_on = current_date, end_reason = 'cancelled', cancel_reason = 'Facture fournisseur redevenue due',
             cancelled_by = auth.uid(), cancelled_at = now()
       WHERE id = _g.id;
      UPDATE public.journal_lines SET lettering_code = NULL
       WHERE lettering_code = _g.code AND id IN (SELECT line_id FROM public.gl_lettering_lines WHERE lettering_id = _g.id);
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.on_ap_invoice_lettering() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ap_invoice_lettering AFTER UPDATE OF status ON public.ap_invoices
  FOR EACH ROW EXECUTE FUNCTION public.on_ap_invoice_lettering();

-- ─── Historique : factures déjà soldées des sociétés qui gardent le paramètre actif (exact seulement) ───
DO $historique$
DECLARE _i record;
BEGIN
  FOR _i IN SELECT i.id FROM public.ap_invoices i
             WHERE i.status = 'paid'
               AND coalesce((SELECT s.auto_lettering FROM public.ap_general_settings s WHERE s.tenant_id = i.tenant_id), true)
             ORDER BY i.tenant_id, i.invoice_date, i.created_at, i.id LOOP
    PERFORM public.letter_ap_invoice(_i.id);
  END LOOP;
END $historique$;

SELECT public.install_tenant_isolation_triggers() AS tables_protegees;
