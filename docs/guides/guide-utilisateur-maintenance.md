# Guide utilisateur — Maintenance

Ce guide suit le travail réel, dans l'ordre : activer et paramétrer le module, décrire les équipements, déclarer une anomalie, préparer, exécuter et clôturer un ordre de travail, planifier le préventif, suivre les coûts et les indicateurs. Chaque étape dit **où cliquer**, **quel droit est requis** et **ce que le système vérifie**. English version : [user-guide-maintenance.en.md](user-guide-maintenance.en.md). Documentation technique : [../maintenance-technique.md](../maintenance-technique.md).

> **À retenir.** Rien n'est prérempli : référentiels (symptômes, causes, motifs), calendriers, gammes et comptes sont saisis par la société. Les équipements ne se créent pas ici : ils viennent du registre **Stocks → Données de base → Matériel**. La maintenance les décrit, les entretient et en suit l'historique.

Un résumé de ce guide est disponible dans l'application : menu **Documentation** (`/docs`), section « 13. Maintenance », en français et en anglais.

La langue de l'écran se choisit dans **Paramètres → Langues** (français ou anglais). Tout le module Maintenance est traduit.

---

## 1. Les écrans du module

Menu **Stocks → Maintenance** dans la barre latérale, organisé comme tous les modules :

| Entrée du menu | Adresse | Onglets | À quoi sert l'écran |
|---|---|---|---|
| Tableau de bord | `/maintenance` | — | Indicateurs du mois, ordres en retard et ordres en attente, tendances. |
| Transactions | `/maintenance/transactions` | Notifications, Ordres de travail, Prélèvement, Préventif, Planification, Mes travaux, Réclamations | Toutes les pièces du module : anomalies, ordres, plans préventifs, planning, travaux du technicien, réclamations de garantie. Un onglet n'apparaît qu'avec le droit correspondant. |
| Données de base | `/maintenance/master-data` | Équipements, Emplacements fonctionnels, Postes de travail, Calendriers, Gammes, Classes, Équipes, Garanties, Pièces critiques | Structure technique et référentiels de préparation. |
| Rapports | `/maintenance/reporting` | Coûts, Conduite du travail, Fiabilité, Techniciens, Garanties, Ordres | Une période, les indicateurs, puis un sujet par onglet avec ses graphes et ses tableaux. |
| Contrôle | `/maintenance/control` | Ordres en retard, Avis non traités, Écarts d'heures, Séparation des tâches | Un contrôle par onglet, avec son nombre de cas. Chaque liste se trie, se filtre et s'exporte. |
| Paramètres | `/maintenance/settings` | Données de base, Ordres de travail, Exécution et préventif, Comptabilisation, Planification et équipes, Permis de travail, Fiabilité et objectifs, Garanties | Les règles de la société, dans l'ordre où on les règle. |

Le module doit être actif pour la société (**Administration → Gestion des modules**). Sinon, chaque écran l'indique et aucune opération n'est acceptée.

**Tous les tableaux se lisent de la même façon.** Le menu de chaque en-tête trie, filtre ou masque la colonne. Les en-têtes se déplacent et s'élargissent. Les listes longues ont une recherche et des pages. Sur téléphone, une ligne devient une carte.

**Disposition.** Sur les listes principales, le bouton « Disposition » garde sous un nom les colonnes, leur ordre, leur largeur, le tri et les filtres. Une disposition est personnelle, ou visible par toute la société si vous en avez le droit.

**À jour sans recharger.** Quand un collègue modifie un ordre, une notification ou une alerte, votre liste se met à jour en quelques secondes. Les indicateurs et les rapports suivent au plus tard une minute après. Vos propres actions s'affichent aussitôt.

**Codes.** Les numéros et les codes sont attribués à l'enregistrement, selon **Paramètres → Numérotation des pièces**. Un code saisi à la main reste accepté.

---

## 2. Qui fait quoi : droits

Les droits se donnent dans **Paramètres → Rôles et autorisations**. Trois rôles sont fournis : **Technicien maintenance**, **Planificateur maintenance** et **Responsable maintenance**. Aucun ne modifie les paramètres du module : ce droit reste à l'administrateur, ou à un rôle que vous créez à partir du catalogue. L'onglet **Utilisateurs** montre le nom et l'adresse de chacun ; le crayon corrige un nom, et le changement va au journal.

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
| `maintenance.permit_issue` | Autoriser les permis de travail | Autoriser, prolonger et clore un permis ; retirer le cadenas d'un absent. |
| `maintenance.settings` | Paramétrer la maintenance | Écran Paramètres. |

Séparation des tâches appliquée par la base de données :
- l'auteur d'un ordre ne peut pas le libérer (paramètre activé par défaut) ;
- l'auteur d'un planning figé ne peut pas l'approuver (si le paramètre l'exige) ;
- la personne qui prépare un permis de travail ne peut pas l'autoriser (paramètre activé par défaut) ;
- toute opération vérifie le droit, même appelée sans passer par l'écran.

