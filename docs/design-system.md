# Design system QERP

Socle appliqué le 21 novembre 2026 et harmonisation étendue à l’ensemble des modules le 27 novembre 2026. Le socle reste React, Tailwind et les composants shadcn/Radix présents dans `src/components/ui`.

## Harmonisation de l’application

Les pages Finance, Comptabilité, Trésorerie, CRM, Achats, Ventes, Stocks, RH, Projets, Budgets, Notes de frais, Risques et Conformité partagent les titres, surfaces, boutons, tableaux, champs et dialogues QERP. L’accueil, les paramètres, l’importation, les autorisations et la documentation suivent les mêmes conventions.

`appConfirm`, `appPrompt` et `appAlert` remplacent les fenêtres natives du navigateur. Leurs réponses sont asynchrones : les appelants attendent la confirmation ou le motif avant de poursuivre. Annuler ne déclenche aucune mutation. Une navigation annule les demandes encore ouvertes ; les demandes successives restent séquentielles.

Les grilles comptables, prix, paie et lignes de documents gardent les colonnes nécessaires à la saisie et à la comparaison. Leur région de défilement possède un nom et devient tabulable seulement si son contenu dépasse sa taille. Les listes documentaires déjà adaptées en cartes conservent cette présentation sous 768 px.

Quand une grille possède déjà sa région nommée et son accès clavier, `Table` reçoit `scrollContainer={false}` : le défilement reste géré par cette région, sans second conteneur imbriqué. Cette région utilise `relative` pour contenir aussi les libellés `sr-only` positionnés dans les colonnes larges.

`npm run design:check` analyse le JSX applicatif et bloque les titres, boutons ou tableaux natifs hors des primitives, les tables sans nom et les dialogues natifs. Exceptions explicites : les trois titres des écrans d’authentification, conçus avec `AuthLayout`, et le titre ainsi que les deux tables du bulletin imprimable dans `HrReporting`. Les chaînes HTML destinées aux exports imprimés ne sont pas des écrans applicatifs.

La vérification des routes à 320/390/768/1440 px est définie dans `tests/e2e/final-design-routes.spec.ts`. Le module Ventes et clients a sa propre régression avec des données aux libellés longs, `tests/e2e/ventes-clients-responsive.spec.ts` : ses 13 pages et tous leurs onglets à 320/390/768/1440 px (débordement, tableaux nommés, champs libellés, cibles de 44 px sous 768 px) et ses sept dialogues de saisie à 320/390 px (contrôles de 44 px, texte de 16 px). L'interrupteur `Switch` garde son dessin de 24 px mais offre une zone tactile de 44 px sur téléphone (pseudo-élément `::after`). Les scénarios remplis et les confirmations sont couverts par `final-finance-design.spec.ts`, `final-commerce-design.spec.ts` et `final-operations-design.spec.ts`, en complément des régressions documentaires existantes. Les tests de focus couvrent aussi les dialogues imbriqués et les actions qui disparaissent.

## Accueil et préférences d’apparence

- `AppearanceProvider` applique le thème **Clair**, **Sombre** ou **Appareil** à toute l’application via `next-themes`, déjà installé. Le thème Appareil réagit aux changements du système.
- L’utilisateur choisit aussi **Essentiel**, formulaire centré par défaut, ou **Entreprise**, avec un panneau de présentation à partir de 1 024 px. Le formulaire reste identique et monté pendant ce changement : les champs saisis sont conservés.
- Le bouton **Apparence** est disponible avant la connexion. Après connexion, le même réglage se trouve dans **Compte utilisateur → Apparence**. Ce dialogue contrôlé restitue le focus au bouton du compte.
- Les préférences sont enregistrées sur l’appareil dans `qerp-theme` et `qerp-auth-layout`. Elles ne contiennent aucun identifiant ni mot de passe ; elles ne sont pas synchronisées avec le compte.
- `AuthShell` est commun à la connexion, à l’inscription, au mot de passe oublié et à la réinitialisation. Un seul formulaire est affiché, les libellés sont associés aux champs, les entrées mesurent 48 px et les mots de passe proposent un contrôle d’affichage explicite.
- Le petit écran conserve une seule colonne et un défilement vertical naturel, y compris en paysage ou lorsque le clavier réduit la hauteur disponible. Les champs utilisent une taille de texte de 16 px.
- Les erreurs de connexion et d’inscription restent visibles dans le formulaire. Le thème sombre utilise du texte noir sur les boutons primaires bleus et du texte clair sur les alertes destructives, pour conserver un contraste lisible au repos et au survol.

