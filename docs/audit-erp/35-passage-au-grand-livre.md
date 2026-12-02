# 35 — Passage des journaux auxiliaires au grand livre : règle commune à tous les modules (28 nov. 2026)

Décision du propriétaire (28 nov. 2026) : le passage au grand livre devient **paramétrable par module et par
société**, sur le modèle de Sage 300, et chaque module s'y conforme lors de son achèvement
(`34-achats-fournisseurs-achevement.md` pour la méthode).

**État au 29 novembre :** la reprise de V162 a complété
le moteur par **V165**, son API et un panneau partagé dans Grand livre, Achats et Fournisseurs → Paramètres →
Comptabilisation. **V165, l'API et le frontend sont déployés localement** sur 8093/8081 après autorisation
« deploy ». Aucun déploiement Supabase dans cette reprise. Voir les preuves et limites en section 7.

## 1. État initial avant V162 (historique du 28 novembre)

- Chaque pièce validée passe **immédiatement** son écriture (déclencheurs ou fonctions SECURITY DEFINER).
- `trg_assign_journal_batch` (V38) range chaque écriture dans **un lot par société × journal × mois**
  (`LOT-AC-2026-11`) et lui donne un numéro de pièce sans trou par journal et par année (`AC-2026-000001`).
- Le journal vient de l'origine (`journal_for_source`, version V154) : VT, AC, BQ, PA, sinon OD.
- Aucun réglage : ni création de lot à la demande, ni regroupement. Seul réglage voisin : inventaire
  permanent / intermittent (`inventory_settings.auto_je_on_movement`, V51).

## 2. Référence Sage 300 (options du module, onglet Intégration)

| Réglage Sage 300 | Choix |
|---|---|
| Créer les transactions GL | pendant la validation ; à la demande (icône « Créer lot GL ») |
| Lot GL | ajouter au lot existant ; créer un nouveau lot ; créer et valider un nouveau lot |
| Regrouper les lots GL | ne pas regrouper ; par compte et période fiscale ; par compte, période fiscale et origine |

