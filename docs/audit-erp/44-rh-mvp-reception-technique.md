# RH / Paie MVP — état de réception technique

État du 9 décembre 2026, branche module/rh-paie. Les preuves ci-dessous distinguent les tests synthétiques de la validation métier. Les journaux consolidés en fin de document font foi pour la dernière exécution. Aucun visa réglementaire n'est inféré d'un test.

| Critère | Couverture technique | Réception restante |
|---|---|---|
| MVP-01 Confidentialité | RPC/RLS, montants sensibles et caches utilisateur ; PayrollConfidentialityIT | Vérification des rôles réels et exports sur la société cible |
| MVP-02 Calcul obsolète | Signatures de sources, révisions et garde approbation/comptabilisation ; PaieMvpIntegrityIT | Recette utilisateur des changements de sources |
| MVP-03 Aperçu comptable | Serveur commun à l'aperçu et à l'écriture ; PaiePostingPreviewIT | Visa comptable des comptes/axes locaux |
| MVP-04 Éligibilité | Présence datée, sorties et régularisations ; PayrollPreparationIT, PaieProrataPresenceIT, PayrollExitSettlementIT | Cas témoins approuvés |
| MVP-05 Matricules | Numérotation et dépassement contrôlés ; PaieMvpIntegrityIT | Série société revue |
| MVP-06 Historique | Instantanés et immuabilité des bulletins ; PaieMvpIntegrityIT | Réédition utilisateur témoin |
| MVP-07 Modèles | Révisions et application additive sans écraser les exceptions ; PayrollTemplatesIT | Essai collectif réel |
| MVP-08 Initialisation | Reprise en brouillon avec provenance serveur ; PaieReglesVersionneesIT | Validation explicite des règles Burkina Faso |
| MVP-09 Saisie collective | Montant/quantité, simulation et approbation distincte ; PayrollPreparationIT | Essai gestionnaire |
| MVP-10 Import de variables | Prévisualisation, erreurs, idempotence ; PayrollPreparationIT | Fichier réel contrôlé |
| MVP-11 Mise à jour salariés | Identité et mouvements proposés ; PayrollEmployeeUpdateIT, PayrollEmployeeMovementImportIT | Recette navigateur réelle |
| MVP-12 Préparation | Anomalies et actions dans le cycle ; PayrollPreparationIT | Revue du gestionnaire |
| MVP-13 Avances | Versement, GL/trésorerie et retenue liée ; PayrollSalaryAdvanceIT et tests UI | Paiement/récupération E2E réel et visa |
| MVP-14 Contrats | Registre documentaire, révisions, justificatifs et rappels configurables ; HrContractsIT | Contrats réels et recette utilisateur |
| MVP-15 Sortie | Départ/congés/variables/paie/paiement ; règles de sortie validées par un tiers, indemnité de congés (maintien ou dixième), indemnité de départ par barème d'ancienneté, reçu et certificat (V326) ; PayrollExitSettlementIT, PayrollExitPayoutIT | Barème, assiette, jours par mois et motifs de la société validés ; cas témoin réel |
| MVP-16 Analytique | Ventilation des charges par salarié/axes, équilibre, total ventilé = brut + charges patronales ; PaieReglesVersionneesIT | Visa des axes et centres réels |
| MVP-17 Réglementaire | Fiche de réception préparée | Non clôturé : règles validées, bulletins témoins, deux cycles réceptionnés |

Le scénario de sortie utilise des montants et taux fictifs et ne liquide pas automatiquement des congés non pris. Ce périmètre doit être complété/validé selon les règles retenues par le gestionnaire habilité. Les contrats documentaires ne modifient pas l'emploi ni la paie.

Supports : docs/guides/rh-mvp-reception-metier.md ; docs/guides/rh-sortie-dernier-paiement.md ; docs/guides/rh-contrats-echeances.md.
## Recette consolidée V220 — 9 décembre 2026

Résultats effectivement obtenus : 80/80 tests d'intégration dans le runner regroupé de treize classes, puis 4/4 PayrollEmployeeMovementImportIT dans un runner distinct ; 55/55 tests unitaires ; 176/176 tests front RH dans le dossier isolé ; TypeScript applicatif réussi dans ce dossier ; 179 jumelles identiques. OpenApiContractIT et SchemaMigrationIT font partie des 80 tests regroupés. Preuves : tmp/rh-mvp-consolidated-v220.log, tmp/rh-mvp-v218-movement-final.log, rapport rh-front-consolidated-green.json du dossier temporaire qerp-rh-v218-front-validation.

PayrollExitSettlementIT passe sur les fonctions réelles de congés, mouvement, variables, calcul, approbation, comptabilisation et paiement : net fictif de 167 000, deux écritures équilibrées, solde nominatif final nul, refus de double lot et ligne figée. Les premiers échecs portaient sur la fixture (statut non configuré et rubrique de montant nul), corrigée selon les contraintes existantes ; aucune garde produit n'a été affaiblie.

