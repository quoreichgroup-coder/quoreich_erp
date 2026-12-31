# Guide utilisateur — RH et paie

Ce guide suit le travail réel, dans l'ordre : paramétrer la société, créer les salariés, gérer les congés, préparer et payer la paie, traiter une sortie. Chaque étape dit **où cliquer**, **qui peut le faire** et **ce que le système vérifie**. English version: [user-guide-hr-payroll.en.md](user-guide-hr-payroll.en.md). Référence technique (équipe informatique) : [45-rh-paie-reference-technique.md](../audit-erp/45-rh-paie-reference-technique.md).

> **À retenir.** QUOREICH ne contient aucun taux légal préenregistré. Les taux de cotisation, les tranches d'impôt, les jours fériés, les indemnités de sortie sont saisis par la société, avec leur source officielle, puis **validés par une autre personne**. Tant qu'ils ne sont pas validés, aucun calcul de paie ou de solde de tout compte n'est possible.

La langue de l'écran se choisit dans **Paramètres → Langues** (français ou anglais). Tout le module RH et paie est traduit.

*Mise à jour du 19 décembre 2026 : détails du salarié en lecture seule, listes avec recherche et pages, référentiels en tableau, logo de la société et mode de règlement sur le bulletin.*

---

## 1. Les écrans du module

Menu **RH et paie** (barre latérale) :

| Entrée du menu | Adresse | À quoi sert l'écran |
|---|---|---|
| Tableau de bord | `/hr` | Effectif, masse salariale, cycles à traiter, alertes. |
| Transactions → Saisie de paie | `/hr/transactions` | Créer un cycle de paie et suivre les cycles en cours. |
| Transactions → Cycles de paie | `/hr/payroll` | Liste complète des cycles, filtres, export, ouverture d'un cycle. |
| Transactions → Temps et absences | `/hr/time` | Demandes de congés, absences, heures supplémentaires ; soldes ; jours fériés. |
| Transactions → Paiement des salaires | `/hr/payments` | Lots de paiement, fichier bancaire, retours de la banque, avances. |
| Données de base | `/hr/employees` | Dossiers des salariés, import, mouvements, contrats. |
| Rapports | `/hr/reporting` | Registre de paie, paie par département, exports Excel / PDF. |
| Contrôle | `/hr/control` | Équilibre des écritures, cycles à vérifier. |
| Mon espace RH | `/hr/me` | Le salarié demande ses congés et voit ses soldes. |
| Paramètres | `/hr/settings` | Toutes les règles de la société (voir section 3). |

Les montants (salaires, coordonnées bancaires) sont **masqués** pour les personnes qui n'ont pas le droit « Voir les données RH sensibles ».

Les listes du module (salariés, demandes de congés, soldes, types de temps, comptes du libre-service, référentiels) ont une zone de **recherche** et s'affichent par **pages de 15 lignes**. Tous les écrans s'utilisent sur téléphone comme sur grand écran, et au clavier (touche Tab).

---

## 2. Qui fait quoi : rôles et droits

Les droits se donnent dans **Paramètres → Rôles et autorisations**. Un rôle système ne se modifie pas. Pour un besoin particulier, créez un rôle sur mesure à partir du catalogue de droits.

Le système applique la **séparation des tâches** :
- la personne qui prépare un cycle ne peut pas l'approuver ;
- la personne qui saisit une règle ne peut pas la valider ;
- la personne qui soumet un mouvement, une variable ou un congé ne peut pas l'approuver.

### Rôles système RH

| Rôle | Pour qui | Ce qu'il peut faire |
|---|---|---|
| Gestionnaire RH (`hr_clerk`) | Assistant RH | Créer et modifier les salariés, soumettre des mouvements, saisir les congés, **créer un cycle de paie**, consulter la paie (montants masqués). |
| Approbateur RH (`hr_approver`) | Responsable RH | Approuver les mouvements, les congés et les cycles de paie ; **approuver les lots de paiement** ; voir les montants. |
| Gestionnaire de paie (`payroll_officer`) | Comptable paie | Exécuter la paie, gérer les rémunérations et les coordonnées bancaires, **préparer les lots de paiement des salaires**, voir les montants. |
| Auditeur RH (`hr_auditor`) | Contrôle interne | Tout consulter, montants compris ; auditer la paie ; exporter. Aucune modification. |
| Administrateur RH (`hr_admin`) | Directeur RH | Tous les droits RH, dont le paramétrage et la validation des règles. |
| Tous les rôles | Chaque salarié | Libre-service : ses propres congés et soldes. |

