import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { auditDetail, checkLabel, sourceLabel, statusLabel } from "@/lib/gl-labels";
import { ExportButtons } from "@/components/ExportButtons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertTriangle, Calculator, CheckCircle, Clock, Eye, Loader2, Lock, Plus, Scale, Settings2, ShieldCheck, Trash2 } from "lucide-react";
import { GlCloseCockpit } from "@/components/GlCloseCockpit";
import { MaintenanceGlConcordance } from "@/components/MaintenanceGlConcordance";
import { cn } from "@/lib/utils";
import { useGLPeriods } from "@/hooks/use-gl-data";
import { useGlAccountOptions } from "@/hooks/use-accounting-setup";
import { useMyAccess } from "@/hooks/use-my-access";
import { useAdoptLedgerEntries } from "@/hooks/use-treasury-accounts";
import { appConfirm } from "@/lib/app-dialogs";
import { tr } from "@/i18n";
import { formatDate, formatDateTime, formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { lazyValue } from "@/i18n/lazy-value";
import {
  useGlAuditTrail, useGlFindings, useGlIntegrity, useGlReconciliation, useReviewFinding, useTreasuryGaps, type GlFinding,
} from "@/hooks/use-gl-controls";

/*
 * Grand livre → Contrôle (V106) : anomalies par écriture (seuils et contrôles paramétrés par la société),
 * concordance des livres auxiliaires avec leurs comptes collectifs, intégrité de la comptabilité,
 * piste d'audit, périodes et simulateur d'écriture. Plus aucune donnée de démonstration.
 */
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const today = () => new Date().toISOString().slice(0, 10);
const yearStart = () => `${new Date().getFullYear()}-01-01`;
const SEVERITY: Record<string, [string, string]> = lazyValue(() => ({ critical: ["error", tr("gl:control.critique")], warning: ["warning", tr("gl:control.a_examiner")], info: ["info", tr("gl:control.information")] }));

const tabs = lazyValue(() => ([
  { id: "anomalies", label: tr("gl:control.anomalies"), icon: AlertTriangle },
  { id: "reconciliation", label: tr("gl:control.concordance_des_livres"), icon: Scale },
  { id: "integrity", label: tr("gl:control.integrite"), icon: ShieldCheck },
  { id: "audit", label: tr("gl:control.piste_d_audit"), icon: Eye },
  { id: "close", label: tr("gl:control.cloture_mensuelle"), icon: Lock },
  { id: "periods", label: tr("gl:control.periodes"), icon: Clock },
  { id: "simulation", label: tr("gl:control.simulateur_d_ecriture"), icon: Calculator },
] as const));

function Periode({ from, to, onFrom, onTo }: { from: string; to: string; onFrom: (v: string) => void; onTo: (v: string) => void }) {
  return (
    <div className="grid min-w-0 w-full grid-cols-1 gap-2 text-xs sm:w-auto sm:grid-cols-2">
      <div className="flex min-w-0 items-center gap-2">
        <label className="shrink-0 text-muted-foreground" htmlFor="ctl-from">{tr("gl:control.du")}</label>
        <Input id="ctl-from" type="date" className="h-8 min-w-0 flex-1 text-xs sm:w-36 sm:flex-none" value={from} onChange={(e) => onFrom(e.target.value)} />
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <label className="shrink-0 text-muted-foreground" htmlFor="ctl-to">au</label>
        <Input id="ctl-to" type="date" className="h-8 min-w-0 flex-1 text-xs sm:w-36 sm:flex-none" value={to} onChange={(e) => onTo(e.target.value)} />
      </div>
    </div>
  );
}

function ReviewDialog({ finding, onClose }: { finding: GlFinding; onClose: () => void }) {
  const review = useReviewFinding();
  const [comment, setComment] = useState("");
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="text-sm">{tr("gl:control.examiner")} {checkLabel(finding.check_code)} — {finding.piece_number}</DialogTitle></DialogHeader>
        <p className="text-xs text-muted-foreground">{finding.detail}</p>
        <label htmlFor="review-comment" className="block text-xs font-medium">{tr("gl:control.justification_obligatoire")}</label>
        <Textarea id="review-comment" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} />
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("gl:control.annuler")}</Button>
          <Button size="sm" disabled={!comment.trim() || review.isPending}
            onClick={() => review.mutate({ check: finding.check_code, entryId: finding.entry_id, comment: comment.trim() }, { onSuccess: onClose })}>{tr("gl:control.enregistrer_l_examen")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Anomalies({ canReview }: { canReview: boolean }) {
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(today());
  const [showReviewed, setShowReviewed] = useState(false);
  const [open, setOpen] = useState<GlFinding | null>(null);
  const q = useGlFindings(from, to);
  const rows = (q.data ?? []).filter((f) => showReviewed || !f.reviewed);
  return (
    <section className="bg-card border border-border rounded-lg" aria-label={tr("gl:control.anomalies")}>
      <div className="p-3 border-b border-border flex flex-wrap items-center gap-3">
        <Periode from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <label className="flex min-h-11 items-center gap-2 text-xs"><input type="checkbox" checked={showReviewed} onChange={(e) => setShowReviewed(e.target.checked)} /> {tr("gl:control.afficher_les_anomalies_examinees")}</label>
        <div className="ml-auto">
          <ExportButtons label={tr("gl:control.exporter_les_anomalies")} rows={rows.map((f) => ({ controle: checkLabel(f.check_code), gravite: SEVERITY[f.severity]?.[1] ?? f.severity,
            piece: f.piece_number ?? "", date: f.entry_date, montant: f.amount, detail: f.detail, examen: f.reviewed ? f.review_comment ?? tr("gl:control.examinee_2") : "" }))}
            columns={[{ key: "controle", header: tr("gl:control.controle") }, { key: "gravite", header: tr("gl:control.gravite") }, { key: "piece", header: tr("gl:control.piece") }, { key: "date", header: tr("gl:control.date") },
              { key: "montant", header: tr("gl:control.montant") }, { key: "detail", header: tr("gl:control.detail") }, { key: "examen", header: tr("gl:control.examen") }]} filename={`anomalies-grand-livre-${to}`} />
        </div>
      </div>
      {q.isLoading ? <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        : q.isError ? <div className="p-4 text-xs text-destructive" role="alert">{(q.error as Error).message} <Button size="sm" variant="outline" className="h-6 ml-2 text-xs" onClick={() => q.refetch()}>{tr("gl:control.reessayer")}</Button></div>
        : (
          <div className="overflow-x-auto">
            <Table aria-label={tr("gl:control.anomalies_du_grand_livre")} className="w-full text-xs" data-testid="gl-findings">
              <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
                <th className="px-3 py-2 text-left">{tr("gl:control.controle")}</th><th className="text-left">{tr("gl:control.gravite")}</th><th className="text-left">{tr("gl:control.piece")}</th><th className="text-left">{tr("gl:control.date")}</th>
                <th className="text-right">{tr("gl:control.montant")}</th><th className="text-left pl-3">{tr("gl:control.detail")}</th><th className="text-left">{tr("gl:control.examen")}</th>
              </tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{tr("gl:control.aucune_anomalie_sur_la_periode")}</td></tr>}
                {rows.map((f) => (
                  <tr key={`${f.check_code}-${f.entry_id}`} data-testid="gl-finding" className="border-b border-border/50">
                    <td className="px-3 py-2">{checkLabel(f.check_code)}</td>
                    <td><StatusBadge status={SEVERITY[f.severity]?.[0] ?? "info"} label={SEVERITY[f.severity]?.[1] ?? f.severity} /></td>
                    <td className="font-mono">{f.piece_number}</td><td className="tabular-nums">{f.entry_date}</td>
                    <td className="text-right tabular-nums">{fmt(f.amount)}</td><td className="pl-3 max-w-[28rem]">{f.detail}</td>
                    <td>{f.reviewed ? <span className="text-success" title={f.review_comment ?? ""}>{tr("gl:control.examinee")}</span>
                      : canReview ? <Button size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => setOpen(f)}>{tr("gl:control.examiner_2")}</Button> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      {open && <ReviewDialog finding={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

function Concordance() {
  const [asOf, setAsOf] = useState(today());
  const q = useGlReconciliation(asOf);
  const treasuryOff = (q.data ?? []).some((r) => r.area === "TRE" && r.status === "warning");
  return (
    <section className="bg-card border border-border rounded-lg" aria-label={tr("gl:control.concordance_des_livres")}>
      <div className="p-3 border-b border-border flex flex-wrap items-center gap-3">
        <label className="block text-xs text-muted-foreground" htmlFor="recon-date">{tr("gl:control.arrete_au")}</label>
        <Input id="recon-date" type="date" className="h-8 w-40 text-xs" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        <p className="text-[11px] text-muted-foreground">{tr("gl:control.chaque_livre_auxiliaire_doit_egaler_le_solde")}</p>
      </div>
      {q.isLoading ? <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        : q.isError ? <div className="p-4 text-xs text-destructive" role="alert">{(q.error as Error).message}</div>
        : (
          <Table aria-label={tr("gl:control.concordance_des_livres")} className="w-full text-xs" data-testid="gl-reconciliation">
            <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
              <th className="px-3 py-2 text-left">{tr("gl:control.livre")}</th><th className="text-right">{tr("gl:control.livre_auxiliaire")}</th><th className="text-right">{tr("gl:control.grand_livre")}</th>
              <th className="text-right">{tr("gl:control.ecart")}</th><th className="text-left pl-3">{tr("gl:control.etat")}</th><th className="text-left">{tr("gl:control.explication")}</th>
            </tr></thead>
            <tbody>
              {(q.data ?? []).map((r, i) => (
                <tr key={`${r.area}-${i}`} data-testid="gl-recon-row" className="border-b border-border/50">
                  <td className="px-3 py-2">{r.label}</td>
                  <td className="text-right tabular-nums">{fmt(r.subledger)}</td><td className="text-right tabular-nums">{fmt(r.ledger)}</td>
                  <td className={cn("text-right tabular-nums", r.difference !== 0 && r.status === "warning" && "text-destructive font-medium")}>{fmt(r.difference)}</td>
                  <td className="pl-3">{r.status === "pass" ? <StatusBadge status="success" label={tr("gl:control.concordant")} /> : r.status === "pending" ? <StatusBadge status="info" label={statusLabel("pending")} /> : r.status === "info" ? <StatusBadge status="Draft" label={r.area === "SALES" ? tr("gl:control.a_rattacher") : tr("gl:control.non_comparable")} /> : <StatusBadge status="warning" label={tr("gl:control.ecart_a_justifier")} />}</td>
                  <td className="text-muted-foreground max-w-[24rem]">{r.detail}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      {treasuryOff && <TreasuryGaps asOf={asOf} />}
    </section>
  );
}

const GAP_LABEL = lazyValue(() => ({ ledger_only: tr("gl:control.gap_ledger_only"), treasury_only: tr("gl:control.gap_treasury_only"),
  amount: tr("gl:control.gap_amount"), opening: tr("gl:control.gap_opening") }));

/** Pièces en cause d'un écart de trésorerie : l'écart seul ne disait pas quoi corriger (V421). */
function TreasuryGaps({ asOf }: { asOf: string }) {
  const q = useTreasuryGaps(asOf, true);
  const { data: access } = useMyAccess();
  const adopt = useAdoptLedgerEntries();
  // Comptes ayant des pièces au grand livre sans mouvement : reprise possible en une fois (V423).
  const adoptable = [...new Map((q.data ?? []).filter((g) => g.kind === "ledger_only").map((g) => [g.bank_account_id, g.account_name])).entries()];
  if (q.isLoading) return <div className="p-4 flex justify-center"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  if (q.isError) return <div className="p-4 text-xs text-destructive" role="alert">{(q.error as Error).message}</div>;
  if (!q.data?.length) return null;
  return (
    <div className="border-t border-border p-3 space-y-2" data-testid="treasury-gaps">
      <h3 className="text-sm font-semibold">{tr("gl:control.gap_title")}</h3>
      <p className="text-[11px] text-muted-foreground">{tr("gl:control.gap_help")}</p>
      {access?.permissions.includes("treasury.manage_accounts") && adoptable.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {adoptable.map(([id, name]) => (
            <Button key={id} size="sm" variant="outline" className="h-auto max-w-full whitespace-normal py-1.5 text-xs min-h-11 sm:min-h-8" disabled={adopt.isPending}
              onClick={async () => { if (await appConfirm(tr("gl:control.gap_adopt_confirm", { account: name }))) adopt.mutate(id); }}>{tr("gl:control.gap_adopt", { account: name })}</Button>))}
        </div>)}
      <div className="overflow-x-auto">
        <Table aria-label={tr("gl:control.gap_title")} className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
            <th className="px-3 py-2 text-left">{tr("gl:control.gap_account")}</th><th className="text-left">{tr("gl:control.gap_date")}</th><th className="text-left">{tr("gl:control.gap_piece")}</th>
            <th className="text-left">{tr("gl:control.explication")}</th><th className="text-right">{tr("gl:control.livre_auxiliaire")}</th><th className="text-right pr-3">{tr("gl:control.grand_livre")}</th>
          </tr></thead>
          <tbody>{q.data.map((g, i) => (
            <tr key={`${g.bank_account_id}-${g.piece_number}-${i}`} data-testid="treasury-gap-row" className="border-b border-border/50">
              <td className="px-3 py-2">{g.account_name} ({g.gl_code})</td><td className="whitespace-nowrap">{g.entry_date ? formatDate(g.entry_date) : "—"}</td><td className="font-mono">{g.piece_number ?? "—"}</td>
              <td>{GAP_LABEL[g.kind]}{g.description && <span className="block text-muted-foreground">{g.source ? `${sourceLabel(g.source)} : ` : ""}{g.description}</span>}</td>
              <td className="text-right tabular-nums">{fmt(g.treasury_amount)}</td><td className="text-right tabular-nums pr-3">{fmt(g.ledger_amount)}</td>
            </tr>))}</tbody>
        </Table>
      </div>
    </div>
  );
}

function Integrite() {
  const q = useGlIntegrity();
  return (
    <section className="bg-card border border-border rounded-lg" aria-label={tr("gl:control.integrite")}>
      <div className="p-3 border-b border-border flex flex-wrap items-center justify-between">
        <h3 className="text-sm font-semibold">{tr("gl:control.integrite_de_la_comptabilite_toute_la_societe")}</h3>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => q.refetch()} disabled={q.isFetching}>{tr("gl:control.relancer_les_controles")}</Button>
      </div>
      {q.isLoading ? <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        : q.isError ? <div className="p-4 text-xs text-destructive" role="alert">{(q.error as Error).message}</div>
        : (
          <ul className="divide-y divide-border" data-testid="gl-integrity">
            {(q.data ?? []).map((c) => (
              <li key={c.check_code} className="p-3 flex items-start gap-3 text-xs" data-testid="gl-integrity-check">
                <StatusBadge status={c.status === "pass" ? "success" : c.status === "fail" ? "error" : "warning"}
                  label={c.status === "pass" ? tr("gl:control.reussi") : c.status === "fail" ? tr("gl:control.echec_issues", { issues: c.issues }) : tr("gl:control.a_examiner_issues", { issues: c.issues })} />
                <div><p className="font-medium">{c.label}</p><p className="text-muted-foreground">{c.detail}</p></div>
              </li>
            ))}
          </ul>
        )}
    </section>
  );
}

function PisteAudit() {
  const [from, setFrom] = useState(yearStart());
  const [to, setTo] = useState(today());
  const [search, setSearch] = useState("");
  const q = useGlAuditTrail(from, to);
  const { data: profiles = [] } = useTenantProfiles();
  // Noms et détails lisibles : la chaîne garde les identifiants et le texte d'origine, scellés.
  const rows = (q.data ?? []).map((r) => ({ ...r, user_name: profiles.find((p) => p.id === r.user_name)?.full_name || r.user_name, details: auditDetail(r) }))
    .filter((r) => `${r.action} ${r.user_name ?? ""} ${r.details ?? ""} ${r.piece_number ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const ACTIONS: Record<string, string> = { Created: tr("gl:control.creee"), Posted: tr("gl:control.comptabilisee"), Reversed: tr("gl:control.contre_passee"), Cancelled: tr("gl:control.annulee"), Updated: tr("gl:control.modifiee"), Approved: tr("gl:control.validee"), Rejected: tr("gl:control.rejetee"), Deleted: tr("gl:control.brouillon_supprime") };
  return (
    <section className="bg-card border border-border rounded-lg" aria-label={tr("gl:control.piste_d_audit")}>
      <div className="p-3 border-b border-border flex flex-wrap items-center gap-3">
        <Periode from={from} to={to} onFrom={setFrom} onTo={setTo} />
        <Input aria-label={tr("gl:control.rechercher_dans_la_piste_d_audit")} placeholder={tr("gl:control.piece_utilisateur_action")} className="h-8 w-56 text-xs" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="text-[11px] text-muted-foreground">{tr("gl:control.lecture_seule_ecrite_par_la_base_a")}</span>
        <div className="ml-auto">
          <ExportButtons label={tr("gl:control.exporter_la_piste_d_audit")} rows={rows.map((r) => ({ date: formatDateTime(r.created_at), action: ACTIONS[r.action] ?? r.action,
            piece: r.piece_number ?? "", utilisateur: r.user_name ?? "", detail: r.details ?? "" }))}
            columns={[{ key: "date", header: tr("gl:control.date") }, { key: "action", header: tr("gl:control.action") }, { key: "piece", header: tr("gl:control.piece") }, { key: "utilisateur", header: tr("gl:control.utilisateur") }, { key: "detail", header: tr("gl:control.detail") }]}
            filename={`piste-audit-${from}-${to}`} />
        </div>
      </div>
      {q.isLoading ? <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div>
        : q.isError ? <div className="p-4 text-xs text-destructive" role="alert">{(q.error as Error).message}</div>
        : (
          <div className="overflow-x-auto max-h-[60vh]">
            <Table aria-label={tr("gl:control.piste_daudit_du_grand_livre")} className="w-full text-xs" data-testid="gl-audit-trail">
              <thead className="sticky top-0 bg-muted"><tr className="text-muted-foreground"><th className="px-3 py-2 text-left">{tr("gl:control.date")}</th><th className="text-left">{tr("gl:control.action")}</th><th className="text-left">{tr("gl:control.piece")}</th><th className="text-left">{tr("gl:control.utilisateur")}</th><th className="text-left">{tr("gl:control.detail")}</th></tr></thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">{tr("gl:control.aucun_evenement_sur_la_periode")}</td></tr>}
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-border/50"><td className="px-3 py-1.5 whitespace-nowrap">{formatDateTime(r.created_at)}</td>
                    <td>{ACTIONS[r.action] ?? r.action}</td><td className="font-mono">{r.piece_number ?? "—"}</td><td>{r.user_name ?? "—"}</td><td className="text-muted-foreground">{r.details}</td></tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
    </section>
  );
}

function Periodes() {
  const { data: periods = [], isLoading } = useGLPeriods();
  return (
    <section className="bg-card border border-border rounded-lg" aria-label={tr("gl:control.periodes")}>
      <div className="p-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{tr("gl:control.ecritures_par_periode")}</h3>
        <Button asChild size="sm" variant="outline" className="h-7 text-xs"><Link to="/settings?tab=fiscal">{tr("gl:control.cloturer_ou_rouvrir_dans_le_calendrier_fiscal")}</Link></Button>
      </div>
      {isLoading ? <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
        <Table aria-label={tr("gl:control.ecritures_par_periode")} className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30 text-muted-foreground">
            {[tr("gl:control.periode"), tr("gl:control.statut"), tr("gl:control.comptabilisees"), tr("gl:control.brouillons"), tr("gl:control.debit"), tr("gl:control.credit"), tr("gl:control.equilibree")].map((h) => <th key={h} className="px-3 py-2 text-left">{h}</th>)}
          </tr></thead>
          <tbody>
            {periods.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{tr("gl:control.aucune_ecriture_comptable_enregistree")}</td></tr>}
            {periods.map((p: any) => (
              <tr key={p.period} className="border-b border-border/50">
                <td className="px-3 py-2 font-mono">{p.period}</td>
                <td><StatusBadge status={p.status === "closed" ? "success" : "info"} label={p.status === "closed" ? tr("gl:control.cloturee") : tr("gl:control.ouverte")} /></td>
                <td className="tabular-nums">{p.posted_count}</td><td className={cn("tabular-nums", p.draft_count > 0 && "text-warning font-medium")}>{p.draft_count}</td>
                <td className="tabular-nums">{fmt(Number(p.total_debit))}</td><td className="tabular-nums">{fmt(Number(p.total_credit))}</td>
                <td>{Number(p.total_debit) === Number(p.total_credit) ? <span className="text-success">{tr("gl:control.oui")}</span> : <span className="text-destructive">{tr("gl:control.non")}</span>}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

interface SimLine { account: string; debit: string; credit: string }
const num = (s: string) => Number(String(s).replace(/\s/g, "").replace(",", ".")) || 0;

function Simulateur() {
  const accounts = useGlAccountOptions();
  const options = (accounts.data ?? []).filter((a) => a.active);
  const [lines, setLines] = useState<SimLine[]>([{ account: "", debit: "", credit: "" }, { account: "", debit: "", credit: "" }]);
  const debit = lines.reduce((s, l) => s + num(l.debit), 0);
  const credit = lines.reduce((s, l) => s + num(l.credit), 0);
  const issues = useMemo(() => {
    const out: string[] = [];
    if (lines.some((l) => (num(l.debit) || num(l.credit)) && !l.account)) out.push(tr("gl:control.une_ligne_chiffree_n_a_pas_de"));
    if (lines.some((l) => num(l.debit) && num(l.credit))) out.push(tr("gl:control.une_ligne_ne_porte_pas_a_la"));
    if (debit !== credit) out.push(tr("gl:control.ecart_debit_credit_v0", { v0: fmt(debit - credit) }));
    if (debit === 0) out.push(tr("gl:control.ecriture_sans_montant"));
    return out;
  }, [lines, debit, credit]);
  const set = (i: number, k: keyof SimLine, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)));
  return (
    <section className="bg-card border border-border rounded-lg p-4 space-y-3 max-w-3xl" aria-label={tr("gl:control.simulateur_d_ecriture")}>
      <p className="text-xs text-muted-foreground">{tr("gl:control.tester_une_ecriture_avant_de_la_saisir")}</p>
      <Table aria-label={tr("gl:control.simulation_decriture")} className="w-full text-xs">
        <thead><tr className="text-muted-foreground"><th className="text-left">{tr("gl:control.compte")}</th><th className="text-right">{tr("gl:control.debit")}</th><th className="text-right">{tr("gl:control.credit")}</th><th /></tr></thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i}>
              <td className="py-1 pr-2"><select aria-label={tr("gl:control.compte_ligne_v0", { v0: i + 1 })} className="h-8 w-full rounded border border-input bg-background px-1 text-xs" value={l.account} onChange={(e) => set(i, "account", e.target.value)}>
                <option value="">{tr("gl:control.compte_2")}</option>{options.map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}</select></td>
              <td className="pr-2"><Input aria-label={tr("gl:control.debit_ligne_v0", { v0: i + 1 })} inputMode="decimal" className="h-8 text-xs text-right" value={l.debit} onChange={(e) => set(i, "debit", e.target.value)} /></td>
              <td className="pr-2"><Input aria-label={tr("gl:control.credit_ligne_v0", { v0: i + 1 })} inputMode="decimal" className="h-8 text-xs text-right" value={l.credit} onChange={(e) => set(i, "credit", e.target.value)} /></td>
              <td><Button size="icon" variant="ghost" className="h-7 w-7" aria-label={tr("gl:control.retirer_la_ligne_v0", { v0: i + 1 })} disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 className="w-3.5 h-3.5" /></Button></td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr className="font-medium"><td className="pt-2">{tr("gl:control.total")}</td><td className="text-right tabular-nums pt-2">{fmt(debit)}</td><td className="text-right tabular-nums pt-2">{fmt(credit)}</td><td /></tr></tfoot>
      </Table>
      <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => setLines([...lines, { account: "", debit: "", credit: "" }])}><Plus className="w-3.5 h-3.5" /> {tr("gl:control.ajouter_une_ligne")}</Button>
      <div data-testid="simulation-result" className={cn("text-xs rounded-md p-2", issues.length ? "bg-warning/10 text-warning" : "bg-success/10 text-success")}>
        {issues.length ? issues.map((m) => <p key={m}>{m}</p>) : tr("gl:control.ecriture_equilibree_elle_peut_etre_saisie_dans")}
      </div>
    </section>
  );
}

export default function GLControl() {
  // Charge le catalogue du grand livre (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("gl");
  const [params] = useSearchParams();
  const initial = tabs.find((t) => t.id === params.get("tab"))?.id ?? "anomalies";
  const [activeTab, setActiveTab] = useState<(typeof tabs)[number]["id"]>(initial);
  const { data: access } = useMyAccess();
  const canReview = (access?.permissions ?? []).includes("accounting.controls");
  const findings = useGlFindings(yearStart(), today());
  const integrity = useGlIntegrity();
  const recon = useGlReconciliation(today());
  const { data: periods = [] } = useGLPeriods();

  const open = (findings.data ?? []).filter((f) => !f.reviewed);
  const waiting = (recon.data ?? []).filter((r) => r.status === "pending").length;
  const kpis: { label: string; value: number; icon: typeof Scale; bad: boolean; note?: string }[] = [
    { label: tr("gl:control.anomalies_critiques"), value: open.filter((f) => f.severity === "critical").length, icon: AlertTriangle, bad: true },
    { label: tr("gl:control.anomalies_a_examiner"), value: open.filter((f) => f.severity !== "critical").length, icon: Eye, bad: false },
    { label: tr("gl:control.controles_d_integrite_en_defaut"), value: (integrity.data ?? []).filter((c) => c.status !== "pass").length, icon: ShieldCheck, bad: true },
    { label: tr("gl:control.livres_non_concordants"), value: (recon.data ?? []).filter((r) => !["pass", "info", "pending"].includes(r.status)).length, icon: Scale, bad: true,
      // Un écart entièrement expliqué par le transfert à faire n'est pas une discordance : il est annoncé à part.
      note: waiting ? tr("gl:control.livres_en_attente", { n: waiting }) : undefined },
    { label: tr("gl:control.periodes_ouvertes"), value: periods.filter((p: any) => p.status === "open").length, icon: Clock, bad: false },
  ];

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("gl:control.comptabilite_et_finance") }, { label: tr("gl:control.grand_livre"), href: "/journal" }, { label: tr("gl:control.controle") }]} />
      <GuidanceBanner title={tr("gl:control.controle_du_grand_livre")}
        description={tr("gl:control.anomalies_detectees_sur_les_ecritures_concordanc")} />
      <PageHeader title={tr("gl:control.grand_livre_controle")} actions={<Button asChild size="sm" variant="outline" className="h-8 text-xs gap-1"><Link to="/journal/settings?tab=controls"><Settings2 className="w-3.5 h-3.5" /> {tr("gl:control.ouvrir_les_parametres")}</Link></Button>} />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3" data-testid="gl-control-kpis">
        {kpis.map((k) => (
          <div key={k.label} className="bg-card border border-border rounded-lg p-3 flex flex-wrap items-center gap-2.5">
            <k.icon className={cn("w-4 h-4", k.value > 0 && k.bad ? "text-destructive" : "text-primary")} />
            <div><div className="text-[10px] text-muted-foreground uppercase tracking-wider">{k.label}</div><div className="text-lg font-semibold">{k.value}</div>{k.note && <div className="text-[10px] text-muted-foreground">{k.note}</div>}</div>
          </div>
        ))}
      </div>
      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("gl:control.vues_du_module")} className="flex gap-1 border-b border-border overflow-x-auto max-w-full" role="tablist">
        {tabs.map((t) => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 whitespace-nowrap",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="anomalies">{activeTab === "anomalies" && <Anomalies canReview={canReview} />}</TabsContent>
      <TabsContent value="reconciliation">{activeTab === "reconciliation" && <div className="space-y-4"><Concordance /><MaintenanceGlConcordance /></div>}</TabsContent>
      <TabsContent value="integrity">{activeTab === "integrity" && <Integrite />}</TabsContent>
      <TabsContent value="audit">{activeTab === "audit" && <PisteAudit />}</TabsContent>
      <TabsContent value="close">{activeTab === "close" && <GlCloseCockpit />}</TabsContent>
      <TabsContent value="periods">{activeTab === "periods" && <Periodes />}</TabsContent>
      <TabsContent value="simulation">{activeTab === "simulation" && <Simulateur />}</TabsContent>
      <p className="text-[11px] text-muted-foreground flex items-center gap-1"><CheckCircle className="w-3 h-3" /> {tr("gl:control.controles_calcules_par_la_base_sur_les")}</p>

      </Tabs>
    </PageShell>
  );
}