La recette a aussi conduit à remplacer les codes libres de poste/service/contrat/statut du mouvement individuel par les choix configurés. Les statuts dépendent du type choisi et sont effacés lors d'un changement de type. Deux régressions INPUT/SELECT ont échoué avant correction puis passent. Deux fixtures UI anciennes ont été alignées sur useAuth et get_hr_payroll_settings (V210), sans modifier les permissions produit.

Le MVP global n'est pas déclaré réceptionné : E2E sur société cible, validation des indemnités/droits restants et documents de sortie, barèmes/bulletins témoins locaux et deux cycles validés restent nécessaires. La fiche docs/guides/rh-mvp-reception-metier.md permet de consigner ces validations. Aucun déploiement ni donnée métier réelle modifiée pendant cette recette.
## Recette navigateur RH — 9 décembre 2026 (staging synthétique)

La correction du mapping JDBC `java.sql.Date` conserve désormais les dates civiles `YYYY-MM-DD` dans les réponses API. `HrDateSerializationIT` valide les dates d'embauche et de sortie sans fuseau horaire. Vérification sur le navigateur réel relié au build API isolé : l'annuaire affiche `01/01/2020` et `15/11/2026`, et la date d'embauche héritée remplit correctement le champ date du registre contractuel.

Parcours réalisé avec l'employée synthétique Awa Exit dans la copie de recette Alpha : création documentaire numérotée automatiquement `CTR-2026-0001`, révision `CTR-2026-0002` avec motif, conservation de la version précédente en état « Remplacé », calcul du rappel au 14/10/2026 avec délai configuré à 30 jours, et téléchargement effectif de `registre-contrats.xlsx`. Console navigateur : 0 erreur. Captures : `output/playwright/rh-contract-register-revision.png` et `output/playwright/rh-contract-reminder-setting.png`.

Validation API dédiée sous JDK 25 : 55/55 tests unitaires et `HrDateSerializationIT` 1/1, migrations jusqu'à V220, BUILD SUCCESS (`tmp/rh-date-validation/date-validation.log`). Ce staging repose sur une base clonée de fixtures synthétiques. Les contrats et le délai saisis y sont conservés. Aucune donnée ROXGOLD SANGO ni autre donnée métier réelle n'a été consultée/modifiée ; aucun site métier n'a été déployé.

MVP-14 dispose maintenant d'une recette navigateur technique sur staging, mais attend toujours la recette utilisateur sur contrats/documents réels. MVP-11 mise à jour CSV, MVP-13 paiement et récupération d'acompte dans le navigateur, cas métier d'indemnités de sortie, validation locale des barèmes/bulletins témoins et deux cycles paie approuvés demeurent à réceptionner. Aucune conclusion de conformité légale n'est tirée de ces essais.
### Parcours complémentaire MVP-11 — mise à jour CSV en navigateur

Dans le même staging synthétique, téléchargement du modèle CSV d'identité, chargement d'un CSV limité à `matricule,last_name`, simulation serveur (1 ligne acceptée, 0 refusée, sans écriture), puis confirmation. L'annuaire affiche le nouveau nom et conserve le prénom, le salaire, le statut et les dates absents du fichier. Console navigateur : 0 erreur. Capture : `output/playwright/rh-employee-csv-update.png`. Le salarié concerné et la modification restent dans la base de recette.

Ce scénario ne couvre pas encore l'import par CSV d'un mouvement de salaire/emploi et son approbation par un second acteur ; cette partie demeure dans la réception MVP-11.
## MVP-03 — aperçu d'écriture API et navigateur corrigé

La recette navigateur du cycle `2026-11` comptabilisé a révélé que le hook appelait `/api/v1/hr/payroll/runs/{id}/posting-preview`, route absente du contrôleur Java (404), malgré la fonction SQL `preview_payroll_posting` déjà testée et utilisée côté Supabase. Ajout d'une route GET protégée qui délègue directement à cette fonction SQL ; aucun calcul comptable n'est réimplémenté côté Java. Le contrat OpenAPI servi et `src/api/qerp-schema.ts` ont été régénérés. `PaiePostingPreviewIT` : RED 404 puis 3/3 verts ; `OpenApiContractIT` 4/4 vert ; `api:check` et TypeScript applicatif verts ; tests front ciblés aperçu/variables 20/20.

Après remplacement du JAR sur le seul staging local, le même cycle affiche « Écriture équilibrée », débit 170 000 XOF, crédit 170 000 XOF, avec comptes 661, 4211 et 422. Console navigateur : zéro erreur. Captures : `output/playwright/rh-posting-preview-balanced.png`. Le texte d'aide a été corrigé pour ne plus prétendre que l'aperçu est un miroir calculé côté client.

La base est une copie de fixtures synthétiques conservée pour recette. Aucun site métier n'a été déployé. Le visa comptable local et la recette sur la société réelle restent requis.