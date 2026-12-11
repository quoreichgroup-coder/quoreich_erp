# 42 — Achats et fournisseurs : audit et périmètre du MVP

Date : 8 décembre 2026. Code examiné : branche `module/achats-tec` (2f3a92b), avec les PR #23 et #26, qui ne sont pas encore fusionnées. Pages examinées : Approvisionnement (6), Comptes fournisseurs (6) et Fournisseurs.

## 1. Conclusion

**Le processus d'achat fonctionne de bout en bout. Le module n'est pas encore prêt pour un pilote.** La demande, la commande, la réception, la facture, l'approbation, la comptabilisation et le règlement sont contrôlés par la base et testés. En revanche, trois écrans de pilotage montrent des informations fausses ou vides, et la reprise des factures en cours d'un nouveau client n'existe pas.

Recommandation : garder dans le MVP le cycle d'achat complet, corriger les cinq points bloquants (section 3), puis laisser les fonctions avancées activables au choix.

## 2. Ce qui fonctionne

Preuves : tous les tests d'intégration de la base et de l'API sont verts dans la CI de la PR #23 (8 décembre). « Parcours » désigne un essai complet à l'écran par un navigateur.

| Fonction | État | Preuve |
|---|---|---|
| Fiche fournisseur, double contrôle du RIB | Fonctionne | Parcours 10, `FicheFournisseurEtSuiviIT` |
| Demande d'achat, approbation par niveaux, conversion en commande | Fonctionne | Parcours 20 (rejoué sur site le 8 décembre) |
| Commande, réception partielle ou totale, refus du dépassement | Fonctionne | Parcours 20 |
| Réception de services et d'articles non stockés | Fonctionne | Parcours 106 |
| Facture à lignes, rapprochement commande / réception / facture, approbation | Fonctionne | Parcours 30, `FacturesFournisseursLignesIT` |
| Comptabilisation : achats, TVA, fournisseurs, 408 en option | Fonctionne | `ComptabilisationFournisseursIT` |
| Règlement par fournisseur, annulation motivée, avances, avoirs, retours | Fonctionne | Parcours 30, `RetoursEtAvoirsFournisseursIT` |
| Retenue à la source paramétrable | Fonctionne ; taux à saisir et à valider | `RetenuesParametrablesIT` |
| Devises, cours BCEAO, écarts de change | Fonctionne | `DevisesAchatsIT` |
| Demandes de prix et comparatif | Fonctionne | Parcours 105 |
| Commandes import, dossier, frais d'approche, droits estimés, coût de revient | Fonctionne sur site ; pas déployé sur le nuage dans sa dernière version | Parcours 103 (rejoué sur site le 8 décembre) |
| Impression des pièces et affichage de 320 à 1440 px | Fonctionne | 80 tests sur 80 le 8 décembre |

Les parcours nuage ont été rejoués pour la dernière fois le 4 décembre (16 sur 16), avant les commandes import.

## 3. Défauts à corriger avant un pilote

Gravité : **bloquant** = l'utilisateur peut prendre une mauvaise décision ou ne peut pas démarrer.
Effort : S = jusqu'à 1 semaine, M = 2 à 4 semaines. Ce sont des ordres de grandeur, à confirmer.

