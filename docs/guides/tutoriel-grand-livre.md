# Tutoriel du grand livre : un exercice complet sur un cas synthétique

English version: [tutorial-general-ledger.en.md](tutorial-general-ledger.en.md).

Ce tutoriel suit une société fictive, du jour de sa création jusqu'à l'ouverture de son deuxième exercice. Chaque étape est
jouée automatiquement par le parcours Playwright `tests/e2e/tutoriel/grand-livre.spec.ts`. Ce parcours capture aussi l'écran
à chaque étape. Le guide d'utilisation détaillé est `guide-utilisateur-grand-livre.md`.

## 1. Le cas

| Élément | Valeur |
|---|---|
| Société | « Tutoriel GL &lt;horodatage&gt; », XOF, fuseau Africa/Ouagadougou |
| Utilisateurs | un administrateur (crée la société, valide, clôture) et un comptable (saisit), invité par code |
| Référentiel | SYSCOHADA révisé, appliqué par l'administrateur |
| Exercice | 2025, 12 mois, ouvert |
| Reprise | balance de l'ancien logiciel au 31/12/2024 |

Les numéros sont écrits courts. La société est à 8 caractères (longueur proposée à la création) : `521` est enregistré `52100000`.
Voir le [tutoriel de numérotation](tutoriel-numerotation-des-comptes.md).

Balance d'ouverture reprise (fichier CSV, séparateur `;`) :

| Compte | Intitulé | Débit | Crédit |
|---|---|---:|---:|
| 521 | Banques | 5 000 000 | |
| 571 | Caisse | 1 500 000 | |
| 101 | Capital social | | 5 000 000 |
| 401 | Fournisseurs | | 1 500 000 |

Écritures de l'exercice 2025, saisies par le comptable :

| Date | Libellé | Débit | Crédit | Montant |
|---|---|---|---|---:|
| 31/01/2025 | Loyer de janvier 2025 | 6222 | 521 | 300 000 |
| 10/02/2025 | Règlement fournisseur repris | 401 | 521 | 1 500 000 |
| 20/02/2025 | Vente au comptant | 521 | 701 | 2 000 000 |

Factures et TVA (code `TVA18`, 18 %, créé par l'administrateur ; aucun taux légal n'est pré-rempli) :

| Date | Pièce | Tiers | HT | TVA | TTC |
|---|---|---|---:|---:|---:|
| 15/03/2025 | facture client, émise | Client Tutoriel | 1 000 000 | 180 000 | 1 180 000 |
| 10/04/2025 | facture fournisseur `FF-<horodatage>`, approuvée | Fournisseur Tutoriel | 400 000 | 72 000 | 472 000 |

