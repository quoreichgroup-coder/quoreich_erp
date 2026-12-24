# 61. Grand livre + Notes de frais (24/12/2026)

Huitième couple de la règle « GL + un module auxiliaire », après Trésorerie (53), Clients (54), Fournisseurs (55),
Stocks (57), Ventes (58), Immobilisations (59) et Paie (60). Choix du propriétaire le 24/12/2026 :
« GL + Notes de frais ».

Périmètre : le lien entre les notes de frais et le grand livre (écriture de la note, remboursement, avances,
annulation, dates, période, concordance, lettrage, navigation note ↔ écriture). Le cycle d'approbation, la
politique de dépenses, les barèmes et les justificatifs ont leur audit (`22-notes-de-frais.md`) ; ils ne sont pas
refaits ici.

Références : SAP Travel Management / FI (PRFI et PRRW : transfert des frais en comptabilité avec simulation ; le
salarié est un compte de tiers, la dette se lettre ; une note comptabilisée se corrige par une note rectificative
qui contre-passe et remplace, jamais par une écriture manuelle ; avance = acompte au tiers, apurée par la note),
Sage 300 (lots de frais passés par la comptabilité fournisseurs, annulation du règlement puis de la pièce),
Sage X3 (notes de frais : validation comptable, extourne de la pièce, lettrage du compte salarié), SYSCOHADA
(comptes 421 personnel avances et acomptes, 422 personnel rémunérations dues, 4452 TVA récupérable sur achats ;
rattachement de la charge à l'exercice de la dépense ; intangibilité des écritures : toute correction par
contre-passation).

Méthode : fonctions lues dans une base construite par les migrations de `main` (`pg_get_functiondef`, 81601859),
puis essais dans des transactions annulées sur une société d'essai sur site où les parcours 80, 95, 99 et 100
avaient créé deux notes payées (NDF-2026-0001, NDF-2026-0002) et une avance imputée (AVS-2026-0001).
« Vérifié » = constaté par un essai. « Lu » = constaté dans le code seulement.

## 1. Constats

### Ce qui est conforme et à garder

- Une note ne se comptabilise qu'approuvée, par un droit distinct (`expenses.post`), et ne se rembourse que
  comptabilisée (`expenses.pay`). Les statuts et les montants ne s'écrivent que par les fonctions.
- Écriture de la note : charge par compte de catégorie et par section de projet, TVA par code, dette au compte du
  rôle `EXPENSE_PAYABLE`. Un rôle manquant refuse la comptabilisation (QG001), sans repli silencieux.
- Le remboursement impute d'abord les avances ouvertes du salarié, puis paie le reste par la trésorerie. La ligne
  de trésorerie porte l'écriture.
- Depuis V458, chaque ligne des comptes 422 et 4211 porte le salarié (vérifié : sept lignes sur sept).
- L'écriture d'une note, d'un remboursement ou d'une avance ne se contre-passe pas depuis le grand livre, et le
  mouvement de trésorerie ne s'annule pas depuis la Trésorerie : les deux renvoient au module (vérifié).
- La déclaration de TVA (V368) lit les notes comptabilisées. Les numéros `NDF-` et `AVS-` viennent du registre des
  numérotations (V340). L'onglet « Comptabilisation » des paramètres montre les rôles du module.

### Écarts

| N° | Sujet | Constat | Preuve | Poids |
|---|---|---|---|---|
| 1 | Aucune annulation | Une note comptabilisée, un remboursement, une avance versée ou une imputation d'avance ne peuvent être annulés par aucun chemin. Le grand livre répond « Annulez la pièce dans son module », la Trésorerie aussi, et le module répond « contre-passer l'écriture ». L'utilisateur tourne en rond ; une erreur de montant, de salarié ou de banque reste dans les comptes. Une note approuvée mais pas encore comptabilisée n'a pas non plus de retour : l'approbation ne se décide que sur une note soumise, l'annulation refuse une note approuvée, la modification n'est ouverte qu'au brouillon et au rejet | Vérifié (QG040, QG023, QG027) ; lu pour la note approuvée | Important |
| 2 | Aucune concordance | `gl_subledger_reconciliation` n'a aucune ligne pour les notes de frais. La dette envers les salariés (notes comptabilisées non remboursées) et les avances de frais ouvertes ne sont comparées à aucun compte. La ligne « Paie : net à payer » signale seulement « 5 ligne(s) hors paie » sur 422 | Vérifié | Important |
| 3 | Dates non contrôlées | Une note dont la dépense est du 20/12 se comptabilise au 15/11, et se rembourse au 01/11, avant sa propre comptabilisation. Seule la période fiscale est vérifiée. La charge et la TVA peuvent tomber dans le mauvais mois | Vérifié | Important |
| 4 | Date par défaut | La fonction et l'écran proposent la date du jour (champ modifiable), pas la date des dépenses. Une note de décembre comptabilisée en janvier charge janvier si personne ne change la date | Lu (fonction et écran) | Moyen |
| 5 | Pas de lettrage | Les rôles `EXPENSE_PAYABLE` et `EXPENSE_ADVANCE` sont à postes ouverts, mais aucune ligne n'est lettrée : note et remboursement, avance et imputation restent non rapprochés sur le compte | Vérifié (codes vides) | Moyen |
| 6 | Clôture | Aucun contrôle ne signale, à la clôture d'une période, les notes approuvées non comptabilisées dont les dépenses sont dans la période, ni les avances anciennes non apurées. La paie a ce contrôle depuis V456 ; la clôture du grand livre appelle le contrôle de la paie par son nom, sans point d'accroche commun aux autres modules | Lu | Moyen |
| 7 | Comptes non protégés | Le verrou QG026 (V105) compte les postes ouverts des clients, fournisseurs et articles : il ne connaît pas les notes ni les avances de frais, donc le compte du rôle `EXPENSE_PAYABLE` ou `EXPENSE_ADVANCE` peut être remplacé alors que des pièces sont ouvertes. Côté saisie manuelle, 422 n'est protégé que parce qu'il est aussi le compte de la paie et seulement si le réglage de la paie est actif (V457) ; 4211, compte du seul rôle des avances de frais, ne l'est jamais | Lu ; vérifié pour le mode de saisie « manuel » des deux comptes | Moyen |
| 8 | Numéro d'écriture | L'écriture de la note porte `JE-NDF-<horodatage>-<8 caractères>` : un numéro technique, sans le numéro de la note. Le numéro de pièce `OD-…` reste correct | Lu | Mineur |
| 9 | Remboursement partiel | Une note se rembourse en une fois. Pas de paiement partiel, pas de lot de remboursement de plusieurs notes | Lu | Mineur, à décider |
| 10 | Passage différé | Avec le passage au grand livre « à la demande » (V162), la note affiche « comptabilisée » alors que son écriture est en attente, et le remboursement est accepté | Vérifié pour les statuts ; effet sur le solde de trésorerie non vérifié | À confirmer |

