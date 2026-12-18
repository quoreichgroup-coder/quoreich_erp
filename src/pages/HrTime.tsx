import { lazyValue, monthNames } from "@/i18n/lazy-value";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useId, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { TransactionTabsBar } from "@/components/TransactionTabsBar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import { useEmployees, useHrPayrollComponents } from "@/hooks/use-hr-data";
import {
  useAccrueHrLeave, useAdjustHrLeave, useCancelHrTimeRequest, useDecideHrTimeRequest, useHrLeaveBalances, useHrTimeRequests,
  useHrTimeTypes, useSaveHrTimeType, useSubmitHrTimeRequest, type HrTimeType,
  useHrPublicHolidays, useSaveHrPublicHoliday, useDeleteHrPublicHoliday, useHrSelfServiceLinks, useSetHrSelfService, type HrPublicHoliday,
} from "@/hooks/use-hr-time";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { hrErrorMessage } from "@/lib/hr-error-message";
import { dateFr } from "@/lib/document-pdf";

import { useTableFeatures } from "@/hooks/use-table-features";
import { FilterBar, PaginationBar } from "@/components/DataTableControls";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
const KIND: Record<HrTimeType["kind"], string> = { get absence() { return tr("hr:hr_time.absence"); }, get leave() { return tr("hr:hr_time.conge"); }, get overtime() { return tr("hr:hr_time.heures_supplementaires"); } };
const STATUS: Record<string, [string, "default" | "outline" | "secondary" | "destructive"]> = lazyValue(() => ({
  pending: [tr("hr:hr_time.en_attente"), "outline"], approved: [tr("hr:hr_time.approuvee"), "default"], rejected: [tr("hr:hr_time.rejetee"), "destructive"], cancelled: [tr("hr:hr_time.annulee"), "secondary"],
}));
const TABS = lazyValue(() => [["requests", tr("hr:hr_time.demandes")], ["balances", tr("hr:hr_time.soldes_de_conges")], ["types", tr("hr:hr_time.types_et_parametrage")],
  ["holidays", tr("hr:hr_time.jours_feries")], ["links", tr("hr:hr_time.comptes_libre_service")]] as const);
const APPROVAL: Record<string, string> = { get officer() { return tr("hr:hr_time.responsable_des_conges_droit_rh"); }, get manager() { return tr("hr:hr_time.approbateur_du_salarie"); }, get none() { return tr("hr:hr_time.sans_validation"); } };
const unitLabel = (u: string) => (u === "day" ? "jour(s)" : "heure(s)");

export default function HrTime() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const { data: access } = useMyAccess();
  const permissions = access?.permissions ?? [];
  const can = (p: string) => permissions.includes(p);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("requests");
  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: tr("hr:hr_time.rh_et_paie"), href: "/hr" }, { label: tr("hr:hr_time.transactions") }, { label: tr("hr:hr_time.temps_et_absences") }]} />
        <TransactionTabsBar module="/hr" />
        <GuidanceBanner title={tr("hr:hr_time.temps_et_absences")}
          description={tr("hr:hr_time.absences_conges_et_heures_supplementaire")} />
      <PageHeader title={tr("hr:hr_time.temps_et_absences")} />
        <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)}>
        <TabsList aria-label={tr("hr:hr_time.temps_et_absences")} className="mb-3">
          {TABS.map(([id, label]) => <TabsTrigger key={id} value={id} className="gap-1.5">{label}</TabsTrigger>)}
        </TabsList>
        <TabsContent value={tab}>
        {tab === "requests" && <RequestsTab canSubmit={can("hr.time_request")} canDecide={can("hr.time_approve")} />}
        {tab === "balances" && <BalancesTab canManage={can("hr.time_settings")} />}
        {tab === "types" && <TypesTab canManage={can("hr.time_settings")} />}
        {tab === "holidays" && <HolidaysTab canManage={can("hr.time_settings")} />}
        {tab === "links" && <LinksTab canManage={can("hr.manage_employees")} />}
        </TabsContent>
      </Tabs>
    </div>
    </PageShell>
  );
}