---

## 3. Paramétrer le module (Paramètres)

Droit `maintenance.settings`. L'écran a huit onglets. Chaque bloc s'enregistre séparément, et changer d'onglet garde la saisie commencée.

1. **Données de base** : symptômes, causes, dommages, parties d'objet, motifs de refus, de report et d'attente ; types d'avis avec le type d'ordre proposé ; délais par priorité. Un référentiel se désactive, il ne se supprime pas.
2. **Ordres de travail** :
   - « L'auteur d'un ordre ne peut pas le libérer ». Activé par défaut ;
   - contrôles avant la libération et avant la clôture technique : pour chacun, ne pas contrôler, avertir ou bloquer ;
   - nombre de niveaux de sous-ordres, de 1 à 5. Avec 1, les sous-ordres sont désactivés.
3. **Exécution et préventif** : contrôles de fin d'intervention obligatoires, horizon d'appel et tolérance du préventif, calcul préventif automatique, tolérance de sortie des pièces, saisie du temps réservée à la personne affectée, comptabilisation du coût de main-d'œuvre et son moment.
4. **Comptabilisation** : compte de charge et compte de contrepartie de la main-d'œuvre, compte des pièces consommées (vide = variation de stock), et passage des écritures au grand livre. Changer un compte exige aussi le droit `accounting.chart`. Un compte inactif ou de regroupement est refusé.
5. **Planification et équipes** : heures d'ouverture par jour ouvré, calendrier d'ouverture, approbation d'un planning figé par une autre personne, prise en compte des jours fériés et des absences.
6. **Permis de travail** : éteint par défaut. L'interrupteur l'allume pour la société et propose cinq types modifiables : consignation, travail électrique, à chaud, en hauteur, espace confiné. Chaque type dit s'il exige un cadenas, sa durée maximale et ses précautions.
7. **Fiabilité et objectifs** : conséquences qui donnent la criticité d'un équipement, et objectifs affichés sur les graphes. Sans objectif saisi, aucun jugement n'est affiché.
8. **Garanties** : alerte avant la fin d'une garantie et délai de réclamation.

Si le plan comptable remplace un compte choisi ici (remplacement de compte ou migration du plan), le paramétrage suit automatiquement le nouveau compte. L'opération est tracée dans l'historique.

---

## 4. Décrire les équipements (Données de base)

1. **Emplacements fonctionnels** : arborescence du site (atelier, ligne, poste). Import possible depuis Excel. Un clic ouvre la **fiche de l'emplacement** : équipements installés, avis et ordres ouverts, plans, pièces propres à l'emplacement. « Structure et pièces » déplie les équipements et leurs composants jusqu'au dernier niveau.
   - **Dix niveaux au plus**, du site au plus petit poste. La colonne **Niveau** dit où vous êtes. Exemple : Site (1) → Atelier (2) → Ligne (3) → Poste (4). Les équipements et leurs pièces viennent en plus.
   - Avec une structure de codification (Paramètres), le code donne le niveau et l'emplacement supérieur : `KOS-BRY-L1` se range sous `KOS-BRY`.
   - **Régler la structure** (Paramètres → Numérotation → Structures de codification) : choisir un modèle, **Simple** (`KOS-BRO-CR001`), **Industrie** (`KOS-USN-BRO-PRI-CR001`) ou **Personnalisé**, puis ajuster chaque niveau : nom, rôle, contenu, longueur, séparateur. L'aperçu montre le code obtenu. La forme se fige au premier emplacement créé ; les noms et les règles restent modifiables.
   - **Rôle d'un niveau** : site, usine, zone, système ou position. Il reste le même quel que soit le nom choisi. L'emplacement dit où et pour quelle fonction, l'équipement dit quelle machine, la nomenclature dit quelles pièces.
   - **Type de machine** : sous une zone ou un système, choisir `CR — Concasseur` propose `CR001`, puis `CR002`. La liste se règle dans la structure.
   - **Machine hors d'une position** : avertir (par défaut), refuser ou laisser faire. Un engin mobile n'est jamais refusé. « Une seule machine par position » est facultatif.
   - **Rattacher à une structure** : les anciens emplacements qui suivent déjà la forme entrent dans la structure, sans changer de code. L'écran donne la raison pour les autres.
   - Un emplacement ne se place jamais sous lui-même, même par import. Pour **désactiver** un emplacement, déplacez ou désactivez d'abord ce qu'il porte.
