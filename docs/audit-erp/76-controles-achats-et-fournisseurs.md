# 76. Contrôles des achats et des factures fournisseurs

**État : 30/12/2026. V610 à V615 écrites, branche `module/achats-controles`, PR ouverte, pas en production.** Lot 1 du périmètre MVP Achats et fournisseurs. Base, API et écrans.

## Défauts prouvés, puis corrigés

Chaque défaut a été reproduit sur une base jetable à V577, avec un utilisateur ordinaire.

| Défaut | Correction |
|---|---|
| Une requête fabriquée déclare un autre auteur ; le vrai auteur approuve sa pièce | V610 : la base inscrit l'utilisateur connecté comme auteur (demande, commande, réception, facture) |
| Une personne porte une facture de 1 000 à 90 000, puis l'approuve | V610 : la base retient les modificateurs ; ils ne décident pas |
| Une nouvelle société n'a aucun contrôle tant qu'un écran Fournisseurs n'a pas été ouvert | V611 : réglages créés avec la société ; ligne absente = contrôles actifs |
| « Accepter » un écart n'a aucun effet | V612 : dérogation réelle, sur une facture précise |
| Une société coupe le double contrôle bancaire, puis vire vers un compte non validé | V613 : contrôle obligatoire pour les virements |
| Le mode de paiement par défaut n'est lu par personne | V614 : il s'applique au règlement et à l'avance sans mode |

## Règles

**Séparation des tâches (V610).** Réglage `approval_separation`, un pour les achats, un pour les factures :

| Valeur | Qui ne décide pas |
|---|---|
| `author_and_editors` (défaut) | L'auteur et toute personne qui a modifié la pièce, ses lignes ou ses sections |
| `author` | L'auteur seul (règle d'avant V610) |
| `none` | Personne : réservé aux sociétés d'une seule personne |

Soumettre une pièce ne fait pas un modificateur. « Enregistrer » depuis l'écran en fait un, même sans changement : l'écran remplace toutes les lignes. Un modificateur ancien, d'avant V610, n'est pas connu. Seul l'administrateur de la société change ce réglage, et le changement est inscrit au journal des autorisations : un comptable, qui approuve aussi, ne lève pas la règle qui le vise.

Limite connue : modifier une demande d'achat n'empêche pas d'approuver la commande qui en est issue. La demande a déjà été approuvée par un tiers. L'auteur d'une dérogation peut aussi approuver la facture.

**Dérogation (V612).** Droit `procurement.3wm`, motif obligatoire. Elle se donne avant la soumission, par une personne qui n'a ni saisi ni modifié la facture. Cette règle ne dépend pas du réglage ci-dessus. Elle lève le seul contrôle de quantité et de prix : la commande et la réception exigées le restent. Modifier la facture l'annule. Depuis une commande, « Accepter » vise sa facture en préparation. Sans facture, ou avec plusieurs, la base refuse et l'explique : on accepte alors facture par facture. Trace : `procurement_match_decisions.invoice_id`.

**Double contrôle bancaire (V613).** Exception décidée par le propriétaire à la règle « tout paramétrable ». Chèque, espèces et mobile money restent au choix. Le mode enregistré est un texte libre : tout mode inconnu, et des espèces tirées sur un compte bancaire, sont contrôlés comme un virement (avant V613, « wire » passait). Seul le propriétaire de la base peut couper le contrôle, pour un jeu d'essai.

**Rappel (V615).** L'auteur, et lui seul, remet en brouillon sa demande, sa commande ou sa facture soumise, avec un motif facultatif. Les accords déjà donnés tombent. Une pièce approuvée ne se rappelle pas : on annule la commande, ou on établit un avoir.

## Effets au déploiement

1. Une société sans réglages fournisseurs reçoit les valeurs par défaut : commande exigée et rapprochement actif.
2. Une société qui avait coupé le double contrôle des virements le retrouve actif.
3. Une petite équipe peut se bloquer : si l'un saisit, l'autre corrige, et qu'ils sont les seuls approbateurs, personne ne décide la pièce soumise. L'auteur la rappelle en brouillon (V615). Pour l'approuver, il faut encore une troisième personne habilitée, ou le réglage « auteur seul ».
4. Un mode par défaut déjà choisi dans Paramètres prend effet.

## Preuves

`ControlesAchatsFournisseursIT` (13 cas, écriture comptable comprise).

## Écrans

| Où | Ce qui change |
|---|---|
| Facture, demande, commande | L'auteur d'une pièce soumise voit « Rappeler en brouillon ». Une personne qui l'a modifiée ne voit plus « Approuver ». |
| Panneau d'une facture non soumise | « Accepter l'écart », avec motif, pour un tiers habilité au rapprochement. Le motif reste affiché dans l'en-tête. |
| Paramètres, onglets Approbation | « Qui ne peut pas approuver une pièce » : modifiable par l'administrateur seul, enregistré dès le choix. |
| Paramètres des achats, Contrôles et suivi | Double contrôle et virement cochés et verrouillés. |
| Avance fournisseur | Le mode de paiement par défaut est proposé. |

Réglages retirés, car sans effet : escompte et sa fenêtre (retour au lot 6), devise par défaut, onglets Numérotation et Notifications des fournisseurs, seuils et couleurs de délai des achats. Les colonnes et les routes de l'API restent en place.

Parcours : `20-achats`, `25-parametres-achats`, `30-fournisseurs`, rejoués sur une pile sur site neuve.
