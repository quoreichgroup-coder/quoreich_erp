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