2. **Équipements** : la liste vient du registre Stocks. Pour chaque équipement :
   - **Décrire** : emplacement fonctionnel, équipement parent, criticité (A · Élevée, B · Moyenne, C · Faible ; vide : non classée), classe ;
   - **Fiche** : mise en service, installation sur un emplacement, démontage, déclassement. Une installation ne peut pas chevaucher une autre ;
   - **Évaluer la criticité** : une réponse par conséquence (sécurité, environnement, production, coût). Le niveau le plus haut l'emporte. Tant qu'il n'y a pas d'évaluation, la criticité choisie à la main reste valable ;
   - **Valeur de remplacement** : elle sert à comparer le coût d'entretien au prix d'un équipement neuf ;
   - **Permis exigé pour tout travail** (si la société utilise les permis) : aucun ordre sur cet équipement ne démarre sans ce permis ;
   - **Historique** : notifications, ordres et mouvements de garde ;
   - **Étiquettes QR** (sélection multiple) et **Identifier** : scanner ou saisir le code pour ouvrir l'équipement ;
   - **Importer** : modèle Excel des emplacements ou des équipements. Les en-têtes du modèle restent en français dans les deux langues.
3. **Postes de travail** : équipe d'intervention, effectif, heures par jour, taux horaire (XOF), calendrier. Le taux horaire sert au coût de la main-d'œuvre.
4. **Classes** : caractéristiques typées (texte, nombre, date, oui / non, liste de valeurs) héritées par les équipements de la classe.
5. **Gammes** : opérations, heures prévues, contrôles de fin d'intervention, pièces. Une gamme est versionnée : seule une version libérée s'applique à un ordre.
6. **Calendriers** : jours ouvrés et exceptions datées. Une exception remplace les heures du jour.
7. **Équipes** : chaque société définit ses propres rotations.
   - **Cycle** : choisir un cycle courant (7/7, 14/14, 21/21, 2/2, 5/2) ou écrire le sien. « 7x12, 7x0 » veut dire 7 jours à 12 h puis 7 jours de repos ;
   - **Équipe** : poste, cycle, puis trois dates. Le **jour de montée** peut tomber n'importe quel jour de la semaine. Le **jour de descente** est le dernier jour travaillé. La **montée suivante** ferme le repos. Changer la descente garde la durée du repos ;
   - **Dates au choix** : prendre « Choisir mes jours de montée et de descente » dans la liste des cycles, ou modifier les dates proposées. Le cycle correspondant est repris s'il existe, sinon créé ;
   - **Relève** : pour deux équipes qui se relaient en 7/7, garder les mêmes durées et décaler le jour de montée de 7 jours ;
   - **Membres ou effectif** : nommer les personnes, ou saisir seulement l'effectif. L'effectif compte les jours où aucun membre n'est rattaché ;
   - un poste **sans équipe** suit son effectif et son calendrier de jours ouvrés.
   La maintenance voit seulement « absent », jamais le motif.
8. **Garanties** : couverture de chaque équipement, à une date ou à une valeur de compteur.
9. **Pièces critiques** : pièces dont le manque arrête un équipement critique, avec leur stock disponible et leur seuil. Le seuil vient de la règle de réapprovisionnement des Stocks. Une pièce critique sous son seuil, ou sans seuil, arrive dans la cloche.

---

## 5. Du constat à la clôture (Transactions)

### 5.1 Notification

Onglet **Notifications**, droit `maintenance.notify`. Saisir le type d'avis, l'équipement, le symptôme, la priorité et la description. Le type d'avis dit quels champs sont attendus et propose le type d'ordre. L'écran fonctionne sur téléphone. Un clic sur une ligne ouvre la fiche de l'avis, avec ses onglets (avis, opérations, composants, pièces jointes, historique) et l'impression. « Modifier » ouvre un panneau sur le côté : la fiche reste visible derrière.

Le préparateur (`maintenance.plan`) **qualifie**, **refuse avec un motif**, ou **crée l'ordre**. L'ordre reprend le titre, la priorité et l'équipement ; la notification passe à « Ordre créé ». L'équipement ne change plus une fois l'ordre créé.

**Priorité** : proposée selon la classe de la machine, et selon qu'elle est arrêtée ou en marche. Elle reste modifiable. Le tableau se règle dans Paramètres.

**Avis refusé par erreur** : « Rouvrir » avec un motif. **Avis dont l'ordre est fini** : « Clore ».

**Alerte** : une panne déclarée arrive dans la cloche des préparateurs. Elle se ferme quand l'avis est traité.

Deux raccourcis :
- **Urgence** : cocher « Urgence : créer et libérer l'ordre tout de suite » dans la déclaration, puis « Déclarer et lancer l'ordre ». Les contrôles de la société restent appliqués : si la libération est refusée, l'ordre reste en brouillon avec le motif ;
- **Travail déjà fait** : petite intervention terminée, sans pièce ni coût à suivre. Elle est consignée avec ses heures, sans créer d'ordre.

### 5.2 Ordre de travail

Onglet **Ordres de travail**. Statuts : Brouillon → Libéré → En cours → Clôturé techniquement, ou Annulé (motif obligatoire). Un ordre ouvert peut aussi être **en attente** : l'attente s'ajoute à son statut.

