# Mise en production V524 à V622 (appliquée le 30/12/2026)

Préparée puis appliquée le 30/12/2026, sur deux accords distincts du propriétaire. Cible : projet Supabase de production.
Source : `main` au commit `a0728b56`, CI verte. Registre de production lu ce jour : 437. En attente : 19. Après : 456.

| Module | Versions | Nombre |
|---|---|---|
| Maintenance | V524 | 1 |
| Smart Notes | V575 à V577 | 3 |
| Tous (vitesse) | V600 | 1 |
| Arrêts | V601 | 1 |
| Achats et fournisseurs | V610 à V619 | 10 |
| CRM | V620 à V622 | 3 |

Les branches ouvertes (Achats V623 à V628, GL V630 à V636, CRM V640 à V643, Utilisateurs V680) n'en font pas partie.

## Répétition

Copie locale restaurée depuis la sauvegarde du 29/12/2026 à 15:33 (empreinte vérifiée), mise à 437 migrations. Ses nombres de pièces sont ceux lus en production ce jour.

- 19 sur 19 appliquées par `scripts/schema/deploy-supabase.sh`, en 2 min 13 s contrôles compris. La plus longue : V575, 10 s.
- Contrôles d'intégrité et concordances de toutes les sociétés qui ont un administrateur : résultats identiques avant et après (75 lignes).
- Droits conformes à la référence sur site : 2 542 objets comparés.
- Essai sous un compte administrateur : droits, totaux du pilotage, affaires du CRM, fournisseurs et réglages des Arrêts répondent. Le passage des alertes s'exécute.

## Ce qui change dans les données

- **Comptes bancaires de 40 fournisseurs**, tous dans la société de test : la fiche ne garde qu'un masque. Les 40 comptes complets sont dans une table fermée, identiques à l'original.
- **Réglages fournisseurs** créés pour trois sociétés qui n'en avaient pas : Compta, QUOREICH CI et TestCorp AP. Commande obligatoire et rapprochement à trois voies actifs.
- **CRM** : le montant est retiré du texte de 61 activités de conversion ; il reste sur l'affaire. Ce retrait ne se défait pas.
- **Droits** : 7 de plus au catalogue.
- Écritures, lignes, factures, paiements et mouvements de stock : inchangés.

## Ce qui change à l'usage

- **Achats** : qui a saisi ou modifié une pièce ne l'approuve plus. Réglable. Une société d'une ou deux personnes peut être gênée ; l'auteur peut reprendre sa pièce en brouillon.
- **Virements** : le double contrôle bancaire ne peut plus être coupé.
- **Compte bancaire complet** : visible des seuls administrateurs, comptables et rôles de trésorerie.
- **Smart Notes** : éteint partout, à demander puis à approuver.
- **Arrêts** : aucune alerte tant qu'aucune société n'active le module.

## Écrans

**Un écran antérieur à ces migrations ne lit plus les affaires du CRM** : la base refuse la lecture directe de la table. Aucun écran n'est hébergé au nuage. Un écran lancé depuis un poste doit donc venir de `main` à jour.

## Ce qui n'est pas prouvé

- La copie tourne sous PostgreSQL 18, la production sous 17.
- `supabase-platform.sql` s'arrête sur la copie (droits du stockage propres à Supabase) ; avec un compte supérieur, il passe. Il ajoute la tâche `qerp-arrets-alertes`, toutes les dix minutes. pg_cron n'existe pas sur la copie : la tâche elle-même n'a pas été essayée.

## Procédure, après accord

1. Registre à 437, `main` à `a0728b56`, personne au travail. Si `main` a avancé, prendre ce commit exact ou refaire la répétition.
2. Sauvegarde fraîche, empreinte et relecture complète (environ 15 minutes la dernière fois).
3. Copie propre de `a0728b56`, puis `deploy-supabase.sh` par le port 6543. La dernière fois, 80 migrations ont pris 20 minutes.
4. Contrôler : registre à 456, nombres de pièces, contrôles d'intégrité, droits, tâche planifiée et son premier passage.
5. Avec un accord séparé : parcours Arrêts dans la société de test.

## Retour arrière

- Une migration qui échoue est annulée entière et le script s'arrête. Les précédentes restent.
- Un défaut trouvé après se corrige par une nouvelle migration.
- Restaurer la sauvegarde est le dernier recours : ce qui a été saisi depuis est perdu.

## Résultat du 30/12/2026

- Sauvegarde `supabase-prod-avant-v524-v622-20261230-1200.dump` (dossier des sauvegardes, hors dépôt) : 33 minutes, relue en entier sans erreur.
- 19 migrations appliquées, fin à 12:53. Registre : 456.
- Nombres de pièces inchangés. Empreintes de 39 tables : seule la table des fournisseurs change (masque des comptes).
- 40 comptes complets identiques à ceux d'avant, dans la table fermée.
- 75 lignes de contrôles comptables identiques avant et après.
- Droits conformes : 2 542 objets comparés.
- Lecture sous un compte administrateur de la société de test : droits, affaires du CRM, fournisseurs et totaux répondent.
- Tâche `qerp-arrets-alertes` active, premier passage réussi à 13:00.
- Un fournisseur de la société de test a des coordonnées bancaires non vérifiées : un virement vers lui sera refusé.
- Avis techniques des sessions GL et Achats : aucune réserve.

## Parcours Arrêts en nuage, 30/12/2026

Accord séparé du propriétaire. Société de test seulement, écran construit depuis `main`.

- 160 à 166 : 7 sur 7 verts, en trois passages (3, puis 2, puis 2). Il n'y a pas eu de passage unique entièrement vert.
- Corrections de tests seulement : 161, 163, 164 et 165 cliquaient avant la fin d'une actualisation ou d'un filtre.
- 162 exige un rapport officiel déjà publié : dans une société neuve, jouer 163 avant.
- Trois attentes de plus de 20 secondes. Serveur mesuré : 0,2 s en médiane, 0,9 s au pire sur 82 appels. Poste : 2 paquets perdus sur 15. Cause probable, non prouvée : la liaison du poste.
- Données conservées : 15 arrêts, 12 points. Écritures comptables inchangées, aucun contrôle en échec.
- Module Arrêts actif et TRS allumé dans la société de test.
- Écart : un filtre trop large a aussi joué 100 (échec) et 101 (vert), hors accord. Ils ont laissé 1 projet, 1 risque, 1 contrôle et 1 constat dans la société de test.
