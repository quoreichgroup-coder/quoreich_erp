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
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

import { Textarea } from "@/components/ui/textarea";
import { Search, Plus, Trash2, Download, FileDown, Upload, X } from "lucide-react";
import { useCrmContacts, useUpsertContact, useDeleteContact, useBulkUpdateContacts, useBulkDeleteContacts, useCrmLists, useMyCrmRoles, type CrmContact } from "@/hooks/use-crm-data";
import { actionTooltip } from "@/lib/crm-roles";
import { exportToCSV } from "@/lib/csv-export";
import { exportToPDF } from "@/lib/pdf-export";
import CrmContactsImportDialog from "@/components/CrmContactsImportDialog";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

const PAGE_SIZE = 15;

export default function CrmContacts() {
  useTranslation("crm");
  const perms = useMyCrmRoles();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<CrmContact> | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const { data: contacts = [], isLoading } = useCrmContacts(search);
  const upsert = useUpsertContact();
  const { label: listLabel, options } = useCrmLists();
  const del = useDeleteContact();
  const bulkUpdate = useBulkUpdateContacts();
  const bulkDelete = useBulkDeleteContacts();

  const filtered = useMemo(
    () => contacts.filter((c) => statusFilter === "all" ? true : c.status === statusFilter),
    [contacts, statusFilter],
  );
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

  function handleSave() {
    if (!editing?.full_name?.trim()) return;
    upsert.mutate(editing as CrmContact, {
      onSuccess: () => { setOpen(false); setEditing(null); },
    });
  }

  function handleExportCsv() {
    if (!perms.canExport) return;
    exportToCSV(
      filtered.map((c) => ({
        name: c.full_name, company: c.company ?? "", email: c.email ?? "",
        phone: c.phone ?? "", status: c.status, source: listLabel("source", c.source),
      })),
      [
        { key: "name", header: tr("crm:shared.name") }, { key: "company", header: tr("crm:shared.company") },
        { key: "email", header: tr("crm:shared.email") }, { key: "phone", header: tr("crm:shared.phone") },
        { key: "status", header: tr("crm:shared.status") }, { key: "source", header: tr("crm:shared.source") },
      ],
      `crm-contacts-${new Date().toISOString().slice(0, 10)}.csv`,
    );
  }

  function handleExportPdf() {
    if (!perms.canExport) return;
    exportToPDF({
      filename: `crm-contacts-${new Date().toISOString().slice(0, 10)}.pdf`,
      title: tr("crm:contacts.title"),
      subtitle: `${tr("crm:contacts.pdf_subtitle", { count: filtered.length, filter: statusFilter })}${search ? tr("crm:contacts.pdf_search", { search }) : ""}`,
      columns: [
        { key: "full_name", header: tr("crm:shared.name") }, { key: "company", header: tr("crm:shared.company") },
        { key: "email", header: tr("crm:shared.email") }, { key: "phone", header: tr("crm:shared.phone") },
        { key: "status", header: tr("crm:shared.status") },
      ],
      rows: filtered as unknown as Record<string, unknown>[],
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
                <SelectTrigger aria-label={tr("crm:contacts.filter_status")} className="w-40 h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{tr("crm:contacts.all_statuses")}</SelectItem>
                  <SelectItem value="active">{tr("crm:contacts.filter_active")}</SelectItem>
                  <SelectItem value="inactive">{tr("crm:contacts.filter_inactive")}</SelectItem>
                  <SelectItem value="archived">{tr("crm:contacts.filter_archived")}</SelectItem>
                </SelectContent>
              </Select>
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
                onClick={() => { setEditing({ status: "active", tags: [] }); setOpen(true); }}
              >
                <Plus className="w-3.5 h-3.5 mr-1" /> {tr("crm:contacts.new")}
              </Button>
            </div>

            <div className="overflow-x-auto rounded border">
              <Table aria-label={tr("crm:contacts.title")} className="min-w-[640px]">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-9">
                      <Checkbox checked={allPageSelected} onCheckedChange={(checked) => selectPage(checked === true)} aria-label={tr("crm:contacts.select_page")} />
                    </TableHead>
                    <TableHead className="text-[11px]">{tr("crm:shared.name")}</TableHead>
                    <TableHead className="text-[11px]">{tr("crm:shared.company")}</TableHead>
                    <TableHead className="text-[11px]">{tr("crm:shared.email")}</TableHead>
                    <TableHead className="text-[11px]">{tr("crm:shared.phone")}</TableHead>
                    <TableHead className="text-[11px]">{tr("crm:shared.status")}</TableHead>
                    <TableHead className="text-[11px] w-24"></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {isLoading ? (
                    <TableRow><TableCell colSpan={7} className="text-center text-xs py-6 text-muted-foreground">{tr("crm:shared.loading")}</TableCell></TableRow>
                  ) : pageRows.length === 0 ? (
                    <TableRow><TableCell colSpan={7} className="text-center text-xs py-6 text-muted-foreground">{tr("crm:contacts.empty")}</TableCell></TableRow>
                  ) : pageRows.map((c) => (
                    <TableRow key={c.id} className="text-xs cursor-pointer" onClick={() => { if (perms.canEdit) { setEditing(c); setOpen(true); } }}>
                      <TableCell onClick={(e) => e.stopPropagation()}>
                        <Checkbox checked={selected.has(c.id)} onCheckedChange={(checked) => setSelected((previous) => { const next = new Set(previous); if (checked) next.add(c.id); else next.delete(c.id); return next; })} aria-label={tr("crm:shared.select_named", { name: c.full_name })} />
                      </TableCell>
                      <TableCell className="font-medium">{c.full_name}{c.position ? <span className="text-muted-foreground"> · {c.position}</span> : null}</TableCell>
                      <TableCell>{c.company ?? "—"}</TableCell>
                      <TableCell>{c.email ?? "—"}</TableCell>
                      <TableCell>{c.phone ?? "—"}</TableCell>
                      <TableCell><Badge variant="outline" className="text-[10px]">{c.status}</Badge></TableCell>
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
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[calc(100vw-1rem)] max-w-lg max-h-[90dvh] overflow-y-auto p-4 sm:p-6">
          <DialogHeader><DialogTitle className="text-sm">{editing?.id ? tr("crm:contacts.edit_contact") : tr("crm:contacts.new_contact")}</DialogTitle></DialogHeader>
          <div className="space-y-2 text-xs">
            <Field label={tr("crm:contacts.full_name")}><Input value={editing?.full_name ?? ""} onChange={(e) => setEditing((p) => ({ ...p, full_name: e.target.value }))} className="h-8 text-xs" /></Field>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label={tr("crm:shared.email")}><Input value={editing?.email ?? ""} onChange={(e) => setEditing((p) => ({ ...p, email: e.target.value }))} className="h-8 text-xs" /></Field>
              <Field label={tr("crm:shared.phone")}><Input value={editing?.phone ?? ""} onChange={(e) => setEditing((p) => ({ ...p, phone: e.target.value }))} className="h-8 text-xs" /></Field>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label={tr("crm:shared.company")}><Input value={editing?.company ?? ""} onChange={(e) => setEditing((p) => ({ ...p, company: e.target.value }))} className="h-8 text-xs" /></Field>
              <Field label={tr("crm:contacts.position")}><Input value={editing?.position ?? ""} onChange={(e) => setEditing((p) => ({ ...p, position: e.target.value }))} className="h-8 text-xs" /></Field>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label={tr("crm:shared.status")}>
                <Select value={editing?.status ?? "active"} onValueChange={(v) => setEditing((p) => ({ ...p, status: v }))}>
                  <SelectTrigger aria-label={tr("crm:contacts.change_status_label")} className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">{tr("crm:status.active")}</SelectItem>
                    <SelectItem value="inactive">{tr("crm:status.inactive")}</SelectItem>
                    <SelectItem value="archived">{tr("crm:status.archived")}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label={tr("crm:shared.source")}>
                <Select value={editing?.source || "none"} onValueChange={(v) => setEditing((p) => ({ ...p, source: v === "none" ? null : v }))}>
                  <SelectTrigger aria-label={tr("crm:shared.source")} className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">—</SelectItem>
                    {options("source", editing?.source).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <Field label={tr("crm:shared.notes")}><Textarea value={editing?.notes ?? ""} onChange={(e) => setEditing((p) => ({ ...p, notes: e.target.value }))} className="text-xs" rows={3} /></Field>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setOpen(false)}>{tr("common:actions.cancel")}</Button>
            <Button size="sm" onClick={handleSave} disabled={upsert.isPending || !editing?.full_name?.trim() || (editing.id ? !perms.canEdit : !perms.canCreate)}>{tr("common:actions.save")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CrmContactsImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        canCreate={perms.canCreate}
      />
    </PageShell>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px]">{label}</span>
      {children}
    </label>
  );
}
