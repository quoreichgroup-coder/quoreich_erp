# Standard des graphes QERP (QERVS)

QERP Enterprise Reporting & Visualization Standard. Commun à tous les modules.
Code : `src/lib/charts.ts` (calculs), `src/components/charts/` (composants, chargés à la demande).

Méthode : principes SUCCESS d'IBCS 2.0. Référence visée : ISO 24896:2026.
Le texte intégral de la norme n'a pas encore été étudié : **aucune conformité ISO ou IBCS n'est annoncée**.

## Où placer un graphe

| Endroit | Question du lecteur | Contenu |
|---|---|---|
| Tableau de bord | Que traiter ? Est-ce que ça s'améliore ? | Chiffres du mois, quatre évolutions au plus, chacune mène à son rapport |
| Rapport, un onglet par sujet | Pourquoi, et où agir ? | Chiffres, évolution, répartition, tableau, dans cet ordre |
| Écran de travail | Que changer maintenant ? | Un seul graphe, lié aux lignes affichées |

Pas d'onglet « Tendances » séparé : une tendance vit avec son sujet.

## Notation

| Donnée | Signe |
|---|---|
| Réel | plein |
| Prévu, capacité | contour |
| Période précédente | gris (pas encore utilisé) |
| Prévision | hachuré (pas encore utilisé) |
| Objectif | trait pointillé, valeur écrite |
| Total d'une cascade | gris |
| Écart favorable, défavorable | vert, rouge, toujours avec le signe et la valeur |

## Quelle forme

| Question | Composant |
|---|---|
| Comment cela évolue ? | `TimeLines` ; `TimeColumns` si des mois manquent |
| Prévu contre réel, planning gelé contre réalisé | `PlanActual` |
| Un poste est-il trop chargé ? | `Bullet` dans la ligne du tableau, trait à 100 % de la capacité, taux écrit |
| Quand un poste déborde-t-il ? | `LoadColumns` : une colonne par jour, par semaine au-delà de deux mois, sous le trait de la capacité ; le dépassement change de couleur |
| Quel poste, quel jour, qui ? | Grille du Gantt : « charge / capacité » par poste et par colonne, teinte à 80 % et 100 %, techniciens au dépliage |
| Qui pèse le plus ? | `RankedBars`, dix au plus, « 10 sur N » écrit |
| À quelle distance de l'objectif ? | `VarianceBars` |
| Quelles causes d'abord ? | `Pareto`, un seul axe en % |
| D'où vient l'écart ? | `Waterfall` |
| Le stock couvre-t-il son seuil ? | `Bullet`, dans la ligne du tableau |
| Criticité et pannes | Tableau, teinte renforcée par le nombre et les codes |

## Règles

1. Un seul axe des valeurs. Les barres partent de zéro.
2. Une phrase de lecture (`ReadingLine`) donne le dernier mois complet, l'écart avec le précédent et l'objectif.
3. Le mois en cours est marqué « * » et n'entre pas dans la comparaison.
4. Une donnée inconnue laisse un vide, jamais zéro.
5. L'objectif vient des paramètres de la société. Sans objectif, aucun jugement.
6. La couleur suit la donnée, jamais son rang. Rouge et vert sont réservés à un état, écrit en toutes lettres.
7. Pas de camembert, de 3D ni de cadran.
8. Les mêmes valeurs restent lisibles dans un tableau.
9. Contrôle à 390, 768 et 1440 px, en clair et en sombre.
