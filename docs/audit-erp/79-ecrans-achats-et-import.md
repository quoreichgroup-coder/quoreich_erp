# 79. Écrans Achats et import

**État : 30/12/2026. Écrans et V619 écrits, branche locale `module/achats-ecrans`, pas en production.** Lot 4 du périmètre MVP Achats et fournisseurs.

## Constat avant le lot

| Sujet | Avant |
|---|---|
| Listes | Tableaux sans recherche, sans tri ni pages ; un export pour tous les onglets, faux sur « Dossiers d'import » |
| Adresse | Un rechargement ramenait aux demandes d'achat ; un lien vers une commande n'ouvrait pas la commande |
| Détail | Fenêtres au centre ; dossier d'import affiché sous la liste, sur une seule longue page |
| Tableau de bord | Textes anglais ; les « demandes en attente » étaient des brouillons ; les totaux comptaient brouillons et annulations |
| Dossiers d'import | Ni origine, ni départ ; aucun filtre sur les retards |

## Après

| Sujet | Règle |
|---|---|
| Listes | Socle commun (`LedgerList`) : recherche sans accent, tri, filtres, 15 lignes par page, export des lignes affichées, total |
| Adresse | `?tab=` pour l'onglet ; `pr`, `po`, `gr`, `return`, `rfq` ou `file` pour la pièce ouverte ; `view` et `section` pour l'import |
| Pièce introuvable | Un message le dit ; la liste reste utilisable |
| Panneaux | Pièce, dossier et saisie en panneau ; motif et décision courte en fenêtre |
| Saisie en cours | Fermer un formulaire modifié demande confirmation ; dans un dossier, elle survit au changement d'onglet |
| Sélection | Une pièce masquée par la recherche ou un filtre quitte la sélection |
| Vues d'import | Tous, en transit, en retard, à dédouaner, frais à répartir, terminés : chaque compteur filtre la liste |
| Dossier d'import | Étapes et prochaine action toujours en haut ; onglets Résumé, Commandes et marchandises, Suivi, Coûts et douane, Documents |
| Pièces jointes | Un fichier se glisse dans la zone, dans tous les modules |
| Tableau de bord | Demandes « en approbation » ; brouillons, rejets et annulations exclus des valeurs ; une pièce s'ouvre dans Transactions |
| Comptabilisation | Onglet de Transactions, comme dans les autres modules |

## Date de départ (V619)

`shipment_tracking_status` donne `departure_date` et `departure_class`. L'ordre est : premier départ réel, dernière estimation, dernière prévision, puis `import_files.etd`. Le premier départ réel compte, car un transbordement repart plus tard. L'écran écrit « Estimé » ou « Prévu » sous une date qui n'est pas réelle.

## Hors du lot

- L'onglet « Réapprovisionnement » garde sa présentation : il est partagé avec Stocks.
- Les alertes de documents manquants, l'estimation du coût rendu et la fiche 360° du fournisseur sont dans le lot 5.
- Le suivi des expéditions à l'export ira dans Ventes.

## Preuves

`SuiviExpeditionsIT`, `achats-listes.test.ts`, `tests/e2e/achats-ecrans.spec.ts` (téléphone et bureau), parcours 20, 25, 30, 103 et 105.
