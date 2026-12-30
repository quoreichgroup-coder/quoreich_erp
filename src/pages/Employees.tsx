import { HrContractsPanel } from "@/components/HrContractsPanel";
import { dateFr } from "@/lib/document-pdf";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useId, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Plus, Lock, Users, FileText, History, Coins, Upload, Layers, Eye } from "lucide-react";
import { useEmployees, useUpsertEmployee, useMyHrRoles, useHrPayrollSettings, useHrEmployeeNumberSettings, useTenantHrCurrency, useHrMovementReferences, type Employee, type HrMovementReference } from "@/hooks/use-hr-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { canDo, actionTooltip, maskAmount } from "@/lib/hr-roles";
import { ExportButtons } from "@/components/ExportButtons";
import { exportToPDF } from "@/lib/pdf-export";
import { EmployeeMovementDialog } from "@/components/EmployeeMovementDialog";
import { EmployeeDetailsDialog } from "@/components/EmployeeDetailsDialog";
import { EmployeePayrollComponentsDialog } from "@/components/EmployeePayrollComponentsDialog";
import { HrEmployeeImportDialog } from "@/components/HrEmployeeImportDialog";
import { HrEmployeeUpdateDialog } from "@/components/HrEmployeeUpdateDialog";
import { HrEmployeeBulkMovementDialog } from "@/components/HrEmployeeBulkMovementDialog";
import { Attachments } from "@/components/Attachments";
import { EmployeeAnalytics } from "@/components/EmployeeAnalytics";
import { PAYMENT_METHODS, PAYMENT_METHOD_LABELS, type PaymentMethod } from "@/lib/payroll-payment";

