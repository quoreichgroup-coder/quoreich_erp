# W0 — Audit du code et écarts du nouveau MVP Fixed Assets

Date : 9 décembre 2026. Autorisation utilisateur explicite : « J’autorise W0 : audit du code en lecture seule et création du rapport d’écarts. » Cette autorisation couvre la lecture et les livrables documentaires; elle ne valide ni W1–W7 ni les Gates. Les manifestes sources sont conservés tels quels.

## Conclusion

Le socle V209 existe, mais **le nouveau MVP n’est pas intégralement réalisé**. L’ancien audit clôturait un périmètre plus limité. Les principales extensions portent sur AUC, composants, allocations multi-actifs, estimations et dépréciations, inventaire patrimonial, corrections coordonnées et rapprochement FA–GL. Ces sujets restent à qualifier; leur absence de preuve ne vaut pas automatiquement autorisation de construire.

La matrice `W0_MATRICE_ECARTS.csv` reprend les 100 identifiants du catalogue sans inventer les 5 940 conditions ou 1 240 réserves manquantes. Les classifications et critères proposés sont des conclusions d’audit, pas des décisions normatives approuvées.

## Baseline et méthode

- Code lu dans `C:/Users/Abdouramane/.codex/worktrees/20eb/QERP`, branche locale `module/immobilisations`, HEAD vérifié : `3a4fe9b11057a048361f55950802e2ad49055026` (identique au SHA historique du manifeste).
- État Git observé : seul `docs/audit-erp/42-reprise-fixe-immobilisations.md` modifié; aucun changement de code dans cet arbre au contrôle W0.
- 180 fichiers Flyway dans cette branche, dont V75, V200–203 et V206–209. Ce nombre ne décrit pas les branches des autres sessions ni la dernière migration globale.
- Lecture des pages, hooks, contrôleur Java, migrations, scripts SQL et inventaire des tests. Recherches ciblées sur les concepts nouveaux, sans preuve universelle d’absence.
- Les empreintes des 15 pièces listées dans `SHA256SUMS.txt` concordent avec le paquet fourni. Les deux nouveaux livrables W0 ne font pas partie de cette liste initiale.
- La vérification de la référence Git distante a échoué : Git n’avait pas d’identifiants réseau (`SEC_E_NO_CREDENTIALS`). Le SHA distant n’est donc pas confirmé pendant W0.
- Aucun test exécuté, aucune mutation métier, migration, installation de dépendance, commit, push ou déploiement pendant W0. La lecture Git utilise une exception `safe.directory` limitée à la commande, sans modifier la configuration globale.
- Les résultats historiques de l’audit final restent HISTORIQUES : 11 Playwright simulés, 3 réels, 21 Java ciblés et relance de 3 tests API. Ils ne constituent pas une qualification du nouveau MVP.

## Constats vérifiables et backlog proposé

