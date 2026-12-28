import { Table } from "@/components/ui/table";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/StatusBadge";
import { CodeLengthSelect } from "@/components/AccountNumbering";
import { useCodeSettings, useSaveCodeSettings } from "@/hooks/use-account-codes";
import { DEFAULT_CODE_LENGTH } from "@/lib/account-code";
import {
  useAccountingFrameworks,
  useAccountingSetup,
  useApplyAccountingFramework,
  useAssignPostingAccount, useClearPostingAccount,
  useGlAccountOptions,
} from "@/hooks/use-accounting-setup";
import { cn } from "@/lib/utils";
import { isSatisfied, missingRoles, moduleLabel, roleDescription, roleLabel } from "@/lib/accounting-setup";

/**
 * Paramétrage comptable de la société : le compte que porte chaque rôle comptable.
 *
 * Sans ce paramétrage, les comptabilisations automatiques sont refusées (QG001) : l'écran le dit
 * en clair, rôle par rôle. Seul l'administrateur de la société modifie ; les autres consultent.
 *
 * @param modules  limite l'affichage à certains modules (ex. ["AR", "TRE"] dans les réglages AR).
 */
export function PostingAccountsPanel({ modules }: { modules?: string[] }) {
  useTranslation("gl");
  const setup = useAccountingSetup();
  const frameworks = useAccountingFrameworks();
  const accounts = useGlAccountOptions();
  const apply = useApplyAccountingFramework();
  const assign = useAssignPostingAccount();
  const clear = useClearPostingAccount();
  const [framework, setFramework] = useState("SYSCOHADA_REVISE");
  const codes = useCodeSettings();
  const saveCodes = useSaveCodeSettings();
  // Plan vide et rien de choisi : 8 caractères proposés (N1). Sinon, le réglage de la société.
  const [length, setLength] = useState<number | null | undefined>(undefined);
  const chosen = codes.data?.code_length ?? null;
  const codeLength = length !== undefined ? length : chosen ?? ((accounts.data ?? []).length === 0 ? DEFAULT_CODE_LENGTH : null);
  // La longueur s'enregistre avant la création des comptes ; un refus arrête l'opération.
  const applyFramework = () => codeLength === chosen ? apply.mutate(framework)
    : saveCodes.mutate({ code_length: codeLength, allow_letters: codes.data?.allow_letters ?? false }, { onSuccess: () => apply.mutate(framework) });

  if (setup.isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground" data-testid="posting-accounts-loading">
        <Loader2 className="w-4 h-4 animate-spin" /> {tr("gl:posting_panel.loading")}
      </div>
    );
  }
  if (setup.isError || !setup.data) {
    return (
      <div className="bg-card border border-destructive/40 rounded-lg p-4 space-y-2" role="alert" data-testid="posting-accounts-error">
        <p className="text-sm text-destructive">{tr("gl:posting_panel.unreadable", { message: (setup.error as Error)?.message ?? tr("gl:posting_panel.unknown_error") })}</p>
        <Button size="sm" variant="outline" onClick={() => setup.refetch()}>{tr("gl:posting_panel.retry")}</Button>
      </div>
    );
  }

  const data = setup.data;
  const roles = modules ? data.roles.filter((r) => modules.includes(r.module)) : data.roles;
  const missing = missingRoles({ ...data, roles });
  const activeAccounts = (accounts.data ?? []).filter((a) => a.active);

  return (
    <div className="bg-card border border-border rounded-lg p-5 space-y-4" data-testid="posting-accounts-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-foreground">{tr("gl:posting_panel.title")}</h3>
          <p className="text-xs text-muted-foreground max-w-xl">
            {tr("gl:posting_panel.intro")}
          </p>
        </div>
        {data.framework ? (
          <div className="text-right space-y-1" data-testid="posting-accounts-framework">
            <p className="text-xs font-medium text-foreground">{data.framework.name}</p>
            {!data.framework.validated && (
              <p className="text-xs text-muted-foreground flex items-center gap-1 justify-end">
                <ShieldAlert className="w-3.5 h-3.5" /> {tr("gl:posting_panel.to_validate")}
              </p>
            )}
          </div>
        ) : null}
      </div>

      {roles.length === 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-destructive" role="status" data-testid="posting-accounts-no-roles">
          <AlertTriangle className="w-4 h-4" /> {tr("gl:posting_panel.no_roles")}
        </p>
      ) : missing.length === 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-success" data-testid="posting-accounts-complete">
          <CheckCircle2 className="w-4 h-4" /> {tr("gl:posting_panel.complete")}
        </p>
      ) : (
        <p className="flex items-center gap-1.5 text-xs text-destructive" role="status" data-testid="posting-accounts-missing">
          <AlertTriangle className="w-4 h-4" />
          {tr("gl:posting_panel.missing", { n: missing.length, roles: missing.map(roleLabel).join(", ") })}
        </p>
      )}

      {!data.framework && (
        <div className="border border-border rounded-md p-3 space-y-2" data-testid="posting-accounts-apply">
          <p className="text-xs text-foreground">
            {tr("gl:posting_panel.no_framework")}
          </p>
          {data.canEdit ? (
            <div className="flex flex-wrap items-center gap-2">
              <label className="block sr-only" htmlFor="framework-select">{tr("gl:posting_panel.framework")}</label>
              <select
                id="framework-select"
                value={framework}
                onChange={(e) => setFramework(e.target.value)}
                className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              >
                {(frameworks.data ?? []).map((f) => (
                  <option key={f.code} value={f.code}>{f.name}</option>
                ))}
              </select>
              <label className="text-xs text-muted-foreground" htmlFor="framework-code-length">{tr("gl:numbering.length")}</label>
              <CodeLengthSelect id="framework-code-length" value={codeLength} onChange={setLength} />
              <Button size="sm" className="text-xs" disabled={apply.isPending || saveCodes.isPending || accounts.isPending || codes.isPending} onClick={applyFramework} data-testid="btn-apply-framework">
                {apply.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />} {tr("gl:posting_panel.apply")}
              </Button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">{tr("gl:posting_panel.admin_only_apply")}</p>
          )}
        </div>
      )}

      <div className="overflow-x-auto">
        <Table aria-label={tr("gl:posting_panel.title")} className="block w-full text-xs xl:table">
          {/* Sous 1280 px, chaque rôle s'empile : la liste des comptes garde toute la largeur. */}
          <thead className="hidden xl:table-header-group">
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="py-2 pr-3 font-medium">{tr("gl:batches.module")}</th>
              <th className="py-2 pr-3 font-medium">{tr("gl:posting_panel.role")}</th>
              <th className="py-2 pr-3 font-medium">{tr("gl:posting_panel.account")}</th>
              <th className="py-2 pr-3 font-medium">{tr("gl:posting_panel.suggested")}</th>
              <th className="py-2 font-medium">{tr("gl:posting_panel.state")}</th>
            </tr>
          </thead>
          <tbody className="block xl:table-row-group">
            {roles.map((r) => (
              <tr key={r.roleCode} className="block border-b border-border py-2 last:border-0 align-top xl:table-row xl:py-0" data-testid={`posting-role-${r.roleCode}`}>
                <td className="block text-muted-foreground xl:table-cell xl:py-2 xl:pr-3">{moduleLabel(r.module)}</td>
                <td className="block xl:table-cell xl:py-2 xl:pr-3">
                  <p className="font-medium text-foreground">{roleLabel(r)}</p>
                  <p className="text-muted-foreground">{roleDescription(r)}</p>
                </td>
                <td className="block py-2 xl:table-cell xl:pr-3">
                  <label className="block sr-only" htmlFor={`account-${r.roleCode}`}>{tr("gl:posting_panel.account_for", { role: roleLabel(r) })}</label>
                  <select
                    id={`account-${r.roleCode}`}
                    title={r.accountCode ? `${r.accountCode} ${r.accountName ?? ""}` : undefined}
                    value={r.glAccountId ?? ""}
                    disabled={!data.canEdit || assign.isPending || clear.isPending}
                    onChange={(e) => {
                      if (e.target.value) assign.mutate({ role: r.roleCode, glAccountId: e.target.value });
                      else if (r.optional && r.glAccountId) clear.mutate(r.roleCode);
                    }}
                    className="h-8 w-full min-w-48 rounded-md xl:min-w-96 border border-input bg-background px-2 text-xs disabled:opacity-70"
                  >
                    <option value="">{tr(r.optional ? "gl:posting_panel.not_used" : "gl:posting_panel.not_set")}</option>
                    {/* Le compte actuel reste affiché même s'il est devenu inactif, pour que l'écart se voie. */}
                    {r.glAccountId && !activeAccounts.some((a) => a.id === r.glAccountId) && (
                      <option value={r.glAccountId}>{r.accountCode} {r.accountName} {tr("gl:posting_panel.inactive")}</option>
                    )}
                    {activeAccounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.code} {a.name}</option>
                    ))}
                  </select>
                </td>
                <td className={cn("text-muted-foreground xl:table-cell xl:py-2 xl:pr-3", r.suggestedAccountCode ? "block" : "hidden")}>
                  <span className="xl:hidden">{tr("gl:posting_panel.suggested")} </span>{r.suggestedAccountCode ?? "—"}</td>
                <td className="block pt-1 xl:table-cell xl:py-2">
                  {r.ready ? <StatusBadge status="success" label={tr("gl:posting_panel.ready")} />
                    : isSatisfied(r) ? <StatusBadge status="info" label={tr("gl:posting_panel.optional")} />
                    : <StatusBadge status="error" label={tr("gl:posting_panel.to_set")} />}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>

      {!data.canEdit && (
        <p className="text-xs text-muted-foreground" data-testid="posting-accounts-readonly">
          {tr("gl:posting_panel.read_only")}
        </p>
      )}
    </div>
  );
}
