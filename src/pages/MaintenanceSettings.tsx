import { OrderDepthSettingsCard } from "@/components/maintenance/orders/OrderTree";
import { PermitSettings } from "@/components/maintenance/PermitSettings";
import { ReliabilitySettingsCards } from "@/components/maintenance/reliability/ReliabilitySettings";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { FieldSelect, MaintenancePage } from "@/components/maintenance/MaintenanceCommon";
import { MaintenanceAdvancedSettings } from "@/components/maintenance/MaintenanceAdvancedSettings";
import { NotificationTypesSettings } from "@/components/maintenance/notifications/NotificationTypes";
import { ReleaseChecksSettings } from "@/components/maintenance/orders/ReleaseFlow";
import { MaintenanceTimeSettings } from "@/components/maintenance/MaintenanceTimeSettings";
import { MaintenanceAuditSettings } from "@/components/maintenance/MaintenanceAuditSettings";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { CrewAvailabilityRules } from "@/components/maintenance/MaintenanceCrews";
import { WarrantySettingsCard } from "@/components/maintenance/MaintenanceWarranties";
import { ModulePostingSettings } from "@/components/AccountSets";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { ClaimSettingsCard } from "@/components/maintenance/MaintenanceClaims";
import { maintenanceErrorMessage, useMaintenanceMutation } from "@/hooks/use-maintenance";
import { REFERENCE_KIND_LABEL, type MaintenanceSetup, type ReferenceKind, type MaintenanceReference } from "@/lib/maintenance";

import { clearDialogError, notifyDone, notifyRefused } from "@/lib/maintenance-feedback";
import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
export default function MaintenanceSettings() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  return <MaintenancePage title={tr("maintenance:settings.parametres_de_maintenance")}
    description={tr("maintenance:settings.separation_des_taches_controles_avant_cloture")}>
    {({ tenantId, setup }) => <Settings tenantId={tenantId} setup={setup} />}
  </MaintenancePage>;
}

type Run = (action: "save_settings" | "save_reference", data: Record<string, unknown>, done: string) => Promise<boolean>;
type CardProps = { setup: MaintenanceSetup; canEdit: boolean; busy: boolean; run: Run };

