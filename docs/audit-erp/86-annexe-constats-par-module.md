
# Annexes : rapports complets par module

## Audit du module Arrêts : ce que l'étude du lot F ne dit pas

Date : 01/01/2027. Base locale `audit_arrets` (V713), chaque essai annulé. Étude comparée : `docs/etude-arrets-maintenance.md`, sections 3 à 7.

**PROUVÉ** : reproduit dans la base. **LU** : vu dans le code ou les données, sans essai.
Scripts : `audit_arrets/e1.sql` et `e2.sql` (nom du cas entre crochets ci-dessous).
« V561 », « V601 » : fichiers de `services/api/src/main/resources/db/migration/`.

### 1. Ce qui est juste (rien à refaire)

Lecture du code et des tests, sans nouvel essai, sauf mention.

- **Saisie** : pas de chevauchement sur un point, verrou par point, double envoi sans doublon, contrôle de version.
- **Temps** : quarts de nuit, fuseau du site, changement d'heure.
- **Ligne et goulot** : datés (`downtime_point_periods`).
- **Quart approuvé** : `correct` et `cancel` sont refusés tant que le relevé n'est pas rouvert. Créer ou lier un avis reste permis et ne change pas la photographie (`DowntimeQuartIT.java:114-118`). Un avis automatique n'abîme donc pas un relevé approuvé.
- **Rapport officiel** : il ne lit que les photographies approuvées.
- **Droits et sociétés** : un droit par action, société contrôlée à chaque appel, tables fermées.
- **Écrans** : listes communes, export, anglais et téléphone couverts par le parcours 162. Aucun bouton sans effet vu dans les écrans relus.
- **Pièces de rechange** : aucun lien à ajouter dans Arrêts. Les pièces restent sur l'ordre, d'accord avec l'étude.

### 2. Constats

