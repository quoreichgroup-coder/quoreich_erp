# Commerce international, lot 1 « Socle » : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** un seul écran Paramètres → International (pays de la société, profils par pays) dont les valeurs sont reprises par les fiches clients, les fiches fournisseurs et les commandes d'achat.

**Architecture:** une migration V206 (jumeau Supabase) crée la référence des pays, les réglages et profils par société, les adresses de livraison et la fonction `trade_defaults` (SECURITY INVOKER, sous RLS) qui résout chaque valeur avec sa source. Les réglages « pays de la société / détection / UEMOA locale » quittent `import_settings`. Le front lit tout par un hook unique (Supabase ou API Java), l'API Java expose les mêmes routes sur site.

**Tech Stack:** PostgreSQL 18 (Flyway + Supabase), Spring Boot 4.1 (`modules/trade`, base `platform/Sql`), React 19 + TanStack Query, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-08-commerce-international-design.md` (sections 4, 5, 6 « Paramètres → International » et « Fiche client », 11, 12 lot 1, 13 critères 6 à 11).

## Global Constraints

- Branche `module/international-socle`, créée depuis `main` **après** la fusion des PR #23 et #26 ; jamais de déploiement nuage sans accord explicite du propriétaire.
- Migration `V206__commerce_international_socle.sql` et son jumeau `supabase/migrations/<horodatage>_commerce_international_socle.sql`, même SQL exécutable (`npm run db:check-twins`). Revérifier le numéro libre (`flyway_schema_history` de `qerp`, tous les arbres de travail : V200–V203 existent dans le dossier principal) et le code d'erreur libre (dernier vu : `QG040` → utiliser `QG041`).
- La migration se termine par `SELECT public.install_tenant_isolation_triggers();`.
- Aucun profil, aucun code TVA, aucune valeur légale créés d'office. Seule la référence des pays est livrée.
- Toute fonction ajoutée qui prend un identifiant vérifie qu'il appartient à la société de l'appelant ; aucune fonction SECURITY DEFINER exposée avec un paramètre société (`IsolationSocietesIT.fonctionsAParametreSocieteRevues`).
- Nouveau droit `trade.settings` (admin par défaut) : catalogue 160 → 161 (`AuthorizationsApiIT` lignes 95 et 177, `ALL_PERMISSIONS` de `tests/e2e/fixtures/test.ts`).
- Textes en français, notices FR/EN dans `src/i18n/locales/{fr,en}/`. Écrans vérifiés à 320, 390, 768, 1440 px, sans défilement horizontal, cibles ≥ 44 px sous 768 px.
- Une société qui ne remplit rien garde exactement le comportement actuel (critère 9 : même nombre de champs pour une vente locale).

## Review Focus

- **Client ou fournisseur sans pays** : traité comme local, aucun profil appliqué, aucune erreur. Test : Task 2 `sansPaysToujoursLocal`.
- **Pays de la société vide** : la détection retombe sur la devise étrangère comme aujourd'hui (V188). Test : Task 2 `paysSocieteVideSuitLaDevise`.
- **Profil désactivé ou valeur désactivée** (code TVA, compte, transitaire inactif) : ignorée par la résolution, source suivante utilisée. Test : Task 2 `valeurDesactiveeIgnoree`.
- **Pays ajouté à deux profils du même usage** : refusé avec un message qui nomme l'autre profil ; un profil « achats » et un profil « ventes » peuvent partager un pays. Test : Task 1 `paysDansUnSeulProfilParUsage`.
- **Identifiant d'une autre société** (profil, transitaire, adresse, code TVA) : refusé, par Supabase comme par l'API. Test : Task 1 `isolationProfilsEtAdresses`, Task 4 `routesRefusentAutreSociete`.

---

### Task 1: Schéma du socle (V206)

**Files:**
- Create: `services/api/src/main/resources/db/migration/V206__commerce_international_socle.sql`
- Create: `supabase/migrations/20261209100000_commerce_international_socle.sql` (copie exacte)
- Create: `scripts/schema/generer-pays.mjs` (génère le bloc `INSERT INTO public.countries` ; sortie collée dans la migration, puis relue)
- Test: `services/api/src/test/java/com/quoreich/qerp/CommerceInternationalSocleIT.java`
- Modify: `services/api/src/test/java/com/quoreich/qerp/AuthorizationsApiIT.java:95,177` (160 → 161), `tests/e2e/fixtures/test.ts` (`ALL_PERMISSIONS` + `trade.settings`), `SchemaMigrationIT` (colonnes retirées de `import_settings`, si le manifeste les déclare)

**Interfaces:**
- Produces (tables) :
  - `countries(code text PK CHECK ^[A-Z]{2}$, name_fr text NOT NULL, name_en text NOT NULL, is_uemoa boolean NOT NULL DEFAULT false)` ; lecture pour `authenticated`, aucune écriture. UEMOA = `BJ BF CI GW ML NE SN TG`.
  - `trade_settings(tenant_id uuid PK → tenants, home_country text → countries, auto_detect boolean NOT NULL DEFAULT true, uemoa_as_local boolean NOT NULL DEFAULT false, export_enabled boolean NOT NULL DEFAULT false, updated_at, updated_by)` ; lecture société, écriture `has_permission(auth.uid(),'trade.settings')`.
  - `trade_profiles(id, tenant_id, name text NOT NULL, usage text CHECK IN ('purchase','sale','both'), is_default boolean DEFAULT false, is_active boolean DEFAULT true, currency text CHECK ^[A-Z]{3}$, incoterm text CHECK IN (liste `INCOTERMS` de `src/lib/supplier.ts`), incoterm_place text, transport_mode text CHECK IN ('sea','air','road','rail','multimodal'), forwarder_id uuid → suppliers, payment_terms int CHECK 0..365, document_language text → languages(code), sale_tax_code_id uuid → tax_codes, bank_account_id uuid → bank_accounts, created_at, updated_at)` ; unique `(tenant_id, lower(btrim(name)))`, unique partiel `(tenant_id) WHERE is_default AND is_active`.
  - `trade_profile_countries(tenant_id, profile_id → trade_profiles ON DELETE CASCADE, country → countries, PK (profile_id, country))`.
  - `customers` + `legal_name text, country text → countries, city text, incoterm text (même CHECK), incoterm_place text, transport_mode text (même CHECK), forwarder_id uuid → suppliers, tax_code_id uuid → tax_codes`.
  - `customer_addresses(id, tenant_id, customer_id → customers ON DELETE CASCADE, label text NOT NULL, address text NOT NULL, city text, country text NOT NULL → countries, is_default boolean DEFAULT false, is_active boolean DEFAULT true)` ; unique partiel `(customer_id) WHERE is_default AND is_active` ; écriture = droits d'écriture des clients (`customers.manage`).
- Produces (reprise) : `trade_settings` rempli depuis `import_settings.home_country / auto_detect_import / uemoa_as_local`, puis ces trois colonnes supprimées de `import_settings` (`auto_create_file` reste).
- Produces (garde) : `guard_trade_profile_country()` BEFORE INSERT/UPDATE sur `trade_profile_countries` : refuse (`QG041`, « <pays> appartient déjà au profil « <nom> » pour les <achats|ventes> ») un pays présent dans un autre profil actif dont l'usage chevauche (`both` chevauche tout).
- Produces (droit) : `trade.settings`, module `trade`, libellé « Paramétrer le commerce international », accordé à `admin` (modèle V167 lignes 2-16).

- [ ] **Step 1: Write the failing IT** — classe `CommerceInternationalSocleIT` (modèle `CommandesImportIT` : base propre, `PostgresFixture`, deux sociétés A et B, un admin et un « Lecteur » dans A) avec :
  - `referencePays` : `countries` contient `BF`, `GH`, `FR` ; exactement 8 lignes `is_uemoa`.
  - `repriseDesReglagesImport` : une société avec `import_settings(home_country='BF', uemoa_as_local=true)` avant V206 a `trade_settings(home_country='BF', uemoa_as_local=true, auto_detect=true)` après ; `import_settings` n'a plus la colonne `home_country` (migration Flyway `target("205")` puis `migrate()`, comme `CompanySetupUpgradeIT`).
  - `droitReglages` : le Lecteur ne peut ni insérer ni modifier `trade_settings` / `trade_profiles` (0 ligne touchée ou 42501) ; l'admin peut.
  - `paysDansUnSeulProfilParUsage` : profil « Ghana » usage `sale` avec `GH` ; un second profil `both` avec `GH` → SQLSTATE `QG041`, message contenant `Ghana` ; un profil `purchase` avec `GH` → accepté.
  - `isolationProfilsEtAdresses` : dans A, un profil citant un transitaire, un code TVA ou un compte de B → `QG017` ; une adresse de livraison sur un client de B → refusée.
- [ ] **Step 2: Run it, expect FAIL** — `cd services/api && JAVA_HOME=/c/Users/Abdouramane/tools/jdk-25.0.5+8 ./mvnw -B -ntp verify -Dit.test=CommerceInternationalSocleIT -Dtest=none -Dsurefire.failIfNoSpecifiedTests=false` → échec : relation `countries` inexistante.
- [ ] **Step 3: Write `scripts/schema/generer-pays.mjs`** : parcourt `AA`…`ZZ`, garde les codes que `new Intl.DisplayNames(['fr'],{type:'region'})` résout en un nom différent du code (exclure `EU`, `UN`, `EZ`, `QO`, `XA`, `XB`, `ZZ`), écrit `('BF','Burkina Faso','Burkina Faso',true),…` trié par code ; marque UEMOA par la liste ci-dessus.
- [ ] **Step 4: Write V206** avec les objets de « Interfaces » ; réécrire `po_supply_type(_tenant, _supplier, _currency)` pour lire `trade_settings` (même résultat que V188) en s'appuyant sur `countries.is_uemoa` au lieu du tableau codé ; copier le fichier dans `supabase/migrations/` ; terminer par `install_tenant_isolation_triggers()`.
- [ ] **Step 5: Run the IT, expect PASS**, puis `npm run db:check-twins` → « jumeaux identiques », puis `CommandesImportIT` (la nature import / local ne change pas).
- [ ] **Step 6: Commit** — `git add` des fichiers ci-dessus ; message « International : socle V206 (pays, réglages, profils, adresses de livraison) ».

### Task 2: Résolution des valeurs par défaut

**Files:**
- Modify: V206 et son jumeau (même tâche tant que V206 n'est pas poussée)
- Test: `CommerceInternationalSocleIT` (nouvelles méthodes)

**Interfaces:**
- Consumes: tables de la Task 1.
- Produces:
  - `public.trade_nature(_country text) RETURNS text` (`'local' | 'international'`, STABLE, SECURITY INVOKER) : société de l'appelant ; `local` si pays vide, si pays = pays de la société, ou si `uemoa_as_local` et les deux pays sont UEMOA.
  - `public.trade_defaults(_kind text, _party uuid, _ship_country text DEFAULT NULL) RETURNS jsonb` (STABLE, SECURITY INVOKER ; `_kind` ∈ `customer|supplier`, sinon 22023 ; tiers d'une autre société → 42501). Résultat :
    `{"country","nature","profile":{"id","name"}|null, "currency":{"value","source"}, "incoterm":{…}, "incoterm_place":{…}, "transport_mode":{…}, "forwarder_id":{…}, "payment_terms":{…}, "document_language":{…}, "bank_account_id":{…}, "tax_code_id":{…}}`, `source` ∈ `party|profile|default_profile|company|null`.
  - Ordre (spec §5) : fiche du tiers → profil actif dont l'usage couvre le côté (`sale` pour client, `purchase` pour fournisseur) et qui contient le pays du tiers → profil par défaut actif → société (devise de `tenants`, rien d'autre). `tax_code_id` seul utilise le pays `_ship_country` (sinon celui du tiers). Une valeur pointant vers un code TVA, un compte ou un transitaire inactif est ignorée.
- [ ] **Step 1: Write the failing tests** :
  - `sansPaysToujoursLocal` : client sans pays → `nature = local`, `profile` null, `currency.source = company`.
  - `paysSocieteVideSuitLaDevise` : `home_country` vide, fournisseur `GH` en USD → `po_supply_type` donne `import`, en XOF → `local`.
  - `profilPuisFiche` : profil « Ghana » (`sale`, USD, FCA, Ouagadougou, route, 45 j, `en`) ; client `GH` sans devise → `currency = {USD, profile}`, `incoterm_place = Ouagadougou` ; le même client avec devise EUR → `{EUR, party}`.
  - `profilParDefaut` : client `NG`, aucun profil ne contient `NG`, un profil par défaut EUR → `{EUR, default_profile}`.
  - `tvaSelonPaysDeLivraison` : client `GH`, livraison `CI` ; profil UEMOA avec code `EXPORT-UEMOA`, profil Ghana avec `EXPORT` → `tax_code_id` = `EXPORT-UEMOA`, `currency` vient du profil Ghana.
  - `valeurDesactiveeIgnoree` : code TVA du profil désactivé → `tax_code_id.value` null.
  - `uemoaLocale` : société `BF`, client `CI` → `international` ; avec `uemoa_as_local` → `local`.
- [ ] **Step 2: Run, expect FAIL** (fonction inexistante).
- [ ] **Step 3: Implement** les deux fonctions en SQL ; `GRANT EXECUTE … TO authenticated` après `REVOKE … FROM PUBLIC, anon`.
- [ ] **Step 4: Run, expect PASS** (IT complète + `IsolationSocietesIT`).
- [ ] **Step 5: Commit** — « International : résolution trade_defaults et nature locale / internationale ».

### Task 3: Les commandes d'achat reprennent le profil

**Files:**
- Modify: V206 et son jumeau (CREATE OR REPLACE des fonctions de déclencheur actuelles qui fixent `purchase_orders.currency` (V160) et `incoterm` (`default_po_dates`, dernière définition : lire `pg_get_functiondef` sur `qerp`))
- Test: `CommerceInternationalSocleIT.commandeReprendLeProfil`

**Interfaces:**
- Consumes: `trade_defaults('supplier', supplier_id)`.
- Produces: à l'INSERT d'une commande, si `currency` est vide → valeur de `trade_defaults` (fiche, profil, société) ; si `incoterm` est vide → idem. Une valeur saisie n'est jamais remplacée ; rien ne change à l'UPDATE.
- [ ] **Step 1: Test** `commandeReprendLeProfil` : fournisseur `GH` sans devise ni Incoterm, profil achats Ghana USD / FOB, cours USD saisi → commande créée sans devise ni Incoterm : `currency = USD`, `incoterm = FOB`, `supply_type = import` ; commande avec `currency = 'EUR'` explicite → EUR conservé.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** en appelant `trade_defaults` dans les deux déclencheurs (la fonction est INVOKER : vérifier qu'elle reste exécutable dans le contexte du déclencheur, rôle `authenticated` comme `qerp_api`).
- [ ] **Step 4: Run** l'IT, `CommandesImportIT`, `ProcurementApiIT`, `CycleDeVieAchatsIT` → PASS.
- [ ] **Step 5: Commit** — « International : les commandes d'achat reprennent le profil pays ».

### Task 4: API Java sur site

**Files:**
- Create: `services/api/src/main/java/com/quoreich/qerp/modules/trade/TradeController.java`
- Modify: `services/api/src/main/java/com/quoreich/qerp/customer/CustomerInput.java`, `CustomerView.java`, `CustomerQuery.java` (nouveaux champs) ; `modules/procurement/ProcurementController.java:412` (retirer `home_country`, `auto_detect_import`, `uemoa_as_local` de la liste autorisée)
- Modify: `services/api/openapi/qerp-api.json` (`./mvnw verify -Dqerp.openapi.update=true`), `src/api/qerp-schema.ts` (`npm run api:types`)
- Test: `services/api/src/test/java/com/quoreich/qerp/TradeApiIT.java`

**Interfaces:**
- Produces (routes, toutes sous RLS via `platform/Sql`) :
  - `GET /api/v1/trade/countries` → liste `countries`.
  - `GET /api/v1/trade/settings`, `PUT /api/v1/trade/settings` (colonnes `home_country, auto_detect, uemoa_as_local, export_enabled`).
  - `GET /api/v1/trade/profiles` (avec `countries: string[]`), `POST /api/v1/trade/profiles`, `PUT /api/v1/trade/profiles/{id}` (remplace aussi la liste des pays dans la même transaction), pas de DELETE (désactiver).
  - `GET /api/v1/trade/defaults?kind=customer|supplier&party={uuid}&shipCountry=XX` → le jsonb de `trade_defaults`.
  - `GET|POST /api/v1/customers/{id}/addresses`, `PUT /api/v1/customers/{id}/addresses/{addressId}`.
  - `CustomerInput` + `legalName, country, city, incoterm, incotermPlace, transportMode, forwarderId, taxCodeId` (pays : `^[A-Z]{2}$`, Incoterm dans la liste, transport dans la liste ; sinon message français, comme `problem()`).
- [ ] **Step 1: Test** `TradeApiIT` (MockMvc + `jwt()` comme `ProcurementApiIT`) : `reglagesEtProfils` (admin crée un profil Ghana avec `GH`, relit `countries == ["GH"]`), `lecteurRefuse` (PUT settings → 403), `defautsClient` (client `GH` → `currency.value == "USD"`), `routesRefusentAutreSociete` (profil de B → 403/404 ; adresse sur client de B → 403), `paysEnDoubleRefuse` (pays déjà dans un profil → 422 avec le message `QG041`).
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** le contrôleur (transaction `@Transactional` pour profil + pays) et les champs client.
- [ ] **Step 4: Run** `TradeApiIT`, `CustomersApiIT`, `OpenApiContractIT` (après régénération), `ArchitectureTest` → PASS ; `npm run api:check` → « correspond au contrat ».
- [ ] **Step 5: Commit** — « International : routes /api/v1/trade et fiche client étendue (sur site) ».

### Task 5: Logique et hook côté front

**Files:**
- Create: `src/lib/trade.ts`, `src/lib/__tests__/trade.test.ts`, `src/hooks/use-trade.ts`
- Modify: `src/hooks/use-sales-data.ts` (ou le hook client actuel) pour les nouveaux champs

**Interfaces:**
- Produces (`src/lib/trade.ts`) :
  - `type TradeSource = "party" | "profile" | "default_profile" | "company" | null`
  - `type TradeDefaults` = forme JSON de `trade_defaults` (Task 2).
  - `inheritedLabel(field: { value: string | number | null; source: TradeSource }, profileName: string | null, format?: (v) => string): string | null` → `"USD (profil Ghana)"`, `"30 j (profil par défaut)"`, `null` si la source est `party` ou vide.
  - `profileCountryConflicts(profiles: TradeProfile[], editing: TradeProfile): { country: string; profile: string }[]` (même règle que `QG041`, pour prévenir avant l'envoi).
  - `validateProfile(p): string | null` (nom requis ; devise 3 lettres ; délai 0..365).
- Produces (`src/hooks/use-trade.ts`, clé `["trade", …, tenantId]`, branche `isApiEnabled()`) : `useCountries()`, `useTradeSettings()`, `useSaveTradeSettings()`, `useTradeProfiles()`, `useSaveTradeProfile()`, `useTradeDefaults(kind, partyId, shipCountry?)`, `useCustomerAddresses(customerId)`, `useSaveCustomerAddress()`. Côté Supabase, une écriture qui ne touche aucune ligne est une erreur (`checkTouched`).
- [ ] **Step 1: Tests Vitest** : `inheritedLabel({value:"USD",source:"profile"},"Ghana") === "USD (profil Ghana)"` ; source `party` → `null` ; `default_profile` → `"EUR (profil par défaut)"` ; `profileCountryConflicts` signale `GH` entre un profil `sale` et un `both`, pas entre `sale` et `purchase` ; `validateProfile({name:" "})` → message de nom.
- [ ] **Step 2: Run** `npx vitest run src/lib/__tests__/trade.test.ts` → FAIL.
- [ ] **Step 3: Implement** `trade.ts` puis `use-trade.ts`.
- [ ] **Step 4: Run** → PASS ; `npx tsc --noEmit -p tsconfig.app.json` → 0 erreur.
- [ ] **Step 5: Commit** — « International : logique des valeurs héritées et hook use-trade ».

### Task 6: Écran Paramètres → International

**Files:**
- Create: `src/components/TradeSettingsPanel.tsx`, `src/components/CountrySelect.tsx`, `src/components/__tests__/TradeSettingsPanel.test.tsx`
- Modify: `src/pages/Settings.tsx` (onglet `{ id: "international", label: "International", icon: Globe }` après `currency`, rendu `<div className="max-w-5xl"><TradeSettingsPanel /></div>`), `src/i18n/locales/{fr,en}/settings.json` (`tabs.international`), `src/components/ImportProcess.tsx:241-263` (retirer les trois contrôles ; lien « Pays de la société et détection : Paramètres → International » vers `/settings?tab=international`), `src/components/ImportFiles.tsx:79` (`home_country` lu par `useTradeSettings`), `src/pages/Suppliers.tsx:215` (`CountrySelect` à la place du champ texte)

**Interfaces:**
- Consumes: hooks et fonctions de la Task 5.
- Produces: `CountrySelect({ id, value, onChange, allowEmpty?, label })` (liste triée par nom dans la langue de l'utilisateur, recherche au clavier, valeur = code ISO) réutilisé par les Tasks 7 et suivantes.
- Contenu : onglets « Société » (pays, export activé, UEMOA international / local, rappel de la détection) et « Profils pays » (liste en tableau ≥ 768 px, en cartes dessous ; dialogue de profil : nom, usage, pays multiples, valeurs du profil, « Profil par défaut », actif). Champs désactivés avec l'indication du droit `trade.settings` si l'utilisateur ne l'a pas. Aucun onglet « Documents exigés » ni « Change » dans ce lot.
- [ ] **Step 1: Test composant** (mock Supabase comme les autres tests de `src/components/__tests__`) : sans `trade.settings`, le bouton « Ajouter un profil » est désactivé ; un conflit de pays affiche « GH appartient déjà au profil « Ghana » » avant l'envoi ; enregistrer le pays de la société appelle l'upsert de `trade_settings` avec `home_country: "BF"`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** les composants et les modifications listées.
- [ ] **Step 4: Run** le test, `npx vitest run src/pages src/components` → PASS ; `npm run lint` → 0 erreur ; `npm run build && npm run i18n:budget` → sous le plafond.
- [ ] **Step 5: Commit** — « International : écran Paramètres → International ; réglages d'import déplacés ».

### Task 7: Fiche client internationale et adresses de livraison

**Files:**
- Create: `src/components/CustomerTradeSection.tsx`, `src/components/CustomerAddresses.tsx`, `src/components/__tests__/CustomerTradeSection.test.tsx`
- Modify: `src/pages/Customers.tsx` (section repliée sous « Devise du client » ; filtre « Pays à compléter » ; import de fichier : colonnes `Pays`, `Ville`, `Raison sociale` reconnues)

**Interfaces:**
- Consumes: `CountrySelect`, `useTradeDefaults("customer", id)`, `inheritedLabel`, `useCustomerAddresses`.
- Contenu (spec §6 « Fiche client ») : raison sociale, pays, ville, Incoterm et lieu, transport, transitaire, code TVA ; une valeur vide affiche la valeur héritée en gris via `inheritedLabel` ; section repliée tant que le pays est vide ou égal au pays de la société ; liste d'adresses (une par défaut, désactivation au lieu de suppression).
- [ ] **Step 1: Test composant** : client local (pays vide) → section repliée et aucun champ international dans le formulaire visible ; client `GH` avec profil Ghana USD → le champ devise vide affiche « USD (profil Ghana) » ; ajouter une seconde adresse « par défaut » retire le statut de la première dans la liste envoyée.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS ; lint, tsc.
- [ ] **Step 5: Commit** — « International : fiche client et adresses de livraison ».

### Task 8: Parcours, responsive, documentation

**Files:**
- Create: `tests/e2e/international-responsive.spec.ts` (simulé : `/settings?tab=international` et dialogue client, à 320, 390, 768, 1440 px ; aucun débordement, cibles ≥ 44 px ; mesure après les animations comme `rfq-responsive.spec.ts:47`)
- Create: `tests/e2e/parcours/108-international-socle.spec.ts` (nuage et sur site)
- Modify: `public/docs/user-guide.md` + `src/pages/Documentation.tsx` (section « International »), `CLAUDE.md` (une puce V206), `docs/audit-erp/42-achats-fournisseurs-audit-mvp.md` (P14 : lot 1 livré)

**Interfaces:**
- Parcours 108 : l'admin règle le pays `BF`, crée le profil « Ghana E2E-<run> » (ventes et achats, USD, FCA, route) ; crée un client au Ghana sans devise et voit « USD (profil Ghana E2E-<run>) » ; crée un fournisseur au Ghana, une commande sans devise ni Incoterm, et lit USD / FCA / « Import » ; le second membre (sans `trade.settings`) voit l'écran en lecture seule. Données conservées et préfixées comme les autres parcours. Le parcours désactive le profil à la fin pour rester rejouable.
- [ ] **Step 1: Write** les deux specs.
- [ ] **Step 2: Run** `npm run test:e2e -- tests/e2e/international-responsive.spec.ts` → PASS ; `npm run test:e2e` complet → 0 échec.
- [ ] **Step 3: Run** sur une copie de `qerp` (conteneur jetable comme pour V205), API à jour : `npm run test:e2e:sur-site -- --grep "108|20-achats|103"` → PASS ; journal : aucun accès nuage.
- [ ] **Step 4: Run** le parcours nuage 108 **seulement si** V206 est déployée sur le projet de recette avec l'accord du propriétaire ; sinon le noter comme non vérifié dans la PR.
- [ ] **Step 5: Run** les contrôles complets : `npm run lint`, les deux `tsc`, `npm test`, `npm run api:check`, `npm run build`, `npm run i18n:budget`, `npm run db:check-twins`, `./mvnw -B -ntp verify` → tout vert.
- [ ] **Step 6: Commit et PR** vers `main` — « International lot 1 : socle (V206) », corps listant les critères 6 à 11 de la spec et leur preuve.
