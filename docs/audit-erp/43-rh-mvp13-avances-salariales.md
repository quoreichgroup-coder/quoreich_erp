# RH / Paie — suivi MVP-13 avances sur salaire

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