### Catalogue des droits RH

| Droit | Libellé | Rôles par défaut |
|---|---|---|
| `hr.view_employees` | Consulter les dossiers salariés | admin, hr_admin, hr_approver, hr_auditor, hr_clerk, payroll_officer |
| `hr.manage_employees` | Gérer les salariés | admin, hr_admin, hr_clerk |
| `hr.view_sensitive` | Voir les données RH sensibles (montants, banque) | admin, hr_admin, hr_approver, hr_auditor, payroll_officer |
| `hr.manage_bank_details` | Gérer les coordonnées bancaires | admin, hr_admin, payroll_officer |
| `hr.manage_compensation` | Gérer les rémunérations | admin, hr_admin, payroll_officer |
| `hr.create_employee_movement` | Soumettre un mouvement RH | admin, hr_admin, hr_clerk |
| `hr.approve_employee_movement` | Approuver un mouvement RH | admin, hr_admin, hr_approver |
| `hr.view_employee_history` | Consulter l'historique RH | tous les rôles RH |
| `hr.time_request` | Saisir les absences, congés et heures | admin, hr_admin, hr_clerk |
| `hr.time_approve` | Approuver les absences, congés et heures | admin, hr_admin, hr_approver |
| `hr.time_settings` | Paramétrer les absences, congés et heures | admin, hr_admin |
| `hr.self_service` | Libre-service salarié | tous les rôles |
| `hr.create_payroll_run` | Créer un cycle de paie | admin, hr_admin, hr_clerk |
| `hr.run_payroll` | Calculer la paie | admin, hr_admin |
| `hr.approve_payroll_run` | Approuver un cycle de paie | admin, hr_admin, hr_approver |
| `hr.execute_payroll` | Exécuter (comptabiliser) la paie | admin, hr_admin, payroll_officer |
| `hr.reverse_payroll` | Contrepasser un cycle comptabilisé | admin, hr_admin |
| `hr.view_payroll` | Consulter la paie | tous les rôles RH |
| `hr.audit_payroll` | Auditer la paie | admin, hr_admin, hr_auditor |
| `hr.payroll_payment` | Préparer et émettre les virements de salaires | admin, hr_admin, payroll_officer |
| `hr.payroll_payment_approve` | Approuver les virements de salaires | admin, hr_approver |
| `hr.payroll_settings` | Modifier les paramètres de paie | admin, hr_admin |
| `hr.payroll_rules_validate` | Valider les règles légales de paie | admin, hr_admin |
| `hr.manage_payroll_components` | Configurer les rubriques de paie | admin, hr_admin |
| `hr.manage_movement_settings` | Configurer les types et motifs de mouvements | admin, hr_admin |
| `hr.manage_employee_number_settings` | Configurer la numérotation des salariés | admin, hr_admin |
| `hr.export` | Exporter les données RH | admin, hr_admin, hr_approver, hr_auditor, payroll_officer |

> **Changement du 17 décembre 2026 (migration V329).** Le gestionnaire RH crée maintenant un cycle de paie comme l'écran le propose (avant, la base de données le refusait). Le gestionnaire de paie prépare les lots de paiement des salaires. Le gestionnaire RH ne voit plus les montants : c'était déjà la règle de la base, l'écran l'affiche désormais aussi.

---

## 3. Paramétrer la société (une seule fois, puis à chaque changement de loi)

Ouvrez **RH et paie → Paramètres**. Faites les onglets dans cet ordre.

### 3.0 Avant de commencer : identité et logo de la société
Le bulletin de paie reprend l'identité de la société et son logo. Ouvrez **Paramètres → Société** (`/settings?tab=company`) ; l'assistant de création de société propose le même champ.
- **Logo (PNG ou JPEG, 290 Ko au plus)** : il est imprimé en tête de toutes les pièces, bulletins compris. « Retirer le logo » l'enlève ; sans nouveau choix, le logo enregistré est conservé.
- Un champ d'identité vide s'imprime « à renseigner ».

