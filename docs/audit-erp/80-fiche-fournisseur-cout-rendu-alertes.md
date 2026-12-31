# 80. Fiche fournisseur, coût rendu avant commande, alertes d'achat

**État : 30/12/2026. V623 et V624 écrites, branche locale `module/achats-fiche-cout-alertes`, pas en production.** Lot 5 du périmètre MVP Achats et fournisseurs.

## Constat avant le lot

| Sujet | Avant |
|---|---|
| Fournisseur | Solde, commandes, dossiers, factures, règlements et documents répartis sur six écrans |
| Coût rendu | Connu seulement après la réception dans un dossier d'import |
| Pièce obligatoire | Son absence n'apparaissait qu'au dédouanement, quand elle bloquait déjà |
| Retards et échéances | Visibles seulement en ouvrant les listes |

## Fiche fournisseur

`supplier_overview(fournisseur)`, lue avec les droits de la personne. Adresse : `/suppliers?supplier=<id>&section=<onglet>`.

| Onglet | Contenu | Visible si |
|---|---|---|
| Résumé | Solde net, échu, commandes ouvertes, délai moyen, livraisons à l'heure, identité, conditions, banque masquée | toujours |
| Articles et prix | Tarif du fournisseur ; un prix à 0 reste « à confirmer » | droit et module Approvisionnement |
| Commandes, Dossiers d'import | Chaque ligne mène à la pièce | droit et module Approvisionnement |
| Factures, Règlements | Chaque ligne mène à la facture | droit et module Fournisseurs |
| Documents | Pièces jointes du fournisseur et de ses pièces | toujours |
| Historique | Changements sensibles | `suppliers.verify_bank` ou `suppliers.delete` |

Une partie sans droit vaut « non disponible », jamais zéro. Les listes sont bornées et le disent ; les totaux portent sur tout.

## Coût rendu avant commande

`landed_cost_estimate` reprend les règles de frais de la société, les taux de douane et la catégorie TEC des articles. Elle n'écrit rien.

- L'Incoterm retire les frais que le fournisseur paie déjà (`import_settings.estimate_follow_incoterm`, désactivable).
- Un élément manquant (pays, taux, catégorie, poids, volume, cours) est nommé et l'estimation s'affiche « incomplète ».
- La TVA récupérable n'entre pas dans le coût rendu.
- **Limite** : l'estimation d'un dossier d'import (V132) ne tient pas compte de l'Incoterm. Les deux montants peuvent donc différer.
- Les taux de douane de référence ne sont pas validés par un déclarant.

## Alertes dans la cloche

`qerp_jobs.purchasing_alert_tick()`, toutes les dix minutes : `PurchasingAlertScheduler` sur site, pg_cron dans le nuage. Modèle V601 : une alerte par cause, fermée avec elle, avec un lien vers la pièce.

| Alerte | Réglage par société | Départ |
|---|---|---|
| Commande en retard | `procurement_settings.alert_late_orders` | activée |
| Expédition en retard ou repoussée | `alert_late_shipments` | activée |
| Pièce obligatoire manquante avant l'arrivée | `alert_missing_document_days`, vide = coupée | 7 jours |
| Facture à échéance, puis échue | `ap_general_settings.alert_due_days`, vide = coupée | 3 jours |

`alerts_since` évite une rafale à la mise en service : les retards plus anciens restent dans les listes.

## Standards de la Maintenance appliqués

Demande du propriétaire, 30/12/2026. Source : `QERP-audits/standards-eam.md`, confirmée à jour par la session EAM.

- Le bouton Retour ferme la pièce ouverte ; un clic sur la ligne l'ouvre.
- Un onglet sans droit n'existe pas ; le résumé dit pourquoi la partie manque.
- Réglages d'alertes : une carte par module, enregistrée seule, sans toucher aux autres réglages. Le droit manquant est écrit.
- Quitter une carte modifiée demande confirmation. Les onglets des Paramètres fournisseurs ont une adresse (`?tab=`).
- Contrôles à 390, 768 et 1440 px, et WCAG 2.0 à 2.2 (A et AA) sur la fiche.

- Une erreur de lecture affiche le message de la base et « Réessayer », sur la fiche et sur le coût rendu.
- Coût rendu : calcul de la base, saisie non bloquée, montant grisé tant qu'il ne correspond pas à la saisie, manques écrits.

Écarts restants :

| Règle EAM | État |
|---|---|
| Menu « Disposition » des tableaux | Non repris : il exige le module Maintenance actif |
| `request_id` et `expected_version` à l'écriture | Non repris sur les cartes d'alertes : la dernière saisie l'emporte, comme dans les autres réglages d'achat |
| « Jamais de valeur imposée » | Les alertes démarrent activées (7 et 3 jours), modifiables et désactivables ; choix à confirmer par le propriétaire |

## Preuves

`FicheCoutRenduAlertesAchatsIT`, `tests/e2e/achats-fiche-cout.spec.ts`, parcours `167-achats-fiche-cout-alertes`.
