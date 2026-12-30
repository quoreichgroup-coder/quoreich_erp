# 78. Solder une commande livrée en partie

**État : 30/12/2026. V618 écrite, branche locale `module/achats-solde-commande`, pas en production.** Lot 3 du périmètre MVP Achats et fournisseurs.

## Constat avant le lot

Une commande livrée en partie restait ouverte si le reste n'arrivait jamais. L'annulation est refusée dès qu'une réception est validée. Le reste comptait donc sans fin dans le suivi des livraisons, le stock prévu, le budget engagé, les projets et la maintenance.

## Comparaison

| Sujet | SAP | Sage X3 | QUOREICH (V618) |
|---|---|---|---|
| Niveau | Indicateur « livraison terminée » par poste | Solde par ligne ou par commande | Par ligne ; l'écran propose toutes les lignes en attente |
| Effet | Le reste n'est plus attendu ni engagé | Annule les engagements des lignes | Idem ; le reçu reste engagé jusqu'à la facture |
| Retour arrière | Possible | Selon les cas | Possible, avec motif |

Ces choix suivent le modèle SAP. Le propriétaire a demandé la clôture avec motif ; il n'a pas arrêté les détails ci-dessous.

## Règles

| Point | Règle |
|---|---|
| Droit | `procurement.followup`, celui du suivi des livraisons ; attribuable à tout rôle propre à la société |
| Motif | Obligatoire pour solder et pour rouvrir ; date, auteur et quantités dans `purchase_order_followup_log` |
| Quantité | `po_lines.quantity_closed` ; la quantité commandée, le total et la pièce imprimée ne changent pas |
| Statut | « Reçue » quand plus rien n'est attendu ; sinon la commande reste ouverte pour ses autres lignes |
| Rien de reçu | Refusé : la commande s'annule |
| Facture | Le reçu reste facturable, jamais au-delà |
| Réception tardive | Refusée ; il faut rouvrir le reliquat |
| Retour avec remplacement | Seule la quantité à remplacer redevient attendue |
| Réouverture et budget | Refusée en mode bloquant si le budget libéré a servi ailleurs |
| Demande d'achat | Elle reste convertie. Un besoin encore réel se saisit dans une nouvelle demande |
| Maintenance | La pièce soldée redevient « à demander » sur l'ordre de travail |

## Lecteurs du reste

`po_line_open(ligne)` donne le reste à recevoir. `qerp_module_internal.po_closed_amount(commande, section)` donne la part soldée en valeur. **Un nouveau calcul du reste ou de l'engagé doit en tenir compte.**

Corrigé aussi : l'onglet « Suivi des livraisons » gardait l'ancien reste après une réception, jusqu'au rechargement de la page.

## Essais

`SoldeCommandeFournisseurIT`, `MaintenanceDisponibilitePiecesIT`, parcours `20-achats`.
