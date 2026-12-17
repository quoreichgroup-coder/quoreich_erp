# Design — avances sur salaire MVP-13

## Intention

Permettre à un salarié de recevoir une avance sur salaire, avec demande et décision distinctes, preuve comptable du décaissement, puis récupération par une variable de paie reliée à l’avance. Le solde doit rester lisible et ne jamais être retenu deux fois.

## État et références

QERP sait déjà comptabiliser les avances sur frais (V112), mais celles-ci se rapprochent aux notes de frais et ne doivent pas être réutilisées pour la paie. Les paiements de salaires (V154/V173) et les variables approuvables (V86/V213) fournissent les circuits à réutiliser. La comptabilisation paie partagée V214 crédite le compte de la rubrique de retenue; la rubrique d’acompte devra donc être paramétrée sur le même compte de créance que le décaissement.

- Sage 300 Payroll lie une retenue de remboursement à l’avance qu’elle rembourse et exige que l’avance soit attribuée avant la retenue : [documentation Sage 300](https://help.sage300.com/en-us/2027/classic/Content/Payroll_Help/Setup/EarningsandDeductionsCodesSetupFieldList.htm).
- SAP Payroll distingue les types d’avances, les paiements réguliers ou hors cycle, et les retenues de récupération : [documentation SAP — paiements d’avance](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/76bea7373be74cacb8eec3c48057fd97/1e17c2531bb9b44ce10000000a174cb4.html).
- Sage X3 documente le prépaiement sur le contrat et les fiches de paie, sans circuit de remboursement d’avance suffisamment précis dans l’aide publique consultée : [contrats Sage X3](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESCTR.htm).

QERP reprend la traçabilité avance → retenue et la séparation paiement/calcul, sans transposer les règles fiscales locales, les montants, les taux ou les périodicités propres aux produits/régions consultés. La créance comptable reste un rôle configurable, sans numéro de compte codé en dur.

## Approches considérées

1. **Détourner les avances sur frais** : écartée, car leur solde s’impute sur des notes de frais, avec une permission et une comptabilisation différentes.
2. **Ajouter un registre paie relié au circuit existant** : retenue. Il conserve demande, approbation, décaissement confirmé, compte de créance paramétré et variables existantes avec un lien idempotent.
3. **Créer un moteur complet de prêts/amortissement et de paie hors cycle** : hors MVP, trop vaste et dépendant de décisions réglementaires et de politique de remboursement.

## Comportement retenu

- Une demande est numérotée côté serveur et démarre en attente. L’auteur ne peut pas l’approuver lui-même; rejet et annulation gardent leur motif.
- Seule une demande approuvée peut être payée. L’action de paiement écrit ensemble l’écriture, le mouvement de trésorerie et l’état « payée »; l’échec d’un élément annule toute l’opération.
- Un rôle comptable `PAYROLL_ADVANCE_RECEIVABLE` paramétrable porte le solde de créance. Une rubrique de retenue dédiée est sélectionnée une fois dans un onglet de paramètres et doit imputer ce même compte.
- Une avance payée peut être remboursée par une ou plusieurs variables dans des cycles distincts. Par défaut, l’interface propose tout le solde disponible; l’utilisateur peut réduire le montant. Aucun plafond, intérêt, taux, durée ou calendrier légal n’est inventé.
- La variable reste soumise à l’approbation existante. Une tentative en attente/réservée bloque un doublon; une variable rejetée peut être reproposée dans un autre cycle; un cycle comptabilisé diminue le solde dû. Le lien unique et le `source_key` rendent le rejeu déterministe.
- Les avances payées ne sont pas annulées par effacement. Les corrections après paiement passent par les fonctions comptables existantes; les cycles clôturés et leur historique restent immuables.

## Périmètre et critères

Migration V219 et jumelle Supabase, fonctions SQL tenant/module/droits, raccordement API Java/OpenAPI, hooks et interface sous l’onglet existant Paiement des salaires, paramètre de rubrique dans Paramètres RH/Paie, rôle comptable dans l’onglet Comptabilisation, tests d’intégration et UI.

Réception : aucun décaissement sans approbation; aucune retenue avant paiement confirmé; égalité de l’écriture avec le registre de trésorerie; retenue créditant la créance configurable; aucune sur-récupération ni double retenue; auteur et approbateur distincts; refus hors tenant/droits/module; rejeu et rejet sans doublon; variantes API et Supabase identiques.

## Décisions laissées au code

Réutiliser les permissions `hr.payroll_payment`, `hr.payroll_payment_approve`, `hr.create_payroll_run`, `hr.view_sensitive` et `hr.payroll_settings`, avec validation explicite dans les RPC. Ne pas ajouter de taux ni de nouveaux rôles utilisateurs pour ce lot. Les seules valeurs de compte et de rubrique sont celles configurées par la société.
