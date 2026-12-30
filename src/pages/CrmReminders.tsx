import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { LedgerList, text } from "@/components/ledger-grid";
import { ListSearch } from "@/components/ListSearch";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { TransactionTabsBar } from "@/components/TransactionTabsBar";
import { TeamMemberSelect } from "@/components/crm/TeamMemberSelect";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAddress } from "@/hooks/use-address";
import { useCompleteActivity, useCrmContacts, useCrmLists, useCrmOpportunities, useCrmReminders, useMemberName, useMyCrmRoles, type CrmActivity } from "@/hooks/use-crm-data";
import { bucketizeReminders, canCompleteReminder, type ReminderBucket } from "@/lib/crm-reminders";
import { actionTooltip } from "@/lib/crm-roles";
import { formatDateTime } from "@/lib/locale-format";
import { matchesText } from "@/lib/search-text";

const TABS: readonly ReminderBucket[] = ["todo", "overdue", "done"];
const when = (value: string | null) => (value ? formatDateTime(value, undefined, undefined, true) : "");

export default function CrmReminders() {
  const { t } = useTranslation("crm");
  const perms = useMyCrmRoles();
  const { data: items = [], isLoading } = useCrmReminders();
  const { data: opportunities = [] } = useCrmOpportunities();
  const { data: contacts = [] } = useCrmContacts();
  const complete = useCompleteActivity();
  const { label } = useCrmLists();
  const memberName = useMemberName();
  const [address, setAddress] = useAddress();
  const tab = TABS.find((x) => x === address.get("tab")) ?? "todo";
  const [search, setSearch] = useState("");
  const [assignee, setAssignee] = useState<string | null>(null);

  // Chaque rappel mène à son affaire, sinon à son contact.
  const links = useMemo(() => {
    const deals = new Map(opportunities.map((o) => [o.id, `${o.opportunity_number} · ${o.name}`]));
    const people = new Map(contacts.map((c) => [c.id, c.full_name]));
    return new Map(items.map((a) => {
      const deal = a.opportunity_id && deals.get(a.opportunity_id), person = a.contact_id && people.get(a.contact_id);
      return [a.id, deal ? { name: deal, to: `/crm/opportunities?opp=${a.opportunity_id}` } : person ? { name: person, to: `/crm/contacts?contact=${a.contact_id}` } : null];
    }));
  }, [items, opportunities, contacts]);
  const buckets = useMemo(() => bucketizeReminders(items as CrmActivity[]), [items]);
  const rows = buckets[tab].filter((a) => (!assignee || a.assigned_to === assignee) && matchesText(search, [a.subject, a.notes, links.get(a.id)?.name, memberName(a.assigned_to)]));

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: t("shared.transactions") }, { label: t("reminders.breadcrumb") }]} />
        <TransactionTabsBar module="/crm" />
        <PageHeader title={t("reminders.title")} />
        <GuidanceBanner title={t("reminders.title")} description={t("reminders.description")} />

        <Tabs value={tab} onValueChange={(next) => setAddress({ tab: next === "todo" ? null : next })}>
          <TabsList className="h-auto flex-wrap justify-start">
            {TABS.map((x) => <TabsTrigger key={x} value={x} className="text-xs">{t(`reminders.tab_${x}`, { n: buckets[x].length })}</TabsTrigger>)}
          </TabsList>
          <TabsContent value={tab}>
            <Card>
              <ListSearch value={search} onChange={setSearch} label={t("reminders.search")}>
                <TeamMemberSelect label={t("reminders.filter_assignee")} value={assignee} onChange={setAssignee} emptyLabel={t("reminders.all_assignees")} className="h-9 w-full text-xs sm:w-52" />
              </ListSearch>
              {isLoading ? <p className="py-6 text-center text-xs text-muted-foreground">{t("shared.loading")}</p>
                : <LedgerList<CrmActivity> key={tab} id={`crm-reminders-${tab}`} rows={rows} scope={`${search}|${assignee ?? ""}`} rowKey={(a) => a.id} rowTestId="crm-reminder-row" label={t("reminders.table")}
                  empty={t(buckets[tab].length ? "reminders.no_match" : "reminders.empty")}
                  columns={[
                    text("subject", t("reminders.subject"), (a) => a.subject, { kind: "primary", cellClassName: "font-medium [overflow-wrap:anywhere]" }),
                    { key: "due", label: t("reminders.due"), cellClassName: "tabular-nums md:whitespace-nowrap", text: (a) => when(a.due_at), sort: (a) => a.due_at,
                      cell: (a) => <span className={tab === "overdue" ? "text-destructive" : undefined}>{when(a.due_at) || "—"}</span> },
                    text("linked", t("reminders.linked"), (a) => links.get(a.id)?.name, {
                      cell: (a) => { const link = links.get(a.id); return link ? <Link to={link.to} className="text-primary underline-offset-2 hover:underline [overflow-wrap:anywhere]">{link.name}</Link> : "—"; } }),
                    { key: "type", label: t("reminders.type"), filter: "values", text: (a) => label("activity_type", a.type), cell: (a) => <Badge variant="outline">{label("activity_type", a.type)}</Badge> },
                    text("assignee", t("reminders.assignee"), (a) => memberName(a.assigned_to), { filter: "values" }),
                    tab === "done"
                      ? { key: "completed", label: t("reminders.completed_at"), cellClassName: "tabular-nums md:whitespace-nowrap", text: (a) => when(a.completed_at), sort: (a) => a.completed_at }
                      : { key: "actions", label: t("shared.action"), kind: "actions", pin: "end", cell: (a) => (
                        <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!canCompleteReminder(perms, a) || complete.isPending}
                          title={actionTooltip(perms, "edit", t("reminders.mark_done"))} aria-label={t("reminders.mark_done_named", { name: a.subject })} onClick={() => complete.mutate(a.id)}>
                          <CheckCircle2 aria-hidden className="mr-1 h-3.5 w-3.5" /> {t("reminders.mark_done")}
                        </Button>) },
                  ]} />}
            </Card>
          </TabsContent>
        </Tabs>
      </div>
    </PageShell>
  );
}
