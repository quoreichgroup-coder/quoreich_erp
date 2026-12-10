# 43 — Audit de l'état de livraison (9 décembre 2026)

Relevé fait le 9 décembre 2026 sur le dépôt, GitHub, la base sur site `qerp` et le projet Supabase
`ymomubgdhufwtbsqqnas`. Chaque constat cite sa source. Aucun code n'a été modifié pour cet audit.

## 1. Synthèse

| Niveau | Constat | Action proposée |
|---|---|---|
| **Critique** | Le nuage contient 4 migrations immobilisations qui ne sont **pas dans `main`** (§4). | Fusionner `module/immobilisations` dans `main` avant toute autre migration nuage, ou documenter l'écart. |
| **Critique** | Avis npm critique `cross-spawn` : la PR #27 qui le corrige n'a **aucun contrôle CI lancé** (§3). | Relancer la CI de #27, puis la fusionner en premier. |
| Élevé | La base sur site `qerp` est en **V203**, `main` s'arrête à **V185** (§5). | Rebâtir l'API sur site depuis `main` une fois les branches achats fusionnées. |
| Élevé | Cinq branches actives sans PR ouverte ou très en retard sur `main` (§2). | Une PR par branche de module, rebasée sur `main`. |
| Élevé | 30 fichiers modifiés non commités (immobilisations) dans l'arbre partagé de `module/stocks` (§6). | La session immobilisations doit les commiter sur sa propre branche. |
| Moyen | 3 avis npm *high* (dompurify, ws, zod) sans correctif en cours (§3). | PR dédiée après #27. |
| Moyen | 4 points ouverts de la revue V170 / V180 non traités (§7). | Lot de corrections stocks. |
| Faible | Le front sur site (8085) ne répond pas ; l'API (8093) est saine (§5). | Relancer à la demande. |

## 2. Dépôt et branches

Source : `git fetch`, `gh pr list`, `git rev-list --left-right --count origin/main...<branche>`.

