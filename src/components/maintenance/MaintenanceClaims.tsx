import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { ExportButtons } from "@/components/ExportButtons";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { FieldSelect, formatDate, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { Section } from "@/components/maintenance/common/lines";
import { GridNoMatch, GridStatus, useGrid, type GridColumn } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { ReasonDialog } from "@/components/maintenance/orders/OrderDialogs";
import { useAuth } from "@/contexts/AuthContext";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import type { MaintenanceSetup } from "@/lib/maintenance";
import {
  CLAIM_FILTERS, CLAIM_LINE_KINDS, SETTLEMENT_MODES, canReadClaims, claimActions, claimDocument, claimExportColumns, claimExportRows, claimFilterLabel,
  claimLineKindLabel, claimLinesIssue, claimLinesPayload, claimStatusLabel, daysBetween, deadlineText, emptyLine, filterClaims, formTotal,
  grantedIssue, grantedTotal, lineToForm, money, settlementLabel, unclaimedExportColumns, unclaimedExportRows,
  type ClaimFilter, type ClaimLine, type ClaimLineForm, type ClaimLineKind, type ClaimProposal, type ClaimsData, type SettlementMode,
  type UnclaimedOrder, type WarrantyClaim,
} from "@/lib/maintenance-claims";
import { coverageLabel, kindLabel } from "@/lib/maintenance-warranties";
import { tr } from "@/i18n";

const link = "underline underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center";
const t = (key: string, options?: Record<string, unknown>) => tr(`maintenance:claims.${key}`, options);

function StatusBadge({ c }: { c: WarrantyClaim }) {
  return <span className="inline-flex flex-wrap items-center gap-1">
    <Badge variant={c.status === "settled" || c.status === "accepted" ? "default" : "outline"}>{claimStatusLabel(c.status)}</Badge>
    {c.returns_pending > 0 && c.status !== "draft" && c.status !== "cancelled" &&
      <Badge variant="outline" className="border-warning/60">{t("returns_pending", { count: c.returns_pending })}</Badge>}
  </span>;
}

type Open =
  | { kind: "new"; orderId: string; warrantyId?: string }
  | { kind: "edit" | "send" | "decide" | "settle" | "cancel"; claim: WarrantyClaim }
  | { kind: "return"; claim: WarrantyClaim; line: ClaimLine };

/**
 * Réclamations de garantie. Trois usages : onglet « Réclamations » des Transactions (liste, ordres sans réclamation, fiche),
 * section d'un ordre (orderId) avec le bouton « Réclamer la garantie », et rappel sur la fiche d'un équipement (equipmentId).
 */
export function MaintenanceClaims({ tenantId, setup, orderId, orderClaimable = false, equipmentId }: {
  tenantId: string; setup: MaintenanceSetup; orderId?: string; orderClaimable?: boolean; equipmentId?: string;
}) {
  const { user } = useAuth();
  const allowed = canReadClaims(setup);
  const canExport = setup.permissions["maintenance.export"] === true;
  const data = useMaintenanceRead<ClaimsData>(tenantId, "read_warranty_claims",
    { ...(orderId ? { order_id: orderId } : {}), ...(equipmentId ? { equipment_id: equipmentId } : {}) }, allowed);
  const { run, busy } = useMaintenanceRun(tenantId);
  const [chosen, setChosen] = useState<ClaimFilter>("open");
  const [selected, setSelected] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const compact = Boolean(orderId || equipmentId);
  const all = data.data?.claims ?? [];
  const shown = compact ? all : filterClaims(all, chosen);
  // Fiche d'un équipement ou d'un ordre : colonne étroite et quelques lignes, donc en-têtes simples. Le garant figure déjà
  // dans la section des garanties de l'équipement, juste au-dessus.
  const own = (c: GridColumn<WarrantyClaim>): GridColumn<WarrantyClaim> => compact ? { ...c, plain: true, text: undefined, sort: undefined } : c;
  const grid = useGrid<WarrantyClaim>(orderId ? "claims-order" : equipmentId ? "claims-sheet" : "claims", ([
    { key: "number", label: t("number"), kind: "primary", text: (c) => c.number, cell: (c) => <Button variant="link" className="h-auto p-0 font-mono text-xs max-md:min-h-11"
      aria-expanded={c.id === selected} onClick={() => setSelected(c.id === selected ? null : c.id)}>{c.number}</Button> },
    ...(orderId ? [] : [{ key: "order", label: t("order"), text: (c) => c.order_number, cell: (c) => <Link className={link} to={`/maintenance/transactions?tab=orders&order=${c.work_order_id}`}>
      <span className="font-mono text-xs">{c.order_number}</span></Link> }] satisfies GridColumn<WarrantyClaim>[]),
    ...(compact ? [] : [{ key: "equipment", label: t("equipment"), text: (c) => `${c.equipment_code} ${c.equipment_name}`,
      cell: (c) => <><span className="font-mono text-xs">{c.equipment_code}</span> {c.equipment_name}</> }] satisfies GridColumn<WarrantyClaim>[]),
    ...(equipmentId ? [] : [{ key: "guarantor", label: t("guarantor"), text: (c) => c.guarantor_name,
      cell: (c) => <>{c.guarantor_name}<div className="text-xs text-muted-foreground">{kindLabel(c.warranty_kind)} · {coverageLabel(c.coverage)}</div></> }] satisfies GridColumn<WarrantyClaim>[]),
    { key: "status", label: t("status"), filter: "values", text: (c) => claimStatusLabel(c.status), cell: (c) => <StatusBadge c={c} /> },
    { key: "claimed", label: t("claimed"), headClassName: "md:text-right", cellClassName: "md:text-right", text: (c) => money(c.claimed_total), sort: (c) => c.claimed_total, cell: (c) => <>{money(c.claimed_total)}</> },
    { key: "granted", label: t("granted"), headClassName: "md:text-right", cellClassName: "md:text-right", text: (c) => money(c.granted_total), sort: (c) => c.granted_total, cell: (c) => <>{money(c.granted_total)}</> },
  ] satisfies GridColumn<WarrantyClaim>[]).map(own), shown);
  const paged = usePaged(grid.rows);
  const canClaim = data.data?.can_claim === true;
  const current = all.find((c) => c.id === selected) ?? null;
  if (!allowed) return null;

  const done = async (action: Parameters<typeof run>[0], payload: Record<string, unknown>, message: string) => {
    const reply = await run(action, payload, message) as { claim?: WarrantyClaim } | null;
    if (!reply) return;
    if (reply.claim) setSelected(reply.claim.id);
    setOpen(null);
  };
  const versioned = (c: WarrantyClaim) => ({ id: c.id, expected_version: c.version });

  const list = <>
    <LoadError query={data} />
    {!compact && <div className="mb-2 max-w-xs">
      <FieldSelect id="eam-claim-filter" label={t("filter")} value={chosen} onChange={(v) => { setChosen(v as ClaimFilter); }}
        options={CLAIM_FILTERS.map((f) => ({ value: f, label: claimFilterLabel(f) }))} /></div>}
    {!compact && <GridStatus grid={grid} />}
    {paged.search}
    <div className="overflow-x-auto">
      <Table aria-label={t("title")} className={compact ? "md:[&_:is(td,th)]:px-2 md:[&_td]:py-2 md:[&_th]:h-9" : undefined} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {paged.rows.map((c) => <TableRow key={c.id} data-state={c.id === selected ? "selected" : undefined}>{grid.cells(c)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {data.data && shown.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
            {all.length === 0 ? t("none") : t("none_filtered")}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
    {paged.bar}
    {current && <ClaimDetail claim={current} today={data.data?.today ?? ""} busy={busy} me={user?.id} canClaim={canClaim}
      secondPerson={data.data?.second_person === true} onOpen={setOpen} onClose={() => setSelected(null)} />}
  </>;

  const dialogs = <>
    {open?.kind === "new" && <NewClaimDialog tenantId={tenantId} orderId={open.orderId} warrantyId={open.warrantyId} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(d) => done("save_warranty_claim", d, t("created"))} />}
    {open?.kind === "edit" && <EditClaimDialog claim={open.claim} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(d) => done("save_warranty_claim", { ...versioned(open.claim), ...d }, t("saved"))} />}
    {open?.kind === "send" && <SendDialog claim={open.claim} today={data.data?.today ?? ""} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(d) => done("send_warranty_claim", { ...versioned(open.claim), ...d }, t("sent_done"))} />}
    {open?.kind === "decide" && <DecideDialog claim={open.claim} today={data.data?.today ?? ""} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(d) => done("decide_warranty_claim", { ...versioned(open.claim), ...d }, t("decided_done"))} />}
    {open?.kind === "settle" && <SettleDialog claim={open.claim} today={data.data?.today ?? ""} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(d) => done("settle_warranty_claim", { ...versioned(open.claim), ...d }, t("settled_done"))} />}
    {open?.kind === "cancel" && <ReasonDialog title={t("cancel_title", { number: open.claim.number })} busy={busy} maxLength={500}
      onClose={() => setOpen(null)} onSubmit={(reason) => done("cancel_warranty_claim", { ...versioned(open.claim), reason }, t("cancelled_done"))} />}
    {open?.kind === "return" && <ReturnDialog claim={open.claim} line={open.line} today={data.data?.today ?? ""} busy={busy} onClose={() => setOpen(null)}
      onSubmit={(d) => done("record_claim_return", { ...versioned(open.claim), line_id: open.line.id, ...d }, t("return_done"))} />}
  </>;

  if (orderId) {
    // Sur un ordre : rien à montrer tant qu'il n'y a ni réclamation ni possibilité de réclamer.
    if (all.length === 0 && !(canClaim && orderClaimable)) return null;
    return <Section id="eam-order-claims" title={t("title")} action={canClaim && orderClaimable
      ? <Button size="sm" variant="outline" data-testid="eam-claim-new" disabled={busy} onClick={() => setOpen({ kind: "new", orderId })}>{t("new")}</Button> : null}>
      <div data-testid="eam-order-claims">{all.length === 0 ? <p className="text-sm text-muted-foreground">{t("none_order")}</p> : list}</div>
      {dialogs}
    </Section>;
  }
  if (equipmentId) {
    if (all.length === 0) return null;
    return <Section id="eam-sheet-claims" title={t("title")}><div data-testid="eam-equipment-claims">{list}</div>{dialogs}</Section>;
  }
  return <div className="space-y-4">
    <UnclaimedOrders rows={data.data?.unclaimed ?? []} claimDays={data.data?.claim_days ?? null} canClaim={canClaim} canExport={canExport}
      onClaim={(u) => setOpen({ kind: "new", orderId: u.order_id, warrantyId: u.warranty_id })} />
    <Card data-testid="eam-claims">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <div>
          <CardTitle>{t("title")}</CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <ExportButtons label={t("export")} rows={claimExportRows(grid.rows)} columns={claimExportColumns()} filename="reclamations-garantie" disabled={!canExport} />
      </CardHeader>
      <CardContent>{list}</CardContent>
    </Card>
    {dialogs}
  </div>;
}

