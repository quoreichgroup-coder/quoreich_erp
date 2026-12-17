# Périmètre candidat PP
Date : 2026-12-13. Source de cadrage : QERP_PRODUCTION_MVP_KICKOFF.md §§4–9. Les conditions STR originales restent à récupérer ; aucune équivalence condition par condition revendiquée.
Le module PP est à créer, conformément à la clarification utilisateur. Réutiliser des services existants ne signifie pas que PP est implémenté.

| Lot | P0 candidat | P1 candidat |
|---|---|---|
| WP-00 | Audit, preuves, rapprochement | — |
| WP-01 | Ressources, centres, calendriers, disponibilité et versions SIS | Enrichissements communs |
| WP-02 | Profil article/site, BOM multiniveau, gammes/recettes/formules, versions approuvées | Alternatives, coproduits |
| WP-03 | Demandes, commandes/prévisions importées, MPS daté sans double comptage | Budget, time fence |
| WP-04 | Explosion/nets datés, lots/délais, exceptions et propositions | Incrémental sous réserve REC-PRD-001 |
| WP-05 | CRP, forward/backward, Gantt, EAM, simulation et publication | RCCP, projections enrichies |
| WP-06 | Ordres planifiés, conversion, OF/process orders, campagnes, statuts et clôtures | Rework, répétitif enrichi |
| WP-07 | Réservations, consommation/retours, confirmations, réceptions, lots/généalogie et compensations | Backflush, scan, collectif |
| WP-08 | Coûts matière/activité, WIP, écarts et settlement | Indirects, allocation coproduits |
| WP-09 | Circuits/campagnes, stockpiles référencés, humide/sec, teneur, récupération, bilans, coût/t | Feed planning, mélange manuel |
| WP-10 | Contrats Inventory/Procurement/Finance/Quality/EAM/MES/Downtime/Fleet | Activation selon pilote |
| WP-11 | Golden datasets, sécurité, restauration, UAT et preuves | Qualification élargie |

Deux pilotes obligatoires : discret et continu minier. Les P0 miniers ne sont pas différés avec le profil sectoriel. ERP_MANUAL doit fonctionner sans MES complet. Discret, procédés, continu, répétitif de base et transitions hybrides utilisent un moteur commun configurable.
Hors MVP, différé P2/P3 sans attribution arbitraire individuelle : APS multiobjectif, optimisation automatique des mélanges, ML, Copilot, agents autonomes, Digital Twin, SCADA haute fréquence natif, géologie/plan de mine. Aucun pilotage OT.

Dépendances : Core pour IAM/workflow/audit/DDS/I18N ; SIS pour capacités/calendriers/Gantt ; EAM pour indisponibilités versionnées ; Inventory pour stock officiel ; Finance pour valorisation et écritures ; Quality pour décisions qualité. Disponibilité inconnue = UNKNOWN. La clôture du périmètre dépend des originaux et des propriétaires nommés.

