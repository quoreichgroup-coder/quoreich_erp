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
- Le contrôle métier SQL a révélé que la fonction privilégiée devait reprendre explicitement les validations de création de la garde historique : coût, résiduel, cumul et durée. La fonction initialise désormais aussi la mise en service (date d’acquisition par défaut), le cumul repris et le statut; la VNC est recalculée par la garde. Le scénario vérifie 100 000 de coût, 10 000 repris et 90 000 de VNC.
- Les exports du registre affichent des montants masqués sans le droit. Les contrôles d’intégrité signalent leur indisponibilité au lieu d’interpréter `NULL` comme zéro.
- La lecture du journal `asset_acquisition_events`, qui conserve le coût d’origine, exige également `assets.view_sensitive`; un utilisateur de gestion ayant accès AP ne peut pas contourner le masquage par ce journal. La durée héritée est calculée puis validée avant insertion, y compris pour une catégorie historiquement invalide.

### V207 — historique de mouvements hors Stocks

- Ajout d’un journal append-only des transferts et affectations, alimenté par les changements de localisation/responsable.
- L’historique est consultable dans Transactions. Il n’écrit rien au Grand livre.
- Le panneau de fiche permet de modifier la localisation et le responsable avec une date et un motif; la liste des transactions expose les valeurs avant/après et le motif.
- La lecture Supabase utilise le même lecteur paginé exhaustif que le registre, avec ordre secondaire stable; la régression de troncature a été reproduite puis corrigée.
- Un bien déjà géré par `inventory_equipment` reste soumis au circuit Stocks et ne peut pas être déplacé par le registre.

### V208 — reprise initiale CSV

- Modèle CSV et prévisualisation avec validation des champs, catégories, codes répétés, dates et cumuls repris.
- Import serveur atomique de 1 à 500 biens; une erreur annule tout le lot. Les codes vides utilisent la numérotation existante et les paramètres absents héritent de la catégorie.

Les migrations PostgreSQL V206–V208 et leurs jumelles Supabase sont présentes dans la branche.

## Écart restant : lien facture client–cession

La cession actuelle saisit un prix et génère son écriture indépendamment d’une facture client. Le lien et le contrôle d’unicité ne sont pas encore implémentés; l’utilisateur doit éviter de comptabiliser simultanément une facture et une seconde créance/vente dans la cession.

Une première proposition technique a été bloquée par l’auto-review : elle appelait la fonction de cession existante avec un prix nul, puis modifiait après coup le montant lié à la facture, ce qui pouvait laisser une écriture comptable inexacte. Cette méthode a été abandonnée. La correction exige un parcours dédié qui valide la facture comptabilisée puis génère seulement les lignes de sortie de l’actif, sans doublonner le débit client ni le produit. Aucun contournement de ce blocage n’a été tenté.

## Vérification et état de livraison

- Dépendances installées avec `npm ci --ignore-scripts`; 75 tests réussis dans les 14 fichiers ciblés Immobilisations. Les simulations des deux tests de pages ont été complétées pour les nouveaux hooks.
- Contrôle TypeScript réussi après correction du type des lignes CSV; build de production réussi. Client OpenAPI régénéré et contrôlé avec `api:check`.
- `git diff --check` ne signale pas d’erreur d’espacement. Le contrôleur de migrations confirme 157 paires Flyway/Supabase synchronisées jusqu’à V208.
- Reconstruction des 172 migrations de la branche réussie sur PostgreSQL 18.6 jetable, sans réseau. Le scénario métier a ensuite révélé la dépendance historique de V203 et V207 à `inventory_equipment`, définie par Stocks V171 mais absente de cette branche. Une reconstruction SQL seule ne prouve donc pas que les fonctions peuvent être exécutées.
- Une seconde reconstruction depuis zéro du schéma combiné final réussit : 179 migrations, incluant les sept migrations Stocks manquantes lues depuis le commit existant `fc46b5e` (V167–V172 et V180). Le scénario [verify-assets-remaining.sql](../../scripts/schema/verify-assets-remaining.sql) réussit : paramètres de catégorie et reprise, transferts et affectations, valeurs avant/après, absence de GL, refus d’un bien lié à Stocks et de société incorrecte, annulation intégrale d’un import invalide, masquage des montants, refus d’import pour un lecteur et plan/reporting masqués avec le droit de gestion seul. Les données de scénario sont annulées par `ROLLBACK`. Ces migrations Stocks n’ont pas été copiées dans la branche Immobilisations.
- Recette Java exécutée dans l’image JDK 25 locale : compilation du module et de ses tests réussie, 41 tests unitaires réussis. Le premier test `AssetSensitiveReadsIT` échouait sur un jeu de données inséré en propriétaire avec un cumul incohérent; le jeu passe maintenant par la création serveur et compare les valeurs numériques. La relance ciblée réussit (1 test, aucune erreur). Les derniers durcissements sur durée héritée et journal d’acquisition ont ensuite été exercés par le scénario SQL. Aucune recette navigateur n’a été exécutée.
- Relecture indépendante : les défauts de durée héritée et de pagination ont été confirmés, corrigés puis relus sans nouveau constat important. Le build et les contrôles TypeScript, lint ciblé, migrations jumelles et client OpenAPI réussissent après ces corrections.
- Le lot est commité (`23e6fdb`, branche `module/immobilisations`) et poussé sur `origin`. Aucun déploiement ni changement de données métier n’a été effectué.

## Conditions restant à satisfaire avant déploiement

- Intégrer les migrations Stocks déjà définies, dont V171, dans la branche de livraison commune; les fonctions de localisation V203/V207 en dépendent.
- Exécuter la recette navigateur des installations et la recette d’intégration de la branche de livraison commune.
- Résoudre le lien facture client–cession décrit ci-dessus avant de considérer le périmètre demandé entièrement terminé.
