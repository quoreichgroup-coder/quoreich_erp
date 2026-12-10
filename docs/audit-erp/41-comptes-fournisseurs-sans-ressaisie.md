# 41 — Comptes fournisseurs : échéances et lignes sans ressaisie

Actualisé le **5 décembre 2026** après livraison du complément AP. Cette revue complète les lots [14 — factures à lignes](14-factures-fournisseurs-lignes.md) et [34 — achats et fournisseurs](34-achats-fournisseurs-achevement.md) ; elle ne clôt pas leurs autres restes par extrapolation.

## Références officielles et adaptation

| Référence vérifiée le 5 décembre | Fonction de référence | Application dans QERP |
|---|---|---|
| [Odoo 19 — politiques de contrôle](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/purchase/manage_deals/control_bills.html) | Facturation depuis les quantités reçues d'une commande | QERP reprend les quantités reçues **non encore facturées**, les prix et les liens de ligne existants. Les contrôles serveur de rapprochement sont conservés. |
| [Odoo 19 — conditions de règlement](https://www.odoo.com/documentation/19.0/applications/finance/accounting/customer_invoices/payment_terms.html) | Calcul d'échéance depuis la date et les conditions du document | QERP réutilise le délai simple en jours de la fiche fournisseur ; aucun échéancier fractionné ou calcul de fin de mois n'est ajouté. |

## Parcours livré et paramètres

Dans `/suppliers`, définir une fois le **Délai de paiement (jours)**. Dans `/payables/transactions`, choisir le fournisseur puis, si elle existe, la commande concernée.

- **Échéance** : date de facture + délai fournisseur en jours calendaires ; 0 = comptant, 30 jours par défaut sans valeur valide. Un choix manuel est conservé lors d'un changement de date. « Reprendre le délai fournisseur » rétablit l'héritage ; modifier un brouillon existant conserve d'abord son échéance enregistrée.
- **Commande** : une facture encore vide reprend automatiquement les quantités reçues non facturées, les libellés, les prix et les références de ligne de commande. Les lignes déjà modifiées sont conservées. « Reprendre les lignes reçues non facturées » reste disponible pour un remplacement volontaire. Une réponse tardive de l'ancienne commande ne remplace pas le choix courant.
- **Article sans commande** : le sélecteur et les tarifs fournisseur existants restent utilisables. Le prix applicable est proposé et doit être accepté ; aucun prix manquant n'est inventé.
- **Société et erreurs** : fournisseurs lus et mis en cache par société ; changement de société = formulaire réinitialisé. Une lecture indisponible expose une erreur et « Réessayer », sans relances automatiques TanStack ou PostgREST.

La référence de la facture reçue, la TVA et le TTC de contrôle restent à vérifier sur la pièce du fournisseur. Le délai appartient à sa fiche ; numérotation, modes de paiement et retenues relèvent des paramètres AP ; politique de commande et rapprochement relèvent des paramètres Achats. Le complément ne change ni le circuit d'approbation ni la comptabilisation.

Après approbation et comptabilisation d'une ligne d'immobilisation éligible, le [registre Immobilisations](40-immobilisations-fiabilite-et-acquisitions.md) peut reprendre sa source sans nouvelle saisie du coût et sans seconde écriture d'achat.

## Recette utilisateur sans écriture

1. Vérifier la société et ouvrir une nouvelle facture avec un fournisseur dont le délai est connu. Comparer l'échéance à la date + délai.
2. Modifier l'échéance puis la date : la dérogation reste. Cliquer sur « Reprendre le délai fournisseur » : le calcul reprend.
3. Choisir une commande comportant une réception restant à facturer : les lignes d'une facture vide se remplissent. Comparer quantité et prix à la commande. L'absence de quantité restante est un résultat possible.
4. Recommencer après avoir saisi une ligne : elle ne doit pas être écrasée automatiquement. Fermer sans enregistrer pour terminer cette recette en lecture seule.

## Contrôle du cas signalé

Le fournisseur signalé est **QUOREICH INFORMATIQUE SRL**, dans **BISSA GOLD sur site**. La facture **BILL-MX9QY6P8** est approuvée et sa pièce comptable publiée est équilibrée ; le paiement comptabilisé est également équilibré. Le total est de 3 540 000, dont 1 000 000 réglé et 2 540 000 restant. Aucune erreur comptable n'a été constatée sur cette pièce. Les empreintes avant/après de l'en-tête, des lignes, des approbations et des paiements sont identiques ; ce lot ne lui ajoute pas de lien de commande rétrospectif.

## Preuves de livraison et limites

Les exécutions du 5 décembre valident **6 tests unitaires**, **8 scénarios AP finaux** et **73 régressions achats/finance**. Un ancien scénario finance reste désactivé pour instabilité connue. Une assertion de prix du premier lancement a été corrigée pour respecter le contrat décimal texte, puis les huit scénarios AP ont été rejoués avec succès. Types app/node et lint ciblé : 0 erreur. La revue indépendante n'a plus de constat restant.

Recette connectée sans création de facture sur les deux interfaces : échéance héritée, dérogation conservée, focus restitué, aucun débordement à 320 px. Une commande existante Supabase remplit réellement une ligne et son prix. Sur site, les cinq premières commandes éligibles de la société E2E n'avaient plus de quantité reçue à facturer ; ce cas y reste couvert par les scénarios contrôlés. Le script nuage neutralise uniquement l'initialisation annexe des paramètres AP pour rester sans écriture métier.

Livraison **frontend uniquement**, schéma et API **V203 inchangés**. Les interfaces existantes sont `http://localhost:8081` (API locale) et `http://localhost:8091` (aperçu local connecté à Supabase). Il ne s'agit pas d'une publication sur un domaine public. Les 712 fichiers servis ont été vérifiés ; 750 sources hors lot et 19 fichiers publics étaient préservés lors de cette livraison. Les sauvegardes sont conservées, l'aperçu Achats 8089 reste en place, aucune publication Git n'est effectuée.

Preuves privées ignorées : `output/ap-reuse-20261205T104047/final-verification.json`, `frontend-verification.json`, `http-verification.json`, `invoice-preservation.json` et `live/`. Le point de reprise `output/local-deployment-current.json` distingue l'interface (`frontendRel`) de l'API (`apiArtifactRel`). Les chiffres de cette section décrivent le lot AP ; une mise à jour documentaire ultérieure ne réécrit pas ces preuves.

Manuels : `/docs` et [guide utilisateur Markdown](../../public/docs/user-guide.md#5-comptes-fournisseurs-ap). [Plan terminé et détails des contrôles](../superpowers/plans/2026-12-05-fournisseurs-sans-ressaisie.md).
