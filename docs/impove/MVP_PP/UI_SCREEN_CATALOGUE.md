# Catalogue candidat des écrans PP

Pour les parcours réellement disponibles, les autorisations et la configuration, voir le [Guide utilisateur Production](GUIDE_UTILISATEUR_PRODUCTION.md). Le tableau ci-dessous garde le périmètre candidat historique.

## État local au 14 décembre 2026

Le tableau candidat ci-dessous est historique. Production possède six vues selon le standard QERP : tableau de bord, transactions de validation, données de base, rapports, contrôle et paramètres. Les données de base regroupent nomenclatures, sites, postes Maintenance rattachés et gammes en brouillon ; les rapports présentent les besoins composants et les temps des gammes ; Contrôle donne accès aux historiques des nomenclatures, gammes et postes. Voir [VS-01](LIVRAISON_VS01_ETAPE4.md) et [VS-02, étapes 1 et 2](LIVRAISON_VS02_ETAPES1_2.md). Les autres capacités restent candidates.

## Local update - 2026-12-16

The standard Navbar remains unchanged. **Production > Reports > Master Schedule** now lists published demand, its version, unit, and source trace; **Production forecasts** keeps import, simulation, and publication. The current list versions each demand bucket individually. A single atomic release of every bucket remains open in VS-03. See [VS-03](VS_03_PREVISIONS.md).

## Catalogue cible historique
État du cadrage initial, conservé pour traçabilité : les écrans n’étaient alors pas implémentés. L’état réellement livré est décrit ci-dessus ; aucun choix de bibliothèque Gantt n’est effectué par cet incrément.
Réutilisation constatée : src/components/PageShell.tsx:26, PageHeader.tsx:4, composants ui, EmptyState et DataTableControls présents. Réutilisation à qualifier par écran, sans nouveau Design System.

| Espace | Écrans et actions | Parcours | Mobile |
|---|---|---|---|
| Overview | Alertes, besoins, ordres et progression du périmètre sélectionné | Tous | Cartes et liens |
| Engineering | Articles/sites, BOM hiérarchiques, gammes/recettes, versions et approbation | VS-01/02 | Consultation et actions ciblées |
| Planning | Grille demande/période, import et provenance, MPS versionné | VS-03 | Agenda et détail |
| MRP | Paramètres du run, progression, exceptions, stock/besoins, propositions | VS-04 | Consultation et exceptions |
| Scheduling | Ressources/ordres/opérations, capacité, alertes, dépendances, fix/unfix, fenêtres EAM, versions | VS-05/11 | Agenda ; alternative clavier aux gestes |
| Material cockpit | Disponibilité datée par ordre/opération/matière, origine et criticité | VS-07 | Liste de préparation |
| Manufacturing | Ordres, conversion, lancement, suspension, annulation, clôtures et historique | VS-06/07/10 | Détail et actions autorisées |
| Transactions | Consommations/retours, confirmations partielles/finales, rebuts, réceptions et compensations | VS-08/09 | Saisie opérationnelle |
| Costing | Prévu/réel, WIP, écarts et rapprochement Finance | VS-10 | Lecture |
| Mining | Campagnes, flux, mesures humide/sec, bilan et corrections | VS-12/13 | Mesures et consultation |
| Reporting | Traçabilité, plan/réel, intégrations et exceptions | VS-09/14 | Synthèses |
| Settings métier | Paramètres industriels ; administration globale dans Core | Transverse | Consultation adaptée |

Tous les écrans : loading/empty/error distincts, reprise explicite, permissions serveur, tenant/site visibles, filtres persistants, traduction et formats selon baseline I18N, clavier et focus restauré après dialogue.
Héritage affiché : numéro serveur, catégorie/unité/dépôt source, version approuvée, demande et document d'origine. Ne jamais recopier silencieusement le prévu dans le réalisé.
Desktop : panneaux Gantt synchronisés. Tablette : panneaux adaptés. Licences, virtualisation, accessibilité et performance doivent être prouvées dans un PoC ultérieurement autorisé.



## Mise a jour VS-03 - programme directeur

Sous **Production > Rapports > Programme directeur**, l'historique des buckets publies reste pagine et ouvre les references sources a la demande. Dans un instantane MPS, le detail de chaque bucket charge ses references et lignes de vente retenues a la demande. La section d'instantanes MPS regroupe tous les buckets deja publies pour la prevision choisie. Le resume indique le nombre attendu et publie; une couverture partielle est signalee. L'approbation n'existe pas a cette etape et aucun MRP ni ordre n'est lance. Le bouton de creation est active seulement pour le droit de gestion Production.