La fiche de l'ordre a un en-tête et des onglets : Opérations, Composants, Temps, Coûts et prestations, Relations, Pièces jointes, Historique. « Modifier » ouvre un panneau avec l'en-tête, l'onglet Opérations et l'onglet Composants.

1. **Préparer l'ordre** (`maintenance.plan`) : objet, priorité, début prévu, opérations et heures prévues, pièces prévues avec dépôt, prestations externes. Appliquer une gamme reprend ses opérations, contrôles et pièces.
2. **Pièce non disponible** : l'onglet Composants montre le manque, une fois retiré ce que réservent les autres ordres libérés, les ventes, les ordres de fabrication lancés et les réservations de Stocks. Le stock bloqué ou en contrôle qualité ne compte pas. La colonne **Disponibilité** dit où en est chaque pièce : en stock, livraison à temps, livraison à risque, demandée, à demander. La partie **Approvisionnement** donne la quantité qui manque, la livraison prévue, la commande et le stock des autres dépôts. Deux choix : **Replanifier** l'ordre à la date de livraison, ou le **mettre en attente**, motif « Pièces » et reprise déjà proposés. Dans la liste des ordres, « Pièces à suivre » montre tous les ordres concernés. **Paramètres → Ordres de travail** dit si le manque avertit ou bloque la libération.
   **Demander l'achat** : crée une demande d'achat brouillon pour les pièces manquantes et les prestations pas encore demandées. Il faut le module Achats actif et le droit de demande d'achat. Pas de doublon.
3. **Libérer** (`maintenance.release`) : par une autre personne que l'auteur si la séparation des tâches est active. « Libérer et imprimer » prépare aussitôt la job card. Un contrôle qui bloque ou qui avertit donne la liste des points à compléter.
4. **Exécuter** (`maintenance.execute`) :
   - **Liste de prélèvement** : le document du magasinier, voir 5.3 ;
   - **Sortir des pièces** du stock et **retourner** l'inutilisé. Chaque sortie crée un mouvement de stock et, en inventaire permanent, une écriture : stock crédité, compte des pièces (ou variation de stock) débité, avec la section analytique de l'ordre ;
   - **Saisir du temps** par opération ou pour l'ordre entier ; **contre-passer** un temps erroné ;
   - **Contrôles** de fin d'intervention : conforme ou non conforme avec constat ;
   - **Pièces jointes** de l'ordre (photo, rapport) ;
   - **Travaux terminés** : confirmation finale **de l'opération choisie**. Chaque opération se termine ; les autres restent ouvertes.
   - Opération terminée sans temps supplémentaire : durée vide ou 0, avec la raison en note.
   - Seuls les contrôles de cette opération sont exigés ; la clôture vérifie ceux de tout l'ordre.
5. **Clôture technique** (`maintenance.close`) : compte rendu, cause, état de l'équipement (en état de marche, dégradé, hors d'usage). Elle ne touche ni la garde de l'équipement ni la comptabilité.
6. **Clôture financière** (`maintenance.financial_close`) : fige les coûts prévus et réels. Si le paramètre est actif, elle comptabilise la main-d'œuvre sur les deux comptes choisis.

7. **Sous-ordres** : découper une grande intervention. Le coût complet compte chaque ordre une fois. L'ordre supérieur se clôture après ses sous-ordres.

