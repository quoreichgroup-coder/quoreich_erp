# QUOREICH ERP — Audit des processus métier (14 novembre 2026)

Audit fonctionnel, métier, technique et documentaire demandé par le propriétaire. Les constats du 14 novembre sont
conservés comme historique. Les corrections réalisées depuis et les étapes restantes sont consolidées dans
[le bilan des lots et écarts](28-bilan-lots-et-ecarts.md) ; ne pas relancer un écart ancien sans vérifier ce bilan et le code.

## Méthode et niveau de preuve

L'existant a été inspecté **dans son implémentation réelle**, pas d'après les menus :

| Source | Ce qui a été lu ou exécuté |
|---|---|
| Base de données | Copie des données réelles `qerp_reel` (V41, identique à Supabase par les migrations jumelles) : 135 tables, déclencheurs, fonctions, politiques RLS, droits, index uniques |
| Sondes d'écriture | 18 essais d'écriture en tant qu'**utilisateur « Lecteur »** (rôle `viewer`) de deux sociétés, chacun dans une transaction **annulée** (ROLLBACK) : rien n'a été modifié. Référencés **[S1]…[S18]** |
| Code | 112 pages React, hooks, API Java (`services/api`, paquets `customer`, `invoice`, `accounting`, `analytics`, `authorization`) |
| Tests exécutés (session du 14 nov.) | Java 128 tests verts ; parcours nuage 13/13 ; parcours sur site 2/2 ; Vitest 450 tests |

Légende utilisée dans tous les livrables :

- ✅ **Implémenté et prouvé** par un test exécuté (IT Java ou parcours de bout en bout).
- 🟢 **Implémenté**, vérifié par lecture du code, sans test de bout en bout.
- 🟡 **Partiel** : existe mais incomplet ou contournable.
- 🔴 **Défectueux** : existe mais produit un résultat faux ou ne peut pas fonctionner.
- ⚪ **Absent**.
- 🧮 **À valider par un expert-comptable / fiscaliste** (règle propre au pays).

## Livrables

Dernière revue Stocks : [39 — catalogue, parcours et références](39-stocks-catalogue-parcours-et-references.md), le 30 novembre 2026. V166 est déployée localement ; des écarts fonctionnels supplémentaires restent à corriger avant déclaration de stabilité. Les constats et résultats des livrables antérieurs restent datés de leurs propres revues.