### 3.1 Référentiels et mouvements
Créez les listes de la société : **types de contrat**, **services**, **postes**, **catégories de paie**, **types de mouvement** (embauche, promotion, départ…) et **motifs**. Le formulaire du salarié ne propose que ces valeurs.

Toutes les valeurs sont dans **un seul tableau** « Valeurs des référentiels RH » : libellé, référentiel, code, ordre, action en masse, état.
- **Référentiel affiché** filtre le tableau sur une liste ; la zone **Rechercher (code, libellé)** retrouve une valeur.
- **Nouvelle valeur** : choisir le référentiel, puis saisir code, libellé et ordre.
- **Modifier** (sur la ligne) : le libellé, l'ordre et l'action en masse changent. Le code et le référentiel ne changent pas après création : désactivez la valeur et créez-en une autre.
- **Désactiver** / **Réactiver** : une valeur inutilisée se désactive ; elle ne se supprime pas si elle sert déjà.

### 3.2 Matricules
Choisissez le format du matricule (préfixe, nombre de chiffres). Le numéro est attribué par le système à la création du salarié.

### 3.3 Règles de paie (barèmes par pays)
1. Saisissez le **pays** (ex. BF), la **devise** (ex. XOF), les **cotisations salariale et employeur** (%) avec leurs plafonds éventuels, la **date d'effet**.
2. Choisissez le **prorata des entrées et sorties** : jours calendaires du mois, ou mois de 30 jours.
3. Saisissez les **tranches de l'impôt progressif** (limite supérieure, taux marginal). Laissez la dernière limite vide (« sans limite »).
4. Indiquez la **source officielle** (autorité, texte, article ou adresse officielle).
5. **Enregistrer les règles**, puis faites **Confirmer les barèmes** par une personne qui a le droit « Valider les règles légales de paie ».

Toute modification efface la confirmation. Chaque cycle calculé garde une photo des règles utilisées : une modification ultérieure ne change pas un cycle déjà calculé.

Dans le même onglet, le **mois de départ des cumuls annuels** fixe le début de l'année pour les cumuls du bulletin (janvier = année civile).

### 3.4 Rubriques
Une rubrique est un élément du bulletin : prime, indemnité, retenue, charge employeur.
- **Nature** : gain, retenue ou charge employeur.
- **Calcul** : montant fixe, % d'une base, quantité × taux, barème par tranches, ou formule. Pour « quantité × taux » : montant = quantité × taux unitaire. La quantité vient de la paie du mois (variable approuvée ou temps repris en paie) ; exemple : 8 heures × 2 000 = 16 000.
- **Base de calcul** : salaire de base, ou une base composée (onglet « Bases de calcul »).
- **Imposable**, **soumis à cotisation salariale / employeur**, **exonération** (% ou plafond), **proratisée** selon la présence.
- **Compte comptable** : facultatif. Vide, le compte du rôle de comptabilisation s'applique.
- **Dates d'effet** : une rubrique change de valeur par une nouvelle date, l'ancienne reste dans l'historique (bouton « Historique »).

Formules : variables `BASE`, `GROSS`, `QTY`, `RATE`, `DAYS_PRESENT`, `DAYS_TOTAL`, `RATIO`, `DEPENDENTS`, `SENIORITY_MONTHS`, une autre rubrique par `[code]`, fonctions `MIN`, `MAX`, `ROUND`, `FLOOR`, `CEIL`, `ABS`, `IF`. Le bouton **Tester la formule** calcule un exemple avant d'enregistrer. Exemple : `ROUND(BASE / 173.33 * 1.25 * QTY, 0)` pour des heures supplémentaires majorées de 25 %.

Les **modèles de paie** regroupent des rubriques à affecter en une fois à un groupe de salariés.

### 3.5 Comptabilisation
Choisissez les comptes de la paie : salaires (661), charges patronales (664), personnel — rémunérations dues (422), organismes sociaux (431), État — impôt sur salaires (447). Les numéros sont ceux du SYSCOHADA proposé ; votre comptable peut les changer. Un compte manquant bloque la comptabilisation avec un message qui le nomme.

### 3.6 Avances sur salaire
Activez ou non les avances. Fixez le plafond et le nombre de mois de remboursement si la société en applique.

