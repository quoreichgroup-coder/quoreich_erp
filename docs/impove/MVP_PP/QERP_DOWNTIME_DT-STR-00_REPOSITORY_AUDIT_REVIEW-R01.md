# QUOREICH GROUP SARL — QERP DOWNTIME MANAGEMENT
**Intelligence Beyond Boundaries**  
**DT-STR-00 — Audit préalable du dépôt & Reuse First · REVIEW-R01**  
Date de l'observation : 17 décembre 2026 (UTC).  
Statut : AUDIT STATIQUE CIBLÉ — POUR REVUE ; aucune décision nouvelle approuvée ; Gate A/B non accordées.

## 1. Objet et méthode
Avant les arbitrages, réconcilier le cadrage métier historique du Downtime avec les capacités réelles de QERP. Audit du dépôt privé en lecture seule : métadonnées, inventaires récursifs Git non tronqués, comparaison des branches, lecture ciblée de migrations SQL, du code Java/React, catalogues, tests et documentation. Les sources métier existantes restent prioritaires. Les constats de code ne valent pas recette fonctionnelle ni preuve en production. Aucun fichier du dépôt, aucune branche, configuration, base, PR ou commit modifié.

### Baselines observées
| Référence | SHA | Observation |
|---|---|---|
| main | b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b | Dernier commit observé, merge PR #52 ; 2 303 entrées (fichiers et répertoires) dans l'arbre Git |
| module/maintenance | 23d1c8640855add9d584f1b339fe4a77ce8a911a | 0 commit en avance / 19 en retard sur main ; intégré |
| module/maintenance-finition | 2d4e4f914b8adcc79825dc7616e6c701b3a08816 | 0 en avance / 11 en retard ; intégré |
| wip/codex-2026-12-10 | d1d68040ed163abeebd57a8b23bd26bc8a0ee5d4 | Divergente : 11 commits en avance / 2 en retard ; 2 588 entrées ; Production présente mais non fusionnée |
45 branches listées ; pas de branche explicitement nommée Downtime, Production ou Shutdown. Recherche approfondie sur main et cette WIP, pas de lecture exhaustive de chaque branche. Traces du module EAM dans main (V265–V270), Production dans WIP (V271–V308 puis V327/V328). Dernière migration visible main : V326. Ne pas réserver de numéro Flyway avant réconciliation des branches.

