import { localIsoDate } from "@/lib/locale-format";
import { appConfirm } from "@/lib/app-dialogs";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { BulkBar, SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { ExportMenu } from "@/components/ExportMenu";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { LedgerList, text } from "@/components/ledger-grid";
import { ListSearch, MissingDocument } from "@/components/ListSearch";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ContactDialog } from "@/components/crm/ContactDialog";
import { MyCardDialog } from "@/components/crm/MyCardDialog";
import { ScanCardDialog } from "@/components/crm/ScanCardDialog";
import { CustomerProposals } from "@/components/crm/CustomerProposals";
import { MergeContactsDialog } from "@/components/crm/MergeContactsDialog";
import { TeamMemberSelect } from "@/components/crm/TeamMemberSelect";
import { useAuth } from "@/contexts/AuthContext";
import { useAddress } from "@/hooks/use-address";
import { IdCard, Merge, Plus, ScanLine, Trash2, Upload } from "lucide-react";
import { useCrmContacts, useCrmCustomers, useCustomerProposals, useDeleteContact, useMemberName, useBulkUpdateContacts, useBulkDeleteContacts, useCrmLists, useCrmSettings, useMyCrmRoles, type ContactInput, type CrmContact } from "@/hooks/use-crm-data";
import { actionTooltip } from "@/lib/crm-roles";
import { matchesText } from "@/lib/search-text";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import CrmContactsImportDialog from "@/components/CrmContactsImportDialog";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

const STATUSES = ["active", "inactive", "archived"] as const;
const idOf = (c: CrmContact) => c.id;
const emailKey = (c: Pick<CrmContact, "email">) => c.email?.trim().toLowerCase() ?? "";
const duplicateEmails = (contacts: CrmContact[]) => {
  const seen = new Set<string>();
  return new Set(contacts.map(emailKey).filter((email) => email && (seen.has(email) || !seen.add(email))));
};

