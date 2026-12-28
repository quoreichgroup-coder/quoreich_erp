# 72. Grand livre : scan général, optimisation et avis de clôture

**État : 28/12/2026. V534 à V544 écrites, branche `qualite/montee-en-charge`, pas en production. Le Scope Freeze n'est pas prononcé : il revient au propriétaire.**

Demande : scan général (logique métier, technique, fonctionnel), optimisation de la base, de la montée en charge et des caches, puis avis : peut-on boucler le module ?

## 1. Avis

**Le développement du module peut être bouclé. L'ouverture à une société réelle, pas encore.** Les quatre manques fonctionnels sont construits et testés (§5). Il reste deux accords et une décision, qui n'appartiennent pas au code :

1. **Expert-comptable** : signer le dossier 73. Le référentiel reste « non validé » d'ici là.
2. **TVA des acomptes reçus** : attendre sa réponse (point 4) avant de servir une société de services ou de travaux.
3. **Propriétaire** : accorder la mise en production, après les comptages de contrôle.

Le scan avait trouvé des défauts réels, dont trois touchaient l'exactitude des livres. Ils sont corrigés et testés (§2).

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

Même base de 100 000 écritures, même poste (qui fait aussi tourner d'autres programmes), 15 % de saisies.

| Situation | Utilisateurs | Avant : médiane / p95 | Après : médiane / p95 |
|---|---|---|---|
| Une action toutes les 3 s | 50 | 104 / 670 ms | 52 / 515 ms |
| Une action toutes les 3 s | 100 | 115 / 1 543 ms | 67 / 995 ms |
| Sans pause (débit maximal) | 100 | 2 454 / 4 329 ms, 36 appels/s | 1 440 / 2 750 ms, 63 appels/s |

Aucun échec, toutes les écritures demandées acceptées, aucune anomalie d'intégrité nouvelle. Réserve : avant, l'API tournait dans un conteneur ; après, directement sur le poste, car Docker refusait d'en créer un nouveau. Une part du gain peut en venir. À refaire sur le serveur cible.

Rejouer : `node scripts/volume/montee-en-charge.mjs --api http://localhost:8198 --acces <fichier> --paliers 25,50,100 --pause 3000`.

## 4. Tests

| Suite | Résultat le 28/12/2026 |
|---|---|
| Tests d'écran (Vitest) | 2 082 tests, 368 fichiers. 5 ont dépassé leur délai sur ce poste chargé, dans des fichiers non modifiés ; verts rejoués seuls |
| Intégration (base réelle), classes liées au grand livre | 203 tests verts, 44 classes, dont les migrations de V1 à V544 |
| Parcours complets, API Java et base réelle | 70 tests verts (hors connexions), 1 sauté faute de données de décembre. Quatre échecs au premier passage, tous dus à des données laissées par un essai antérieur (réglage Maintenance resté « bloquer », année tirée au hasard) ; verts après remise en état. |
| Nouveau parcours 145 | 5 étapes : reprise des créances, import, TVA à l'encaissement, clôture et réouverture |
| Écrans simulés du grand livre, clients, trésorerie | 223 tests, tous verts après corrections : 213 au premier passage, 9 échecs dus au défaut de la carte TVA (§5), 1 à un test qui comptait trop tôt |
| Montée de version | copie V533 des parcours portée à V544 en 1,5 s |

Non fait ici : la suite Java entière et les 937 écrans simulés, trop longs sur ce poste. La CI les rejoue. Les parcours d'éditions PDF (108 à 110) demandent le service PDF, injoignable hors conteneur : non rejoués.

**Restauration (T25).** La sauvegarde V501 de la démonstration a été rechargée dans une base jetable en 24 s, puis portée à V540 en 19 s : 26 écritures, 64 lignes, 24 341 600 au débit et au crédit, sept contrôles d'intégrité sur sept bons.

## 5. Manques du scan : état

Demande du propriétaire (28/12/2026) : traiter les cinq manques en même temps.

| # | Exigence | Manque trouvé | État |
|---|---|---|---|
| R1 | WP19, T18 | Clôture annuelle définitive | **Fait, V541.** Réouverture exceptionnelle : droit `periods.reopen_year`, motif, autre personne (paramètre), dernier exercice clos seulement. L'écriture de résultat est contre-passée, les mois restent clos. |
| R2 | WP32, T21 | Import d'écritures sans journal ni section | **Fait, V542.** Deux colonnes facultatives ; un ancien fichier donne le même résultat. |
| R3 | WP26 | Pas de reprise des factures clients ouvertes | **Fait, V543.** Même règle que les fournisseurs : tout ou rien, aucune écriture, concordance du 411, lot annulable. |
| R4 | WP15 | TVA à l'encaissement absente | **Fait, V544.** Code TVA avec compte d'attente ; transfert à chaque règlement, annulation et avoir compris. |
| R5 | WP02, WP22 | Référentiel et états non validés | **Dossier prêt** (`73-dossier-de-validation-expert-comptable`). La signature revient à l'expert-comptable. |
| R6 | T23 | V497 à V499, V510 à V519 et V530 à V544 ne sont pas en production | Accord du propriétaire. |

### Limites déclarées de V544

- **TVA des acomptes reçus.** QUOREICH ne la calcule pas à la réception. Le CGI du Burkina (édition 2023, art. 316) la dit exigible dès l'encaissement pour les services et travaux. Point 4 du dossier : à trancher avant d'ouvrir le module à une société de services assujettie.
- Une facture reprise à l'ouverture ne porte pas de détail de TVA.
- Notes de frais, lignes de trésorerie et avoirs fournisseurs sans facture restent à la facture.

### Trouvé pendant la construction

| Défaut | Correction |
|---|---|
| La carte de concordance affichait sa clé technique (`opening_concordance.concordante`) dans Clients et Fournisseurs quand le grand livre n'avait pas été ouvert avant. Même risque pour les codes TVA et les grilles de Trésorerie. | Chaque composant charge ses libellés ; le test `libelles-charges.test.ts` remonte les imports et refuse toute récidive. |
| La carte « TVA en attente » (V544) faisait tomber toute la page des rapports si la base répondait vide (`null`). Trouvé par les écrans simulés. | Réponse vide lue comme une liste vide ; test `use-gl-vat-deferred`. |
| Le parcours 91 tirait une année au hasard : une cession ne s'annulait plus après certains passages. | Période toujours croissante. |

### Décision rappelée

La clôture exige les modules Trésorerie et Gestion des stocks. Le propriétaire a choisi le 20/12/2026 d'activer ces modules, sans changer le code (tutoriel, A1). Rien n'est changé ici.

### Limites acceptables pour le MVP

Pas de période spéciale (13e mois), pas de règle de comptes datée, part de saisie automatique non mesurée. Le grand livre en version nuage est recalculé à chaque page de 1 000 lignes. Changer la longueur des comptes bloque un court instant la création de comptes des autres sociétés. Une réévaluation annulée ne se refait pas à la même date.

## 6. À étendre plus tard à toute l'application

417 règles de lecture, sur 310 tables d'autres modules, sont encore évaluées à chaque ligne. La méthode de V534 s'y applique telle quelle, module par module, avec sa mesure.