### 3.7 Sortie des salariés
Règles du solde de tout compte (voir section 8) : indemnité de congés non pris, indemnité de départ par tranches d'ancienneté, motifs qui y ouvrent droit, source. Validation par une autre personne obligatoire.

### 3.8 Contrats et échéances
Nombre de jours avant l'échéance d'un contrat pour le signaler « À surveiller ». Vide = pas de rappel.

### 3.9 Temps et absences (dans l'écran Temps et absences)
Onglet **Types et paramétrage** : un type par absence (ex. « Congé payé », « Absence non payée », « Heures supplémentaires »).
- **Unité** : jour ou heure ; **décompte** : jours ouvrés (lundi-vendredi) ou calendaires.
- **Rubrique de paie** liée : l'absence ou les heures passent dans la paie par cette rubrique. « Aucune » = sans effet sur la paie.
- **Suivre un solde**, **acquisition par mois**, **acquisition automatique à partir du** (date), **au prorata des jours de présence**, **solde négatif autorisé**.
- **Compter les jours fériés dans la durée** ou non.
- **Ouvert au libre-service** : le salarié peut le demander lui-même.
- **Approbation** : par le responsable des congés (droit RH), par l'approbateur désigné du salarié, ou sans validation.

Onglet **Jours fériés** : saisissez les fêtes à date fixe une fois (récurrentes), les fêtes religieuses à leur date chaque année, avec la source.

---

## 4. Créer et suivre les salariés

**RH et paie → Données de base**.

1. **Nouvel employé** : contrat, prénom, nom, courriel, téléphone, service, poste, date d'embauche, **devise du salaire**, **salaire de base**, mode de règlement (virement, chèque, espèces, mobile money) et compte bancaire. Le matricule est attribué à l'enregistrement.
2. **Importer CSV** : chargez un fichier, le système simule l'import et liste les erreurs ligne par ligne. Rien n'est écrit tant que vous ne confirmez pas.
3. **Mise à jour CSV** : modifie plusieurs fiches existantes en une fois.
4. **Dossier du salarié** : pièces jointes (contrat, pièce d'identité, diplômes).
5. **Rubriques** (bouton de la ligne) : primes ou retenues propres à ce salarié, avec dates d'effet.
6. **Détails** (bouton de la ligne) : la fiche complète en **lecture seule**, en trois blocs : identité, emploi, paie (salaire de base, devise, mode de règlement, coordonnées bancaires). Le salaire et la banque restent masqués sans le droit « Voir les données RH sensibles ». Pour modifier, utilisez « Modifier » ou un mouvement daté.

La liste des salariés se recherche par matricule, nom ou service et s'affiche par pages de 15.

### Mouvements RH (changements datés)
Une promotion, un changement de salaire, de service, une suspension, un départ ou une réintégration se fait par un **mouvement** (bouton « Mouvements ») :
1. Choisir le type, le motif, la **date d'effet** et les nouvelles valeurs.
2. **Soumettre pour approbation**.
3. Une autre personne l'approuve ou le rejette avec un motif.

La fiche affiche l'état à la date du jour ; l'historique reste consultable. La paie d'un mois utilise l'état valable pendant ce mois.

### Contrats et échéances
Bouton **Contrats et échéances** : registre des contrats signés (début, échéance, justificatif). Il n'a pas d'effet sur la paie. **Réviser ce contrat** pour un avenant, avec un motif.

---

## 5. Congés, absences et heures supplémentaires

**RH et paie → Transactions → Temps et absences.**

### Le salarié demande (libre-service)
Dans **Mon espace RH** : choisir le type, les dates (du / au), le nombre de jours (vide = calcul automatique) ou d'heures, le motif, puis **Envoyer la demande**. Le salarié voit ses soldes et l'état de ses demandes. Il peut annuler une demande en attente.

Pour que cela fonctionne, les RH rattachent le compte utilisateur du salarié à sa fiche : onglet **Comptes libre-service** (droit « Gérer les salariés »), avec l'approbateur désigné.

### Les RH saisissent ou décident
Onglet **Demandes** : saisir pour un salarié, puis **Approuver** ou **Rejeter** (motif obligatoire pour un rejet ou une annulation).

Une demande porte sur **un seul mois**. Un congé à cheval sur deux mois se saisit en deux demandes.

### Soldes
Onglet **Soldes de congés** : acquis, pris, solde par salarié et par type.
- **Acquérir les congés du mois** (mois AAAA-MM) : ajoute l'acquisition mensuelle des types concernés.
- **Ajuster le solde** : correction manuelle (+ ou −) avec motif, tracée.

### Passage en paie
Une demande approuvée est reprise par le cycle de paie du mois avec le bouton **Reprendre les temps approuvés** du cycle. Elle affiche alors « transmise à la paie » et le numéro du cycle.

---

## 6. Faire la paie du mois

### 6.1 Créer le cycle
**Transactions → Saisie de paie → Nouveau cycle** : période (AAAA-MM) et date de paie. Droit : « Créer un cycle de paie ». Le créateur est enregistré : il ne pourra pas approuver ce cycle.

### 6.2 Préparer
Ouvrez le cycle (bouton **Ouvrir** dans Cycles de paie). Onglets : Détails, Lignes, Variables, Aperçu écriture, Audit.

1. **Reprendre les temps approuvés** : congés, absences, heures du mois.
2. **Variables** : éléments ponctuels du mois (prime exceptionnelle, retenue) par salarié et par rubrique, en montant ou en quantité. Saisie à l'écran ou import Excel/CSV (modèle fourni). Chaque variable est **soumise** puis **approuvée par une autre personne**. Les variables en attente bloquent le calcul.
3. **Générer les lignes** : le système calcule chaque salarié actif. Un salarié suspendu, inactif ou sorti avant la période n'est pas payé.

### 6.3 Contrôler
- Onglet **Lignes** : brut, cotisations, impôt, net, charges patronales par salarié. Le détail par rubrique s'ouvre sur chaque ligne ; le bulletin s'imprime en PDF.
- **Le bulletin PDF** porte le logo et l'identité de la société, la période, la date de paiement, la devise, le **mode de règlement** du salarié (« non renseigné » s'il manque), une **référence** `BUL-<période>-<matricule>-<cycle>` et la numérotation des pages « X / Y ». Un bulletin de régularisation du même mois a donc une autre référence.
- Onglet **Aperçu écriture** : l'écriture comptable SYSCOHADA qui sera passée. Débit = crédit obligatoire. Un compte non paramétré est signalé.
- **Précontrôle** : obligatoire avant approbation. Il bloque si une source a changé depuis le calcul (salarié, rubrique, variable, temps). Il faut alors recalculer.
- Le total analytique par salarié doit être égal au brut + charges patronales.

