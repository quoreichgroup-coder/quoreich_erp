# Cahier de recette métier et de paramétrage QERP (V270)

Version du 11/12/2026. Code : `main` 6b10311. Base locale et Supabase en V270.
Auteur : consultant fonctionnel et technique. Destinataire : le propriétaire, testeur métier.

Ce cahier couvre **tous les modules du menu**, du Pilotage et du CRM jusqu'à l'Administration et au paramétrage, de la société vide aux états de clôture.
Le §4 vérifie chaque écran. Le §5 enchaîne les modules dans des processus de bout en bout.
Faites les étapes dans l'ordre : chaque processus a besoin du paramétrage qui le précède.
Notez chaque écart dans le registre des anomalies du §9.

---

## 1. Environnements de test

| Environnement | Adresse | Base | Connexion | Données au 11/12 |
|---|---|---|---|---|
| **Sur site (local)** | http://localhost:8084 | PostgreSQL local `qerp-main` (port 55437), API Java sur 8094 | Votre compte local (société OREZONE SA) | 1 exercice, 4 modules actifs, **aucun** compte, client, fournisseur, article ou salarié |
| **Nuage (Supabase)** | Front lancé sur le poste : `PORT=8081 npm run dev:cloud -- --strictPort`, puis http://localhost:8081 | Projet `ymomubgdhufwtbsqqnas` | Vos comptes nuage | 5 sociétés, dont « E2E QUOREICH (société de test) », qui contient les données des parcours automatiques |

Conseil : faites la recette complète **sur site**, car la société est vierge. Rejouez ensuite sur le
nuage les scénarios R-ED (éditions PDF) et R-REL (relances e-mail). Eux seuls passent par les fonctions Edge.

**Deux utilisateurs sont nécessaires.** Plusieurs contrôles imposent une seconde personne :
approbation d'achat, validation d'un import de plan comptable, coordonnées bancaires d'un fournisseur,
approbation de paie, planning de maintenance figé. Créez un second compte et invitez-le (§2.2).
Un seul compte ne suffit pas pour tester la séparation des tâches.

---

## 2. Paramétrage initial (consultant fonctionnel)

Faites ces réglages avant tout scénario, dans cet ordre.

### 2.1 Identité de la société
- Écran : `/settings?tab=company`.
- À saisir : raison sociale, adresse, RCCM, IFU / NIF, régime fiscal, centre des impôts, coordonnées bancaires.
- Résultat attendu : ces données apparaissent en en-tête de toute pièce imprimée. Un champ vide s'imprime « à renseigner ».

### 2.2 Utilisateurs, rôles et invitations
- Écran : `/settings` → « Rôles et autorisations » → « Invitations ».
- Créez une invitation pour le second utilisateur, avec le rôle « Comptable » ou un approbateur.
- Le second utilisateur se connecte, puis saisit le code sur `/onboarding`.
- Contrôle : un code s'utilise une seule fois. Un utilisateur déjà rattaché à une société ne peut pas en rejoindre une autre.

### 2.3 Exercice et périodes
- Écran : `/settings?tab=fiscal`.
- Vérifiez l'exercice ouvert. Au besoin, créez l'exercice suivant (12 mois, contigu).
- Contrôle : une saisie datée hors d'un exercice ouvert est refusée (code QG003).

### 2.4 Plan comptable SYSCOHADA
Deux méthodes possibles :
- **A, référentiel standard** : `/journal/charts` → « Référentiels » → appliquer SYSCOHADA révisé.
  Les comptes et les rôles de comptabilisation se créent ensemble.
- **B, import de votre fichier** : `/journal/charts?tab=import`, fichier `docs/PLAN_COMPTABLE_SYSCOHADA_REVISE_COMPLET.xlsx`.
  - Le format est détecté seul.
  - Le parent de chaque compte se déduit de sa racine.
  - Les comptes de classe 9 sont refusés.
  - Un type inconnu donne seulement un avertissement.
  - **La validation doit être faite par le second utilisateur.**

Contrôles du plan :
- Ouvrez `/journal/master-data` → « Contrôle du plan » : il ne doit rester aucune erreur bloquante.
- Ouvrez `/settings` → « Comptabilisation » : chaque rôle doit pointer sur un compte actif.
  Ventes 701, clients 411, TVA collectée 4431, banque 521, fournisseurs 401, TVA déductible 4452, achats 601, stocks 311 / 6031, etc.

### 2.5 Taxes et devises
- **TVA.** Créez les codes TVA dans `/settings?tab=tax`, par exemple « TVA18 » à 18 %, avec le compte 4431 ou 4452.
  - Aucun taux n'est pré-rempli, car la loi est vérifiée localement.
  - Le taux d'un code est figé après sa création : un nouveau taux demande un nouveau code.
- **Devises.** Allez sur `/settings?tab=currency`.
  - Vérifiez le cours EUR, fixe à 655,957 XOF.
  - Ajoutez au besoin un cours USD daté.

### 2.6 Trésorerie
- Écran : `/treasury/master-data`. Créez un compte banque (GL 521), une caisse (571) et un compte mobile money (552). Pour chacun, saisissez le solde et la date d'ouverture.
- Contrôle : le solde est calculé, jamais saisi. Le premier compte de chaque type devient le compte par défaut.

### 2.7 Paramètres par module

