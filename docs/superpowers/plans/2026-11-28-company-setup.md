# Company setup and explicit modules — implementation plan

Approved conversation plan: mandatory resumable four-step setup for every new company; core only, then client administrator explicitly activates modules and their transitive dependencies. Existing companies retain access. New companies start without business modules. Permissions and company isolation remain conjunctive with activation in UI, API and Supabase.

## Interfaces

- Setup state: `{tenant_id,is_admin,status:'in_progress'|'complete',step:1|2|3|4,version:1,company:{name,legal_name,address,phone,email,rccm,tax_id,bank_details,currency},regional:{language,locale,timezone,languages}}`.
- GET `/api/v1/company/setup`, PUT `/api/v1/company/setup/steps/{step}`, POST `/api/v1/company/setup/complete`; PostgreSQL RPC equivalents `company_setup_state`, `save_company_setup_step(_step,_values)`, `finish_company_setup`.
- Activation preview `{requested,modules,already_active}` via POST `/api/v1/admin/modules/{module}/preview`; activate accepts confirmed `{modules}`. RPC `preview_module_activation(_module)`, `activate_module_group(_module,_modules)`, `deactivate_company_module(_module)`.
- Shared canonical module catalog includes CRM and HR; aliases normalized. Admin is core. Dependency activation atomic and administrator-only, no licence restriction in this version.

## Tasks

- [x] Database migration and Supabase twin, setup and activation transactions, restrictive access, API adapter.
- [x] Wizard/hooks with saved steps, validation, nonadmin waiting, FR/EN and responsive UI.
- [x] Canonical catalog, module management, scoped hooks and closed-by-default navigation.
- [x] Root route setup guard, activation guard, home without business queries, shared navigation and search integration.
- [x] Fresh/upgrade database checks, unit and API tests, browser behavior, types/i18n/build, independent review and docs.

## Constraints

Preserve dirty checkout and all concurrent work; no global staging, reset or deployment. Run heavy verification serially. Do not apply migrations to the user's running database. Create isolated databases for migration and transaction verification. Preserve CFO scope and finance semantics. New migration reserved as V161 after existing V160.

## Rulings

- New setup gates are strict. No legacy fallback for unavailable setup or module reads; expose retry.
- The wizard saves identity and regional settings; module business operations retain their existing prerequisites and validators after activation.
- Existing tenants with no module rows receive explicit legacy activations during migration; explicit inactive rows remain inactive, conflicting aliases cause a diagnostic failure.
- Worker/internal cross-module operations must not be broken by blanket owner RLS. Guard exposed entry points and authenticated table access; keep existing permissions and shared setup exceptions.

## Verified outcome

- Frontend: 161 files / 891 unit tests passed. Final TypeScript check passed; official Vite build passed. Startup budget: 276.6 KiB gzip against 278.3 KiB.
- API: final 31 tests passed across CompanySetupIT, PilotageAdminApiIT, SchemaMigrationIT and OpenApiContractIT. Genuine V160 upgrade fixtures (2 tests), AR parity (5) and module permissions (7) also passed during integration.
- Browser: 27 scenarios passed against the official final build, covering the wizard at 375/1280px, dependency confirmation and focus, inactive modules, waiting members, business guidance, document cards, FR/EN and CFO scope/export/recovery.
- Migration twins, generated API client, translation consistency and design audit passed. The independent review findings were reproduced and fixed with regression tests.
- Existing-state migration behavior was exercised on genuine V160 schemas with representative legacy choices, not on a copy of customer data. No running installation was migrated or restarted. Coordinated deployment remains a separate operation.

## Local deployment after explicit approval

The user subsequently authorized the local cutover ("Oui Oui"). The real V160 database was copied into an isolated PostgreSQL, upgraded to V163 and compared across 13 data tables for both existing companies. Twenty real HTTP checks passed on that private copy. Backup restoration to V160 was also rehearsed before changing the running installation.

The local API and frontend were then updated after final consistent backups. Live V163 checks passed, all 13 startup assets match the release, the signing key is unchanged, and both companies retain their existing access. The login page rendered in Chromium at http://localhost:8081. Temporary staging resources and migration credentials were removed; private rollback backups remain in the ignored deployment directory. No synthetic live account/company, Git integration or remote deployment was performed.