### 6.4 Approuver puis comptabiliser
1. **Approuver** : par une autre personne que le créateur et que celui qui a généré les lignes (droit « Approuver un cycle de paie »).
2. **Comptabiliser** (droit « Exécuter la paie ») : l'écriture est passée au journal de paie (PA). Le cycle comptabilisé ne se modifie plus.
3. Une erreur après comptabilisation se corrige par **Contrepasser** (écriture inverse, droit « Contrepasser ») ou par un **cycle de régularisation** : créez-le, générez ses lignes, il calcule la différence.

### 6.5 Rapports
**Rapports** : registre de paie par période et devise, cumuls du mois et de l'exercice, paie par département, évolution mensuelle. Boutons Excel, PDF et Imprimer. **Contrôle** : équilibre débit / crédit de tous les cycles.

Le registre ne compte que les cycles **comptabilisés**. S'il est vide, l'écran indique combien de cycles de la période ne le sont pas encore : comptabilisez-les (6.4), puis revenez au rapport.

---

## 7. Payer les salaires

**Transactions → Paiement des salaires.**

### 7.1 Une fois : le format de fichier de votre banque
Onglet **Formats de fichier bancaire**. Aucun format n'est imposé : décrivez celui que la banque vous fournit.
- code, libellé, banque, version ;
- séparateur (point-virgule, virgule, barre verticale, tabulation), encodage, format de date, séparateur décimal, nombre de décimales, ligne d'en-tête ;
- **colonnes dans l'ordre du fichier** : matricule, nom du bénéficiaire, compte, montant, devise, date, référence du lot, libellé, raison sociale, compte de la société, période, ou valeur fixe.

