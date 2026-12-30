import { appConfirm } from "@/lib/app-dialogs";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useRef, useState } from "react";
import { TransactionTabsBar } from "@/components/TransactionTabsBar";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Plus, Download, FileDown, X, Archive, UserCog, MoveRight } from "lucide-react";
import {
  useCrmOpportunities, useUpsertOpportunity, useUpdateOpportunityStage,
  useMyCrmRoles, useCrmContacts, useBulkUpdateOpportunities, useConvertedQuotationIds, useCrmLists, useCrmSettings,
  type CrmOpportunity,
} from "@/hooks/use-crm-data";
import { actionTooltip, opportunityAmount, pipelineTotals } from "@/lib/crm-roles";
import { isClosedStage } from "@/lib/crm-lists";
import { LostReasonDialog, type LostReason } from "@/components/crm/LostReasonDialog";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";
import { assertBulkAllowed, type CrmBulkAction } from "@/lib/crm-bulk-actions";
import { TeamMemberSelect } from "@/components/crm/TeamMemberSelect";
import { PipelineAmount } from "@/components/crm/PipelineAmount";
import { currencyChoices, useExchangeRates } from "@/hooks/use-exchange-rates";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { formatDate } from "@/lib/locale-format";
import { toast } from "sonner";
import OpportunityDetailDialog from "@/components/OpportunityDetailDialog";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

