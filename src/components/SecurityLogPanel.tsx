import { useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { ExportButtons } from "@/components/ExportButtons";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { isApiEnabled } from "@/api/client";
import { deviceName } from "@/lib/device";
import { formatDateTime } from "@/lib/locale-format";
import { securityLog, type LogKind, type SecurityEvent } from "@/lib/mfa";

const KINDS = ["all", "alerts", "changes"] as const;
const DETAILS = ["off", "on", "privileged", "everyone", "local", "global", "others", "device", "missing", "last_admin"];

/** Journal de sécurité de la société : lu du plus récent au plus ancien, page par page. */
export function SecurityLogPanel({ members }: { members: { user_id: string; name: string }[] }) {
  const { t } = useTranslation(["security", "common"]);
  const [kind, setKind] = useState<LogKind | "all">("all");
  const [member, setMember] = useState("all");
  const query = useInfiniteQuery({
    queryKey: ["security-log", kind, member], retry: false, initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => securityLog({ before: pageParam, kind: kind === "all" ? null : kind, userId: member === "all" ? null : member }),
    getNextPageParam: last => last.more ? last.rows[last.rows.length - 1].seq : undefined,
  });
  const detail = (e: SecurityEvent) => {
    if (!e.detail) return "";
    if (e.event === "idle_policy" && e.detail !== "off") return t("log.minutes", { count: Number(e.detail) });
    return DETAILS.includes(e.detail) ? t(`log.details.${e.detail}`) : e.detail;
  };
  const rows = (query.data?.pages.flatMap(p => p.rows) ?? []).map(e => ({
    seq: e.seq, date: formatDateTime(e.created_at), event: t(`log.events.${e.event}`), member: e.user_name || t("members.unnamed"),
    actor: e.actor_id ? e.actor_name || t("log.former") : "", origin: [deviceName(e.user_agent), e.ip].filter(Boolean).join(" · "), detail: detail(e),
  }));
  const columns = (["date", "event", "member", "actor", "origin", "detail"] as const).map(key => ({ key, header: t(`log.${key}`) }));
  return <Card><CardHeader><h2 className="text-lg font-semibold">{t("log.title")}</h2><CardDescription>{t(isApiEnabled() ? "log.description" : "log.description_cloud")}</CardDescription></CardHeader>
    <CardContent className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1"><Label htmlFor="log-kind">{t("log.kind")}</Label><Select value={kind} onValueChange={v => setKind(v as LogKind | "all")}>
          <SelectTrigger id="log-kind" className="w-52"><SelectValue /></SelectTrigger><SelectContent>{KINDS.map(k => <SelectItem key={k} value={k}>{t(`log.kinds.${k}`)}</SelectItem>)}</SelectContent></Select></div>
        {members.length > 0 && <div className="grid gap-1"><Label htmlFor="log-member">{t("log.member")}</Label><Select value={member} onValueChange={setMember}>
          <SelectTrigger id="log-member" className="w-56"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">{t("log.everyone")}</SelectItem>
            {members.map(m => <SelectItem key={m.user_id} value={m.user_id}>{m.name}</SelectItem>)}</SelectContent></Select></div>}
        <ExportButtons label={t("log.export")} rows={rows} columns={columns} filename="journal-securite" />
      </div>
      {query.isPending ? <p role="status" className="text-sm text-muted-foreground">{t("common:actions.loading_page")}</p>
        : query.isError && rows.length === 0 ? <div role="alert" className="space-y-2 text-sm"><p>{t("log.unavailable")}</p><Button variant="outline" onClick={() => void query.refetch()}>{t("common:actions.retry")}</Button></div>
          : rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("log.empty")}</p>
            : <><div className="overflow-x-auto"><Table aria-label={t("log.title")}><TableHeader><TableRow>{columns.map(c => <TableHead key={c.key}>{c.header}</TableHead>)}</TableRow></TableHeader>
              <TableBody>{rows.map(r => <TableRow key={r.seq}>{columns.map(c => <TableCell key={c.key} className={c.key === "date" ? "whitespace-nowrap" : undefined}>{r[c.key]}</TableCell>)}</TableRow>)}</TableBody></Table></div>
              {query.hasNextPage && <Button variant="outline" className="min-h-11" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{t("log.more")}</Button>}</>}
    </CardContent></Card>;
}