Sage avertit qu'un lot regroupé ne permet plus d'explorer la transaction depuis le grand livre, et qu'avant de
passer de « à la demande » à « pendant la validation » il faut créer les lots en attente. Les réceptions
d'achat passent par le traitement de fin de journée du module Commandes fournisseurs.
Sources : [A/P G/L Integration](https://documentation.help/AP62AENG/GL_Integration.htm),
[Selecting G/L Integration Options](https://documentation.help/AP62AENG/SelectingGL_IntegrationOptions.htm),
[Creating G/L Batches](https://documentation.help/AP62AENG/CreatingGL_Batches.htm).

### 2.1 Comparaison Sage 300, SAP, Odoo (étude du 28 nov. 2026)

| Question | Sage 300 | SAP S/4HANA | Odoo |
|---|---|---|---|
| Quand l'écriture GL naît-elle ? | Au choix : à la validation de la pièce ou à la demande (« Créer lot GL ») [AP62] | À la validation de la pièce, dans le journal universel unique ACDOCA : plus de transfert ni de rapprochement entre modules [SAP-UJ] | À la confirmation de la facture : statut « Comptabilisé » et écriture créée à partir de la facture [ODOO-INV] |
| Traitements en lot | Lots GL par module | Quelques traitements explicitement en lot, avec **simulation** avant le réel : paie (PC00_M99_CIPE simulation « S » puis réel « P », puis libération et comptabilisation PCP0) [SAP-PY] ; amortissements | Écritures différées (charges constatées d'avance) créées en brouillon ou en comptabilisé selon un réglage [ODOO-DEF] ; stock en inventaire périodique = écriture de clôture [ODOO-STK] |
| Regroupement | 3 niveaux ; le regroupement **coupe l'exploration** vers la pièce d'origine [AP62] | « Summarization » paramétrable, réservée par SAP aux gros volumes ; elle agrège les zones d'imputation dès la comptabilisation [SAP-SUM] | Pas de regroupement : une écriture par pièce |
| Garde-fous | Créer les lots en attente avant de revenir à « pendant la validation » [AP62] | Pas d'état en attente pour les pièces ; une paie validée ne revient plus en arrière [SAP-PY] | Brouillons hors rapports ; dates de verrouillage ; chaîne SHA-256 par journal, irréversible [ODOO-HASH] |

**Ce que QUOREICH en retient (décision du 28 nov.)**

1. **Par défaut : à la validation**, comme SAP et Odoo (comportement actuel inchangé). Le report est une option par module et par société, utile pour les modules à fort volume (stocks, ventes au comptoir), comme le lot Sage 300.
2. **Lignes définitives dès la validation** (condition a) : comme dans SAP, le compte et l'analytique se résolvent quand la pièce est validée. Le report ne repousse que l'inscription au Grand livre, jamais un refus de paramétrage.
3. **Simulation avant transfert**, sur le modèle de la paie SAP : « Créer le lot » montre d'abord les écritures qui seront passées (comptes, totaux, regroupement), puis les passe.
4. **Regroupement sans perte de détail**, contrairement à Sage 300 : une table de liens garde, pour chaque ligne GL regroupée, les pièces d'origine (condition e). Le regroupement reste désactivé par défaut, comme le recommande SAP.
5. **Clôture refusée** tant qu'une période a des mouvements en attente, et **retour à « à la validation » refusé** tant que des mouvements attendent (comme Sage 300 ; condition f).
6. **Décision initiale remplacée par la section 3** : une écriture complète existe désormais dans `journal_entries`
   avec le statut `pending`, pour conserver les traitements des pièces et du lettrage. Elle reste exclue des soldes
   et éditions du Grand livre jusqu'au transfert.

Sources : [AP62] Sage 300 A/P G/L Integration, [Selecting G/L Integration Options](https://documentation.help/AP62AENG/SelectingGL_IntegrationOptions.htm) et [Creating G/L Batches](https://documentation.help/AP62AENG/CreatingGL_Batches.htm) ;
[SAP-UJ] [Universal Journal: FAQ](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE_UPA/e55549ee96814207af9232a7688dd64a/8b8e5695c4dc4749a706f9fa2f6bda92.html?version=2022.3_UPA) et [ACDOCA (SAP Community)](https://community.sap.com/t5/enterprise-resource-planning-blog-posts-by-members/all-you-need-to-know-about-universal-journal-acdoca-sap-s-4-hana-2020/ba-p/13545279) ;
[SAP-SUM] [Summarization of the Universal Journal](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/8fbeed5f2046489696a50ac7fd76f9c6/b16e62717aef44979261da56e1ff612d.html) et [Billing Document Transfer to Financial Accounting](https://help.sap.com/erp_hcm_ias_2013_01/helpdata/en/c3/e00a9743ec11d3b3800008c719be0f/content.htm?no_cache=true) ;
[SAP-PY] [Posting to Accounting (PY-XX-DT)](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/749809c7d9fa45109f25cadf78827f31/06a1dd538636424de10000000a174cb4.html), [Creating a Posting Run](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/749809c7d9fa45109f25cadf78827f31/de18dd5321e8424de10000000a174cb4.html) et [test script Payroll and Post Payroll Processing](https://help.sap.com/doc/92877cc12a9c4684b0c8179ce119b980/2305/en-US/Payroll_and_Post_Payroll_Processing_Test_Script.pdf) ;
[ODOO-INV] [Customer invoices (20.0)](https://www.odoo.com/documentation/20.0/applications/finance/accounting/customer_invoices.html) et [Vendor bills (19.0)](https://www.odoo.com/documentation/19.0/applications/finance/accounting/vendor_bills.html) ;
[ODOO-DEF] [Deferred expenses (16.0)](https://www.odoo.com/documentation/16.0/applications/finance/accounting/vendor_bills/deferred_expenses.html) ;
[ODOO-STK] [Inventory valuation (20.0)](https://www.odoo.com/documentation/20.0/applications/finance/accounting/get_started/inventory_valuation.html) ;
[ODOO-HASH] [Data inalterability check report (19.0)](https://www.odoo.com/documentation/19.0/applications/finance/accounting/reporting/data_inalterability.html).
Limites : aucune source n'a été trouvée sur la transaction SAP OBCY ni sur le regroupement des mouvements de stock MM ; les pages Odoo varient selon les versions (16 à 20).

Contrainte SYSCOHADA (à faire confirmer par l'expert-comptable) : la tenue en journaux auxiliaires avec
centralisation périodique au journal général est admise ; chaque écriture doit rester rattachée à sa pièce
justificative. D'où la règle QUOREICH ci-dessous : **le regroupement ne supprime jamais le détail**.

## 3. Règle commune proposée

Réglages par société × module (`subledger_posting_settings`, écriture avec un droit du catalogue
`accounting.transfer`, lecture et sauvegarde par les fonctions contrôlées de V165) :

| Réglage | Valeurs | Défaut |
|---|---|---|
| `timing` | `on_post` (pendant la validation) / `on_request` | `on_post` = comportement actuel |
| `batch_mode` | `append` (lot du journal × période) / `new` (nouveau lot par transfert) | `append` = V38 |
| `consolidation` | `none` / `account_period` / `account_period_source` | `none` |

Comportement :
1. **À la demande : écriture en attente** (conception validée par le propriétaire auprès de la session Grand
   livre, 28 nov. ; elle remplace la table séparée envisagée d'abord, qui imposait de réécrire environ 42 fonctions,
   car 24 traitements — lettrage AR, `reverse_settlement`, `reverse_payroll_run`, acomptes, trésorerie,
   contrôles… — lisent `journal_entry_id` dès la validation). La pièce validée crée son écriture complète dans
   `journal_entries` avec `status = 'pending'` : comptes déjà résolus (rôles, jeux de comptes — un compte manquant
   refuse la pièce dès la validation, QG001), analytique, montants ; période fiscale contrôlée à la validation
   (QG003) puis au transfert. L'écriture en attente est **exclue de tous les soldes, éditions et états**, qui ne
   lisent déjà que `posted` / `reversed`. Elle porte un numéro de pièce **provisoire** ; le numéro définitif et le
   lot sont attribués au transfert (`create_gl_batch(module, jusqu'au)`, selon `batch_mode`), **dans l'ordre
   chronologique**, donc la numérotation continue de V38 est préservée. Écriture figée pour les utilisateurs ;
   une correction passe par l'annulation de la pièce. Les soldes des comptes de tiers et
   `gl_subledger_reconciliation` montrent « validé » et « en attente » séparément.
2. **Regroupement** : une écriture regroupée par compte (et origine) est créée au transfert ; les écritures
   d'origine passent en `status = 'consolidated'` et restent consultables, une table de liens les rattache à
   l'écriture regroupée (exploration depuis le grand livre conservée). **Jamais de regroupement sur les comptes
   lettrables ou de tiers** (401, 411, 4091, 4191…) : leurs lignes restent détaillées pour le lettrage.
3. **Clôture** : `set_period_status(…, 'closed')` sur GL et `close_fiscal_year` refusent une période qui a des
   écritures en attente de transfert ; changer `timing` vers `on_post` est refusé tant qu'il en reste.
4. **Écrans** : chaque module montre ses réglages dans son onglet Paramètres → « Comptabilisation »
   (panneau partagé `GlTransferPanel`). La simulation montre les lignes futures, puis demande confirmation.
   Grand livre propose le choix du module ; Achats et Fournisseurs fixent leur propre module.

## 4. Origines par module (à couvrir module par module)

| Module | Origines (`journal_entries.source`) | Journal |
|---|---|---|
| Achats / AP | `goods_receipt` (GRNI), `grni_return`, `ap_invoice`, `ap_credit_note`, `ap_payment`, `ap_advance` | AC / BQ |
| Ventes / AR | `ar_invoice`, `ar_credit_note`, `ar_receipt`, `ar_advance`, `ar_advance_application`, `ar_refund` | VT / BQ / OD |
| Stocks | `stock_movement` (réception, livraison, retour, ajustement, campagne, frais d'approche) | OD |
| Trésorerie | `treasury` (mouvement, virement, ligne de relevé) | BQ |
| Notes de frais | `expense_report`, `expense_payment`, `expense_advance`, `expense_advance_refund` | OD / BQ |
| Paie | `payroll`, `payroll_payment` | PA / BQ |
| Immobilisations | `depreciation`, `asset_disposal` | OD |
| Grand livre | `manual`, `reversal`, `reclassification`, `year_end_result`, réévaluation des devises | OD |

Les origines du grand livre lui-même restent `on_post` (pas de transfert d'un auxiliaire).
Liste relevée sur la copie locale du 28 nov. 2026 (17 origines utilisées) et dans les migrations V34–V154.

## 5. Pièces imprimables en trois zones

Même règle pour chaque module : toute pièce a un document imprimable (en-tête, lignes, pied calculé).
Achats / AP au 28 nov. : demande, commande, réception, facture, retour, avoir, lettre de demande de prix ont
les trois zones ; l'avis de paiement, l'avance fournisseur, le dossier d'import et le comparatif / attribution
de demande de prix ont été ajoutés le 28 nov. (`34`).

## 6. Répartition du travail

Moteur commun commencé par la session Grand livre, finalement **V162** après réservation de V161
pour la création de société. Reprise et stabilisation V165 dans cette session ; aucun fichier appliqué V161–V164
n'a été renuméroté ni modifié. Les autres modules réutiliseront le panneau lors de leur achèvement.

## 7. Stabilisation V165 — 29 novembre 2026

- Attente et annulation figées : aucune promotion directe, résurrection, suppression ou ajout/déplacement de
  lignes et d'imputations analytiques ; le lettrage conserve son exception contrôlée.
- Clôture centrale et annuelle bloquée par les écritures en attente. Transfert, annulation, numérotation et
  changements des réglages sont sérialisés par société. Les écritures directes dans les réglages sont retirées
  aux rôles applicatifs ; le RPC contrôlé les remplace.
- Détail conservé pour les comptes à postes ouverts et pour les groupes entièrement nuls, qui ne produisent
  plus une écriture vide. Groupes et pièces détaillées reçoivent leurs numéros dans une même file chronologique.
- Les centres de coût, départements, projets et axes/sections restent distincts au regroupement. Chaque origine
  conserve son lien ; l'annulation passe par ses pièces, jamais simultanément par le groupe et ses origines.
  Dans le détail d'une écriture du Grand livre, un accordéon permet de consulter les écritures d'origine et leurs
  lignes, y compris lorsqu'une origine a ensuite été contre-passée. La lecture reste bornée à la société et aux droits existants.
- Simulation exhaustive en JSON, sans plafond de lignes de résultat PostgREST ; montants nets identiques au
  futur regroupement. Un jeton porte les écritures, réglages et classification ; un changement avant confirmation
  oblige à simuler de nouveau. Le moteur réutilise la classification contrôlée, sans verrou global sur le plan.
- Cache et état de dialogue liés à la société ; contrôle serveur du module source, du GL et du droit
  `accounting.transfer`. Erreurs explicites et reprise manuelle, sans relance automatique des mutations.
- Paramètres et dialogue traduits FR/EN ; cartes sur téléphone, tableau sur ordinateur, analytique lisible et
  retour du focus au bouton « Simuler le transfert ».

Contrats : `gl_transfer_configuration(module)`, `save_gl_transfer_configuration(module, values)`,
`gl_transfer_snapshot(module, date)` et `transfer_gl_snapshot(module, date, token)` ; routes correspondantes
`/api/v1/gl/transfers/{module}/settings`, `/preview` et `/post`. `create_gl_batch` reste compatible avec les appels
existants et contrôle également l'activation du module source.
`gl_transfer_origins(entry_id)` et `GET /api/v1/gl/journal-entries/{id}/origins` donnent le détail des regroupements.

Vérifications : **49 scénarios API/SQL distincts** (19 du moteur, 7 du schéma, 17 activation/société, 2 éditions,
1 clôture annuelle, 3 contrat OpenAPI). Les protections de lignes et statuts sont aussi exercées sous le rôle
`authenticated` non propriétaire. Les tests et sorties détaillées sont dans `output/gl-transfer-review/`.
La revue indépendante n'a plus de constat important après correction. Les états financiers du CFO n'ont pas été modifiés.

Frontend final : **911 tests unitaires passent (166 fichiers)** ; typage et build sans erreur ; contrat OpenAPI
et client généré concordants ; 148 paires de migrations identiques et ordonnées ; catalogues FR/EN cohérents.
Le parcours simulation → confirmation et la consultation des origines sont vérifiés à **320 / 390 / 768 / 1440 px**
avec données simulées, montants visibles sur mobile et retour du focus. Les captures ont été relues.
La concordance distingue l'attente de transfert d'un véritable écart à justifier.

La stabilisation avait laissé l'installation en V164. Le propriétaire a ensuite autorisé le déploiement local :
**V165**, API saine, frontend HTTP 200, 342 fichiers publiés vérifiés et aucune erreur JavaScript dans le navigateur.
Les 280 empreintes de tables sont identiques avant/après migration ; quatre fichiers de données/identité de l'API
sont conservés. Une restauration en V164 puis la réapplication V165 ont été répétées sur une copie isolée,
avec 41 contrôles HTTP (assistant société, activation, défauts, attente, centimes, simulation périmée, transfert,
regroupement, origines et annulation). Sauvegardes privées conservées dans le répertoire ignoré indiqué par
`output/gl-transfer-deployment-current.json` ; services et fichiers de connexion temporaires supprimés.
Aucun commit, push ni déploiement Supabase dans cette opération.

Limites de livraison : il reste à faire la recette métier avec les pièces et habilitations du client.
Les nouveaux contrôles de parcours navigateur utilisent des données simulées ;
ils ne constituent pas une nouvelle recette Supabase réelle. Le raccordement des autres modules et la liste
de leurs parcours métier restent à traiter lors de leur achèvement ; le moteur et la consultation des origines sont communs.
