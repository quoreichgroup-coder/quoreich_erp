-- Rattrapage des règlements fournisseurs SANS écriture comptable (audit 51, constat S-01).
--
-- Constat du 19/12/2026 sur la copie locale : chez ROXGOLD SANGO, 3 règlements du 08/03/2026 (9 400 000) n'ont pas
-- d'écriture. Le compte 401 garde donc le crédit des factures payées : 401 = 14 800 000 pour un sous-registre de
-- 5 900 000. Les 500 000 restants sont un doublon d'écriture (déclencheurs en double, avant V16), traité par
-- scripts/data/doublons-declencheurs/corriger.psql : le lancer AVANT ce script.
--
-- Décision du propriétaire (20/12/2026) : passer les écritures manquantes, si la banque confirme que les règlements
-- ont bien été payés.
--
-- SIMULATION PAR DÉFAUT : tout se passe dans une transaction annulée à la fin. Pour enregistrer réellement :
--
--   psql "$URL" -v appliquer=oui -v societe=<uuid> -f scripts/data/rattrapage-reglements-ap/rattrapage.sql
--
-- À lancer en propriétaire du schéma. Chaque écriture reprend la logique du paiement fournisseur
-- (on_ap_payment_recorded) : débit du compte fournisseur (jeu de comptes du fournisseur, V105), crédit du compte
-- de trésorerie du règlement, sinon du rôle du mode de paiement. Elle est datée du règlement, origine « ap_payment »
-- (journal BQ), et passe les contrôles habituels : une période close la refuse, le règlement est alors signalé et
-- laissé tel quel. Un règlement avec retenue, en devise ou d'annulation n'est pas traité ici : il est signalé.
-- Le mouvement de trésorerie absent (règlements d'avant V70, constat S-02) n'est PAS créé par ce script.
-- Si V391 est en place et la facture soldée, la facture est ensuite lettrée automatiquement.
\set ON_ERROR_STOP on
\if :{?appliquer}
\else
  \set appliquer non
\endif
\if :{?societe}
\else
  \set societe ''
\endif

-- Appliquer exige une société : la décision du 20/12/2026 ne vise que ROXGOLD SANGO.
SELECT (:'appliquer' = 'oui' AND :'societe' = '') AS societe_manquante \gset
\if :societe_manquante
  \echo 'REFUSÉ : -v appliquer=oui exige -v societe=<uuid>.'
  \quit
\endif

BEGIN;
SELECT set_config('qerp.rattrapage_societe', :'societe', true) IS NOT NULL AS parametre_lu;

CREATE TEMP TABLE rattrapage_reglements (societe text, facture text, reglement uuid, date_reglement date, montant numeric,
                                         ecriture text, resultat text) ON COMMIT DROP;

DO $$
DECLARE
  _p record;
  _filtre text := NULLIF(current_setting('qerp.rattrapage_societe'), '');
  _debit uuid; _credit uuid; _entry uuid; _piece text; _lettre text;
BEGIN
  FOR _p IN
    SELECT p.*, i.supplier_id, i.invoice_number, t.name AS societe
      FROM public.payments p
      JOIN public.ap_invoices i ON i.id = p.ap_invoice_id
      JOIN public.tenants t ON t.id = p.tenant_id
     WHERE p.payment_type = 'ap_payment' AND p.journal_entry_id IS NULL
       AND (_filtre IS NULL OR p.tenant_id = _filtre::uuid)
     ORDER BY p.tenant_id, p.payment_date, p.created_at
  LOOP
    IF _p.amount <= 0 OR _p.reversal_of IS NOT NULL OR coalesce(_p.withholding_amount, 0) <> 0 OR _p.currency IS NOT NULL THEN
      INSERT INTO rattrapage_reglements VALUES (_p.societe, _p.invoice_number, _p.id, _p.payment_date, _p.amount, NULL,
        'signalé : annulation, retenue ou devise, à traiter à la main');
      CONTINUE;
    END IF;
    BEGIN
      _debit := public.require_posting_account(_p.tenant_id, 'AP_PAYABLE', public.supplier_account_set(_p.supplier_id));
      _credit := public.treasury_gl_account(_p.tenant_id, _p.bank_account_id, _p.payment_method, true);
      PERFORM public.assert_fiscal_period_open(_p.tenant_id, _p.payment_date, 'AP');
      _entry := public.post_two_line_entry_as(_p.tenant_id, _p.payment_date, 'ap_payment',
        'Règlement fournisseur ' || _p.invoice_number || coalesce(' ' || nullif(_p.reference, ''), '') || ' (rattrapage)',
        _debit, _credit, _p.amount, _p.created_by);
      UPDATE public.payments SET journal_entry_id = _entry WHERE id = _p.id;
      SELECT piece_number INTO _piece FROM public.journal_entries WHERE id = _entry;
      _lettre := NULL;
      IF to_regprocedure('public.letter_ap_invoice(uuid)') IS NOT NULL THEN
        EXECUTE 'SELECT public.letter_ap_invoice($1)' INTO _lettre USING _p.ap_invoice_id;
      END IF;
      INSERT INTO rattrapage_reglements VALUES (_p.societe, _p.invoice_number, _p.id, _p.payment_date, _p.amount, _piece,
        'écriture passée' || coalesce(', facture lettrée ' || _lettre, ''));
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO rattrapage_reglements VALUES (_p.societe, _p.invoice_number, _p.id, _p.payment_date, _p.amount, NULL,
        'refusé : ' || SQLERRM);
    END;
  END LOOP;
END $$;

\pset footer off
\echo '== Règlements traités =='
SELECT societe, facture, date_reglement, montant, ecriture, resultat FROM rattrapage_reglements ORDER BY societe, date_reglement, facture;

\echo '== Compte fournisseur et sous-registre après rattrapage (par société concernée) =='
SELECT t.name AS societe,
       (SELECT coalesce(sum(i.total - i.amount_paid), 0) FROM public.ap_invoices i
         WHERE i.tenant_id = t.id AND i.approval_status = 'approved') AS sous_registre,
       (SELECT coalesce(sum(l.credit - l.debit), 0) FROM public.journal_lines l
          JOIN public.journal_entries e ON e.id = l.entry_id
         WHERE e.tenant_id = t.id AND e.status IN ('posted', 'reversed')
           AND l.account_id IN (SELECT pa.gl_account_id FROM public.tenant_posting_accounts pa WHERE pa.tenant_id = t.id AND pa.role_code = 'AP_PAYABLE'
                                UNION SELECT sl.gl_account_id FROM public.posting_account_set_lines sl WHERE sl.tenant_id = t.id AND sl.role_code = 'AP_PAYABLE'))
       AS compte_fournisseur
  FROM public.tenants t
 WHERE t.id IN (SELECT DISTINCT p.tenant_id FROM public.payments p JOIN rattrapage_reglements r ON r.reglement = p.id);

SELECT (:'appliquer' = 'oui') AS enregistrer \gset
SELECT CASE WHEN :'appliquer' = 'oui' THEN 'ENREGISTRÉ' ELSE 'SIMULATION : rien n''est enregistré (-v appliquer=oui pour enregistrer)' END AS mode;
\if :enregistrer
COMMIT;
\else
ROLLBACK;
\endif