| ID | Constat et preuve dans le worktree | Impact / lots proposés | Critère de recette proposé |
|---|---|---|---|
| W0-01 | `use-asset-read.ts:23–31` : Java retourne la liste; Supabase parcourt les pages de 500 puis accumule les lignes. `AssetsMasterData.tsx:137` utilise les filtres de table côté client. | F010, F026; FA-BL-021/047/051/054. Exhaustivité ne signifie pas pagination serveur à la demande. | Recherche, tri et pagination au serveur; aucune liste complète chargée pour afficher une page; benchmark CAP-01/02/03 avec budget à approuver. |
| W0-02 | `AssetOpeningImportDialog.tsx:77` accepte uniquement CSV; V208 borne le lot à 500 et assure l’atomicité. | F023/026/027/028; FA-BL-019/020/021. XLSX, mapping Sage et reprise volumineuse non démontrés dans le circuit dédié. | Préserver rollback du CSV; définir mapping, rapport de rejets et reprise contrôlée avant extension. |
| W0-03 | V201, index `assets_acquisition_one_per_line` : une ligne AP ne peut alimenter plusieurs fiches. | F017; FA-BL-017/018. L’allocation multi-actifs exige un contrat nouveau. | Somme des allocations égale au coût source, arrondis explicites, concurrence et annulation sans double achat GL. |
| W0-04 | V75:190–191 protège durée, résiduel, coût et catégorie après utilisation. Aucune procédure dédiée de révision n’a été identifiée dans le contrôleur Assets et les migrations Assets examinées. | F041–048; FA-BL-028/029/030. Une modification simple de fiche ne constitue pas une révision prospective historisée. | Date d’effet, justification, historique et calcul indépendant des valeurs futures; périodes closes inchangées. |
| W0-05 | V206:10–19 attribue `assets.view_sensitive` aux rôles système `admin`, `accountant`, `asset_admin`, `asset_accountant`. | F091/094; FA-BL-010/041. Écart potentiel avec « administrateur technique sans privilège financier implicite » : le rôle technique n’est pas identifié séparément. | Définir le rôle technique avec IAM; tests négatifs de lecture et export sans droit financier, sans retirer arbitrairement les droits métier existants. |
| W0-06 | V209 refuse les annulations isolées et fige la cession liée; `AssetsController.ACTIONS` expose `dispose_asset_from_ar_line`, pas une correction coordonnée. | F068/069; FA-BL-036/037. Protection présente; procédure de correction coordonnée non démontrée. | Contrat AR/FA/GL validé, correction équilibrée et traçable, conservation de l’origine, refus de double effet. |
| W0-07 | `AssetsControl.tsx:64` contrôle VNC, cumul, présence d’une pièce et cohérence arithmétique des KPI sur les données chargées. | F075/085/086; FA-BL-039/049. Cela ne prouve pas un rapprochement avec les soldes du GL par livre/devise/compte/période. | Comparaison indépendante FA–GL avec écarts expliqués, couverture des pending/consolidated/reversed et valeurs inconnues conservées. |
| W0-08 | Textes français directs dans `AssetInvoiceDisposalForm.tsx`, `AssetOpeningImportDialog.tsx`, `AssetsControl.tsx`; absence d’un parcours EN complet démontré. | F090; FA-BL-045/046. Les tests responsive historiques ne prouvent ni i18n complète ni accessibilité. | FR/EN, navigation clavier, focus, contraste, thèmes et cibles tactiles selon critères approuvés. |
| W0-09 | Six pages identifiées : FixedAssets, AssetsMasterData, AssetsTransactions, AssetsControl, AssetsReporting, AssetsSettings. Pièces jointes présentes dans la fiche; moteur et reporting serveur existants. | F001–005/008/031–038/081–084 : préserver les circuits existants. | Non-régression ciblée, aucun remplacement de moteur ou de Design System. |
| W0-10 | AUC, composants, dépréciations, campagnes patrimoniales et nouveaux contrats EAM/Production non démontrés par la lecture du module. Des campagnes Stocks existent dans `InventoryCampaignPanel.tsx`. | F006/007/018–020/044–048/056–060/078–080. VERIFY/REUSE, sans conclure que tout est à construire. | Examiner les contrats des modules propriétaires et leurs branches avant toute création de modèle concurrent. |

## Inventaire technique

SQL : V75 moteur et sorties; V200 lectures/plans/reporting; V201 acquisition AP; V202 relation sortie–pièce; V203 localisation; V206 confidentialité/création; V207 mouvements append-only; V208 reprise atomique; V209 cession AR et gardes Stocks/GL. Les fonctions et vues existantes sont le socle à préserver.

API : `services/api/src/main/java/com/quoreich/qerp/modules/assets/AssetsController.java`, liste d’actions autorisées, catégories, fiches, sources AP/AR, sorties, dotations, reporting et paramètres. Frontend : six pages ci-dessus; hooks `use-asset-read`, `use-asset-accounting`, `use-asset-acquisition`, `use-asset-sale-invoice`, `use-asset-locations`; composants de reprise, acquisition, cession, plan et localisation.

Tests présents : `AssetsPlanIT`, `AssetsAcquisitionIT`, `AssetSensitiveReadsIT`, `ImmobilisationsIT`, `StocksCrmAssetsApiIT`; tests Vitest des pages/hooks/rôles; Playwright `stock-assets-responsive`, `assets-followup-responsive`, `assets-integration/stock-gl`; scripts `verify-assets-remaining.sql` et `verify-assets-sale-invoice.sql`. Présence constatée, exécution SKIPPED pendant W0. Aucun benchmark CAP ni dataset indépendant complet du nouveau MVP n’est attesté.

## Sources et risques de décision

MASTER local, manifeste, catalogue, backlog et feuille de route lus. Ils déclarent une baseline PARTIAL. Les 30 lignes de SOURCE_COVERAGE indiquent ORIGINAL_TEXT_NOT_EXPORTED. Les textes complets SGF/QBMG/MASTER programme ne sont pas présents dans ce paquet; SOURCE_GAPS précise aussi l’absence des directives UI, KPI, rapports, suites, critères et contrats originaux. Leurs validations ne peuvent pas être déduites des seuls compteurs.

