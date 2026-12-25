# Immobilisations — audit de l’existant et fiche de cadrage MVP

**État audité :** relecture le 8 décembre 2026 des deux specs Immobilisations, des plans du 4, 5 et 8 décembre et des audits 16/19/21/40. Le checkout observé est `module/stocks` avec des changements Immobilisations non commités; `module/immobilisations` reste aux commits `835d170` et `803fe5a`. Les preuves de déploiement V200–V203 et de la reprise UI sont distinguées ci-dessous.  
**But :** confirmer ce qui était déjà défini, repérer les écarts encore intégrables sans nouvelle décision, puis fournir une base vérifiable pour fixer le périmètre MVP. Ce document ne vaut pas validation de conformité comptable ou fiscale.

## Synthèse

QERP possède déjà un socle fonctionnel au-delà d’un simple registre : fiches et catégories, création depuis une ligne de facture fournisseur comptabilisée, calcul et comptabilisation périodique des amortissements, historique et projections, cessions, contrôles comptables, localisations et rapports. Les migrations `V200–V203` ont leurs jumelles Supabase et les deux installations locales sont à jour selon les preuves de déploiement.

Le prochain MVP ne devrait pas recopier ce socle. Les décisions qui restent à trancher sont surtout :

1. quelles opérations constituent le cycle obligatoire du premier livrable (reprise d’ouverture, acquisition, amortissement, vente/mise au rebut) ;
2. si une seule base comptable et une seule méthode d’amortissement suffisent au lancement ;
3. quelles protections serveur doivent s’ajouter au masquage visuel des montants ;
4. quels contrôles de clôture, exports et parcours d’approbation sont requis avant usage métier.

## 1. Périmètre déjà présent

| Domaine | Présent dans QERP | Preuves principales |
|---|---|---|
| Registre | Fiches d’actifs, catégories, statuts, filtre et recherche, code automatique, coûts, valeurs résiduelles, durée, date de mise en service et reprise d’amortissements. | `src/pages/FixedAssets.tsx`, `src/pages/AssetsMasterData.tsx`, `V201__immobilisations_acquisitions_sans_ressaisie.sql` |
| Acquisition depuis Achats | Sélection d’une ligne éligible d’une facture comptabilisée ; montant, libellé, date et pièce source réutilisés ; une ligne ne produit pas une seconde écriture d’achat ; protection contre la double création concurrente et annulation encadrée. | `src/components/AssetAcquisitionDialog.tsx`, `AssetsAcquisitionIT.java`, audit 40 § création et correction |
| Paramétrage comptable | Comptes par catégorie, méthodes et durées par défaut ; contrôles de familles de comptes ; localisations réutilisables. | `src/pages/AssetsControl.tsx`, `V200`, `V203` |
| Amortissements | Linéaire et dégressif, prorata selon paramètres, reprise datée, plan individuel, projections non comptabilisées, dotation mensuelle et contrepassation selon gardes métier. | `V200`, `src/components/AssetDepreciationPanel.tsx`, `src/pages/AssetsTransactions.tsx`, `AssetsPlanIT.java` |
| Cessions | Écriture comptable liée à la cession et lecture de la pièce dans les parcours Java/PostgREST. | `V202`, `src/pages/AssetsTransactions.tsx`, `ImmobilisationsIT.java` |
| Rapports et contrôle | KPI, historique mensuel, synthèse annuelle de consultation, registres par catégorie/localisation, transactions et exports. Les historiques inconnus ne sont pas inventés. | `src/pages/AssetsReporting.tsx`, `src/pages/AssetsControl.tsx`, `V200` |
| Droits d’affichage | Sans `view_sensitive`, montants, progressions et graphiques financiers sont masqués ; les exports financiers sont désactivés et la requête dédiée d’historique n’est pas lancée. | `src/components/AssetAmountsProtected.tsx` et tests de pages |
| Publication de la reprise UI | 358 fichiers servis par installation concordent avec les manifestes ; API inchangée et saine ; aucune mutation métier. La connexion E2E n'a pas rendu le `<main>` applicatif : aucune vérification visuelle authentifiée des pages ou du masquage n'est revendiquée. | `output/assets-mask-deployment-20261208T143452/final-verification.json`, plan de reprise du 8 décembre |

