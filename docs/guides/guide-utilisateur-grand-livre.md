# Guide utilisateur — Grand livre

Ce guide suit le travail réel du comptable, dans l'ordre :
1. paramétrer la société ;
2. reprendre les soldes d'ouverture ;
3. saisir et contrôler les écritures ;
4. lettrer ;
5. clôturer le mois ;
6. déclarer la TVA ;
7. produire les états ;
8. clôturer l'exercice.

Chaque étape dit **où cliquer**, **qui peut le faire** et **ce que le système vérifie**.

Référence technique (équipe informatique) : [48-grand-livre-scope-freeze-audit.md](../audit-erp/48-grand-livre-scope-freeze-audit.md), sections 9 à 20.

> **À retenir.**
> - Le grand livre ne se corrige jamais en effaçant : une écriture comptabilisée se **contre-passe**.
> - Tous les contrôles sont faits par la base de données, à l'écran comme par l'API sur site.
> - Les règles sont des paramètres de la société, avec leur droit, et chacune se désactive. Aucune n'est codée en dur.
> - Aucun taux de TVA n'est préenregistré.

La langue de l'écran se choisit dans **Paramètres → Langues** (français ou anglais). Tous les écrans du grand livre sont traduits.

*Version du 20 décembre 2026 : lots GL-1 à GL-9 (V360 à V369, PR #69, #71 et #73), non fusionnés et non déployés sur le nuage à cette date.*

---

## 1. Les écrans du module

Menu **Comptabilité et finance → Grand livre** :

| Entrée du menu | Adresse | Onglets |
|---|---|---|
| Tableau de bord | `/journal` | Écritures récentes, pièce et journal, saisie d'une écriture. |
| Transactions | `/journal/transactions` | Livres auxiliaires · Écritures manuelles · Contre-passations · Lettrage · Abonnements et extournes |
| Données de base | `/journal/master-data` | Plan comptable, contrôle de qualité du plan, export et import du plan. |
| Plans et référentiels | `/journal/charts` | Référentiels · Règles de qualité · Import · Correspondances · Migration |
| Rapports | `/journal/reporting` | Balance générale · Grand livre · Compte de résultat · Bilan · États SYSCOHADA (rubriques) · Notes annexes · Déclaration de TVA |
| Contrôle | `/journal/control` | Anomalies · Concordance des livres · Intégrité · Piste d'audit · Clôture mensuelle · Périodes · Simulateur d'écriture |
| Paramètres | `/journal/settings` | Comptabilisation · Contrôles · Journaux et numérotation · Calendrier fiscal · Reprise des soldes · Devise · Impression |

Chaque onglet a sa propre adresse (`?tab=…`), qu'on peut mettre en favori.

Chaque liste et chaque état s'exporte en **CSV, Excel ou PDF**. Les écrans s'utilisent sur téléphone comme sur grand écran.

---

## 2. Qui fait quoi : droits

Les droits se donnent dans **Paramètres → Rôles et autorisations**. Colonne « Par défaut » : rôles système qui ont le droit dès la création de la société. Un rôle sur mesure reçoit seulement les droits qu'on lui coche.

| Droit | Ce qu'il permet | Par défaut |
|---|---|---|
| `accounting.chart` | Créer et modifier les comptes. | admin, comptable |
| `accounting.chart_admin` | Attributs des comptes, journaux de la société, orientation des origines vers les journaux. | admin |
| `accounting.import` / `accounting.import_validate` | Préparer / valider un import (plan comptable, reprise des soldes). | admin, comptable / **admin seul** |
| `accounting.approve_entry` | Approuver les écritures manuelles (si l'approbation est activée). | admin, comptable |
| `accounting.lettering` | Lettrer et délettrer. | admin, comptable |
| `accounting.recurring` | Créer les abonnements et extournes et les générer. | admin, comptable |
| `accounting.transfer` | Paramétrer le passage au grand livre des modules. | admin, comptable |
| `accounting.controls` | Paramètres de contrôle, examen des anomalies, concordance des reprises. | admin, comptable, auditeur conformité |
| `accounting.vat` | Préparer, geler et annuler les déclarations de TVA. | admin, comptable |
| `accounting.annex` | Rédiger les notes annexes. | admin, comptable |
| `accounting.export` | Exporter le plan comptable. | admin, comptable, auditeur conformité |
| `periods.close` / `periods.reopen` | Clôturer une période ou un exercice / rouvrir une période. | **admin seul** |
| `periods.reopen_year` | Rouvrir un exercice clôturé (exceptionnel). | **admin seul** |
| `ar.opening_import` | Reprendre les créances clients ouvertes. | admin, comptable |

**Séparation des tâches**, appliquée par la base, administrateur compris :
- l'auteur d'une écriture manuelle ne l'approuve pas ;
- la personne qui prépare une reprise des soldes ne la valide pas (paramètre « seconde personne », actif par défaut). Comme seul l'administrateur valide par défaut, un comptable prépare et l'administrateur valide ;
- un délettrage et une réouverture de période demandent un motif, conservé avec son auteur.

---

## 3. Paramétrer la société (une fois)

Suivez cet ordre.

**Où en êtes-vous ?** *Paramètres → Mise en route* lit ce qui est déjà en place et le montre point par point :
référentiel appliqué, comptes de comptabilisation (le module de chaque rôle sans compte est nommé), exercice ouvert à
la date du jour, journaux actifs. Chaque point passe au vert dès que l'écran concerné est complété ; il n'y a rien à
cocher à la main. Le passage au grand livre et la reprise des soldes restent des choix : ils sont signalés « À vérifier ».
Chaque ligne a un lien « Ouvrir » vers son écran.

0. **Créer la société et activer les modules** — l'assistant de création (nom, raison sociale, adresse, langue, formats,
   fuseau horaire) se termine par « Terminer la configuration ». Une société neuve n'a aucun module actif : l'administrateur
   active *Grand livre* dans *Administration → Gestion des modules* (`/admin/modules`). Activez aussi *Trésorerie* et *Gestion des
   stocks*, même si vous ne les utilisez pas : la clôture d'une période les exige aujourd'hui (voir § 7). Activez aussi
   *Centre de rapports* : les états SYSCOHADA (bilan, compte de résultat, tableau des flux) et les notes annexes en
   dépendent.
   Le comptable rejoint la société par un code d'invitation (*Paramètres → Rôles et autorisations → Invitations*).
1. **Référentiel et plan comptable** — *Plans et référentiels → Référentiels*.
   - Le plan de départ s'applique dans *Paramètres → Comptabilisation*, cadre « Référentiel comptable » : choisissez SYSCOHADA révisé, puis appliquez. L'opération est réservée à l'administrateur. Elle ne remplace jamais un compte déjà paramétré.
   - *Longueur des numéros* (même écran, 3 à 13 caractères ou libre ; 8 proposés à une société neuve) : tapez `2442`, QERP enregistre `24420000`.
   - Plan déjà en service : « Compléter les numéros d'un plan existant » simule, liste les anomalies, puis une seconde personne applique. Aucune écriture n'est créée. Voir le [tutoriel](tutoriel-numerotation-des-comptes.md).
   - *Données de base*, fiche d'un compte : « Créer un sous-compte » propose le prochain numéro libre (`24420001`).
   - Une règle analytique vise un début de numéro : écrivez `605`, pas `60500000`.
   - Votre propre plan s'importe dans l'onglet *Import* : Excel ou CSV, colonnes reconnues automatiquement. Une seconde personne valide.
   - *Données de base* signale les comptes hors plan, mal classés ou en double.
2. **Calendrier fiscal** — *Paramètres → Calendrier fiscal*.
   - Créez l'exercice et ouvrez-le. Les mois sont générés.
   - Le premier exercice dure de 1 à 18 mois ; les suivants durent 12 mois, sans trou.
3. **Comptes de comptabilisation** — *Paramètres → Comptabilisation*.
   - Chaque rôle (clients 411, fournisseurs 401, ventes, achats, TVA, banque…) pointe vers un compte de la société.
   - Un rôle sans compte actif **refuse** l'opération du module concerné, en nommant le compte manquant. Rien n'est passé en silence.
4. **Journaux** — *Paramètres → Journaux et numérotation*.
   - Les journaux de référence sont VT, AC, BQ, PA et OD.
   - Vous pouvez créer vos journaux (ex. BQ2 pour une seconde banque) et orienter une origine vers eux, par exemple les encaissements vers BQ2.
   - Chaque journal a sa numérotation `CODE-AAAA-NNNNNN`, sans trou.
   - Un journal utilisé se désactive mais ne se supprime pas.
5. **Contrôles** — *Paramètres → Contrôles*.
   - Approbation des écritures manuelles : désactivée par défaut, avec un seuil facultatif.
   - Seuils d'anomalies.
   - Caractère bloquant du cockpit de clôture : actif par défaut.

---

## 4. Reprendre les soldes d'ouverture

*Paramètres → Reprise des soldes.* Droits : `accounting.import` pour préparer, `accounting.import_validate` pour valider.

1. Téléchargez le **Modèle (comptes de bilan)** : il est prérempli avec vos comptes de bilan.
2. Remplissez Compte, Intitulé, Débit et Crédit, ou un solde signé.
3. Choisissez la **date des soldes** : la **veille** du premier exercice ouvert dans QUOREICH, par exemple 31/12/2025 pour un exercice ouvert au 01/01/2026.
4. Importez le fichier puis cliquez **Préparer la reprise**. Chaque ligne est contrôlée (compte inconnu, inactif, compte de gestion, montant illisible). La balance doit être équilibrée.
5. Une **autre personne** clique **Valider**.
   - Le système passe **une** écriture `AN-AAAAMMJJ` dans le journal OD.
   - Elle ne compte dans aucun flux de période, seulement dans les soldes.

**Reprise erronée.** Sur la reprise validée, cliquez **Contre-passer** et donnez un motif (droit `accounting.import_validate`).
- La contre-passation est datée du même jour que la reprise : aucun exercice n'est touché.
- La reprise passe « annulée ».
- Préparez puis validez une nouvelle reprise.

**Concordance avec les dettes fournisseurs reprises (V369).** La carte sous la reprise compare, compte fournisseurs par compte :
- le 401 repris au grand livre ;
- le total des factures fournisseurs reprises dans *Comptes fournisseurs → Reprise des dettes*, à la même date ou au lendemain.

Le réglage « Contrôle à la validation » (droit `accounting.controls`) a trois valeurs :

| Valeur | Effet |
|---|---|
| **Avertir** (défaut) | La validation passe et affiche l'écart. |
| **Bloquer la validation** | « Valider » reste grisé tant qu'un écart existe. |
| **Désactivé** | Aucun contrôle. |

Les lots de dettes datés autrement sont listés : corrigez l'une des deux reprises.

L'écran de reprise propose lui-même la date de la reprise des soldes. Il refuse une autre date que celle-ci ou son lendemain (paramètre de la société, actif par défaut).

**Créances clients (V543).** *Comptes clients → Transactions → Reprise des créances* (droit `ar.opening_import`).
- Le fichier porte une ligne par facture non soldée : client, numéro, dates, reste dû.
- Une ligne en erreur refuse tout le fichier ; les lignes fautives sont listées.
- Les factures gardent leur numéro d'origine. Aucune écriture n'est passée : le 411 vient de la reprise des soldes.
- La même carte de concordance compare le 411 aux factures reprises.
- Le lot s'annule tant qu'aucune facture n'est réglée.

---

## 5. Saisir et contrôler les écritures

### Écriture manuelle

*Tableau de bord → Nouvelle écriture*, ou *Transactions → Écritures manuelles*.

- Saisissez la date, le libellé et les lignes. Une colonne apparaît par axe analytique actif.
- L'écriture est enregistrée en **une seule opération**. Un double clic ou une coupure réseau ne crée pas de doublon : le système rend l'écriture déjà créée, sans message d'erreur.
- Refus possibles, avec le message de la base :
  - écriture déséquilibrée ;
  - période fermée ;
  - compte inactif, de regroupement ou réservé aux écritures automatiques ;
  - section analytique obligatoire manquante.
- **Si l'approbation est activée**, l'écriture passe « à approuver ». Une autre personne ayant `accounting.approve_entry` l'approuve, ce qui la comptabilise, ou la rejette avec un motif. Une écriture rejetée redevient un brouillon modifiable.
- **Pour décider plusieurs écritures**, ouvrez Grand livre → Transactions → « À approuver ». Cochez les écritures, puis choisissez « Approuver et comptabiliser » ou « Rejeter » avec un motif. Vos propres écritures n'ont pas de case à cocher.

**Corriger ou supprimer un brouillon** (administrateur ou comptable) : ouvrez le brouillon, puis « Modifier » ou « Supprimer ».

- Un brouillon porte un numéro provisoire `BR-OD-…`. Le numéro de pièce définitif est donné à la comptabilisation, donc une suppression ne laisse pas de trou.
- Une écriture soumise à approbation se corrige après un rejet. Une écriture comptabilisée se contre-passe.
- Si une autre personne a modifié le brouillon entre-temps, votre enregistrement est refusé : rouvrez-le.
- Un brouillon qui a déjà un numéro définitif, ou qui vient d'un import ou d'un abonnement, se modifie mais ne se supprime pas.

**Importer des écritures** : Transactions → « Import d'écritures » (droit `accounting.import`). Le fichier accepte deux colonnes facultatives :
- **Journal** : code du journal ; vide = OD. Une pièce ne porte qu'un journal.
- **Section analytique** : code de section, ou `AXE/CODE` si le code existe sur plusieurs axes ; plusieurs sections se séparent par `|`.

**Lots de saisie** : Transactions → « Lots de saisie » regroupe plusieurs écritures manuelles sous une description. Le lot se vérifie et se comptabilise en une fois ; une écriture refusée y reste en brouillon avec son motif.

### Écritures des modules

Ventes, achats, trésorerie, stock, paie et immobilisations passent leurs écritures eux-mêmes.

- *Transactions → Livres auxiliaires* les liste par journal.
- Un module peut être paramétré en **passage à la demande** (*Paramètres → Comptabilisation*, droit `accounting.transfer`). Ses écritures attendent alors en lot jusqu'au passage.

### Corriger

Ouvrez l'écriture et cliquez **Contre-passer**. Depuis *Écritures manuelles*, vous pouvez aussi sélectionner plusieurs écritures, avec un motif.

- La contre-passation est datée du jour.
- L'écriture d'origine garde son numéro et passe « contre-passée ».
- *Contre-passations* liste les écritures ainsi corrigées.

### Abonnements, provisions, FNP, charges constatées d'avance

*Transactions → Abonnements et extournes* (droit `accounting.recurring`).

1. Créez un **modèle** : lignes, fréquence (unique, mensuelle, trimestrielle, annuelle), jour, début, fin, extourne automatique.
2. Choisissez une date et cliquez **Simuler** : la liste des écritures à générer s'affiche, sans rien écrire.
3. Cliquez **Générer** : tout ou rien, sans doublon même si vous relancez.
4. Les extournes se passent au 1er du mois suivant.

### Pièces

Une pièce s'ouvre depuis n'importe quel état (lien vers l'écriture). Elle s'imprime et accepte des pièces jointes.

---

## 6. Lettrer

*Transactions → Lettrage* (droit `accounting.lettering`).

Un compte est lettrable s'il porte l'attribut « Lettrable » ou un rôle à postes ouverts : clients, fournisseurs, avances, FNP, notes de frais, salaires.

1. Choisissez le compte. Les lignes non lettrées s'affichent.
2. Cochez au moins un débit et un crédit, puis cliquez **Lettrer la sélection**.
   - Lettrage **complet** si débit = crédit : code en majuscules (AA, AB…).
   - Lettrage **partiel** sinon : code en minuscules, le reste est affiché.
3. **Propositions** : débits et crédits de même montant, les plus anciens d'abord. « Lettrer toutes les propositions » les traite en une fois.
4. **Délettrer** : choisissez le groupe et donnez un motif obligatoire. L'historique est conservé.

La **situation à date** montre les postes ouverts à n'importe quelle date passée.

Limite : une ligne d'écriture ne porte pas le tiers. Vérifiez le tiers avant de lettrer une proposition.

---

## 7. Clôturer le mois

*Contrôle → Clôture mensuelle.*

> **Prérequis.** « Clôturer la période » ferme les modules dans l'ordre : Ventes, Achats, Stocks, Comptes clients,
> Comptes fournisseurs, Trésorerie, Immobilisations, Paie, puis le grand livre. Les modules *Trésorerie* et *Gestion des
> stocks* doivent être actifs, sinon la base refuse (« activez le module … »).

Pour la période choisie, 7 contrôles sont **calculés**, jamais cochés à la main :
1. modules auxiliaires clôturés ;
2. passages au grand livre faits ;
3. aucun brouillon ni écriture à approuver ;
4. anomalies examinées ;
5. intégrité de la piste d'audit ;
6. concordance des auxiliaires ;
7. balance équilibrée.

- **Bloquant** (anomalie critique, intégrité en échec, balance déséquilibrée) : la clôture est refusée.
- **Avertissement** : cliquez **Justifier les exceptions** (droit `periods.close`, texte obligatoire), puis **Clôturer le grand livre**. Une justification sert à une seule clôture.
- S'ajoutent selon les modules : réceptions non facturées et frais d'import non répartis (ignorer, informer, avertir ou bloquer, dans les paramètres d'Approvisionnement).
- Chaque clôture garde une **photographie** des contrôles, avec la justification, l'auteur et l'heure (*Preuves de clôture*).

Ordre imposé : les modules auxiliaires d'abord, le grand livre en dernier.

Une réouverture demande `periods.reopen` et un motif. Elle se fait depuis le calendrier fiscal.

---

## 8. Déclarer la TVA

*Rapports → Déclaration de TVA* (droit `accounting.vat`).

1. Choisissez la période, par défaut le mois précédent. Le système calcule à partir des documents, par code TVA :
   - TVA collectée (factures et avoirs clients) ;
   - TVA déductible (factures et avoirs fournisseurs, notes de frais) ;
   - crédit reporté ;
   - TVA due ou crédit à reporter.

   **TVA à l'encaissement (V544).** Dans *Paramètres → Codes TVA*, un code peut être « à l'encaissement », avec un compte d'attente. La TVA de la facture attend sur ce compte ; chaque règlement en transfère sa part vers la TVA collectée ou déductible, et la déclaration du mois du règlement la reprend. La carte « TVA à l'encaissement en attente » liste les factures concernées. Le régime d'un code se fige dès sa première utilisation.
2. **Concordance avec le grand livre** : les comptes de TVA sont comparés à la déclaration. Les écritures non expliquées par un document sont listées, par exemple une régularisation manuelle.
3. Cliquez **Geler la déclaration**, ou **Geler et passer la liquidation** si l'écriture de liquidation est active. Si un écart existe, une justification est obligatoire.
   - La déclaration gelée est archivée avec son empreinte SHA-256.
   - Le gel passe l'écriture de **liquidation** : DR 4431 / CR 4452, solde en 4441 (TVA due) ou 4449 (crédit). Un paramètre de la société peut désactiver cette écriture.
4. **Vérifier** recalcule et compare à l'archive. **Annuler** demande un motif ; seule la dernière déclaration s'annule, et sa liquidation est contre-passée.

Limites :
- la TVA d'un acompte n'est pas calculée à sa réception ;
- notes de frais, lignes de trésorerie et factures reprises à l'ouverture : TVA à la facture seulement ;
- pas de télédéclaration ;
- le formulaire officiel et les comptes 4441 / 4449 sont à faire valider par votre expert-comptable.

---

## 9. Produire les états

*Rapports*, chacun en CSV, Excel ou PDF :

| État | Contenu |
|---|---|
| **Balance générale** | Six colonnes : ouverture, mouvements, clôture. |
| **Grand livre** | Par compte, avec le report à nouveau. |
| **Compte de résultat, Bilan** | Au format SYSCOHADA. Une rubrique se déplie en comptes, un compte en écritures, une écriture en pièce. |
| **États SYSCOHADA (rubriques)** | Compte de résultat, bilan et tableau des flux de trésorerie, avec ses contrôles. |
| **Notes annexes** | Tableaux calculés et commentaires rédigés (droit `accounting.annex`). |

*Contrôle* complète les états :
- **Anomalies** à examiner ;
- **Concordance des livres** : clients, fournisseurs et autres auxiliaires comparés au grand livre ;
- **Intégrité** : chaîne SHA-256 de la piste d'audit ;
- **Piste d'audit** ;
- **Simulateur d'écriture**.

---

**Mesure de la saisie** (*Rapports → Mesure de la saisie*) : nombre d'écritures comptabilisées par origine (générées par
un module, abonnements, importées, saisies à la main, contre-passations, reprises de soldes), par journal et par mois,
avec la part saisie à la main. Brouillons, écritures en attente et clôture de l'exercice sont exclus. C'est la mesure de
départ ; aucune cible n'est fixée tant que vous ne l'avez pas décidée.

## 10. Clôturer l'exercice

*Paramètres → Calendrier fiscal.*

1. Toutes les périodes de tous les modules doivent être clôturées. Aucun brouillon ne doit rester dans l'exercice.
2. **Aperçu de clôture** montre les produits, les charges, le résultat, les périodes encore ouvertes, les brouillons et les rôles manquants.
3. **Clôturer l'exercice** : ensuite, seule une réouverture exceptionnelle permet une correction.
   - Une écriture `CLO-<année>` solde les comptes de gestion sur 131 (bénéfice) ou 139 (perte).
   - Pas d'écriture d'à-nouveaux : les soldes de bilan se reportent d'eux-mêmes.
4. **État des à-nouveaux** : l'état s'imprime pour l'exercice suivant.
5. **Rouvrir l'exercice** (droit `periods.reopen_year`, motif obligatoire), pour une erreur découverte après la clôture :
   - seul le dernier exercice clos se rouvre, par une autre personne que celle qui l'a clôturé (paramètre, actif par défaut) ;
   - l'écriture de résultat est contre-passée ; les mois restent clos, chacun se rouvre ensuite avec son motif ;
   - la nouvelle clôture porte le numéro `CLO-<année>-2`.

Les modules Trésorerie et Gestion des stocks doivent être actifs pour clôturer.

---

## 11. Messages d'erreur fréquents

| Code | Signification | Que faire |
|---|---|---|
| QG001 | Compte de comptabilisation manquant ou inactif. | *Paramètres → Comptabilisation*, renseigner le rôle nommé. |
| QG003 | Période fermée pour ce module. | Dater dans une période ouverte, ou faire rouvrir la période (motif). |
| QG043 | Approbation par l'auteur refusée. | Faire approuver par une autre personne. |
| QG044 | Reprise des soldes refusée : date, balance, seconde personne ou concordance bloquante. | Lire le message, corriger le fichier ou la reprise des dettes. |
| QG045 | Lettrage refusé. | Un seul compte, débit et crédit, compte lettrable. |
| QG046 | Clôture mensuelle refusée. | Corriger le contrôle bloquant, ou justifier l'avertissement. |
| QG047 | Modèle d'abonnement invalide. | Équilibrer le modèle, choisir des comptes actifs et saisissables. |
| QG048 | Journal refusé : code pris ou journal encore utilisé par une orientation. | Changer le code, ou retirer l'orientation. |
| QG049 | Déclaration de TVA refusée. | Période terminée, sans chevauchement ; justification si écart. |
