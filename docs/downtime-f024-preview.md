# F024 — première tranche autorisée

Le porteur a d'abord confirmé « oui oui » à la proposition `impove/MVP_DT/F024_PREVIEW_START_PROPOSAL.md` pour l'aperçu CSV synthétique. Il a ensuite autorisé explicitement le développement local du module Downtime et de F024 avec persistance, sans déploiement ni activation. Les statuts historiques D009 ne sont pas réécrits comme Gates générales acquises.

## Utilisation

Après connexion QERP, ouvrir **Production → Downtime → Import CSV** (`/downtime/import`). L'ancienne URL `/downtime/import-preview` redirige vers cet écran. Choisir le CSV synthétique sous `docs/impove/MVP_DT/QERP_D-DT-MVP-009_PREPARATION-R01/L12_OPTIONS/F024_STARTER/`. Tous les champs sources restent consultables ; les résultats sont paginés par 50 lignes. La lecture et la prévalidation du fichier sont locales. Une action distincte peut mettre le lot en attente côté serveur si le module est actif et si l'acteur détient `downtime.import`.

Le menu affiche maintenant le module Downtime lorsque la société l'a activé et que l'acteur possède un droit Downtime. Les écrans Tableau de bord, Control Room, Événements, Points opérationnels, Rapports et Paramètres appartiennent à une première tranche synthétique documentée dans `docs/downtime-core-pilot.md`. Après modification du front, reconstruire le bundle de test local avant de recharger la page.

Limites de cette tranche : CSV UTF-8, 1 Mio, 1 000 lignes ; ces limites protègent le navigateur et ne deviennent pas des SLA du contrat d'intégration. L'écran est une route normale du module mais l'import reste réservé aux données synthétiques. Les identifiants SYN sont un contrôle de convention, pas une preuve que le fichier est effectivement anonymisé : utiliser uniquement des données fabriquées.

Le prototype rapproche maintenant quelques codes (`company_ref`, `site_ref`, `line_ref`, `point_ref`, `equipment_ref`, `shift_ref`, `reason_code`) d'un mini-catalogue embarqué de fixtures synthétiques. Une correspondance exacte affiche un `fixture-*` fictif ; une valeur absente reste « non résolue ». Ce mécanisme démontre le traitement des correspondances et des absences, mais n'interroge aucun référentiel QERP, ne valide aucun droit ou état actif, et n'autorise pas l'import.

Le bouton de rapport génère aussi un CSV local par ligne : statut de prévisualisation, erreurs, correspondances de fixtures, durée source écoulée brute en secondes si l'intervalle fermé est valide, puis chaque valeur source préfixée `source_`. Les durées brutes ne sont ni qualifiées ni agrégées : elles ne constituent pas un KPI et aucun total ligne n'est calculé. Une fin vide donne une durée vide. Les statuts restent `VALIDATION_ERRORS`, `IDENTICAL_REPEAT`, `REFERENCE_REVIEW` ou `SYNTHETIC_PREVIEW_ONLY` ; aucun ne signifie accepté ou importé. Le fichier est produit dans le navigateur et n'est transmis à aucun serveur.

La mise en attente calcule SHA-256 sur les octets du fichier, transmet les valeurs sources et les numéros de ligne via l'API QERP ou la RPC Supabase, puis vérifie que la réponse porte le tenant et le nombre de lignes attendus. Le bouton est indisponible sans activation du module et sans droit d'import. Le stockage obtenu est `PENDING_REVIEW` : il ne crée pas d'événement opérationnel. Aucun tenant n'a été activé dans cette tranche.

Le contrôle de dates vérifie le calendrier et l'accord fuseau IANA/offset, notamment les heures inexistantes. Un offset explicite distingue les heures répétées. Le temps de consignation source `recorded_at_utc` doit être un horodatage RFC3339 en UTC ; `source_quality` est obligatoire, et un `reason_code` fourni exige `reason_version`. Le domaine autorisé de ces valeurs reste à ratifier. Les chevauchements concernent uniquement les intervalles fermés ; les événements ouverts exigent une coupure encore à ratifier. Les références Core/EAM, les motifs et les mandats métier ne sont pas interrogés. Aucune ligne n'est déclarée importée ni aucun KPI publié.

## Réutilisation et référence ERP

Réutilisation de Papa Parse déjà présent et des composants Button/Input/Table QERP. Le lecteur tabulaire existant accepte aussi XLSX et ignore certains diagnostics CSV : un analyseur dédié garde les erreurs et lignes physiques pour cette tranche CSV stricte.

La documentation officielle [ERPNext Data Import](https://docs.frappe.io/erpnext/data-import), consultée pendant cette implémentation, décrit modèles, prévalidation et avertissements par ligne/colonne. Adaptation QERP : même principe de prévisualisation et diagnostic, avec provenance source, SYN obligatoire, fin ouverte, UNKNOWN et aucune persistance pendant la prévisualisation. Aucun workflow d'import automatique ERPNext n'est copié.

La documentation ERPNext présente un accès à l'import depuis **Home → Data** ou le menu du document concerné. QERP place le premier outil F024 dans la section Production une fois le module activé et l'accès accordé, sans afficher des tableaux de bord ou rapports Downtime non développés. L'action persiste seulement un lot `PENDING_REVIEW` quand l'utilisateur la déclenche explicitement.

## Vérification réalisée

- `npx vitest run src/lib/__tests__/downtime-preview.test.ts src/pages/__tests__/DowntimePreview.test.tsx` : 13 tests réussis, validation CSV et provenance, résolution synthétique exacte, export local, garde d'accès et mise en attente simulée à l'écran.
- `npx.cmd tsc --noEmit -p tsconfig.app.json` : réussi.
- La configuration Vitest habituelle ne démarre pas dans cette session à cause du cache du module natif SWC (accès/ownership Windows). La configuration dédiée utilise le transformateur Vite et jsdom pour l'écran, sans SWC ni modification des permissions.
- Pas de build de livraison ou de recette navigateur réelle déclaré. Le comportement visuel responsive reste à examiner dans le navigateur lors de la prochaine revue.

## Inspection des modules existants et réutilisation

- `src/components/maintenance/MaintenanceImport.tsx` fournit prélecture, diagnostics et modèle de fichier ; son action `import_master_data` est une écriture EAM, donc elle n'est pas utilisée par la prévisualisation locale.
- `src/lib/maintenance-import.ts` gère les champs et alias propres aux référentiels Maintenance. Les événements DT ont leurs propres champs ; les références canoniques seront raccordées dans une tranche métier distincte.
- `src/lib/table-file.ts` est le lecteur CSV/XLSX existant. Papa Parse est réutilisé, mais le mode strict F024 conserve aussi les diagnostics syntaxiques et numéros de lignes physiques.
- `src/components/PageHeader.tsx`, `ui/card`, `ui/label` et `ui/table` sont réutilisés dans F024. La propriété `mobileColumns` du tableau fournit les cartes mobiles existantes de QERP.
- Le cadre Maintenance charge des données métier via ses hooks. Il n'est pas instancié dans cette tranche locale, pour conserver la portée synthétique autorisée.

Après cet alignement, les 8 tests ciblés passent encore. La revue Playwright interactive reste non acquise : lancement bloqué par les fichiers de session/cache Windows, puis lancement élevé sans résultat exploitable. Un harnais local temporaire a été préparé sous `output/playwright/f024`, sans modification des routes d'authentification.
