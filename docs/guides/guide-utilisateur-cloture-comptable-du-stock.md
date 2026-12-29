# Passer les écritures de clôture du stock

Ces écritures partent d'un mois de stock déjà clôturé. Rien n'est enregistré avant votre confirmation.
Écran : Stocks → Contrôle → « Écritures de clôture du stock ». Droit requis : « Passer les écritures de clôture du stock »
(administrateur seulement au départ). Pour le confier au comptable, créez un rôle personnalisé avec ce droit : il ouvre aussi la lecture du module Stocks.

## Avant de commencer

1. Terminez les mouvements du mois, puis cliquez « Clôturer la période ».
2. Gardez la période du grand livre ouverte : elle se ferme en dernier.

## Inventaire intermittent : la variation de stock

En inventaire permanent, chaque mouvement a déjà son écriture : cette partie ne s'affiche pas.

1. Choisissez le mois clôturé, en général le dernier de l'exercice.
2. Vérifiez le stock initial (grand livre) et le stock final, compte par compte.
3. Cliquez « Passer l'écriture de stock ».

Exemple : stock initial 9 800 000, stock final 1 250 000.

| Compte | Débit | Crédit |
|---|---|---|
| 603 Variation des stocks | 9 800 000 | |
| 311 Marchandises | | 9 800 000 |
| 311 Marchandises | 1 250 000 | |
| 603 Variation des stocks | | 1 250 000 |

Une réserve apparaît si un mouvement a changé après la clôture du stock. Vérifiez-le avant de confirmer.

Dans Stocks → Paramètres → Comptabilité, choisissez ce que fait la clôture d'exercice sans cette écriture : ne rien dire, signaler
(réglage de départ) ou refuser.

## Dépréciation des stocks

Un article perd de la valeur quand son prix de vente possible passe sous sa valeur comptable.

1. Une seule fois, avec votre comptable : Paramètres → Comptabilisation, choisissez les comptes de dépréciation, de dotation et de reprise.
   QUOREICH ne propose aucun numéro.
2. Saisissez la valeur de réalisation par unité des articles concernés et la justification, puis « Enregistrer les valeurs ».
3. Vérifiez la dotation et la reprise, puis « Passer l'ajustement ».

Exemple : 200 bidons à 4 000, réalisables à 3 500. Dépréciation : 100 000. Si l'offre remonte à 3 800, la dépréciation devient 40 000 et
60 000 passent en reprise.

- La valeur saisie reste valable aux clôtures suivantes. Videz le champ pour la retirer.
- Un article sorti du stock voit sa dépréciation reprise à l'ajustement suivant.
- La valeur du stock ne change pas : seul le compte de dépréciation bouge.
- La société peut partir du prix de vente moins un pourcentage de frais (Paramètres → Comptabilité). Une valeur saisie l'emporte. Un prix
  dans une autre devise n'est pas utilisé.
- L'état s'exporte en Excel, CSV et PDF, pour le dossier de clôture.

## Questions fréquentes

- **« Clôturez d'abord le stock ».** Le mois choisi n'est pas clôturé dans les stocks.
- **« Compte manquant ».** Choisissez les trois comptes à l'étape 1.
- **Je me suis trompé de valeur.** Corrigez-la et passez un nouvel ajustement : seule la différence est écrite.
- **Le grand livre porte une dépréciation inconnue.** Elle vient d'une saisie manuelle ou d'un ancien logiciel. Soldez-la par une écriture
  manuelle, sinon elle s'ajoute.
