# Réception métier RH / Paie — MVP

Société cible : ROXGOLD SANGO. MVP réceptionné avec réserves le 19/12/2026 ([HRP-ACCEPT-001](../impove/MVP_PAI_ET_RH/HRP_ACCEPTANCE_RECORD.md)) ; les deux cycles ci-dessous restent la condition de production. Cette fiche est un support de validation, pas une attestation. Aucun résultat réel, visa ou montant réglementaire n'est prérempli. Les essais automatisés synthétiques sont consignés séparément dans l'audit.

## Responsabilités à renseigner

| Responsabilité | Personne habilitée | Date / visa |
|---|---|---|
| Validation des règles Burkina Faso et références en vigueur | À renseigner | À renseigner |
| Gestionnaire de préparation | À renseigner | À renseigner |
| Approbateur distinct | À renseigner | À renseigner |
| Contrôle comptable et trésorerie | À renseigner | À renseigner |

## Référentiel et témoins avant cycle

- [ ] Barèmes, plafonds, dates d'effet, catégories, abattements et arrondis sourcés et validés ; versions réellement applicables identifiées.
- [ ] Rubriques et comptes de comptabilisation revus ; exceptions individuelles conservées.
- [ ] Bulletins témoins approuvés disponibles avec résultats attendus pour présence complète, embauche/sortie, variables, congés et catégories applicables.
- [ ] Pièces et règles de sortie validées, notamment indemnités et congés non pris : ne pas utiliser les montants fictifs des tests.
- [ ] Rôles distincts attribués et confidentialité vérifiée sur lectures, aperçus et exports.

## Deux cycles complets à réceptionner

| Contrôle | Cycle 1 : période à renseigner | Cycle 2 : période à renseigner | Preuve / écart / visa |
|---|---|---|---|
| Salariés, matricules, références et mouvements datés | À exécuter | À exécuter | À renseigner |
| Modèles de rubriques et exceptions individuelles | À exécuter | À exécuter | À renseigner |
| Import : simulation, erreurs, confirmation, réimport | À exécuter | À exécuter | À renseigner |
| Variables montant/quantité et approbation distincte | À exécuter | À exécuter | À renseigner |
| Temps, congés acquis/pris et soldes justifiés | À exécuter | À exécuter | À renseigner |
| Sortie et dernier paiement selon cas témoin approuvé | À exécuter si applicable | À exécuter si applicable | À renseigner |
| Recalcul requis après changement d'une source | À exécuter | À exécuter | À renseigner |
| Bulletin : écart nul avec témoin selon arrondis validés | À exécuter | À exécuter | À renseigner |
| Aperçu comptable identique à l'écriture, équilibre | À exécuter | À exécuter | À renseigner |
| Analytique par salarié, total égal à la paie | À exécuter | À exécuter | À renseigner |
| Paiements : lot, approbation, retours, solde nominatif | À exécuter | À exécuter | À renseigner |
| Avance : versement confirmé, retenue liée, solde rapproché | À exécuter si applicable | À exécuter si applicable | À renseigner |
| Réédition fidèle après modification des référentiels | À exécuter | À exécuter | À renseigner |
| Cumuls, déclarations et exports contrôlés | À exécuter | À exécuter | À renseigner |
| Contrats, documents protégés et échéances configurées | À exécuter | À exécuter | À renseigner |

Conserver les données et les références des cycles de recette conformément à la demande du propriétaire. Relever le numéro de cycle, le numéro de lot, les écritures GL/trésorerie et les justificatifs ; documenter les écarts avant validation. Aucun envoi bancaire ni paiement réel ne découle de cette checklist.

## Décision

- Réserves et corrections : à renseigner.
- Validation réglementaire : non obtenue dans les tests synthétiques.
- Réception du cycle 1 : en attente.
- Réception du cycle 2 : en attente.
- Autorisation de généralisation : en attente de la décision du responsable habilité.
## Preuve automatisée MVP-15 (distincte du visa de réception)

Le témoin synthétique décrit dans [l’audit MVP-15](../audit-erp/44-rh-mvp15-sortie-temoin.md) vérifie départ approuvé, dernier cycle, paiement et solde. Il ne renseigne aucune case de réception réelle : paramètres fiscaux fictifs, personne habilitée et société cible encore attendues. Depuis V326, l'indemnité de congés non pris et l'indemnité de départ sont calculées à partir des règles de sortie de la société (`PayrollExitSettlementIT`) ; leurs valeurs réelles restent à saisir (PMV-01, PMV-02).
## Revue réglementaire à effectuer avant réception

Cet index de sources est un point de contrôle, pas une validation juridique ni une transcription de barèmes dans QERP. Pour chaque période testée, le responsable habilité doit vérifier le texte intégral, sa publication, son entrée en vigueur, ses dispositions transitoires et son application à la catégorie concernée. Le Code du travail promulgué en 2026 impose notamment de réexaminer contrats, préavis, sorties et indemnités au lieu de reconduire implicitement les anciennes règles.

| Domaine | Source officielle à examiner | Vérifications attendues |
|---|---|---|
| Travail, contrats et sorties | [Décret n°2026-0613/PF du 25 mai 2026 (mis en ligne le 12 juin 2026), promulguant la loi n°013-2026/ALP du 6 mai 2026](https://gouvernement.gov.bf/actualites/decret-promulguant-la-loi-du-06-mai-2026-portant-code-du-travail-au-burkina-faso/) | Texte complet lu le 19/12/2026 : indemnité de licenciement renvoyée aux conventions collectives (art. 81), conventions antérieures maintenues (art. 439), congé 2,5 jours calendaires par mois (art. 180). Restent : date de publication au JO, décrets d’application, convention de la société ([backlog PMV-01 à PMV-04](../impove/MVP_PAI_ET_RH/HRP_POST_MVP_BACKLOG.md)). |
| Impôt sur salaires | [DGI — Lois, CGI 2026 et loi de finances 2026](https://dgi.bf/lois/) | CGI 2026 et Journal officiel spécial n°01 ; IUTS, assiette, réductions, arrondis et déclarations. |
| Sécurité sociale | [CNSS — Cotisations sociales](https://www.cnss.bf/?p=2078) | Texte applicable à la période, assiette, plafond, taux, branches et arrondis. La page cite le décret n°2023-0129/PRES-TRANS/PM/MFPTPS/MEFP et l’arrêté n°2022-067/MFPTPS/SG/DGPS ; leur applicabilité actuelle doit être confirmée. |

- [ ] Enregistrer pour chaque règle le texte, l’article, la version, la date d’effet et le lien de publication officielle.
- [ ] Faire viser les paramètres par RH/Paie et le responsable juridique, fiscal ou social habilité ; conserver le visa et les bulletins témoins.
- [ ] Vérifier les changements à leur date d’effet et la reproduction d’un cycle ancien avec ses paramètres historiques.
- [ ] Ne pas traiter une valeur d’une page de synthèse comme paramètre validé pour ROXGOLD SANGO.
