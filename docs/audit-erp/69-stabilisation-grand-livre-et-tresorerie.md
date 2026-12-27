# 69. Stabilisation du couple Trésorerie et Grand livre

27/12/2026. Branche `module/gl-tresorerie`, partie de `main` (V513). Suite des audits 37 et 53, sur le modèle des audits 67 et 68.
**État : D1 à D9 acceptées par le propriétaire le 27/12/2026, lots A à H développés (V514 à V519), pas en production.**
Demande ajoutée le même jour : « Prévoit des rapprochements automatiques aussi ». Voir § 7.

## 1. Méthode

- Lecture des fonctions de la base, des droits d'accès aux tables et des écrans.
- Essais avec un compte administrateur, sur une copie jetable de la société de démonstration. Chaque essai est annulé à la fin.
- Référence : guide officiel Sage 300 2023 « Bank Services », sections lues dans le texte (§ 4). Pages SAP non lues : aucun point n'est attribué à SAP.
- Production : non consultée. Le nombre de cas réels n'est donc pas connu.

La copie s'arrêtait à V496. V499 et V501 à V513 y ont été appliquées. V500 (fiabilité Maintenance) a échoué, faute des migrations
Maintenance dont elle dépend. Aucun essai de Trésorerie n'en dépend.

## 2. Ce qui est juste

- Chaque règlement, acompte ou remboursement crée son mouvement et son écriture BQ, sur le compte choisi.
- Le solde d'un compte est calculé, jamais saisi. Un compte mouvementé garde son compte général, sa devise et son ouverture.
- L'utilisateur ne peut pas écrire directement un mouvement.
- L'import refuse un relevé déséquilibré, une période déjà couverte ou une ligne déjà importée.
- L'annulation d'un mouvement manuel ou d'un virement contre-passe l'écriture, avec motif, une seule fois.
- La concordance à date avec le grand livre distingue la part en attente de transfert.

## 3. Anomalies

| N° | Gravité | Anomalie | Preuve |
|---|---|---|---|
| T11 | Forte | **Un virement qui règle plusieurs factures ne peut pas être rapproché.** Le règlement crée un mouvement par facture, la banque montre une seule ligne, et une ligne n'accepte qu'un mouvement. | Règlement de 584 100 sur deux factures : mouvements de 100 300 et 483 800, zéro rapprochement, zéro suggestion. |
| T12 | Forte | **Un compte en devise fausse les livres.** Les montants entrent sans conversion, dans les deux sens. | Compte en EUR : frais de 100 EUR écrits pour 100 XOF au grand livre. Encaissement de 100 300 XOF : solde de 100 300 EUR. |
| T13 | Forte | **Un rapprochement faux peut être validé.** Avec un droit de rapprochement, une écriture directe contourne tous les contrôles. | Banque 3 000 000, livre 3 111 000 : refusé par le bouton, accepté par écriture directe. Création directe « validée » avec 1 et 999 : acceptée. |
| T14 | Forte | **Un rapprochement validé n'est pas figé.** Ses lignes se détachent ensuite. | Ligne détachée après validation, sans refus. |
| T15 | Forte | **Une ligne se rattache à n'importe quel montant.** La base ne contrôle que le compte. | Ligne de 3 000 000 rattachée à un mouvement de 1 000 000. |
| T16 | Forte | **Un mouvement manuel peut toucher un compte client, sans toucher le client.** Même code pour les fournisseurs. L'écran propose ces comptes, y compris depuis une ligne de relevé. | Entrée de 50 000 en contrepartie du 411 : grand livre diminué de 50 000, dette du client inchangée. |
| T17 | Moyenne | **La base accepte un autre compte de trésorerie en contrepartie.** L'écran l'exclut, pas la fonction. | Sortie de 100 000 vers la caisse 571 : le 571 bouge, le solde de la caisse non. |
| T18 | Moyenne | **La caisse peut devenir négative.** Le seuil minimum alerte, il ne bloque pas. | Caisse de 500 000, dépense de 900 000 : solde de −400 000. |
| T19 | Moyenne | **La tolérance de montant mène à une impasse.** L'écart est accepté au rapprochement, puis rien ne permet de le comptabiliser. | Tolérance 500, ligne de −10 400 contre un mouvement de −10 000 : la ligne n'est plus ouverte, et l'écart de 400 reste sans explication. |
| T20 | Moyenne | **Un règlement annulé reste proposé au rapprochement.** V421 a corrigé ce cas pour les mouvements manuels seulement. | Règlement de 1 711 000 annulé : une autre ligne du même montant s'y rattache toute seule. |
| T21 | Moyenne | **Un mois se clôture sans rapprochement**, même avec un relevé importé et non traité. Seul un rapprochement en brouillon bloque. | Clôture de décembre acceptée, zéro rapprochement, une ligne ouverte. |
| T22 | Moyenne | **Relevés et clôtures sont modifiables directement** avec le droit correspondant. | Solde final d'un relevé remplacé par 777. Clôture de novembre créée avec un total de 5. |
| T23 | Moyenne | **Un mouvement n'a qu'une contrepartie et pas de TVA.** Des frais bancaires avec TVA demandent deux saisies. | Lecture de `record_treasury_movement`. |
| T24 | Moyenne | **Aucun écran de Trésorerie n'utilise le tableau commun**, et la liste des mouvements s'affiche d'un seul bloc. | `useGrid` : absent des sept fichiers, présent dans 37 autres. |
| T25 | Faible | La continuité des relevés n'est vérifiée qu'avec le relevé précédent. | Décembre ouvert à 500, puis novembre importé avec un solde final de 10 : accepté. |
| T26 | Faible | La Trésorerie n'a pas de tutoriel. | `docs/guides`. |