Vérifiez le premier fichier avec la banque avant tout envoi réel.

### 7.2 Chaque mois : le lot de paiement
1. **Préparer le lot** (droit « Préparer et émettre les virements ») : cycle comptabilisé, mode de règlement, compte de trésorerie payeur, format de fichier pour un virement, référence. Un lot ne contient que les salariés réglés par ce mode.
2. **Approuver le lot** : par une autre personne (droit « Approuver les virements de salaires »).
3. **Virement** : **Générer et télécharger le fichier**, puis envoyez-le à la banque. Le fichier garde son empreinte SHA-256 ; **Rééditer le fichier** redonne exactement le même.
4. **Retour de la banque** : pour chaque ligne, Payé ou Rejeté (avec motif), date du retour, puis **Enregistrer les retours**. **Tout marquer payé** quand la banque a tout exécuté.
5. Chèque, espèces, mobile money : les règlements se saisissent à l'approbation, sans fichier.

Un règlement confirmé passe l'écriture et le mouvement de trésorerie ensemble, et solde le compte « Personnel — rémunérations dues ». Une ligne rejetée reste due : elle sera payée dans un nouveau lot. Onglet **Soldes dus par salarié** : ce qui reste à payer.

**Trop-perçu.** Une régularisation négative laisse une somme à récupérer. À la préparation du lot suivant, l'écran la signale et propose une reprise sur le salaire. Réduisez-la, ou mettez 0 pour verser le salaire entier : le reste sera proposé au lot d'après. Aucune écriture supplémentaire n'est nécessaire.

**Devise.** Les règles de paie se tiennent dans la devise de la société. Une autre devise est refusée à la validation et à la comptabilisation.

### 7.3 Avances sur salaire
Onglet **Avances sur salaire** : créer la demande (salarié, montant, motif), l'approuver (autre personne), la **Payer** (compte de trésorerie, date). Pour la récupérer, choisissez un **cycle brouillon** et le montant, puis **Proposer la retenue**  : la retenue entre dans le cycle et reste soumise à approbation par une autre personne. Un paiement d'avance s'annule avec un motif : une écriture inverse est passée.

Le bénéficiaire n'approuve pas et ne se verse pas sa propre avance. Une avance versée s'annule par une autre personne que celle qui l'a payée, tant que la banque n'a pas été rapprochée. La première règle se lève dans **Paramètres → Règles de paie**.

---

## 8. Sortie d'un salarié (solde de tout compte)

### 8.1 Une fois : les règles de sortie
**Paramètres → Sortie des salariés** :
- **Indemnité de congés non pris** : rubrique utilisée (ou « Aucune ») ; **jours par mois** (diviseur du salaire de base) ; méthode : **maintien du salaire** (taux journalier) ou **le plus favorable** entre maintien et dixième, avec la période de référence du dixième (mois) ; type de congé payé à la sortie.
- **Indemnité de départ** : rubrique ; assiette (nombre de mois de paie) ; **tranches d'ancienneté** (à partir de, jusqu'à, taux par année en % de l'assiette) ; **ancienneté minimale** ouvrant droit (vide = aucun seuil ; en dessous, aucune indemnité, et l'aperçu le signale) ; **décompte des années** : au prorata des jours (par défaut), en mois complets, ou en années complètes seulement.
- **Motifs de sortie** qui ouvrent droit (aucun coché = tous).
- **Source des règles** (loi, convention, accord, article) et date d'application.
- **Valider les règles** : par une autre personne que l'auteur. Sans validation, aucun solde n'est calculé.

> Le nombre de jours par mois et les taux d'indemnité de départ sont des **décisions de la société**, à prendre avec votre conseil juridique ou social. Le logiciel ne les invente pas.

#### Références juridiques et procédure (Burkina Faso, vérifiées le 19/12/2026)

