# Commerce international dans le MVP : conception

État : validée par le propriétaire le 8 décembre 2026.

## 1. But

Une société doit pouvoir acheter à des fournisseurs étrangers et vendre à des clients étrangers avec QERP, sans tableur à côté et sans saisir deux fois la même information.

**Réussite :** pour un client étranger déjà paramétré, l'utilisateur saisit le client, les articles et les quantités. La devise, l'Incoterm, le transport, la TVA, la langue, l'échéance et le compte bancaire sont remplis.

**Échec, même si tout fonctionne :**
- un utilisateur qui ne vend que localement voit apparaître des champs internationaux ;
- un même réglage existe à deux endroits ;
- une règle fiscale ou de change est écrite dans le code au lieu d'un paramètre ;
- une valeur change toute seule sur une pièce déjà validée.

## 2. Périmètre

| Dans le MVP | Après le MVP |
|---|---|
| Écran unique Paramètres → International | Crédit documentaire, remise documentaire |
| Profils par pays ou groupe de pays | Télédéclaration en douane, guichet unique |
| Fiche client internationale | Suivi automatique des conteneurs par un prestataire |
| Devis, commandes et factures locales ou export | Exportation temporaire ou en consignation |
| Dossier d'export avec étapes et pièces | Ventes triangulaires |
| Proforma, facture export, liste de colisage (français, anglais) | Autres langues |
| Acomptes et avoirs clients en devise | Couverture de change |
| Suivi de la domiciliation et de l'encaissement | Formulaires officiels remplis au format de la banque |
| Import déjà construit (V186 à V188, V204, V205) | |

Hors sujet par décision : tout flux entre deux sociétés de QERP.

## 3. Approches étudiées

| Approche | Avantage | Inconvénient |
|---|---|---|
| A. Copier l'import côté ventes | Rapide | Pays, Incoterm et transport réglés deux fois |
| **B. Profil international commun (choisie le 8 décembre 2026)** | Un réglage sert aux achats et aux ventes | Les réglages d'import actuels doivent être déplacés |
| C. Module séparé | Plus complet | Plus long, pièces hors du parcours habituel |

## 4. Ce que disent les textes

Ces valeurs sont des **paramètres modifiables**, livrés avec leur source et marqués « à valider ».

| Règle | Source lue |
|---|---|
| Pour le change, « étranger » signifie **hors UEMOA** | Règlement 06/2024/CM/UEMOA, définition 28 |
| Une exportation de biens ou de services **supérieure à 20 000 000 FCFA** doit être domiciliée | Instruction BCEAO 03/07/2025/RFE, art. 3 |
| L'échéance est fixée à **120 jours au plus** après l'expédition ou la prestation | Même instruction, art. 7 |
| L'encaissement a lieu **dans le mois** qui suit l'échéance, domiciliation ou non | Même instruction, art. 7 |
| Avec un acompte, le dossier est ouvert **8 jours au moins** avant l'encaissement prévu | Même instruction, art. 9 |
| La banque demande un engagement de change et le contrat, puis une attestation d'exportation par expédition de biens | Règlement 06/2024, annexe II, art. 19 et 21 |
| Au Burkina Faso, les exportations de biens et de services sont **exonérées de TVA** | Code général des impôts 2023, art. 307-2 |
| Elles ouvrent droit à déduction si l'opération est taxable en régime intérieur | CGI 2023, art. 318 |
| La facture porte la mention « exonéré », les références bancaires et l'adresse du client | CGI 2023, art. 562 |
| Pièces du remboursement : titre de transport et facture visés, déclaration d'exportation visée, preuve de paiement | CGI 2023, art. 330 |

**À vérifier avant le premier client :**
- le seuil de domiciliation des **importations** : le règlement renvoie à un plafond BCEAO que je n'ai pas lu. Le paramètre reste vide et le contrôle inactif tant qu'il n'est pas renseigné ;
- les lois de finances postérieures au CGI 2023 ;
- la facture normalisée (art. 564) : le CGI 2023 prévoit un sticker apposé sur la facture imprimée. La règle actuelle est à confirmer avec l'expert-comptable ;
- les règles de TVA des autres pays de l'UEMOA : seules les sources du Burkina Faso ont été lues.

### Trois questions distinctes

