# RH / Paie — suivi MVP-13 avances sur salaire

**Situation au 10 décembre : parcours navigateur complet réussi** sur le tenant Alpha synthétique persistant. Demande, approbation distincte, paiement comptabilisé, retenue proposée/approuvée, recalcul et cycle comptabilisé; solde final récupéré 10 000 XOF, restant 0. Le bloc d’état initial du 9 décembre est une photographie antérieure; les compléments ci-dessous la remplacent. Aucune réception métier ni réglementaire déduite.

**Date : 9 décembre 2026 — branche locale `module/rh-paie-mvp`, migration V219.**

## État

Le code du flux MVP-13 est présent dans le worktree RH : demande numérotée, décision par une autre personne, décaissement comptabilisé et mouvement de trésorerie liés, puis retenue proposée via `payroll_run_variables` et soumise à l’approbation de variable déjà en place. Le compte de créance et la rubrique de retenue se configurent par tenant; l’imputation doit correspondre et reste protégée tant qu’un solde est ouvert. Les avances sur frais V112 gardent leur circuit distinct.

Les adaptations QERP des références Sage 300 et SAP, ainsi que leurs limites, sont consignées dans [la note de conception](../superpowers/specs/2026-12-09-rh-avances-salariales-design.md). Aucun plafond, taux, durée ou règle légale n’a été introduit.

## Vérifications

- `PayrollSalaryAdvanceIT` : 4/4 tests d’intégration verts sous Java 25 / PostgreSQL jetable; inclut auteur/approbateur séparés, journal BQ équilibré, mouvement de caisse, rejeu idempotent, retenue partielle, refus de dépassement, refus avant paiement et protection de l’imputation.
- `OpenApiContractIT` : 4/4; le contrat JSON et le schéma TypeScript généré concordent.
- `tsc --noEmit` : vert.
- `check-migration-twins.mjs` : 178 paires identiques jusqu’à V219.
- Test de page `HrPayments.test.tsx` : ajouté, mais non exécuté. Vitest ne démarre pas, faute de module natif Windows `@swc/core` (`swc.win32-x64-msvc.node`) dans l’installation Node isolée disponible.

## Limites et livraison

La recette ne couvre pas encore un parcours navigateur bout en bout ni tous les cas de refus multi-tenant/droits, rejets puis reprise sur un cycle suivant et approbation/comptabilisation de la retenue. Le module est donc **implémenté, mais la réception MVP-13 reste partielle** jusqu’à la recette front et aux scénarios restants.

Aucune base métier, installation web, donnée métier ou dépendance Node partagée n’a été modifiée. Aucun déploiement n’a été lancé. Le push est en attente : la dernière requête distante a échoué faute d’identifiants GitHub dans cette session.

## Recette complémentaire du 9 décembre 2026

La recette UI isolée démarre sous le compte propriétaire Windows : le blocage natif SWC provenait des droits de matérialisation du cache. Après correction de l'interaction Radix du test (mouseDown sur l'onglet), 27/27 tests front ciblés passent : paiements/avances, dialogue d'import et parsing d'import. Les 6 tests de Paiements comprennent la création d'une demande d'avance. Le contenu UTF-8 des deux contrats générés est intact ; l'affichage PowerShell avait conduit à un diagnostic erroné d'encodage. Les 178 jumelles restent identiques. Le résultat Java conservé est 4/4 PayrollSalaryAdvanceIT, BUILD SUCCESS. La recette UI complète du paiement/récupération et les E2E utilisateur restent à compléter : ces résultats ne valent pas clôture globale du MVP.

Restent explicitement ouverts : MVP-14 (échéances/historique des contrats selon critères), MVP-15 (cas témoin de sortie validé), MVP-16 (recette analytique), recette E2E transverse et MVP-17 (validation réglementaire et deux cycles par personne habilitée). Aucun déploiement métier effectué.
## Recette navigateur complémentaire — paiement et retenue (10 décembre 2026)

Parcours réalisé dans le tenant Alpha synthétique persistant, avec le salarié fictif `EMP-00001` : demande de 10 000 XOF créée par l’auteur, approuvée par le compte distinct, puis paiement avec le compte de caisse de recette. Le système a produit une écriture BQ et une sortie de trésorerie `advance` de −10 000 XOF. Lecture SQL après action : avance `paid`, écriture liée, récupération initiale nulle.

Le premier paiement a exposé deux prérequis absents du clone : exercice fiscal ouvert et rôle comptable `PAYROLL_ADVANCE_RECEIVABLE` mappé. L’exercice 2026 a été créé/ouvert dans la recette; le rôle a été lié au compte actif 4211, déjà utilisé par la rubrique de retenue `exit_deduction`. Ces paramètres sont propres au tenant synthétique et restent conservés.

Le navigateur a aussi reproduit un HTTP 409 SQLSTATE 42883 : `HrQuery` transmettait l’identifiant du compte comme varchar à une fonction SQL qui attend UUID. Le binding est désormais explicitement casté `?::uuid`. Build JDK 25 réussie, API locale seule redémarrée et `/actuator/health` UP. Le même paiement a ensuite réussi.

Le cycle brouillon 2026-12 a été créé et généré via l’interface; la retenue intégrale de 10 000 XOF a été proposée. Son état reste `pending`, le registre affiche 0 XOF disponible, et le calcul est bloqué jusqu’à décision. L’auteur a tenté de l’approuver; le serveur a refusé avec « Droit RH insuffisant dans la société courante », sans changer l’état. L’approbation par l’acteur distinct et le post de ce cycle restent à faire; la retenue n’est donc pas présentée comme soldée.

Correctif V221 : `recovered_amount` additionne uniquement les récupérations approuvées rattachées à des cycles postés. `PayrollSalaryAdvanceIT` : 4/4; `SchemaMigrationIT` : 7/7 sous PostgreSQL 18.6; build API JDK 25 réussie; 180 jumelles V16–V221 identiques; `git diff --check` propre. Aucune donnée ROXGOLD SANGO ni site métier consulté ou déployé.

### Clôture du parcours navigateur — retenue approuvée et postée (10 décembre 2026)

Suite du même E2E : le compte auteur ne peut pas approuver sa variable (« Droit RH insuffisant »). Le compte approbateur distinct l’a approuvée; le préparateur a régénéré le brouillon, dont le net est passé de 220 967,74 à 210 967,74 XOF. Le second acteur a ensuite approuvé le cycle, puis le préparateur a comptabilisé l’écriture SYSCOHADA. Le journal généré est équilibré (débit/crédit 220 967,74 XOF). Vérification SQL finale : avance `paid`, montant 10 000, récupération approuvée sur cycle `posted` 10 000, restant dû 0. Le navigateur affiche « récupéré 10 000 XOF · disponible 0 XOF ».

Le parcours demande → décision séparée → décaissement comptabilisé/trésorerie → retenue bornée → approbation séparée → recalcul → approbation du cycle → comptabilisation est maintenant passé de bout en bout sur Alpha synthétique. L’ensemble des données de recette demeure conservé. Les retours HTTP 409 précédents correspondent au prérequis manquant puis corrigé (mapping comptable); le SQLSTATE 42883 était le défaut JDBC corrigé. Ce scénario ne constitue toujours pas une validation métier sur ROXGOLD ni un visa légal.
