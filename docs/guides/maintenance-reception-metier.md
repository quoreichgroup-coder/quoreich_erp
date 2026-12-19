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

- [ ] Module Maintenance actif (Administration → Modules).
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

## Hors périmètre de cette réception

- Conflits avec la Production (module confié à Codex, MRP hors MVP).
- Module Arrêts : les pannes sont déclarées à la main.

## Décision

| Décision | Réserves | Date / visa |
|---|---|---|
| Accepté / accepté avec réserves / refusé | À renseigner | À renseigner |
