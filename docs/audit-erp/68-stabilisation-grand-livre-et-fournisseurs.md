# 68. Stabilisation du couple Fournisseurs et Grand livre

27/12/2026. Branche `module/gl-fournisseurs`, partie de `main` (V506). Suite de l'audit 55, sur le modèle de l'audit 67.
**État : décisions D1 à D7 acceptées le 27/12/2026. Lots A à F réalisés (V510 à V513), bilan au § 7. Pas en production.**

## 1. Méthode

- Lecture des fonctions de la base, des routes et des écrans, comparés à ceux des Clients.
- Essais sur une base neuve, avec le plan SYSCOHADA. Chaque essai est annulé à la fin.
- Comptages en production, en lecture seule.
- Références : aide de Sage 300 (pages lues, § 6) ; SAP par une note publique dont seul le titre a été lu.

## 2. Ce qui est juste

- Facture → écriture par ligne, compte, code de TVA et section ; facture à recevoir (408) ; écart de prix.
- Droits contrôlés par la base, circuit d'approbation, coordonnées bancaires vérifiées par une seconde personne.
- La soumission exige `ap.invoice` (l'écart signalé le 21/12 est corrigé).
- Lettrage automatique du 401 ; une facture en devise garde un reste dû juste après un avoir.
- Hors cas F4, la dette par facture et le compte 401 donnent le même total.

## 3. Anomalies

| N° | Gravité | Anomalie | Preuve |
|---|---|---|---|
| F1 | Forte | Un avoir crédite toujours le compte « Achats » et la TVA générale, même si la facture a débité d'autres comptes. | Facture de 100 000 au 61899, avoir de 40 000 : crédit au 601. Facture à TVA 44529 annulée en entier : 44529 garde 18 000 au débit, 4452 garde 18 000 au crédit. |
| F2 | Forte | La retenue à la source ne tient pas compte de l'avoir. | Facture de 100 000, retenue 5 %, avoir de 40 000 : 5 000 retenus sur 60 000 payés, au lieu de 3 000. |
| F3 | Forte | Une facture saisie avant la clôture s'approuve après, et s'inscrit dans la période Fournisseurs close. | Clôture de novembre, puis approbation par le circuit normal : écriture datée du 11/11, comptabilisée. Le grand livre était encore ouvert. |
| F4 | Forte | Un règlement ou un avoir peut porter une date antérieure à la facture. Entre les deux dates, balance âgée et 401 diffèrent. Le règlement a le même défaut côté Clients. | Règlement de 50 000 quinze jours avant la facture : balance âgée 0, compte 401 débiteur de 50 000. |
| F5 | Forte | Tableau de bord : les factures non approuvées comptent comme dettes, les avoirs non imputés sont ignorés, « Total payé (période) » cumule tout l'historique, « payé » par mois suit la date de facture. « XOF » est écrit en dur, l'écran n'existe qu'en français. | Lecture de `AccountsPayable.tsx` ; la balance âgée, elle, est juste. |
| F6 | Forte | Le solde d'un avoir supérieur au reste dû est bloqué : ni imputation sur une autre facture, ni remboursement. | Facture payée, avoir de 10 000 : aucune fonction ne peut utiliser ce crédit. Les Clients ont les deux. |
| F7 | Moyenne | Une avance fournisseur ne peut pas être remboursée. | `apply_supplier_advance` est la seule sortie. Deux avances ouvertes en production. |
| F8 | Moyenne | La concordance n'a pas de ligne « avances fournisseurs » (4091). Un écart y resterait invisible. | `gl_subledger_reconciliation` ne lit pas ce rôle. |
| F9 | Moyenne | En transfert « à la demande », l'écran Balance âgée affiche un faux écart. | Facture en attente de 7 000 : balance âgée 7 000, compte lu 0. L'écran Clients montre la part en attente. |
| F10 | Moyenne | La préparation de clôture ne signale ni les factures en brouillon ni celles en attente d'approbation. | Deux brouillons dans le mois : « Aucun brouillon dans la période ». Même manque côté Clients. |
| F11 | Moyenne | La date comptable est toujours la date de facture. Une facture reçue après la clôture du mois ne peut pas entrer à sa vraie date. | Saisie refusée : « Période 2026-11 clôturée ». L'utilisateur doit fausser la date de facture, donc l'échéance. |
| F12 | Moyenne | Pas de lot de saisie pour les fournisseurs, prévu à l'audit 66 (D6). | Aucune fonction équivalente à celles des Clients. |
| F13 | Faible | Un avoir exige une facture d'origine. Ristourne de fin d'année ou garantie : pas de chemin. | Écart R7 signalé par la Maintenance le 23/12. |
| F14 | Faible | Textes en français seul : retours fournisseurs, reprise des dettes, retenues à la source. | Lecture des composants. |

**Production (lecture seule) :** 52 avoirs, tous entièrement imputés. Aucun n'est touché par F1 ni F2, aucun règlement ne précède sa facture.
Rien à rattraper. F3 n'a pas été compté : l'historique des clôtures n'a pas été comparé aux dates d'approbation.

## 4. Comparaison

| Point | Sage 300 | SAP | QERP |
|---|---|---|---|
| Comptes de l'avoir | Choisis ligne par ligne | non vérifié | Compte fixe (F1) |
| Date comptable et date du document | Deux dates ; la date comptable fixe la période, celle du document fixe l'échéance et l'âge | non vérifié | Une seule date (F11) |
| Avoir antérieur à la facture | non précisé | Business One : refusé (titre de la note 3366689) | Accepté (F4) |
| Avoir ou avance, imputation ultérieure | Oui, en une ou plusieurs fois | non vérifié | Avance oui, avoir non (F6) |
| Avoir sans facture d'origine | Oui | non vérifié | Non (F13) |
| Lots | Plusieurs factures et avoirs dans un lot | non vérifié | Non (F12) |

## 5. Décisions acceptées

| N° | Question | Proposition |
|---|---|---|
| D1 | Date comptable séparée de la date de facture | Oui. Par défaut la date de facture. Si la période est close, premier jour ouvert, affiché avant l'approbation. L'échéance et l'âge gardent la date de facture. |
| D2 | Comptes de l'avoir | Repris de la facture, au prorata des lignes ; modifiables ligne par ligne. |
| D3 | Retenue après un avoir | Recalculée sur le net après avoir. À confirmer par l'expert-comptable. |
| D4 | Règlement ou avoir daté avant la facture | Refusé, Clients et Fournisseurs. Un paiement anticipé passe par l'avance. |
| D5 | Avoir sans facture d'origine | Autorisé, avec compte et motif obligatoires. Il s'impute ensuite sur une facture du même fournisseur. |
| D6 | Lots de saisie Fournisseurs | Comme les Clients. Le lot se soumet en une fois ; chaque facture se comptabilise à son approbation. |
| D7 | Factures non traitées à la clôture | Avertir par défaut, blocage réglable par société. Clients et Fournisseurs. |

## 6. Plan

| Lot | Contenu |
|---|---|
| A. Justesse comptable | F1, F2, F3, F4, F8, F9 |
| B. Tableau de bord | F5, sur le modèle des Clients : une seule lecture à date |
| C. Crédits fournisseurs | F6, F7, F13 : imputer, rembourser, avoir libre |
| D. Date comptable et clôture | F10, F11 |
| E. Lots de saisie | F12 |
| F. Finition | F14, tests des trois niveaux, tutoriel, mise à jour de ce dossier |

Chaque lot livre sa migration avec sa jumelle Supabase, sa route Java, son écran et ses tests. Le lot A passe en premier.
Écrans et SQL Achats : une ligne dans le fichier de coordination avant chaque modification.

**Risque principal :** `ap_invoice_journal_entry` et `payment_withholding` servent aussi aux immobilisations, aux achats et aux projets.
Leurs tests sont rejoués à chaque lot.

## 7. Réalisé

| Lot | Migration | Anomalies | Résultat |
|---|---|---|---|
| A | V510 | F1 à F4, F8, F9 | Comptes de l'avoir repris de la facture ; retenue recalculée ; date comptable ; dates antérieures refusées ; ligne « avances fournisseurs » ; part en attente montrée. |
| B | V510 | F5 | Tableau de bord sur la même lecture que la balance âgée, en devise de la société, traduit. |
| C | V511 | F6, F7, F13 | Avoir et avance imputables sur une autre facture ou remboursables (droit `ap.refund`) ; avoir sans facture. |
| D | V512 | F10, F11 | Clôture : factures clients et fournisseurs non traitées signalées, niveau réglable (`close_control`). |
| E | V513 | F12 | Lots `LS-FF-######` : vérifier, soumettre, comptes prévus, lien depuis le grand livre. |
| F | aucune | F14 | Retours, reprise des dettes et retenues traduits. Tutoriel : `docs/guides/tutoriel-fournisseurs.md`. |

### Contrôles du 27/12/2026

- Java : 904 tests d'intégration et 66 tests unitaires. Cinq anciens tests ont été adaptés : règlement antérieur à la facture (D4), nombre de droits (`ap.refund`).
- Écrans : 2 037 tests Vitest. Parcours simulés rejoués ; trois fichiers de réponses simulées mis à jour (`ap_ledger_at`, `amount_refunded`).
- Sur site, base neuve en V513 : parcours fournisseurs, achats, clients, trésorerie, comptabilité, budget, immobilisations, paie, notes de frais et projets.
- Nouveau parcours réel : `152-lots-saisie-fournisseurs`. Les parcours 96, 99 et 100 dépendent des données des parcours 70 et 95 : sur une base neuve, les lancer après eux.

### Reste à décider ou à faire

- Le tutoriel Fournisseurs existe en français seulement.
- D3 (retenue sur le net après avoir) : à confirmer par l'expert-comptable.
- Déclaration de TVA : un avoir tiré d'une facture apparaît sans code de TVA. Le total est juste. Un avoir sans facture porte le code par ligne.
- L'écran de reprise des dettes est traduit, mais les anomalies du fichier et le modèle Excel restent en français.
- V510 à V513 attendent une approbation nommée du propriétaire pour la production.

Sources Sage 300 :
[saisie d'un avoir](https://help.sage300.com/en-us/2025/classic/Content/Financials/Accounts_Payable/Processing_Transactions/Invoices/EnteringDR_CR_Note.htm),
[écran de saisie des factures](https://help.sage300.com/en-us/2024/web/Subsystems/AP/Content/Transactions/SCREENS/InvoiceEntry.htm),
[imputation d'un avoir ou d'une avance](https://help.sage300.com/en-us/2025/classic/Content/Financials/Accounts_Payable/Processing_Transactions/Payments/ApplyingPostedPrepaymentOrCreditNote.htm).
SAP Business One : [note 3366689](https://userapps.support.sap.com/sap/support/knowledge/en/3366689).
