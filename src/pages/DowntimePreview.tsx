import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Breadcrumb } from "@/components/Breadcrumb";
import { PageShell } from "@/components/PageShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { buildDowntimeReviewCsv, PREVIEW_LIMIT, previewDowntimeCsv, type DowntimePreview } from "@/lib/downtime-preview";
import { stageSyntheticDowntimeBatch } from "@/api/downtime";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { useActiveModules } from "@/hooks/use-active-modules";

export default function DowntimePreviewPage() {
  const { t } = useTranslation("downtime");
  const [preview, setPreview] = useState<DowntimePreview>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const request = useRef(0);
  const stageLock = useRef(false);
  const fileRef = useRef<File | null>(null);
  const [stageBusy, setStageBusy] = useState(false);
  const [stageError, setStageError] = useState("");
  const [stagedBatch, setStagedBatch] = useState("");
  const tenant = useTenantId();
  const access = useMyAccess();
  const modules = useActiveModules();
  const mayStage = Boolean(tenant.data && access.data?.permissions.includes("downtime.import") && modules.data?.includes("Downtime"));
  const blocked = preview?.rows.filter(row => row.blocked).length ?? 0;
  async function select(file?: File) {
    const current = ++request.current;
    fileRef.current = null;
    setStageError(""); setStagedBatch(""); setStageBusy(false);
    setPreview(undefined); setError(""); setPage(0); setBusy(false);
    if (!file) return;
    if (!/\.csv$/i.test(file.name) || file.size > PREVIEW_LIMIT) { setError(t("import.badFile")); return; }
    setBusy(true);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (current === request.current) { fileRef.current = file; setPreview(previewDowntimeCsv(text)); }
    } catch { if (current === request.current) setError(t("import.unreadable")); }
    finally { if (current === request.current) setBusy(false); }
  }
  async function stageBatch() {
    const file = fileRef.current;
    const current = request.current;
    if (!file || !preview || preview.errors.length || blocked || !mayStage || !tenant.data || stageLock.current) return;
    stageLock.current = true;
    setStageBusy(true); setStageError(""); setStagedBatch("");
    try {
      const hashBytes = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      const hash = Array.from(new Uint8Array(hashBytes), byte => byte.toString(16).padStart(2, "0")).join("");
      const result = await stageSyntheticDowntimeBatch(tenant.data, hash, preview);
      if (current === request.current) setStagedBatch(result.batch_id);
    } catch (failure) {
      if (current === request.current) setStageError(failure instanceof Error ? failure.message : t("import.stageFailed"));
    } finally { stageLock.current = false; if (current === request.current) setStageBusy(false); }
  }
  function downloadReport() {
    if (!preview) return;
    const url = URL.createObjectURL(new Blob([buildDowntimeReviewCsv(preview)], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = "downtime-preflight-review.csv";
    document.body.append(anchor); anchor.click(); anchor.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const label = (state: string) => t(`states.${state}`, { defaultValue: state });
  return <PageShell>
    <Breadcrumb items={[{ label: t("module"), href: "/downtime" }, { label: t("importCsv") }]} />
    <PageHeader title={t("import.title")} description={t("import.description")} actions={<Button variant="outline" asChild><Link to="/downtime">{t("import.back")}</Link></Button>} />
    <p className="text-sm font-medium">{t("import.pilot")}</p>
    <p className="text-sm text-muted-foreground">{t("import.scope")}</p>
    <Card><CardContent className="space-y-2 pt-6"><Label htmlFor="downtime-csv">{t("import.file")}</Label>
      <Input id="downtime-csv" type="file" accept=".csv,text/csv" disabled={stageBusy} onChange={e => void select(e.target.files?.[0])} />
    </CardContent></Card>
    {busy && <p role="status">{t("import.reading")}</p>}
    {error && <p role="alert">{error}</p>}
    {preview && <>
      {preview.errors.length > 0 && <div role="alert"><h2 className="font-semibold">{t("import.refused")}</h2><ul>{preview.errors.map((e, i) => <li key={i}>{e}</li>)}</ul></div>}
      <p role="status">{t("import.summary", { rows: preview.rows.length, issues: preview.rows.filter(r => r.issues.length).length,
        unresolved: preview.rows.filter(r => r.referenceChecks.some(c => c.status === "UNRESOLVED")).length, repeats: preview.rows.filter(r => r.duplicate).length })}</p>
      <Button variant="outline" onClick={downloadReport}>{t("import.report")}</Button>
      <div className="space-y-2 rounded-md border p-4">
        <p className="text-sm">{t("import.stageHelp")}</p>
        <Button variant="outline" disabled={!mayStage || !preview.rows.length || preview.errors.length > 0 || blocked > 0 || stageBusy || Boolean(stagedBatch)} onClick={() => void stageBatch()}>
          {stageBusy ? t("import.staging") : t("import.stage")}
        </Button>
        {blocked > 0 && <p className="text-sm text-destructive">{t("import.stageBlocked", { total: blocked })}</p>}
        {!mayStage && <p className="text-sm text-muted-foreground">{t("import.stageDenied")}</p>}
        {stageError && <p role="alert">{stageError}</p>}
        {stagedBatch && <p role="status">{t("import.staged", { batch: stagedBatch })}</p>}
      </div>
      <Table aria-label={t("import.table")} mobileColumns={[{ label: t("import.line") }, { label: t("import.identifier"), kind: "primary" }, { label: t("import.point") }, { label: t("import.period") }, { label: t("import.result"), wide: true }]}><TableHeader><TableRow><TableHead>{t("import.line")}</TableHead><TableHead>{t("import.identifier")}</TableHead><TableHead>{t("import.point")}</TableHead><TableHead>{t("import.period")}</TableHead><TableHead>{t("import.result")}</TableHead></TableRow></TableHeader>
        <TableBody>{preview.rows.slice(page * 50, (page + 1) * 50).map(r => <TableRow key={r.line}>
          <TableCell>{r.line}</TableCell><TableCell className="break-all">{r.values.source_event_id} / {r.values.source_revision}</TableCell>
          <TableCell>{r.values.point_ref}<br />{label(r.values.event_state)}</TableCell>
          <TableCell>{r.values.event_start_local}<br />{r.values.event_end_local || t("import.open")}</TableCell>
          <TableCell><ul>{r.issues.map((e, i) => <li key={i}>{e}</li>)}</ul>{r.duplicate && <p>{t("import.repeat")}</p>}{!r.issues.length && !r.duplicate && <p>{t("import.ok")}</p>}
            {r.referenceChecks.length > 0 && <details><summary>{t("import.references")}</summary><ul>{r.referenceChecks.map(c => <li key={c.field} className="break-words">{c.field}: {c.sourceValue} — {c.fixtureId ? t("import.matched", { fixture: c.fixtureId }) : t("import.unresolved")}</li>)}</ul></details>}
            <details><summary>{t("import.allFields")}</summary><dl>{Object.entries(r.values).map(([k, v]) => <div key={k}><dt className="font-medium">{k}</dt><dd className="break-all">{v || t("import.empty")}</dd></div>)}</dl></details>
          </TableCell></TableRow>)}</TableBody></Table>
      <div className="flex flex-wrap items-center gap-3"><Button variant="outline" disabled={page === 0} onClick={() => setPage(p => p - 1)}>{t("previous")}</Button><span>{t("import.page", { page: page + 1, pages: Math.max(1, Math.ceil(preview.rows.length / 50)) })}</span><Button variant="outline" disabled={(page + 1) * 50 >= preview.rows.length} onClick={() => setPage(p => p + 1)}>{t("next")}</Button></div>
    </>}
  </PageShell>;
}