| N° | Défaut | Conséquence | Gravité | Effort |
|---|---|---|---|---|
| A1 | **Balance âgée fournisseurs à zéro.** L'écran attend des colonnes par fournisseur (`bucket_0_30`, `total_outstanding`) que la vue ne fournit pas : elle donne une ligne par facture. Vérifié à l'écran : une dette de 2 540 000 s'affiche « 0 ». La vue compte aussi les factures non approuvées. | Le rapport le plus demandé par un DAF est faux | Bloquant | S |
| A2 | **Planification des paiements : trésorerie inventée.** « Trésorerie disponible » vaut toujours 18 500 000, écrit dans le code. Le mode de paiement affiché est toujours « Wire Transfer ». Les brouillons sont comptés. Déplacer une ligne ne fait rien. | Décision de paiement prise sur un montant fictif | Bloquant | S |
| A3 | **Reprise des factures en cours absente.** L'import crée des brouillons ordinaires : ils passent par l'approbation, qui comptabilise une nouvelle charge. Avec le réglage par défaut « commande obligatoire », ils sont même refusés. | Un nouveau client ne peut pas reprendre ses dettes fournisseurs sans fausser ses charges | Bloquant | M |
| A4 | **Pas de délégation d'approbation.** Aucun remplaçant en cas d'absence. | Les achats s'arrêtent si l'approbateur est absent | Bloquant | M |
| A5 | **Pas de droit de consultation** (`ap.view`, `procurement.view`). Décision AUD-01 approuvée le 26 novembre, pas réalisée pour ce module. | Impossible de donner un accès en lecture seule maîtrisé | Bloquant | M, commun à tous les modules |
| A6 | Piste d'audit des comptes fournisseurs toujours vide : l'écran cherche les lots « AP… » alors qu'ils s'appellent « GLB-AP-… ». Vérifié en base locale : 0 ligne trouvée sur 488. | Contrôle affiché mais inutilisable. Les données existent : la piste du grand livre les montre | Important | S |
| A7 | « Performance fournisseurs » calcule le délai de paiement jusqu'à aujourd'hui, pas jusqu'à la date du paiement. | Toute facture ancienne paraît payée en retard | Important | S |
| A8 | Réglages sans effet : escompte et sa fenêtre, mode de paiement par défaut, activation des modes de paiement, devise par défaut, numérotation, notifications. Le règlement propose toujours la même liste de quatre modes. | L'utilisateur croit avoir paramétré quelque chose | Important | S pour les retirer, M pour les réaliser |
| A9 | Onglet « Analyse par poste » vide : il renvoie à un réglage qui n'existe pas sous ce nom. Prévision des paiements groupée par semaine sans l'année. | Rapport absent ou mal trié | Important | S |
| A10 | Le numéro de facture est prérempli avec un code inventé (« BILL-… ») au lieu d'attendre la référence du fournisseur. | Le contrôle des doublons ne protège plus si l'utilisateur garde ce code | Important | S |
| A11 | Les listes de fournisseurs, de factures et de commandes sont lues en une seule page sur le nuage. Supabase limite une lecture à 1 000 lignes par défaut ; le réglage du projet n'a pas été vérifié. | Totaux et rapports incomplets pour un client volumineux | Important | S |
| A12 | L'ordre des lignes d'une demande d'achat n'est pas garanti dans la demande de prix. | Lignes mélangées pour l'acheteur | Mineur | S |

### Livraison

| N° | Point ouvert | État |
|---|---|---|
| L1 | PR #23 : un test d'impression des ventes échoue à 375 px, et deux tests du grand livre sont instables | Test instable : la même suite est verte sur la PR #26, qui contient tout le code de la #23. À relancer, puis à stabiliser |
| L2 | PR #26 : le premier écran dépasse son plafond de 0,3 Ko (278,6 pour 278,3) | À corriger dans cette PR |
| L3 | V186, V187, V188, V204 et V205 ne sont pas sur le nuage | Votre accord est nécessaire |
| L4 | Un complément sur les factures (échéance et lignes reprises sans ressaisie) est dans le dossier principal, pas encore committé | À intégrer avant la recette |

## 4. Comparaison avec le marché

Cette comparaison vient de la connaissance des produits. Leur documentation n'a pas été relue pour cet audit.

| Besoin | SAP, Sage, Odoo | QERP |
|---|---|---|
| Rapprochement à trois, approbation par seuils | Oui | Oui |
| Frais d'approche et coût de revient | Oui, souvent par module ou complément | Oui, avec droits UEMOA estimés |
| Proposition de paiement groupée et fichier bancaire | Oui | Non : un règlement par fournisseur |
| Envoi de la commande par e-mail | Oui | Non : PDF à joindre soi-même |
| Relevé de compte fournisseur et lettrage | Oui | Non, alors qu'ils existent côté clients |
| Échéances multiples sur une facture | Oui | Non : une seule échéance |
| Contrats-cadres, évaluation des fournisseurs | Oui | Non |
| Lecture automatique des factures reçues | Oui, souvent en option | Non |

## 5. Périmètre proposé pour le MVP

Remplissez la colonne « Votre décision » : **MVP**, **Option** (livré mais désactivé par défaut), **Plus tard** ou **Non**.

### Dans le MVP

