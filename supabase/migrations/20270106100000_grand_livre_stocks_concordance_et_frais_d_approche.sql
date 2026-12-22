-- Jumeau de services/api/src/main/resources/db/migration/V451__grand_livre_stocks_concordance_et_frais_d_approche.sql
-- V451 : grand livre et stocks (audit 57).
--
-- ST-1 : la ligne « Stock » de la concordance auxiliaires / grand livre annonçait un faux écart dans deux cas.
--   - Inventaire intermittent : le compte de stock ne bouge qu'à l'inventaire ; ROXGOLD (1 000 000 en stock, aucune
--     écriture de stock) était en « warning » en permanence.
--   - Date passée : la valeur du stock est celle du jour, le grand livre celui de la date ; le cockpit de clôture (V364)
--     appelle la fonction à la fin du mois et comptait un écart à chaque clôture dès que le stock avait bougé.
--   Dans ces deux cas la ligne passe à « info » (non comparable, avec la raison), comme SAP MB5L et Sage 300 I/C qui
--   ne rapprochent le stock du grand livre qu'à la période courante. Le cockpit ne compte que « warning ».
-- ST-2 : le stock des dépôts de consolidation et de transit est au compte 381 (rôle GOODS_IN_TRANSIT, V132) : le grand
--   livre de la ligne additionne désormais les rôles « Stock » et « Stock en route ». Seuls les articles stockés
--   (item_type = 'stock', V140) entrent dans la valeur.
-- ST-3 : l'écriture de répartition des frais d'approche d'un dossier d'import (import_files.allocation_entry_id, V129)
--   augmente le coût moyen du stock ; contre-passée seule depuis le grand livre, le stock et le compte 311 divergeaient.
--   Elle est désormais reconnue comme écriture de pièce (V425).
-- ST-4 : l'état comparait les montants non arrondis : une valeur de stock à 1 699 500,0004 contre 1 699 500 au grand
--   livre donnait « warning » avec un écart affiché de 0,00 (tolérance 0). L'écart est arrondi au centime, comme affiché.
-- Aucune modification du SQL du module Stocks (on_stock_movement_je, mouvements, transferts).