/** Ordres correctifs dont l'équipement était sous garantie le jour de la panne, sans réclamation : le rappel de ne pas l'oublier. */
export function UnclaimedOrders({ rows, claimDays, canClaim, canExport, onClaim }: {
  rows: UnclaimedOrder[]; claimDays: number | null; canClaim: boolean; canExport: boolean; onClaim?: (u: UnclaimedOrder) => void;
}) {
  const grid = useGrid<UnclaimedOrder>("unclaimed-orders", [
    { key: "order", label: t("order"), kind: "primary", text: (u) => `${u.order_number} ${u.order_title}`, cell: (u) => <><Link className={link} to={`/maintenance/transactions?tab=orders&order=${u.order_id}`}>
      <span className="font-mono text-xs">{u.order_number}</span></Link><div className="text-xs text-muted-foreground">{u.order_title}</div></> },
    { key: "equipment", label: t("equipment"), text: (u) => `${u.equipment_code} ${u.equipment_name}`, cell: (u) => <><span className="font-mono text-xs">{u.equipment_code}</span> {u.equipment_name}</> },
    { key: "failure", label: t("failure_date"), cellClassName: "whitespace-nowrap", text: (u) => formatDate(u.failure_date), sort: (u) => u.failure_date, cell: (u) => <>{formatDate(u.failure_date)}</> },
    { key: "guarantor", label: t("guarantor"), text: (u) => u.guarantor_name ?? "",
      cell: (u) => <>{u.guarantor_name ?? "—"}<div className="text-xs text-muted-foreground">{kindLabel(u.warranty_kind)} · {coverageLabel(u.coverage)}</div></> },
    { key: "deadline", label: t("deadline"), text: (u) => deadlineText(u.claim_deadline, u.days_left) ?? "", sort: (u) => u.claim_deadline,
      cell: (u) => <span className={u.days_left != null && u.days_left < 0 ? "text-destructive" : undefined}>{deadlineText(u.claim_deadline, u.days_left) ?? "—"}</span> },
    ...(canClaim && onClaim ? [{ key: "actions", label: t("actions"), kind: "actions", pin: "end", headClassName: "md:text-right", cellClassName: "md:text-right",
      cell: (u) => <Button size="sm" variant="outline" onClick={() => onClaim(u)}>{t("claim")}<span className="sr-only"> {u.order_number}</span></Button> }] satisfies GridColumn<UnclaimedOrder>[] : []),
  ], rows);
  const paged = usePaged(grid.rows);
  return <Card data-testid="eam-claims-unclaimed">
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <div>
        <CardTitle>{t("unclaimed_title")}</CardTitle>
        <p className="mt-1 text-sm text-muted-foreground">{claimDays == null ? t("unclaimed_no_days") : t("unclaimed_days", { days: claimDays })}{" "}
          {claimDays == null && <Link className={link} to="/maintenance/settings?tab=warranties">{tr("maintenance:warranties.open_settings")}</Link>}</p>
      </div>
      <ExportButtons label={t("unclaimed_export")} rows={unclaimedExportRows(grid.rows)} columns={unclaimedExportColumns()}
        filename="ordres-sous-garantie-sans-reclamation" disabled={!canExport} />
    </CardHeader>
    <CardContent>
      <GridStatus grid={grid} />
      {paged.search}
      <div className="overflow-x-auto">
        <Table aria-label={t("unclaimed_title")} mobileColumns={grid.mobileColumns}>
          <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
          <TableBody>
            {paged.rows.map((u) => <TableRow key={`${u.order_id}-${u.warranty_id}`}>{grid.cells(u)}</TableRow>)}
            <GridNoMatch grid={grid} />
            {rows.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{t("unclaimed_none")}</TableCell></TableRow>}
          </TableBody>
        </Table>
      </div>
      {paged.bar}
    </CardContent>
  </Card>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt className="text-xs text-muted-foreground">{label}</dt><dd className="text-sm">{children}</dd></div>;
}

