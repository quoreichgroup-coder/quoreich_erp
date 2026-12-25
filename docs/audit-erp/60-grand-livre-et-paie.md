# 60. Grand livre + Paie (23/12/2026)

Septième couple auxiliaire de la règle « GL + un module auxiliaire », après Trésorerie (audit 53), Clients (54),
Fournisseurs (55), Stocks (57), Ventes (58) et Immobilisations (59). Choix du propriétaire le 23/12/2026 :
« GL + Paie ».

Périmètre : le lien entre la paie et le grand livre (écriture du cycle, paiement des salaires, avances, annulation,
période, concordance, navigation cycle ↔ écriture). Le module RH / Paie a ses audits et son gel de périmètre
(`docs/roadmap-paie-rh.md`, `docs/impove/MVP_PAI_ET_RH/`) ; ils ne sont pas refaits ici. Le MVP RH / Paie est accepté
par le propriétaire depuis le 19/12/2026 : aucun constat ci-dessous ne remet en cause le calcul de la paie.

Références : SAP HCM / FI (PC00_M99_CIPE : transfert de la paie en comptabilité avec simulation, pièce par cycle ;
comptes de salaires à payer non mouvementables à la main ; PC00_M99_CIPC : contrôle d'exhaustivité du transfert ;
F110 / préprogramme DME pour le paiement ; annulation d'un transfert seulement tant que le paiement n'est pas parti ;
comptes de tiers 3e partie pour les organismes), Sage 300 Payroll (GL Integration, Payroll Register, Check
Reconciliation), Sage X3 (écriture de paie par période, rapprochement journal de paie / balance), SYSCOHADA (comptes
42 personnel, 43 organismes sociaux, 447 impôts retenus à la source, 66 charges de personnel ; rattachement des
charges à l'exercice ; notes 18 et 27).

## 1. Constats

« Lu » = établi par lecture du SQL ou du code le 23/12/2026. « Vérifié » = relu une seconde fois par la session
principale. Un constat « Lu » reste à prouver par un test d'intégration avant correction. La production n'a pas été
lue pour cet audit.

### Ce qui est conforme et à garder

- Une écriture par cycle, journal PA, datée du jour de paie, par compte de rubrique sinon par rôle, avec la section
  analytique du salarié sur les charges ; un compte manquant refuse l'opération (QG001), sans repli silencieux
  (`V214`, `V98`).
- Aperçu serveur partagé avec la comptabilisation (`preview_payroll_posting`, `PaiePostingPreviewIT`).
- Net à payer par salarié sur la ligne d'écriture (`journal_lines.employee_id`) et solde dû par salarié
  (`payroll_employee_payable_balances`).
- Paiement des salaires par lot, approuvé par une autre personne, écriture BQ et mouvement de trésorerie liés.
- Contre-passation avec droit, motif et date ; régularisation par cycle séparé.
- Le grand livre reconnaît les pièces de paie (`journal_entry_document`, V454).
- Écrans traduits (espace `hr`, 1 828 clés), toutes les routes déclarées prêtes, chaque hook a sa branche API.

### Écarts

| N° | Sujet | Constat | État |
|---|---|---|---|
| 1 | Annulation d'un cycle payé | `reverse_payroll_run` (V151:287-317) ne regarde ni les lots ni les lignes de paiement. Un cycle dont les salaires sont payés, ou dont un lot est envoyé à la banque, peut être contrepassé ; le lot reste payable. Le 422 passe débiteur par salarié et un nouveau cycle de la même période est admis : les salariés peuvent être payés deux fois | Vérifié, bloquant |
| 2 | Paiement de salaire sans annulation | Un paiement enregistré ne s'annule nulle part : la paie n'annule que les lots brouillon ou approuvés (V154:303), la trésorerie refuse cette source (V421:82), le grand livre refuse une écriture liée à une pièce (V425). Une erreur de salarié, de date ou de compte est définitive | Lu, important |
| 3 | Concordance | `gl_subledger_reconciliation` n'a aucune zone de paie : ni net à payer (422), ni avances au personnel (4211), ni organismes (431), ni impôt (447). Les contrôles du grand livre ignorent la paie. Les briques existent (soldes par salarié, avances, déclaration, `posting_role_accounts`) | Lu, important (lot 5 de la feuille de route RH, ouvert) |
| 4 | Clôture sans contrôle de paie | Aucune étape de paie dans `gl_close_checklist`, aucun garde sur `period_locks`. Un mois ou un exercice se clôt avec un cycle brouillon ou approuvé non comptabilisé, une régularisation en attente ou un net impayé | Lu, important |
| 5 | Rattachement à la période | L'écriture est datée du jour de paie (V214:129) et le verrou PAYROLL teste le jour de paie, pas la période travaillée (V330:144). La paie de novembre payée le 5 décembre est une charge de décembre ; clôturer la paie de novembre n'empêche pas un cycle « 2026-11 » daté de décembre. Aucune écriture de charge à payer | Vérifié, décision comptable |
| 6 | Organismes et impôt | Rien ne règle ni ne suit 431 et 447 : ces comptes ne font que croître, sauf écriture manuelle sans lien avec une pièce. La déclaration lit aussi les cycles approuvés non comptabilisés (V185:203) : ses totaux peuvent différer du grand livre | Lu, important (formats déclaratifs reportés ; le lien comptable ne l'est pas) |
| 7 | Comptes de paie non protégés | 422, 431, 447 acceptent les écritures manuelles ; leur affectation (rôles) peut changer alors que des soldes sont ouverts, et le solde par salarié ne lit que les comptes actuels du rôle (V185:20). Seul le rôle des avances est figé (V219:71) | Lu, décision |
| 8 | Comptes partagés avec les notes de frais | Par défaut 422 sert au net à payer et aux notes de frais à payer, 4211 aux avances sur frais et aux avances sur salaire. Les lignes de notes de frais n'ont pas de salarié : dans « Soldes dus par salarié » elles tombent sous « Écritures antérieures non ventilées » | Lu, décision |
| 9 | Écriture de contre-passation non protégée | `journal_entry_document` liste l'écriture du cycle, pas `reversal_entry_id` (cycle et avance). Depuis le grand livre, on peut contrepasser la contre-passation : la charge revient alors que le cycle reste « contrepassé » | Lu, à prouver |
| 10 | Dates de contre-passation | À la contre-passation, la période de paie testée est celle du jour de paie d'origine : mois clos = cycle impossible à contrepasser, même daté d'aujourd'hui. La date de contre-passation peut précéder le jour de paie. Paiements et avances ne testent que la période de trésorerie | Lu |
| 11 | Avances sur salaire | Ni le versement ni la récupération ne portent le salarié sur la ligne d'écriture : 4211 ne s'analyse pas par salarié depuis le grand livre. L'annulation d'une avance ne vérifie pas le rapprochement bancaire | Lu, mineur |
| 12 | Net négatif | Un net négatif débite 422 par salarié mais aucun lot ne le reprend et rien ne le solde | Lu, mineur |
| 13 | Axe analytique obligatoire | `enforce_analytics` ne contrôle pas la source `payroll` : un salarié sans section passe des charges 66x sans section même si l'axe est obligatoire | Lu, décision (même constat que 59-10) |
| 14 | Devise de paie | Aucune comparaison entre la devise de paie et la devise de tenue : une règle de paie dans une autre devise entrerait ses montants tels quels dans le grand livre | Lu, à confirmer |
| 15 | Variables de paie sur site | L'onglet « Variables » d'un cycle appelle trois routes API absentes (`/preparation`, `/variables/preview`, `/variables/batch`) : ni dans `HrController`, ni dans le contrat OpenAPI. Le nuage n'est pas touché. Aucun parcours n'ouvre cet onglet | Vérifié, bloquant sur site |
| 16 | Refus comptables masqués sur site | `HrController` ne restitue le message de la base que pour QG028 : un compte manquant (QG001) ou une période close (QG003) devient « Opération RH/Paie impossible dans l'état actuel » | Lu |
| 17 | Du cycle à son écriture | `journal_entry_id` et `reversal_entry_id` sont chargés mais aucun écran ne montre le numéro de pièce ni n'ouvre l'écriture. Après comptabilisation, l'onglet « Aperçu écriture » montre toujours un aperçu | Lu |
| 18 | Onglet « Comptabilisation » | Les transactions RH n'ont pas d'onglet listant les écritures du module (paie, paiements, avances, contre-passations) | Lu |
| 19 | Paiement à l'écran | Le lot ne montre ni l'écriture ni le mouvement de trésorerie ; l'avance payée affiche l'identifiant brut de l'écriture et des dates brutes | Lu |
| 20 | Contrôle RH | `/hr/control` reconstruit une écriture à cinq lignes dans le navigateur à partir des totaux, avec un modèle différent de celui du serveur, brouillons compris. L'indicateur « écart DR/CR » ne dit rien du grand livre. Le récapitulatif PDF du cycle a le même défaut | Lu, important |
| 21 | Statut « contrepassé » | Affiché « Brouillon » dans les transactions RH, absent du filtre des cycles, non compté au contrôle, mal placé dans la frise du cycle | Vérifié |
| 22 | Écrans non rafraîchis | Comptabiliser ou contrepasser ne rafraîchit que `journal-entries`. Les paiements invalident `treasury-movements`, clé qu'aucune lecture ne définit. Manquent : transactions et lots du grand livre, concordance, mouvements et comptes de trésorerie, soldes dus, registre, déclarations | Lu |
| 23 | Rapports | Pas de livre de paie (une ligne par salarié, une colonne par rubrique), pas de charges par compte ni par section, pas de lien d'une ligne vers le cycle ou l'écriture | Lu |
| 24 | Précontrôle | Les anomalies du précontrôle n'apparaissent que dans un message fugitif ; la route qui les liste n'est pas appelée | Lu, mineur |
| 25 | Textes | Dans des pages déclarées traduites : confirmations en français codé en dur, codes bruts (statut, type de compte, rôles), noms de fonctions SQL affichés, « Reporting paie », `window.prompt` pour les motifs, montants figés en format français (`maskAmount`) | Lu, mineur |
| 26 | Doublon d'écran | « Saisie de paie » est une copie appauvrie de « Cycles de paie », avec un second dialogue de création | Lu, mineur |
| 27 | Tests | Aucun test ni parcours ne couvre la concordance, la clôture avec un cycle ouvert, l'annulation d'un cycle payé ou l'ouverture de l'écriture d'un cycle. Le parcours 95 ne vérifie que le message de succès | Lu |

Hors couple, signalés : provisions pour congés et treizième mois, prêts (rien ne passe au grand livre ; « prêts
complexes » est reporté par le gel RH), lettrage de 422 (remplacé par le solde par salarié).

## 2. Décisions demandées au propriétaire

- **D1. Annulation d'un cycle payé (constat 1).** Proposition (SAP : un transfert ne s'annule plus une fois le
  paiement parti) : refuser la contre-passation d'un cycle dont une ligne est payée ou dont un lot est approuvé ou
  envoyé ; il faut d'abord annuler le lot ou le paiement, sinon passer par une régularisation. Variante : autoriser
  et laisser le trop-payé au débit du 422 par salarié.
- **D2. Annulation d'un paiement de salaire (constat 2).** Proposition : fonction d'annulation d'une ligne payée,
  avec motif et droit `hr.payroll_payment_approve`, par une autre personne que celle qui a enregistré le paiement,
  période de trésorerie ouverte, refusée si le mouvement est rapproché avec un relevé ; l'écriture et le mouvement
  sont contrepassés ensemble, la ligne redevient payable.
- **D3. Concordance (constat 3).** Proposition : quatre lignes dans la concordance du grand livre et la même vue dans
  RH → Contrôle : net à payer (soldes par salarié contre 422), avances au personnel (avances ouvertes contre 4211),
  organismes sociaux et impôt (cumul des cycles comptabilisés moins les règlements contre 431 et 447). Les deux
  dernières restent en « information » tant que D6 n'est pas réalisé.
- **D4. Paie à la clôture (constat 4).** Proposition : étape « Paie » dans le cockpit de clôture (cycle non
  comptabilisé, mois sans cycle alors que des salariés sont actifs, net impayé), en « info », « avertissement » ou
  « bloquant » selon un réglage société, comme les Ventes et les Immobilisations. Par défaut : avertissement.
- **D5. Rattachement de la charge (constat 5).** Trois voies : (a) garder le jour de paie (situation actuelle) ;
  (b) dater l'écriture du dernier jour de la période travaillée et faire porter le verrou de paie sur cette période ;
  (c) réglage société entre les deux. Proposition : (c), valeur par défaut (b), à confirmer par l'expert-comptable :
  le SYSCOHADA rattache la charge à l'exercice du travail.
- **D6. Règlement des organismes et de l'impôt (constat 6).** Proposition : « Règlement d'une déclaration » depuis
  l'écran des déclarations (organisme ou impôt, période, compte de trésorerie), qui solde 431 ou 447 par une
  écriture BQ liée à la déclaration ; la déclaration ne lit plus que les cycles comptabilisés. Variante : reporter
  au module RH et, dans ce couple, n'afficher que l'écart en concordance.
- **D7. Comptes de paie (constats 7 et 8).** Proposition : (a) réglage société « comptes de paie réservés au
  module », désactivé par défaut, comme pour les immobilisations ; (b) affectation de 422, 431, 447 figée tant qu'un
  solde est ouvert ; (c) pour les notes de frais, conserver les comptes communs par défaut mais porter le salarié
  sur leurs lignes, pour que le solde par salarié soit exact. Variante pour (c) : comptes distincts par défaut.
- **D8. Axe analytique obligatoire (constat 13).** Proposition : le précontrôle du cycle signale le salarié sans
  section lorsque l'axe est obligatoire sur un compte de charge de paie, et bloque l'approbation.

## 3. Plan proposé (aucun code avant accord)

1. Tests d'abord : un test d'intégration qui reproduit les constats 1, 9, 10 et 14, et un qui pose la concordance
   attendue (constat 3). Ils décident de ce qui est corrigé.
2. Migration V456 (plage GL V450–V459), jumelle Supabase, lectures et garde-fous du grand livre : concordance (D3),
   étape de clôture (D4), `journal_entry_document` complété (9), contrôle de devise (14).
3. Migration V457 pour ce qui modifie le comportement de la paie, selon les décisions : D1, D2, D5, D7, D8,
   constats 10, 11 et 12. D6 dans une migration V458 séparée s'il est retenu.
4. API Java : routes de préparation des variables (15), restitution des refus comptables (16), nouvelles lectures
   et annulation de paiement ; contrat OpenAPI régénéré.
5. Écrans : pièce et lien vers l'écriture sur le cycle, le lot et l'avance (17, 19) ; onglet « Comptabilisation »
   des transactions RH (18) ; contrôle RH refait sur les données du serveur avec la concordance (20) ; statut
   « contrepassé » partout (21) ; rafraîchissement du grand livre et de la trésorerie (22) ; livre de paie et
   charges par compte et par section (23) ; liste des anomalies du précontrôle (24) ; textes (25).
6. Parcours : le parcours 95 complété (écriture ouverte depuis le cycle, paiement, concordance, annulation refusée
   d'un cycle payé) et l'onglet « Variables » ouvert sur site.
7. Documentation : cet audit mis à jour, tutoriel du propriétaire.

Hors plan : provisions pour congés et treizième mois, prêts, formats déclaratifs légaux, constat 26 (fusion des deux
écrans de cycles), à décider avec le module RH.

## 4. Garde-fous

- Le MVP RH / Paie est accepté : le calcul de la paie, les règles par pays et les bulletins ne sont pas modifiés.
- Coordination : la paie relève de la session RH / Paie. Une ligne est posée dans `COORDINATION-MIGRATIONS.md`
  avant toute modification de fichiers RH.
- Aucun déploiement en production sans accord nommé ; V451 à V455 n'y sont pas encore.
- Le Scope Freeze du grand livre n'est pas prononcé.
- Réutilisation : la concordance étend `gl_subledger_reconciliation`, l'étape de clôture reprend le mécanisme des
  Ventes (V452) et des Immobilisations (V454), l'annulation de paiement reprend celle de la cession encaissée
  (V455), les écrans reprennent `JournalEntryPreview`, le lien `?entry=` et les onglets de `AssetLedgerTabs`.

## 5. Réalisation (23 décembre 2026)

Le propriétaire a accepté D1 à D8. Première tranche réalisée, **V456** (non déployée) :

| Sujet | Ce qui change | Preuve |
|---|---|---|
| D1, constat 1 | `reverse_payroll_run` refuse un cycle dont un salaire est payé (« salaire payé ») ou dont un lot est en brouillon, approuvé ou émis (« lot de paiement en cours »). Le déclencheur `trg_payroll_payment_line_run` refuse de marquer « payé » un salaire dont le cycle n'est plus comptabilisé. | `GrandLivrePaieIT.cycleEnPaiementNonContrepassable` |
| Constats 9, 10 | La contre-passation d'un cycle est rattachée au cycle (`journal_entry_document` : `payroll_runs.reversal_entry_id`, `payroll_salary_advances.reversal_entry_id`) et ne se contrepasse plus depuis le grand livre. Sa date ne précède pas l'écriture du cycle, et la période Paie doit être ouverte à cette date. | `GrandLivrePaieIT.contrepassationProtegee` |
| D3, constat 3 | `payroll_ledger_reconciliation(date)` : quatre lignes ajoutées à `gl_subledger_reconciliation` (`PAY_NET`, `PAY_ADVANCES`, `PAY_SOCIAL`, `PAY_TAX`), chacune désactivable (`RECON_PAY_*`). Le côté paie vient des pièces (cycles, contre-passations, salaires payés, avances), jamais des lignes d'écriture. Le net à payer est comparé aux écritures de paie du compte ; les lignes hors paie du même compte (notes de frais, écritures manuelles) sont citées à part. Avances, organismes et impôt sont « pour information » tant que D6 n'est pas livrée. | `GrandLivrePaieIT.concordanceEtCloture` |
| D4, constat 4 | Étape 9 « Paie du mois comptabilisée » du cockpit de clôture ; niveau par société dans `payroll_ledger_settings.close_control` (aucun, information, avertissement par défaut, blocage ; droit `hr.payroll_settings`). En blocage, la période Paie ne se clôture pas (`trg_payroll_before_close`). Le net non encore réglé est signalé, jamais bloquant. | même test |
| Constat 15 | Trois routes de l'API pour l'onglet « Variables » sur site : `GET …/payroll/runs/{id}/preparation`, `POST …/variables/preview`, `POST …/variables/batch`. | contrat OpenAPI |
| Constat 16 | L'API RH restitue le motif de tout refus métier `QGxxx` (compte de comptabilisation manquant, période close, trésorerie), plus seulement `QG028`. | lecture du code |
| Constats 17, 21, 22 | Lien du cycle vers son écriture et sa contre-passation ; statut « Contrepassé » dans la liste, le filtre et la frise ; rafraîchissement commun du grand livre et de la trésorerie après comptabilisation, contre-passation, paiement et avance (`src/lib/ledger-refresh.ts`). | `PayrollLedgerPanels.test.tsx` |
| Écrans | Paramètres RH → Paie : « Paie et grand livre ». RH → Contrôle : « Concordance paie / grand livre ». | même test |

Deuxième tranche, **V457** (non déployée) :

| Sujet | Ce qui change | Preuve |
|---|---|---|
| D2, constat 2 | `cancel_payroll_payment(ligne, motif, date)` : droit `hr.payroll_payment_approve`, autre personne que celle qui a saisi le paiement (réglable), date non antérieure au paiement, période Trésorerie ouverte, refus si le mouvement de banque d'origine est rapproché d'un relevé. Une écriture BQ inverse pour ce salarié seulement (débit banque, crédit net à payer du salarié), un mouvement de trésorerie inverse, la ligne passe à « annulé » et le salaire redevient payable dans un nouveau lot. L'écriture d'annulation ne se contrepasse pas depuis le grand livre. | `GrandLivrePaieIT.salairePayeAnnulable` |
| D5, constat 5 | `payroll_ledger_settings.entry_date_mode` : dernier jour de la période travaillée (défaut) ou jour de paie. Une régularisation reste datée de son jour de paie. La période Paie doit être ouverte à la date de l'écriture. Les sociétés qui ont déjà des cycles comptabilisés sont réglées sur « jour de paie » par la migration : rien ne change pour elles sans décision. | `GrandLivrePaieIT.contrepassationProtegee`, `dateEcritureEtComptesProteges` |
| D7 a | Réglage « comptes de paie réservés au module » (désactivé par défaut) : écriture manuelle refusée sur le net à payer, les organismes sociaux, l'impôt et les avances (`trg_reserved_payroll_account`). | `dateEcritureEtComptesProteges` |
| D7 b | Le compte du net à payer, des organismes sociaux et de l'impôt ne change plus tant qu'il porte un solde et que la société a des cycles comptabilisés (`trg_payroll_liability_mapping`) ; un compte remplacé suit son remplaçant. | même test |
| Écrans | Paramètres RH → Paie : date de l'écriture, seconde personne, comptes réservés. RH → Paiements : « Annuler le paiement » sur un salaire payé. API : `POST /api/v1/hr/payments/lines/{id}/cancel`, `GET/PUT /api/v1/hr/payroll/ledger/settings`. | `PayrollLedgerPanels.test.tsx`, contrat OpenAPI |

Conséquence de D5 pour la recette RH déjà acceptée : avec le réglage par défaut, une contre-passation datée
avant la fin du mois du cycle est refusée (elle précéderait l'écriture). Le test `PaieMvpIntegrityIT`
contrepassait le 29 mars un cycle de mars ; il contrepasse maintenant le 31. D5 reste à confirmer avec le
comptable : le réglage « jour de paie » rétablit l'ancien comportement.

Revue de sécurité et de cohérence des deux tranches (23 décembre 2026), corrigée dans V456 et V457 avant
tout déploiement :

- **Totaux de paie réservés.** La concordance et le montant « net non encore réglé » ne sont rendus qu'avec
  le droit `hr.view_payroll` ou `accounting.controls`. Sans ce droit, un membre ne lit aucune ligne de
  concordance de paie, et le constat de clôture reste lisible sans montant (dans une société à un salarié,
  un total est un salaire). Preuve : `GrandLivrePaieIT.concordanceEtCloture`, compte « Lecteur ».
- **Passage différé au grand livre (V162).** Le net à payer compte à part les écritures en attente de
  passage (état « pending », comme les immobilisations) et ne recompte pas l'écriture de regroupement.
- **Cycles comptabilisés sans écriture liée** (antérieurs à V151) : signalés dans le détail de la
  concordance ; leurs sociétés gardent le « jour de paie » comme date d'écriture.
- **Garde du compte d'une dette de paie** : il ne s'applique qu'aux utilisateurs. Le remplacement de compte
  et la migration du plan comptable passent (ils redirigent le rôle avant de marquer l'ancien compte
  remplacé). Preuve : `dateEcritureEtComptesProteges`, `MigrationPlanComptableIT`, `PlanComptableSyscohadaIT`.
- **« Aucun cycle de paie »** ne vaut que si la société tenait déjà sa paie ici à cette période : un mois
  antérieur à la première paie saisie ne bloque pas une clôture.
- **Écran** : la carte « Paie et grand livre » reste verrouillée tant que la lecture n'a pas réussi ; la date
  proposée pour contrepasser un cycle ne précède plus son écriture.
- **API** : `HrApiIT` couvre la préparation et le lot de variables (un corps sans ligne est un refus), les
  paramètres (un gestionnaire de dossier ne les change pas), la concordance et l'annulation d'un paiement.

Troisième tranche, **V458** (non déployée) :

| Sujet | Ce qui change | Preuve |
|---|---|---|
| D6, constat 6 | Table `payroll_declaration_payments` (lecture seule, droit `hr.view_payroll`). `payroll_declaration_dues(période)` : constaté par les écritures des cycles comptabilisés, réglé, reste dû, pour les cotisations sociales et l'impôt. `record_payroll_declaration_payment(période, nature, montant, compte de trésorerie, date, référence)` : droit `hr.payroll_payment_approve`, montant plafonné par le reste dû, période Trésorerie ouverte, numéro `RGD-AAAA-MM-###`, écriture BQ (débit dette, crédit banque) et mouvement de trésorerie. `cancel_payroll_declaration_payment` : autre personne (réglable), motif, refus si le mouvement est rapproché. Les deux écritures ne se contrepassent pas depuis le grand livre. La déclaration ne lit plus que les cycles comptabilisés. La concordance déduit les règlements. | `GrandLivrePaieIT.reglementDesDeclarationsEtSectionObligatoire`, `HrApiIT` |
| D7 c, constat 8 | Les lignes des notes de frais, de leur paiement et des avances de frais portent le salarié sur les comptes du personnel (déclencheurs sur `expense_reports`, `expense_advances`, `expense_advance_movements` ; historique repris). Le solde par salarié d'un compte commun avec la paie devient exact. | `NotesDeFraisIT.cycleComplet` |
| D8, constat 13 | Le précontrôle d'un cycle signale les salariés sans section quand un axe est obligatoire sur le compte des rémunérations ou des charges patronales ; l'approbation est refusée tant que le constat demeure. | même test que D6 |
| Écran | RH → Rapports → Déclarations : « Règlement de la déclaration » (constaté, réglé, reste dû, formulaire, règlements de la période avec lien vers l'écriture et annulation). API : `/api/v1/hr/payroll/declarations/{période}/dues`, `/payments`, `POST /payroll/declarations/payments`, `…/{id}/cancel`. | `PayrollLedgerPanels.test.tsx` |

Deux fonctions partagées reçoivent une modification étroite, par remplacement contrôlé de leur corps installé :

- `protect_posted_lines` (garde des lignes figées, V185) : le code de la base peut renseigner le salarié d'une
  ligne qui n'en porte pas. Montants, comptes, libellés et salarié déjà posé restent intangibles ; rien ne change
  pour un utilisateur.
- `precheck_payroll_run` et `payroll_declaration` (RH) : un constat ajouté, et la sélection des cycles réduite aux
  cycles comptabilisés.

Revue de V458 (corrigée avant tout déploiement) :

- **Compte remplacé.** Le dû et la concordance ne lisaient que le compte actuel du rôle : après un remplacement de
  compte ou une migration de plan, une période non réglée affichait 0 et son règlement était refusé.
  `gl_accounts_with_predecessors(comptes)` ajoute les comptes remplacés (chaîne `replaced_by`) ; preuve dans
  `GrandLivrePaieIT.dateEcritureEtComptesProteges` (431 → 4318 et 422 → 4228, dû et concordance inchangés).
- **Cycle à déclaration réglée.** `reverse_payroll_run` refuse tant que le réglé de la période dépasse la dette des
  autres cycles comptabilisés (même famille que le salaire payé, D1).
- **Précontrôle.** Le constat D8 utilise sa propre variable, sans toucher au compteur du précontrôle.
- **Écran.** La date de contre-passation proposée suit le cycle ouvert (la fenêtre reste montée d'un cycle à l'autre).

Choix assumé : le reste dû et les règlements se lisent avec `hr.view_payroll` ; ils ne montrent que des totaux par
nature, jamais un montant par salarié, donc sans le droit des données sensibles qu'exige la déclaration détaillée.

Limites de cette tranche : une cotisation portée sur un compte qui lui est propre (compte de la rubrique) ne
figure pas dans le reste dû, calculé sur le compte du rôle ; le règlement n'est pas ventilé par organisme ; D8 ne
regarde pas les comptes propres aux rubriques. Constats 11, 12 et 14 non traités (mineurs ou à confirmer).

Limite de D2 : un salaire dont le virement a été rapproché puis renvoyé par la banque ne s'annule pas ici
(décision D2). La rentrée d'argent se comptabilise dans Trésorerie ; le salarié reste « payé » dans la paie.
À trancher si le cas se présente.

Limites connues de cette tranche :

- La concordance du net à payer suppose que le net comptabilisé d'un cycle égale la somme des nets de ses lignes.
  Les cycles de régularisation et les soldes de tout compte sont à vérifier sur des données réelles avant de
  s'y fier ; un écart y est un avertissement, jamais un blocage.
- Un cycle antérieur à la ventilation par salarié (V183) reste comparable en total, pas par salarié.

Vérifications du 24/12/2026, sur la branche `feature/gl/paie` (V456 à V458) :

- Intégration : 25 classes vertes, dont `GrandLivrePaieIT` (6), `HrApiIT` (22), `PaieMvpIntegrityIT` (17),
  `NotesDeFraisIT` (3), `SchemaMigrationIT` (7), `IsolationSocietesIT` (4), `CompanySetupIT` (18), `GlTransferIT` (19),
  les trois classes de lettrage, la clôture mensuelle et la migration de plan comptable.
- Web : typage et lint sans erreur, tests des composants, pages et hooks verts, contrat de l'API à jour, premier
  écran sous le plafond.
- Parcours sur site (pile à part, société neuve) : 80 Trésorerie, 95 RH et paie (complété : déclaration lue sur les
  cycles comptabilisés puis réglée à l'écran, écriture 431 / 521), 108, 109, 110, 111 RH, 129, 130 RH, 131 : verts.
  Le parcours 50 Comptabilité échoue sur deux tests faute de factures fournisseurs et clients dans la société
  neuve (il dépend des parcours 30 et 40, non rejoués ici) ; ses tests du plan comptable passent.

### Constats d'écran traités (24 décembre 2026, V459)

À la demande du propriétaire (« Constats d'écran d'abord »), avant l'ouverture de la PR.

| Constat | Ce qui change |
|---|---|
| 20 Contrôle RH | `/hr/control` ne reconstruit plus d'écriture. Chaque cycle est montré face à sa pièce réelle (numéro, état « Au grand livre », « Pièce absente ou non comptabilisée », « Contrepassé par… »). L'indicateur « Écart DR/CR » disparaît ; il est remplacé par « Sans pièce au grand livre » et par le nombre de cycles contrepassés. Une carte « Avant la clôture de la période » lit `payroll_close_issues` (V456), le même contrôle que la clôture du grand livre. Le récapitulatif PDF imprime les lignes produites par le serveur (`preview_payroll_posting`) ; sans elles il écrit « Écriture non disponible ». `buildJournalPreview` est supprimé du code. |
| 19 Paiement | Chaque ligne payée d'un lot montre la pièce du règlement, sa date et « mouvement de trésorerie enregistré ». L'avance payée montre sa pièce et des dates lisibles, l'avance annulée la pièce d'annulation. |
| 23 Rapports | Rapports RH → « Livre de paie » : un cycle comptabilisé de la période, une ligne par salarié, une colonne par rubrique (gains, retenues, charges patronales), totaux, export Excel et CSV ; dessous, l'écriture du cycle par compte avec son numéro de pièce. |
| 24 Précontrôle | Le dernier précontrôle enregistré reste affiché dans la fenêtre du cycle (réussi ou bloquant, date, liste des anomalies) tant que le cycle est en brouillon ou approuvé. |
| 25 Textes | Confirmations du cycle, « Devise non enregistrée », « Indisponible », « Non comparable », types de compte de trésorerie et statut du cycle passent par les catalogues français et anglais. « Reporting paie » devient « Rapports de paie ». Les motifs (rejet, annulation d'une avance, annulation d'un paiement d'avance) se saisissent dans la page : plus de boîte du navigateur. |

**V459** (jumeau `20270110140000`) : `list_payroll_runs` rend `entry_piece`, `entry_status`, `reversal_piece` ;
`list_payroll_payment_batches` rend par ligne `entry_piece` et `treasury_recorded` ; `payroll_salary_advance_list`
rend `entry_piece` et `reversal_piece`. Remplacement contrôlé : un seul point d'ancrage par fonction, sinon la
migration s'arrête. Aucune signature, aucun droit, aucune table ne change : un utilisateur de la paie voit le numéro
de pièce sans droit de lecture sur le grand livre. Tant que V459 n'est pas déployée, l'écran affiche « À vérifier »
et n'affirme ni présence ni absence. La plage GL V450–V459 est épuisée.

Vérifications du 24 décembre (V459) : GrandLivrePaieIT, HrApiIT, PayrollSalaryAdvanceIT, SchemaMigrationIT,
IsolationSocietesIT, CompanySetupIT, PayrollConfidentialityIT, PaieMvpIntegrityIT, OpenApiContractIT verts
(96 tests) ; typage, lint, catalogues et jumeaux verts ; tests web RH et paie verts (59 fichiers, 290 tests).
Parcours sur site, société neuve : 80, 95 (complété : pièce du règlement dans le lot, livre de paie, contrôle RH
sur la pièce `PA-…`), 108, 109, 110, 111 RH, 129, 130 RH verts ; 131 s'ignore de lui-même. Le parcours
130 Maintenance, lancé par mégarde, attend une société sans salarié : sans rapport avec la paie.

Revue avant publication (corrigée) :

- Une pièce consolidée compte « Au grand livre » ; une pièce en attente de passage (passage différé) s'affiche
  « En attente de passage au grand livre » et ne déclenche pas l'alerte.
- L'écriture par compte du livre de paie et du récapitulatif PDF est régénérée par le serveur avec le paramétrage
  du jour. Elle ne porte donc plus le numéro de pièce en titre : une note dit que la pièce enregistrée fait foi.
- Un précontrôle antérieur à la dernière modification d'un brouillon est signalé comme tel. Sa lecture est
  réservée au droit sensible, comme la route.
- Suite web complète verte (321 fichiers, 1 797 tests) ; test simulé des écrans RH modifiés vert à 320 et 1 440 px ;
  premier écran 267,9 Ko sous le plafond. Le parcours 95 a été rejoué après ces retouches, sur la tête de la PR #129 (avec 80, 108 et 109) : vert.

Constats traités en partie : 23 (pas de charges par section), 25 (restent les codes de rôle cités dans des
textes, comme `hr_auditor`, et `maskAmount`).

Limites connues :

- Charges par section analytique : non livré (le livre de paie donne le détail par compte, pas par section).
- `maskAmount` garde le format français : il sert aussi aux exports, laissés tels quels.
- Le lien d'une ligne vers l'écran de l'écriture n'est pas posé : le numéro de pièce est affiché, à rechercher dans
  Comptabilité → Transactions.

Restent ouverts, hors D1 à D8 : constats 11, 12 et 14 ; onglet « Comptabilisation » des transactions RH.

## 6. Tutoriel du propriétaire

À jouer dans une société d'essai, avec deux personnes : A (administrateur) et B (approbateur RH).

1. **Régler la paie au grand livre.** RH → Paramètres → Paie, carte « Paie et grand livre » : contrôle à la clôture
   (désactivé, information, avertissement, blocage), date de l'écriture d'un cycle (fin de période ou date de
   paie), annulation d'un paiement par une autre personne, comptes de paie réservés au module.
2. **Comptabiliser un cycle.** A prépare le cycle, B l'approuve, A le comptabilise. Si un axe analytique est
   obligatoire sur les charges de paie et qu'un salarié n'a pas de section, le précontrôle le dit et l'approbation
   est refusée : renseigner la section dans la fiche du salarié.
3. **Payer les salaires.** RH → Paiements : préparer le lot, B l'approuve, A enregistre les règlements. Un salaire
   payé par erreur s'annule sur sa ligne (« Annuler le paiement », motif, par l'autre personne) : la banque et le
   grand livre sont corrigés ensemble.
4. **Régler les organismes.** RH → Rapports → Déclarations, saisir la période : le tableau « Règlement de la
   déclaration » montre le constaté, le réglé et le reste dû. Choisir la nature, le montant, le compte de
   trésorerie, la date ; « Régler ». Le numéro `RGD-…` ouvre l'écriture. L'annulation demande un motif et une autre
   personne.
5. **Contrôler.** RH → Contrôle : la concordance compare, compte par compte, la paie et le grand livre à une date.
   Un écart est à expliquer avant la clôture ; la liste de clôture mensuelle le signale selon le réglage du point 1.
6. **Ce qui est refusé, et pourquoi.** Contre-passer un cycle dont un salaire est payé, dont un lot est en cours
   ou dont la déclaration est réglée ; contre-passer avant la date de l'écriture ; changer le compte du net à
   payer, des organismes ou de l'impôt tant qu'il porte un solde de paie (le remplacement de compte du plan
   comptable reste possible) ; contre-passer depuis le grand livre l'écriture d'un paiement ou d'un règlement.

### Complément : écrans de contrôle (V459)

1. RH → Contrôle. Chaque cycle comptabilisé montre son numéro de pièce (`PA-…`) et « Au grand livre ».
   Un cycle comptabilisé sans pièce apparaît en alerte, avec sa période.
2. Même écran, carte « Avant la clôture de la période » : choisissez une période. La carte liste les cycles non
   comptabilisés, l'absence de cycle et le net restant à payer, ou « Rien ne manque ».
3. RH → Paie → ouvrez un cycle en brouillon et cliquez « Approuver » avec une anomalie (salarié sans section
   obligatoire, par exemple). Le message disparaît, la liste des anomalies reste dans la fenêtre.
4. RH → Paiements → un lot clôturé : chaque ligne payée montre « pièce … » et « mouvement de trésorerie enregistré ».
5. RH → Rapports : réglez « De » et « À » sur le mois du cycle. « Livre de paie » montre une ligne par salarié et
   une colonne par rubrique ; exportez-le en Excel. Dessous, l'écriture du cycle par compte.
6. RH → Paiements → Avances : « Rejeter » ou « Annuler » ouvre un champ de motif dans la page, avec « Confirmer ».
