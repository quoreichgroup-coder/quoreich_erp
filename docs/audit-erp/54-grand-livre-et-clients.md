# 54. Grand livre et Clients : audit du couple

État au 21/12/2026. Lecture du code (V1 à V432) et lecture seule de la base de production. Rien n'est encore corrigé.

## 1. Ce qui fonctionne

Concordance « compte clients / factures ouvertes » (`gl_subledger_reconciliation`, zones AR et ADVANCES) en production :
zéro écart pour Compta, E2E QUOREICH et Tutoriel GL. Les acomptes concordent partout.

## 2. Constats

| N° | Gravité | Constat | Preuve |
|---|---|---|---|
| CL-1 | Forte | Le grand livre peut contre-passer l'écriture d'une facture client. La facture reste ouverte : la concordance est rompue. Seules les écritures portant un mouvement de trésorerie sont protégées (V421). Même défaut pour les factures fournisseurs, les stocks, la paie et les amortissements. | `public.reverse_journal_entry` (V421), corps en V183 |
| CL-2 | Forte | L'exposition au crédit et la balance âgée comptent les **brouillons** comme des créances. | `ar_credit_exposure_view`, `ar_aging_view` (V9) |
| CL-3 | Moyenne | Deux définitions de l'encours : le blocage des commandes (`customer_credit_exposure`, V49) exclut les brouillons et déduit les acomptes ; l'écran ne fait ni l'un ni l'autre. Aucune des deux ne déduit les avoirs non imputés. | V9, V49 |
| CL-4 | Moyenne | Le score de risque est codé en dur (95, 80, 60, 40, 15 ; seuils 30 et 60 jours), et les couleurs de l'écran aussi. | V9, `ARControl.tsx` |
| CL-5 | Moyenne | La piste d'audit clients est toujours vide : elle cherche « AR » dans un numéro de lot qui a la forme `LOT-VT-…`. | `ARControl.tsx` |
| CL-6 | Moyenne | « DSO » affiche l'âge moyen des factures ouvertes, brouillons compris. Ce n'est pas un délai moyen de recouvrement. | V9 |
| CL-7 | Faible | Écran moitié anglais, moitié français, sans catalogue de traduction ; règles de notification et journal en anglais. | `ARControl.tsx` |
| CL-8 | Donnée | ROXGOLD SANGO : écart de 750 000 XOF. La facture INV-MMI2DRA9 du 08/03/2026 n'a pas d'écriture de vente, alors que son règlement en a une. Script `scripts/data/rattrapage-factures-ar/rattrapage.sql`, appliqué en production le 21/12/2026 sur accord du propriétaire (pièce VT-2026-000003, DR 4110 / CR 4000, 750 000, 08/03/2026) : concordance clients à zéro. Reste un avoir CN-2026-0001 (« retour », 750 000, 14/12/2026) sur cette facture déjà soldée : crédit client ni imputé ni remboursé, à confirmer. | Production, lecture seule |

## 3. Référence SAP

Une écriture issue d'une pièce commerciale s'annule depuis sa pièce d'origine, pas depuis la comptabilité générale.
L'encours de crédit et la balance âgée ne lisent que des postes comptabilisés.

## 4. Plan

1. **V425** : `reverse_journal_entry` refuse l'écriture attachée à une pièce active (facture ou avoir client et fournisseur,
   mouvement de stock, paie, amortissement) et nomme le module où l'annuler. Une écriture en double, attachée à aucune pièce,
   reste contre-passable : c'est la voie de réparation.
2. **V425** : une seule définition de l'encours (factures émises, moins acomptes et avoirs non imputés), lue par l'écran et le blocage.
   La balance âgée exclut les brouillons.
3. **V425** : seuils et notes de risque dans les paramètres Clients, avec les valeurs actuelles par défaut.
4. Écran de contrôle : piste d'audit lue par origine d'écriture, « Âge moyen » à la place de « DSO », français et anglais, tailles téléphone et bureau.
5. Parcours : facture, avoir, encaissement, acompte, annulation, puis concordance à zéro et états du grand livre.
6. ROXGOLD : script de rattrapage en simulation par défaut. Application sur décision du propriétaire.

## 5. État au 21/12/2026

| Point | État | Preuve |
|---|---|---|
| 1. Contre-passation des écritures de pièces (QG040) | Fait | `GrandLivreClientsIT.contrePassation` : facture et avoir refusés et nommés, doublon sans pièce contre-passé |
| 2. Encours unique, balance âgée sans brouillon | Fait | `GrandLivreClientsIT.encours` : brouillon ignoré, limite dépassée (95), avoir non imputé en crédit |
| 3. Seuils de risque paramétrables | Fait (V426) | Retards 0 / 30 / 60 jours dans les paramètres Clients, ordre imposé ; `GrandLivreClientsIT.seuilsDeRisque` |
| 4. Écran de contrôle | Fait | `tests/e2e/clients-controle.spec.ts` : piste d'audit `GLB-AR%`, « Âge moyen », anglais sans texte français, 390 et 1440 px sans débordement. Onglet Relances traduit et vérifié dans le même test |
| 5. Parcours sur site | Fait | `tests/e2e/sur-site/139-grand-livre-clients.spec.ts` après le parcours 10, sur une base neuve à V434 : contre-passation d'une écriture de facture refusée par l'API (422, QG040), encours au plus égal aux factures émises, piste d'audit `GLB-AR`, seuils enregistrés puis désordre refusé (422), écrans relus ; 4/4 (approbateur ignoré, sans compte local) |
| 6. ROXGOLD | Fait en production le 21/12 | VT-2026-000003, concordance clients à zéro ; avoir CN-2026-0001 à confirmer |

Non-régression : 17 classes Java vertes (schéma, isolation, configuration des modules, grand livre, trésorerie, contrat OpenAPI).
V425 et V426 sont en production depuis le 22/12/2026 (accord du propriétaire, sauvegarde `supabase-prod-avant-v425-v426-20261222-0311.dump`) : registre 312, écritures inchangées (1 626, débit = crédit), garde QG040 active ; la recherche d'origine répond sur les 1 626 écritures (103 sans pièce de module restent contre-passables). Concordance clients et fournisseurs au grand livre : écart 0.

Avoir ROXGOLD CN-2026-0001 (750 000) : l'imputation demandée est impossible, la seule facture du client est soldée. Il reste un crédit client disponible.