**À l'écran ou par appel direct ?** T14 et T15 passent aussi par l'écran : le bouton de détachement ne regarde pas la validation, et
« tout afficher » propose les mouvements de tous montants (lecture du code). T13, T17 et T22 demandent un appel direct avec un compte
habilité ; les boutons normaux ne les provoquent pas.

## 4. Comparaison avec Sage 300

| Point | Sage 300 (guide Bank Services 2023) | QERP |
|---|---|---|
| Remise de plusieurs règlements | Le dépôt porte un total, égal à celui du bordereau et de la ligne de banque (p. 39) | Un mouvement par facture (T11) |
| Écart sous la tolérance | Comptabilisé au compte d'écarts à la validation (p. 37) | Aucune issue (T19) |
| Écart au-dessus | Reporté en suspens au rapprochement suivant (p. 37, 55), ou passé en écart par l'utilisateur | Aucune issue (T19) |
| Règlement annulé | L'annulation se fait depuis la banque, avec motif et date (p. 22) | Dans le module d'origine, puis reste proposé (T20) |
| Virement entre devises | Deux montants, un par devise, avec cours modifiable (p. 20) | Refusé (T12) |
| Frais de virement | Saisis dans le virement, taxe comprise (p. 21) | Second mouvement à saisir (T23) |
| Écriture bancaire | Plusieurs lignes de répartition, taxes comprises | Une seule contrepartie (T23) |
| Lots de saisie | Écritures numérotées ; plusieurs se comptabilisent ensemble (p. 17). Aucun lot de saisie trouvé dans les sections lues | Aucun lot |

Je ne propose donc pas de lot de saisie en Trésorerie. Les règlements restent dans les lots Clients et Fournisseurs.

## 5. Décisions acceptées

| N° | Question | Proposition |
|---|---|---|
| D1 | Rapprochement groupé | Une ligne de banque accepte plusieurs mouvements, et un mouvement plusieurs lignes. Les règlements saisis ensemble sont proposés en un seul choix. |
| D2 | Comptes en devise | Le compte garde sa devise ; chaque mouvement porte aussi sa valeur en monnaie de la société, au cours du jour, modifiable. Virement entre devises avec deux montants. Écart de change aux comptes 676 et 776. |
| D3 | Écart de montant | Sous la tolérance, comptabilisé sur un compte d'écart choisi par la société. Au-dessus, refusé : la ligne reste ouverte. |
| D4 | Contrepartie 401 ou 411 | Refusée. L'écran ouvre le règlement ou l'acompte du tiers, prérempli avec la ligne de banque. |
| D5 | Caisse négative | Bloquée par défaut, à la date du mouvement. Réglable par société. |
| D6 | Rapprochement validé | Figé. Seul le dernier peut être rouvert, avec un droit dédié et un motif. |
| D7 | Clôture du mois sans rapprochement complet | Avertir par défaut, blocage réglable par société. Même règle que Clients et Fournisseurs. |
| D8 | Mouvement à plusieurs lignes | Plusieurs contreparties, avec code de TVA et section analytique. Frais saisis dans le virement. |
| D9 | Arrêté de caisse | Comptage par coupures, écart justifié et comptabilisé, procès-verbal imprimable. Ajout nouveau, pas une correction. |

