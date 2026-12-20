# VS-01 - Multilevel BOM references and calculation

V206 adds an explicit link to an approved child BOM revision for the same site, item, unit and tenant. Users can select child revisions and calculate requirements from the BOM detail. Revision creation preserves child links. Editing lines requires explicit unlinking so links are not silently discarded.

The recursive calculation detects repeated products on the same path, limits depth to 32, checks child validity dates and retains each path contribution. Quantities remain exact fractions without an implicit rounding policy. Submission and approval require children to cover the parent validity period.

## V208 - Aggregated component requirements

The calculation RPC returns path-level contributions for traceability and totals grouped by item and unit. Fraction addition uses a reduced common denominator, without decimal division or rounding. The screen shows totals and keeps path details expandable. The qualification script covers the shared-component case 8/7 + 6/7 = 2 and the aggregate golden result 1400. Post-V208 SQL assertions still need execution on isolated PostgreSQL.

## Screen localization

All screen labels and BOM states now use French and English i18next catalogs through the lazily loaded `production` namespace. Both catalogs have matching keys and TypeScript checking passes. Database error messages are still returned in French.

The BOM list now filters by site, product and status after exhausting the ordered server pages. The filter labels and empty-result state are localized. The screen still needs browser-level qualification.

VS-01 is not accepted yet. Remaining work includes PostgreSQL requalification, concurrency, Java API compilation with JDK 25 and end-to-end screen qualification. The Core workflow boundary is documented in [ERP_REFERENCE_VS01.md](ERP_REFERENCE_VS01.md): the repository has no executable transverse engine, so PP retains its server-enforced approval workflow until Core provides a real execution contract.

## PP navigation and activation

Production now has its own navigation section with a Bills of materials entry, rather than a link inside Stocks. The module manager has French and English catalog labels and descriptions. Activation and permissions still control visibility; V204 already registers Production and its Inventory dependency in the SQL company catalog. No extra catalog migration or automatic tenant activation is needed. A cloud preview requires V204 through V208 on its backend, then tenant activation from /admin/modules. Cloud migration state was not verified or changed in this step.

Validation: TypeScript application check passed; 18 existing navigation, activation and access tests passed using a temporary config without SWC because its native cache is unavailable in this sandbox.