Les comptes et écritures suivent le plan comptable de la société ; le code ne remplace pas la validation des comptes ou des règles SYSCOHADA par le responsable comptable.

## 2. Limites et risques à arbitrer

### P0 — Décision de confidentialité des montants

Le correctif de décembre agit dans l’interface. Les politiques et réponses SQL/API historiques n’ont pas été durcies dans ce lot. En outre, `useMyFixedAssetRoles` accorde actuellement `canViewSensitive` dès qu’un utilisateur possède au moins un droit `assets.manage`, `assets.depreciate`, `assets.dispose` ou `assets.settings`; il n’existe donc pas de droit Immobilisations indépendant pour séparer consultation financière et opérations. Il faut décider si un rôle opérationnel non financier doit être techniquement incapable de lire coûts/VNC via l’API, ou si le masquage d’écran suffit. **Recommandation :** si les rôles non financiers ne doivent pas connaître ces montants, définir d’abord le droit et son attribution, puis durcir les endpoints/RLS avant d’élargir l’usage.

### P1 — Période comptable et validation

Les rapports proposent des périodes civiles et les dotations sont mensuelles. Le MVP doit préciser le comportement si la période est verrouillée, si l’exercice n’est pas ouvert, si la date de mise en service est rétroactive, ou si une cession tombe au milieu d’un mois. Le test et le rapport ne suffisent pas à définir la politique comptable de chaque société.

### P1 — Cession, vente ou mise au rebut

Le lien d’écriture de cession est traité. À confirmer pour le MVP : saisie du produit de cession et de la facture client, distinction explicite vente/mise au rebut, calcul et validation du gain/perte, amortissement jusqu’à la date de sortie, annulation/correction après comptabilisation et séparation des tâches. Ne pas considérer « statut disposé » seul comme une clôture comptable suffisante.

### P1 — Reprises d’actifs existants

Le formulaire direct permet une reprise et un cumul d’ouverture daté. Définir la source autorisée, le solde de départ à rapprocher, la date d’arrêté, l’import en volume et la preuve d’approbation. Les actifs historiques sans pièce AP ne doivent pas recevoir de fausse traçabilité de facture.

### P2 — Localisation versus mouvement

Le modèle réutilise les localisations disponibles et affiche l’emplacement courant. Il n’apparaît pas de journal autonome d’affectation, transfert, prise en charge par un employé et retour. Une modification de localisation ne fournit donc pas nécessairement l’historique de garde attendu par l’inventaire physique.

### Hors socle actuel

Réparation et maintenance, immobilisation des coûts de réparation, plusieurs livres d’amortissement, amortissements fiscaux/dérogatoires, réévaluation/dépréciation et fréquence annuelle de comptabilisation ne sont pas établis comme parcours complets par les preuves consultées. Les ajouter seulement si le métier les demande explicitement.

## 3. Références ERP officielles et adaptation proposée

Les références ci-dessous décrivent des workflows utiles ; elles ne sont pas des règles fiscales universelles et leur présence dans un autre ERP ne signifie pas qu’il faut les recopier.

