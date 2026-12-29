# Guide utilisateur : Arrêts

Le module dit quand une machine a tourné, quand elle s'est arrêtée, et pourquoi. Les chiffres sont **provisoires**.

## Qui fait quoi

| Rôle | Peut faire |
|---|---|
| Opérateur | Constater la marche, déclarer un arrêt, saisir la reprise et le motif |
| Chef de quart | En plus : corriger les heures d'un arrêt, retirer un constat faux, approuver ou renvoyer un quart |
| Responsable des arrêts | En plus : lignes, points d'arrêt, motifs, quarts et règles ; rouvrir un quart approuvé |

Ces rôles se donnent dans Paramètres → Rôles et autorisations. Pour créer un avis de maintenance, ajoutez un rôle de la Maintenance.

## Préparer (une fois)

Dans **Arrêts → Données de base**, dans cet ordre :

1. **Lignes** : par exemple « Concassage primaire », sur un site.
2. **Points d'arrêt** : la machine suivie, son poste et son équipement.
3. **Motifs** : cliquez « Proposer une liste de départ », puis adaptez.
4. **Quarts** : heures du site et pauses.

« Valable du » propose aujourd'hui. Une date passée est permise : les quarts passés sans constat compteront « sans preuve ».

## Chaque quart

1. **Arrêts → Contrôle** : en début de quart, cliquez « Constater la marche » sur chaque machine qui tourne.
2. La machine s'arrête : cliquez « Déclarer un arrêt ». Laissez la reprise vide si elle est encore arrêtée.
3. Elle repart : ouvrez l'arrêt, saisissez l'heure de reprise et le motif.

**Constat oublié ?** Cliquez « Constats », saisissez l'heure observée et le motif. **Constat faux ?** Le chef de quart le retire avec un motif.

## Retrouver et traiter les arrêts

- Le **tableau de bord** montre « À traiter » : arrêts ouverts, sans motif, quarts à soumettre ou à approuver. Chaque ligne ouvre la bonne liste.
- Dans **Transactions**, cliquez Ouverts, À qualifier, Clos ou Annulés. La recherche porte sur le numéro, la ligne, le point, l'équipement, l'avis et l'observation.
- Cliquez un titre de colonne pour trier ou filtrer.
- **Plusieurs arrêts à la fois** : cochez-les, puis « Donner un motif », « Annuler l'arrêt » ou exportez. Un arrêt qui a déjà un motif n'est jamais écrasé.
- L'adresse de la page garde la vue et l'arrêt ouvert : copiez-la pour l'envoyer à un collègue.
- Une saisie commencée est protégée : l'écran demande avant de la perdre.

L'export demande le droit « Exporter les arrêts ». L'impression d'une pièce reste ouverte à tous les lecteurs.

## Corriger un arrêt

Ouvrez l'arrêt, puis « Corriger les heures ». Le motif est obligatoire. L'ancien horaire reste dans l'historique.

## Prévenir la Maintenance

Dans l'arrêt, « Créer un avis ». Cochez **« C'est une panne »** seulement si la machine est en panne : l'avis part de l'heure de début.
La Maintenance enregistre elle-même la fin de la panne. Si un avis existe déjà, liez-le. Les liens ouvrent l'avis et l'ordre.

## Lire la disponibilité

| Affichage | Sens |
|---|---|
| 92,5 % | Tout le temps du quart est prouvé |
| entre 82 % et 91 % | Une partie n'est pas prouvée : comptée arrêtée, puis en marche |
| Non calculable | Aucune preuve |

Exemple : quart de 600 min, 60 min d'arrêt, 60 min sans preuve. Au pire 480 / 600 = 80 %, au mieux 540 / 600 = 90 %.

**Arrêts → Rapports** a trois onglets : par point, causes, par jour. Cliquez un chiffre pour voir les lignes. Exports Excel, CSV et PDF.

## Passer le quart et l'approuver

**Arrêts → Transactions → Quarts** liste les quarts, leur statut et ce qui reste à traiter.

1. **En fin de quart**, ouvrez-le, écrivez les consignes, cliquez « Soumettre le quart ». Avant la fin, « Enregistrer les consignes » suffit.
2. **L'équipe suivante** ouvre le quart et clique « Accuser réception ».
3. **Le chef de quart** clique « Approuver », ou « Renvoyer » avec un motif.

Cochez plusieurs quarts pour les soumettre ou en accuser réception ensemble. L'approbation se fait quart par quart : il faut l'avoir lu.

Un quart approuvé garde ses chiffres et ses arrêts. Pour les changer, le responsable clique « Rouvrir » avec un motif. Chaque approbation reste lisible dans « Version affichée ».

Un arrêt encore ouvert à la fin du quart se reprend normalement : seule sa part dans le quart approuvé est figée.

**Paramètres → Approbation** décide de trois règles : une autre personne approuve (oui au départ), la preuve complète est exigée (oui), l'accusé est exigé (non).

Le rapport général reste provisoire : il est recalculé, même pour un quart approuvé.

## Changer une machine de ligne

Modifiez le point, choisissez la ligne et la date « Sur la nouvelle ligne depuis le ». Avant cette date, rien ne bouge.

## Messages fréquents

| Message | Que faire |
|---|---|
| L'arrêt … couvre déjà une partie de cette période | Corrigez l'arrêt cité, ou vos heures |
| Le point a été constaté en marche le … | Vérifiez l'heure, ou faites retirer ce constat |
| L'avis … déclare déjà une panne pendant cet arrêt | Liez cet avis |
| Saisie tardive refusée | Le délai se règle dans Paramètres → Saisie |
