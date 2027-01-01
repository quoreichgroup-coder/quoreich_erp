# Recette du module Arrêts

Application de test : <http://localhost:8299>. Société « E2E QUOREICH (sur site) ». Rien n'est écrit en production.

**Comptes** : dans `C:\Users\Abdouramane\QERP-backups\e2e-credentials.txt`.

- **Vous** : compte `E2E_EMAIL`, dans la fenêtre normale.
- **Le chef de quart** : compte `E2E_APPROVER_EMAIL`, dans une fenêtre privée. L'approbation demande une autre personne que l'auteur.

**Machine préparée** : ligne `RECETTE` (Concassage primaire), point `CONC-1` (Concasseur à mâchoires), quart de 08:00 à 16:00. Tout se passe le **28/12/2026**. Le 27/12 montre le résultat attendu, déjà fait.

## Scénario

| N° | À faire | Résultat attendu | OK ? | Remarque |
|---|---|---|---|---|
| 1 | **Transactions → Déclarer un arrêt** : `CONC-1`, 28/12 de 10:00 à 11:00, motif « Panne mécanique » | L'arrêt est au registre, clos, 1 h 00 | | |
| 2 | **Rapports → Disponibilité par ligne** : du 28/12 au 28/12, ligne `RECETTE` | « entre 62,5 % et 87,5 % » : deux heures n'ont pas de preuve | | |
| 3 | **Contrôle → Constats de CONC-1** : 28/12 à 08:00, avec un motif | Le même rapport donne **87,5 %** | | |
| 4 | Ouvrir l'arrêt → **Avis** → « C'est une panne » → « Créer un avis » | Un numéro `AV…` s'affiche et ouvre l'avis en Maintenance | | |
| 5 | **Transactions → Quarts**, ligne `RECETTE`, 28/12 : écrire une consigne, « Soumettre le quart » | Statut « Soumis ». Vous ne pouvez pas l'approuver | | |
| 6 | **Chef de quart** : ouvrir ce quart, « Approuver » | Statut « Approuvé », ligne à 87,5 % | | |
| 7 | **Vous** : ouvrir l'arrêt, « Corriger les heures », reprise à 12:00 | Refus : le quart est approuvé, il faut le rouvrir | | |
| 8 | **Rapports → Rapports officiels → Préparer un rapport** : site « Site RECETTE », du 28/12 au 28/12, puis publier | Un numéro `RAR-…`, disponibilité 87,5 % | | |
| 9 | **Rapports → Disponibilité par ligne** : 28/12, ligne `LTQOCQ1` (Ligne de pavés) | Performance 83,33 %, Qualité 95 %, TRS 69,27 % | | |
| 10 | **Contrôle → TRS**, puis **Paramètres** | La liste des points à corriger ; la case « Calculer le TRS » | | |

## À juger pendant le parcours

- Les mots sont-ils ceux de votre usine ?
- Un opérateur saurait-il déclarer un arrêt sans aide ?
- Manque-t-il un chiffre dans le rapport officiel ?
- Quels motifs d'arrêt faut-il au départ ?

## Décision

| | |
|---|---|
| Décision du propriétaire | « Tout est conforme » |
| Date | 29/12/2026 |
| Corrections demandées | Aucune |
| Trace | À 15:02, la base ne contenait aucune saisie du 28/12 sur la ligne `RECETTE` : les étapes 1 à 8 n'y ont pas laissé de trace |

Les autres lignes et sites viennent des essais automatiques.

# Recette du lien Arrêts, Maintenance et Stocks (V760 à V766)

À jouer après la publication du lot. Les parcours automatiques 176 et 177 jouent les neuf étapes dans l'application, avec une vraie base. Votre décision reste à donner.

| N° | À faire | Résultat attendu | OK ? | Remarque |
|---|---|---|---|---|
| 1 | **Maintenance → fiche de l'équipement → « Évaluer la criticité »** : donner la classe « A · Élevée » à une machine, une autre reste « Non classée » | Les deux classes s'affichent | | |
| 2 | **Arrêts → Données de base → Motifs** : cocher « Ce motif est une panne » | Le motif est marqué | | |
| 3 | Déclarer une panne sur la machine de classe A, puis attendre 10 à 20 minutes | Un avis part seul à la Maintenance. **Aucun ordre n'est créé** | | |
| 4 | Déclarer une panne sur la machine « Non classée » | L'arrêt propose de prévenir la Maintenance | | |
| 5 | Saisir la reprise, « La panne est terminée » cochée | L'avis reçoit l'heure de fin de panne | | |
| 6 | Reprise saisie par erreur : « Annuler la reprise », avec un motif | L'arrêt et la panne se rouvrent | | |
| 7 | « Retirer l'avis », avec un motif | L'arrêt n'attend plus d'avis | | |
| 8 | Stocks : une pièce critique sous son seuil | Une alerte arrive dans la cloche | | |
| 9 | **Maintenance → Rapports** : MTTR et MTBF | Les chiffres viennent des totaux, pas d'une moyenne de moyennes | | |
