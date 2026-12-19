# QERP — RH & Paie : registre de gel du périmètre (Scope Freeze)

**Référence : HRP-FREEZE-001 | Version 1.0 | 17 décembre 2026**
**Statut : clôturé le 19 décembre 2026.** Gel validé le 17 décembre 2026, MVP réceptionné avec réserves et gel clôturé le 19 décembre 2026 ([HRP-ACCEPT-001](HRP_ACCEPTANCE_RECORD.md)). La réception ne vaut pas autorisation de production.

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
| HRP-UI-03 Données de base → Employé : panneau latéral au clic | Absent : le clic sur une ligne n'ouvre rien ; les actions passent par des boutons | **Inclus (D-01)** : vue « Détails du salarié » en lecture seule depuis la liste (identité, emploi, contrat, statut, dates ; montants selon `hr.view_sensitive`). Le panneau latéral complet avec édition reste Post-MVP |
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
| Bulletin de paie | Contient : identité employeur, salarié, période, date de paiement, devise, lignes, brut, retenues, impôt, net, charges patronales, cumuls de l'année, signatures | **Inclus** : pagination X/Y, référence et version, mention de confidentialité. **Inclus (D-02)** : logo employeur et mode de règlement. Temps travaillé et soldes de congés : Post-MVP |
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

Toute demande nouvelle rejoint ce backlog, sauf arbitrage écrit du propriétaire. Le backlog suivi après la clôture est [HRP_POST_MVP_BACKLOG.md](HRP_POST_MVP_BACKLOG.md).

## 5. Écarts entre HRP-CLOSE-001 et la baseline

| Écart | Proposition |
|---|---|
| Panneau latéral employé (HRP-UI-03) : capacité nouvelle | D-01 : vue de détail en lecture seule incluse ; panneau d'édition Post-MVP |
| Bulletin « maximal » (§9) : plusieurs zones absentes aujourd'hui | Inclure la présentation (pagination, référence, confidentialité) ; logo et mode de règlement inclus, temps et congés Post-MVP (D-02) |
| Cinq guides séparés (§4) | Garder un guide FR/EN unique, chapitres par rôle ; ajouter un démarrage rapide et un guide salarié |
| Dossier UAT de 14 éléments (UAT-HANDOVER §8) | D-03 : dossier réduit |
| Largeurs 360 / 1 024 / 1 440 px | Ajoutées au parcours 111 (HRP-UI-07) |

## 6. Décisions du propriétaire (17 décembre 2026)

| ID | Question | Décision |
|---|---|---|
| D-00 | Valider ce registre | Validé ; le gel prend effet le 17/12/2026 |
| D-01 | Panneau latéral au clic sur un salarié | Panneau d'édition en Post-MVP ; une vue des détails du salarié est exigée dans le lot de clôture |
| D-02 | Données nouvelles du bulletin | Logo employeur et mode de règlement inclus ; temps travaillé et soldes de congés en Post-MVP |
| D-03 | Dossier de recette | Réduit : tutoriel FR/EN, données de test, registre d'exécution, rapprochement GL, anomalies connues, Go/No-Go |
| D-04 | Formule de l'indemnité de départ (MVP-15) | Arrêtée par le propriétaire après consultation de SAP et de Sage Paie & RH ; saisie dans les règles de sortie de la société (V326) |
| D-05 | Jours par mois de la société (prorata, MVP-15) | Idem D-04 ; saisi dans les paramètres de paie de la société |
| D-06 | Validateur des règles Burkina Faso (MVP-17) | Le propriétaire, sur la même base ; chaque taux saisi garde sa source et sa date d'effet |

Ces décisions n'introduisent aucune valeur dans le code : formule, jours par mois et taux restent des paramètres de la société. La réception métier exige encore les bulletins témoins et deux cycles réceptionnés (MVP-17).

## 7. Règles pendant le gel

1. Aucune capacité nouvelle hors §3 sans arbitrage écrit.
2. Chaque correction : branche `module/rh-paie`, migrations jumelles si besoin, parcours nuage et sur site verts avant la PR.
3. Aucun déploiement sur une base métier sans accord distinct du propriétaire.
4. Aucun taux légal saisi sans source datée ; le validateur est le propriétaire (D-06).
5. Un test non exécuté reste « non exécuté », jamais « réussi ».

## 8. Sortie du gel

- **Prêt pour la recette (READY FOR UAT)** : §3 traité, parcours nuage et sur site verts, aucune anomalie bloquante en sécurité, calcul, grand livre ou confidentialité.
- **Réception** : décision du propriétaire après sa recette (fiche `rh-mvp-reception-metier.md`).
- **Production** : décision distincte, après saisie des paramètres D-04 à D-06, bulletins témoins et deux cycles réceptionnés (MVP-17).

## 9. Avancement du lot de clôture (18 décembre 2026, branche `module/rh-paie`)

