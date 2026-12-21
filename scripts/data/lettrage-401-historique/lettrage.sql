-- Lettrage du compte fournisseur (401) des factures DÉJÀ soldées avant V391.
--
-- V391 lettre automatiquement une facture fournisseur quand elle devient soldée. Le rattrapage de l'historique a été
-- retiré de la migration (répétition sur Supabase du 20/12/2026) : il modifie des écritures réelles (code de lettrage
-- des lignes 401), et le contrôle de module GL le refusait en migration sur Supabase (aucun utilisateur, postgres non
-- superutilisateur). Il passe donc par ce script, simulé d'abord, appliqué sur décision du propriétaire.
--
-- SIMULATION PAR DÉFAUT : tout se passe dans une transaction annulée à la fin. Pour enregistrer réellement :
--
--   psql "$URL" -v appliquer=oui [-v societe=<uuid>] -f scripts/data/lettrage-401-historique/lettrage.sql
--
-- À lancer en propriétaire du schéma. Mêmes règles que V391 : seules les sociétés dont le paramètre « lettrage
-- automatique » (ap_general_settings.auto_lettering) n'est pas désactivé ; letter_ap_invoice ne lettre que lorsque les
-- lignes 401 de la facture, de ses règlements, imputations d'avance et avoir entièrement imputé s'équilibrent
-- EXACTEMENT ; sinon la facture reste non lettrée et le rapport le dit. Rien d'autre n'est modifié.
\set ON_ERROR_STOP on
\if :{?appliquer}
\else
  \set appliquer non
\endif
\if :{?societe}
\else
  \set societe ''
\endif

BEGIN;
SELECT set_config('qerp.lettrage_societe', :'societe', true) IS NOT NULL AS parametre_lu;

-- Hors superutilisateur (Supabase), le contrôle de module n'admet un appel sans utilisateur que sous service_role :
-- c'est un traitement interne, pas un appel d'un utilisateur. letter_ap_invoice reste SECURITY DEFINER.
SELECT NOT rolsuper AS changer_role FROM pg_catalog.pg_roles WHERE rolname = session_user \gset
\if :changer_role
  SET LOCAL ROLE service_role;
\endif

CREATE TEMP TABLE lettrage_401 (societe text, facture text, date_facture date, lettrage text) ON COMMIT DROP;

DO $$
DECLARE
  _i record;
  _filtre text := NULLIF(current_setting('qerp.lettrage_societe'), '');
  _code text;
BEGIN
  FOR _i IN
    SELECT i.id, i.invoice_number, i.invoice_date, t.name AS societe
      FROM public.ap_invoices i
      JOIN public.tenants t ON t.id = i.tenant_id
     WHERE i.status = 'paid'
       AND coalesce((SELECT s.auto_lettering FROM public.ap_general_settings s WHERE s.tenant_id = i.tenant_id), true)
       AND (_filtre IS NULL OR i.tenant_id = _filtre::uuid)
     ORDER BY i.tenant_id, i.invoice_date, i.created_at, i.id
  LOOP
    _code := public.letter_ap_invoice(_i.id);
    INSERT INTO lettrage_401 VALUES (_i.societe, _i.invoice_number, _i.invoice_date, coalesce(_code, '(non lettrée)'));
  END LOOP;
END $$;

\echo '=== Factures soldées examinées ==='
SELECT societe, count(*) AS factures, count(*) FILTER (WHERE lettrage <> '(non lettrée)') AS lettrees,
       count(*) FILTER (WHERE lettrage = '(non lettrée)') AS non_lettrees
  FROM lettrage_401 GROUP BY societe ORDER BY societe;
\echo '=== Détail des factures non lettrées (lignes 401 non équilibrées, ou déjà lettrées, ou sans écriture) ==='
SELECT societe, facture, date_facture FROM lettrage_401 WHERE lettrage = '(non lettrée)' ORDER BY societe, date_facture;

SELECT (:'appliquer' = 'oui') AS enregistrer \gset
\if :enregistrer
  COMMIT;
  \echo 'ENREGISTRÉ.'
\else
  ROLLBACK;
  \echo 'SIMULATION : rien n''a été enregistré. Relancer avec -v appliquer=oui pour enregistrer.'
\endif
