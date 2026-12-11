# Immobilisations — fiabilité et parcours

Périmètre autorisé : audit du 4 décembre et accord « tu peux commencer ».

Complément du 5 décembre : le propriétaire demande une dernière vérification puis la migration des deux environnements. [Le plan de déploiement](../plans/2026-12-05-immobilisations-deployment.md) remplace pour cette opération la restriction initiale de non-déploiement. Les migrations sont renumérotées V200/V201 pour préserver les évolutions déjà installées.

Le registre, les indicateurs, l'historique de VNC et les plans affichés doivent être cohérents avec les amortissements et cessions PostgreSQL. Les boutons de création et d'export doivent ouvrir le parcours existant et exporter la sélection visible. Les lectures et caches sont propres à la société et les listes Supabase sont exhaustives. Une erreur reste visible et relançable ; elle ne devient pas un zéro ou un état vide.

## Approche retenue

Conserver le moteur SQL existant, ajouter ses lectures de reporting et de projection, et les exposer à l'identique par Java et Supabase. Réutiliser les formulaires et composants de QERP. Corriger le seul calcul React laisserait deux moteurs divergents ; supprimer le plan ferait perdre une fonction utile. Aucune refonte de la comptabilisation, aucun barème fiscal nouveau.

## Règles

- Les KPI du registre incluent les actifs et les biens entièrement amortis conservés ; les biens cédés en sont exclus.
- Le reporting historique tient compte des acquisitions, cessions, cumuls d'ouverture et dotations enregistrées. Une période antérieure à un cumul de reprise connu seulement à une date ultérieure est indisponible, jamais reconstruite arbitrairement.
- Les dotations futures sont explicitement prévisionnelles et utilisent `asset_depreciation_amount`, avec les paramètres de la société ; aucune écriture n'est créée par la consultation.
- La société et les droits sont vérifiés côté SQL. Les fonctions publiques ne prennent aucun identifiant de société fourni par le client.
- Les migrations Flyway/Supabase sont jumelles ; aucun déploiement sur une base métier n'est inclus.
- Création : réutiliser `/assets/master-data`, y compris ouverture explicite du formulaire. Export : données filtrées de l'écran, droits existants.
- Conserver les changements de l'utilisateur déjà présents dans le dépôt.

## Preuves attendues

Tests PostgreSQL : KPI, historique avec reprise/cession, projection paramétrée, isolation, refus d'accès. Tests React : pagination et changement de société, erreurs et reprise, boutons réels, export filtré et consommation des projections serveur. Recette existante amortissement/cession/contrepassation et contrôles TypeScript, lint, contrat OpenAPI, migrations et build.

## Complément utilisateur : références et réduction de saisie

Le propriétaire demande de toujours vérifier les références, leur logique et leurs fonctionnalités avant adaptation, et d'éviter les saisies manuelles.

- [SAP — classe d'immobilisation](https://learning.sap.com/courses/configuring-asset-accounting-in-sap-s4hana/explaining-the-components-of-an-asset-class) : classe, comptes et durée par défaut ; numéro interne attribué par le système.
- [Sage — numérotation](https://online-help.sagex3.com/erp/12/en-us/Content/OBJ/ADP_AAS_AASAUTNUM.htm) et [fiche](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESFAS.htm) : compteur et reprise de la date de facture lors de la capitalisation de dépenses.
- [Odoo — immobilisations](https://www.odoo.com/documentation/19.0/applications/finance/accounting/vendor_bills/assets.html) : modèle et création à partir d'une pièce d'achat comptabilisée ; prévisions distinctes des dotations validées.

Adaptation QERP : code serveur automatique si non fourni (références historiques explicites conservées), méthode et durée héritées de la catégorie ; création contrôlée depuis une ligne AP effectivement comptabilisée sur le compte d'immobilisation de la catégorie. Reprendre le montant figé dans la devise de la société, la date et le libellé de la pièce, sans deuxième écriture d'acquisition. Une ligne produit un bien regroupé, pas un nombre d'unités physiques inventé. Exclure les sources ambiguës ou déjà reprises, contrôler droits et société. Une annulation motivée de la fiche inutilisée permet de corriger la source sans SQL manuel ; aucune annulation après dotation ou usage dépendant. Conserver la trace des créations/annulations, protéger la contrepassation des sources liées. Le formulaire direct reste utile pour les reprises et les biens sans facture QERP.
