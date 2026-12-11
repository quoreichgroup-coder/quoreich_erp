# MVP-11 : propositions de mouvements depuis le CSV

Objectif : compléter V217 sans appliquer directement les changements de rémunération ou d'emploi. Chaque ligne conserve `fields` pour l'identité et peut fournir `movement` (`movement_type`, `effective_date`, `reason_code`, `reason`, `after_values`). Les types et motifs viennent des référentiels actifs de la société.

Référence officielle : [Sage, exporter et importer un fichier salariés](https://fr-kb.sage.com/portal/app/portlets/results/viewsolution.jsp?solutionid=211010160115551). Adaptation QERP : simulation obligatoire, champs absents préservés, mouvement daté en attente et approbation par une autre personne. Aucun taux légal ajouté.

- [x] Observer le RED de PayrollEmployeeMovementImportIT sur V217, PostgreSQL synthétique et Java 25.
- [x] V218 + jumelle : valider le mouvement par create_employee_movement dans la transaction existante; simulation annulée, confirmation atomique; empreinte incluant les mouvements des salariés ciblés; droits sensibles pour une proposition de rémunération.
- [x] Mapping CSV et aperçu du mouvement, références configurées, confirmation explicite de soumission pour approbation.
- [ ] Vérifier les tests d'import identité et mouvement, droits/isolation, simulation périmée, réutilisation et rollback. Consigner les limites front et E2E.

Les API restent les deux routes V217; le résultat ajoute les identifiants des mouvements créés et leur état pending. Les valeurs d'identité ne sont pas interprétées comme des valeurs d'emploi. Une simulation ne peut être consommée qu'une fois.
