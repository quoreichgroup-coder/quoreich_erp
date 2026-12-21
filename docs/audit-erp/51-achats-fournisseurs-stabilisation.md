# 51 — Achats et comptes fournisseurs : évaluation pour la stabilisation

Date : 19 décembre 2026. Lecture seule : aucun code modifié pour cette évaluation.

Code évalué : `main` à `697bbdb`, plus la PR #68 (V390, échéance depuis une date de base).
Données mesurées : copie locale `qerp_reel_stk` (Flyway V374). Elle contient deux sociétés : ROXGOLD SANGO et E2E QUOREICH (sur site).
Références :
- Package MVP Achats du 10/12/2026 (`docs/impove/MVP_ACHA_ET_APP`, 23 écarts GAP, 21 lots BL-PRC).
- Audit 42 (8/12).
- Ré-audit du 10/12.

## 1. Conclusion

**Les deux modules peuvent être stabilisés ensemble.** Ils partagent un seul processus : demande → commande → réception → facture → règlement. Ils partagent aussi les mêmes tables et les mêmes contrôles en base.

- **Base solide.** Le cycle complet est contrôlé par la base et couvert par 25 tests d'intégration et 9 parcours. Le scan de sécurité ne trouve aucune table modifiable sans droit.
- **Écarts fermés depuis le 10/12 :** 4 des 15 écarts ouverts (planification des paiements ×2, balance âgée, reprise des dettes). La PR #68 ferme en plus le retard de paiement invisible.
- **Restent à traiter avant un pilote :**
  - **Comptabilité :** un écart de 8,9 M entre le compte 401 et le sous-registre fournisseurs de ROXGOLD.
  - **Fonctions absentes :** pas de droits de consultation, pas de délégation d'approbation.
  - **Rapports :** quatre rapports ou écrans sont encore faux ou vides.
- **Effort estimé :** 3 à 4 vagues courtes. Chaque lot doit être autorisé par vous (Gate A / B du package MVP).

## 2. État des écarts connus (GAP du package, défauts A de l'audit 42)

| Écart | État au 19/12 | Preuve |
|---|---|---|
| GAP-004 / 005 Planification : trésorerie inventée, mode de paiement fixe | **Fermé** | `APPaymentPlanning.tsx:35-48` lit les comptes de trésorerie ; parcours 112 |
| GAP-006 Balance âgée à zéro | **Fermé** | `ap_aging_at` (V240), `BalanceAgeeFournisseursIT`, parcours 112 |
| GAP-007 Reprise des dettes | **Fermé** | V330, V332, V334, V336 ; `RepriseDettesFournisseursIT`, parcours 128 |
| Retard de paiement invisible (filtre « En retard » vide) | **Fermé par la PR #68** | V390, `EcheanceFournisseurIT` |
| GAP-008 Délégation d'approbation | Ouvert | Aucune occurrence « delegat » dans les migrations |
| GAP-009 Droits de consultation `ap.view` / `procurement.view` | Ouvert | Absents du catalogue. `InventoryControl.tsx:44` teste `procurement.view`, qui n'existe pas : le bouton n'apparaît jamais |
| GAP-013 Listes lues en une seule page sur le nuage | Corrigé (21/12/2026 : fournisseurs, demandes, commandes et réceptions lus page par page, `src/lib/all-pages.ts`) | Les factures sont paginées (`use-ap-data.ts:191`). Fournisseurs (`:78`), demandes, commandes et réceptions (`use-procurement-data.ts:33,81,136`) ne le sont pas, et Supabase coupe à 1 000 lignes |
| GAP-015 Piste d'audit AP vide | Corrigé (20/12/2026 : filtre `GLB-AP%`, ordre `seq`, écran et API) | Filtre `ilike("batch_id", "AP%")` (`use-ap-data.ts:448`) ; les lots s'appellent `GLB-AP-…` |
| GAP-016 Réglages sans effet (escompte, mode de paiement par défaut…) | Ouvert, décision D2 attendue | `APSettings.tsx:93,115` |
| GAP-019 Performance fournisseurs : délai compté jusqu'à aujourd'hui | **Corrigé (V392)** | `ap_invoices.paid_on` = date du règlement qui solde (date de compensation SAP), tenue par la base ; `src/lib/ap-supplier-performance.ts` juge le retard sur l'échéance enregistrée (V390) ; `DateReglementFournisseurIT` |
| GAP-020 Prévision des paiements : semaine sans année | Corrigé (20/12/2026 : semaine repérée par son lundi et son année, `weeklyPaymentForecast`) | `APReporting.tsx:95` : « S2 déc. » regroupe décembre 2026 et décembre 2027 |
| A9 Onglet « Analyse par poste » vide | Corrigé (20/12/2026 : hors taxes par compte de charge des lignes V72, période, export ; route `GET /ap/invoice-lines`) | `APReporting.tsx:259` renvoie à un réglage « Imputation GL » qui n'existe pas |
| GAP-021 Numéro de facture prérempli « BILL-… » | Corrigé (21/12/2026, V414 : champ vide, numéro obligatoire à l'écran et en base) | `APTransactions.tsx:216` |
| GAP-022 Ordre des lignes d'une demande de prix | Corrigé (21/12/2026, V414 : `line_seq` garde l'ordre de saisie ; demande, commande, demande de prix, reprise en facture et impression) | `V139:195` `ORDER BY rl.id` |
| GAP-023 Double contrôle bancaire désactivable | Ouvert, décision attendue | `bank_dual_control` (V57) |
| GAP-017 Contrats intermodules non écrits | Ouvert | Voir section 3.5 |

