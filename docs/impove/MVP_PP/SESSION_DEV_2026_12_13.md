# Session de développement PP du 13 au 14 décembre 2026

Demande utilisateur : poursuivre le développement jusqu'à 01 h 00 GMT. Périmètre de travail : branche locale et environnements jetables ; conserver `main`, le cloud et les données de démonstration utilisateur.

## Ordre de travail

1. Terminer la qualification VS-01 : validation d'entrée, concurrence, idempotence, sécurité, révisions et références enfants.
2. Corriger les écarts démontrés avec des régressions ciblées et des migrations jumelles.
3. Rendre la recette utilisateur plus claire : erreurs, chargement, provenance, révisions et circuit d'approbation ; conserver les traductions français/anglais.
4. Qualifier le transport Java et les parcours réels de préparation/approbation sur le jeu synthétique.
5. Préparer le dossier de la prochaine tranche Engineering (VS-02) avec les références ERP officielles et les limites SIS connues. Ne pas inventer les conditions STR manquantes ni annoncer une acceptation métier automatique.

Le frontend utilisateur sur 8088 ne doit pas être arrêté pour reconstruire un schéma. Une base de qualification distincte sera utilisée pour les reconstructions et les courses concurrentes.

## Références vérifiées pendant la session

- [SAP Learning — Identifying BOM types](https://learning.sap.com/courses/s-4hana-peo-foundational-setup-and-basic-processes/identifying-bom-types_bd7e5a02-3277-48a8-b961-904bf4a04fb8) : dans le modèle versionné, une version libérée ne se modifie plus ; une modification produit une autre version.
- [SAP Help — Validity period](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/5e23dc8fe9be4fd496f8ab556667ea05/2b05c453f57eb44ce10000000a174cb4.html?locale=en-) : l'effectivité temporelle distingue les états historiques de la nomenclature.

Adaptation QERP : conserver le circuit propre au MVP (brouillon, soumis, approuvé, rejeté), une filiation de révision, un contenu approuvé immuable et une effectivité explicite. Une nouvelle révision doit provenir d'une version approuvée et ne doit pas créer des branches concurrentes implicites. Ces règles locales complètent la conception VS-01 ; elles ne reproduisent ni les objets SAP ni ses codes de statut.

## Point de départ vérifié

- Aperçu local 8088 → API Java 25 sur 8098 → base jetable sur 55438.
- 224 migrations appliquées, 18 contrôles SQL réussis.
- Connexion préparateur et calcul 1400 vérifiés dans le navigateur.
- Compilation Java réussie ; TypeScript sans émission réussi.
- Production non déployé au cloud.

Les résultats supplémentaires et les limites seront consignés au fil de la session.

## Resultat de la session

Voir LIVRAISON_VS01_ETAPE4.md : navigation standard a six vues, remplacement controle approuve par l’utilisateur, 229 migrations sur reconstruction propre, 72 controles SQL, 7 scenarios de concurrence, 13 scenarios HTTP, 62 tests Java (1 ignore), 66 tests frontend cibles. Le navigateur confirme le calcul exact et la conservation des liens sur un changement de base. La verification OpenAPI/client et la parite des 171 paires de migrations passent.

L’API de demonstration a ete redemarree pour charger les correctifs et le controleur Maintenance repris de main. Sa sante, la connexion locale et la lecture PP ont ete verifies apres redemarrage. Les donnees utilisateur de la demonstration n’ont pas ete reinitialisees. La preparation VS-02 est dans VS_02_PREPARATION.md ; ses dependances de ressources et sources normatives restent ouvertes.