/** Fiche d'une réclamation en trois zones : en-tête, lignes, pied (totaux et suites). */
function ClaimDetail({ claim: c, today, busy, me, canClaim, secondPerson, onOpen, onClose }: {
  claim: WarrantyClaim; today: string; busy: boolean; me: string | undefined; canClaim: boolean; secondPerson: boolean;
  onOpen: (open: Open) => void; onClose: () => void;
}) {
  const a = claimActions(c, canClaim, me, secondPerson);
  const decided = c.granted_total != null;
  const left = c.claim_deadline && today && c.status === "draft" ? deadlineText(c.claim_deadline, daysBetween(today, c.claim_deadline)) : null;
  const columns = [t("line_kind"), t("line_description"), t("line_quantity"), t("claimed"), ...(decided ? [t("granted")] : []), t("line_return")];
  return <section aria-label={t("detail_title", { number: c.number })} data-testid="eam-claim-detail" className="mt-4 space-y-3 rounded-md border border-border p-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="text-base font-semibold">{c.number} <StatusBadge c={c} /></h3>
      <div className="flex flex-wrap items-center gap-1">
        <DocumentPrintButtons testId="eam-claim-print" build={() => claimDocument(c)} />
        <Button variant="ghost" size="sm" onClick={onClose}>{tr("maintenance:transactions.fermer")}</Button>
      </div>
    </div>
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Field label={t("order")}><Link className={link} to={`/maintenance/transactions?tab=orders&order=${c.work_order_id}`}>{c.order_number}</Link> {c.order_title}</Field>
      <Field label={t("equipment")}>{c.equipment_code} {c.equipment_name}</Field>
      <Field label={t("guarantor")}>{c.guarantor_name}</Field>
      <Field label={t("warranty")}>{kindLabel(c.warranty_kind)} · {coverageLabel(c.coverage)}{c.warranty_contract_ref ? ` · ${c.warranty_contract_ref}` : ""}</Field>
      <Field label={t("failure_date")}>{formatDate(c.failure_date)}</Field>
      <Field label={t("supplier_ref")}>{c.supplier_ref ?? "—"}</Field>
      <Field label={t("sent_on")}>{formatDate(c.sent_on)}</Field>
      <Field label={t("decided_on")}>{formatDate(c.decided_on)}</Field>
      {c.status === "settled" && <Field label={t("settled_on")}>{formatDate(c.settled_on)} · {c.settlement_mode ? settlementLabel(c.settlement_mode) : ""}
        {c.settlement_ref ? ` · ${c.settlement_ref}` : ""}</Field>}
    </dl>
    {left && <p className="text-sm" data-testid="eam-claim-deadline">{left}</p>}
    {c.decision_reason && <p className="text-sm">{t("decision_reason")} : {c.decision_reason}</p>}
    {c.cancel_reason && <p className="text-sm">{t("cancel_reason")} : {c.cancel_reason}</p>}
    {c.note && <p className="text-sm text-muted-foreground">{c.note}</p>}
    <div className="overflow-x-auto">
      <Table aria-label={t("lines_title", { number: c.number })} mobileColumns={columns.map((label, i) => ({ label, kind: i === 1 ? "primary" as const : undefined }))}>
        <TableHeader><TableRow>{columns.map((col, i) => <TableHead key={col} className={i >= 2 && i < columns.length - 1 ? "md:text-right" : undefined}>{col}</TableHead>)}</TableRow></TableHeader>
        <TableBody>
          {c.lines.map((l) => <TableRow key={l.id}>
            <TableCell>{claimLineKindLabel(l.kind)}</TableCell>
            <TableCell>{l.description}{l.source_amount != null && Number(l.source_amount) !== Number(l.claimed_amount) &&
              <div className="text-xs text-muted-foreground">{t("line_source", { amount: money(l.source_amount) })}</div>}</TableCell>
            <TableCell className="md:text-right">{l.quantity ?? "—"}</TableCell>
            <TableCell className="md:text-right">{money(l.claimed_amount)}</TableCell>
            {decided && <TableCell className="md:text-right">{money(l.granted_amount)}</TableCell>}
            <TableCell>{!l.return_required ? "—" : <span className="inline-flex flex-wrap items-center gap-2">
              {l.returned_on ? `${t("returned")} ${formatDate(l.returned_on)}${l.return_ref ? ` · ${l.return_ref}` : ""}`
                : `${t("return_expected")}${l.return_due ? ` (${formatDate(l.return_due)})` : ""}`}
              {a.returns && <Button size="sm" variant="outline" disabled={busy} onClick={() => onOpen({ kind: "return", claim: c, line: l })}>
                {l.returned_on ? t("return_edit") : t("return_record")}<span className="sr-only"> {l.description}</span></Button>}</span>}</TableCell>
          </TableRow>)}
          {c.lines.length === 0 && <TableRow><TableCell colSpan={columns.length} className="text-center text-muted-foreground">{t("no_line")}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </div>
    <dl className="flex flex-wrap justify-end gap-x-8 gap-y-1 text-sm">
      <div className="flex gap-2"><dt className="text-muted-foreground">{t("claimed_total")}</dt><dd className="font-semibold" data-testid="eam-claim-claimed">{money(c.claimed_total)}</dd></div>
      {decided && <div className="flex gap-2"><dt className="text-muted-foreground">{t("granted_total")}</dt><dd className="font-semibold" data-testid="eam-claim-granted">{money(c.granted_total)}</dd></div>}
    </dl>
    {c.status === "settled" && <p className="text-xs text-muted-foreground">{t("no_posting")}</p>}
    {a.decideBlocked && <p id="eam-claim-blocked" className="text-xs text-muted-foreground">{t("second_person_blocked")}</p>}
    {canClaim && <div className="flex flex-wrap gap-2">
      {a.edit && <Button size="sm" variant="outline" disabled={busy} onClick={() => onOpen({ kind: "edit", claim: c })}>{t("edit")}</Button>}
      {a.send && <Button size="sm" disabled={busy} onClick={() => onOpen({ kind: "send", claim: c })}>{t("send")}</Button>}
      {(a.decide || a.decideBlocked) && <Button size="sm" disabled={busy || a.decideBlocked} aria-describedby={a.decideBlocked ? "eam-claim-blocked" : undefined}
        onClick={() => onOpen({ kind: "decide", claim: c })}>{t("decide")}</Button>}
      {a.settle && <Button size="sm" disabled={busy} onClick={() => onOpen({ kind: "settle", claim: c })}>{t("settle")}</Button>}
      {a.cancel && <Button size="sm" variant="outline" disabled={busy} onClick={() => onOpen({ kind: "cancel", claim: c })}>{t("cancel")}</Button>}
    </div>}
  </section>;
}

/** Nouvelle réclamation pour un ordre : garantie qui courait le jour de la panne et lignes proposées depuis les coûts réels. */
function NewClaimDialog({ tenantId, orderId, warrantyId, busy, onClose, onSubmit }: {
  tenantId: string; orderId: string; warrantyId?: string; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const proposal = useMaintenanceRead<ClaimProposal>(tenantId, "read_claim_proposal", { order_id: orderId });
  const [picked, setPicked] = useState(warrantyId ?? "");
  const [note, setNote] = useState("");
  const free = (proposal.data?.warranties ?? []).filter((w) => !w.claim_id);
  const chosen = free.find((w) => w.id === picked) ?? (free.length === 1 ? free[0] : undefined);
  const total = (chosen?.lines ?? []).reduce((s, l) => s + Number(l.claimed_amount), 0);
  const p = proposal.data;
  return <FormDialog title={p ? t("new_title", { number: p.order_number }) : t("new")} busy={busy} onClose={onClose} submitLabel={t("create")}
    canSubmit={Boolean(p?.claimable && chosen)} onSubmit={() => chosen && onSubmit({ order_id: orderId, warranty_id: chosen.id, note: note.trim() || null })}>
    <LoadError query={proposal} />
    {p && <>
      <p className="text-sm">{t("new_failure", { date: formatDate(p.failure_date) })}
        {p.claim_deadline ? ` ${deadlineText(p.claim_deadline, daysBetween(p.today, p.claim_deadline))}` : ""}</p>
      {!p.claimable && <p className="text-sm text-muted-foreground" data-testid="eam-claim-issue">{t("issue_order_state")}</p>}
      {p.claimable && free.length === 0 && <p className="text-sm text-muted-foreground" data-testid="eam-claim-issue">
        {p.warranties.length === 0 ? t("issue_no_warranty") : t("issue_all_claimed")}</p>}
      {free.length > 1 && <FieldSelect id="eam-claim-warranty" label={`${t("warranty")} *`} value={chosen?.id ?? ""} onChange={setPicked} placeholder="—"
        options={free.map((w) => ({ value: w.id, label: `${w.guarantor_name ?? "—"} · ${kindLabel(w.kind)} · ${coverageLabel(w.coverage)}` }))} />}
      {chosen && <>
        <p className="text-sm">{t("new_warranty", { guarantor: chosen.guarantor_name ?? "—", kind: kindLabel(chosen.kind).toLowerCase(),
          coverage: coverageLabel(chosen.coverage).toLowerCase(), end: formatDate(chosen.ends_on) })}</p>
        <div className="overflow-x-auto">
          <Table aria-label={t("proposed_lines")} mobileColumns={[{ label: t("line_description"), kind: "primary" }, { label: t("line_kind") }, { label: t("claimed") }]}>
            <TableHeader><TableRow><TableHead>{t("line_description")}</TableHead><TableHead>{t("line_kind")}</TableHead>
              <TableHead className="md:text-right">{t("claimed")}</TableHead></TableRow></TableHeader>
            <TableBody>
              {chosen.lines.map((l, i) => <TableRow key={i}><TableCell>{l.description}</TableCell><TableCell>{claimLineKindLabel(l.kind)}</TableCell>
                <TableCell className="md:text-right">{money(l.claimed_amount)}</TableCell></TableRow>)}
              {chosen.lines.length === 0 && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">{t("proposed_none")}</TableCell></TableRow>}
            </TableBody>
          </Table>
        </div>
        <p className="text-sm font-medium" data-testid="eam-claim-proposed-total">{t("claimed_total")} : {money(total)}</p>
        <p className="text-xs text-muted-foreground">{t("new_help")}</p>
        <div className="space-y-1"><Label htmlFor="eam-claim-note">{t("note")}</Label>
          <Textarea id="eam-claim-note" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></div>
      </>}
    </>}
  </FormDialog>;
}

/** Brouillon : lignes modifiables (le fournisseur applique souvent ses propres taux), pièce à retourner, référence, note. */
function EditClaimDialog({ claim, busy, onClose, onSubmit }: {
  claim: WarrantyClaim; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [lines, setLines] = useState<ClaimLineForm[]>(claim.lines.map(lineToForm));
  const [ref, setRef] = useState(claim.supplier_ref ?? "");
  const [note, setNote] = useState(claim.note ?? "");
  const patch = (i: number, p: Partial<ClaimLineForm>) => setLines((old) => old.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const issue = claimLinesIssue(lines);
  return <FormDialog title={t("edit_title", { number: claim.number })} busy={busy} onClose={onClose} canSubmit={!issue}
    onSubmit={() => onSubmit({ supplier_ref: ref.trim() || null, note: note.trim() || null, lines: claimLinesPayload(lines) })}>
    <ul className="space-y-3">
      {lines.map((l, i) => <li key={l.id ?? `new-${i}`} className="space-y-2 rounded-md border border-border p-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">{t("line_n", { n: i + 1 })} · {claimLineKindLabel(l.kind)}
            {l.source != null && <span className="font-normal text-muted-foreground"> · {t("line_source", { amount: money(l.source) })}</span>}</p>
          <Button size="sm" variant="ghost" onClick={() => setLines((old) => old.filter((_, j) => j !== i))}>
            {t("line_remove")}<span className="sr-only"> {i + 1}</span></Button>
        </div>
        {!l.id && <FieldSelect id={`eam-claim-line-kind-${i}`} label={t("line_kind")} value={l.kind}
          onChange={(v) => patch(i, { kind: v as ClaimLineKind, ...(v === "parts" ? {} : { returnRequired: false, returnDue: "" }) })}
          options={CLAIM_LINE_KINDS.map((k) => ({ value: k, label: claimLineKindLabel(k) }))} />}
        <TextField id={`eam-claim-line-desc-${i}`} label={t("line_description")} value={l.description} onChange={(v) => patch(i, { description: v })} required />
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField id={`eam-claim-line-qty-${i}`} label={t("line_quantity")} value={l.quantity} onChange={(v) => patch(i, { quantity: v })} />
          <TextField id={`eam-claim-line-amount-${i}`} label={t("claimed")} value={l.claimed} onChange={(v) => patch(i, { claimed: v })} required />
        </div>
        {l.kind === "parts" && <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-h-11 items-center gap-2"><Switch id={`eam-claim-line-return-${i}`} checked={l.returnRequired}
            onCheckedChange={(v) => patch(i, { returnRequired: v, ...(v ? {} : { returnDue: "" }) })} />
            <Label htmlFor={`eam-claim-line-return-${i}`}>{t("line_return_required")}</Label></div>
          {l.returnRequired && <TextField id={`eam-claim-line-due-${i}`} label={t("line_return_due")} type="date" value={l.returnDue}
            onChange={(v) => patch(i, { returnDue: v })} />}
        </div>}
      </li>)}
    </ul>
    <Button size="sm" variant="outline" disabled={lines.length >= 100} onClick={() => setLines((old) => [...old, emptyLine()])}>{t("line_add")}</Button>
    <p className="text-sm font-medium">{t("claimed_total")} : {money(formTotal(lines))}</p>
    <TextField id="eam-claim-ref" label={t("supplier_ref")} value={ref} onChange={setRef} />
    <div className="space-y-1"><Label htmlFor="eam-claim-edit-note">{t("note")}</Label>
      <Textarea id="eam-claim-edit-note" value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} /></div>
    {issue && <p className="text-xs text-muted-foreground" data-testid="eam-claim-issue">{issue}</p>}
  </FormDialog>;
}

function SendDialog({ claim, today, busy, onClose, onSubmit }: {
  claim: WarrantyClaim; today: string; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [on, setOn] = useState(today);
  const [ref, setRef] = useState(claim.supplier_ref ?? "");
  const empty = Number(claim.claimed_total) <= 0;
  const badDate = !on || on > today || on < claim.failure_date;
  return <FormDialog title={t("send_title", { number: claim.number })} busy={busy} onClose={onClose} canSubmit={!empty && !badDate} submitLabel={t("send")}
    onSubmit={() => onSubmit({ sent_on: on, supplier_ref: ref.trim() || null })}>
    <p className="text-sm">{t("send_summary", { guarantor: claim.guarantor_name, amount: money(claim.claimed_total) })}</p>
    <TextField id="eam-claim-sent-on" label={t("sent_on")} type="date" value={on} onChange={setOn} min={claim.failure_date} required />
    <TextField id="eam-claim-send-ref" label={t("supplier_ref")} value={ref} onChange={setRef} />
    {(empty || badDate) && <p className="text-xs text-muted-foreground" data-testid="eam-claim-issue">{empty ? t("issue_empty") : t("issue_sent_date")}</p>}
  </FormDialog>;
}

/** Décision du fournisseur : montant accordé par ligne (tout le montant demandé par défaut), ou refus avec son motif. */
function DecideDialog({ claim, today, busy, onClose, onSubmit }: {
  claim: WarrantyClaim; today: string; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [decision, setDecision] = useState<"accept" | "refuse">("accept");
  const [granted, setGranted] = useState<Record<string, string>>(Object.fromEntries(claim.lines.map((l) => [l.id, String(l.claimed_amount).replace(".", ",")])));
  const [reason, setReason] = useState("");
  const [on, setOn] = useState(today);
  const badDate = !on || on > today || (claim.sent_on != null && on < claim.sent_on);
  const issue = badDate ? t("issue_decided_date") : decision === "refuse" ? (reason.trim() ? null : t("issue_refusal_reason")) : grantedIssue(claim.lines, granted);
  return <FormDialog title={t("decide_title", { number: claim.number })} busy={busy} onClose={onClose} canSubmit={!issue}
    onSubmit={() => onSubmit(decision === "refuse" ? { decision, reason: reason.trim(), decided_on: on } : {
      decision, decided_on: on, ...(reason.trim() ? { reason: reason.trim() } : {}),
      lines: claim.lines.map((l) => ({ id: l.id, granted_amount: Number((granted[l.id] ?? "0").replace(/[\s\u00a0\u202f]/g, "").replace(",", ".")) })),
    })}>
    <FieldSelect id="eam-claim-decision" label={t("decision")} value={decision} onChange={(v) => setDecision(v as "accept" | "refuse")}
      options={[{ value: "accept", label: t("decision_accept") }, { value: "refuse", label: t("decision_refuse") }]} />
    <TextField id="eam-claim-decided-on" label={t("decided_on")} type="date" value={on} onChange={setOn} min={claim.sent_on ?? undefined} required />
    {decision === "accept" && <>
      <ul className="space-y-2">
        {claim.lines.map((l, i) => <li key={l.id}>
          <TextField id={`eam-claim-granted-${i}`} label={t("granted_for", { description: l.description, amount: money(l.claimed_amount) })}
            value={granted[l.id] ?? ""} onChange={(v) => setGranted((old) => ({ ...old, [l.id]: v }))} required /></li>)}
      </ul>
      <p className="text-sm font-medium">{t("granted_total")} : {money(grantedTotal(claim.lines, granted))} / {money(claim.claimed_total)}</p>
    </>}
    <div className="space-y-1"><Label htmlFor="eam-claim-reason">{decision === "refuse" ? `${t("decision_reason")} *` : t("decision_comment")}</Label>
      <Textarea id="eam-claim-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></div>
    {issue && <p className="text-xs text-muted-foreground" data-testid="eam-claim-issue">{issue}</p>}
  </FormDialog>;
}

/** Solde : avoir, paiement ou remplacement, avec sa référence. Aucune écriture comptable ne part de la Maintenance. */
function SettleDialog({ claim, today, busy, onClose, onSubmit }: {
  claim: WarrantyClaim; today: string; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [mode, setMode] = useState<SettlementMode>("credit_note");
  const [ref, setRef] = useState("");
  const [on, setOn] = useState(today);
  const badDate = !on || on > today || (claim.decided_on != null && on < claim.decided_on);
  const issue = badDate ? t("issue_settled_date") : mode !== "replacement" && !ref.trim() ? t("issue_settlement_ref") : null;
  return <FormDialog title={t("settle_title", { number: claim.number })} busy={busy} onClose={onClose} canSubmit={!issue} submitLabel={t("settle")}
    onSubmit={() => onSubmit({ mode, reference: ref.trim() || null, settled_on: on })}>
    <p className="text-sm">{t("settle_summary", { amount: money(claim.granted_total) })}</p>
    <FieldSelect id="eam-claim-mode" label={`${t("settlement_mode")} *`} value={mode} onChange={(v) => setMode(v as SettlementMode)}
      options={SETTLEMENT_MODES.map((m) => ({ value: m, label: settlementLabel(m) }))} />
    <TextField id="eam-claim-settle-ref" label={t("settlement_ref")} value={ref} onChange={setRef} required={mode !== "replacement"} />
    <TextField id="eam-claim-settled-on" label={t("settled_on")} type="date" value={on} onChange={setOn} min={claim.decided_on ?? undefined} required />
    <p className="text-xs text-muted-foreground">{t("no_posting")}</p>
    {issue && <p className="text-xs text-muted-foreground" data-testid="eam-claim-issue">{issue}</p>}
  </FormDialog>;
}

/** Pièce renvoyée au fournisseur : date et référence de transport. Le stock n'est pas touché. */
function ReturnDialog({ claim, line, today, busy, onClose, onSubmit }: {
  claim: WarrantyClaim; line: ClaimLine; today: string; busy: boolean; onClose: () => void; onSubmit: (d: Record<string, unknown>) => void;
}) {
  const [on, setOn] = useState(line.returned_on ?? today);
  const [ref, setRef] = useState(line.return_ref ?? "");
  const badDate = Boolean(on) && (on > today || on < claim.failure_date);
  const issue = badDate ? t("issue_return_date") : !on && ref.trim() ? t("issue_return_ref") : null;
  return <FormDialog title={t("return_title", { description: line.description })} busy={busy} onClose={onClose} canSubmit={!issue}
    onSubmit={() => onSubmit({ returned_on: on || null, return_ref: ref.trim() || null })}>
    <TextField id="eam-claim-returned-on" label={t("returned_on")} type="date" value={on} onChange={setOn} min={claim.failure_date} />
    <TextField id="eam-claim-return-ref" label={t("return_ref")} value={ref} onChange={setRef} />
    <p className="text-xs text-muted-foreground">{issue ?? t("return_help")}</p>
  </FormDialog>;
}

/** Rapport : ordres sous garantie sans réclamation, sans action (la réclamation se crée depuis les Transactions ou l'ordre). */
export function UnclaimedReport({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const allowed = canReadClaims(setup);
  const data = useMaintenanceRead<ClaimsData>(tenantId, "read_warranty_claims", {}, allowed);
  if (!allowed) return null;
  return <>
    <LoadError query={data} />
    <UnclaimedOrders rows={data.data?.unclaimed ?? []} claimDays={data.data?.claim_days ?? null} canClaim={false}
      canExport={setup.permissions["maintenance.export"] === true} />
  </>;
}

/** Paramètres de la société : délai de réclamation (vide = aucun délai suivi) et deuxième personne pour la décision. */
export function ClaimSettingsCard({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const { run, busy } = useMaintenanceRun(tenantId);
  const zone = useUnsavedZone();
  const storedDays = setup.settings.warranty_claim_days == null ? "" : String(setup.settings.warranty_claim_days);
  const storedSecond = setup.settings.warranty_claim_second_person === true;
  const [days, setDays] = useState(storedDays);
  const [second, setSecond] = useState(storedSecond);
  const clean = days.trim();
  const valid = clean === "" || (/^\d{1,4}$/.test(clean) && Number(clean) >= 1 && Number(clean) <= 3650);
  const changed = clean !== storedDays || second !== storedSecond;
  return <Card data-testid="eam-claim-settings">
    <CardHeader><CardTitle>{t("settings_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <TextField id="eam-claim-days" label={t("settings_days")} value={days} onChange={setDays} disabled={!canEdit} />
      <p className="text-xs text-muted-foreground">{valid ? t("settings_days_help") : t("settings_days_invalid")}</p>
      <div className="flex min-h-11 items-center gap-2"><Switch id="eam-claim-second" checked={second} disabled={!canEdit} onCheckedChange={setSecond} />
        <Label htmlFor="eam-claim-second">{t("settings_second")}</Label></div>
      <Button size="sm" disabled={!canEdit || busy || !changed || !valid}
        onClick={async () => {
          if (await run("save_settings", { warranty_claim_days: clean === "" ? null : Number(clean), warranty_claim_second_person: second,
            expected_version: setup.settings.version }, tr("maintenance:messages.parametres_enregistres"))) zone.saved();
        }}>{t("settings_save")}</Button>
    </CardContent>
  </Card>;
}
