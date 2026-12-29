# Guide utilisateur : Arrêts

Le module dit quand une machine a tourné, quand elle s'est arrêtée, et pourquoi. Les indicateurs sont **provisoires** ; seul un rapport publié est **officiel**.

## Qui fait quoi

| Rôle | Peut faire |
|---|---|
| Opérateur | Constater la marche, déclarer un arrêt, saisir la reprise et le motif |
| Chef de quart | En plus : corriger les heures d'un arrêt, retirer un constat faux, approuver ou renvoyer un quart |
| Responsable des arrêts | En plus : lignes, points d'arrêt, motifs, quarts et règles ; rouvrir un quart approuvé ; publier ou retirer un rapport officiel |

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

- Le **tableau de bord** montre « À traiter » : arrêts ouverts, sans motif ou de durée à vérifier, quarts à soumettre ou à approuver, rapports à réviser. Chaque ligne ouvre la bonne liste.
- Dans **Transactions**, cliquez Ouverts, À qualifier, Durée à vérifier, Clos ou Annulés. La recherche porte sur le numéro, la ligne, le point, l'équipement, l'avis et l'observation.
- Cliquez un titre de colonne pour trier ou filtrer.
- **Plusieurs arrêts à la fois** : cochez-les, puis « Donner un motif », « Annuler l'arrêt » ou exportez. Un arrêt qui a déjà un motif n'est jamais écrasé.
- L'adresse de la page garde la vue et l'arrêt ouvert : copiez-la pour l'envoyer à un collègue.
- Une saisie commencée est protégée : l'écran demande avant de la perdre.

L'export demande le droit « Exporter les arrêts ». L'impression d'une pièce reste ouverte à tous les lecteurs.

## Corriger un arrêt

Ouvrez l'arrêt, puis « Corriger les heures ». Le motif est obligatoire. L'ancien horaire reste dans l'historique.

## Durée à vérifier

Un arrêt clos de plus de 24 h est signalé : la reprise a peut-être été oubliée.

- L'heure est fausse : corrigez-la.
- La durée est juste : le chef de quart clique « Accepter la durée » et donne le motif. La personne qui a déclaré l'arrêt ne peut pas l'accepter.

Une durée à vérifier bloque le rapport officiel, jamais l'approbation du quart.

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

**Paramètres → Approbation et publication** décide de trois règles : une autre personne approuve (oui au départ), la preuve complète est exigée (oui), l'accusé est exigé (non).

Les indicateurs provisoires sont recalculés, même pour un quart approuvé.

## Publier un rapport officiel

**Arrêts → Rapports → Rapports officiels.** Le rapport additionne les quarts approuvés d'un site, ou d'une seule ligne.

1. Cliquez « Préparer un rapport ». Le mois précédent est proposé.
2. Lisez « À régler avant de publier ». Chaque lien ouvre le quart ou l'arrêt concerné.
3. Vérifiez les chiffres, puis cliquez « Publier le rapport ».

La période doit être terminée, un an au plus. Il faut que tous les quarts soient approuvés et qu'aucune durée ne reste à vérifier.

- **Un rapport publié ne change plus**, même si un motif, une règle ou une machine change ensuite.
- **À réviser** : un quart du rapport a été rouvert. Une fois ce quart approuvé, cliquez « Préparer une nouvelle version » et donnez le motif. Le numéro reste le même, l'ancienne version reste lisible.
- **Retirer** : pour un rapport publié par erreur. Il reste lisible, son numéro n'est jamais réutilisé.
- **Temps sans preuve** : le rapport affiche « Non calculable ». Un rapport officiel n'estime pas.

**Paramètres → Approbation et publication** règle la durée à vérifier (24 h au départ, vide : aucun contrôle) et peut exiger qu'une autre personne que l'approbateur des quarts publie.

## Changer une machine de ligne

Modifiez le point, choisissez la ligne et la date « Sur la nouvelle ligne depuis le ». Avant cette date, rien ne bouge.

## Une ligne sans quart

**Contrôle → Points sans constat** nomme les lignes suivies qui n'ont aucun quart depuis sept jours. Sans quart, aucune disponibilité n'est calculée. Ajoutez un quart dans Données de base.

## Messages fréquents

| Message | Que faire |
|---|---|
| L'arrêt … couvre déjà une partie de cette période | Corrigez l'arrêt cité, ou vos heures |
| Le point a été constaté en marche le … | Vérifiez l'heure, ou faites retirer ce constat |
| L'avis … déclare déjà une panne pendant cet arrêt | Liez cet avis |
| Les quarts ont changé depuis l'aperçu | Relisez l'aperçu, puis publiez |
| Des quarts ont été approuvés avant la mise à jour | Faites-les rouvrir, puis approuver de nouveau |
| Saisie tardive refusée | Le délai se règle dans Paramètres → Saisie |