function RequestsTab({ canSubmit, canDecide }: { canSubmit: boolean; canDecide: boolean }) {
  const { data: employees = [] } = useEmployees();
  const { data: types = [] } = useHrTimeTypes();
  const requests = useHrTimeRequests();
  const reqTable = useHrList(requests.data ?? [], ["matricule", "employee_name", "type_label", "reason"]);
  const submit = useSubmitHrTimeRequest();
  const decide = useDecideHrTimeRequest();
  const cancel = useCancelHrTimeRequest();
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({ employee_id: "", type_id: "", start_date: today, end_date: today, quantity: "", reason: "" });
  const [motifs, setMotifs] = useState<Record<string, string>>({});
  const type = types.find((t) => t.id === form.type_id);
  const valid = form.employee_id && form.type_id && form.start_date && form.end_date && form.end_date >= form.start_date
    && form.start_date.slice(0, 7) === form.end_date.slice(0, 7) && form.reason.trim().length >= 3
    && (type?.unit !== "hour" || Number(form.quantity) > 0);
  return <section className="space-y-3">
    {canSubmit && <div className="grid gap-3 rounded-md border border-border bg-card p-3 sm:grid-cols-3 lg:grid-cols-6">
      <Select label={tr("hr:hr_time.salarie")} value={form.employee_id} onChange={(v) => setForm({ ...form, employee_id: v })}
        options={employees.filter((e) => e.status === "active").map((e) => [e.id, `${e.matricule} · ${e.first_name} ${e.last_name}`])} />
      <Select label={tr("hr:hr_time.type")} value={form.type_id} onChange={(v) => setForm({ ...form, type_id: v })}
        options={types.filter((t) => t.active).map((t) => [t.id!, `${t.label} (${KIND[t.kind]})`])} />
      <Field label={tr("hr:hr_time.du")} type="date" value={form.start_date} onChange={(v) => setForm({ ...form, start_date: v })} />
      <Field label={tr("hr:hr_time.au")} type="date" value={form.end_date} onChange={(v) => setForm({ ...form, end_date: v })} />
      <Field label={type?.unit === "hour" ? tr("hr:hr_time.nombre_d_heures") : tr("hr:hr_time.nombre_de_jours_vide_decompte_automatiqu")} type="number" value={form.quantity}
        onChange={(v) => setForm({ ...form, quantity: v })} />
      <Field label={tr("hr:hr_time.motif")} value={form.reason} onChange={(v) => setForm({ ...form, reason: v })} />
      <div className="sm:col-span-3 lg:col-span-6 flex items-center gap-3 flex-wrap">
        <Button size="sm" disabled={!valid || submit.isPending} onClick={() => submit.mutate({ ...form, quantity: form.quantity ? Number(form.quantity) : null },
          { onSuccess: () => setForm({ ...form, quantity: "", reason: "" }) })}>{tr("hr:hr_time.enregistrer_la_demande")}</Button>
        <span className="text-[11px] text-muted-foreground">{tr("hr:hr_time.une_demande_porte_sur_un_seul")}</span>
      </div>
    </div>}
    <ListSearch table={reqTable} />
    {requests.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:hr_time.chargement_impossible")}{hrErrorMessage(requests.error) ? ` : ${hrErrorMessage(requests.error)}` : "."}</p>}
    <div className="overflow-x-auto rounded-md border border-border bg-card">
      <Table aria-label={tr("hr:hr_time.demandes_de_temps_et_absences")} mobileColumns={[{ label: tr("hr:hr_time.salarie"), kind: "primary" }, { label: tr("hr:hr_time.type") }, { label: tr("hr:hr_time.periode") }, { label: tr("hr:hr_time.quantite") }, { label: tr("hr:hr_time.motif"), wide: true }, { label: tr("hr:hr_time.etat") }, { label: tr("hr:hr_time.paie") }, { label: tr("hr:hr_time.actions"), kind: "actions" }]} className="w-full text-left text-xs md:min-w-[40rem]">
        <TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">{tr("hr:hr_time.salarie")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.type")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.periode")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.quantite")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.motif")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.etat")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.paie")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.actions")}</TableHead></TableRow></TableHeader>
        <TableBody>{reqTable.pagedData.map((r) => <TableRow key={r.id} className="border-b border-border/60 align-top">
          <TableCell className="p-2">{r.matricule} · {r.employee_name}</TableCell><TableCell className="p-2">{r.type_label}</TableCell>
          <TableCell className="p-2">{dateFr(r.start_date)}{r.end_date !== r.start_date ? ` → ${dateFr(r.end_date)}` : ""}</TableCell>
          <TableCell className="p-2">{formatNumber(Number(r.quantity))} {unitLabel(r.unit)}</TableCell>
          <TableCell className="p-2 max-w-[220px]">{r.reason}{r.decision_reason ? <div className="text-muted-foreground">{tr("hr:hr_time.decision")}{" "}{r.decision_reason}</div> : null}</TableCell>
          <TableCell className="p-2"><Badge variant={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge></TableCell>
          <TableCell className="p-2">{r.payroll_period ? tr("hr:hr_time.cycle_payroll_period", { payroll_period: r.payroll_period }) : "—"}</TableCell>
          <TableCell className="p-2"><div className="flex flex-wrap items-center gap-1">
            {(r.status === "pending" || (r.status === "approved" && !r.payroll_run_id)) && (canDecide || canSubmit) &&
              <Input aria-label={tr("hr:hr_time.motif_id", { id: r.id })} placeholder={tr("hr:hr_time.motif_rejet_annulation")} className="h-7 w-40 text-xs max-w-full"
                value={motifs[r.id] ?? ""} onChange={(e) => setMotifs((m) => ({ ...m, [r.id]: e.target.value }))} />}
            {canDecide && r.status === "pending" && <>
              <Button size="sm" className="h-7 text-xs" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: true, reason: motifs[r.id] || null })}>{tr("hr:hr_time.approuver")}</Button>
              <Button size="sm" variant="destructive" className="h-7 text-xs" disabled={decide.isPending || (motifs[r.id] ?? "").trim().length < 3}
                onClick={() => decide.mutate({ id: r.id, approve: false, reason: motifs[r.id] })}>{tr("hr:hr_time.rejeter")}</Button></>}
            {(canSubmit || canDecide) && (r.status === "pending" || (r.status === "approved" && !r.payroll_run_id)) &&
              <Button size="sm" variant="outline" className="h-7 text-xs" disabled={cancel.isPending || (motifs[r.id] ?? "").trim().length < 3}
                onClick={() => cancel.mutate({ id: r.id, reason: motifs[r.id] })}>{tr("hr:hr_time.annuler")}</Button>}
          </div></TableCell>
        </TableRow>)}
          {!requests.isLoading && !reqTable.totalItems && <TableRow><TableCell colSpan={8} className="p-4 text-center text-muted-foreground">{tr("hr:hr_time.aucune_demande")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      <ListPager table={reqTable} />
    </div>
  </section>;
}

function BalancesTab({ canManage }: { canManage: boolean }) {
  const balances = useHrLeaveBalances();
  const { data: employees = [] } = useEmployees();
  const { data: types = [] } = useHrTimeTypes();
  const accrue = useAccrueHrLeave();
  const adjust = useAdjustHrLeave();
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const today = new Date().toISOString().slice(0, 10);
  const [adj, setAdj] = useState({ employee_id: "", type_id: "", quantity: "", entry_date: today, note: "" });
  const balTable = useHrList(balances.data ?? [], ["matricule", "employee_name", "type_label"]);
  return <section className="space-y-3">
    {/* Deux blocs : l'acquisition du mois (champ + bouton côte à côte, qui passent à la ligne si l'écran est
        étroit), puis l'ajustement sur une grille à 4 colonnes. Dans une grille à 6 colonnes, le libellé du
        bouton débordait sur la liste des salariés. */}
    {canManage && <div className="grid gap-3 rounded-md border border-border bg-card p-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="flex flex-wrap items-end gap-2 sm:col-span-2 lg:col-span-4">
        <div className="w-full sm:w-48"><Field label={tr("hr:hr_time.mois_d_acquisition_aaaa_mm")} value={period} onChange={setPeriod} /></div>
        <Button size="sm" variant="outline" className="h-auto min-h-8 whitespace-normal" disabled={!/^\d{4}-(0[1-9]|1[0-2])$/.test(period) || accrue.isPending}
          onClick={() => accrue.mutate(period)}>{tr("hr:hr_time.acquerir_les_conges_du_mois")}</Button>
      </div>
      <Select label={tr("hr:hr_time.salarie_ajustement")} value={adj.employee_id} onChange={(v) => setAdj({ ...adj, employee_id: v })}
        options={employees.map((e) => [e.id, `${e.matricule} · ${e.first_name} ${e.last_name}`])} />
      <Select label={tr("hr:hr_time.type_a_solde")} value={adj.type_id} onChange={(v) => setAdj({ ...adj, type_id: v })}
        options={types.filter((t) => t.tracks_balance).map((t) => [t.id!, t.label])} />
      <Field label={tr("hr:hr_time.quantite_ou")} type="number" value={adj.quantity} onChange={(v) => setAdj({ ...adj, quantity: v })} />
      <Field label={tr("hr:hr_time.motif_de_l_ajustement")} value={adj.note} onChange={(v) => setAdj({ ...adj, note: v })} />
      <div className="sm:col-span-2 lg:col-span-4"><Button size="sm" variant="outline" disabled={!adj.employee_id || !adj.type_id || !Number(adj.quantity) || adj.note.trim().length < 3 || adjust.isPending}
        onClick={() => adjust.mutate({ ...adj, quantity: Number(adj.quantity) }, { onSuccess: () => setAdj({ ...adj, quantity: "", note: "" }) })}>{tr("hr:hr_time.ajuster_le_solde")}</Button></div>
    </div>}
    <ListSearch table={balTable} />
    <div className="overflow-x-auto rounded-md border border-border bg-card">
      <Table aria-label={tr("hr:hr_time.soldes_de_conges")} mobileColumns={[{ label: tr("hr:hr_time.salarie"), kind: "primary" }, { label: tr("hr:hr_time.type") }, { label: tr("hr:hr_time.acquis") }, { label: tr("hr:hr_time.pris") }, { label: tr("hr:hr_time.solde") }]} className="w-full text-left text-xs md:min-w-[28rem]">
        <TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">{tr("hr:hr_time.salarie")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.type")}</TableHead><TableHead className="h-auto p-2 text-right">{tr("hr:hr_time.acquis")}</TableHead><TableHead className="h-auto p-2 text-right">{tr("hr:hr_time.pris")}</TableHead><TableHead className="h-auto p-2 text-right">{tr("hr:hr_time.solde")}</TableHead></TableRow></TableHeader>
        <TableBody>{balTable.pagedData.map((b) => <TableRow key={`${b.employee_id}-${b.type_id}`} className="border-b border-border/60">
          <TableCell className="p-2">{b.matricule} · {b.employee_name}</TableCell><TableCell className="p-2">{b.type_label}</TableCell>
          <TableCell className="p-2 text-right">{formatNumber(Number(b.acquired))}</TableCell><TableCell className="p-2 text-right">{formatNumber(Number(b.taken))}</TableCell>
          <TableCell className={`p-2 text-right font-semibold ${Number(b.balance) < 0 ? "text-destructive" : ""}`}>{formatNumber(Number(b.balance))} {unitLabel(b.unit)}</TableCell>
        </TableRow>)}
          {!balances.isLoading && !balTable.totalItems && <TableRow><TableCell colSpan={5} className="p-4 text-center text-muted-foreground">{tr("hr:hr_time.aucun_type_a_solde_ou_aucun")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      <ListPager table={balTable} />
    </div>
  </section>;
}

function TypesTab({ canManage }: { canManage: boolean }) {
  const { data: types = [] } = useHrTimeTypes();
  const typeTable = useHrList(types, ["code", "label"]);
  const { data: components = [] } = useHrPayrollComponents(false);
  const save = useSaveHrTimeType();
  const empty: HrTimeType = { code: "", label: "", kind: "absence", unit: "day", count_method: "working", component_id: null,
    tracks_balance: false, accrual_per_month: null, allow_negative_balance: false, requires_second_person: true, active: true, sort_order: 0,
    include_public_holidays: false, accrual_from: null, accrual_prorata: false, self_service: false, approval_mode: "officer" };
  const [form, setForm] = useState<HrTimeType>(empty);
  const quantityComponents = components.filter((c) => c.calculation_method === "quantity_rate" || c.calculation_method === "formula");
  return <section className="space-y-3">
    {canManage && <div className="grid gap-3 rounded-md border border-border bg-card p-3 sm:grid-cols-3 lg:grid-cols-6">
      <Field label={tr("hr:hr_time.code_du_type")} value={form.code} onChange={(v) => setForm({ ...form, code: v.toLowerCase().replace(/[^a-z0-9._-]/g, "") })} />
      <Field label={tr("hr:hr_time.libelle_du_type")} value={form.label} onChange={(v) => setForm({ ...form, label: v })} />
      <Select label={tr("hr:hr_time.nature")} value={form.kind} onChange={(v) => setForm({ ...form, kind: v as HrTimeType["kind"] })} options={Object.entries(KIND)} />
      <Select label={tr("hr:hr_time.unite")} value={form.unit} onChange={(v) => setForm({ ...form, unit: v as HrTimeType["unit"] })} options={[["day", tr("hr:hr_time.jour")], ["hour", tr("hr:hr_time.heure")]]} />
      {form.unit === "day" && <Select label={tr("hr:hr_time.decompte_des_jours")} value={form.count_method} onChange={(v) => setForm({ ...form, count_method: v as HrTimeType["count_method"] })}
        options={[["working", tr("hr:hr_time.jours_ouvres_lundi_vendredi")], ["calendar", tr("hr:hr_time.jours_calendaires")]]} />}
      <Select label={tr("hr:hr_time.rubrique_de_paie_quantite_taux_ou")} value={form.component_id ?? ""} onChange={(v) => setForm({ ...form, component_id: v || null })}
        options={[["", tr("hr:hr_time.aucune_sans_effet_sur_la_paie")], ...quantityComponents.map((c) => [c.id, `${c.code} · ${c.label}`] as [string, string])]} />
      <Check label={tr("hr:hr_time.suivre_un_solde")} checked={form.tracks_balance} onChange={(v) => setForm({ ...form, tracks_balance: v, accrual_per_month: v ? form.accrual_per_month : null })} />
      {form.tracks_balance && <Field label={tr("hr:hr_time.acquisition_par_mois_facultatif")} type="number" value={form.accrual_per_month == null ? "" : String(form.accrual_per_month)}
        onChange={(v) => setForm({ ...form, accrual_per_month: v ? Number(v) : null })} />}
      {form.tracks_balance && <Check label={tr("hr:hr_time.solde_negatif_autorise")} checked={form.allow_negative_balance} onChange={(v) => setForm({ ...form, allow_negative_balance: v })} />}
      {form.tracks_balance && form.accrual_per_month != null && <Field label={tr("hr:hr_time.acquisition_automatique_a_partir_du_vide")} type="date"
        value={form.accrual_from ?? ""} onChange={(v) => setForm({ ...form, accrual_from: v || null })} />}
      {form.tracks_balance && form.accrual_per_month != null && <Check label={tr("hr:hr_time.au_prorata_des_jours_de_presence")} checked={!!form.accrual_prorata}
        onChange={(v) => setForm({ ...form, accrual_prorata: v })} />}
      {form.unit === "day" && <Check label={tr("hr:hr_time.compter_les_jours_feries_dans_la")} checked={!!form.include_public_holidays}
        onChange={(v) => setForm({ ...form, include_public_holidays: v })} />}
      <Check label={tr("hr:hr_time.ouvert_au_libre_service_le_salarie")} checked={!!form.self_service} onChange={(v) => setForm({ ...form, self_service: v })} />
      <Select label={tr("hr:hr_time.approbation")} value={form.approval_mode ?? "officer"} onChange={(v) => setForm({ ...form, approval_mode: (v || "officer") as HrTimeType["approval_mode"] })}
        options={Object.entries(APPROVAL)} />
      <Check label={tr("hr:hr_time.approbation_par_une_autre_personne")} checked={form.requires_second_person} onChange={(v) => setForm({ ...form, requires_second_person: v })} />
      <Check label={tr("hr:hr_time.actif")} checked={form.active} onChange={(v) => setForm({ ...form, active: v })} />
      <div className="sm:col-span-3 lg:col-span-6 flex gap-2 flex-wrap">
        <Button size="sm" disabled={!form.code || !form.label.trim() || save.isPending} onClick={() => save.mutate(form, { onSuccess: () => setForm(empty) })}>{form.id ? tr("hr:hr_time.enregistrer_le_type") : tr("hr:hr_time.ajouter_le_type")}</Button>
        {form.id && <Button size="sm" variant="outline" onClick={() => setForm(empty)}>{tr("hr:hr_time.annuler")}</Button>}
      </div>
    </div>}
    <ListSearch table={typeTable} />
    <div className="overflow-x-auto rounded-md border border-border bg-card">
      <Table aria-label={tr("hr:hr_time.types_de_temps_et_absences")} mobileColumns={[{ label: tr("hr:hr_time.type"), kind: "primary" }, { label: tr("hr:hr_time.nature") }, { label: tr("hr:hr_time.unite_decompte") }, { label: tr("hr:hr_time.rubrique_de_paie") }, { label: tr("hr:hr_time.solde") }, { label: tr("hr:hr_time.etat") }, { label: tr("hr:hr_time.action"), kind: "actions" }]} className="w-full text-left text-xs md:min-w-[40rem]">
        <TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">{tr("hr:hr_time.type")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.nature")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.unite_decompte")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.rubrique_de_paie")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.solde")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.etat")}</TableHead>{canManage && <TableHead className="h-auto p-2">{tr("hr:hr_time.action")}</TableHead>}</TableRow></TableHeader>
        <TableBody>{typeTable.pagedData.map((t) => <TableRow key={t.id} className="border-b border-border/60">
          <TableCell className="p-2"><strong>{t.code}</strong><div>{t.label}</div></TableCell><TableCell className="p-2">{KIND[t.kind]}</TableCell>
          <TableCell className="p-2">{t.unit === "day" ? tr("hr:hr_time.jour_v", { v: t.count_method === "working" ? "ouvrés" : "calendaires" }) : tr("hr:hr_time.heure")}</TableCell>
          <TableCell className="p-2">{t.component_code ? `${t.component_code} · ${t.component_label}` : "—"}</TableCell>
          <TableCell className="p-2">{t.tracks_balance ? tr("hr:hr_time.ouivv2v3", { v: t.accrual_per_month ? ` · ${t.accrual_per_month} / mois` : "", v2: t.accrual_from ? ` · auto depuis ${dateFr(t.accrual_from)}${t.accrual_prorata ? " (prorata)" : ""}` : "", v3: t.allow_negative_balance ? " · négatif admis" : "" }) : tr("hr:hr_time.non")}
            <div className="text-[10px] text-muted-foreground">{APPROVAL[t.approval_mode ?? "officer"]}{t.self_service ? tr("hr:hr_time.libre_service") : ""}{t.include_public_holidays ? tr("hr:hr_time.feries_comptes") : ""}</div></TableCell>
          <TableCell className="p-2"><Badge variant={t.active ? "default" : "outline"}>{t.active ? tr("hr:hr_time.actif") : tr("hr:hr_time.inactif")}</Badge></TableCell>
          {canManage && <TableCell className="p-2"><Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setForm({ ...t })}>{tr("hr:hr_time.modifier")}</Button></TableCell>}
        </TableRow>)}
          {!typeTable.totalItems && <TableRow><TableCell colSpan={canManage ? 7 : 6} className="p-4 text-center text-muted-foreground">{tr("hr:hr_time.aucun_type_defini_creez_par_exemple")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      <ListPager table={typeTable} />
    </div>
  </section>;
}

const MONTHS = lazyValue(() => monthNames());

function HolidaysTab({ canManage }: { canManage: boolean }) {
  const designFieldId = useId();
  const [year, setYear] = useState(new Date().getFullYear());
  const calendar = useHrPublicHolidays(year);
  const save = useSaveHrPublicHoliday();
  const remove = useDeleteHrPublicHoliday();
  const empty: HrPublicHoliday = { label: "", holiday_date: null, recurring_month: null, recurring_day: null, move_if_sunday: false, reference: null, active: true };
  const [form, setForm] = useState<HrPublicHoliday>(empty);
  const [recurring, setRecurring] = useState(false);
  const valid = form.label.trim() && (recurring ? !!form.recurring_month && !!form.recurring_day : !!form.holiday_date);
  return <section className="space-y-3">
    <p className="text-[11px] text-muted-foreground">{tr("hr:hr_time.les_jours_feries_sont_exclus_de")}</p>
    {canManage && <div className="grid gap-3 rounded-md border border-border bg-card p-3 sm:grid-cols-3 lg:grid-cols-6">
      <Field label={tr("hr:hr_time.libelle_du_ferie")} value={form.label} onChange={(v) => setForm({ ...form, label: v })} />
      <Check label={tr("hr:hr_time.revient_chaque_annee_jour_mois")} checked={recurring} onChange={(v) => { setRecurring(v); setForm({ ...form, holiday_date: null, recurring_month: null, recurring_day: null }); }} />
      {recurring ? <>
        <Field label={tr("hr:hr_time.jour")} type="number" value={form.recurring_day == null ? "" : String(form.recurring_day)} onChange={(v) => setForm({ ...form, recurring_day: v ? Number(v) : null })} />
        <Select label={tr("hr:hr_time.mois")} value={form.recurring_month == null ? "" : String(form.recurring_month)} onChange={(v) => setForm({ ...form, recurring_month: v ? Number(v) : null })}
          options={MONTHS.map((m, i) => [String(i + 1), m] as [string, string])} />
      </> : <Field label={tr("hr:hr_time.date_du_ferie")} type="date" value={form.holiday_date ?? ""} onChange={(v) => setForm({ ...form, holiday_date: v || null })} />}
      <Check label={tr("hr:hr_time.reporte_au_lundi_s_il_tombe")} checked={form.move_if_sunday} onChange={(v) => setForm({ ...form, move_if_sunday: v })} />
      <Field label={tr("hr:hr_time.source_loi_communique")} value={form.reference ?? ""} onChange={(v) => setForm({ ...form, reference: v || null })} />
      <div className="sm:col-span-3 lg:col-span-6"><Button size="sm" disabled={!valid || save.isPending} onClick={() => save.mutate(form, { onSuccess: () => setForm(empty) })}>{tr("hr:hr_time.ajouter_le_jour_ferie")}</Button></div>
    </div>}
    <div className="flex items-center gap-2"><Label htmlFor={`${designFieldId}-0`} className="text-xs">{tr("hr:hr_time.annee")}</Label>
      <Input id={`${designFieldId}-0`} aria-label={tr("hr:hr_time.annee_du_calendrier")} type="number" value={String(year)} onChange={(e) => setYear(Number(e.target.value) || new Date().getFullYear())} className="h-8 w-24 text-xs max-w-full" /></div>
    <div className="grid gap-3 lg:grid-cols-2">
      <div className="rounded-md border border-border bg-card p-3"><h4 className="mb-2 text-xs font-medium">{tr("hr:hr_time.calendrier")}{" "}{year}</h4>
        <ul className="space-y-1 text-xs">{(calendar.data?.dates ?? []).map((d) => <li key={d.date + d.label}><span className="font-mono">{d.date}</span> · {d.label}</li>)}
          {!(calendar.data?.dates ?? []).length && <li className="text-muted-foreground">{tr("hr:hr_time.aucun_jour_ferie_cette_annee")}</li>}</ul></div>
      <div className="rounded-md border border-border bg-card p-3"><h4 className="mb-2 text-xs font-medium">{tr("hr:hr_time.definitions")}</h4>
        <ul className="space-y-1 text-xs">{(calendar.data?.definitions ?? []).map((h) => <li key={h.id} className="flex items-center justify-between gap-2 flex-wrap">
          <span>{h.label} — {h.holiday_date ?? tr("hr:hr_time.recurring_day_v_chaque_annee", { recurring_day: h.recurring_day, v: MONTHS[(h.recurring_month ?? 1) - 1] })}{h.move_if_sunday ? tr("hr:hr_time.report_du_dimanche") : ""}{h.reference ? ` · ${h.reference}` : ""}</span>
          {canManage && <Button size="sm" variant="ghost" className="h-6 text-xs" onClick={() => remove.mutate(h.id!)}>{tr("hr:hr_time.supprimer")}</Button>}</li>)}</ul></div>
    </div>
  </section>;
}

function LinksTab({ canManage }: { canManage: boolean }) {
  const links = useHrSelfServiceLinks(canManage);
  const { data: profiles = [] } = useTenantProfiles();
  const set = useSetHrSelfService();
  const [draft, setDraft] = useState<Record<string, { user: string; approver: string }>>({});
  const linkTable = useHrList(links.data ?? [], ["matricule", "employee_name"]);
  if (!canManage) return <p className="text-xs text-muted-foreground">{tr("hr:hr_time.le_rattachement_des_comptes_demande_le")}</p>;
  const users = profiles.map((p) => [p.id, p.full_name || p.id.slice(0, 8)] as [string, string]);
  return <section className="space-y-2">
    <p className="text-[11px] text-muted-foreground">{tr("hr:hr_time.rattachez_le_compte_utilisateur_d_un")}</p>
    <ListSearch table={linkTable} />
    <div className="overflow-x-auto rounded-md border border-border bg-card"><Table aria-label={tr("hr:hr_time.liaisons_des_comptes_salaries")} mobileColumns={[{ label: tr("hr:hr_time.salarie"), kind: "primary" }, { label: tr("hr:hr_time.compte") }, { label: tr("hr:hr_time.approbateur") }, { label: tr("hr:hr_time.action"), kind: "actions" }]} className="w-full text-left text-xs md:min-w-[28rem]">
      <TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">{tr("hr:hr_time.salarie")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.compte")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.approbateur")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_time.action")}</TableHead></TableRow></TableHeader>
      <TableBody>{linkTable.pagedData.map((l) => {
        const d = draft[l.employee_id] ?? { user: l.user_id ?? "", approver: l.approver_user_id ?? "" };
        return <TableRow key={l.employee_id} className="border-b border-border/60">
          <TableCell className="p-2">{l.matricule} · {l.employee_name}</TableCell>
          <TableCell className="p-2"><Select label={tr("hr:hr_time.compte_de_matricule", { matricule: l.matricule })} value={d.user} onChange={(v) => setDraft((x) => ({ ...x, [l.employee_id]: { ...d, user: v } }))} options={users} /></TableCell>
          <TableCell className="p-2"><Select label={tr("hr:hr_time.approbateur_de_matricule", { matricule: l.matricule })} value={d.approver} onChange={(v) => setDraft((x) => ({ ...x, [l.employee_id]: { ...d, approver: v } }))} options={users} /></TableCell>
          <TableCell className="p-2"><Button size="sm" variant="outline" className="h-7 text-xs" disabled={set.isPending}
            onClick={() => set.mutate({ employee_id: l.employee_id, user_id: d.user || null, approver_user_id: d.approver || null })}>{tr("hr:hr_time.enregistrer")}</Button></TableCell>
        </TableRow>;
      })}</TableBody>
    </Table><ListPager table={linkTable} /></div>
  </section>;
}

