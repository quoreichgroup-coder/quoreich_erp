# VS-04 MRP — local Definition of Ready

Date: 2026-12-16. This note records what must be resolved before a QERP MRP run can produce a trustworthy net requirement.

## ERP reference behavior

SAP MRP calculates shortages at the planning scope and date from requirements, eligible stock and eligible receipts; it then applies lot sizing and scheduling before it explodes the valid production BOM. QERP should preserve this order of operations, show each source and exception, and produce planning proposals only. It must not create firm manufacturing or purchase orders during a simulation. See [SAP net requirements calculation](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/fe39e10a9a864a8f8dc9537704f0fa13/46abce5314894208e10000000a174cb4.html), [SAP BOM explosion](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/fe39e10a9a864a8f8dc9537704f0fa13/d2abce5314894208e10000000a174cb4.html), and [SAP lot-sizing procedures](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/fe39e10a9a864a8f8dc9537704f0fa13/bc97b6535fe6b74ce10000000a174cb4.html).

QERP adaptation: retain tenant, production site, product, unit and exact date provenance; freeze the chosen approved production version; consume the stock and receipt records that the Inventory and Procurement owners designate as eligible; surface unknown or unsupported states instead of assuming eligibility. Keep a deterministic golden calculation and a saved run snapshot before adding simulation UI.

## Local contracts inspected

- `V271__production_bom_drafts.sql` defines `core_sites` as a shared production/site identity and explicitly comments that a site is not a warehouse.
- `V5__public_tables.sql` has legacy `items.quantity_on_hand` and `item_locations.quantity_on_hand` by warehouse; `V166__inventory_integrity.sql` updates these through posted stock movements and preserves aggregate/current-balance invariants.
- Purchase orders, lines, goods receipts and receipt lines exist, but no inspected Production contract maps a Core site to an Inventory warehouse or defines MRP receipt eligibility, date, status, reservation, quality or transfer rules.
- Production's approved versions are date-valid BOM/routing combinations (`V286` and later); they do not own stock or purchasing lead times.

## DoR blockers for an operative MRP calculation

1. Inventory/SIS owner names the authoritative site-to-stock scope mapping (site → one/many warehouses or another planning segment), with transfer and shared-warehouse behavior.
2. Inventory and Procurement owners define eligible on-hand, reservations, blocked/quality stock, open purchase receipts, production receipts, cancellation/partial delivery, availability dates and units.
3. Product master supplies supported procurement mode, lead time/calendar, safety stock and lot-sizing rules. Unknown values must become visible exceptions.
4. Source terms and expected results for REC-PRD-001 and VS-04 are recovered or explicitly bounded by the responsible owner; the kickoff flags these originals as missing.

Until these are resolved, using `items.quantity_on_hand` for a production site would mix tenant-wide stock with site-specific demand, and subtracting open PO quantities without dated eligibility would invent future supply. The MRP calculation is therefore not implemented by this note. The safe next coding slice is a read-only contract for source eligibility plus golden fixtures, after the owners identify those contracts.

## Decision sheet for the next gate

The owners can complete this table without designing the QERP UI. Each answer needs a named source table/API and one approved example; an unknown answer remains an exception in a future plan.

| Decision | Owner | Required answer | Validation example | Status |
|---|---|---|---|---|
| Production-site planning scope | Inventory/SIS | Map each production site to one or more warehouses or an explicit planning segment; define shared stock and inter-site transfer rules | Same item on two sites with stock in one warehouse; expected scope stated for each site | Open |
| Eligible on-hand | Inventory | States included/excluded: reserved, blocked, quality hold, consigned, and negative balances; authoritative as-of time and unit | 10 available, 2 reserved, 3 blocked; owner states the quantity available to planning | Open |
| Dated receipts | Procurement/Inventory | Eligible document states, remaining quantity, receipt date rule, partial/cancelled behavior, unit conversion and duplicate-source key | One PO line of 10 with 4 received, 2 cancelled; expected dated supply stated | Open |
| Product planning parameters | Product master/Procurement | Supported make/buy mode, lead-time/calendar, safety stock, minimum/multiple/fixed lot size, rounding and missing-value behavior | Net need 11 with lot multiple 5 and lead time 3 workdays; expected proposal/date stated | Open |
| Planning golden cases | PP owner + Inventory + Procurement | Recover REC-PRD-001 or explicitly define the bounded acceptance cases, with source IDs and expected results | A dated, tenant/site/item-scoped input set whose arithmetic can be independently checked | Open |

Once signed, implementation proceeds in this order: read-only source adapters and eligibility explanations; deterministic date/quantity calculation and golden fixtures; immutable run snapshot and tenant/concurrency checks; then a consultative UI for proposals and exceptions. Creating firm production or purchase orders remains outside the MRP simulation.
