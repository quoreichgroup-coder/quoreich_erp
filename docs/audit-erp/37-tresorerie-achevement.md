# 37 — Trésorerie : revue finale (29 novembre 2026)

## Saisie réduite et règles préconfigurées (3 décembre 2026, V176)

Objectif du propriétaire : que l'utilisateur n'ait plus à saisir ce que le système peut connaître.

| Saisie supprimée | Mécanisme |
|---|---|
| Soldes d'ouverture et de clôture du relevé | Lus dans le fichier : lignes « Ancien / Nouveau solde » ou colonne de solde progressif (ordre croissant ou décroissant). Valeurs pré-remplies, modifiables ; écart de continuité signalé avant l'import. |
| Compte comptable d'un nouveau compte de trésorerie | Premier compte de la classe attendue non encore utilisé par un autre compte de trésorerie (`suggestTreasuryGl`). |
| Sens et libellé d'un virement | Banque principale → caisse principale, libellé « Approvisionnement de caisse » (`defaultTransfer`). |
| Contrepartie des frais, agios et intérêts du relevé | **V176** : règles d'affectation par mots-clés (`bank_statement_rules`), installées une fois depuis le référentiel de la société (`bank_statement_rule_defaults` : SYSCOHADA 631 / 671 / 771, PCG 627 / 661 / 768) sur le premier sous-compte de détail actif du plan. Bouton « Comptabiliser les N ligne(s) reconnue(s) » sur le relevé, contrepartie pré-remplie sur « Comptabiliser » d'une ligne, et option `treasury_settings.auto_apply_statement_rules` (désactivée par défaut) pour comptabiliser dès l'import. |

Règles : modifiables, désactivables, supprimables avec `treasury.settings` (Paramètres → Rapprochement et alertes). Compte de contrepartie actif, de détail et ouvert à la saisie (QG023). Les virements clients ne sont jamais devinés : seules les lignes reconnues par une règle sont comptabilisées, chacune par `post_statement_line` (BQ, rapprochée), un refus isolé n'arrête pas les autres. Les règles préconfigurées sont des propositions à faire valider par l'expert-comptable.

