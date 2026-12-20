# Preview and cloud backend reconciliation ? 2026-12-13

The preview workspace is on wip/codex-2026-12-10 (e4fb23f), older than origin/main. A read-only database check confirmed that the owner cloud catalog includes Maintenance (Inventory and GL dependencies), but does not include Production. The deployment ledger includes the six Maintenance migrations through 20261211130500. No database data or schema was changed during this diagnosis.

Recovered the existing Maintenance frontend from origin/main: six pages, components, hooks and pure helpers, with routes, catalog/access registration, navigation, attachment document types and pinned QR dependencies. This reuses the implemented module rather than creating another EAM implementation. This step targets the cloud preview; it does not install the Maintenance Java controller or reconcile this old branch with all main migrations.

Supabase failures are plain objects; ModuleManagement now displays their message. An unknown-module activation refusal (22023) explicitly explains the missing backend catalog/migrations. Activation and permissions remain required. The pending PP catalog SQL now retains Maintenance, preventing a subsequent PP deployment from erasing that registration.

Production cannot yet be activated against this cloud. Before deployment, reconcile the pending PP migration numbering and schema with current main (Maintenance uses V265?V270), rehearse against the current schema, then deploy under the applicable cloud authorization. Do not deploy the older workspace migration set wholesale. No claim of a complete Production or Maintenance browser journey is made.

Validation: 51 existing navigation, activation, access and Maintenance helper tests passed using a temporary Vitest configuration without SWC. Vite returned HTTP 200 for the Maintenance dashboard, master-data page and QR helper. Application TypeScript result is reported separately in the delivery conversation.
