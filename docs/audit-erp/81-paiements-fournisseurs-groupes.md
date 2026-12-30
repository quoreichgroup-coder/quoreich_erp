# 81. Échéances multiples, escompte et paiements groupés des fournisseurs

**État : 30/12/2026. V625 à V628 écrites, branche locale `module/achats-paiements-groupes`, pas en production.** Lot 6 du périmètre MVP Achats et fournisseurs.

## Constat avant le lot

| Sujet | Avant |
|---|---|
| Échéance | Une seule par facture, un délai en jours |
| Escompte | Deux réglages affichés, jamais lus par la base |
| Paiement de plusieurs fournisseurs | Un règlement par fournisseur, sans approbation |
| Banque | Aucun fichier de virement, aucun rejet enregistré |

## Conditions de paiement (V625)

Paramètres fournisseurs → **Paiements** → **Conditions de paiement**. Une condition se rattache au fournisseur, ou à la facture.

- Une part en %, un nombre de jours, « fin de mois » ou non. Le total fait 100 %.
- L'arrondi suit `payment_rounding_step`. Le reste va sur la dernière échéance.
- Un règlement partiel solde la plus ancienne échéance d'abord. Rien n'est cumulé par échéance.
- Une échéance saisie à la main l'emporte sur la condition : une seule échéance.
- Sans condition, rien ne change.
- Une condition utilisée ne change plus ses échéances : en créer une nouvelle.
- La balance âgée, la prévision à 13 semaines, le tableau de bord et la planification lisent chaque part à sa date (`ap_installment_status`).

« 30 % à la commande » reste une **avance fournisseur** : il n'y a pas encore de facture.

## Escompte (V626)

Livré **éteint**. La base refuse l'activation sans le compte « Escomptes obtenus » (rôle `PURCHASE_DISCOUNT`).
Le traitement de la TVA est un réglage séparé, éteint aussi. **Le compte 773 et la TVA restent à confirmer par le comptable.**

L'escompte est pris seulement dans un paiement groupé, si la date d'exécution le permet. Le règlement un par un ne change pas.

## Paiements groupés (V627)

Comptes fournisseurs → Transactions → **Paiements groupés**. Référence : proposition de paiement SAP F110.

| État | Qui | Effet |
|---|---|---|
| En préparation | `ap.pay` | La base propose ; les factures écartées portent leur raison |
| À approuver | `ap.pay_approve` | Approuver, ou renvoyer avec un motif |
| Approuvée | `ap.pay` | Un virement par fournisseur ; les factures sont réservées |
| Transmise à la banque | `ap.pay` | La réponse de la banque se saisit ou se lit dans un fichier |
| Terminée | | Toutes les réponses sont enregistrées |

- Le préparateur et ceux qui ont modifié la proposition ne l'approuvent pas (`payment_separation`, administrateur seul, changement tracé).
- Un changement de facture depuis le calcul bloque la soumission et l'approbation, avec la liste.
- Une facture réservée ne se règle plus ailleurs.
- Écartées d'office : facture non approuvée, autre devise, fournisseur désactivé, compte absent ou non validé, facture déjà proposée, devise avec retenue à la source.

## Banque (V628)

- Un modèle de fichier par banque, choisi sur le compte bancaire : colonnes, séparateur, encodage, date, décimales.
- Le fichier contient les comptes complets. Il demande `ap.pay` et `suppliers.view_bank`. Il est rangé dans une table fermée, et le même fichier est rendu ensuite.
- Sans modèle, l'ordre de virement s'imprime et se marque transmis.
- **Payé** : l'écriture naît à la date de la banque. **Rejeté** : motif obligatoire, la facture redevient payable.

## Limites

| Sujet | Limite |
|---|---|
| Format réel | Aucun modèle de banque n'a été fourni : le format est réglable, pas encore accepté par une banque |
| SWIFT MT101, ISO 20022 | Non produits : le fichier est un texte à colonnes |
| Devise avec retenue à la source | À régler une par une |

## Preuves

`PaiementsFournisseursGroupesIT`, `ap-payments.test.ts`, `tests/e2e/achats-paiements.spec.ts` (390, 768, 1440 px, WCAG 2.0 à 2.2, anglais), parcours `168-achats-paiements-groupes`.
