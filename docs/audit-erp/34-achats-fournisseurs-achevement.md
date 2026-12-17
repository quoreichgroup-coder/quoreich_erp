# 34 — Achats et fournisseurs : achèvement du module (27 nov. 2026)

Actualisation du 5 décembre 2026 : [41 — Comptes fournisseurs sans ressaisie](41-comptes-fournisseurs-sans-ressaisie.md) complète ce lot avec les échéances héritées, la reprise des commandes et une recette connectée sur les deux interfaces. Les résultats et restes ci-dessous gardent la date et la portée de la revue de novembre.

Méthode « module par module » : audit, responsive mesuré, pièces imprimées relues, parcours connectés.
Périmètre : `/procurement` (6 pages), `/payables` (6 pages), `/suppliers`. Ventes et clients : session
« Avancement du LOT 2 » ; Grand livre : session « approve-merge-pr-12 ».

## Contrôles automatisés

| Contrôle | Fichier | Résultat |
|---|---|---|
| 13 pages × 4 largeurs (320 / 390 / 768 / 1440 px), chaque onglet, données aux libellés longs : débordement, tableaux nommés, champs libellés, cibles tactiles 44 px | `tests/e2e/achats-fournisseurs-responsive.spec.ts` | 52/52 |
| 7 dialogues de saisie à 320 / 390 px : hors écran, débordement (avec éléments en cause), contrôles ≥ 44 px et texte ≥ 16 px | même fichier | 14/14 |
| Pièces imprimées téléchargées, texte du PDF relu, copie dans `output/achats-impressions/` ; circuit d'approbation et devise de la société (société en XAF) | `tests/e2e/achats-impressions.spec.ts` | 11/11 |
| Parcours connectés (nuage, société de test) 00, 01, 10, 20, 25, 30, 103, 105, 106 | `tests/e2e/parcours/` | verts (28 nov., sauf 25 test 2 : paramètres des ventes, session Ventes) |
| Mêmes parcours sur site : front → API Java (8098) → copie privée `qerp_achats` de la base locale | `playwright.sur-site.config.ts`, projet `parcours-sur-site` | 10, 20, 25, 30, 103, 105, 106 : 13/13 tests (28 nov.) |
| Vitest complet | `npm test` | 807/807 |

## Corrections

Impressions :
- Bon de commande : identité du fournisseur (raison sociale, adresse, IFU / RCCM), livraison prévue, Incoterm,
  conditions de paiement, devise et cours ; prix et montants **dans la devise de la commande** (« XOF » était
  écrit en dur sur une commande en EUR), contre-valeur XOF arrondie ; le suivi de réception (« Reçu »,
  « Reste à recevoir ») n'est plus imprimé sur la pièce envoyée au fournisseur, il reste affiché à l'écran.
- Demande d'achat, bon de commande, demande de prix non approuvés : filigrane « brouillon, sans valeur ».
- Statuts en français dans les pièces (« pending_approval » apparaissait), dates JJ/MM/AAAA, dépôt sur le bon de réception.
- Demande de prix : nouvelle lettre imprimable **par fournisseur consulté**, sans nom ni prix des autres
  fournisseurs (confidentialité de la consultation).
- Retour fournisseur et avoir fournisseur : cadres de signature, pas de montant en lettres ni de RIB.
- Nouvelles pièces en trois zones (28 nov., règle `35`) : **avis de paiement** (un règlement = les paiements du
  même fournisseur, date, mode et référence ; montant réglé, retenue à la source, net décaissé), **avance
  fournisseur** (versé / imputé / disponible), **dossier d'import** (Incoterm, transport, connaissement, pays,
  commandes ; frais estimés ou réels, incorporés ou non ; valeur CAF et coût de revient), **comparatif des offres**
  d'une demande de prix (pièce interne, rang, proposition ou attribution et motif, filigrane avant attribution).