export default function CrmOpportunities() {
  useTranslation("crm");
  const perms = useMyCrmRoles();
  const { data: opps = [], isLoading } = useCrmOpportunities();
  const { data: contacts = [] } = useCrmContacts();
  const upsert = useUpsertOpportunity();
  const updateStage = useUpdateOpportunityStage();
  const bulk = useBulkUpdateOpportunities();
  const { data: settings } = useCrmSettings();
  const { label, options, openStages, stageColumns, probability: stageProbability, isPending: listsLoading, isError: listsError } = useCrmLists();
  const base = useTenantCurrency();
  const { data: rates = [] } = useExchangeRates();

  const [detailId, setDetailId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkAssignTo, setBulkAssignTo] = useState<string | null>(null);
  const [filterConv, setFilterConv] = useState<"all" | "quote" | "so" | "none">("all");
  const [createOpen, setCreateOpen] = useState(false);
  const createTriggerRef = useRef<HTMLButtonElement | null>(null);
  const emptyDraft = (stage = "") => ({ name: "", contactId: "none", stage, amount: "", currency: "", probability: String(stageProbability(stage) ?? ""), expectedCloseDate: "", notes: "" });
  const [createDraft, setCreateDraft] = useState(emptyDraft);
  /** Changement d'étape en attente de son motif de perte. */
  const [losing, setLosing] = useState<((reason: LostReason) => void) | null>(null);

  function toggleSelect(id: string) {
    setSelected((p) => {
      const n = new Set(p);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }
  function clearSelection() { setSelected(new Set()); }
  function runBulk(action: CrmBulkAction, patch: Parameters<typeof bulk.mutate>[0]["patch"], onSuccess: () => void) {
    const check = assertBulkAllowed(perms, action, [...selected]);
    if ("message" in check) { toast.error(check.message); return; }
    bulk.mutate({ ids: [...selected], patch }, { onSuccess });
  }

  const quoteIds = useMemo(
    () => opps.filter((o) => o.conversion_link_verified).map((o) => o.converted_quotation_id).filter((x): x is string => !!x),
    [opps],
  );
  const { data: soSet } = useConvertedQuotationIds(quoteIds);

  const visibleOpps = useMemo(() => opps.filter((o) => {
      const hasQuote = o.conversion_link_verified && !!o.converted_quotation_id;
      const hasSo = hasQuote && (soSet?.has(o.converted_quotation_id!) ?? false);
      switch (filterConv) {
        case "quote": return hasQuote;
        case "so":    return hasSo;
        case "none":  return !o.converted_quotation_id;
        default:      return true;
      }
    }), [opps, soSet, filterConv]);

  const grouped = useMemo(() => {
    const map = new Map<string, CrmOpportunity[]>(stageColumns(visibleOpps.map((o) => o.stage)).map((s) => [s, []]));
    visibleOpps.forEach((o) => map.get(o.stage)?.push(o));
    return map;
  }, [visibleOpps, stageColumns]);

  /** Motif de perte demandé seulement quand la société l'exige. */
  function withLostReason(stage: string, apply: (reason: Partial<LostReason>) => void) {
    if (stage !== "lost" || !(settings?.lost_reason_required ?? true)) apply({});
    else setLosing(() => apply);
  }

  function handleDrop(stage: string) {
    const opp = perms.canEdit ? opps.find((o) => o.id === draggedId) : undefined;
    setDraggedId(null);
    if (!opp || opp.stage === stage) return;
    if (isClosedStage(opp.stage)) { toast.error(tr("crm:opportunities.closed_locked")); return; }
    withLostReason(stage, (reason) => updateStage.mutate({ id: opp.id, stage, ...reason }));
  }

  function handleCreate() {
    if (!perms.canCreate) return;
    setCreateDraft(emptyDraft(openStages()[0]?.value));
    setCreateOpen(true);
  }

  function handleCreateSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amount = Number(createDraft.amount);
    const probability = Number(createDraft.probability);
    if (!perms.canCreate || !createDraft.name.trim()) return;
    if (!Number.isFinite(amount) || amount < 0) {
      toast.error(tr("crm:opportunities.error_amount"));
      return;
    }
    if (createDraft.probability === "" || !Number.isInteger(probability) || probability < 0 || probability > 100) {
      toast.error(tr("crm:opportunities.error_probability"));
      return;
    }
    upsert.mutate({
      name: createDraft.name.trim(),
      contact_id: createDraft.contactId === "none" ? null : createDraft.contactId,
      stage: createDraft.stage,
      amount,
      ...(createDraft.currency ? { currency: createDraft.currency } : {}),
      probability,
      expected_close_date: createDraft.expectedCloseDate || null,
      notes: createDraft.notes.trim() || null,
    }, { onSuccess: () => setCreateOpen(false) });
  }

  function handleExportCsv() {
    if (!perms.canExport) return;
    exportToCSV(
      visibleOpps.map((o) => ({
        number: o.opportunity_number, name: o.name,
        stage: label("stage", o.stage),
        amount: o.amount_visible ? o.amount : opportunityAmount(o),
        currency: o.currency, probability: o.probability,
        expected_close_date: o.expected_close_date ?? "",
        status: o.status,
      })),
      [
        { key: "number", header: tr("crm:shared.number") }, { key: "name", header: tr("crm:shared.name") }, { key: "stage", header: tr("crm:shared.stage") },
        { key: "amount", header: tr("crm:shared.amount") }, { key: "currency", header: tr("crm:shared.currency") },
        { key: "probability", header: tr("crm:shared.probability_pct") },
        { key: "expected_close_date", header: tr("crm:shared.expected_close") }, { key: "status", header: tr("crm:shared.status") },
      ],
      `crm-opportunities-${new Date().toISOString().slice(0, 10)}.csv`,
    );
  }

  function handleExportPdf() {
    if (!perms.canExport) return;
    exportToPDF({
      filename: `crm-opportunities-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: tr("crm:opportunities.pdf_title"),
      subtitle: tr("crm:opportunities.count", { count: visibleOpps.length }),
      columns: [
        { key: "opportunity_number", header: tr("crm:shared.number") },
        { key: "name", header: tr("crm:shared.name") },
        { key: "stage", header: tr("crm:shared.stage"), format: (r) => label("stage", (r as CrmOpportunity).stage) },
        { key: "amount", header: tr("crm:shared.amount"), format: (r) => opportunityAmount(r as CrmOpportunity) },
        { key: "currency", header: tr("crm:opportunities.currency_short") },
        { key: "probability", header: "%" },
        { key: "expected_close_date", header: tr("crm:opportunities.close_short") },
      ],
      rows: visibleOpps as unknown as Record<string, unknown>[],
    });
  }

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: tr("crm:shared.transactions") }, { label: tr("crm:opportunities.breadcrumb") }]} />
        <TransactionTabsBar module="/crm" />
        <PageHeader title={tr("crm:opportunities.title")} />
      <GuidanceBanner
          title={tr("crm:opportunities.title")}
          description={tr("crm:opportunities.description")}
        />

        <div className="flex flex-wrap justify-end items-center gap-2">
          <Select value={filterConv} onValueChange={(v) => setFilterConv(v as typeof filterConv)}>
          <SelectTrigger aria-label={tr("crm:opportunities.filter_label")} className="h-8 w-full text-xs sm:w-56">
              <SelectValue placeholder={tr("crm:opportunities.filter_placeholder")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all" className="text-xs">{tr("crm:opportunities.all")}</SelectItem>
              <SelectItem value="quote" className="text-xs">{tr("crm:opportunities.with_quote")}</SelectItem>
              <SelectItem value="so" className="text-xs">{tr("crm:opportunities.with_order")}</SelectItem>
              <SelectItem value="none" className="text-xs">{tr("crm:opportunities.without_conversion")}</SelectItem>
            </SelectContent>
          </Select>
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!perms.canExport} title={actionTooltip(perms, "export", tr("crm:shared.export_csv"))} onClick={handleExportCsv}>
            <Download className="w-3.5 h-3.5 mr-1" /> CSV
          </Button>
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!perms.canExport} title={actionTooltip(perms, "export", tr("crm:shared.export_pdf"))} onClick={handleExportPdf}>
            <FileDown className="w-3.5 h-3.5 mr-1" /> PDF
          </Button>
          <Button size="sm" className="h-8 text-xs" disabled={!perms.canCreate} title={actionTooltip(perms, "create", tr("crm:opportunities.new_opportunity"))} ref={createTriggerRef} onClick={handleCreate}>
            <Plus className="w-3.5 h-3.5 mr-1" /> {tr("crm:opportunities.new")}
          </Button>
        </div>


        {selected.size > 0 && (
          <Card className="border-primary">
            <CardContent className="p-2 flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="default" className="text-[11px]">{tr("crm:opportunities.selected", { count: selected.size })}</Badge>
              <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={clearSelection}>
                <X className="w-3 h-3 mr-1" /> {tr("common:table.clear")}
              </Button>

              <div className="flex w-full flex-wrap items-center gap-1 sm:ml-2 sm:w-auto">
                <MoveRight className="w-3.5 h-3.5 text-muted-foreground" />
                <Select
                  onValueChange={(stage) => {
                    if (perms.canEdit) withLostReason(stage, (reason) => runBulk("change_stage", { stage, ...reason }, clearSelection));
                  }}
                >
                <SelectTrigger aria-label={tr("crm:opportunities.change_stage_label")} className="h-7 w-full text-[11px] sm:w-40" disabled={!perms.canEdit || bulk.isPending} title={actionTooltip(perms, "edit", tr("crm:opportunities.change_stage"))}>
                    <SelectValue placeholder={tr("crm:opportunities.change_stage_placeholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {options("stage").map((s) => <SelectItem key={s.value} value={s.value} className="text-xs">{s.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>

              <div className="flex w-full flex-wrap items-center gap-1 sm:ml-2 sm:w-auto">
                <UserCog className="w-3.5 h-3.5 text-muted-foreground" />
                <TeamMemberSelect
                  label={tr("crm:opportunities.new_owner")}
                  value={bulkAssignTo}
                  onChange={setBulkAssignTo}
                  disabled={!perms.canEdit}
                  className="h-7 w-full text-[11px] sm:w-56"
                />
                <Button
                  size="sm" variant="outline" className="h-7 text-[11px]"
                  disabled={!perms.canEdit || !bulkAssignTo || bulk.isPending}
                  title={actionTooltip(perms, "edit", tr("crm:bulk.assign"))}
                  onClick={() => {
                    runBulk("assign", { owner_id: bulkAssignTo }, () => { clearSelection(); setBulkAssignTo(null); });
                  }}
                >
                  {tr("crm:bulk.assign")}
                </Button>
              </div>

              <Button
                size="sm" variant="outline" className="h-7 text-[11px] sm:ml-auto"
                disabled={!perms.canEdit || bulk.isPending}
                title={actionTooltip(perms, "delete", tr("crm:bulk.archive"))}
                onClick={async () => {
                  if (!(await appConfirm(tr("crm:opportunities.confirm_archive", { count: selected.size })))) return;
                  runBulk("archive", { status: "archived" }, clearSelection);
                }}
              >
                <Archive className="w-3 h-3 mr-1" /> {tr("crm:bulk.archive")}
              </Button>
            </CardContent>
          </Card>
        )}

        {listsError && <p role="alert" className="text-xs text-destructive">{tr("crm:lists.unavailable")}</p>}
        {isLoading || (listsLoading && !listsError) ? (
          <div className="text-xs text-muted-foreground">{tr("crm:opportunities.loading")}</div>
        ) : (
          <div className="w-full min-w-0 overflow-x-auto pb-2">
          <div className="grid w-max grid-flow-col auto-cols-[240px] gap-2 lg:w-full lg:auto-cols-[minmax(170px,1fr)]">
            {[...grouped].map(([stage, list]) => {
              // Une affaire archivée reste visible mais ne compte plus dans les totaux.
              const totals = pipelineTotals(list.filter((o) => o.status !== "archived"));
              return (
                <div
                  key={stage}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDrop(stage)}
                  className="bg-muted/40 rounded p-2 min-h-[300px]"
                >
                  <div className="flex flex-wrap items-center justify-between mb-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide">{label("stage", stage)}</span>
                    <Badge variant="outline" className="text-[10px]">{list.length}</Badge>
                  </div>
                  <PipelineAmount totals={totals} amount={totals.total} currency={base} className="mb-2 text-[10px] text-muted-foreground" />
                  <div className="space-y-1.5">
                    {list.map((o) => {
                      const contact = contacts.find((c) => c.id === o.contact_id);
                      const isSel = selected.has(o.id);
                      return (
                        <Card
                          key={o.id}
                          draggable={perms.canEdit && !isClosedStage(o.stage)}
                          onDragStart={() => setDraggedId(o.id)}
                          onClick={() => setDetailId(o.id)}
                          className={`cursor-pointer hover:border-primary transition ${isSel ? "border-primary ring-1 ring-primary" : ""}`}
                        >
                          <CardContent className="p-2 space-y-1">
                            <div className="flex items-start gap-1.5">
                              <Checkbox aria-label={tr("crm:shared.select_named", { name: o.name })}
                                checked={isSel}
                                onClick={(e) => e.stopPropagation()}
                                onCheckedChange={() => toggleSelect(o.id)}
                                className="mt-0.5"
                              />
                              <div className="flex-1 min-w-0">
                                <Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left text-xs" onClick={(event) => { event.stopPropagation(); setDetailId(o.id); }}>{o.name}</Button>
                                <div className="font-mono text-[10px] text-muted-foreground">{o.opportunity_number}</div>
                                {contact && <div className="text-[10px] text-muted-foreground">{contact.company ?? contact.full_name}</div>}
                              </div>
                            </div>
                            <div className="flex flex-wrap items-center justify-between text-[10px]">
                              <span className="font-mono">{opportunityAmount(o)} {o.currency}</span>
                              <Badge variant="secondary" className="text-[9px]">{o.probability}%</Badge>
                            </div>
                            {o.expected_close_date && <div className="text-[10px] text-muted-foreground">→ {formatDate(o.expected_close_date)}</div>}
                            <div className="flex flex-wrap gap-1">
                              {o.status === "archived" && <Badge variant="outline" className="text-[9px]">{tr("crm:opportunities.archived")}</Badge>}
                              {o.converted_quotation_id && !o.conversion_link_verified && <Badge variant="outline">{tr("crm:opportunities.link_to_check")}</Badge>}
                              {o.conversion_link_verified && <Badge variant="default" className="text-[9px] bg-success">{tr("crm:opportunities.quote_done")}</Badge>}
                              {o.conversion_link_verified && o.converted_quotation_id && soSet?.has(o.converted_quotation_id) && (
                                <Badge variant="default" className="text-[9px] bg-info text-info-foreground">{tr("crm:opportunities.order_done")}</Badge>
                              )}

                            </div>

                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
          </div>
        )}
      </div>

      <OpportunityDetailDialog
        opportunityId={detailId}
        open={!!detailId}
        onClose={() => setDetailId(null)}
      />

      {losing && <LostReasonDialog onCancel={() => setLosing(null)} onConfirm={(reason) => { losing(reason); setLosing(null); }} />}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent returnFocusRef={createTriggerRef} className="w-[calc(100vw-1rem)] max-w-xl max-h-[90dvh] overflow-y-auto p-4 sm:p-6">
          <DialogHeader>
            <DialogTitle>{tr("crm:opportunities.new_opportunity")}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreateSave} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="crm-opportunity-name">{tr("crm:opportunities.name_required")}</Label>
              <Input id="crm-opportunity-name" autoFocus value={createDraft.name} onChange={(e) => setCreateDraft((d) => ({ ...d, name: e.target.value }))} maxLength={200} required placeholder={tr("crm:opportunities.name_example")} />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="crm-opportunity-contact">{tr("crm:opportunities.contact")}</Label>
                <Select value={createDraft.contactId} onValueChange={(contactId) => setCreateDraft((d) => ({ ...d, contactId }))}>
                  <SelectTrigger id="crm-opportunity-contact"><SelectValue placeholder={tr("crm:opportunities.choose_contact")} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">{tr("crm:opportunities.no_contact")}</SelectItem>
                    {contacts.filter((contact) => contact.status === "active").map((contact) => (
                      <SelectItem key={contact.id} value={contact.id}>{contact.full_name}{contact.company ? ` · ${contact.company}` : ""}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="crm-opportunity-stage">{tr("crm:shared.stage")}</Label>
                <Select value={createDraft.stage} onValueChange={(stage) => setCreateDraft((d) => ({ ...d, stage, probability: String(stageProbability(stage) ?? "") }))}>
                  <SelectTrigger id="crm-opportunity-stage"><SelectValue /></SelectTrigger>
                  <SelectContent>{openStages().map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="crm-opportunity-amount">{tr("crm:opportunities.estimated_amount")}</Label>
                <div className="flex gap-2">
                  <Input id="crm-opportunity-amount" type="number" min="0" step="0.01" value={createDraft.amount} onChange={(e) => setCreateDraft((d) => ({ ...d, amount: e.target.value }))} className="min-w-0 flex-1" />
                  <Select value={createDraft.currency || base} onValueChange={(currency) => setCreateDraft((d) => ({ ...d, currency }))}>
                    <SelectTrigger aria-label={tr("crm:shared.currency")} className="w-24 shrink-0"><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>{currencyChoices(base, rates).filter(Boolean).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="crm-opportunity-probability">{tr("crm:opportunities.probability")}</Label>
                <Input id="crm-opportunity-probability" type="number" min="0" max="100" value={createDraft.probability} onChange={(e) => setCreateDraft((d) => ({ ...d, probability: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="crm-opportunity-close-date">{tr("crm:opportunities.close_date")}</Label>
                <Input id="crm-opportunity-close-date" type="date" value={createDraft.expectedCloseDate} onChange={(e) => setCreateDraft((d) => ({ ...d, expectedCloseDate: e.target.value }))} />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="crm-opportunity-notes">{tr("crm:shared.notes")}</Label>
              <Textarea id="crm-opportunity-notes" value={createDraft.notes} onChange={(e) => setCreateDraft((d) => ({ ...d, notes: e.target.value }))} rows={3} />
            </div>

            <DialogFooter className="gap-2 pt-2 sm:gap-0">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>{tr("common:actions.cancel")}</Button>
              <Button type="submit" disabled={!createDraft.name.trim() || upsert.isPending}>
                {upsert.isPending ? tr("crm:opportunities.creating") : tr("crm:opportunities.create")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
