# Reprise du périmètre Immobilisations — 9 décembre 2026

## Portée

La Maintenance reste hors du module Immobilisations pour cette reprise. Les alertes de garantie et les rappels de date présents dans le registre ne constituent pas une gestion d’interventions de maintenance.

L’état antérieur V200–V203 est conservé. Les travaux suivants sont préparés dans la branche `module/immobilisations`; ils n’ont été appliqués ni aux installations locales ni à Supabase.

## Références ERP vérifiées et adaptation QERP

| Référence officielle | Parcours pertinent | Adaptation QERP |
|---|---|---|
| [ERPNext — vente d’un bien](https://docs.frappe.io/erpnext/selling-an-asset) | Créer et comptabiliser la facture client avant la sortie du bien, avec historique de vente. | À finaliser : QERP doit lier une facture client déjà comptabilisée sans recréer son débit client ni son produit dans l’écriture de sortie. |
| [ERPNext — mouvement de bien](https://docs.frappe.io/erpnext/asset-movement) | Historiser transferts, changements de gardien et localisation courante. | V207 conserve les mouvements du registre sans écriture GL; les biens déjà suivis par le matériel continuent d’utiliser Stocks. |
| [ERPNext — mise au rebut](https://docs.frappe.io/erpnext/scrapping-an-asset) | Traiter la mise au rebut séparément d’une vente. | QERP conserve le moteur mensuel existant et ses comptes; la reprise ne crée pas de dotation annuelle. |
| [ERPNext — droits par rôle](https://docs.frappe.io/erpnext/role-based-permissions) | Séparer les droits sur les données et les rapports. | V206 ajoute le droit précis `assets.view_sensitive`; les droits d’opération ne suffisent pas à lire les montants. |

Ces références décrivent des parcours de produit; elles ne remplacent pas les règles comptables SYSCOHADA applicables à l’entreprise.

## Écarts traités

### V206 — confidentialité des montants côté serveur

- Ajout de `assets.view_sensitive`, accordé par défaut aux rôles administrateur et comptable Immobilisations, ainsi qu’aux rôles généraux administrateur/comptable.
- Les tables de montants ne sont plus lisibles directement par `authenticated`; les API et l’interface utilisent des vues de lecture filtrées par tenant et module.
- Les montants sont rendus `NULL` sans permission, y compris dans le registre, les KPI, dotations, sorties, plan et reporting. Les fonctions d’opération conservent leurs contrôles et masquent leurs retours.
- La création directe API passe par une fonction serveur qui renvoie uniquement l’identifiant et le code. Les valeurs par défaut absentes reprennent celles de la catégorie.
- Les exports du registre affichent des montants masqués sans le droit. Les contrôles d’intégrité signalent leur indisponibilité au lieu d’interpréter `NULL` comme zéro.

### V207 — historique de mouvements hors Stocks

- Ajout d’un journal append-only des transferts et affectations, alimenté par les changements de localisation/responsable.
- L’historique est consultable dans Transactions. Il n’écrit rien au Grand livre.
- Le panneau de fiche permet de modifier la localisation et le responsable avec une date et un motif; la liste des transactions expose les valeurs avant/après et le motif.
- Un bien déjà géré par `inventory_equipment` reste soumis au circuit Stocks et ne peut pas être déplacé par le registre.

### V208 — reprise initiale CSV

- Modèle CSV et prévisualisation avec validation des champs, catégories, codes répétés, dates et cumuls repris.
- Import serveur atomique de 1 à 500 biens; une erreur annule tout le lot. Les codes vides utilisent la numérotation existante et les paramètres absents héritent de la catégorie.

Les migrations PostgreSQL V206–V208 et leurs jumelles Supabase sont présentes dans la branche.

## Écart restant : lien facture client–cession

La cession actuelle saisit un prix et génère son écriture indépendamment d’une facture client. Le lien et le contrôle d’unicité ne sont pas encore implémentés; l’utilisateur doit éviter de comptabiliser simultanément une facture et une seconde créance/vente dans la cession.

Une première proposition technique a été bloquée par l’auto-review : elle appelait la fonction de cession existante avec un prix nul, puis modifiait après coup le montant lié à la facture, ce qui pouvait laisser une écriture comptable inexacte. Cette méthode a été abandonnée. La correction exige un parcours dédié qui valide la facture comptabilisée puis génère seulement les lignes de sortie de l’actif, sans doublonner le débit client ni le produit. Aucun contournement de ce blocage n’a été tenté.

## Vérification et état de livraison

- `git diff --check` ne signale pas d’erreur d’espacement.
- Les empreintes SHA-256 des migrations jumelles sont identiques à leurs migrations PostgreSQL.
- `git diff --check` ne signale pas d’erreur d’espacement. Le lancement ciblé de Vitest a été tenté, mais ce worktree ne contient pas `node_modules` et npm n’a pas pu récupérer Vitest (accès au cache/réseau refusé). Aucun test Java, contrôle TypeScript ou test navigateur n’a été exécuté. Le résultat de migration reste donc à valider avant livraison.
- Le lot est commité (`23e6fdb`, branche `module/immobilisations`) et poussé sur `origin`. Aucun déploiement ni changement de données métier n’a été effectué.
