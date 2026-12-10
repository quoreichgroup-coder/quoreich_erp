# QUOREICH GROUP — Master specification V1.0

STRATEGICALLY_APPROVED — DOCUMENTARY_RESERVATIONS_OPEN — IMPLEMENTATION_NOT_AUTHORIZED

## Périmètre et règles
# QUOREICH GROUP — QERP PROCUREMENT MVP — Codex startup V1.0 (lecture seule)
Repository: quoreichgroup-coder/quoreich_erp. Branche de référence module/achats-tec. Baseline auditée e5bcd15851dd21c6194b047c8e3fbe879736e4cd.
## Mission immédiate
Lecture seule : vérifier SHA, PR 23/26, migrations Flyway/Supabase, contrats, tests et sources manquantes. Ne modifier aucun code, ne créer aucun commit, push, merge, migration ou déploiement. Ne pas présumer Gate A ou Gate B franchis. Obtenir les textes MASTER, SGF, QBMG et les autorisations applicables avant tout travail d'implémentation.
## Périmètre
Améliorer le cycle fournisseurs, demandes, RFQ, commandes, réceptions, retours, import et frais d'approche, AP/GL/Treasury, budget, reporting et sécurité. Préserver React/TypeScript, Java, PostgreSQL, Supabase, QERP Design System et Protected Core. Reuse First. Ne pas dupliquer les moteurs métier. GAP-023 : double contrôle bancaire obligatoire en exploitation réelle, exceptions strictement isolées pour les tests.
## Backlog et critères
- BL-PRC-01 | P0 | W0 | Baseline et gouvernance | dépendances : aucune indiquée | recette : SHA, PR, migrations et autorisations reconciliés
- BL-PRC-02 | P0 | W1 | RBAC, RLS, consultation et cache | dépendances : BL-PRC-01 | recette : Accès intersociété et lecture non autorisée refusés
- BL-PRC-03 | P0 | W1 | Délégation et SoD | dépendances : BL-PRC-02 | recette : Délégation expirée et auto-approbation refusées
- BL-PRC-04 | P0 | W1 | Référentiel fournisseur et banque | dépendances : BL-PRC-02 | recette : Vérification indépendante obligatoire en exploitation
- BL-PRC-05 | P0 | W2 | Demandes et budget | dépendances : BL-PRC-02 BL-PRC-03 | recette : Aucun double engagement, paramètres effectifs
- BL-PRC-06 | P0 | W2 | Commandes et documents | dépendances : BL-PRC-04 BL-PRC-05 | recette : Commande approuvée protégée, édition fidèle
- BL-PRC-07 | P0 | W2 | Réceptions et retours | dépendances : BL-PRC-06 | recette : Quantités et stock réconciliés, service sans stock fictif
- BL-PRC-08 | P0 | W3 | Factures, matching, avoirs et GRNI | dépendances : BL-PRC-07 | recette : Référence facture contrôlée, aucune double dette
- BL-PRC-09 | P0 | W3 | Balance âgée et réconciliation AP GL | dépendances : BL-PRC-08 | recette : Solde à date exact, aucun écart inexpliqué
- BL-PRC-10 | P0 | W3 | Treasury et modes de règlement | dépendances : BL-PRC-04 BL-PRC-08 | recette : Disponibilité réelle, mode configuré, paiement unique
- BL-PRC-11 | P0 | W3 | Reprise des dettes et imports | dépendances : BL-PRC-09 BL-PRC-10 | recette : Aucune nouvelle charge injustifiée, lot rejouable sans doublon
- BL-PRC-12 | P0 | W2 | Import international et frais d'approche | dépendances : BL-PRC-06 BL-PRC-07 | recette : Allocation réelle réconciliée, multitarif si critique
- BL-PRC-13 | P0 | W4 | Complétude, performance et sécurité technique | dépendances : BL-PRC-02 | recette : Pagination stable, charge et isolation qualifiées
- BL-PRC-14 | P1 | W4 | Audit AP et supervision | dépendances : BL-PRC-08 | recette : Lots AP retrouvés par références métier
- BL-PRC-15 | P1 | W4 | Spend, livraison et prévisions | dépendances : BL-PRC-09 BL-PRC-10 BL-PRC-13 | recette : Dates effectives, semaines avec année, KPI réconciliés
- BL-PRC-16 | P1 | W2 | RFQ et sélection | dépendances : BL-PRC-04 BL-PRC-05 | recette : Comparaison et attribution cohérentes; tri stable
- BL-PRC-17 | P1 | W4 | Contrats industriels et CAPEX | dépendances : BL-PRC-07 BL-PRC-08 | recette : Origines traçables, aucune clôture automatique EAM/Downtime
- BL-PRC-18 | P0 | W4 | UX essentielle et impressions | dépendances : BL-PRC-02 BL-PRC-06 BL-PRC-07 BL-PRC-08 | recette : Parcours essentiels utilisables, exports protégés
- BL-PRC-19 | P0 | W5 | Recette, restauration et pilote | dépendances : BL-PRC-09 BL-PRC-10 BL-PRC-11 BL-PRC-12 BL-PRC-13 BL-PRC-18 | recette : P0 qualifiés, UAT et restauration prouvées, autorisations explicites
- BL-PRC-20 | P2 | W6 | Scorecards et optimisation avancée | dépendances : BL-PRC-15 | recette : Pondérations validées, besoin de capacité démontré
- BL-PRC-21 | Post-MVP | W7 | Portails externes, IA et architecture distribuée | dépendances : BL-PRC-19 | recette : Nouvel arbitrage et justification préalable
## Limites et arrêt obligatoire
279 conditions et 59 réserves originales manquent. Ne pas inventer leur texte. Vérifier les contrats EAM, Production, Downtime, Fixed Assets et Projects avec les propriétaires. Préparer un rapport de preuves, écarts, dépendances et demandes d'autorisation. S'arrêter avant toute modification. CI historique ne vaut pas recette ni autorisation. D-PRC-019 est validée le 10 décembre 2026, option C. Les 19 arbitrages sont clos stratégiquement; aucune autorisation technique n’en découle.