Vérifications : `ReglesAffectationReleveIT` (installation unique, droits, reconnaissance sans casse ni accents, comptabilisation et rapprochement, compte de titre refusé), `SchemaMigrationIT`, `CompanySetupIT` (politiques d'activation du module sur les deux tables), `IsolationSocietesIT`, `OpenApiContractIT`, `TreasuryBudgetSalesApiIT` ; e2e `tresorerie-saisie-reduite.spec.ts` (5) et `tresorerie-responsive.spec.ts` (règles à 320 / 390 / 768 px) ; 53 / 53 specs trésorerie, 527 tests unitaires `src/lib`.

Déploiement (3 décembre, accord du propriétaire) : V176 appliquée sur `qerp` (Flyway) et sur Supabase (registre `20261203230000_treasury_statement_rules.sql`). Parcours 80 / 81 verts sur site et dans le nuage (7 / 7). Les migrations RH V173–V175 / V177 ne sont pas déployées dans le nuage ; le registre, indexé par nom de fichier, les acceptera ensuite sans contrainte d'ordre.

## Actions groupées, import et export (3 décembre 2026)

| Écran | Actions groupées | Export | Import |
|---|---|---|---|
| Transactions → Mouvements | Bordereau imprimable, export de la sélection | CSV / Excel / PDF | — (mouvements issus des pièces) |
| Transactions → Prévisions | Suppression, export de la sélection | CSV / Excel / PDF, **ré-importable tel quel** | Fichier Excel ou CSV : colonnes reconnues sans casse ni accents (français, anglais), sens par colonne « Sens », colonnes Encaissement / Décaissement ou signe ; tout ou rien, lignes fautives listées (`forecastImportRows`) |
| Données de base → Comptes | Désactiver, réactiver, export de la sélection | CSV / Excel | — |
| Contrôle → Rapprochement | Comptabilisation des lignes reconnues (V176), rapprochement automatique | Lignes du relevé, état de rapprochement | Relevé Excel / CSV, soldes lus dans le fichier |

Chaque action groupée passe ligne par ligne par le même contrôle serveur que l'action unitaire (droits `treasury.edit_forecast`, `treasury.manage_accounts`) ; les refus sont regroupés dans un message. API Java : `DELETE /api/v1/treasury/forecasts/{id}`.

Tests hérités remis au vert : les onglets de Paramètres et Contrôle sont des onglets accessibles (`role="tab"`) depuis `5dbb0e0` ; `treasury-exports`, les 10 specs `treasury-close*` et `treasury-close-pdf-error-burst` (la notification d'échec recouvrait le bouton) ciblent désormais l'élément juste. Vérifications : `tresorerie-actions-groupees.spec.ts` (2), responsive des barres d'actions à 320 / 390 / 768 px (6) ; e2e trésorerie 79 réussis, 17 ignorés (connectés), 0 échec ; 946 tests unitaires ; lint 0 erreur ; `OpenApiContractIT`, `TreasuryBudgetSalesApiIT`, `ArchitectureTest` verts.

## Corrections de la revue finale

La revue a complété le travail interrompu. Les résultats du 28 novembre sont conservés plus bas comme historique ; ils ne constituent pas une nouvelle recette du nuage.

| Écart vérifié | Correction |
|---|---|
| Les factures au statut courant `partially_paid` disparaissaient des prévisions | La vue 13 semaines retient le restant dû clients/fournisseurs, déjà exprimé en devise de société, sans seconde conversion. Une facture de 1 000 réglée à 250 contribue pour 750. |
| Une date autre que le lundi était enregistrée mais absente des agrégats ; montants négatifs/NaN acceptés | Dates civiles et montants contrôlés dans le formulaire et PostgreSQL ; rattachement au lundi, date finie, catégorie non vide, prévu strictement positif et réalisé non négatif. |
| Synthèse manuelle sans limite supérieure de date | Même horizon de 13 semaines que le tableau de bord. Anciennes lignes invalides exclues des agrégats, visibles et signalées pour correction. |
| Cache commun à plusieurs sociétés et modifications sans contrôle du résultat RLS | Clés et lectures filtrées par société, pages de prévisions ordonnées et épuisées ; absence de société ou modification refusée signalée. Historique et audit des clôtures également isolés. |
| Échecs de chargement transformés en zéros ou listes vides | État de chargement, erreur explicite et reprise manuelle dans la vue d'ensemble, les prévisions, les indicateurs de contrôle et les historiques. Reprises React Query et PostgREST désactivées pour les lectures concernées. |
| Clôture d'octobre reprenant le solde actuel, y compris novembre, et additionnant EUR/XOF | Solde du livre au dernier jour du mois : ouverture + mouvements datés au plus tard à cette date. Comptes ouverts plus tard exclus. Total de base limité aux comptes actifs à la clôture ; tous les comptes éligibles conservés séparément par devise. |
| Rapport ancien libellé avec la devise actuelle, centimes perdus | Devise, date et base de calcul figées dans l'instantané. PDF conservant les centimes et les totaux par devise. Ancien total sans métadonnées affiché « Total historique non vérifié », sans réécriture. |
| La vue d'ensemble arrondissait aussi les soldes EUR à l'unité | Formateur monétaire commun conservant les centimes dans les indicateurs et les cartes des comptes. |
| Les rapports mensuels additionnaient les flux de comptes EUR et XOF | Graphique et CSV utilisent les mêmes flux dans la devise de la société, indiquée dans le titre et une colonne CSV. Les comptes inactifs restent inclus dans les flux historiques ; l'activité par compte indique sa propre devise. Résultats masqués si les comptes ou transactions ne sont pas chargés correctement. |
| Prévisions sans interface harmonisée | Onglet Transactions → Prévisions, tableau QERP adapté au téléphone, sélecteurs du design system, formulaire au clavier, protection contre la double soumission, restitution du focus au bouton initiateur. Zéro réalisé affiché. |

La migration **V164** et sa jumelle Supabase `20261129003000_treasury_forecast_and_close_integrity.sql` portent les règles serveur. Elles préservent le wrapper public d'activation des modules installé en V161, les droits, les verrous fiscaux, la réouverture et l'idempotence. Les requêtes et règles du CFO consolidé restent inchangées.

Les contraintes `NOT VALID` protègent toutes les nouvelles écritures et modifications sans altérer les anciennes prévisions. Les lignes historiques invalides doivent être corrigées avant une validation globale des contraintes. Le statut actif d'un compte est celui observé lors de la clôture : aucune chronologie antérieure d'activation n'est disponible.

## Parcours métier à utiliser

1. Paramétrer la société et activer les modules nécessaires, puis les comptes de banque/caisse/mobile money avec devise, compte général et solde/date d'ouverture.
2. Enregistrer les règlements depuis les pièces clients/fournisseurs ; réserver Transactions aux mouvements manuels et virements internes. Les écritures et pièces restent traçables.
3. Compléter les prévisions avec les flux **hors factures**, celles-ci alimentant déjà automatiquement le restant dû. L'association d'un compte ne change pas la devise de saisie.
4. Importer le relevé, rapprocher les opérations, comptabiliser les frais/écarts, examiner les suspens et valider le rapprochement lorsque les contrôles sont satisfaits.
5. Examiner les rapprochements et limites, clôturer le mois, puis conserver le rapport daté. Une seconde demande de clôture réutilise l'entrée existante ; la réouverture garde les règles d'autorisation et de justification.

## Références et portée de conformité

L'[AUDCIF publié au Journal officiel OHADA du 15 février 2017](https://justice.sec.gouv.sn/wp-content/uploads/textes-reglements/OHADA/Acte-uniforme-relatif-droit-comptable-information-financiere-JAN-2017-JO.pdf) prévoit notamment l'organisation documentée et la partie double (art. 17), la correction traçable (art. 20), la validation et l'irréversibilité des traitements informatisés (art. 22), et la conservation pendant dix ans (art. 24). Une validation de rapprochement bancaire ne prouve pas à elle seule la clôture comptable requise par l'article 22. La conservation effective relève aussi de l'exploitation, des sauvegardes et de l'archivage.

Le [rapprochement des soldes bancaires SAP](https://help.sap.com/docs/SAP_S4HANA_CLOUD/186460fdc35a4b64a713da9bb00deb1e/078de85e58864cec9f2ba55fc7cbe10d.html) et la [procédure de rapprochement Sage Accounting](https://ca-kb.sage.com/portal/app/portlets/results/viewsolution.jsp?solutionid=240304191540850) servent de références de parcours : compte/période cohérents, pointage exhaustif, écarts expliqués et contrôle avant validation. La source Sage concerne **Sage Accounting**, pas une certification d'équivalence avec Sage 100/300.

Le journal nommé BQ et les mentions « établi par / validé par » sont des choix de contrôle du produit, pas des obligations textuelles établies par cette revue. Les tests logiciels ne constituent pas une certification SYSCOHADA. La recette du responsable financier doit notamment confirmer les soldes d'ouverture, suspens, habilitations, réouvertures et procédures d'archivage du client.

## État de livraison

La revue a utilisé des données synthétiques et PostgreSQL jetable. À la demande explicite « deploie », le déploiement local coordonné de **V164, de l'API et du frontend** a ensuite été effectué le 29 novembre 2026. Aucun déploiement dans le nuage, commit ou push n'a été effectué.

Déploiement local vérifié :

- Sauvegarde finale prise après arrêt de l'API, puis une seule migration V163 → V164 ; empreintes identiques sur les **280 tables** contrôlées avant/après migration.
- Restauration V163 et réapplication V164 répétées sur une copie isolée ; **19 contrôles HTTP** avec compte synthétique : assistant initial, activation des modules, droits, prévisions et historique.
- Conteneurs locaux existants conservés ; fichiers d'identité et données de l'API préservés. API saine sur `http://localhost:8093`.
- Frontend publié sur `http://localhost:8081` : index vérifié par empreinte des octets HTTP, 13 ressources de démarrage et 340 fichiers conformes à la version construite. Page de connexion relue dans Chromium, sans erreur JavaScript.
- Services de copie et fichiers d'environnement temporaires supprimés ; sauvegardes privées conservées dans `output/treasury-deployment-20261129T022754Z/`.

La prochaine étape est la **recette métier sur cette installation mise à jour**, avec les habilitations, relevés et procédures du client.

Résultats finaux et artefacts : `output/treasury-final-review/` (journal, tests, compilation, captures et rendus PDF ; dossier ignoré par Git).

Vérifications finales du 29 novembre :

- **901 / 901 tests unitaires**, 163 fichiers, pool habituel avec deux workers ; aucune erreur non traitée. Le faux client du test des 501 transactions a été adapté à la désactivation des reprises PostgREST, en conservant ses assertions d'exhaustivité et de périmètre.
- **37 / 37 tests API/SQL concernés**, sur PostgreSQL reconstruit en V164 : permissions, prévisions, clôture au mois, idempotence, activation des modules, manifeste et contrat OpenAPI.
- **45 scénarios navigateur distincts validés** : 32 responsive, sept prévisions/droits/reprise, quatre impressions, deux calculs/export par devise. Les quatre largeurs du tableau de bord ont été revérifiées après correction des centimes ; les rapports ont également été revérifiés aux quatre largeurs.
- **Quatre PDF d'une page**, téléchargés, rendus en images et relus ; dialogue des prévisions relu à 390 px.
- Typage et compilation Vite/SWC réussis ; lint sans erreur, avec 32 avertissements sur le périmètre contrôlé.
- Audit du design system sans anomalie ; catalogues FR/EN cohérents ; 147 paires de migrations identiques et dans le même ordre (V16 à V164).
- Services locaux contrôlés en lecture seule avant déploiement : API **UP**, frontend **HTTP 200**, base en **V163** ; vérification finale après déploiement : **V164**, API **UP**, frontend conforme à la version construite.

Les premiers essais globaux sous charge et le pool VM ont été écartés après diagnostic ; le résultat de référence est `unit-verified.log`, obtenu avec le pool habituel. Aucun test produit n'a été supprimé ni désactivé.

---

## Historique du 28 novembre

Module : `/treasury` (tableau de bord, transactions, données de base, rapports, contrôle, paramètres). Session Claude
« Avancement du LOT 2 », méthode « achever un module » (audit, e2e, responsive, impressions, paramètres).

## Constats et corrections

| Constat | Correction | Preuve |
|---|---|---|
| Listes déroulantes de comptes et de relevés plus larges que la page (jusqu'à 556 px de débordement, même à 768 px) | Largeur bornée au conteneur sur téléphone, 20 rem sur ordinateur | `tests/e2e/tresorerie-responsive.spec.ts` 32 / 32 |
| « Trésorerie totale » additionnait tous les comptes, inactifs et en devise compris (EUR + XOF), libellé « XOF » | Comptes actifs dans la devise de la société ; comptes en devise signalés, jamais convertis implicitement | `use-treasury-data.ts` (`useTreasuryKpis`) |
| Devise de la société codée « XOF » (tableau de bord, rapports, contrôle, paramètres, nouveau compte) ; position consolidée limitée aux comptes « XOF » | `useBaseCurrency()` partout | tsc, rendu des pages |
| Bordereau : totaux additionnant plusieurs devises | Totaux par devise, devise sur chaque ligne | `src/lib/treasury-print.ts` + test unitaire |
| Ordre de virement sans banque ni numéro de compte | Comptes débités / crédités avec banque et numéro, montant à virer arrêté en lettres (une seule devise) | `tests/e2e/tresorerie-impressions.spec.ts` + PDF relus |
| État de rapprochement non validé sans marque, montants sans devise | Filigrane « brouillon » tant que l'état n'est pas validé, montants dans la devise du compte | idem |
| Aperçu PDF (Codex) : le premier aperçu suspendait toute la page (sélection et focus perdus) | Namespace i18n `documents` chargé au démarrage (`BOOT_NAMESPACES`) | impressions Trésorerie 3 / 3 ; même cause que l'échec focus des demandes de prix |
| Parcours 81 : « Rôles » est devenu un onglet ; un utilisateur sans droit de trésorerie reçoit « Accès refusé » (contrôle d'accès aux modules V146 / V147, plus strict que les montants masqués) | Parcours adapté | parcours 80 / 81 verts sur site et dans le nuage |

Rien n'est imposé côté paramètres : tolérances et fenêtres de rapprochement, contrôle de continuité des relevés, compte de
trésorerie obligatoire et seuils (par compte et global) restent dans `treasury_settings` / `bank_accounts` (V70, V71, V107),
modifiables avec le droit `treasury.settings` ou `treasury.manage_accounts`.

Les références de conformité et leurs limites sont précisées dans la revue du 29 novembre ci-dessus.

## Vérifications au 28 / 11

- Unitaires : 151 fichiers, 835 tests. Lint 0 erreur, tsc 0 erreur.
- e2e simulés : responsive 32 / 32, impressions 3 / 3 (PDF dans `output/tresorerie-impressions/`).
- Parcours connectés : 80 et 81 verts **sur site** (API Java + PostgreSQL, build figé) et **dans le nuage** (Supabase en V160).

## Outils réutilisables

`tests/e2e/fixtures/audit-module.ts` : `seedTables`, `auditRoute` (page + tous ses onglets), `measure`, `measureDialog`
(contrôles 44 px / 16 px, interrupteurs reconnus), `pdfText` (texte d'un PDF jsPDF pour vérifier une mention).