import { useTableFeatures } from "@/hooks/use-table-features";
import { PaginationBar } from "@/components/DataTableControls";
import { tr } from "@/i18n";
import { formatDate } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
export default function Employees() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const designFieldId = useId();
  const perms = useMyHrRoles();
  const canCreate = canDo(perms, "create_employee");
  const canEdit = canDo(perms, "edit_employee");
  const canExport = canDo(perms, "export");
  const { data: access } = useMyAccess();
  const canManagePayrollComponents = (access?.permissions ?? []).includes("hr.manage_payroll_components");
  const createTip = actionTooltip(perms, "create_employee", tr("hr:employees.creer_un_employe"));
  const editTip = actionTooltip(perms, "edit_employee", tr("hr:employees.modifier"));
  const exportTip = actionTooltip(perms, "export", tr("hr:employees.exporter_l_annuaire"));

  const { data: employees = [], isLoading, isError, error, refetch } = useEmployees();
  const { data: numberSettings } = useHrEmployeeNumberSettings();
  const { data: payrollSettings } = useHrPayrollSettings();
  const { data: tenantCurrency, isLoading: currencyLoading } = useTenantHrCurrency();
  const payrollCurrency = payrollSettings?.currency_code?.trim().toUpperCase() || tenantCurrency || "";
  const upsert = useUpsertEmployee();

  const [contractsOpen, setContractsOpen] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Partial<Employee> | null>(null);
  const [movementEmployee, setMovementEmployee] = useState<Employee | null>(null);
  const [detailsEmployee, setDetailsEmployee] = useState<Employee | null>(null);
  const [payrollComponentsEmployee, setPayrollComponentsEmployee] = useState<Employee | null>(null);
  const [q, setQ] = useState("");
  const [importOpen, setImportOpen] = useState(false);
  const [updateImportOpen, setUpdateImportOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Déclarés avant le filtre de recherche, qui affiche le libellé du service.
  // Référentiels RH (Paramètres RH → Référentiels) : listes de la fiche et libellés affichés à la place des codes.
  const hrRefs = useHrMovementReferences(true);
  const refsOf = (kind: HrMovementReference["kind"]) => (hrRefs.data ?? []).filter((r) => r.kind === kind);
  const labelOf = (kind: HrMovementReference["kind"], code: string | null | undefined) =>
    code ? (hrRefs.data ?? []).find((r) => r.kind === kind && r.code === code)?.label ?? code : null;

  const filtered = employees.filter((e) => {
    const s = q.trim().toLowerCase().replace(/\s+/g, " ");
    if (!s) return true;
    // The full name is searched in both orders: the list and the other HR screens display « Prénom Nom ».
    return [e.matricule, `${e.first_name} ${e.last_name}`, `${e.last_name} ${e.first_name}`, labelOf("department", e.department) ?? ""]
      .some((text) => text.toLowerCase().includes(s));
  });
  // HRP-UI-02 : 15 salariés par page ; la recherche ci-dessus et la sélection « tous » portent sur toute la liste filtrée.
  const table = useTableFeatures({ data: filtered, pageSize: 15 });

  const startCreate = () => {
    if (!canCreate) return;
    setEditing({
      matricule: "", first_name: "", last_name: "", email: "", phone: "",
      job_title: "", department: "", contract_type: "",
      hire_date: new Date().toISOString().slice(0, 10),
      base_salary: 0, currency: payrollCurrency, status: numberSettings?.default_status ?? "",
    });
    setOpen(true);
  };

  const startEdit = (e: Employee) => {
    if (!canEdit) return;
    setEditing({ ...e });
    setOpen(true);
  };

  const save = async () => {
    if (!editing) return;
    if (!editing.first_name?.trim() || !editing.last_name?.trim() || !editing.contract_type?.trim()) {
      return;
    }
    await upsert.mutateAsync(editing as never);
    setOpen(false);
    setEditing(null);
  };

  const exportRows = filtered.map((e) => ({
    matricule: e.matricule,
    nom: `${e.first_name} ${e.last_name}`,
    email: e.email ?? "",
    poste: labelOf("job_title", e.job_title) ?? "",
    departement: labelOf("department", e.department) ?? "",
    contrat: labelOf("contract_type", e.contract_type) ?? "",
    embauche: e.hire_date,
    sortie: e.end_date ?? "",
    devise: e.currency ?? tr("hr:employees.non_enregistree"),
    salaire: canDo(perms, "view_sensitive") ? Number(e.base_salary) : tr("hr:employees.masque"),
    statut: STATUS_LABELS[e.status ?? ""] ?? e.status,
  }));
  const exportColumns = [
    { key: "matricule", header: tr("hr:employees.matricule"), width: 16 },
    { key: "nom", header: tr("hr:employees.nom_complet"), width: 28 },
    { key: "email", header: tr("hr:employees.courriel"), width: 30 },
    { key: "poste", header: tr("hr:employees.poste"), width: 24 },
    { key: "departement", header: tr("hr:employees.departement"), width: 22 },
    { key: "contrat", header: tr("hr:employees.contrat"), width: 16 },
    { key: "embauche", header: tr("hr:employees.date_d_embauche"), width: 18 },
    { key: "sortie", header: tr("hr:employees.date_de_sortie"), width: 18 },
    { key: "devise", header: tr("hr:employees.devise"), width: 12 },
    { key: "salaire", header: tr("hr:employees.salaire_de_base"), width: 20 },
    { key: "statut", header: tr("hr:employees.statut"), width: 14 },
  ] as const;
  const handleExportPdf = () => {
    if (!canExport) return;
    void exportToPDF({
      filename: `annuaire-salaries-${new Date().toISOString().slice(0, 10)}`,
      title: tr("hr:employees.annuaire_des_salaries"),
      subtitle: tr("hr:employees.length_salarie_s_v", { length: filtered.length, v: formatDate(new Date().toISOString().slice(0, 10)) }),
      columns: exportColumns.map((column) => ({ key: column.key, header: column.header })),
      rows: exportRows,
      orientation: "landscape",
    });
  };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: "RH" }, { label: tr("hr:employees.employes") }]} />
      <GuidanceBanner
        title={tr("hr:employees.annuaire_des_employes")}
        description={tr("hr:employees.liste_creation_et_modification_des_emplo")}
      />

      <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">
          <Users className="w-4 h-4 text-primary" />{" "}{tr("hr:employees.employes")}
        </span>} />
        <div className="flex gap-2 flex-wrap">
          {canDo(perms,"view_sensitive") && <Dialog open={contractsOpen} onOpenChange={setContractsOpen}><DialogTrigger asChild><Button size="sm" variant="outline">{tr("hr:employees.contrats_et_echeances")}</Button></DialogTrigger><DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{tr("hr:employees.contrats_et_echeances")}</DialogTitle></DialogHeader>{contractsOpen&&<HrContractsPanel employees={employees} canExport={canExport}/>}</DialogContent></Dialog>}
          <Input aria-label={tr("hr:employees.rechercher")}
            placeholder={tr("hr:employees.rechercher")} value={q} onChange={(e) => { setQ(e.target.value); table.setPage(0); }}
            className="h-8 text-xs w-[220px] max-w-full"
          />
        <ExportButtons pdf={false} label={tr("hr:employees.salaries")} rows={exportRows} columns={[...exportColumns]} filename={`annuaire-salaries-${new Date().toISOString().slice(0, 10)}`} sheetName={tr("hr:employees.directory_sheet")} disabled={!canExport || isError} />
          {canCreate && <Button size="sm" variant="outline" className="h-8 text-xs gap-1" onClick={() => setImportOpen(true)}><Upload className="w-3 h-3" />{tr("hr:employees.importer_csv")}</Button>}
          {canCreate && <Button size="sm" variant="outline" className="h-8 text-xs gap-1" onClick={() => setUpdateImportOpen(true)}>{tr("hr:employees.mise_a_jour_csv")}</Button>}
          {perms.canCreateEmployeeMovement && selectedIds.length > 0 && <Button size="sm" variant="outline" className="h-8 text-xs gap-1" onClick={() => setBulkOpen(true)}><Layers className="w-3 h-3" />{tr("hr:employees.mouvement")}{selectedIds.length})</Button>}
          <Button size="sm" variant="outline" className="h-8 text-xs gap-1" disabled={!canExport || filtered.length === 0 || isError} aria-label={exportTip} title={exportTip} onClick={handleExportPdf}>
            {canExport ? <FileText className="w-3 h-3" /> : <Lock className="w-3 h-3" />} PDF
          </Button>
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button
                size="sm" className="h-8 text-xs gap-1"
                disabled={!canCreate || currencyLoading || !payrollCurrency}
                title={createTip}
                onClick={startCreate}
              >
                {canCreate ? <Plus className="w-3 h-3" /> : <Lock className="w-3 h-3" />}{" "}{tr("hr:employees.nouvel_employe")}
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>{editing?.id ? tr("hr:employees.modifier_l_employe") : tr("hr:employees.nouvel_employe")}</DialogTitle>
              </DialogHeader>
              {editing && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1"><Label htmlFor={`${designFieldId}-0`} className="text-[10px] uppercase text-muted-foreground">{tr("hr:employees.matricule")}</Label><Input id={`${designFieldId}-0`} value={editing.id ? editing.matricule ?? "" : tr("hr:employees.generated_on_save")} disabled className="h-8 text-xs"/><span className="text-[10px] text-muted-foreground">{tr("hr:employees.format_configurable_dans_parametres_rh_m")}</span></div>
                  <RefField label={tr("hr:employees.contrat_2")} kind="contract_type" options={refsOf("contract_type")} value={editing.contract_type} disabled={!!editing.id} onChange={(v) => setEditing({ ...editing, contract_type: v })} />
                  <Field label={tr("hr:employees.prenom")} value={editing.first_name} onChange={(v) => setEditing({ ...editing, first_name: v })} />
                  <Field label={tr("hr:employees.nom")} value={editing.last_name} onChange={(v) => setEditing({ ...editing, last_name: v })} />
                  <Field label={tr("hr:employees.email")} value={editing.email ?? ""} onChange={(v) => setEditing({ ...editing, email: v })} />
                  <Field label={tr("hr:employees.telephone")} value={editing.phone ?? ""} onChange={(v) => setEditing({ ...editing, phone: v })} />
                  <RefField label={tr("hr:employees.poste")} kind="job_title" options={refsOf("job_title")} value={editing.job_title ?? ""} disabled={!!editing.id} onChange={(v) => setEditing({ ...editing, job_title: v })} />
                  <RefField label={tr("hr:employees.service")} kind="department" options={refsOf("department")} value={editing.department ?? ""} disabled={!!editing.id} onChange={(v) => setEditing({ ...editing, department: v })} />
                  <Field label={tr("hr:employees.date_d_embauche_2")} type="date" value={editing.hire_date ?? ""} disabled={!!editing.id} onChange={(v) => setEditing({ ...editing, hire_date: v })} />
                  <div className="space-y-1"><Label htmlFor="emp-status" className="text-[10px] uppercase text-muted-foreground">{tr("hr:employees.statut")}</Label>
                    <Input id="emp-status" value={editing.id ? STATUS_LABELS[editing.status ?? ""] ?? editing.status ?? "" : tr("hr:employees.status_from_settings")} disabled className="h-8 text-xs" />
                    <span className="text-[10px] text-muted-foreground">{tr("hr:employees.evolue_ensuite_par_mouvement_rh_suspensi")}</span></div>
                  <div className="space-y-1">
                    <Label htmlFor={`${designFieldId}-1`} className="text-[10px] uppercase text-muted-foreground">{tr("hr:employees.devise_du_salaire")}</Label>
                    <Input id={`${designFieldId}-1`} value={editing.currency ?? ""} disabled className="h-8 text-xs" aria-label={tr("hr:employees.devise_du_salaire")} />
                  </div>
                  <Field
                    label={tr("hr:employees.salaire_de_base_v", { v: editing.currency || tr("hr:employees.currency_not_set") })} type="number"
                    value={String(editing.base_salary ?? 0)}
                    visible={perms.canViewSensitive || perms.canManageCompensation}
                    disabled={!!editing.id || !perms.canManageCompensation}
                    onChange={(v) => setEditing({ ...editing, base_salary: Number(v) || 0 })}
                  />
                  <Field
                    label={tr("hr:employees.compte_bancaire")} value={editing.bank_account ?? ""}
                    visible={perms.canViewSensitive || perms.canManageBankDetails}
                    disabled={!perms.canManageBankDetails}
                    onChange={(v) => setEditing({ ...editing, bank_account: v })}
                  />
                  {(perms.canViewSensitive || perms.canManageBankDetails) && <div className="space-y-1">
                    <Label htmlFor="emp-payment-method" className="text-[10px] uppercase text-muted-foreground">{tr("hr:employees.mode_de_reglement")}</Label>
                    <select id="emp-payment-method" aria-label={tr("hr:employees.mode_de_reglement")} disabled={!perms.canManageBankDetails}
                      className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                      value={editing.payment_method ?? "bank_transfer"}
                      onChange={(e) => setEditing({ ...editing, payment_method: e.target.value as PaymentMethod })}>
                      {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}
                    </select>
                    <span className="text-[10px] text-muted-foreground">{(editing.payment_method ?? "bank_transfer") === "bank_transfer" ? tr("hr:employees.compte_bancaire_obligatoire_pour_le_lot")
                      : editing.payment_method === "mobile_money" ? tr("hr:employees.le_numero_de_telephone_sert_au") : tr("hr:employees.paye_hors_fichier_bancaire_dans_un")}</span>
                  </div>}
                </div>
              )}
              {editing?.id && <EmployeeAnalytics employeeId={editing.id} canEdit={canEdit} />}
              {editing?.id && <section aria-label={tr("hr:employees.dossier_du_salarie")} className="space-y-1">
                <h3 className="text-xs font-medium">{tr("hr:employees.dossier_du_salarie_contrat_pieces_d")}</h3>
                <Attachments docType="employee" docId={editing.id} compact />
              </section>}
              <DialogFooter>
                <Button variant="outline" size="sm" onClick={() => setOpen(false)}>{tr("hr:employees.annuler")}</Button>
                <Button size="sm" onClick={save} disabled={upsert.isPending || !editing || !editing.currency || !editing.contract_type?.trim() || !editing.first_name?.trim() || !editing.last_name?.trim()}>
                  {upsert.isPending ? tr("hr:employees.enregistrement") : tr("hr:employees.enregistrer")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {isError && <div role="alert" className="mb-3 flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs flex-wrap">
        <span className="text-destructive">{tr("hr:employees.l_annuaire_n_a_pas_pu")}{error instanceof Error ? ` : ${error.message}` : "."}</span>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void refetch()}>{tr("hr:employees.reessayer")}</Button>
      </div>}

      <div className="bg-card rounded-lg border border-border overflow-hidden">
        <div className="overflow-auto">
          <Table aria-label={tr("hr:employees.employes")} mobileColumns={[{ label: tr("hr:employees.selection"), kind: "selection" }, { label: tr("hr:employees.matricule") }, { label: tr("hr:employees.nom_2"), kind: "primary" }, { label: tr("hr:employees.poste") }, { label: tr("hr:employees.departement") }, { label: tr("hr:employees.contrat") }, { label: tr("hr:employees.embauche") }, { label: tr("hr:employees.date_de_sortie") }, { label: tr("hr:employees.salaire_de_base") }, { label: tr("hr:employees.devise") }, { label: tr("hr:employees.banque") }, { label: tr("hr:employees.statut") }, { label: tr("hr:employees.actions"), kind: "actions" }]} className="w-full text-xs md:min-w-[56rem]">
            <TableHeader>
              <TableRow className="border-b border-border bg-muted/50">
                <Th><input aria-label={tr("hr:employees.selectionner_tous_les_salaries_filtres")} type="checkbox" checked={filtered.length > 0 && filtered.every((e) => selectedIds.includes(e.id))} onChange={(event) => setSelectedIds(event.target.checked ? Array.from(new Set([...selectedIds, ...filtered.map((e) => e.id)])) : selectedIds.filter((id) => !filtered.some((e) => e.id === id)))} /></Th><Th>{tr("hr:employees.matricule")}</Th><Th>{tr("hr:employees.nom_2")}</Th><Th>{tr("hr:employees.poste")}</Th><Th>{tr("hr:employees.departement")}</Th>
                <Th>{tr("hr:employees.contrat")}</Th><Th>{tr("hr:employees.embauche")}</Th><Th>{tr("hr:employees.date_de_sortie")}</Th>
                <Th className="text-right">{tr("hr:employees.salaire_base")}</Th>
                <Th>{tr("hr:employees.devise")}</Th>
                <Th>{tr("hr:employees.banque")}</Th><Th>{tr("hr:employees.statut")}</Th><Th></Th>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && <TableRow><TableCell colSpan={13} className="px-3 py-6 text-center text-muted-foreground">{tr("hr:employees.chargement")}</TableCell></TableRow>}
              {!isLoading && isError && <TableRow><TableCell colSpan={13} className="px-3 py-6 text-center text-destructive">{tr("hr:employees.donnees_indisponibles")}</TableCell></TableRow>}
              {!isLoading && !isError && filtered.length === 0 && (
                <TableRow><TableCell colSpan={13} className="px-3 py-6 text-center text-muted-foreground">{tr("hr:employees.aucun_employe")}</TableCell></TableRow>
              )}
              {table.pagedData.map((e) => (
                <TableRow key={e.id} className="border-b border-border/50 hover:bg-muted/20">
                  <TableCell className="px-3 py-2"><input type="checkbox" aria-label={tr("hr:employees.selectionner_first_name_last_name", { first_name: e.first_name, last_name: e.last_name })} checked={selectedIds.includes(e.id)} onChange={(event) => setSelectedIds(event.target.checked ? [...selectedIds, e.id] : selectedIds.filter((id) => id !== e.id))} /></TableCell>
                  <TableCell className="px-3 py-2 font-mono text-primary">{e.matricule}</TableCell>
                  <TableCell className="px-3 py-2 font-medium">{e.first_name} {e.last_name}</TableCell>
                  <TableCell className="px-3 py-2">{labelOf("job_title", e.job_title) ?? "—"}</TableCell>
                  <TableCell className="px-3 py-2">{labelOf("department", e.department) ?? "—"}</TableCell>
                  <TableCell className="px-3 py-2"><Badge variant="outline" className="text-[10px]">{labelOf("contract_type", e.contract_type)}</Badge></TableCell>
                  <TableCell className="px-3 py-2 font-mono text-[11px]">{e.hire_date ? dateFr(e.hire_date) : "—"}</TableCell>
                  <TableCell className="px-3 py-2 font-mono text-[11px]">{e.end_date ? dateFr(e.end_date) : "—"}</TableCell>
                  <TableCell className="px-3 py-2 text-right font-mono max-md:text-left">{maskAmount(perms, Number(e.base_salary))}</TableCell>
                  <TableCell className="px-3 py-2">{e.currency ?? "—"}</TableCell>
                  <TableCell className="px-3 py-2 font-mono text-[11px]">{maskAmount(perms, e.bank_account ?? "—")}</TableCell>
                  <TableCell className="px-3 py-2">
                    <Badge className={`text-[10px] ${e.status === "active" ? "bg-success/15 text-success border-success/20" : "bg-muted text-muted-foreground"}`} variant="outline">
                      {STATUS_LABELS[e.status ?? ""] ?? e.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="px-3 py-2 text-right">
                    <Button
                      variant="ghost" size="sm" className="h-7 text-xs"
                      aria-label={tr("hr:employee_details.voir_les_details_de", { first_name: e.first_name, last_name: e.last_name })}
                      onClick={() => setDetailsEmployee(e)}
                    ><Eye className="mr-1 h-3 w-3" />{tr("hr:employee_details.details")}</Button>
                    {canManagePayrollComponents && <Button
                      variant="ghost" size="sm" className="h-7 text-xs"
                      aria-label={tr("hr:employees.rubriques_de_paie_de_first_name", { first_name: e.first_name, last_name: e.last_name })}
                      onClick={() => setPayrollComponentsEmployee(e)}
                    ><Coins className="mr-1 h-3 w-3" />{tr("hr:employees.rubriques")}</Button>}
                    {(perms.canViewEmployeeHistory || perms.canCreateEmployeeMovement) && <Button
                      variant="ghost" size="sm" className="h-7 text-xs"
                      aria-label={tr("hr:employees.mouvements_rh_de_first_name_last", { first_name: e.first_name, last_name: e.last_name })}
                      onClick={() => setMovementEmployee(e)}
                    ><History className="mr-1 h-3 w-3" />{tr("hr:employees.mouvements")}</Button>}
                    <Button
                      variant="ghost" size="sm" className="h-7 text-xs"
                      disabled={!canEdit} aria-label={editTip} title={editTip}
                      onClick={() => startEdit(e)}
                    >
                      {canEdit ? tr("hr:employees.modifier") : <Lock className="w-3 h-3" />}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={table.pageSize} onPageChange={table.setPage} />
      </div>
      <EmployeeDetailsDialog employee={detailsEmployee} perms={perms} labelOf={labelOf}
        statusLabel={(status) => STATUS_LABELS[status ?? ""] ?? status} onOpenChange={(open) => { if (!open) setDetailsEmployee(null); }} />
      <EmployeeMovementDialog
        employee={movementEmployee}
        open={!!movementEmployee}
        onOpenChange={(next) => { if (!next) setMovementEmployee(null); }}
        canCreate={perms.canCreateEmployeeMovement}
        canApprove={perms.canApproveEmployeeMovement}
        canViewHistory={perms.canViewEmployeeHistory}
      />
      <EmployeePayrollComponentsDialog
        employee={payrollComponentsEmployee}
        open={!!payrollComponentsEmployee}
        onOpenChange={(next) => { if (!next) setPayrollComponentsEmployee(null); }}
        canManage={canManagePayrollComponents}
      />
      <HrEmployeeImportDialog open={importOpen} onOpenChange={setImportOpen} canCreate={canCreate} />
      <HrEmployeeUpdateDialog open={updateImportOpen} onOpenChange={setUpdateImportOpen} canUpdate={canCreate} />
      <HrEmployeeBulkMovementDialog open={bulkOpen} onOpenChange={(next) => { setBulkOpen(next); if (!next) setSelectedIds([]); }} employeeIds={selectedIds} />
    </PageShell>
  );
}

function Th({ children, className = "" }: { children?: React.ReactNode; className?: string }) {
  return <TableHead className={`h-auto text-left px-3 py-2 font-medium text-muted-foreground uppercase tracking-wider ${className}`}>{children}</TableHead>;
}

const STATUS_LABELS: Record<string, string> = { get active() { return tr("hr:employees.actif"); }, get inactive() { return tr("hr:employees.inactif"); }, get suspended() { return tr("hr:employees.suspendu"); }, get terminated() { return tr("hr:employees.sorti"); } };

/** Liste issue d'un référentiel RH ; valeur actuelle conservée même si elle a été désactivée depuis. */
function RefField({ label, kind, options, value, onChange, disabled = false }: {
  label: string; kind: string; options: HrMovementReference[]; value: string; onChange: (v: string) => void; disabled?: boolean;
}) {
  const id = `emp-${kind}`;
  const active = options.filter((o) => o.active || o.code === value);
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-[10px] uppercase text-muted-foreground">{label}</Label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
        className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs disabled:opacity-70">
        <option value="">{active.length ? tr("hr:employees.choisir") : tr("hr:employees.aucune_valeur_parametres_rh_referentiels")}</option>
        {active.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
      </select>
    </div>
  );
}

function Field({
  label, value, onChange, type = "text", disabled = false, visible = true,
}: { label: string; value: string; onChange: (v: string) => void; type?: string; disabled?: boolean; visible?: boolean }) {
  const id = useId();
  if (!visible) return null;
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-[10px] uppercase text-muted-foreground">{label}</Label>
      <Input id={id} type={type} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="h-8 text-xs" />
    </div>
  );
}
