# QUOREICH GROUP | QERP
*Intelligence Beyond Boundaries*

# HR & PAYROLL — E2E TESTING, REALISTIC BUSINESS SCENARIOS & UAT HANDOVER

Version 1.0 — 17 décembre 2026 | Statut : instructions de recette, à exécuter

## 1. Mission
Après les corrections du MVP et les tests E2E Playwright, livrer un tutoriel complet, reproductible et pédagogique permettant au propriétaire métier de tester manuellement le module RH & Paie de bout en bout. Il doit suivre les menus, onglets, libellés et workflows réellement disponibles dans QERP, en français et en anglais. Ne pas inventer d'écran, de résultat ou de test réussi.

Documents de référence à retrouver dans le dépôt : `QERP_Audit_RH_Paie_MVP.md` et `QERP_HR_PAYROLL_FINAL_SCOPE_FREEZE.md`. Réconcilier leur contenu avec le code et la version réellement testée. Reuse First, Protected Core, MASTER, SGF, QBMG, Gate A et Gate B restent applicables. Scope Freeze : aucun ajout hors périmètre sans arbitrage. Aucun déploiement en production ni écriture réelle sans autorisation.

## 2. Préconditions et environnement
- Identifier commit SHA, branche, version applicative, migrations, versions navigateur/Playwright, configuration et mode de déploiement.
- Utiliser un environnement de recette isolé, une société fictive et des données synthétiques. Ne jamais utiliser de salaires ou coordonnées bancaires réels.
- Documenter URL de recette, prérequis, configuration, rôles, comptes de test et procédure de connexion. Transmettre les secrets séparément par un canal sécurisé.
- Fournir une procédure de chargement, réinitialisation et rejeu des données, sans toucher aux données de production.
- Identifier les paramètres légaux Burkina Faso, leurs sources, dates d'effet et validations. Les valeurs fictives ne constituent pas une validation légale.

## 3. Exécution automatisée Playwright
Auditer les tests existants, réutiliser les fixtures et composants, compléter les scénarios manquants dans le périmètre autorisé. Tester les interfaces et leurs effets API/DB/GL, pas seulement les clics.

Documenter les commandes réellement exécutées, répertoires, projets Playwright, variables d'environnement non secrètes et dépendances. Exemples à adapter au dépôt :

```bash
npx playwright test --list
npx playwright test --reporter=html
npx playwright show-report
```

Tester les navigateurs supportés et les tailles d'écran pertinentes. Conserver rapports HTML/JSON, traces, captures et vidéos des échecs si disponibles. Distinguer succès, échecs, tests ignorés, bloqués et instables. Un test ignoré ou réussi après retry ne doit pas être masqué. Masquer les données sensibles dans les preuves.

## 4. Cas d'entreprise fil rouge
Créer une société fictive « QERP Industries BF — UAT », devise XOF, deux centres de coûts (Administration et Production), deux périodes mensuelles consécutives et des salariés fictifs. Les valeurs suivantes sont des exemples de données de recette, pas des règles fiscales :

| Matricule | Profil | Salaire de base XOF | Situation à tester |
|---|---|---:|---|
| UAT-001 | Administratif CDI | 350000 | Paie standard, prime 50000 |
| UAT-002 | Technicien CDI | 250000 | 8 heures supplémentaires, taux paramétré |
| UAT-003 | Opérateur CDI | 180000 | Absence non rémunérée, prorata |
| UAT-004 | Cadre CDI | 600000 | Avance 50000, retenue selon échéancier |
| UAT-005 | Nouvelle recrue | 220000 | Entrée en milieu de période |
| UAT-006 | Salarié sortant | 300000 | Départ et solde selon règles validées |
| UAT-007 | Agent de production | 200000 | Congé payé et demande via Mon espace RH |
| UAT-008 | Agent administratif | 280000 | Changement salarial daté, régularisation |

Ajouter des jeux de données volumineux pour pagination, doublons, accents (Bénéficiaire, Éléonore), import invalide, comptes GL manquants et tentative d'accès intersociété. Adapter les champs aux templates réels. Fournir des données importables Excel/CSV et une alternative de saisie manuelle. Ne pas inventer de comptes comptables : utiliser le plan de test existant et documenter le mapping.

## 5. Catalogue minimal de scénarios manuels et automatisés
| ID | Parcours métier | Contrôle attendu |
|---|---|---|
| UAT-01 | Société, référentiels, calendrier, règles légales | Configuration cohérente et datée |
| UAT-02 | Rôles RH, paie, finance, manager, salarié | SoD et permissions positives/négatives |
| UAT-03 | Création/import salarié, fiche latérale, modification | Données persistées, historique préservé |
| UAT-04 | Contrats, mouvements, entrée/sortie | Dates d'effet et éligibilité correctes |
| UAT-05 | Rubriques fixes, pourcentage, quantité × taux, formule | Calcul indépendant et champs alignés |
| UAT-06 | Variables individuelles/collectives, import | Validation, doublons, rejets explicites |
| UAT-07 | Congés, arrêts, absences, heures supplémentaires | Approbation et transfert unique vers paie |
| UAT-08 | Mon espace RH | Association utilisateur/salarié, demande, approbation, confidentialité |
| UAT-09 | Préparation, précontrôles et calcul | Bulletin par salarié et alertes correctes |
| UAT-10 | Modification tardive et recalcul | Résultats obsolètes détectés, approbation protégée |
| UAT-11 | Validation et édition des bulletins | PDF corporate, totaux et historique conformes |
| UAT-12 | Simulation et transfert GL | Aperçu = écritures réelles, débit = crédit |
| UAT-13 | Paiement et retour/rejet | Statuts distincts, rapprochement, absence de doublon |
| UAT-14 | Clôture et deuxième période | Cumuls corrects, période verrouillée |
| UAT-15 | Régularisation/contrepassation | Différentiel traçable, historique intact |
| UAT-16 | Rapports et sélecteurs de dates | Données réelles, filtres et totaux cohérents |
| UAT-17 | Exports PDF, Excel, CSV | Mise en page, types, accents, totaux, confidentialité |
| UAT-18 | Pagination, recherche, tri, responsive FR/EN | Pas de perte de données ni chevauchement |
| UAT-19 | Accès interdit et isolation sociétés | Aucun accès ou export non autorisé |
| UAT-20 | Erreurs et reprise | Messages clairs, aucune écriture partielle ou dupliquée |