Les priorités du catalogue sont conservées. Les classifications VERIFY restent des investigations; elles ne deviennent pas BUILD sans démonstration et autorisation. La maintenance, le GL, IAM, Production et Downtime restent propriétaires de leurs fonctions. Aucune nouvelle réservation de migration n’est effectuée par W0.

## Statuts et dossier de soumission

| Contrôle | Statut W0 |
|---|---|
| Lecture du paquet et identification du HEAD local | PASSED |
| Inventaire du socle et matrice des 100 libellés | PASSED documentaire; pas une validation métier des 100 fonctions |
| Exhaustivité des exigences originales | BLOCKED : sources manquantes |
| Exécution SQL/Java/UI, concurrence et benchmarks | SKIPPED : audit en lecture seule |
| Parité réelle cloud/on-premise et état du déploiement | Non recontrôlés pendant W0; historique V209 non basculée |
| Validation W1–W7, Gate A/B et release | BLOCKED : non accordées par l’autorisation W0 |

Ordre proposé après revue : clarifier les sources et le rôle technique; cadrer les contrats d’acquisition/AUC et de révision; définir rapprochement et correction coordonnée; réutiliser les contrats d’inventaire; améliorer pagination/i18n; qualifier parité, concurrence et capacité sur jeux indépendants. La matrice donne pour chaque libellé la preuve ou la limite et le lot proposé. W0 est livré pour revue, sans auto-validation de Gate.

## Addendum W0 — reprise du checkout partagé (10 décembre 2026)

Une vérification documentaire distincte a été faite dans le checkout partagé `module/stocks`, HEAD `137f617c13c259cafc9232db57c067698678ec69`. Ce checkout n’est pas le worktree `module/immobilisations` décrit dans la baseline ci-dessus. Il contient 30 fichiers suivis modifiés et plusieurs fichiers Assets non suivis, dont les migrations V200–V203 et leurs jumelles Supabase. Leur auteur et leur état de qualification ne sont pas établis; ils restent du travail partagé non commité. Aucun fichier applicatif n’a été modifié pendant cette reprise W0 et aucun test n’a été lancé.

Lecture structurelle des changements présents dans ce checkout :

- V200 expose des KPI corrigés, un plan d’amortissement enregistré/projeté et un reporting mensuel qui conserve les valeurs historiques inconnues comme indisponibles.
- V201 propose la création d’une fiche à partir d’une ligne AP comptabilisée, vérifie la cohérence de la pièce et du compte GL, conserve la provenance et protège l’annulation avant toute utilisation.
- V202 ajoute une clé étrangère entre la cession et sa pièce comptable, après contrôle de cohérence multi-société.
- V203 réutilise les entrepôts et le lien vers le matériel pour les localisations, et bloque la modification directe d’une localisation gérée par Stocks.
- Les contrôleurs, hooks, écrans et tests contiennent des raccordements correspondants. Leur présence dans un diff non commité ne vaut pas validation de migration, de sécurité, de parcours ou de résultat de test.

Écarts toujours visibles à ce niveau de preuve : les hooks de lecture accumulent toutes les pages de 500 lignes avant affichage; le contrat d’acquisition consomme une ligne AP par fiche et ne démontre pas l’allocation d’une ligne à plusieurs actifs; le CSV reste le seul format d’import attesté; aucune procédure de révision prospective historisée, correction coordonnée de cession, définition séparée du rôle technique ni couverture complète FR/EN n’a été démontrée par cette inspection. Le rapprochement indépendant des soldes FA–GL et les exigences détaillées du MASTER restent à établir.

La session RH a confirmé qu’elle n’a aucune réservation ou modification Assets. Son PR #28 est ouvert, non fusionné et sans conflit; le run GitHub Actions #201 a été vérifié en succès sur `af66ada`. Une autre session locale a indiqué n’avoir changé aucun fichier source. Cela ne permet pas d’attribuer les changements non commis du checkout `module/stocks`.

Le catalogue conserve les 100 fonctions à `CANDIDATE_PENDING_AUDIT` et le backlog les 60 lots à `PENDING_AUDIT` / `NOT_AUTHORIZED`; W0 n’en change pas les statuts. Le manifeste SGF R06 relu au même moment demeure `Gate A: PENDING`, `Gate B: NOT_ASSESSED`, `EXEC-000/001: NOT_AUTHORIZED`, `merge: NOT_AUTHORIZED`, `productionDeployment: NOT_AUTHORIZED`. Cet addendum est un constat W0, pas une qualification, une soumission de Gate ou une autorisation d’exécution.
