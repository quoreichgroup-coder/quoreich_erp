-- Reprise des transferts de stock antérieurs à V166 (mouvements sans référence de transfert).
--
-- Depuis V166, la clôture mensuelle du stock exige que chaque transfert soit une paire traçable :
-- une sortie et une entrée de même article, même date, quantités opposées, reliées par
-- reference_type = 'stock_transfer' et un reference_id commun. Les transferts enregistrés avant V166
-- ont ces deux mouvements, créés dans la même transaction (created_at identique), mais aucune
-- référence commune : la clôture est refusée (« historique des transferts sans paire traçable »).
--
-- Ce script relie UNIQUEMENT les paires sans ambiguïté : même société, même article, même date,
-- même created_at, exactement une sortie et une entrée, quantités opposées. Aucune quantité, aucun
-- coût ni aucun montant n'est créé ou modifié. Tout autre cas est signalé et laissé tel quel, pour
-- une décision du responsable de la société.
--
-- SIMULATION PAR DÉFAUT : la transaction est annulée à la fin ; rien n'est enregistré.
--   psql "$URL" -v societe=<uuid> -f scripts/data/reprise-transferts-stock/reprise.sql
-- Pour enregistrer, après accord du responsable de la société :
--   psql "$URL" -v societe=<uuid> -v appliquer=oui -f scripts/data/reprise-transferts-stock/reprise.sql
-- La société est obligatoire : la reprise se décide société par société.
\set ON_ERROR_STOP on
\if :{?appliquer}
\else
  \set appliquer non
\endif
\if :{?societe}
\else
  \echo 'Indiquez la société : -v societe=<uuid>'
  \quit
\endif

BEGIN;
SELECT set_config('qerp.reprise_societe', :'societe', true) IS NOT NULL AS parametre_lu;

CREATE TEMP TABLE reprise_groupes ON COMMIT DROP AS
SELECT m.tenant_id, m.item_id, m.movement_date, m.created_at,
       count(*) AS mouvements,
       count(*) FILTER (WHERE m.movement_type = 'transfer_out') AS sorties,
       count(*) FILTER (WHERE m.movement_type = 'transfer_in') AS entrees,
       sum(m.quantity) AS solde,
       array_agg(m.id) AS ids
  FROM public.stock_movements m
 WHERE m.tenant_id = current_setting('qerp.reprise_societe')::uuid
   AND m.status = 'posted'
   AND m.movement_type IN ('transfer_out', 'transfer_in')
   AND (m.reference_type IS DISTINCT FROM 'stock_transfer' OR m.reference_id IS NULL)
 GROUP BY m.tenant_id, m.item_id, m.movement_date, m.created_at;

CREATE TEMP TABLE reprise_resultat ON COMMIT DROP AS
SELECT g.*, (g.mouvements = 2 AND g.sorties = 1 AND g.entrees = 1 AND g.solde = 0) AS appariable,
       gen_random_uuid() AS transfert
  FROM reprise_groupes g;

UPDATE public.stock_movements m
   SET reference_type = 'stock_transfer', reference_id = r.transfert
  FROM reprise_resultat r
 WHERE r.appariable AND m.id = ANY (r.ids);

\echo 'Paires reliées et cas laissés en l''état, par article :'
SELECT i.code AS article,
       count(*) FILTER (WHERE r.appariable) AS paires_reliees,
       count(*) FILTER (WHERE NOT r.appariable) AS groupes_a_examiner
  FROM reprise_resultat r JOIN public.items i ON i.id = r.item_id
 GROUP BY i.code ORDER BY i.code;

\echo 'Cas laissés en l''état (à décider par le responsable) :'
SELECT i.code AS article, r.movement_date, r.created_at, r.mouvements, r.sorties, r.entrees, r.solde
  FROM reprise_resultat r JOIN public.items i ON i.id = r.item_id
 WHERE NOT r.appariable ORDER BY i.code, r.movement_date;

\echo 'Contrôle : mouvements de transfert encore sans paire traçable dans la société'
SELECT count(*) AS restants
  FROM public.stock_movements m
 WHERE m.tenant_id = current_setting('qerp.reprise_societe')::uuid AND m.status = 'posted'
   AND m.movement_type IN ('transfer_out', 'transfer_in')
   AND (m.reference_type IS DISTINCT FROM 'stock_transfer' OR m.reference_id IS NULL);

SELECT (:'appliquer' = 'oui') AS enregistre \gset
\if :enregistre
  COMMIT;
  \echo 'Reprise ENREGISTRÉE.'
\else
  ROLLBACK;
  \echo 'SIMULATION : rien n''a été enregistré. Relancez avec -v appliquer=oui après accord.'
\endif
