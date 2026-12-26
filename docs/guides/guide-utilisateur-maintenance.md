# Guide utilisateur — Maintenance

Ce guide suit le travail réel, dans l'ordre : activer et paramétrer le module, décrire les équipements, déclarer une anomalie, préparer, exécuter et clôturer un ordre de travail, planifier le préventif, suivre les coûts et les indicateurs. Chaque étape dit **où cliquer**, **quel droit est requis** et **ce que le système vérifie**. English version : [user-guide-maintenance.en.md](user-guide-maintenance.en.md). Documentation technique : [../maintenance-technique.md](../maintenance-technique.md).

> **À retenir.** Rien n'est prérempli : référentiels (symptômes, causes, motifs), calendriers, gammes et comptes sont saisis par la société. Les équipements ne se créent pas ici : ils viennent du registre **Stocks → Données de base → Matériel**. La maintenance les décrit, les entretient et en suit l'historique.

Un résumé de ce guide est disponible dans l'application : menu **Documentation** (`/docs`), section « 13. Maintenance ».

La langue de l'écran se choisit dans **Paramètres → Langues** (français ou anglais). Tout le module Maintenance est traduit.

---

## 1. Les écrans du module

Menu **Stocks → Maintenance** dans la barre latérale, organisé comme tous les modules :

| Entrée du menu | Adresse | Onglets | À quoi sert l'écran |
|---|---|---|---|
| Tableau de bord | `/maintenance` | — | Ordres dont le début prévu est dépassé. |
| Transactions | `/maintenance/transactions` | Notifications, Ordres de travail, Préventif, Planification | Toutes les pièces du module : anomalies, ordres, plans préventifs, planning. `?tab=` ouvre un onglet. |
| Données de base | `/maintenance/master-data` | Emplacements fonctionnels, Équipements, Postes de travail, Classes, Gammes, Calendriers | Structure technique et référentiels de préparation. |
| Rapports | `/maintenance/reporting` | — | Indicateurs, coûts prévus et réels, fiabilité, Pareto des défaillances, liste des ordres exportable. |
| Contrôle | `/maintenance/control` | Ordres en retard, Avis non traités, Écarts d'heures, Séparation des tâches | Un contrôle par onglet, avec son nombre de cas. Chaque liste se trie, se filtre et s'exporte. |
| Paramètres | `/maintenance/settings` | — | Libération, préventif, clôture, comptabilisation, temps d'ouverture, planning figé, référentiels. |

Le module doit être actif pour la société (**Administration → Modules**). Sinon, chaque écran l'indique et aucune opération n'est acceptée.

---

## 2. Qui fait quoi : droits

Les droits se donnent dans **Paramètres → Rôles et autorisations**. Par défaut, seul l'administrateur de la société les détient tous : créez des rôles sur mesure (technicien, préparateur, responsable) à partir du catalogue.

| Droit | Libellé | Utilisé pour |
|---|---|---|
| `maintenance.notify` | Déclarer une anomalie de maintenance | Créer une notification (depuis un poste ou un téléphone). |
| `maintenance.plan` | Préparer les ordres de travail | Qualifier les notifications, créer et préparer les ordres, planifier, demander l'achat. |
| `maintenance.release` | Libérer les ordres de travail | Rendre un ordre exécutable. |
| `maintenance.execute` | Exécuter les ordres (pièces et temps) | Sortir et retourner des pièces, saisir et contre-passer du temps, saisir les contrôles. |
| `maintenance.close` | Clôturer techniquement | Clôture technique après la confirmation finale de chaque opération. |
| `maintenance.financial_close` | Clôturer financièrement | Figer les coûts et comptabiliser la main-d'œuvre. |
| `maintenance.master_data` | Gérer emplacements et objets techniques | Emplacements, description des équipements, fiche (mise en service, installation, démontage, déclassement), import. |
| `maintenance.engineering` | Gérer gammes, nomenclatures, classes, postes | Gammes, classes et caractéristiques, postes de travail, calendriers, prestations. |
| `maintenance.preventive` | Gérer le préventif | Plans, stratégies, lancement de la planification préventive. |
| `maintenance.measure` | Saisir les relevés | Relevés de compteur et de mesure. |
| `maintenance.approve_baseline` | Approuver un planning figé | Approuver ou refuser une référence de planning. |
| `maintenance.reports` | Consulter coûts et indicateurs | Écran Rapports (coûts, fiabilité, indicateurs). |
| `maintenance.export` | Exporter | Exports Excel, CSV et PDF. |
| `maintenance.settings` | Paramétrer la maintenance | Écran Paramètres. |

Séparation des tâches appliquée par la base de données :
- l'auteur d'un ordre ne peut pas le libérer (paramètre activé par défaut) ;
- l'auteur d'un planning figé ne peut pas l'approuver (si le paramètre l'exige) ;
- toute opération vérifie le droit, même appelée sans passer par l'écran.

---

## 3. Paramétrer le module (Paramètres)

Droit `maintenance.settings`. Chaque bloc s'enregistre séparément.

