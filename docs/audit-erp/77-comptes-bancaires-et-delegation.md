# 77. Comptes bancaires des fournisseurs et délégation des approbations

**État : 30/12/2026. V616 et V617 écrites, branche locale `module/achats-confidentialite-delegation`, pas en production.** Lot 2 du périmètre MVP Achats et fournisseurs.

## Constat avant le lot

- Tout membre de la société, « Lecteur » compris, lisait le compte bancaire complet d'un fournisseur. Le journal des changements gardait les anciens numéros en clair.
- Aucun moyen de confier ses approbations pendant une absence. Il fallait donner un rôle, donc tous ses droits.

## Comptes bancaires (V616)

| Point | Règle |
|---|---|
| Fiche et journal | Quatre derniers caractères seulement (`•••• 4321`) ; rien si le compte a moins de huit caractères |
| Compte complet | Droit `suppliers.view_bank`, une fiche à la fois, par `reveal_supplier_account` |
| Droit donné par défaut | Rôles qui paient (`ap.pay`) ou qui valident (`suppliers.verify_bank`), rôles propres aux sociétés compris |
| Stockage | `qerp_module_internal.supplier_bank_accounts`, fermé aux utilisateurs ; anciens comptes conservés avec leurs dates |

Le masque est écrit dans `suppliers.bank_account` par la base. Les écrans, rapports et exports existants marchent sans changement. Un écran qui renvoie le masque ne modifie rien. Un masque périmé est refusé. Un nouveau compte qui finit par les mêmes chiffres est détecté : il repasse « à valider » et il est inscrit au journal.

Le nom de la banque et le BIC restent visibles : ils désignent la banque, pas le compte. Un acheteur (`suppliers.manage`) saisit un nouveau compte, mais ne relit pas l'ancien.

## Délégation (V617)

Portée : niveaux d'approbation des demandes d'achat, des commandes et des factures fournisseurs. Le paiement et la validation des comptes bancaires ne se délèguent pas.

| Point | Règle |
|---|---|
| Qui délègue | L'approbateur lui-même, ou un administrateur pour lui ; nul ne s'attribue les approbations d'un autre |
| Limites | Pièces choisies, dates, motif obligatoire, 90 jours au plus (réglable de 1 à 366) |
| Droit | Relu chez le délégant au moment de décider ; un droit perdu ne vaut plus |
| Séparation des tâches | Vaut pour le remplaçant et pour le délégant : la pièce saisie par l'absent n'est pas approuvée en son nom |
| Plusieurs niveaux | Une même autorité n'approuve pas deux niveaux, en personne ou par remplaçant |
| Trace | `decided_by` = le remplaçant, `on_behalf_of` = le délégant |
| Coupure | Retrait immédiat ; la société peut interdire la délégation, et celles en cours cessent de valoir |

`has_permission` et `my_access` ne changent pas. La décision passe par `qerp_module_internal.approval_authority`. **Une nouvelle fonction de décision doit l'appeler, et écrire `on_behalf_of`.**

Une délégation ne se transmet pas. Les notes de frais, les budgets et le grand livre gardent leurs propres règles.

## Preuves

`ConfidentialiteEtDelegationIT` (5 tests), `PayableApiIT`, parcours `10-tiers` et `25-parametres-achats`.