function ReleaseCard({ setup, canEdit, busy, run }: CardProps) {
  const zone = useUnsavedZone();
  const [secondPerson, setSecondPerson] = useState(setup.settings.release_second_person);
  return <Card>
      <CardHeader><CardTitle>{tr("maintenance:settings.liberation_des_ordres")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-2">
          <Switch id="eam-settings-sod" checked={secondPerson} disabled={!canEdit} onCheckedChange={setSecondPerson} />
          <Label htmlFor="eam-settings-sod">{tr("maintenance:settings.l_auteur_d_un_ordre_ne_peut_pas_le_liberer")}</Label>
        </div>
        {!canEdit && <p className="text-sm text-muted-foreground">{tr("maintenance:settings.le_droit_parametrer_la_maintenance_est_requis")}</p>}
        <Button size="sm" disabled={!canEdit || busy || secondPerson === setup.settings.release_second_person}
          onClick={async () => {
            if (await run("save_settings", { release_second_person: secondPerson, expected_version: setup.settings.version },
              tr("maintenance:messages.parametres_enregistres"))) zone.saved();
          }}>{tr("maintenance:settings.enregistrer")}</Button>
        <p className="text-xs text-muted-foreground">{tr("maintenance:settings.activation_du_module")} <Link className="underline" to="/admin/modules">{tr("maintenance:settings.administration_modules")}</Link>.</p>
      </CardContent>
    </Card>;
}

function ReferenceForm({ canEdit, busy, run }: Omit<CardProps, "setup">) {
  const zone = useUnsavedZone();
  const [kind, setKind] = useState<ReferenceKind>("symptom");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  return <div className="grid gap-2 sm:grid-cols-[10rem_7rem_1fr_auto] sm:items-end lg:max-2xl:grid-cols-2">
          <FieldSelect id="eam-ref-kind" label={tr("maintenance:settings.type")} value={kind} onChange={(v) => setKind(v as ReferenceKind)} disabled={!canEdit}
            options={Object.entries(REFERENCE_KIND_LABEL).map(([value, text]) => ({ value, label: text }))} />
          <div className="space-y-1"><Label htmlFor="eam-ref-code">{tr("maintenance:settings.code")}</Label>
            <Input id="eam-ref-code" value={code} maxLength={30} disabled={!canEdit} onChange={(e) => setCode(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="eam-ref-label">{tr("maintenance:settings.libelle")}</Label>
            <Input id="eam-ref-label" value={label} maxLength={200} disabled={!canEdit} onChange={(e) => setLabel(e.target.value)} /></div>
          <Button disabled={!canEdit || busy || !code.trim() || !label.trim()} onClick={async () => {
            if (await run("save_reference", { kind, code, label }, tr("maintenance:messages.reference_ajoutee"))) { setCode(""); setLabel(""); zone.saved(); }
          }}>{tr("maintenance:settings.ajouter")}</Button>
        </div>;
}

function Settings({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const mutation = useMaintenanceMutation(tenantId);
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const version = setup.settings.version;
  const run: Run = async (action: "save_settings" | "save_reference", data: Record<string, unknown>, done: string) => {
    clearDialogError();
    try {
      notifyDone(done, await mutation.mutateAsync({ action, data }));
      return true;
    } catch (error) {
      notifyRefused(maintenanceErrorMessage(error));
      return false;
    }
  };
  const gridReferences = useGrid<MaintenanceReference>("references", [
    { key: "kind", label: tr("maintenance:settings.type"), kind: "primary", filter: "values", text: (r) => REFERENCE_KIND_LABEL[r.kind], cell: (r) => <>{REFERENCE_KIND_LABEL[r.kind]}</> },
    { key: "code", label: tr("maintenance:settings.code"), text: (r) => r.code, cellClassName: "font-mono text-xs", cell: (r) => <>{r.code}</> },
    { key: "label", label: tr("maintenance:settings.libelle"), text: (r) => r.label, cell: (r) => <>{r.label}</> },
    { key: "state", label: tr("maintenance:settings.etat"), filter: "values", text: (r) => r.active ? tr("maintenance:settings.active") : tr("maintenance:settings.inactive"), headClassName: "md:text-right", cellClassName: "md:text-right", cell: (r) => <><Button size="sm" variant="ghost" disabled={!canEdit || mutation.isPending}
        onClick={() => run("save_reference", { id: r.id, expected_version: r.version, label: r.label, active: !r.active },
        r.active ? tr("maintenance:messages.reference_desactivee") : tr("maintenance:messages.reference_reactivee"))}>
        <Badge variant="outline">{r.active ? tr("maintenance:settings.active") : tr("maintenance:settings.inactive")}</Badge></Button></> },
  ], setup.references);
  const pagedSetupReferences = usePaged(gridReferences.rows);
  const [params, setParams] = useSearchParams();
  // Huit onglets, dans l'ordre où une société règle la maintenance : d'abord ses données de base, puis le cycle de l'ordre.
  const sections: { id: string; title: string; help: string; cards: ReactNode }[] = [
    { id: "base", title: tr("maintenance:settings_nav.base"), help: tr("maintenance:settings_nav.base_help"), cards: <>
    <Card>
      <CardHeader><CardTitle>{tr("maintenance:settings.referentiels")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <UnsavedZone className="" version="references"><ReferenceForm canEdit={canEdit} busy={mutation.isPending} run={run} /></UnsavedZone>
        <GridStatus grid={gridReferences} />
        {pagedSetupReferences.search}
        <Table aria-label={tr("maintenance:settings.referentiels")} mobileColumns={gridReferences.mobileColumns}>
          <TableHeader><TableRow>{gridReferences.heads()}</TableRow></TableHeader>
          <TableBody>
            {pagedSetupReferences.rows.map((r) => <TableRow key={r.id}>{gridReferences.cells(r)}</TableRow>)}
            <GridNoMatch grid={gridReferences} />
            {setup.references.length === 0 && <TableRow><TableCell colSpan={gridReferences.span} className="text-center text-muted-foreground">
              {tr("maintenance:settings.aucune_reference_rien_n_est_prerempli_ajoutez")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {pagedSetupReferences.bar}
      </CardContent>
    </Card>
    <NotificationTypesSettings tenantId={tenantId} setup={setup} />
    </> },
    { id: "orders", title: tr("maintenance:settings_nav.orders"), help: tr("maintenance:settings_nav.orders_help"), cards: <>
    {/* Une zone par carte : enregistrer l'une ne remonte pas les autres tant qu'elles portent une saisie. */}
    <UnsavedZone version={version}><ReleaseCard setup={setup} canEdit={canEdit} busy={mutation.isPending} run={run} /></UnsavedZone>
    <UnsavedZone version={version}><OrderDepthSettingsCard tenantId={tenantId} setup={setup} /></UnsavedZone>
    <div className="lg:col-span-2"><ReleaseChecksSettings tenantId={tenantId} setup={setup} /></div>
    </> },
    { id: "execution", title: tr("maintenance:settings_nav.execution"), help: tr("maintenance:settings_nav.execution_help"), cards: <>
    <UnsavedZone version={version}><MaintenanceAdvancedSettings tenantId={tenantId} setup={setup} /></UnsavedZone>
    <UnsavedZone version={version}><MaintenanceAuditSettings tenantId={tenantId} setup={setup} /></UnsavedZone>
    </> },
    { id: "posting", title: tr("maintenance:settings_nav.posting"), help: tr("maintenance:settings_nav.posting_help"), cards:
      <div className="flex min-w-0 flex-col gap-4 lg:col-span-2" data-testid="eam-settings-posting-section">
        <ModulePostingSettings modules={["MNT"]} /><GlTransferPanel module="MAINTENANCE" /></div> },
    { id: "planning", title: tr("maintenance:settings_nav.planning"), help: tr("maintenance:settings_nav.planning_help"), cards: <>
    <UnsavedZone version={version}><MaintenanceTimeSettings tenantId={tenantId} setup={setup} /></UnsavedZone>
    <UnsavedZone version={version}><CrewAvailabilityRules tenantId={tenantId} setup={setup} /></UnsavedZone>
    </> },
    { id: "permits", title: tr("maintenance:permits.title"), help: tr("maintenance:permits.nav_help"), cards: <PermitSettings tenantId={tenantId} setup={setup} /> },
    { id: "reliability", title: tr("maintenance:settings_nav.reliability"), help: tr("maintenance:settings_nav.reliability_help"),
      cards: <ReliabilitySettingsCards tenantId={tenantId} canEdit={canEdit} /> },
    { id: "warranties", title: tr("maintenance:settings_nav.warranties"), help: tr("maintenance:settings_nav.warranties_help"), cards: <>
    <UnsavedZone version={version}><WarrantySettingsCard tenantId={tenantId} setup={setup} /></UnsavedZone>
    <UnsavedZone version={version}><ClaimSettingsCard tenantId={tenantId} setup={setup} /></UnsavedZone>
    </> },
  ];
  const tab = sections.some((x) => x.id === params.get("tab")) ? params.get("tab")! : "base";
  return <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
    <TabsList aria-label={tr("maintenance:settings_nav.summary")}>
      {sections.map((x) => <TabsTrigger key={x.id} value={x.id}>{x.title}</TabsTrigger>)}
    </TabsList>
    {/* Les onglets restent montés : une saisie commencée dans l'un n'est pas perdue en passant à l'autre. */}
    {sections.map((x) => <TabsContent key={x.id} value={x.id} forceMount className="space-y-3 data-[state=inactive]:hidden">
      <p className="text-sm text-muted-foreground">{x.help}</p>
      <div className="grid gap-4 lg:grid-cols-2">{x.cards}</div>
    </TabsContent>)}
  </Tabs>;
}