| Module | Écran | À régler |
|---|---|---|
| Ventes | `/sales/settings` | Séries de numérotation, contrôle de la limite de crédit (bloquer, avertir ou désactiver), devis expiré |
| Clients | `/receivables/settings` | Conditions de paiement, règles de relance, lettrage automatique |
| Achats | `/procurement/settings` → « Contrôles et suivi » | Seuils d'approbation L1–L3, double contrôle bancaire, FNP à la réception, rapprochement à trois voies |
| Fournisseurs | `/payables/settings` | Seuils d'approbation des factures, retenue à la source (désactivée par défaut, aucun taux imposé) |
| Stocks | `/inventory/settings` | Inventaire **permanent** ou intermittent, motif d'ajustement obligatoire, seuils de recomptage |
| Immobilisations | `/assets/settings` | Catégories (comptes 2x / 28x / 68x), prorata du premier mois, coefficients dégressifs |
| RH et paie | `/hr/settings` | Règles pays : taux, plafonds, barème IUTS. **À confirmer explicitement** : aucun taux légal n'est pré-rempli. Référentiels contrat, service, poste |
| Budget | `/budget/settings` | Mode de contrôle (désactivé, avertissement ou blocage), niveau annuel ou mensuel, scénarios |
| Maintenance | `/admin/modules`, puis `/maintenance/settings` | Activer le module, modèle de temps, calendriers, approbation du planning |
| Pièces jointes | `/settings?tab=attachments` | Catégories, pièces obligatoires (aucune par défaut) |

---

## 3. Données de base

| Donnée | Écran | Minimum pour la recette |
|---|---|---|
| Clients | `/customers` | 2 clients : un en XOF avec une limite de crédit, un en USD |
| Fournisseurs | `/suppliers` | 2 fournisseurs, dont un avec un RIB. **Le RIB doit être vérifié par l'autre utilisateur** |
| Articles | `/inventory/master-data` | 3 articles stockés, 1 service, 1 article non stocké |
| Dépôts | `/inventory/master-data` | 1 dépôt standard. Ajoutez 1 dépôt de consolidation pour l'international |
| Salariés | `/hr/employees` | 2 salariés actifs avec contrat, service et poste issus des référentiels |
| Équipements | `/maintenance/master-data` | 1 classe, 1 emplacement, 1 équipement |

Astuce : `/admin/import` importe clients, fournisseurs et articles en masse depuis un fichier CSV ou Excel.

---

## 4. Recette module par module (tous les écrans du menu)

Chaque module suit le même menu. **Tableau de bord** : indicateurs et raccourcis. **Transactions** : les pièces, en onglets. **Données de base**. **Rapports**. **Contrôle**. **Paramètres**.

Pour chaque page, vérifiez quatre contrôles communs (« C »). Les lignes ci-dessous ne listent que ce qui est propre à l'écran.

- **C1** La page s'ouvre sans erreur, en français, avec le fil d'Ariane et le bandeau d'aide.
- **C2** Les indicateurs du tableau de bord égalent les listes : comptez à la main sur un échantillon.
- **C3** Chaque bouton agit, ou il est désactivé avec une info-bulle qui nomme le droit manquant.
- **C4** Chaque liste trie, filtre, pagine et s'exporte (Excel, CSV, PDF). Les actions groupées s'appliquent à la sélection.

Cochez ☐ → ☑ au fil des tests.

### 4.1 Pilotage

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | `/` Tableau de bord | Créances, dettes, trésorerie, DSO / DPO, encaissé et payé du mois, alertes ouvertes, sociétés accessibles. L'exercice affiché est celui du calendrier. Comparez avec AR, AP et Trésorerie |
| ☐ | `/cockpit` Cockpit CFO | Marges réelles, sans chiffre inventé. Une donnée absente s'affiche « non disponible », jamais 0 |
| ☐ | `/cockpit/consolidated` Cockpit consolidé | Choix des sociétés **accessibles seulement**. Créances, dettes, trésorerie, AP / AR en retard, risques élevés. Tendances sur 3, 6 ou 12 mois. L'export CSV donne exactement ce qui est affiché |
| ☐ | `/alerts` Alertes | Filtres par module et par sévérité, recherche. Une alerte se traite (statut). Réservé aux administrateurs |
| ☐ | `/reports` Centre de rapports | Chaque lien ouvre un vrai rapport du module (17 rapports). Aucun lien mort |

### 4.2 Ventes et clients

**CRM** (`/crm`, `/crm/opportunities`, `/crm/contacts`, rappels, rapports, contrôle, paramètres)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Contacts | Création : Nom complet *, Société, Fonction, E-mail, Téléphone, Source, Notes. Modification, archivage, changement de statut groupé, import, export |
| ☐ | Opportunités (pipeline) | « Nouvelle opportunité » s'ouvre au centre de l'écran : contact, étape, montant estimé, probabilité 0–100, date de clôture prévue. Passage d'étape. Changement d'étape groupé. Archivage. Filtre de conversion : avec devis, avec bon de commande, sans conversion |
| ☐ | Conversion en devis | « Convertir » crée un devis de vente lié (droit `crm.convert`). Le devis apparaît dans Ventes → Transactions |
| ☐ | Rappels | Onglets « À faire », « En retard », « Terminés ». Un rappel se crée depuis une opportunité et se clôt |
| ☐ | Rapports | Entonnoir commercial : total, valeur totale, valeur pondérée (montant × probabilité). Vérifiez le calcul sur 2 opportunités |
| ☐ | Contrôle | Onglets « Rôles » et « Étapes & assignations » |
| ☐ | Paramètres | Rôles CRM avec motif tracé |
| ☐ | Mobile 390 px | Pipeline et dialogue sans défilement horizontal de la page |

