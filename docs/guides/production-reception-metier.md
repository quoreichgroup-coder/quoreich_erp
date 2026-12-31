# Réception métier Production : MVP

Fiche à dérouler par le propriétaire. Aucun résultat n'est prérempli : ce n'est pas une attestation. Mode d'emploi : [guide des ordres de fabrication](guide-utilisateur-ordres-de-fabrication.md).

**Où la jouer.** Dans une société d'essai, jamais dans une société réelle : un ordre clôturé ne s'efface pas. Gardez les données après la recette.

Une société d'essai locale, « Savonnerie du Houet », est prête sur le poste du propriétaire. Les parties 2 et 3 y sont faites et les fiches techniques sont approuvées : commencez à l'étape 4. Pour éprouver les étapes 1 à 3, créez une autre nomenclature.

**Comment noter.** Écrivez OK, ou décrivez l'écart. Un montant différent de la fiche est un écart, même petit.

## 1. Personnes

Trois comptes différents sont nécessaires. L'administrateur prépare les parties 2 et 3.

| Rôle dans QERP | Personne | Date et visa |
|---|---|---|
| Administrateur | À renseigner | À renseigner |
| Planificateur de production | À renseigner | À renseigner |
| Opérateur de production | À renseigner | À renseigner |
| Responsable de production | À renseigner | À renseigner |
| Comptable (partie 9) | À renseigner | À renseigner |

## 2. Avant de commencer

- [ ] Modules Gestion des stocks, Maintenance, Production et Grand livre actifs.
- [ ] Les trois rôles attribués dans **Paramètres → Rôles et autorisations**.
- [ ] Exercice et mois en cours ouverts.
- [ ] **Stocks → Paramètres** : inventaire permanent, si vous voulez contrôler les écritures.
- [ ] **Production → Paramètres** au réglage d'origine : consommation automatique et entrée automatique arrêtées, dates futures refusées, approbation par une autre personne activée.

## 3. Le cas : une savonnerie

Saisissez ces données. Tous les montants de la fiche en dépendent.

**Articles** (Stocks → Données de base). Choisissez le suivi par lot dès la création : il ne change plus ensuite dès qu'il y a du stock.

| Article | Unité | Mode d'approvisionnement | Suivi | Stock à entrer | Coût unitaire |
|---|---|---|---|---:|---:|
| Savon karité 250 g | pièce | Fabriqué | Par lot | 0 | aucun |
| Beurre de karité | kg | Acheté | Par lot | 60, puis 40 | 2 000 |
| Soude | kg | Acheté | Aucun | 20 | 1 000 |
| Emballage savon | pièce | Acheté | Aucun | 1 000 | 25 |

Entrez le stock dans un dépôt « Atelier » par **Stocks → Transactions → Ajustement de stock**. Faites deux ajustements pour le karité : ils créent deux lots.

**Atelier.** Un site « Savonnerie », et un poste « Atelier savon » à 3 000 XOF par heure (Maintenance → Données de base → Postes de travail), rattaché dans **Production → Données de base → Postes de production**.

**Nomenclature**, pour 100 savons : 15 kg de karité, 2 kg de soude, 100 emballages.

**Gamme**, pour 100 savons :

| Opération | Préparation fixe | Exécution |
|---|---:|---:|
| Mélange | 20 min | 30 min |
| Conditionnement | 10 min | 20 min |

## 4. Fiches techniques et approbation

| N° | Qui | Action | Résultat attendu | Constat |
|---|---|---|---|---|
| 1 | Planificateur | Créer puis soumettre la nomenclature | État « Soumise ». Le planificateur ne peut pas l'approuver | À renseigner |
| 2 | Responsable | L'approuver dans **Transactions → Approbations** | État « Approuvée » | À renseigner |
| 3 | Planificateur, puis responsable | Même chemin pour la gamme, puis pour la version productive | Les deux « Approuvées » | À renseigner |