**Mettre en attente** (menu de l'ordre, droit `maintenance.plan` ou `maintenance.execute`) : dire pourquoi un ordre n'avance pas.
- Choisir le motif (pièces, arrêt de l'équipement, prestataire, main-d'œuvre, sécurité), et au besoin la reprise prévue et une note. Les motifs se règlent dans **Paramètres → Données de base**, type « Motif d'attente » ; cinq motifs courants sont créés à la première attente ;
- le temps et les pièces restent possibles. Seule la **clôture technique** attend la reprise ;
- **Reprendre les travaux** termine l'attente. Changer de motif en commence une nouvelle, pour que chaque motif garde ses jours ;
- la liste des ordres a le filtre **En attente**, le tableau de bord le nombre d'ordres, et **Rapports → Conduite du travail** les jours par motif.

**Rouvrir l'ordre** (droit `maintenance.close`) : un ordre clôturé techniquement redevient « En cours », avec un motif.
- Possible tant que la clôture financière n'est pas faite. Le compte rendu est gardé, à compléter à la prochaine clôture ;
- l'avis clos avec l'ordre ne se rouvre que si la case est cochée ;
- une panne encore ouverte est signalée à la clôture : donnez l'heure de remise en marche (règle réglable : avertir, refuser, rien) ;
- pour un travail de plus, **ajouter une opération**. Un sous-ordre se rouvre après son ordre supérieur ;
- pour un ordre préventif, la date de réalisation est mise à jour à la nouvelle clôture. Les appels suivants ne changent pas.

**Relations logiques** entre ordres (onglet **Relations**, droit `maintenance.plan`) :
- **Fin → début** : le suivant commence quand le précédent est fini. **Début → début** : il peut commencer dès que le précédent a commencé. Un décalage en jours s'ajoute au besoin ;
- la relation se saisit dans l'onglet, ou se trace dans le Gantt : tirer depuis le rond au bout d'une barre jusqu'à la ligne de l'autre ordre ;
- une relation **n'empêche rien** et **ne déplace rien** seule. Un ordre prévu trop tôt est signalé sur sa fiche, dans le Gantt et dans les conflits ;
- **Recaler les suivants** montre les nouvelles dates avant de les appliquer. Le motif de report est demandé. Un ordre déjà commencé ne bouge pas ;
- une boucle est refusée.

Actions groupées : cocher plusieurs ordres pour les libérer, les annuler, les exporter ou préparer une seule liste de prélèvement. Chaque refus est indiqué.

### 5.3 Liste de prélèvement et mouvements de pièces

La liste de prélèvement réunit les pièces à sortir du stock, par dépôt et par emplacement.

1. Onglet **Prélèvement** : il montre tous les ordres **libérés ou en cours** qui attendent des pièces, avec l'état du stock. Cliquer sur **Préparer**, ou cocher plusieurs ordres (50 au plus) puis **Préparer la liste**. Le bouton **Liste de prélèvement** d'un ordre ouvre la même liste.
2. Choisir un dépôt si les pièces viennent de plusieurs dépôts. Chaque ligne donne l'emplacement, la quantité à sortir et le stock. « Manque » signale un stock insuffisant.
3. **Imprimer** la liste (PDF) ou l'exporter (Excel, CSV). Elle porte les signatures « Prélevé par » et « Reçu par ».
4. Après le prélèvement, corriger au besoin la **Quantité sortie**, puis cliquer sur **Sortir du stock** (`maintenance.execute`). Un ordre refusé reste affiché avec son motif ; les autres sont servis.

**Sortie non prévue** (consommable, pièce de rechange oubliée) : onglet **Prélèvement** ou menu de l'ordre, bouton **Sortie non prévue**. Choisir l'ordre ouvert, le dépôt, les articles et les quantités, puis écrire le motif. L'ordre porte le coût. Si l'article était déjà prévu, le reste prévu est servi d'abord. Pour des consommables d'atelier sans travail précis, ouvrir un ordre permanent (par exemple « Consommables de l'atelier, janvier ») et y sortir les articles.

Pour corriger une sortie, ouvrir **Prélèvement**, onglet **Sorties récentes** : toute la sortie est cochée, décocher ce qui reste sorti. Dans l'ordre, onglet **Composants**, partie **Mouvements de pièces**, le même bouton coche seulement la ligne choisie.

- **Annuler la sortie** : erreur de saisie. Les pièces reviennent au même emplacement, avec le même lot, le même numéro de série et le même coût. Un seul motif, obligatoire, pour toutes les lignes cochées ; elles reviennent toutes, ou aucune. Une pièce qui n'était pas prévue quitte aussi l'ordre. Si aucun travail n'a commencé, l'ordre redevient « Libéré » ;
- **Retourner des pièces** : pièces non utilisées, même en partie. Elles gardent leur lot et leur numéro de série, et vous choisissez l'emplacement de rangement.

### 5.3 bis Qui fait le travail

- **Technicien et poste** : dans **Données de base → Équipes**, l'équipe porte le poste de travail et ses membres sont des employés RH, avec leur matricule et leurs dates. Un technicien n'a pas besoin de compte QERP ;
- **Affecter** : la liste montre « matricule, nom, poste, heures déjà prévues ce jour-là ». Les techniciens du poste viennent en premier ;
- **Confirmer** : la personne se choisit dans la même liste. La personne affectée est proposée. Le nom ne se saisit plus ;
- **Durée réelle** : choisir le début et la fin des travaux, la durée et la date se remplissent. Corriger la durée s'il y a eu une pause. Sans début ni fin, la durée se saisit ;
- **Par poste ou par technicien** : **Paramètres → Contrôles avant libération**. « Poste de travail sur chaque opération » suffit pour une gestion par poste. Ajouter « Personne affectée à chaque opération », en avertissement ou en blocage, pour une gestion par technicien.

### 5.3 ter Permis de travail et consignation

Consigner, c'est couper l'énergie, poser un cadenas pour que personne ne la remette, puis vérifier qu'il n'y en a plus. Le permis est l'autorisation écrite de commencer. L'onglet **Permis** de l'ordre paraît quand la société a allumé la fonction.

1. **Préparer un permis** (`maintenance.plan` ou `maintenance.execute`) : type, dangers, précautions, points à couper (disjoncteur, vanne…).
2. **Poser le cadenas** sur chaque point, avec son numéro, puis **Confirmer l'absence d'énergie** (`maintenance.execute`).
3. **Autoriser** jusqu'à une heure donnée (`maintenance.permit_issue`), par une autre personne que celle qui l'a préparé. L'écran dit ce qui manque encore. **Prolonger** repousse la fin, par exemple à la relève.
4. Faire le travail. Sans permis valable, démarrer une opération ou saisir du temps est refusé. Les sorties de pièces restent possibles pour préparer.
5. **Retirer le cadenas** : chacun retire le sien. Un responsable peut retirer celui d'un absent, avec un motif.
6. **Clore le permis**. L'ordre ne se clôture et ne s'annule pas tant qu'un permis est ouvert ou qu'un cadenas reste posé.

Un ordre sans permis, sur un équipement qui n'en exige pas, ne change pas. Le permis s'imprime pour l'affichage sur place, et la fiche de travail le rappelle. QERP enregistre les étapes : il ne remplace pas la vérification sur le terrain.

### 5.4 Mes travaux

Le technicien (`maintenance.execute`) y voit les opérations qui lui sont affectées, en **cartes** ou en **lignes**. Il démarre, sort les pièces, saisit les contrôles et termine l'opération. Un filtre sépare les travaux à démarrer et démarrés. Un même travail se fait sur téléphone.

### 5.5 Préventif

Onglet **Préventif**, droit `maintenance.preventive` :
- **Stratégies** : cycles (jours, semaines, mois, compteur) et paquets ;
- **Plans** : calendaires ou au compteur. Pour chaque cycle, choisir la **gamme** (*task list* dans SAP) : l'ordre créé reprend ses opérations, contrôles et pièces. Sans gamme, l'ordre naît vide et reste à préparer. Une gamme avec pièces exige le **dépôt de sortie**. Si la gamme n'existe pas encore, **Créer une gamme** l'ouvre sans quitter le plan ; elle est libérée puis choisie (`maintenance.engineering`) ;
- **Prévision des appels** : avant d'enregistrer, le plan montre ses prochains appels et la date de création de chaque ordre. Vous pouvez aussi l'enregistrer sans le programmer ;
- **Appel en avance** : quand l'ordre est créé. Trois choix : le réglage de la société, un nombre de jours avant l'échéance, ou une **part du cycle écoulée** (80 % d'un cycle de 30 jours : jour 24, soit 6 jours pour préparer). L'ordre n'est jamais créé avant l'échéance précédente du même cycle. La prévision affiche les jours restants pour préparer ;
- **Attendre que l'ordre précédent soit fait** (rythme fixe) : un seul ordre ouvert à la fois pour chaque cycle, sans changer les dates du plan ;
- **Échéance un jour non travaillé** (plans calendaires) : garder la date, avancer au jour travaillé précédent ou reculer au suivant. Seul le jour des travaux bouge : l'échéance et le rythme restent les mêmes. Les jours travaillés sont ceux du **poste de travail** de la gamme : équipes et leur cycle, sinon calendrier du poste, avec ses jours exceptionnels et les jours fériés RH si la société les retient. Un arrêt planifié n'est pas un repos. La date reste si la gamme n'a pas de poste, si le cycle est quotidien, ou si aucun jour n'est travaillé avant l'échéance voisine. Un ordre reculé et fait ce jour-là compte à l'heure ;
- **Regrouper les échéances proches** (plans calendaires à rythme fixe, au moins deux cycles) : nombre de jours, 0 au départ. Quand un cycle tombe le 10 et un autre le 12, une tolérance de 2 jours ou plus fait **un seul ordre le 10**. Un travail est avancé, jamais retardé. Une échéance déjà dépassée emmène celles des prochains jours. Chaque cycle garde ses propres dates : l'échéance suivante ne bouge pas. La tolérance reste plus courte que le cycle le plus court (30 jours au plus) et ne se combine pas avec l'attente de l'ordre précédent. La prévision et l'historique du plan montrent l'échéance propre de chaque cycle avancé.
- **Cycles qui tombent le même jour** : un seul ordre, avec les gammes de chaque cycle ;
- **Détail d'un plan** : cliquer sur son code. On y voit la prochaine échéance, la dernière réalisation, l'erreur éventuelle avec « Relancer ce plan », et **tout l'historique des appels** ;
- **Modifier** : nom, gamme, dépôt, priorité, nouveaux cycles. Une fois le plan appelé, le départ, le mode de calcul et l'intervalle des cycles appelés ne changent plus, et un cycle appelé ne se retire plus ;
- **Suspendre** : le plan ne crée plus d'ordres. À la réactivation, une seule échéance dépassée est rattrapée par cycle ;
- **Sauter un appel** : possible tant que l'ordre est en brouillon, motif obligatoire. L'ordre est annulé ; un saut ne compte pas comme un entretien réalisé ;
- **Date de réalisation** : c'est le jour des **derniers travaux confirmés**, pas le jour de la clôture. En mode « depuis la réalisation précédente », l'échéance suivante part de ce jour, ou du compteur relevé au plus tard ce jour-là ;
- **Échéancier** : prévision sur 30, 90, 180 ou 365 jours, sans création d'ordre, calculée comme le moteur. « Estimée » signale une hypothèse ;
- **Relevés** (`maintenance.measure`) : un relevé de compteur peut créer l'ordre préventif dû, une seule fois ;
- **Alertes** de seuil : prise en compte, convertie en notification ou écartée.

### 5.6 Planification

Onglet **Planification** :
- **Gantt** des ordres ; on déplace un ordre à la souris ou au clavier. La frise montre une période du calendrier : semaine, mois, trimestre ou semestre. « Période précédente » et « Période suivante » ajoutent la période voisine sans enlever celle affichée ;
- **sous le Gantt**, l'onglet Ressources donne la charge et la capacité de chaque poste par jour, puis de chaque technicien quand on déplie le poste. Le poste déplié dit aussi quelle rotation il suit. Chaque équipe y montre ses périodes : bande bleue « Travail », bande hachurée « Repos ». Un technicien absent du planning ce jour-là porte une lettre : R repos, F férié, A absent ;
- sur un jour de repos, des heures prévues restent affichées en rouge : le travail est planifié sur une personne qui n'est pas là ;
- l'onglet **Indicateurs** donne les ordres, les heures, le taux de charge et les arrêts ;
- **Semaine** : heures disponibles, prévues, terminées, réalisées et ajoutées par jour ; qui travaille quand, avec les surcharges ; ce qui était prévu et n'est pas terminé ; les motifs de report. L'objectif de charge se règle dans Paramètres, Fiabilité ;
- **charge des postes** : un tableau trié et filtré comme les autres. Un poste ouvre sa charge dans le temps et les opérations qui la font ;
- **calcul de la charge** : heures **restantes** des ordres ouverts. Les heures déjà confirmées et les opérations terminées ne comptent plus. Une opération longue se répartit sur les jours travaillés de la rotation, de son jour prévu à la fin de l'ordre. Sans jour propre, elle part du début de l'ordre. Exemple : 40 h pour une personne à 12 h par jour donnent 12, 12, 12 et 4 h. Avec deux personnes, la charge du jour double ;
- ce qui ne tient pas avant la fin de l'ordre reste sur le dernier jour travaillé, en **surcharge** ;
- les ordres dont la fin est passée sont comptés à part, **en retard**, jusqu'à leur replanification ;
- conflits de capacité et de calendrier signalés avec leur cause ;
- **report motivé** d'un ordre ;
- **arrêts planifiés** : regrouper les ordres qui exigent un arrêt de l'équipement ;
- **couleurs de charge** : bleu = sous-chargé (moins de 80 %), vert = normal (de 80 à 100 %), rouge = surcharge (plus de 100 %). Le chiffre est toujours écrit. Le seuil de 80 % se règle par société : objectif « Charge planifiée de la semaine, au moins (%) ». Repère courant : planifier 100 % des heures disponibles, moins (65 à 75 %) quand les urgences sont nombreuses ;
- **ordres non exécutés dans la semaine** : rien n'est déplacé en silence. L'onglet **Semaine** les liste sous « Prévu et non terminé ». Si la fin de l'ordre n'est pas passée, ses heures restantes se répartissent à partir d'aujourd'hui. Si elle est passée, elles sont comptées « en retard » jusqu'à la nouvelle date, avec un motif de report ;
- **charge des postes** : un encadré signale les heures restantes sans poste actif, ou d'un ordre sans date, absentes de la charge, avec les ordres à compléter ;
- **planning figé** (référence) : comparer le réalisé au planning approuvé, avec les heures réelles et les jours de travaux. L'approbation exige `maintenance.approve_baseline`.

### 5.7 Réclamations de garantie

Sur un équipement sous garantie, créer la réclamation depuis l'ordre. Les lignes viennent des coûts réels, selon la couverture, et restent modifiables avant l'envoi. Suivre ensuite la réponse du garant, le montant accordé et le retour de la pièce. Le stock n'est pas touché.

---

## 6. Suivre (Rapports et Contrôle)

**Rapports** (`maintenance.reports`), un onglet par sujet :
- **Coûts** : prévus et réels par ordre (pièces, main-d'œuvre, prestations), passage du prévu au réel, coût rapporté à la valeur de remplacement ;
- **Conduite du travail** : carnet en semaines de travail, respect du planning, part du travail planifié, jours d'attente par motif ;
- **Fiabilité** : MTTR, MTBF, disponibilité rapportée au temps d'ouverture, équipements les plus arrêtés, matrice de criticité, Pareto des dommages, causes, symptômes et parties d'objet ;
- **Techniciens** : heures saisies par personne ;
- **Garanties** : couvertures et réclamations ;
- **Ordres** : la liste, exportable avec `maintenance.export`.

Le respect du préventif compte à part les appels sautés. Un indicateur sans données affiche « non disponible », jamais zéro. Un objectif saisi dans les paramètres s'affiche sur le graphe.

**Contrôle** : ordres en retard, notifications non traitées, écarts entre heures prévues et réelles des ordres clôturés, permis ouverts avec leurs cadenas (si la société les utilise), état de la séparation des tâches.

### 6.1 Échanges avec les autres modules

| Module | Ce que la Maintenance envoie ou lit |
|---|---|
| Stocks | Sorties, retours et annulations de pièces au coût moyen ; pièces des ordres libérés réservées dans la projection et le réapprovisionnement. |
| Achats | Demande d'achat brouillon depuis l'ordre ; dates des commandes et réceptions lues pour la disponibilité des pièces. Annuler un ordre n'annule pas ses demandes d'achat : prévenez les Achats. |
| Fournisseurs | Prestation facturée et approuvée : elle passe de l'**engagé** au **réel** de l'ordre. |
| Grand livre | Pièces sorties et, si activé, main-d'œuvre, avec la section analytique de l'ordre. Rapprochement dans Contrôle. |
| RH | Matricules, équipes, congés approuvés et jours fériés, déduits de la capacité. |
| Arrêts (Downtime) | Une panne déclarée en production crée ou propose un avis, selon la classe de la machine. Elle ne crée jamais d'ordre. La reprise donne la fin de la panne. La fiche de l'équipement montre ses derniers arrêts. |
| Stocks | Le disponible et le seuil d'une pièce critique sont ceux des Stocks. Une unité inscrite au parc d'équipements ne se consomme pas comme une pièce. |
| Production | Les opérations de fabrication citent les postes de travail de la Maintenance. |

**Engagé** : ce qui reste à recevoir (pièces) ou à facturer (prestations). La clôture financière attend que l'engagé soit à zéro.

---

## 7. Messages fréquents

| Message | Cause | Que faire |
|---|---|---|
| « Droit requis : … » | Le rôle ne porte pas ce droit. | Demander le droit à l'administrateur. |
| « La société active a changé : rechargez la page » | La société a été changée dans un autre onglet. | Recharger la page. |
| « Donnée modifiée entre-temps par un autre utilisateur » | Quelqu'un a enregistré la même donnée avant vous. | Recharger, puis recommencer. |
| Compte refusé | Compte inactif ou de regroupement. | Choisir un compte mouvementable actif. |
| Libération refusée | Vous êtes l'auteur de l'ordre. | Faire libérer par une autre personne. |
| Clôture technique refusée : ordre en attente | L'attente n'est pas terminée. | Cliquer sur « Reprendre les travaux », puis clôturer. |
| Réouverture refusée | La clôture financière est faite, ou l'ordre supérieur est clôturé. | Créer un nouvel ordre, ou rouvrir d'abord l'ordre supérieur. |
| « Travail interdit : … » | Le permis manque, n'est pas autorisé, est expiré, ou un cadenas est déjà retiré. | Ouvrir l'onglet Permis de l'ordre et faire l'étape manquante. |
| Clôture ou annulation refusée : permis | Un permis est ouvert ou un cadenas reste posé. | Retirer les cadenas, clore le permis, puis recommencer. |
| Clôture technique refusée | Au moins une opération sans confirmation finale, ou des contrôles manquants. Le message nomme les opérations restantes. | Terminer chaque opération et saisir les contrôles. |

## 8. Parcours d'essai de 15 minutes

À faire dans une société de test, avec des données inventées, jamais dans une vraie société. Il faut deux comptes : un préparateur et une seconde personne pour libérer les ordres. Les durées sont un objectif de facilité d'emploi, pas une note.

1. **2 min.** Maintenance → Données de base → Équipements. Chercher « broyeur » et ouvrir sa fiche. L'emplacement, l'équipement parent, les notifications et les ordres s'affichent.
2. **2 min.** Emplacements fonctionnels : ouvrir la branche du site. L'arbre site / usine / broyage et ses équipements se lisent.
3. **2 min.** Transactions → Notifications : en qualifier une, puis créer son ordre. L'ordre s'ouvre depuis la notification.
4. **3 min.** Sur l'ordre, ajouter au moins deux opérations avec poste de travail et heures. L'auteur essaie de libérer et reçoit un refus motivé. La seconde personne libère.
5. **3 min.** Confirmer la première opération comme terminée, puis tenter la clôture technique. Elle est refusée, car la seconde opération n'est pas confirmée.
6. **2 min.** Confirmer la seconde opération, puis clôturer. L'ordre est « Clôturé techniquement » ; la clôture financière reste à part.
7. **1 min.** Réduire la fenêtre à la largeur d'un téléphone. L'action principale reste visible en bas, rien n'est coupé et la page ne défile pas de côté.

Noter les blocages, les mots peu clairs, les clics inutiles et les champs manquants. La fiche `maintenance-reception-metier.md` contient le tableau à remplir.
