-- V425 : grand livre et clients (audit 54).
--
-- CL-1 : le grand livre ne contre-passe plus l'écriture d'une pièce de module (facture, avoir, règlement, acompte,
-- mouvement de stock, paie, amortissement, note de frais…). Contre-passée ici, l'écriture disparaissait du compte
-- collectif alors que la pièce restait ouverte : la concordance auxiliaire / grand livre était rompue. Comme SAP,
-- la pièce s'annule dans son module, qui contre-passe lui-même son écriture. Une écriture qu'aucune pièce ne cite
-- (saisie manuelle, reclassement, doublon d'un ancien déclencheur) reste contre-passable : c'est la voie de réparation.
-- Les annulations des modules appellent qerp_module_internal.reverse_journal_entry et ne passent pas par cette garde.
--
-- CL-2 / CL-3 : un seul encours client. Les brouillons ne sont pas des créances ; les acomptes et les avoirs non imputés
-- le diminuent. Le blocage des commandes (customer_credit_exposure), l'écran de crédit et la balance âgée lisent
-- désormais la même définition.

-- ─── 1. Pièce de module qui cite une écriture ───
CREATE FUNCTION qerp_module_internal.journal_entry_document(_entry uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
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
      ('payments', 'journal_entry_id', 'un règlement (annuler le règlement dans son module)'),
      ('stock_movements', 'journal_entry_id', 'un mouvement de stock (Stocks)'),
      ('grni_ledger', 'journal_entry_id', 'une réception non facturée (Approvisionnement)'),
      ('import_file_transfers', 'journal_entry_id', 'un transfert de dossier d''import (Approvisionnement)'),
      ('payroll_runs', 'journal_entry_id', 'une paie (Ressources humaines)'),
      ('payroll_payment_lines', 'journal_entry_id', 'un paiement de paie (Ressources humaines)'),
      ('payroll_salary_advances', 'journal_entry_id', 'une avance sur salaire (Ressources humaines)'),
      ('depreciation_runs', 'journal_entry_id', 'un calcul d''amortissements (Immobilisations)'),
      ('depreciation_entries', 'journal_entry_id', 'un amortissement (Immobilisations)'),
      ('asset_disposals', 'journal_entry_id', 'une cession d''immobilisation (Immobilisations)'),
      ('expense_reports', 'journal_entry_id', 'une note de frais (Notes de frais)'),
      ('expense_reports', 'payment_journal_entry_id', 'le paiement d''une note de frais (Notes de frais)'),
      ('expense_advances', 'journal_entry_id', 'une avance de frais (Notes de frais)'),
      ('expense_advance_movements', 'journal_entry_id', 'une avance de frais (Notes de frais)'),
      ('project_costs', 'journal_entry_id', 'un coût de projet (Projets)')
    ) AS v(tbl, col, label)
  LOOP
    -- Une table absente (module non installé sur cette base) est ignorée, jamais une erreur.
    CONTINUE WHEN to_regclass('public.' || _ref.tbl) IS NULL;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE %I = $1)', _ref.tbl, _ref.col) INTO _found USING _entry;
    IF _found THEN RETURN _ref.label; END IF;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.journal_entry_document(uuid) FROM PUBLIC;

-- ─── 2. Garde du grand livre ───
CREATE OR REPLACE FUNCTION public.reverse_journal_entry(_entry_id uuid, _reverse_date date DEFAULT CURRENT_DATE, _reason text DEFAULT 'Contre-passation')
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _document text;
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.reverse_entry') THEN
    RAISE EXCEPTION 'Droit requis : contre-passer une écriture (accounting.reverse_entry)' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.bank_transactions t
              WHERE t.journal_entry_id = _entry_id AND t.tenant_id = public.get_user_tenant_id(auth.uid())) THEN
    RAISE EXCEPTION 'Cette écriture porte un mouvement de trésorerie : la contre-passer ici laisserait le solde de banque inchangé. Annulez le règlement dans son module, ou le mouvement dans Trésorerie → Transactions.'
      USING ERRCODE = 'QG023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = _entry_id AND e.tenant_id = public.get_user_tenant_id(auth.uid())) THEN
    _document := qerp_module_internal.journal_entry_document(_entry_id);
    IF _document IS NOT NULL THEN
      RAISE EXCEPTION 'Origine de cette écriture : %. La contre-passer ici laisserait la pièce ouverte et le compte collectif faux. Annulez la pièce dans son module, qui contre-passe son écriture.', _document
        USING ERRCODE = 'QG040';
    END IF;
  END IF;
  RETURN qerp_module_internal.reverse_journal_entry($1, $2, $3);
END $$;

