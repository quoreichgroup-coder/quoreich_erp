# QERP — RH & Paie : registre de gel du périmètre (Scope Freeze)

**Référence : HRP-FREEZE-001 | Version 1.0 | 17 décembre 2026**
**Statut : proposé — en attente de validation par le propriétaire.** Le gel prend effet à cette validation. Il ne vaut ni réception métier ni autorisation de production.

Documents réconciliés : `docs/impove/QERP_Audit_RH_Paie_MVP.md` (baseline des 17 actions, version suivie du 10/12), `QERP_HR_PAYROLL_FINAL_SCOPE_FREEZE.md` (HRP-CLOSE-001), `QERP_HR_PAYROLL_UAT_HANDOVER.md`, `docs/audit-erp/44-rh-mvp-reception-technique.md`, `docs/guides/rh-mvp-reception-metier.md`.

## 1. Baseline gelée

| Élément | Valeur constatée le 17/12/2026 |
|---|---|
| Dépôt | `quoreichgroup-coder/quoreich_erp`, branche `main`, commit `f10be81` (fusion de la PR #51) |
| Migrations | Flyway jusqu'à V329 ; jumelles Supabase identiques (`db:check-twins` : 207 paires V16..V329) |
| Cloud | Projet `ymomubgdhufwtbsqqnas` : V326 appliquée le 17/12, V329 appliquée le 17/12 à 21:15 UTC (registre `qerp_deploy.applied_migrations`) |
| Sur site | Base vide reconstruite de V1 à V329 par Flyway le 17/12 (pile jetable, supprimée après essai) |
| CI de la PR #51 | API Java, Client web, E2E simulés, Image de l'API : verts |
| Parcours nuage | 95, 108, 109, 110, 111 : 10/11, puis 109 rejoué seul 6/6 (échec unique dû à la charge du poste) |
| Parcours sur site | 95, 108, 109, 110, 111 : 10/10 au second passage, aucun appel à Supabase |
| Tests front | 1 309 / 1 310 ; l'échec (`ProcurementRequisitionQuantity.test.tsx`) existe aussi sur `main` propre, hors RH |
| Langues | Module RH entièrement FR/EN (catalogues `hr`, ~1 700 clés chacun), contrôlé par `npm run i18n:check` |
| Documentation | `docs/guides/guide-utilisateur-rh-paie.md` (FR), `user-guide-hr-payroll.en.md` (EN), chapitre 13 de `/docs` |

Acquis à préserver (inchangés par ce gel) : V80–V104, V148–V154, V181–V185, V326, V329.

## 2. Les 17 actions MVP de la baseline

« Technique » = couvert par du code et des tests exécutés. « Réception » = ce qui reste au métier. Aucune action n'est déclarée réceptionnée par ce registre.

| ID | Technique | Preuve principale | Réception restante |
|---|---|---|---|
| MVP-01 Confidentialité | Fait ; V329 aligne l'écran sur la base (`hr.view_sensitive` refusé au gestionnaire RH) | PayrollConfidentialityIT | Rôles réels et exports sur la société cible |
| MVP-02 Calcul obsolète | Fait | PaieMvpIntegrityIT | Recette des changements de sources |
| MVP-03 Aperçu comptable | Fait (fonction serveur commune, route Java ajoutée) | PaiePostingPreviewIT | Visa comptable des comptes et axes locaux |
| MVP-04 Éligibilité | Fait | PayrollPreparationIT, PaieProrataPresenceIT | Cas témoins approuvés |
| MVP-05 Matricules | Fait | PaieMvpIntegrityIT | Revue de la série société |
| MVP-06 Historique | Fait | PaieMvpIntegrityIT | Réédition témoin |
| MVP-07 Modèles de bulletins | Fait | PayrollTemplatesIT | Essai collectif réel |
| MVP-08 Initialisation | Fait (brouillon avec provenance) | PaieReglesVersionneesIT | Règles Burkina Faso validées (voir MVP-17) |
| MVP-09 Saisie collective | Fait | PayrollPreparationIT | Essai gestionnaire |
| MVP-10 Import de variables | Fait | PayrollPreparationIT | Fichier réel contrôlé |
| MVP-11 Mise à jour salariés | Fait | PayrollEmployeeUpdateIT, PayrollEmployeeMovementImportIT | Mouvement de salaire importé puis approuvé par un tiers |
| MVP-12 Préparation | Fait | PayrollPreparationIT | Revue du gestionnaire |
| MVP-13 Avances | Fait | PayrollSalaryAdvanceIT, parcours 110 | Paiement et récupération réels, visa |
| MVP-14 Contrats | Fait | HrContractsIT | Contrats réels |
| MVP-15 Sortie | Fait (V326 : règles de sortie validées par un tiers) | PayrollExitSettlementIT, PayrollExitPayoutIT | Barème d'ancienneté, assiette, jours par mois, motifs validés |
| MVP-16 Analytique | Fait | PaieReglesVersionneesIT | Visa des axes réels |
| MVP-17 Réglementaire | **Non fait — hors du ressort technique** | Fiche `rh-mvp-reception-metier.md` | Barèmes sourcés, bulletins témoins, deux cycles réceptionnés |

## 3. Inclus dans le lot de clôture

Seules ces corrections sont autorisées après le gel. Chacune réutilise un écran ou un service existant.

### 3.1 Anomalies d'écran (HRP-UI)

| ID | Constat sur `f10be81` | Décision proposée |
|---|---|---|
| HRP-UI-01 Rubrique « Quantité × taux » ou « Formule » (Saisie de paie / Paramètres → Rubriques) | Le formulaire existe (`HrPayrollComponentsCard`) ; le parcours 111 ne l'ouvre pas en mode édition | **Inclus** : corriger alignement, champs conditionnels, unités ; ajouter le formulaire au parcours 111 |
| HRP-UI-02 Temps et absences → « Comptes libre-service » | Confirmé : les listes de cet écran (demandes, soldes, types, comptes libre-service) n'ont aucune pagination | **Inclus** : composant standard `useTableFeatures` / `PaginationBar`, filtres avant pagination, export du périmètre filtré |
| HRP-UI-03 Données de base → Employé : panneau latéral au clic | Absent : le clic sur une ligne n'ouvre rien ; les actions passent par des boutons | **À arbitrer** (D-01) : nouvelle interaction, pas une correction |
| HRP-UI-04 Rapports : pas de résultat, sélecteur de dates inactif | Non reproduit dans le code : les champs mois sont actifs ; le registre ne lit que les cycles comptabilisés | **Inclus** : reproduire avec le propriétaire (société, période), puis corriger ou expliquer à l'écran |
| HRP-UI-05 Paramètres → Référentiels et mouvements | Écran fonctionnel, présentation hétérogène | **Inclus** : harmoniser tableaux, formulaires et actions, sans changer les données |
| HRP-UI-06 Mon espace RH | Rattachement compte ↔ salarié par « Comptes libre-service » ; le parcours 110 crée le congé depuis l'écran RH, pas depuis Mon espace RH ; le parcours 109 ouvre seulement la page `/hr/me`, sans demande ni approbation | **Inclus** : parcours salarié automatisé (demande, approbation, solde, bulletin) et documentation du parcours réel |
| HRP-UI-07 Responsive | Parcours 111 vert à 390, 768 et 1 280 px sur 10 écrans, leurs onglets et 9 boîtes de dialogue | **Inclus** : ajouter 360, 1 024 et 1 440 px, clavier et zoom |

### 3.2 Autres sujets de clôture

| Sujet | Constat | Décision proposée |
|---|---|---|
| Traductions | FR/EN complet sur le module ; `i18n:check` vert | **Inclus** : contrôle des exports (en-têtes de colonnes) |
| Encodage (`BÃ©nÃ©ficiaire`) | Non reproduit ; les CSV QERP sont en UTF-8 avec BOM et `;` | **Inclus** : reproduire sur le fichier signalé (virement, registre ou import) et corriger la source |
| Rôles et séparation des fonctions | Matrice des droits dans le guide ; V329 en place sur les deux bases | **Inclus** : fichier `HRP_RBAC_SOD_MATRIX.csv` tiré du catalogue réel, tests positifs et négatifs |
| Paie → grand livre → trésorerie | Aperçu = écriture (MVP-03), lots de paiement V154, solde par salarié V183 | **Inclus** : rapport de rapprochement sur un cycle témoin |
| Bulletin de paie | Contient : identité employeur, salarié, période, date de paiement, devise, lignes, brut, retenues, impôt, net, charges patronales, cumuls de l'année, signatures | **Inclus** : pagination X/Y, référence et version, mention de confidentialité. **À arbitrer** (D-02) : logo, temps travaillé, soldes de congés, mode de règlement |
| Catalogue des documents | Bulletin, registre, aperçu d'écriture, déclarations, cumuls, soldes dus, lots de paiement, contrats, documents de sortie | **Inclus** : `HRP_DOCUMENT_CATALOG.csv` avec contrôle visuel de chaque PDF |
| Dossier de recette | Guide utilisateur FR/EN et fiche de réception existants | **Inclus** : dossier UAT réduit (D-03) |

## 4. Exclus (backlog Post-MVP)

Repris de l'audit §11 et de HRP-CLOSE-001 :

- Refonte graphique ou architecturale, nouveau moteur de calcul, nouveau portail documentaire.
- Recrutement, formation, talents, évaluations, paie inversée, prêts complexes, biométrie.
- Application mobile native, connexion bancaire directe, import automatique des retours bancaires.
- DSN, PAS, SEPA et autres dispositifs français ; connecteur PNM.
- Localisation d'autres pays que le Burkina Faso.
- Formats bancaires ou déclaratifs non validés par la banque ou l'administration.

Toute demande nouvelle rejoint ce backlog, sauf arbitrage écrit du propriétaire.

## 5. Écarts entre HRP-CLOSE-001 et la baseline

| Écart | Proposition |
|---|---|
| Panneau latéral employé (HRP-UI-03) : capacité nouvelle | D-01 |
| Bulletin « maximal » (§9) : plusieurs zones absentes aujourd'hui | Inclure la présentation (pagination, référence, confidentialité) ; arbitrer les nouvelles données (D-02) |
| Cinq guides séparés (§4) | Garder un guide FR/EN unique, chapitres par rôle ; ajouter un démarrage rapide et un guide salarié |
| Dossier UAT de 14 éléments (UAT-HANDOVER §8) | D-03 |
| Largeurs 360 / 1 024 / 1 440 px | Ajoutées au parcours 111 (HRP-UI-07) |

## 6. Décisions attendues du propriétaire

| ID | Décision | Recommandation |
|---|---|---|
| D-00 | Valider ce registre ; le gel prend effet à cette date | — |
| D-01 | Panneau latéral au clic sur un salarié : inclus ou Post-MVP | Post-MVP : les boutons existants couvrent le besoin |
| D-02 | Données nouvelles du bulletin : logo employeur, temps travaillé, soldes de congés, mode de règlement | Inclure le logo et le mode de règlement (données existantes) ; temps et congés en Post-MVP |
| D-03 | Dossier UAT : complet (14 éléments) ou réduit | Réduit : tutoriel FR/EN, données de test, registre d'exécution, rapprochement GL, anomalies connues, Go/No-Go |
| D-04 | Formule légale de l'indemnité de départ (MVP-15) | Décision de la société, avec un expert habilité |
| D-05 | Nombre de jours par mois de la société (prorata, MVP-15) | Idem |
| D-06 | Validateur habilité des règles Burkina Faso (MVP-17) | Nommer la personne et la source datée |

D-04 à D-06 ne bloquent pas la clôture technique. Elles bloquent la réception métier et la production.

## 7. Règles pendant le gel

1. Aucune capacité nouvelle hors §3 sans arbitrage écrit.
2. Chaque correction : branche `module/rh-paie`, migrations jumelles si besoin, parcours nuage et sur site verts avant la PR.
3. Aucun déploiement sur une base métier sans accord distinct du propriétaire.
4. Aucun taux légal saisi sans source datée et validateur (D-06).
5. Un test non exécuté reste « non exécuté », jamais « réussi ».

## 8. Sortie du gel

- **Prêt pour la recette (READY FOR UAT)** : §3 traité, parcours nuage et sur site verts, aucune anomalie bloquante en sécurité, calcul, grand livre ou confidentialité.
- **Réception** : décision du propriétaire après sa recette (fiche `rh-mvp-reception-metier.md`).
- **Production** : décision distincte, après D-04 à D-06 et deux cycles réceptionnés (MVP-17).