## 5. Ordre A : 200 savons en deux gestes

| N° | Qui | Action | Résultat attendu | Constat |
|---|---|---|---|---|
| 4 | Planificateur | **Nouvel ordre**, 200 savons, dépôt Atelier en sortie et en entrée | Numéro `OF-…`, statut « Créé ». Besoins : 30 kg, 4 kg, 200 emballages | À renseigner |
| 5 | Planificateur | **Modifier** : mettre 1 000 savons, puis revenir à 200 | À 1 000, il manque 50 kg de karité. À 200, plus rien ne manque | À renseigner |
| 6 | Planificateur | **Lancer** | Coût prévu 75 500, coût unitaire 377,50 | À renseigner |
| 7 | Opérateur, au téléphone | **Déclarer la production** : 200 bonnes, Mélange 100 min au lieu de 80, Conditionnement 50 min | Tout s'enregistre ensemble : composants sortis, 200 savons entrés | À renseigner |
| 8 | Opérateur | Chercher à clôturer l'ordre | Impossible : l'action n'est pas proposée | À renseigner |
| 9 | Responsable | **Fin technique**, puis **Clôturer** | Composants 69 000, activité 7 500, coût réel 76 500, écart 1 000 | À renseigner |
| 10 | Administrateur | Ouvrir l'article Savon dans Stocks | 200 en stock, coût moyen 382,50 | À renseigner |

## 6. Ordre B : 100 savons, pas à pas, avec rebut

| N° | Qui | Action | Résultat attendu | Constat |
|---|---|---|---|---|
| 11 | Planificateur | Créer et lancer un ordre de 100 | Coût prévu 38 500, unitaire 385 | À renseigner |
| 12 | Opérateur | **Sortir des composants** : demander 1 000 kg de karité | Refus clair, rien n'est sorti | À renseigner |
| 13 | Opérateur | Sortir 15 kg de karité du **second** lot, 2 kg de soude, 100 emballages | Composants sortis 34 500 | À renseigner |
| 14 | Opérateur | **Retourner** 1 kg de karité | Composants retournés 2 000 | À renseigner |
| 15 | Opérateur | **Confirmer une opération** : Mélange, 100 bonnes, 50 min | Activité 2 500 | À renseigner |
| 16 | Opérateur | Contre-passer cette confirmation avec un motif, puis la ressaisir | Activité 0, puis de nouveau 2 500 | À renseigner |
| 17 | Opérateur | Confirmer Conditionnement : 95 bonnes, 5 au rebut, 30 min | Activité 4 000 | À renseigner |
| 18 | Responsable | **Comptabilisation**, mois en cours | En-cours de l'ordre 36 500. Aperçu seulement tant que le mois n'est pas fini | À renseigner |
| 19 | Opérateur | **Entrer en stock** 95 savons, lot `SAVON-B` | Entré 36 575 | À renseigner |
| 20 | Responsable | **Fin technique**, l'annuler avec un motif, la refaire, puis **Clôturer** | Coût réel 36 500, écart −75 | À renseigner |

## 7. Ordre C : consommation et entrée automatiques

L'administrateur active d'abord **Consommation automatique des composants** et **Entrée automatique du produit fini** dans **Production → Paramètres**. Il rétablit les réglages après l'étape 23.

| N° | Qui | Action | Résultat attendu | Constat |
|---|---|---|---|---|
| 21 | Planificateur | Créer et lancer un ordre de 50 | Coût prévu 20 000, unitaire 400 | À renseigner |
| 22 | Opérateur | Confirmer Mélange (50 bonnes, 35 min), puis Conditionnement (45 bonnes, 5 au rebut, 20 min) | Sortis seuls : 7,5 kg, 1 kg, 50 emballages. Entrés : 45 savons | À renseigner |
| 23 | Responsable | **Fin technique**, puis **Clôturer** | Coût réel 20 000, entré 18 000, écart 2 000 | À renseigner |