**Commandes de vente** (`/sales/*`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Tableau de bord | Carnet de commandes, devis ouverts, livraisons à facturer |
| ☐ | Transactions | Onglets Devis, Commandes, Livraisons, Retours. Création, modification, suppression d'un brouillon. Confirmation (limite de crédit). Livraison, facturation, retour. Clic sur une ligne = pièce imprimable (CSV, Excel, PDF). Actions groupées : confirmer, facturer, supprimer |
| ☐ | Données de base | Catalogue vendable, clients, conditions de paiement (liens vers les écrans propriétaires) |
| ☐ | Rapports | Carnet de commandes par période (Du / Au). Accès restreint sans le droit `sales.export` |
| ☐ | Contrôle | Délais du cycle (devis → commande → livraison → facture). Piste d'audit des ventes |
| ☐ | Paramètres | Séries documentaires (préfixe, format, remise à zéro annuelle). Contrôle de la limite de crédit (bloquer, avertir, ne pas contrôler). Refus d'un devis expiré. Facturation automatique à la livraison. Délais cibles. Impression : cadres de signature |

**Comptes clients** (`/receivables/*`, `/receivables/aging`, `/customers`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | `/customers` | Annuaire : création (devise du client, limite de crédit, jeu de comptes, analytique par défaut), désactivation et réactivation groupées, suppression refusée si le client est utilisé. Pièces jointes |
| ☐ | Tableau de bord | Encours, échu, DSO |
| ☐ | Transactions | Onglets Factures, Encaissements, Avoirs, Acomptes et crédits, Comptabilisation (`?tab=`). « Encaissement client » choisit le client, puis **ses** factures. Panneau facture : lignes, règlements, écriture, éditions archivées, lettrage |
| ☐ | Analyse d'âge | Tranches 0–30, 31–60, 61–90, > 90. Le total égale le solde du compte 411 (voir `/journal/control`) |
| ☐ | Rapports | Balance âgée, DSO, encaissements, TVA. Constructeur de rapport : regroupements par client, catégorie, région, statut, période, tranche ; modèles sauvegardés |
| ☐ | Contrôle | Contrôle du crédit, notifications, relances clients, verrouillage des périodes (lecture : la clôture se fait dans le calendrier central), piste d'audit |
| ☐ | Paramètres | Général, numérotation, conditions de paiement, règles de relance, notifications, devise, comptabilisation (rôles AR et jeux de comptes clients) |

### 4.3 Achats et fournisseurs

**Approvisionnement** (`/procurement/*`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Tableau de bord | Demandes et commandes en approbation, avec actions du cycle de vie |
| ☐ | Transactions | Demandes d'achat, bons de commande, réceptions, approbations, demandes de prix, dossiers d'import, réapprovisionnement, suivi des livraisons. « Voir » = pièce en trois zones. Actions groupées : soumettre, approuver le niveau courant, annuler avec motif |
| ☐ | Données de base | Fournisseurs, catalogue fournisseurs (prix, minimum, multiple, délai, fournisseur préféré) |
| ☐ | Rapports | Dépenses par fournisseur et par catégorie, commandes mensuelles, délais, taux de livraison à l'heure |
| ☐ | Contrôle | Approbations, rapprochement à trois voies (tous, rapprochés, écarts, en attente), délais du cycle |
| ☐ | Paramètres | Général, niveaux d'approbation (seuils), contrôles et suivi (double contrôle bancaire, FNP, prise en compte du réapprovisionnement), rapprochement à trois voies (tolérances), délais cibles, achats internationaux (format du numéro de dossier, modes, dépôts, règles de frais), impression, comptabilisation |

**Comptes fournisseurs** (`/payables/*`, `/suppliers`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | `/suppliers` | Fiche complète : légal, fiscal, contact, devise, Incoterm, délais, banque, retenue à la source, exonération. Le RIB modifié passe « à valider ». Il est vérifié par une autre personne (journal des changements) |
| ☐ | Transactions | Onglets Factures, Règlements, Approbations, Avoirs, Comptabilisation. Facture par lignes, « Reprendre les lignes reçues non facturées », total de contrôle, devise. Avance fournisseur |
| ☐ | Planification des paiements | Échéancier des factures approuvées, sélection, règlement |
| ☐ | Rapports | Balance âgée, prévision des paiements, analyse par poste, performance fournisseurs, retenues à la source, modèles sauvegardés |
| ☐ | Contrôle | File de validation (vraie file d'approbation), seuils, alertes budget, piste d'audit |
| ☐ | Paramètres | Général, approbation, numérotation, modes de paiement, devises, notifications, impression, retenue à la source (activation, arrondi, taux datés, seuil), comptabilisation |

**Notes de frais** (`/expenses/*`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Tableau de bord | Dernières notes, montants par statut. Un membre ne voit que **ses** notes, sauf avec le droit `expenses.view_all` |
| ☐ | Transactions | Note avec lignes TTC (dépense, barème kilométrique ou indemnité, devise étrangère, projet, justificatif téléchargé). Soumettre, approuver, rejeter avec motif, comptabiliser, payer. Onglet « Avances » |
| ☐ | Données de base | Catégories (compte de charge, code TVA, seuil de justificatif, plafond), barèmes |
| ☐ | Rapports et contrôle | Dépenses par catégorie et par salarié. Écarts de politique (justificatif manquant, plafond, retard) |
| ☐ | Paramètres | Seuils, plafond par note, délai de soumission, circuits d'approbation, comptabilisation |

### 4.4 Stocks

**Gestion des stocks** (`/inventory/*`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Tableau de bord | Valeur du stock, alertes au point de commande, sous le stock de sécurité |
| ☐ | Transactions | Mouvements, transferts, ajustements et inventaires, inventaires physiques, catalogue des campagnes, contrôle des inventaires, tournant ABC, comptabilisation. Bordereau imprimable |
| ☐ | Données de base | Articles (type stocké, non stocké ou service ; unité ; poids et volume ; jeu de comptes), dépôts (standard, consolidation, transit), emplacements, réapprovisionnement (règles et projection) |
| ☐ | Rapports | Valorisation, analyse ABC, rotation et vieillissement, clôtures, historique des exports |
| ☐ | Contrôle | Écarts d'inventaire, clôture de période de stock |
| ☐ | Paramètres | Traitement (permanent ou intermittent), inventaires (seuils de recomptage **obligatoires**), documents, comptabilité, droits |

**Maintenance** (`/maintenance/*`, à activer dans `/admin/modules`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Tableau de bord | Ordres ouverts, préventif dû, indisponibilités |
| ☐ | Transactions | Notifications, ordres de travail (gamme, pièces, temps, contrôles, photos, clôtures technique et financière), préventif (plans, relevés de compteur), planification (charge, conflits, arrêts, référence figée) |
| ☐ | Données de base | Équipements (fiche, montage et démontage, nomenclature, QR code), emplacements fonctionnels, classes et caractéristiques, gammes (versions), postes de travail, calendriers. Import en masse |
| ☐ | Rapports | Ordres prévu / réel, coûts, MTBF / MTTR (« non disponible » sans données), export |
| ☐ | Contrôle | Séparation des tâches (libération, planning figé) |
| ☐ | Paramètres | Libération des ordres, référentiels, modèle de temps, contrôles avant clôture, horizon du préventif, comptabilisation du coût |

### 4.5 Comptabilité et finance

**Grand livre** (`/journal/*`, `/journal/charts`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Tableau de bord | Lots par journal (LOT-AC-AAAA-MM…), pièces récentes avec numéro et journal |
| ☐ | Transactions | Livres auxiliaires, écritures manuelles (analytique par axe), contre-passations. Écriture imprimable. Impression groupée du journal |
| ☐ | Données de base | Plan comptable : création, modification, comptes de regroupement. Contrôle du plan (« Contrôle du plan »). Remplacement de compte, reclassement de solde, export et import |
| ☐ | Plans et référentiels | Référentiels (SYSCOHADA, PCG), règles de qualité, import, correspondances (modèle Excel), migration du plan (simulation, puis application par une autre personne) |
| ☐ | Rapports | Balance générale à six colonnes, grand livre, bilan, compte de résultat, SIG, états SYSCOHADA par rubriques (dont le TFT), notes annexes |
| ☐ | Contrôle | Anomalies (revue tracée), concordance des livres, intégrité (chaîne d'audit SHA-256), piste d'audit, périodes, simulateur d'écriture |
| ☐ | Paramètres | Comptabilisation (rôles et jeux de comptes), contrôles (seuils, antidatage), journaux et numérotation, calendrier fiscal, devise, impression |

**Trésorerie** (`/treasury/*`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Tableau de bord | Position par compte, solde calculé |
| ☐ | Transactions | Mouvements, virements internes, mouvements manuels avec contrepartie. Ordre de virement imprimable |
| ☐ | Données de base | Comptes bancaires, caisses et mobile money (compte GL, ouverture, compte par défaut, limites) |
| ☐ | Rapports | Position de trésorerie, flux de trésorerie, activité bancaire |
| ☐ | Contrôle | Rapprochement bancaire (import de relevé, lettrage auto, ligne de frais), limites des comptes, clôture de période, piste d'audit |
| ☐ | Paramètres | Général (compte obligatoire), rapprochement et alertes (tolérance, fenêtre de dates, continuité des relevés), comptabilisation, rôles |

**Immobilisations** (`/assets/*`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Tableau de bord | Synthèse et amortissements. Alertes : maintenance, garantie, durée d'utilité. Fiche en français, dates JJ/MM/AAAA |
| ☐ | Transactions | Mouvements (création depuis une facture, calcul et contre-passation des amortissements, cession), comptabilisation |
| ☐ | Données de base | Registre : fiche, localisation, reprise d'un registre existant (cumul d'ouverture) |
| ☐ | Rapports | Plan d'amortissement par fiche, état mensuel, valeurs masquées sans droit |
| ☐ | Contrôle | Concordance du registre avec les comptes 2x / 28x |
| ☐ | Paramètres | Catégories et amortissements, comptabilisation, rôles et audit |

**Budget et prévisions** (`/budget/*`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Tableau de bord | Budget, réalisé, engagé, pré-engagé, atterrissage. Graphique cumulé. Versions de prévision |
| ☐ | Transactions | Budgets (brouillon, soumis, approuvé, clos), lignes, révisions (seconde personne au-delà du seuil), modèle Excel et import, onglet « Engagé et disponible » |
| ☐ | Données de base | Budgets, scénarios, comptes budgétables, sections |
| ☐ | Rapports | Budget / réalisé, par section, mensuel, comparaison de deux budgets ou versions (exports) |
| ☐ | Contrôle | Lignes en dépassement ou au seuil, pièces passées en dépassement avec motif, révisions |
| ☐ | Paramètres | Contrôle budgétaire, alertes, approbation et révisions, exercices, rôles et droits |

**Projets** (`/projects/*`, `/audit/projects`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Tableau de bord | Coûts, produits, engagé et budget par projet |
| ☐ | Transactions | « Suivi du projet » (grand livre du projet), comptabilisation |
| ☐ | Données de base | Projets : création (= section analytique), dates, statut par motif (suspendre, clôturer, annuler) |
| ☐ | Rapports et contrôle | Marge par projet, dépassements budgétaires |
| ☐ | Paramètres | Axe analytique des projets, engagements (demandes d'achat incluses ou non) |
| ☐ | Historique des rôles | Journal des attributions de rôles projet |

### 4.6 Ressources humaines

**RH et paie** (`/hr/*`)

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Tableau de bord | Effectif, masse salariale, cycles en cours |
| ☐ | Salariés (`/hr/employees`) | Fiche (matricule automatique, contrat, service, poste depuis les référentiels, devise de paie obligatoire, statut). Import CSV. Actions groupées. Mouvements RH datés : soumission, approbation |
| ☐ | Transactions | Saisie de la paie (variables approuvées à part), cycles de paie : création, génération, pré-contrôle, approbation par une autre personne, comptabilisation |
| ☐ | Paiements (`/hr/payments`) | Avances sur salaire (plafond, annulation avant retenue), paiement des salaires |
| ☐ | Temps (`/hr/time`) | Types d'absence, demandes et approbation par une autre personne, acquisition mensuelle des congés, jours fériés, ajustement de solde |
| ☐ | Mon espace RH (`/hr/me`) | Le salarié voit ses bulletins, ses soldes et ses demandes, **jamais** ceux des autres |
| ☐ | Rapports | Registre de paie par période et devise, brut, retenues, charges, par département |
| ☐ | Contrôle | Brouillons, approuvés, comptabilisés, écart débit / crédit, historiques à vérifier |
| ☐ | Paramètres | Règles de paie (pays, taux, plafonds, barème : **confirmation**), rubriques, référentiels et mouvements, matricules, contrats et échéances, avances, comptabilisation, droits et rôles |

### 4.7 Gouvernance

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | Conformité : tableau de bord | Taux de conformité, constats ouverts |
| ☐ | Conformité : transactions | Contrôles à tester, « Enregistrer un test » (réussi, partiel ou échec ; date ; testeur). Constat ouvert sur échec. « Passer en cours », puis « Clôturer le constat » par une autre personne |
| ☐ | Conformité : données de base | Référentiels (nom, version), contrôles (processus, niveau de risque, fréquence, procédure de test, premier test prévu) |
| ☐ | Conformité : rapports, contrôle, paramètres | Matrice de conformité. Seconde personne pour la clôture des constats. Rôles |
| ☐ | Risques : tableau de bord | Carte de chaleur, risques au-dessus de l'appétence |
| ☐ | Risques : transactions | Fiche (impact, probabilité), évaluation inhérente puis résiduelle, actions de traitement, contrôles rattachés, décisions (traiter, accepter, clôturer avec motif), historique |
| ☐ | Risques : données de base, rapports, contrôle, paramètres | Catégories. Registre exportable. Échelle, seuils, appétence, fréquence de revue. Rôles |
| ☐ | Audit et journaux | `/settings?tab=audit` : journaux des autorisations, du calendrier fiscal, de la piste GL |
| ☐ | Historique IA (`/ai/history`) | Analyses (trésorerie, anomalies GL), filtres. Sans fournisseur IA configuré : message explicite, pas d'erreur muette |

### 4.8 Administration

| ☐ | Écran | À vérifier |
|---|---|---|
| ☐ | `/settings` Société | Identité légale, fiscale et bancaire. Visible sur les impressions |
| ☐ | Exercices et périodes | Création, ouverture, clôture par module (GL en dernier), réouverture avec motif, aperçu de clôture, état des à-nouveaux |
| ☐ | Rôles et autorisations | Rôles système (lecture), rôles personnalisés (catalogue des droits), attributions, invitations, journal. Une société garde toujours un administrateur |
| ☐ | Plan comptable, Comptabilisation, Analytique | Liens vers le GL. Axes, valeurs (hiérarchie), règles obligatoire / interdit par préfixe de compte |
| ☐ | Codes TVA, Conditions de paiement, Devises et cours | Codes figés après création. Cours datés. Cours BCEAO (achat, vente ou moyen) |
| ☐ | Circuits d'approbation | Liens vers les seuils de chaque module |
| ☐ | Modèles de documents | Modèle de facture et de bon de commande : brouillon, publication avec motif, version |
| ☐ | Pièces jointes | Catégories, types autorisés, taille, pièces obligatoires par type de pièce |
| ☐ | Langues et formats | Langue des documents |
| ☐ | Planification IA | Analyses planifiées (quotidienne, hebdomadaire, mensuelle) |
| ☐ | `/admin/modules` Gestion des modules | Activation et désactivation d'un module. Le menu suit. Dépendances respectées |
| ☐ | `/admin/import` Import de données | Clients, fournisseurs, articles… depuis CSV ou Excel. Champs autorisés seulement. Erreurs listées par ligne |
| ☐ | `/docs` Documentation | Manuel en français, une section par module |

---

## 5. Scénarios de bout en bout par processus

Notation :
- **Écriture attendue** = l'écriture que le journal doit montrer (`/journal/transactions`).
- **SoD** = séparation des tâches : l'action doit être refusée au même utilisateur.

### R-O2C — De la vente à l'encaissement

| # | Étape | Résultat attendu |
|---|---|---|
| 0 | CRM : contact, puis opportunité, puis « Convertir » en devis | Devis lié à l'opportunité. L'opportunité passe « Avec devis créé » |
| 1 | `/sales/transactions` : créer un devis de 2 lignes (remise 10 % et TVA18 sur une ligne) | Numéro DEV-AAAA-####. Pied : HT, TVA et TTC calculés |
| 2 | Commander le devis, partiellement puis en totalité | Le devis passe « partiellement commandé », puis « commandé » |
| 3 | Confirmer la commande avec un encours supérieur à la limite de crédit | Refus QG010. La confirmation passe ensuite avec un motif de dépassement (droit `sales.credit_override`) |
| 4 | Livrer | Sortie de stock. En inventaire permanent : écriture DR 6031 / CR 311 |
| 5 | Facturer la livraison | Facture brouillon avec la TVA reprise |
| 6 | `/receivables/transactions` : émettre la facture | Numéro définitif. Écriture VT : DR 411 TTC / CR 701 HT / CR 4431 TVA |
| 7 | Encaissement partiel, puis solde | Écritures BQ : DR 521 / CR 411. La facture passe « payée » et reçoit un code de lettrage (AA…) |
| 8 | Annuler un encaissement, avec motif | Contre-passation de l'écriture. La facture redevient ouverte |
| 9 | Avoir partiel sur une ligne | Numéro AV-AAAA-####. Écriture inverse de la facture. Le restant dû baisse |
| 10 | Retour client sur une livraison | Retour en stock (RET-…), avoir proposé |
| 11 | Acompte client, puis imputation sur une facture | Acompte : DR 521 / CR 4191. Imputation : DR 4191 / CR 411 |
| 12 | Relevé de compte client, imprimé en PDF | Factures, encaissements, avoirs et acomptes, avec un solde exact |
| 13 | Imprimer la facture (PDF et Excel) | En-tête de la société, lignes, totaux, montant en lettres, RIB |

### R-P2P — De la demande d'achat au paiement

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | `/procurement/transactions` : demande d'achat de 2 lignes, puis soumettre | Statut « En approbation ». File L1… selon les seuils |
| 2 | Approuver avec le **même** utilisateur | **SoD** : refusé, avec le message « vous êtes l'auteur » |
| 3 | Approuver avec le second utilisateur, puis convertir en commande | Bon de commande créé. Les sections analytiques sont reprises |
| 4 | Demande de prix sur 2 fournisseurs, saisie des offres, attribution | Comparatif. L'attribution à une offre autre que la moins chère exige un motif |
| 5 | Accuser réception de la commande (référence fournisseur) | Statut « commandée ». Suivi des livraisons à jour |
| 6 | Réceptionner 6 sur 10, puis tenter 5 de plus | La sur-réception est refusée. Commande « partiellement reçue » |
| 7 | Facture fournisseur liée à la commande (reprendre les lignes reçues), soumettre, approuver | Écriture AC : DR 601 (ou 408 si FNP) / DR 4452 / CR 401. Le contrôle à 3 voies refuse une quantité ou un prix hors tolérance |
| 8 | Règlement fournisseur par virement vers un RIB **non vérifié** | Refus QG018 |
| 9 | Faire vérifier le RIB par l'autre utilisateur, puis régler | Écriture BQ : DR 401 / CR 521 |
| 10 | Retour fournisseur, puis avoir fournisseur | Sortie de stock (RTF-…). Avoir AVF-… : DR 401 / CR 601 / CR 4452 |
| 11 | Avance fournisseur, puis imputation | DR 4091 / CR 521, puis DR 401 / CR 4091 |
| 12 | Service : commande d'un article « service », attestation de 30 % | Aucun mouvement de stock. Avancement de 30 % |

### R-STK — Stocks

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | Ajustement positif, puis négatif, avec motif | Mouvements visibles. Écritures 311 / 6031. Sans motif : refusé si le paramètre l'exige |
| 2 | Transfert entre dépôts | Aucune écriture, sauf entre un dépôt standard et un dépôt de transit (reclassement 381 / 311) |
| 3 | Campagne d'inventaire : comptage à l'aveugle, puis contrôle par une autre personne, puis validation | Les quantités attendues sont masquées au compteur. Le dépôt est gelé pendant la campagne. Les écarts sont valorisés au coût d'ouverture |
| 4 | Réapprovisionnement : règle min / max, calcul, conversion | Demande d'achat brouillon par fournisseur préféré |
| 5 | Essayer de modifier la quantité en stock d'un article | Refus QG015 : le stock ne change que par des mouvements |

### R-INT — International (import)

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | Commande en USD à un fournisseur étranger, avec Incoterm | Montants en USD et en XOF au cours du jour |
| 2 | Créer un dossier d'import depuis la commande | Numéro IMP-… selon le format paramétré |
| 3 | Estimer la douane (UEMOA, pays BF ou CI) | DD + RS + PCS + PC, puis TVA sur CAF + droits (taux à valider localement) |
| 4 | Commande transitaire, puis facture transitaire approuvée | Les frais réels remplacent les estimations |
| 5 | Réceptionner tout le dossier, puis répartir les frais d'approche | Coût moyen des articles relevé. Écriture DR 311 / CR 6031 |
| 6 | Événement de suivi « Arrivé » saisi ou importé | ETA mise à jour, statut du dossier avancé |
| 7 | Facture et paiement en USD à des cours différents | Écart de change en 676 (perte) ou 776 (gain) |
| 8 | Réévaluation de fin de mois | OD 478 / 479, contre-passée le lendemain, provision 697 / 194 |

### R-TRE — Trésorerie

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | Virement de compte à compte | Écriture BQ des deux côtés |
| 2 | Importer un relevé bancaire (CSV) | Refus si solde d'ouverture + lignes ≠ solde de clôture. Rapprochement automatique |
| 3 | Comptabiliser une ligne de frais bancaires inconnue | Écriture et rapprochement de la ligne |
| 4 | Préparer, puis valider le rapprochement | Refusé tant qu'une ligne reste non rapprochée |

### R-GL — Comptabilité générale et clôture

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | Écriture manuelle déséquilibrée | Refusée |
| 2 | Écriture manuelle équilibrée, puis tentative de modification | L'écriture validée est intangible. La correction passe par une contre-passation |
| 3 | `/journal/control` : anomalies, réconciliation auxiliaires / GL, intégrité | 411 = balance âgée clients, 401 = balance âgée fournisseurs. La chaîne d'audit est intacte |
| 4 | États SYSCOHADA : bilan, compte de résultat, TFT, notes annexes | Bilan équilibré. Résultat du CR = résultat du bilan (CJ) |
| 5 | Clôturer les périodes : modules d'abord, GL en dernier | Le GL refuse de clôturer avant les modules |
| 6 | Aperçu de clôture de l'exercice, puis clôture | Une écriture CLO-AAAA vers 131 / 139. État des à-nouveaux imprimable |

### R-IMMO — Immobilisations

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | Créer une fiche depuis une ligne de facture fournisseur (quantité 2, une fiche par unité) | 2 fiches, coût réparti, FNP reclassé en 2x |
| 2 | Calculer les amortissements du mois | Une OD : DR 68x / CR 28x |
| 3 | Contre-passer le dernier calcul | OD inverse |
| 4 | Cession avec prix de vente | DR 28x + DR 812 / CR 2x. Prix en 485 ou banque / CR 822. Plus ou moins-value affichée |
| 5 | Écran sur téléphone (320 px) | Fiche lisible, sans défilement horizontal |

### R-PAIE — RH et paie

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | Confirmer les règles pays | Sans confirmation, le calcul est refusé. Toute modification annule la confirmation |
| 2 | Mouvement RH (augmentation) soumis, puis approuvé | Journal immuable, date d'effet respectée |
| 3 | Avance sur salaire au-delà du plafond (% du salaire de base) | Refusée |
| 4 | Préparer, générer et pré-contrôler la paie | Lignes détaillées, bulletin consultable en PDF |
| 5 | Approuver avec le préparateur | **SoD** : refusé |
| 6 | Approuver avec le second utilisateur, puis comptabiliser | Écriture PA : 661 / 664 / 422 / 431 / 447 |
| 7 | Paiement des salaires | Écriture BQ : DR 422 / CR 521 |

### R-BUD — Budget

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | Budget de 2 lignes (compte × période) : soumettre, puis approuver par une autre personne | Budget figé |
| 2 | Mode « blocage » : commande au-delà du disponible | Refus QG024. Avec le droit adéquat, passage avec un motif |
| 3 | `/budget/reporting` : budget / réalisé / engagé | Engagé = commandes approuvées non facturées. Réalisé = écritures |

### R-NDF — Notes de frais et projets

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | Note de frais TTC avec justificatif, imputée à un projet | Numéro NDF-… à la soumission. TVA extraite du TTC |
| 2 | Approuver (par une autre personne), comptabiliser, payer | OD : DR charge / CR 422. BQ : DR 422 / CR 521. L'avance est imputée en premier |
| 3 | `/projects` : coûts, engagé, budget du projet | Les écritures portant la section du projet sont remontées |

### R-EAM — Maintenance

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | Déclarer une anomalie sur téléphone (390 px) | Notification enregistrée avec son auteur et son équipement |
| 2 | Convertir en ordre, appliquer une gamme, réserver des pièces | Réservation de stock, besoin résiduel transmis en demande d'achat |
| 3 | Saisir les temps, consommer les pièces, faire la clôture technique, puis la clôture financière | Sorties de stock. Coûts repris des transactions |
| 4 | Plan préventif par compteur : relevé au-delà du seuil | Un seul appel généré |
| 5 | Figer le planning, puis l'approuver avec l'auteur | **SoD** : refusé |

### R-GRC — Conformité et risques

| # | Étape | Résultat attendu |
|---|---|---|
| 1 | Risque : évaluer l'inhérent, puis le résiduel | Carte de chaleur à jour. Le résiduel ne peut pas dépasser l'inhérent |
| 2 | Contrôle testé « échec » | Statut déficient. Constat ouvert. Clôture par une autre personne |

---

## 6. Tests transverses

| Code | Test | Résultat attendu |
|---|---|---|
| T-ISO | Avec un utilisateur d'une autre société, ouvrir l'adresse d'une pièce de votre société | Aucune donnée visible. Écriture refusée (QG017 / RLS) |
| T-DROITS | Utilisateur « Lecteur » : tenter de créer une commande, une réception ou une facture | Boutons masqués ou désactivés. Refus côté base |
| T-RESP | Chaque module à 390 px et à 768 px | Aucun débordement horizontal de la page. Dialogues dans l'écran |
| T-EXP | Chaque liste : Excel, CSV, PDF | Fichiers ouverts sans erreur. Montants avec virgule décimale. CSV séparé par « ; » |
| T-IMP | Chaque pièce : imprimer | A4, en-tête, lignes, pied, pagination, montants lisibles (pas de « 125/000 ») |
| T-PJ | Joindre une pièce à une facture fournisseur, puis la supprimer avec un motif | Suppression logique, archive conservée |
| T-DOC | Ouvrir `/docs` | Manuel en français, à jour pour les modules testés |

---

## 7. Éditions PDF et relances e-mail (nuage)

Les fonctions `document-render` et `ar-dunning` sont **déployées** depuis le 11/12/2026.
Elles refusent tout appel sans session (401, vérifié). Elles ne fonctionneront qu'après la configuration technique du §8.

| Code | Test | Préalable | Résultat attendu |
|---|---|---|---|
| R-ED0 | `/settings?tab=document-templates` : publier un modèle de facture client, avec un motif | Droit `reports.templates` | Modèle publié. Sans lui, l'écran affiche « Un modèle de facture client doit être publié dans les paramètres » |
| R-ED1 | Facture émise → panneau « Éditions archivées » → « Créer une édition » → « Générer le PDF archivé » | R-ED0, `QERP_PDF_URL` | PDF/A archivé, empreinte SHA-256 affichée |
| R-ED2 | « Télécharger le PDF archivé » sur la même édition | R-ED1 | Même fichier, empreinte vérifiée |
| R-ED3 | « Remplacer », avec motif | R-ED1 | Nouvelle version. L'ancienne reste dans les archives |
| R-REL0 | `/receivables/settings` : règle de relance par courriel. Client avec une adresse e-mail. Facture échue | Droit `ar.settings` | La facture apparaît dans `/receivables/control`, onglet « Relances clients » |
| R-REL1 | « Tester SMTP » | Secrets SMTP (le bouton n'apparaît qu'une fois le SMTP configuré) | « Connexion SMTP vérifiée, aucun courriel envoyé » |
| R-REL2 | « Envoyer » sur une facture, vers **votre propre adresse** | R-REL1 | E-mail reçu. Événement « envoyé » dans l'historique |
| R-REL3 | Relancer la même facture avec la même règle | R-REL2 | Pas de second envoi : une relance par facture et par règle |

Sans configuration, R-ED1 se termine en échec avec « Le service de rendu PDF n'est pas configuré ».
Le panneau de relance affiche « Le serveur SMTP n'est pas configuré. Aucun envoi ne sera effectué. » C'est le comportement attendu.

En local (sur site), l'API envoie les éditions au Gotenberg de la pile `qerp-main` (`QERP_PDF_URL=http://gotenberg:3000`). R-ED0 à R-ED3 sont donc testables dès maintenant.

---

## 8. Configuration technique restante (consultant technique)

| Élément | Où | Valeur | Statut |
|---|---|---|---|
| `QERP_PDF_URL` | Supabase → Edge Functions → Secrets | Adresse **HTTPS** publique d'un Gotenberg 9.2 (`infra/pdf/compose.yml`), protégé | À faire : aucun hôte public n'existe |
| `QERP_PDF_AUTHORIZATION` | idem | En-tête d'accès au Gotenberg, par exemple `Basic …` | Recommandé |
| `QERP_SMTP_HOST`, `_PORT`, `_USERNAME`, `_PASSWORD`, `_FROM` | idem | Port **465** obligatoire (TLS implicite : Supabase bloque 25 et 587). Expéditeur = adresse e-mail valide | À faire |
| Jeton CLI Supabase | `QERP-backups/supabase-access-token` | Le jeton enregistré est **refusé** (« Invalid access token ») | À régénérer (Account → Access Tokens) |
| URL d'authentification | Supabase → Authentication → URL Configuration | URL du front publié | À faire au moment de l'hébergement du front |

Les deux fonctions ont été déployées par le connecteur Supabase, car le jeton CLI est invalide.
Le contenu déployé est celui de `supabase/functions/*` sur `main` 6b10311.

---

## 9. Registre des anomalies et procès-verbal

Notez chaque écart sur une ligne :

| N° | Scénario (ex. R-P2P-7) | Environnement | Étape | Constaté | Attendu | Gravité (bloquante, majeure, mineure) | Capture |
|---|---|---|---|---|---|---|---|
| 1 | | | | | | | |

Critère de sortie proposé :
- aucune anomalie bloquante ;
- toutes les anomalies majeures ont un correctif ou une contournement accepté ;
- tous les écrans du §4 sont cochés ;
- tous les scénarios R-* sont joués au moins une fois sur site.

| Processus | Joué le | Par | Résultat (OK, KO, réserve) | Visa |
|---|---|---|---|---|
| Écrans §4 (8 groupes de modules) | | | | |
| R-O2C (CRM compris) | | | | |
| R-P2P | | | | |
| R-STK | | | | |
| R-INT | | | | |
| R-TRE | | | | |
| R-GL | | | | |
| R-IMMO | | | | |
| R-PAIE | | | | |
| R-BUD | | | | |
| R-NDF | | | | |
| R-EAM | | | | |
| R-GRC | | | | |
| Transverses T-* | | | | |
| Éditions et relances | | | | |