| # | Fichier | Contenu |
|---|---|---|
| 01 | [01-cartographie-processus.md](01-cartographie-processus.md) | Modules, processus, dépendances, ce qui est réel ou simulé |
| 02 | [02-analyse-des-ecarts.md](02-analyse-des-ecarts.md) | Tableau des écarts : module, processus, problème, impact, gravité, priorité |
| 03 | [03-regles-metier.md](03-regles-metier.md) | Règles métier testables, état actuel de chacune |
| 04 | [04-cycle-de-vie-des-documents.md](04-cycle-de-vie-des-documents.md) | Pièces : source, statuts, approbation, impact stock et comptable, pièce suivante |
| 05 | [05-integration-comptable.md](05-integration-comptable.md) | Événement → débit / crédit, d'après le paramétrage réel |
| 06 | [06-plan-ui-ux.md](06-plan-ui-ux.md) | Écrans, formulaires, navigation |
| 07 | [07-revue-architecture-technique.md](07-revue-architecture-technique.md) | Architecture, sécurité, transactions, intégrations |
| 08 | [08-plan-de-tests-e2e.md](08-plan-de-tests-e2e.md) | Scénarios, données, résultats attendus, preuves |
| 09 | [09-feuille-de-route.md](09-feuille-de-route.md) | Recommandations classées P0 → P3, plan progressif |
| 10 | [10-inventaire-ventes-clients.md](10-inventaire-ventes-clients.md) | CRUD et actions groupées, écran par écran, ventes et comptes clients |
| 30 | [30-documents-modeles-et-archives.md](30-documents-modeles-et-archives.md) | Modèles versionnés et éditions de factures archivées |
| 31 | [31-relances-clients-executees.md](31-relances-clients-executees.md) | Relances manuelles par courriel, aperçu, historique et idempotence |
| 11 | [11-stocks-achats-international.md](11-stocks-achats-international.md) | Stocks, réapprovisionnement, inventaires, achats et achats internationaux comparés aux références ; lots S / R / A / I proposés |
| 12 | [12-plan-comptable-multi-referentiels.md](12-plan-comptable-multi-referentiels.md) | Plan comptable multi-référentiels : audit de l'existant, diagnostic ROXGOLD, architecture, modèle de données, droits et rôles, écrans, plan PC-0 à PC-6 |
| 13 | [13-tresorerie-reglements.md](13-tresorerie-reglements.md) | Trésorerie reliée aux règlements (lot T1, V70) : audit, références SAP / Sage / SYSCOHADA, livré, restant |
| 14 | [14-factures-fournisseurs-lignes.md](14-factures-fournisseurs-lignes.md) | Factures fournisseurs à lignes, 3 voies ligne à ligne, factures non parvenues 408 (lot A4, V72) |
| 15 | [15-controle-budgetaire.md](15-controle-budgetaire.md) | Contrôle budgétaire : engagé / réalisé / disponible, cycle de vie du budget (lot B1, V73) ; pré-engagement des demandes, budgets par section, Contrôle et Prévisions (lot B2, V77) ; sections par ligne, prévisions saisies, import / export, droits (V78) ; revue complète, scénarios, rapports (V79) |
| 16 | [16-immobilisations.md](16-immobilisations.md) | Immobilisations : amortissements, cessions SYSCOHADA (lot F1, V75) |
| 19 | [19-impressions-actions-groupees-mvp.md](19-impressions-actions-groupees-mvp.md) | Impression des pièces (PDF / Excel), exports de listes, actions groupées dans le cœur ; écarts restants pour le MVP |
| 20 | [20-comptabilisation-parametrable-par-module.md](20-comptabilisation-parametrable-par-module.md) | Comptabilisation paramétrable par module : jeux de comptes client / fournisseur / article (SAP OBYC, Sage 300, X3), plan du lot V105 |
| 21 | [21-ecrans-de-controle-et-parametres-reels.md](21-ecrans-de-controle-et-parametres-reels.md) | Lot 3 : contrôle du grand livre, limites et audit de trésorerie, rapports et seuils d'approbation réels ; écritures directes fermées (V106–V108) |
| 22 | [22-notes-de-frais.md](22-notes-de-frais.md) | Lot 4 — notes de frais : catégories, règles, approbation, comptabilisation, remboursement ; avances, barèmes, devises, justificatifs (V109–V112) |
| 23 | [23-projets.md](23-projets.md) | Lot 4 — projets : projet = section analytique, budget par compte, réalisé et engagé lus dans la comptabilité (V111) |
| 24 | [24-conformite-et-risques.md](24-conformite-et-risques.md) | Lot 4 — conformité (référentiels, contrôles testés, constats) et risques (registre, évaluations inhérent / résiduel, appétence, actions) (V113) |
| 25 | [25-jumeau-sur-site.md](25-jumeau-sur-site.md) | Jumeau sur site : API Java pour tous les modules (socle commun, méthode, avancement module par module) |
| 26 | [26-identite-sur-site.md](26-identite-sur-site.md) | Identité sur site : connexion par l'API Java (protocole supabase-js), comptes repris avec leur mot de passe (V114, DEC-07) |
| 27 | [27-balayage-360.md](27-balayage-360.md) | Balayage 360 : données de démonstration, valeurs codées en dur, commandes sans effet ; corrections et restes (V119) |
| 28 | [28-bilan-lots-et-ecarts.md](28-bilan-lots-et-ecarts.md) | Bilan vérifié : lots du plan, écarts G-01 à G-51, standard des modules ; ordre de la suite |
| 38 | [38-stocks-stabilisation.md](38-stocks-stabilisation.md) | V166 : intégrité des stocks, coûts, clôtures historiques, preuves techniques et déploiement local |
| 39 | [39-stocks-catalogue-parcours-et-references.md](39-stocks-catalogue-parcours-et-references.md) | Audit complémentaire Stocks : écarts du catalogue/import/ventes, références SAP/Sage/Odoo, prix MVP retenus, cible CRUD/panneaux/actions groupées/mobile et recette à exécuter |
| 42 | [42-reprise-fixe-immobilisations.md](42-reprise-fixe-immobilisations.md) | Reprise Immobilisations : confidentialité serveur, mouvements, import initial, preuves de validation et dépendances restantes avant livraison |

