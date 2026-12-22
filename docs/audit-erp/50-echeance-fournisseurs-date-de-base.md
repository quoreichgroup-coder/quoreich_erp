# 50 — Échéance des factures fournisseurs : date de base (V390)

Décision du propriétaire, 19/12/2026 : « suit le modèle Oracle ».

## 1. Existant avant V390 (mesuré sur `qerp_reel_stk`)

- L'écran calculait l'échéance : date de facture + `suppliers.payment_terms` (30 jours par défaut). La base stockait la valeur.
  Le bon de commande et la réception n'intervenaient pas.
- Le statut `overdue` n'est posé que par `recompute_ap_invoice_from_payment`, donc au paiement. Les 18 factures échues
  de la copie étaient toutes `open`. Le filtre « En retard » de l'onglet Factures ne trouvait rien.
- Le tableau de bord comptait en retard toute facture non payée et échue, y compris les brouillons et les factures soumises.
- 32 factures sur 108 sont liées à un bon de commande, toutes dans la société de test.

## 2. Références

| Système | Point de départ | Source |
|---|---|---|
| Oracle Payables | « Terms Date Basis » : System, Goods Received, Invoice, Invoice Received ; réglé au site fournisseur, sinon au fournisseur, sinon dans les options Payables | [Scheduling Invoice Payments](https://docs.oracle.com/cd/A60725_05/html/comnls/us/ap/schdpmt.htm), [Reference Guide](https://docs.oracle.com/cd/E18727-01/doc.121/e12796/T434602T367248.htm) |
| Oracle, « Recalculate Scheduled Payment » | Recalcul à la validation. Selon un blog non officiel : la plus récente de (réception + Receipt Acceptance Days, date de facture, date de base) | [Oracle ERP Apps Guide (2012)](https://oracleerpappsguide.com/2012/09/payment-due-calculation-on-ap-invoice.html) |
| SAP | Date de base : date de pièce, de comptabilisation ou de saisie. La réception demande le BAdI `MRM_PAYMENT_TERMS` | [SAP KBA 2501141](https://userapps.support.sap.com/sap/support/knowledge/en/2501141) |
| Dynamics 365 | Date de facture ; date de livraison pour la localisation Espagne seulement | [Vendor invoice dates](https://learn.microsoft.com/en-us/dynamics365/finance/accounts-payable/vendor-invoice-dates) |
| France, L441-10 | Sans délai convenu : 30 jours après la réception des marchandises | [DGCCRF](https://www.economie.gouv.fr/dgccrf/les-fiches-pratiques/delais-de-paiement-les-regles-connaitre) |
| OHADA (AUDCG) | Aucun article trouvé sur le point de départ. La CCJA juge la créance exigible à la livraison (art. 283). À confirmer par un juriste | [J-06-71](https://www.ohada.com/documentation/jurisprudence/ohadata/J-06-71.html) |

## 3. Ce que fait V390

- `ap_general_settings.terms_date_basis` : `invoice` (défaut = comportement d'avant), `goods_received`, `invoice_received`,
  `entry`. `receipt_acceptance_days` : 0 par défaut. Droit `ap.settings`, comme les autres réglages.
- `suppliers.terms_date_basis` : vide = règle de la société.
- `ap_invoice_terms_date` (BEFORE INSERT / UPDATE sur `ap_invoices`) calcule `terms_date` puis `due_date = terms_date +
  payment_terms`, sauf si `due_date_manual`. En `goods_received`, la date de base est la plus tardive entre la date de facture et
  la réception + jours d'acceptation. Pour une facture liée, la date de réception est la dernière réception validée des lignes
  facturées (ou du bon de commande). Sans réception, la date de facture sert de départ provisoire.
- Recalcul à chaque écriture tant que la facture n'est pas approuvée. Cela couvre la soumission et l'approbation, comme le
  recalcul d'Oracle à la validation. Une facture approuvée garde son échéance. Une facture reprise (`opening_batch_id`)
  garde l'échéance de son fichier.
- Exception : une facture approuvée dont le départ est encore provisoire (réception attendue) prend son échéance
  définitive quand une réception de sa commande est validée (`trg_ap_invoice_terms_date_on_receipt`), si elle n'est ni
  soldée ni à échéance saisie.
- `due_date_manual` : envoyé par l'écran. Sans indication (imports, anciens écrans), une échéance différente du calcul
  et de l'ancienne formule (facture + délai) est considérée comme saisie. Une mise à jour qui change l'échéance sans
  l'indicateur (PATCH partiel) la garde comme saisie. Historique : `terms_date` = date de facture ; une échéance différente de date + délai est saisie.
- Vue `ap_invoice_due_status` (security_invoker) : `days_overdue`, `is_overdue`, `due_while_in_approval`. Le retard est
  calculé à la date du jour.
- Écrans : choix dans Paramètres fournisseurs et sur la fiche fournisseur. Le formulaire de facture affiche le départ du délai
  et les dates de réception. Le panneau de la facture montre le départ et le retard. La liste et le tableau de bord
  calculent le retard à la date du jour (`apEffectiveStatus`, `apInvoiceDaysOverdue`).

## 4. Limites connues

- Avec plusieurs réceptions sur les mêmes lignes, la plus récente est retenue, même si la facture ne couvre que la première
  livraison. Oracle rattache la facture à une réception précise. À reprendre si le rapprochement par réception arrive.
- Une réception validée après la saisie d'un brouillon n'est prise en compte qu'à la prochaine écriture de la facture,
  au plus tard à la soumission.
- `payment_terms` reste un nombre de jours. Il n'y a ni fin de mois, ni échéances multiples.
- Tests : `EcheanceFournisseurIT`, `src/lib/__tests__/ap-terms-date.test.ts`. Parcours de bout en bout non rejoués.
