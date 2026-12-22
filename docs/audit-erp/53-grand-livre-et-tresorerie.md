# 53 — Grand livre + Trésorerie : premier couple de stabilisation

Règle du propriétaire (21/12/2026) : travailler par deux modules, le grand livre et un module auxiliaire. Premier couple
retenu : la Trésorerie. État : développé en local, branche `feature/gl/tresorerie`, migrations **V421** et **V422**,
**non déployées**. Le Scope Freeze du grand livre n'est pas prononcé.

## 1. Constats, reproduits sur une base jetable (V431) avant correction

| # | Gravité | Constat | Preuve |
|---|---|---|---|
| T1 | Critique | `reverse_journal_entry` n'exige aucun droit : un membre « Lecteur » contre-passe une écriture comptabilisée | Appel sous le rôle `viewer` accepté, écriture inverse comptabilisée (transaction annulée ensuite) |
| T2 | Critique | Contre-passer depuis le grand livre une écriture de trésorerie laisse le solde de banque inchangé | Banque −1 250, compte 5212 −1 000 : écart définitif de 250 ; aucune fonction n'annulait un mouvement |
| T3 | Majeure | `gl_subledger_reconciliation(date)` compare l'auxiliaire d'aujourd'hui au grand livre à la date | Au 31/10 : auxiliaire −1 250, grand livre −1 000, « écart » faux repris par la liste de clôture mensuelle |
| T4 | Moyenne | Un écart de trésorerie n'indique pas les pièces en cause | Écran Contrôle → Concordance : montant seul |
| T5 | Moyenne | Codes `ZA`, `ZN`, `ZU`, `ZX` du tableau des flux écrits dans trois fonctions, l'API et l'écran | Un modèle d'un autre référentiel aurait été calculé faux |

T3 touche aussi les clients, les acomptes et les fournisseurs (cumuls réglés du jour contre grand livre à la date).

## 2. Références

* **SAP** : une pièce venue d'un autre module ne se contre-passe pas en FB08 ; elle s'annule dans son module d'origine.
* **Sage 300 Bank Services** : « Reverse Transactions », dans la banque, avec motif ; l'écriture suit au grand livre.
* **SAP / Sage** : rapprochement auxiliaire / grand livre à une date clé identique des deux côtés.

## 3. Livré

| Sujet | Règle |
|---|---|
| Droit | `accounting.reverse_entry` (administrateur, comptable) pour contre-passer depuis le grand livre ; bouton masqué sans ce droit |
| Origine | La fonction publique refuse toute écriture portant un mouvement de trésorerie (règlement, acompte, note de frais, paie, mouvement manuel) et indique où l'annuler |
| Modules | Règlements, paie, TVA, immobilisations, abonnements, réévaluation : appel du corps interne, leurs droits et contrôles inchangés |
| Annulation | `reverse_treasury_movement(mouvement, date, motif)`, droit `treasury.reverse_txn` (administrateur, responsable trésorerie, administrateur cash) : mouvement manuel, virement (les deux comptes), ligne de relevé comptabilisée ; une seule fois, motif obligatoire, périodes ouvertes |
| Rapproché | Refus si une ligne de relevé est rattachée : la banque a exécuté l'opération. Détacher la ligne, ou reclasser la contrepartie par une opération diverse |
| Rapprochement | Un mouvement annulé et son annulation ne sont ni proposés, ni rapprochés d'office, ni en suspens |
| Concordance | Trésorerie, clients, acomptes et fournisseurs à la même date que le grand livre |
| Pièces en cause | `treasury_reconciliation_gaps(date)`, sous le tableau de concordance ; la somme des lignes explique l'écart |
| Réparation | Annuler le mouvement dont l'écriture a été contre-passée seule avant V421 : la banque suit, à la même date, sans seconde contre-passation |
| Tableau des flux | `report_lines.control_role` (`cash`, `non_cash`, `unclassified`, `gap`) ; modèles et contrôles lus en base par l'écran |

Aucune donnée existante n'est modifiée par les migrations. Les écarts anciens se lisent dans la concordance.

## 4. Limites connues

* **Autres modules** : une écriture de facture, de stock, de paie calculée ou d'amortissement reste contre-passable depuis
  le grand livre par un comptable. À traiter avec chaque couple suivant (Clients, Fournisseurs, Stocks, Paie, Immobilisations).
