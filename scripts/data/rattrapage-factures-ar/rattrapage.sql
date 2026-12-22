-- Rattrapage des factures clients émises SANS écriture comptable (audit 54, constat CL-8).
--
-- Constat du 21/12/2026 en production (lecture seule) : chez ROXGOLD SANGO, la facture INV-MMI2DRA9 du 08/03/2026
-- (750 000) est soldée, son règlement est comptabilisé, mais la vente ne l'est pas. Le compte clients est donc
-- créditeur de 750 000 de trop : 4110 = −1 500 000 pour un sous-registre de −750 000.
--
-- SIMULATION PAR DÉFAUT : tout se passe dans une transaction annulée à la fin. Pour enregistrer réellement :
--
--   psql "$URL" -v appliquer=oui -v societe=<uuid> -f scripts/data/rattrapage-factures-ar/rattrapage.sql
--
-- À lancer en propriétaire du schéma. L'écriture reprend on_ar_invoice_posted (V155) : débit du compte clients
-- (jeu de comptes du client, V105), crédit des ventes par compte et de la TVA par compte, analytique de la facture.
-- Datée de la facture, origine « ar_invoice » (journal VT). Une période close la refuse : la facture est alors
-- signalée et laissée telle quelle. Une facture en devise n'est pas traitée ici : elle est signalée.
-- Le script ne touche ni la facture (montants, statut) ni ses règlements. Si la facture est soldée et que le
-- lettrage automatique est actif, elle est ensuite lettrée.
\set ON_ERROR_STOP on
\if :{?appliquer}
\else
  \set appliquer non
\endif
\if :{?societe}
\else
  \set societe ''
\endif

SELECT (:'appliquer' = 'oui' AND :'societe' = '') AS societe_manquante \gset
\if :societe_manquante
  \echo 'REFUSÉ : -v appliquer=oui exige -v societe=<uuid>.'
  \quit
\endif

BEGIN;
SELECT set_config('qerp.rattrapage_societe', :'societe', true) IS NOT NULL AS parametre_lu;

CREATE TEMP TABLE rattrapage_factures (societe text, facture text, date_facture date, montant numeric,
                                       ecriture text, resultat text, entry_id uuid) ON COMMIT DROP;

DO $$
DECLARE
  _i public.ar_invoices%ROWTYPE; _societe text;
  _filtre text := NULLIF(current_setting('qerp.rattrapage_societe'), '');
  _ar uuid; _rev uuid; _vat uuid; _has_lines boolean; _entry uuid; _line uuid; _g record; _piece text; _lettre text;
