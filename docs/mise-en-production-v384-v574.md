# Mise en production V384 à V574 (APPLIQUÉE le 29/12/2026, accord du propriétaire « Oui, appliquer »)

Cible : projet Supabase de production. Source : `main` au commit `07fb34d1`, CI verte.
Avant : 357 migrations au registre, 80 en attente, aucune empreinte différente. Après : 437.

## Pourquoi 80 et pas 10

Les Arrêts sont V560 à V569. Ils s'appuient sur Production (V557) et Maintenance. Le script applique dans l'ordre tout ce qui manque.
Partir avec les Arrêts seuls n'a pas été essayé et n'est pas conseillé.

| Module | Versions | Nombre |
|---|---|---|
| Production | V384, V385, V550 à V552, V554 à V558 | 10 |
| Stocks | V553, V570 à V574 | 6 |
| Maintenance | V465, V469, V480 à V489, V500 à V509, V520 à V523 | 26 |
| Clients et grand livre | V497 à V499, V530 à V544 | 18 |
| Fournisseurs | V510 à V513 | 4 |
| Trésorerie | V514 à V519 | 6 |
| Arrêts | V560 à V569 | 10 |

## Répétition

Copie locale restaurée depuis la sauvegarde du 26/12/2026 à 06:28 (empreinte vérifiée), plus V496. Le compte propriétaire n'avait pas les super-droits, comme en production.
Les nombres de pièces relevés en production le 29/12 sont les mêmes que ceux de la copie.

- 80 sur 80 appliquées par `scripts/schema/deploy-supabase.sh`. Registre : 437. Moins de 4 minutes en tout.
- Écritures, lignes, factures, paiements et mouvements de stock : aucune valeur existante modifiée, aucune ligne perdue.
- Contrôles d'intégrité et concordances de quatre sociétés : aucun résultat dégradé. Seuls des libellés changent, une ligne « avances fournisseurs » s'ajoute, et le contrôle du stock passe d'« information » à « conforme » dans deux sociétés de test.
- Droits : conformes à la référence (2 481 objets comparés).

## Ce qui change dans les données

Uniquement dans des sociétés de test :

- deux coûts de couche de stock passent de 350 à 316,67 (écart de deux ordres de fabrication, V551) ;
- 26 mouvements de banque reçoivent le lien vers le mouvement qu'ils annulent (V515) ;
- deux lots de factures fournisseurs et trois rapprochements sont créés à partir de l'existant ;
- une numérotation est ajoutée.

Pour toutes les sociétés : 17 droits et 6 rôles système de plus.

## Ce qui change à l'usage

- **Caisse négative refusée** (réglage nouveau, à « non »). La caisse de la société de test est négative : une sortie de plus peut y être refusée.
- **Contrôles de clôture** Clients, Fournisseurs, Trésorerie et Stocks : en avertissement, donc non bloquants.
- **Rapprochement automatique des relevés** : actif.
- **Ordres de fabrication lancés** : comptés dans le réapprovisionnement.
- **Arrêts** : aucune société n'a ce module. Rien n'apparaît tant qu'un administrateur ne l'active pas.

## Ce qui n'est pas prouvé

- La copie tourne sous PostgreSQL 18, la production sous 17.
- La fin du script, `supabase-platform.sql`, s'arrête sur la copie : les droits du stockage de fichiers sont propres à Supabase. Jouée avec un compte supérieur, elle passe. Depuis la dernière mise en production, elle ajoute trois tables au temps réel.
- La préproduction n'a pas de secret : ses déploiements « réussis » n'appliquent rien.
- L'environnement GitHub de production n'a pas de secret non plus : la mise en production se fait depuis ce poste.
- Aucun écran n'est hébergé au nuage. Un écran plus ancien que `07fb34d1` n'a pas été essayé avec ces migrations.

## Procédure, après accord

1. Vérifier que le registre est à 357, que `main` est inchangé et que personne ne travaille. Si `main` a avancé, refaire la répétition.
2. Faire une sauvegarde fraîche, son empreinte et une relecture complète.
3. Depuis une copie propre de `main` : `deploy-supabase.sh`, port 6543. Une transaction par migration.
4. Contrôler : registre à 437, nombres de pièces, contrôles d'intégrité, droits.

## Retour arrière

- Une migration qui échoue est annulée entière et le script s'arrête. Les précédentes restent.
- Un défaut trouvé après se corrige par une nouvelle migration.
- Restaurer la sauvegarde est le dernier recours : ce qui a été saisi depuis est perdu.

## Résultat

- 80 sur 80 appliquées par `deploy-supabase.sh` depuis `07fb34d1`, de 15:47 à 16:07, `supabase-platform.sql` compris.
- Sauvegarde d'avant : `QERP-backups\supabase-prod-avant-v384-v574-20261229-1533.dump`, relue en entier, empreinte à côté.
- 39 tables comparées sur leurs colonnes d'avant : 37 identiques. Les deux autres sont celles annoncées par la répétition : liens d'annulation de mouvements de banque et deux coûts de couche de stock.
- Contrôles d'intégrité et concordances : aucun résultat dégradé, une ligne « avances fournisseurs » conforme de plus par société.
- Droits : conformes à la référence, 2 481 objets.
- Temps réel : les trois tables nouvelles sont publiées. Aucun verrou en attente.
