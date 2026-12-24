# 62. Grand livre + Projets (24/12/2026)

Neuvième couple de la règle « GL + un module auxiliaire », après Trésorerie (53), Clients (54), Fournisseurs (55),
Stocks (57), Ventes (58), Immobilisations (59), Paie (60) et Notes de frais (61). Choix du propriétaire le
24/12/2026 : « GL + Projets ».

Périmètre : le lien entre un projet et le grand livre. Un projet ne passe aucune écriture : il est une section
analytique (V111). Le lien est donc la section elle-même, ce que le projet lit dans les écritures (réalisé), ce
qu'il lit dans les pièces d'achat (engagé), et ce que son cycle de vie autorise ou refuse à la comptabilité. La
conception d'origine a son audit (`23-projets.md`) ; elle n'est pas refaite ici.

Références : SAP PS (élément d'OTP : coûts réels issus des imputations, engagement réduit par la réception puis
par la facture, statuts REL / TECO / CLSD : TECO refuse les nouveaux engagements mais laisse passer les coûts des
pièces déjà engagées, CLSD refuse tout et exige des engagements soldés ; les dates planifiées n'empêchent pas une
imputation), Sage X3 (affaires : section dédiée créée et pilotée par l'affaire, engagé net du facturé), Sage 300
Project and Job Costing (engagements par commande, soldés par la facture), SYSCOHADA (comptabilité analytique de
gestion, facultative ; contrats pluri-exercices : produits à l'avancement ; intangibilité des écritures).

Méthode : fonctions lues dans une base construite par les migrations de `main` (`ea158c22`, V471), puis essais
dans des transactions annulées sur une société d'essai sur site où les parcours 80, 95, 99 et 100 avaient créé un
projet actif (P76806), son budget de 500 000 et une note de frais imputée (47 797,85).
« Vérifié » = constaté par un essai. « Lu » = constaté dans le code seulement.

## 1. Constats

### Ce qui est conforme et à garder

- Le réalisé vient du grand livre, sans table de coûts parallèle : aucune concordance à tenir, par construction.
  Vérifié : réalisé 47 797,85 = la ligne de charge de la note de frais dans `project_ledger`.
- Le réalisé ignore l'écriture de détermination du résultat (`year_end_result`) : un projet à cheval sur deux
  exercices garde ses charges. Lu (V121). Cette écriture ne porte aucune section : le grand livre du projet
  n'en est pas faussé. Vérifié dans `close_fiscal_year`.
- Une contre-passation recopie les sections : le réalisé s'annule de lui-même. Lu (V19).
- Un projet clôturé désactive sa section ; un projet imputé ne s'annule pas et ne se supprime pas. Vérifié.
- Code et section d'un projet figés depuis la fiche projet ; statut par fonction seulement, avec motif. Lu.
- Lecture et écriture par droits du catalogue, tables sous garde du module Projets. Vérifié (politiques).

### Écarts

| N° | Constat | Preuve |
|---|---|---|
| 1 | **L'engagé a un trou.** Une commande entièrement reçue et pas encore facturée n'est ni engagée ni réalisée (sans comptabilisation à la réception, réglage par défaut). Le coût disparaît des chiffres du projet jusqu'à la facture. | Vérifié : commande de 10 000 imputée au projet, engagé 10 000 en « approuvée », 0 en « reçue », réalisé inchangé. |
| 2 | **L'engagé compte double.** Une commande reçue en partie reste engagée pour son montant entier, même pour la part déjà facturée et donc déjà dans le réalisé. | Vérifié : engagé 10 000 en « reçue en partie ». Lu pour la part facturée : aucune déduction des factures. |
| 3 | **Deux règles d'engagé dans le même produit.** Le module Budget compte les commandes approuvées à reçues, nettes des factures approuvées (`budget_committed`). Les Projets appliquent une autre règle. L'écran dit « non encore facturées », le code « non encore réceptionnées ». | Lu (les deux fonctions). |
| 4 | **La section d'un projet se modifie sans passer par le projet.** Un comptable peut la désactiver, la borner, la renommer ou changer son code dans Paramètres → Analytique, sans le droit `projects.close`. Le projet reste « actif » mais n'accepte plus rien, ou porte un autre code que sa section. | Vérifié : section désactivée, bornée au 01/01/2020, renommée, puis code changé en « AUTRE » ; le projet reste actif sous P76806. |
| 5 | **Un projet supprimé laisse sa section.** La section reste active et sans projet. Recréer un projet du même code échoue sur une erreur technique de doublon. | Vérifié : section ZZAUD1 orpheline, puis `duplicate key … analytic_values_axis_id_code_key`. |
| 6 | **Les dates prévues bloquent la comptabilité.** Début et fin du projet deviennent la validité de la section : une facture ou une note datée après la fin prévue est refusée. Il faut modifier la date de fin du projet pour comptabiliser. | Vérifié : écriture du 20/12 refusée (QG002) pour une fin au 30/06. |
| 7 | **Les statuts ne disent pas la même chose selon la pièce.** Une ligne de note de frais exige un projet « actif ». Une écriture, une commande ou une facture s'imputent à un projet « suspendu » ou « prévu ». | Vérifié : écriture manuelle acceptée sur le projet suspendu. Lu pour « prévu » (section active dès la création). |
| 8 | **La clôture ne regarde rien.** Un projet se clôture avec des commandes en cours, des factures non comptabilisées ou des notes de frais approuvées. Ces pièces deviennent impossibles à comptabiliser (section inactive), avec un message qui demande de « réactiver la section ». L'engagé reste affiché sur un projet clôturé. | Vérifié : clôture acceptée avec une commande approuvée imputée. Lu pour le refus qui suit. |
| 9 | **L'axe des projets se change avec des projets existants.** Les nouveaux projets partent sur un autre axe ; les chiffres se lisent alors sur deux axes. | Vérifié : `project_settings.project_axis_id` modifié sans refus. |
| 10 | **Les coûts portés à l'actif sont invisibles.** Le réalisé ne lit que les comptes de charges et de produits. Une immobilisation en cours ou un stock imputés au projet n'apparaissent dans aucun total, et leurs lignes s'affichent sans montant. | Lu (`project_financials`, écran Transactions). |
| 11 | **Deux budgets pour une même section.** Le budget du projet (`project_budget_lines`, enveloppe sur la durée, sans contrôle) coexiste avec le budget par section du module Budget (annuel, avec contrôle bloquant). Rien ne les rapproche. | Lu (V77, V111). |

### Écrans

- Les écritures du projet n'ont pas de lien vers la pièce comptable, ni de filtre de période.
- La table des origines est incomplète : paie, amortissements, stock, avoirs, réévaluation s'affichent sous leur
  code technique.
- Les six pages Projets ne sont pas traduites (fr / en) et formatent les nombres en dur.
- Colonnes mortes sur `projects` : `client`, `budget`, `total_costs`, `department` (remplacées par V111) ;
  `currency` vaut « XOF » par défaut sans être lue.
- `project_costs` (ancienne saisie libre, 0 ligne) figure encore au registre des pièces du grand livre.

### Hors périmètre de ce couple

Facturation à l'avancement et en-cours des contrats pluri-exercices, temps passés et main-d'œuvre, sorties de
stock imputées à un projet, sections sur les devis et commandes clients. Ce sont des fonctions nouvelles, pas des
écarts du lien avec le grand livre.

## 2. Décisions demandées au propriétaire

| N° | Décision | Proposition |
|---|---|---|
| D1 | Règle de l'engagé | Une seule règle, celle du module Budget : commandes approuvées à reçues, nettes des factures approuvées. Réutilisée, pas recopiée. Corrige 1, 2 et 3. |
| D2 | Section d'un projet | Seul le projet la modifie. Depuis Paramètres → Analytique, elle est en lecture seule, avec un renvoi vers le projet. Supprimer un projet prévu supprime sa section. Corrige 4 et 5. |
| D3 | Dates prévues | Indicatives par défaut : seule la clôture ferme la section. Un réglage société permet de les rendre bloquantes. Corrige 6. |
| D4 | Statuts | Un réglage société dit quels statuts acceptent de nouvelles pièces (défaut : « actif » seul). Les pièces déjà approuvées se comptabilisent toujours. Corrige 7. |
| D5 | Clôture d'un projet | Liste des pièces en cours avant clôture, avec un niveau paramétrable : aucun, avertir (défaut), bloquer. Un projet clôturé n'affiche plus d'engagé. Corrige 8. |
| D6 | Axe des projets | Figé dès qu'un projet existe. Corrige 9. |
| D7 | Coûts portés à l'actif | Un troisième total « Porté à l'actif » (comptes de bilan imputés au projet), distinct du réalisé. Corrige 10. |
| D8 | Budget du projet | Garder l'enveloppe du projet, indicative. Le contrôle bloquant reste celui du module Budget par section. L'écran du projet affiche les deux quand ils existent. Répond à 11 sans nouveau contrôle. |
| D9 | Écrans | Lien vers l'écriture, filtre de période, origines complètes, pages traduites, colonnes mortes retirées de l'API. |

## 3. Plan proposé (aucun code avant accord)

1. Migration A (D1, D7) : `project_financials` lit l'engagé par la fonction du module Budget et ajoute le total
   porté à l'actif. Ligne de coordination dans `COORDINATION-ACHATS-GL.md` avant tout travail, car la règle
   d'engagé appartient aux Achats et au Budget.
2. Migration B (D2, D3, D4, D5, D6) : garde de la section, réglages `project_settings`, contrôle de clôture,
   axe figé.
3. API Java : routes de lecture du contrôle de clôture et des réglages ; contrat OpenAPI.
4. Écrans (D8, D9) et traduction des six pages.
5. Tests : classe d'intégration dédiée, `ProjetsIT` étendu, parcours 100 étendu, rejoué sur site après 80, 95, 99.
6. Tutoriel du propriétaire dans ce document.

## 4. Garde-fous

- Aucune écriture nouvelle : le projet reste une section. Rien ne change dans les écritures existantes.
- La règle d'engagé du module Budget n'est pas modifiée, seulement réutilisée.
- Les fonctions gardées par module gardent leur enveloppe (`company_module_guard`).
- Jumeaux Supabase identiques ; `install_tenant_isolation_triggers()` si une clé étrangère s'ajoute.
- Aucun déploiement sans accord nommé.

## 5. Réalisation (24 décembre 2026)

Décisions D1 à D9 acceptées par le propriétaire le 24/12/2026. Branche `feature/gl/projets`.

### V472 : engagé net et porté à l'actif (D1, D7, lecture de D5 et D9)

- `project_committed(projet)` applique la règle du module Budget en appelant `budget_committed` sur toute la
  durée et tous les comptes : commandes approuvées à reçues, nettes des factures approuvées. Aucune fonction
  Achats ni Budget n'est modifiée. Les demandes approuvées non commandées s'ajoutent si le réglage existant le
  demande. Un projet clôturé ou annulé rend 0.
- `project_financials` rend une colonne de plus, `capitalized` : débit − crédit des comptes d'actif imputés au
  projet. Ce total reste hors du réalisé, du consommé et du disponible.
- `project_ledger(projet, du, au)` accepte une période et ignore l'écriture de résultat de l'exercice.

### V473 : section, dates, statuts, clôture, axe (D2 à D6, D8)

- **Section (D2).** `trg_guard_project_section` refuse aux utilisateurs toute modification ou suppression de la
  section d'un projet (QG028, avec le code du projet). Le projet reste le seul à la modifier. Supprimer un projet
  prévu supprime sa section ; cité par une pièce, la suppression est refusée avec un message clair.
- **Dates (D3).** Réglage `enforce_planned_dates`, faux par défaut : la section n'a plus de bornes. Vrai : elle
  reprend début et fin du projet. Changer le réglage met à jour toutes les sections de la société. Reprise : les
  sections existantes perdent leurs bornes.
- **Statuts (D4).** Réglage `open_statuses`, « actif » par défaut et toujours présent ; « prévu » et « suspendu »
  au choix. Le contrôle porte sur la saisie d'une section par un utilisateur (demandes, commandes, factures
  fournisseurs et clients, écritures manuelles, lignes de notes de frais), section du projet ou sous-section. Le
  code des modules n'est pas concerné : une pièce déjà approuvée se comptabilise.
- **Clôture (D5).** `project_open_documents(projet)` liste demandes, commandes (brouillon, en approbation, ou
  avec un reste non facturé), factures fournisseurs non approuvées, factures clients en brouillon, notes de frais
  non comptabilisées, écritures en brouillon ou en attente. Réglage `close_control` : `off`, `warn` (défaut),
  `block` (clôture et annulation refusées tant qu'il reste une pièce).
- **Axe (D6).** `trg_guard_project_settings` refuse de changer l'axe dès qu'un projet existe, y compris en
  supprimant puis recréant la ligne de réglages.
- **Budgets (D8).** `project_section_budgets(projet)` lit les budgets approuvés du module Budget portant la
  section. Aucun nouveau contrôle.
- Sans le module Projets, les trois fonctions de garde ne refusent rien : une société qui ne l'a pas activé garde
  son analytique inchangée.

### Écrans (D8, D9)

Transactions : carte « Porté à l'actif », filtre de période, numéro de pièce cliquable vers l'écriture, colonne
« Autre compte », origines lues au catalogue commun, encart des budgets par section, dialogue de clôture avec les
pièces en cours et le motif. Paramètres : dates bloquantes, statuts ouverts, contrôle de clôture, axe figé.
Rapports : colonne « Porté à l'actif ». Les six pages, le hook et la logique sont traduits (espace de noms
`projects`, 205 clés par langue).

Changements visibles en français : « Écriture manuelle » devient « Saisie manuelle » et « Réception » devient
« Réception (FNP) » (libellés du catalogue commun) ; les dates des tableaux passent au format JJ/MM/AAAA.

### Tests

- `GrandLivreProjetsIT` : 6 tests (engagé et porté à l'actif, section protégée et axe figé, dates, statuts,
  clôture, cas limites : réception comptabilisée, réglages non supprimables, section fermée après clôture). `ProjetsIT`, `SchemaMigrationIT`, `CompanySetupIT`, `IsolationSocietesIT`, `OpenApiContractIT`,
  `ExpensesProjectsGrcApiIT`, `NotesDeFraisIT` verts.
- Web : 326 fichiers, 1 843 tests ; lint 0 erreur ; typage ; catalogues cohérents.
- Parcours sur site sur une société neuve à V473 : 80, 95, 99 (8 réussis), puis 100 étendu, joué deux fois
  (3 réussis chaque fois). Le parcours 100 vérifie le lien vers l'écriture, la période, l'axe figé et la clôture
  par le dialogue.

### Limites connues

- Le test d'intégration crée sa facture approuvée par le propriétaire de la base : l'engagé baisse bien de
  30 000, mais aucune écriture n'est passée. Le passage au réalisé d'une facture réelle n'est donc pas prouvé
  par ce test ; il l'est par les tests des Achats.
- **Reliquat jamais libéré (décision à prendre).** Une commande reçue et facturée pour moins que son total garde
  son reliquat engagé sans limite de temps, comme dans le module Budget. Au niveau « Bloquer », ce reliquat
  empêche la clôture du projet, alors qu'une commande reçue ne s'annule pas. Il manque un geste « solder la
  commande » côté Achats (lot 2). En attendant, le niveau « Avertir » reste le défaut.
- **Niveau « Avertir ».** Clôturer désactive la section. Une pièce encore en cours ne pourra donc plus être
  comptabilisée sur le projet (refus « n'est pas utilisable », vérifié par le test). Le dialogue liste ces
  pièces : il faut les solder avant, ou rouvrir le projet.
- **Réception comptabilisée.** Quand la société comptabilise à la réception, la valeur reçue non facturée quitte
  l'engagé (elle est déjà au réalisé). Vérifié par le test avec une ligne du registre des réceptions, pas par une
  réception réelle.
- D9 est partiel : la colonne `department` reste dans l'API (la fiche projet la saisit) ; `client`, `budget` et
  `total_costs`, écrites par aucun écran, restent en base.
- `project_committed` relit les commandes du projet à chaque chargement de la liste. Le temps n'est pas mesuré
  sur une société à gros volume.
- L'engagé d'un projet passe par le compte d'achats du fournisseur, comme dans le module Budget : une société
  sans rôle « Achats » paramétré lit un engagé de 0.
- Non vérifié : le chemin nuage (V472 et V473 n'y sont pas déployées), le rendu des écrans en anglais, la
  largeur de la page Transactions à 320 px, la suite Java complète (laissée à la CI).
- Tant que V473 n'est pas au nuage, la page Transactions des projets y appellerait une fonction absente. Le
  front ne doit pas y être livré avant la migration.

## 6. Tutoriel du propriétaire

1. **Régler.** Projets → Paramètres → Général. L'axe est grisé dès qu'un projet existe. Choisir : dates prévues
   bloquantes ou non, statuts qui acceptent de nouvelles pièces, niveau du contrôle de clôture. Enregistrer.
2. **Lire l'engagé.** Projets → Transactions, choisir un projet. « Engagé » = commandes approuvées non encore
   facturées, même reçues. « Réalisé » = charges comptabilisées. Leur somme ne dépasse jamais les commandes.
3. **Lire les coûts à l'actif.** La carte « Porté à l'actif » apparaît quand une immobilisation en cours ou un
   stock porte la section du projet. Elle ne réduit pas le disponible.
4. **Aller à l'écriture.** Dans « Écritures du projet », cliquer un numéro de pièce ouvre l'écriture au grand
   livre. Les deux dates filtrent la période.
5. **Suspendre.** « Suspendre » avec un motif : plus aucune nouvelle pièce ne s'impute au projet, sauf réglage.
   Les pièces déjà approuvées se comptabilisent.
6. **Clôturer.** « Clôturer » ouvre la liste des pièces en cours. Les solder ou les annuler d'abord : après la
   clôture, elles ne se comptabilisent plus sur le projet. Saisir le motif, confirmer. Au niveau « Bloquer », la
   confirmation reste grisée tant que la liste n'est pas vide.
7. **Modifier une section.** Paramètres → Analytique refuse de toucher la section d'un projet : la modifier
   depuis Projets → Données de base.
