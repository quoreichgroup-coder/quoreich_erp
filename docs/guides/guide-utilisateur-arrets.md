# Guide utilisateur : Arrêts

Le module dit quand une machine a tourné, quand elle s'est arrêtée, et pourquoi. Les indicateurs sont **provisoires** ; seul un rapport publié est **officiel**.

## Qui fait quoi

| Rôle | Peut faire |
|---|---|
| Opérateur | Constater la marche, déclarer un arrêt, saisir la reprise et le motif |
| Chef de quart | En plus : corriger les heures d'un arrêt, retirer un constat faux, approuver ou renvoyer un quart |
| Responsable des arrêts | En plus : lignes, points d'arrêt, motifs, quarts et règles ; rouvrir un quart approuvé ; publier ou retirer un rapport officiel |

Ces rôles se donnent dans Paramètres → Rôles et autorisations. Prévenir la Maintenance ne demande aucun rôle de plus. Ouvrir l'avis ou l'ordre demande un rôle de la Maintenance.

## Préparer (une fois)

Dans **Arrêts → Données de base**, dans cet ordre :

1. **Lignes** : par exemple « Concassage primaire », sur un site.
2. **Points d'arrêt** : la machine suivie, son poste et son équipement. Cochez « Goulot de la ligne » si son arrêt arrête la ligne.
3. **Motifs** : cliquez « Proposer une liste de départ », puis adaptez. Cochez « Ce motif est une panne » pour les pannes de machine.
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

**Un avis prévient la Maintenance. Il ne lance jamais d'intervention** : elle décide de qualifier, de refuser ou de créer un ordre.

Quand le motif est une panne, la classe de la machine décide :

| Classe de la machine | Au départ |
|---|---|
| A · Élevée | L'avis part seul, après 10 minutes d'arrêt (contrôle toutes les 10 minutes) |
| B · Moyenne | L'écran propose l'avis |
| C · Faible | Aucun avis |
| Non classée | L'écran propose l'avis |

- **Prévenir tout de suite** : cochez « C'est une panne : prévenir la Maintenance maintenant » dans la déclaration, ou cliquez « Prévenir la Maintenance » dans l'arrêt.
- **Un avis existe déjà** : une panne ouverte sur la même machine est reprise. Sinon, liez l'avis dans l'onglet « Avis de maintenance ».
- **La machine repart** : la case « La panne est terminée » est cochée. Décochez-la si la machine tourne mais reste en panne. Si plusieurs arrêts partagent l'avis, la panne finit avec le dernier.
- **Fausse alerte** : « Retirer l'avis » avec un motif. Un avis retiré ne revient pas pour cet arrêt. L'avis d'un arrêt déclaré par une autre personne demande le droit de correction.
- **Reprise saisie par erreur** : « Annuler la reprise » avec un motif. L'arrêt et la panne se rouvrent.
- **Heures corrigées** : l'avis suit, tant que la Maintenance ne l'a pas traité.

**Contrôle → Écarts avec la Maintenance** nomme ce que l'arrêt et son avis ne disent pas de la même façon, avec le geste à faire. L'écran nomme aussi les machines non classées.

**Paramètres → Avis de maintenance** change la règle de chaque classe, l'attente et les tolérances. La classe se donne en Maintenance : fiche de l'équipement → « Évaluer la criticité ».

**Annuler un arrêt** : chacun annule les siens. Le chef de quart annule ceux des autres.

## Lire la disponibilité

| Affichage | Sens |
|---|---|
| 92,5 % | Tout le temps du quart est prouvé |
| entre 82 % et 91 % | Une partie n'est pas prouvée : comptée arrêtée, puis en marche |
| Non calculable | Aucune preuve |

Exemple : quart de 600 min, 60 min d'arrêt, 60 min sans preuve. Au pire 480 / 600 = 80 %, au mieux 540 / 600 = 90 %.

**Arrêts → Rapports** a quatre onglets : par point, par ligne, causes, par jour. Cliquez un chiffre pour voir les lignes. Exports Excel, CSV et PDF.

## Disponibilité de la ligne

La ligne se mesure par ses **goulots**. Deux goulots arrêtés en même temps comptent une seule fois.

Exemple : quart de 600 min. Le crible s'arrête de 14:00 à 15:00, le concasseur de 14:30 à 15:30. La ligne s'arrête 90 min, pas 120 : 510 / 600 = 85 %.

**Paramètres → Calcul → Arrêt d'une ligne à plusieurs goulots** :

- « Un goulot arrêté arrête la ligne » (au départ) : machines en série.
- « La ligne s'arrête quand tous ses goulots sont arrêtés » : machines en parallèle. Dans l'exemple, 30 min.

**Une ligne sans goulot est « Non calculable ».** Le contrôle et le tableau de bord la nomment. Cochez un goulot dans Données de base → Points d'arrêt.

Le quart approuvé et le rapport officiel gardent la mesure de ligne de leur jour.

## TRS (rendement de la machine)

