# VS-01 - ERP reference and QERP adaptation

Date: 2026-12-13

## Reference behavior

SAP's BOM documentation defines effectivity with valid-from and valid-to dates. The valid-from date can come from a change master, and release status determines whether a BOM version is available to planning or production. See [SAP Help: BOM validity period](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/5e23dc8fe9be4fd496f8ab556667ea05/2b05c453f57eb44ce10000000a174cb4.html?locale=en-) and [SAP Help: effectivity and release indicators](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/18ee18df146f46e9a7738186eebceaa7/cb04c453f57eb44ce10000000a174cb4.html).

Oracle's Bills of Material guide also warns against overlapping effective dates between revisions. See [Oracle Bills of Material User's Guide](https://docs.oracle.com/cd/B25284_02/current/acrobat/115bomug.pdf#page=75).

## Adaptation in QERP

QERP uses immutable approved BOM revisions with explicit `[valid_from, valid_until)` effectivity, an independent approver, tenant-scoped permissions and an audit snapshot. The MRP-facing choice is limited to one approved revision per item/site/date; overlapping approvals are rejected. Child BOM links point to explicit approved revisions so a future calculation does not silently select a different child.

QERP does not copy SAP change-master objects, release keys, categories or status names. Its `submitted` / `approved` states implement the release gate needed by the current PP slice. The date interval and release behavior are compatible concepts; they are not claims of SAP data-model compatibility.

## Core workflow boundary

The repository has `workflow_rules` and `workflow_instances` tables. V116 protects rule editing with `workflow.manage` and makes instances read-only to authenticated users. The product audit records that no function consumes `workflow_rules` and that QERP has no transverse workflow engine (`docs/audit/global-product-audit/03_FUNCTIONAL_AUDIT.md`, workflow row and EV-12).

Consequently, creating a `workflow_instances` row from PP would provide no executable approval routing, task inbox, transition control or escalation. VS-01 therefore keeps its server-enforced PP approval transaction, `production.approve` permission, separation of duties and immutable decision journal. A later connection requires a real Core workflow execution contract; it must not treat the current rule editor or table as an engine.

## Status

This adaptation note documents the ERP reference logic and the QERP boundary. It does not claim Core workflow integration, production acceptance or permission to deploy. VS-01 still requires PostgreSQL qualification, concurrency coverage, Java 25 API compilation and end-to-end UI review.
