# Immobilisations — comptes, localisation, suivi et responsive

Retour utilisateur après mise en service V200–V202 : sélecteurs de comptes vides, localisation sélectionnable dans le registre, compréhension de la baisse de valeur par équipement et correction responsive. Le propriétaire demande de vérifier les références et de conserver des paramètres modifiables.

## Références et décisions

- SAP sépare coût d'acquisition, cumul d'amortissement et valeur nette ; Odoo présente un échéancier et distingue prévisions et écritures. Sources : SAP « Representation of Asset Values », Odoo 19 « Non-current assets and fixed assets », liens dans l'audit 40.
- ERPNext confirme les paramètres hérités d'une catégorie et ajustables sur une fiche, la distinction entre durée et fréquence de comptabilisation, et le mouvement contrôlé pour changer de détenteur/localisation. Sources officielles relues le 5 décembre : [amortissement](https://docs.frappe.io/erpnext/asset-depreciation), [fiche](https://docs.frappe.io/erpnext/asset), [mouvement](https://docs.frappe.io/erpnext/asset-movement). Adaptation QERP : reprendre le moteur mensuel existant, afficher une synthèse annuelle civile et conserver le circuit Stocks du matériel déjà lié ; aucune nouvelle fréquence comptable n'est déduite d'un choix d'affichage.
- Le diagnostic réel montre que certaines sociétés n'ont pas de comptes actifs imputables 2x/28x/68x. Afficher les comptes compatibles, les regroupements désactivés et les raisons de liste vide, avec accès au plan comptable existant ; ne pas créer de comptes ni utiliser ceux d'une autre société arbitrairement.
- Localisations : proposer celles déjà utilisées et les entrepôts de la société ; garder une saisie « Autre localisation » explicite pour un nouvel emplacement. Réutiliser la valeur ensuite. Création et fiche permettent de sélectionner ; un filtre de registre reprend les valeurs réelles. Un matériel déjà suivi dans Stocks conserve son circuit de déplacement ; aucune écriture de stock n'est inventée.
- Le traitement comptable mensuel existant reste le moteur. Ajouter une lecture mensuelle et annuelle civile par équipement, avec origine enregistrée/prévision distincte. La durée (mois), méthode, valeur résiduelle, mise en service, coefficients et prorata restent paramétrables dans leurs écrans actuels. Aucune comptabilisation annuelle nouvelle n'est déduite d'une demande de suivi.
- Reprendre les dialogues et fiches à 320/390/768/1440 px : largeur bornée à la fenêtre, sélecteurs rétractables, tableaux contenus, focus restitué.

## Livraison

Correction dans le checkout courant en préservant les travaux déjà présents et les autres branches déployées. Les lectures et mutations de localisation sont propres à la société et aux droits, avec échec visible et reprise explicite. Nouvelle migration jumelle si nécessaire ; aucune modification d'une migration appliquée. Les deux installations existantes doivent recevoir les corrections compatibles après tests, sauvegardes et vérifications réelles.
