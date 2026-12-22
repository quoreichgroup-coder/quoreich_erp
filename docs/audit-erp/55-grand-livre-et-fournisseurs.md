# 55. Grand livre + Fournisseurs (22/12/2026)

Deuxième couple de la règle « GL + un module auxiliaire » après GL + Trésorerie (#91 à #105) et GL + Clients (audit 54, #107).
Références : SAP (FI-AP, rapprochement auxiliaire / compte collectif, annulation de pièce MR8M plutôt que FB08 sur une écriture
de facture), Sage 300 (A/P batches, GL integration), Sage X3 (comptes collectifs).

## 1. Constats vérifiés

| # | Point | Preuve | État |
|---|---|---|---|
| 1 | Contre-passation depuis le grand livre d'une écriture de facture, avoir, avance ou règlement fournisseur | V425 (`journal_entry_document`), production : 317 écritures « facture fournisseur », 52 « avoir fournisseur », 2 « avance fournisseur » reconnues | Refusée (QG040), en production depuis le 22/12 |
| 2 | Écriture regroupée (transfert « sur demande ») dont les sources sont des factures | `qerp_module_internal.reverse_journal_entry` (V183) refuse toute écriture citée comme `consolidated_entry_id` | Déjà refusée (QG040) ; aucune en production |
| 3 | Concordance factures approuvées non payées − avoirs non imputés / 401 | `gl_subledger_reconciliation` en production (ROXGOLD) : 5 900 000 / 5 900 000 | Écart 0 |
| 4 | Balance âgée fournisseurs | `ap_aging_at` (V240) : factures approuvées seulement, règlements, avoirs et avances imputés à la date ; `ap_aging_view` (V9, qui comptait les brouillons) n'est plus lue par aucun écran | Conforme |
| 5 | Piste d'audit de Fournisseurs → Contrôle | `useAPAuditTrail` filtre `GLB-AP%` (GAP-015) | Conforme |
| 6 | Écran Fournisseurs → Contrôle | textes français en dur, dates en `fr-FR`, tableaux sans défilement au téléphone | Corrigé : traduit (fr / en), tableaux défilants, test navigateur `fournisseurs-controle.spec.ts` |

## 2. Reste à faire

- Traduire les autres écrans Fournisseurs (`APTransactions`, `APReporting`, `APSettings`, `APPaymentPlanning`) et l'éditeur
  partagé des seuils d'approbation (`ApprovalThresholdsEditor`, commun avec Approvisionnement).
- Tickets GL décidés par le propriétaire le 22/12/2026 : WP04 clos (garder `is_active` + `replaced_by`, pas de validité
  datée ; matrice `DECIDED_DEFAULT`) ; WP06 et WP31 accordés, réalisés dans la branche `feature/gl/mise-en-route`
  (audit 56, V450).
- Migrations GL : plage V450–V459 (V427–V429 inutilisables, les bases locales sont au-delà de V437). Aucune migration dans ce lot.
