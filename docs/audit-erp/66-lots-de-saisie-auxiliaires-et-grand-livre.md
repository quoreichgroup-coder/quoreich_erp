# 66. Lots de saisie : livres auxiliaires et grand livre (plan)

25/12/2026. Statut : **plan soumis au propriétaire, rien n'est codé**. Premier module : Comptes clients.

## 1. Demande

Règle donnée par le propriétaire le 25/12/2026 : suivre le modèle de Sage 300 entre livre auxiliaire et grand livre,
**sans imposer de statut**. Dans un livre auxiliaire, un lot contient plusieurs écritures. On comptabilise tout le lot,
ou les écritures une à une. Le grand livre reçoit ces écritures regroupées en lots.

La décision G-11 (« on garde les lots sans statut ») reste vraie : un lot n'a pas d'étape à valider. Ce plan ajoute le
lot de saisie, qui manquait ; il n'ajoute pas de statut.

## 2. Ce que fait Sage 300

Source lue : guides officiels Sage 300 2023, [Comptes clients](https://docs.sage.com/docs/en/customer/300erp/2023/open/Sage300_AccountsReceivable_UserGuide.pdf)
(p. 134 à 136, 230 à 236, 504 à 506) et [Grand livre](https://docs.sage.com/docs/en/customer/300erp/2023/open/Sage300_GeneralLedger_UserGuide.pdf) (p. 67 à 73).

| Sujet | Règle Sage 300 |
|---|---|
| Contenu | Un lot regroupe des écritures. Il porte un numéro, une date et une description. |
| Numéro | Donné par le système, une suite par type de lot (factures, encaissements, ajustements). Un numéro supprimé n'est pas réutilisé. |
| Période | Fixée par la **date de chaque écriture**, pas par le lot. |
| Comptabilisation | Par lot : un, une plage ou tous. **Pas d'écriture isolée.** Le lot doit être marqué « prêt ». |
| Erreurs | Les écritures justes sont comptabilisées ; les autres partent dans un nouveau lot d'erreurs. |
| Après | Une écriture comptabilisée ne se modifie plus : avoir ou ajustement. |
| Vers le grand livre | Pendant la comptabilisation ou à la demande ; ajout à un lot existant ou nouveau lot. |
| Regroupement | Par compte et période (et origine). Le détail n'est alors plus consultable depuis le grand livre. |

## 3. Où en est QERP (vérifié dans le code et sur une base de test)

**Déjà conforme, à garder tel quel**
- Lots du grand livre automatiques par société, journal et mois (V38).
- Transfert à la validation ou à la demande, lot existant ou nouveau, regroupement, simulation (V162, V165).
- Mieux que Sage : après regroupement, les écritures d'origine restent consultables ; les comptes de tiers gardent leur détail.
- Une facture émise est figée ; elle se corrige par un avoir (V42).

**Écarts**

| N° | Constat | Preuve |
|---|---|---|
| E1 | Aucun lot de saisie : les factures en brouillon sont isolées. | aucune table ; `ar_invoices` |
| E2 | L'émission groupée suit l'ordre de la liste, **la plus récente d'abord**. Les numéros légaux sortent donc à l'envers des dates. | `ARTransactions.tsx` (sélection), `use-ar-data.ts` (`useBulkARDrafts`, tri décroissant) |
| E3 | Le transfert prend tout jusqu'à une date. On ne peut choisir ni un lot, ni une écriture. | `gl_transfer_snapshot`, `execute_gl_transfer` |
| E4 | Un lot du grand livre ne s'ouvre pas : son numéro n'est pas un lien. | `GLBatchHistory` |
| E5 | Le lot affiche « 0 écriture » alors que des pièces attendent leur transfert. | `journal_batch_summary` ne compte pas `pending` |
| E6 | Le transfert est dans Paramètres. Le panneau est absent de Clients, Trésorerie, Notes de frais, Immobilisations, Paie et Ventes. | `GlTransferPanel` |
| E7 | Cinq modules s'affichent en code (« catalog.Stocks.label »). | `GlTransferPanel.tsx`, commit ae843c10, déjà dans `main` |
| E8 | La liste de clôture ne signale pas les factures clients restées en brouillon dans la période. | V364 à V471 : aucun contrôle sur les brouillons `ar_invoices` |

## 4. Modèle proposé

### 4.1 Trois actes, à ne jamais confondre

| Acte | Effet | Qui décide aujourd'hui |
|---|---|---|
| **Saisir** dans un lot | Brouillon : aucun numéro légal, aucun effet sur le client ni sur les comptes | droit `ar.invoice` |
| **Comptabiliser** (émettre) | Numéro légal, dette du client, écriture créée, facture figée | droit `ar.invoice` |
| **Transférer** au grand livre | L'écriture entre dans les soldes et reçoit son numéro de pièce | droit `accounting.transfer`, ou automatique |

Avec le réglage par défaut (« à la validation »), le transfert se fait dans la comptabilisation : un seul geste.
Aucun droit nouveau n'est nécessaire.

### 4.2 Deux lots, deux rôles

| | Lot de saisie (nouveau) | Lot du grand livre (existant) |
|---|---|---|
| Où | Livre auxiliaire | Grand livre |
| Contient | Des pièces : ici, des factures clients | Des écritures comptables |
| Numéro | `LS-FC-000012`, suite continue par type | `LOT-VT-2026-12` |
| Créé par | Le système, ou l'utilisateur s'il veut le séparer | Le système |

Le lien se lit dans les deux sens : lot de saisie → facture → écriture → lot du grand livre, et retour.

### 4.3 Règles

1. **Automatique par défaut.** Une facture sans lot choisi va dans le lot du mois de sa date. L'utilisateur n'a rien à faire.
2. **Lot libre possible.** « Nouveau lot » avec une description, par exemple « Factures chantier Kaya ». Chaque facture garde sa date ; c'est elle qui fixe la période, comme dans Sage.
3. **Aucun statut.** Le lot affiche un état calculé : « 3 factures sur 5 comptabilisées, 2 à comptabiliser ». Rien à marquer « prêt ».
4. **Comptabiliser le lot, la sélection ou une seule facture.** Même traitement dans les trois cas.
5. **Ordre sûr.** Toujours par date de facture, puis par rang dans le lot. Cela corrige E2.
6. **Refus isolés.** Une facture refusée (compte manquant, période close, section obligatoire) reste en brouillon dans le lot, avec son motif. Les autres passent. Aucun numéro légal n'est perdu.
7. **Vérifier avant.** « Vérifier le lot » montre les refus sans rien enregistrer. Le lot s'imprime (en-tête, lignes, totaux) pour contrôle.
8. **Changer de lot** : possible tant que la facture est en brouillon. Une facture comptabilisée ne quitte plus son lot.
9. **Supprimer un lot** : seulement s'il est vide. Son numéro n'est pas réutilisé.
10. **Livraisons** : la facture née d'une livraison entre dans le lot automatique, sans changer le processus des ventes.

### 4.4 Processus complet, sans rupture

| Étape | Aujourd'hui | Avec le lot |
|---|---|---|
| Livraison → facture brouillon | inchangé | entre dans le lot du mois |
| Contrôle des brouillons | un par un | « Vérifier le lot », impression |
| Émission | une facture ou une sélection | plus « Comptabiliser le lot » |
| Numéro légal | à l'émission, sans trou | identique, dans l'ordre des dates |
| Encaissement, acompte, avoir, retour, lettrage, relance | sur facture émise | inchangé |
| Transfert au grand livre | tout jusqu'à une date | plus : un lot ou des écritures choisies |
| Clôture du mois | bloquée s'il reste des transferts | signale aussi les factures en brouillon |

## 5. Pourquoi les factures seulement au départ

Dans Clients, seule la facture a un brouillon. Un encaissement, un avoir, un acompte ou un remboursement est
comptabilisé dès sa création. Les mettre en lot demanderait un état « saisi, non comptabilisé », qui touche la
trésorerie, le lettrage et les annulations. C'est faisable, mais c'est un autre chantier (décision D5).

Suite pour les autres livres auxiliaires, à confirmer par un audit de chaque couple :

| Module | Situation | Suite proposée |
|---|---|---|
| Fournisseurs | Brouillon, puis circuit d'approbation | Lot de saisie utile ; comptabilisé à l'approbation. Avec la session Achats. |
| Notes de frais | Approbation, puis comptabilisation groupée existante | Lot utile à la comptabilisation |
| Paie, amortissements | Le calcul du mois **est déjà** un lot | Rien à ajouter |
| Stocks, Maintenance, Production | Le mouvement physique est immédiat | Pas de lot de saisie ; seulement le choix au transfert |
| Trésorerie | Mouvement immédiat, relevé importé | Lié à la décision D5 |

## 6. Réalisation

Réutilisé sans réécriture : émission existante (numérotation, périodes, comptes, analytique, devise), moteur de
transfert V165, impression des documents, sélection groupée. Cœur protégé : `journal_batches`, `next_piece_number`,
`on_ar_invoice_posted` et `next_document_number` ne changent pas.

| Lot | Contenu | Base |
|---|---|---|
| **L0. Corrections** | E2 (ordre), E4 (ouvrir un lot), E5 (« en attente » affiché), E6 (transfert dans Transactions → Comptabilisation de chaque module), E7 (libellés) | une vue |
| **L1. Lot de saisie Clients** | table des lots, lien sur `ar_invoices`, brouillons existants rangés dans le lot de leur mois, vue de l'état calculé, fonctions vérifier et comptabiliser, écran « Lots », impression | une migration |
| **L2. Choix au transfert** | simuler et transférer un lot de saisie ou des écritures choisies, avec le même jeton de contrôle | une migration |
| **L3. Clôture** | contrôle « Factures en brouillon dans la période » dans la liste de clôture (E8) | une migration |

Obligations de chaque migration : numéro à partir de V490 annoncé dans la coordination, jumelle Supabase, isolation des
sociétés, garde d'activation du module, déclaration dans `SchemaMigrationIT`, route Java et contrat OpenAPI.

**Risques et parades**

| Risque | Parade |
|---|---|
| Deux personnes comptabilisent le même lot | verrou sur chaque facture ; une facture déjà émise est ignorée, jamais émise deux fois |
| Gros lot trop long | un refus n'annule pas les autres ; temps mesuré sur 500 factures avant livraison |
| Total d'un lot en plusieurs devises | total en devise de la société, détail par devise |
| Factures créées par l'import ou les livraisons | affectation faite par la base, quel que soit le chemin |
| Factures déjà émises avant ce lot | laissées sans lot de saisie : on n'invente pas d'historique |

**Preuves exigées avant livraison**
- Lot de 5 factures dont 1 refusée : 4 émises, numéros continus et dans l'ordre des dates, 1 brouillon avec son motif.
- Une facture seule, une sélection, un lot entier : mêmes écritures au franc près.
- Société A sans accès aux lots de B ; lecteur sans droit d'écriture ; période close ; double comptabilisation simultanée.
- Livraison → lot → émission → encaissement → avoir → transfert → clôture, dans le navigateur, sur ordinateur et téléphone.
- Les tests actuels Clients, Ventes et Grand livre passent sans être modifiés.

### 6.1 L0 réalisé le 25/12/2026 (demande du propriétaire : « Corrections L0 d'abord »)

| # | Correction |
|---|---|
| E2 | La sélection est émise par date de facture, puis par ordre de saisie (`src/lib/ar-emission-order.ts`). L'API transmet la date de saisie (`createdAt`) pour départager deux brouillons de même date. |
| E4 | Le numéro d'un lot est un lien : `/journal/transactions?lot=<numéro>`. Toutes les écritures du lot s'affichent, quelle que soit leur origine, avec un résumé. Une écriture regroupée et ses origines ne comptent qu'une fois. |
| E5 | V490 : `journal_batch_summary` donne `pending_count` et `pending_debit`. Colonne « En attente ». Les totaux comptabilisés gardent leur sens. |
| E6 | Transactions → Comptabilisation porte le transfert (simuler, confirmer) : Clients, Fournisseurs, Approvisionnement, Trésorerie, Stocks, Immobilisations, Notes de frais, Paie. Il n'apparaît qu'avec le droit `accounting.transfer` et en mode « à la demande ». Les réglages restent dans Paramètres ; ils y manquaient pour Clients, Trésorerie, Notes de frais, Immobilisations et Paie. |
| E7 | La liste des modules lit les clés du catalogue. |

Ventes n'a pas de transfert propre : ses factures sont celles de Clients. Projets n'a pas d'écriture propre.

**V491, libellés clairs (accord du propriétaire, 25/12/2026).** « Facture INV-…, client », « Encaissement facture INV-…,
client (réf. …) », « Règlement facture …, fournisseur (réf. …) », « Contre-passation de VT-… (…) — motif ». Seules les
nouvelles écritures changent ; une écriture comptabilisée reste intangible. Le libellé de la facture fournisseur, déjà en
français, n'est pas modifié (module Achats).

**Lots visibles dans le grand livre (retour du propriétaire, 25/12/2026).** La liste des lots n'existait que dans les
modules auxiliaires. Transactions du grand livre a maintenant un onglet « Lots » : numéro, période, journal, pièces, en
attente, totaux. Un clic ouvre le lot, avec son journal et sa période ; le numéro de lot de chaque écriture est un lien.

Constaté, **non corrigé** : hors d'un lot ouvert, l'impression du livre-journal reprend toutes les lignes affichées,
donc une écriture regroupée et ses origines, et les écritures en attente. Son total peut dépasser celui des livres.

### 6.2 L1 réalisé le 25/12/2026 : lots de saisie des factures clients (V492)

Clients → Transactions → « Lots ». L'utilisateur crée un lot, y saisit plusieurs factures en brouillon, vérifie, puis
comptabilise tout le lot, une sélection ou une seule facture. Sans lot choisi, la facture va au lot automatique de son mois.
Une facture refusée reste en brouillon avec son motif, les autres passent. Le lot n'a pas de statut : son état est calculé.
Les numéros légaux suivent l'ordre des dates. Le lot cite ses lots du grand livre et l'écriture cite son lot de saisie.

**Règle de calcul, contrôlée par `LotsDeSaisieClientsIT`.**

| Moment | Dette du client | TVA de la déclaration | Balance et états du grand livre |
|---|---|---|---|
| Brouillon dans un lot | rien | rien | rien |
| Comptabilisée, en attente de transfert | oui | oui | pas encore |
| Transférée | inchangée | inchangée | oui, même écriture |

- Émission directe, sélection et lot entier passent par la même émission et donnent la même écriture (411 / 701 / 4431).
- Le transfert change l'état et le numéro de pièce de l'écriture. Il ne recalcule ni ne recrée aucun montant.
- La déclaration de TVA part des pièces émises. Elle affiche l'écart avec le grand livre et refuse le gel sans justification
  tant que des pièces attendent. La clôture du mois est bloquée par une écriture en attente (`GL_TRANSFER`).
- Corrigé : le nombre de pièces en attente de la déclaration comptait une facture une fois par ligne.
- Corrigé : hors d'un lot ouvert, l'impression du livre-journal comptait les écritures en attente, et deux fois les écritures
  regroupées (le regroupement et ses origines).

**Mesure du 25/12/2026 (base de démonstration).** Quatre factures comptabilisées sur cinq : 6 029 800 TTC. Dette des clients
8 554 800 → 14 584 600, TVA collectée 1 855 800 → 2 775 600 (+ 919 800). Essai annulé du transfert, avant ce lot : écart de TVA
552 600 → 0 et écart Clients 2 722 600 → 0. 200 factures comptabilisées en 2,3 s ; l'écran envoie des tranches de 25.

**Limites.** Un brouillon se corrige par le code de TVA ou se supprime et se ressaisit : l'édition complète n'existe pas encore.
Encaissements et fournisseurs n'ont pas de lot de saisie. Le transfert se fait par module et par date, pas par lot (D3).
La clôture ne signale pas les factures restées en brouillon (D4). Le texte de l'AUDCIF et celui du code des impôts du Burkina
n'ont pas pu être lus pendant ce travail : l'exigibilité de la TVA à l'émission reste à valider par l'expert-comptable.

### 6.3 Comptes débités et crédités dans le lot (V493)

Demande du propriétaire : lire, pour chaque facture d'un lot, les comptes débités et crédités, avec des colonnes structurées.

**Ce que montre Sage 300** (guides utilisateur 2023, [Comptes clients](https://docs.sage.com/docs/en/customer/300erp/2023/open/Sage300_AccountsReceivable_UserGuide.pdf)
et [Grand livre](https://docs.sage.com/docs/en/customer/300erp/2023/open/Sage300_GeneralLedger_UserGuide.pdf)).
Une facture débite le compte collectif du client et crédite les comptes de produits. Le bouton « Account/Tax » ouvre les comptes
d'une ligne. La saisie d'écriture montre compte, intitulé, référence, libellé, débit et crédit. L'état « G/L Transactions » donne
le détail ou un total par compte. Le statut du lot, « Ready to Post » et « Printed » ne sont pas repris (G-11).

**Réalisé**

| Où | Contenu |
|---|---|
| Lot → « Voir les comptes » sur une facture | Journal, n° de pièce, date, période, statut, lot du grand livre ; puis compte, intitulé, libellé, section, débit, crédit, total et équilibre |
| Lot → « Écritures du lot » | Une ligne par compte de chaque facture, puis un total par compte ; impression et Excel reprennent les lignes affichées (filtres et tri compris) |
| Panneau d'une facture client ou fournisseur | Même présentation, un seul composant (`EntryLines`) |

- Un brouillon montre une **prévision** : `ar_invoice_batch_entries` exécute la vraie émission, lit l'écriture, puis annule tout.
  Aucun second calcul des comptes n'existe. `LotsDeSaisieClientsIT` vérifie que la prévision égale l'écriture comptabilisée et que
  rien n'est gardé (numéro, écriture, piste d'audit).
- Une facture qui ne peut pas être comptabilisée montre le motif, sans compte.
- L'écran ne montre les comptes qu'avec un accès comptable. C'est une règle d'écran : en base, la lecture des écritures reste
  ouverte aux membres de la société, comme avant. Prévoir un brouillon demande le droit `ar.invoice`, vérifié en base.
- Mesure : 203 brouillons prévus en 1,5 s, une tranche de 25 en 0,15 s (base de démonstration, essai annulé).
- Les tableaux emploient le socle de la Maintenance (`useGrid`) tel qu'il est dans `main` : tri, filtres et déplacement par l'en-tête.
  « Comptabiliser le lot » porte toujours sur tout le lot, quels que soient les filtres. Les colonnes masquées, les largeurs et les
  dispositions enregistrées sont encore dans les lots locaux de la Maintenance : elles suivront sa fusion.

### 6.4 L2 réalisé le 25/12/2026 : principes de lots dans le grand livre et au transfert (V494)

Demande du propriétaire : « le GL, tu n'as pas appliqué les principes de [lots]. Même quand on transfère dans le GL ».

**Transfert**
- On transfère un lot ouvert, plusieurs lots cochés, ou des écritures choisies. Le transfert d'un module entier à une date reste en place.
- Parcours inchangé : simuler, lire les comptes débités et crédités, confirmer. Si les écritures ont changé entre-temps, la base refuse et redemande une simulation.
- Le transfert passe en entier ou pas du tout. Le moteur V165 fait l'écriture : regroupements, périodes et numéros de pièce ne changent pas.
- Le lot de saisie Clients a son bouton « Transférer au grand livre (n) » quand ses factures attendent.
- D3, choix pris par défaut : une écriture peut passer avant une plus ancienne du même journal. L'écran donne le nombre et la date des écritures
  laissées en attente. Les numéros restent sans trou mais suivent l'ordre du transfert. **À confirmer par l'expert-comptable.**
- Une sélection qui mêle plusieurs modules est numérotée module par module, puis par date.

**Écritures manuelles**
- Constat : sans circuit d'approbation, un brouillon enregistré ne pouvait plus être comptabilisé depuis aucun écran.
- « Comptabiliser » existe maintenant sur une écriture et sur une sélection. Au-dessus du seuil d'approbation, l'écriture est soumise, jamais comptabilisée directement.
- Une écriture passe entière ou pas du tout. Une écriture refusée reste en brouillon, cochée, avec son motif. Les autres passent.

**Tableaux**
- Au standard (tri, filtres, ordre des colonnes, 15 lignes par page, totaux sur toutes les lignes filtrées) : écritures, contenu d'un lot,
  liste des lots (commune à tous les modules), journal, file d'approbation, lettrage, abonnements, import d'écritures.
- Un lot se lit de deux façons : par écriture, ou par débits et crédits avec un total par compte.
- Pas encore repris : plan comptable, contrôles, rapports, livres, paramètres.

**Suite : lots de saisie pour les écritures manuelles**
- Aujourd'hui, les écritures manuelles vont dans le lot automatique du journal et du mois.
- Sage 300 (guide du grand livre, chapitre « Entering and Posting General Ledger Transactions ») groupe les écritures dans un lot nommé avant de les comptabiliser.
- Accord du propriétaire le 26/12/2026 : réalisé, voir § 6.6.

## 7. Décisions du propriétaire

| N° | Question | Recommandation |
|---|---|---|
| D1 | Rangement par défaut | Lot automatique par mois, avec possibilité de créer un lot libre. Le lot automatique par mois est un choix QERP : Sage demande de choisir le lot. |
| D2 | Lot avec une facture refusée | Les factures justes passent, les autres restent dans le lot avec leur motif. Autre choix : tout ou rien. |
| D3 | Transfert d'une écriture choisie avant une plus ancienne | Autorisé avec avertissement : numéros de pièce sans trou, mais dans l'ordre du transfert. Autre choix : refuser. À faire confirmer par l'expert-comptable. |
| D4 | Contrôle des brouillons à la clôture | Avertir par défaut, blocage réglable par société. |
| D5 | Encaissements en lot | Après les factures, avec un audit propre (Clients et Trésorerie). |
| D6 | Module suivant | Fournisseurs, avec la session Achats. |

## 8. Reste ouvert ailleurs

Ce plan rouvre le couple GL + Clients. Le couple GL + Maintenance garde deux points : D9 (écritures visibles sur
l'ordre) et D13 (audit séparé). La PR #145 (V479) attend l'accord de fusion. Le Scope Freeze n'est pas prononcé.

### 6.5 Essai sur la base du propriétaire (26/12/2026)

- L'essai par l'API a trouvé un défaut du socle Java : un argument de type liste laissé vide décalait les paramètres (`Sql.call`). Il bloquait tout transfert par sélection sur site. Corrigé, avec un test par l'API (`GlTransferIT`).
- La simulation lit les écritures dans l'ordre des dates, celui des numéros de pièce.
- Un regroupement et ses origines cochés ensemble ne comptent qu'une fois dans le total de la sélection.
- Constat : la liste des lots comptait les écritures comptabilisées et en attente, pas les brouillons. Un lot `LOT-OD` de brouillons affichait 0 écriture. Corrigé par V495 : colonne « Brouillons », hors des totaux.

### 6.6 Lots de saisie des écritures manuelles (V495, 26/12/2026)

Accord du propriétaire : « Construis-les ».

**Deux lots, deux rôles**

| Lot | Qui le crée | Rôle |
|---|---|---|
| Lot du grand livre `LOT-OD-2026-12` | La base, par journal et par mois | Rangement comptable, inchangé |
| Lot de saisie `LS-GL-000001` | L'utilisateur, avec une description | Travail en cours : saisir, vérifier, comptabiliser |

**Règles**
- Le lot de saisie est facultatif. Une écriture sans lot se comporte comme avant. Pas de second lot automatique : le mois est déjà donné par le lot du grand livre.
- Le lot n'a pas de statut (G-11). Son état est calculé : vide, à comptabiliser, en partie, comptabilisé.
- « Comptabiliser le lot » emploie la fonction existante `post_manual_journal_entries`. Chaque écriture garde ses contrôles : équilibre, comptes, sections, période, seuil d'approbation. Une écriture refusée reste en brouillon avec son motif, les autres passent.
- « Vérifier le lot » fait la même opération, puis l'annule.
- Un brouillon change de lot ou en sort. Une écriture soumise ou comptabilisée n'en change plus, même par une écriture directe en base.
- Seules les écritures manuelles entrent dans ces lots : celles des livres auxiliaires suivent leur pièce.
- Droits : administrateur et comptable, comme la saisie. Un lecteur voit les lots.

**Écran** : Grand livre → Transactions → « Lots de saisie ». Depuis un lot, la saisie reste ouverte après chaque écriture, pour enchaîner. Le lot se choisit aussi dans la saisie ordinaire, et par « Ranger dans un lot… » sur des brouillons cochés.

**Correction des brouillons** : réalisée par V496, voir § 6.7.

### 6.7 Corriger ou supprimer un brouillon manuel (V496, règle acceptée et réalisée le 26/12/2026)

**Constat, sondé sur la base d'essai dans une transaction annulée**

| # | Constat | Effet |
|---|---|---|
| 1 | Aucune fonction ni aucun écran ne modifie un brouillon | Une écriture refusée pour déséquilibre reste bloquée dans son lot |
| 2 | Le numéro de pièce est pris dès l'enregistrement du brouillon | Supprimer un brouillon laisse un trou |
| 3 | Un administrateur peut déjà supprimer un brouillon par l'API Supabase, sans passer par l'écran | Le trou est possible aujourd'hui. La piste d'audit garde la trace de la suppression |
| 4 | La date d'un brouillon se change par la même voie, le lot du grand livre ne suit pas | `OD-2026-000002` daté du 15/01/2027 restait dans `LOT-OD-2026-12` |
| 5 | L'origine d'un brouillon manuel se change aussi (`ar_invoice` accepté) | Une écriture manuelle peut se présenter comme venant d'un livre auxiliaire |

Production, lecture seule le 26/12/2026 : 0 brouillon, 0 série de pièces avec un trou. Aucune reprise de données à prévoir.

**Références**
- Règle interne R-TR-09 (`03-regles-metier.md`) : la numérotation légale est attribuée à la validation. Les factures clients la suivent (`BROUILLON-…`, puis numéro à l'émission). Les brouillons du grand livre non.
- Sage 300, aide « Editing a Batch » et « Deleting a Batch » : un lot non comptabilisé se modifie et se supprime. L'aide des comptes fournisseurs précise que le numéro d'une écriture supprimée n'est pas réutilisé.
- SAP, aide « Deleting Parked Documents » : le numéro d'une pièce préenregistrée supprimée n'est pas réutilisable. Le trou est donc admis par SAP.
- Odoo (forum et module communautaire, pas la documentation officielle) : un brouillon n'a pas de numéro, il le reçoit à la comptabilisation.
- AUDCIF, article 22 : lu seulement par des sources secondaires. La validation rend l'enregistrement définitif. Le texte officiel est à confirmer par l'expert-comptable.

**Règle acceptée par le propriétaire** (« Accepte B1 à B5 », 26/12/2026)

| # | Décision | Règle |
|---|---|---|
| B1 | Quand donner le numéro de pièce d'une écriture manuelle | À la comptabilisation. Le brouillon porte un numéro provisoire `BR-OD-…`. Supprimer un brouillon ne laisse plus de trou |
| B2 | Que peut-on modifier | Date, libellé, lignes, comptes, montants, sections, lot de saisie. Pas l'origine |
| B3 | Jusqu'à quand | Tant que l'écriture est en brouillon ou rejetée. Une écriture soumise se corrige après rejet. Une écriture comptabilisée se contre-passe |
| B4 | Qui | Administrateur et comptable, comme la saisie. La piste d'audit garde l'auteur de chaque modification |
| B5 | Supprimer | Mêmes personnes, avec confirmation, sans motif. Un brouillon déjà numéroté avant cette règle se modifie mais ne se supprime pas |

**Garde-fous**
- Changer la date recalcule le lot du grand livre, sur tous les chemins.
- L'origine d'une écriture ne change plus après sa création.
- Deux personnes sur le même brouillon : la seconde est prévenue et ne remplace pas la première.
- Un brouillon né d'un import ou d'un abonnement garde son lien : il se modifie, sa suppression est refusée avec un message clair.
- Les pièces jointes d'un brouillon supprimé restent archivées, selon la règle des pièces jointes.
- Les écritures des livres auxiliaires ne changent pas : même numéro, même moment.

**Réalisé (V496)**
- **Numéro.** Le brouillon manuel porte `BR-OD-XXXXXXXX`. Le numéro définitif et son année viennent de la date au moment de la comptabilisation. Un refus ou « Vérifier » ne consomme aucun numéro.
- **Correction.** `update_journal_entry` remplace l'en-tête et les lignes en une transaction, avec les droits de l'appelant : comptes réservés, sections, société et approbation se contrôlent comme à la saisie. Un refus à la comptabilisation annule aussi la correction, et l'écran garde la saisie.
- **Deux personnes.** `journal_entries.revision` compte les modifications. Une correction faite sur une version dépassée est refusée (`QG071`).
- **Suppression.** `delete_journal_entry`. Un brouillon déjà numéroté, soumis, ou lié à un import ou un abonnement est refusé avec son motif.
- **Écritures directes** (API Supabase) : mêmes règles. Un utilisateur n'insère que des brouillons d'origine manuelle. Les modules passent par les fonctions de la base, sans changement.
- **Piste d'audit.** Pour une écriture manuelle, elle nomme la personne qui agit, et garde les lignes du brouillon modifié ou supprimé.
- **Pièces jointes** : celles d'un brouillon supprimé restent archivées, la règle des pièces jointes ne change pas.
- **API** : `PUT` et `DELETE /api/v1/gl/journal-entries/{id}` ; `GET` rend aussi les comptes, sections et révision.
- **Écran** : « Modifier » et « Supprimer » dans le détail d'un brouillon, depuis les écritures, les transactions et le lot de saisie.

**Limites**
- La référence interne se choisit à la création et ne se modifie pas ensuite.
- Une ligne modifiée directement par l'API Supabase, sans passer par l'écran, n'ajoute pas de trace à la piste d'audit et ne change pas la révision. C'était déjà le cas.
