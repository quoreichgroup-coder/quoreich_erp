import { lazyValue } from "@/i18n/lazy-value";
import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useId, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useCancelMyTimeRequest, useDecideHrTimeRequest, useHrSelfService, useSubmitMyTimeRequest } from "@/hooks/use-hr-time";
import { hrErrorMessage } from "@/lib/hr-error-message";
import { dateFr } from "@/lib/document-pdf";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
const STATUS: Record<string, [string, "default" | "outline" | "secondary" | "destructive"]> = lazyValue(() => ({
  pending: [tr("hr:hr_self_service.en_attente"), "outline"], approved: [tr("hr:hr_self_service.approuvee"), "default"], rejected: [tr("hr:hr_self_service.rejetee"), "destructive"], cancelled: [tr("hr:hr_self_service.annulee"), "secondary"],
}));
const unitLabel = (u: string) => tr(u === "day" ? "hr:hr_time.unit_days" : "hr:hr_time.unit_hours");

/** V153 — libre-service : le salarié rattaché à sa fiche saisit ses demandes et voit ses soldes ; un approbateur désigné décide. */
export default function HrSelfService() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const me = useHrSelfService();
  const submit = useSubmitMyTimeRequest();
  const cancel = useCancelMyTimeRequest();
  const decide = useDecideHrTimeRequest();
  const today = new Date().toISOString().slice(0, 10);
  const [form, setForm] = useState({ type_id: "", start_date: today, end_date: today, quantity: "", reason: "" });
  const [motifs, setMotifs] = useState<Record<string, string>>({});
  const data = me.data;
  const type = data?.types.find((t) => t.id === form.type_id);
  const valid = form.type_id && form.start_date && form.end_date >= form.start_date && form.start_date.slice(0, 7) === form.end_date.slice(0, 7)
    && form.reason.trim().length >= 3 && (type?.unit !== "hour" || Number(form.quantity) > 0);

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: tr("hr:hr_self_service.rh_et_paie"), href: "/hr" }, { label: tr("hr:hr_self_service.mon_espace_rh") }]} />
        <GuidanceBanner title={tr("hr:hr_self_service.mon_espace_rh")} description={tr("hr:hr_self_service.vos_demandes_d_absence_et_de")} />
      <PageHeader title={tr("hr:hr_self_service.mon_espace_rh")} />
        {me.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:hr_self_service.chargement_impossible")}{hrErrorMessage(me.error) ? ` : ${hrErrorMessage(me.error)}` : "."}</p>}
        {data && !data.employee && <p className="rounded-md border border-border bg-card p-3 text-xs text-muted-foreground">
          {tr("hr:hr_self_service.votre_compte_n_est_rattache_a")}</p>}

        {data?.employee && <section className="space-y-3 rounded-md border border-border bg-card p-3">
          <h2 className="text-sm font-semibold">{data.employee.name} · {data.employee.matricule}</h2>
          <div className="flex flex-wrap gap-2">{data.balances.map((b) => <div key={b.type_id} className="rounded border px-3 py-2 text-xs">
            <div className="text-[10px] uppercase text-muted-foreground">{b.type_label}</div>
            <div className="font-semibold">{formatNumber(Number(b.balance))} {unitLabel(b.unit)}</div></div>)}</div>
          {data.types.length > 0 ? <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="space-y-1"><Label className="text-xs" htmlFor="me-type">{tr("hr:hr_self_service.type")}</Label>
              <select id="me-type" aria-label={tr("hr:hr_self_service.type")} className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={form.type_id}
                onChange={(e) => setForm({ ...form, type_id: e.target.value })}><option value="">{tr("hr:hr_self_service.choisir")}</option>
                {data.types.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
            <Field label={tr("hr:hr_self_service.du")} type="date" value={form.start_date} onChange={(v) => setForm({ ...form, start_date: v })} />
            <Field label={tr("hr:hr_self_service.au")} type="date" value={form.end_date} onChange={(v) => setForm({ ...form, end_date: v })} />
            <Field label={type?.unit === "hour" ? tr("hr:hr_self_service.nombre_d_heures") : tr("hr:hr_self_service.nombre_de_jours_vide_decompte_automatiqu")} type="number" value={form.quantity}
              onChange={(v) => setForm({ ...form, quantity: v })} />
            <Field label={tr("hr:hr_self_service.motif")} value={form.reason} onChange={(v) => setForm({ ...form, reason: v })} />
            <div className="min-w-0 pt-5"><Button size="sm" className="h-auto min-h-8 w-full whitespace-normal" disabled={!valid || submit.isPending}
              onClick={() => submit.mutate({ ...form, quantity: form.quantity ? Number(form.quantity) : null }, { onSuccess: () => setForm({ ...form, quantity: "", reason: "" }) })}>
              {tr("hr:hr_self_service.envoyer_la_demande")}</Button></div>
          </div> : <p className="text-xs text-muted-foreground">{tr("hr:hr_self_service.aucun_type_n_est_ouvert_au")}</p>}
          <Table aria-label={tr("hr:hr_self_service.mes_demandes_de_temps_et_absences")} mobileColumns={[{ label: tr("hr:hr_self_service.type"), kind: "primary" }, { label: tr("hr:hr_self_service.periode") }, { label: tr("hr:hr_self_service.quantite") }, { label: tr("hr:hr_self_service.etat") }, { label: tr("hr:hr_self_service.action"), kind: "actions" }]} className="w-full text-left text-xs md:min-w-[28rem]"><TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">{tr("hr:hr_self_service.type")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_self_service.periode")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_self_service.quantite")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_self_service.etat")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_self_service.action")}</TableHead></TableRow></TableHeader>
            <TableBody>{data.requests.map((r) => <TableRow key={r.id} className="border-b border-border/60">
              <TableCell className="p-2">{r.type_label}<div className="text-muted-foreground">{r.reason}{r.decision_reason ? ` · ${r.decision_reason}` : ""}</div></TableCell>
              <TableCell className="p-2">{dateFr(r.start_date)}{r.end_date !== r.start_date ? ` → ${dateFr(r.end_date)}` : ""}</TableCell>
              <TableCell className="p-2">{formatNumber(Number(r.quantity))} {unitLabel(r.unit)}</TableCell>
              <TableCell className="p-2"><Badge variant={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge>{r.transferred ? <div className="text-[10px] text-muted-foreground">{tr("hr:hr_self_service.transmise_a_la_paie")}</div> : null}</TableCell>
              <TableCell className="p-2">{(r.status === "pending" || r.status === "approved") && !r.transferred && <div className="flex gap-1 flex-wrap">
                <Input aria-label={tr("hr:hr_self_service.motif_d_annulation_id", { id: r.id })} placeholder={tr("hr:hr_self_service.motif")} className="h-7 w-32 text-xs max-w-full" value={motifs[r.id] ?? ""}
                  onChange={(e) => setMotifs((m) => ({ ...m, [r.id]: e.target.value }))} />
                <Button size="sm" variant="outline" className="h-7 text-xs" disabled={cancel.isPending || (motifs[r.id] ?? "").trim().length < 3}
                  onClick={() => cancel.mutate({ id: r.id, reason: motifs[r.id] })}>{tr("hr:hr_self_service.annuler")}</Button></div>}</TableCell>
            </TableRow>)}
              {!data.requests.length && <TableRow><TableCell colSpan={5} className="p-3 text-center text-muted-foreground">{tr("hr:hr_self_service.aucune_demande")}</TableCell></TableRow>}
            </TableBody></Table>
        </section>}

        {data && data.to_approve.length > 0 && <section className="space-y-2 rounded-md border border-border bg-card p-3">
          <h2 className="text-sm font-semibold">{tr("hr:hr_self_service.a_approuver")}{data.to_approve.length})</h2>
          {data.to_approve.map((r) => <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2 text-xs">
            <span>{`${r.matricule} · ${r.employee_name} — ${tr("hr:hr_self_service.type_du_au", { type: r.type_label, from: dateFr(r.start_date), to: dateFr(r.end_date) })} (${formatNumber(Number(r.quantity))} ${unitLabel(r.unit)}) · ${r.reason}`}</span>
            <span className="flex gap-1 flex-wrap">
              <Input aria-label={tr("hr:hr_self_service.motif_de_decision_id", { id: r.id })} placeholder={tr("hr:hr_self_service.motif_rejet")} className="h-7 w-36 text-xs max-w-full" value={motifs[r.id] ?? ""}
                onChange={(e) => setMotifs((m) => ({ ...m, [r.id]: e.target.value }))} />
              <Button size="sm" className="h-7 text-xs" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, approve: true, reason: motifs[r.id] || null })}>{tr("hr:hr_self_service.approuver")}</Button>
              <Button size="sm" variant="destructive" className="h-7 text-xs" disabled={decide.isPending || (motifs[r.id] ?? "").trim().length < 3}
                onClick={() => decide.mutate({ id: r.id, approve: false, reason: motifs[r.id] })}>{tr("hr:hr_self_service.rejeter")}</Button></span>
          </div>)}
        </section>}
      </div>
    </PageShell>
  );
}

function Field({ label, value, onChange, type = "text" }: { label: string; value: string; onChange: (v: string) => void; type?: string }) {
  const designFieldId = useId();
  return <div className="space-y-1"><Label htmlFor={`${designFieldId}-0`} className="text-xs">{label}</Label><Input id={`${designFieldId}-0`} aria-label={label} type={type} step={type === "number" ? "any" : undefined}
    value={value} onChange={(e) => onChange(e.target.value)} className="h-8 text-xs" /></div>;
}
