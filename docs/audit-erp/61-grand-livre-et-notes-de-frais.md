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

## 5. Réalisation (24 décembre 2026)

Décisions D1 à D8 acceptées par le propriétaire le 24 décembre 2026. Plage de migrations V470 à V479 réservée au
grand livre ; V470 et V471 utilisées. Rien n'est déployé au nuage.

### V470 : annulations, lettrage, comptes (D1, D4, D6)

| Décision | Ce qui existe maintenant | Preuve |
|---|---|---|
| D1 | `expense_payment_cancel(note, motif, date)` : contre-passe le remboursement et son mouvement de trésorerie, rend les avances imputées, la note redevient « comptabilisée ». | `NotesDeFraisIT.annulationsEtLettrage`, `avancesAnnuleesEtComptes` |
| D1 | `expense_report_reopen(note, motif, date)` : note comptabilisée → écriture contre-passée, note « rejetée » avec le motif, modifiable et soumise de nouveau avec son numéro ; note approuvée → « rejetée » sans écriture. | `annulationsEtLettrage` |
| D1 | `expense_advance_cancel(avance, motif, date)` : avance ni imputée ni restituée seulement ; une avance annulée ne s'impute plus et ne se restitue plus. | `avancesAnnuleesEtComptes` |
| D1 | Droit propre `expenses.cancel` (administrateur, comptable ; catalogue 205 codes), motif obligatoire, période ouverte, date d'annulation jamais avant la pièce. | mêmes tests, `AuthorizationsApiIT` |
| D1 | Mouvement rapproché d'un relevé : annulation refusée (QG023). | `annulationsEtLettrage` |
| D1 | Autre personne que celle qui a payé : réglage `cancel_second_person`, actif par défaut. | `annulationsEtLettrage`, `avancesAnnuleesEtComptes` |
| D1 | Journal `expense_cancellations` en lecture seule (auteur de la note, ou droits `view_all`, `pay`, `cancel`). Les écritures d'annulation entrent au registre des pièces protégées (QG040). | `annulationsEtLettrage` |
| D4 | La dette d'une note soldée est lettrée avec son remboursement et ses imputations d'avance (`gl_letterings`, source `expense_auto`) ; délettrée à l'annulation ; une comptabilisation annulée est lettrée avec sa contre-passation. Réglage `auto_lettering`. | `annulationsEtLettrage`, `avancesAnnuleesEtComptes` |
| D6 | Le compte du rôle « notes de frais à rembourser » ou « avances de frais » ne se remplace pas tant qu'il porte un solde de notes de frais (QG026, suit `lock_control_accounts`). | `avancesAnnuleesEtComptes` |
| D6 | Réglage `reserve_gl_accounts` : écriture manuelle refusée (QG019) sur un compte propre aux notes de frais. Un compte partagé avec la paie suit le réglage de la paie. | `avancesAnnuleesEtComptes` |

### V471 : concordance, dates, clôture (D2, D3, D5)

| Décision | Ce qui existe maintenant | Preuve |
|---|---|---|
| D2 | `expense_ledger_reconciliation(date)` ajoute deux lignes à la concordance du grand livre : `EXP_PAYABLE` (notes comptabilisées non remboursées) et `EXP_ADVANCES` (avances non apurées). Désactivables (`RECON_EXP_PAYABLE`, `RECON_EXP_ADVANCES`). Sur un compte partagé avec la paie, seules les lignes des notes de frais sont lues. | écart 0 après chaque opération et chaque annulation dans les quatre tests |
| D3 | Comptabilisation refusée avant la dernière dépense (tolérance en jours, vide = contrôle désactivé) ; remboursement refusé avant la comptabilisation ; `expense_report_default_posting_date` propose la dernière dépense, ou le premier jour ouvert qui suit. | `datesEtCloture` |
| D5 | `expense_close_issues(période)` et étape 10 de la liste de clôture : notes approuvées non comptabilisées (comptent selon le niveau), notes non remboursées et avances anciennes (signalées). Niveau `off`, `info`, `warning`, `block` ; en blocage la clôture du grand livre est refusée. | `datesEtCloture` (clôture réellement tentée) |

### Écrans (D7)

- Transactions : « Annuler le remboursement », « Annuler la comptabilisation », « Renvoyer à l'auteur », « Annuler
  l'avance », chacun selon le droit `expenses.cancel`, avec motif et date. La date de comptabilisation est proposée
  par la base. Une avance annulée affiche sa date et son motif.
- Contrôle : concordance avec le grand livre à une date, contrôle avant la clôture d'une période, journal des
  annulations exportable.
