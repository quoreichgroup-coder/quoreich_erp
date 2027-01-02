# 88. Audit général des modules

2 janvier 2027. Demande du propriétaire : contrôler tous les modules (fonctions, règles métier, écrans, téléphone, design), corriger, puis rendre un rapport.
L'audit part de la version V800 de `main`. Les corrections sont sur la branche `module/audit-consolidation`. **Rien n'est en production.**

## Résultat

- **106 constats** relevés en sept lots : 97 corrigés, 9 en attente d'une décision (voir plus bas).
- Un constat bloquant, dans la paie : il est corrigé.
- Dix migrations : V811 à V820, chacune avec son jumeau Supabase.
- La plupart des constats majeurs ont été **prouvés** par un scénario joué en base, puis rejoués après correction. Les autres viennent d'une lecture du code.

| Lot | Constats | Corrigés | À décider | Migration |
|---|---|---|---|---|
| Ventes et clients | 18 | 14 | 4 | V813, V818, V819 |
| Achats, fournisseurs, notes de frais | 17 | 17 | 0 | V814, V817, V819 |
| Stocks et immobilisations | 10 | 10 | 0 | V811 |
| Comptabilité, trésorerie, budget, pilotage | 17 | 16 | 1 | V812 |
| RH, paie, conformité, risques | 17 | 16 | 1 | V820 |
| Production, maintenance, arrêts | 9 | 6 | 3 | V815 |
| Socle : droits, import, numérotation, IA | 18 | 18 | 0 | V816 |

## Ce qui pouvait fausser les comptes ou les paiements

| Défaut | Ce qui se passait | Maintenant |
|---|---|---|
| Régularisation de paie sans changement | Elle annulait les heures, primes et retenues d'avance déjà payées | L'écart est nul si rien n'a changé |
| Paie contre-passée puis refaite | 10 heures approuvées oubliées : 600 000 payés au lieu de 650 000 | Les temps transmis reviennent dans le nouveau cycle |
| Rappel approuvé, cycle d'origine contre-passé | 340 000 payés au lieu de 320 000 | Comptabilisation refusée |
| Congés acquis le mois du départ | Jamais payés | Comptés dans le solde de tout compte |
| Deux lignes de facture sur une même ligne de commande | 2 000 000 facturés pour 1 000 000 reçus | Les lignes se contrôlent ensemble |
| Petite ligne liée à la commande, reste libre | 9 100 000 acceptés sur une commande de 1 000 000 | Le contrôle porte sur toute la facture |
| Réception en deux lignes | Le reste à recevoir pouvait être dépassé | Refusé |
| Avances, acomptes et avoirs en devise | L'écart de change restait sur le compte du tiers | Gain ou perte de change, compte du tiers à zéro |
| Facture en devise dont la date change | Le cours changeait, pas les montants | Les deux suivent |
| Cockpit et consolidé | Brouillons comptés, devises additionnées | Factures émises ou approuvées, trésorerie en devise de la société |
| Mouvement antérieur au solde d'ouverture d'une banque | Compté deux fois | Refusé |
| Compte général remplacé | Banque, TVA et immobilisations restaient bloquées sur l'ancien compte | Les réglages suivent le nouveau compte |
| Import de factures | TVA comptée deux fois, jour et mois inversés | Dates françaises lues correctement, total du fichier respecté |
| Numérotation passée à « jamais » | Les pièces de l'année étaient bloquées | La suite reprend après le dernier numéro |
| Production | L'ordre et le stock gardaient des quantités différentes | Même quantité, même valeur |
| Avoir fournisseur sur une prestation de maintenance | Le coût de l'ordre ne baissait jamais | Il baisse, tant que l'ordre n'est pas clos financièrement |

## Ce qui bloquait un utilisateur

- **Achats :** une demande de prix attribuée à deux fournisseurs bloquait la seconde commande. Une commande annulée rendait sa demande inutilisable.
- **Notes de frais :** impossible d'indiquer « sans TVA ». Une personne qui modifiait une note pouvait l'approuver.
- **Stocks :** un lot périmé ne pouvait pas être détruit. Un ajustement ne permettait pas de choisir le lot ni le numéro de série.
- **Stocks :** deux transferts du même article dans une opération bloquaient la clôture du mois.
- **Ventes :** le courriel de relance ne contenait que son titre. Le dernier avoir partiel était refusé.
- **Ventes :** un client inactif restait proposé. Sur site, le compte de trésorerie choisi pour un encaissement était ignoré.
- **RH :** le solde de tout compte restait bloqué après une contre-passation. Une avance restait possible pour une personne déjà partie.
- **Conformité :** un test ancien saisi après coup remplaçait l'état actuel. Supprimer un contrôle effaçait ses preuves.
- **Sur site :** la paie et la comptabilité ne pouvaient pas choisir un compte de trésorerie.
- **Sur site :** la piste d'audit comptable montrait un identifiant technique au lieu de la pièce et du libellé.

## Corrections communes à tous les écrans

- **Devise :** « XOF » n'est plus écrit dans les écrans. Ils prennent la devise de la société.
- **Listes longues :** dans le nuage, environ 25 lectures s'arrêtaient à 1 000 lignes sans le dire. Elles lisent tout.
- **Date du jour :** elle suit le poste de l'utilisateur, plus l'heure universelle.
- **Exercice fermé ou absent :** un bandeau le signale en haut de la page, avant la saisie.
- **Seuils d'approbation des achats :** les libellés par défaut sont en français. Un libellé modifié par la société ne change pas.
- **Thème sombre :** les couleurs de succès et d'erreur sont lisibles (contraste de 2,3 à 6,4 pour l'erreur, de 2,7 à 7,9 pour le succès).
- **Téléphone :** cases à cocher plus faciles à toucher, listes et codes longs qui ne débordent plus.
- **Lecteur d'écran :** tableaux et listes sans nom corrigés.

