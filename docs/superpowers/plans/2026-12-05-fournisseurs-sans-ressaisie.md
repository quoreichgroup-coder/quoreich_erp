# Fournisseurs — terminer la réduction des ressaisies

**Demande validée :** terminer le contrôle et les corrections du parcours fournisseur en évitant les saisies inutiles, puis livrer les deux interfaces existantes. La facture approuvée de QUOREICH INFORMATIQUE SRL dans BISSA GOLD est cohérente ; aucune de ses données n'est modifiée.

**Choix :** conserver le formulaire existant et ses contrôles. Échéance automatique depuis la date et les conditions du fournisseur, avec dérogation explicite conservée. Sélection d'une commande : reprise automatique des quantités reçues non facturées et de leurs prix dans une facture vide ; les lignes déjà modifiées restent intactes et le bouton de reprise explicite reste disponible. Erreurs de références visibles et reprise sans relances automatiques. Aucune nouvelle hypothèse sur TVA ou affectation comptable. Les références articles/prix fournisseur existantes restent celles du sélecteur actuel.

**Référence officielle vérifiée :** [Odoo 19, contrôle des factures fournisseurs](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/purchase/manage_deals/control_bills.html) : les quantités facturables suivent la politique de commande/réception et la reprise évite la ressaisie. QERP conserve sa règle actuelle de quantités reçues non facturées et sa validation serveur. L'échéance doit réutiliser `suppliers.payment_terms` au lieu du délai fixe actuel.

- [x] Tests RED : échéance (0/30/45/60 jours, changement de date, année bissextile), dérogation conservée ; reprise automatique seulement dans une facture vide, changement rapide de commande, erreur de lecture et correction explicite.
- [x] Implémenter dans `src/pages/APTransactions.tsx`, les petits helpers `src/lib/ap-invoice-defaults.ts`, et les lectures de références `use-ap-data.ts` / `use-ap-invoice-lines.ts`. Réinitialiser le formulaire au changement de société ; références fournisseurs propres à la société. Aucun changement SQL/API.
- [x] Vérifier les tests ciblés, parcours Chromium réels simulés, types et lint ; revue indépendante.
- [x] Assembler à partir des sources réellement déployées V203, superposer uniquement les fichiers du lot, garder Immobilisations/RH/achats et les budgets de chargement.
- [x] Sauvegarder les interfaces, publier sur 8081/8091 et vérifier les fichiers servis ainsi que les formulaires connectés sans créer de facture réelle.

Livraison sans nouvelle migration, sans modification des factures approuvées, sans publication Git. Respecter les travaux non committés et conserver les sauvegardes. La référence externe de la facture fournisseur et la TVA restent à vérifier à partir de la pièce réelle.

## Livraison vérifiée

Référence complémentaire relue : [Odoo 19, conditions de règlement](https://www.odoo.com/documentation/19.0/applications/finance/accounting/customer_invoices/payment_terms.html). QERP réutilise ici son délai simple en jours : 0 = comptant, 30 jours par défaut en l'absence de valeur ; aucune règle de fin de mois ou d'échelonnement supplémentaire n'est inventée.

Les six tests unitaires passent. Les huit scénarios navigateur finaux passent : article et prix fournisseur, échéance 45 jours/comptant, dérogation conservée, création avec références de commande, protection des lignes saisies, réponse tardive, erreurs fournisseur/commande et reprise explicite, brouillon existant. Les 73 régressions achats/finance passent ; un ancien test finance reste désactivé pour instabilité connue, sans modification de son statut. Une assertion attendait à tort un prix numérique : elle est corrigée pour vérifier le texte décimal conservé par le contrat, puis les huit scénarios AP sont rejoués, sans changement du code applicatif entre les deux exécutions. Types app/node et lint ciblé passent (0 erreur ; avertissements `any` historiques conservés).

La revue indépendante a détecté les relances GET internes de Supabase : elles sont désactivées en plus de celles de TanStack ; le test a reproduit le défaut puis passe après correction. Aucun constat restant. Le formulaire est réinitialisé au changement de société et les références fournisseurs sont lues dans son périmètre.

Les deux interfaces sont construites à partir des sources effectivement déployées V203. Seuls trois fichiers existants et le nouveau helper sont superposés ; 750 sources hors lot et 19 fichiers publics restent identiques. Les budgets passent à 278,3 Ko pour chaque variante, seuil 278,3 inchangé. Les sauvegardes d'interface sont conservées et 712 fichiers servis correspondent aux artefacts ; les anciens fichiers hachés restent disponibles pour les sessions ouvertes.

Recette connectée sans création de facture : échéance héritée, dérogation conservée, focus restitué et aucun débordement à 320 px sur les deux interfaces. Dans le nuage, une commande existante remplit réellement la facture vide avec une ligne, sa quantité reçue non facturée et son prix. Sur site, les cinq premières commandes éligibles de la société E2E n'ont plus de quantité reçue à facturer ; aucune donnée de démonstration n'est créée et le cas reste couvert par les scénarios contrôlés et la recette nuage. L'initialisation annexe des paramètres AP est neutralisée dans le script nuage pour rester sans écriture métier ; les droits sont relus normalement. Aucun échec HTTP/JavaScript ni écriture métier envoyée.

Les empreintes avant/après de la facture QUOREICH, des lignes, des approbations et du paiement sont identiques. L'API et le schéma restent en V203. L'aperçu achats sur 8089 est conservé. Preuves : `output/ap-reuse-20261205T104047/final-verification.json`. Les points de reprise distinguent maintenant `frontendRel` de `apiArtifactRel` pour préserver la base API V203 lors des prochains lots.
