# 85. Grand livre, Approvisionnement et dossiers d'import

Date : 30/12/2026. Base : V680 avec les lots de l'audit 76 (V630 à V636). Aucun code modifié.

Chaque cas marqué « observé » a été joué en SQL dans une transaction annulée, sur une base d'essai locale.
Société d'essai : « Comptoir du Sahel (import) », plan SYSCOHADA, 10 pompes à 1 000 et 5 moteurs à 2 000, soit 20 000 XOF.
Les factures y ont été approuvées directement, sans passer par la soumission.

## 1. Ce qui est juste

| Cas | Résultat observé |
|---|---|
| Réception avec l'option 408 | 601 / 408 et 311 / 6031, 20 000 chacun |
| Facture à un prix plus élevé | 408 soldé au prix de commande, 1 000 d'écart en 601 |
| Retour partiel après facture partielle | 408 repris seulement pour la part non facturée |
| Consolidation, transit, arrivée | 381 puis 311, stock égal au grand livre à chaque date |
| Répartition après arrivée | 6 000 au stock, coût moyen relevé, concordance exacte au passé |
| Retour avant répartition (4 pompes sur 10) | 4 800 au stock, 1 200 en charge |
| Droits | Un lecteur ne peut ni répartir, ni expédier, ni retourner, ni saisir un frais |
| Isolation | Une autre société ne voit pas le dossier et n'agit pas dessus |

## 2. Constats

| # | Gravité | Constat | Preuve |
|---|---|---|---|
| A1 | Haute | Sans l'option 408, une réception non facturée entre au stock sans charge. Le résultat est trop élevé et la clôture ne le signale pas. | Observé : 311 = 20 000, 6031 = -20 000, aucun achat ; contrôles de décembre satisfaits |
| A2 | Haute | Couper l'option 408 quand des réceptions attendent leur facture compte l'achat deux fois. Le 408 reste ouvert pour toujours. | Observé : 601 = 40 000 pour 20 000 d'achats, 408 = -20 000 |
| A3 | Haute | Un frais réel saisi à la main, puis la facture du transitaire : le frais entre deux fois au coût. | Observé : 12 000 au dossier pour 6 000 facturés, stock 32 000 au lieu de 26 000 |
| A4 | Haute | Un avoir du transitaire ne réduit pas le frais du dossier. | Observé : fret net 4 000, stock augmenté de 6 000 |
| A5 | Haute | Après la répartition, une facture de frais tardive reste hors du coût, sans alerte. Aucune action n'annule ou ne complète une répartition. | Observé : 900 facturés, dossier inchangé, aucune alerte |
| A6 | Moyenne | Aucun contrôle ne rapproche le compte 408 du détail des réceptions. | Observé : écriture manuelle de 5 000 au 408, tous les contrôles satisfaits |
| A7 | Moyenne | La répartition accepte une date antérieure à la réception. | Observé : 6 000 de stock au 30/09 pour une réception du 05/10 |
| A8 | Moyenne | Un frais réel sans facture entre au stock. Rien ne le signale tant que la facture manque. | Observé : 311 = 26 000, 6031 = -26 000, aucune charge |
| A9 | Moyenne | Un dossier se clôt sans répartir, puis ses frais sont figés. Le message dit à tort « frais déjà répartis ». | Observé |
| A10 | Moyenne | La clôture ne cite pas les dossiers dont les frais facturés restent à répartir. | Lu : la liste de contrôle ne lit pas les dossiers |
| A11 | Moyenne | Une section obligatoire sur un compte d'achat n'est contrôlée ni à la réception ni à la facture. | Observé à la comptabilisation : 601 sans section accepté ; lu pour la soumission |
| A12 | Moyenne | Une réception en devise prend le cours de la commande, pas celui du jour de réception. | Observé : commande à 600, cours 620 à la réception, stock 600 000 au lieu de 620 000 |
| A13 | Faible | Une répartition faite avant l'expédition débite 311 alors que la marchandise est en 381. | Observé : 6 000 en 311, 20 000 en 381 ; le total reste juste |
| A14 | Faible | Réception, retour et dossier d'import n'ouvrent pas leur écriture comptable. | Lu : aucun lien dans ces écrans |
| A15 | Faible | Des clés étrangères des tables d'import et de `grni_ledger` n'ont pas d'index. | Lu dans le catalogue ; aucune lenteur mesurée |

## 3. Corrections proposées

| # | Règle | Constats |
|---|---|---|
| R1 | La clôture signale les réceptions non facturées, avec montant et liste. Par société : ignorer, avertir, bloquer. Défaut : avertir. | A1 |
| R2 | Une réception engagée au 408 se solde toujours par le 408, même si l'option change ensuite. | A2 |
| R3 | La concordance compare le 408 au détail des réceptions, à la date demandée. | A6 |
| R4 | La facture du transitaire remplace le frais saisi à la main du même type, après confirmation. Un frais sans facture est signalé. | A3, A8 |
| R5 | L'avoir réduit le frais tant que le dossier n'est pas réparti. | A4 |
| R6 | Une répartition complémentaire prend les factures et avoirs arrivés après : part encore en stock au coût, le reste en charge. La première écriture reste intacte. | A4, A5 |
| R7 | La répartition est refusée avant la dernière réception du dossier. Elle suit 381 ou 311 selon le dépôt. | A7, A13 |
| R8 | Clore un dossier qui a des frais non répartis demande un motif. La clôture du mois cite ces dossiers. | A9, A10 |
| R9 | La section obligatoire est contrôlée à la soumission de la facture. Une réception sans section est signalée, jamais bloquée. | A11 |
| R10 | Une réception en devise prend le cours du jour de réception. Paramètre par société, défaut : cours de réception. | A12 |

A14 et A15 se corrigent sans nouvelle règle.

Lots : A (R1 à R3), B (R4 à R6), C (R7, R8), D (R9, R10), E (liens d'écran, index, guide, parcours).
Les fonctions touchées appartiennent en partie à la session Achats : accord à prendre avant de coder.
R10 change la valeur du stock des futures réceptions en devise. Le comptable doit la confirmer.

## 4. Production, défauts de l'audit 76 rejoués

| # | Résultat du 30/12/2026 |
|---|---|
| P2 | Toujours présent. Entrée 1 400, annulation 2 700, reste -1 300 sur l'ordre |
| P3 | Toujours présent. Net -1 300, aperçu d'en-cours vide, aucune alerte |
| P5 | Toujours présent. Sortie acceptée sans section obligatoire |

Correction attendue de la session Production : P2 au coût d'origine de l'entrée, P3 par une alerte, P5 par sa migration réservée.

## 5. Non essayé

Livraison partielle entre deux répartitions, commandes soldées (V618), unités d'achat (V651), contrats (V653, V654),
articles en FIFO, transfert au grand livre sur demande, volume, parcours à l'écran.
Ces cas entrent dans les essais des lots.