- L'aperçu PDF partagé (`DocumentPdfPreview`, travail de Codex) charge ses libellés en différé avec
  `useSuspense` : le premier bouton d'impression monté après un clic suspendait toute la page (clignotement,
  focus perdu). Contournement : libellés préchargés dans les panneaux demandes de prix et dossiers d'import ;
  correction générale signalée au propriétaire pour Codex.

Responsive : ligne de l'onglet « Circuit d'approbation » qui débordait à 320 px, lien de 15 px de haut,
formulaire « Dossiers d'import » qui débordait à 768 px avec un nom de fournisseur long (champs 44 px / 16 px
sur téléphone).

Saisie : les paramètres des achats (« Contrôles et suivi », page Paramètres) et les paramètres généraux AP
recopiaient les valeurs serveur à chaque relecture : une relecture en arrière-plan, ou des réglages arrivés
après la frappe, écrasaient la saisie, puis « Enregistrer » sauvegardait l'ancienne valeur. Copie une seule
fois par ligne de réglages ; champs désactivés tant que les réglages ne sont pas chargés.

Parcours : 20 et `sur-site/30` suivent le libellé « Créer la commande fournisseur » (renommé par une autre
session) ; 104 répond à la boîte de motif de l'application (`repondreAction`, `outils.ts`). Sélecteurs mis à jour (onglets au lieu de boutons, statuts français, boîte de confirmation de
l'application dans 103) ; 25 rend l'interrupteur dans un état connu avant de le tester (un passage
interrompu le laissait inversé).

Valeurs codées en dur retirées (règle « tout paramétrable », 28 nov. 2026) :
- L'onglet « Circuit d'approbation » des transactions affichait quatre niveaux fictifs (« Manager Direct,
  < 10 000 000 XOF, 24h »…) : il lit maintenant `procurement_approval_thresholds` de la société, comme le
  tableau de bord, avec un message d'erreur et « Réessayer » si la lecture échoue.
- « XOF » écrit en dur remplacé par la devise de la société (`useBaseCurrency`, colonne `tenants.currency`)
  dans 18 fichiers du module : pièces imprimées (pieds, contre-valeur, cours), comparatif des demandes de prix,
  retours et avoirs fournisseurs, tableaux de bord, rapports, contrôle, paramètres (la devise par défaut AP ne
  propose plus une liste fixe XOF / EUR / USD mais les devises ayant un cours), fiche fournisseur, dossiers
  d'import, règlement. KPI « draft » / « completed » traduits.

## Impression paramétrable (V160, 28 nov. 2026)

`V160__mentions_impression_achats` (jumeau Supabase `20261128140000_…`), déployée sur le nuage (09:51 UTC) et
la base de dev : `procurement_settings` reçoit les mentions de la demande, de la commande, de la réception, de la
lettre de demande de prix et du retour, l'interrupteur `print_signatures` et les libellés de signature de sept
pièces ; `ap_general_settings` les mentions de l'avis de paiement et de l'avoir, l'interrupteur et les libellés de
la facture, de l'avis, de l'avance et de l'avoir. Libellés d'origine = valeurs par défaut, au plus quatre de 1 à
60 caractères (`gl_signature_labels_ok`, V157) ; aucune mention pré-remplie. `suppliers.currency` n'a plus de
défaut `'XOF'` : `trg_default_supplier_currency` prend la devise de la société. Écrans : Paramètres →
« Impression » des achats et des fournisseurs (`PurchasePrintSettings`, logique `src/lib/purchase-print.ts`) ;
toutes les pièces d'achat et fournisseurs les suivent. API : colonnes ajoutées aux listes autorisées des deux
contrôleurs. Tests : `AchatsImpressionParametrableIT` (3), `SchemaMigrationIT`, `purchase-print.test.ts` (5),
`achats-impressions.spec.ts` (14), parcours 25 (troisième test) nuage et sur site.

## Références

