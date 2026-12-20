# VS-01 — Nomenclatures de fabrication : conception candidate
Date : 2026-12-13. WP-02 / VS-01. Gate A documentaire ; Gate B NOT_GRANTED.
PP non implémenté, confirmé par l'utilisateur. Ce document propose un comportement à approuver ; il ne restitue pas les conditions STR originales manquantes.
Référence du code lu : e4fb23f19660165a69ec11ad1e9d3b10ee00537a sur wip/codex-2026-12-10.

## Résultat utilisateur visé
Depuis Engineering, sélectionner un article existant, préparer sa nomenclature, vérifier les quantités et dépendances, puis obtenir une version approuvée et traçable. La préparation ne génère aucun ordre ni mouvement de stock.
VS-01 livre la structure matière. La version productive complète associant gamme/recette reste VS-02 ; le MRP daté et ses propositions restent VS-04. Une BOM approuvée seule ne rend pas un produit fabricable.

## Référence officielle et adaptation
[SAP Learning — Managing Master Data and Product Cost Calculation](https://learning.sap.com/courses/exploring-end-to-end-business-processes-in-sap/managing-master-data-and-product-cost-calculation_bd3f3034-0653-40dd-95e8-54770a312636), consulté le 13 décembre 2026 : une nomenclature comprend un en-tête et les composants nécessaires au produit ; les données de production s'inscrivent dans un contexte de site.
Adaptation proposée : utiliser les identifiants articles/unités QERP, sans nouveau catalogue ; conserver la filiation de chaque révision ; refuser une sélection productive ambiguë. Ne pas reprendre les codes de catégories SAP ni supposer que les types QERP stock/non_stock/service ont la même signification. Les variantes et coproduits restent P1 du kickoff ; leurs décisions ne sont pas anticipées ici.

## Réutilisation vérifiée et limites
| Élément | Preuve locale | Traitement proposé |
|---|---|---|
| Identité article et mode acheté/fabriqué/mixte | V167__inventory_catalog.sql:53 et ItemCatalogueForm.tsx:121 | Référence à items, aucun doublon |
| Unités et précision 0 à 9 | V167__inventory_catalog.sql:18 | Référence inventory_units ; précision de saisie distincte de précision du calcul |
| Valeurs par catégorie | V167__inventory_catalog.sql:39 et :438 | Lire les valeurs existantes ; afficher leur origine ; ne pas modifier le catalogue depuis la BOM |
| Lecture catalogue par tenant | src/hooks/use-inventory-catalog.ts:60 | Reprendre le contrat de scope ; vérifier les permissions de lecture nécessaires aux auteurs PP |
| Compteurs serveur | V22__numerotation_des_factures.sql:45 ; V40__numerotation_des_documents_ventes.sql:179 | Mécanisme à étendre via Core après validation ; fonctions ventes limitées à leurs types |
| Décimaux exacts API | services/api/src/main/java/com/quoreich/qerp/platform/ExactJsonPayload.java:14 | Réutiliser désérialisation exacte ; chaînes décimales pour échange UI |
| Workflow protégé | V116__ecritures_reservees_aux_droits.sql:141 | Adapter le workflow commun ; ses règles d'approbation BOM restent à qualifier |
| Garde article utilisé | V167__inventory_catalog.sql:137 et :466 | Prendre en compte les nouvelles références PP avant activation ; vérifier définition courante |
Les recherches statiques de site industriel et de conversion d'unité n'ont pas identifié de contrat réutilisable. Ce constat est borné aux migrations recherchées, pas une preuve d'absence dans SIS externe.

## Modèle logique proposé, aucun DDL approuvé
| Objet | Données minimales candidates | Contrôle |
|---|---|---|
| Identité de nomenclature | identifiant serveur, tenant, référence serveur, article produit, référence de site canonique | Site accessible et article du même tenant |
| Révision | identifiant, numéro de révision serveur, parent/source, quantité de base, unité produit, dates de validité, statut, jeton de concurrence | Base strictement positive ; source conservée |
| Ligne | identifiant stable, position, article composant, quantité, unité, révision enfant explicitement référencée si décomposition | Quantité positive ; même tenant ; pas de cycle |
| Décision d'approbation | auteur, approbateur, dates, motif, empreinte du contenu soumis, référence workflow | Décision appliquée à la version soumise, pas au dernier brouillon mutable |
| Journal | action, acteur, source, avant/après pertinent, correlationId | Écriture serveur et conservation de l'historique |

Les noms de tables, le schéma, les numéros de migrations et les codes de permission ne sont pas réservés. Les références croisées doivent empêcher les liens inter-tenant au niveau base en plus des contrôles API.
Site et dépôt restent distincts : le site est une référence canonique à résoudre avec Core/SIS. Aucun site fictif ni substitution warehouse_id/site_id.
La BOM ne porte ni stock disponible ni prix faisant autorité ; ces données appartiennent à Inventory/Finance.

## Cycle proposé et concurrence
États candidats : brouillon → soumis → approuvé ; soumis → rejeté → brouillon. Le rejet et le retrait conservent auteur et motif. La terminologie finale doit suivre Core et les sources originales.
Soumettre gèle le contenu évalué. L'approbation revérifie tenant, droits, SoD, références actives et graphe applicable. Une approbation concurrente doit échouer si le contenu a changé.
Une révision approuvée est immuable. « Réviser » crée un brouillon lié à sa source ; aucune modification rétroactive des ordres futurs déjà photographiés.
Proposition de sélection : une seule révision approuvée applicable par produit/site/date dans ce premier lot ; chevauchement refusé. Des alternatives explicites pourront être ajoutées en P1 après décision métier.
Les intervalles candidats sont [début inclus, fin exclue[ dans le calendrier du site, avec fin ouverte possible. Ce choix doit être validé ; ne pas le déduire implicitement d'un horodatage UTC.
Utiliser un jeton de concurrence à chaque mutation. Pour les approbations affectant le même graphe, sérialiser les décisions pertinentes ou utiliser une transaction sérialisable avec conflit exposé ; deux approbations croisées ne doivent pas contourner la détection de cycle.
Préserver l'idempotence des créations/approbations : une réponse réseau perdue ne doit pas créer une seconde révision. Les reprises automatiques de mutation ne remplacent pas ce contrat.

## Quantités et explosion de contrôle
Pour une ligne : quantité composant = quantité demandée du parent / quantité de base du parent × quantité de ligne. Répéter le calcul sur chaque chemin.
Conserver les contributions par chemin avant agrégation. Un composant partagé entre deux branches n'est pas un cycle. Détecter les cycles sur le chemin courant et rendre le chemin fautif lisible.
Proposition initiale : quantités dans l'unité de base de l'article. Toute unité différente exige une conversion validée ; en son absence, refus explicite. Ne jamais appliquer un facteur 1 par défaut.
Calcul en décimal exact, pas en flottant binaire JavaScript. Ne pas arrondir à chaque niveau. La règle d'arrondi finale, les unités indivisibles et les tolérances doivent être approuvées avant codage.
L'explosion de contrôle est une lecture explicative. Elle ne calcule pas de besoin net, ne consomme pas de prévisions, ne réserve pas de stock et ne promet pas une date de fabrication.
Cas du kickoff : P contient 2 A et 3 B ; A contient 4 C ; B contient 2 C, toutes bases 1 unité. Pour 100 P, contributions C = 800 + 600 = 1400 unités. Le total est pertinent parce qu'il s'agit du même composant et de la même unité ; ne pas additionner des matières hétérogènes.
Version enfant : proposition de référence explicite à une révision approuvée, conservée à la soumission. Si elle n'est pas applicable à la date étudiée, exposer une exception ; ne pas choisir silencieusement une autre révision. Cette politique doit être rapprochée de VS-02/04.

## Contrats d'actions, sans routes physiques imposées
| Action logique | Entrée | Sortie/effet |
|---|---|---|
| Lister | tenant résolu serveur, site autorisé, filtres, pagination stable | Révisions visibles, état et prochaine page |
| Lire | identifiant, version attendue facultative | En-tête, lignes, origine et actions permises |
| Créer brouillon | produit/site, base, lignes, clé idempotence | Identifiants et référence attribués serveur |
| Modifier brouillon | révision, jeton attendu, changement explicite | Nouveau jeton ; conflit si périmé |
| Copier/réviser | révision source accessible, clé idempotence | Nouveau brouillon et lien de provenance |
| Vérifier | révision, date, quantité demandée | Exceptions et contributions détaillées sans effet stock |
| Soumettre/rejeter/approuver | révision, jeton attendu, motif selon action, clé idempotence | Décision auditée et état serveur |

Les champs acteur, tenant effectif, numéro, approbateur et statut ne sont pas librement assignables par le client. Rejet des attributs inconnus, erreurs structurées traduisibles, pas de succès partiel silencieux sur une BOM.
Le profil Java/Supabase doit être arrêté et couvert par le même contrat. Un utilisateur PP lecteur doit pouvoir sélectionner les articles autorisés sans recevoir les droits de modification Inventory.

## Parcours UI
Liste avec filtres produit/site/statut et version. Détail avec en-tête, arborescence matière, contributions calculées, historique et actions autorisées.
Création : article choisi dans le catalogue, unité héritée affichée, quantité de base explicite, référence serveur affichée après enregistrement. Un composant existant se choisit ; son code, son unité et son libellé ne se ressaisissent pas.
En cas d'article manquant, proposer le parcours catalogue existant aux seuls utilisateurs habilités, puis revenir au brouillon ; pas de création implicite par libellé.
Arbre navigable au clavier, alternative en liste et accès mobile au détail. Champs quantités respectant la locale avec transmission exacte. Les erreurs affichent ligne et cause ; les dialogues rendent le focus à l'action initiale.
Clés de cache incluant tenant/site/révision/transport/filtres. Les exports, s'ils sont retenus, suivent le scope visible et parcourent toutes les pages.
Aucune simulation d'approbation dans le frontend. Le serveur reste autoritaire après chaque action.

## Travaux proposés après autorisation
1. Résoudre les décisions bloquantes et rapprocher les exigences originales.
2. Étendre les contrats Core/Inventory nécessaires : site, permissions, numérotation, unités, protection des articles utilisés.
3. Ajouter le stockage et les contrôles métier de BOM, RLS, concurrence, approbation et idempotence.
4. Exposer les actions via les profils retenus et synchroniser les contrats API.
5. Livrer liste/détail/arbre/édition et workflows avec I18N et accessibilité.
6. Exécuter les cas de VS_01_GOLDEN_CASES.csv sur PostgreSQL et interfaces pertinentes ; puis non-régression Inventory/Core.
7. Revue métier indépendante. Aucun passage automatique à VS-02 ou au déploiement.

## Sortie de conception et DoR
Conception candidate documentée ; DoR non satisfait tant que les sources, site, unités, politique versions, Core et Gate B ne sont pas résolus.
Voir VS_01_DECISIONS.md. Aucun test exécuté et aucune implémentation créée dans cette passe.

