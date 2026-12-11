# Cahier de recette métier et de paramétrage QERP (V270)

Version du 11/12/2026. Code : `main` 6b10311. Base locale et Supabase en V270.
Auteur : consultant fonctionnel et technique. Destinataire : le propriétaire, testeur métier.

Ce cahier sert à une recette complète, de la société vide aux états de clôture.
Faites les étapes dans l'ordre : chaque processus a besoin du paramétrage qui le précède.
Notez chaque écart dans le registre des anomalies du §8.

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
- **TVA.** Créez les codes TVA dans le paramétrage des ventes, par exemple « TVA18 » à 18 %, avec le compte 4431 ou 4452.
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

## 4. Scénarios de recette par processus

Notation :
- **Écriture attendue** = l'écriture que le journal doit montrer (`/journal/transactions`).
- **SoD** = séparation des tâches : l'action doit être refusée au même utilisateur.

### R-O2C — De la vente à l'encaissement

| # | Étape | Résultat attendu |
|---|---|---|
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

## 5. Tests transverses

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

## 6. Éditions PDF et relances e-mail (nuage)

Les fonctions `document-render` et `ar-dunning` sont **déployées** depuis le 11/12/2026.
Elles refusent tout appel sans session (401, vérifié). Elles ne fonctionneront qu'après la configuration technique du §7.

| Code | Test | Préalable | Résultat attendu |
|---|---|---|---|
| R-ED0 | `/settings?tab=document-templates` : publier un modèle de facture client, avec un motif | Droit `reports.templates` | Modèle publié. Sans lui, l'écran affiche « Un modèle de facture client doit être publié dans les paramètres » |
| R-ED1 | Facture émise → panneau « Éditions archivées » → « Créer une édition » → « Générer le PDF archivé » | R-ED0, `QERP_PDF_URL` | PDF/A archivé, empreinte SHA-256 affichée |
| R-ED2 | « Télécharger le PDF archivé » sur la même édition | R-ED1 | Même fichier, empreinte vérifiée |
| R-ED3 | « Remplacer », avec motif | R-ED1 | Nouvelle version. L'ancienne reste dans les archives |
| R-REL0 | `/receivables/settings` : règle de relance par courriel. Client avec une adresse e-mail. Facture échue | Droit `ar.settings` | La facture apparaît dans `/receivables/control?tab=dunning` (onglet « Relances clients ») |
| R-REL1 | « Tester SMTP » | Secrets SMTP (le bouton n'apparaît qu'une fois le SMTP configuré) | « Connexion SMTP vérifiée, aucun courriel envoyé » |
| R-REL2 | « Envoyer » sur une facture, vers **votre propre adresse** | R-REL1 | E-mail reçu. Événement « envoyé » dans l'historique |
| R-REL3 | Relancer la même facture avec la même règle | R-REL2 | Pas de second envoi : une relance par facture et par règle |

Sans configuration, R-ED1 se termine en échec avec « Le service de rendu PDF n'est pas configuré ».
Le panneau de relance affiche « Le serveur SMTP n'est pas configuré. Aucun envoi ne sera effectué. » C'est le comportement attendu.

En local (sur site), l'API envoie les éditions au Gotenberg de la pile `qerp-main` (`QERP_PDF_URL=http://gotenberg:3000`). R-ED0 à R-ED3 sont donc testables dès maintenant.

---

## 7. Configuration technique restante (consultant technique)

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

## 8. Registre des anomalies et procès-verbal

Notez chaque écart sur une ligne :

| N° | Scénario (ex. R-P2P-7) | Environnement | Étape | Constaté | Attendu | Gravité (bloquante, majeure, mineure) | Capture |
|---|---|---|---|---|---|---|---|
| 1 | | | | | | | |

Critère de sortie proposé :
- aucune anomalie bloquante ;
- toutes les anomalies majeures ont un correctif ou une contournement accepté ;
- tous les scénarios R-* sont joués au moins une fois sur site.

| Processus | Joué le | Par | Résultat (OK, KO, réserve) | Visa |
|---|---|---|---|---|
| R-O2C | | | | |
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