| N° | Fonction | Reste à faire | Proposition | Votre décision |
|---|---|---|---|---|
| P1 | Fournisseurs et double contrôle du RIB | Rien | MVP | |
| P2 | Demande → commande → réception, services compris | Rien | MVP | |
| P3 | Facture → approbation → comptabilisation | A10 | MVP | |
| P4 | Règlements, annulations, avances, avoirs, retours | Rien | MVP | |
| P5 | Retenue à la source | Taux validés par un expert-comptable | MVP | |
| P6 | Balance âgée, planification des paiements, piste d'audit | A1, A2, A6, A7, A9 | MVP | |
| P7 | Reprise des fournisseurs et des factures en cours | A3 | MVP | |
| P8 | Délégation d'approbation | A4 | MVP | |
| P9 | Droits de consultation | A5 | MVP | |
| P10 | Impression et pièces jointes | Déploiement L3 | MVP | |
| P11 | Relevé de compte fournisseur imprimable | À développer (S) ; modèle existant côté clients | MVP | |
| P12 (ex-O1) | Commandes import et dossiers d'import | L2, L3 ; barèmes douaniers à valider avec un transitaire | MVP | **MVP**, 8 décembre 2026 |
| P13 (ex-O2) | Devises et écarts de change | Comptes à valider par un expert-comptable | MVP | **MVP**, 8 décembre 2026 |
| P14 | Réglages internationaux communs aux achats et aux ventes, export compris | À développer ; conception : `docs/superpowers/specs/2026-12-08-commerce-international-design.md` | MVP | **MVP**, approche B, 8 décembre 2026 |

### Livré, activable selon le client

| N° | Fonction | Reste à faire | Proposition | Votre décision |
|---|---|---|---|---|
| O3 | Demandes de prix et comparatif | A12 | Option | |
| O4 | Réapprovisionnement automatique | Rien | Option | |
| O5 | Factures non parvenues (408) | Choix de l'expert-comptable du client | Option | |
| O6 | Contrôle budgétaire des achats | Rien | Option | |

### Après le MVP

| N° | Fonction | Effort | Proposition | Votre décision |
|---|---|---|---|---|
| T1 | Proposition de paiement groupée et fichier de virement | M | Plus tard, première priorité | |
| T2 | Envoi de la commande par e-mail | S à M | Plus tard | |
| T3 | Lettrage fournisseurs | M | Plus tard | |
| T4 | Échéances multiples et escompte | M | Plus tard | |
| T5 | Suivi automatique des conteneurs par un prestataire | M, prestataire à choisir | Plus tard | |
| T6 | Droits de douane calculés ligne par ligne | M | Plus tard | |
| T7 | Contrats-cadres et évaluation des fournisseurs | M | Plus tard | |
| T8 | Lecture automatique des factures | M, avec la gouvernance de l'IA | Plus tard | |

## 6. Vos décisions

| N° | Question | Recommandation | Votre décision |
|---|---|---|---|
| D1 | Le premier client pilote importe-t-il ? | Si oui, O1 et O2 passent dans le MVP | **Oui** : fournisseurs et clients internationaux dans le MVP (8 décembre 2026) |
| D2 | Réglages sans effet (A8) : les retirer ou les réaliser ? | Retirer escompte, numérotation et notifications ; réaliser les modes de paiement | |
| D3 | La délégation est-elle exigée dès le pilote ? | Oui : c'était déjà le reste à faire du périmètre MVP du 26 novembre | |
| D4 | Reprise : factures en cours une par une, ou un solde global par fournisseur ? | Une par une, sinon la balance âgée et les échéances sont perdues | |
| D5 | Paiement groupé (T1) : avant ou après le pilote ? | Après, sauf si le pilote règle plus d'une trentaine de fournisseurs par échéance. Ce seuil est une estimation | |

## 7. Ordre de travail proposé

1. Finir la livraison : CI des PR #23 et #26, puis fusion et déploiement avec votre accord (L1 à L4).
2. Corriger les écrans faux : A1, A2, A6, A7, A9, A10, A11.
3. Retirer ou réaliser les réglages sans effet (A8), selon D2.
4. Développer la reprise des factures (A3), puis la délégation (A4) et les droits de consultation (A5).
5. Ajouter le relevé fournisseur (P11), puis rejouer tous les parcours, sur le nuage et sur site.
6. Faire la recette avec les données du pilote et un expert-comptable.

## 8. Critères de sortie du MVP pour ce module

- La balance âgée est égale au solde des comptes fournisseurs du grand livre à la même date. Les avances et les écarts sont expliqués.
- Aucun montant affiché n'est écrit dans le code, et chaque réglage visible a un effet.
- Un approbateur absent est remplacé sans donner son mot de passe, et la trace le montre.
- Les factures en cours du pilote sont reprises sans créer de nouvelle charge.
- Les parcours 10, 20, 25, 30, 102, 103 et 106 sont verts sur le nuage et sur site. Le parcours 105 l'est aussi si cette option est retenue.

## 9. Limites de cet audit

- A1 et A2 ont été vérifiés à l'écran avec une session simulée et des lignes au format réel de la base. A6 a été vérifié en base locale. Les autres défauts viennent de la lecture du code.
- Aucun test de charge et aucun test d'intrusion n'ont été faits.
- Les taux, les barèmes douaniers et les comptes proposés ne sont pas validés par un professionnel.
