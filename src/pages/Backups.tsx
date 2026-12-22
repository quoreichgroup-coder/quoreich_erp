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
import { activeRequest, formatSize, KIND_LABELS, STATUS_LABELS, type BackupArchive, type BackupRequest } from "@/lib/backups";

const dateTime = (iso: string) => new Date(iso).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

type Action = { type: "dump" } | { type: "load"; archive: BackupArchive } | { type: "decide"; request: BackupRequest; approve: boolean };

export default function Backups() {
  const { data, error, isPending, refetch } = useBackups();
  const can = moduleCan(useMyAccess().data, "backups");
  const cancel = useCancelBackup();
  const [action, setAction] = useState<Action | null>(null);
  const busy = Boolean(activeRequest(data));
  const blocked = !data?.service_available || busy;
  const reasonBlocked = !data?.service_available ? "Le service de sauvegarde ne répond pas" : busy ? "Une demande est déjà en cours" : undefined;
  const archiveDate = (id: string | null) => data?.archives.find((a) => a.id === id)?.created_at;

  return (
    <PageShell>
      <PageHeader className="mb-4" title="Sauvegardes" description="Sauvegarder la société, ou la ramener à l'état d'une sauvegarde."
        actions={can("run") && <Button onClick={() => setAction({ type: "dump" })} disabled={blocked} title={reasonBlocked}>
          <DatabaseBackup className="mr-2 h-4 w-4" />Sauvegarder la société</Button>} />
      {error && <Alert variant="destructive" className="mb-4"><AlertTitle>Lecture impossible</AlertTitle>
        <AlertDescription>{error.message} <Button variant="outline" size="sm" onClick={() => refetch()}>Réessayer</Button></AlertDescription></Alert>}
      {isPending && <p className="text-sm text-muted-foreground">Chargement…</p>}
      {data && <div className="space-y-4">
        {!data.service_available && <Alert><AlertTitle>Service de sauvegarde absent</AlertTitle>
          <AlertDescription>Ce service existe seulement sur site : vérifiez qu'il est démarré. Dans le nuage, les sauvegardes sont faites par l'hébergeur.</AlertDescription></Alert>}
        {data.full_backup_failing && <Alert variant="destructive"><AlertTitle>La sauvegarde complète automatique échoue</AlertTitle>
          <AlertDescription>Prévenez l'exploitant : le détail est dans le journal du service.</AlertDescription></Alert>}
        <p className="text-sm text-muted-foreground" data-testid="backup-last-full">
          Dernière sauvegarde complète de la base : {data.last_full_backup ? dateTime(data.last_full_backup) : "aucune par ce service"}</p>

        <Card>
          <CardHeader><CardTitle className="text-base">Archives de la société</CardTitle>
            <CardDescription>Recharger une archive remplace toutes les données actuelles de la société. Une autre personne doit l'approuver.</CardDescription></CardHeader>
          <CardContent>
            <Table aria-label="Archives de la société">
              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Version</TableHead><TableHead className="text-right">Lignes</TableHead>
                <TableHead>Fichiers joints</TableHead><TableHead className="text-right">Taille</TableHead><TableHead><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
              <TableBody>
                {data.archives.map((a) => <TableRow key={a.id} data-testid="backup-archive-row">
                  <TableCell title={a.file_name}>{dateTime(a.created_at)}</TableCell><TableCell>{a.schema_version}</TableCell>
                  <TableCell className="text-right">{a.row_count.toLocaleString("fr-FR")}</TableCell>
                  <TableCell>{a.file_count}{a.missing_files > 0 && <Badge variant="outline" className="ml-2">{a.missing_files} absent(s)</Badge>}</TableCell>
                  <TableCell className="text-right">{formatSize(a.size_bytes)}</TableCell>
                  <TableCell className="text-right">{can("load") && <Button size="sm" variant="outline" disabled={blocked} title={reasonBlocked}
                    onClick={() => setAction({ type: "load", archive: a })}>Recharger</Button>}</TableCell>
                </TableRow>)}
                {data.archives.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">Aucune archive</TableCell></TableRow>}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Demandes</CardTitle></CardHeader>
          <CardContent>
            <Table aria-label="Demandes de sauvegarde et de rechargement">
              <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Opération</TableHead><TableHead>Motif</TableHead><TableHead>Demandeur</TableHead>
                <TableHead>Décision</TableHead><TableHead>État</TableHead><TableHead><span className="sr-only">Actions</span></TableHead></TableRow></TableHeader>
              <TableBody>
                {data.requests.map((r) => {
                  const archived = archiveDate(r.archive_id);
                  return <TableRow key={r.id} data-testid="backup-request-row">
                    <TableCell>{dateTime(r.requested_at)}</TableCell>
                    <TableCell>{KIND_LABELS[r.kind]}{archived && <div className="text-xs text-muted-foreground">archive du {dateTime(archived)}</div>}</TableCell>
                    <TableCell className="break-words">{r.reason}</TableCell><TableCell>{r.requested_by_name}</TableCell>
                    <TableCell>{r.decided_by_name ?? "—"}{r.decision_comment && <div className="text-xs text-muted-foreground">{r.decision_comment}</div>}</TableCell>
                    <TableCell><Badge variant={r.status === "failed" ? "destructive" : "outline"}>{STATUS_LABELS[r.status]}</Badge>
                      {r.message && <details className="mt-1 text-xs"><summary className="cursor-pointer">Détail</summary><p className="whitespace-pre-wrap break-words">{r.message}</p></details>}</TableCell>
                    <TableCell><div className="flex flex-wrap justify-end gap-2">
                      {r.status === "pending_approval" && !r.mine && can("load") && <>
                        <Button size="sm" onClick={() => setAction({ type: "decide", request: r, approve: true })}>Approuver</Button>
                        <Button size="sm" variant="outline" onClick={() => setAction({ type: "decide", request: r, approve: false })}>Refuser</Button></>}
                      {r.mine && ["pending_approval", "queued"].includes(r.status) && <Button size="sm" variant="outline" disabled={cancel.isPending}
                        onClick={() => cancel.mutate({ id: r.id })}>Annuler la demande</Button>}
                    </div></TableCell>
                  </TableRow>;
                })}
                {data.requests.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">Aucune demande</TableCell></TableRow>}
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
  const [reason, setReason] = useState("");
  const [companyName, setCompanyName] = useState("");
  const dump = useRequestDump();
  const load = useRequestLoad();
  const decide = useDecideLoad();
  const pending = dump.isPending || load.isPending || decide.isPending;
  const done = { onSuccess: onClose };
  const approve = action.type === "decide" && action.approve;
  const title = action.type === "dump" ? "Sauvegarder la société" : action.type === "load" ? "Recharger la société" : approve ? "Approuver le rechargement" : "Refuser le rechargement";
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
            ? "Toutes les données saisies depuis cette archive seront perdues dans la société. Prévenez les utilisateurs : ils ne doivent rien saisir pendant l'opération. La base entière est sauvegardée juste avant."
            : action.type === "dump" ? "L'archive contient toutes les données de la société et ses fichiers joints. Elle reste sur le serveur."
              : "La demande sera close, rien ne change dans la société."}</DialogDescription></DialogHeader>
        {action.type === "load" && <div><Label htmlFor="backup-company">Nom exact de la société *</Label>
          <Input id="backup-company" autoComplete="off" value={companyName} onChange={(e) => setCompanyName(e.target.value)} /></div>}
        <div><Label htmlFor="backup-reason">{approve ? "Commentaire" : "Motif *"}</Label>
          <Input id="backup-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Fermer</Button>
          <Button type="submit" variant={replaces ? "destructive" : "default"} disabled={!ready || pending}>{action.type === "load" ? "Demander le rechargement" : title}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