## Référentiel et contrôles
805 conditions (526 textes disponibles), 197 réserves stratégiques (138 textes disponibles), 20 historiques, 23 GAP, 21 lots et huit vagues. Sources manquantes : D-PRC-001 à 004 et 006 à 008. Ne pas déduire de règles absentes. Les documents normatifs complets restent à obtenir. Préserver V209 Fixed Assets et les contrats EAM, Production et Downtime. Les P0 conditionnels dépendent du pilote. Les lots P1 existants restent protégés.
Livrer en lecture seule un inventaire des preuves par chemin et ligne, une matrice exigences/GAP/lots/tests, les dépendances, le plan de recette et la liste des blocages. Ne pas exécuter de workflow distant ni de migration. Demander les autorisations explicites avant toute intervention.

## Spécifications consolidées (synthèse, non normative autonome)
- Fournisseurs : référentiel unique, qualification et risque; double contrôle bancaire GAP-023 obligatoire en exploitation, exceptions isolées aux tests.
- Achats : demandes, budget, RFQ, contrats, commandes, réceptions partielles, services et retours; pas de stock fictif ni double engagement.
- AP/GL/Treasury : rapprochements 2/3/4 voies selon périmètre, avoirs, avances, GRNI, dette et règlement uniques, reprise historique sans charge injustifiée.
- International : Incoterms, TEC, transit, BCEAO, coûts d’approche et valorisation réconciliée.
- UI/UX : PageShell, tableaux, dialogues, Header/Lines/Footer, impressions, responsive et cible WCAG 2.2 AA; réutiliser les composants.
- Sécurité : RBAC central, RLS, SoD statique et dynamique, délégation bornée, contrôle serveur, séparation runtime/migration.
- Intégrations : Inventory propriétaire du stock, Budget des engagements, AP des dettes, GL des écritures, Treasury des règlements, Fixed Assets de la capitalisation, EAM des interventions, Production des besoins, Downtime des arrêts, Projects des imputations, Administration des identités.
- KPI : distinguer commandé, facturé, réalisé, payé; balance âgée à date, OTD/OTIF, dates effectives de paiement, périodes avec année, devise et pagination complète.
- Recette : tests SQL/API/TS/E2E, réconciliation AP/GL/Inventory, tests négatifs, concurrence, parité Cloud/On-premise, restauration, UAT et formation. Aucun P0 ouvert ni écart financier inexpliqué pour proposer un Go.

## Sources autoritatives
Les textes disponibles sont dans les registres CSV/JSON/YAML. Les règles résumées ne remplacent pas ces textes. Voir SOURCE_RECOVERY.md et les preuves historiques.