* **Stock** : la concordance reste à la date du jour (quantité × coût moyen actuels) ; à traiter avec le couple Stocks.
* **Écriture manuelle sur un compte de banque** : permise, visible dans les pièces en cause. Pour l'interdire, mettre le
  compte en « comptabilisation automatique seulement » (V62).
* **Trésorerie** : MT940 / CAMT.053, comptes en devise ; le détail des lignes de la piste d'audit, écrit par la base, reste en français.
* **T7, comptes de trésorerie écrits en dur dans l'écran (corrigé par V424)** : la fiche n'acceptait que 52, 55 et 57. Une société
  sous plan comptable français ne pouvait créer ni banque (512) ni caisse (530), alors que la base les accepte. L'écran lit
  désormais les préfixes du référentiel de la société (`treasury_account_prefixes`), les mêmes que le contrôle de la base.
* **T6, règlements antérieurs au compte de trésorerie (corrigé par V423)** : tant qu'aucun compte n'existe, un règlement est
  comptabilisé sur le compte général du rôle, sans mouvement. Le compte créé ensuite ignorait ces règlements (société E2E :
  banque −2 800, compte 521 −136 800). Désormais, à la création, l'écran propose comme ouverture le solde du grand livre à la
  date choisie (`treasury_opening_proposal`, modifiable). Pour un compte existant, Grand livre → Contrôle → Concordance offre
  « Reprendre en trésorerie » (`adopt_ledger_entries`, droit `treasury.manage_accounts`) : les mouvements manquants sont créés,
  aucune écriture n'est créée ni modifiée, et une seconde reprise ne fait rien. Une ouverture déjà saisie n'est jamais comptée
  deux fois. Limites : un compte en devise n'est pas repris ; une période de trésorerie fermée doit être rouverte

## 5. Preuves (21/12/2026)

* `GrandLivreTresorerieIT` (8 scénarios) et 15 autres classes ciblées : 107 tests d'intégration verts.
* Isolation : un administrateur d'une autre société ne lit ni n'annule rien. Un rôle doté du seul droit `ap.reverse_payment` annule
  un règlement sans `accounting.reverse_entry`. Fournisseurs et acomptes concordent à une date passée.
* Recherche dans `pg_proc` : aucune fonction de module n'appelle la contre-passation publique, avec ou sans nom de schéma.
* CI de la PR #91 : suite web verte ; suite navigateur simulée verte, dont l'affichage de 320 à 1 440 px.
* Session réelle, API Java et PostgreSQL : parcours 10, 20, 30, 40, 50, 80 et 81, **24 verts sur 24**, dont l'annulation d'un
  mouvement (`80-tresorerie`, troisième test). V421 et V422 appliquées par Flyway sur une base arrêtée à V420.
* Après ces parcours : clients 50 000, fournisseurs 30 000, caisse 1 000, identiques au grand livre ; écart de banque : T6,
  résorbé ensuite par la reprise V423 (`80-tresorerie`, quatrième test) : banque et compte 521 à −139 300, sans écart.
  Contrôles d'intégrité tous conformes.

## 6. Langue et lots (21/12/2026)

* Trésorerie : six écrans, tous onglets, en français et en anglais (`ready-routes.ts`). Un contrôle navigateur
  (`tresorerie-responsive.spec.ts`) refuse tout texte français, toute clé brute et tout débordement, à 390 et 1 440 px.
* **T8, fausses actions du tableau de bord (corrigé)** : « Tout comptabiliser » et « Contre-passer le lot » affichaient
  « Écritures de contrepassation créées » sans appeler la base. Aucune écriture n'a donc été créée ni modifiée par ces boutons.
  Ils sont retirés ; la piste d'audit du tableau de bord renvoie à celle du grand livre.
* **T9, statuts de lots vides (corrigé)** : En attente, Validé et Rejeté valaient toujours zéro. Un lot n'a pas de statut
  (décision G-11) : l'écran montre sa période, ouverte ou clôturée.
* **T10, lots d'autres modules (corrigé)** : Ventes, Stocks et Immobilisations affichaient les lots de tous les journaux.
  Ventes lit VT ; Stocks et Immobilisations lisent OD, un journal partagé avec les autres opérations diverses.
* À traiter avec le couple GL + Clients : le journal d'audit de Clients → Contrôle filtre les lots contenant « AR », or leurs
  numéros portent VT ou BQ ; la liste est toujours vide.