## 6. Plan

| Lot | Contenu |
|---|---|
| A. Justesse et protections | T13, T14, T15, T16, T17, T18, T20, T22, T25 |
| B. Rapprochement groupé et écarts | T11, T19 |
| C. Clôture | T21, liste des anomalies à traiter |
| D. Comptes en devise | T12 |
| E. Mouvements à plusieurs lignes | T23 |
| F. Tableaux au standard | T24 : tri, filtres, colonnes, actions groupées, panneau de détail, dates et montants |
| G. Arrêté de caisse | D9, si accepté |
| H. Finition | Tests des trois niveaux, tutoriel (T26), mise à jour de ce dossier |

Le lot A passe en premier. Migrations à partir de V514, avec leur jumelle Supabase, leur route Java, leur écran et leurs tests.

**Risque principal :** `record_treasury_line` et `payment_treasury_line` servent aussi aux Clients, Fournisseurs, notes de frais, paie et
immobilisations. Un compte en monnaie de la société doit garder exactement les mêmes écritures qu'aujourd'hui.
**Avant toute mise en production :** compter les cas existants de T12, T15, T16, T17 et T18, avec l'accord du propriétaire. Aucune
correction automatique des données passées.

## 7. Livré

| Lot | Migration | Anomalies | Contenu |
|---|---|---|---|
| A | V514 | T13 à T18, T20, T22, T25 | Rapprochements, relevés et clôtures écrits par les seules fonctions. Rapprochement validé figé, réouverture du dernier avec motif (`treasury.reopen_recon`). Contreparties clients, fournisseurs et trésorerie refusées. Caisse jamais négative à sa date. |
| B | V515 | T11, T19 | Groupes de rapprochement (`bank_matches`), écart toléré comptabilisé. **Automatique** : à l'import, à chaque nouveau mouvement, et par un bouton pour tout le compte ; règlements saisis ensemble traités comme un seul choix. |
| C | V516 | T21 | Points de trésorerie à la clôture, niveau réglable (`close_control`). |
| D | V517 | T12 | Valeur en monnaie de la société sur chaque mouvement, virement entre devises, réévaluation directe en 676 / 776. |
| E | V518 | T23 | Mouvement à plusieurs contreparties, TVA et section par ligne, frais dans le virement, TVA dans les règles d'affectation. |
| F | aucune | T24 | Listes au tableau commun, pièces en panneau, règlement ou acompte prérempli depuis la ligne de banque. |
| G | V519 | D9 | Arrêtés de caisse `ARC-AAAA-####`, écart motivé et comptabilisé, procès-verbal. |
| H | aucune | T26 | `docs/guides/tutoriel-tresorerie.md`, parcours `153-tresorerie-complete`. |

**Règle du rapprochement automatique :** une ligne n'est rapprochée seule que si un seul candidat convient (montant, date, référence).
Deux cas possibles restent au choix de l'utilisateur. Une ligne détachée à la main n'est pas rapprochée de nouveau toute seule.

### Contrôles

- Écrans : 2 044 tests Vitest, contrôles de types et de style sans erreur.
- Parcours simulés : 895 réussis, un échec corrigé (réponse simulée des contreparties refusées). La démonstration Maintenance demande une vraie connexion et n'a pas été jouée.
- Sur site, base neuve en V519 : clients, fournisseurs, achats, ventes, stocks, comptabilité, budget, immobilisations, paie, notes de frais, projets, devises, trésorerie. Les parcours 95, 99 et 100 alimentent maintenant la caisse avant de payer en espèces.
- Défaut trouvé par le parcours : après un acompte, l'écran de rapprochement gardait l'ancien état. Corrigé pour tous les modules qui bougent l'argent.
- Java : 912 tests d'intégration et 66 tests unitaires. Huit échecs au premier passage, tous dans des données de test : cinq caisses vides (D5), deux listes de numérotation (`cash_count`), une clôture avec banque non rapprochée (D7). Adaptés et rejoués au vert.

### Reste à décider ou à faire

- Compter en production les cas de T12, T15, T16, T17 et T18 avant toute mise en production, avec l'accord du propriétaire.
- Réévaluation directe des comptes en devise (676 / 776) : à confirmer par l'expert-comptable.
- Le tutoriel existe en français seulement.

## 8. Source

- [Sage 300 2023, Bank Services User's Guide](https://docs.sage.com/docs/en/customer/300erp/2023/open/Sage300_BankServices_UserGuide.pdf)