| Question | Critère | Exemple : société au Burkina, client en Côte d'Ivoire |
|---|---|---|
| La vente est-elle « export » dans les écrans ? | Pays de livraison différent du pays de la société | Oui (sauf réglage « traiter l'UEMOA comme locale ») |
| Quelle TVA ? | Code TVA du profil du pays de livraison | Code export du profil |
| La règle de change s'applique-t-elle ? | Pays du client hors UEMOA | Non |

Le réglage « traiter l'UEMOA comme locale » agit sur la première question seulement. Il ne change ni la TVA ni le change.

## 5. D'où vient chaque valeur

```
Saisie de l'utilisateur sur la pièce en brouillon
   sinon pièce d'origine (devis → commande → livraison → facture)
      sinon fiche du client ou du fournisseur
         sinon profil du pays
            sinon profil par défaut de la société
```

Règles :
1. La base applique ces valeurs à la création. Le nuage et le site ont donc le même résultat.
2. Chaque champ prérempli indique son origine : « Profil Ghana », « Fiche client ».
3. Changer le client ou le pays d'un brouillon recalcule les champs non modifiés à la main.
4. Une pièce validée garde ses valeurs. Modifier un profil n'agit que sur les pièces suivantes.
5. Un champ sans valeur reste vide. QERP n'invente ni pays, ni taux, ni cours.
6. Le profil est celui du pays du client ou du fournisseur. Seul le code TVA vient du profil du pays de livraison, car les deux pays peuvent différer.
7. Un compte, un code TVA ou un transitaire désactivé n'est plus proposé. L'écran le signale.

## 6. Écrans

### Paramètres → International (`/settings?tab=international`)

```
International
[ Société ] [ Profils pays ] [ Documents exigés ] [ Change et domiciliation ]

Société
  Pays de la société            [Burkina Faso ▾]
  Ventes à l'export             [x] Activées
  Pays de l'UEMOA               ( ) International   ( ) Local
  Dossier d'export              (•) Automatique à la confirmation  ( ) Manuel

Profils pays
  Profil         Pays          Achats  Ventes  Devise  Incoterm  TVA vente
  UEMOA          7 pays          x       x     XOF     DAP       EXPORT
  Ghana          Ghana           x       x     USD     FCA       EXPORT
  Reste du monde (par défaut)    x       x     EUR     FOB       EXPORT
```

Les valeurs du tableau sont des exemples. Aucun profil n'est créé d'office.

Un profil contient : pays, usage (achats, ventes ou les deux), devise, Incoterm 2020 et lieu, mode de transport, transitaire, délai de paiement, langue des documents, code TVA de vente, compte bancaire à imprimer et documents exigés. Un pays appartient à un seul profil par usage.

Les réglages « pays de la société », « détection automatique » et « UEMOA comme locale » quittent les paramètres d'import. Leurs valeurs sont reprises et l'ancien écran renvoie vers le nouveau.

### Fiche client

Une section « International » s'ajoute : raison sociale, pays, ville, adresse de facturation, adresses de livraison (plusieurs, une par défaut, chacune avec son pays), Incoterm et lieu, transport, transitaire et code TVA. Une valeur vide affiche celle du profil en gris : « USD (profil Ghana) ».

La section est repliée pour un client local. Les clients existants gardent un pays vide et sont traités comme locaux. Un filtre « Pays à compléter » et l'import de fichier permettent de les renseigner en masse.

### Ventes → Transactions

- Filtre **Toutes / Locales / Export** sur les devis, commandes et livraisons, comme pour les achats.
- Formulaire : un bandeau résume les valeurs reprises, et « Modifier » ouvre les champs.

```
Client  [Accra Trading Ltd ▾]
┌ Export · Ghana ─────────────────────────────────────────┐
│ USD · cours 605,20 du 08/12 · FCA Ouagadougou · Route    │
│ Code TVA EXPORT · Documents en anglais        [Modifier] │
└──────────────────────────────────────────────────────────┘
Lignes …
```

- Nouvel onglet **Dossiers d'export**, visible si les ventes à l'export sont activées. Aucun menu ne s'ajoute.

### Dossier d'export

```
EXP-2026-0007 · Accra Trading Ltd · Ghana            Ouvert
Commande ✓ → Domiciliation ! → Douane → Expédition → Livraison → Encaissement

À faire maintenant
  ! Domicilier : 24 200 000 FCFA, seuil 20 000 000       [Renseigner]
Documents   Facture ✓   Colisage ✓   Déclaration visée ✗   Transport ✗
Échéances   Encaissement au plus tard le 12/04/2027
```

- Il est créé à la confirmation d'une commande export, ou à la main selon le réglage.
- Il regroupe une ou plusieurs commandes **du même client, dans la même devise**. Une commande appartient à un seul dossier.
- Une facture export sans commande se rattache à un dossier existant ou en ouvre un.
- Les étapes sont déduites des pièces : livraison validée, déclaration saisie, règlements reçus. L'utilisateur ne coche rien.
- Une commande de services suit les mêmes étapes sans colisage, douane ni transport. La date de prestation remplace la date d'expédition.
- Il réutilise le suivi d'expédition et les pièces jointes existants.
- La clôture demande les documents exigés et l'encaissement complet. Une personne habilitée peut passer outre avec un motif, conservé dans l'historique.
- L'annulation est refusée dès qu'une livraison existe.

### Colisage

À la livraison, QERP propose un colis avec toutes les lignes et un poids net calculé depuis les fiches articles. L'utilisateur corrige le nombre de colis, le type, le poids brut et les dimensions. Un article sans poids est signalé et n'est pas compté pour zéro.

Les articles reçoivent un **code SH** et un **pays d'origine**, sur l'article ou sur sa catégorie, comme la catégorie TEC.

### Petits écrans

Contrôle à 320, 390, 768 et 1440 px. Sous 768 px, les listes deviennent des cartes, les étapes passent à la verticale et l'action principale reste visible. La page n'a pas de défilement horizontal et les zones tactiles font 44 px au moins.

## 7. Documents

| Document | Source | Contenu propre à l'export |
|---|---|---|
| Facture proforma | Devis | Validité, Incoterm et lieu, origine, code SH, banque. Mention « Proforma », sans valeur comptable |
| Facture export | Facture client | Idem, plus mention fiscale du code TVA, contre-valeur en FCFA et cours |
| Liste de colisage | Livraison | Colis, poids net et brut, dimensions, **sans prix** |
| Fiche de domiciliation | Dossier | Données demandées par les annexes IX-1 à IX-3, à reporter sur le formulaire de la banque |

Les trois premiers suivent la langue du client. Ils réutilisent le moteur d'impression actuel. La facture émise reste archivée comme aujourd'hui.

Les comptes bancaires reçoivent un IBAN ou RIB et un code SWIFT. Le document imprime le compte du profil, sinon le compte par défaut dans la devise, sinon les coordonnées actuelles de la société.

## 8. TVA

Un code TVA reçoit une nature (taxable, export exonéré, autre exonération, hors champ), une mention en français et en anglais, et l'option « justificatif exigé ».

- QERP ne crée aucun code. L'administrateur crée son code export, avec une mention proposée à valider.
- Le code du profil est proposé sur chaque ligne et reste modifiable par une personne habilitée.
- Un contrôle à l'émission compare la nature du code et le pays de livraison, même si l'UEMOA est traitée comme locale dans les écrans : désactivé, avertissement (par défaut) ou blocage.
- Un état liste les factures export sans justificatif après un délai réglable.

Un changement de loi se traduit par un nouveau code. Les factures émises ne changent pas.

## 9. Devises

| Opération | Règle |
|---|---|
| Acompte en devise | Comptabilisé au cours du jour de l'encaissement, montant en devise conservé |
| Imputation de l'acompte | La facture est réduite à son propre cours, l'acompte au sien. La différence va en gain ou perte de change |
| Remboursement d'un acompte | Même règle avec le cours du jour du remboursement |
| Avoir | Au cours de la facture d'origine : aucun écart de change |
| Crédit d'avoir imputé sur une autre facture | Même devise obligatoire ; l'écart de cours est comptabilisé |
| Réévaluation de fin de période | Les acomptes reçus en sont exclus par défaut. Choix à valider par l'expert-comptable |

Les montants en FCFA restent la référence de la comptabilité, de la balance âgée et des budgets. Un acompte s'impute seulement sur une facture de la même devise.

## 10. Change et domiciliation

Pour un client hors UEMOA :
1. le montant comparé au seuil est celui du **dossier entier** en FCFA, pas de chaque facture ;
2. au-dessus du seuil, le dossier demande la banque, le numéro et la date de domiciliation ;
3. une échéance à plus de 120 jours de l'expédition est signalée ;
4. la date limite d'encaissement est calculée et une alerte part avant l'échéance (délai réglable) ;
5. un acompte reçu sans domiciliation ouverte est signalé.

Chaque contrôle est désactivé, en avertissement (par défaut) ou bloquant. Les valeurs sont datées : le contrôle utilise la règle en vigueur à la date de la commande. Le seuil est comparé au montant fixé au cours de la commande.

QERP aide au suivi. La banque reste seule à apurer le dossier.

## 11. Système

**Données nouvelles**

| Objet | Rôle |
|---|---|
| `countries` | Référence ISO : nom français et anglais, appartenance à l'UEMOA |
| `trade_settings` | Réglages par société |
| `trade_profiles`, `trade_profile_countries` | Profils et pays |
| `customer_addresses` | Adresses de livraison |
| `exchange_control_rules` | Seuils et délais datés, avec source ; la valeur de la société l'emporte |
| `export_files`, `export_file_orders` | Dossiers d'export |
| `delivery_packages` | Colis d'une livraison |

Colonnes ajoutées : clients, devis, commandes, livraisons, factures, acomptes, avoirs, codes TVA, comptes bancaires, articles et catégories.

**Principes**
- Une seule fonction de la base calcule les valeurs par défaut. Les écrans, l'API Java et les imports l'utilisent.
- Chaque table est isolée par société. Chaque identifiant reçu est vérifié dans la société de l'appelant.
- Les dossiers, acomptes et avoirs ne s'écrivent que par des fonctions contrôlées.
- La création du dossier fait partie de la confirmation : les deux réussissent ou aucune. Confirmer deux fois ne crée pas deux dossiers.
- Chaque migration existe à l'identique pour Supabase et pour le site. Chaque route existe dans l'API Java.
- Première migration libre au 8 décembre 2026 : V206. Le numéro est revérifié au moment d'écrire.

**Droits**

| Droit | Permet | Par défaut |
|---|---|---|
| `trade.settings` | Modifier les paramètres internationaux | Administrateur |
| `trade.files` | Gérer les dossiers d'export et le colisage | Administrateur, responsables et agents des ventes |
| `trade.override` | Passer outre un contrôle avec motif | Administrateur |

**Reprise :** toutes les pièces existantes deviennent « locales », sauf celles dont le client a un pays étranger. Les données d'import et leurs numéros sont conservés. Une société qui n'active pas l'export ne voit aucun changement dans ses ventes.

## 12. Livraison en cinq lots

Chaque lot a sa branche, ses tests et sa demande de fusion. Il est utilisable seul.

| Lot | Contenu | Dépend de |
|---|---|---|
| 1. Socle | Pays, réglages, profils, fiche client, valeurs par défaut, réglages d'import déplacés | PR 23 et 26 |
| 2. Pièces et documents | Local / Export, TVA, code SH et origine, proforma, facture export | Lot 1 |
| 3. Devises | Acomptes et avoirs en devise | Lot 1 |
| 4. Dossier d'export | Dossier, colisage, suivi, documents exigés | Lot 2 |
| 5. Change | Domiciliation, délais, alertes, fiche de domiciliation | Lots 3 et 4 |

## 13. Critères de réception

1. Un devis pour un client au Ghana se crée en saisissant le client, les articles et les quantités seulement.
2. Parcours complet : devis, proforma, commande, dossier, acompte en USD, livraison et colisage, facture, solde en USD, clôture. Les écritures sont équilibrées et le compte client est soldé.
3. Un client en Côte d'Ivoire donne une vente export, sans contrôle de change.
4. Un dossier de 20 000 000 FCFA ne demande pas de domiciliation ; un dossier de 20 000 001 FCFA la demande.
5. Deux commandes de 12 000 000 FCFA dans un même dossier demandent la domiciliation.
6. Modifier un profil ne change aucune pièce validée.
7. Un membre sans droit ne peut ni modifier un profil, ni passer outre un contrôle, par l'écran comme par l'API.
8. Une société ne peut citer ni le profil, ni l'adresse, ni le dossier d'une autre.
9. Une vente locale garde le même nombre de champs qu'aujourd'hui.
10. Les parcours d'achat import existants restent verts.
11. Tout passe sur le nuage et sur site, aux quatre largeurs. Les PDF sont relus en français et en anglais.

## 14. Choix que j'ai faits

À corriger si besoin :
- le **pays de livraison** décide de la nature de la vente ; le **pays du client** décide de la règle de change ;
- un client sans pays est traité comme local ;
- les contrôles avertissent par défaut, sans bloquer ;
- le dossier d'export se crée à la confirmation de la commande, comme l'import à l'approbation ;
- l'avoir reprend le cours de la facture ;
- aucun profil et aucun code TVA n'est créé d'office.

Laissé au développement : noms exacts des fonctions, composants partagés avec l'import et découpage des fichiers.

## Sources

- [Instruction BCEAO 03/07/2025/RFE](https://www.bceao.int/fr/reglementations/instruction-ndeg-03-07-2025-rfe-relative-la-constitution-des-dossiers-de)
- [Règlement 06/2024/CM/UEMOA](https://www.labase-lextenso.fr/sites/lextenso/files/lextenso_upload/l_regl._ndeg_062024cmuemoa.pdf)
- [Code général des impôts du Burkina Faso 2023](https://dgi.bf/wp-content/uploads/2023/10/CODE-GENERAL-DES-IMPOTS-2023-A-JOUR-AVEC-LA-LOI-DE-FINANCE-2023.pdf)
- [Procédure de gestion des exportations, Trésor de Côte d'Ivoire](https://decfinex.tresor.ci/wp-content/uploads/2025/11/Procedure-de-gestion-des-exportations-.pdf)
- [Odoo, positions fiscales](https://www.odoo.com/documentation/19.0/applications/finance/accounting/taxes/fiscal_positions.html) : même principe de TVA choisie par pays
