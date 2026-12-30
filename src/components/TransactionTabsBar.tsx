import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { TRANSACTION_TABS } from "@/lib/navigation";
import { navItemKey } from "@/i18n/nav-keys";

/**
 * Onglets de « Transactions » d'un module dont les pièces vivent sur plusieurs pages (CRM, RH et
 * paie) : même présentation qu'Approvisionnement, une pièce par onglet (standard de présentation).
 */
export function TransactionTabsBar({ module, labels }: { module: keyof typeof TRANSACTION_TABS | string; labels?: { nav: string; tabs: string[] } }) {
  const { t } = useTranslation("common");
  const { pathname } = useLocation();
  const tabs = TRANSACTION_TABS[module] ?? [];
  if (tabs.length === 0) return null;
  return (
    <nav aria-label={labels?.nav ?? t("navigation.transaction_tabs")} className="flex w-fit max-w-full items-center gap-1 overflow-x-auto rounded-md bg-muted p-1" data-testid="transaction-tabs">
      {tabs.map((tab, index) => (
        <Link key={tab.url} to={tab.url} aria-current={pathname === tab.url ? "page" : undefined}
          className={cn("inline-flex shrink-0 items-center whitespace-nowrap rounded-sm px-3 py-2 text-sm max-md:min-h-11 font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:py-1.5",
            pathname === tab.url ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {labels?.tabs[index] ?? t(navItemKey(tab.url), { ns: "nav", defaultValue: tab.title })}
        </Link>
      ))}
    </nav>
  );
}
