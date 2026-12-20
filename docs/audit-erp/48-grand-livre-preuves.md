# Grand livre : dossier de preuves du tutoriel (WP30)

Ce dossier relève ce qui a été exécuté et observé. Il ne vaut pas recette du propriétaire, et le Scope Freeze n'est pas
prononcé.

## Sur site (API Java + PostgreSQL) : VÉRIFIÉ le 20/12/2026

| Élément | Valeur observée |
|---|---|
| Code | branche `feature/gl/documentation` (PR #76, empilée sur #73), tutoriel tel que commité après `25d9034` |
| Schéma | Flyway, dernière migration appliquée : V369 « grand livre concordance des reprises fournisseurs » |
| Pile | `docker compose -p qerp-tuto -f infra/compose.dev.yml -f tests/e2e/tutoriel/compose.tutoriel.yml up -d --build --wait postgres gotenberg api` : 3 conteneurs sains |
| Parcours | `E2E_TUTORIEL=1 E2E_SUR_SITE_PORT=8183 E2E_API_URL=http://localhost:8190 npx playwright test -c playwright.sur-site.config.ts --project tutoriel-grand-livre` : **9 réussis en 4,8 min**, aucune requête vers Supabase, aucune réponse ≥ 500, aucune erreur de page |
| Société | « Tutoriel GL 261220105312 » |

Relecture de la base après le parcours :

| Pièce | Date | Origine | État |
|---|---|---|---|
| `OD-2024-000001` (`AN-20241231`) | 31/12/2024 | `opening_balance` | comptabilisée |
| `OD-2025-000001` à `000003` | 31/01, 10/02, 20/02/2025 | `manual` | comptabilisées |
| `VT-2025-000001` | 15/03/2025 | `ar_invoice` | comptabilisée |
| `AC-2025-000001` | 10/04/2025 | `ap_invoice` | comptabilisée |
| `OD-2025-000004` | 30/04/2025 | `vat_settlement` | comptabilisée |
| `OD-2025-000005` (`CLO-2025`) | 31/12/2025 | `year_end_result` | comptabilisée |

| Contrôle | Valeur |
|---|---|
| Exercice 2025 | clos, résultat 2 300 000,00 |
| Exercice 2026 | ouvert |
| Périodes de module 2025 clôturées | 108 sur 108 (12 mois × 9 modules) |
| Déclaration de TVA mars-avril (vérifiée à l'écran) | collectée 180 000, déductible 72 000, due 108 000, gelée |
| À-nouveaux 2026 (vérifiés par le parcours) | 521 = 5 200 000 D ; 571 = 1 500 000 D ; 411 = 1 180 000 D ; 101 = 5 000 000 C ; 401 = 472 000 C ; 4441 = 108 000 C ; 131 = 2 300 000 C ; 4431 et 4452 soldés ; total 7 880 000 / 7 880 000 |

Captures d'écran : jointes à chaque étape du rapport Playwright (`npx playwright show-report`), non versionnées.

Exécutions précédentes : sans l'étape TVA, 8/8 trois fois (3,4 à 3,5 min), dont une avec les commandes du guide telles
qu'écrites.

## Nuage (Supabase) : NON VÉRIFIÉ

V360 à V369 ne sont pas déployées sur le projet Supabase. Le déploiement demande l'accord explicite du propriétaire.
Une fois l'accord donné, il faut déployer, rejouer le cas sur le front en mode nuage, puis compléter ce dossier.

## Anomalies relevées

Voir `docs/guides/tutoriel-grand-livre.md` § 4. A1 demande une décision du propriétaire : clôturer une période exige les
modules Trésorerie et Gestion des stocks actifs.