| Élément | État | Preuve |
|---|---|---|
| HRP-UI-02 Pagination | **Fait** : demandes, soldes, types, comptes libre-service et annuaire des salariés paginés par 15 ; la recherche porte sur toute la liste et accepte plusieurs mots (« EMP-00012 congé ») | `HrTime.test.tsx`, `Employees.test.tsx` ; parcours 95, 110, 129 |
| HRP-UI-03 Détails du salarié (D-01) | **Fait** : bouton « Détails » par ligne, vue en lecture seule (identité, emploi, paie) ; salaire, banque et mode de règlement masqués sans `hr.view_sensitive` | `Employees.test.tsx` ; boîte ajoutée au parcours 111 |
| HRP-UI-04 Rapports | **Expliqué à l'écran** : quand le registre est vide, l'écran dit combien de cycles de la période ne sont pas comptabilisés et donne le dernier mois comptabilisé. Reproduction avec le propriétaire encore à faire | `HrReporting.tsx` |
| HRP-UI-01 Rubrique | **Fait** : libellé « Taux (%) », aide « quantité × taux », espacement des interrupteurs sur téléphone ; le parcours 111 ouvre une rubrique en mode édition, mesure les cinq modes de calcul à chaque largeur, puis « Annuler » (rien n'est enregistré) | `HrPayrollComponentsCard.tsx` ; parcours 111 |
| HRP-UI-05 Référentiels | **Fait** (présentation seule, données inchangées) : un tableau standard (libellé, référentiel, code, ordre, action en masse, état Actif / Inactif, actions), filtre « Référentiel affiché », recherche multi-mots et pagination par 15 communes aux écrans RH (`HrListControls`) ; formulaire titré « Nouvelle valeur » / « Modifier « … » », code et référentiel verrouillés en modification, bouton « Annuler » | `HrMovementSettingsCard.test.tsx` (4 tests) ; parcours 95 |
| HRP-UI-06 Mon espace RH | **Fait** pour demande, approbation et solde : parcours 129 (le second membre rattaché à un salarié envoie sa demande, l'administrateur l'approuve, le solde passe de 5 à 3). Le bulletin n'est pas dans « Mon espace RH » au MVP | parcours 129 |
| HRP-UI-07 Responsive | **Fait** : 320, 360, 390, 640, 768, 1 024, 1 280 et 1 440 px (640 et 320 px = 1 280 px zoomé à 200 % et 400 %, recomposition WCAG 1.4.10) ; clavier : sur les 10 écrans RH, Tab atteint le contenu, ne reste bloqué sur aucune commande et chaque commande ciblée est visible avec un indicateur de focus. Correction : lignes de « Contrôle » repliées sous 340 px | parcours 111 (2 tests) |
| Bulletin : mode de règlement, confidentialité (D-02) | **Fait** : mode de règlement de la fiche (« non renseigné » sans droit bancaire), mention de confidentialité | `PayrollComponentLinesDialog.test.tsx` |
| Bulletin : logo employeur (D-02), pagination X/Y, référence et version | **Fait** (18/12, V331 appliquée sur Supabase le 18/12, registre 209) : logo PNG ou JPEG (290 Ko au plus) chargé dans Paramètres → Société par l'administrateur, gardé dans `tenants.logo`, imprimé en tête de toutes les pièces par le moteur commun ; une image illisible n'empêche pas l'édition. « Page X / Y » était déjà imprimé sur chaque page. Le bulletin porte la ligne « Référence du bulletin » (`BUL-<période>-<matricule>-<cycle>`). Tests : `VentesPiecesCompletesIT.logoDeLaSociete`, `document-pdf-layout.test.ts`, `PayrollComponentLinesDialog.test.tsx`. **À déployer** : V331 sur Supabase avant tout front qui lit `logo` Le logo se charge aussi à l'étape 2 (profil) de l'assistant de création de société (`CompanyLogoField`, commun aux deux écrans). |
| Parcours sur site | **Exécutés** le 18/12 sur une pile jetable (PostgreSQL vide → V331 par Flyway, API de la branche, comptes de test repris du nuage, société sur site). RH verts : 95, 96, 108, 109, 110, 111 (dont clavier et zoom), 129. Suite complète : 73 réussis sur 80 parcours métier, 6 sur 9 éditions. Échecs hors périmètre de la branche (écrans non modifiés) : 61 CRM, 70 stocks, 91 immobilisations, 92 budget, 100 projets (libellés ou sélecteurs du parcours en décalage avec l'écran), 99 notes de frais (le parcours capte le téléchargement anonyme de l'aperçu au lieu du fichier nommé), 107 / 109 / 110 (pas de moteur PDF dans la pile jetable). 127 non chargé : `@axe-core/playwright` absent des dépendances installées | `test-results-sur-site` |

## 10. Clôture du gel (19 décembre 2026)

Le propriétaire a prononcé la réception formelle du MVP et la clôture du gel le 19 décembre 2026 : procès-verbal [HRP-ACCEPT-001](HRP_ACCEPTANCE_RECORD.md). Le lot de clôture est complet (PR #55 à #58). HRP-UI-04 : le rapport a été refait (registre par période, tendances, parcours 131) ; reste à le confirmer pendant la recette métier.

Les décisions D-04 et D-05 restent des **paramètres de la société**. Leur saisie est suivie comme réserves PMV-01 et PMV-02 dans [HRP_POST_MVP_BACKLOG.md](HRP_POST_MVP_BACKLOG.md), avec les références de la loi n° 013-2026/ALP (Code du travail promulgué par le décret n° 2026-0613/PF du 25 mai 2026) et de la convention collective interprofessionnelle du 9 juillet 1974. Elles doivent être levées avant la production des traitements de sortie.