## 3. Constats par axe

### 3.1 Logique métier, mesurée sur les données

| Id | Constat | Mesure | Gravité |
|---|---|---|---|
| S-01 | **Le compte 401 de ROXGOLD ne correspond pas au sous-registre.** Trois règlements du 08/03/2026 (9 400 000) n'ont pas d'écriture : le 401 n'a pas été débité. Les 500 000 restants sont un doublon d'écriture de paiement (déclencheurs en double, avant V16), que `scripts/data/doublons-declencheurs/corriger.psql` contre-passe. | 401 = 14 800 000 ; factures approuvées non soldées = 5 900 000 | **Bloquant** pour le bilan de ce client |
| S-02 | 97 règlements (clients et fournisseurs) n'ont pas de mouvement de trésorerie. Ils datent d'avant V70 (08/03 au 19/11). Le solde des comptes bancaires les ignore. | Requête `payments` sans `bank_transactions` | Important |
| S-03 | Le statut `overdue` enregistré n'est posé qu'au paiement : 18 factures échues restent `open` en base. La PR #68 calcule le retard à l'écran, mais tout futur lecteur du statut brut se trompera. | 18 factures | Mineur après la PR #68 |
| S-04 | Une commande reçue depuis plus de 60 jours n'a toujours pas de facture. Aucune alerte ne signale ce cas. | 1 commande | **Corrigé (V415)** : Contrôle → « Reçu non facturé », seuil « réception → facture » de la société ; les délais du circuit s'affichaient 3 600 fois trop grands (secondes ÷ 24), corrigés |
| S-05 | Aucune facture approuvée sans écriture : V37 et le rattrapage ont tenu. | 0 | Conforme |

S-01 et S-02 corrigent des données historiques. Il faut un script de rattrapage en simulation, puis votre accord ou celui du comptable avant de l'appliquer. Même procédé que `scripts/data/rattrapage-ecritures-ap/`.

**État au 20/12/2026.** Décision du propriétaire : passer les écritures manquantes si la banque confirme les règlements. Script `scripts/data/rattrapage-reglements-ap/rattrapage.sql`, en simulation par défaut. Essai complet sur une copie jetable de `qerp_reel_stk` : d'abord `doublons-declencheurs/corriger.psql` (contre-passe le doublon de 500 000 sur le 401, et un doublon de 750 000 sur un encaissement client), puis le rattrapage (BQ de 5 900 000, 1 500 000 et 2 000 000 au 08/03/2026). Résultat : 401 = sous-registre = 5 900 000. Rien n'est appliqué sur les données réelles avant la confirmation de la banque.

### 3.2 Sécurité (scan de la base locale, tables du périmètre)

- RLS active sur toutes les tables ; aucun droit à `anon` ; toutes les vues du périmètre sont en `security_invoker`.
- Aucune fonction SECURITY DEFINER exposée sans contrôle de droit ou de société.
- Deux politiques permissives ne vérifient que la société :
  - `payments` « Tenant isolation » (FOR ALL) est couverte par `trg_guard_payment`, `trg_guard_ap_payment` et `trg_guard_supplier_bank_payment` (V42, V56). **Conforme.**
  - `procurement_role_audit_insert` permet à tout membre d'écrire une ligne d'audit à son propre nom. Elle ne peut pas usurper un autre utilisateur. **Corrigé (V414)** : politique retirée, écriture par `assign_procurement_role`, qui est la seule fonction à écrire dans cette table.
