# Audit final et état d’implémentation — Fixed Assets / Immobilisations

## Update PR #30 - 10 December 2026

- Rebased locally on `origin/main` at `2ba2e959934bbd0652345c388052da209026e0e9`, through V205. PR #30 remains open and unmerged.
- Asset migration numbering: former V200-V203 are now V206-V209; former Assets V206-V209 are now V223-V226. RH V210-V222 and their twins are untouched.
- Supabase twins are chronological and avoid RH timestamps. `npm run db:check-twins` passes: 181 pairs, V16 through V226.
- The two requested Playwright specs pass: 11/11. The fixtures now paginate secure Assets views and empty the current secure view names.
- Java 25 targeted integration checks pass against disposable PostgreSQL 18.6: `AssetsPlanIT` 9/9, `AssetsAcquisitionIT` 7/7, `AuthorizationsApiIT` 6/6, `IsolationSocietesIT` 4/4, `StocksCrmAssetsApiIT` 3/3, `SchemaMigrationIT` 7/7, `OpenApiContractIT` 4/4 and `ImmobilisationsIT` 1/1; 55 unit tests pass. This is targeted verification, not a full Maven suite run.
- Flyway validated and applied 196 migrations through V226 on disposable PostgreSQL 18.6. `npm run db:check-twins` passes (181 pairs); regenerated OpenAPI and `qerp-schema.ts` pass `npm run api:check`. The two requested Playwright specs pass 11/11.
- The qualified Assets changes are pushed to PR #30; GitHub reports it mergeable and CI is running on the latest head. No merge or on-site/cloud deployment has been performed.
- No merge or on-site/cloud deployment is included in this local correction.

Etat arrete le 10 decembre 2026. Branche `module/immobilisations`, baseline `origin/main` `2ba2e95`.

## Résumé d’état

Le lot V200–V209 de cette branche couvre les parcours operationnels listes ci-dessous, integres au modele Stocks `inventory_equipment` et au transfert GL `ASSETS`. Les verifications concernent les scenarios documentes et des donnees synthetiques; elles ne prouvent pas l'integralite du MASTER Fixed Assets MVP V1.0. La matrice W0 conserve des ecarts a qualifier : AUC, allocation multi-actifs, revision des estimations, rapprochement independant FA-GL, pagination et accessibilite/i18n.

La Maintenance reste hors périmètre. Le code est commité et poussé. La livraison sur les installations réelles reste à terminer : la validation fonctionnelle de la branche ne constitue pas une validation de production.

| Parcours convenu | État | Preuve / limite |
|---|---|---|
| Catégories et comptes SYSCOHADA (2x/28x/68x), valeurs par défaut et numérotation | Réalisé | V75, V206; API de création avec validations serveur et montants masqués sans `assets.view_sensitive`. |
| Acquisitions fournisseurs sans doublon | Réalisé | V201, annulation protégée après usage et trace AP conservée. |
| Reprise initiale CSV atomique (1–500), valeurs et durées héritées | Réalisé | V208; tests SQL d’import valide et rollback d’un lot invalide. |
| Calcul mensuel linéaire/dégressif, prorata, plafonds, arrondis, reprise et contre-passation | Réalisé | V75/V202; tests Java `AssetsPlanIT`, `ImmobilisationsIT`, scénario SQL. |
| Plan prévisionnel, reporting et vues KPI | Réalisé | Lectures sécurisées, périodes inconnues non inventées, droits couverts par tests ciblés. |
| Transferts et affectations du bien, journal append-only, pagination | Réalisé | V203/V207; les biens suivis par Stocks restent gérés dans Stocks. |
| Intégration au registre de matériel Stocks et verrouillage du bien capitalisé | Réalisé | V171 + V209; Playwright réel voit le matériel et son code d’immobilisation. Sortie refusée tant que la garde n’est pas rendue. |
| Transfert des écritures vers le GL | Réalisé | Panneau `ASSETS` remplace l’ancien agrégat; Playwright réel vérifie la simulation, la confirmation et le passage de la cession de `pending` à `posted`. |
| Cession depuis facture client déjà comptabilisée | Réalisée et testée | V209 lie la ligne source, reprend date/prix HT, ne duplique pas client/produit, protège facture/ligne/pièces contre les annulations isolées; formulaire dédié. SQL réel vérifie idempotence, équilibre et refus. Playwright sélectionne la facture, enregistre la cession et conserve sa référence après transfert GL. |
| Mise au rebut | Réalisée | Parcours distinct de la vente; saisie de prix retirée du formulaire de vente autonome. |
| Maintenance et interventions | Hors périmètre | Les rappels de garantie/dates existants ne sont pas un module de maintenance. |

## Références ERP et adaptation

