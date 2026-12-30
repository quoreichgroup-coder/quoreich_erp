import { appConfirm } from "@/lib/app-dialogs";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ContactDialog } from "@/components/crm/ContactDialog";
import { CustomerProposals } from "@/components/crm/CustomerProposals";
import { MergeContactsDialog } from "@/components/crm/MergeContactsDialog";
import { TeamMemberSelect } from "@/components/crm/TeamMemberSelect";
import { useAuth } from "@/contexts/AuthContext";
import { useAddress } from "@/hooks/use-address";
import { Search, Plus, Trash2, Download, FileDown, Upload, X, Merge } from "lucide-react";
import { useCrmContacts, useCrmCustomers, useCustomerProposals, useDeleteContact, useMemberName, useBulkUpdateContacts, useBulkDeleteContacts, useCrmLists, useMyCrmRoles, type CrmContact } from "@/hooks/use-crm-data";
import { actionTooltip } from "@/lib/crm-roles";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";
import CrmContactsImportDialog from "@/components/CrmContactsImportDialog";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

const PAGE_SIZE = 15;
const emailKey = (c: Pick<CrmContact, "email">) => c.email?.trim().toLowerCase() ?? "";
const duplicateEmails = (contacts: CrmContact[]) => {
  const seen = new Set<string>();
  return new Set(contacts.map(emailKey).filter((email) => email && (seen.has(email) || !seen.add(email))));
};

