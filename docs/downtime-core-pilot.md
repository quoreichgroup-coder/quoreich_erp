# Downtime — noyau du pilote synthétique dans QERP

## Références ERP et adaptation

- [ERPNext Downtime Entry](https://docs.frappe.io/erpnext/downtime-entry) rattache un arrêt à une machine et conserve sa durée. QERP conserve un événement unique par point opérationnel, avec un numéro serveur, un début et une fin observée. La durée est calculée à partir des instants ; un événement ouvert n'est pas compté comme une durée définitive.
- [ERPNext Workstation](https://docs.frappe.io/erpnext/workstation) décrit les postes et leurs horaires de travail. QERP place les points synthétiques dans Downtime et n'invente pas de disponibilité officielle : le temps requis et les périodes UNKNOWN doivent être qualifiés avant ce KPI.
- [Odoo Maintenance Requests](https://www.odoo.com/documentation/18.0/applications/inventory_and_mrp/maintenance/maintenance_requests.html) suit les demandes concernant équipements et centres de travail. Dans QERP, les diagnostics et ordres restent propriétaires d'EAM ; Downtime ne stocke qu'une référence éventuelle et une qualification opérationnelle.

## Tranche en cours

Une initialisation explicite crée les points fictifs `SYN-P1`, `SYN-P2A`, `SYN-P2B` et `SYN-P3` pour `SYN-01` / `SYN-A` / `SYN-L1`, tous à l'état `UNKNOWN`. Le module pourra ensuite enregistrer une observation d'état, déclarer un événement synthétique, confirmer sa reprise, consulter le registre et afficher des compteurs provisoires. Aucune absence d'événement ne prouve `RUNNING`. Les valeurs métier sont conservées dans des tables propres à Downtime avec `tenant_id`, droits et historique ; aucun enregistrement Production, EAM ou Stocks n'est modifié.

Cette tranche ne prononce pas Gate A/B ni une publication KPI. Les imports F024 déjà en attente restent distincts des événements manuels du pilote jusqu'à un rapprochement et une validation explicites. Les écrans `reporting`, `master-data` et `settings` n'exposent encore que les données du noyau ; qualification, shifts, approbation, timeline et connecteurs simulés restent à construire.

## Essai local QERP — 21 décembre 2026

La migration V431 est appliquée par Flyway au volume `qerp-dev`, après sauvegarde dans `output/qerp-before-v353-20261221.dump`. Elle n'active aucun tenant supplémentaire. Les fonctions du pilote refusent une société différente, un module inactif et les permissions manquantes. Les 4 points ne sont créés que par le bouton d'initialisation explicite. Le scénario SQL transactionnel a vérifié initialisation, déclaration, rejet d'un deuxième événement ouvert pour le même point, refus de `RUNNING` avant confirmation, clôture et historique à deux versions ; la transaction a été annulée.

L'API locale sous JDK 25 est sur `http://127.0.0.1:8090` ; le bundle web sur `http://127.0.0.1:8081/downtime`. Après connexion avec la société locale où Downtime est actif : ouvrir **Downtime → Settings**, initialiser les points, consulter **Control Room**, observer un état, déclarer un arrêt dans **Transactions**, puis cliquer **Confirmer la reprise** dans le registre. Les compteurs du tableau de bord sont provisoires et la disponibilité reste « Non calculable » tant que le temps requis et `UNKNOWN` ne sont pas gouvernés. L'import CSV reste dans **Downtime → Import CSV**.

Vérifications : TypeScript, compilation Java locale avec JDK 25, construction de l'image API avec JDK 25, 22 tests front ciblés, 248 paires de migrations synchronisées, Flyway V431 et réponses HTTP 200 des services API/web. Un essai transactionnel supplémentaire confirme le refus d'un tenant différent et d'un acteur inconnu. La recette via une session navigateur authentifiée reste à exécuter.

La compilation des tests Java sur Windows échoue toujours avec `Cannot close compiler resources` et des classes principales introuvables pendant `test-compile`. `clean test-compile` ne peut pas supprimer `services/api/target` dans cette session. La compilation principale et l'image Docker passent ; cette anomalie de la chaîne de tests doit être résolue avant de considérer la suite de tests Java comme validée.

## Reprise du 21/12/2026 (branche `module/downtime`)

V430 et V431 remplacent V352 et V353, jamais fusionnées (plage V352–V359 réservée à la Maintenance). Les résultats cités plus haut
datent des anciens numéros. Une base qui a reçu V352 ou V353 doit être restaurée d'une sauvegarde antérieure ou recréée.

- Déclaration : refus d'un début dans le futur, d'un événement déjà ouvert ou chevauchant sur le même point, d'une marche observée
  après le début. Une observation d'arrêt antérieure à la saisie ne bloque plus la déclaration ; elle reste l'état courant.
- Reprise : l'utilisateur saisit l'heure réelle ; auparavant l'heure du clic allongeait l'arrêt.
- Quarts : toutes les pages d'événements du quart sont totalisées ; le quart en cours s'ouvre par défaut, y compris après minuit.
- Tables rattachées au module Downtime, avec les quatre politiques restrictives communes.
- Preuves : `DowntimePiloteIT`, `DowntimeWorkspace.test.tsx`, `downtime-shifts.test.ts`.

Inchangé : données synthétiques seulement, aucun indicateur publié, aucune mise en production.

## Données de base et règles, V432 (lot MII-1, branche `module/downtime-mii`)

Structure reprise de SAP MII / OEE et validée par le propriétaire le 21/12/2026. Ce lot ne crée aucun arrêt réel et ne publie aucun indicateur.

- **Lignes** (`downtime_lines`) : un site de Production (`core_sites`), qui porte aussi le fuseau horaire.
- **Points d'arrêt** (`downtime_points`) : un poste de production rattaché au même site dans Production, un équipement facultatif, goulot ou non,
  dates de validité. Une machine n'est suivie que par un point actif.
- **Motifs** (`downtime_reasons`) : famille, catégorie, motif. Le motif porte l'effet sur le temps (planifié, non planifié, flux) et peut être limité
  à des points. Une liste de départ est proposée à la demande, jamais imposée.
- **Quarts** (`downtime_shifts`) : heures locales du site, pauses, jours travaillés du calendrier Maintenance. Deux quarts du même site
  (ou de la même ligne) ne se chevauchent pas. Une ligne qui a ses propres quarts n'utilise plus ceux du site.
- **Règles** (`downtime_settings`) : seuil de micro-arrêt (10 min par défaut), micro-arrêts comptés ou non, règle d'arrêt de la ligne, délai de
  saisie tardive (vide = aucun contrôle), motif obligatoire. Elles s'appliqueront à partir du lot MII-2.
- Droits `downtime.master` et `downtime.settings`, donnés à l'administrateur. Tables fermées : tout passe par `downtime_master`
  (API `POST /api/v1/downtime/master/{action}`), avec contrôle de version et historique `downtime_master_history`.
- `downtime_pilot_events.event_no` est unique par société, et non plus pour toute la base.

Limites connues : aucune sur ce lot depuis V560 et V561 (exceptions de calendrier lues, page Quarts réelle, pilote retiré des écrans). Preuves : `DowntimeDonneesDeBaseIT`, `DowntimeMasterData.test.tsx`, `downtime-master.test.ts`.

## Arrêts réels, V433 (lot MII-2, branche locale `module/downtime-mii2`)

Ni publié, ni déployé. Aucun indicateur n'est calculé. Le pilote `SYN-` reste séparé.

- **Arrêt** (`downtime_stops`) : numéro `ARR-AAAA-#####` du registre commun, point, début, reprise facultative, observation. Heures saisies à l'heure du
  site, à la minute. Une clé de requête empêche qu'un renvoi crée deux arrêts. Deux arrêts d'un même point ne se chevauchent pas.
- **Parts de motif** (`downtime_stop_segments`) : elles se suivent et couvrent toute la durée. Fractionner garde un seul arrêt. L'effet sur le temps est
  photographié : changer ou désactiver un motif ne reclasse pas le passé. Une part « À qualifier » compte comme non planifiée.
- **Quarts** : découpe calculée à la lecture, avec le temps hors quart. Un arrêt à cheval sur deux quarts reste un seul arrêt.
- **État d'un point** : arrêté, en marche seulement si quelqu'un l'a constaté depuis le début du quart, sinon inconnu.
- **Avis de maintenance** : l'arrêt cite un avis du même équipement, ou demande sa création à la Maintenance (`maintenance('notify')`). Aucune copie.
  Clore l'avis ou l'ordre ne clôt jamais l'arrêt.
- **Règles appliquées** : délai de saisie tardive et motif obligatoire. Annulation motivée ; l'arrêt annulé reste au registre.
- Droits existants : `downtime.read`, `downtime.observe`, `downtime.declare`. Tables fermées, tout passe par `downtime_stop`
  (API `POST /api/v1/downtime/stop/{action}`), avec contrôle de version et historique. Pièces jointes du type `downtime_stop`.

Points à trancher par le propriétaire :

1. **F012** : le constat de marche est un geste par point. Faut-il une confirmation obligatoire au début de chaque quart ?
2. **F015** : corriger un motif est tracé, sans circuit. Faut-il contester une cause et la faire arbitrer par une autre personne ?
3. **F022** : un arrêt cite un seul avis, et l'ordre de travail se lit dans la Maintenance depuis cet avis. Faut-il plusieurs avis par arrêt ?

Preuves : `DowntimeArretsReelsIT`, `DowntimeConcurrenceIT`, `DowntimeStops.test.tsx`, parcours sur site 137, sauvegarde puis rechargement d'une société avec arrêts.

## V434 : disponibilité, causes et exports (lot MII-3)

Les chiffres sont **provisoires**. Rien n'est figé avant le lot MII-4 : changer un quart, une ligne ou une règle recalcule aussi le passé.

- **Une seule définition** : `dt_measures`, en minutes, par point, quart et jour de production. Les écrans et les exports ne recalculent rien.
- **Temps requis** = quarts moins pauses, moins les arrêts planifiés et le flux.
- **Disponibilité** = (temps requis - arrêts non planifiés) / temps requis. Le total additionne des minutes, jamais des pourcentages.
- **Preuve** : le temps qui précède le premier constat du quart est « sans preuve ». S'il en reste, le résultat est « Non calculable » avec la couverture.
  Un constat saisi dans la tolérance (`check_grace_minutes`, 15 par défaut) vaut depuis le début du quart.
- **Micro-arrêts** : durée inférieure **ou égale** au seuil. Ils sont montrés à part et ne baissent la disponibilité que si la société le choisit.
- **Règle ajoutée, à confirmer par le propriétaire** : `exclude_scheduled` (oui par défaut). À non, arrêts planifiés et flux comptent comme indisponibilité.
- **Jour de production** : un quart de nuit compte sur le jour où il commence. Le registre, lui, filtre par jour civil.
- **Causes** : la liste comprend les micro-arrêts et les arrêts planifiés, avec leur part à part. Chaque ligne ouvre les arrêts qui la composent (200 au plus).
- **Écrans** : tableau de bord (sept derniers jours), rapports (site, ligne, point, quart, période de 366 jours au plus), exports Excel, CSV et PDF.
- **Accès** : `downtime.read`, `downtime_report`, API `POST /api/v1/downtime/report/{summary|contributions}`.
- **Dépendance** : `dt_stops_in` suppose que deux arrêts non annulés d'un point ne se chevauchent jamais. `downtime_stop('declare')`, seul à insérer un arrêt, le garantit sous le verrou du point. Un futur import devra passer par lui ou refaire ce contrôle.
- **Non calculés ici** : disponibilité d'une ligne (MII-5), MTTR et MTBF (Maintenance), TRS.

Preuves : `DowntimeIndicateursIT`, `DowntimeReport.test.tsx`, parcours sur site 138.

## V560 et V561 : fiabilité (lot A, 28 décembre 2026)

Décisions du propriétaire : D1, D5, D6 et D9 de l'audit du 28/12/2026. Ni publié, ni déployé.

- **Ligne à la date du fait** : `downtime_point_periods` garde la ligne d'un point par période. Changer de ligne (« Sur la nouvelle ligne depuis le »)
  ou désactiver un point ne réécrit plus le passé. Une période à cheval montre le point une fois par ligne.
- **Quarts** : deux quarts ouverts le même jour par une exception de calendrier ne comptent plus deux fois le même temps. Le premier garde le temps commun.
- **Fourchette** : preuve partielle, la disponibilité s'affiche « entre X % et Y % » (temps sans preuve compté arrêté, puis en marche).
  Sans aucune preuve : « Non calculable ». Le champ officiel `availability` reste vide tant qu'une minute manque de preuve.
- **Constats** : `confirm_running` accepte une heure passée avec motif ; l'heure de saisie reste à part. `withdraw_check` retire un constat avec motif, sans l'effacer.
- **Heures d'un arrêt** : `correct` rejoue les contrôles de la déclaration et garde l'ancien horaire et le motif dans l'historique.
- **Avis** : « C'est une panne » est au choix. L'avis part du début de l'arrêt ; la reprise de la panne appartient à la Maintenance.
  Si un avis couvre déjà la panne, le refus le nomme et l'écran le propose. L'arrêt mène à l'avis et à son ordre.
- **Rôles système** : Opérateur (consulter, constater, déclarer), Chef de quart (+ corriger), Responsable des arrêts (+ données de base et règles).
  Nouveau droit `downtime.correct`. Aucun de ces rôles ne crée d'avis : il faut un rôle de la Maintenance.
- **Écrans** : arrêt, causes et constats en panneau ; paramètres en onglets ; page Quarts sur les vrais quarts ; pilote `SYN-` retiré.
  Les tables et l'API du pilote restent en place. L'import CSV reste limité aux données d'essai.
- **Masqué** : la règle d'arrêt de la ligne, sans effet avant le calcul de ligne (MII-5).

Preuves : `DowntimeFiabiliteIT`, `DowntimeStops.test.tsx`, `DowntimeShifts.test.tsx`, `DowntimeReport.test.tsx`, parcours 160.
Guides : `docs/guides/guide-utilisateur-arrets.md`, `docs/guides/user-guide-downtime.en.md`.

## V562 et V563 : quart, passation, approbation (lot B, 28 décembre 2026)

Décisions du propriétaire : renvoi avec motif sans circuit de contestation (D3), une autre personne approuve (D8, réglable), accusé manquant signalé sans bloquer (réglable). Ni publié, ni déployé.

- **Relevé** : `downtime_shift_records`, une ligne × un jour × un quart, créé au premier geste. Statuts : en cours, soumis, approuvé, renvoyé. L'accusé est une marque à part ; de nouvelles consignes l'effacent.
- **Aucun second calcul** : le relevé appelle `downtime_report` pour une ligne, un jour et un quart.
- **Photographie** : `downtime_shift_revisions` garde une copie immuable par approbation (bornes, pauses, règles, mesures, arrêts, consignes, noms).
- **Faits tenus** : `downtime_shift_frozen` garde, par point, les parts d'arrêt et les constats coupés au quart. Après chaque geste, `dt_guard_approved` les compare.
  Il compare des faits, jamais des mesures : reprendre un arrêt resté ouvert, lier un avis ou changer une règle, un quart ou une ligne ne provoque pas de faux refus.
- **Un nouveau geste qui écrit un arrêt ou un constat doit appeler `dt_guard_approved`**, sous le verrou du point.
- **Approuver ce qui est affiché** : l'écran renvoie l'empreinte `seen` ; un changement entre-temps donne un refus 40001.
- **Droits** : `downtime.approve` (Chef de quart, Responsable), `downtime.reopen` (Responsable). L'administrateur a les deux.
- **Maintenance** : avis et permis ouverts affichés en lecture, à l'instant présent, avec l'accès Maintenance de l'utilisateur.
- **Limite jusqu'au lot C** : le rapport général reste recalculé, même pour un quart approuvé. L'écran le dit.

Preuves : `DowntimeQuartIT`, `DowntimeConcurrenceIT`, `DowntimeShifts.test.tsx`, `downtime-shifts.test.ts`, parcours 161.

## V564 : standards communs (29 décembre 2026)

Décision du propriétaire : appliquer à tout le module les standards de la Maintenance. Ni publié, ni déployé.

- **Listes** : `LedgerList` (tri, filtres, 15 lignes par page, téléphone). La base borne la lecture : 500 lignes, 2 000 au plus ; `total` dit s'il en reste et l'écran l'annonce.
- **Recherche** : `search` et `todo` (ouvert ou sans motif) dans `downtime_stop('snapshot')`.
- **Adresse** : `?stop=`, `?record=jour_ligne_quart`, `?situation=`, `?tab=`.
- **Actions groupées** : un appel contrôlé par pièce. Le motif commun ne touche qu'un arrêt d'une part sans motif. L'approbation groupée n'existe pas : `approve` exige l'empreinte affichée.
- **Saisie protégée** : `DowntimeSheet`, `FormDialog` et `UnsavedZone`.
- **Temps réel** : `downtime_signals`, une ligne par société, sans aucun détail. Les tables d'arrêts restent fermées. Relecture regroupée dans `downtime-refresh.ts`.
- **Droit** : `downtime.export`, donné à tout rôle qui avait `downtime.read`.

Preuves : `DowntimeArretsReelsIT`, tests des écrans, parcours 136, 137, 138, 160, 161 et 162.

## V565 et V566 : rapport officiel, durées à vérifier (lot C, 29 décembre 2026)

Décisions du propriétaire : un seul avis par arrêt (D4), une durée anormale bloque le rapport officiel sauf correction ou acceptation motivée (D7, 24 h réglables), l'approbateur d'un quart peut publier (D10, réglable). Ni publié, ni déployé.

- **Source unique** : `qerp_module_internal.dt_official` additionne les photographies des quarts approuvés. Il ne relit jamais un arrêt pour mesurer. L'aperçu et la publication lisent la même fonction.
- **Règles différentes** : chaque quart garde la règle de son approbation. On additionne ses minutes requises et retenues ; on ne recalcule pas.
- **Temps sans preuve** : disponibilité vide, aucune fourchette.
- **Arrêt sur deux quarts** : compté une fois, grâce aux `stop_ids` gardés avec les causes de la photographie (V565). Un quart approuvé avant V565 n'en a pas : il faut le rouvrir et l'approuver de nouveau.
- **Bloqueurs** : quart non approuvé, ligne suivie sans quart, quart approuvé puis remplacé, photographie sans causes, durée à vérifier, même personne (si réglé).
- **Versions** : `downtime_reports` (numéro `RAR-`), `downtime_report_versions` (contenu figé), `downtime_report_shifts` (quart et révision lus). « À réviser » se déduit de ces révisions, sans rien écrire.
- **Concurrence** : publications en file par société, quarts verrouillés en partage, empreinte `seen` et version attendue (40001).
- **Durée acceptée** : `downtime_stop_reviews`, valable pour les heures acceptées seulement.
- **Droit** : `downtime.publish` (administrateur, Responsable des arrêts).
- **Mesure** : un an, dix lignes, trois quarts, soit 10 950 quarts : 2 à 3 secondes sur le poste.

Preuves : `DowntimeOfficielIT`, `DowntimeConcurrenceIT`, `DowntimeOfficial.test.tsx`, parcours 163.

## V567 et V568 : disponibilité de ligne et arrêt prévu (lot D, 29 décembre 2026)

Décisions du propriétaire : la ligne se mesure par ses goulots (D11), elle entre dans le rapport officiel (D12), un arrêt prévu est proposé et jamais créé d'office (D13). Ni publié, ni déployé.

- **Règle** : `downtime_settings.line_rule`. `any_bottleneck` réunit les arrêts des goulots, `all_bottlenecks` les croise. Une minute de ligne n'entre que dans une case : elle n'est comptée qu'une fois.
- **Goulot daté** : `downtime_point_periods.bottleneck`, reconstruit depuis `downtime_master_history`. La date `line_from` sert à la ligne et au goulot.
- **Sans goulot** : le temps compte comme sans preuve (`undesignated`), donc « Non calculable ». Jamais 100 % par défaut.
- **Figé** : `line` dans la photographie du quart, `lines` et `line_totals` dans le rapport officiel. Un quart approuvé avant V567 n'a pas de mesure de ligne (`unmeasured`) : il ne bloque pas le rapport.
- **Empreinte** : `seen` contient les goulots. En changer un entre la lecture et l'approbation donne un refus 40001.
- **Arrêt prévu** : `downtime_stop('planned')` lit `eam_shutdowns` et `eam_work_orders`, sans rien y écrire. Accès Maintenance exigé, sinon `available` est faux et l'onglet disparaît.
- **Une fois par point** : `downtime_stops.shutdown_id`, index unique hors arrêts annulés.
- **Mesure** : un an, onze lignes, trois quarts, deux goulots par ligne : 1,7 à 3,2 secondes sur le poste.

Preuves : `DowntimeLigneIT`, `DowntimePrevuIT`, `DowntimeOfficielIT`, tests des écrans, parcours 164.

## V569 : TRS (lot E, 29 décembre 2026)

Décisions du propriétaire : le TRS seul (D14), provisoire et hors du rapport officiel (D15), réglage par société arrêté au départ (D16). Ni publié, ni déployé.

- **Réglage** : `downtime_settings.oee_enabled`. L'écran demande `with_oee` à `downtime_report('summary')` ; le bloc `oee` n'existe que si le réglage est actif et le module Production aussi. Le relevé de quart et le rapport officiel n'envoient pas `with_oee`.
- **Source** : `pp_confirmation_facts` (V557). Les confirmations sans heures sont comptées par jour en une seule lecture des tables Production, avec la définition de `pp_confirmations_without_times` ; `DowntimeTrsIT` compare les deux. Le temps requis vient des mêmes minutes que la Disponibilité affichée.
- **Calcul** : `dt_oee` additionne des minutes prévues (`run_minutes × pièces / quantité de l'ordre`), jamais des pourcentages. Une confirmation à cheval est partagée au prorata de sa durée entre les quarts.
- **Total** : celui des lignes, chacune lue par son seul goulot, ou celui du point choisi. Il n'est donné que si chaque part est calculable.
- **Droits** : `downtime.read` lit les taux ; le numéro d'ordre demande aussi `production.read`.
- **Limite connue** : le poste d'un point n'est pas daté. Changer le poste d'un point change aussi le TRS du passé.
- **Mesure** : un an, dix lignes, trois quarts, une confirmation par quart : 1,8 s seul, 4,1 s avec trois autres suites en parallèle (base native locale).
- **Tests** : `DowntimeTrsIT`, `DowntimeOeeControl.test.tsx`, parcours `165-arrets-trs`.

## V601 : alertes et clôture du MVP (29 décembre 2026)

Accord du propriétaire : « Coder la finition ». Ni publié, ni déployé.

- **Calcul** : `qerp_module_internal.dt_alerts(société)` donne les retards du moment. `qerp_jobs.downtime_alert_tick()` ouvre et ferme les alertes de toutes les sociétés où le module est actif. L'API sur site le lance (`DowntimeAlertScheduler`, `qerp.downtime.alerts-enabled`, `qerp.downtime.alerts-delay-ms`) ; pg_cron le lance dans le nuage (`supabase-platform.sql`).
- **Une alerte par cause** : `erp_alerts.source_key`, unique par société. Fermée par une personne, elle le reste ; fermée par le système, elle revient si la cause revient. Un quart renvoyé puis soumis de nouveau est une cause nouvelle.
- **Réutilisable** : `link` (page à ouvrir) et `params` (valeurs du texte) servent à tout module. `src/lib/alert-text.ts` compose le texte dans la langue du lecteur.
- **Réglages** : `alert_open_stop_hours` (8) et `alert_shift_hours` (4). Vide : éteint.
- **Import d'essai** : `/downtime/import` n'est plus au menu. La page, l'API et les tables du pilote restent.
- **Tests** : `DowntimeAlertesIT`, `NotificationBell.test.tsx`, `alert-text.test.ts`, parcours `166-arrets-alertes`.

**Reporté après le MVP, avec l'accord du propriétaire** : droits par site, délégation datée, correspondance des causes avec la Maintenance, simulation des réglages. **Plus tard** : import réel, connexion aux machines, saisie hors ligne.

## V742 : avis de maintenance selon la classe de la machine (lot F, 1er janvier 2027)

Règle du propriétaire : une machine de classe A en panne prévient la Maintenance ; **un avis n'est pas une intervention**. Audit et décisions : [86](audit-erp/86-arrets-maintenance-stocks.md). Ni publié, ni déployé.

- **Panne** : `downtime_reasons.breakdown`, permis seulement sur un motif non planifié de niveau 3. `PANNE-MECA`, `PANNE-ELEC` et `PANNE-INSTR` le portent au départ.
- **Règle** : `downtime_settings.notice_rules` donne `auto`, `propose` ou `none` pour `high`, `medium`, `low` et `none`. Au départ : auto, propose, none, propose.
- **Attente** : `notice_delay_minutes` (10) évite les avis de micro-arrêt. `qerp_jobs.downtime_notice_tick()` envoie ceux dont l'attente est finie ; il passe avec les alertes.
- **Jamais bloquant** : si l'avis ne part pas, l'arrêt est gardé, `notice_error` dit pourquoi, l'écran propose de relancer.
- **Une panne, un avis** : une panne déjà ouverte sur la machine depuis moins de `notice_link_hours` (24) est reprise.
- **Écart** : `dt_notice_gap(société, arrêt)` est la seule définition. La fiche, la liste et `downtime_stop('gaps')` la lisent.
- **Droits** : `downtime.record` suffit pour prévenir. `notice_id` et `order_id` ne sont rendus qu'avec un accès à la Maintenance.
- **Annulation** : ses propres arrêts seulement, sauf droit `downtime.correct` (`cancel_own_only`, oui au départ).
- **Machine datée** : `downtime_point_equipment` garde l'équipement de chaque période d'un point.

Preuves : `DowntimeAvisSelonClasseIT`, `DowntimeStops.test.tsx`, parcours `176-arrets-maintenance-stocks`.
