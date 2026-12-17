# 40 — Immobilisations : chiffres fiables et acquisitions sans ressaisie

Lot préparé le 4 décembre et déployé le 5 décembre 2026, **V200–V203**. Les numéros V181/V182 initialement prévus étaient déjà occupés par la paie sur l'installation réelle ; ils ont été remplacés avant toute application. Les tests fonctionnels utilisent PostgreSQL jetable et Chromium ; le déploiement autorisé est décrit ci-dessous.

État documentaire actualisé le 5 décembre 2026 : acquisition depuis facture, comptes des catégories, localisation réutilisable, plan individuel mensuel/annuel et responsive sont livrés. Le [complément Comptes fournisseurs](41-comptes-fournisseurs-sans-ressaisie.md) décrit les automatismes en amont. L'interface nuage sur 8091 est un aperçu local connecté à Supabase ; ces preuves ne décrivent pas une publication sur un domaine public.

## Références vérifiées et adaptation

| Référence officielle | Fonction documentée | Adaptation dans QERP |
|---|---|---|
| [SAP — classe d'immobilisation](https://learning.sap.com/courses/configuring-asset-accounting-in-sap-s4hana/explaining-the-components-of-an-asset-class) | Numérotation interne, classe et paramètres par défaut | Code serveur par société ; catégorie portant comptes, méthode et durée. |
| [Sage — numérotation](https://online-help.sagex3.com/erp/12/en-us/Content/OBJ/ADP_AAS_AASAUTNUM.htm), [fiche d'actif](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESFAS.htm) | Compteur et reprise des dates lors de la capitalisation d'une dépense | Attribution atomique du code et réutilisation de la date de facture, sans renuméroter le registre existant. |
| [Odoo — immobilisations](https://www.odoo.com/documentation/19.0/applications/finance/accounting/vendor_bills/assets.html) | Création depuis une pièce comptabilisée et modèles réutilisables | Sélection d'une ligne AP éligible, coût figé en devise société, catégorie compatible et mise en service à confirmer. Une acquisition déjà comptabilisée ne génère pas une deuxième écriture d'achat. |

Ces références définissent des parcours utiles ; elles ne constituent ni une règle fiscale universelle ni une certification de conformité de QERP.

## Chiffres et lectures

- Les KPI retiennent les biens actifs et entièrement amortis conservés. Les biens cédés sont exclus des valeurs courantes. Les périodes futures ne gonflent pas les dotations de l'année courante.
- L'historique mensuel tient compte des acquisitions, sorties, reprises datées et dotations enregistrées. Une valeur historique inconnue reste `NULL` et s'affiche indisponible. Les dates de rapport désignent les valeurs de fin de mois des données enregistrées ; les prévisions sont distinctes.
- Les plans reprennent les dotations dans l'ordre des mois, même si la comptabilisation a eu lieu hors ordre. Les prévisions appellent le même moteur que les dotations et n'écrivent rien.
- Le plafond du calcul tient compte du reste déjà enregistré, y compris lors d'un retour sur une période antérieure. Les arrondis peuvent prolonger un plan ; un montant linéaire définitivement nul est signalé explicitement. Une reprise positive sans date interdit un plan inventé et les nouvelles créations incomplètes sont refusées.
- Caches et lectures sont propres à la société. Les pages Supabase sont épuisées avec ordre stable, contrôle du total et détection d'une pagination qui n'avance pas. Les erreurs exposent une reprise explicite.
- Les exports reprennent les données filtrées ou la période affichée. Les transactions reprennent le véritable statut de la pièce, y compris regroupée ; un bien manuel reste une inscription au registre.

## Création et correction

« Depuis une facture fournisseur » est proposé dans les deux registres. L'utilisateur sélectionne la source ; une catégorie unique compatible est proposée automatiquement, ainsi que la date de mise en service. Le coût, le libellé et la date d'acquisition viennent de la pièce. Le client ne renvoie aucun prix à recopier.

La source doit être approuvée, effectivement comptabilisée, dans la société courante et sur le compte d'immobilisation de la catégorie. Les montants en devises réutilisent les montants convertis et figés de la facture. Les débits partagés avec des factures non parvenues ou non expliqués par les lignes sont exclus plutôt que répartis arbitrairement.

Une ligne crée un bien regroupé. Deux demandes identiques retournent la même fiche ; des paramètres incompatibles sont refusés. Les références, coûts, dates et libellés provenant de la pièce restent protégés. Les sources liées ne se contrepassent pas avant résolution du lien.

Une annulation motivée est possible avant toute dotation, cession ou utilisation dépendante. La première dotation laisse une trace durable même après sa contrepassation. Les gardes, pièces jointes actives et autres dépendances empêchent une suppression orpheline. L'audit conserve les créations et annulations sans modifier la comptabilité d'achat.

Le formulaire direct reste disponible pour les reprises ou biens sans facture QERP. Le code peut rester vide ; les paramètres proviennent de la catégorie. Un cumul repris positif exige sa date d'arrêté. Le détail et les brouillons sont réinitialisés au changement de société, y compris les catégories et les coefficients de dégressif. La durée par défaut est modifiable dans la catégorie ; les erreurs de paramètres et de comptes exposent une reprise explicite. Les comptes sont lus exhaustivement dans la société courante.

## Portée des droits

Les nouvelles fonctions de création, annulation et liste des sources exigent la gestion des immobilisations et l'accès AP ; les lectures du plan et du reporting suivent l'accès Immobilisations. Le champ calculé donnant le numéro et le statut de la pièce source vérifie les deux périmètres et relit l'actif dans la société courante, même face à un argument composite fabriqué.

Les UUID de liaison restent des attributs relationnels du registre de la même société. Ils ne constituent pas des autorisations. Ce lot ne refond pas les politiques historiques de lecture AP : celles-ci permettent déjà aux membres du tenant de consulter certaines tables quand le module est actif, notamment les lignes AP et leurs relations PostgREST. Les contrôles des nouvelles fonctions ne doivent donc pas être présentés comme un durcissement global de toutes les lectures AP.

## Vérification et mise en service

Les résultats détaillés sont consignés dans le [plan d'implémentation](../superpowers/plans/2026-12-04-immobilisations-implementation.md). La recette couvre calculs, reprises, ordre des périodes, arrondis, résiduel, droits, isolation, double création concurrente, annulation et refus après usage, pièces regroupées et passage au Grand livre.

La recette initiale a validé 1 081 tests front dans 192 fichiers, avec un worker et des délais de 30 secondes, et 48 tests d'intégration. La dernière revue a ajouté cinq régressions sur les paramètres, observées rouges puis vertes ; les 30 tests ciblés et les 8 parcours Chromium passent. Les contrôles OpenAPI, migrations jumelles, types, lint (0 erreur), construction, traductions et design ont été exécutés. Les deux artefacts assemblés et publiés passent le budget initial sans changement du seuil : **278,2 Ko sur site et 278,3 Ko nuage**, pour 278,3 Ko autorisés.

Le manuel `/docs` est actualisé. Les règles de référence et de réduction de saisie sont conservées dans `AGENTS.md`.

## Déploiement autorisé du 5 décembre

- **Sur site** : V200/V201 puis V202 appliquées par Flyway après validation de l'historique, répétition et restauration d'une copie en V188. Les **295 tables existantes**, leurs colonnes d'origine et les **8 fichiers d'API**, dont la clé de signature, sont préservés. L'API est saine sur `http://localhost:8093` ; l'interface existante `http://localhost:8081` sert les 356 fichiers de l'artefact vérifié.
- **Supabase** : projet `quoreich-erp` (`ymomubgdhufwtbsqqnas`), PostgreSQL 17.11. Sauvegarde complète de **6 329 989 octets**, archive relue ; les **168 migrations historiques** correspondent aux sources. Les deux jumelles sont appliquées dans une transaction qui compare les données des **327 tables existantes** sur toutes leurs colonnes d'origine, puis enregistre leurs empreintes au registre `qerp_deploy`. Fonctions de plan, reporting et acquisition présentes, acquisition anonyme refusée ; les 23 biens historiques restent sans lien AP inventé.
- **Interface nuage existante** : aperçu local connecté à Supabase sur `http://localhost:8091`, 356 fichiers vérifiés. Les autres aperçus, notamment celui des achats, sont conservés.

Le paquet conserve les classes de l'API en place, avec le seul contrôleur Immobilisations remplacé. Les ressources des migrations V186–V188 déjà appliquées mais absentes de l'ancien JAR sont réintégrées pour permettre la validation Flyway. L'interface conserve **735 sources hors lot et 19 fichiers publics** ; seule la section Immobilisations du manuel est remplacée. Les évolutions RH et achats ne sont pas écrasées, les migrations non liées à ce lot ne sont pas appliquées.

Les sauvegardes, états de bascule et empreintes sont conservés dans le répertoire privé ignoré `output/assets-deployment-20261205T001751`. Voir [le plan de déploiement](../superpowers/plans/2026-12-05-immobilisations-deployment.md). Aucune fusion ni publication Git n'a été effectuée.

### Correction issue du contrôle réel : V202

La recette authentifiée a détecté une lacune historique : `asset_disposals.journal_entry_id` existait sans clé étrangère. L'API Java pouvait lire la pièce par SQL, tandis que PostgREST ne pouvait pas résoudre `entry:journal_entries`, avec deux erreurs PGRST200 sur Transactions et Contrôle. V202 et sa jumelle ajoutent et valident cette relation après contrôle des liens ; aucun montant ni identifiant de pièce n'est réaffecté. Les 22 cessions du nuage étaient cohérentes et restent inchangées. Le schéma PostgREST est rechargé.

La correction est répétée sur une copie isolée de V201 puis appliquée sur les deux bases. Le contrôle transactionnel Supabase vérifie les 328 tables désormais existantes. La relation est ajoutée au contrat de reconstruction du schéma pour éviter sa disparition. Le contrôle authentifié confirme les deux lectures de cessions en HTTP 200 ; les écrans, le dialogue fournisseur et le plan sont relus sans écriture métier.

État final vérifié : **12 pages réelles chargées, aucune erreur HTTP/réseau, console ou JavaScript ; huit tests de reconstruction du schéma réussis en V202**. Les deux installations restent dans leur société E2E actuelle. Le cas d'une reprise positive sans date n'était pas présent dans cette société pour une recette réelle ; il reste couvert par les tests d'intégration et son refus serveur. Les sauvegardes sont conservées et les ressources isolées supprimées.

## Retours utilisateur : V203 déployée et vérifiée

Le propriétaire signale ensuite les listes de comptes vides, la localisation à sélectionner et le besoin d'un suivi individuel mensuel/annuel ainsi que d'une interface responsive. Les vérifications en lecture montrent des plans incomplets : BISSA GOLD sur site ne possède aucun compte imputable des trois familles requises ; ROXGOLD SANGO dans le nuage ne possède pas de compte 28x imputable. La correction distingue les comptes de regroupement/inactifs des comptes utilisables et explique les familles manquantes, sans créer arbitrairement de comptes métier.

V203 ajoute une sélection des emplacements existants et entrepôts actifs de la société, une modification ciblée de localisation refusée pour les biens cédés ou suivis dans le matériel, et un filtre cohérent avec les exports. Une garde de colonne bloque aussi le contournement par UPDATE/PATCH direct d'un bien lié au matériel ; le test a reproduit le défaut avant correction puis passe après ajout de la garde. Le panneau individuel est partagé par les deux fiches, avec affichage mensuel/annuel civil séparant enregistré/prévision. Les catégories passent en cartes sur téléphone ; les grilles et largeurs des fiches sont adaptées aux petits écrans. Les paramètres existants restent accessibles et leur portée est expliquée.

Référence complémentaire officielle : [ERPNext, amortissement](https://docs.frappe.io/erpnext/asset-depreciation) pour les paramètres hérités et l'échéancier, [ERPNext, mouvements de biens](https://docs.frappe.io/erpnext/asset-movement) pour le circuit contrôlé du matériel. QERP conserve son moteur comptable mensuel ; la consultation annuelle ne crée aucune comptabilisation annuelle.

Le blocage initial de revue automatique pour limite d'usage a été levé à la reprise autorisée. Les contrôles TypeScript, lint ciblé, contrat API et 161 jumelles passent. Les 37 tests ciblés passent, puis les six tests des catégories sont rejoués après leur dernier ajustement responsive. Le contrôle final Java compte 20 tests réussis, dont la reconstruction V203, le contournement direct et les routes API ; les sept tests d'acquisition et le test comptable passent dans le premier lancement. Les 12 parcours Chromium passent sur l'interface assemblée, aux largeurs 320/390/768/1440 ; les captures sont relues. La revue indépendante n'a plus de constat restant.

La sauvegarde locale est restaurée et V203 répétée avant bascule, avec conservation des données des 296 tables d'origine. Le JAR conserve toutes ses entrées hors contrôleur Immobilisations et ressource V203 ; 735 sources hors lot et 19 fichiers publics restent identiques. Les budgets restent à 278,2/278,3 Ko pour 278,3 autorisés. La sauvegarde Supabase complète fait 6 376 817 octets, son catalogue est relu et les 171 empreintes historiques correspondent aux sources. La transaction distante conserve les données de 332 tables, dont celles du schéma interne de module.

V203 est appliquée aux deux bases ; API locale saine sur 8093, interfaces publiées sur 8081 et 8091. Les 712 fichiers servis correspondent aux deux artefacts. Les huit fichiers d'API et la clé de signature sont préservés. La recette authentifiée des 12 pages réelles et des formulaires confirme un compte utilisable par famille dans chaque société E2E, 85 localisations existantes dans le nuage et cinq sur site, sélection sans ressaisie, focus restitué, plan annuel dans les deux fiches et absence de débordement à 320 px. Aucun échec HTTP serveur ni JavaScript ; aucune écriture métier envoyée. Deux tentatives d'initialisation des catégories de pièces jointes sont volontairement bloquées dans la recette nuage en lecture seule ; cette initialisation de métadonnées préexistante reste hors de son périmètre et ses erreurs réseau contrôlées sont distinguées des erreurs applicatives.

Les plans comptables incomplets des sociétés réelles restent à compléter par leur procédure d'import existante ; aucune nouvelle affectation comptable n'est inventée. Les sauvegardes et preuves sont conservées dans `output/assets203-deployment-20261205T053926/final-verification.json`. Voir [le plan terminé](../superpowers/plans/2026-12-05-immobilisations-retours-utilisateur.md).

## Recette utilisateur et documentation

Le manuel intégré `/docs` et sa version [Markdown](../../public/docs/user-guide.md#8-immobilisations) décrivent les mêmes parcours et limites.

1. Vérifier la société, puis ouvrir Paramètres → Catégories et comptes. Les comptes imputables des familles 2x hors 28/29, 28x et 68x sont sélectionnables ; un compte de regroupement reste désactivé. Une famille absente appelle un complément du plan, par import existant si possible.
2. Ouvrir une fiche existante dans le registre et retrouver sa localisation dans les choix existants. Un équipement suivi dans le matériel se déplace par le circuit Stocks.
3. Comparer les vues par mois et par année civile : dotation, cumul, VNC ; distinguer enregistré et prévision. Consulter le plan ne comptabilise rien. La VNC enregistrée diminue avec les dotations comptabilisées, dans la limite de la valeur résiduelle.
4. Dans un brouillon d'acquisition depuis facture, vérifier les libellé, coût et date hérités ainsi que la catégorie proposée. Fermer sans confirmer pour une simple vérification ; aucune seconde écriture d'achat n'est attendue.

La consultation annuelle est livrée ; une nouvelle fréquence de comptabilisation annuelle et les amortissements fiscaux ou dérogatoires restent hors de ce lot. Les rapports n'inventent pas les périodes historiques manquantes.

## Reprise du 8 décembre : cohérence du masquage dans les sources

La vérification retrouve V203 terminée et les preuves de livraison du 5 décembre. Elle reproduit ensuite quatre défauts d'affichage avec `canViewSensitive = false` : montants du registre/KPI/fiche principale, graphiques d'analyse, historique Reporting et progressions financières. La correction applique le droit existant à ces représentations : graphiques et taux ne sont plus montés, historique dédié suspendu, exports du tableau de bord et de Reporting bloqués sans droit aux montants. Les identifiants, localisations et décomptes restent disponibles. Les montants autorisés conservent leur précision.

Référence officielle consultée : [ERPNext, permissions par rôle](https://docs.frappe.io/erpnext/role-based-permissions), qui distingue notamment groupes de champs, rapports et exports. QERP conserve son propre catalogue et corrige sa cohérence d'affichage ; aucune nouvelle matrice de rôles n'est copiée. **La portée reste visuelle : les politiques et réponses SQL/API historiques ne sont pas durcies dans cette reprise.**

Les quatre régressions sont observées rouges puis vertes ; le retrait du droit après affichage du Reporting est également couvert. Résultat : 65 tests ciblés, 12 parcours Chromium préparatoires, types et lint réussis ; revue indépendante sans constat important. Coordination confirmée avec RH/Paie, qui réserve V210–V219 dans un autre périmètre ; aucune modification Java/SQL/OpenAPI n'a été apportée. Les variantes ont été publiées sur les installations locales [sur site](http://localhost:8081) et [cloud Supabase](http://localhost:8091) : 358 fichiers par variante vérifiés, API inchangée et saine, aucune donnée métier écrite. La recette authentifiée en direct passe sur les deux installations : trois pages autorisées et trois pages masquées chacune, sans erreur HTTP/JS, requête historique financière en mode masqué ni mutation métier. Les permissions restreintes sont simulées dans le navigateur ; la preuve confirme le masquage visuel et ne modifie pas les garanties des réponses SQL/API. Détail et preuves dans [le suivi du 8 décembre](../superpowers/plans/2026-12-08-immobilisations-reprise-verification.md).
