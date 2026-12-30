import { useTranslation } from "react-i18next";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { useMemo, useState } from "react";
import { AlertTriangle, Layers, Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { cn } from "@/lib/utils";
import {
  useAnalyticsSetup, useCreateAnalyticAxis, useCreateAnalyticValue, useDeleteAnalyticRule,
  useSetAnalyticRule, useUpdateAnalyticAxis, useUpdateAnalyticValue,
} from "@/hooks/use-analytics-setup";
import {
  ACCOUNT_PREFIX, AXIS_CODE, REQUIREMENT_LABELS, requirementsFor, valueTree,
  type AnalyticAxis, type AnalyticsSetup,
} from "@/lib/analytics-setup";

const TREE_BRANCH = "└ ";

/**
 * Paramétrage analytique : axes (Département, Centre de coûts, Projet…), leurs sections, et les
 * règles qui rendent un axe obligatoire ou interdit sur une plage de comptes.
 *
 * Les règles sont appliquées par la base au moment de comptabiliser (refus QG002) ; l'aperçu
 * « Tester un compte » montre à l'avance ce qu'une écriture devra porter.
 */
export function AnalyticAxesPanel() {
  const { t } = useTranslation("platform");
  const setup = useAnalyticsSetup();
  const [selected, setSelected] = useState<string | null>(null);

  if (setup.isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="analytics-loading">
        <Loader2 className="w-4 h-4 animate-spin" /> {t("analytics.loading")}
      </div>
    );
  }
  if (setup.isError || !setup.data) {
    return (
      <div className="bg-card border border-destructive/40 rounded-lg p-4 space-y-2" role="alert" data-testid="analytics-error">
        <p className="text-sm text-destructive">{t("analytics.load_error", { message: (setup.error as Error)?.message ?? t("common.unknown_error") })}</p>
        <Button size="sm" variant="outline" onClick={() => setup.refetch()}>{t("common:actions.retry")}</Button>
      </div>
    );
  }

  const data = setup.data;
  const axis = data.axes.find((a) => a.id === selected) ?? data.axes[0];

  return (
    <Tabs value={axis?.id ?? ""} onValueChange={setSelected} className="min-w-0 space-y-4" data-testid="analytics-panel">
      <div className="bg-card border border-border rounded-lg p-5 space-y-3">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5"><Layers className="w-4 h-4" /> {t("analytics.axes")}</h3>
          <p className="text-xs text-muted-foreground max-w-2xl">
            {t("analytics.description")}
          </p>
        </div>

        {data.axes.length === 0 ? (
          <p className="text-xs text-muted-foreground" data-testid="analytics-empty">
            {t("analytics.no_axis")}
          </p>
        ) : (
          <TabsList className="max-w-full overflow-x-auto" aria-label={t("analytics.axes")}>
            {data.axes.map((a) => (
              <TabsTrigger value={a.id}
                key={a.id}
                data-testid={`axis-tab-${a.code}`}
                className={cn(
                  "px-3 py-1.5 rounded-md border text-xs font-medium transition-colors",
                  a.id === axis?.id ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground hover:text-foreground",
                )}
              >
                {a.name} <span className="font-mono opacity-70">{a.code}</span>
                {!a.active && <span className="ml-1.5 text-muted-foreground">{t("analytics.inactive_mark")}</span>}
              </TabsTrigger>
            ))}
          </TabsList>
        )}

        {data.canManageAxes ? <NewAxisForm nextOrder={data.axes.length + 1} /> : (
          <p className="text-xs text-muted-foreground" data-testid="analytics-axes-readonly">{t("analytics.axes_readonly")}</p>
        )}
      </div>

      {axis && <TabsContent value={axis.id}><AxisDetail key={axis.id} axis={axis} setup={data} /></TabsContent>}
      {data.axes.length > 0 && <AccountPreview setup={data} />}
    </Tabs>
  );
}

