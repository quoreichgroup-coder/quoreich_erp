import { useCallback, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Archive, Columns3, List, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { Breadcrumb } from "@/components/Breadcrumb";
import { BulkBar, useSelection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ListSearch, MissingDocument } from "@/components/ListSearch";
import OpportunityDetailDialog from "@/components/OpportunityDetailDialog";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { TransactionTabsBar } from "@/components/TransactionTabsBar";
import { LostReasonDialog, type LostReason } from "@/components/crm/LostReasonDialog";
import { OpportunityBoard } from "@/components/crm/OpportunityBoard";
import { OpportunityCreatePanel } from "@/components/crm/OpportunityCreatePanel";
import { OpportunityList } from "@/components/crm/OpportunityList";
import { TeamMemberSelect } from "@/components/crm/TeamMemberSelect";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { rowButton, useAddress } from "@/hooks/use-address";
import {
  useBulkUpdateOpportunities, useConvertedQuotationIds, useCrmLists, useCrmOpportunities, useCrmSettings, useMyCrmRoles, useUpdateOpportunityStage,
  type CrmOpportunity,
} from "@/hooks/use-crm-data";
import { useIsMobile } from "@/hooks/use-mobile";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { appConfirm } from "@/lib/app-dialogs";
import { assertBulkAllowed, type CrmBulkAction } from "@/lib/crm-bulk-actions";
import { matchesScope, monthLabel, type ReportScope } from "@/lib/crm-forecast";
import { inState, isClosedStage, OPPORTUNITY_STATES } from "@/lib/crm-lists";
import { actionTooltip, opportunityAmount } from "@/lib/crm-roles";
import { formatDate } from "@/lib/locale-format";
import { matchesText } from "@/lib/search-text";
import { exportTable, type ExportFormat } from "@/lib/table-export";

type Conversion = "all" | "quote" | "so" | "none";
const idOf = (o: CrmOpportunity) => o.id;
const FILTER = "h-9 w-full min-w-0 text-xs lg:w-44";

export default function CrmOpportunities() {
  const { t } = useTranslation(["crm", "common"]);
  const perms = useMyCrmRoles();
  const { data: opps = [], isLoading, isFetching } = useCrmOpportunities();
  const updateStage = useUpdateOpportunityStage();
  const bulk = useBulkUpdateOpportunities();
  const { data: settings } = useCrmSettings();
  const { label, options, stageColumns, isPending: listsLoading, isError: listsError } = useCrmLists();
  const base = useTenantCurrency();
  const isMobile = useIsMobile();

  const [address, setAddress] = useAddress();
  const openId = address.get("opp");
  // Sur téléphone, une carte ne se glisse pas et le pipeline déborde : la liste s'ouvre d'abord.
  const view = address.get("view") ?? (isMobile ? "list" : "board");
  const state = OPPORTUNITY_STATES.find((x) => x === address.get("state")) ?? "all";
  const stage = address.get("stage");
  const owner = address.get("owner");
  // Venu d'un rapport : la même règle choisit les affaires comptées là-bas et affichées ici.
  const [close, reason, from, to] = ["close", "reason", "from", "to"].map((key) => address.get(key));
  const [search, setSearch] = useState("");
  const [conversion, setConversion] = useState<Conversion>("all");
  const [creating, setCreating] = useState(false);
  const createTrigger = useRef<HTMLButtonElement | null>(null);
  /** Changement d'étape en attente de son motif de perte. */
  const [losing, setLosing] = useState<((reason: LostReason) => void) | null>(null);

  const quoteIds = useMemo(
    () => opps.filter((o) => o.conversion_link_verified).map((o) => o.converted_quotation_id).filter((x): x is string => !!x),
    [opps],
  );
  const { data: orderedQuotes } = useConvertedQuotationIds(quoteIds);

  const ordered = useCallback((o: CrmOpportunity) => o.conversion_link_verified && !!o.converted_quotation_id && (orderedQuotes?.has(o.converted_quotation_id) ?? false), [orderedQuotes]);
  const visible = useMemo(() => {
    const keep: Record<Conversion, (o: CrmOpportunity) => boolean> = {
      all: () => true, quote: (o) => o.conversion_link_verified && !!o.converted_quotation_id, so: ordered, none: (o) => !o.converted_quotation_id,
    };
    return opps.filter((o) => keep[conversion](o) && inState(o, state) && (!stage || o.stage === stage) && matchesScope(o, { close, owner, reason, from, to } satisfies ReportScope)
      && matchesText(search, [o.name, o.opportunity_number, o.customer_name, o.contact_name, o.owner_name]));
  }, [opps, ordered, conversion, state, stage, close, owner, reason, from, to, search]);
  const sel = useSelection(visible, idOf);
  // Bouton de la ligne ouverte, cherché au moment de fermer : la fiche a pu s'ouvrir par son adresse.
  const openedName = opps.find((o) => o.id === openId)?.name;
  const openedRow = useMemo(() => ({ get current() { return openedName ? rowButton(openedName) : null; } }), [openedName]);
  const open = (id: string) => setAddress({ opp: id });

  function runBulk(action: CrmBulkAction, patch: Parameters<typeof bulk.mutate>[0]["patch"]) {
    const ids = sel.chosen.map(idOf);
    const check = assertBulkAllowed(perms, action, ids);
    if ("message" in check) { toast.error(check.message); return; }
    bulk.mutate({ ids, patch }, { onSuccess: sel.clear });
  }

  /** Motif de perte demandé seulement quand la société l'exige. */
  function withLostReason(stage: string, apply: (reason: Partial<LostReason>) => void) {
    if (stage !== "lost" || !(settings?.lost_reason_required ?? true)) apply({});
    else setLosing(() => apply);
  }

  function move(opp: CrmOpportunity, stage: string) {
    if (isClosedStage(opp.stage)) { toast.error(t("crm:opportunities.closed_locked")); return; }
    withLostReason(stage, (reason) => updateStage.mutate({ id: opp.id, stage, ...reason }));
  }

  function download(format: ExportFormat, rows: CrmOpportunity[]) {
    if (!perms.canExport) return;
    exportTable(format, rows.map((o) => ({
      number: o.opportunity_number, name: o.name, stage: label("stage", o.stage), customer: o.customer_name ?? "", contact: o.contact_name ?? "", owner: o.owner_name ?? "",
      amount: o.amount_visible ? o.amount : opportunityAmount(o), currency: o.currency, probability: o.probability, expected_close_date: o.expected_close_date ?? "",
      status: t(o.status === "archived" ? "crm:opportunities.archived" : `crm:detail.status_${o.status}`),
    })), [
      { key: "number", header: t("crm:shared.number") }, { key: "name", header: t("crm:shared.name") }, { key: "stage", header: t("crm:shared.stage") },
      { key: "customer", header: t("crm:customer.label") }, { key: "contact", header: t("crm:detail.contact") }, { key: "owner", header: t("crm:detail.owner") },
      { key: "amount", header: t("crm:shared.amount") }, { key: "currency", header: t("crm:shared.currency") },
      { key: "probability", header: t("crm:shared.probability_pct") }, { key: "expected_close_date", header: t("crm:shared.expected_close") }, { key: "status", header: t("crm:shared.status") },
    ], `crm-opportunities-${new Date().toISOString().slice(0, 10)}`, t("crm:opportunities.pdf_title"));
  }

  const exporter = (rows: CrmOpportunity[]) => (
    <ExportMenu size="sm" variant="outline" className="h-9 text-xs" disabled={!perms.canExport || rows.length === 0} title={actionTooltip(perms, "export", t("crm:shared.export_csv"))} onPick={(format) => download(format, rows)}>CSV</ExportMenu>
  );
  const fromReport = [
    close && t("crm:opportunities.scope_close", { value: monthLabel(close) }),
    owner === "none" && t("crm:reporting.no_owner"),
    reason && t("crm:opportunities.scope_reason", { value: reason === "none" ? t("crm:reporting.no_reason") : label("lost_reason", reason) }),
    from && t("crm:opportunities.scope_from", { value: formatDate(from) }), to && t("crm:opportunities.scope_to", { value: formatDate(to) }),
  ].filter(Boolean).join(" · ");
  const loading = isLoading || (listsLoading && !listsError);
  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: t("crm:shared.transactions") }, { label: t("crm:opportunities.breadcrumb") }]} />
        <TransactionTabsBar module="/crm" />
        <PageHeader title={t("crm:opportunities.title")} />
        <GuidanceBanner title={t("crm:opportunities.title")} description={t("crm:opportunities.description")} />
        <MissingDocument requested={openId} found={opps.some((o) => o.id === openId)} reading={isFetching} />

        <Card>
          <ListSearch value={search} onChange={setSearch} label={t("crm:opportunities.search")}>
            <div className="grid w-full grid-cols-2 gap-2 lg:flex lg:w-auto">
              <Select value={state} onValueChange={(v) => setAddress({ state: v === "all" ? null : v })}>
                <SelectTrigger aria-label={t("crm:opportunities.filter_state")} className={FILTER}><SelectValue /></SelectTrigger>
                <SelectContent>{OPPORTUNITY_STATES.map((x) => <SelectItem key={x} value={x}>{t(`crm:opportunities.state_${x}`)}</SelectItem>)}</SelectContent>
              </Select>
              <Select value={stage ?? "all"} onValueChange={(v) => setAddress({ stage: v === "all" ? null : v })}>
                <SelectTrigger aria-label={t("crm:opportunities.filter_stage")} className={FILTER}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("crm:opportunities.all_stages")}</SelectItem>
                  {stageColumns(opps.map((o) => o.stage).concat(stage ?? [])).map((s) => <SelectItem key={s} value={s}>{label("stage", s)}</SelectItem>)}
                </SelectContent>
              </Select>
              <Select value={conversion} onValueChange={(v) => setConversion(v as Conversion)}>
                <SelectTrigger aria-label={t("crm:opportunities.filter_label")} className={FILTER}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("crm:opportunities.all")}</SelectItem>
                  <SelectItem value="quote">{t("crm:opportunities.with_quote")}</SelectItem>
                  <SelectItem value="so">{t("crm:opportunities.with_order")}</SelectItem>
                  <SelectItem value="none">{t("crm:opportunities.without_conversion")}</SelectItem>
                </SelectContent>
              </Select>
              <TeamMemberSelect label={t("crm:opportunities.filter_owner")} value={owner === "none" ? null : owner} onChange={(next) => setAddress({ owner: next })} emptyLabel={t("crm:opportunities.all_owners")} className={FILTER} />
            </div>
            <div role="group" aria-label={t("crm:opportunities.view")} className="inline-flex">
              {([["board", Columns3], ["list", List]] as const).map(([key, Icon]) => (
                <Button key={key} type="button" size="sm" variant={view === key ? "default" : "outline"} aria-pressed={view === key} className="h-9 text-xs first:rounded-r-none last:rounded-l-none" onClick={() => setAddress({ view: key })}>
                  <Icon aria-hidden className="mr-1 h-3.5 w-3.5" />{t(`crm:opportunities.view_${key}`)}
                </Button>
              ))}
            </div>
            {view !== "list" && exporter(visible)}
            <Button size="sm" className="h-9 text-xs" disabled={!perms.canCreate || loading} title={actionTooltip(perms, "create", t("crm:opportunities.new_opportunity"))} ref={createTrigger} onClick={() => setCreating(true)}>
              <Plus aria-hidden className="w-3.5 h-3.5 mr-1" /> {t("crm:opportunities.new")}
            </Button>
          </ListSearch>
          {fromReport && <div className="flex flex-wrap items-center gap-2 px-3 pb-2 text-xs" data-testid="crm-report-scope">
            <span className="min-w-0 rounded bg-muted px-2 py-1">{fromReport}</span>
            <Button type="button" size="sm" variant="ghost" className="h-8 text-xs max-md:min-h-11" onClick={() => setAddress({ close: null, reason: null, from: null, to: null, owner: owner === "none" ? null : owner })}><X aria-hidden className="mr-1 h-3.5 w-3.5" />{t("crm:opportunities.scope_clear")}</Button>
          </div>}

          <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="crm-bulk">
            <Select value="" onValueChange={(stage) => withLostReason(stage, (reason) => runBulk("change_stage", { stage, ...reason }))}>
              <SelectTrigger aria-label={t("crm:opportunities.change_stage_label")} className="h-8 w-full text-xs sm:w-44" disabled={!perms.canEdit || bulk.isPending} title={actionTooltip(perms, "edit", t("crm:opportunities.change_stage"))}>
                <SelectValue placeholder={t("crm:opportunities.change_stage_placeholder")} />
              </SelectTrigger>
              <SelectContent>{options("stage").map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
            </Select>
            <TeamMemberSelect label={t("crm:opportunities.new_owner")} placeholder={t("crm:contacts.assign")} value={null} onChange={(owner_id) => runBulk("assign", { owner_id })} disabled={!perms.canEdit || bulk.isPending} className="h-8 w-full text-xs sm:w-48" />
            <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!perms.canEdit || bulk.isPending} title={actionTooltip(perms, "edit", t("crm:bulk.archive"))}
              onClick={async () => { if (await appConfirm(t("crm:opportunities.confirm_archive", { count: sel.chosen.length }))) runBulk("archive", { status: "archived" }); }}>
              <Archive aria-hidden className="w-3 h-3 mr-1" /> {t("crm:bulk.archive")}
            </Button>
          </BulkBar>

          {listsError && <p role="alert" className="p-3 text-xs text-destructive">{t("crm:lists.unavailable")}</p>}
          {loading ? <p className="p-3 text-xs text-muted-foreground">{t("crm:opportunities.loading")}</p>
            : view === "list" ? <OpportunityList rows={visible} sel={sel} currency={base} scope={[search, conversion, state, stage, close, owner, reason, from, to].join("|")} empty={t(opps.length ? "crm:opportunities.no_match" : "crm:opportunities.empty")} ordered={ordered} onOpen={open} tools={(rows) => <div className="px-3 pb-2">{exporter(rows)}</div>} />
            : <div className="px-3 pb-3">
              {visible.length === 0 && <p className="pb-3 text-center text-xs text-muted-foreground">{t(opps.length ? "crm:opportunities.no_match" : "crm:opportunities.empty")}</p>}
              <OpportunityBoard rows={visible} sel={sel} currency={base} canEdit={perms.canEdit} ordered={ordered} onOpen={open} onMove={move} />
            </div>}
        </Card>
      </div>

      <OpportunityDetailDialog opportunityId={openId} open={!!openId} onClose={() => setAddress({ opp: null })} returnFocusRef={openedRow} />
      {losing && <LostReasonDialog onCancel={() => setLosing(null)} onConfirm={(reason) => { losing(reason); setLosing(null); }} />}
      {creating && <OpportunityCreatePanel returnFocusRef={createTrigger} onClose={() => setCreating(false)} />}
    </PageShell>
  );
}
