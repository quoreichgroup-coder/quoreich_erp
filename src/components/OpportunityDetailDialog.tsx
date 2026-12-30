import { appConfirm, appPrompt } from "@/lib/app-dialogs";
import { useState, useMemo, type RefObject } from "react";
import { Dialog, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { SidePanelContent } from "@/components/ui/side-panel";
import { useLeave } from "@/hooks/use-leave";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CalendarClock, MessageSquare, Plus, Trash2, CheckCircle2, Download, ArrowRight, Lock, RotateCcw } from "lucide-react";
import {
  useCrmOpportunities, useCrmContacts, useCrmCustomers, useCrmActivities,
  useUpsertOpportunity, type OpportunityInput, useCreateActivity, useDeleteOpportunity,
  useMyCrmRoles, useCrmLists, useCrmSettings, useReopenOpportunity, useConvertQuoteToSo, useQuoteForOpportunity, useLogCrmExport,
} from "@/hooks/use-crm-data";
import { CrmConversionLinkReview } from "@/components/CrmConversionLinkReview";
import { CrmQuoteForm } from "@/components/crm/CrmQuoteForm";
import { TeamMemberSelect } from "@/components/crm/TeamMemberSelect";
import { useMySalesRoles } from "@/hooks/use-sales-data";
import { toast } from "sonner";
import { actionTooltip, opportunityAmount } from "@/lib/crm-roles";
import { isClosedStage } from "@/lib/crm-lists";
import { exportQuotePdf, exportQuoteCsv, type QuoteExportData } from "@/lib/crm-quote-export";
import { formatDateTime } from "@/lib/locale-format";
import { Trans, useTranslation } from "react-i18next";
import { tr } from "@/i18n";



type Props = {
  opportunityId: string | null;
  open: boolean;
  onClose: () => void;
  /** Où rendre le focus à la fermeture quand la fiche a été ouverte par son adresse. */
  returnFocusRef?: RefObject<HTMLElement | null>;
};

export default function OpportunityDetailDialog(props: Props) {
  // Une saisie commencée sur une affaire ne passe jamais à la suivante.
  return <OpportunityDetail key={props.opportunityId ?? "none"} {...props} />;
}

