# VS-01 - Targeted PostgreSQL qualification

## Current isolated run — 2026-12-13

Latest update, 14 December: a fresh pinned-main build plus PP V271–V284 applies **233 migrations** and passes **129 SQL checks**. The fresh build also passes 7 VS-01 and 5 VS-02 concurrency scenarios and 20 local-identity HTTP scenarios. Java 25 passes 63 tests (one skipped); the targeted frontend group passes **96 tests** across 15 files. Production UI files also pass the strict localization checks. The BOM approval/supersession browser journey has now completed with an independent reviewer. See [the current delivery](LIVRAISON_VS02_ETAPES1_2.md) and [session record](SESSION_DEV_2026_12_14.md). Earlier counts below are historical.

Update 2026-12-14: the clean pinned-main build plus PP V271–V280 applies 229 migration files. Five SQL suites pass 72 checks, seven real concurrent-session scenarios pass, and thirteen local-identity HTTP scenarios pass. See [LIVRAISON_VS01_ETAPE4.md](LIVRAISON_VS01_ETAPE4.md) for exact scope and proof paths. Approved content remains immutable; the user-authorized V277 exception closes a source period during successor approval with before/after audit and dependency checks.

The dedicated PostgreSQL 18.6 container on `127.0.0.1:55438` was initialized from main `3c2197fb` plus local PP V271–V275: all 224 migration files applied and all 18 SQL qualification checks passed. The fixture transaction rolled back. The first run exposed decimal scale growth during exact fraction reduction; pending PP V273/V275 and their Supabase twins now use integer `div` for exact divisions. A full clean rebuild passed after the correction. See [BASE_JETABLE_TESTS.md](BASE_JETABLE_TESTS.md) for connection details, commands, manifest and logs. No cloud schema, cloud data or main branch was modified. The older observations below remain historical; their statement that the final SQL assertions have not been rerun is superseded by this run.

The original V206 qualification ran on isolated PostgreSQL 18 using synthetic records in a rolled-back transaction. Nine checks passed: the 1400 multilevel golden result, exact 8/7 and 6/7 path contributions, exclusive child expiry, cross-tenant graph rejection, approved-content freeze, authenticated calculation, tenant mismatch rejection, direct-table denial and indirect-cycle rejection.

After V207, the same script was reported with fourteen passing checks. The added workflow cases covered idempotent create and save, separation of duties, independent approval and replay, and late replay of a save after later workflow transitions.

## Historical V208 and screen localization observations — superseded

The script now contains eighteen assertions. It adds exact aggregation of 8/7 + 6/7 = 2, the shared-component total 1400, a new revision after approval, and rejection of overlapping approved validity periods. These post-V208 PostgreSQL assertions have not yet been rerun. The fixtures are synthetic and the whole script rolls back.

Migration twin parity through V208, OpenAPI/client parity and TypeScript checking pass. French and English production translation catalogs have matching keys. No production database was changed.

JDK 25.0.5 was located at the path documented in `CLAUDE.md`. `ProductionController.class` was generated with Java class-file major version 69 (Java 25). Maven's full compile goal still ended with a generic compiler-resource failure, so the API build is not marked green. The Maven unit run executed 55 tests with zero assertion failures, but seven tests errored during `@TempDir` cleanup because the sandbox denied `toRealPath`; the focused rerun showed the same access restriction. The local Maven wrapper also failed in its PowerShell bootstrap, so the cached Maven 3.10.0 distribution was invoked directly. VS-01 remains unaccepted pending a clean API build, PostgreSQL requalification, concurrency checks and screen qualification.