## Identité et couleurs

- Le logo du produit est celui de **QERP**, disponible dans `public/branding/qerp-logo-v1.png` et affiché par `AppLogo`. `inverse` fournit une présentation monochrome claire pour les surfaces foncées.
- Le titre de l'onglet et le titre de partage nomment aussi QERP ; QUOREICH GROUP reste l'auteur et l'éditeur de l'application.
- Le logo QUOREICH GROUP appartient à la société mère. L'identité des sociétés utilisatrices et de leurs pièces comptables reste indépendante.
- Bleu de marque : **#0062db** ; accent orange : **#ff8a51**. Les composantes HSL de `src/index.css` conservent ces valeurs sans arrondi visible d'un canal RGB. Le thème sombre conserve ses adaptations de contraste.
- Employer les couleurs sémantiques `primary`, `success`, `destructive`, `warning`, `info`, `muted` et leurs variantes de fond ; éviter de redéfinir les couleurs de statut dans chaque page.
- Montserrat compose la navigation, les données et les contrôles. Playfair Display compose les titres principaux (`h1`) et le titre de présentation Entreprise. Cette affectation est notre choix d'application des deux familles de la charte, qui ne décrit pas les composants de l'ERP.
- Les deux familles variables sont livrées localement dans `public/fonts`, avec leurs licences OFL et leurs sources. `src/styles/brand-fonts.css` fournit leurs sous-ensembles Unicode ; le rendu ne dépend plus d'un appel à Google Fonts.
- En thème clair, la navigation utilise le bleu exact de la charte et du texte blanc. L'entrée active a un fond blanc, du texte bleu et un repère orange. Les titres de `PageHeader` associent le bleu à un trait orange ; les tableaux gardent leurs surfaces neutres. En thème sombre, les surfaces et le bleu des textes s'adaptent au contraste.
- Les inversions texte/fond au survol du menu sont immédiates : une interpolation simultanée du blanc vers le bleu et du bleu vers le blanc crée une phase de contraste insuffisant. Les transitions de dimensions et de chevrons peuvent rester animées.
- Le logo QERP reste en couleurs dans un bandeau blanc de 56 px occupant toute la largeur du menu, sans marge bleue. Le logo est centré, large de 128 px, avec son ratio d'origine. Le bandeau garde uniquement un arrondi inférieur gauche de 12 px ; le côté droit reste à angle droit, conformément au rendu validé. Sur téléphone, le logo apparaît aussi dans la barre du haut, avec le nom de la société active visible et tronqué si nécessaire.
- Le favicon utilise une version vectorielle allégée du symbole QERP, en bleu/orange sur blanc : `public/branding/qerp-favicon.svg`. Le logo complet reste identique. `npm run branding:icons` génère depuis ce SVG l'ICO de 16/32/48/64 px et l'icône Apple Touch de 180 px, avec Chromium Playwright installé. `index.html` déclare ces actifs ; la version du lien ICO évite de reprendre l'ancien favicon en cache.

## Composants et densité

| Besoin | Composant / convention |
|---|---|
| Titre, description, actions | `PageHeader` : le groupe d'actions se replie selon l'espace réellement disponible |
| Bouton courant | `Button`, variantes `default`, `outline`, `ghost`, etc. |
| Densité | Boutons de 44 px sur téléphone ; `size="sm"` : 36 px au bureau ; `compact` : jusqu’à 32 px au bureau ; `touch` : 44 px |
| Statut métier | `StatusBadge`, avec un libellé français explicite pour les codes serveur |
| Liste | `Table` pour contenir le défilement du tableau ; `FilterBar`, `SortableHead` et `PaginationBar` pour les contrôles partagés |
| Pièce ou fiche (consulter, créer, modifier) | `SidePanelContent` dans `Dialog` : panneau à droite, la liste reste visible ; titre et boutons fixes, plein écran au téléphone ; `size` `form`, `document` ou `wide` |
| Tableau de données | `LedgerList` ou `useGrid` + `LedgerTable` : tri, filtres, ordre et largeur des colonnes, 15 lignes par page, cartes au téléphone |
| Fenêtre (confirmation, motif, décision de trois champs au plus) | `DialogContent` : marge extérieure, hauteur bornée au viewport dynamique, défilement intérieur |
| Confirmation | Primitives `AlertDialog`, avec des actions nommées et le motif métier requis |
| Onglets | `TabsList` et `TabsTrigger` : défilement horizontal local, navigation Radix au clavier |
| Navigation vers d'autres pages | Liens avec `aria-current="page"` ; ne pas leur donner un rôle d'onglet sans panneaux et gestion clavier correspondants |