- **Code du travail** : loi n° 013-2026/ALP du 6 mai 2026, promulguée par le décret n° 2026-0613/PF du 25 mai 2026. Elle abroge la loi n° 028-2008/AN (art. 440) et maintient les conventions collectives antérieures (art. 439).
- **Indemnité de licenciement** : la loi renvoie aux conventions collectives (art. 81) ; pas d'indemnité en cas de faute lourde. La convention collective interprofessionnelle du 9 juillet 1974 (art. 35) prévoirait 25 % du salaire global mensuel moyen par année les 5 premières années, 30 % de la 6e à la 10e, 40 % ensuite, après au moins un an de service : **à confirmer sur le texte officiel** avant saisie.
- **Jours par mois** : aucun article lu ne fixe le diviseur. Le congé payé se compte en jours calendaires (2,5 jours par mois, art. 180).

Procédure :
1. Le juriste ou le conseil social confirme le texte applicable (convention collective de la société, sectorielle ou interprofessionnelle).
2. **Règles de paie** (§3.3) : choisissez le prorata (jours calendaires ou mois de 30 jours).
3. **Sortie des salariés** : saisissez les **jours par mois** selon la même règle, la rubrique et l'assiette, puis les tranches. Exemple **à valider** : 0 → 5 ans : 25 % ; 5 → 10 : 30 % ; 10 → (vide) : 40 %.
4. Cochez les motifs qui ouvrent droit (pas la faute lourde ni la démission). Renseignez la source, par exemple « Loi 013-2026/ALP art. 81 ; CCI 09/07/1974 art. 35 », et la date d'application.
5. Faites valider par une autre personne, puis contrôlez deux soldes témoins calculés à la main.

Une nouvelle loi se traite par une nouvelle saisie datée, jamais par une modification du logiciel. Le suivi des points encore ouverts est dans le [backlog Post-MVP](../impove/MVP_PAI_ET_RH/HRP_POST_MVP_BACKLOG.md).

### 8.2 Le départ
1. **Mouvement** de départ : motif, date d'effet, date de sortie. Approbation par une autre personne.
2. Dans le cycle du dernier mois, panneau **Solde de tout compte** : choisissez le salarié sorti et le motif. Le système affiche l'ancienneté, le salaire de base, le taux journalier, les jours de congé restants, le détail par tranche et les montants, à partir des règles validées. L'indemnité de départ peut être saisie (vide = montant calculé).
3. Les montants deviennent des **variables de paie**, à approuver par une autre personne. Générez les lignes, contrôlez, approuvez, comptabilisez, puis payez comme un cycle normal.
4. Le salarié sorti est payé pour sa période de présence (prorata), puis n'est plus repris dans les cycles suivants.

---

## 9. Questions fréquentes

**Le bouton « Approuver » est grisé.** Vous êtes l'auteur (du cycle, de la variable, du mouvement, de la règle), ou vous n'avez pas le droit d'approbation. Demandez à une autre personne habilitée.

**« Précontrôle bloquant ».** Une donnée a changé depuis le calcul. Régénérez les lignes, puis relancez le précontrôle.

**« Comptes de paie non paramétrés ».** Ouvrez Paramètres → Comptabilisation et choisissez les comptes manquants nommés dans le message.

**Les montants affichent « Masqué ».** Il vous manque le droit « Voir les données RH sensibles ».

**Un congé n'apparaît pas dans la paie.** Il doit être approuvé, dans le mois du cycle, d'un type lié à une rubrique ; puis cliquez « Reprendre les temps approuvés » dans le cycle.

**Le registre de paie est vide.** Il ne compte que les cycles comptabilisés. Le message sous le tableau donne le nombre de cycles de la période qui attendent la comptabilisation.

**Le logo n'apparaît pas sur le bulletin.** Chargez-le dans Paramètres → Société (PNG ou JPEG, 290 Ko au plus), puis réimprimez le bulletin.

**Je veux corriger le code d'une valeur de référentiel.** Le code ne change pas après création. Désactivez la valeur, créez-en une nouvelle et choisissez-la sur les fiches concernées.

**La paie ne calcule rien.** Vérifiez que les règles de paie sont confirmées (Paramètres → Règles de paie) et que les salariés sont actifs avec un salaire et une devise.

---

## 10. Recette : à faire avant la mise en production

Utilisez la fiche [Réception métier RH / Paie](rh-mvp-reception-metier.md) : deux cycles complets, avec des bulletins témoins validés par une personne habilitée et des règles sourcées. Les tests automatisés de QUOREICH utilisent des taux fictifs ; ils prouvent le fonctionnement, pas la conformité légale.
