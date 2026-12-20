# Audit initial Production — lecture seule
Date : 2026-12-13. Statut : PARTIAL_CANDIDATE, non qualifié en exécution.

**Rapport historique de l’audit initial.** Le développement et les tests locaux ont ensuite été autorisés dans la conversation. L’état livré du 14 décembre est décrit dans [VS-01](LIVRAISON_VS01_ETAPE4.md), [VS-02, étapes 1 et 2](LIVRAISON_VS02_ETAPES1_2.md) et [le journal de session](SESSION_DEV_2026_12_14.md). Les constats ci-dessous restent ceux du checkout initial, pas ceux de l’aperçu actuel. Les sources originales manquantes et l’absence d’autorisation de déploiement ne sont pas levées par ces travaux locaux.

## Autorisation et périmètre
Gate A locale accordée dans cette conversation par « oui », après demande explicite : audit du dépôt local en lecture seule, sans tests ni modification applicative, rapports dans docs/impove/MVP_PP. Gate B = NOT_GRANTED. Cette autorisation ne constitue ni une réconciliation des Gates originales ni une autorisation de déployer.
Clarification utilisateur pendant l'audit : le module PP n'est pas encore implémenté. Les éléments réutilisables ci-dessous appartiennent aux autres domaines, jamais à un PP déjà livré.

Dépôt local QERP ; branche observée wip/codex-2026-12-10 ; commit e4fb23f19660165a69ec11ad1e9d3b10ee00537a. Aucun dépôt distant inspecté, aucune hypothèse de branche main retenue. Changements non suivis préexistants : dossiers Playwright, documents comptables, archives/audits et fichier nommé b.getAttribute('aria-label'). Aucun modifié. Git signale un fichier ignore global inaccessible ; la lecture du statut et du SHA a néanmoins abouti.

## Méthode et limites
Inventaire de fichiers et recherches statiques dans src, services/api/src/main, services/api/src/test, tests, .github et documentation ; lecture ciblée des fichiers cités. Recherche industrielle : production_order, manufacturing, work_center, bill_of_material, BOM, MRP, MPS, Gantt, downtime, OEE, stockpile, metallurgy, maintenance_order.
Aucune API appelée, base interrogée, application démarrée, migration appliquée, compilation ou suite de tests exécutée. Les fichiers de tests prouvent leur présence, pas leur réussite. Les absences sont bornées à ce checkout ; EQU360, CMMS, Reliability, Shutdown Planner et OEE Designer externes restent UNKNOWN.

## Architecture observée
- package.json : React/TypeScript/Vite, TanStack Query, Supabase, Radix et i18next déclarés.
- services/api/pom.xml:19 et :31 : Spring Boot et cible Java 25 ; dépendances PostgreSQL/Flyway et Testcontainers déclarées. Versions installées non vérifiées.
- src/api/client.ts:19 et src/lib/inventory-api.ts:12 : transport Java activable ou RPC Supabase ; la future extension doit couvrir les deux profils effectivement retenus.
- services/api/src/main/resources/module-catalog.json:1 : catalogue existant sans entrée PP. src/App.tsx:222 et :243 : routes Achats/Stocks, aucune route PP trouvée.
- Plus grand numéro de migration locale observé : V203__immobilisations_localisations.sql. Cela ne prouve ni continuité des versions ni déploiement ; ne pas réserver un numéro pour PP maintenant.

## Preuves réutilisables hors PP
| Preuve | Constat statique | Limite |
|---|---|---|
| services/api/src/main/resources/db/migration/V167__inventory_catalog.sql:18, :39, :55, :185 | Unités, catégories, modes purchased/manufactured/mixed, garde catalogue | Pas de profil industriel article/site ni de BOM |
| src/components/inventory-catalog/ItemCatalogueForm.tsx:121 | Mode d'approvisionnement exposé | Pas d'ordre de fabrication |
| services/api/src/main/resources/db/migration/V170__replenishment_scope.sql:158 | Projection par dépôt et réservations commerciales | Pas de moteur MRP daté |
| services/api/src/main/resources/db/migration/V180__catalogue_price_and_scope.sql:108 | Propositions achats, filtrage purchased/mixed à :142 | Suppression des propositions proposed à la régénération : ne pas reprendre ce comportement pour un run PP historique |
| services/api/src/main/resources/db/migration/V166__inventory_integrity.sql:5, :17, :127 | Verrous stock et unicité des jambes de transfert | Idempotence MES/PP non démontrée |
| services/api/src/main/java/com/quoreich/qerp/modules/inventory/InventoryController.java:31, :65, :74 | API Stocks et actions autorisées par liste | Pas de contrat de consommation PP |
| services/api/src/main/java/com/quoreich/qerp/modules/procurement/ProcurementController.java:36, :121 | API Achats, conversion de DA | Pas de conversion MRP qualifiée |
| services/api/src/main/resources/db/migration/V51__comptabilisation_des_stocks_par_roles.sql:72 | Écritures liées aux mouvements de stock | WIP et settlement industriels non démontrés |
| src/hooks/use-inventory-read.ts:14, :39 | Lecture paginée Supabase et cache par tenant, erreurs visibles | Branche Java distincte ; isolation réelle non testée |
| services/api/src/main/java/com/quoreich/qerp/tenant/TenantContextFilter.java:66 et TenantAwareDataSource.java:42 | Contexte JWT et claims de session SQL | Ni preuve dynamique RLS ni certification SSO/SoD |
| src/components/PageShell.tsx:26 et PageHeader.tsx:4 | Shell commun et en-tête responsive | Gantt industriel absent |
| src/components/InventoryEquipmentRegistry.tsx:69 | Registre d'équipements d'inventaire | Pas de preuve d'OT/fenêtres EAM |
| src/pages/ProjectReporting.tsx:1 | Rapport financier de projets | Mention Gantt dans Documentation.tsx:647 insuffisante pour qualifier un planificateur |

## Sources et réserves
Kickoff disponible. Mandat EAM et baseline I18N disponibles, sans package EAM original complet. MASTER/EXEC, STR-PRD-01 à 16, IAM, baseline Production et registre original REC-PRD-011 non retrouvés dans la recherche locale. DDS, Downtime, Fleet et backlog SIS applicables non récupérés. La recherche Drive « QERP » n'a retourné aucun résultat dans cette session ; aucune absence globale n'en est déduite.
La réconciliation SGF locale rapporte elle-même des originaux manquants. Ses statuts historiques ne remplacent pas l'autorisation locale ci-dessus. Les 1 435 conditions annoncées par le kickoff ne sont pas vérifiées.
L'étude du 30 novembre dans research_notes/SAP stocks production et maintenance/production.md est secondaire : son constat historique sur le make/buy est dépassé par V167 observée aujourd'hui.
REC-PRD-011, REC-PRD-001, les dépendances FS/SS et les seuils STR-PRD-11 restent ouverts. Aucun identifiant commun SIS créé.

## Qualification disponible, non exécutée
Présence de InventoryIntegrityIT.java, InventoryCatalogIT.java, ProcurementApiIT.java, TenantIsolationIT.java dans services/api/src/test/java/com/quoreich/qerp ; inventory-scope.test.tsx dans src/hooks/__tests__ ; tests/e2e/inventory-campaign.spec.ts.
.github/workflows/ci.yml:79, :85, :92, :96, :143, :187 déclare tests frontend, contrat API, migrations jumelles, i18n, E2E et Maven verify. Aucune réussite courante affirmée.

