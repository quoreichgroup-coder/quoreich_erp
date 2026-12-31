# Mise en production V623 à V702 (préparée le 31/12/2026, non appliquée)

Rien n'a été appliqué en production. L'application demande un accord séparé du propriétaire.
Source de la répétition : `main` au commit `cf7538e2`, CI verte. Registre attendu en production : 456 avant, 486 après (non relu ce jour).

| Module | Versions | Nombre |
|---|---|---|
| Achats et fournisseurs | V623 à V628, V650 à V656 | 13 |
| GL et modules auxiliaires | V630 à V636, V690 à V695 | 13 |
| Utilisateurs et accès | V680, V700, V701, V702 | 4 |

V702 est entrée dans `main` après la demande du propriétaire, qui nommait V623 à V701. Les PR #194, #204 et #207 n'en font pas partie.

## Répétition

Copie locale de la sauvegarde du 30/12/2026 à 12:00 (empreinte vérifiée), avec un rôle `postgres` non superutilisateur. V524 à V622 rejouées, puis les 30 migrations.
Le lanceur de la répétition reprend les règles de `deploy-supabase.sh` (ordre, empreinte, une transaction par migration, registre). Le script lui-même, trop lent ce jour-là sur le poste, n'a pas été joué.

**Deux défauts trouvés. Ils auraient arrêté la mise en production.**

1. **V634 échoue** : « ancre absente ou répétée » sur `asset_depreciation_amount`. En production, 21 fonctions portent des retours chariot Windows. Correctif : `scripts/schema/normaliser-fins-de-ligne.sql`, à jouer une fois avant. Corps, propriétaires et droits vérifiés identiques hors fins de ligne.
2. **`supabase-platform.sql` échoue dès son second passage** : « must be owner of relation sessions ». Les déploiements suivants se seraient terminés en erreur. Correctif dans ce fichier : créer les quatre déclencheurs seulement s'ils manquent. Deux passages réussis.

Avec les correctifs :

- 30 migrations sur 30, environ 1 min 10 s. La plus longue : V633, 13 s. Second passage : rien à appliquer.
- 497 tables comparées ligne à ligne sur leurs colonnes d'origine : 490 identiques. Les 7 autres : catalogue des droits, droits des rôles (2), sources de transfert, types de pièces, rôles comptables, types de frais d'import.
- Débit et crédit : 293 577 668,56 chacun. Aucune écriture comptabilisée déséquilibrée.
- Contrôles d'intégrité après passage : aucun échec. Deux avertissements chez ROXGOLD SANGO (4 écritures sans trace d'audit, 23 anomalies du plan de comptes).
- Aucune table publique sans RLS. Aucune nouvelle fonction de données ouverte sans connexion.
- Connexion simulée avec le rôle du serveur d'identité : acceptée et inscrite au journal.

## Ce qui change dans les données

- 2 types de frais de douane passent de la répartition par valeur à la répartition par droit de douane.
- 7 droits, 2 types de pièces, 1 rôle comptable et 1 source de transfert en plus.
- V633 et V636 peuvent compléter d'anciennes pièces : aucune concernée dans la copie.

## Ce qui change à l'usage

- **Double authentification** : active par défaut pour les administrateurs et les titulaires d'un droit sensible, sans réglage préalable. Sans second facteur, la base leur refuse toute donnée. Essai sur la copie : tous les comptes sensibles refusés, tous ouverts avec le second facteur ; le compte « Lecteur » n'est pas touché. Aucun des 12 comptes n'a de second facteur enregistré.
- **Inactivité** : session refusée après 30 minutes, réglable de 5 à 480 minutes ou jamais.
- **Alertes d'achat** : une tâche toutes les dix minutes. Sur la copie, le premier passage traite 6 alertes.
- **GRNI** : reste éteint dans les 6 sociétés.

## Écrans

Aucun écran n'est hébergé au nuage. Il faut un écran construit depuis `main` à jour : un écran plus ancien n'offre pas l'enregistrement du second facteur et laisserait les administrateurs dehors.

## Fonctions à déployer à part

`purchase-email` (V652, envoi des commandes ; réglages `QERP_SMTP_*`) et `shipment-tracking` (V656, suivi ; secret `SHIPMENT_TRACKING_SECRET`). Leur état en production n'a pas été lu. Sans elles, l'envoi de courriel et le suivi automatique ne marchent pas ; le reste fonctionne.

## Procédure, après accord

1. Fusionner la branche des deux correctifs, CI verte. Si `main` contient une migration de plus, rejouer la répétition.
2. Vérifier que l'enregistrement d'un second facteur (TOTP) est ouvert dans le projet Supabase. Prévenir les comptes sensibles.
3. Registre à 456, personne au travail.
4. Sauvegarde fraîche, empreinte, relecture complète (33 minutes la dernière fois).
5. `normaliser-fins-de-ligne.sql`, puis `deploy-supabase.sh`, par le port 6543.
6. Contrôler : registre à 486, nombres de pièces, contrôles d'intégrité, droits, tâche `qerp-achats-alertes`.
7. Se connecter avec un administrateur, enregistrer son second facteur, ouvrir le tableau de bord.

## Retour arrière

- Une migration qui échoue est annulée entière ; les précédentes restent. Relancer reprend où le script s'est arrêté.
- Administrateurs bloqués par la double authentification : l'exploitant met la politique de la société à `off` dans `qerp_identity.tenant_security`, avec un accord nommé.
- Restaurer la sauvegarde est le dernier recours : ce qui a été saisi depuis est perdu.

## Ce qui n'est pas prouvé

- La copie tourne sous PostgreSQL 18, la production sous 17. pg_cron n'existe pas sur la copie : les tâches planifiées n'ont pas été essayées.
- La sauvegarde date d'avant V524 à V622. Ce qui a été saisi depuis n'est pas dans la répétition.
- Les contrôles d'intégrité ont été lus après passage seulement. Les droits n'ont pas été comparés objet par objet à la référence sur site.
- Aucun écran n'a été ouvert sur cette copie.