Les parcours officiels ERPNext de [vente d’un bien](https://docs.frappe.io/erpnext/selling-an-asset), de [mise au rebut](https://docs.frappe.io/erpnext/scrapping-an-asset), de [mouvement](https://docs.frappe.io/erpnext/asset-movement) et de [droits par rôle](https://docs.frappe.io/erpnext/role-based-permissions) ont été vérifiés. QERP conserve son moteur d’amortissement SYSCOHADA et son Grand livre : une facture client déjà comptabilisée conserve seule le produit et la créance; la sortie d’actif comptabilise la dotation éventuelle puis le coût, les amortissements cumulés et la VNC. Le matériel prêté ou affecté passe par le registre Stocks, qui porte la garde et l’historique des mouvements.

## Vérifications effectuées

- 11 tests Playwright simulés des listes et fiches Stock/Immobilisations : réussis.
- 3 tests Playwright sur PostgreSQL 18.6 et PostgREST temporaires : matériel lié dans Stocks, chargement du workflow GL `ASSETS`, sélection facture → cession → transfert GL réussis. Données synthétiques sur base jetable.
- 21 tests Java ciblés (achats, droits montants, plan, API actifs et stocks) sous JDK 25 avec 180 migrations jusqu’à V209 : réussis. Une assertion numérique corrigée attend maintenant la valeur JSON `600000` plutôt qu’un type décimal artificiel.
- Après ajout de l’assertion GET `/api/v1/assets/sale-invoice-sources`, les 3 tests `StocksCrmAssetsApiIT` réussissent.
- `npm run build`, 2 tests Vitest de `AssetsTransactions`, `api:check` et `db:check-twins` : réussis; 165 paires Flyway/Supabase synchronisées jusqu’à V209.
- `verify-assets-remaining.sql` et `verify-assets-sale-invoice.sql` ont été exécutés sur des bases synthétiques jetables. Le dernier vérifie notamment l’absence de double produit/créance, l’équilibre, l’idempotence, l’isolation tenant, les avoirs et contre-passations refusés; les fixtures sont annulées.
- Après le rebase, les snapshots `qerp-api.json` et `qerp-schema.ts` ont été régénérés; `api:check` confirme leur cohérence. `SchemaMigrationIT` passe 7/7 sous Java 25 sur PostgreSQL 18.6 avec 196 migrations jusqu’à V209.

Les conteneurs de recette ont été supprimés par les scripts. Docker Desktop reste lancé après la recette; son démarrage a aussi réactivé les conteneurs configurés pour démarrer avec lui. Aucun déploiement métier n’a été effectué dans le cadre de cette reprise. La base locale consultée reste en V203 avec deux immobilisations; elle n’inclut donc pas V206–V209.

## Conclusion de périmètre

Le lot V200–V209 et les parcours operationnels listes dans ce rapport sont presents dans la branche et verifies pour les scenarios recenses. Les ecarts de la matrice W0 du MASTER V1.0 restent a qualifier; l'achevement de tout le nouveau MVP n'est pas affirme ici. La Maintenance et les interventions restent exclues. La version V209 n'est pas declaree installee sur site ou en ligne.

## Dépendances et limites

| Dépendance | Usage dans Immobilisations |
|---|---|
| Société, utilisateurs et autorisations | Isolation des sociétés, droits d’opération et lecture séparée des montants. |
| Grand livre, comptes et périodes fiscales | Comptabilisation, comptes de catégorie, contrôle des périodes et transfert `ASSETS`. |
| Achats / factures fournisseurs | Acquisition à partir d’une ligne validée, coût hérité et traçabilité de la source. |
| Stocks / registre des équipements | Garde et mouvements du matériel capitalisé; retour de garde obligatoire avant sortie. |
| Clients / factures clients | Vente depuis une ligne déjà comptabilisée; date et prix hérités sans double créance ni double produit. |

La vente exige une ligne de quantité un, un compte explicite de produit de cession, une facture effectivement passée au GL et sans avoir. Les sorties historiques ne reçoivent aucun lien source inventé. Les protections refusent un avoir ou une contre-passation isolée après liaison; aucun parcours de correction coordonnée facture–cession n’est revendiqué. Les résultats de tests portent sur les scénarios listés, sans prétendre couvrir toutes les combinaisons possibles de paramétrage.

## État de livraison vérifié

| Élément | État au dernier contrôle |
|---|---|
| Commit et push | Le rebase et les fichiers régénérés sont prêts pour publication dans la PR Immobilisations vers `main`. |
| Sauvegardes locales | Base PostgreSQL, JAR, identité API, rôles et deux interfaces sauvegardés. |
| Paquet API V209 | Construit à partir du JAR installé; seul le contrôleur Immobilisations change, avec ajout de V206–V209. |
| Répétition sur copie restaurée | Réussie : Flyway applique exactement quatre migrations de V203 à V209; les deux immobilisations restent présentes. Ce décompte ne prouve pas à lui seul la conservation de chaque colonne métier. |
| Installation sur site | API saine; base réelle encore en V203. Interface `http://localhost:8081` répond HTTP 200. |
| Supabase / interface cloud | Connexion vérifiée, 23 immobilisations, registre Stocks présent, fonction V209 absente. Interface locale connectée au cloud `http://localhost:8091` répond HTTP 200; aucun domaine public déployé n’est attesté. |
| Bascule V209 sur les installations | Non effectuée. Les serveurs démarrés servent la version antérieure. |

Les preuves privées de préparation se trouvent dans `output/assets209-deployment-20261209T130504` du workspace principal, notamment `api-preservation.json` et `stage-migrate.log`. Le conteneur de répétition `qerp-assets209-stage-db` est distinct des installations; sa suppression n’est pas attestée à cette date.

Pour clôturer la livraison : terminer les vérifications de conservation des données et de compatibilité API/interface, préparer la sauvegarde cloud et sa migration, publier les deux variantes, puis effectuer une recette en lecture seule sur les installations. Ces opérations restent à faire; aucun nouveau développement fonctionnel n’est identifié dans le périmètre délimité.

Voir aussi [le détail de la cession depuis facture client](43-cession-immobilisation-facture-client.md).
