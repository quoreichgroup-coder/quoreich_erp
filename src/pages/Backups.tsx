import { useTranslation } from "react-i18next";
import { useState } from "react";
import { DatabaseBackup } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useBackups, useCancelBackup, useDecideLoad, useRequestDump, useRequestLoad } from "@/hooks/use-backups";
import { moduleCan, useMyAccess } from "@/hooks/use-my-access";
import { formatDateTime, formatNumber } from "@/lib/locale-format";
import { activeRequest, formatSize, KIND_LABELS, STATUS_LABELS, type BackupArchive, type BackupRequest } from "@/lib/backups";

type Action = { type: "dump" } | { type: "load"; archive: BackupArchive } | { type: "decide"; request: BackupRequest; approve: boolean };

export default function Backups() {
  const { t } = useTranslation("platform");
  const { data, error, isPending, refetch } = useBackups();
  const can = moduleCan(useMyAccess().data, "backups");
  const cancel = useCancelBackup();
  const [action, setAction] = useState<Action | null>(null);
  const busy = Boolean(activeRequest(data));
  const blocked = !data?.service_available || busy;
  const reasonBlocked = !data?.service_available ? t("backups.service_not_responding") : busy ? t("backups.already_running") : undefined;
  const archiveDate = (id: string | null) => data?.archives.find((a) => a.id === id)?.created_at;

  return (
    <PageShell>
      <PageHeader className="mb-4" title={t("backups.title")} description={t("backups.description")}
        actions={can("run") && <Button onClick={() => setAction({ type: "dump" })} disabled={blocked} title={reasonBlocked}>
          <DatabaseBackup className="mr-2 h-4 w-4" />{t("backups.back_up_company")}</Button>} />
      {error && <Alert variant="destructive" className="mb-4"><AlertTitle>{t("backups.read_error")}</AlertTitle>
        <AlertDescription>{error.message} <Button variant="outline" size="sm" onClick={() => refetch()}>{t("common:actions.retry")}</Button></AlertDescription></Alert>}
      {isPending && <p className="text-sm text-muted-foreground">{t("common:actions.loading_page")}</p>}
      {data && <div className="space-y-4">
        {!data.service_available && <Alert><AlertTitle>{t("backups.service_missing")}</AlertTitle>
          <AlertDescription>{t("backups.service_missing_help")}</AlertDescription></Alert>}
        {data.full_backup_failing && <Alert variant="destructive"><AlertTitle>{t("backups.full_backup_failing")}</AlertTitle>
          <AlertDescription>{t("backups.full_backup_failing_help")}</AlertDescription></Alert>}
        <p className="text-sm text-muted-foreground" data-testid="backup-last-full">
          {t("backups.last_full")} {data.last_full_backup ? formatDateTime(data.last_full_backup) : t("backups.none_by_service")}</p>

        <Card>
          <CardHeader><CardTitle className="text-base">{t("backups.archives")}</CardTitle>
            <CardDescription>{t("backups.archives_help")}</CardDescription></CardHeader>
          <CardContent>
            <Table aria-label={t("backups.archives")}>
              <TableHeader><TableRow><TableHead>{t("backups.date")}</TableHead><TableHead>{t("backups.version")}</TableHead><TableHead className="text-right">{t("backups.rows")}</TableHead>
                <TableHead>{t("backups.files")}</TableHead><TableHead className="text-right">{t("backups.size")}</TableHead><TableHead><span className="sr-only">{t("backups.actions")}</span></TableHead></TableRow></TableHeader>
              <TableBody>
                {data.archives.map((a) => <TableRow key={a.id} data-testid="backup-archive-row">
                  <TableCell title={a.file_name}>{formatDateTime(a.created_at)}</TableCell><TableCell>{a.schema_version}</TableCell>
                  <TableCell className="text-right">{formatNumber(a.row_count)}</TableCell>
                  <TableCell>{a.file_count}{a.missing_files > 0 && <Badge variant="outline" className="ml-2">{t("backups.missing_files", { missing_files: a.missing_files })}</Badge>}</TableCell>
                  <TableCell className="text-right">{formatSize(a.size_bytes)}</TableCell>
                  <TableCell className="text-right">{can("load") && <Button size="sm" variant="outline" disabled={blocked} title={reasonBlocked}
                    onClick={() => setAction({ type: "load", archive: a })}>{t("backups.reload")}</Button>}</TableCell>
                </TableRow>)}
                {data.archives.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{t("backups.no_archive")}</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">{t("backups.requests")}</CardTitle></CardHeader>
          <CardContent>
            <Table aria-label={t("backups.requests_table")}>
              <TableHeader><TableRow><TableHead>{t("backups.date")}</TableHead><TableHead>{t("backups.operation")}</TableHead><TableHead>{t("backups.reason")}</TableHead><TableHead>{t("backups.requester")}</TableHead>
                <TableHead>{t("backups.decision")}</TableHead><TableHead>{t("backups.state")}</TableHead><TableHead><span className="sr-only">{t("backups.actions")}</span></TableHead></TableRow></TableHeader>
              <TableBody>
                {data.requests.map((r) => {
                  const archived = archiveDate(r.archive_id);
                  return <TableRow key={r.id} data-testid="backup-request-row">
                    <TableCell>{formatDateTime(r.requested_at)}</TableCell>
                    <TableCell>{KIND_LABELS[r.kind]}{archived && <div className="text-xs text-muted-foreground">{t("backups.archive_of", { archived: formatDateTime(archived) })}</div>}</TableCell>
                    <TableCell className="break-words">{r.reason}</TableCell><TableCell>{r.requested_by_name}</TableCell>
                    <TableCell>{r.decided_by_name ?? "—"}{r.decision_comment && <div className="text-xs text-muted-foreground">{r.decision_comment}</div>}</TableCell>
                    <TableCell><Badge variant={r.status === "failed" ? "destructive" : "outline"}>{STATUS_LABELS[r.status]}</Badge>
                      {r.message && <details className="mt-1 text-xs"><summary className="cursor-pointer">{t("backups.detail")}</summary><p className="whitespace-pre-wrap break-words">{r.message}</p></details>}</TableCell>
                    <TableCell><div className="flex flex-wrap justify-end gap-2">
                      {r.status === "pending_approval" && !r.mine && can("load") && <>
                        <Button size="sm" onClick={() => setAction({ type: "decide", request: r, approve: true })}>{t("backups.approve")}</Button>
                        <Button size="sm" variant="outline" onClick={() => setAction({ type: "decide", request: r, approve: false })}>{t("backups.reject")}</Button></>}
                      {r.mine && ["pending_approval", "queued"].includes(r.status) && <Button size="sm" variant="outline" disabled={cancel.isPending}
                        onClick={() => cancel.mutate({ id: r.id })}>{t("backups.cancel_request")}</Button>}
                    </div></TableCell>
                  </TableRow>;
                })}
                {data.requests.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">{t("backups.no_request")}</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>}
      {action && <ActionDialog action={action} onClose={() => setAction(null)} />}
    </PageShell>
  );
}

function ActionDialog({ action, onClose }: { action: Action; onClose: () => void }) {
  const { t } = useTranslation("platform");
  const [reason, setReason] = useState("");
  const [companyName, setCompanyName] = useState("");
  const dump = useRequestDump();
  const load = useRequestLoad();
  const decide = useDecideLoad();
  const pending = dump.isPending || load.isPending || decide.isPending;
  const done = { onSuccess: onClose };
  const approve = action.type === "decide" && action.approve;
  const title = action.type === "dump" ? t("backups.back_up_company") : action.type === "load" ? t("backups.reload_company") : approve ? t("backups.approve_reload") : t("backups.reject_reload");
  const replaces = action.type === "load" || approve;
  const ready = (approve || reason.trim() !== "") && (action.type !== "load" || companyName !== "");
  const submit = () => {
    if (action.type === "dump") dump.mutate({ reason }, done);
    else if (action.type === "load") load.mutate({ archiveId: action.archive.id, companyName, reason }, done);
    else decide.mutate({ id: action.request.id, approve: action.approve, comment: reason }, done);
  };
  return <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
    <DialogContent>
      <form onSubmit={(e) => { e.preventDefault(); if (ready && !pending) submit(); }} className="space-y-4">
        <DialogHeader><DialogTitle>{title}</DialogTitle>
          <DialogDescription>{replaces
            ? t("backups.replace_warning")
            : action.type === "dump" ? t("backups.dump_help")
              : t("backups.reject_help")}</DialogDescription></DialogHeader>
        {action.type === "load" && <div><Label htmlFor="backup-company">{t("backups.company_name")}</Label>
          <Input id="backup-company" autoComplete="off" value={companyName} onChange={(e) => setCompanyName(e.target.value)} /></div>}
        <div><Label htmlFor="backup-reason">{approve ? t("backups.comment") : t("backups.reason_required")}</Label>
          <Input id="backup-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <DialogFooter><Button type="button" variant="outline" onClick={onClose}>{t("common:decision.close")}</Button>
          <Button type="submit" variant={replaces ? "destructive" : "default"} disabled={!ready || pending}>{action.type === "load" ? t("backups.request_reload") : title}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
