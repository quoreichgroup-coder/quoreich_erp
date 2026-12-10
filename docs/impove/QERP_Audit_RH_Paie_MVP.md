# QERP — Audit actualisé et MVP incrémental RH & Paie

## Situation opérationnelle actualisée — 10 décembre 2026

Les sections datées du 8 décembre ci-dessous sont le cadrage et l’audit de départ; les addenda de décembre font foi pour les travaux récents. MVP-13 est parcouru de bout en bout dans Alpha synthétique, jusqu’au remboursement de l’avance par une retenue approuvée et postée. MVP-14 registre documentaire testé dans le navigateur synthétique. MVP-15 circuit du dernier salaire et paiement testé par `PayrollExitSettlementIT` (montants fictifs, aucune indemnité réglementaire calculée). MVP-16 ventilation simple revalidée 1/1.

Le MVP global n’est pas reçu. Restent le visa des règles locales et bulletins témoins, la vérification habilitée des documents/indemnités et congés non pris au départ, puis deux cycles de paie complets sur la société cible. ROXGOLD SANGO n’a pas été utilisé dans ces essais; aucun site métier déployé. Ne pas confondre test synthétique avec validation légale ou métier.

**QUOREICH GROUP — 8 décembre 2026**
**Statut : proposition de cadrage à valider — aucune refonte**

## 1. Mission et contraintes

Agir comme architecte ERP, consultant RH/Paie et développeur senior. Consolider le module existant en s'inspirant de Sage 100 Paie & RH. Ne pas reconstruire le moteur, les menus, les écrans ou les services déjà opérationnels. Première localisation : Burkina Faso, dans le contexte OHADA.

Conserver React/TypeScript, Spring Boot, PostgreSQL, les deux chemins Java et Supabase, les contrats API, les données historiques et les mécanismes transversaux QERP. PostgreSQL demeure la source commune de calcul. Toute extension doit être minimale, justifiée par un écart démontré et testée. Toute modification architecturale importante nécessite une validation préalable.

## 2. Sources et niveau de preuve

