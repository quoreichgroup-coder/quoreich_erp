# Stocks — catalogue et parcours simples pour le MVP

État : **implémentation autorisée et en cours**, sur copie isolée. Le propriétaire a demandé de conclure puis d’implémenter le 30 novembre 2026. Les mentions de proposition ci-dessous conservent le contexte de la recherche ; cette autorisation les remplace pour le périmètre du [plan d’implémentation](../plans/2026-11-30-stocks-catalogue-implementation.md). Aucun déploiement de ce nouveau lot n’est annoncé.

## Intention et décisions

Le propriétaire veut configurer une fois les références, réduire la saisie des articles, réutiliser les prix, importer en masse et consulter les lignes dans un panneau latéral avant toute modification. Il demande une vérification contre les ERP de référence, les actions groupées et le responsive.

L'[audit 39](../../audit-erp/39-stocks-catalogue-parcours-et-references.md) décrit les 16 écarts, leurs preuves et la recette. Il constitue l'annexe fonctionnelle de cette conception. Les résultats de V166 restent documentés dans [la fiche 38](../../audit-erp/38-stocks-stabilisation.md).

**Choix explicite du propriétaire :** prix fournisseur et prix de vente par défaut pour stabiliser le MVP. Pas de grilles tarifaires commerciales multiples dans ce lot.

**Approche recommandée :** un catalogue commun à Stocks, Achats et Ventes, avec règles serveur partagées et interfaces dans les deux modes actuels, API Java et Supabase. Une correction limitée au formulaire laisserait la rupture article des ventes et les imports divergents. Un moteur tarifaire complet ajouterait un périmètre que le propriétaire n'a pas retenu.

Les choix techniques ci-dessous sont des propositions de l'agent à valider avec ce document. La charte QERP et les composants existants restent la base de l'interface.

## Modèle et compatibilité

- Référentiels **catégories** et **unités** par société : identifiant stable, code unique dans la société, libellé et état actif. Les unités portent une précision ; les catégories peuvent proposer type, unité, dépôt, jeu de comptes et série d'article.
- Pour ce MVP, la précision d'unité est une aide d'affichage/saisie, **pas une nouvelle contrainte de quantification** des achats, ventes ou mouvements. Ne pas arrondir ni tronquer les données saisies ou historiques ; détails et exports doivent restituer la précision nécessaire, y compris un reliquat inférieur à la précision d'affichage par défaut. Les validations numériques existantes restent applicables. Imposer de nouveaux multiples ou quantités entières demanderait une règle distincte et une analyse de reprise, hors de ce lot.
- Ajouter des liens de référentiel à l'article en conservant la lecture des anciens champs textuels durant la transition. Reprendre les valeurs existantes après normalisation des espaces/casse ; les rapprochements ambigus doivent être présentés, pas fusionnés par supposition. Les références historiques restent lisibles après désactivation.
- Série article par société : préfixe, longueur et compteur. La catégorie choisit éventuellement une série ; une série générale sert de défaut. Le serveur attribue le code à l'enregistrement, sous verrou transactionnel et contrainte unique ; aucun numéro réservé par un aperçu. Vérifier la possibilité de réutiliser les compteurs existants avant de créer une nouvelle structure.
- En mode normal, le code n'est pas saisi. L'import de reprise peut fournir un code existant avec contrôles explicites ; il ne renumérote pas les articles déjà créés. Les codes utilisés par des pièces restent stables.
- Conserver `supplier_items` comme catalogue fournisseur. Le prix de vente de base garde une devise explicite, initialisée depuis la société. Les valeurs historiques doivent être identifiées comme reprises de la devise de la société, pas présentées comme une devise historiquement prouvée.
- Les migrations sont additives et jumelles. Aucune migration déjà appliquée n'est réécrite ; le numéro suivant n'est réservé qu'après vérification des autres sessions et des bases cibles.

## Règles communes

**Article et archivage.** Créer/modifier les données de référence ne modifie jamais directement quantité ou CMP. L'archivage est refusé avec stock non nul, quantités restant à recevoir/livrer sur commandes actives ou campagne d'inventaire ouverte impliquant l'article. Les valeurs des anciens articles inactifs avec reliquat restent dans les états financiers/opérationnels pertinents. L'unité et le type d'un article utilisé sont protégés. La suppression physique, si proposée, exige l'absence de toute utilisation et le droit existant `inventory.delete_item`.

