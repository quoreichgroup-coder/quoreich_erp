-- V158 — Mentions et signatures des pièces de vente imprimées, paramétrables par société.
-- Aucun texte n'est imposé ni pré-rempli : chaque société saisit ses mentions (conditions générales,
-- escompte, réserve de propriété…). Écriture avec les droits existants : sales.settings pour devis,
-- commande et bon de livraison ; ar.settings pour facture et avoir. Les mentions ne changent rien aux
-- calculs ; les intérêts de retard imprimés viennent de ar_general_settings.late_payment_interest_pct.

ALTER TABLE public.sales_settings
  ADD COLUMN print_quote_terms text CONSTRAINT sales_settings_print_quote_terms_len CHECK (char_length(print_quote_terms) <= 2000),
  ADD COLUMN print_order_terms text CONSTRAINT sales_settings_print_order_terms_len CHECK (char_length(print_order_terms) <= 2000),
  ADD COLUMN print_delivery_terms text CONSTRAINT sales_settings_print_delivery_terms_len CHECK (char_length(print_delivery_terms) <= 2000),
  -- Cadres de signature (accord du client, livraison, réception) : désactivables.
  ADD COLUMN print_signatures boolean NOT NULL DEFAULT true;

ALTER TABLE public.ar_general_settings
  ADD COLUMN print_invoice_terms text CONSTRAINT ar_general_settings_print_invoice_terms_len CHECK (char_length(print_invoice_terms) <= 2000),
  ADD COLUMN print_credit_note_terms text CONSTRAINT ar_general_settings_print_credit_note_terms_len CHECK (char_length(print_credit_note_terms) <= 2000);
