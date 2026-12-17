# Plan — avances sur salaire MVP-13

## Objectif

Ajouter le circuit demande → approbation → paiement comptabilisé → retenue liée, en réutilisant la trésorerie, le grand livre et les variables de paie QERP. Aucun déploiement sur les bases métier.

## Contraintes

- Branche de travail RH : `module/rh-paie-mvp`; livrable précédent poussé sur `origin/module/rh-paie`.
- Réserver V219 et `20261209100000_rh_avances_salariales.sql` après vérification des deux répertoires.
- Ne pas modifier les avances de frais, les bulletins clôturés, les taux/règles légales, les branches Stocks/Immobilisations ni les dépendances partagées.
- Synchroniser les migrations Flyway/Supabase à l’octet près.

## Étapes

- [x] Relever la définition des comptes, des mouvements de trésorerie et des permissions de paie; confirmer le compte configurable et la rubrique de retenue paramétrée.
- [x] Écrire les tests SQL Java pour séparation auteur/approbateur, paiement confirmé, écriture équilibrée et rapprochée, idempotence, solde partiel, refus de dépassement et protection du compte/rubrique pendant un solde ouvert.
- [x] Implémenter V219 : rôle comptable configurable, registre de demandes, réglage de rubrique de récupération, paiements atomiques, tentatives de retenue reliées aux variables et RPC de lecture/décision.
- [x] Raccorder HrQuery/HrController/OpenAPI et générer le schéma client.
- [x] Ajouter les hooks, un panneau « Avances sur salaire » dans Paiement des salaires et l’onglet de paramétrage de la rubrique de retenue.
- [ ] Exécuter les tests UI du cycle et du paramétrage; le test Vitest ajouté attend une installation Node isolée réparable.
- [x] Exécuter la recette ciblée Java 25/PostgreSQL jetable (4/4), TypeScript, OpenAPI (4/4) et contrôle des jumelles (178 paires).
- [x] Mettre à jour l’audit RH avec l’état de réception MVP et les limites restantes.

## Vérification effectuée

`PayrollSalaryAdvanceIT` passe 4/4 avec 55 tests unitaires verts. La recette vérifie la numérotation, l’approbation par un autre compte, l’écriture BQ équilibrée et le mouvement de trésorerie, la retenue liée soumise au workflow normal, l’idempotence, le refus de sur-récupération, et l’immuabilité du compte/rubrique tant qu’un solde reste dû. `OpenApiContractIT` passe 4/4 et le schéma TypeScript correspond au JSON produit. `tsc --noEmit` passe. Les 178 paires de migrations jusqu’à V219 sont identiques.

Limite : le test de page a été ajouté, mais Vitest ne démarre pas car `@swc/core` ne contient pas son module natif Windows (`swc.win32-x64-msvc.node`); le dossier temporaire précédent est verrouillé par un autre processus. Aucun paquet partagé n’a été remplacé. Aucun déploiement ni push n’a été exécuté.

## Recette complémentaire du 9 décembre 2026

La recette UI isolée démarre sous le compte propriétaire Windows : le blocage natif SWC provenait des droits de matérialisation du cache. Après correction de l'interaction Radix du test (mouseDown sur l'onglet), 27/27 tests front ciblés passent : paiements/avances, dialogue d'import et parsing d'import. Les 6 tests de Paiements comprennent la création d'une demande d'avance. Le contenu UTF-8 des deux contrats générés est intact ; l'affichage PowerShell avait conduit à un diagnostic erroné d'encodage. Les 178 jumelles restent identiques. Le résultat Java conservé est 4/4 PayrollSalaryAdvanceIT, BUILD SUCCESS. La recette UI complète du paiement/récupération et les E2E utilisateur restent à compléter : ces résultats ne valent pas clôture globale du MVP.

Restent explicitement ouverts : MVP-14 (échéances/historique des contrats selon critères), MVP-15 (cas témoin de sortie validé), MVP-16 (recette analytique), recette E2E transverse et MVP-17 (validation réglementaire et deux cycles par personne habilitée). Aucun déploiement métier effectué.