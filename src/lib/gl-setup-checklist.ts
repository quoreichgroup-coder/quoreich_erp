/**
 * WP06 (décision du propriétaire du 22/12/2026) : mise en route du grand livre. Chaque point se lit dans les données
 * déjà présentes (référentiel appliqué, rôles de comptabilisation, calendrier fiscal, journaux) ; aucune case à cocher
 * à la main, aucune nouvelle table. Le passage au grand livre et la reprise des soldes restent des choix : ils sont
 * signalés comme points à vérifier, avec le lien vers leur écran.
 */
export type SetupStatus = "ok" | "todo" | "info";
export interface SetupItem { id: "framework" | "roles" | "fiscal_year" | "journals" | "transfer" | "opening"; status: SetupStatus; count?: number; detail?: string; href: string }

export interface SetupInput {
  framework: { code: string; name: string } | null | undefined;
  roles: { ready: boolean; module: string }[];
  years: { code: string; start_date: string; end_date: string; status: string }[];
  journals: { active?: boolean; is_active?: boolean }[];
  today: string;
}

export function glSetupChecklist({ framework, roles, years, journals, today }: SetupInput): SetupItem[] {
  const missing = roles.filter((r) => !r.ready);
  const open = years.find((y) => y.status === "open" && y.start_date <= today && today <= y.end_date);
  const activeJournals = journals.filter((j) => (j.active ?? j.is_active ?? true) !== false).length;
  return [
    { id: "framework", status: framework ? "ok" : "todo", detail: framework?.name, href: "/journal/charts" },
    { id: "roles", status: missing.length === 0 && roles.length > 0 ? "ok" : "todo", count: missing.length,
      detail: [...new Set(missing.map((r) => r.module))].sort().join(", "), href: "/journal/settings?tab=posting" },
    { id: "fiscal_year", status: open ? "ok" : "todo", detail: open?.code, href: "/journal/settings?tab=fiscal" },
    { id: "journals", status: activeJournals > 0 ? "ok" : "todo", count: activeJournals, href: "/journal/settings?tab=journals" },
    { id: "transfer", status: "info", href: "/journal/settings?tab=posting" },
    { id: "opening", status: "info", href: "/journal/settings?tab=opening" },
  ];
}

export const setupComplete = (items: SetupItem[]) => items.every((i) => i.status !== "todo");
