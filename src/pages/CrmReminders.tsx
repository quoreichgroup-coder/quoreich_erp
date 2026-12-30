import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { TransactionTabsBar } from "@/components/TransactionTabsBar";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CheckCircle2, Clock, AlertTriangle } from "lucide-react";
import { useCrmLists, useCrmReminders, useCompleteActivity, useMyCrmRoles } from "@/hooks/use-crm-data";
import { actionTooltip } from "@/lib/crm-roles";
import { formatDateTime } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

type Bucket = "todo" | "overdue" | "done";

export default function CrmReminders() {
  useTranslation("crm");
  const perms = useMyCrmRoles();
  const { data: items = [], isLoading } = useCrmReminders();
  const complete = useCompleteActivity();
  const { label } = useCrmLists();
  const [tab, setTab] = useState<Bucket>("todo");

  const buckets = useMemo(() => {
    const now = Date.now();
    const todo: typeof items = [];
    const overdue: typeof items = [];
    const done: typeof items = [];
    for (const a of items) {
      if (a.completed_at) { done.push(a); continue; }
      const due = a.due_at ? new Date(a.due_at).getTime() : 0;
      if (due && due < now) overdue.push(a);
      else todo.push(a);
    }
    return { todo, overdue, done };
  }, [items]);

  function renderTable(rows: typeof items) {
    if (isLoading) return <div className="text-xs text-muted-foreground py-6 text-center">{tr("crm:shared.loading")}</div>;
    if (rows.length === 0) return <div className="text-xs text-muted-foreground py-6 text-center">{tr("crm:reminders.empty")}</div>;
    return (
      <div className="overflow-x-auto">
      <Table aria-label={tr("crm:reminders.table")} className="min-w-[640px]">
        <TableHeader>
          <TableRow>
            <TableHead className="text-[11px]">{tr("crm:reminders.due")}</TableHead>
            <TableHead className="text-[11px]">{tr("crm:reminders.subject")}</TableHead>
            <TableHead className="text-[11px]">{tr("crm:reminders.type")}</TableHead>
            <TableHead className="text-[11px]">{tr("crm:reminders.assignee")}</TableHead>
            <TableHead className="text-[11px]">{tr("crm:shared.status")}</TableHead>
            <TableHead className="text-[11px] w-32"></TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((a) => {
            const due = a.due_at ? new Date(a.due_at) : null;
            const isOverdue = due && !a.completed_at && due.getTime() < Date.now();
            return (
              <TableRow key={a.id} className="text-xs">
                <TableCell className="font-mono text-[10px]">
                  {due ? formatDateTime(due, undefined, undefined, true) : "—"}
                </TableCell>
                <TableCell>{a.subject}</TableCell>
                <TableCell><Badge variant="outline" className="text-[10px]">{label("activity_type", a.type)}</Badge></TableCell>
                <TableCell className="font-mono text-[10px]">
                  {a.assigned_to ? `${a.assigned_to.slice(0, 8)}…` : "—"}
                </TableCell>
                <TableCell>
                  {a.completed_at ? (
                    <Badge className="text-[10px] bg-success">{tr("crm:reminders.done")}</Badge>
                  ) : isOverdue ? (
                    <Badge variant="destructive" className="text-[10px]">{tr("crm:reminders.overdue")}</Badge>
                  ) : (
                    <Badge variant="secondary" className="text-[10px]">{tr("crm:reminders.todo")}</Badge>
                  )}
                </TableCell>
                <TableCell>
                  {!a.completed_at && (
                    <Button
                      size="sm" variant="outline" className="h-7 text-[10px]"
                      disabled={!perms.canEdit || complete.isPending}
                      title={actionTooltip(perms, "edit", tr("crm:reminders.mark_done"))}
                      onClick={() => complete.mutate(a.id)}
                    >
                      <CheckCircle2 className="w-3 h-3 mr-1" /> {tr("crm:reminders.done")}
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      </div>
    );
  }

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: tr("crm:shared.transactions") }, { label: tr("crm:reminders.breadcrumb") }]} />
        <TransactionTabsBar module="/crm" />
        <PageHeader title={tr("crm:reminders.title")} />
      <GuidanceBanner
          title={tr("crm:reminders.title")}
          description={tr("crm:reminders.description")}
        />

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <KpiCard icon={<Clock className="w-4 h-4 text-info" />} label={tr("crm:reminders.todo")} value={buckets.todo.length} />
          <KpiCard icon={<AlertTriangle className="w-4 h-4 text-destructive" />} label={tr("crm:reminders.overdue")} value={buckets.overdue.length} />
          <KpiCard icon={<CheckCircle2 className="w-4 h-4 text-success" />} label={tr("crm:reminders.done_plural")} value={buckets.done.length} />
        </div>

        <Card>
          <CardContent className="p-3">
            <Tabs value={tab} onValueChange={(v) => setTab(v as Bucket)}>
              <TabsList>
                <TabsTrigger value="todo" className="text-xs">{tr("crm:reminders.tab_todo", { n: buckets.todo.length })}</TabsTrigger>
                <TabsTrigger value="overdue" className="text-xs">{tr("crm:reminders.tab_overdue", { n: buckets.overdue.length })}</TabsTrigger>
                <TabsTrigger value="done" className="text-xs">{tr("crm:reminders.tab_done", { n: buckets.done.length })}</TabsTrigger>
              </TabsList>
              <TabsContent value="todo" className="mt-3">{renderTable(buckets.todo)}</TabsContent>
              <TabsContent value="overdue" className="mt-3">{renderTable(buckets.overdue)}</TabsContent>
              <TabsContent value="done" className="mt-3">{renderTable(buckets.done)}</TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}

function KpiCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <Card>
      <CardContent className="p-3 flex flex-wrap items-center justify-between">
        <div>
          <div className="text-[10px] text-muted-foreground uppercase tracking-wide">{label}</div>
          <div className="text-xl font-semibold">{value}</div>
        </div>
        {icon}
      </CardContent>
    </Card>
  );
}