Trésorerie : compte « Banque Tutoriel » (521) ouvert au 30/04/2025 avec 5 200 000 (solde du 521 à cette date, sans
écriture). Encaissement de la facture client le 15/05/2025 (référence `ENC-…`), règlement de la facture fournisseur le
20/05/2025 (`REG-…`). Relevé de mai : solde initial 5 200 000, remise client + 1 180 000, chèque fournisseur − 472 000,
frais de tenue de compte − 5 000 (compte 631, créé à l'étape 4), solde final 5 903 000.

Stock : article « Marchandise » dans le dépôt principal « MAIN », entrée de 100 pièces à 1 000 le 30/06/2025 (inventaire permanent, par défaut).

## 2. Les étapes

| Étape | Qui | Écran | Ce qui se passe | Résultat attendu |
|---|---|---|---|---|
| 1 | Administrateur | `/login`, `/onboarding`, assistant de création, `/admin/modules` | Inscription, création de la société (4 étapes), activation de Grand livre, Comptes clients, Comptes fournisseurs, Trésorerie, Gestion des stocks, Centre de rapports | Les modules sont actifs |
| 2 | Administrateur, puis comptable | `/settings?tab=roles` → Invitations ; `/onboarding` → « Rejoindre une entreprise » | Code d'invitation au rôle « Comptable » | Le comptable entre dans la société |
| 3 | Administrateur | Paramètres du grand livre → Comptabilisation, puis Calendrier fiscal | Référentiel SYSCOHADA appliqué ; exercice 2025 créé et ouvert | Douze périodes ouvertes |
| 4 | Comptable, puis administrateur | Données de base → « Ajouter un compte » ; Paramètres → Reprise des soldes | Comptes 101, 6222 et 631 créés ; reprise préparée par le comptable, validée par l'administrateur | Écriture `AN-20241231` comptabilisée ; avertissement « le 401 repris ne concorde pas avec les dettes fournisseurs reprises (écart 1 500 000) » |
| 5 | Comptable | Écritures → « Nouvelle écriture » | Trois écritures équilibrées, comptabilisées | Pièces `OD-2025-000001` à `000003` |
| 6 | Administrateur et comptable | `/settings?tab=tax` ; Comptes fournisseurs → Paramètres ; `/customers`, `/suppliers` ; Comptes clients et fournisseurs → Transactions ; Grand livre → Rapports → « Déclaration de TVA » | Code TVA18 créé ; « Bon de commande requis » passé à « Facultatif » (société sans module Achats) ; tiers créés ; facture client émise ; facture fournisseur saisie et soumise par le comptable, approuvée par l'administrateur ; déclaration de mars-avril préparée puis gelée | TVA collectée 180 000, déductible 72 000, due 108 000 ; déclaration gelée, liquidation passée sur 4441 |
| 7 | Comptable | Transactions → Lettrage, compte 401 | Proposition automatique acceptée | Lettrage complet : 1 500 000 repris contre 1 500 000 réglé |
| 8 | Administrateur | Trésorerie → Données de base ; Comptes clients → « Encaissement client » ; Comptes fournisseurs → « Règlement fournisseur » ; Trésorerie → Contrôle | Compte bancaire créé ; facture client encaissée, facture fournisseur réglée ; relevé de mai importé : deux lignes rapprochées seules par la référence, frais comptabilisés sur 631 depuis la ligne ; état de rapprochement calculé et validé | Solde du compte bancaire 5 903 000 = solde du relevé |
| 9 | Administrateur | Stocks → Données de base → « Nouvel article » ; Stocks → Transactions → « Ajustement de stock » | Article créé (code attribué par la série, unité et dépôt principal fournis à la création de la société) ; entrée de 100 pièces à 1 000 au 30/06/2025, motif obligatoire | Inventaire permanent : écriture DR 311 / CR 6031 de 100 000 |
| 10 | Administrateur | Contrôle → Anomalies ; Calendrier fiscal ; Contrôle → Clôture mensuelle | Trois anomalies « saisie et comptabilisée par la même personne » examinées ; chaque mois : « Clôturer la période » ; si le cockpit relève un écart non bloquant (janvier : 401 repris sans dettes détaillées ; janvier à avril : le compte bancaire n'existe qu'à partir du 30/04 ; janvier à mai : le stock n'entre qu'au 30/06), le grand livre est refusé (QG046), l'écart est justifié dans Contrôle → Clôture mensuelle puis le grand livre est clôturé | Douze périodes clôturées ; preuves de clôture enregistrées (justification de janvier à avril) |
| 11 | Administrateur | Calendrier fiscal | Aperçu de clôture, clôture de 2025, création et ouverture de 2026, état des à-nouveaux | Résultat 2 395 000 (bénéfice : 2 000 000 + 1 000 000 − 300 000 − 400 000 − 5 000 + variation de stock 100 000) ; à-nouveaux conformes au tableau ci-dessous |
| 12 | Administrateur | Grand livre → Rapports → « États SYSCOHADA (rubriques) » | Compte de résultat 2025, bilan au 31/12/2025, tableau des flux de trésorerie 2025 | Chiffre d'affaires (XB) 3 000 000, résultat net (XI) 2 395 000 ; trésorerie-actif (BT) 7 403 000, total actif (BZ) 7 503 000, résultat (CJ) 2 395 000, total passif (DZ) 7 503 000 ; trésorerie au début (ZA) 6 500 000, à la fin (ZH) 7 403 000 = trésorerie au bilan (ZK), contrôles nuls |
| 13 | Administrateur | Comptes clients → Transactions → « Comptabilisation » ; Comptes fournisseurs → Transactions → « Comptabilisation » | Lots du grand livre alimentés par les livres auxiliaires | `LOT-VT-2025-03` (pièce `VT-2025-000001`), `LOT-BQ-2025-05` (`BQ-2025-000001` → `000003`), `LOT-AC-2025-04` (`AC-2025-000001`), tous « Période clôturée » |
| 14 | Comptable, puis administrateur | Paramètres du grand livre → Contrôles : activer l'approbation ; Grand livre → Transactions → « À approuver » | Trois écritures de janvier 2026 soumises par le comptable ; deux approuvées en groupe, une rejetée avec motif | L'auteur ne peut pas décider ; deux écritures « Comptabilisée », la troisième reste en brouillon ; l'approbation est ensuite désactivée |
| 15 | Administrateur | Tous les écrans et onglets du grand livre | Contrôle d'affichage de 360 à 1280 px | Aucun débordement, texte coupé ou chevauchement |

À-nouveaux attendus au 01/01/2026 (vérifiés par le parcours sur la réponse que reçoit l'écran) :

| Compte | Débit | Crédit |
|---|---:|---:|
| 521 Banques (5 200 000 + 1 180 000 − 472 000 − 5 000) | 5 903 000 | |
| 571 Caisse | 1 500 000 | |
| 311 Marchandises | 100 000 | |
| 101 Capital social | | 5 000 000 |
| 4441 État, TVA due (liquidation de mars-avril) | | 108 000 |
| 131 Résultat net : bénéfice | | 2 395 000 |
| 411 Clients, 401 Fournisseurs, 4431 / 4452 TVA | soldé | soldé |
| **Total** | **7 503 000** | **7 503 000** |

## 3. Rejouer le tutoriel

Le tutoriel tourne sur site : navigateur → API Java → PostgreSQL local. Il ne touche pas au nuage.

```bash
# 1. Pile isolée (ports 8190 pour l'API, 54533 pour la base)
export QERP_WEB_PORT=8183 QERP_API_PORT=8190 QERP_DEV_DB_PORT=54533
docker compose -p qerp-tuto -f infra/compose.dev.yml -f tests/e2e/tutoriel/compose.tutoriel.yml up -d --build --wait postgres gotenberg api

# 2. Parcours (le front est démarré par Playwright sur 8183)
E2E_TUTORIEL=1 E2E_SUR_SITE_PORT=8183 E2E_API_URL=http://localhost:8190 \
  npx playwright test -c playwright.sur-site.config.ts --project tutoriel-grand-livre

# 3. Captures d'écran de chaque étape
npx playwright show-report
```

**Remise à zéro.** Chaque exécution crée une nouvelle société et deux nouveaux comptes, suffixés par l'horodatage
(`TUTO_RUN` pour le fixer). Rien n'est à nettoyer entre deux exécutions. Pour repartir d'une base vide :

```bash
docker compose -p qerp-tuto -f infra/compose.dev.yml -f tests/e2e/tutoriel/compose.tutoriel.yml down -v
```

## 4. Anomalies relevées par le tutoriel

| # | Constat | Effet | Suite |
|---|---|---|---|
| A1 | « Clôturer la période » exige que les modules **Trésorerie** et **Gestion des stocks** soient actifs (`module_inactive`), alors que les périodes Immobilisations et Paie se clôturent sans leur module. | Une société sans ces deux modules ne peut clôturer ni un mois ni l'exercice. | **Décision du propriétaire (20/12/2026) : activer les deux modules**, sans modifier le code. Le tutoriel et le guide l'indiquent comme prérequis. |
| A2 | Après l'inscription sur site, l'écran affichait « Vérifiez votre email » alors que le compte était déjà utilisable. | Message trompeur, sans blocage. | **Corrigée** : quand le serveur ouvre la session à l'inscription (sur site), l'écran entre directement dans l'application ; le nuage garde le message de confirmation. Le tutoriel ne se reconnecte plus. |
| A3 | Le calendrier fiscal (clôtures, aperçu, à-nouveaux) n'était pas traduit en anglais. | Libellés en français dans l'interface anglaise. | **Corrigée** : écran traduit ; les libellés français sont inchangés. |
| A4 | Sans le module **Centre de rapports**, l'onglet « États SYSCOHADA (rubriques) » affichait « Modèle d'état inconnu : CR_SYSCOHADA » : les modèles d'état sont masqués par la règle d'accès du module. | Message trompeur ; les états, notes annexes et SIG sont indisponibles. | **Corrigée** : les trois onglets affichent « Le module « Centre de rapports » n'est pas activé », avec le lien d'activation pour l'administrateur. Le module reste un prérequis (le tutoriel l'active). |
| A5 | Le tableau des lots (onglet « Comptabilisation » des modules) gardait des en-têtes et un statut en anglais : « Batch ID », « Entries », « Created By », « Posted ». | Écran partiellement non traduit. | **Corrigée** : en-têtes, statuts et actions en français (« N° de lot », « Comptabilisé »). |

## 5. Ce que le tutoriel ne couvre pas encore

- La paie : volontairement hors du cas. QUOREICH ne pré-remplit aucun taux légal ; un tutoriel devrait inventer des
  taux de cotisation et un barème, qu'un lecteur pourrait prendre pour des valeurs réelles. Le parcours
  `tests/e2e/parcours/95-rh-paie.spec.ts` couvre la paie de bout en bout (règles confirmées, salarié, bulletin approuvé par
  une seconde personne, comptabilisation sur les rôles PAYROLL_*).
- Les correspondances de plans : couvertes par leurs tests d'intégration et leur parcours de module, pas encore
  enchaînées dans ce cas.
- Le mode nuage (Supabase) : **non vérifié**, en attente d'un déploiement que seul le propriétaire peut autoriser.
