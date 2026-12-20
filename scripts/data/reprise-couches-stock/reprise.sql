-- Reprise des couches de valorisation antérieures à V166 (origine et âge des couches transférées).
--
-- Avant V166, un transfert créait au dépôt d'arrivée une couche nouvelle (date du transfert,
-- origine « transfer »). Depuis V166, une couche transférée garde la date et l'origine de la couche
-- de départ, et la clôture mensuelle rejoue l'historique pour le vérifier : elle refuse
-- (« historique des couches, âges ou frais non rapproché ») tant que les couches restantes diffèrent
-- du rejeu.
--
-- Pour chaque article stocké de la société, ce script rejoue les mouvements comme
-- inventory_month_end_snapshot (V166), puis compare au stock de couches enregistré :
--   - déjà conforme : rien n'est fait ;
--   - mêmes quantités restantes par dépôt et par coût unitaire : seule la répartition par date et
--     origine diffère ; les couches restantes sont remplacées par celles du rejeu (les anciennes
--     gardent leur quantité d'entrée, leur reste passe à 0). Aucune quantité, aucun coût, aucune
--     valeur ne change ;
--   - sinon, ou si le rejeu échoue : l'article est signalé et laissé tel quel.
-- Prérequis : les transferts sont des paires traçables (scripts/data/reprise-transferts-stock).
--
-- SIMULATION PAR DÉFAUT : la transaction est annulée à la fin ; rien n'est enregistré.
--   psql "$URL" -v societe=<uuid> -f scripts/data/reprise-couches-stock/reprise.sql
-- Pour enregistrer, après accord du responsable de la société :
--   psql "$URL" -v societe=<uuid> -v appliquer=oui -f scripts/data/reprise-couches-stock/reprise.sql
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
CREATE TEMP TABLE reprise_couches(article text, resultat text) ON COMMIT DROP;

DO $$
DECLARE
  _tenant uuid := current_setting('qerp.reprise_societe')::uuid;
  _item record; _event record; _layer record; _remaining numeric; _take numeric; _qty numeric;
  _from uuid; _to uuid;
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS reprise_rejeu(id uuid DEFAULT gen_random_uuid(), origin uuid, warehouse uuid, qty numeric, cost numeric,
    layer_date date, created_at timestamptz, source_type text, source_id uuid) ON COMMIT DROP;
  CREATE TEMP TABLE IF NOT EXISTS reprise_paires(pair uuid) ON COMMIT DROP;
  FOR _item IN SELECT i.* FROM public.items i WHERE i.tenant_id = _tenant AND i.item_type = 'stock' ORDER BY i.code, i.id LOOP
    BEGIN
      TRUNCATE reprise_rejeu, reprise_paires;
      _qty := 0;
      -- Même rejeu que inventory_month_end_snapshot (V166) : mouvements validés et frais capitalisés.
      FOR _event IN
        SELECT m.movement_date AS event_date, m.created_at AS event_time, 0 AS kind, m.id, m.quantity, m.unit_cost,
          m.warehouse_id, m.reference_type, m.reference_id, NULL::uuid AS receipt_id, 0::numeric AS amount
          FROM public.stock_movements m WHERE m.tenant_id = _tenant AND m.item_id = _item.id AND m.status = 'posted'
        UNION ALL
        SELECT f.allocation_date, coalesce(j.created_at, f.created_at), 1, f.id, 0::numeric, 0::numeric, NULL::uuid, NULL::text, NULL::uuid,
          g.gr_id, sum(a.to_stock)
          FROM public.import_file_allocations a JOIN public.import_files f ON f.id = a.import_file_id JOIN public.gr_lines g ON g.id = a.gr_line_id
          LEFT JOIN public.journal_entries j ON j.id = f.allocation_entry_id AND j.tenant_id = _tenant
         WHERE a.tenant_id = _tenant AND a.item_id = _item.id AND a.to_stock > 0 AND f.status IN ('allocated', 'closed')
         GROUP BY f.id, f.allocation_date, j.created_at, f.created_at, g.gr_id
        ORDER BY event_date, event_time, kind, id, receipt_id
      LOOP
        IF _event.kind = 1 THEN
          UPDATE reprise_rejeu l SET cost = l.cost + _event.amount / (SELECT sum(x.qty) FROM reprise_rejeu x
              WHERE x.source_type = 'goods_receipt' AND x.source_id = _event.receipt_id AND x.qty > 0)
           WHERE l.source_type = 'goods_receipt' AND l.source_id = _event.receipt_id AND l.qty > 0;
        ELSIF _event.reference_type = 'stock_transfer' THEN
          IF NOT EXISTS (SELECT 1 FROM reprise_paires p WHERE p.pair = _event.reference_id) THEN
            SELECT m.warehouse_id INTO _from FROM public.stock_movements m WHERE m.tenant_id = _tenant AND m.item_id = _item.id
              AND m.reference_type = 'stock_transfer' AND m.reference_id = _event.reference_id AND m.movement_type = 'transfer_out';
            SELECT m.warehouse_id INTO _to FROM public.stock_movements m WHERE m.tenant_id = _tenant AND m.item_id = _item.id
              AND m.reference_type = 'stock_transfer' AND m.reference_id = _event.reference_id AND m.movement_type = 'transfer_in';
            _remaining := abs(_event.quantity);
            FOR _layer IN SELECT l.* FROM reprise_rejeu l WHERE l.qty > 0 AND l.warehouse IS NOT DISTINCT FROM _from
                ORDER BY l.layer_date, l.created_at, l.origin, l.id LOOP
              EXIT WHEN _remaining <= 0;
              _take := least(_remaining, _layer.qty);
              UPDATE reprise_rejeu SET qty = qty - _take WHERE id = _layer.id;
              INSERT INTO reprise_rejeu(origin, warehouse, qty, cost, layer_date, created_at, source_type, source_id)
                VALUES (_layer.origin, _to, _take, _layer.cost, _layer.layer_date, _layer.created_at, _layer.source_type, _layer.source_id);
              _remaining := _remaining - _take;
            END LOOP;
            IF _remaining > 0 THEN RAISE EXCEPTION 'transfert sans couche de départ suffisante'; END IF;
            INSERT INTO reprise_paires VALUES (_event.reference_id);
          END IF;
        ELSIF _event.quantity > 0 THEN
          IF _event.unit_cost IS NULL OR _event.unit_cost < 0 THEN RAISE EXCEPTION 'entrée sans coût'; END IF;
          _qty := _qty + _event.quantity;
          INSERT INTO reprise_rejeu(origin, warehouse, qty, cost, layer_date, created_at, source_type, source_id)
            VALUES (_event.id, _event.warehouse_id, _event.quantity, _event.unit_cost, _event.event_date, _event.event_time,
                    _event.reference_type, _event.reference_id);
        ELSIF _event.quantity < 0 THEN
          _remaining := -_event.quantity;
          FOR _layer IN SELECT l.* FROM reprise_rejeu l WHERE l.qty > 0 AND l.warehouse IS NOT DISTINCT FROM _event.warehouse_id
              ORDER BY l.layer_date, l.created_at, l.origin, l.id LOOP
            EXIT WHEN _remaining <= 0;
            _take := least(_remaining, _layer.qty);
            UPDATE reprise_rejeu SET qty = qty - _take WHERE id = _layer.id;
            _remaining := _remaining - _take;
          END LOOP;
          IF _remaining > 0 THEN RAISE EXCEPTION 'sortie sans stock suffisant dans le dépôt'; END IF;
          _qty := _qty + _event.quantity;
        END IF;
      END LOOP;

      -- Déjà conforme : même comparaison que la clôture.
      IF NOT EXISTS (
        WITH actual AS (SELECT l.warehouse_id AS warehouse, l.layer_date, l.source_type, l.source_id, round(l.cost_in, 12) AS cost, sum(l.qty_remaining) AS qty
            FROM public.stock_valuation_layers l WHERE l.tenant_id = _tenant AND l.item_id = _item.id AND l.qty_remaining > 0
            GROUP BY 1, 2, 3, 4, 5),
          replay AS (SELECT l.warehouse, l.layer_date, l.source_type, l.source_id, round(l.cost, 12) AS cost, sum(l.qty) AS qty
            FROM reprise_rejeu l WHERE l.qty > 0 GROUP BY 1, 2, 3, 4, 5)
        SELECT 1 FROM actual a FULL JOIN replay r ON a.warehouse IS NOT DISTINCT FROM r.warehouse AND a.layer_date = r.layer_date
          AND a.source_type IS NOT DISTINCT FROM r.source_type AND a.source_id IS NOT DISTINCT FROM r.source_id AND a.cost = r.cost
         WHERE a.qty IS DISTINCT FROM r.qty) THEN
        INSERT INTO reprise_couches VALUES (_item.code, 'déjà conforme');
        CONTINUE;
      END IF;

      -- Seule la répartition par date et origine peut différer : quantités par dépôt et coût identiques.
      IF EXISTS (
        WITH actual AS (SELECT l.warehouse_id AS warehouse, round(l.cost_in, 12) AS cost, sum(l.qty_remaining) AS qty
            FROM public.stock_valuation_layers l WHERE l.tenant_id = _tenant AND l.item_id = _item.id AND l.qty_remaining > 0 GROUP BY 1, 2),
          replay AS (SELECT l.warehouse, round(l.cost, 12) AS cost, sum(l.qty) AS qty FROM reprise_rejeu l WHERE l.qty > 0 GROUP BY 1, 2)
        SELECT 1 FROM actual a FULL JOIN replay r ON a.warehouse IS NOT DISTINCT FROM r.warehouse AND a.cost = r.cost
         WHERE a.qty IS DISTINCT FROM r.qty) THEN
        INSERT INTO reprise_couches VALUES (_item.code, 'laissé : quantités ou coûts par dépôt différents du rejeu');
        CONTINUE;
      END IF;

      UPDATE public.stock_valuation_layers SET qty_remaining = 0
       WHERE tenant_id = _tenant AND item_id = _item.id AND qty_remaining > 0;
      INSERT INTO public.stock_valuation_layers(tenant_id, item_id, warehouse_id, layer_date, qty_in, cost_in, qty_remaining, source_type, source_id, created_at)
        SELECT _tenant, _item.id, l.warehouse, l.layer_date, l.qty, l.cost, l.qty, l.source_type, l.source_id, l.created_at
          FROM reprise_rejeu l WHERE l.qty > 0;
      INSERT INTO reprise_couches VALUES (_item.code, 'couches remises selon l''historique');
    EXCEPTION WHEN raise_exception THEN
      INSERT INTO reprise_couches VALUES (_item.code, 'laissé : rejeu impossible (' || SQLERRM || ')');
    END;
  END LOOP;
END $$;

\echo 'Résultat par article :'
SELECT resultat, count(*) AS articles, string_agg(article, ', ' ORDER BY article) FILTER (WHERE resultat LIKE 'laissé%') AS articles_laisses
  FROM reprise_couches GROUP BY resultat ORDER BY resultat;

SELECT (:'appliquer' = 'oui') AS enregistre \gset
\if :enregistre
  COMMIT;
  \echo 'Reprise ENREGISTRÉE.'
\else
  ROLLBACK;
  \echo 'SIMULATION : rien n''a été enregistré. Relancez avec -v appliquer=oui après accord.'
\endif