BEGIN
  FOR _i IN
    SELECT i.* FROM public.ar_invoices i
     WHERE i.journal_entry_id IS NULL AND i.status NOT IN ('draft', 'cancelled')
       AND (_filtre IS NULL OR i.tenant_id = _filtre::uuid)
     ORDER BY i.tenant_id, i.invoice_date, i.created_at
  LOOP
    SELECT name INTO _societe FROM public.tenants WHERE id = _i.tenant_id;
    IF _i.currency IS NOT NULL OR _i.total <= 0 THEN
      INSERT INTO rattrapage_factures VALUES (_societe, _i.invoice_number, _i.invoice_date, _i.total, NULL,
        'signalé : facture en devise ou de montant nul, à traiter à la main', NULL);
      CONTINUE;
    END IF;
    BEGIN
      _has_lines := EXISTS (SELECT 1 FROM public.ar_invoice_lines WHERE invoice_id = _i.id);
      _ar := public.require_posting_account(_i.tenant_id, 'AR_RECEIVABLE', public.customer_account_set(_i.customer_id));
      _rev := public.posting_account_for(_i.tenant_id, 'SALES_REVENUE', public.customer_account_set(_i.customer_id));
      _vat := public.posting_account(_i.tenant_id, 'VAT_OUTPUT');
      PERFORM public.assert_fiscal_period_open(_i.tenant_id, _i.invoice_date, 'AR');

      INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
      VALUES (_i.tenant_id, 'JE-AR-' || to_char(_i.invoice_date, 'YYYYMMDD') || '-' || substr(_i.id::text, 1, 8) || '-R',
              _i.invoice_date, 'AR Invoice: ' || _i.invoice_number || ' (rattrapage)', 'ar_invoice', 'draft', _i.created_by)
      RETURNING id INTO _entry;
      INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
      VALUES (_entry, _ar, _i.total, 0, 'DR Clients');

      IF _has_lines THEN
        FOR _g IN SELECT COALESCE(l.revenue_account_id, _rev) AS account, SUM(l.net_amount) AS amount
                    FROM public.ar_invoice_lines l WHERE l.invoice_id = _i.id
                   GROUP BY 1 HAVING SUM(l.net_amount) <> 0 ORDER BY 1 LOOP
          IF _g.account IS NULL THEN RAISE EXCEPTION 'Rôle Ventes non paramétré' USING ERRCODE = 'QG001'; END IF;
          INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
          VALUES (_entry, _g.account, 0, _g.amount, 'CR Ventes HT') RETURNING id INTO _line;
          PERFORM public.impute_ar_revenue_line(_line, _i);
        END LOOP;
        FOR _g IN SELECT COALESCE(t.gl_account_id, _vat) AS account, SUM(l.tax_amount) AS amount
                    FROM public.ar_invoice_lines l LEFT JOIN public.tax_codes t ON t.id = l.tax_code_id
                   WHERE l.invoice_id = _i.id AND l.tax_amount > 0 GROUP BY 1 ORDER BY 1 LOOP
          IF _g.account IS NULL THEN RAISE EXCEPTION 'Rôle TVA collectée non paramétré' USING ERRCODE = 'QG001'; END IF;
          INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
          VALUES (_entry, _g.account, 0, _g.amount, 'CR TVA collectée');
        END LOOP;
      ELSE
        IF _rev IS NULL THEN RAISE EXCEPTION 'Rôle Ventes non paramétré' USING ERRCODE = 'QG001'; END IF;
        INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
        VALUES (_entry, _rev, 0, _i.subtotal, 'CR Ventes HT') RETURNING id INTO _line;
        PERFORM public.impute_ar_revenue_line(_line, _i);
        IF COALESCE(_i.tax_amount, 0) > 0 THEN
          IF _vat IS NULL THEN RAISE EXCEPTION 'Rôle TVA collectée non paramétré' USING ERRCODE = 'QG001'; END IF;
          INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
          VALUES (_entry, _vat, 0, _i.tax_amount, 'CR TVA collectée');
        END IF;
      END IF;

      UPDATE public.journal_entries SET status = 'posted', posted_by = _i.created_by, posted_at = now() WHERE id = _entry;
      UPDATE public.ar_invoices SET journal_entry_id = _entry WHERE id = _i.id;
      SELECT piece_number INTO _piece FROM public.journal_entries WHERE id = _entry;
      _lettre := NULL;
      IF _i.status = 'paid' AND to_regprocedure('public.letter_ar_invoice(uuid)') IS NOT NULL THEN
        EXECUTE 'SELECT public.letter_ar_invoice($1)' INTO _lettre USING _i.id;
      END IF;
      INSERT INTO rattrapage_factures VALUES (_societe, _i.invoice_number, _i.invoice_date, _i.total, _piece,
        'écriture passée' || coalesce(', facture lettrée ' || _lettre, ''), _entry);
    EXCEPTION WHEN OTHERS THEN
      INSERT INTO rattrapage_factures VALUES (_societe, _i.invoice_number, _i.invoice_date, _i.total, NULL,
        'refusé : ' || SQLERRM, NULL);
    END;
  END LOOP;
END $$;

\pset footer off
\echo '== Factures traitées =='
SELECT societe, facture, date_facture, montant, ecriture, resultat FROM rattrapage_factures ORDER BY societe, date_facture, facture;

\echo '== Écriture proposée =='
SELECT e.piece_number, e.entry_date, g.code, g.name, l.debit, l.credit
  FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id JOIN public.gl_accounts g ON g.id = l.account_id
 WHERE e.id IN (SELECT entry_id FROM rattrapage_factures WHERE entry_id IS NOT NULL)
 ORDER BY e.piece_number, l.debit DESC;

\echo '== Comptes clients et sous-registre après rattrapage (par société concernée) =='
SELECT t.name AS societe,
       (SELECT coalesce(sum(i.total - i.amount_paid), 0) FROM public.ar_invoices i
         WHERE i.tenant_id = t.id AND i.status NOT IN ('draft', 'cancelled'))
       - (SELECT coalesce(sum(c.total - c.amount_allocated - c.amount_refunded), 0) FROM public.ar_credit_notes c
         WHERE c.tenant_id = t.id) AS sous_registre,
       (SELECT coalesce(sum(l.debit - l.credit), 0) FROM public.journal_lines l
          JOIN public.journal_entries e ON e.id = l.entry_id
         WHERE e.tenant_id = t.id AND e.status IN ('posted', 'reversed')
           AND l.account_id IN (SELECT pa.gl_account_id FROM public.tenant_posting_accounts pa WHERE pa.tenant_id = t.id AND pa.role_code = 'AR_RECEIVABLE'
                                UNION SELECT sl.gl_account_id FROM public.posting_account_set_lines sl WHERE sl.tenant_id = t.id AND sl.role_code = 'AR_RECEIVABLE'))
       AS compte_clients
  FROM public.tenants t
 WHERE t.name IN (SELECT societe FROM rattrapage_factures);

SELECT (:'appliquer' = 'oui') AS enregistrer \gset
SELECT CASE WHEN :'appliquer' = 'oui' THEN 'ENREGISTRÉ' ELSE 'SIMULATION : rien n''est enregistré (-v appliquer=oui pour enregistrer)' END AS mode;
\if :enregistrer
COMMIT;
\else
ROLLBACK;
\endif