- Non couvert ici : revue Java de la PR #67 (Stocks), qui modifie `ProcurementController` et `ProcurementDocuments`.

### 3.3 UI / UX

- Les libellés sont en français. Aucune donnée en dur n'a été trouvée dans les 20 écrans du périmètre.
- Les défauts visibles sont ceux de la section 2 : GAP-015, 016, 019, 020, 021 et A9.
- Non vérifié depuis le 8/12 : l'affichage de 320 à 1440 px des écrans modifiés depuis (reprise, planification, V390). La dernière mesure, du 8/12, était de 80 tests sur 80.

### 3.4 Tests de bout en bout

| Parcours | Sujet | Dernier passage connu |
|---|---|---|
| 10, 20, 25, 30 | Tiers, achats, paramètres, fournisseurs | Nuage 16/16 le 4/12 ; sur site le 8–9/12 |
| 103, 105, 106 | Import, demandes de prix, services non stockés | Sur site le 8/12 |
| 112, 128 | Balance âgée et planification, reprise des dettes | Livrés avec leurs lots ; état nuage à confirmer |
| PR #68 (V390) | Échéance depuis la réception | **Aucun parcours** |

À faire : rejouer les 9 parcours sur les deux chemins, avec le même code. Il faut aussi ajouter à `30-fournisseurs` un test « échéance depuis la réception ».

### 3.5 Intégration entre modules

| Lien | Contrôle en place | Risque |
|---|---|---|
| Achats → Stocks (réception, retours, non stockés) | V34, V52, V140 ; ITs | PR #67 (Stocks, ouverte) modifie la numérotation des pièces d'achat et `ProcurementController` : à fusionner et à tester avant les lots ci-dessous |
| Achats → Budget (pré-engagement, engagement) | V77, V78 | PR #62 (V333, ouverte) corrige un double compte |
| Factures → Grand livre (rôles, jeux de comptes, 408) | V37, V72, V105 | S-01 |
| Règlements → Trésorerie | V70, V71 | S-02 |
| Achats → Immobilisations (acquisition sans ressaisie) | V201, V260 | Couvert côté Immobilisations ; pas de parcours Achats |
| Achats → Maintenance (approvisionnement des pièces) | V268 | Aucun test côté Achats |
| Import → Stock en transit 381, douane | V129–V135, V188, V205 | Conforme (`ProcessusImportSansExcelIT`) |

Aucun conflit de fichier n'a été trouvé entre la PR #68 et les PR #62 / #67. L'ordre de fusion reste à fixer : #62, puis #67, puis #68, puis les lots.

### 3.6 Rapports

| Rapport | État |
|---|---|
| Balance âgée à date | Juste (V240) |
| Grand livre fournisseurs à date | Juste (`ap_payable_ledger_at`) |
| Retenues à la source | Juste (V136) |
| Coût de revient import | Juste (V135) |
| Rapports achats (dépenses, délais, ponctualité) | Juste (`procurement-reporting.ts`) |
| Performance fournisseurs | Corrigé (V392, GAP-019) |
| Prévision des paiements | **Mal regroupée** (GAP-020) |
| Analyse par poste | **Vide** (A9) |
| Piste d'audit AP | **Vide** (GAP-015) |
| Rapprochement 401 / sous-registre | Disponible dans Grand livre → Contrôle, mais rien ne le signale depuis le module AP |

## 3.7 Coordination avec le Grand livre (lots GL-1 à GL-7, V360–V367, non poussés)

Détail et suivi : `QERP-audits/COORDINATION-ACHATS-GL.md` (hors dépôt). Réponses de la session GL reçues le 20/12/2026 : PR GL #69 ouverte ; ordre #62 → #69 → #67 → #68 accepté ; contrôle de concordance C-1 validé par le propriétaire (avertissement, codé par GL) ; factures reprises : lettrage partiel contre la ligne d'ouverture pour le MVP.