- [Dépôt](https://github.com/quoreichgroup-coder/quoreich_erp)
- [Commit main](https://github.com/quoreichgroup-coder/quoreich_erp/commit/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b)
- [Commit WIP](https://github.com/quoreichgroup-coder/quoreich_erp/commit/d1d68040ed163abeebd57a8b23bd26bc8a0ee5d4)
- [Comparaison WIP et main](https://github.com/quoreichgroup-coder/quoreich_erp/compare/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b...d1d68040ed163abeebd57a8b23bd26bc8a0ee5d4)
- [CI du SHA main](https://github.com/quoreichgroup-coder/quoreich_erp/actions/runs/50090723602) : en cours au moment de cette lecture. Une CI antérieure sur ac7f2d7eddb385e889774779fab2894ac5874315 était réussie ; elle ne prouve pas le dernier SHA ni le fonctionnement de Downtime.

## 2. Résumé exécutif
- Downtime Management n'est pas enregistré en tant que module autonome dans les catalogues consultés ; aucun moteur autonome d'événements réels, ni route/API/migration Downtime n'a été identifié dans les arbres inspectés.
- EAM existe dans main : actifs techniques, localisations, notifications, ordres, qualification des pannes, fenêtres planifiées, calendriers, coûts, reporting et indicateurs de fiabilité. La matrice du 16/12 revendique 80/80 capacités P0 avec preuves et réserve explicitement les événements réels au futur Downtime (SHR-08). Ce nombre est une déclaration documentaire, non un résultat de tests rejoués.
- Production est en cours dans la WIP : BOM, gammes, versions, références de sites, postes liés à EAM, prévisions, plans de demande/MPS. Ne pas la traiter comme un module Production/MES opérationnel sur main.
- Les quatre décisions métier déjà acceptées sous conditions doivent être conservées. Ne pas dupliquer leur contenu par une nouvelle série stratégique. D-05 est le prochain arbitrage historique, une fois les écarts audités.
- Le principal risque est de confondre arrêt réel, panne EAM, fenêtre planifiée, durée de réparation et perte de ligne. Le principal travail du MVP est l'intégrité événementielle et la fiabilité des données temporelles, pas un second EAM.

## 3. Inventaire Reuse First
Légende : R = réutiliser via contrat ; E = étendre/réconcilier sous autorisation ; N = capacité nouvelle à spécifier ; W = WIP, consommation conditionnelle après intégration et validation.

| ID | Capacité | État / preuve | Orientation proposée (non approuvée) |
|---|---|---|---|
| R-01 | Équipements et emplacements | main V265/V266 ; inventory_equipment, eam_technical_objects, eam_functional_locations | R : identifiants canoniques ; point opérationnel référençable sans imposer qu'il soit un équipement |
| R-02 | Notifications et ordres | main V265 ; eam_notifications, eam_work_orders ; API maintenance | R : rattacher, rechercher, qualifier via contrat ; aucune création automatique systématique |
| R-03 | Catalogue de pannes | main V265/V269 ; eam_references et qualification progressive | R/E : mapping taxonomie downtime ↔ défaut/diagnostic EAM séparés |
| R-04 | Calendriers et planning | main V268/V270 ; eam_calendars, eam_calendar_days, eam_work_centers, baseline | R/E : calendrier propriétaire, modèle requis exact par intervalle/site/quart à réconcilier |
| R-05 | Fenêtres planifiées | main V268 ; eam_shutdowns, save_shutdown, group_shutdown ; dates début/fin | R/E : référence fenêtre et dossier shutdown ; ne jamais copier les fenêtres en faits réels |
| R-06 | Fiabilité | main V269/V270 ; eam_read_reliability, eam_equipment_time | E : conserver les KPIs existants et qualifier provenance/limites ; contrat futur vers DT officiel |
| R-07 | Coûts | main V269 ; read_costs, clôture financière | R : coûts de maintenance ; pertes de production restent une dimension distincte |
| R-08 | Socle QERP | main module-catalog, module-access, modèle tenant/roles, REST/RPC ; design system, i18n, exports, archives | R : adopter conventions et accès centralisés ; pas de second IAM ou moteur documentaire |
| R-09 | Identité sites | WIP V271 core_sites, core_site_events ; V328 assujettissement à Production | W/E : identifiant Core partagé visé ; arbitrer l'accès si Production inactive, ne pas créer un second référentiel |
| R-10 | Postes de travail | WIP V281 production_work_center_bindings → eam_work_centers et core_sites | W/R : respecter l'autorité EAM, réutiliser le rattachement validé sans répliquer |
| R-11 | Données Production | WIP V282, V286, V291–V308 ; ProductionController | W : lignes/ordres/campagnes, quantités et cadence contractuels selon maturité ; aucune dépendance runtime forcée au pilote |
| R-12 | Événement réel d'arrêt et transitions | moteur autonome non identifié | N : incident/états/intervalles, impacts, segments, preuve, correction/version |
| R-13 | Qualité, publication et indicateurs DT | moteur autonome non identifié ; fiabilité EAM seulement | N/E : union d'intervalles, couverture, règles KPI versionnées, blocages ciblés, snapshots |
| R-14 | Acquisition OT/MES et AI | pas de moteur DT vérifié dans les branches examinées | N/W : contrats idempotents et provenance avant automatisation ; import contrôlé / manuel d'abord |

### Principales preuves techniques (liens figés aux SHA)
- [Matrice EAM et réserve SHR-08](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/docs/maintenance-matrice-p0.md#L96-L105) ; [ancien audit EAM/Downtime](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/docs/audit/global-product-audit/09_EAM_DOWNTIME_AUDIT.md) devenu obsolète pour EAM.
- [V265 — données techniques, notifications, ordres et droits](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/services/api/src/main/resources/db/migration/V265__maintenance_socle_et_corrective.sql#L61-L315).
- [V268 — fenêtres, dates et calendrier](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/services/api/src/main/resources/db/migration/V268__maintenance_planification_arrets_approvisionnement.sql#L62-L107) ; [contrat save_shutdown](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/services/api/src/main/resources/db/migration/V268__maintenance_planification_arrets_approvisionnement.sql#L386-L432) ; [interface fenêtres](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/src/components/maintenance/MaintenanceShutdowns.tsx).
- [V269 — qualification et garde de chevauchement](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/services/api/src/main/resources/db/migration/V269__maintenance_couts_fiabilite_indicateurs.sql#L268-L302) ; [V270 — modèle temporel, fiabilité](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/services/api/src/main/resources/db/migration/V270__maintenance_modele_de_temps_et_approbation_du_planning.sql#L145-L228) ; [indicateurs](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/src/components/maintenance/MaintenanceIndicators.tsx).
- [API maintenance](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/services/api/src/main/java/com/quoreich/qerp/modules/maintenance/MaintenanceController.java) ; [catalogue module](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/services/api/src/main/resources/module-catalog.json) ; [module access](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/services/api/src/main/resources/module-access.json) ; [routes](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/src/App.tsx#L253-L258).
- [WIP V271 — sites Core](https://github.com/quoreichgroup-coder/quoreich_erp/blob/d1d68040ed163abeebd57a8b23bd26bc8a0ee5d4/services/api/src/main/resources/db/migration/V271__production_bom_drafts.sql#L22-L30) ; [WIP V281 — sites/postes EAM](https://github.com/quoreichgroup-coder/quoreich_erp/blob/d1d68040ed163abeebd57a8b23bd26bc8a0ee5d4/services/api/src/main/resources/db/migration/V281__production_work_center_bindings.sql#L1-L25) ; [WIP V282 — gammes](https://github.com/quoreichgroup-coder/quoreich_erp/blob/d1d68040ed163abeebd57a8b23bd26bc8a0ee5d4/services/api/src/main/resources/db/migration/V282__production_routing_drafts.sql#L1-L32) ; [WIP V328 — activation Production](https://github.com/quoreichgroup-coder/quoreich_erp/blob/d1d68040ed163abeebd57a8b23bd26bc8a0ee5d4/services/api/src/main/resources/db/migration/V328__production_module_societe.sql#L1-L48) ; [WIP API Production](https://github.com/quoreichgroup-coder/quoreich_erp/blob/d1d68040ed163abeebd57a8b23bd26bc8a0ee5d4/services/api/src/main/java/com/quoreich/qerp/modules/production/ProductionController.java).
- [Tests EAM](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/services/api/src/test/java/com/quoreich/qerp/MaintenanceEamCompletIT.java#L308-L348) ; [parcours Shutdown](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/tests/e2e/parcours/117-maintenance-arrets.spec.ts) ; [parcours temps](https://github.com/quoreichgroup-coder/quoreich_erp/blob/b0c22599a7257a2d9ea3dbb294d2828c8a92bc2b/tests/e2e/parcours/126-maintenance-modele-temps-approbation.spec.ts).

## 4. GAP préliminaires — à confirmer et arbitrer
Priorités d'audit P0/P1 proposées, distinctes d'une décision MoSCoW approuvée.

| GAP | Sujet | Priorité candidate | Critère de résolution |
|---|---|---|---|
| DT-GAP-001 | Absence de moteur d'arrêt réel indépendant | P0 | Un ID d'événement de source stable ; ouverture, reprise, correction, idempotence, preuve |
| DT-GAP-002 | Modèle de temps EAM plafonné aux heures journalières, pas d'intersection avec horaires requis exacts | P0 | Intervalles requis horodatés, intersections exactes, fuseau et versions ; tests hors horaire |
| DT-GAP-003 | Pas de preuve RUNNING / UNKNOWN dans la logique de fiabilité observée | P0 | Couverture démontrée, UNKNOWN non assimilé à RUNNING, refus publication officielle si non admissible |
| DT-GAP-004 | Arrêt physique distinct de la notification EAM | P0 | Lien non destructif ; zéro/une/plusieurs notifications selon métier et politique approuvée ; absence de création automatique non consentie |
| DT-GAP-005 | Événement multi-quarts et relève | P0 | Un incident, segments par quart, ouvert sans fin fictive, snapshots |
| DT-GAP-006 | Impacts directs, indirects, cascade, secours | P0 conditionnel D-04 | Union des vrais intervalles impactant la fonction ligne ; secours efficace ; KPI ligne non activé si preuve insuffisante |
| DT-GAP-007 | Taxonomies différentes EAM et Downtime | P0 | Motif provisoire, diagnostic et cause retenue distincts ; code stable, dates d'effet, traduction, litiges |
| DT-GAP-008 | Publication, corrections, dérogations et SoD | P0 | Séparer aperçu et officiel ; version immuable, révision approuvée et tests négatifs |
| DT-GAP-009 | Propriétaire des sites / dépendance à Production | P0 | trancher Core/SIS et activation inter-modules, accès tenant/site, pas de double référentiel ; WIP non fusionnée |
| DT-GAP-010 | Réconciliation EAM / IPW / Shutdown | P0 | Fenêtre prévue vs fait réel ; compatibilité SHR-08 ; lien vers dossier et OT sans duplication |
| DT-GAP-011 | Comptage des pannes et durées MTBF/MTTR | P0 | Cohorte et règles multi-périodes signées ; résultats reproductibles ; indicateurs provisoires EAM distincts |
| DT-GAP-012 | Production, OEE et pertes | P1 sous conditions | Débit/quantités/qualité/temps requis de source admissible ; aucun KPI fabriqué |
| DT-GAP-013 | Import / MES / IoT | P1 candidat | ID source, horodatages, provenance, idempotence, rapprochement, contrôles doublons |
| DT-GAP-014 | AI/RBD et analyses financières avancées | post-MVP candidat | Cas d'usage, données et modèles qualifiés ; humain garde l'autorité |
| DT-GAP-015 | QA et migrations divergentes | P0 | Réconcilier WIP/main, versions Flyway/Supabase et conventions ; QA sur SHA décidé et recette négative réelle |

### Cas critique vérifiable : modèle temporel
V270 calcule les heures d'ouverture d'un jour et additionne les intersections des notifications de panne avec les bornes de ce jour, puis plafonne la somme au nombre d'heures d'ouverture. Il ne modélise pas une plage concrète comme 08:00–16:00. Cas de recette proposé : calendrier requis 08:00–16:00, panne 20:00–22:00, aucune autre perte. Le temps d'arrêt *requis* attendu est 0 h ; avec couverture prouvée 100 % de disponibilité. Une simple capacité quotidienne de 8 h peut compter 2 h de panne et donner 75 % dans cette logique. Exemple déduit du code, non exécuté ; ne pas qualifier cette différence de régression du périmètre EAM avant arbitrage. Le moteur DT doit pouvoir calculer l'intersection réelle avec les intervalles requis, puis retenir uniquement les événements admissibles. D-02 impose UNKNOWN comme blocage de publication officielle et temps requis nul = non calculable. Une absence de notifications ne suffit jamais à prouver une marche continue.

## 5. Réconciliation documentaire
Sources relues : registre v0.3 intégral ; revue consolidée v1.0 et matrice des écarts v1.1 (extraits) ; RC1 §§64, 69, 71–72 (passages ciblés) ; EAM MVP Start §gouvernance (extrait) ; D-SHD-001/002 REVIEW-R01 (intégraux) ; Production MVP Kickoff dans WIP.
- [Registre v0.3](https://chatgpt.com/library?file_id=libfile_7d1d438436a08191b59a25acefcdaf87&account_id=47b77c20-935e-4e74-b599-a4f1ae65b33a).
- [RC1](https://chatgpt.com/library?file_id=libfile_35dbb25235dc819182e1799050b4a6d7&account_id=47b77c20-935e-4e74-b599-a4f1ae65b33a).
- [EAM MVP Start](https://chatgpt.com/library?file_id=libfile_bda5ddd505e48191ab6df6e4e3fdfe05&account_id=47b77c20-935e-4e74-b599-a4f1ae65b33a).
- D-SHD-001/002 sont des propositions REVIEW-R01, pas des décisions approuvées : IPW propriétaire proposé des fenêtres approuvées, DT consommé pour les événements réels ; shutdown majeur distinct d'un OT ou d'un événement DT.
- Production Kickoff cite des indisponibilités EAM versionnées et contrats DT ; réconcilier ce vocabulaire avec SHR-08 (Downtime propriétaire des arrêts réels), sans transfert implicite de propriété.
- Les définitions historiques MASTER/SGF/QBMG et les textes originaux de toutes les décisions transverses n'ont pas été récupérés intégralement. Gate A/B non accordées ; appliquer les restrictions les plus fortes. Aucune autorisation de code ni de déploiement.

### Décisions à préserver
| ID | Statut au registre v0.3 | Éléments à conserver |
|---|---|---|
| D-01 | validée avec réserves | pilote 1 société, 1 site, 1 ligne ; multi-sites et multi-secteurs cible ; lieu exact à signer |
| D-02 | validée avec conditions | disponibilité sur temps requis, exclusions versionnées, UNKNOWN interdit de publication officielle non qualifiée, requis=0 non calculable |
| D-03 | validée avec conditions | RUNNING, STOPPED, DEGRADED, IDLE/STANDBY, UNKNOWN ; preuve, états de relève et pas de fin fictive |
| D-04 | option A validée avec 6 conditions | union chronologique des impacts ligne prouvés ; secours ; KPI officiel non activé si prérequis absents |
| D-05 | NON APPROUVÉE | prochaine décision : taxonomie, qualification et cause finale |
| D-06 à D-12 | non examinées ensemble | quarts/réouverture ; publication/dérogations ; droits ; comptage ; OEE ; politiques ; contrats |
Accords de travail du porteur, pas de visas formels métiers acquis. Aucun changement de RC1 ni renumérotation.

## 6. Navigation et frontières (hypothèses, pas des décisions)
Conserver les six rubriques déjà définies : Dashboard, Transactions, Master Data, Reporting, Control, Settings. Le moteur DT posséderait les événements et preuves réels (incident, état, impacts, segments) ; EAM l'identité technique et les objets de maintenance ; Production les données officielles d'ordre/campagne, quantités et performance ; IPW/Shutdown la fenêtre approuvée et coordination, sous arbitrage ; Finance les écritures ; MES fournit les observations. Core/SIS resterait propriétaire canonique identité site selon validation technique et stratégie d'activation. Autoriser un pilote manuel ou import contrôlé sans MES complet et sans dépendance forcée à la WIP Production. Aucun automatisme de création OT ou de déclenchement OT sans politique validée.

## 7. Suite recommandée
1. Approuver l'audit comme point de départ (pas l'architecture ni une Gate). Déterminer le SHA cible d'audit second cycle et examiner la réconciliation main/WIP ; chercher d'autres dépôts autorisés si nécessaire.
2. Compléter matrice Reuse First et GAP en confrontant *toutes* les exigences RC1 et réserves à leur preuve concrète.
3. Reprendre D-05 sur taxonomie et cause finale, puis D-06…D-12 selon le registre. Référencer D-01…04 sans les revalider artificiellement ; lever leurs réserves par preuve et signatures métier.
4. Reconstituer l'intégralité des textes MASTER/SGF/QBMG/EAM/Production/Shutdown/AI et réconcilier les invariants ; vérifier définitions Gate A/B.
5. Établir une architecture, MoSCoW et un périmètre pilote à soumettre, puis seulement après autorisation applicable élaborer les lots techniques, migrations, API et scénarios de recette.

## 8. Limites et non-autorisation
Audit statique ciblé, pas de clone exhaustif, pas de tests rejoués, pas de vérification du déploiement, pas de vérification de tous les autres dépôts ou branches. L'état des workflows est un instantané. Aucun benchmark externe actualisé dans cette étape. L'absence de chemin/code identifié vaut pour les références inspectées et n'exclut pas un autre dépôt ou une branche non examinée. Les 15 GAP et orientations sont des hypothèses d'audit, non des exigences approuvées. Gate A et Gate B non accordées ; aucun EXEC de développement autorisé.

