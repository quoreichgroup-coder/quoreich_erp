import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AppLogo } from "@/components/AppLogo";
import { AppearanceButton } from "@/components/AppearanceSettings";
import { LanguageQuickSwitch } from "@/components/LanguageSwitcher";
import { privacyUrl, supportUrl, version } from "@/lib/product-links";

/** Cadre des écrans d'accès : le produit est déjà acquis, rien n'y est promotionnel. Assistance, confidentialité et version : si renseignées. */
export function AuthShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation("auth");
  const links = [{ href: supportUrl, label: t("shell.support") }, { href: privacyUrl, label: t("shell.privacy") }].filter(l => l.href);
  return <div className="flex min-h-dvh min-w-0 flex-col bg-background">
    <header className="flex flex-wrap items-center justify-between gap-3 border-b bg-card px-4 py-3 sm:px-8">
      <AppLogo className="w-28 dark:brightness-0 dark:invert sm:w-32" />
      <div className="flex items-center gap-2"><LanguageQuickSwitch /><AppearanceButton /></div>
    </header>
    <main className="mx-auto grid w-full max-w-md flex-1 items-center px-4 py-8 sm:py-12"><div className="min-w-0">{children}</div></main>
    <footer className="flex flex-wrap items-center justify-center gap-x-4 px-4 pb-6 text-xs leading-relaxed text-muted-foreground">
      <span>© {new Date().getFullYear()} QUOREICH · QERP{version && ` ${version}`}</span>
      {links.map(l => <a key={l.label} href={l.href} target="_blank" rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center rounded underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">{l.label}</a>)}
    </footer>
  </div>;
}
