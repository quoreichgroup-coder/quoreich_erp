# Baseline d'exécution candidate — PP
Date : 2026-12-13. PARTIAL_BLOCKED pour l'implémentation.
Gate A : autorisation locale explicite dans la conversation, audit statique et rapports uniquement. Gate B : NOT_GRANTED. Tests : NOT_RUN. QMRC, release et Go-Live : aucune autorisation déduite.
Clarification métier : PP n'est pas implémenté. Les recommandations REUSE/EXTEND de la matrice concernent les fondations hors PP.

## Livrables de cette passe
- [Audit](CURRENT_STATE_AUDIT.md)
- [Réutilisation](CAPABILITY_REUSE_MATRIX.csv)
- [Rapprochement EAM/SIS](EAM_SIS_RECONCILIATION.csv)
- [Périmètre](MVP_SCOPE_CANDIDATE.md)
- [Backlog](MVP_BACKLOG.csv)
- [Écrans](UI_SCREEN_CATALOGUE.md)
- [Architecture et contrats](ARCHITECTURE_AND_CONTRACTS.md)
- [Qualification candidate](QA_TRACEABILITY.csv)
- Présente baseline.
Ces neuf fichiers sont des candidats de revue, pas une baseline normative reconstituée. Les clés WP/VS proviennent du kickoff ; les libellés des lignes ne sont pas de nouveaux identifiants SIS.

## Approfondissement VS-01 — 13 décembre 2026
La poursuite documentaire est disponible dans [la conception BOM](VS_01_BOM_DESIGN_CANDIDATE.md), [les décisions préalables](VS_01_DECISIONS.md) et [les cas golden candidats](VS_01_GOLDEN_CASES.csv). Les règles proposées sont distinguées des exigences du kickoff ; aucune condition originale manquante n'est reconstituée. La Gate B et le statut BLOCKED_DOR du backlog restent inchangés.

## Décisions nécessaires avant Gate B
| Sujet | État | Responsable à désigner | Condition de résolution |
|---|---|---|---|
| MASTER/EXEC et REC-PRD-011 | Original manquant | Responsable programme | Fournir textes et arbitrage signé des Gates |
| STR-PRD et IAM, 1 435 conditions | Non rapprochées | Responsable Production/Core | Sources intégrales et traçabilité condition par condition |
| EAM/SIS/Downtime/Fleet/DDS | Disponibilité non établie | Architectes domaines | Packages et backlog existant ; propriétaires des objets |
| Site industriel versus dépôt | Contrat non défini | Inventory/Production | Mapping explicite sans assimilation automatique |
| Profils Java/Supabase | À confirmer | Architecture | Matrice de déploiement et stratégie de parité |
| Pilotes et seuils | Candidats seulement | Métiers discret/minier/QA | Données, tolérances, critères STR-PRD-11 validés |
| FS/SS et MRP incrémental | REC-PRD-001 et Blueprint à vérifier | Planning | Arbitrage source |
| Gantt | Aucun choix | SIS/UX/Achats | PoC autorisé puis preuves licence/performance/accessibilité |
| Effets stock/finance et SoD | À qualifier | Inventory/Finance/Core | Contrats acceptés et tests autorisés |

## Séquence proposée, sans engagement de délai
1. Récupérer les originaux, rapprocher SIS/EAM et faire relire l'audit.
2. Définir contrats communs et jeux de référence ; rendre VS-01/02 prêts.
3. VS-03/04 puis VS-05/06 : Planning obligatoire avant parcours d'exécution complet.
4. VS-07/08/09/10 et VS-11 : transactions, finance et coordination EAM.
5. VS-12/13 et VS-14 : pilote continu et synchronisation MES ; ERP_MANUAL demeure utilisable.
6. WP-11 : qualification indépendante des deux pilotes puis décisions distinctes de livraison.
Les travaux de contrat EAM et du profil minier commencent au cadrage, pas après le développement discret.
Ressources à nommer : responsable PP, propriétaires SIS/EAM/Stocks/Achats/Finance/Core/Quality, référent métallurgie, développement frontend/backend, UX/accessibilité, QA et exploitation. Aucune disponibilité ni estimation en jours inventée.

## DoR / DoD et revue
DoR : source originale, propriétaire, preuve de réutilisation, dépendances, critères indépendants, sécurité et autorisation de la tâche. Aucune slice déclarée READY aujourd'hui.
DoD : parcours complet, intégrité, tests réellement exécutés, non-régression, documentation et acceptation humaine. Ne pas modifier un attendu pour rendre un test vert.
Risques majeurs : duplication SIS faute d'inventaire, double effet stock/MES, fausse disponibilité EAM, confusion dépôt/site, omission P0 miniers, promesse de performance non mesurée.
La Gate B devra nommer les tâches EXEC-001 autorisées et leurs conditions. Ce dossier ne sollicite pas une approbation générale de coder malgré les sources manquantes.