export default function CrmContacts() {
  useTranslation("crm");
  const perms = useMyCrmRoles();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [owner, setOwner] = useState<string | null>(null);
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);
  const [creating, setCreating] = useState<ContactInput | null>(null);
  const [card, setCard] = useState<"mine" | "scan" | null>(null);
  const [merging, setMerging] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [address, setAddress] = useAddress();
  const openId = address.get("contact");
  const { user } = useAuth();

  const { data: contacts = [], isLoading, isFetching } = useCrmContacts();
  const { data: customers = [] } = useCrmCustomers();
  const { data: { proposals } = { proposals: [] } } = useCustomerProposals();
  const { data: settings } = useCrmSettings();
  const memberName = useMemberName();
  const customerNames = useMemo(() => new Map(customers.map((c) => [c.id, c.name])), [customers]);
  const customerName = (id: string | null) => (id && customerNames.get(id)) || "";
  const { label: listLabel } = useCrmLists();
  const del = useDeleteContact();
  const bulkUpdate = useBulkUpdateContacts();
  const bulkDelete = useBulkDeleteContacts();

  // Doublons d'avant la règle « un e-mail, un contact » : montrés pour être fusionnés.
  const duplicates = useMemo(() => duplicateEmails(contacts), [contacts]);
  const filtered = useMemo(
    () => contacts.filter((c) => (status === "all" || c.status === status) && (!owner || c.owner_id === owner) && (!onlyDuplicates || duplicates.has(emailKey(c)))
      && matchesText(search, [c.full_name, c.email, c.company, c.phone, c.customer_id && customerNames.get(c.customer_id)]))
      .sort((a, b) => onlyDuplicates ? emailKey(a).localeCompare(emailKey(b)) : 0),
    [contacts, status, owner, onlyDuplicates, duplicates, search, customerNames],
  );
  const opened = contacts.find((c) => c.id === openId);
  const sel = useSelection(filtered, idOf);
  const ids = sel.chosen.map(idOf);
  const done = { onSuccess: sel.clear };
  const statusLabel = (c: CrmContact) => tr(`crm:status.${c.status}`);

  function download(format: ExportFormat, rows: CrmContact[]) {
    if (!perms.canExport) return;
    exportTable(format, rows.map((c) => ({
      name: c.full_name, company: c.company ?? "", customer: customerName(c.customer_id), email: c.email ?? "", phone: c.phone ?? "",
      owner: memberName(c.owner_id), status: statusLabel(c), source: listLabel("source", c.source),
    })), [
      { key: "name", header: tr("crm:shared.name") }, { key: "company", header: tr("crm:shared.company") }, { key: "customer", header: tr("crm:customer.label") },
      { key: "email", header: tr("crm:shared.email") }, { key: "phone", header: tr("crm:shared.phone") }, { key: "owner", header: tr("crm:contacts.owner") },
      { key: "status", header: tr("crm:shared.status") }, { key: "source", header: tr("crm:shared.source") },
    ], `crm-contacts-${localIsoDate()}`, tr("crm:contacts.title"));
  }

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: tr("crm:contacts.breadcrumb") }]} />
        <PageHeader title={tr("crm:contacts.title")} />
      <GuidanceBanner
          title={tr("crm:contacts.title")}
          description={tr("crm:contacts.description")}
        />

        <MissingDocument requested={openId} found={Boolean(opened)} reading={isFetching} />
        <Tabs value={address.get("tab") === "proposals" ? "proposals" : "contacts"} onValueChange={(tab) => setAddress({ tab: tab === "proposals" ? tab : null })}>
        <TabsList>
          <TabsTrigger value="contacts" className="text-xs">{tr("crm:contacts.breadcrumb")}</TabsTrigger>
          <TabsTrigger value="proposals" className="text-xs">{tr("crm:proposals.tab", { n: proposals.length })}</TabsTrigger>
        </TabsList>
        <TabsContent value="proposals"><Card><CardContent className="p-3"><CustomerProposals /></CardContent></Card></TabsContent>
        <TabsContent value="contacts">
        <Card>
          <ListSearch value={search} onChange={setSearch} label={tr("crm:contacts.search")}>
            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger aria-label={tr("crm:contacts.filter_status")} className="h-9 w-full min-w-0 text-xs sm:w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tr("crm:contacts.all_statuses")}</SelectItem>
                  {STATUSES.map((s) => <SelectItem key={s} value={s}>{tr(`crm:contacts.filter_${s}`)}</SelectItem>)}
                </SelectContent>
              </Select>
              <TeamMemberSelect label={tr("crm:contacts.filter_owner")} value={owner} onChange={setOwner} emptyLabel={tr("crm:contacts.all_owners")} className="h-9 w-full min-w-0 text-xs sm:w-44" />
            </div>
            {settings?.cards_enabled && <>
              <Button size="sm" variant="outline" className="h-9 text-xs" onClick={() => setCard("mine")}>
                <IdCard aria-hidden className="w-3.5 h-3.5 mr-1" /> {tr("crm:cards.mine")}
              </Button>
              <Button size="sm" variant="outline" className="h-9 text-xs" disabled={!perms.canCreate} title={actionTooltip(perms, "create", tr("crm:cards.scan"))} onClick={() => setCard("scan")}>
                <ScanLine aria-hidden className="w-3.5 h-3.5 mr-1" /> {tr("crm:cards.scan")}
              </Button>
            </>}
            <Button size="sm" variant="outline" className="h-9 text-xs" disabled={!perms.canCreate} title={actionTooltip(perms, "create", tr("crm:contacts.import_csv"))} onClick={() => setImportOpen(true)}>
              <Upload aria-hidden className="w-3.5 h-3.5 mr-1" /> {tr("crm:contacts.import")}
            </Button>
            <Button size="sm" className="h-9 text-xs" disabled={!perms.canCreate} title={actionTooltip(perms, "create", tr("crm:contacts.new_contact"))} onClick={() => setCreating({})}>
              <Plus aria-hidden className="w-3.5 h-3.5 mr-1" /> {tr("crm:contacts.new")}
            </Button>
          </ListSearch>

          {(duplicates.size > 0 || onlyDuplicates) && (
            <div className="flex flex-wrap items-center gap-2 px-3 pb-2 text-xs" role="status">
              <span className="text-warning">{tr("crm:contacts.duplicates", { count: duplicates.size })}</span>
              <Button size="sm" variant="link" className="h-7 px-0 text-xs" onClick={() => setOnlyDuplicates((v) => !v)}>
                {tr(onlyDuplicates ? "crm:contacts.show_all" : "crm:contacts.show_duplicates")}
              </Button>
            </div>
          )}

          <BulkBar count={ids.length} onClear={sel.clear} testId="crm-contacts-bulk">
            <Select value="" onValueChange={(next) => bulkUpdate.mutate({ ids, patch: { status: next } }, done)}>
              <SelectTrigger aria-label={tr("crm:contacts.change_status_label")} className="h-8 w-full text-xs sm:w-44" disabled={!perms.canEdit || bulkUpdate.isPending} title={actionTooltip(perms, "edit", tr("crm:contacts.change_status"))}><SelectValue placeholder={tr("crm:contacts.change_status_placeholder")} /></SelectTrigger>
              <SelectContent>{STATUSES.map((s) => <SelectItem key={s} value={s}>{tr(`crm:status.${s}`)}</SelectItem>)}</SelectContent>
            </Select>
            <TeamMemberSelect label={tr("crm:contacts.assign")} placeholder={tr("crm:contacts.assign")} value={null} disabled={!perms.canEdit || bulkUpdate.isPending} className="h-8 w-full text-xs sm:w-44"
              onChange={(owner_id) => bulkUpdate.mutate({ ids, patch: { owner_id } }, done)} />
            {ids.length > 1 && (
              <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!perms.canEdit || !perms.canDelete} title={actionTooltip(perms, "delete", tr("crm:merge.action"))} onClick={() => setMerging(true)}>
                <Merge aria-hidden className="mr-1 h-3 w-3" /> {tr("crm:merge.action")}
              </Button>
            )}
            <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!perms.canDelete || bulkDelete.isPending} title={actionTooltip(perms, "delete", tr("crm:contacts.delete_selection"))}
              onClick={async () => { if (await appConfirm(tr("crm:contacts.confirm_bulk_delete", { count: ids.length }))) bulkDelete.mutate(ids, done); }}>
              <Trash2 aria-hidden className="mr-1 h-3 w-3" /> {tr("crm:shared.delete")}
            </Button>
          </BulkBar>

          {isLoading ? <p className="py-6 text-center text-xs text-muted-foreground">{tr("crm:shared.loading")}</p>
            : <LedgerList<CrmContact> id="crm-contacts" rows={filtered} scope={[search, status, owner, onlyDuplicates].join("|")} rowKey={idOf} rowTestId="crm-contact-row" label={tr("crm:contacts.title")}
              empty={tr(contacts.length ? "crm:contacts.no_match" : "crm:contacts.empty")} onRow={(c) => setAddress({ contact: c.id })} onFilter={sel.clear}
              tools={(rows) => <div className="px-3 pb-2"><ExportMenu size="sm" variant="outline" className="h-9 text-xs" disabled={!perms.canExport || rows.length === 0} title={actionTooltip(perms, "export", tr("crm:shared.export_csv"))} onPick={(format) => download(format, rows)}>CSV</ExportMenu></div>}
              heads={(_all, page) => ({ select: <SelectAllHead sel={sel} pageIds={page.map(idOf)} label={tr("crm:contacts.select_page")} /> })}
              columns={[
                { key: "select", label: "", kind: "selection", pin: "start", render: (c) => <SelectCell sel={sel} id={c.id} label={tr("crm:shared.select_named", { name: c.full_name })} /> },
                text("name", tr("crm:shared.name"), (c) => c.full_name, { kind: "primary", cellClassName: "font-medium",
                  cell: (c) => <><button type="button" className="text-left hover:underline focus-visible:underline [overflow-wrap:anywhere]">{c.full_name}</button>{c.position && <span className="text-muted-foreground"> · {c.position}</span>}</> }),
                text("company", tr("crm:shared.company"), (c) => c.company),
                { key: "customer", label: tr("crm:customer.label"), text: (c) => customerName(c.customer_id) || (c.anonymized_at ? "—" : tr("crm:customer.prospect")) },
                text("email", tr("crm:shared.email"), (c) => c.email, { cellClassName: "max-md:[overflow-wrap:anywhere]" }),
                text("phone", tr("crm:shared.phone"), (c) => c.phone, { cellClassName: "md:whitespace-nowrap" }),
                text("owner", tr("crm:contacts.owner"), (c) => memberName(c.owner_id), { filter: "values" }),
                { key: "status", label: tr("crm:shared.status"), filter: "values", text: statusLabel, cell: (c) => <Badge variant="outline">{statusLabel(c)}</Badge> },
                { key: "actions", label: tr("crm:shared.action"), kind: "actions", pin: "end", cell: (c) => (
                  <Button aria-label={tr("crm:contacts.delete_named", { name: c.full_name })} size="icon" variant="ghost" className="h-8 w-8" disabled={!perms.canDelete} title={actionTooltip(perms, "delete", tr("crm:shared.delete"))}
                    onClick={async (e) => { e.stopPropagation(); if (await appConfirm(tr("crm:contacts.confirm_delete"))) del.mutate(c.id); }}>
                    <Trash2 aria-hidden className="w-3.5 h-3.5" />
                  </Button>) },
              ]} />}
        </Card>
        </TabsContent>
        </Tabs>
      </div>

      {(creating || opened) && (
        <ContactDialog key={opened?.id ?? "new"} contact={opened ?? null} prefill={creating && Object.keys(creating).length ? creating : undefined} defaultOwner={user?.id ?? null} customers={customers}
          proposed={proposals.some((p) => p.contact_id === opened?.id)} onClose={() => { setCreating(null); setAddress({ contact: null }); }} />
      )}
      {card === "mine" && <MyCardDialog onClose={() => setCard(null)} />}
      {card === "scan" && (
        <ScanCardDialog existing={(email) => contacts.find((c) => email && emailKey(c) === emailKey({ email }))} onClose={() => setCard(null)}
          onOpen={(id) => { setCard(null); setAddress({ contact: id }); }}
          onCard={({ address, website, ...read }) => { setCard(null); setCreating({ ...read, notes: [address, website].filter(Boolean).join("\n") || null }); }} />
      )}
      {merging && sel.chosen.length > 1 && (
        <MergeContactsDialog contacts={sel.chosen} customerName={customerName} onClose={(merged) => { setMerging(false); if (merged) sel.clear(); }} />
      )}

      <CrmContactsImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        canCreate={perms.canCreate}
      />
    </PageShell>
  );
}