## Règles responsive et accessibilité

1. Ne pas masquer un débordement du contenu principal avec un `overflow-x:hidden` global. Donner aux tableaux et aux onglets leur propre conteneur de défilement.
2. Les actions doivent se replier ; éviter une ligne de boutons non repliable à côté du titre. Les formulaires commencent sur une colonne avant d'en ajouter selon la largeur.
3. Les grilles de lignes gardent une largeur utile et défilent localement plutôt que d'écraser les champs numériques.
4. Le tri utilise un vrai bouton dans l'en-tête et annonce `aria-sort`. La pagination nomme ses contrôles et annonce la page courante.
5. Les dialogues contrôlés sans `DialogTrigger` capturent l’initiateur ; une référence explicite `returnFocusRef` est utilisée pour les ouvertures complexes et les enfants `autoFocus`. Si l’action disparaît, le focus revient au dialogue parent encore ouvert ou au titre de page. Un `onCloseAutoFocus` propre au composant garde la priorité, notamment pour le CFO.
6. Chaque icône interactive possède un nom accessible. Les fenêtres et panneaux possèdent un titre.
7. Le panneau des notifications est borné à la largeur et à la hauteur de l'écran. Le menu latéral reste réductible sur ordinateur ; ses commandes sont retirées de la tabulation lorsqu'il est replié.

## Périmètre du premier lot

Appliqué aux composants UI partagés, aux contrôles de tableaux, aux notifications, à la navigation, à la connexion, aux en-têtes et premières fenêtres Achats/Ventes, au cockpit CFO, au shell d'accueil et à la navigation des Paramètres.

Les sections suivantes conservent l’historique des lots. L’harmonisation finale reprend leurs conventions dans les anciens écrans ; les règles métier, les droits, les calculs et les périmètres d’export sont conservés.

Régression : `tests/e2e/design-system-responsive.spec.ts` vérifie les cinq largeurs 360/390/768/1024/1440 px, une demande de six lignes, le focus à la fermeture, les notifications et les onglets au clavier. Les contrôles de tri et de pagination sont couverts par `DataTableControls.accessibility.test.tsx`.

## Listes en cartes — deuxième lot

Les demandes, commandes et réceptions d'achat ainsi que les devis, commandes et livraisons de vente utilisent `Table` avec une option `mobileColumns`. Chaque colonne décrit un libellé, éventuellement un rôle (`selection`, `primary`, `actions`), une largeur de champ mobile (`wide`) ou la présence du tri (`sortable`). Les métadonnées doivent correspondre à l'ordre des cellules affichées, y compris celles fournies par un composant intermédiaire.

Sous 768 px, chaque ligne devient une carte avec légendes, sélection et actions accessibles au toucher. Les boutons de tri existants restent dans l'en-tête de la liste. À partir de 768 px, le tableau habituel est conservé. Une seule instance des lignes et des actions est montée : la sélection et les fenêtres ouvertes survivent au redimensionnement.

Les cartes réutilisent les valeurs, les filtres, les tris, la pagination et les actions du tableau. Leurs libellés ne doivent pas ajouter de devise fixe quand le tableau n'en impose pas. Les références Ventes sont accessibles au clavier et restituent le focus après fermeture du détail.

Un tableau sans `mobileColumns` conserve sa grille avec défilement local nommé, sans comprimer ses champs. Les états vides et cellules fusionnées n'affichent pas de fausse légende ni de faux contrôle de sélection.