function OpportunityDetail({ opportunityId, open, onClose, returnFocusRef }: Props) {
  useTranslation("crm");
  const perms = useMyCrmRoles();
  const salesPerms = useMySalesRoles();
  const { data: opps = [] } = useCrmOpportunities();
  const { data: contacts = [] } = useCrmContacts();
  const { data: activities = [] } = useCrmActivities(opportunityId);

  const opp = useMemo(() => opps.find((o) => o.id === opportunityId) ?? null, [opps, opportunityId]);
  const contact = useMemo(() => contacts.find((c) => c.id === opp?.contact_id), [contacts, opp]);

  const upsert = useUpsertOpportunity();
  const del = useDeleteOpportunity();
  const createActivity = useCreateActivity();
  const reopen = useReopenOpportunity();
  const { data: settings } = useCrmSettings();
  const { label, options, openStages, probability } = useCrmLists();

  const { data: customers = [] } = useCrmCustomers(open);

  const [tab, setTab] = useState("details");
  const [draft, setDraft] = useState<OpportunityInput>({});
  const [newActivity, setNewActivity] = useState<{ subject: string; type: string; notes: string; dueAt: string }>({ subject: "", type: "", notes: "", dueAt: "" });
  const activityTypes = options("activity_type");
  const activityType = newActivity.type || activityTypes[0]?.value || "";
  const [chosenReopen, setReopenStage] = useState("");
  const reopenStage = chosenReopen || openStages().at(-1)?.value || "";

  const [quoteTyped, setQuoteTyped] = useState(false);
  // Une valeur enregistrée n'est plus à perdre : seule une saisie en cours fait demander avant de fermer.
  const dirty = Object.keys(draft).length > 0 || Boolean(newActivity.subject || newActivity.notes || newActivity.dueAt) || (quoteTyped && !opp?.converted_quotation_id);
  const leave = useLeave(dirty);

  const convertSo = useConvertQuoteToSo();
  const logExport = useLogCrmExport();
  const { data: quoteBundle } = useQuoteForOpportunity(opp?.conversion_link_verified ? opp.id : null);

  const current = { ...opp, ...draft } as NonNullable<typeof opp>;

  function handleSave() {
    if (!opp || !perms.canEdit) return;
    upsert.mutate({ id: opp.id, ...draft }, {
      onSuccess: () => setDraft({}),
    });
  }

  function handleAddActivity() {
    if (!opp || !newActivity.subject.trim() || !activityType || !perms.canCreate) return;
    createActivity.mutate({
      opportunity_id: opp.id,
      contact_id: opp.contact_id ?? null,
      type: activityType,
      subject: newActivity.subject.trim(),
      notes: newActivity.notes || null,
      due_at: newActivity.dueAt ? new Date(newActivity.dueAt).toISOString() : null,
    }, {
      onSuccess: () => setNewActivity({ subject: "", type: "", notes: "", dueAt: "" }),
    });
  }

  async function handleReopen() {
    if (!opp) return;
    const reason = (await appPrompt(tr("crm:detail.reopen_reason")))?.trim();
    if (reason) reopen.mutate({ id: opp.id, stage: reopenStage, reason });
  }

  async function handleDelete() {
    if (!opp || !perms.canDelete) return;
    if (!(await appConfirm(tr("crm:detail.confirm_delete")))) return;
    del.mutate(opp.id, { onSuccess: onClose });
  }

  if (!opp) return null;

  // Mêmes règles que la base (V621) : affaire close verrouillée ; chiffrée, son montant vient du devis.
  const closed = isClosedStage(opp.stage);
  const locked = !perms.canEdit || closed;
  const quoted = Boolean(opp.converted_quotation_id);
  const needsReason = draft.stage === "lost" && (settings?.lost_reason_required ?? true) && !current.lost_reason_code;
  const numberOrNull = (value: string) => value === "" ? null : Number(value);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <SidePanelContent returnFocusRef={returnFocusRef} size="document" readOnly={!dirty}>
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 text-left text-base">
            {opp.name}
            <Badge variant="outline" className="font-mono text-[10px]">{opp.opportunity_number}</Badge>
            <Badge variant="outline" className="text-[10px]">{label("stage", opp.stage)}</Badge>
            <Badge variant="secondary" className="text-[10px]">{opportunityAmount(opp)} {opp.currency}</Badge>
            {opp.conversion_link_verified && <Badge className="text-[10px] bg-success">{tr("crm:opportunities.quote_done")}</Badge>}

          </DialogTitle>
        </DialogHeader>

        <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)}>
          <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1">
            <TabsTrigger value="details" className="text-xs">{tr("crm:detail.details")}</TabsTrigger>
            <TabsTrigger value="activities" className="text-xs">{tr("crm:detail.activities")}</TabsTrigger>
            <TabsTrigger value="assign" className="text-xs">{tr("crm:detail.assignment")}</TabsTrigger>
            <TabsTrigger value="conversion" className="text-xs">{tr("crm:detail.conversion")}</TabsTrigger>
          </TabsList>


          <TabsContent value="details" className="space-y-2 text-xs">
            {closed && (
              <div className="space-y-2 rounded border border-border bg-muted/40 p-2" data-testid="crm-closed-notice">
                <p className="flex items-start gap-1.5"><Lock className="mt-0.5 h-3 w-3 shrink-0" />
                  <span>{tr("crm:detail.closed_notice", { stage: label("stage", opp.stage), date: opp.closed_at ? formatDateTime(opp.closed_at, undefined, undefined, true) : "—" })}
                    {(opp.lost_reason_code || opp.lost_reason) && <span className="block">{tr("crm:detail.lost_reason_value", { reason: [label("lost_reason", opp.lost_reason_code), opp.lost_reason].filter(Boolean).join(" — ") })}</span>}</span>
                </p>
                {perms.canConvert && (
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <Select value={reopenStage} onValueChange={setReopenStage}>
                      <SelectTrigger aria-label={tr("crm:detail.reopen_stage")} className="h-8 text-xs sm:w-44"><SelectValue /></SelectTrigger>
                      <SelectContent>{openStages().map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}</SelectContent>
                    </Select>
                    <Button size="sm" variant="outline" className="h-8 text-xs" onClick={handleReopen} disabled={reopen.isPending}>
                      <RotateCcw className="mr-1 h-3.5 w-3.5" /> {tr("crm:detail.reopen")}
                    </Button>
                  </div>
                )}
              </div>
            )}
            {!closed && quoted && <p className="text-[11px] text-muted-foreground" data-testid="crm-quoted-notice">{tr("crm:detail.quoted_notice")}</p>}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label={tr("crm:shared.name")}><Input value={current.name} onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))} className="h-8 text-xs" disabled={locked} /></Field>
              <Field label={tr("crm:detail.contact")}>
                <Select value={current.contact_id ?? ""} onValueChange={(v) => setDraft((d) => ({ ...d, contact_id: v || null }))} disabled={locked}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                  <SelectContent>
                    {contacts.map((c) => <SelectItem key={c.id} value={c.id}>{c.full_name}{c.company ? ` · ${c.company}` : ""}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Field label={tr("crm:shared.stage")}>
                <Select
                  value={current.stage}
                  onValueChange={(v) => setDraft((d) => ({ ...d, stage: v, probability: probability(v) ?? undefined, ...(v === "lost" ? {} : { lost_reason: undefined, lost_reason_code: undefined }) }))}
                  disabled={locked}
                >
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {options("stage", opp.stage).map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Field>
              <Field label={`${tr("crm:shared.amount")} (${opp.currency})`}>
                <Input
                  type={opp.amount_visible ? "number" : "text"} min={0} step="any"
                  value={opp.amount_visible ? current.amount ?? "" : opportunityAmount(opp)}
                  onChange={(e) => setDraft((d) => ({ ...d, amount: numberOrNull(e.target.value) }))}
                  className="h-8 text-xs"
                  disabled={locked || quoted || !opp.amount_visible}
                />
              </Field>
              <Field label={tr("crm:shared.probability_pct")}>
                <Input
                  type="number" min={0} max={100}
                  value={current.probability ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, probability: numberOrNull(e.target.value) ?? undefined }))}
                  className="h-8 text-xs"
                  disabled={locked}
                />
              </Field>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Field label={tr("crm:shared.expected_close")}>
                <Input
                  type="date"
                  value={current.expected_close_date ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, expected_close_date: e.target.value || null }))}
                  className="h-8 text-xs"
                  disabled={locked}
                />
              </Field>
              <Field label={tr("crm:shared.status")}>
                <Select value={current.status} onValueChange={(v) => setDraft((d) => ({ ...d, status: v }))} disabled={locked}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="open">{tr("crm:detail.status_open")}</SelectItem>
                    <SelectItem value="paused">{tr("crm:detail.status_paused")}</SelectItem>
                    {current.status === "closed" && <SelectItem value="closed">{tr("crm:detail.status_closed")}</SelectItem>}
                    <SelectItem value="archived">{tr("crm:opportunities.archived")}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            {!closed && current.stage === "lost" && (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Field label={tr("crm:detail.lost_reason")}>
                  <Select value={current.lost_reason_code ?? ""} onValueChange={(v) => setDraft((d) => ({ ...d, lost_reason_code: v }))} disabled={locked}>
                    <SelectTrigger aria-label={tr("crm:detail.lost_reason")} aria-invalid={needsReason} className="h-8 text-xs"><SelectValue placeholder="—" /></SelectTrigger>
                    <SelectContent>{options("lost_reason", current.lost_reason_code).map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
                <Field label={tr("crm:detail.lost_detail")}>
                  <Input value={current.lost_reason ?? ""} maxLength={500} onChange={(e) => setDraft((d) => ({ ...d, lost_reason: e.target.value }))} className="h-8 text-xs" disabled={locked} />
                </Field>
              </div>
            )}
            <Field label={tr("crm:shared.notes")}><Textarea value={current.notes ?? ""} onChange={(e) => setDraft((d) => ({ ...d, notes: e.target.value }))} rows={3} className="text-xs" disabled={locked} /></Field>
          </TabsContent>

          <TabsContent value="activities" className="space-y-2 text-xs">
            <div className="border rounded p-2 space-y-1.5">
              <Label className="text-[11px]">{tr("crm:detail.new_activity")}</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Select value={activityType} onValueChange={(v) => setNewActivity((a) => ({ ...a, type: v }))}>
                  <SelectTrigger aria-label={tr("crm:detail.new_activity_type")} className="h-8 text-xs w-32"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {activityTypes.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Input aria-label={tr("crm:detail.subject")}
                  placeholder={tr("crm:detail.subject")}
                  value={newActivity.subject}
                  onChange={(e) => setNewActivity((a) => ({ ...a, subject: e.target.value }))}
                  className="h-8 text-xs"
                />
                <Button size="sm" className="h-8 text-xs" disabled={!perms.canCreate || !newActivity.subject.trim()} onClick={handleAddActivity}>
                  <Plus className="w-3.5 h-3.5 mr-1" /> {tr("crm:detail.add")}
                </Button>
              </div>
              <Field label={tr("crm:detail.reminder_due")}>
                <Input
                  type="datetime-local"
                  value={newActivity.dueAt}
                  onChange={(e) => setNewActivity((a) => ({ ...a, dueAt: e.target.value }))}
                  className="h-8 text-xs"
                  disabled={!perms.canCreate}
                />
              </Field>
              <Textarea aria-label={tr("crm:detail.notes_optional")}
                placeholder={tr("crm:detail.notes_optional")}
                value={newActivity.notes}
                onChange={(e) => setNewActivity((a) => ({ ...a, notes: e.target.value }))}
                rows={2}
                className="text-xs"
              />
            </div>

            <div className="space-y-2">
              {activities.length === 0 ? (
                <p className="text-[11px] text-muted-foreground text-center py-4">{tr("crm:detail.no_activity")}</p>
              ) : activities.map((a) => (
                <div key={a.id} className="border-l-2 border-primary/40 pl-2 py-1">
                  <div className="flex items-center gap-2 text-[11px]">
                    {a.type === "stage_change" ? <CalendarClock className="w-3 h-3 text-warning" /> : <MessageSquare className="w-3 h-3 text-muted-foreground" />}
                    <span className="font-medium">{a.subject}</span>
                    <Badge variant="outline" className="text-[9px]">{label("activity_type", a.type)}</Badge>
                    <span className="ml-auto text-muted-foreground text-[10px]">{formatDateTime(a.created_at, undefined, undefined, true)}</span>
                  </div>
                  {a.notes && <p className="text-[11px] text-muted-foreground mt-1">{a.notes}</p>}
                </div>
              ))}
            </div>
          </TabsContent>

          <TabsContent value="assign" className="space-y-2 text-xs">
            <Field label={tr("crm:detail.owner")}>
              <TeamMemberSelect
                label={tr("crm:detail.owner")}
                value={current.owner_id ?? null}
                onChange={(owner_id) => setDraft((d) => ({ ...d, owner_id }))}
                emptyLabel={tr("crm:team.nobody")}
                className="h-8 text-xs"
                disabled={locked || !opp.amount_visible}
              />
            </Field>
            {!closed && !opp.amount_visible && <p className="text-[11px] text-muted-foreground">{tr("crm:detail.reassign_right")}</p>}
            <p className="text-[11px] text-muted-foreground">
              {contact ? tr("crm:detail.linked_contact", { name: contact.full_name, email: contact.email ?? "—" }) : tr("crm:detail.no_linked_contact")}
            </p>
            {contact && <Button type="button" variant="link" size="sm" className="h-8 px-0 text-xs max-md:min-h-11" onClick={() => void leave(`/crm/contacts?contact=${contact.id}`)}>{tr("crm:detail.open_contact")}</Button>}
          </TabsContent>

          <TabsContent value="conversion" className="space-y-3 text-xs">
            {/* Étape 1 : opportunité → devis */}
            <section className="border rounded p-3 space-y-2" onInput={() => setQuoteTyped(true)}>
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="text-[10px]">{tr("crm:detail.step_1")}</Badge>
                <span className="font-medium">{tr("crm:detail.to_quote")}</span>
                {opp.conversion_link_verified && <CheckCircle2 className="w-3.5 h-3.5 text-success" />}
              </div>
              {opp.converted_quotation_id && !opp.conversion_link_verified ? (
                <CrmConversionLinkReview opportunityId={opp.id} quoteId={opp.converted_quotation_id} />
              ) : opp.conversion_link_verified ? (
                <p className="text-[11px] text-muted-foreground">
                  <Trans i18nKey="crm:detail.quote_created" values={{ number: quoteBundle?.quote?.quote_number ?? "", status: quoteBundle?.quote?.status ?? "—" }} components={{ b: <strong /> }} />
                </p>
              ) : opp.stage === "lost" || opp.status === "archived" ? (
                <p className="text-[11px] text-muted-foreground">{tr("crm:detail.not_convertible")}</p>
              ) : !perms.canConvert ? (
                <p className="text-[11px] text-warning">{tr("crm:detail.convert_right")}</p>
              ) : settings === undefined ? (
                <p className="text-[11px] text-muted-foreground">{tr("crm:shared.loading")}</p>
              ) : (
                <CrmQuoteForm key={`${opp.currency}-${opp.amount}-${contact?.customer_id ?? ""}`} opportunity={opp} contactCustomerId={contact?.customer_id ?? null} customers={customers} validityDays={settings?.quote_validity_days ?? 30} />
              )}
            </section>

            {/* Étape 2 : devis → bon de commande */}
            <section className="border rounded p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="text-[10px]">{tr("crm:detail.step_2")}</Badge>
                <span className="font-medium">{tr("crm:detail.to_order")}</span>
                {quoteBundle?.salesOrder && <CheckCircle2 className="w-3.5 h-3.5 text-success" />}
              </div>
              {opp.converted_quotation_id && !opp.conversion_link_verified ? null : !opp.converted_quotation_id ? (
                <p className="text-[11px] text-muted-foreground">{tr("crm:detail.convert_first")}</p>
              ) : quoteBundle?.salesOrder ? (
                <p className="text-[11px] text-muted-foreground">
                  <Trans i18nKey="crm:detail.order_created" values={{ number: quoteBundle.salesOrder.so_number, status: quoteBundle.salesOrder.status }} components={{ b: <strong /> }} />
                </p>
              ) : salesPerms.isLoading ? (
                <p className="text-[11px] text-muted-foreground">{tr("crm:detail.checking_rights")}</p>
              ) : !salesPerms.data?.canConfirm ? (
                <p className="text-[11px] text-warning">{tr("crm:detail.confirm_right")}</p>
              ) : (
                <Button
                  size="sm"
                  className="h-8 text-xs"
                  onClick={() => convertSo.mutate(opp.converted_quotation_id!)}
                  disabled={!quoteBundle?.quote || convertSo.isPending}
                >
                  <ArrowRight className="w-3.5 h-3.5 mr-1" />
                  {convertSo.isPending ? tr("crm:detail.converting") : tr("crm:detail.convert_to_order")}
                </Button>
              )}
            </section>

            {/* Exports */}
            {opp.conversion_link_verified && quoteBundle?.quote && (
              <section className="border rounded p-3 space-y-2">
                <div className="flex items-center gap-2">
                  <Badge variant="outline" className="text-[10px]">{tr("crm:detail.exports")}</Badge>
                  <span className="font-medium">{tr("crm:quote.number", { number: quoteBundle.quote.quote_number })}</span>
                </div>
                {!perms.canExport ? (
                  <div className="rounded border border-warning bg-warning/10 p-2 text-[11px] text-warning ">
                    <Trans i18nKey="crm:detail.export_blocked" components={{ c: <code /> }} />
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {(["csv", "pdf"] as const).map((fmt) => (
                      <Button
                        key={fmt}
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs"
                        onClick={() => {
                          if (!perms.canExport) {
                            toast.error(tr("crm:detail.export_blocked_toast"));
                            return;
                          }
                          const customer = customers.find((c) => c.id === quoteBundle.quote!.customer_id);
                          const payload: QuoteExportData = {
                            quote_number: quoteBundle.quote!.quote_number,
                            quote_date: quoteBundle.quote!.quote_date,
                            valid_until: quoteBundle.quote!.valid_until,
                            status: quoteBundle.quote!.status,
                            customer_name: customer?.name ?? "—",
                            currency: quoteBundle.quote!.currency ?? opp.currency,
                            total: Number(quoteBundle.quote!.total ?? 0),
                            lines: quoteBundle.lines,
                            opportunity_name: opp.name,
                            so_number: quoteBundle.salesOrder?.so_number ?? null,
                          };
                          const perm = { canExport: perms.canExport, canViewSensitive: opp.amount_visible };
                          try {
                            if (fmt === "csv") exportQuoteCsv(payload, perm); else exportQuotePdf(payload, perm);
                            logExport.mutate({
                              opportunityId: opp.id,
                              format: fmt,
                              kind: `quote:${quoteBundle.quote!.quote_number}`,
                              recordId: quoteBundle.quote!.id ?? null,
                            });
                            toast.success(
                              tr(opp.amount_visible ? "crm:detail.export_done" : "crm:detail.export_done_masked", { format: fmt.toUpperCase() }),
                            );
                          } catch (err) {
                            toast.error(tr("crm:detail.export_failed", { format: fmt.toUpperCase(), message: (err as Error).message }));
                          }
                        }}
                      >
                        <Download className="w-3.5 h-3.5 mr-1" /> {fmt.toUpperCase()}
                      </Button>
                    ))}
                  </div>
                )}
                {perms.canExport && !opp.amount_visible && (
                  <div className="rounded border border-warning bg-warning/10 p-2 text-[10px] text-warning ">
                    <Trans i18nKey="crm:detail.sensitive_masked" components={{ c: <code /> }} />
                  </div>
                )}
              </section>
            )}
          </TabsContent>



        </Tabs>

        <DialogFooter className="gap-2">
          <Button
            variant="ghost" size="sm" className="text-destructive mr-auto"
            onClick={handleDelete}
            disabled={!perms.canDelete || quoted}
            title={quoted ? tr("crm:detail.delete_quoted") : actionTooltip(perms, "delete", tr("crm:shared.delete"))}
          >
            <Trash2 className="w-3.5 h-3.5 mr-1" /> {tr("crm:shared.delete")}
          </Button>
          <Button variant="outline" size="sm" onClick={() => void leave(onClose)}>{tr("crm:shared.close")}</Button>
          <Button size="sm" onClick={handleSave} disabled={locked || Object.keys(draft).length === 0 || needsReason || upsert.isPending}>{tr("common:actions.save")}</Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-[11px]">{label}</span>
      {children}
    </label>
  );
}
