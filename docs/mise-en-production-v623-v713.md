# Mise en production V623 à V713 (appliquée le 01/01/2027)

Préparée le 31/12/2026, appliquée le 01/01/2027 sur un accord séparé du propriétaire.
Source de la répétition : `main` au commit `4a255411`, CI verte. Registre attendu en production : 456 avant, 490 après (non relu ce jour).

| Module | Versions | Nombre |
|---|---|---|
| Achats et fournisseurs | V623 à V628, V650 à V656 | 13 |
| GL et modules auxiliaires | V630 à V636, V690 à V695 | 13 |
| Utilisateurs et accès | V680, V700, V701, V702 | 4 |
| CRM | V710 à V713 | 4 |

V702 et V710 à V713 (PR #194) sont entrées dans `main` après la demande du propriétaire, qui nommait V623 à V701. Les PR #204 et #207 (V660, V661) n'en font pas partie.

## Répétition

Copie locale de la sauvegarde du 30/12/2026 à 12:00 (empreinte vérifiée), avec un rôle `postgres` non superutilisateur. V524 à V622 rejouées, puis les 34 migrations. Répétition refaite en entier le 31/12/2026 après l'entrée de V710 à V713.
Le lanceur de la répétition reprend les règles de `deploy-supabase.sh` (ordre, empreinte, une transaction par migration, registre). Le script lui-même n'a pas été joué jusqu'au bout : sous Windows, il lance plusieurs programmes par fichier et n'avait pas fini de relire les 490 fichiers en 80 s. Prévoir une longue relecture avant la première migration.

**Deux défauts trouvés. Ils auraient arrêté la mise en production.**

1. **V634 échoue** : « ancre absente ou répétée » sur `asset_depreciation_amount`. En production, 21 fonctions portent des retours chariot Windows. Correctif : `scripts/schema/normaliser-fins-de-ligne.sql`, à jouer une fois avant. Corps, propriétaires et droits vérifiés identiques hors fins de ligne.
2. **`supabase-platform.sql` échoue dès son second passage** : « must be owner of relation sessions ». Les déploiements suivants se seraient terminés en erreur. Correctif fusionné (PR #214) : créer les quatre déclencheurs seulement s'ils manquent. Deux passages réussis.

Avec les correctifs :

- 34 migrations sur 34. En local : 5 s sur un poste libre, un peu plus d'une minute sur un poste chargé. Second passage : rien à appliquer.
- 497 tables comparées ligne à ligne sur leurs colonnes d'origine : 488 identiques. Les 9 autres : catalogue des droits, droits des rôles (2), sources de transfert, types de pièces, rôles comptables, types de frais d'import, séries et compteurs de numérotation.
- Débit et crédit : 293 577 668,56 chacun. Aucune écriture comptabilisée déséquilibrée.
- Contrôles d'intégrité et concordances des sociétés qui ont un administrateur : 75 lignes identiques avant et après, plus une nouvelle (en-cours de production, concordante). Deux avertissements déjà présents chez ROXGOLD SANGO (4 écritures sans trace d'audit, 23 anomalies du plan de comptes).
- Aucune table publique sans RLS. Aucune nouvelle fonction de données ouverte sans connexion.
- Connexion simulée avec le rôle du serveur d'identité : acceptée et inscrite au journal.

## Ce qui change dans les données

- 2 types de frais de douane passent de la répartition par valeur à la répartition par droit de douane.
- 128 affaires du CRM reçoivent un numéro définitif (`AFF-2026-00001` et suivants).
- 7 droits, 3 types de pièces, 1 rôle comptable et 1 source de transfert en plus.
- V633 et V636 peuvent compléter d'anciennes pièces : aucune concernée dans la copie.

## Ce qui change à l'usage

- **Double authentification** : active par défaut pour les administrateurs et les titulaires d'un droit sensible, sans réglage préalable. Sans second facteur, la base leur refuse toute donnée. Essai sur la copie : tous les comptes sensibles refusés, tous ouverts avec le second facteur ; le compte « Lecteur » n'est pas touché. Aucun des 12 comptes n'a de second facteur enregistré.
- **Inactivité** : session refusée après 30 minutes, réglable de 5 à 480 minutes ou jamais.
- **Alertes d'achat** : une tâche toutes les dix minutes. Un passage examine les 6 sociétés.
- **CRM** : un e-mail ne sert qu'à un contact (réglable ; aucun doublon dans la copie). Un client se crée par proposition, validée par un titulaire du droit sur les clients.
- **GRNI** : reste éteint dans les 6 sociétés.

## Écrans

Aucun écran n'est hébergé au nuage. Il faut un écran construit depuis `main` à jour : un écran plus ancien n'offre pas l'enregistrement du second facteur et laisserait les administrateurs dehors.

## Fonctions à déployer à part

`purchase-email` (V652, envoi des commandes ; réglages `QERP_SMTP_*`) et `shipment-tracking` (V656, suivi ; secret `SHIPMENT_TRACKING_SECRET`). Leur état en production n'a pas été lu. Sans elles, l'envoi de courriel et le suivi automatique ne marchent pas ; le reste fonctionne.

## Procédure, après accord

1. Partir de `main` au commit `4a255411` ou d'un commit qui n'ajoute aucune migration. Si `main` contient une migration de plus, rejouer la répétition.
2. Vérifier que l'enregistrement d'un second facteur (TOTP) est ouvert dans le projet Supabase. Prévenir les comptes sensibles.
3. Registre à 456, personne au travail.
4. Sauvegarde fraîche, empreinte, relecture complète (33 minutes la dernière fois).
5. `normaliser-fins-de-ligne.sql`, puis `deploy-supabase.sh`, par le port 6543.
6. Contrôler : registre à 490, nombres de pièces, contrôles d'intégrité, droits, tâche `qerp-achats-alertes`.
7. Se connecter avec un administrateur, enregistrer son second facteur, ouvrir le tableau de bord.

## Retour arrière

- Une migration qui échoue est annulée entière ; les précédentes restent. Relancer reprend où le script s'est arrêté.
- Administrateurs bloqués par la double authentification : l'exploitant met la politique de la société à `off` dans `qerp_identity.tenant_security`, avec un accord nommé.
- Restaurer la sauvegarde est le dernier recours : ce qui a été saisi depuis est perdu.

## Ce qui n'est pas prouvé

- La copie tourne sous PostgreSQL 18, la production sous 17. pg_cron n'existe pas sur la copie : les tâches planifiées n'ont pas été essayées.
- La sauvegarde date d'avant V524 à V622. Ce qui a été saisi depuis n'est pas dans la répétition.
- Les droits n'ont pas été comparés objet par objet à la référence sur site.
- Aucun écran n'a été ouvert sur cette copie.

## Résultat du 01/01/2027

- Sauvegarde `supabase-prod-avant-v623-v713-20270101-complete.dump` (dossier des sauvegardes, hors dépôt), doublée en trois parties : relues en entier sans erreur. Les essais de la veille avaient échoué sur des coupures de la liaison du poste.
- 21 fonctions normalisées, puis 34 migrations par `deploy-supabase.sh` par le port 6543, de 07:28 à 07:48 UTC. Registre : 490.
- 497 tables comparées sur leurs colonnes d'origine : 488 identiques. Les 9 autres sont celles de la répétition.
- Débit et crédit inchangés (293 577 668,56), aucune écriture déséquilibrée, aucun contrôle d'intégrité en échec, une ligne de contrôle nouvelle (en-cours de production, concordante).
- Quatre déclencheurs du journal de sécurité en place. Tâche `qerp-achats-alertes` : premier passage réussi à 07:55 UTC, aucune alerte créée.
- Lecture simulée sous un administrateur de la société de test : refusée sans second facteur ; fournisseurs, écritures et droits lus sans cette contrainte.
- Aucun écran n'a été ouvert sur la production. L'enregistrement d'un second facteur n'a pas été essayé, et le réglage TOTP du projet Supabase n'a pas été lu.
- `purchase-email` et `shipment-tracking` n'ont pas été déployées.
