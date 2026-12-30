import { useTranslation } from "react-i18next";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Plus } from "lucide-react";
import { useGrcPerms, useRiskCategories, useSaveRiskCategory } from "@/hooks/use-grc";

/* Risques → Données de base : catégories de risques de la société (aucune pré-remplie). */
export default function RiskMasterData() {
  const { t } = useTranslation("grc");
  const perms = useGrcPerms();
  const { data: categories = [] } = useRiskCategories();
  const save = useSaveRiskCategory();
  const [f, setF] = useState({ code: "", name: "" });
  const code = f.code.trim().toUpperCase();
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.governance") }, { label: t("shared.risks"), href: "/risk" }, { label: t("shared.master_data") }]} />
      <GuidanceBanner title={t("risk_master.categories")} description={t("risk_master.guidance")} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{t("risk_master.title")}</span>} />
      <section className="bg-card border border-border rounded-lg p-4 space-y-3" data-testid="risk-categories">
        <Table aria-label={t("risk_master.categories")} className="w-full text-xs min-w-[28rem]">
          <thead><tr className="text-muted-foreground"><th className="text-left">{t("shared.code")}</th><th className="text-left">{t("shared.label")}</th><th className="text-left">{t("shared.state")}</th><th /></tr></thead>
          <tbody>
            {categories.length === 0 && <tr><td colSpan={4} className="py-2 text-muted-foreground">{t("risk_master.none")}</td></tr>}
            {categories.map((c) => (
              <tr key={c.id} className="border-t border-border/50" data-testid="risk-category-row">
                <td className="py-1 font-mono">{c.code}</td><td>{c.name}</td>
                <td><StatusBadge status={c.is_active ? "success" : "neutral"} label={c.is_active ? t("shared.active") : t("shared.inactive")} /></td>
                <td className="text-right">{perms.risksSettings && <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => save.mutate({ ...c, is_active: !c.is_active })}>
                  {c.is_active ? t("shared.deactivate") : t("shared.activate")}</Button>}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        {perms.risksSettings ? (
          <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
            <div className="space-y-1"><label htmlFor="rc-code" className="text-[11px] text-muted-foreground">{t("shared.code")}</label>
              <Input id="rc-code" className="h-8 w-28 text-xs max-w-full" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="FIN" /></div>
            <div className="space-y-1"><label htmlFor="rc-name" className="text-[11px] text-muted-foreground">{t("shared.label")}</label>
              <Input id="rc-name" className="h-8 w-64 text-xs max-w-full" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
            <Button size="sm" className="h-8 text-xs gap-1" disabled={!/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(code) || !f.name.trim() || save.isPending}
              onClick={() => save.mutate({ code, name: f.name }, { onSuccess: () => setF({ code: "", name: "" }) })}><Plus className="w-3.5 h-3.5" /> {t("risk_master.add")}</Button>
          </div>
        ) : <p className="text-xs text-muted-foreground">{t("risk_master.right_required")}</p>}
      </section>
    </PageShell>
  );
}
