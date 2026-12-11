# RH et Paie : matrice de réception du MVP

## État actualisé — 10 décembre 2026

Le tableau d’inventaire qui suit est le point de départ du 8 décembre; les résultats postérieurs ci-dessous le mettent à jour. Sur la branche `module/rh-paie`, MVP-13 a passé le parcours navigateur synthétique complet jusqu’au solde récupéré nul. MVP-15 a passé un témoin d’intégration synthétique de départ/dernier cycle/paiement, sans calcul d’indemnité légale. MVP-16 (ventilation analytique simple) est revalidé 1/1. MVP-14 a son registre et son E2E documentaire sur Alpha de recette. Ces essais techniques ne sont pas une réception métier de ROXGOLD SANGO.

**Encore requis pour la réception globale :** visa par personnes habilitées des barèmes et bulletins témoins, vérification des documents/indemnités/congés non pris du départ, et deux cycles complets sur la société cible. Aucun site métier n’a été déployé. Derniers commits poussés : `a9a287b`, `d356e73`, `d6f39a2`, `809d350`.

Inventaire du 8 décembre 2026 sur `main` au commit `7cbcd13b609d2bfc8388f6062c8fbdadfbccb800`.
Exécution isolée dans `module/rh-paie-mvp` ; aucun déploiement métier. Le cadrage de référence est
`docs/impove/QERP_Audit_RH_Paie_MVP.md`.

| Critère | État initial confirmé | Réutilisation et écart à traiter | Preuve principale |
|---|---|---|---|
| MVP-01 Confidentialité | Lectures Java et REST de montants sous view_payroll ; détail sensible déjà séparé | Protéger les lectures au serveur et adapter les métadonnées visibles | HrQuery ; V87, V183, V185 |
| MVP-02 Obsolescence | Calcul, précontrôle et séparation des fonctions présents | Vérifier puis marquer les changements applicables et bloquer l'approbation périmée | V150/V151 et V103 |
| MVP-03 Aperçu | Agrégation React différente de la ventilation SQL réelle | Partager les lignes comptables serveur, avec analytique et salarié | PayrollRunDialog ; V175/V183 |
| MVP-04 Éligibilité | Moteur proratisé présent ; formulaire variable filtre actif courant | Lire la population applicable à la période depuis le serveur | V148/V150 ; PayrollVariablesPanel |
| MVP-05 Matricules | Compteur serveur et unicité présents ; lpad dans une boucle | Refus explicite avant dépassement de largeur | V95 next_hr_employee_number |
| MVP-06 Réédition | Rubriques/règles photographiées ; poste historique ; identité courante encore jointe | Photographier les données d'édition sans inventer l'identité ancienne manquante | V179/V185 ; HrQuery.payrollLines |
| MVP-07 Modèles | Affectations individuelles datées existantes | Groupes réutilisables avec simulation et exceptions conservées | V85/V88/V150 |
| MVP-08 Initialisation | Versions de règles et import des salariés présents | Reprendre uniquement des paramètres fournis et leur provenance, en brouillon | V149 ; HrPayrollSettings |
| MVP-09 Collectif | Saisie individuelle et validation par un tiers présentes | Grille sur les mêmes variables, quantité distincte du montant | PayrollVariablesPanel ; V150 |
| MVP-10 Import variables | Import salarié existant, pas le lot de variables | Prévisualisation, erreurs ligne, références serveur et réimport sans doublon | V178 ; create_payroll_run_variable |
| MVP-11 Mise à jour salariés | Simulation et journal d'import V178 ; mouvements datés | Mise à jour explicite par matricule ; rémunération via mouvements approuvés | V178/V185 |
| MVP-12 Préparation | Précontrôle et transfert des temps présents | Afficher anomalies et corrections dans le cycle existant | PayrollRunDialog ; V152 |
| MVP-13 Acomptes | Lots de paiement V154 ; aucune avance salariale métier confirmée | Versement confirmé avant retenue, circuit réutilisé et idempotence | use-hr-payments ; V154/V183 |
| MVP-14 Contrats/justificatifs | Justificatifs salarié/mouvement V174 ; événements RH datés | Ne pas recréer le service documentaire ; vérifier contrat successif et alertes | V174 et EmployeeMovementDialog |
| MVP-15 Départ | Prorata, absences et régularisations disponibles | Préparation des éléments de sortie ; conventions et cas témoin à valider | V148/V151/V152 |
| MVP-16 Analytique | Ventilation par salarié et axes, reprise dans écriture | Préserver et tester égalité aperçu/écriture | V175/V177/V183 |
| MVP-17 Réglementaire | Structures paramétrables ; aucune validation juridique déduite | Sources officielles, décision habilitée, bulletins témoins et deux cycles métier | Checklist du cadrage |

