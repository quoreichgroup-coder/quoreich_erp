# Grand livre : dossier de preuves du tutoriel (WP30)

Ce dossier relève ce qui a été exécuté et observé. Il ne vaut pas recette du propriétaire, et le Scope Freeze n'est pas
prononcé.

## Sur site (API Java + PostgreSQL) : VÉRIFIÉ le 20/12/2026

| Élément | Valeur observée |
|---|---|
| Code | branche `feature/gl/documentation` (PR #76, empilée sur #73), tutoriel en 13 étapes (TVA, trésorerie, stock, états financiers et lots compris) |
| Schéma | Flyway, dernière migration appliquée : V369 « grand livre concordance des reprises fournisseurs » |
| Pile | `docker compose -p qerp-tuto -f infra/compose.dev.yml -f tests/e2e/tutoriel/compose.tutoriel.yml up -d --build --wait postgres gotenberg api` : 3 conteneurs sains |
| Parcours | `E2E_TUTORIEL=1 E2E_SUR_SITE_PORT=8183 E2E_API_URL=http://localhost:8190 npx playwright test -c playwright.sur-site.config.ts --project tutoriel-grand-livre` : **13 réussis en 12,7 min**, aucune requête vers Supabase, aucune réponse ≥ 500, aucune erreur de page |
| Société | « Tutoriel GL 261220150806 » |

Relecture de la base après le parcours :

| Pièce | Date | Origine | État |
|---|---|---|---|
| `OD-2024-000001` (`AN-20241231`) | 31/12/2024 | `opening_balance` | comptabilisée |
| `OD-2025-000001` à `000003` | 31/01, 10/02, 20/02/2025 | `manual` | comptabilisées |
| `VT-2025-000001` | 15/03/2025 | `ar_invoice` | comptabilisée |
| `AC-2025-000001` | 10/04/2025 | `ap_invoice` | comptabilisée |
| `OD-2025-000004` | 30/04/2025 | `vat_settlement` | comptabilisée |
| `BQ-2025-000001` | 15/05/2025 | `ar_receipt` | comptabilisée |
| `BQ-2025-000002` | 20/05/2025 | `ap_payment` | comptabilisée |
| `BQ-2025-000003` | 31/05/2025 | `treasury` (frais du relevé, 631) | comptabilisée |
| `OD-2025-000005` | 30/06/2025 | `stock_movement` (entrée de 100 à 1 000 : 311 / 6031) | comptabilisée |
| `OD-2025-000006` (`CLO-2025`) | 31/12/2025 | `year_end_result` | comptabilisée |

| Contrôle | Valeur |
|---|---|
| Exercice 2025 | clos, résultat 2 395 000,00 |
| Exercice 2026 | ouvert |
| Périodes de module 2025 clôturées | 108 sur 108 (12 mois × 9 modules) |
| Preuves de clôture du grand livre (`gl_close_evidence`) | janvier à mai : justification + clôture ; juin à décembre : clôture seule |
| Stock | article : 100 à 1 000 (100 000) dans le dépôt MAIN |
| Compte bancaire | 5 903 000,00 ; rapprochement au 31/05/2025 validé, solde banque 5 903 000,00 |
| États SYSCOHADA 2025 (vérifiés à l'écran) | compte de résultat : XB 3 000 000, XI 2 395 000 ; bilan au 31/12 : BT 7 403 000, BZ = DZ = 7 503 000, CJ 2 395 000 ; tableau des flux : ZA 6 500 000, ZH = ZK = 7 403 000, contrôles nuls |
| Lots (vérifiés à l'écran) | `LOT-VT-2025-03`, `LOT-AC-2025-04`, `LOT-BQ-2025-05` (3 pièces), « Période clôturée » |
| Déclaration de TVA mars-avril (vérifiée à l'écran) | collectée 180 000, déductible 72 000, due 108 000, gelée |
| À-nouveaux 2026 (vérifiés par le parcours) | 521 = 5 903 000 D ; 571 = 1 500 000 D ; 311 = 100 000 D ; 101 = 5 000 000 C ; 4441 = 108 000 C ; 131 = 2 395 000 C ; 411, 401, 4431, 4452 soldés ; total 7 503 000 / 7 503 000 |

Captures d'écran : jointes à chaque étape du rapport Playwright (`npx playwright show-report`), non versionnées.

Exécutions précédentes : 12/12 sans le stock (10,9 min) ; 11/11 sans les lots (10,4 min) ; 10/10 sans les états (12,6 min) ; 9/9 avec la TVA sans la trésorerie (4,8 min) ; sans la TVA, 8/8 trois fois (3,4 à 3,5 min), dont une avec les commandes du guide telles
qu'écrites.

## Nuage (Supabase) : NON VÉRIFIÉ

V360 à V369 ne sont pas déployées sur le projet Supabase. Le déploiement demande l'accord explicite du propriétaire.
Une fois l'accord donné, il faut déployer, rejouer le cas sur le front en mode nuage, puis compléter ce dossier.

## Anomalies relevées

A4 : sans le module « Centre de rapports », les états SYSCOHADA affichent « Modèle d'état inconnu » (modèles masqués par la règle d'accès du module). Le tutoriel active le module ; un message plus clair reste à décider.
A5 : le tableau des lots garde des en-têtes et un statut en anglais (« Batch ID », « Posted »).
Observation (relecture de `journal_batch_summary`) : le lot de reprise `LOT-OD-2024-12` reste « ouvert », car aucune période 2024 n'existe dans le calendrier (la reprise est datée de la veille du premier exercice). Les autres lots sont clôturés.

Voir `docs/guides/tutoriel-grand-livre.md` § 4. A1 (clôturer une période exige les modules Trésorerie et Gestion des stocks
actifs) : décision du propriétaire du 20/12/2026, activer les deux modules.