Dépôt : [quoreichgroup-coder/quoreich_erp, branche main](https://github.com/quoreichgroup-coder/quoreich_erp).

- [README](https://github.com/quoreichgroup-coder/quoreich_erp/blob/main/README.md)
- [Audit RH/Paie actualisé](https://github.com/quoreichgroup-coder/quoreich_erp/blob/main/docs/audit-erp/32-audit-rh-paie.md)
- [Roadmap historique](https://github.com/quoreichgroup-coder/quoreich_erp/blob/main/docs/roadmap-paie-rh.md)
- [HrQuery.java](https://github.com/quoreichgroup-coder/quoreich_erp/blob/main/services/api/src/main/java/com/quoreich/qerp/hr/HrQuery.java)
- [PayrollRunDialog.tsx](https://github.com/quoreichgroup-coder/quoreich_erp/blob/main/src/components/PayrollRunDialog.tsx)
- [PayrollVariablesPanel.tsx](https://github.com/quoreichgroup-coder/quoreich_erp/blob/main/src/components/PayrollVariablesPanel.tsx)
- [use-hr-data.ts](https://github.com/quoreichgroup-coder/quoreich_erp/blob/main/src/hooks/use-hr-data.ts) et [use-hr-time.ts](https://github.com/quoreichgroup-coder/quoreich_erp/blob/main/src/hooks/use-hr-time.ts)
- [Sage 100 Paie & RH — référence fonctionnelle](https://www.sage.com/fr-fr/produits/sage-100-paie-rh/)

L'inspection directe de fichiers GitHub a réussi malgré une recherche indexée sans résultat. Les migrations et tests n'ont pas tous été relus ni exécutés. Distinguer systématiquement : documenté, confirmé dans le code, testé, déployé, réceptionné. Les anciennes conclusions V80–V104 ne doivent pas être utilisées sans examiner les versions ultérieures. Le benchmark Sage est fonctionnel, non une certification de parité ni une vérification exhaustive des éditions commercialisées.

## 3. Acquis à préserver

| Version | Capacité | Preuve disponible |
|---|---|---|
| V80–V104 | Paramètres, mouvements, rubriques, variables, matricules, cycles, audit, séparation des fonctions | Audit et code partiellement inspecté |
| V148 | Prorata par segments, net négatif bloquant, protection contre écrasement des rubriques | Audit interne |
| V149 | Règles datées, cotisations multiples, abattements, charges de famille, arrondis | Audit interne |
| V150 | Bases nommées, priorité, quantité × taux, barème, formule contrôlée | Audit et types/hooks |
| V151 | Régularisations et contrepassations | Audit, API et interface |
| V152 | Congés, absences, heures supplémentaires, transfert en paie | Audit et hooks/interface |
| V153 | Fériés, acquisition automatique, libre-service | Audit et hooks |
| V154 | Lots de paiement, fichiers bancaires configurables, retours, trésorerie | Audit et roadmap |
| V181–V182 | Cumuls annuels et mois de départ | Hooks |
| V183 | Soldes de rémunérations dues par salarié | Hooks |
| V184 | États déclaratifs sociaux et fiscaux | Hooks |
| V185 | Poste historique sur le bulletin | API |

Ne pas recréer ces capacités. Vérifier leur dernière implémentation, leurs limites et leur déploiement. L'audit interne du 25 novembre rapporte des tests d'intégration et front réussis, mais ils ne constituent pas une nouvelle recette du présent document.

## 4. Benchmark fonctionnel Sage et décisions

| Domaine | QERP | Apport recherché de Sage | Décision |
|---|---|---|---|
| Plan de paie | Règles versionnées et bases existantes | Initialisation prête à paramétrer | Enrichir |
| Bulletins modèles | Affectations individuelles | Groupes réutilisables | Ajouter si absent |
| Rubriques et formules | V150 | Calcul configurable | Conserver et tester |
| Prorata et rappels | V148/V151 | Traitements historiques | Conserver et tester |
| Variables | Saisie individuelle confirmée | Grille collective et import | Enrichir |
| Cycle | Précontrôle, approbation, comptabilisation | Préparation guidée et anomalies | Enrichir écran existant |
| Temps et congés | V152/V153 | Reprise des temps | Conserver |
| Acomptes | Non confirmé | Retenue après versement | Compléter si absent |
| Paiements | V154 | Lots et suivi | Conserver |
| Contrats et départs | Mouvements datés, couverture à vérifier | Historique et solde de tout compte | Compléter |
| Analytique | Comptabilité analytique QERP | Ventilation salariale | Réutiliser |
| Déclarations et cumuls | V181–V184 | États de contrôle | Valider localement |

Ne pas transposer les règles françaises (DSN, PAS, SEPA). Les fonctions Sage peuvent dépendre de l'offre et du pays.

## 5. Diagnostic des écarts

### Écarts confirmés par lecture directe

- **Confidentialité (P0)** : HrQuery.java, lignes 302–380 : `payrollRuns`, `payrollRegister`, `payrollLines`, `payrollRunVariables` exigent `view_payroll` et sélectionnent des montants ; `payrollComponentLines` exige `view_sensitive`. Vérifier les protections SQL complémentaires et reproduire avec un rôle non sensible. Aucune fuite inter-société démontrée.
- **Aperçu comptable (P0)** : PayrollRunDialog utilise `buildJournalPreview` sur des totaux agrégés ; la comptabilisation documentée ventile par rubrique et cotisation. Risque de divergence à reproduire.
- **Variables (P1)** : PayrollVariablesPanel propose une saisie individuelle, un champ toujours intitulé Montant et un filtre sur le statut actif actuel. Adapter la nature montant/quantité et l'éligibilité à la période, y compris les sorties et régularisations.

### Écarts à confirmer avant développement

- Invalidation des calculs après modification des variables, temps, mouvements, affectations ou règles applicables ; vérifier les dernières fonctions SQL, pas seulement V86/V99.
- Saturation de la numérotation des matricules et protection des bulletins historiques (identité, libellés, paramètres, données d'impression).
- Existence éventuelle de modèles de bulletins, imports collectifs, acomptes, contrats successifs, pièces jointes et analytique de paie dans les versions récentes.
- État des migrations sur les bases métier et parité des deux modes.

## 6. Backlog MVP et critères d'acceptation

| ID | Priorité | Action minimale | Critère de réception |
|---|---|---|---|
| MVP-01 | P0 | Confidentialité API/RLS/exports | Aucun montant accessible sans droit approprié ; isolation tenant testée |
| MVP-02 | P0 | Invalidation et précontrôle | Toute modification applicable rend le calcul obsolète ; approbation refusée jusqu'au recalcul |
| MVP-03 | P0 | Aperçu comptable serveur partagé | Comptes, axes et montants identiques à l'écriture produite ; équilibre garanti |
| MVP-04 | P0 | Éligibilité selon période | Salarié sorti ou régularisé sélectionnable si applicable ; salarié hors période exclu |
| MVP-05 | P0 | Matricules | Dépassement refusé explicitement, aucune boucle infinie ni collision |
| MVP-06 | P0 | Historique des bulletins | Réédition fidèle après changement de salarié, rubrique ou règle ; clôture immuable |
| MVP-07 | P1 | Modèles de bulletins | Application individuelle/collective prévisualisée, sans écraser les exceptions |
| MVP-08 | P1 | Initialisation Burkina Faso | Import des paramètres existants en brouillon, sans activation légale automatique |
| MVP-09 | P1 | Saisie collective | Grille dynamique par rubrique, montant/quantité explicites, approbation distincte |
| MVP-10 | P1 | Import variables Excel/CSV | Simulation, erreurs par ligne, références uniques, réimport sans doublon |
| MVP-11 | P1 | Mise à jour salariés | Mapping et simulation ; modifications salariales via mouvements datés approuvés |
| MVP-12 | P1 | Préparation mensuelle | Anomalies et actions correctives visibles dans le cycle actuel |
| MVP-13 | P1 | Acomptes simples | Seul un versement confirmé déclenche une retenue unique, rapprochée en comptabilité |
| MVP-14 | P2 | Contrats, justificatifs, alertes | Historique daté, documents protégés, échéances visibles |
| MVP-15 | P2 | Sortie et solde de tout compte | Réutilisation des rubriques, congés et variables ; cas témoin validé |
| MVP-16 | P2 | Analytique simple | Ventilation par salarié/centre de coût, total égal à la paie |
| MVP-17 | P0 avant production | Recette réglementaire | Barèmes sourcés et validés, états locaux et bulletins témoins conformes |

P0 = bloquant pour production ; P1 = cœur de l'enrichissement ; P2 = compléments du MVP cible, à arbitrer si leur absence n'empêche pas le pilote. Les éléments non confirmés sont des tâches de vérification avant d'être des tâches de développement.

## 7. Spécifications d'intégration incrémentale

### Paramétrage et modèles

Réutiliser les règles versionnées V149, bases et formules V150, rubriques et affectations existantes. Un modèle est un ensemble de références aux rubriques avec valeurs par défaut ; il ne constitue pas un moteur parallèle. Prévisualiser les conflits, conserver les exceptions et dates d'effet. Un changement de modèle ne modifie pas silencieusement les salariés existants. Le modèle national initialise les structures existantes, avec provenance et validation explicites.

### Variables et cycle

Conserver PayrollVariablesPanel et PayrollRunDialog, ainsi que les cinq onglets Détails, Lignes, Variables, Aperçu écriture, Audit. Ajouter des modes individuel, collectif et import, sans supprimer le formulaire actuel. Réutiliser les contrôles serveur, la séparation préparateur/approbateur et les références sources. Distinguer valeur monétaire et quantité selon la rubrique. Contrôler les doublons, les périodes et les droits. Afficher les variables en attente, temps non repris, calculs obsolètes et comptes manquants. Ne pas créer un workflow parallèle.

### RH et finance

Réutiliser les mouvements datés, les services documentaires et les axes analytiques QERP. Pour les acomptes : demande, approbation, versement confirmé, variable de retenue, rapprochement. Contrôler les limites légales, les annulations et les doubles retenues. Le cycle comptabilisé reste distinct du paiement confirmé. Conserver les lots V154 et leur suivi des rejets. Le solde de tout compte utilise le moteur existant, sans calculateur séparé.

## 8. Localisation Burkina Faso

Valider les règles applicables : CNSS, IUTS, fonds de soutien patriotique, autres contributions, plafonds, exonérations, abattements, charges de famille, arrondis, congés, heures supplémentaires, départs et déclarations. Chaque paramètre doit avoir une source officielle, une date d'effet et un validateur habilité. Ne pas inventer de taux. Les déclarations V184 doivent être confrontées aux formats réellement exigés. Faire valider les profils bancaires par les banques concernées.

Décisions métier à obtenir : convention de prorata (jours calendaires, mois de 30 jours ou autre règle applicable), plafonds en mois incomplet, traitement des régularisations historiques, calendrier et majorations, règles de retenue des acomptes. Aucun changement légal automatique en production.

## 9. Recette et non-régression

- Tester Java et Supabase : droits sensibles, isolation société, accès direct, exports et documents.
- Tester embauche, sortie, suspension, augmentation en cours de mois, affectations successives, règles datées, formules et dépendances.
- Tester variable tardive, transfert des temps après calcul, concurrence entre approbation et modification, recalcul et idempotence.
- Tester régularisations positives/négatives, contrepassations, immuabilité et réédition historique.
- Tester écritures par rubrique/cotisation, analytique, équilibre, rapprochement aperçu/réel, acomptes et paiements/rejets sans doublon.
- Tester imports valides/invalides, simulation, réimport, références inconnues et modifications de salaire approuvées.
- Tester bulletins PDF, Excel/CSV, cumuls, déclarations et soldes par salarié.
- Comparer les résultats à des bulletins témoins validés : écart nul selon les règles d'arrondi approuvées.
- Réceptionner deux cycles mensuels complets avec un gestionnaire habilité avant généralisation.

Réutiliser les suites HrApiIT, PaieProrataPresenceIT, PaieReglesVersionneesIT, EtatsParRubriquesIT, IsolationSocietesIT, SchemaMigrationIT, AuthorizationsApiIT, OpenApiContractIT et tests front pertinents. Vérifier TypeScript, API, migrations jumelles, tests d'intégration et E2E. Ne jamais présenter un test non exécuté comme réussi.

## 10. Ordre de réalisation

1. Inventaire du dépôt à un commit précis, dernières définitions SQL, tests, parité et état de déploiement.
2. Corrections P0 démontrées et tests de non-régression.
3. Modèles de bulletins et initialisation nationale.
4. Saisie collective, imports et préparation mensuelle.
5. Acomptes, contrats, sortie et analytique selon écarts confirmés.
6. Recette réglementaire et métier, déploiement autorisé.

Estimation préliminaire : 7 à 12 semaines en séquentiel, non contractuelle, à réévaluer après inventaire et disponibilité de l'équipe. La validation réglementaire doit commencer dès le premier lot.

## 11. Hors périmètre

Refonte graphique ou architecturale, nouveau moteur, recrutement, formation, talents, évaluations, paie inversée, prêts complexes, biométrie, application mobile native, connexions bancaires directes, import automatique des retours bancaires et localisation de nouveaux pays. Préserver le libre-service déjà présent.

## 12. Instructions d'exécution pour Codex

Avant de modifier le code, relever le commit et l'état Git, inspecter les migrations les plus récentes et établir une matrice : fonctionnalité, preuve (fichier/lignes), état réel, écart, référence Sage, réutilisation, modification minimale, priorité, critères et tests. Ne pas écraser le travail en cours. Ne pas supposer qu'une fonctionnalité est absente sur la seule base d'un ancien audit.

Pour chaque lot, présenter les impacts, implémenter les corrections justifiées, créer les migrations additives nécessaires et leurs jumelles Supabase, préserver les API et les données, exécuter les tests, documenter les résultats et limites. Soumettre les décisions importantes à validation. Aucun déploiement sur les bases métier sans autorisation ; aucune migration destructive ni modification des bulletins clôturés.

Livrables : diagnostic actualisé, backlog avec preuves, fichiers modifiés, migrations, tests exécutés et résultats, guide de paramétrage, checklist de recette et risques résiduels. Commencer par l'inventaire et les P0, pas par une refonte.

## 13. Limites du présent cadrage

**État de réalisation technique — 8 décembre 2026.** Les migrations V210 à V214 et leurs jumelles Supabase sont présentes dans la branche isolée `module/rh-paie-mvp`. `npm run db:check-twins` confirme 173 paires identiques. La recette centrale `tmp/rh-mvp-green4.log`, sur PostgreSQL 18.6 jetable, a appliqué 188 migrations jusqu'à V214 et réussi 55 tests unitaires ainsi que 40 tests d'intégration RH : confidentialité (10), intégrité/historique (17), préparation/import (11) et aperçu comptable (2). Aucun déploiement sur une base métier n'a été effectué.

La vérification OpenAPI n'a pas pu démarrer car `@redocly/openapi-core` manque dans les dépendances partagées. Les nouveaux tests front n'ont pas été exécutés, les paquets `vitest`, `@adobe/css-tools` et `@jridgewell/sourcemap-codec` manquant dans ce même environnement. MVP-07, MVP-08, MVP-11 et MVP-13 à MVP-16 restent à auditer ou compléter selon leurs critères; cette recette ne les ferme pas. MVP-17 demeure ouvert : règles burkinabè validées par une personne habilitée, bulletins témoins approuvés et deux cycles complets observés restent nécessaires avant la réception métier. La conformité Burkina Faso demeure à valider.

## 14. Avancement vérifié le 9 décembre 2026

MVP-07 est implémenté par V215 : modèles versionnés de rubriques, simulation et application additive. Les conflits préservent intégralement les affectations existantes, y compris les montants/quantités spécifiques, l'inactivité et les dates. L'application n'écrase pas ces exceptions. `PayrollTemplatesIT` passe 3/3; la migration s'applique sur PostgreSQL 18.6 jetable. La jumelle a été synchronisée et `npm.cmd run db:check-twins` confirme maintenant 176 paires V16–V217.

MVP-08 est implémenté par V216 : les reprises d'une version ou des paramètres existants restent des brouillons; la source et son instantané sont capturés côté serveur et rattachés au même tenant. L'instantané client est ignoré. Le test ciblé `PaieReglesVersionneesIT#provenanceDeRepriseEstPhotographieeParLeServeur` passe; après réalignement d'une assertion historique sur la garde V212, la classe complète passe 10/10.

MVP-09/10 disposent maintenant des modes individuel/collectif/import Excel/CSV, distinction montant/quantité, simulation de lot, erreurs par ligne et clés idempotentes; `PayrollPreparationIT` passe 11/11. Les sept suites d'intégration RH/Paie (aperçu comptable, confidentialité, intégrité/historique, préparation, modèles, règles datées et mise à jour des salariés) passent ensemble : 56/56, avec les 55 tests unitaires verts.

MVP-11 a un premier flux d'identité par CSV via V217 : rapprochement tenant/matricule, simulation journalisée consommable une seule fois, empreinte de la fiche revalidée sous verrou à la confirmation, conservation des colonnes absentes et refus des colonnes hors identité. `PayrollEmployeeUpdateIT` passe 3/3. L'interface séparée est ajoutée mais ses tests front/typecheck ne peuvent pas tourner, car `vitest` et `tsc` sont absents de `node_modules`. Les deux nouvelles routes sont maintenant ajoutées à OpenAPI; sa génération/vérification contre `src/api/qerp-schema.ts` reste bloquée par `@redocly/openapi-core` manquant (JSON valide, operationIds uniques, diff-check propre). Les mises à jour de salaire, poste, service, contrat et dates restent des mouvements RH à approuver; l'import ne les convertit pas encore automatiquement en mouvements. MVP-11 reste donc partiel.

MVP-13 à MVP-15 restent à compléter/recevoir; l'audit confirme notamment que MVP-13 (acompte sur salaire avec preuve de paiement) n'existe pas encore. MVP-16 couvre une ventilation analytique simple, à vérifier selon le critère métier. Aucun déploiement n'a été fait.

## 15. Complément V218 : import des propositions de mouvements

L'écart MVP-11 de la section précédente est désormais traité dans le code : le CSV peut proposer un mouvement daté d'emploi/rémunération avec les types et motifs du référentiel actif. La simulation réutilise les validations existantes sans conserver d'écriture; la confirmation crée un mouvement en attente et un journal lié à son identifiant. L'approbation reste distincte du préparateur. Réimport d'une simulation consommée refusé; simulation invalidée si les sources ont changé. Un défaut découvert en revue (compte bancaire omis effacé pour un administrateur) est corrigé et couvert par un test.

Recette exécutée : 7/7 tests d'intégration d'import et 55 tests unitaires sous Java 25/PostgreSQL 18.6 synthétique, 33/33 tests front dans un dossier isolé installé hors ligne, TypeScript complet et contrôle OpenAPI verts avec ces dépendances isolées. Le client OpenAPI versionné est régénéré. Les 177 jumelles V16–V218 concordent. Les dépendances partagées des autres sessions n'ont pas été modifiées. Preuves : `output/rh-mvp-v218/` et `docs/audit-erp/42-rh-paie-mvp.md`.

MVP-11 reste à recevoir par E2E et validation utilisateur; aucun déploiement métier. MVP-13 a maintenant une implementation locale V219 (circuit, API, parametrage et tests Java); sa reception reste partielle car la recette front n'a pas pu demarrer. Voir docs/audit-erp/43-rh-mvp13-avances-salariales.md. MVP-14/15 et la reception reglementaire MVP-17 restent ouverts.

## Recette complémentaire du 9 décembre 2026

La recette UI isolée démarre sous le compte propriétaire Windows : le blocage natif SWC provenait des droits de matérialisation du cache. Après correction de l'interaction Radix du test (mouseDown sur l'onglet), 27/27 tests front ciblés passent : paiements/avances, dialogue d'import et parsing d'import. Les 6 tests de Paiements comprennent la création d'une demande d'avance. Le contenu UTF-8 des deux contrats générés est intact ; l'affichage PowerShell avait conduit à un diagnostic erroné d'encodage. Les 178 jumelles restent identiques. Le résultat Java conservé est 4/4 PayrollSalaryAdvanceIT, BUILD SUCCESS. La recette UI complète du paiement/récupération et les E2E utilisateur restent à compléter : ces résultats ne valent pas clôture globale du MVP.

Restent explicitement ouverts : MVP-14 (échéances/historique des contrats selon critères), MVP-15 (cas témoin de sortie validé), MVP-16 (recette analytique), recette E2E transverse et MVP-17 (validation réglementaire et deux cycles par personne habilitée). Aucun déploiement métier effectué.
## Complément du 9 décembre 2026 — dates de sortie

Le formulaire EmployeeMovementDialog permet maintenant de proposer une date de sortie ou de retirer explicitement une date existante. Champ vide = inchangé ; retrait = end_date:null explicite ; les deux passent par create_employee_movement et l'approbation existante. Aucun salarié n'est modifié directement. Le serveur existant autorise end_date (V82 et wrappers ultérieurs), pas de nouvelle API/migration. La date d'embauche n'est pas ajoutée au mouvement : sa modification n'est pas admise par ce contrat.

L'annuaire affiche aussi la date de sortie dans le tableau responsive et dans les exports existants. Ce champ représente une fin d'emploi ; il ne devient pas une échéance contractuelle. Les types/motifs sont ceux du référentiel société ; aucun délai légal ni indemnité n'est codé.

Référence officielle consultée : SAP Monitoring of Tasks (Infotype 0019), https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/4890f6fdb74a48339baba97ef3d921f0/07a1e0535e56424de10000000a174cb4.html : échéances RH rattachées à des dates et tâches. Adaptation QERP : réutiliser les dates et mouvements approuvés ; distinguer les fins d'emploi des échéances contractuelles, qui restent à traiter.

Recette isolée : deux régressions échouaient faute de contrôles de date/retrait ; après correction, 13/13 tests passent (EmployeeMovementDialog 3, Employees 4, HrPayments 6). La fixture d'annuaire a été actualisée pour isoler le dialogue d'import V218. TypeScript et diff-check vérifiés. MVP-14 et MVP-15 restent ouverts : ce correctif seul ne fournit ni registre des contrats successifs/alertes, ni cas témoin de solde de tout compte. Aucun déploiement métier.
## Recette complémentaire — actions et confidentialité des avances, sortie et analytique

La recette UI du circuit d'avance couvre maintenant la décision, le paiement d'une demande approuvée avec compte de trésorerie explicite, la retenue bornée au disponible et limitée aux cycles brouillons, et la consultation sans boutons de mutation. Trois défauts reproduits puis corrigés : annulation visible sans droit de paiement ; cache des avances partagé entre utilisateurs d'une même société ; variables du cycle non invalidées après proposition de retenue. Le cache des avances/paramètres est désormais lié à l'utilisateur ; lecture des avances activée seulement avec droit sensible ; erreurs sans retry automatique. L'autorisation finale demeure contrôlée par SQL.

Résultats : 19/19 tests front ciblés (HrPayments 12, Employees 4, EmployeeMovementDialog 3), TypeScript et diff-check verts ; 178 jumelles identiques. Recette Java JDK25/PostgreSQL isolée : PaieProrataPresenceIT 3/3, PaieReglesVersionneesIT#ventilationAnalytique 1/1, 55 tests unitaires, BUILD SUCCESS. L'assertion de texte de refus V148 a été alignée sur le message renforcé V211 ; aucune garde produit n'a été réduite. Le test analytique exerce réellement la comptabilisation ventilée et les sections des salariés ; ces résultats vérifient le mécanisme simple de MVP-16, pas un cas métier réel validé.

Preuves locales : tmp/rh-mvp-sortie-analytique-green.log ; rapports Vitest dans le dossier temporaire isolé qerp-rh-v218-front-validation. Limites maintenues : E2E réel des avances et réception utilisateur, registre de contrats successifs/échéances MVP-14, cas témoin métier de solde de tout compte MVP-15, validation réglementaire MVP-17 et deux cycles. La présente recette ne ferme pas le MVP global. Aucun déploiement métier.
## MVP-14 — registre documentaire des contrats, V220

Implémentation technique ajoutée : registre par société/salarié, numérotation serveur via la série configurable hr_employee_contract, type hérité de l'état RH reconstitué à la date de début, dates documentaires indépendantes des dates de sortie, justificatif existant du dossier validé côté serveur. Le registre est immuable : une correction crée une révision motivée et conserve la précédente ; une seule révision successeure est permise. Une pièce liée ne peut plus être supprimée, déplacée ou remplacée. Les RPC sensibles et les politiques RLS limitent lecture/écriture au périmètre autorisé.

Interface : Employés → Contrats et échéances ; consultation tous salariés ou par salarié, saisie avec date d'embauche héritée, historique des révisions, pièces liées et export Excel/CSV/PDF avec le droit d'export existant. Paramètres RH → Contrats et échéances : délai de rappel nullable, sans délai légal imposé. Les états « À surveiller », « Échu », « Sans échéance » et « Remplacé » sont calculés côté serveur. Pas d'envoi externe, ni changement d'emploi/paie automatique.

Recettes vérifiées : HrContractsIT 5/5 (héritage, immuabilité, révision unique, rappels/dates, droits, justificatif protégé, contrat réel d'une autre société invisible par RPC et RLS) ; OpenApiContractIT 4/4 et contrat client régénéré ; 23/23 tests front sur contrats/annuaire/mouvements/paiements ; contrôle TypeScript applicatif exécuté dans le dossier de dépendances isolé et réussi ; 179 paires Flyway/Supabase synchronisées. Les premiers runs se sont arrêtés sur une fixture de référentiel manquante puis un délimiteur SQL ; ils ne constituent pas une phase rouge métier validée.

Le contrôle approfondi a révélé des attentes de SchemaMigrationIT restées à V185 : mise à jour explicite pour V210–V220 et distinction des événements/moments de déclenchement, car V211 utilise volontairement le même helper BEFORE et AFTER. La liste attendue conserve les deux déclencheurs et leurs tables. Le résultat final de ce contrôle est consigné séparément après exécution.

Preuves : tmp/rh-contracts-final.log ; tmp/rh-contracts-openapi/validation-green3.log ; guide docs/guides/rh-contrats-echeances.md ; conception docs/superpowers/specs/2026-12-09-rh-contracts-design.md. Le registre n'est pas une validation juridique ; les contrats historiques ne sont pas fabriqués à partir de la fiche actuelle. Recette E2E/utilisateur et validation des documents restent nécessaires. MVP-15 (cas témoin de solde de tout compte) et MVP-17 (règles locales, bulletins témoins, deux cycles validés) restent ouverts. Aucun déploiement métier.
Contrôle final du manifeste : SchemaMigrationIT 7/7 et 55 tests unitaires verts, BUILD SUCCESS (tmp/rh-mvp-schema-v220-green.log).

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
## Recette navigateur MVP-11 — mouvement CSV avec approbateur distinct (10 décembre 2026)

Dans le staging local isolé « Société Alpha (recette) », import du mouvement pour le salarié synthétique `EMP-00001` : simulation d’un changement salarial daté du 10/12/2026, de 250 000 à 300 000 XOF, avec type et motif issus des références configurées. La confirmation a créé le mouvement en attente; l’annuaire affichait toujours 250 000 XOF.

Le compte auteur a tenté l’approbation : le serveur a répondu « Droit RH insuffisant dans la société courante » et le mouvement est resté en attente. Après déconnexion, le compte approbateur distinct a retrouvé le même mouvement, l’a approuvé, puis l’annuaire a affiché 300 000 XOF et l’historique « Approuvé ». Le test confirme la simulation sans effet prématuré, la séparation auteur/approbateur et l’application uniquement après approbation. La donnée synthétique reste conservée dans le staging.

Preuve locale : `output/playwright/rh-movement-import-approved.png`. La consultation finale de la console navigateur n'a relevé aucun message de niveau error. Ce test n'a utilisé aucune donnée ROXGOLD SANGO et n'a déclenché aucun déploiement métier.

MVP-11 est désormais couvert par ce scénario navigateur complémentaire, en plus des tests d’intégration V218. Restent la recette navigateur complète des avances MVP-13, la validation des pièces/règles du cas de sortie MVP-15, les visas réglementaires et deux cycles approuvés par les personnes habilitées (MVP-17). La réception globale du MVP reste ouverte.

## Mise à jour MVP-13 — 10 décembre 2026

V221 corrige le montant récupéré affiché; la recette SQL ciblée passe (PayrollSalaryAdvanceIT 4/4, SchemaMigrationIT 7/7; 180 jumelles V16–V221 synchronisées). L’E2E navigateur synthétique confirme demande → approbation distincte → paiement journalisé et mouvement de trésorerie → proposition de retenue liée au cycle. Un défaut JDBC de cast UUID découvert par le navigateur a été corrigé et validé par rebuild/rejeu sur le seul staging local. La retenue demeure pending, volontairement non comptabilisée tant que l’approbateur distinct n’a pas terminé le circuit. Les détails et limites figurent dans `docs/audit-erp/43-rh-mvp13-avances-salariales.md`. Le MVP global reste ouvert.
Complément de réception technique MVP-13 : le 10/12, la retenue a été approuvée par un second acteur; le brouillon a été recalculé (net 210 967,74 XOF), approuvé séparément puis comptabilisé. L’écriture est équilibrée. Lecture finale : récupération 10 000 XOF, reste 0. Le scénario complet est couvert en navigateur sur données synthétiques persistantes; aucun site métier/ROXGOLD utilisé. Les visas métier/réglementaires et le MVP global restent ouverts.
MVP-15 reçoit maintenant un témoin automatisé de circuit de départ (départ daté et approuvé, dernier cycle, écritures et paiement rapprochés, solde nominatif nul; test 1/1). Toutes valeurs du témoin restent synthétiques et non légales; indemnités, congés non pris, pièces et accord ROXGOLD SANGO demeurent à valider.
MVP-16 : revalidation fraîche du scénario de ventilation analytique simple, 1/1 (55 unitaires, BUILD SUCCESS, PostgreSQL jetable). Les extensions multi-axes/pondérées et l’acceptation métier ne sont pas revendiquées.