## Références officielles et adaptations

- [Sage 100 Paie & RH](https://www.sage.com/fr-fr/produits/sage-100-paie-rh/) : repère fonctionnel pour les modèles et la préparation. QERP conserve ses rubriques, ses affectations et son circuit d'approbation.
- [Sage : importer au format VM](https://fr-kb.sage.com/portal/app/portlets/results/viewsolution.jsp?solutionid=211010150073404&view=print) distingue nombre, base et montant. QERP reprend cette distinction dans la saisie et la simulation Excel/CSV, avec références idempotentes, sans copier le format propriétaire.

## Preuves d'exécution

- Référence initiale : 37 tests unitaires ciblés réussis (moteur, bulletin, périodes, import salariés et variables).
- Recette centrale `tmp/rh-mvp-green4.log` : compilation réussie, 55 tests unitaires et 40 tests d'intégration RH réussis. Les quatre classes d'intégration PaiePostingPreviewIT (2), PayrollConfidentialityIT (10), PaieMvpIntegrityIT (17) et PayrollPreparationIT (11) passent. PostgreSQL 18.6 jetable a appliqué 188 migrations jusqu'à V214.
- `npm run db:check-twins` : 173 paires Flyway/Supabase synchronisées, V16 à V214. L'aperçu serveur est comparé aux lignes comptabilisées; le flux confidentiel, les révisions, l'historique, les variables et l'éligibilité ont des cas SQL dédiés.
- `npm run api:check` n'a pas pu s'exécuter : la dépendance partagée `@redocly/openapi-core` est absente. Les nouvelles suites front ne sont pas encore validées; les dépendances `vitest`, `@adobe/css-tools` et `@jridgewell/sourcemap-codec` manquent dans le `node_modules` partagé. Aucun paquet n'a été installé dans le checkout voisin.
- Les migrations et le code restent dans le worktree `module/rh-paie-mvp`; aucune base métier n'a été déployée. Le droit de lecture a été validé par les tests techniques, pas par une campagne E2E utilisateur.
- L'avancement technique de MVP-01 à MVP-06 et MVP-09/10/12 est couvert par les lots V210–V214 et les suites ci-dessus. MVP-07/08/11/13/14/15 ne sont pas déclarés complets; ils réutilisent des fonctions présentes mais requièrent encore analyse/recette dédiée. MVP-17 reste ouvert : règles officielles BF validées, bulletins témoins acceptés et deux cycles complets n'ont pas été fournis.
- `npm run api:check` n'a pas pu s'exécuter : la dépendance partagée `@redocly/openapi-core` est absente. Les nouvelles suites front ne sont pas encore validées; les dépendances front manquent dans le `node_modules` partagé. Aucun paquet n'a été installé dans le checkout voisin.
- Les cases non réceptionnées ne doivent pas être présentées comme livrées ou conformes.

## Reprise technique du 9 décembre 2026

### Complément V218 : propositions de mouvements par CSV

V218 et sa jumelle ajoutent `movement` aux lignes de mise à jour V217. La simulation réutilise `create_employee_movement` dans une sous-transaction annulée; la confirmation corrige l'identité et crée le mouvement en attente dans une transaction atomique. La proposition nécessite `manage_employees`, `create_employee_movement` et `view_sensitive`; l'approbation par une autre personne reste le workflow existant. L'empreinte inclut les mouvements, les référentiels du tenant et la date de simulation. Le journal d'import conserve le mouvement créé.

Référence : [Sage, exporter et importer un fichier salariés](https://fr-kb.sage.com/portal/app/portlets/results/viewsolution.jsp?solutionid=211010160115551). Adaptation QERP : référentiels actifs et validation datée, conservation des champs absents, aucune application directe du salaire proposé. L'écran propose deux modèles CSV (identité et mouvements); le second évite de ressaisir l'identité du salarié.

Preuves : RED V217 = 3 échecs fonctionnels sur 3 (mouvement ignoré, motif non contrôlé, simulation non invalidée par mouvement concurrent). Recette finale V218 = 7/7 intégration et 55 tests unitaires, Java 25/PostgreSQL synthétique isolé; réimport, auto-approbation et lien journal/mouvement vérifiés. Migrations jumelles : 177 paires identiques. La revue a aussi reproduit un effacement de compte bancaire absent du CSV pour un administrateur; sa conservation est corrigée dans V218 et le test de non-régression passe.

Validation front restaurée dans un dossier temporaire isolé (`npm ci --offline`), sans modifier les dépendances partagées : 33/33 tests Vitest (parseur, dialogues d'import et de mise à jour, modèles et règles), typecheck complet et génération/contrôle du client OpenAPI réussis. Trois imports de modules inexistants dans `use-payroll-templates.ts` sont corrigés; les fixtures des tests de modèles utilisent maintenant réellement le sélecteur Radix et un cas comportant un ajout. Les erreurs `DialogContentProps` n'apparaissent plus avec les dépendances isolées. Preuves dans `output/rh-mvp-v218/`. Recette E2E utilisateur et déploiement métier non effectués.

- **MVP-07** : V215 et sa jumelle ajoutent les modèles datés de rubriques et une simulation hashée. Application additive, verrouillée par salarié/rubrique; une affectation qui chevauche la période est signalée et conservée sans réactivation ni écrasement. `PayrollTemplatesIT` : 3/3.
- **MVP-08** : V216 et sa jumelle enregistrent `source_kind`, `source_version_id` et `source_snapshot`. La provenance est recalculée depuis la source du tenant côté serveur; un instantané reçu du navigateur est ignoré. Les reprises restent des brouillons. `PaieReglesVersionneesIT` : 10/10, incluant le test d'instantané forgé.
- **MVP-09/10** : le lot V213 fournit le mode collectif et l'import CSV/XLSX, la distinction montant/quantité, simulation et confirmation atomique. `PayrollPreparationIT` : 11/11.
- **MVP-11** : V217 ajoute une mise à jour d'identité par matricule, liée à sa simulation et à son journal, avec empreinte anti-périmée, verrou salarié et refus des colonnes de rémunération/emploi. Champs absents préservés. `PayrollEmployeeUpdateIT` : 3/3. Écran distinct ajouté. Les deux routes de simulation/application sont maintenant décrites dans OpenAPI; la génération/vérification de `qerp-schema.ts` reste à exécuter quand `@redocly/openapi-core` sera restauré. Recette front bloquée par l'absence de Vitest. Le flux CSV ne crée pas encore de mouvements de rémunération automatiquement; MVP-11 reste partiel.
- **Vérification** : 176 migrations jumelles synchronisées (V16–V217). Sept suites d'intégration Paie : 56/56; 55 tests unitaires verts. `npm.cmd test` échoue au démarrage, binaire `vitest` absent. Aucun déploiement métier effectué.
- **À poursuivre** : MVP-11 génération de mouvements approuvables depuis la simulation si requis; MVP-13 acomptes sur salaire confirmés; MVP-14/15 et réception réglementaire MVP-17. MVP-16 demeure la ventilation analytique simple déjà présente, à faire recevoir fonctionnellement.

## Recette navigateur complémentaire du 10 décembre 2026 — MVP-11

Le staging synthétique Alpha confirme le flux CSV de mouvement : proposition salariale `EMP-00001`, simulation/confirmation, maintien du salaire à 250 000 XOF tant que la demande est en attente, refus serveur d’auto-approbation (« Droit RH insuffisant dans la société courante »), puis approbation par un second acteur et salaire mis à jour à 300 000 XOF. L’historique indique « Approuvé ». Données conservées dans le staging; aucune société métier ni installation publiée.

Capture locale : `output/playwright/rh-movement-import-approved.png`. MVP-11 a reçu ce parcours UI; le MVP global reste ouvert pour MVP-13 E2E complet, MVP-15 cas témoin/droits/documents, et MVP-17 (visa des règles locales et deux cycles complets par les personnes habilitées).

### MVP-13 — parcours navigateur complémentaire (10 décembre 2026)

Dans Alpha (recette synthétique), avance 10 000 XOF créée puis approuvée par un second acteur. Paiement réussi après ouverture de l’exercice 2026, paramétrage du rôle de créance sur le compte actif 4211 et correction JDBC `?::uuid`; écriture BQ et trésorerie `advance` −10 000 XOF vérifiées en base. Retenue intégrale proposée dans le cycle brouillon 2026-12, état pending; auto-approbation refusée par le serveur. Le cycle n’a pas encore été approuvé/posté par un second acteur, donc la récupération comptable reste non soldée. V221 : correction du solde récupéré affiché; tests d’intégration 4/4 et migration 7/7, 180 jumelles synchronisées. Détails : `docs/audit-erp/43-rh-mvp13-avances-salariales.md`. Aucun site métier ni donnée ROXGOLD SANGO.
Complément MVP-13 : la retenue de 10 000 XOF a été approuvée par un second acteur, puis le cycle a été recalculé (net 210 967,74 XOF), approuvé par un autre utilisateur et comptabilisé. Le journal est équilibré; l’avance affiche récupéré 10 000 / disponible 0, confirmé par SQL (`paid|10000|10000|0`). Le scénario technique navigateur est complet dans le tenant Alpha synthétique. Aucun visa métier sur données réelles ni validation légale n’en découle.
### MVP-15 — témoin technique synthétique (10 décembre 2026)

`PayrollExitSettlementIT` passe 1/1 (55 tests unitaires, BUILD SUCCESS; Java25/PostgreSQL18.6 jetable). Le scénario couvre congé approuvé pris avant départ, mouvement de sortie daté approuvé par un tiers, calcul du dernier cycle (prorata + variables approuvées), précontrôle et approbation distincts, écriture équilibrée, lot cash approuvé, règlement et solde nominatif nul; un nouveau lot en double est refusé. Paramètres et prime/retenue explicitement fictifs à taux d’impôt/cotisations nuls; aucun montant d’indemnité légale ou congé non pris n’est évalué. Détails : `docs/audit-erp/44-rh-mvp15-sortie-temoin.md`. MVP-15 demeure en attente du cas témoin et visa métier de la société cible.
### MVP-16 — revalidation analytique (10 décembre 2026)

`PaieReglesVersionneesIT#ventilationAnalytique` : 1/1, 55 tests unitaires, `BUILD SUCCESS` sous Java25/PostgreSQL18.6 jetable (`tmp/rh-mvp16-analytics.log`). Cela revalide la ventilation analytique simple existante et son intégration à la paie; pas de ventilation multi-axes pondérée/date-effective ni visa métier ROXGOLD.

## Campagne de non-régression RH/Paie — 10 décembre 2026

Suite ciblée exécutée avec `scripts/dev/test-rh-mvp.ps1` sous JDK 25 et PostgreSQL 18.6 jetable. Les 14 suites d’intégration demandées couvrent contrats, confidentialité, imports, mises à jour, modèles, préparation et variables, avances, départ/règlement, aperçu comptable, prorata, règles versionnées, migrations et OpenAPI : **85/85 tests d’intégration réussis**. Le cycle Maven a également exécuté **55/55 tests unitaires**, avec `BUILD SUCCESS` (6 min 13 s). Log : `tmp/rh-mvp-dec10-regression.log`.

`npm run db:check-twins` confirme **180 paires synchronisées de V16 à V221**. `git diff --check` est propre. Cette campagne valide les workflows techniques sur données synthétiques; elle ne vaut ni visa réglementaire, ni recette utilisateur ROXGOLD SANGO, ni autorisation de déploiement.