| N° | Constat | Preuve | État | Gravité | Lot F | Correction |
|---|---|---|---|---|---|---|
| A1 | **Rien ne dit qu'un motif est une panne.** REGLAGE, BLOCAGE et PANNE-MECA portent le même effet, « non planifié ». Les codes sont libres par société. F10 ne peut pas appliquer « un réglage ne crée rien » | [motif_reglage_panne] : motif REGLAGE, avis de panne accepté ; table `downtime_reasons` | PROUVÉ | Bloquant pour F10 | Non | Ajouter au motif de niveau 3 un choix « Panne : oui / non », réglable, proposé à « oui » pour les trois PANNE-* |
| A2 | **Le motif est facultatif et arrive souvent après.** À la déclaration, la règle de F10 n'a rien à lire. Si le motif passe ensuite de panne à attente, l'avis reste une panne | [requalif] : motif ATT-MATIERE (flux), avis toujours en panne, 24,5 h, disponibilité 24,6 % | PROUVÉ | Majeur | Non | Appliquer la règle aussi à `qualify` ; si le motif n'est plus une panne, proposer de retirer la panne |
| A3 | **Un arrêt en plusieurs parts donne une fausse durée de panne.** L'avis reprend le début de tout l'arrêt | [parts_panne] : attente 08-11 h, panne 11-12 h ; début de panne écrit 08:00 | PROUVÉ | Majeur | Non | Début et fin de la panne = bornes des parts « panne » ; ou les demander |
| A4 | **La fin de panne reste interdite aux rôles Arrêts.** Le droit limité de D1 crée l'avis, mais ne suffit pas pour F2 ni F3 | [droits_fin] : chef de quart, `qualify_failure` → « Accès Maintenance requis ». Une fois l'accès ouvert, le droit d'exécuter ou de planifier reste exigé (LU) | PROUVÉ | Bloquant pour F2, F3 | Partiel | Un passage interne, limité à l'avis lié à l'arrêt, sans ouvrir `qualify_failure` |
| A5 | **Un avis automatique peut bloquer la déclaration.** Une erreur de la Maintenance remonte et annule tout le geste (module inactif, type inactif, panne déjà ouverte) | `create_notice` laisse passer l'erreur, V561:378 | LU | Bloquant pour F10 | Non | L'arrêt est toujours enregistré ; l'échec est gardé et montré dans la liste des écarts, avec « Réessayer » |
| A6 | **Personne n'est prévenu quand un avis naît.** Aucune ligne dans la cloche. `eam_alerts` ne sert qu'aux mesures | [cloche] : 0 alerte ; seule fonction qui écrit `eam_alerts` : `eam_record_measurement` | PROUVÉ | Majeur | Non | Alerte à la Maintenance pour un avis né d'un arrêt, au moins en classe A |
| A7 | **Une machine sans objet technique n'a ni classe ni fiabilité.** Son avis de panne est accepté, puis n'apparaît dans aucun calcul. Base locale : sur 82 points actifs, 52 n'ont pas d'équipement et 24 ont un équipement sans objet technique (données d'essai) | [sans_objet] : avis créé, machine absente de `eam_reliability` | PROUVÉ | Majeur | Non | Règle pour « sans classe » ; liste des points incomplets dans Contrôle |
| A8 | **Le changement de machine sur un point n'est pas daté.** Un arrêt d'hier saisi aujourd'hui va sur la nouvelle machine. Aucune action ne corrige la machine d'un arrêt | [equip_change] : machine changée le 01/01, arrêt du 31/12 rattaché à la nouvelle ; V561:171-172 | PROUVÉ | Majeur | Non | Dater l'équipement comme la ligne |
| A9 | **L'alerte « arrêt toujours ouvert » se tait à tort.** Une part planifiée, même courte, ou un lien avec un plan terminé suffit à l'éteindre | [alerte_part] : réunion 30 min puis panne de 2 jours, 0 alerte (1 avant qualification) ; [alerte_plan] : plan fini depuis 2 jours, 0 alerte ; V601:44-45 | PROUVÉ | Majeur | Non | Regarder la part en cours, et la fin du plan |
| A10 | **L'annulation contourne la correction.** Un opérateur annule l'arrêt d'un autre, avis de panne compris, à n'importe quel âge. Corriger lui est refusé. Le délai de saisie tardive ne vaut ni pour annuler ni pour saisir la reprise | [operateur_annule], [vieux_annule], [reprise_tardive] ; délai 24 h, arrêt de 3 jours : corriger refusé, annuler et reprendre acceptés ; V561:252, 274-282, 344 | PROUVÉ | Majeur | Non (F3 ne traite que l'avis lié) | Opérateur : annuler ses arrêts dans le délai ; au-delà, `downtime.correct` |
| A11 | **Un micro-arrêt crée une panne.** Avec F10 et la classe A, chaque arrêt de 2 min produirait un avis | [micro] : 2 min, seuil 10, avis de panne créé | PROUVÉ | Majeur pour F10 | Non | Seuil de durée réglable ; arrêt encore ouvert : attendre ce seuil, puis créer |
| A12 | **L'avis peut changer de machine après le lien.** L'arrêt garde le lien. F8 ne cite pas cet écart | [avis_equip_change] : lien gardé, machines différentes | PROUVÉ | Moyen | Non | Ajouter cet écart à F8 |
| A13 | **Une reprise saisie jusqu'à 5 min en avance est acceptée par Arrêts et refusée par la Maintenance.** F2 échouerait parfois au moment de la reprise | [fin_future] : « Début et fin de panne ne peuvent pas être dans le futur » ; V487:348 | PROUVÉ | Moyen | Non | Envoyer au plus tard l'heure du serveur, ou la même tolérance |
| A14 | **Un arrêt clos par erreur ne se rouvre pas.** Il faut l'annuler puis le saisir de nouveau ; le lien avec l'avis reste sur l'arrêt annulé, sans pouvoir être retiré | [rouvrir], [annule_lien] ; V561:312 | PROUVÉ | Moyen | Non | « Annuler la reprise », avec motif et droit de correction |
| A15 | **Le numéro et l'état de l'avis, et l'ordre, sont visibles sans accès Maintenance**, même module inactif. Les liens mènent à un écran refusé. Module inactif, l'avis ne peut plus être délié | [fuite], [maint_inactive] ; V561:53 ; `DowntimeStopPanel.tsx:136-137` | PROUVÉ (ordre et liens : LU) | Mineur | Non | Garder le numéro et l'état pour l'auteur ; lien et ordre seulement avec l'accès |
| A16 | **La même machine peut être suivie par deux points actifs** sur deux postes. Une panne serait alors comptée deux fois ou refusée | Index V432:65, sur poste et équipement ; [deux_points] : insertion directe par le propriétaire de la base, pas par l'écran ; 0 cas dans la base | LU | Moyen | Non | Refuser, ou avertir à l'enregistrement du point |
| A17 | **La déclaration liste tous les points sans recherche.** 82 points actifs dans la base d'essai | `DowntimeDeclaration.tsx:39` | LU | Mineur | Non | Champ avec recherche |
| A18 | **Les alertes d'un module Arrêts désactivé restent ouvertes** | V601:72, seules les sociétés actives sont parcourues | LU | Mineur | Non | Fermer les alertes de ces sociétés |
| A19 | **Tests absents** : A3, A7 à A11, A13 et A14 ne sont couverts par aucun test trouvé. `DowntimeAlertesIT` teste un arrêt planifié, pas planifié puis panne | Lecture des `Downtime*IT` | LU | Moyen | Partiel (critère 3) | Un test par correction |
| A20 | **La recette n'est pas prouvée** : acceptée le 29/12, mais la base ne gardait aucune trace des étapes 1 à 8 | `docs/recette-arrets.md:41` | LU | Moyen | Critère 5 | Rejouer la recette avec le lot F |

### 3. Ce que l'étude dit mal ou pas assez

1. **F10, « un réglage, une attente ou un arrêt prévu ne crée rien »** : seuls l'attente et l'arrêt prévu se reconnaissent aujourd'hui. Pas le réglage (A1).
2. **D1** : le droit « créer l'avis » ne permet ni F2 ni F3 (A4).
3. **F2, « fin de l'arrêt = fin de la panne »** : faux si l'arrêt a plusieurs parts (A3).
4. **F1 (défaut 9)** : il exige aussi de changer `eam_notify` dans la Maintenance. Elle compare le début à une période sans fin. Changer `downtime_stop` seul ne suffit pas (LU).
5. **F8** : il manque la machine différente (A12), la machine sans objet technique (A7), l'envoi automatique échoué (A5) et le motif qui n'est plus une panne (A2).
6. **Critère de clôture 1** : il ne rejoue que des arrêts d'une seule part. Ajouter A2, A3, A8 et A11.

Le reste des sections 3 à 7 est cohérent avec ce que j'ai lu. Le refus des numéros V602 à V609 est juste.

### 4. Ordre proposé

1. Avant F10 : A1, A2, A4, A5, A7, A11.
2. Avec F1 à F3 : A3, A6, A12, A13, A14.
3. Dans Arrêts seul, même lot : A8, A9, A10.
4. Ensuite, si utile : A15 à A18.

### 5. Décisions du propriétaire

| N° | Question | Recommandation |
|---|---|---|
| P1 | Quels motifs sont des pannes ? | Une case sur chaque motif, réglable ; « oui » pour PANNE-MECA, ELEC et INSTR |
| P2 | Arrêt de classe A sans motif : créer l'avis ? | Non. Demander « Est-ce une panne ? » à la déclaration ; sans réponse, l'écart apparaît dans Contrôle |
| P3 | Durée minimale avant l'avis automatique ? | Le seuil des micro-arrêts (10 min par défaut) |
| P4 | Machine sans classe ? | Comme B : proposer |
| P5 | Qui est prévenu, et comment ? | Une alerte dans la cloche pour les responsables de la Maintenance |
| P6 | Qui peut annuler un arrêt ? | L'opérateur, les siens, dans le délai ; sinon le chef de quart |
| P7 | La Maintenance refuse ou est inactive : que devient l'arrêt ? | Il est toujours enregistré |

### 6. Limites

- Base locale d'essai, pas la production.
- Appels directs aux fonctions, pas à travers l'écran.
- `DowntimeShiftPanel.tsx`, `DowntimeOfficial.tsx` et le contenu des parcours n'ont pas été relus en détail.
- Aucun test automatique lancé.

## Audit de la Maintenance (EAM) avant le lot F

Base lue : copie locale `audit_maintenance`, V713, le 01/01/2027. Chaque essai est annulé à la fin (BEGIN … ROLLBACK).
**PROUVÉ** = essai rejoué. **LU** = lecture du code, sans essai. Les numéros de ligne visent `services/api/src/main/resources/db/migration/`.

### Ce qui est correct

- **Accès.** Une autre société, un équipement inconnu et un module Maintenance inactif sont refusés (42501, PROUVÉ). Toutes les écritures passent par `public.maintenance`, qui contrôle société, module, droit, version et rejeu (LU).
- **Modules voisins éteints.** Avec Arrêts, Stocks et Achats inactifs, l'avis, les indicateurs et les pièces critiques répondent encore. Arrêts cache les arrêts prévus quand la Maintenance est inactive (PROUVÉ).
- **Criticité évaluée.** L'import ne peut pas l'écraser : il est refusé avec un message clair (PROUVÉ).
- **Séparation des rôles.** Le technicien déclare et donne la fin de panne, mais ne qualifie pas et ne crée pas d'ordre (PROUVÉ). Un avis ne crée jamais d'ordre seul, comme le propriétaire le demande.
- **Ordres, préventif, disponibilité des pièces.** Annulation de l'ordre et retour de l'avis, isolation des plans dans l'ordonnanceur, réservations des autres modules : rien à signaler (LU).

### Constats

| N° | Constat | Preuve | Statut | Gravité | Dans le lot F ? | Correction proposée |
|---|---|---|---|---|---|---|
| M1 | **Un équipement sans fiche Maintenance a des pannes invisibles.** L'avis de panne est accepté, même créé depuis un arrêt, mais la machine n'entre ni dans le nombre de pannes, ni dans le MTTR, ni dans la disponibilité. Sa criticité ne peut pas être évaluée. Dans la base d'essai : 24 des 30 points d'arrêt reliés à un équipement | V522:68 part de `eam_technical_objects`. Essai : panne de 20 h, avis créé, indicateurs à 0 panne. `assess_criticality` refusé | PROUVÉ | Majeur | Non | Créer la fiche au premier avis, ou montrer la liste « équipements suivis par Arrêts sans fiche Maintenance » et la compléter avant F10 |
| M2 | **La classe B ne veut pas encore dire « classée ».** La criticité vaut « moyenne » par défaut. Dans la base d'essai, 25 fiches sur 28 sont « moyennes » et aucune des 25 n'est évaluée (une seule évaluation en tout) | Décompte ; l'écran de la fiche préremplit « moyenne » (`EquipmentTab.tsx:155`) | PROUVÉ | Majeur | Non. F5, F6 et F10 s'appuient dessus | Distinguer « non classée » de B, et décider ce que F10 fait alors |
| M3 | **Un ordre clos sans fin de panne bloque l'avis pour toujours.** La fin donnée ensuite est acceptée, mais l'avis reste « converti » et ne peut pas être clos. Après la clôture financière, la fin elle-même est refusée : la panne court sans fin | V468:254 ; V466:425. Essais 9, 11 et 12 | PROUVÉ | Majeur | En partie. F4 « avertir » laisse passer ce cas | Clore l'avis quand la fin arrive après l'ordre. Refuser la clôture financière tant que la panne est ouverte |
| M4 | **Le MTTR et le MTBF de la société sont des moyennes de moyennes.** Une machine avec une panne de 20 h et une autre avec neuf pannes de 1 h donnent 10,5 h au lieu de 2,9 h | V522:136 et 137, `avg` des valeurs par équipement | PROUVÉ | Majeur | Non | Total des heures de réparation divisé par le nombre de pannes réparées. Même principe pour le MTBF |
| M5 | **Personne n'est prévenu d'un avis.** Trois avis de panne urgents : aucune alerte dans la cloche. L'écran se rafraîchit seulement s'il est ouvert | Essai 4 ; aucune fonction de Maintenance n'écrit dans `erp_alerts` | PROUVÉ | Majeur | Non | Alerte « panne à traiter » pour qui a `maintenance.plan`, sur le modèle de V601. Sans elle, F10 crée des avis que personne ne voit |
| M6 | **Une panne passée ne se saisit pas non plus en Maintenance.** La panne du matin est refusée si celle de midi existe, et la création n'accepte pas d'heure de fin | V466:253-254 et 279 (période testée jusqu'à l'infini). Essai 7 | PROUVÉ | Majeur | En partie. F1 parle de l'écran d'Arrêts ; la cause est aussi dans `eam_notify` | Accepter `breakdown_end` dans `eam_notify` et tester la période réelle |
| M7 | **Un avis lié à un arrêt peut changer de machine.** L'arrêt porte alors l'avis d'un autre équipement, ce que la liaison interdit | V487:365 (`eam_update_notification`). Essai 20 | PROUVÉ | Moyen | Non. F8 ne liste pas ce cas | Refuser le changement d'équipement d'un avis lié à un arrêt |
| M8 | **Import : une criticité absente devient « moyenne ».** Une machine « élevée » choisie à la main repasse à « moyenne », et « mobile » à « non ». La fiche n'en garde aucune trace (un seul événement général) | V266:714 et suivantes. Essai 8 | PROUVÉ | Majeur | Non | Une colonne absente ou vide ne change rien. Un événement par fiche modifiée |
| M9 | **La priorité changée en qualifiant ne recalcule pas les dates souhaitées.** Un avis passé à « urgente » garde 5 à 20 jours au lieu de 0 à 1 (délais posés pour l’essai). La modification de l'avis, elle, recalcule (V469:291). L'ordre créé n'a aucune date prévue | V469:72-103. Essai 5 | PROUVÉ | Moyen | Non. F6 pose la priorité, D4 en dépend | Même calcul dans les deux actions. Proposer la date souhaitée à la création de l'ordre |
| M10 | **Aucun avertissement de doublon en Maintenance.** Quatre avis ouverts de même objet sur une machine sont acceptés sans message | Essai 4 | PROUVÉ | Moyen | En partie. F1 le prévoit du côté Arrêts seulement | Afficher les avis ouverts de la machine dans la fenêtre de déclaration |
| M11 | **Déclassement accepté avec une panne ouverte.** L'avis « converti » n'est pas contrôlé, et l'indisponibilité continue de courir | V266:680 (seuls `new` et `qualified` sont testés). Essai 10 | PROUVÉ | Moyen | Non | Refuser, ou clore la panne à la date du déclassement |
| M12 | **Un avis peut être déplacé vers un équipement déclassé.** La création est refusée, la modification passe | V266:290, déclencheur à l'insertion seulement. Essai 6 | PROUVÉ | Mineur | Non | Même contrôle à la modification de l'équipement |
| M13 | **Deux déclarations simultanées peuvent ouvrir deux pannes sur la même machine.** Le contrôle se fait avant tout verrou commun, et aucune contrainte ne protège la table | V466:279, puis numérotation ; aucune contrainte d'exclusion | LU | Moyen | Non. Plus probable avec F10 | Verrou par équipement avant le contrôle |
| M14 | **D'autres entrées ignorent la criticité.** L'alerte de mesure convertie part toujours en type par défaut et priorité moyenne | V267:406 | LU | Moyen | Non. F6 ne cite que l'avis d'Arrêts et l'avis saisi | Appliquer la même table de priorité à l'alerte de mesure |
| M15 | **Une panne longue compte une fois par mois.** Une panne ouverte depuis 100 jours donne 5 mois à « 1 panne » dans les tendances | V522:187. Essai 3 | PROUVÉ | Mineur | Non | Compter la panne au mois de son début ; garder les heures dans chaque mois |
| M16 | **Un avis rejeté par erreur ne se rouvre pas** ; il faut en saisir un nouveau | Essai 13 | PROUVÉ | Mineur | Non | Action « rouvrir » avec motif, utile si F10 produit des avis rejetés en série |
| M17 | **Pièces critiques : stock total de l'article.** Les quantités bloquées, en contrôle ou réservées comptent comme disponibles. Aucune alerte | V487:558, `quantity_on_hand` | LU | Moyen | Non | Utiliser le stock libre, comme la disponibilité des ordres (V524) |
| M18 | **Un arrêt planifié n'a que des jours, pas d'heures.** Un ordre préventif qui exige l'arrêt de la machine, mais sans arrêt planifié, n'est pas proposé à Arrêts | `eam_save_shutdown` ; V568:10 | LU | Moyen | Non | Heures facultatives ; signaler ces ordres à Arrêts |
| M19 | **Documentation périmée** : « pas de module Arrêts » | `docs/maintenance-technique.md:117`, `docs/recette-maintenance-mvp.md` | PROUVÉ | Mineur | Non | Corriger avec le lot |

### Tests manquants

- Le seul test qui vérifie la valeur du MTTR de la société attend « 6 » (`MaintenanceEamCompletIT:279`) ; `MaintenanceTendancesIT` ne le cite que dans une liste de champs (ligne 69). Je n'ai trouvé aucun test avec deux machines de poids différents : M4 est passé ainsi.
- Je n'ai pas trouvé de test pour : fin de panne après l'ordre clos (M3), équipement sans fiche (M1), avis lié déplacé (M7), import sans criticité (M8), dates après qualification (M9).

### L'étude : ce qui est faux ou incomplet

1. **F10 et D5 supposent que la classe est connue.** Elle ne l'est presque jamais aujourd'hui (M2), et beaucoup de machines suivies n'ont pas de fiche (M1).
2. **F10 ne dit pas qui est prévenu** (M5).
3. **Défaut 9 : la cause n'est pas seulement dans V561.** Corriger l'écran d'Arrêts ne suffit pas (M6).
4. **Cas P : « incohérent » est trop faible.** L'état est sans issue (M3). Avec D3 « avertir », il reste possible.
5. **F10 : la création automatique peut échouer** (panne déjà ouverte, type « panne » désactivé, droit absent). L'étude doit dire que l'arrêt est enregistré quand même, avec l'avis signalé comme non créé (LU, V561:360-385).

### Limites

Écrans lus en partie (avis, criticité, import) ; aucun navigateur, donc téléphone et anglais non vérifiés. Aucun test Java, Vitest ou Playwright lancé. Les décomptes de M1 et M2 viennent de la base d'essai, pas d'une vraie société.

### Décisions du propriétaire

| N° | Question | Ma recommandation |
|---|---|---|
| A | Machine non classée : que fait F10 ? | Proposer l'avis, comme B, et afficher « Non classée » |
| B | Machine suivie par Arrêts sans fiche Maintenance ? | Créer la fiche au premier avis, « non classée » |
| C | Clore un ordre quand la panne n'a pas de fin ? | Avertir à la clôture technique, **bloquer** à la clôture financière |
| D | Qui reçoit l'alerte d'un avis de panne ? | Les personnes qui préparent les ordres, réglable par société |
| E | MTTR et MTBF recalculés : les chiffres affichés vont changer. D'accord ? | Oui, avec une note dans l'écran |

**Ordre conseillé :** M1, M2, M5 et M6 avant F10 ; M3 avec F4 ; M9 avec F6 ; M4 et M8 à part, car ils existent déjà sans le lot F.

## Audit approfondi du module Stocks (1er janvier 2027)

Base d'essai : `audit_stocks`, schéma V713. Chaque essai est fait dans une transaction annulée. Aucun code modifié.
**PROUVÉ** = reproduit sur la base. **LU** = constaté dans le code ou la définition SQL, non reproduit.
Les migrations citées sont dans `services/api/src/main/resources/db/migration`.

### 1. Ce qui est sain

- **Moteur des mouvements.** Environ 420 opérations tirées au hasard (ajustements, transferts, types de stock ; CMP et FIFO ; sans suivi, lots, numéros de série ; dépôts standard, à emplacements et en transit) : 347 acceptées, 73 refus normaux, **0 écart** entre article, dépôts, mouvements, couches, emplacements, lots, numéros de série et types de stock. Les comptes 311 et 381 sont égaux à la valeur du stock.
- **Données existantes.** Le même contrôle sur les 7 sociétés de la copie : 0 écart.
- **Refus corrects.** Sortie au-delà du stock, période Stocks clôturée, archivage d'un article qui a du stock, suppression d'un article utilisé, suppression ou changement de numéro d'un lot mouvementé.
- **Isolation des sociétés.** Ajustement, transfert, réservation et analyse avec les identifiants d'une autre société : tous refusés. Aucune ligne étrangère visible. Toutes les vues appliquent les droits du lecteur.
- **Module inactif.** Les fonctions et les mouvements se ferment correctement.
- **Calcul ABC des inventaires tournants** (V96, `inventory_cycle_ranked_items`) : par dépôt, paramétrable, règle de limite et ex æquo corrects.
- **Réservations.** Ventes, ordres de maintenance lancés, composants de production et réservations manuelles sont tous comptés (V349, V384). Contrôle désactivé par défaut, par choix.
- **Points ouverts des études 38, 39, 45 et 74.** ST-20, ST-21, ST-26 et ST-30 à ST-32 sont livrés dans le schéma. Les points T1 à T14 sont déclarés corrigés (V570 à V574) ; je n'ai rien trouvé qui le contredise, mais je ne les ai pas rejoués un par un. L'ancienne limite « FIFO comptabilisé au CMP » est levée.

### 2. Constats

| N° | Constat | Preuve | État | Gravité | Correction proposée |
|---|---|---|---|---|---|
| S-01 | **Le stock d'un dépôt peut être modifié sans mouvement.** Le droit `inventory.move` permet de modifier, ajouter ou supprimer directement une ligne de `item_locations`. | Magasinier (`inventory_clerk`), sans droit d'ajuster : quantité 50 changée en 5, sans mouvement, écriture ni trace. Administrateur : article à 20, dépôts à 1 049. Règle « Écriture habilitée » FOR ALL, `V53__stocks_securisation.sql:95`. Aucun écran ni route Java ne le fait ; l'accès est l'API Supabase directe. | PROUVÉ | majeur | Retirer l'écriture aux utilisateurs, comme pour `stock_movements`. |
| S-02 | **Un dépôt qui contient du stock peut être supprimé.** Ses quantités disparaissent et ses mouvements perdent leur dépôt. | 50 unités (50 000) dans un dépôt neuf, `DELETE` accepté au magasinier. Ensuite : article 50, dépôts : rien, mouvement sans dépôt. Clés `ON DELETE CASCADE` (`V14__public_fks.sql:577`) et `SET NULL` (`:1017`). Pas de bouton dans l'écran. | PROUVÉ | majeur | Interdire la suppression d'un dépôt utilisé (clés RESTRICT). |
| S-03 | Un dépôt qui contient du stock peut être désactivé. | `UPDATE … status='inactive'` accepté juste après un transfert entrant de 2 unités. | PROUVÉ | moyen | Exiger un stock nul, des réservations et documents soldés. |
| S-04 | **Les alertes de stock n'arrivent jamais dans la cloche.** `notify_inventory` écrit dans des colonnes qui n'existent pas et avale l'erreur. | Passage de 20 à 2, seuil 10 : nombre d'alertes inchangé. Insertion refaite à la main : « la colonne ref_type n'existe pas ». `V8__public_functions.sql:2153`. Touche stock bas, écart de comptage et transfert. Le réglage `low_stock_alerts_enabled` n'a donc aucun effet sur la cloche et n'est dans aucun écran. | PROUVÉ | majeur | Passage planifié sur le modèle V601 / V623 (une alerte par cause, lien, délai par société). Supprimer `notify_inventory`. |
| S-05 | **Le stock bloqué compte comme disponible pour réapprovisionner.** | 30 unités, toutes bloquées, règle à 10 : disponible 30, aucune alerte, **0 proposition**. V349 les déduit pourtant pour les réservations. `V558`, vue `stock_projection_view`. | PROUVÉ | majeur | Déduire le stock bloqué, et le contrôle qualité selon un réglage. |
| S-06 | Un lot périmé compte comme disponible, pour la projection et pour le contrôle de disponibilité. | 10 unités périmées : disponible 10 ; besoin de 10 : aucun manque signalé. Témoin à stock nul : manque de 10. Or la livraison le refuse (`expired_batch_policy`). | PROUVÉ | moyen | Exclure les lots périmés quand la politique les bloque. |
| S-07 | Le contrôle de disponibilité compte le stock du parc de garde et du transit comme libre, pour un besoin sans dépôt. La projection, elle, exclut le parc. | Besoin de 10, 10 unités au parc : aucun manque, projection à 0. Même résultat en transit. | PROUVÉ | moyen | Une seule définition du « stock libre », commune aux deux calculs. |
| S-08 | **Une pièce critique n'est protégée par rien.** Le marquage (V487) n'exige pas de seuil, n'alerte pas et ne propose pas d'achat. | Pièce critique sans seuil à stock nul : absente des stocks bas et des propositions ; visible seulement dans la liste de la Maintenance. | PROUVÉ | majeur | Voir décision D-2. |
| S-09 | Une pièce critique entièrement **bloquée** s'affiche « ok ». | 10 unités bloquées, seuil 5 : statut `ok`, stock 10. `V487__maintenance_fiabilite.sql:558`. | PROUVÉ | majeur | Calculer le statut sur le stock libre. |
| S-10 | **Deux seuils sans lien.** La fiche article (`reorder_level`) alimente l'alerte ; la règle de réapprovisionnement alimente la proposition. Le statut des pièces critiques ignore la règle. | Règle à 10, stock 5, fiche à 0 : proposition de 20, mais pas de stock bas. Dans la copie, les 3 règles actives diffèrent toutes du seuil de la fiche. Le cas inverse (fiche seule, aucune proposition) est LU. | PROUVÉ | majeur | Une seule source, la règle. La fiche l'affiche. |
| S-11 | Stock de sécurité seul : aucune alerte dans Contrôle, mais une alerte au tableau de bord. Les deux écrans suivent des règles différentes. | Sécurité 8, stock 5 : absent de `low_stock_alerts_view` (PROUVÉ). `src/pages/Inventory.tsx` prend la sécurité d'abord et compare avec `<` ; la vue prend le seuil et compare avec `<=` (LU). | PROUVÉ / LU | moyen | Le tableau de bord lit la même vue que Contrôle. |
| S-12 | **La classe ABC de la fiche article est toujours vide.** Aucun écran ne la saisit, aucun calcul ne l'alimente, l'import ne la connaît pas. | 39 articles sur 39 sans classe. Seul usage : `src/components/inventory-catalog/CatalogueDetail.tsx:83`. Acceptée par `InventoryController.java:41` et par écriture directe. | PROUVÉ | moyen | Afficher la classe calculée par dépôt ; retirer la colonne ou en faire une valeur forcée. |
| S-13 | Deux vues ABC mortes, contradictoires et fausses : chiffre d'affaires livré pour l'une, consommation pour l'autre, limites 80 / 95 fixes. Le cumul inclut l'article courant. | Un article qui pèse 89 % est classé **B** ; dans trois sociétés, le seul article mouvementé (100 %) est classé **C**. Le calcul V96 donne **A**. Aucun lecteur dans `src`, Java ou les fonctions. `V9__public_views.sql:24` et `:370`. | PROUVÉ | mineur (sans effet tant qu'elles sont mortes) | Supprimer les deux vues. |
| S-14 | **Les écarts d'inventaire n'apparaissent pas dans Contrôle.** L'écran et l'indicateur « comptages ouverts » lisent l'ancienne table `inventory_counts`, que plus aucun écran ni fonction n'alimente. | Une campagne dans la base, 0 ligne dans la vue. `inventory_variance_view` ne lit que `inventory_counts` ; `useCreateInventoryCount` n'est appelé nulle part. `src/pages/InventoryControl.tsx:58`, `src/pages/Inventory.tsx:41`. | LU (campagne présente : annulée) | majeur | Lire les campagnes. |
| S-15 | L'ancien comptage reste ouvert par l'API, sans comptage à l'aveugle ni second contrôleur. | `post_inventory_count` est dans la liste permise (`InventoryController.java:35`). | LU | moyen | Le fermer avec S-14. |
| S-16 | **Le registre des équipements ne protège pas l'unité en stock.** | Une seule pompe en stock : deux équipements créés pour elle, puis sortie acceptée. Stock 0, deux équipements encore « disponibles » au dépôt. Seul le parc de garde est protégé. | PROUVÉ | majeur | Refuser plus d'équipements que d'unités et la sortie d'une unité enregistrée, ou exiger l'équipement à la sortie. |
| S-17 | **Aucun retrait d'équipement dans Stocks**, et un équipement déclassé en Maintenance peut être remis à quelqu'un. | Action `retire` : « Action équipement inconnue ». EQ-000028, `decommissioned`, remis à une personne : accepté, état `assigned`. | PROUVÉ | majeur | Un cycle de vie unique, lu par Stocks, Maintenance et Arrêts. |
| S-18 | Article, immobilisation, origine et parc d'un équipement ne se corrigent plus après création. | Champs permis de `inventory_equipment('save')` : nom, numéro du fabricant, modèle. | LU | moyen | Correction avec motif, tracée. |
| S-19 | La péremption d'un lot mouvementé se change sans motif ni trace, avec le droit de mouvement. | Magasinier : date portée à 2099. Un lot périmé redevient livrable. | PROUVÉ | moyen | Fonction avec motif et journal, droit distinct. |
| S-20 | Entrée à coût nul acceptée sans avertissement. | Article neuf, 5 unités sans coût : valeur 0,00. | PROUVÉ | moyen | Avertir ou refuser, selon un réglage. |
| S-21 | Mouvement daté dans le futur accepté ; il sert aussitôt aux sorties du jour. | +30 jours puis sortie du jour de la même quantité ; +400 jours accepté. La société d'essai n'a pas d'exercice ouvert : un calendrier fiscal limiterait la date. | PROUVÉ | moyen | Refuser les dates futures, avec réglage. |
| S-22 | Un ajustement ne s'annule pas : il faut en saisir un opposé, sans lien entre les deux. | Seule fonction d'annulation trouvée : celle de la reprise de stock. | LU | moyen | Annulation liée, comme pour les règlements. |
| S-23 | Tout membre de la société, même sans rôle, lit les mouvements, les coûts, les couches et les lots. | Membre sans aucun rôle : 0 article, mais 60 mouvements et 37 couches visibles. | PROUVÉ | moyen | Même condition de lecture que le catalogue. |
| S-24 | Un article seulement transféré est « Actif » dans le stock lent, sans date de sortie. Limites de 90 et 180 jours codées en dur. | Essai sur un article transféré une fois. `inventory_slow_moving_view`. | PROUVÉ | mineur | Ignorer les transferts ; mettre les limites en réglage. |
| S-25 | Plusieurs rapports calculent quantité × CMP au lieu de `stock_value` (V570). Écart possible en FIFO. | `inventory_kpis_view`, rotation, stock lent. | LU | mineur | Lire `stock_value`. |
| S-26 | Listes tronquées sans le dire : lots (2 000), types de stock (5 000), réservations (1 000). Dans le nuage, Supabase peut couper avant. Les quantités par lot sont lues sans pagination. | `src/hooks/use-stock-batches.ts:28`, `use-stock-types.ts:35`, `use-stock-reservations.ts:32`. Les totaux du tableau de bord, eux, lisent toutes les pages. | LU | moyen | Lire toutes les pages ou annoncer le total. |
| S-27 | Trous dans les tests Java : écriture directe de `item_locations`, suppression d'un dépôt, arrivée d'une alerte de stock, classe ABC affichée. | Recherche dans `services/api/src/test/java` : aucun résultat. | LU | moyen | Un test par correction. |

#### Limites de l'audit

Je n'ai pas ouvert les écrans dans un navigateur : téléphone et langue ne sont pas vérifiés. Je n'ai pas rejoué une campagne d'inventaire complète, ni une sortie de production. Sorties et retours de pièces de maintenance : code lu (`eam_post_part` passe par `stock_movements`), pas rejoués.

### 3. ABC, criticité et pièces de rechange : proposition

Trois notions différentes, à ne pas mélanger :

1. **ABC du stock = valeur.** Une seule classe, calculée par dépôt avec la politique V96, affichée dans la fiche. Elle sert à la fréquence de comptage.
2. **Criticité de l'équipement = conséquence d'une panne.** Elle appartient à la Maintenance.
3. **Criticité de la pièce = conséquence de son absence.** Un joint de classe C peut arrêter une machine A. Elle se propose depuis la nomenclature des machines critiques et se confirme à la main. Elle décide du seuil et de l'alerte.

Règle : la classe ABC ne diminue jamais la protection d'une pièce critique.

### 4. Décisions du propriétaire

| N° | Question | Recommandation |
|---|---|---|
| D-1 | Une seule classe ABC, calculée par dépôt ? | Oui. Supprimer les deux vues mortes ; pas de saisie manuelle au départ. |
| D-2 | Une pièce critique sans seuil : avertir, alerter ou refuser le marquage ? | Avertir au marquage et alerter dans la cloche ; refus en réglage. |
| D-3 | Qui marque une pièce critique ? | La Maintenance propose et marque ; les Stocks la voient et gèrent le seuil. |
| D-4 | Quelle source pour le seuil ? | La règle de réapprovisionnement. Reprendre les seuils des fiches. |
| D-5 | Le stock en contrôle qualité compte-t-il pour réapprovisionner ? | Bloqué et périmé : jamais. Contrôle qualité : réglage, compté par défaut. |
| D-6 | Qui retire un équipement ? | La Maintenance déclasse ; les Stocks et les Arrêts suivent. Refus tant qu'il est remis à quelqu'un. |
| D-7 | Une unité enregistrée comme équipement peut-elle être vendue ou sortie ? | Non, sauf si l'équipement est désigné et retiré en même temps. |
| D-8 | Coût nul et date future ? | Coût nul : avertir. Date future : refuser. Les deux en réglage. |

### 5. Ordre proposé

1. **Protéger** : S-01, S-02, S-03, S-19, S-23.
2. **Rendre les alertes et calculs vrais** : S-04 à S-07, S-09 à S-11, S-14, S-15.
3. **Pièces critiques et ABC** : S-08, S-12, S-13, après D-1 à D-4.
4. **Équipements** : S-16 à S-18, avec la Maintenance et les Arrêts.
5. **Finitions** : le reste. S-27 accompagne chaque lot.