1. **Libération des ordres** : « L'auteur d'un ordre ne peut pas le libérer ». Activé par défaut.
2. **Préventif, clôture et comptabilisation** :
   - contrôles de fin d'intervention obligatoires avant la clôture technique ;
   - horizon d'appel par défaut et tolérance du préventif, en jours ;
   - comptabiliser le coût de main-d'œuvre à la clôture financière : choisir un **compte de charge** et un **compte de contrepartie** (production immobilisée ou transfert de charges), distincts ;
   - **compte des pièces consommées par les ordres** : vide = variation de stock (comportement par défaut). Changer ce compte exige aussi le droit `accounting.chart`. Un compte inactif ou de regroupement est refusé.
3. **Disponibilité et planning figé** : heures d'ouverture par jour ouvré (plus de 0, au plus 24), calendrier d'ouverture, et « un planning figé doit être approuvé par une autre personne que son auteur ».
4. **Référentiels** : symptômes, causes, dommages, parties d'objet, motifs de refus et de report. Aucun n'est prérempli. Un référentiel se désactive, il ne se supprime pas.

Si le plan comptable remplace un compte choisi ici (remplacement de compte ou migration du plan), le paramétrage suit automatiquement le nouveau compte. L'opération est tracée dans l'historique.

---

## 4. Décrire les équipements (Données de base)

1. **Emplacements fonctionnels** : arborescence du site (atelier, ligne, poste). Code, nom, emplacement parent. Import possible depuis Excel.
2. **Équipements** : la liste vient du registre Stocks. Pour chaque équipement :
   - **Décrire** : emplacement fonctionnel, équipement parent, criticité (faible, moyenne, élevée), classe ;
   - **Fiche** : mise en service, installation sur un emplacement, démontage, déclassement. Une installation ne peut pas chevaucher une autre ;
   - **Historique** : notifications, ordres et mouvements de garde ;
   - **Étiquettes QR** (sélection multiple) et **Identifier** : scanner ou saisir le code pour ouvrir l'équipement ;
   - **Importer** : modèle Excel des emplacements ou des équipements. Les en-têtes du modèle restent en français dans les deux langues.
3. **Postes de travail** : équipe d'intervention, effectif, heures par jour, taux horaire (XOF), calendrier. Le taux horaire sert au coût de la main-d'œuvre.
4. **Classes** : caractéristiques typées (texte, nombre, date, oui / non, liste de valeurs) héritées par les équipements de la classe.
5. **Gammes** : opérations, heures prévues, contrôles de fin d'intervention, pièces. Une gamme est versionnée : seule une version libérée s'applique à un ordre.
6. **Calendriers** : jours ouvrés et exceptions datées. Une exception remplace les heures du jour.

---

## 5. Du constat à la clôture (Transactions)

### 5.1 Notification

Onglet **Notifications**, droit `maintenance.notify`. Saisir l'équipement, le symptôme, la priorité et la description. L'écran fonctionne sur téléphone.

Le préparateur (`maintenance.plan`) **qualifie**, **refuse avec un motif**, ou **crée l'ordre**. L'ordre reprend le titre, la priorité et l'équipement ; la notification passe à « Ordre créé ».

### 5.2 Ordre de travail

Onglet **Ordres de travail**. Statuts : Brouillon → Libéré → En cours → Clôturé techniquement, ou Annulé (motif obligatoire).

1. **Préparer l'ordre** (`maintenance.plan`) : objet, priorité, début prévu, opérations et heures prévues, pièces prévues avec dépôt, prestations externes. Appliquer une gamme reprend ses opérations, contrôles et pièces.
2. **Demander l'achat** : crée une demande d'achat brouillon pour les pièces manquantes et les prestations pas encore demandées. Il faut le module Achats actif et le droit de demande d'achat. Pas de doublon.
3. **Libérer** (`maintenance.release`) : par une autre personne que l'auteur si la séparation des tâches est active.
4. **Exécuter** (`maintenance.execute`) :
   - **Sortir des pièces** du stock et **retourner** l'inutilisé. Chaque sortie crée un mouvement de stock et, en inventaire permanent, une écriture : stock crédité, compte des pièces (ou variation de stock) débité, avec la section analytique de l'ordre ;
   - **Saisir du temps** par opération ou pour l'ordre entier ; **contre-passer** un temps erroné ;
   - **Contrôles** de fin d'intervention : conforme ou non conforme avec constat ;
   - **Pièces jointes** de l'ordre (photo, rapport) ;
   - **Travaux terminés** : confirmation finale **de l'opération choisie**. Chaque opération se termine ; les autres restent ouvertes.
   - Opération terminée sans temps supplémentaire : durée vide ou 0, avec la raison en note.
   - Seuls les contrôles de cette opération sont exigés ; la clôture vérifie ceux de tout l'ordre.