-- ─── 3. Encours client : une seule définition ───
CREATE OR REPLACE FUNCTION public.customer_credit_exposure(_customer_id uuid)
 RETURNS numeric LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $$
  SELECT COALESCE((SELECT SUM(total - amount_paid) FROM public.ar_invoices
                    WHERE customer_id = _customer_id AND status NOT IN ('draft', 'paid', 'cancelled')), 0)
       - COALESCE((SELECT SUM(amount - amount_applied - amount_refunded) FROM public.ar_customer_advances
                    WHERE customer_id = _customer_id), 0)
       - COALESCE((SELECT SUM(total - amount_allocated - amount_refunded) FROM public.ar_credit_notes
                    WHERE customer_id = _customer_id), 0);
$$;

-- Mêmes colonnes, même ordre : l'API et l'écran ne changent pas. « dso » reste le nom de colonne, mais vaut l'âge moyen
-- des factures émises ouvertes (l'écran l'appelle ainsi) ; le score ne compte plus que des factures émises.
CREATE OR REPLACE VIEW public.ar_credit_exposure_view WITH (security_invoker='true') AS
 WITH ouvertes AS (
   SELECT i.customer_id, i.total - i.amount_paid AS reste, i.invoice_date, i.due_date
     FROM public.ar_invoices i
    WHERE i.status NOT IN ('draft', 'paid', 'cancelled') AND i.total > i.amount_paid
 ), credits AS (
   SELECT a.customer_id, SUM(a.amount - a.amount_applied - a.amount_refunded) AS montant
     FROM public.ar_customer_advances a GROUP BY a.customer_id
   UNION ALL
   SELECT n.customer_id, SUM(n.total - n.amount_allocated - n.amount_refunded)
     FROM public.ar_credit_notes n GROUP BY n.customer_id
 )
 SELECT c.tenant_id,
    c.id AS customer_id,
    c.name AS customer_name,
    COALESCE(c.credit_limit, 0::numeric) AS credit_limit,
    COALESCE((SELECT SUM(o.reste) FROM ouvertes o WHERE o.customer_id = c.id), 0)
      - COALESCE((SELECT SUM(k.montant) FROM credits k WHERE k.customer_id = c.id), 0) AS outstanding,
    COALESCE((SELECT SUM(o.reste) FROM ouvertes o WHERE o.customer_id = c.id AND o.due_date < CURRENT_DATE), 0) AS overdue,
    COALESCE((SELECT round(avg(CURRENT_DATE - o.invoice_date))::integer FROM ouvertes o WHERE o.customer_id = c.id), 0) AS dso,
    CASE
      WHEN COALESCE(c.credit_limit, 0) > 0
           AND COALESCE((SELECT SUM(o.reste) FROM ouvertes o WHERE o.customer_id = c.id), 0)
             - COALESCE((SELECT SUM(k.montant) FROM credits k WHERE k.customer_id = c.id), 0) > c.credit_limit THEN 95
      WHEN EXISTS (SELECT 1 FROM ouvertes o WHERE o.customer_id = c.id AND o.due_date < CURRENT_DATE - 60) THEN 80
      WHEN EXISTS (SELECT 1 FROM ouvertes o WHERE o.customer_id = c.id AND o.due_date < CURRENT_DATE - 30) THEN 60
      WHEN EXISTS (SELECT 1 FROM ouvertes o WHERE o.customer_id = c.id AND o.due_date < CURRENT_DATE) THEN 40
      ELSE 15
    END AS risk_score
   FROM public.customers c;

-- Balance âgée : postes émis seulement (un brouillon n'est pas une créance, une facture annulée non plus).
CREATE OR REPLACE VIEW public.ar_aging_view WITH (security_invoker='true') AS
 SELECT i.tenant_id,
    i.id AS invoice_id,
    i.invoice_number,
    i.customer_id,
    c.name AS customer_name,
    i.invoice_date,
    i.due_date,
    i.total,
    i.amount_paid,
    GREATEST((i.total - i.amount_paid), (0)::numeric) AS outstanding,
    GREATEST((CURRENT_DATE - i.due_date), 0) AS days_overdue,
        CASE
            WHEN (i.due_date >= CURRENT_DATE) THEN 'current'::text
            WHEN ((CURRENT_DATE - i.due_date) <= 30) THEN '1-30'::text
            WHEN ((CURRENT_DATE - i.due_date) <= 60) THEN '31-60'::text
            WHEN ((CURRENT_DATE - i.due_date) <= 90) THEN '61-90'::text
            ELSE '90+'::text
        END AS bucket,
    i.status
   FROM (public.ar_invoices i
     LEFT JOIN public.customers c ON ((c.id = i.customer_id)))
  WHERE i.status NOT IN ('draft', 'paid', 'cancelled') AND (i.total > i.amount_paid);
