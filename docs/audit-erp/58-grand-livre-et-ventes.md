# 58. Grand livre + Ventes (22/12/2026)

Quatrième couple auxiliaire de la règle « GL + un module auxiliaire », après Trésorerie, Clients (audit 54),
Fournisseurs (audit 55) et Stocks (audit 57). Le propriétaire avait cité « Ventes ou Stocks » pour la suite ; Stocks est
fusionné (#117).

Périmètre : ce qui est propre aux Ventes (devis, commandes, livraisons, retours clients, facture préparée depuis une
livraison, rapports et contrôle des ventes). La facture client et ses règlements relèvent de l'audit 54, le mouvement
de stock et son écriture de l'audit 57.

Références : SAP (VF04 « liste de facturation » : livraisons à facturer ; VL09 annulation de sortie de marchandises ;
séparation des exercices par la date de sortie de marchandises), Sage 300 (O/E Shipments non facturées, Day End
Processing), Sage X3 (livraisons validées non facturées), SYSCOHADA (rattachement des produits à l'exercice : compte
4181 « Clients, factures à établir »).

## 1. Constats

« Lu » = établi par lecture du SQL ou du code ; « Production » = lu en production le 22/12/2026 dans une transaction
en lecture seule. Un constat « Lu » reste à prouver par un test d'intégration avant correction.

| # | Point | Preuve | État |
|---|---|---|---|
| 1 | Livraison → mouvement → écriture | Un mouvement `delivery` par ligne d'article, au coût moyen, écriture variation / stock ; articles non stockés sans mouvement (V140) ; trois contrôles de période (SALES, INVENTORY, GL, V33). Production : 61 livraisons, aucune à coût nul | Conforme |
| 2 | Écritures de livraison et de retour protégées au grand livre | `journal_entry_document` (V451) les reconnaît par leur mouvement de stock | Conforme (le refus nomme « un mouvement de stock », pas la livraison) |
| 3 | Livraisons livrées, non facturées | Aucune vue, fonction ni écran (les Achats ont « Reçu non facturé », V415). Production : ROXGOLD a une livraison du 14/11/2026 dont la facture est restée en brouillon (2 450 000 HT, 2 891 000 TTC) : coût sorti en novembre, aucun produit au grand livre ; 5 cas dans la société de test | **Corrigé (V452)** : état « Livré non facturé » |
| 4 | Clôture sans contrôle des ventes | `gl_subledger_reconciliation`, `gl_control_findings` et `gl_close_checklist` (V364) n'ont aucune étape Ventes : une période se clôture avec des livraisons non facturées | **Corrigé (V452)** : ligne Ventes de la concordance, niveau réglable |
| 5 | Facture brouillon d'une livraison après clôture de la période | Lu : le brouillon prend la date de la livraison (V126) et aucun écran ne la change ; si la période Clients de la livraison est close, l'émission est refusée (V33) sans issue autre que rouvrir la période | **Corrigé (V452)** : premier jour ouvert, à la préparation comme à l'émission |
| 6 | Avoir d'un retour antérieur à la facture | Lu : retour de 3 sur 10 avant facturation, facture de 7 (nette du retour, V126), puis « Émettre l'avoir » reste proposé ; `credit_customer_return` ne vérifie que « facture non brouillon » (V50) : le client serait crédité de 3 une seconde fois | **Prouvé** (`RetoursClientsIT.retourAvantFacturePasDeSecondCredit` échoue : l'avoir est émis) |
| 7 | Retour client sans dépôt | Lu : le mouvement `customer_return` est inséré sans `warehouse_id` (V50) : le stock global remonte, pas celui du dépôt d'origine. Production : aucun mouvement de retour rattaché à un retour (les 44 retours de test portent sur d'autres cas) : pas de donnée touchée | **Prouvé** (`InventoryIntegrityIT.customerReturnGoesBackToTheDeliveryDepot` échoue : mouvement sans dépôt) |
| 8 | Livraison entièrement retournée encore facturable | Lu : le contrôle porte sur la quantité livrée, pas sur le net des retours (V42) : brouillon vide | **Prouvé** (`RetoursClientsIT.livraisonEntierementRetourneeNonFacturable` échoue : la facturation n'est pas refusée) |
| 9 | Date de la livraison | Lu : `post_delivery` date le mouvement du jour de la validation, sans paramètre : une livraison du 31/12 validée le 2/1 passe le coût en janvier | **Corrigé (V452)** : date de livraison saisie |
| 10 | Pas d'annulation de livraison | Lu : seul le retour client corrige ; il ne rend pas la quantité à la commande (`so_lines.quantity_delivered`) | Noté, hors de ce couple (décision D3) |
| 11 | Rapports des ventes : « CA facturé » | Lu (`use-sales-data.ts`) : toutes les factures, brouillons et annulées compris, en TTC, sans les avoirs. Production : le brouillon ROXGOLD de 2 891 000 y compte comme chiffre d'affaires alors que le grand livre n'a rien | **Corrigé** : factures émises, hors taxes, avoirs déduits |
| 12 | Rapports : marge brute, encaissé, carnet | Lu : marge = TTC − coût, retours non déduits ; « encaissé » ignore les règlements partiels ; carnet = commande entière, pas le reste à livrer | **Corrigé** : coût net des retours, réglé partiels compris, carnet = reste à livrer HT |
| 13 | Contrôle des ventes | Lu : `sales_pipeline_view` compte les brouillons comme facturé et affiche « livré » à 0 ; `sales_sla_view` donne un délai livraison → facture toujours nul | **Corrigé (V453)** |
| 14 | API Java | Chaque lecture et écriture des écrans Ventes a sa branche API | Conforme |
| 15 | Écrans Ventes | Cinq écrans sur six en français seul (3 079 lignes), « XOF » en dur à 29 endroits ; espace `sales` : 28 clés | Traduit (§ 8) |
| 16 | Tests | Aucun test de l'écriture d'un retour, du refus de contre-passation d'une écriture de livraison, de la séparation des exercices, ni parcours sur site d'une livraison | À ajouter |

## 2. Décisions demandées au propriétaire

- **D1. Livraison d'une période close, facture non émise.** Proposition (SAP, Sage) : la facture garde la date de
  livraison tant que la période Clients est ouverte ; sinon elle prend le premier jour ouvert, et la livraison figure
  dans l'état « livré non facturé » de la période close. Aucune écriture de « factures à établir » (4181)
  automatique : l'état sert à la passer à la main en clôture. Variante : écriture 4181 automatique à la clôture,
  contre-passée à l'ouverture.
- **D2. Date de livraison.** Proposition : champ « Date de livraison » à la validation, par défaut aujourd'hui,
  refusé dans une période close ou dans le futur.
- **D3. Annulation d'une livraison.** Proposition : la laisser hors de ce couple (le retour client suffit) et la
  traiter avec le module Ventes.

## 3. Plan (décisions D1 à D3 acceptées le 22/12/2026 : « Écris V452 »)

1. Tests d'abord : test d'intégration qui reproduit les constats 6, 7 et 8 ; ils décident de ce qui est corrigé.
2. Une migration V452 (plage GL V450–V459), jumelle Supabase :
   - lecture `sales_delivered_not_invoiced(_as_of)` : quantités et valeur HT livrées, nettes des retours, sans facture
     émise à la date ;
   - étape Ventes dans la concordance et le cockpit de clôture, en « info » ou « warning » selon un réglage société
     (aucune règle en dur) ;
   - corrections 6, 7, 8 si les tests les confirment ; D1 et D2 selon la décision.
3. Écran : état « Livré non facturé » dans Ventes → Contrôle (et sa route API) ; rapports et contrôle corrigés
   (constats 11 à 13 : factures émises seulement, HT, avoirs déduits).
4. Traduction des cinq écrans Ventes (fr / en), comme pour les Stocks.
5. Parcours sur site 142 : livraison → écriture → état, refus de contre-passation, livré non facturé.
6. Aucun déploiement en production sans accord nommé (V451 attend déjà).

## 4. Preuves (22/12/2026)

Trois tests écrits avant toute correction, chacun affirmant le comportement correct :

- `RetoursClientsIT` : 4 tests, 2 échecs attendus (constats 6 et 8) ; les 2 tests existants passent.
- `InventoryIntegrityIT` : 25 tests, 1 échec attendu (constat 7) ; les 24 tests existants passent.

Les trois défauts sont donc réels. Ces tests restent rouges jusqu'à V452 ; ils ne sont pas poussés avant la correction.

## 5. V452 (22/12/2026, non déployée)

`V452__grand_livre_ventes_retours_et_livre_non_facture.sql` et son jumeau Supabase. Aucune table nouvelle, aucune
clé étrangère nouvelle.

| Sujet | Ce qui change |
|---|---|
| Constat 6 | `customer_returns.deducted_from_invoice` : posé quand la facture de la livraison est préparée après le retour (et repris pour l'historique) ; `credit_customer_return` refuse alors l'avoir (QG013) ; l'onglet Retours affiche « déduit de la facture » au lieu du bouton |
| Constat 7 | le mouvement `customer_return` reprend le dépôt et l'emplacement de la sortie d'origine |
| Constat 8 | `invoice_from_delivery` et la facturation automatique comptent le livré net des retours ; refus QG013 |
| Constats 3 et 4 | `sales_delivered_not_invoiced(date)` (appelant seulement, RLS) ; `gl_subledger_reconciliation` ajoute la ligne `SALES` à la fonction V451, gardée sous le nom `gl_subledger_reconciliation_ledgers` ; le cockpit de clôture (V364) ne compte que les lignes « warning » |
| Réglage | `sales_settings.uninvoiced_delivery_control` : `info` (défaut), `warning` (écart à justifier avant la clôture), `off` ; droit `sales.settings` ; contrôle désactivable aussi par `RECON_SALES` |
| D1 | la facture d'une livraison dont la période Clients est close prend le premier jour ouvert (`ar_first_open_date` : premier jour du premier mois ouvert suivant, au plus tard aujourd'hui) : à la préparation (`draft_invoice_from_delivery`) et à l'émission d'un brouillon plus ancien (`trg_aa_delivery_invoice_date`, échéance au même délai). Aucune écriture 4181 automatique |
| D2 | `post_delivery(commande, lignes, date)` : date par défaut aujourd'hui, refusée dans le futur ; une période close aux Ventes est refusée par les contrôles V33 existants (prouvé). Aucun refus « avant la commande » : une commande saisie après coup doit rester livrable à sa vraie date |

Écrans : Ventes → Contrôle, onglet « Livré non facturé » (date de situation, total, export) ; Paramètres des ventes,
« Livraisons non facturées à la clôture » ; « Date de livraison » dans la validation d'une livraison. API :
`GET /api/v1/sales/delivered-not-invoiced?asOf=`.

Tests : `RetoursClientsIT` (8 tests : les trois preuves, l'état et son réglage, la date de livraison, la facture
préparée et le brouillon émis d'une période close), `InventoryIntegrityIT` (25, dont la lecture par l'API),
`EmplacementsReceptionLivraisonIT` (retour d'une sortie d'un dépôt à emplacements, emplacement choisi ou automatique).
Relus sans régression : `SchemaMigrationIT`, `CompanySetupIT`, `IsolationSocietesIT`, clôture mensuelle, contrôles du
grand livre, ventes, clients (27 classes).

À l'écran Contrôle du grand livre, la ligne Ventes en « info » se lit « À rattacher » (et non « Non comparable ») ;
en « warning » elle compte parmi les livres non concordants et avertit le cockpit de clôture sans le bloquer (V364).

## 6. Rapports et contrôle des ventes (22/12/2026)

- Règles dans `src/lib/sales-reporting.ts` (testées) : `revenueEntries` (factures émises + HT, avoirs − HT),
  `remainingToDeliver` (reste à livrer net de remise) ; `computeRealGrossMargin` déduit le coût des retours clients.
- Rapports : « CA facturé HT », « Réglé » (montant imputé, règlements partiels et avoirs imputés compris), carnet de
  commandes en reste à livrer. L'API `/api/v1/sales/reporting` renvoie en plus les avoirs et les lignes du carnet.
- `V453__ventes_controle_pipeline_et_delais.sql` (jumeau Supabase, non déployée) : pipeline « livré » valorisé hors
  taxes net des retours, « facturé » = factures émises hors taxes ; délai livraison → facture mesuré jusqu'à
  l'émission, vide tant que la livraison n'est pas facturée. Test `RetoursClientsIT.controleDesVentes`.

## 7. Parcours sur site 142 (22/12/2026)

`tests/e2e/sur-site/142-grand-livre-ventes.spec.ts`, par l'API Java et la base locale, sur une pile isolée à V453 :
livraison datée de la veille, présence dans « livré non facturé » avec sa valeur hors taxes, ligne Ventes de la
concordance aux trois niveaux du réglage, sortie de l'état à l'émission, pipeline, puis l'écran Ventes → Contrôle
sans appel à Supabase. Rejouable sur les mêmes données. Résultat : 00, 10, 142 puis 139, 141, 142 : 11 réussis.

Le parcours a révélé un défaut dormant du parcours 139 : il lisait `customer_id` / `amount_paid` dans la liste typée
des factures, qui est en camelCase ; sa vérification d'encours ne comparait rien tant qu'aucune facture ne restait
ouverte. Corrigé (le produit était juste : l'encours ne compte que des factures émises).

## 8. Écrans Ventes en français et en anglais (constat 15, 22/12/2026)

Les cinq écrans (`SalesControl`, `SalesMasterData`, `SalesReporting`, `SalesSettings`, `SalesTransactions`) passent par
l'espace `sales` : sections `control` (51 clés), `master` (38), `reporting` (55), `settings` (57), `transactions` (233),
en plus de `dashboard` et `uninvoiced`. Ils entrent dans le périmètre contrôlé (`scripts/i18n/perimetre-pilote.js`) et
les six routes `/sales…` sont déclarées traduites (`src/i18n/ready-routes.ts`) : plus de bandeau « écran non disponible
en anglais » sur Ventes. L'exemple d'écran non traduit des tests de langue devient `/receivables/transactions`.

- « XOF » en dur remplacé partout par la devise de la société ; nombres et dates par `locale-format`.
- Le français affiché est inchangé, sauf les libellés restés en anglais ou en jargon : « SLA Cycle » → « Délais du
  cycle », « Quote → SO → DN → Facture » → « Devis → Commande → Livraison → Facture », « SO # » → « N° commande »,
  « DN # » → « N° livraison », « Valid Until » → « Valide jusqu'au », « GL Mapping » → « Comptabilisation », étapes
  de l'entonnoir (« Quotes Created »… → « Devis créés »…), « Inventory » → « Stocks ».
- Laissé tel quel parce qu'un parcours le cherche : « Search quotes… » et « Exporter l'onglet quotations en CSV ».
- Éléments partagés traduits avec eux : dialogue de livraison (`sales:delivery`), messages de rôle
  (`sales:roles`, `src/lib/sales-roles.ts`), guide « Prochaine étape » et barre de filtres / pagination des tableaux
  (`common:processGuide`, `common:table`, utiles à tous les modules).
- Pièces affichées et imprimées (décision du propriétaire, 23/12/2026 : les traduire) : devis, commande, bon de
  livraison et facture (`salesDocPrintModel`, `invoicePrintModel`, `print-mentions.ts`) et le moteur commun
  (`document-pdf.ts`, `document-pdf-render.ts`) lisent `documents:print`. La pièce suit la langue de l'interface de
  celui qui l'imprime ; nombres et dates suivent ses préférences de format. Le montant arrêté en lettres existe en
  anglais (`amountClosedInWords` : « two million CFA francs »). Les pièces des autres modules gardent leurs libellés
  propres en français, mais leur cadre commun (identité, « Édité le », filigrane, signatures) est traduit.
  Non concerné : les PDF archivés des factures émises (V141), produits par les modèles de la base.
- Comportement conservé : secondes dans la piste d'audit (`formatDateTime(…, seconds)`), trois décimales au plus.
- Défaut d'affichage corrigé au passage : sur Rapports à largeur téléphone, l'infobulle du graphique débordait
  avec un nom de client long ; elle est bornée au cadre du graphique.

Contrôles : `tsc`, ESLint 0 erreur, `i18n:check` (178 fichiers pilotes, 9 098 clés), budget reconstruit 267,9 Ko,
suite simulée complète 619 réussis / 0 échec avant la traduction des pièces puis 51 / 51 sur les parcours d'impression
après, parcours sur site (pile isolée à V453) 00, 10 client, 25, 60, 108, 142 : 9 réussis (avant les pièces). Le test
fournisseur de 10 n'a pas tourné : il exige le second membre, absent de cette pile. Vitest : 1 723 réussis avant les
pièces ; après, 959 réussis sur les bibliothèques et documents, mais la suite complète n'a pas donné de résultat
propre en local (machine saturée, délais dépassés dans des fichiers différents à chaque lancement) : la CI fait foi.

D3 (annulation d'une livraison) reste hors du couple.
