# 72. Grand livre : scan général, optimisation et avis de clôture

**État : 28/12/2026. V534 à V540 écrites, branche `qualite/montee-en-charge`, pas en production. Le Scope Freeze n'est pas prononcé : il revient au propriétaire.**

Demande : scan général (logique métier, technique, fonctionnel), optimisation de la base, de la montée en charge et des caches, puis avis : peut-on boucler le module ?

## 1. Avis

**Pas encore. Le socle est solide, mais quatre manques fonctionnels et la validation comptable restent ouverts (§5).** Le scan a trouvé des défauts réels, dont trois touchaient l'exactitude des livres. Ils sont corrigés et testés (§2).

## 2. Défauts trouvés et corrigés

« Reproduit » : provoqué sur une base jetable avant la correction. « Lu » : établi dans le code, couvert ensuite par un test.

| # | Gravité | Défaut | Preuve | Correction |
|---|---|---|---|---|
| S1 | Bloquant | En accès direct (version nuage), le droit de saisie suffisait pour passer une écriture comptabilisée à « annulée ». Elle quittait les soldes sans contre-passation. | Reproduit | V538 : l'état d'une écriture comptabilisée ne change que par les fonctions de la base |
| S2 | Bloquant | Une écriture d'un mois clos ne pouvait pas être contre-passée, même à une date ouverte (chèque de janvier impayé en février). | Reproduit | V539 : seule la date de la contre-passation est contrôlée ; les soldes du mois clos ne bougent pas |
| S3 | Important | Une ligne ajoutée pendant la comptabilisation donnait une écriture déséquilibrée (150 au débit, 100 au crédit). | Reproduit, deux connexions | V538 : le brouillon est verrouillé |
| S4 | Important | Corriger puis comptabiliser un brouillon pouvait s'interbloquer avec une autre saisie. | Reproduit, deux connexions | V538 : même ordre de verrous partout |
| S5 | Important | Le même fichier préparé deux fois et validé au même instant pouvait être comptabilisé deux fois. | Lu | V538 : la seconde validation attend, puis est refusée |
| S6 | Important | Un compte de gestion désactivé après usage bloquait la clôture annuelle. | Reproduit | V539 : l'écriture de résultat le solde |
| S7 | Important | Une écriture contre-passée restait ouverte au lettrage. | Lu | V539 : elle se lettre avec sa contre-passation |
| S8 | Important | Une provision de change contre-passée au grand livre était reprise une seconde fois. | Lu | V539 |
| S9 | Important | Une extourne bloquée annulait toute l'exécution des abonnements. | Lu | V539 : elle est signalée « en attente » |
| S10 | Mineur | Prolonger un abonnement terminé ne le relançait pas ; une justification de clôture valait pour des exceptions apparues ensuite. | Lu | V539 |
| S11 | Mineur | La piste d'audit nommait le créateur, pas la personne qui contre-passe une écriture de module. | Lu | V538 |
| S12 | Mineur | Montant négatif, ou débit et crédit sur la même ligne, acceptés à la saisie. | Lu | V538 : même règle que l'import |
| S13 | Mineur | Écrans : boutons du plan comptable visibles sans le droit, balance périmée après une écriture, période de contrôle en année civile, écart fictif du simulateur, trois textes en français dans la version anglaise. | Lu | Écrans corrigés |

## 3. Optimisation

Base de 100 000 écritures (200 146 lignes), une société, mêmes résultats avant et après (empreintes identiques sur huit états).

| Lecture | Avant (ms) | Après (ms) |
|---|---|---|
| Balance | 1 028 | 162 |
| Bilan | 1 135 | 213 |
| Synthèse des lots | 1 948 | 538 |
| Concordance des auxiliaires | 2 224 | 898 |
| Résumé des écritures | 647 | 423 |
| Piste d'audit vérifiée en entier | 2 265 | 726 |
| Contrôles d'intégrité | 3 875 | 2 176 |
| Préparation de clôture | 4 153 | 2 002 |

| Migration | Changement |
|---|---|
| V534 | Règles d'accès évaluées une fois par requête, au lieu d'une fois par ligne |
| V535 | Chaque ligne porte la société de son écriture, calculée par la base, jamais saisie |
| V536 | Synthèse des lots : lignes totalisées par écriture avant regroupement |
| V537 | Piste d'audit vérifiée en une lecture ; tous les événements restent recalculés |
| V540 | 11 index de clés étrangères ajoutés, 2 index en double retirés, écriture directe retirée sur 23 tables |

Hors base : réponses de l'API compressées ; PostgreSQL réglé pour un disque SSD et des tris en mémoire (`infra/compose.dev.yml`, variables `QERP_DB_WORK_MEM` et `QERP_DB_SHARED_BUFFERS`) ; requêtes de plus de 2 s journalisées. Caches des écrans : une seule liste de lectures à rafraîchir après une écriture (`AFTER_POSTING`).

Écarté : table de totaux par compte et par mois (point de contention, risque d'écart avec les écritures) ; index couvrants (sans gain mesuré).

### Montée en charge

@@CHARGE@@

## 4. Tests

@@TESTS@@

**Restauration (T25).** La sauvegarde V501 de la démonstration a été rechargée dans une base jetable en 24 s, puis portée à V540 en 19 s : 26 écritures, 64 lignes, 24 341 600 au débit et au crédit, sept contrôles d'intégrité sur sept bons.

## 5. Ce qui empêche encore de boucler

| # | Exigence | Manque | Qui décide |
|---|---|---|---|
| R1 | WP19, T18 | La clôture annuelle est définitive ; l'exigence demande une réouverture exceptionnelle tracée. | Propriétaire |
| R2 | WP32, T21 | L'import d'écritures ne porte ni journal ni section analytique : un compte à section obligatoire ne s'importe pas. | À construire |
| R3 | WP26 | Pas de reprise des factures clients ouvertes (411) ; elle existe pour les fournisseurs. | À construire |
| R4 | WP15 | TVA exigible à l'encaissement absente ; formulaire et comptes 4441 / 4449 à valider. | Expert-comptable, puis à construire |
| R5 | WP02, WP22 | Référentiel SYSCOHADA et états financiers non validés. Point à trancher aussi : la correction par montants négatifs, refusée à la saisie (S12). | Expert-comptable |
| R6 | T23 | V497 à V499, V510 à V519 et V530 à V540 ne sont pas en production. | Propriétaire |

Limites acceptables pour le MVP : pas de période spéciale (13e mois), pas de règle de comptes datée, part de saisie automatique non mesurée.

Restent aussi, sans bloquer : le grand livre en version nuage est recalculé à chaque page de 1 000 lignes ; changer la longueur des comptes bloque un court instant la création de comptes des autres sociétés ; une réévaluation annulée ne se refait pas à la même date.

## 6. À étendre plus tard à toute l'application

@@RESTE@@ règles d'accès d'autres modules sont encore évaluées à chaque ligne. La méthode de V534 s'y applique telle quelle, module par module, avec sa mesure.