## Synthèse pour la direction

**Ce qui tient :** l'isolation entre sociétés au niveau des lectures, le modèle d'autorisations central, le calendrier fiscal, la chaîne achats → réception → facture fournisseur → paiement (V34–V41, prouvée de bout en bout avec séparation des tâches et rapprochement à 3 voies), la facture client à lignes et sa comptabilisation, les journaux, numéros de pièce et lots (V38).

**Ce qui ne tient pas — 8 anomalies P0 prouvées :**

1. **Écriture entre sociétés** [S13] : un simple lecteur de la société A enregistre un paiement sur une facture de la société B ; la facture de B passe « partiellement payée » et une écriture est créée dans A.
2. **Paiements supprimables et modifiables par un lecteur** [S3, S4] : la facture redevient impayée, l'écriture bancaire reste → client, banque et grand livre divergent.
3. **Factures clients émises modifiables et annulables par un lecteur** [S1, S12] sans avoir ni contre-passation : le grand livre garde l'ancienne écriture.
4. **Piste d'audit comptable effaçable** par un lecteur [S6] (`gl_audit_logs`, 20 lignes supprimées dans l'essai).
5. **Stock modifiable directement** (quantité, coût moyen) et mouvements de stock saisis par un lecteur [S14, S18].
6. **Livraison client : stock décrémenté deux fois** (mise à jour directe + mouvement « posted » appliqué par déclencheur), au coût 0, donc sans coût des ventes — même défaut que celui corrigé côté réception en V34.
7. **Facturation depuis la livraison** (`invoice_from_delivery`, `auto_invoice_on_delivery`) : **TVA forcée à 0**, numéro **aléatoire** (contourne la numérotation légale V22 et peut entrer en collision), sans lignes.
8. **Budget : la commande est imputée en « réalisé »** (pas en engagement), deux fois si elle passe d'« approuvée » à « commandée », jamais libérée à l'annulation, sur le premier budget trouvé.

**Fonctions métier indispensables absentes (P1) :** avoirs clients et fournisseurs, acomptes, retours, lettrage, rapprochement bancaire relié aux règlements, multi-devise, caisse distincte de la banque, états financiers au format SYSCOHADA, impression officielle des pièces (Lot 6), demande de prix (RFQ).

**Modules comptables cassés par du code obsolète (P1) :** dotations aux amortissements et cessions d'immobilisations (`post_monthly_depreciation`, `post_asset_disposal`) écrivent dans des colonnes qui n'existent pas (`journal_entries.reference`, `journal_lines.journal_entry_id`) et ne vérifient ni la société ni les droits ; paie et stock comptabilisés par des numéros de comptes codés en dur.

**Points à faire trancher par un expert-comptable 🧮 :** le paramétrage de ROXGOLD SANGO envoie la TVA collectée au compte **4310** (classe 43 = organismes sociaux en SYSCOHADA) et les ventes au compte **4000** (classe 4 = tiers) ; le taux de charges patronales 16,4 % est codé en dur dans la paie.

