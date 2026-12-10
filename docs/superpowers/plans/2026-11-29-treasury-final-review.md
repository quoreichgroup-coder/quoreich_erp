# Treasury final review implementation plan

> **For agentic workers:** Use superpowers:executing-plans to implement these tasks in this session.

**Goal:** Finish the interrupted Treasury review with tested business calculations, tenant isolation, usable forecasts and trustworthy printed close reports.

**Architecture:** Keep the existing Treasury pages and shared design components. Add a new migration with its identical Supabase twin; never rewrite applied migrations. Close snapshots carry their currency and period basis; old snapshots remain intact and explicitly unverified.

**Tech Stack:** React, TypeScript, shadcn/Radix, Vitest, Playwright, Spring Boot, PostgreSQL/Flyway.

**Spec:** User request in this session: finish the final review of Treasury conformity, Business Process and standardization, including the interrupted forecast panel and close report.

## Global constraints

- Preserve the shared dirty checkout and the local V163 database; tests use disposable databases.
- Preserve CFO query semantics and tenant-scoped exhaustive bank transaction reads from AGENTS.md.
- AR/AP residuals already use company currency; do not convert them twice.
- No commit, push, cloud deployment or live migration in this review.
- SAP/Sage describe product practices; automated checks do not certify legal compliance.

## Review focus

- Impossible dates and non-finite amounts must fail at the UI and database boundary.
- Partially paid invoices must contribute only their remaining balance to the 13-week forecast.
- Switching companies must not reuse another company's cached forecasts or close history.
- Closing an earlier month must exclude later movements and keep currencies separate.
- Failed loads must offer recovery, zero actuals remain visible, and mobile dialogs retain focus.

### Task 1: Forecast inputs, reads and interface

Files: `src/lib/treasury-forecast.ts`, its tests, `src/hooks/use-treasury-data.ts`, `src/components/CashForecastPanel.tsx`, forecast browser tests.

- [x] Add failing tests for invalid calendar dates, malformed amounts and the exact 13-week horizon.
- [x] Implement strict validation, tenant-scoped queries/mutations with ordered exhaustive pages and explicit recovery.
- [x] Standardize the panel and dialog using existing Table/Select/form components; preserve zero actuals and return focus.
- [x] Run targeted unit and browser checks at 320, 390, 768 and 1440 pixels.

### Task 2: Forecast and close database contracts

Files: new `V164__treasury_forecast_and_close_integrity.sql` and identical Supabase twin; `TreasuryIntegrityIT.java`; Treasury controller/history hook/report.

Interfaces: history exposes `balance_currency`, `balance_basis`, `balance_as_of`, `currency_totals` from immutable snapshot metadata. Legacy rows expose null metadata.

- [x] Write and run failing integration tests for partial AR/AP residuals, Wednesday normalization, invalid forecast writes, past-month close and mixed currencies.
- [x] Implement validated Monday forecasts and a corrected 13-week view.
- [x] Compute close book balances at month end from opening plus dated transactions, preserving all currency totals and an explicit active base-currency subtotal.
- [x] Preserve permissions, tenant gates, locks, idempotence and reopen behavior; mark historical unverified totals in UI/PDF.
- [x] Run isolated integration checks and migration-twin verification.

### Task 3: Final validation and evidence

Files: `docs/audit-erp/37-tresorerie-achevement.md`, affected Treasury breadcrumbs and print tests.

- [x] Verify official AUDCIF, SAP and Sage sources; distinguish verified software rules from operational/legal acceptance.
- [x] Run unit suite, types, lint, design, build, Treasury responsive/print regression checks and inspect PDF output.
- [x] Obtain a fresh review, resolve important findings, record exact results and deployment limits.

Implementation remains uncommitted because the checkout contains other ongoing work.

## Subsequent deployment authorization

After review completion the user explicitly requested « deploie ». The local V164/API/frontend deployment is now authorized and tracked in `2026-11-29-treasury-deployment.md`. The no-live-deployment constraint above applied to the review phase; it does not prohibit this subsequently requested local deployment.