**Prix.** Le choix d'un article en achat applique un prix fournisseur correspondant à l'article, au fournisseur et aux conditions/devise valides déjà prises en charge. Une ambiguïté ou une absence reste visible et demande une saisie explicite. Le choix en vente applique le prix de base lorsque sa devise correspond à celle du document. Sinon, demander un prix dans la devise du document ; aucune conversion implicite. Montrer la source du prix et permettre une correction selon les droits. La pièce conserve le prix retenu, les références article et l'unité ; une évolution du catalogue ne réécrit pas les documents validés. Le CMP est indépendant de ces prix.

**Ventes et stock.** Conserver `item_id` à la création, la modification et la conversion devis → commande → livraison. Distinguer article stocké, non stocké, service et ligne libre ; seul le parcours stocké produit le mouvement physique prévu. La modification d'une désignation ne supprime pas implicitement le lien article. Un article devenu indisponible exige une résolution explicite avant une nouvelle pièce, sans effacer l'historique.

**Autorisations.** Garder le modèle central de droits et les contrôles serveur. Distinguer la gestion du catalogue, la gestion des prix et l'import des mouvements physiques ; réutiliser les droits existants là où leur sens convient, ajouter des droits explicites si nécessaire. Les administrateurs/responsables appropriés reçoivent les droits de gestion ; un simple droit de mouvement ne doit pas ouvrir automatiquement l'édition des prix. Le plan d'implémentation doit préciser la migration des rôles existants sans élévation implicite. La configuration des référentiels et séries relève de `inventory.settings` ; le droit d'export reste distinct. Import et bulk contrôlent les droits de chaque champ/opération comme en unitaire.

## Interfaces et opérations groupées

1. **Paramètres** : séries d'articles, catégories, unités. Création rapide depuis une sélection seulement pour le profil autorisé.
2. **Articles** : bouton Créer, accès Importer, recherche et filtres. Créer demande surtout nom et catégorie ; code et valeurs héritées sont visibles. Clic ligne/bouton de référence ouvre le détail en lecture. Modifier et Archiver sont des actions explicites soumises aux gardes.
3. **Détail** : réutiliser `DocumentDrawer`, avec identité/références, prix autorisés, stock par dépôt et liens métier. Ajustements/mouvements exposent quantité signée, unité, coût/valeur/devise, motif complet, statut, provenance, auteur et lien comptable selon les droits. Les données non disponibles ne sont pas inventées. Un mouvement validé se corrige par opération traçable, pas par modification brute.
4. **Sélection** : page ou résultat filtré, nombre/portée explicites, état partiel, export du résultat complet distinct de l'export sélectionné. Bulk catalogue : catégorie et champs autorisés, activation/archivage et prix avec aperçu ; mêmes gardes unitaires, résultat par objet et relance sans doublon. Une sélection devenue masquée ne déclenche aucune mutation hors de la portée annoncée.
5. **Mobile/accessibilité** : cartes Articles/Dépôts, panneaux pleine largeur sur téléphone, contenu défilant et actions visibles, contrôles tactiles du design system, texte long lisible, clavier et retour de focus au vrai bouton initiateur. Les cases/boutons ne propagent pas le clic de ligne. Consulter conserve filtres, tri et page.
6. **Données** : clés de cache et lectures par société, pages serveur épuisées avant calcul/export. Changer de société ferme/réinitialise détails, éditions et sélections. Chargement, échec avec reprise et vide confirmé sont distincts ; un compteur indisponible n'affiche pas zéro.

L'ajout de pièces jointes natives à un article/mouvement n'est pas inclus : il nécessite un contrat documentaire supplémentaire. Les pièces source continuent d'exposer leurs pièces jointes existantes.

## Import

Réutiliser l'assistant CSV/XLSX, accessible depuis Articles avec son contexte. Le modèle correspond exactement au contrat serveur, avec code fourni facultatif (sinon série automatique), référence externe stable, nom, catégorie/unité, type et prix.

Le format numérique est déclaré. Un nombre invalide, ambigu ou non fini doit être rejeté avec ligne/colonne, pas converti en zéro. La normalisation commune doit être vérifiée aussi pour les autres entités qui utilisent le helper actuel, sans changer leurs règles métier de signe ou de validation par accident.

