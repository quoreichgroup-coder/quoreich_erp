-- V160 — Pièces d'achat imprimées paramétrables par société (règle « tout paramétrable »), sur le modèle de
-- V157 (libellés de signature) et V158 (mentions des ventes) ; devise d'un fournisseur par défaut = devise de la
-- société, et non plus 'XOF' écrit en dur (V56).
-- Mentions : aucun texte imposé ni pré-rempli. Signatures : les libellés imprimés jusqu'ici deviennent les valeurs
-- par défaut, modifiables (au plus 4 libellés de 1 à 60 caractères, gl_signature_labels_ok de V157) ; l'interrupteur
-- print_signatures retire tous les cadres. Écriture avec les droits existants : procurement.settings pour les pièces
-- d'achat (RLS de procurement_settings, V57), ap.settings pour les pièces fournisseurs (RLS d'ap_general_settings, V108).

ALTER TABLE public.procurement_settings
  ADD COLUMN print_requisition_terms text CONSTRAINT procurement_settings_print_requisition_terms_len CHECK (char_length(print_requisition_terms) <= 2000),
  ADD COLUMN print_po_terms text CONSTRAINT procurement_settings_print_po_terms_len CHECK (char_length(print_po_terms) <= 2000),
  ADD COLUMN print_receipt_terms text CONSTRAINT procurement_settings_print_receipt_terms_len CHECK (char_length(print_receipt_terms) <= 2000),
  ADD COLUMN print_rfq_terms text CONSTRAINT procurement_settings_print_rfq_terms_len CHECK (char_length(print_rfq_terms) <= 2000),
  ADD COLUMN print_return_terms text CONSTRAINT procurement_settings_print_return_terms_len CHECK (char_length(print_return_terms) <= 2000),
  ADD COLUMN print_signatures boolean NOT NULL DEFAULT true,
  ADD COLUMN requisition_signatures text[] NOT NULL DEFAULT ARRAY['Demandeur', 'Approbateur']
    CONSTRAINT procurement_settings_requisition_signatures_ok CHECK (public.gl_signature_labels_ok(requisition_signatures)),
  ADD COLUMN po_signatures text[] NOT NULL DEFAULT ARRAY['Émis par', 'Approuvé par']
    CONSTRAINT procurement_settings_po_signatures_ok CHECK (public.gl_signature_labels_ok(po_signatures)),
  ADD COLUMN receipt_signatures text[] NOT NULL DEFAULT ARRAY['Réceptionné par', 'Contrôlé par']
    CONSTRAINT procurement_settings_receipt_signatures_ok CHECK (public.gl_signature_labels_ok(receipt_signatures)),
  ADD COLUMN rfq_signatures text[] NOT NULL DEFAULT ARRAY['Acheteur']
    CONSTRAINT procurement_settings_rfq_signatures_ok CHECK (public.gl_signature_labels_ok(rfq_signatures)),
  ADD COLUMN rfq_comparison_signatures text[] NOT NULL DEFAULT ARRAY['Acheteur', 'Approbateur de l''attribution']
    CONSTRAINT procurement_settings_rfq_comparison_signatures_ok CHECK (public.gl_signature_labels_ok(rfq_comparison_signatures)),
  ADD COLUMN return_signatures text[] NOT NULL DEFAULT ARRAY['Remis par', 'Reçu par (transporteur ou fournisseur)']
    CONSTRAINT procurement_settings_return_signatures_ok CHECK (public.gl_signature_labels_ok(return_signatures)),
  ADD COLUMN import_file_signatures text[] NOT NULL DEFAULT ARRAY['Établi par', 'Contrôlé par']
    CONSTRAINT procurement_settings_import_file_signatures_ok CHECK (public.gl_signature_labels_ok(import_file_signatures));

ALTER TABLE public.ap_general_settings
  ADD COLUMN print_payment_advice_terms text CONSTRAINT ap_general_settings_print_payment_advice_terms_len CHECK (char_length(print_payment_advice_terms) <= 2000),
  ADD COLUMN print_credit_note_terms text CONSTRAINT ap_general_settings_print_credit_note_terms_len CHECK (char_length(print_credit_note_terms) <= 2000),
  ADD COLUMN print_signatures boolean NOT NULL DEFAULT true,
  ADD COLUMN invoice_signatures text[] NOT NULL DEFAULT ARRAY['Vérifié par', 'Bon à payer (approbateur)']
    CONSTRAINT ap_general_settings_invoice_signatures_ok CHECK (public.gl_signature_labels_ok(invoice_signatures)),
  ADD COLUMN payment_advice_signatures text[] NOT NULL DEFAULT ARRAY['Établi par', 'Approuvé par']
    CONSTRAINT ap_general_settings_payment_advice_signatures_ok CHECK (public.gl_signature_labels_ok(payment_advice_signatures)),
  ADD COLUMN advance_signatures text[] NOT NULL DEFAULT ARRAY['Établi par', 'Approuvé par']
    CONSTRAINT ap_general_settings_advance_signatures_ok CHECK (public.gl_signature_labels_ok(advance_signatures)),
  ADD COLUMN credit_note_signatures text[] NOT NULL DEFAULT ARRAY['Enregistré par', 'Vérifié par']
    CONSTRAINT ap_general_settings_credit_note_signatures_ok CHECK (public.gl_signature_labels_ok(credit_note_signatures));

-- Devise du fournisseur : sans devise saisie, celle de la société (tenants.currency).
ALTER TABLE public.suppliers ALTER COLUMN currency DROP DEFAULT;

CREATE FUNCTION public.default_supplier_currency() RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.currency IS NULL OR btrim(NEW.currency) = '' THEN
    SELECT t.currency INTO NEW.currency FROM public.tenants t WHERE t.id = NEW.tenant_id;
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.default_supplier_currency() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_default_supplier_currency BEFORE INSERT OR UPDATE OF currency ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.default_supplier_currency();