Le TRS réunit trois taux. Ils viennent des arrêts et des confirmations de Production.

| Taux | Calcul | Exemple |
|---|---|---|
| Disponibilité | temps de marche / temps requis | 420 / 480 min = 87,5 % |
| Performance | temps prévu de toutes les pièces / temps de marche | 350 / 420 min = 83,33 % |
| Qualité | temps prévu des bonnes pièces / temps prévu de toutes | 332,5 / 350 min = 95 % |
| **TRS** | temps prévu des bonnes pièces / temps requis | 332,5 / 480 min = **69,27 %** |

**Activer** : Paramètres → Calcul → « Calculer le TRS » (arrêté au départ). Dans Production → Paramètres, rendez aussi obligatoires les heures des confirmations.

**Saisir** : dans l'ordre de fabrication, confirmez les bonnes pièces et les rebuts, avec le début et la fin du travail.

**Lire** : Rapports, par point, par ligne et par jour. Le tableau de bord montre le TRS des lignes.

Sans taux, l'écran dit pourquoi. **Contrôle → TRS** liste ce qu'il faut corriger :

| Message | Que faire |
|---|---|
| Temps sans preuve | Constater la marche en début de quart |
| N confirmations sans heures | Contre-passer la confirmation dans son ordre, puis la ressaisir avec ses heures |
| Cadence prévue absente | Mettre un temps d'exécution dans la gamme |
| Aucune pièce confirmée | Confirmer l'ordre |
| Travail hors quart | Vérifier les heures, ou le quart. Ces pièces ne sont comptées dans aucun quart |
| Poste partagé par plusieurs points | Donner un poste à chaque machine |
| Plusieurs goulots | Lire le TRS par point |
| Performance au-delà de 100 % | Vérifier la cadence prévue. Le taux reste affiché |

Une confirmation à cheval sur deux quarts est partagée selon sa durée. La préparation déclarée comme arrêt baisse la Disponibilité ; non déclarée, elle baisse la Performance.

**Le TRS reste provisoire.** Il n'entre ni dans le quart approuvé ni dans le rapport officiel, car une confirmation peut changer après l'approbation. Pendant un quart, il paraît bas tant que les pièces ne sont pas confirmées.

## Arrêts prévus par la Maintenance

La Maintenance planifie un arrêt et y regroupe des ordres. Si un ordre porte sur l'équipement d'un point, l'arrêt apparaît dans **Transactions → Arrêts prévus**.

Rien n'est déclaré d'office. Cliquez « Confirmer l'arrêt », puis saisissez l'heure réelle.

| Situation | Sens |
|---|---|
| À venir | Le jour prévu n'est pas passé |
| À confirmer | Le jour est passé, aucun arrêt n'est déclaré |
| Autre arrêt ces jours-là | Un arrêt existe déjà : ouvrez-le avant de confirmer |
| Confirmé | L'arrêt réel est lié au plan |

Un arrêt prévu et non fait se règle chez la Maintenance : elle annule son plan. Il faut un accès à la Maintenance pour voir cette liste.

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

## Être prévenu dans la cloche

La cloche, en haut de l'écran, annonce trois retards :

| Alerte | Quand | Se ferme quand |
|---|---|---|
| Arrêt toujours ouvert | 8 heures après le début, sauf arrêt planifié | la reprise est saisie |
| Relevé de quart à approuver | 4 heures après la soumission | le quart est approuvé ou renvoyé |
| Passation non reçue | 4 heures après la soumission | l'équipe suivante accuse réception, ou le quart est approuvé |

« Ouvrir » mène à l'arrêt ou au quart. Le contrôle passe toutes les dix minutes. « Résoudre » retire l'alerte pour toute la société, sans traiter le retard : elle ne revient pas pour ce fait.

**Paramètres → Alertes** change les deux délais. Un délai vide éteint l'alerte.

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

## Changer une machine de ligne, ou un goulot

Modifiez le point, puis la date « Changement valable depuis le ». Avant cette date, rien ne bouge.

## Une ligne sans quart

**Contrôle → Points sans constat** nomme les lignes suivies qui n'ont aucun quart depuis sept jours. Sans quart, aucune disponibilité n'est calculée. Ajoutez un quart dans Données de base.

## Messages fréquents

| Message | Que faire |
|---|---|
| L'arrêt … couvre déjà une partie de cette période | Corrigez l'arrêt cité, ou vos heures |
| Le point a été constaté en marche le … | Vérifiez l'heure, ou faites retirer ce constat |
| L'avis … déclare déjà une panne pendant cet arrêt | Liez cet avis |
| L'avis n'est pas parti | L'arrêt est bien enregistré. Lisez la cause, puis cliquez « Prévenir la Maintenance » |
| Les quarts ont changé depuis l'aperçu | Relisez l'aperçu, puis publiez |
| Des quarts ont été approuvés avant la mise à jour | Faites-les rouvrir, puis approuver de nouveau |
| Saisie tardive refusée | Le délai se règle dans Paramètres → Saisie |