- Paramètres : onglet « Grand livre » (cinq réglages et le niveau du contrôle).
- Grand livre → Paramètres → Contrôles : les deux concordances figurent dans la liste des contrôles désactivables.
- Les six pages lisent leurs textes dans le catalogue `expenses` (français et anglais).
- API sur site : `/api/v1/expenses/cancellations`, `/ledger-reconciliation`, `/close-issues`, et les trois annulations
  dans la liste des actions autorisées (`ExpensesProjectsGrcApiIT`).

### Parcours de bout en bout

Parcours `99-notes-de-frais` étendu et rejoué sur site le 24 décembre 2026 (pile locale à V471, société d'essai
neuve, avec les parcours 80 et 95 qu'il exige) : 8 réussis, aucun incident. Il comptabilise à la date proposée,
annule la comptabilisation avec motif, corrige et reprend le circuit, rembourse, constate le refus d'annulation par
celui qui a payé, puis lit sur l'écran Contrôle un écart de 0 sur les deux concordances et l'annulation au journal.
Le parcours n'a pas été joué au nuage : V470 et V471 n'y sont pas déployées.

### Faits constatés pendant la réalisation

- Dans le référentiel SYSCOHADA livré, 422 et 4211 servent aussi à la paie. Par défaut, la réservation des comptes
  suit donc le réglage de la paie (audit 60, D7). Le réglage des notes de frais n'agit que sur un compte propre.
- La société d'essai des tests n'avait aucune caisse : un remboursement en espèces n'y laissait aucun mouvement de
  trésorerie. Le test crée maintenant une caisse et vérifie le mouvement inverse.

### Limites connues

- Passage au grand livre « à la demande » : une pièce encore en attente s'annule sans contre-passation (elle est
  simplement annulée), testé par `annulationsEnAttenteDePassage`. Le lettrage automatique ne se fait pas pour une
  note dont les écritures étaient en attente au moment du remboursement : le comptable lettre à la main.
- Niveau « blocage » : le refus passe par la porte de clôture du grand livre. Si la société a désactivé le
  caractère bloquant de sa liste de clôture (Grand livre → Paramètres → Contrôles), aucune étape ne bloque, celle
  des notes de frais non plus. Le test couvre le réglage par défaut (liste bloquante).
- Passage « à la demande » : une pièce annulée sans contre-passation fausse la concordance demandée pour une date
  passée, située entre la pièce et son annulation. Sans effet à la date du jour.
- Parcours `100-projets` (note de frais imputée à un projet, barème, devise, avance) rejoué sur site le
  24 décembre 2026 sur une société neuve, après 80, 95 et 99 : réussi, sans retouche.
- Non vérifié : le chemin nuage (lectures par Supabase) n'a jamais tourné, V470 et V471 n'y étant pas déployées ;
  la suite Java complète, le build et les parcours simulés attendent la CI d'une demande de fusion.
- D8 reste hors périmètre : remboursement partiel ou par lot, virement différé.

## 6. Tutoriel du propriétaire

À jouer dans une société d'essai, avec deux personnes : A (administrateur) et B (approbateur des notes de frais).

1. **Régler la liaison.** Notes de frais → Paramètres → Grand livre. Laissez « Annulation par une autre personne »
   coché, choisissez le niveau du contrôle à la clôture, et une tolérance de date de 0 jour.
2. **Faire une note.** A saisit une note, la soumet. B l'approuve.
3. **Comptabiliser.** A ouvre la note. La date proposée est celle de la dernière dépense. « Comptabiliser ».
4. **Corriger une comptabilisation.** A ouvre la note, « Annuler la comptabilisation », saisit un motif. La note
   revient « rejetée ». A la corrige, la soumet, B l'approuve, A la comptabilise de nouveau.
5. **Rembourser, puis tenter d'annuler.** A rembourse en espèces. A clique « Annuler le remboursement » : refus,
   car A a payé. Une autre personne qui détient le droit « expenses.cancel » peut l'annuler.
6. **Contrôler.** Notes de frais → Contrôle. Les deux lignes de concordance affichent « Concorde » et un écart de 0.
   Le journal des annulations montre la pièce annulée, la contre-passation et le motif.
7. **Avant la clôture.** Même écran, carte « Contrôle avant la clôture » : choisissez le mois. Une note approuvée
   non comptabilisée y figure. En niveau « blocage », la clôture du grand livre est refusée tant qu'elle reste.
8. **Ce qui est refusé, et pourquoi.** Annuler un remboursement rapproché d'un relevé ; annuler une avance déjà
   imputée ; comptabiliser avant la dernière dépense ; rembourser avant la comptabilisation ; remplacer le compte
   de la dette tant qu'une note reste due ; contre-passer depuis le grand livre une écriture du module.