Régressions : `Table.mobile-columns.test.tsx` couvre l'association des légendes et les tableaux non migrés ; `tests/e2e/responsive-document-cards.spec.ts` contrôle les six listes sur données non vides, le tri, la pagination, l'export filtré, les restrictions de droits et le redimensionnement.

## Comptes clients et fournisseurs

Les factures clients, encaissements, factures fournisseurs, paiements fournisseurs, factures à approuver et décisions d’approbation reprennent `Table.mobileColumns`. Les mêmes lignes sont présentées en cartes sous 768 px et en tableau au-delà. Les sélections, recherches et exports continuent d’utiliser les données existantes. Les légendes de montant n’ajoutent aucune devise fixe.

Sur ordinateur, les dates et références restent sur une ligne. Les noms longs utilisent une ellipse avec le texte complet au survol ; les cartes mobiles et le panneau de détail présentent le nom complet. La cible des références mesure au moins 44 px en mode carte et reprend une hauteur naturelle en tableau. Un tableau trop large défile dans son conteneur.

Les en-têtes utilisent `PageHeader`. Les formulaires de facture et de règlement commencent sur une colonne ; leurs cellules qui occupent deux colonnes sur ordinateur doivent utiliser `col-span-1 sm:col-span-2`, pour éviter de recréer une colonne implicite sur téléphone. Les libellés des champs de création sont associés aux contrôles.

`DocumentDrawer` fournit l’enveloppe partagée des deux panneaux de facture : `Sheet` Radix nommée, hauteur dynamique du viewport, contenu défilant, actions repliables, focus contenu et fermeture au clavier. Le contenu métier, les pièces jointes et les actions restent ceux du module. La référence est un bouton accessible ; `returnFocusRef` indique où revenir. Lors du passage au règlement, le module transfère cette référence au dialogue de règlement et vide celle du panneau avant sa fermeture, pour laisser le nouveau dialogue recevoir le focus.

Les dialogues de création, modification, rejet et annulation concernés reçoivent leur initiateur explicite. Les fenêtres restent montées pendant le redimensionnement et conservent la saisie. Les historiques comptables intégrés conservent leurs composants actuels.

Régression : `tests/e2e/finance-responsive.spec.ts` contrôle les six listes, la sélection, le CSV filtré, les droits de consultation, les panneaux au clavier et leur passage au règlement, les états vides, les formulaires et les champs de devise.

## Stocks et immobilisations

Les trois vues de mouvements de stock (ensemble, transferts, ajustements) et les mouvements d’immobilisations utilisent les mêmes cartes sous 768 px. Les contrôles de tri restent disponibles dans l’en-tête mobile. Pagination, sélection et périmètres d’export restent ceux du module : le CSV de sélection Stock porte sur les lignes choisies, celui de l’en-tête sur l’onglet courant ; les immobilisations conservent leurs filtres de date, type et statut.

Les en-têtes utilisent `PageHeader`. Les désignations, dépôts et motifs sont complets en cartes ; leurs versions compactes sur ordinateur donnent accès au texte entier au survol. Les dates et références restent sur une ligne dans les tableaux. Les légendes de montant ne définissent pas une nouvelle devise.

Les formulaires d’ajustement et de transfert de stock commencent sur une colonne, avec des contrôles de 44 px sur téléphone et un retour de focus explicite. La contre-passation d’amortissements utilise un `Dialog` avec motif obligatoire : une erreur conserve le motif et le succès rend le focus au bouton d’origine. Le calcul courant des dotations conserve son déclenchement existant.

Les libellés affichés des types et statuts d’immobilisation sont français, avec les couleurs sémantiques de `StatusBadge`. Les codes utilisés dans les filtres, calculs et exports restent inchangés. `maskAmount` reste la seule valeur rendue pour le montant : ne jamais ajouter le montant brut dans un titre, un nom accessible ou une autre propriété HTML.

Régression : `tests/e2e/stock-assets-responsive.spec.ts` vérifie les quatre listes, tri/pagination/sélection, portées CSV, formulaires, erreur de contre-passation, masquage des montants et états vides.

## Avoirs, crédits et avances