Pour chaque scénario, identifier la fonctionnalité existante, le test Playwright correspondant et le statut réel. Si une capacité est absente, la signaler et appliquer le Scope Freeze plutôt que simuler sa présence.

## 6. Format obligatoire du tutoriel utilisateur
Pour chaque scénario fournir : objectif métier, rôle requis, préconditions, données exactes, chemin de navigation FR/EN, étapes numérotées (clic, champ, valeur, bouton), capture annotée de l'écran réel, résultat attendu à chaque étape, résultat final chiffré, contrôle indépendant, cas d'erreur, procédure de reprise, preuve à conserver, référence du test automatisé et procédure de réinitialisation. Indiquer les dépendances et l'ordre d'exécution. Prévoir une version sans automatisation : l'utilisateur doit pouvoir tout reproduire depuis l'interface sans SQL ni accès développeur.

Exemple pédagogique UAT-05 : pour une rubrique fixe de 50 000 XOF et un salaire de base de 350 000 XOF, vérifier un sous-total de gains de 400 000 XOF avant autres rubriques. Pour une rubrique quantité × taux de 8 × 2 000 XOF, vérifier 16 000 XOF si ce taux fictif est configuré. Ne pas présenter ces montants comme un bulletin légal complet. Le tutoriel final doit fournir les résultats complets attendus de chaque salarié à partir des règles validées, calculés indépendamment du moteur QERP.

## 7. Contrôles comptables et financiers
Fournir une feuille de calcul indépendante des résultats attendus : gains, retenues, assiettes, taux, charges patronales, net, cumuls et ventilation analytique. Réconcilier bulletin individuel, journal de paie, registre, aperçu comptable, écritures GL et paiements. Expliquer les comptes utilisés, les dates, références, centres de coûts et règles d'arrondi. Tester compte absent, période GL fermée, double transfert, échec transactionnel et contrepassation. Prouver l'équilibre débit/crédit et l'absence d'écart inexpliqué. Ne pas confondre validation de paie, comptabilisation et paiement. Toute différence doit être documentée et résolue ou déclarée bloquante.

## 8. Livrables obligatoires
```text
QERP_HR_PAYROLL_UAT_PACKAGE/
  README_START_HERE.md
  01_UAT_USER_TUTORIAL_FR.md
  02_UAT_USER_TUTORIAL_EN.md
  03_TEST_DATA/
  04_EXPECTED_RESULTS.xlsx
  05_UAT_EXECUTION_TRACKER.xlsx
  06_PLAYWRIGHT_REPORT/
  07_SCREENSHOTS_AND_EVIDENCE/
  08_GL_RECONCILIATION/
  09_CONFIGURATION_AND_RESET.md
  10_KNOWN_ISSUES_AND_LIMITATIONS.md
  11_TRACEABILITY_MATRIX.csv
  12_GO_NO_GO_REPORT.md
  SHA256SUMS.txt
```
Livrer aussi le ZIP complet et, si possible, le tutoriel PDF corporate. Les fichiers Excel doivent être exploitables, avec types numériques/dates, filtres et formules contrôlées. Les CSV doivent avoir un encodage et un séparateur documentés. Fournir les modèles d'import réellement compatibles avec QERP. Les captures doivent correspondre à la version livrée et être lisibles. La matrice doit relier exigence MVP, scénario, test Playwright, preuve, résultat et anomalie.

## 9. Registre de recette utilisateur
Prévoir pour chaque scénario : ID, priorité, préconditions, résultat attendu, résultat observé (à remplir par le testeur), statut Non exécuté/Pass/Fail/Bloqué, preuve, anomalie, sévérité, responsable, date et retest. Ne pas préremplir les résultats manuels comme réussis. Prévoir un résumé des résultats et une décision de réception signée par le responsable métier.

## 10. Critères de transmission et clôture
- Tests critiques E2E réussis et preuves disponibles ; aucun défaut bloquant non résolu.
- Calculs et rapprochements GL vérifiés indépendamment ; aucune fuite de données ni double écriture.
- Tutoriel rejoué intégralement sur un environnement propre, données et résultats reproductibles.
- Documentation FR/EN conforme aux onglets réels, exports corporate et bulletin lisible.
- Limites, tests non exécutés, réserves légales et dépendances intermodules explicitement déclarés.
- Recommandation Go/No-Go pour UAT, distincte de l'acceptation métier et de l'autorisation de production.

Le passage des tests automatisés ne vaut pas acceptation utilisateur. Le propriétaire métier exécute sa propre recette, transmet les anomalies, puis valide les corrections. Maintenir Gate A et Gate B ; aucune autorisation implicite de mise en production.