`main` = `7cbcd13` (fusion de la PR #24, 4 décembre). Fusionnées depuis le dernier point :
#21 (stocks), #18 (stabilisation V156–V166), #19 (RH stabilisation), #24 (RH parcours 95).

| Branche | Dernière migration | Retard / avance sur `main` | PR | CI de la PR |
|---|---|---|---|---|
| `module/stocks` | V180 | 1 en retard / 1 en avance | #22 (manuel /docs) | 4/4 vertes |
| `module/achats-fournisseurs` | V204 | 2 / 8 | #23 | 4/4 vertes |
| `module/achats-tec` | V205 | 2 / 12 | #26 (vers achats-fournisseurs) | 4/4 vertes |
| `module/rh-paie` | V220 | 0 / 8 | **aucune** | — |
| `module/immobilisations` | V209 | **32 en retard** / 7 | **aucune** | — |
| `fix/audit-cross-spawn` | V185 | — | #27 | **aucun contrôle lancé** |

Dépendabot : #25 (actions) verte ; #20 (npm mineures) **rouge** sur l'étape « Budget du premier
écran » du job Client web ; #17 (Gotenberg 9.10.3) verte, ouverte depuis le 1er décembre.

Risque de numérotation : les branches occupent V186–V188 et V200–V205 (achats), V206–V209
(immobilisations), jusqu'à V220 (RH). Les fusions devront garder des numéros distincts et des
jumeaux identiques (`npm run db:check-twins`).

## 3. Intégration continue et dépendances

- `main` : dernière CI de code le 4 décembre (verte). Les parcours nocturnes du 8 et du 9 décembre
  sont verts sur `7cbcd13`.
- `npm audit` sur l'arbre courant : **1 critique, 3 high, 13 moderate**.
  - critique : `cross-spawn` (transitive, correctif disponible) — objet de #27 ;
  - high : `dompurify`, `ws` (transitives), `zod` (directe), correctifs disponibles.
- D'après la description de #27, la porte « avis critiques npm » du job Client web refuse toute
  PR tant que `cross-spawn` n'est pas corrigé. Les contrôles de #27 n'ont pas démarré
  (`statusCheckRollup` vide) : la PR ne peut pas être fusionnée en l'état.

## 4. Nuage (Supabase `ymomubgdhufwtbsqqnas`)

Source : `qerp_deploy.applied_migrations` lu en lecture seule par le pooler de transactions.

- 172 migrations au registre ; **toutes celles de `main` y sont**.
- 4 migrations appliquées le 5 décembre ne sont **pas dans `main`**, seulement dans
  `module/immobilisations` :
  - `20261205100000_assets_read_models.sql`
  - `20261205110000_assets_acquisition.sql`
  - `20261205120000_assets_disposal_posting_relation.sql`
  - `20261205130000_assets_locations.sql`
- Conséquence : le schéma de production est en avance sur la branche protégée. Une
  modification de ces fichiers sur la branche serait refusée par `deploy-supabase.sh`
  (empreinte SHA-256 différente). Un front construit depuis `main` tourne sur un schéma
  qu'il ne connaît pas.
- Non vérifié dans cet audit : déploiement des fonctions `document-render` et `ar-dunning`, et
  secrets SMTP (la CLI Supabase n'est pas authentifiée dans cette session).

## 5. Sur site (développement partagé)

Source : `docker ps`, `docker logs qerp-dev-api`, `flyway_schema_history` de `qerp`.

- `qerp-dev-postgres` et `qerp-dev-api` : sains. `GET /actuator/health` → `UP`.
- Base `qerp` : version **203**, 190 migrations, 0 échec. Appliquées depuis V165 :
  V165–V188 et V200–V203 (achats).
- Au redémarrage du 9 décembre 06:11, Flyway a validé 190 migrations, sans rien appliquer.
- Catalogue des droits : 160 codes.
- CORS : 8081 et 8085. Le réglage provisoire `SPRING_FLYWAY_IGNORE_MIGRATION_PATTERNS` n'apparaît
  plus dans l'environnement du conteneur.
- Front 8085 : ne répond pas (arrêté faute de mémoire le 4 décembre).
- Autres conteneurs QERP actifs : `qerp-rh-mvp-e2e-api`, `qerp-rh-v218-pg`,
  `qerp-rh-mvp-test-pg`, `qerp-assets209-stage-db`, `qerp-pdf-gotenberg-1`. Ils pèsent sur la
  mémoire de la machine (cf. CLAUDE.md, « Workstation memory »).

Écart : la base partagée contient V186–V203 qui ne sont pas dans `main`. Le plan convenu
(rebâtir l'API sur site depuis `main`) n'est réalisable qu'après fusion des branches achats.

## 6. Arbre de travail partagé

`module/stocks` est extrait dans le répertoire principal. Il contient **30 fichiers modifiés
non commités** (+1 401 / −997 lignes), surtout immobilisations (`AssetsController`,
`ImmobilisationsIT`, pages `Assets*`, `FixedAssets.tsx`) et comptes fournisseurs
(`use-ap-data.ts`, `APTransactions.tsx`). Ils viennent d'une autre session.

Risque : un `git checkout` ou `git stash` d'une session efface ou mélange le travail d'une autre.
Les documents non suivis `docs/audit-erp/40`, `41`, `42` et les dossiers `docs/impove/MVP_*` sont
dans la même situation.

## 7. Points ouverts de la revue stocks (V170 / V180)

Relevés lors de la revue de qerp-68, toujours présents dans `main` (non corrigés à ce jour) :

1. `save_document_draft` (PO) accepte un `requisition_line_id` sans vérifier l'état de la
   demande (V170, l. 623).
2. Le déclencheur V180 revérifie le prix à chaque UPDATE de ligne.
3. `unit_price = 0` est signalé « à confirmer » (V170, l. 20) : conforme à la règle du
   propriétaire, à documenter plutôt qu'à corriger.
4. Le statut AP `pending` est accepté par `save_document_draft` (V170, l. 650).

## 8. Ordre de fusion recommandé

1. Relancer la CI de **#27** (`cross-spawn`) et la fusionner : elle débloque les autres PR.
2. **#22** (manuel stocks) et **#25** (actions) : vertes, sans migration.
3. **#23** puis **#26** (achats V186–V205), après rebase sur `main`.
4. `module/immobilisations` : rebase sur `main` (32 commits de retard), PR, CI verte. Cela
   régularise les 4 migrations déjà en nuage.
5. `module/rh-paie` (jusqu'à V220) : PR après les précédentes.
6. Rebâtir l'API et le front sur site depuis `main`, puis vérifier que `qerp` et le nuage sont
   au même numéro.
7. Traiter #20 (rouge sur le budget du premier écran) et les avis *high*.

Chaque fusion dans `main` et chaque déploiement nuage restent soumis à l'accord du propriétaire.

## 9. Périmètre d'intégration du lot stocks : respecté

Référence : le manifeste de Codex
`output/stocks-catalogue-implementation/integration-manifest.json` (166 fichiers, statuts
`safe_addition`, `safe_change`, `already_identical`, `conflict_requires_three_way_review`) et les
décisions de `decisions.md` (catalogue, parcours de stock, garde du matériel ; Production et
Maintenance complètes différées).

Chaque fichier a été comparé à `origin/main` (fins de ligne normalisées) :

| Résultat | Fichiers |
|---|---|
| Identique au manifeste | 147 |
| Différent, pour une raison connue | 19 |
| Absent de `main` | **0** |

Raisons des 19 écarts, toutes postérieures au manifeste :

- **corrections de revue** (`83b8396`) : V170 (`saved_line_id`), `DocumentItemPricesIT`,
  `ReplenishmentScopeDatabaseIT`, V180 ;
- **règle d'isolation** : V171 et son jumeau se terminent par
  `SELECT public.install_tenant_isolation_triggers();`, que le manifeste n'avait pas ;
- **recette e2e et formatage français** (`fc46b5e`) : `Replenishment.tsx`,
  `InventoryTransactions.tsx` (« Exporter les lignes »), `ReplenishmentScope.test.tsx`,
  `catalogue-operations.spec.ts` ;
- **3 conflits prévus**, résolus à la fusion : `qerp-api.json`, `qerp-schema.ts`,
  `SchemaMigrationIT` ;
- **travaux d'autres sessions**, notés `already_identical` dans le manifeste : trésorerie
  (`TreasuryController`, `TreasuryMasterData.tsx`, `tresorerie-responsive.spec.ts`), README.

Décisions du lot vérifiées dans `main` :

- les liens CRM historiques restent en attente de confirmation par l'administrateur
  (`review_crm_conversion_link`, V172), avec la note de mise à niveau dans le README.

Reste hors périmètre, comme décidé :

- Production et Maintenance complètes ;
- les 4 points du §7.

La copie isolée de Codex (234 Mo, `output/`, ignorée par git) est conservée selon la
décision 18. Elle peut être archivée puis supprimée : tout son contenu est dans `main`.

## 10. Limites de cet audit

- Pas de rejeu local des tests (lint, Vitest, Maven, Playwright) : l'état des tests vient des CI
  GitHub listées ci-dessus.
- Pas de vérification fonctionnelle de l'interface ce jour (front 8085 arrêté).
- Fonctions Edge et secrets du nuage non vérifiés.