function NewAxisForm({ nextOrder }: { nextOrder: number }) {
  const { t } = useTranslation("platform");
  const create = useCreateAnalyticAxis();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const codeOk = AXIS_CODE.test(code);
  return (
    <form
      className="flex flex-wrap items-end gap-2 border-t border-border pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!codeOk || !name.trim()) return;
        create.mutate({ code, name, sortOrder: nextOrder }, { onSuccess: () => { setCode(""); setName(""); } });
      }}
    >
      <label className="block text-xs space-y-1">
        <span className="text-muted-foreground">{t("analytics.code")}</span>
        <Input id="new-axis-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="DEPT" className="h-8 w-32 font-mono text-xs" />
      </label>
      <label className="block text-xs space-y-1">
        <span className="text-muted-foreground">{t("analytics.name")}</span>
        <Input id="new-axis-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("analytics.axis_placeholder")} className="h-8 w-48 text-xs" />
      </label>
      <Button type="submit" size="sm" className="text-xs gap-1" disabled={!codeOk || !name.trim() || create.isPending} data-testid="btn-create-axis">
        <Plus className="w-3.5 h-3.5" /> {t("analytics.create_axis")}
      </Button>
      {code && !codeOk && <p className="text-xs text-destructive w-full">{t("analytics.code_format")}</p>}
    </form>
  );
}

