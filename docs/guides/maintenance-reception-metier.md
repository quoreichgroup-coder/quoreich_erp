# Réception métier Maintenance — MVP

Fiche de validation à dérouler par le propriétaire, dans la société de son choix. Ce n'est pas une attestation : aucun résultat n'est prérempli. Les preuves automatisées sont dans [../recette-maintenance-mvp.md](../recette-maintenance-mvp.md) ; le mode opératoire est dans [guide-utilisateur-maintenance.md](guide-utilisateur-maintenance.md).

## Responsabilités à renseigner

| Responsabilité | Personne | Date / visa |
|---|---|---|
| Responsable maintenance (préparation, libération) | À renseigner | À renseigner |
| Technicien (exécution) | À renseigner | À renseigner |
| Deuxième personne (libération, approbation du planning figé) | À renseigner | À renseigner |
| Comptable (comptes, écritures, clôture financière) | À renseigner | À renseigner |

## Avant de commencer

- [ ] Module Maintenance actif (Administration → Gestion des modules).
- [ ] Rôles sur mesure créés à partir des droits `maintenance.*` et attribués à des personnes distinctes.
- [ ] Référentiels de la société saisis : symptômes, causes, dommages, parties d'objet, motifs de refus et de report.
- [ ] Postes de travail avec taux horaire, calendrier d'ouverture, au moins une gamme libérée.
- [ ] Comptes choisis : charge et contrepartie de la main-d'œuvre ; compte des pièces consommées (ou vide = variation de stock).
- [ ] Au moins deux équipements enregistrés dans Stocks → Matériel, et des pièces en stock.

## Contrôles

| # | Contrôle | Résultat attendu | Résultat / écart / visa |
|---|---|---|---|
| 1 | Emplacements : créer l'arborescence, ou l'importer depuis le modèle Excel | Arborescence visible ; lignes refusées listées avec leur motif | À renseigner |
| 2 | Équipement : Décrire, puis Fiche → Mise en service → Installation | Historique daté ; une deuxième installation qui chevauche est refusée | À renseigner |
| 3 | Étiquette QR imprimée puis « Identifier » avec le code | L'équipement s'ouvre | À renseigner |
| 4 | Notification déclarée depuis un téléphone | Notification « Nouvelle », auteur et équipement enregistrés | À renseigner |
| 5 | Qualifier, puis créer l'ordre | Ordre en brouillon avec titre, priorité, équipement ; notification « Ordre créé » | À renseigner |
| 6 | Appliquer une gamme ; « Demander l'achat » pour une pièce manquante | Opérations, contrôles et pièces copiés ; une seule demande d'achat brouillon | À renseigner |
| 7 | L'auteur tente de libérer, puis une autre personne libère | Refus pour l'auteur ; ordre « Libéré » | À renseigner |
| 8 | Sortir des pièces, en retourner une partie | Stock diminué puis rétabli ; écriture : stock crédité, compte des pièces débité, section analytique de l'ordre | À renseigner |
| 9 | Saisir du temps, en contre-passer une partie, saisir les contrôles | Temps net correct ; clôture technique refusée tant que les contrôles manquent (si le paramètre l'exige) | À renseigner |
| 10 | Confirmation finale puis clôture technique | Ordre « Clôturé techniquement » ; ni garde ni comptabilité modifiées | À renseigner |
| 11 | Clôture financière | Coûts figés ; main-d'œuvre comptabilisée sur les deux comptes choisis | À renseigner |
| 12 | Plan préventif calendaire : simulation puis lancement | Appels sur l'horizon ; ordres préventifs créés une seule fois | À renseigner |
| 13 | Plan au compteur : saisir un relevé qui dépasse l'échéance | Un seul ordre créé, même si le relevé est saisi deux fois | À renseigner |
| 14 | Planification : déplacer un ordre dans le Gantt, reporter avec motif, créer un arrêt | Conflits signalés avec leur cause ; report tracé | À renseigner |
| 15 | Planning figé : l'auteur tente d'approuver, puis un tiers approuve | Refus pour l'auteur ; réalisé comparé au planning | À renseigner |
| 16 | Rapports : indicateurs et coûts par ordre ; export | Valeurs « non disponible » quand il manque des données, jamais zéro ; export complet | À renseigner |
| 17 | Remplacer dans le plan le compte des pièces (Grand livre → plan comptable) | Paramètres de maintenance pointant le nouveau compte ; sortie suivante acceptée | À renseigner |
| 18 | Changer de société dans un autre onglet, puis enregistrer | Refus « La société active a changé » ; aucune donnée mélangée | À renseigner |
| 19 | Langue anglaise (Paramètres → Langues) sur les six écrans | Écrans en anglais ; refus de la base en français | À renseigner |
| 20 | Téléphone (390 px) : notification, exécution, pièce jointe | Aucun défilement horizontal ; dialogues dans l'écran | À renseigner |

## Scénario de 15 minutes

À jouer dans une société de recette, avec des données fictives (jamais dans une société réelle). Deux comptes sont nécessaires : un préparateur et une deuxième personne pour la libération. Le chronomètre est un objectif de facilité, pas un critère de réussite. Noter chaque blocage, terme mal compris, clic inutile ou champ manquant.

| Temps | Action | Attendu | Observation |
|---:|---|---|---|
| 2 min | Maintenance → Données de base → Équipements ; chercher « broyeur » ; ouvrir la fiche | Emplacement, équipement parent, avis et ordres visibles | À renseigner |
| 2 min | Emplacements → ouvrir la branche du site | Hiérarchie site / usine / broyage lisible, équipements rattachés | À renseigner |
| 2 min | Transactions → Avis : qualifier un avis, puis créer l'ordre | L'ordre s'ouvre depuis l'avis ; l'avis passe à « Ordre créé » | À renseigner |
| 3 min | Ordre : créer au moins deux opérations avec poste et heures ; l'auteur tente de libérer, puis la deuxième personne libère | Refus pour l'auteur avec la raison ; libération par la deuxième personne | À renseigner |
| 3 min | Confirmer la première opération (finale), puis tenter la clôture technique | Refus : la deuxième opération n'est pas confirmée ; prévu, réel et reste corrects | À renseigner |
| 2 min | Confirmer la deuxième opération, puis clôture technique | Ordre « Clôturé techniquement » ; la clôture financière reste distincte | À renseigner |
| 1 min | Réduire la fenêtre à la largeur d'un téléphone | Action principale visible en bas, rien de coupé, pas de défilement horizontal | À renseigner |

Durée réelle : À renseigner. Blocages : À renseigner.

## Hors périmètre de cette réception

- Conflits avec la Production (module confié à Codex, MRP hors MVP).
- Module Arrêts : les pannes sont déclarées à la main.

## Décision

| Décision | Réserves | Date / visa |
|---|---|---|
| Accepté / accepté avec réserves / refusé | À renseigner | À renseigner |
