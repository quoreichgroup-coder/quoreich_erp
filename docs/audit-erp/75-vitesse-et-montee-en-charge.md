# 75. Vitesse de lecture et montée en charge

**État : 29/12/2026. V580 écrite, branche locale `module/arrets-suite-2`, pas poussée, pas en production.** Suite du point 6 de l'audit 72.

## Constats

| Point contrôlé | Résultat |
|---|---|
| Tables sans règle d'accès (RLS) | 0 |
| Vues qui contournent les règles | 0 |
| Règles qui relisent société, droit ou rôle à chaque ligne | plus de 470, sur environ 310 tables, hors grand livre |
| Liens sans index exploitable | 411 sur 1 174 |

Les 411 liens ne méritent pas tous un index : chaque index ralentit la saisie. V580 en ajoute 24, sur les liens relus à chaque pièce : règlements d'une facture, lignes d'un document, pièces d'un tiers, couches d'un article.

## V580

1. Les règles d'accès lisent la société, le droit et le rôle une fois par requête. Méthode de V534, étendue à tous les modules.
2. 24 index.

Les droits ne changent pas : une fois les `SELECT` retirés, les règles sont identiques avant et après. Trois règles de documents imprimés restent évaluées par ligne, car le droit y dépend de la ligne.

### Mesure (base d'essai : 20 000 clients, 100 000 factures, 100 000 mouvements de stock)

| Lecture | Avant | Après |
|---|---|---|
| Page de clients | 140 ms | 15 ms |
| Page de factures clients | 532 ms | 16 ms |
| Page de mouvements de stock | 530 ms | 32 à 113 ms |
| Nombre de règlements | 186 ms | 6 ms |
| Balance âgée des clients | 956 ms | 155 à 190 ms |

## Montée en charge

Commande : `node scripts/volume/montee-en-charge.mjs --api … --acces … --paliers 10,25,50,100,200 --pause 2000 --modules tous`.
L'option `--modules tous` ajoute achats, fournisseurs, stocks, RH, budget, projets, maintenance, production et arrêts.

Base d'essai : 10 000 clients, 10 000 factures, 10 000 mouvements. API et base sur le même poste, 640 Mo pour l'API. Pause moyenne de 2 s entre deux gestes, 15 % d'écritures.

| Utilisateurs | Appels par seconde | Médiane | 95 % sous | Échecs |
|---|---|---|---|---|
| 10 | 5 | 31 ms | 151 ms | 0 |
| 25 | 11 | 18 ms | 201 ms | 0 |
| 50 | 23 | 14 ms | 165 ms | 0 |
| 100 | 45 | 11 ms | 313 ms | 0 |
| 200 | 89 | 11 ms | 436 ms | 0 |

607 écritures demandées, 607 acceptées. Aucune nouvelle anomalie d'intégrité.

## Limites

- Les achats, les salariés et les budgets étaient presque vides dans la base d'essai. Leur durée à fort volume n'est pas mesurée.
- **La liste des factures clients est lue en entier.** À 100 000 factures, un appel prend 1 s seul et 4 à 6 s avec cinq utilisateurs. À 10 000 factures : 0,1 s. Il faudra des pages côté serveur avant d'atteindre ce volume.
- Un seul compte de connexion a servi pour tous les utilisateurs simulés.
- Le nuage n'a pas été chargé : la production ne doit pas servir à cela, et il n'existe pas de projet d'essai.

## Totaux du tableau de bord et des ventes

Dans le nuage, une lecture est coupée à 1 000 lignes, sans erreur. Le tableau de bord, le cockpit et le graphique
des règlements additionnaient les pièces dans le navigateur : au-delà de 1 000, leurs totaux auraient été faux. En
production, la société la plus avancée a 675 règlements au 29/12/2026 : aucun total n'était encore faux.

- `pilotage_totals()` (V580) additionne dans la base, avec les droits de l'appelant : 9 ms pour 10 000 factures.
  L'API sur site emploie la même fonction.
- Clients, devis, commandes, livraisons et rapports des ventes sont lus en entier, page par page (`allPages`).

Restent lus en entier par l'écran : factures clients et mouvements de stock. Des pages servies par la base sont à
prévoir avant 50 000 pièces par société.

## Rapport des arrêts

Un mois, 63 points : 0,6 s. La moitié du temps est le calcul des quarts. Garder le plan de la requête (PL/pgSQL)
n'a rien gagné : essai abandonné, fonction inchangée.
