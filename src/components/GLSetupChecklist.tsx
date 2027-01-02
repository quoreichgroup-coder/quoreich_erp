import { localIsoDate } from "@/lib/locale-format";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CheckCircle2, CircleAlert, Info, Loader2 } from "lucide-react";
import { tr } from "@/i18n";
import { useAccountingSetup } from "@/hooks/use-accounting-setup";
import { useFiscalCalendar } from "@/hooks/use-fiscal-calendar";
import { useCompanyJournals } from "@/hooks/use-company-journals";
import { useGlTransferOverview } from "@/hooks/use-gl-transfer";
import { StatusBadge } from "@/components/StatusBadge";
import { isSatisfied } from "@/lib/accounting-setup";
import { glSetupChecklist, setupComplete, type SetupItem } from "@/lib/gl-setup-checklist";
import { cn } from "@/lib/utils";

/**
 * WP06 : lit le paramétrage existant (voir src/lib/gl-setup-checklist.ts) ; partagé par l'onglet et le bandeau de /journal.
 * Le bandeau ne lit pas le mode de passage (dix lectures, jamais bloquant) : withTransfer = false.
 */
export function useGlSetupChecklist(withTransfer = true) {
  const setup = useAccountingSetup();
  const calendar = useFiscalCalendar();
  const journals = useCompanyJournals();
  const transfer = useGlTransferOverview(withTransfer);
  const loading = setup.isPending || calendar.isPending || journals.isPending || transfer.isPending;
  const error = setup.error ?? calendar.error ?? journals.error;
  const items = loading || error ? [] : glSetupChecklist({
    framework: setup.data?.framework ?? null,
    roles: (setup.data?.roles ?? []).map((r) => ({ ready: isSatisfied(r), module: r.module ?? "" })),
    years: calendar.data?.years ?? [],
    journals: journals.data?.journals ?? [],
    transfer: transfer.can ? transfer.settings : null,
    transferUnread: transfer.unread,
    today: localIsoDate(),
  });
  return { loading, error, items, todo: items.filter((i) => i.status === "todo").length };
}

/** Bandeau de /journal : visible seulement quand un point reste à faire ; mène à l'onglet « Mise en route ». */
export function GLSetupBanner() {
  useTranslation("gl");
  const { loading, error, todo } = useGlSetupChecklist(false);
  if (loading || error || todo === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs" role="status" data-testid="gl-setup-banner">
      <CircleAlert className="w-4 h-4 shrink-0 text-warning" aria-hidden />
      <span className="min-w-0 flex-1 text-foreground">{tr("gl:setup_checklist.banner", { count: todo })}</span>
      <Link className="inline-flex min-h-11 items-center px-1 text-primary underline shrink-0 sm:min-h-0" to="/journal/settings?tab=setup">{tr("gl:setup_checklist.banner_link")}</Link>
    </div>
  );
}

/** WP06 : mise en route du grand livre, lue dans le paramétrage existant. */
export function GLSetupChecklist() {
  useTranslation("gl");
  const { loading, error, items, todo } = useGlSetupChecklist();
  if (loading) return <p className="text-xs text-muted-foreground flex items-center gap-1" role="status"><Loader2 className="w-3 h-3 animate-spin" /> {tr("gl:setup_checklist.loading")}</p>;
  if (error) return <p className="text-xs text-destructive" role="alert">{(error as Error).message}</p>;


  return (
    <section className="bg-card border border-border rounded-lg p-4 space-y-3 max-w-4xl" data-testid="gl-setup-checklist" aria-labelledby="gl-setup-title">
      <div className="space-y-1">
        <h3 id="gl-setup-title" className="text-sm font-semibold text-foreground">{tr("gl:setup_checklist.title")}</h3>
        <p className="text-xs text-muted-foreground">{tr("gl:setup_checklist.intro")}</p>
        <p className={cn("text-xs font-medium", setupComplete(items) ? "text-success" : "text-warning")} role="status">
          {setupComplete(items) ? tr("gl:setup_checklist.complete") : tr("gl:setup_checklist.incomplete", { count: todo })}
        </p>
      </div>
      <ul className="divide-y divide-border">
        {items.map((item) => <Row key={item.id} item={item} />)}
      </ul>
    </section>
  );
}

const moduleLabel = (code: string) => tr(`gl:setup_checklist.module_${code.toLowerCase()}`);

function detail(item: SetupItem): string {
  switch (item.id) {
    case "framework": return item.status === "ok" ? item.detail ?? "" : tr("gl:setup_checklist.framework_todo");
    case "roles": return item.status === "ok" ? tr("gl:setup_checklist.roles_ok") : tr("gl:setup_checklist.roles_todo", { count: item.count ?? 0, modules: item.detail ?? "" });
    case "fiscal_year": return item.status === "ok" ? tr("gl:setup_checklist.fiscal_year_ok", { code: item.detail ?? "" })
      : tr(item.reason === "none" ? "gl:setup_checklist.fiscal_year_none" : "gl:setup_checklist.fiscal_year_todo");
    case "journals": return item.status === "ok" ? tr("gl:setup_checklist.journals_ok", { count: item.count ?? 0 }) : tr("gl:setup_checklist.journals_todo");
    case "transfer": {
      if (!item.onRequest || !item.grouped) return tr("gl:setup_checklist.transfer_info");
      const unread = item.unread && item.unread.length > 0 ? tr("gl:setup_checklist.transfer_unread", { modules: item.unread.map(moduleLabel).join(", ") }) : "";
      if (item.onRequest.length === 0 && item.grouped.length === 0) return [tr("gl:setup_checklist.transfer_all_on_post"), unread].filter(Boolean).join(" ");
      const parts = [unread, item.onRequest.length > 0 ? tr("gl:setup_checklist.transfer_on_request", { modules: item.onRequest.map(moduleLabel).join(", ") }) : "",
        item.grouped.length > 0 ? tr("gl:setup_checklist.transfer_grouped", { modules: item.grouped.map(moduleLabel).join(", ") }) : ""];
      return [...parts.slice(1), parts[0]].filter(Boolean).join(" ");
    }
    case "opening": return tr("gl:setup_checklist.opening_info");
  }
}

function Row({ item }: { item: SetupItem }) {
  const Icon = item.status === "ok" ? CheckCircle2 : item.status === "todo" ? CircleAlert : Info;
  const tone = item.status === "ok" ? "success" : item.status === "todo" ? "warning" : "info";
  return (
    <li className="flex flex-wrap items-start gap-2 py-2" data-testid="gl-setup-item" data-status={item.status}>
      <Icon className={cn("w-4 h-4 mt-0.5 shrink-0", item.status === "ok" ? "text-success" : item.status === "todo" ? "text-warning" : "text-muted-foreground")} aria-hidden />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-medium text-foreground">{tr(`gl:setup_checklist.${item.id}`)}</p>
        <p className="text-xs text-muted-foreground break-words">{detail(item)}</p>
      </div>
      <StatusBadge status={tone} label={tr(`gl:setup_checklist.status_${item.status}`)} />
      <Link className="inline-flex min-h-11 items-center px-1 text-xs text-primary underline shrink-0 sm:min-h-0" to={item.href} aria-label={`${tr("gl:setup_checklist.open")} : ${tr(`gl:setup_checklist.${item.id}`)}`}>
        {tr("gl:setup_checklist.open")}
      </Link>
    </li>
  );
}