Les registres des avoirs clients, acomptes/crédits clients, avoirs fournisseurs et avances fournisseurs utilisent `Table.mobileColumns`. Ils présentent les mêmes lignes et valeurs en cartes sous 768 px et en tableau au-delà. Les noms et motifs sont complets sur téléphone ; les versions compactes sur ordinateur donnent le texte entier au survol. La liste des avances fournisseurs reste dans l'onglet Règlements.

Les avoirs intégrés à une facture omettent Facture et Tiers dans les cellules comme dans les métadonnées. Chaque cellule conditionnelle reste un enfant distinct du `TableRow` : un fragment contenant plusieurs cellules désalignerait leurs légendes mobiles. Les montants et leurs calculs ne changent pas, et les légendes n'ajoutent aucune devise.

La référence d'un avoir est un `Button` accessible au clavier. Le détail restitue le focus à ce bouton, y compris lorsque l'utilisateur ouvre la ligne en cliquant sur une autre valeur. Le remboursement partiel restitue le focus à son bouton d'origine ; un remboursement total revient au titre stable de la liste, puisque sa ligne disparaît. Une erreur conserve les champs. Sans droit de remboursement, la liste n'affiche pas de colonne d'actions vide.

Les cinq formulaires concernés — avoir client, avoir fournisseur, acompte client, avance fournisseur et remboursement — commencent sur une colonne sous `sm`, avec les contrôles d'au moins 44 px et du texte de 16 px. Ils conservent leurs valeurs au redimensionnement. Les dialogues d'avoir ouverts dans une facture rendent le focus au bouton de cette facture ; les avances reviennent au bouton d'en-tête. La grille d'édition des lignes d'avoir garde une largeur utile et défile dans une région nommée accessible au clavier. Les actions d'imputation intégrées se replient selon l'espace disponible.

`DocumentDetail` utilise une colonne pour l'en-tête sur téléphone et deux à partir de `sm`, des actions repliables et des totaux qui peuvent revenir à la ligne. Les lignes défilent dans une région nommée ; une grille de plus de quatre colonnes conserve au moins 36 rem, pour que ses dernières colonnes restent consultables. La construction des exports reste inchangée.

Régression : `tests/e2e/credits-advances-responsive.spec.ts` vérifie les quatre registres, les avoirs intégrés, les détails et leur CSV, les formulaires, les remboursements partiel et total (y compris après erreur), les restrictions de droits, les états vides et le bandeau du logo validé.

## Retours fournisseurs

Le registre des retours reprend les huit colonnes de la même source de données en cartes sous 768 px et en tableau au-delà. Les noms, motifs et références restent complets sur téléphone ; une référence non sécable peut se replier dans le bouton. Le détail est accessible par sa référence au clavier ou par la ligne, et revient à la référence du même retour à sa fermeture.

Les formulaires de retour et d'avoir du retour commencent sur une colonne, avec des contrôles de 44 px et du texte de 16 px sous `sm`. Les quantités gardent une grille large dans une région nommée défilante ; la case de remplacement garde un carré de 20 px dans une cible d'au moins 44 px. Les règles de quantités retournables, lignes épuisées, remplacement et calculs de TVA restent celles du module.

L'annulation de l'avoir revient au bouton d'origine ; son succès revient à la référence stable du retour, car l'action d'avoir disparaît. Le changement de retour réinitialise facture, référence et date ; seule une facture encore approuvée de la commande concernée peut être validée. Les erreurs conservent la saisie dans la même ouverture.

L'export de l'en-tête, lorsque l'onglet Retours est actif, utilise les mêmes retours que le registre. Les autres branches restent distinctes. Le fil d'Ariane et les contrôles de l'en-tête des lots comptables peuvent se replier à 320 px, sans masquer globalement un débordement.

Régressions : `tests/e2e/supplier-returns-responsive.spec.ts` contrôle le registre, les deux formulaires, les erreurs/succès, les factures éligibles, les détails/CSV, la lecture seule et les états vides dans les deux thèmes ; `tests/e2e/brand-favicon.spec.ts` vérifie le chargement/décodage des trois formats d'icônes et leur palette.

## Demandes de prix et comparatif fournisseurs