## Décisions à prendre

Ces points changent une règle. Je ne les ai pas codés.

| N° | Question | Recommandation |
|---|---|---|
| 1 | Bilan de l'année suivante : la ligne « Résultat net » contient encore le résultat précédent non affecté. Où le montrer ? | Une ligne distincte « résultat en instance d'affectation », après avis de l'expert-comptable |
| 2 | Le net de chaque salarié se lit dans les lignes du grand livre, sous un identifiant sans nom | Une seule ligne par cycle pour les prochaines paies. Identifiant masqué pour les anciennes |
| 3 | La limite de crédit d'un client ignore les commandes confirmées | Réglage par société « inclure les commandes ouvertes » |
| 4 | Une commande de vente confirmée ne peut être ni annulée ni soldée | « Solder la commande », avec motif et droit, comme aux achats |
| 5 | Une relance en échec définitif ne peut pas repartir | Bouton « Relancer » pour ce seul état |
| 6 | L'avoir d'une facture en devise s'imprime en devise de la société | Reprendre la devise et le cours de la facture |
| 7 | Annuler une entrée de production la retire au coût du jour | La retirer à sa propre valeur, et refuser si la pièce est déjà sortie |
| 8 | Après cette annulation, l'écart d'un autre ordre part en charge | Se règle avec le point 7 |
| 9 | Les écritures de production ignorent la section analytique obligatoire | Section sur l'ordre de fabrication, proposée d'office |

Cinq points secondaires attendent aussi un avis :
- **Stock négatif :** quand il est autorisé, la clôture du stock peut devenir impossible. Il faut au moins prévenir à l'activation.
- **Lot périmé :** faut-il permettre son transfert vers un dépôt de quarantaine ?
- **Comptage :** faut-il compter par lot et par numéro de série dans les campagnes d'inventaire ?
- **Avoir de maintenance reçu après la clôture de l'ordre :** je recommande de le montrer à part.
- **Consolidé :** les courbes ne couvrent que les sociétés en XOF.

## Paies déjà passées

La correction protège les prochaines paies. Elle ne répare pas les anciennes. Avec l'accord du propriétaire, trois requêtes en lecture seule ont cherché les cas passés en production le 2 janvier 2027 (`scripts/data/diagnostic-paie-v820/diagnostic.sql`). **Résultat : aucun cas.**

**Jusqu'à la mise en production : ne pas comptabiliser de régularisation et ne pas contre-passer de cycle de paie.**

## Vérifications

| Contrôle | Résultat |
|---|---|
| Tests des écrans (Vitest) | 2 590 réussis, aucun échec |
| Tests de l'API et de la base (Java, PostgreSQL réel) | 1 328 joués : 1 324 réussis, 4 tests adaptés puis rejoués avec succès |
| Parcours réels, base neuve, API Java et écran réels | 196 réussis, 7 ignorés. Cinq ont échoué au premier passage, puis réussi : tests à adapter ou ordre de passage |
| Écrans passés en revue sur téléphone, ordinateur, français et anglais | Aucune erreur affichée, aucun débordement. Huit remarques mineures restent sur téléphone, surtout des liens de moins de 44 px |
| Parcours simulés | 1 157 réussis, 18 ignorés (essais qui demandent une vraie connexion, ou déjà mis de côté), aucun échec après rejeu. Le premier passage manquait de mémoire |
| Typage, règles de code, traductions, contrat de l'API | Aucune erreur |
| Migrations sur site et dans le nuage | 518 paires identiques. Appliquées à une base vide dans leur ordre final ; à une copie de la base d’essai sous leurs premiers numéros (V810 à V819) |

- **Après intégration de `main` (clés d'accès, V810) :** 186 tests de l'API et de la base rejoués, tous réussis. La suite complète et les parcours datent d'avant cette intégration ; GitHub les rejouera.
- **Parcours de sauvegarde (134) :** non joué, car le service de sauvegarde n'était pas dans la pile d'essai.
- **Démonstration Maintenance (société Kossodo) :** non rejouée avec le nouvel écran, car elle demande sa propre société. Les parcours Maintenance, eux, réussissent.
- **Test dépendant de la date (`HrApiIT`) :** il échouait depuis le 2 janvier 2027. Il est corrigé sur `main` aussi.

## Ce que cet audit ne prouve pas

- Seules les trois requêtes de paie ont lu la base Supabase de production. Le reste de son contenu n'a pas été contrôlé, et ses fonctions n'ont pas été exécutées.
- Aucun vrai courriel, annuaire d'entreprise ni fournisseur de connexion n'a été utilisé.
- Deux personnes agissant au même instant sur la même pièce : peu d'essais réels.
- Aucun plan comptable ni état financier n'a été validé par un expert-comptable.
- Une page d'essai des Arrêts (`/downtime/import`) existe encore. Aucun menu n'y mène.
- Le contrôle de design signale encore des boutons et tableaux qui n'utilisent pas les composants communs. L'affichage est correct.

## Mise en production

1. Sauvegarder la base.
2. Appliquer V811 à V820, **avant** le nouvel écran.
3. Déployer ensuite les fonctions `import-data`, `ai-cashflow-forecast` et `ai-gl-anomaly-detection`, qui dépendent de V816.
4. Rejouer `scripts/schema/supabase-platform.sql`.
5. Relancer les trois requêtes de paie, au cas où une paie aurait été passée entre-temps.