La feuille de route (09) propose de traiter les P0 en **un seul lot court de sécurisation (V42–V44)** avant de reprendre les fonctions manquantes, sans réécriture et sans migration destructive.
- [29 — Processus des commandes internationales sans Excel](29-processus-import-sans-excel.md) : procédure Sage 300 analysée, comparée aux ERP modernes, automatisée (V129–V133).
- [45 — Stocks : emplacements, traçabilité et codification](45-stocks-emplacements-codification.md) : audit avant développement, comparaison SAP / Sage X3 / Odoo, registre des numérotations et masques des postes techniques (décisions en attente).
- [46 — Frontières entre Stocks, Maintenance, Production et Arrêts](46-frontieres-stock-eam-production-arrets.md) : répartition SAP des fonctions, état de QERP (Production de Codex comprise), propriétaire de chaque objet (décisions en attente).
- [66 — Lots de saisie : livres auxiliaires et grand livre](66-lots-de-saisie-auxiliaires-et-grand-livre.md) : plan soumis au propriétaire (modèle Sage 300, sans statut), Comptes clients d'abord.
- [70 — Numérotation des comptes généraux](70-numerotation-des-comptes-generaux.md) : longueur par société, zéros automatiques, complément contrôlé d'un plan existant (V530 à V533).
- [75 — Vitesse et montée en charge](75-vitesse-et-montee-en-charge.md) : règles d'accès lues une fois par requête, index, essai jusqu'à 200 utilisateurs (V600).
- [81 — CRM, lot 3 : contacts et clients](81-crm-contacts-clients.md) : e-mail unique, client proposé puis validé, commercial par nom, fusion et anonymisation (V712 et V713).
- [82 — CRM, lot 4 : écrans au standard commun](82-crm-ecrans.md) : pipeline ou liste, panneaux, adresses, rappels reliés, contrôle par noms (sans migration).
- [84 — CRM, lot 6 : cartes de visite](84-crm-cartes-de-visite.md) : carte de chaque membre et QR code, lecture d'une carte reçue, réglages de la société (V714).
- [83 — CRM, lot 5 : prévisions et rapports](83-crm-previsions-rapports.md) : prévision par mois et par responsable, gagné et perdu par motif, mêmes totaux que la liste (sans migration).
- [80 — CRM, lot 2 : paramètres](80-crm-parametres.md) : étapes, sources, motifs de perte, types d'activité et numéro d'affaire propres à la société (V710 et V711).
- [79 — CRM, lot 1 : chaîne fiable](79-crm-chaine-fiable.md) : devis en devise depuis une affaire ouverte, affaire gagnée à la commande, montants protégés par la base, réglages (V620 à V622).
- [77 — Comptes bancaires des fournisseurs et délégation des approbations](77-comptes-bancaires-et-delegation.md) : compte masqué, droit de le voir, remplaçant d'un approbateur (V616 et V617).
- [76 — Contrôles des achats et des factures fournisseurs](76-controles-achats-et-fournisseurs.md) : auteur et modificateurs, dérogation au rapprochement, double contrôle bancaire, mode par défaut, rappel par l'auteur (V610 à V615).
- [78 — Solder une commande livrée en partie](78-solder-une-commande.md) : reliquat clos avec un motif, par ligne, réouverture (V618).
- [79 — Écrans Achats et import](79-ecrans-achats-et-import.md) : listes, adresses, panneaux, dossiers d'import en onglets, date de départ (V619).
- [80 — Fiche fournisseur, coût rendu, alertes d'achat](80-fiche-fournisseur-cout-rendu-alertes.md) : vue d'ensemble d'un fournisseur, estimation avant commande, retards et pièces manquantes dans la cloche (V623 et V624).
- [81 — Paiements groupés des fournisseurs](81-paiements-fournisseurs-groupes.md) : échéances multiples, escompte, paiements groupés, fichier et réponse de la banque (V625 à V628).
- [82 — Douane par article, unités d'achat, commande par courriel](82-douane-unites-courriel-fournisseurs.md) : droits par article, achat en cartons et stock en pièces, bon envoyé depuis l'ERP (V650 à V652).
- [83 — Contrats fournisseurs et évaluation](83-contrats-et-evaluation-fournisseurs.md) : prix et quantités sur une période, avenants, note sur 100 expliquée (V653 à V655).
- [84 — Suivi des conteneurs et portail fournisseur](84-suivi-conteneurs-et-portail-fournisseur.md) : conception des lots 9 et 10, aucun code écrit.
- [86 — Arrêts, Maintenance et Stocks](86-arrets-maintenance-stocks.md) : avis selon la classe de la machine, pièces critiques, stock utilisable, quantités protégées (V760 à V764).
- [87 — Recette Achats et Comptes fournisseurs](87-recette-achats-et-fournisseurs.md) : essais rejoués, défauts corrigés, réglages qui étaient figés, points non prouvés (V661).
- [88 — Audit général des modules](88-audit-general-des-modules.md) : 106 constats, 97 corrigés, 9 à décider, vérifications et mise en production (V810 à V819).