Le registre, les lignes demandées, les fournisseurs consultés et le comparatif utilisent `Table.mobileColumns`. Sous 768 px, les mêmes cellules deviennent des cartes avec les désignations complètes ; les montants, devises et délais restent ceux du comparatif. Les références sont des boutons accessibles au clavier qui indiquent le détail sélectionné. Le clic sur la ligne reste disponible.

La création et les conditions de l'offre commencent sur une colonne, avec des champs de 44 px et du texte de 16 px sous `sm`. Les cases fournisseurs et les radios d'attribution ont une cible d'au moins 44 px. La grille de prix conserve une largeur utile dans une région nommée défilante ; une indication mobile explique ce défilement. Les choix et les saisies survivent au redimensionnement ; changer de demande réinitialise les brouillons du détail. La saisie d'offre attend les lignes et le comparatif avant de s'ouvrir.

L'annulation utilise un `Dialog` avec motif obligatoire. Les erreurs conservent la saisie ; la fermeture des formulaires rend le focus à leur initiateur. Après annulation, envoi ou attribution réussis, le titre stable du détail reçoit le focus puisque l'action peut disparaître. Le moins-disant proposé, les offres expirées exclues et le motif hors moins-disant conservent les règles existantes.

L'export CSV, Excel ou PDF est placé dans le panneau et utilise la même liste chargée que le registre. L'export global de l'écran Achats est masqué pour cet onglet. Une erreur de lecture donne un message et une action de récupération, sans apparaître comme une liste vide.

Régression : `tests/e2e/rfq-responsive.spec.ts` contrôle les quatre listes de 320 à 1440 px, les contrats de mutation, le scope CSV, les droits, le chargement retardé des lignes, les erreurs, les retours de focus et les états vides dans les deux thèmes.

## Suivi des livraisons et réapprovisionnement

Le suivi des livraisons, le catalogue fournisseurs, les règles et les propositions utilisent `Table.mobileColumns`. Le catalogue et les règles offrent une référence de modification accessible au clavier ; les actions et les colonnes de sélection sont omises en lecture seule. Une proposition déjà convertie ou écartée ne présente aucun contrôle de sélection ni bandeau d'action vide sur téléphone.

Les filtres d'état du suivi annoncent leur sélection par `aria-pressed`. Son export utilise les mêmes commandes filtrées ; celui du catalogue utilise la liste chargée avec ses devises. L'export global des Transactions d'achat est masqué dans les onglets Suivi et Réapprovisionnement, pour éviter d'exporter des demandes d'achat étrangères à l'onglet.

Accusé de réception, replanification, catalogue, règle et rejet utilisent des champs de 44 px avec du texte de 16 px sur téléphone ; les grilles commencent sur une colonne, sans `col-span-2` implicite. Les erreurs conservent les saisies et le redimensionnement ne remonte pas les formulaires. Les dialogues rendent explicitement le focus à l'initiateur ou à un titre stable quand l'action disparaît. Les suppressions catalogue/règle demandent confirmation ; une erreur conserve la confirmation ouverte.

Une projection absente n'est pas un stock nul : les cellules montrent « — » et l'état reste neutre jusqu'au résultat. Les règles min/max et les quantités fixes utilisent toujours les helpers existants. La conversion ne transmet que les identifiants encore proposés ; un rejet confirmé met immédiatement à jour le cache du tenant et retire son identifiant de la sélection, même si l'actualisation est lente ou échoue.

Régression : `tests/e2e/supply-responsive.spec.ts` contrôle les quatre registres, les légendes et devises, filtres/exports, formulaires et contrats des mutations, confirmations, droits, états vides et projection différée. Les contrôles sont exécutables sur la compilation cloud et les parcours de lecture sur l'aperçu API, avec toutes les données et requêtes simulées.

## Validation du 27 novembre 2026

