# Architecture et contrats candidats
Date : 2026-12-13. Options à arbitrer ; aucun endpoint PP, schéma ou framework nouveau approuvé.

## Références officielles vérifiées
Sources SAP Learning consultées le 13 décembre 2026 ; cours sans millésime de release garanti :
- [Analyzing MRP](https://learning.sap.com/courses/exploring-end-to-end-business-processes-in-sap/analyzing-material-requirements-planning-mrp-_cf433b5f-83cf-4c45-a9f8-54c0e6ca0aa5) : besoins, stocks et réceptions alimentent le calcul ; les propositions internes peuvent être converties en ordres.
- [Processing Production Orders](https://learning.sap.com/courses/exploring-end-to-end-business-processes-in-sap/production-order-processing_b61dc067-bab8-461e-aa8a-2331d7d04bf4) : création, libération, sortie, confirmation et réception sont des étapes distinctes.

Adaptation QERP proposée : conserver les références de propositions lors de conversion ; ne pas supprimer la provenance. Distinguer réservation et consommation ; ne pas créer d'ordre ferme automatiquement. Réutiliser articles, unités et stock officiels, avec profil article/site PP complémentaire. Ces choix QERP viennent du kickoff, pas d'une copie des statuts SAP. La référence ASB et les procédés/mining nécessitent une étude officielle complémentaire avant extension de leurs lots.

## Options
Préférer l'extension des domaines existants aux services autonomes dupliquant stock/IAM/ledger. Le code actuel utilise Java/PostgreSQL et un profil Supabase : choisir explicitement les profils de livraison, couvrir leurs contrats et migrations correspondantes. Les calculs industriels autoritaires restent serveur ; l'interface ne décide pas seule de la disponibilité.
Créer les objets propres à PP seulement après recherche SIS et Gate B : versions productives, demandes/MPS, runs MRP immuables, propositions, ordres/opérations/confirmations et bilans. Ne pas rebaptiser les campagnes d'inventaire en campagnes industrielles.
SIS : propriétaire des ressources, calendriers et capacités communs ; disponibilité externe UNKNOWN jusqu'à preuve. Aucun nouveau registre ou identifiant commun inventé.

## Contrats logiques à qualifier
Enveloppe proposée : tenant/site vérifiés serveur, identifiant métier, version attendue, référence de source, horodatage UTC/fuseau site, quantité décimale/unité, correlationId, clé d'idempotence, état et motif.
| Producteur → consommateur | Contenu | Invariant |
|---|---|---|
| Inventory → PP | Stocks éligibles, engagements, réceptions datées, lots | Périmètre et unité explicites, aucun stock compté deux fois |
| PP → Inventory | Réserver, consommer, retourner, réceptionner | Effet unique et compensation liée ; stock tenu par Inventory |
| PP → Procurement | Proposition acceptée et demande source | Conversion contrôlée et traçable, sans DA doublonnée |
| SIS/EAM → PP | Capacité et union d'indisponibilités versionnées | UNKNOWN ne vaut pas disponible ; PP ne modifie pas un OT |
| PP ↔ MES | Ordre/version et confirmations | Déduplication, rejet version obsolète, échecs partiels visibles |
| PP → Finance | Matières/activités, coût/WIP/settlement | Une écriture officielle et rapprochement ; clôtures distinctes |
| Quality → PP | Décision et portée lot/ordre | Éligibilité explicitement vérifiée |
| Downtime/Fleet → PP | Arrêts/activités selon contrat | Pas de double retrait de capacité ni de pilotage OT |

Atomicité à décider : transaction unique dans le périmètre PostgreSQL commun, ou événements durables/compensation si frontière externe. Aucun mécanisme distribué existant déclaré acquis. Associer chaque effet externe à sa référence officielle ; un timeout ne doit pas déclencher une seconde consommation.
MRP : demande article/site/date, explosion versionnée, lots/délais/calendriers, stocks engagés et prévisions consommées une seule fois. Pas de réutilisation telle quelle de V180 qui régénère des propositions achats temporaires.
Scheduling : validation serveur matières/capacité/fenêtres, concurrence optimiste à définir, simulation sans écriture officielle, publication immutable et séparation préparateur/approbateur.
Sécurité : réutiliser IAM/RLS ; contrôler tenant, site, permissions négatives et SoD. Qualifier tous les champs SQL des RPC ; couvrir les deux transports retenus. Les caches PP et exports devront suivre tenant et filtres, sans troncature.