5. **Clôture technique** (`maintenance.close`) : compte rendu, cause, état de l'équipement (en état de marche, dégradé, hors d'usage). Elle ne touche ni la garde de l'équipement ni la comptabilité.
6. **Clôture financière** (`maintenance.financial_close`) : fige les coûts prévus et réels. Si le paramètre est actif, elle comptabilise la main-d'œuvre sur les deux comptes choisis.

Actions groupées : sélectionner plusieurs ordres pour les libérer ou les annuler en une fois. Chaque refus est indiqué.

### 5.3 Préventif

Onglet **Préventif**, droit `maintenance.preventive` :
- **Stratégies** : cycles (jours, semaines, mois, compteur) et paquets ;
- **Plans** : calendaires ou au compteur. Pour chaque cycle, choisir la **gamme** : l'ordre créé reprend ses opérations, contrôles et pièces. Sans gamme, l'ordre naît vide et reste à préparer. Une gamme avec pièces exige le **dépôt de sortie** ;
- **Appel en avance** : nombre de jours avant l'échéance où l'ordre est créé (vide : réglage de la société) ;
- **Détail d'un plan** : cliquer sur son code. On y voit la prochaine échéance, la dernière réalisation, l'erreur éventuelle avec « Relancer ce plan », et **tout l'historique des appels** ;
- **Modifier** : nom, gamme, dépôt, priorité, nouveaux cycles. Une fois le plan appelé, le départ, le mode de calcul et l'intervalle des cycles appelés ne changent plus, et un cycle appelé ne se retire plus ;
- **Suspendre** : le plan ne crée plus d'ordres. À la réactivation, une seule échéance dépassée est rattrapée par cycle ;
- **Sauter un appel** : possible tant que l'ordre est en brouillon, motif obligatoire. L'ordre est annulé ; un saut ne compte pas comme un entretien réalisé ;
- **Date de réalisation** : c'est le jour des **derniers travaux confirmés**, pas le jour de la clôture. En mode « depuis la réalisation précédente », l'échéance suivante part de ce jour, ou du compteur relevé au plus tard ce jour-là ;
- **Échéancier** : prévision sur 30, 90, 180 ou 365 jours, sans création d'ordre, calculée comme le moteur. « Estimée » signale une hypothèse ;
- **Relevés** (`maintenance.measure`) : un relevé de compteur peut créer l'ordre préventif dû, une seule fois ;
- **Alertes** de seuil : prise en compte, convertie en notification ou écartée.

### 5.4 Planification

Onglet **Planification** :
- **Gantt** des ordres ; on déplace un ordre à la souris ou au clavier. La frise montre une période du calendrier : semaine, mois, trimestre ou semestre. « Période précédente » et « Période suivante » ajoutent la période voisine sans enlever celle affichée ;
- **sous le Gantt**, l'onglet Ressources donne la charge et la capacité de chaque poste par jour, puis de chaque technicien quand on déplie le poste. L'onglet Indicateurs donne les ordres, les heures, le taux de charge et les arrêts ;
- **charge des postes** : un tableau trié et filtré comme les autres. Un poste ouvre sa charge dans le temps et les opérations qui la font ;
- conflits de capacité et de calendrier signalés avec leur cause ;
- **report motivé** d'un ordre ;
- **arrêts planifiés** : regrouper les ordres qui exigent un arrêt de l'équipement ;
- **charge des postes** : un encadré signale les heures prévues sans poste actif ou sans jour d'exécution, absentes de la charge, avec les ordres à compléter ;
- **planning figé** (référence) : comparer le réalisé au planning approuvé, avec les heures réelles et les jours de travaux. L'approbation exige `maintenance.approve_baseline`.

---

## 6. Suivre (Rapports et Contrôle)

**Rapports** (`maintenance.reports`) : carnet d'ordres, respect du préventif (avec le nombre d'appels sautés, hors du taux), MTTR, MTBF, disponibilité rapportée au temps d'ouverture, coûts prévus et réels par ordre (pièces, main-d'œuvre, prestations), Pareto des dommages, causes, symptômes et parties d'objet. Un indicateur sans données affiche « non disponible », jamais zéro. Export de la liste des ordres (`maintenance.export`).

**Contrôle** : ordres en retard, notifications non traitées, écarts entre heures prévues et réelles des ordres clôturés, état de la séparation des tâches.

---

## 7. Messages fréquents

| Message | Cause | Que faire |
|---|---|---|
| « Droit requis : … » | Le rôle ne porte pas ce droit. | Demander le droit à l'administrateur. |
| « La société active a changé : rechargez la page » | La société a été changée dans un autre onglet. | Recharger la page. |
| « Donnée modifiée entre-temps par un autre utilisateur » | Quelqu'un a enregistré la même donnée avant vous. | Recharger, puis recommencer. |
| Compte refusé | Compte inactif ou de regroupement. | Choisir un compte mouvementable actif. |
| Libération refusée | Vous êtes l'auteur de l'ordre. | Faire libérer par une autre personne. |
| Clôture technique refusée | Au moins une opération sans confirmation finale, ou des contrôles manquants. Le message nomme les opérations restantes. | Terminer chaque opération et saisir les contrôles. |