- Audit JSX : 243 fichiers d’interface, 113 usages de `PageHeader`, 297 tableaux nommés ; aucune infraction aux conventions contrôlées.
- Vitest : 143 fichiers et 796 tests réussis, dont les confirmations asynchrones, le focus imbriqué et les invariants CFO.
- Routes : 113 routes contrôlées à 320/390/768/1440 px, en clair et en sombre, soit 452 rendus sans débordement ni erreur de rendu détectée.
- Navigateur : couverture de 110 scénarios ; la passe globale a validé 108 scénarios, puis les 46 scénarios de formulaires et documents ont tous réussi après correction des deux cas de facture restants. Les régions de lignes contiennent leurs libellés masqués et restent défilantes après redimensionnement.
- TypeScript application/configurations, contrôle i18n et audit du design system réussis. Lint global : aucune erreur, 1 171 avertissements. Les copies, caches et rapports générés sont exclus de ce contrôle.
- Compilations cloud et API réalisées avec une copie locale de la configuration Vite utilisant Oxc, les permissions de cette session empêchant le chargement natif de SWC. La configuration de compilation du dépôt est conservée.
- Aperçu local actualisé sur le port 8081 : cinq contrôles supplémentaires réussis, dont l’origine de l’API conservée sur le port 8093, les quatre registres d’approvisionnement, leurs exports de lecture et les trois formats d’icône. Les anciens chunks sont conservés pour les onglets déjà ouverts.

Les tests navigateur utilisent des données simulées et vérifient les interfaces, les contrats des actions, les droits visibles et la portée des exports. Les adaptations conservent les calculs et les appels métier ; les grilles complexes restent des grilles, avec un défilement local.

## Pièces imprimées des ventes (navigateur)

Le moteur commun est `src/lib/document-pdf.ts`. Les pièces de vente passent par deux modèles purs et testés : `ar-invoice-print.ts` (facture) et `sales-doc-print.ts` (devis, commande, bon de livraison). Ils servent à la fois à l'écran et à l'impression.

- **Vendeur** : la raison sociale se répartit sur plusieurs lignes au besoin. Le pied conserve l’identité et la référence avec un retour à la ligne ; sa place est réservée avant de paginer le contenu.
- **Client** : nom, adresse et IFU / NIF sur la facture, le devis, la commande, le bon de livraison et l'avoir (CGI BF art. 562 / 564).
- **Pas de donnée interne** : le statut n'apparaît que dans le badge de l'écran. Le dépassement de crédit est une note de l'écran. Le coût de rentrée en stock ne figure pas sur le bon de retour.
- **TVA** : la colonne donne le taux (« 18 % »). Un récapitulatif par taux (base HT, montant), en XOF, s'imprime à gauche des totaux. La colonne Remise n'apparaît que si une ligne en porte une.
- **Devise** : les prix, montants de ligne et totaux sont dans la devise de la pièce, suivis de la contre-valeur en XOF. XOF garde les décimales enregistrées ; les autres devises en ont deux.
- **Montant arrêté en lettres** (`arreteEnLettres`) : dans la devise de la pièce, centimes compris (« … dollars des États-Unis et quarante-neuf cents »). Le franc CFA s'arrête à l'unité. On écrit « deux millions de francs CFA » et « quatre-vingt mille ».
- **Brouillon** : la mention figure dans le titre, avec un filigrane « BROUILLON — SANS VALEUR » sur chaque page.
- **Bon de livraison** : non valorisé, il donne les quantités livrées et retournées, avec les signatures de livraison et de réception. Le bon de retour porte aussi deux signatures. L'avoir n'imprime pas de coordonnées bancaires de règlement.

Régression : `tests/e2e/ventes-impressions.spec.ts` télécharge huit pièces (facture XOF, facture USD, brouillon, devis, commande EUR, bon de livraison, avoir, retour) et les conserve dans `output/ventes-impressions/` pour relecture. La facture **archivée** (rendue par le serveur) suit les mêmes règles depuis V156. Ses montants, quantités et dates suivent la langue de l'édition (fr : `1 457 000`, `09/11/2026` ; en : `1,457,000`, ISO). L'instantané porte le récapitulatif TVA par taux en monnaie de la société, la contre-valeur et le montant arrêté en lettres (`document_amount_in_words`, en français seulement). Le gabarit les affiche avec les blocs `{{tax_summary}}`, `{{local_totals}}` et `{{amount_in_words}}`. Ces blocs n'apparaissent qu'avec une version de modèle **enregistrée et publiée après V156**. Les éditions déjà archivées gardent leurs octets, et le bon de commande garde son rendu.