### Écrans

| N° | Constat | Poids |
|---|---|---|
| 11 | Les six pages des notes de frais n'utilisent pas les catalogues de traduction : tout le texte est en dur, en français, avec le format `fr-FR` | Moyen |
| 12 | Aucun bouton d'annulation après la comptabilisation (conséquence du constat 1) | Important |
| 13 | Contrôle des notes de frais : retards d'approbation, notes en attente de comptabilisation ou de remboursement, journal des décisions. Il manque la concordance avec le grand livre et le contrôle avant clôture | Moyen |
| 14 | La fiche de la note montre le numéro de pièce de l'écriture et du remboursement. Les pièces d'imputation d'avance n'y figurent pas | Mineur |

## 2. Décisions demandées au propriétaire

| N° | Décision | Proposition |
|---|---|---|
| D1 | Annulation | Trois fonctions, chacune avec motif, droit propre et période ouverte : annuler le remboursement (contre-passe l'écriture et le mouvement de trésorerie, rend les avances imputées, la note revient à « comptabilisée ») ; annuler la comptabilisation (contre-passe l'écriture, la note revient à « rejetée » avec le motif : elle est alors modifiable et se soumet de nouveau à l'approbation) ; renvoyer de la même façon une note approuvée non comptabilisée ; annuler une avance non imputée. Refus si le mouvement de trésorerie est rapproché d'un relevé. Par une autre personne que celle qui a payé, réglage par société |
| D2 | Concordance | Deux lignes dans la concordance du grand livre : notes comptabilisées non remboursées face au compte de dette ; avances de frais ouvertes face au compte d'avances. Quand le compte est partagé avec la paie, la ligne isole les lignes d'origine « notes de frais » (cas à tester : l'essai n'a porté que sur des notes soldées) |
| D3 | Dates | Date de comptabilisation par défaut = date de la dernière dépense de la note. Refus d'une date antérieure à la dernière dépense, et d'un remboursement antérieur à la comptabilisation. Si la date des dépenses tombe dans une période fermée : premier jour de la première période ouverte, comme pour la paie (V457). Tolérance paramétrable par société |
| D4 | Lettrage | Lettrer la dette de la note avec son remboursement et ses imputations d'avance quand elles se soldent ; délettrer à l'annulation |
| D5 | Clôture | Contrôle à la clôture, niveau paramétrable (aucun, avertissement, blocage) : notes approuvées non comptabilisées de la période, avances non apurées depuis N jours |
| D6 | Comptes | Ajouter les deux rôles au verrou des comptes à postes ouverts. Réserver les comptes à la saisie automatique seulement s'ils ne sont pas partagés avec la paie ; sinon suivre le réglage de la paie |
| D7 | Écrans | Traduire les six pages. Boutons d'annulation par droit. Onglet de contrôle avec la concordance et le contrôle avant clôture |
| D8 | Hors périmètre proposé | Remboursement partiel et lot de remboursement (constat 9), comportement du passage différé (constat 10) : laissés tels quels, à reprendre sur demande |

## 3. Plan proposé (aucun code avant accord)

1. Migration 1 : D1 (annulations), D4 (lettrage et délettrage), D6 (verrou). Chaque nouvelle colonne d'écriture
   d'annulation entre au registre des pièces protégées (QG040). Tests d'intégration sur les trois
   annulations, le rapprochement bancaire bloquant, la seconde personne, le retour des avances.
2. Migration 2 : D2 (concordance), D3 (dates et tolérance), D5 (clôture). Tests sur un compte partagé avec la paie
   et sur un compte séparé.
3. API Java : nouvelles fonctions dans la liste autorisée du module, lectures de concordance et de clôture.
4. Écrans : D7, puis parcours 99 complété (annulation du remboursement, puis de la comptabilisation, concordance).
5. Tutoriel du propriétaire dans ce document.

Numéros de migration : la plage GL V450 à V459 est épuisée et V460 à V469 appartient à la Maintenance. Une
nouvelle plage doit être attribuée dans `COORDINATION-MIGRATIONS.md` avant d'écrire la première migration
(proposition : V470 à V479, première plage libre au-dessus de celle de la Maintenance).

## 4. Garde-fous

- Aucun déploiement en production sans accord nommé du propriétaire.
- Le calcul et le cycle d'approbation des notes ne changent pas.
- Les comptes partagés avec la paie gardent le comportement décidé à l'audit 60 (D7).
- Aucune écriture existante n'est modifiée : toute correction passe par une contre-passation.
- Le périmètre gelé n'est pas prononcé.