function AxisDetail({ axis, setup }: { axis: AnalyticAxis; setup: AnalyticsSetup }) {
  const { t } = useTranslation("platform");
  const updateAxis = useUpdateAnalyticAxis();
  const updateValue = useUpdateAnalyticValue();
  const tree = useMemo(() => valueTree(axis.values), [axis.values]);

  return (
    <div className="bg-card border border-border rounded-lg p-5 space-y-5" data-testid={`axis-detail-${axis.code}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-foreground">{axis.name} <span className="font-mono text-xs text-muted-foreground">{axis.code}</span></h4>
        {setup.canManageAxes && (
          <Button
            size="sm" variant="outline" className="text-xs"
            disabled={updateAxis.isPending}
            onClick={() => updateAxis.mutate({ id: axis.id, name: axis.name, sortOrder: axis.sortOrder, active: !axis.active })}
            data-testid="btn-toggle-axis"
          >
            {axis.active ? t("analytics.deactivate_axis") : t("analytics.reactivate_axis")}
          </Button>
        )}
      </div>
      {!axis.active && (
        <p className="text-xs text-muted-foreground">{t("analytics.axis_inactive_help")}</p>
      )}

      <section className="space-y-2">
        <h5 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("analytics.sections")}</h5>
        <div className="overflow-x-auto">
          <Table aria-label={t("analytics.axes")} className="w-full text-xs">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="py-2 pr-3 font-medium">{t("analytics.code")}</th>
                <th className="py-2 pr-3 font-medium">{t("analytics.label")}</th>
                <th className="py-2 pr-3 font-medium">{t("analytics.validity")}</th>
                <th className="py-2 pr-3 font-medium">{t("analytics.state")}</th>
                <th className="py-2 font-medium"><span className="sr-only">{t("analytics.action")}</span></th>
              </tr>
            </thead>
            <tbody>
              {tree.length === 0 && (
                <tr><td colSpan={5} className="py-3 text-muted-foreground">{t("analytics.no_section")}</td></tr>
              )}
              {tree.map(({ value, depth }) => (
                <tr key={value.id} className="border-b border-border last:border-0" data-testid={`value-row-${value.code}`}>
                  <td className="py-2 pr-3 font-mono" style={{ paddingLeft: `${depth * 16}px` }}>{depth > 0 && TREE_BRANCH}{value.code}</td>
                  <td className="py-2 pr-3 text-foreground">{value.name}</td>
                  <td className="py-2 pr-3 text-muted-foreground">
                    {value.validFrom || value.validTo ? `${value.validFrom ?? "…"} → ${value.validTo ?? "…"}` : t("analytics.permanent")}
                  </td>
                  <td className="py-2 pr-3"><StatusBadge status={value.active ? "success" : "info"} label={value.active ? t("analytics.active") : t("analytics.inactive")} /></td>
                  <td className="py-2 text-right">
                    {setup.canManageValues && (
                      <Button
                        size="sm" variant="ghost" className="h-7 text-xs"
                        disabled={updateValue.isPending}
                        onClick={() => updateValue.mutate({ id: value.id, name: value.name, parentId: value.parentId, validFrom: value.validFrom, validTo: value.validTo, active: !value.active })}
                      >
                        {value.active ? t("analytics.deactivate") : t("analytics.reactivate")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
        {setup.canManageValues ? <NewValueForm axis={axis} /> : (
          <p className="text-xs text-muted-foreground">{t("analytics.sections_readonly")}</p>
        )}
      </section>

      <section className="space-y-2">
        <h5 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t("analytics.rules_by_account")}</h5>
        <RulesEditor axis={axis} canEdit={setup.canManageAxes} />
      </section>
    </div>
  );
}

function NewValueForm({ axis }: { axis: AnalyticAxis }) {
  const { t } = useTranslation("platform");
  const create = useCreateAnalyticValue();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [parentId, setParentId] = useState("");
  const [validFrom, setValidFrom] = useState("");
  const [validTo, setValidTo] = useState("");
  const datesOk = !validFrom || !validTo || validFrom <= validTo;
  const ok = code.trim() && name.trim() && datesOk;
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      data-testid="new-value-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        create.mutate({ axisId: axis.id, code, name, parentId, validFrom, validTo }, {
          onSuccess: () => { setCode(""); setName(""); setParentId(""); setValidFrom(""); setValidTo(""); },
        });
      }}
    >
      <label className="block text-xs space-y-1"><span className="text-muted-foreground">{t("analytics.code")}</span>
        <Input id="new-value-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="COM" className="h-8 w-28 font-mono text-xs" /></label>
      <label className="block text-xs space-y-1"><span className="text-muted-foreground">{t("analytics.label")}</span>
        <Input id="new-value-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("analytics.section_placeholder")} className="h-8 w-44 text-xs" /></label>
      <label className="block text-xs space-y-1"><span className="text-muted-foreground">{t("analytics.parent")}</span>
        <select id="new-value-parent" value={parentId} onChange={(e) => setParentId(e.target.value)} className="h-8 w-40 rounded-md border border-input bg-background px-2 text-xs">
          <option value="">{t("analytics.no_parent")}</option>
          {axis.values.map((v) => <option key={v.id} value={v.id}>{v.code} {v.name}</option>)}
        </select></label>
      <label className="block text-xs space-y-1"><span className="text-muted-foreground">{t("analytics.valid_from")}</span>
        <Input id="new-value-from" type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} className="h-8 w-36 text-xs" /></label>
      <label className="block text-xs space-y-1"><span className="text-muted-foreground">{t("analytics.valid_to")}</span>
        <Input id="new-value-to" type="date" value={validTo} onChange={(e) => setValidTo(e.target.value)} className="h-8 w-36 text-xs" /></label>
      <Button type="submit" size="sm" className="text-xs gap-1" disabled={!ok || create.isPending} data-testid="btn-create-value">
        <Plus className="w-3.5 h-3.5" /> {t("analytics.add")}
      </Button>
      {!datesOk && <p className="text-xs text-destructive w-full">{t("analytics.dates_invalid")}</p>}
    </form>
  );
}

function RulesEditor({ axis, canEdit }: { axis: AnalyticAxis; canEdit: boolean }) {
  const { t } = useTranslation("platform");
  const setRule = useSetAnalyticRule();
  const deleteRule = useDeleteAnalyticRule();
  const [prefix, setPrefix] = useState("");
  const [requirement, setRequirement] = useState<"required" | "forbidden">("required");
  const prefixOk = ACCOUNT_PREFIX.test(prefix);
  return (
    <div className="space-y-2">
      {axis.rules.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="rules-empty">{t("analytics.no_rule")}</p>
      ) : (
        <ul className="space-y-1">
          {axis.rules.map((r) => (
            <li key={r.accountPrefix} className="flex flex-wrap items-center gap-3 text-xs" data-testid={`rule-${r.accountPrefix}`}>
              <span className="font-mono w-24">{t("analytics.accounts_prefix", { accountPrefix: r.accountPrefix })}</span>
              <StatusBadge status={r.requirement === "required" ? "warning" : "error"} label={REQUIREMENT_LABELS[r.requirement]} />
              {canEdit && (
                <Button size="sm" variant="ghost" className="h-7 text-xs gap-1" aria-label={t("analytics.remove_rule_for", { accountPrefix: r.accountPrefix })}
                  onClick={() => deleteRule.mutate({ axisId: axis.id, prefix: r.accountPrefix })}>
                  <Trash2 className="w-3.5 h-3.5" /> {t("analytics.remove_rule")}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && (
        <form className="flex flex-wrap items-end gap-2" data-testid="new-rule-form"
          onSubmit={(e) => { e.preventDefault(); if (prefixOk) setRule.mutate({ axisId: axis.id, prefix, requirement }, { onSuccess: () => setPrefix("") }); }}>
          <label className="block text-xs space-y-1"><span className="text-muted-foreground">{t("analytics.accounts_starting_with")}</span>
            <Input id="new-rule-prefix" value={prefix} onChange={(e) => setPrefix(e.target.value.replace(/\D/g, ""))} placeholder="6" inputMode="numeric" className="h-8 w-28 font-mono text-xs" /></label>
          <label className="block text-xs space-y-1"><span className="text-muted-foreground">{t("analytics.axis_is")}</span>
            <select id="new-rule-requirement" value={requirement} onChange={(e) => setRequirement(e.target.value as "required" | "forbidden")} className="h-8 rounded-md border border-input bg-background px-2 text-xs">
              <option value="required">{t("analytics.requirement.required")}</option>
              <option value="forbidden">{t("analytics.requirement.forbidden")}</option>
            </select></label>
          <Button type="submit" size="sm" className="text-xs" disabled={!prefixOk || setRule.isPending} data-testid="btn-set-rule">{t("analytics.save_rule")}</Button>
        </form>
      )}
      <p className="text-xs text-muted-foreground flex items-start gap-1.5">
        <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
        {t("analytics.rules_help")}
      </p>
    </div>
  );
}

function AccountPreview({ setup }: { setup: AnalyticsSetup }) {
  const { t } = useTranslation("platform");
  const [account, setAccount] = useState("701");
  const result = requirementsFor(setup, account);
  return (
    <label className="block bg-card border border-border rounded-lg p-5 space-y-3" data-testid="analytics-preview">
      <h4 className="text-sm font-semibold text-foreground">{t("analytics.test_account")}</h4>
      <span className="text-xs space-y-1 block"><span className="text-muted-foreground">{t("analytics.account_number")}</span>
        <Input id="preview-account" value={account} onChange={(e) => setAccount(e.target.value.replace(/\D/g, ""))} inputMode="numeric" className="h-8 w-32 font-mono text-xs" /></span>
      {result.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("analytics.no_active_axis")}</p>
      ) : (
        <ul className="space-y-1">
          {result.map(({ axis, requirement, rule }) => (
            <li key={axis.id} className="flex flex-wrap items-center gap-2 text-xs" data-testid={`preview-${axis.code}`}>
              <span className="w-40 text-foreground">{axis.name}</span>
              <StatusBadge status={requirement === "required" ? "warning" : requirement === "forbidden" ? "error" : "info"} label={REQUIREMENT_LABELS[requirement]} />
              <span className="text-muted-foreground">{rule ? t("analytics.matching_rule", { accountPrefix: rule.accountPrefix }) : t("analytics.no_matching_rule")}</span>
            </li>
          ))}
        </ul>
      )}
    </label>
  );
}