export default function CrmContacts() {
  useTranslation("crm");
  const perms = useMyCrmRoles();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [ownerFilter, setOwnerFilter] = useState<string | null>(null);
  const [onlyDuplicates, setOnlyDuplicates] = useState(false);
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [merging, setMerging] = useState(false);
  const [address, setAddress] = useAddress();
  const { user } = useAuth();
  const [importOpen, setImportOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const { data: contacts = [], isLoading } = useCrmContacts(search);
  const { data: customers = [] } = useCrmCustomers();
  const { data: { proposals } = { proposals: [] } } = useCustomerProposals();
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
    () => contacts.filter((c) => (statusFilter === "all" || c.status === statusFilter) && (!ownerFilter || c.owner_id === ownerFilter)
      && (!onlyDuplicates || duplicates.has(emailKey(c)))).sort((a, b) => onlyDuplicates ? emailKey(a).localeCompare(emailKey(b)) : 0),
    [contacts, statusFilter, ownerFilter, onlyDuplicates, duplicates],
  );
  const opened = contacts.find((c) => c.id === openId);
  const chosen = contacts.filter((c) => selected.has(c.id));
  const refilter = () => { setPage(1); setSelected(new Set()); };
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const allPageSelected = pageRows.length > 0 && pageRows.every((contact) => selected.has(contact.id));

  function selectPage(checked: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      pageRows.forEach(({ id }) => checked ? next.add(id) : next.delete(id));
      return next;
    });
  }

  const exportRows = () => filtered.map((c) => ({
    name: c.full_name, company: c.company ?? "", customer: customerName(c.customer_id), email: c.email ?? "", phone: c.phone ?? "",
    owner: memberName(c.owner_id), status: tr(`crm:status.${c.status}`), source: listLabel("source", c.source),
  }));
  const exportColumns = () => [
    { key: "name" as const, header: tr("crm:shared.name") }, { key: "company" as const, header: tr("crm:shared.company") }, { key: "customer" as const, header: tr("crm:customer.label") },
    { key: "email" as const, header: tr("crm:shared.email") }, { key: "phone" as const, header: tr("crm:shared.phone") }, { key: "owner" as const, header: tr("crm:contacts.owner") },
    { key: "status" as const, header: tr("crm:shared.status") }, { key: "source" as const, header: tr("crm:shared.source") },
  ];

  function handleExportCsv() {
    if (!perms.canExport) return;
    exportToCSV(exportRows(), exportColumns(),
      `crm-contacts-${new Date().toISOString().slice(0, 10)}.csv`,
    );
  }

  function handleExportPdf() {
    if (!perms.canExport) return;
    exportToPDF({
      filename: `crm-contacts-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: tr("crm:contacts.title"),
      subtitle: `${tr("crm:contacts.pdf_subtitle", { count: filtered.length, filter: statusFilter === "all" ? tr("crm:contacts.all_statuses") : tr(`crm:status.${statusFilter}`) })}${search ? tr("crm:contacts.pdf_search", { search }) : ""}`,
      columns: exportColumns(),
      rows: exportRows(),
    });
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

        <Tabs value={address.get("tab") === "proposals" ? "proposals" : "contacts"} onValueChange={(tab) => setAddress({ tab: tab === "proposals" ? tab : null })}>
        <TabsList>
          <TabsTrigger value="contacts" className="text-xs">{tr("crm:contacts.breadcrumb")}</TabsTrigger>
          <TabsTrigger value="proposals" className="text-xs">{tr("crm:proposals.tab", { n: proposals.length })}</TabsTrigger>
        </TabsList>
        <TabsContent value="proposals"><Card><CardContent className="p-3"><CustomerProposals /></CardContent></Card></TabsContent>
        <TabsContent value="contacts">
        <Card>
          <CardContent className="p-3 space-y-3">
            <div className="flex flex-col md:flex-row gap-2 md:items-center">
              <div className="relative flex-1">
                <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                <Input aria-label={tr("crm:contacts.search")}
                  placeholder={tr("crm:contacts.search")}
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1); setSelected(new Set()); }}
                  className="pl-7 h-8 text-xs"
                />
              </div>
              <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); setSelected(new Set()); }}>
                <SelectTrigger aria-label={tr("crm:contacts.filter_status")} className="h-8 w-full text-xs md:w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tr("crm:contacts.all_statuses")}</SelectItem>
                  <SelectItem value="active">{tr("crm:contacts.filter_active")}</SelectItem>
                  <SelectItem value="inactive">{tr("crm:contacts.filter_inactive")}</SelectItem>
                  <SelectItem value="archived">{tr("crm:contacts.filter_archived")}</SelectItem>
                </SelectContent>
              </Select>
              <TeamMemberSelect label={tr("crm:contacts.filter_owner")} value={ownerFilter} onChange={(id) => { setOwnerFilter(id); refilter(); }} emptyLabel={tr("crm:contacts.all_owners")} className="h-8 w-full text-xs md:w-44" />
              <Button
                size="sm" variant="outline" className="h-8 text-xs"
                disabled={!perms.canExport}
                title={actionTooltip(perms, "export", tr("crm:shared.export_csv"))}
                onClick={handleExportCsv}
              >
                <Download className="w-3.5 h-3.5 mr-1" /> CSV
              </Button>
              <Button
                size="sm" variant="outline" className="h-8 text-xs"
                disabled={!perms.canExport}
                title={actionTooltip(perms, "export", tr("crm:shared.export_pdf"))}
                onClick={handleExportPdf}
              >
                <FileDown className="w-3.5 h-3.5 mr-1" /> PDF
              </Button>
              <Button
                size="sm" variant="outline" className="h-8 text-xs"
                disabled={!perms.canCreate}
                title={actionTooltip(perms, "create", tr("crm:contacts.import_csv"))}
                onClick={() => setImportOpen(true)}
              >
                <Upload className="w-3.5 h-3.5 mr-1" /> {tr("crm:contacts.import")}
              </Button>
              <Button
                size="sm" className="h-8 text-xs"
                disabled={!perms.canCreate}
                title={actionTooltip(perms, "create", tr("crm:contacts.new_contact"))}
                onClick={() => setCreating(true)}
              >
                <Plus className="w-3.5 h-3.5 mr-1" /> {tr("crm:contacts.new")}
              </Button>
            </div>

            {(duplicates.size > 0 || onlyDuplicates) && (
              <div className="flex flex-wrap items-center gap-2 text-xs" role="status">
                <span className="text-warning">{tr("crm:contacts.duplicates", { count: duplicates.size })}</span>
                <Button size="sm" variant="link" className="h-7 px-0 text-xs" onClick={() => { setOnlyDuplicates((v) => !v); refilter(); }}>
                  {tr(onlyDuplicates ? "crm:contacts.show_all" : "crm:contacts.show_duplicates")}
                </Button>
              </div>
            )}

            <div className="overflow-x-auto rounded border">
              <Table aria-label={tr("crm:contacts.title")} className="min-w-[860px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-9">
                      <Checkbox checked={allPageSelected} onCheckedChange={(checked) => selectPage(checked === true)} aria-label={tr("crm:contacts.select_page")} />
                    </TableHead>
                    <TableHead className="text-[11px]">{tr("crm:shared.name")}</TableHead>
                    <TableHead className="text-[11px]">{tr("crm:shared.company")}</TableHead>
                    <TableHead className="text-[11px]">{tr("crm:customer.label")}</TableHead>
                    <TableHead className="text-[11px]">{tr("crm:shared.email")}</TableHead>
                    <TableHead className="text-[11px]">{tr("crm:shared.phone")}</TableHead>
                    <TableHead className="text-[11px]">{tr("crm:contacts.owner")}</TableHead>
                    <TableHead className="text-[11px]">{tr("crm:shared.status")}</TableHead>
                    <TableHead className="text-[11px] w-24"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow><TableCell colSpan={9} className="text-center text-xs py-6 text-muted-foreground">{tr("crm:shared.loading")}</TableCell></TableRow>
                  ) : pageRows.length === 0 ? (
                    <TableRow><TableCell colSpan={9} className="text-center text-xs py-6 text-muted-foreground">{tr("crm:contacts.empty")}</TableCell></TableRow>
                  ) : pageRows.map((c) => (
                    <TableRow key={c.id} className="text-xs cursor-pointer" onClick={() => setOpenId(c.id)}>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox checked={selected.has(c.id)} onCheckedChange={(checked) => setSelected((previous) => { const next = new Set(previous); if (checked) next.add(c.id); else next.delete(c.id); return next; })} aria-label={tr("crm:shared.select_named", { name: c.full_name })} />
                      </TableCell>
                      <TableCell className="font-medium"><button type="button" className="text-left hover:underline focus-visible:underline">{c.full_name}</button>{c.position ? <span className="text-muted-foreground"> · {c.position}</span> : null}</TableCell>
                      <TableCell>{c.company ?? "—"}</TableCell>
                      <TableCell>{customerName(c.customer_id) || <span className="text-muted-foreground">{c.anonymized_at ? "—" : tr("crm:customer.prospect")}</span>}</TableCell>
                      <TableCell>{c.email ?? "—"}</TableCell>
                      <TableCell>{c.phone ?? "—"}</TableCell>
                      <TableCell>{memberName(c.owner_id) || "—"}</TableCell>
                      <TableCell><Badge variant="outline" className="text-[10px]">{tr(`crm:status.${c.status}`)}</Badge></TableCell>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Button aria-label={actionTooltip(perms, "delete", tr("crm:shared.delete"))}
                          size="icon" variant="ghost" className="h-7 w-7"
                          disabled={!perms.canDelete}
                          title={actionTooltip(perms, "delete", tr("crm:shared.delete"))}
                          onClick={async () => { if ((await appConfirm(tr("crm:contacts.confirm_delete")))) del.mutate(c.id); }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            {selected.size > 0 && (
              <div className="flex flex-wrap items-center gap-2 rounded border border-primary p-2 text-xs">
                <Badge variant="default" className="text-[11px]">{tr("crm:contacts.selected", { count: selected.size })}</Badge>
                <Select onValueChange={(status) => bulkUpdate.mutate({ ids: [...selected], patch: { status } }, { onSuccess: () => setSelected(new Set()) })}>
                  <SelectTrigger aria-label={tr("crm:contacts.change_status_label")} className="h-7 w-44 text-[11px]" disabled={!perms.canEdit || bulkUpdate.isPending} title={actionTooltip(perms, "edit", tr("crm:contacts.change_status"))}><SelectValue placeholder={tr("crm:contacts.change_status_placeholder")} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">{tr("crm:status.active")}</SelectItem><SelectItem value="inactive">{tr("crm:status.inactive")}</SelectItem><SelectItem value="archived">{tr("crm:status.archived")}</SelectItem>
                  </SelectContent>
                </Select>
                <TeamMemberSelect label={tr("crm:contacts.assign")} placeholder={tr("crm:contacts.assign")} value={null} disabled={!perms.canEdit || bulkUpdate.isPending} className="h-7 w-44 text-[11px]"
                  onChange={(owner_id) => bulkUpdate.mutate({ ids: [...selected], patch: { owner_id } }, { onSuccess: () => setSelected(new Set()) })} />
                {selected.size > 1 && (
                  <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={!perms.canEdit || !perms.canDelete} title={actionTooltip(perms, "delete", tr("crm:merge.action"))} onClick={() => setMerging(true)}>
                    <Merge className="mr-1 h-3 w-3" /> {tr("crm:merge.action")}
                  </Button>
                )}
                <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={!perms.canDelete || bulkDelete.isPending} title={actionTooltip(perms, "delete", tr("crm:contacts.delete_selection"))} onClick={async () => { if ((await appConfirm(tr("crm:contacts.confirm_bulk_delete", { count: selected.size })))) bulkDelete.mutate([...selected], { onSuccess: () => setSelected(new Set()) }); }}>
                  <Trash2 className="mr-1 h-3 w-3" /> {tr("crm:shared.delete")}
                </Button>
                <Button size="sm" variant="ghost" className="h-7 text-[11px]" onClick={() => setSelected(new Set())}><X className="mr-1 h-3 w-3" /> {tr("common:table.clear")}
                </Button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between text-[11px] text-muted-foreground">
              <span>{tr("crm:contacts.page_summary", { count: filtered.length, page, total: totalPages })}</span>
              <div className="flex flex-wrap gap-1">
                <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={page <= 1} onClick={() => { setPage((p) => p - 1); setSelected(new Set()); }}>{tr("crm:contacts.previous")}</Button>
                <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={page >= totalPages} onClick={() => { setPage((p) => p + 1); setSelected(new Set()); }}>{tr("crm:contacts.next")}</Button>
              </div>
            </div>
          </CardContent>
        </Card>
        </TabsContent>
        </Tabs>
      </div>

      {(creating || opened) && (
        <ContactDialog key={opened?.id ?? "new"} contact={opened ?? null} defaultOwner={user?.id ?? null} customers={customers}
          proposed={proposals.some((p) => p.contact_id === opened?.id)} onClose={() => { setCreating(false); setOpenId(null); }} />
      )}
      {merging && chosen.length > 1 && (
        <MergeContactsDialog contacts={chosen} customerName={customerName} onClose={(merged) => { setMerging(false); if (merged) setSelected(new Set()); }} />
      )}

      <CrmContactsImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        canCreate={perms.canCreate}
      />
    </PageShell>
  );
}