-- ─── 1. Concordance auxiliaires / grand livre ───
CREATE OR REPLACE FUNCTION public.gl_subledger_reconciliation(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  s AS (SELECT * FROM public.gl_control_setting()),
  gl AS (
    SELECT l.account_id, SUM(l.debit - l.credit) AS solde
      FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id, t
     WHERE je.tenant_id = t.id AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of
     GROUP BY l.account_id
  ),
  pend AS (
    SELECT l.account_id, SUM(l.debit - l.credit) AS solde
      FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id, t
     WHERE je.tenant_id = t.id AND je.status = 'pending' AND je.entry_date <= _as_of
     GROUP BY l.account_id
  ),
  r AS (
    SELECT 'AR'::text AS area, 'Clients : factures ouvertes − crédits non imputés / comptes clients'::text AS label,
      (SELECT COALESCE(SUM(i.total - COALESCE(i.amount_paid, 0) + COALESCE(ap.encaisse, 0)), 0) FROM public.ar_invoices i
        LEFT JOIN LATERAL (SELECT SUM(x.amount) AS encaisse FROM public.payments x WHERE x.ar_invoice_id = i.id AND x.payment_date > _as_of) ap ON true, t
        WHERE i.tenant_id = t.id AND i.status NOT IN ('draft', 'cancelled') AND i.invoice_date <= _as_of)
      - (SELECT COALESCE(SUM(c.total - c.amount_allocated - c.amount_refunded
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_credit_note_id = c.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ar_customer_refunds x WHERE x.credit_note_id = c.id AND x.refund_date > _as_of), 0)), 0) FROM public.ar_credit_notes c, t
          WHERE c.tenant_id = t.id AND c.credit_date <= _as_of) AS subledger,
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('AR_RECEIVABLE'))) AS ledger,
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('AR_RECEIVABLE'))) AS pending,
      'Comptes du rôle « Compte clients » (défaut et jeux de comptes).'::text AS detail
    UNION ALL
    SELECT 'ADVANCES', 'Acomptes clients non imputés / comptes d''avances',
      (SELECT COALESCE(SUM(a.amount - a.amount_applied - a.amount_refunded
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_advance_id = a.id AND x.payment_date > _as_of), 0)
             + COALESCE((SELECT SUM(x.amount) FROM public.ar_customer_refunds x WHERE x.advance_id = a.id AND x.refund_date > _as_of), 0)), 0) FROM public.ar_customer_advances a, t
        WHERE a.tenant_id = t.id AND a.received_date <= _as_of),
      -(SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('CUSTOMER_ADVANCE'))),
      -(SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('CUSTOMER_ADVANCE'))),
      'Solde créditeur des comptes du rôle « Avances clients ».'
    UNION ALL
    SELECT 'AP', 'Fournisseurs : factures approuvées non payées − avoirs non imputés / comptes fournisseurs',
      (SELECT COALESCE(SUM(i.total - COALESCE(i.amount_paid, 0) + COALESCE(ap.paye, 0)), 0) FROM public.ap_invoices i
        LEFT JOIN LATERAL (SELECT SUM(x.amount) AS paye FROM public.payments x WHERE x.ap_invoice_id = i.id AND x.payment_date > _as_of) ap ON true, t
        WHERE i.tenant_id = t.id AND i.approval_status = 'approved' AND i.invoice_date <= _as_of)
      - (SELECT COALESCE(SUM(c.total - c.amount_allocated
             + COALESCE((SELECT SUM(x.amount) FROM public.payments x WHERE x.source_ap_credit_note_id = c.id AND x.payment_date > _as_of), 0)), 0) FROM public.ap_credit_notes c, t
          WHERE c.tenant_id = t.id AND c.credit_date <= _as_of),
      -(SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      -(SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      'Solde créditeur des comptes du rôle « Compte fournisseurs ».'
    UNION ALL
    SELECT 'TRE', 'Trésorerie : ' || b.name || ' / compte ' || g.code,
      bs.solde, COALESCE((SELECT gl.solde FROM gl WHERE gl.account_id = b.gl_account_id), 0),
      COALESCE((SELECT p.solde FROM pend p WHERE p.account_id = b.gl_account_id), 0),
      CASE WHEN COALESCE(b.opening_balance, 0) <> 0
           THEN format('Solde du compte de trésorerie (dont solde d''ouverture %s, à comptabiliser par écriture d''à-nouveau si ce n''est pas fait).', b.opening_balance)
           ELSE 'Solde du compte de trésorerie et de son compte du plan, à la même date.' END
      FROM public.bank_accounts b JOIN public.gl_accounts g ON g.id = b.gl_account_id
      CROSS JOIN LATERAL (SELECT public.treasury_balance_at(b.id, _as_of) AS solde) bs, t
     WHERE b.tenant_id = t.id AND (b.is_active OR bs.solde <> 0)
    UNION ALL
    SELECT 'STK', 'Stock : valeur (quantité × coût moyen) / comptes de stock et de stock en route',
      (SELECT COALESCE(SUM(COALESCE(it.quantity_on_hand, 0) * COALESCE(it.average_cost, 0)), 0) FROM public.items it, t
        WHERE it.tenant_id = t.id AND COALESCE(it.item_type, 'stock') = 'stock'),
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))
          OR gl.account_id IN (SELECT public.posting_role_accounts('GOODS_IN_TRANSIT'))),
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))
          OR p.account_id IN (SELECT public.posting_role_accounts('GOODS_IN_TRANSIT'))),
      CASE WHEN NOT perm.permanent
             THEN 'Inventaire intermittent : le compte de stock ne bouge qu''à l''inventaire, la comparaison n''a pas de sens.'
           WHEN _as_of < CURRENT_DATE
             THEN 'La valeur du stock n''est connue qu''au jour : comparez le stock au grand livre à la date du jour (comme SAP MB5L, Sage 300 I/C).'
           ELSE 'Valeur des articles stockés au jour ; grand livre : rôles « Stock » et « Stock en route ».' END
      FROM (SELECT COALESCE((SELECT st.auto_je_on_movement FROM public.inventory_settings st, t WHERE st.tenant_id = t.id), true) AS permanent) perm
  )
  SELECT r.area, r.label, round(r.subledger, 2), round(r.ledger, 2), round(r.subledger - r.ledger, 2),
         CASE WHEN r.area = 'STK' AND (_as_of < CURRENT_DATE OR NOT COALESCE((SELECT st.auto_je_on_movement FROM public.inventory_settings st, t
                     WHERE st.tenant_id = t.id), true)) THEN 'info'
              WHEN abs(round(r.subledger - r.ledger, 2)) <= s.subledger_tolerance THEN 'pass'
              WHEN r.pending <> 0 AND abs(round(r.subledger - r.ledger - r.pending, 2)) <= s.subledger_tolerance THEN 'pending'
              ELSE 'warning' END,
         r.detail || CASE WHEN r.pending <> 0 THEN format(' Dont %s en attente de transfert au grand livre.', round(r.pending, 2)) ELSE '' END
    FROM r, s, t
   WHERE NOT (('RECON_' || r.area) = ANY (s.disabled_checks))
$$;

-- ─── 2. Pièces de module qui citent une écriture ───
CREATE OR REPLACE FUNCTION qerp_module_internal.journal_entry_document(_entry uuid) RETURNS text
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
      ('import_files', 'allocation_entry_id', 'une répartition de frais d''approche (Approvisionnement : dossier d''import)'),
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