Le rebut consomme de la matière : c'est votre décision du 28/12/2026.

**Stock final attendu** : 48,5 kg de karité, 13 kg de soude, 650 emballages, 340 savons.

## 8. Contrôles et présentation

| N° | Contrôle | Résultat attendu | Constat |
|---|---|---|---|
| 24 | **Rapports → Traçabilité des lots** : chercher `SAVON-B` | Le second lot de karité, 14 kg, et l'ordre B | À renseigner |
| 25 | Même écran, premier lot de karité, **Utilisations du lot** | Le lot de savon de l'ordre A | À renseigner |
| 26 | Tableau de bord Production | Chaque chiffre ouvre la liste correspondante. Les chiffres d'approbation n'apparaissent que pour le responsable | À renseigner |
| 27 | Ordre de 10 créé puis annulé avec un motif | Statut « Annulé », motif dans l'historique | À renseigner |
| 28 | Règle de réapprovisionnement sur le savon, avec un ordre de 20 lancé | « dont 20 en fabrication » | À renseigner |
| 29 | **Aperçu et impression** d'un ordre, et une photo dans l'onglet **Pièces jointes** | Fiche d'atelier lisible, photo ouverte depuis l'ordre | À renseigner |
| 30 | Un autre produit fini dont un composant est neuf, sans prix. Il lui faut une nomenclature, une gamme et une version approuvées. Créer un ordre | L'ordre signale « Coût moyen absent » avant le lancement | À renseigner |
| 31 | Langue anglaise | Écrans en anglais. Les messages de refus restent en français | À renseigner |
| 32 | Téléphone | Aucun défilement horizontal, bouton principal en bas | À renseigner |

## 9. Partie de l'expert-comptable

Ces écritures sont celles que QERP passe sans réglage particulier. L'expert-comptable les accepte ou les corrige avant l'usage réel.

| Fait de l'ordre B | Débit | Crédit | Montant |
|---|---|---|---:|
| Sortie des composants | 6031 | 311 | 34 500 |
| Retour de 1 kg de karité | 311 | 6031 | 2 000 |
| En-cours au dernier jour du mois, si l'ordre est encore ouvert | 341 | 734 | 36 500 |
| Contre-passation le lendemain | 734 | 341 | 36 500 |
| Entrée de 95 savons | 311 | 6031 | 36 575 |
| Écart de clôture | 6031 | 311 | 75 |

| N° | Question | Réponse et visa |
|---|---|---|
| 33 | Les comptes 341 et 734 conviennent-ils pour l'en-cours ? | À renseigner |
| 34 | Quels comptes de stock et de variation pour les matières, les emballages et les produits finis ? Ils se règlent par jeu de comptes de l'article | À renseigner |
| 35 | La main-d'œuvre entre dans le coût du produit sans écriture propre : les salaires viennent de la Paie. Cela convient-il ? | À renseigner |
| 36 | L'écart de clôture va au stock pour les pièces présentes, le reste demeure en charges. Cela convient-il ? | À renseigner |

En fin de mois, une fois le mois terminé : **Comptabiliser l'en-cours**, clôturer les Stocks, puis le grand livre.

| N° | Contrôle | Résultat attendu | Constat |
|---|---|---|---|
| 37 | Clôture mensuelle complète avec les ordres A, B et C | Stocks puis grand livre se clôturent, sans écart de valeur | À renseigner |

## 10. Hors de cette réception

- Changer un composant sur un ordre lancé, contrôle qualité à l'entrée du produit fini, rapport de coûts sur plusieurs ordres.
- Sous-traitance, sous-produits, démontage.
- MRP, ordonnancement, MES, campagnes minières, numéros de série.

## 11. Décision

| Décision | Réserves | Date et visa |
|---|---|---|
| Accepté / accepté avec réserves / refusé | À renseigner | À renseigner |