type HrList<T extends Record<string, any>> = ReturnType<typeof useHrList<T>>;

/**
 * HRP-UI-02 : recherche avant pagination (15 lignes). Chaque mot doit figurer dans une des colonnes, si bien que
 * « EMP-00012 congé » trouve la ligne de ce salarié pour ce type, même si la liste compte un solde par salarié et type.
 */
function useHrList<T extends Record<string, any>>(data: T[], keys: (keyof T)[]) {
  const [search, setSearchState] = useState("");
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = words.length ? data.filter((row) => words.every((w) => keys.some((k) => String(row[k] ?? "").toLowerCase().includes(w)))) : data;
  const table = useTableFeatures<T>({ data: rows, pageSize: 15 });
  const setSearch = (value: string) => { setSearchState(value); table.setPage(0); };
  return { ...table, search, setSearch, clear: () => setSearch("") };
}

function ListSearch<T extends Record<string, any>>({ table }: { table: HrList<T> }) {
  return <div className="overflow-hidden rounded-md border border-border bg-card">
    <FilterBar search={table.search} onSearch={table.setSearch} filters={{}} onFilter={() => undefined} onClear={table.clear}
      filterConfigs={[]} activeCount={table.search ? 1 : 0} searchPlaceholder={tr("hr:hr_time.rechercher_matricule_nom_type")} />
  </div>;
}

function ListPager<T extends Record<string, any>>({ table }: { table: HrList<T> }) {
  return <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={table.pageSize} onPageChange={table.setPage} />;
}

function Field({ label, value, onChange, type = "text" }: { label: string; value: string; onChange: (v: string) => void; type?: string }) {
  const designFieldId1 = useId();
  return <div className="space-y-1"><Label htmlFor={`${designFieldId1}-1`} className="text-xs">{label}</Label><Input id={`${designFieldId1}-1`} aria-label={label} type={type} step={type === "number" ? "any" : undefined}
    value={value} onChange={(e) => onChange(e.target.value)} className="h-8 text-xs" /></div>;
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  const designFieldId2 = useId();
  return <div className="space-y-1"><Label htmlFor={`${designFieldId2}-2`} className="text-xs">{label}</Label><select id={`${designFieldId2}-2`} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}
    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"><option value="">{tr("hr:hr_time.choisir")}</option>
    {options.filter(([k]) => k !== "").map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></div>;
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="flex items-center gap-2 pt-5 text-xs min-h-11"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
}