| Point | SAP | Sage 300 / X3 | Choix QUOREICH |
|---|---|---|---|
| Bon de commande envoyé au fournisseur | sortie de message ME9F : identité fournisseur, Incoterm, conditions de paiement, prix en devise de la commande | édition du bon de commande dans la devise du document | identique ; la contre-valeur en devise de la société est une information, le suivi de réception n'est pas imprimé |
| Pièce non approuvée | pas de sortie avant libération (stratégie de libération) | statut « non signé » bloque l'édition définitive | impression possible, filigrane « brouillon, sans valeur » |
| Demande de prix | une RFQ par fournisseur (ME41 / ME9A) | demande de prix par fournisseur | une lettre par fournisseur consulté, sans offres concurrentes |
| Niveaux d'approbation | stratégie de libération paramétrée | circuits de signature paramétrés | `procurement_approval_thresholds` (V39 / V108), aucun niveau codé |
| Devise | devise de la société (société comptable) | devise fonctionnelle | `tenants.currency`, jamais un littéral |

Ces correspondances viennent de la connaissance des produits, pas d'une relecture de leur documentation
officielle dans cette passe. Aucune règle OHADA n'impose de mentions sur un bon de commande ; les mentions de
la facture fournisseur relèvent de la facture du fournisseur, pas de l'ERP de l'acheteur.

## Suite du 4 décembre 2026

- **Bon de commande officiel archivé revu (V186).** Le PDF archivé (V143) imprimait les valeurs brutes de la base : `2026-12-03`, `135000.00`, `25000`. V186 redéfinit `document_purchase_order_snapshot` avec les fonctions de V156 (`document_format_date`, `document_format_amount`, `document_format_quantity`) : `03/12/2026`, `135 000`, `25 000`. L'unité vient du catalogue (`inventory_units.code`), sinon de l'ancienne unité libre de l'article. Les éditions déjà archivées gardent leurs octets.
- Parcours sur site `110-editions-bons-de-commande` (nouveau) : modèles installés et publiés, édition prête, PDF téléchargé dont le SHA-256 égale celui de la base, demande répétée = même édition, remplacement sans motif refusé, remplacement motivé avec le modèle paysage, original inchangé octet pour octet, instantané au format de lecture.
- `DocumentPrintButtons` : les boutons `size="sm"` font déjà 2,75 rem (44 px) sous 640 px. Rien à changer. `suppliers.currency` n'a plus de valeur par défaut `XOF`.
- Libellés anglais retirés des écrans Achats et Comptes fournisseurs (« 3-Way Match », « SLA Cycle », « Matchés », « Liquidity Buffer », « Dépassements SLA »).
- Manuel `/docs` : sections 5 (Comptes fournisseurs) et 11 (Approvisionnement) réécrites d'après les écrans réels.

- **Champs vides masqués (V187).** Chaque champ facultatif des deux gabarits est un bloc `.f` dont la valeur `.v` est masquée par `.f:has(.v:empty)` ; la ligne « Total - Taxe » disparaît (l'instantané ne porte plus « Non calculées ») ; pied « numéro » accentué. Les versions publiées restent intactes : « Installer les modèles par défaut » publie une nouvelle version des deux modèles fournis quand leur gabarit est antérieur (motif tracé), sans toucher les modèles créés par la société. PDF relu : plus de « Tél. : », « RCCM : », « Contact : », « Incoterms », « Remarques » vides.
- Facture fournisseur en modification : la quantité s'affichait « 7.0000 » (échelle SQL) ; `storedDocumentQuantity` retire les zéros de l'échelle.
- Parcours 106 adapté au catalogue Stocks : code article attribué à l'enregistrement, unité obligatoire.
- Parcours sur site 10, 20, 25, 30, 103, 105, 106 (+ connexions) : verts sur build figé, API de la branche.
- Parcours nuage 00, 01, 10, 20, 25, 30, 103, 105, 106 : 16/16 verts (11,5 min) sur un build figé de la branche (aperçu dédié sur 8089).

## Reste à faire

- Déploiement nuage de V186 et V187 : à faire seulement avec l'accord du propriétaire.