| Référence | Workflow de référence | Adaptation à QERP à décider |
|---|---|---|
| [ERPNext — achat d’un actif](https://docs.frappe.io/erpnext/purchasing-an-asset) | Facture/réception fournisseur, actif créé ou lié à la pièce, date de disponibilité et réglages d’amortissement relus avant soumission. | QERP réutilise la ligne AP déjà comptabilisée et ses valeurs figées pour éviter la ressaisie et la double écriture. Définir le cas des lignes groupées ou à répartition non justifiée. |
| [ERPNext — amortissement](https://docs.frappe.io/erpnext/asset-depreciation) | Plan daté, écritures périodiques reliées, livre financier et recalcul sur événements. | QERP a un plan individuel et des écritures mensuelles ; décider si un livre unique est suffisant et imposer le rapprochement avec le Grand livre. |
| [ERPNext — vente](https://docs.frappe.io/erpnext/selling-an-asset) et [mise au rebut](https://docs.frappe.io/erpnext/scrapping-an-asset) | La vente suit la facture client et sortie comptable ; la mise au rebut est une sortie sans produit de vente ; les deux gardent l’historique. | Définir ces deux parcours séparément selon les comptes SYSCOHADA et le processus d’approbation retenu. |
| [ERPNext — mouvement](https://docs.frappe.io/erpnext/asset-movement) | Événements de transfert, attribution, réception et historique de garde sans effet sur la valeur au grand livre. | QERP peut garder le seul champ localisation dans un MVP minimal, ou ajouter un journal de mouvements si la responsabilité physique est une exigence. |
| [ERPNext — réparation](https://docs.frappe.io/erpnext/asset-repair) | Panne, réparation et indisponibilité ; les dépenses ne sont capitalisées que si la politique l’autorise. | Recommandé après le MVP comptable, à moins que les coûts de réparation soient une priorité métier immédiate. |
| [Odoo 19 — actifs](https://www.odoo.com/documentation/19.0/applications/finance/accounting/vendor_bills/assets.html) | Modèles réutilisables, génération de lignes d’amortissement et ajustement/cession à partir des écritures fournisseur. | La catégorie QERP couvre déjà des valeurs par défaut. Un modèle de plus n’est utile que si les catégories ne suffisent pas à réduire la configuration répétitive. |

## 4. Proposition de squelette MVP — à valider par le propriétaire

Cette proposition vise une première exploitation comptable maîtrisable ; elle ne constitue pas encore le périmètre approuvé.

### Inclus candidat

- Registre à code serveur, catégorie et comptes validés, date de mise en service, valeur résiduelle, emplacement et lien vers la pièce d’origine lorsqu’elle existe.
- Acquisition depuis facture AP comptabilisée, plus reprise d’ouverture contrôlée avec cumul et date d’arrêté obligatoires.
- Une méthode et une fréquence comptable confirmées par société ; simulation préalable, plafonnement à la valeur résiduelle, comptabilisation périodique protégée contre les doublons et pièce de journal consultable.
- Rapport de période et registre exportable, séparation visuelle des valeurs comptabilisées et prévisionnelles, contrôle des droits et des périodes.
- Sortie de l’actif au minimum par le mode que le propriétaire choisit (vente et/ou mise au rebut), avec pièce comptable, gain/perte, date, motif et historique conservés.
- Isolation stricte par société, journal des actions sensibles et procédure d’annulation/contrepassation contrôlée.

### À laisser explicitement en option

- livres multiples, fiscalité/dérogatoire, réévaluation, dépréciation, immobilisation des réparations ;
- maintenance, ordres de réparation, consommation de stock et immobilisation des coûts de travaux ;
- transferts avec historique de gardien, inventaire physique/QR, import massif ;
- vente à partir d’un actif comme article de vente si le processus commercial ne le requiert pas immédiatement.

**Point de passage avant validation :** décider si les garanties serveur sur les montants sont obligatoires pour l’accès du MVP. Ce point ne doit pas être enfoui parmi les options fonctionnelles.

## 5. Décisions du propriétaire

Cocher/modifier ces lignes et compléter la colonne « décision » ; elles seront converties ensuite en critères d’acceptation et tâches.

| Décision | Options de départ | Décision propriétaire |
|---|---|---|
| Référentiel comptable | SYSCOHADA uniquement / autre norme à préciser | À définir |
| Modes d’entrée | AP comptabilisée / reprise d’ouverture / import masse | À définir |
| Catégorisation et méthode | Linéaire seulement / linéaire + dégressif | À définir |
| Fréquence et date | Mensuel / autre ; date selon mise en service ou règle société | À définir |
| Base d’amortissement | Valeur résiduelle et règles de prorata à confirmer | À définir |
| Sorties au premier lot | Vente / mise au rebut / les deux / hors premier lot | À définir |
| Validation | Prévisualisation, approbation, post, contrepassation, rôles | À définir |
| Confidentialité des montants | Masquage écran seulement / contrôle obligatoire côté serveur | À définir |
| Localisation et garde | Localisation courante / historique de transfert et responsable | À définir |
| Exploitation | Une société pilote, rôles, volume, données d’ouverture, date cible | À définir |

## 6. Base d’acceptation à utiliser après arbitrage

- Chaque actif possède un code unique dans sa société ; ses valeurs de source et ses comptes se retracent sans ressaisie arbitraire.
- Le calcul à une date donnée est reproductible, plafonné et testable sur prorata, reprise, valeur résiduelle, arrondis, retour en arrière et périodes fermées.
- Une comptabilisation crée une seule pièce équilibrée, liée à la dotation ou à la sortie ; relancer la requête ne crée pas de doublon.
- La fiche et les états rapprochent registre, amortissements, cessions et Grand livre sur les mêmes dates.
- Les annulations gardent l’audit et ne suppriment pas une pièce déjà utilisée ; aucun utilisateur ne peut traverser la société courante.
- Les exports respectent exactement la période, les filtres et droits visibles.
- Les rôles sans accès aux montants respectent la décision de sécurité retenue, y compris sur l’API/SQL si cette exigence est choisie.

## Sources du constat

- Implémentation et déploiement : [audit 40](40-immobilisations-fiabilite-et-acquisitions.md), [audit historique 16](16-immobilisations.md), migrations `services/api/src/main/resources/db/migration/V200–V203` et leurs jumelles `supabase/migrations/20261205*assets*.sql`.
- Vérification des droits visuels et publication : [plan de reprise du 8 décembre](../superpowers/plans/2026-12-08-immobilisations-reprise-verification.md), [preuve live](../../output/assets-mask-deployment-20261208T143452/final-verification.json).
- État des branches observé : `module/immobilisations` aux commits `835d170` et `803fe5a`; la reprise UI la plus récente et les lots V200–V203 sont présents dans le checkout `module/stocks` sous forme de changements locaux, non commités dans ce checkout.

## 7. Re-vérification des décisions déjà documentées

Lecture croisée effectuée le 8 décembre 2026 entre les deux specs, les anciens audits fonctionnels, le code présent dans le checkout et les plans/preuves de livraison. Le statut « intégré » signifie qu’un parcours ou une règle équivalente est présent dans le code ; il ne signifie pas une validation de conformité comptable par le cabinet.

| Décision antérieure | État observé dans la branche | Conclusion |
|---|---|---|
| Spec 4 décembre : SQL comme moteur unique ; lectures identiques Java/Supabase ; société et droits vérifiés côté serveur ; historique inconnu `NULL` ; projection sans écriture ; erreur explicite/reprise ; export du filtre visible. | V200 expose plan et rapport côté SQL, Java et Supabase ; hooks épuisent les pages par tenant ; cache tenant-scopé ; pages affichent les erreurs ; le plan sépare écritures et projection. | **Intégré.** Les migrations jumelles concordent et les plans/tests documentent ces cas. |
| Spec 4 décembre : rouvrir le formulaire d’acquisition existant depuis `/assets/master-data` et éviter un second achat. | L’acquisition réutilise la ligne AP comptabilisée, ses valeurs figées et sa source ; un actif regroupé par ligne ; idempotence et annulation motivée avant utilisation. | **Intégré.** Le formulaire direct reste aussi disponible pour les ouvertures et les actifs sans facture QERP. |
| Spec 5 décembre : comptes 2x/28x/68x lisibles et configurables, paramètres modifiables, localisation existante ou « Autre localisation », et circuit Stocks pour les équipements suivis. | Paramètres réels dans Catégories et amortissements ; l’éditeur propose les valeurs tenant, enregistre une nouvelle localisation, et renvoie les équipements liés au circuit Stocks. | **Intégré pour ces parcours.** Les paramètres métier ne sont pas verrouillés dans le code. |
| Spec 5 décembre : suivi individuel mensuel/annuel civil, sans transformer la synthèse annuelle en comptabilisation annuelle ; plan avec origine réel/prévision ; responsive 320/390/768/1440. | Plans et vues mensuelles/annuelles existent ; les actions de posting restent mensuelles ; tests responsive et recette de masquage existent. | **Intégré.** La vue annuelle est de consultation, pas une fréquence comptable supplémentaire. |
| Audit 19 : fiche imprimable avec dotations comptabilisées mois par mois et exports de la sélection. | La fiche détail et son plan impriment les lignes enregistrées ; registres/transactions exportent les données filtrées. Le plan futur est servi par V200. | **Intégré**, sous réserve que l’utilisateur distingue le calendrier prévisionnel des pièces comptabilisées. |
| Audit 19 : onglets factices « méthodes, correspondances, cycles de maintenance » à supprimer/remplacer ; paramètres Immobilisations restant à rendre réels. | `AssetsSettings` a les onglets Catégories et amortissements, Rôles et audit, Comptabilisation. Les comptes sont liés par catégorie ; méthodes, coefficients dégressifs et prorata ont des champs réels. Les faux cycles de maintenance ont été retirés. | **Partiellement intégré par conception.** Les onglets financiers fictifs ont été remplacés ; les cycles de maintenance ne sont pas un paramètre caché, car le module Maintenance n’existe pas encore. |
| Audit 21 et audit 19 : ne pas présenter la maintenance comme implémentée ; les anciennes pages d’exemple ont été supprimées. | Les composants `AssetsControl` et `FixedAssets` calculent des alertes d’échéance depuis `next_maintenance`/garantie ; aucun ordre de travail, réparation, temps ou pièce consommée n’est montré par les parcours Immobilisations audités. À la relecture, la bannière disait encore « maintenance tracking » ; elle indique maintenant des rappels de date. | **Écart de libellé corrigé dans le checkout.** Le workflow de maintenance reste explicitement hors périmètre défini. |
| Spec 5 décembre : transfert physique par Stocks lorsque l’actif est un équipement suivi ; sinon sélectionner/éditer la localisation. | L’emplacement courant est éditable pour les actifs non gérés dans Stocks ; un actif lié à un équipement indique la route Stock. `AssetsTransactions` recense acquisition, dotation et cession, pas les changements d’emplacement. | **Partiellement intégré.** Pas de journal générique de transferts ou de garde par événement dans Immobilisations. Le besoin d’historique doit être confirmé. |
| Audit 16 / global : cycle Acquire to Retire, intégration Finance, protection des écritures et validation expert-comptable SYSCOHADA. | Les catégories alimentent les écritures ; dotation et sortie contrôlent la période comptable ouverte ; sources et pièces sont reliées ; statuts et rôles existent. Les audits demandent encore validation d’états par un expert-comptable ; aucune recette de clôture pilote signée n’est consignée ici. | **Intégration technique présente ; validation d’exploitation comptable à faire.** Cela reste un critère de sortie pilote si le module écrit en comptabilité réelle. |
| Audit global 14 : classement produit historique des Immobilisations = **SHOULD HAVE** ; Maintenance est un module d’aperçu séparé, à périmètre réduit et dépendant d’une spécification EAM. | La branche a un socle Immobilisations plus large, mais aucun document de décision retrouvé ne reclasse explicitement ce module en MUST HAVE pour le MVP global. La maintenance réduite proposée concerne OT, pièces, temps, analytique et historique, non les seuls champs de l’actif. | **Décision de produit non retrouvée.** Ne pas déduire de la livraison V200–V203 que tout le module Immobilisations devient MUST HAVE, ni confondre Immobilisations avec EAM/Maintenance. |

## 8. Écarts confirmés entre attentes anciennes et parcours actuels

1. **Confidentialité serveur des montants — à arbitrer en priorité.** Le droit `view_sensitive` masque les représentations visuelles et empêche la requête Reporting dédiée sans ce droit. Les policies et réponses SQL/API existantes n’ont pas été durcies par cette correction. Si les rôles non financiers ne doivent pas lire les montants, un contrôle serveur doit être ajouté et testé avant d’appeler ce besoin terminé.
2. **Maintenance — alertes seulement.** Les dates d’entretien et de garantie servent aux alertes ; pas de workflow d’intervention ou d’historique opérationnel intégré au module Immobilisations. Spécification EAM et validation du responsable maintenance restent nécessaires avant de l’inclure.
3. **Mouvement physique — traçabilité incomplète hors Stocks.** Une localisation courante est conservée ; pour le matériel lié à Stocks, utiliser ses mouvements. Pour les autres actifs, pas de chaîne source → destination → responsable → date démontrée par les écrans audités.
4. **Vente — écriture de cession sans lien de facture client démontré.** Le formulaire permet type vente/mise au rebut, date, prix, banque/créance et observations ; V202 lie la sortie à la pièce comptable. Aucun lien de vente à une facture client n’est établi dans le parcours Immobilisations audité. Confirmer si la facture doit être exigée du MVP ou si l’écriture de cession suffit.
5. **Ouvertures — saisie unitaire, pas reprise en volume établie.** La fiche directe prend les cumuls et leur date d’arrêté ; une procédure d’import massif et son rapprochement ne sont pas inclus dans les preuves V200–V203.
6. **Périmètre produit — proposition antérieure non validée.** L’audit global 14 est une proposition à valider et place Immobilisations en SHOULD HAVE. Il faut que le propriétaire confirme explicitement son statut et l’entreprise pilote, plutôt que de transformer le niveau d’achèvement du code en décision de roadmap.

## 9. Résultat de la reprise

La seule incohérence concrète entre une décision antérieure et le texte livré était la bannière qui faisait croire à un suivi opérationnel de maintenance. Le texte a été remplacé par « Rappels de date de maintenance et de garantie, amortissements et comptabilisation automatique » et un test de régression a été ajouté dans `src/pages/__tests__/FixedAssets.test.tsx`.

Le test n’a pas pu être exécuté dans ce checkout : `npm.cmd test -- ...` s’arrête avant Vitest car `node_modules/.bin/vitest.cmd` est absent (`vitest` non reconnu). Aucun résultat de test frais n’est revendiqué. Le plan du 8 décembre consigne des tests antérieurs réussis (65 tests ciblés, 12 parcours Chromium préparatoires, TypeScript et lint), mais la recette visuelle authentifiée sur les installations réelles n’a pas rendu le `<main>` ; les résultats de cette recette ne peuvent donc pas prouver le masquage en situation réelle.

**Conclusion pour le périmètre déjà défini :** aucun workflow manquant n’a été trouvé qui soit à la fois explicitement approuvé et suffisamment spécifié pour être ajouté sans décision métier. Le correctif de libellé est fait. Maintenance opérationnelle, journal de garde hors Stocks, lien de vente à une facture client, import massif, règle serveur de confidentialité, politique de clôture et statut MUST/SHOULD du produit restent des options ou décisions du propriétaire; l’audit ne les traite pas comme des tâches déjà autorisées. Pas de nouvelle migration, changement de base ni publication lors de cette reprise.
