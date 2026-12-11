# MVP-14: registre documentaire des contrats

Registre tenant et sensible, sans modification des emplois ni du moteur de paie. Type de contrat derive de hr_employee_state_internal a la date de debut; pas de type client. Enregistrement append-only, corrections referencees et motivees, une seule revision successeure. Reference serveur via numerotation existante. Dates documentaires distinctes des dates de sortie. Justificatif existant du salarie facultatif, valide serveur, sans nouveau stockage. Delai de rappel nullable configure en Parametres RH; liste distingue sans echeance, a venir, a surveiller, expire. Historique conserve, revisions visibles. Aucun envoi de notification externe.

References: SAP Monitoring of Tasks 0019 https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/4890f6fdb74a48339baba97ef3d921f0/07a1e0535e56424de10000000a174cb4.html et Sage 300 Employee General https://help.sage300.com/en-us/2024/classic/Content/Payroll_Help/Employees/EmployeeGeneralTab.htm . Adapter le suivi des dates sans transposer de legislation.

Plan: tests SQL avant migration V220 et jumelle; RPC+REST en parite; onglet de parametrage et dialogue salarie; tests de dates/revision/isolation; contrat OpenAPI genere; publication RH uniquement apres checks. Reception utilisateur reste requise.