Les modes **Créer** et **Mettre à jour** sont explicites. Vérifier avant écriture : mapping, références connues, valeurs normalisées, doublons, compatibilité et droits. L'aperçu n'alloue pas de codes. Revalider à l'exécution pour traiter les changements intervenus après aperçu. Chaque lot a un identifiant de reprise ; son rejeu ne double pas les articles. Afficher le résultat par ligne et proposer les rejets. Le plan fixe des lots bornés et leur atomicité, annoncée dans l'interface.

La reprise de stock est une pièce d'ouverture/ajustement autorisée avec date, dépôt, quantité et coût. L'import catalogue ne contourne pas V53 et ne promet plus d'insérer un stock initial directement dans `items`.

## Validation et livraison

Ordre : corriger les risques de montants/lien article/archivage, puis référentiels et prix, puis détails/CRUD/bulk/mobile. Les migrations/API précèdent le frontend qui en dépend. Vérifier le contrat OpenAPI et les migrations jumelles, et effectuer les parcours dans les deux modes d'hébergement sur données fictives isolées.

Les critères d'acceptation sont les cases de la section 6 de l'audit 39 : concurrence de numérotation, imports décimaux et rejoués, cycle utilisateur complet, prix figés, stock et comptabilité, droits et changement de société, filtre/sélection/export, focus et quatre largeurs. Vérifier aussi l'absence de régression sur les garanties physiques/financières V166 et les documents concernés. Les nouvelles fonctions ne sont pas déclarées terminées sur la seule base d'un build ou des tests V166.

Les étapes de packaging et de déploiement portent sur le nouveau lot vérifié. L'autorisation de la bascule V166 précédente ne tient pas lieu de validation de cette nouvelle conception ni d'un nouveau déploiement.

## Limites du lot

Conversions d'unités/conditionnements, lots/séries/péremption, tarification commerciale multiple et changement de méthode comptable CMP vers FIFO restent hors périmètre. Leur nécessité dépend du pilote ; ils ne sont pas présentés comme des fonctions déjà disponibles.

## Complément de recherche — 30 novembre 2026

La [synthèse de recherche](<../../../reports/Prix matériels et réapprovisionnement.md>) et le complément de l'[audit 39](../../audit-erp/39-stocks-catalogue-parcours-et-references.md) précisent le besoin confirmé : **stock quantitatif et équipements confiés**. Cette conception reste une proposition à actualiser avant implémentation. L'exclusion générale des séries ci-dessus ne doit plus exclure l'identité interne obligatoire des équipements, leur série fabricant facultative et le journal de remise/réaffectation/restitution ; lots, péremption, sérialisation logistique complète et maintenance complète restent des extensions. Conserver `asset_code` et le lien éventuel à l'immobilisation, sans imposer une immobilisation à chaque matériel. Ajouter disponibilité sans double comptage et corrections du réapprovisionnement : projection commune par dépôt, couverture de `pending_approval`, prix manquant distinct de 0 XOF et génération/conversion atomiques à vérifier. Le choix de prix simples reste valable ; aucun moteur tarifaire avancé n'est réputé approuvé, aucun nouveau résultat de recette n'est établi.

## Fondations SAP — 30 novembre 2026

Le [rapport SAP](<../../../reports/SAP stocks production et maintenance.md>) et l’[audit 39](../../audit-erp/39-stocks-catalogue-parcours-et-references.md) précisent le socle proposé : catalogue unique, unité de base stable, société/dépôt/date et document/ligne source conservés, réservations et reliquats séparés du physique. Les limites sur conversions/séries ne doivent bloquer ni une future conversion explicite figée sur pièce ni l’identité individuelle des équipements confiés ; série fabricant et lien d’immobilisation restent facultatifs. Distinguer garde, état et disponibilité : l’affectation interdit la redistribution, pas nécessairement l’utilisation productive.

Production et Maintenance sont deux extensions indépendantes l’une de l’autre sur le même socle ; leur ordre de livraison sera décidé selon les priorités du pilote. Elles réutiliseront les mêmes règles de mouvement, coût, annulation et clôture historique, avec extension contrôlée des origines/types reconnus et sans écriture parallèle quantité/CMP. Préserver V166/V162. Le cadrage sectoriel précédera production, recettes, capacités ou coûts industriels ; maintenance complète et reconditionnement restent ultérieurs. Ce sont des contraintes de conception, sans nouveau schéma/API ici. Les prix simples restent choisis et cette proposition reste non approuvée ; aucun module ni nouveau test réussi n’est annoncé.