| # | Point | Conséquence pour Achats / AP |
|---|---|---|
| C-1 | La reprise des dettes (V330) ne passe aucune écriture ; le 401 vient de la reprise GL (V362). Aucun contrôle ne rapproche les deux. | Ajouter un contrôle de concordance 401 / factures reprises à la même date |
| C-2 | V363 rend le 401 lettrable à la main ; une facture reprise n'a pas de ligne 401 | Lettrage partiel contre la ligne d'ouverture ; lettrage automatique AP à décider |
| C-3 | Le cockpit de clôture (V364) exige AP et Achats clôturés et des auxiliaires concordants | Le contrôle est un avertissement : l'écart ROXGOLD (S-01) sera signalé à chaque clôture tant qu'il n'est pas rattrapé |
| C-5 | Journaux paramétrables (V366) : AC = ap_invoice, ap_credit_note, goods_receipt, grni_return ; BQ = ap_payment, ap_advance ; OD = ap_advance_application, landed_cost | Parcours 30 / 50 à rendre indépendants des préfixes ; toute nouvelle origine Achats doit être ajoutée à `gl_transfer_sources` (sinon QG048) |
| C-6 | Passage au GL par lots (V162) : écritures AP `pending` | Afficher clairement « en attente de passage » dans le panneau facture |
| C-8 | Numéros : V360–V367 doivent passer avant V370+ (#67) et V390 (#68) | Fixer l'ordre de fusion, sinon renuméroter |

## 4. Plan de stabilisation proposé

Lots nommés selon le package MVP. Effort : S = jusqu'à 1 semaine, M = 2 à 4 semaines.

| Vague | Lot | Contenu | Effort | Prérequis |
|---|---|---|---|---|
| 0 | BL-PRC-01 | Fusionner #62, puis #69 (GL, V360–V367), puis #67, puis #68 (#65 après #69) ; rejouer les 9 parcours nuage et sur site ; déployer sur le nuage | S | Votre accord ; GL poussé en PR |
| 1 | Avec GL | C-1 contrôle de concordance des reprises ; C-2 lettrage 401 ; C-5 / C-6 parcours et affichage | S | Réponse de la session GL |
| 1 | BL-PRC-09 / 10 (suite) | Rapports : GAP-019, GAP-020, A9 (par compte de charge, depuis les lignes de facture V72), GAP-015 ; alerte « reçu non facturé » (S-04) | S | — |
| 1 | BL-PRC-08 | GAP-021 (numéro vide, référence fournisseur obligatoire), GAP-022 (ordre des lignes), politique d'audit (3.2) | S | — |
| 1 | BL-PRC-13 (pagination) | GAP-013 : lecture par pages des fournisseurs, demandes, commandes et réceptions | S | — |
| 2 | Données | Script de rattrapage S-01 (écritures des 3 règlements) et S-02 (mouvements de trésorerie), en simulation puis appliqué | S | Accord du comptable sur S-01 |
| 2 | BL-PRC-02 | GAP-009 : droits `ap.view` et `procurement.view` (et N1) | M | Décision AUD-01 déjà prise ; commun à tous les modules |
| 3 | BL-PRC-03 | GAP-008 : délégation d'approbation datée, tracée, sans contourner la séparation des tâches | M | Règles à valider |
| 3 | BL-PRC-05 / 04 | GAP-016 (réaliser ou retirer les réglages) ; GAP-023 (double contrôle obligatoire ou non) | S | Décisions D2 et GAP-023 |

Chaque vague se termine par des parcours verts sur les deux chemins, l'affichage vérifié de 320 à 1440 px et les impressions relues.

## 5. Décisions qui vous reviennent

1. **Autoriser la vague 0** : ordre de fusion #62 → #69 (GL) → #67 → #68, puis déploiement nuage.
6. **Lettrage automatique AP** (C-2) : le faire, comme pour les clients (V49), ou garder le lettrage manuel du GL.
2. **Autoriser les lots des vagues 1 à 3**, un par un ou ensemble. Le package MVP interdit de commencer sans votre accord.
3. **S-01 (ROXGOLD)** : corriger le 401 par les écritures manquantes des trois règlements du 08/03/2026, ou annuler ces règlements. C'est un choix comptable.
4. **GAP-016** : réaliser l'escompte et le mode de paiement par défaut, ou les retirer de l'écran.
5. **GAP-023** : rendre le double contrôle bancaire obligatoire ou le laisser désactivable.
