import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Documentation from "@/pages/Documentation";
import { i18n } from "@/i18n";
import { NAV_SECTIONS, TRANSACTION_TABS } from "@/lib/navigation";
import type { GuideSection } from "@/components/documentation/content";
import fr from "@/i18n/locales/fr/guide.json";
import en from "@/i18n/locales/en/guide.json";

vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

beforeAll(() => {
  // jsdom n'a ni IntersectionObserver ni scrollIntoView.
  globalThis.IntersectionObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
    takeRecords() { return []; }
  } as unknown as typeof IntersectionObserver;
  Element.prototype.scrollIntoView = vi.fn();
});

const renderPage = () => render(<MemoryRouter><Documentation /></MemoryRouter>);
// Requêtes par texte : les requêtes par rôle parcourent tout l'arbre accessible et dépassent le délai sur cette page.
const button = (text: string | RegExp) => screen.getByText(text, { selector: "button, button *" }).closest("button") as HTMLButtonElement;
const queryButton = (text: string) => screen.queryByText(text, { selector: "button, button *" });
const section = (name: RegExp) => button(name);

describe("Documentation repliable", { timeout: 30_000 }, () => {
  it("n'ouvre que l'introduction au départ, puis déplie une section et une sous-partie", () => {
    renderPage();
    expect(section(/^1\. Introduction/)).toHaveAttribute("aria-expanded", "true");
    const maintenance = section(/^13\. Maintenance/);
    expect(maintenance).toHaveAttribute("aria-expanded", "false");
    expect(queryButton("13.1 Droits")).toBeNull();

    fireEvent.click(maintenance);
    const droits = button("13.1 Droits");
    expect(droits).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/créez des rôles sur mesure/)).toBeNull();

    fireEvent.click(droits);
    expect(droits).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/créez des rôles sur mesure/)).toBeInTheDocument();
  });

  it("déplie et replie tout", () => {
    renderPage();
    fireEvent.click(button(/Tout déplier/));
    expect(button("14.5 Cycle de paie")).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/créez des rôles sur mesure/)).toBeInTheDocument();

    fireEvent.click(button(/Tout replier/));
    expect(section(/^1\. Introduction/)).toHaveAttribute("aria-expanded", "false");
    expect(queryButton("13.1 Droits")).toBeNull();
  });

  it("le sommaire ouvre la section et la sous-partie demandées", () => {
    renderPage();
    const sommaire = screen.getByLabelText("Sommaire de la documentation");
    fireEvent.click(within(sommaire).getByText("Maintenance").closest("button") as HTMLButtonElement);
    fireEvent.click(within(sommaire).getByText("Préventif et planification").closest("button") as HTMLButtonElement);
    expect(button("13.5 Préventif et planification")).toHaveAttribute("aria-expanded", "true");
  });

  it("filtre les sections par la recherche", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Rechercher une section"), { target: { value: "maintenance" } });
    expect(section(/^13\. Maintenance/)).toBeInTheDocument();
    expect(screen.queryByText(/^14\. RH et paie/)).toBeNull();

    fireEvent.change(screen.getByLabelText("Rechercher une section"), { target: { value: "zzz" } });
    expect(screen.getByText(/Aucune section ne correspond/)).toBeInTheDocument();
  });

  it("montre les écrans de la maintenance et ne confond pas paie et maintenance", () => {
    renderPage();
    fireEvent.click(section(/^13\. Maintenance/));
    expect(screen.getAllByText("Un onglet par contrôle, avec son nombre de cas : ordres en retard, avis non traités, écarts d'heures, séparation des tâches")).toHaveLength(2);

    fireEvent.change(screen.getByLabelText("Rechercher une section"), { target: { value: "paie" } });
    expect(section(/^14\. RH et paie/)).toBeInTheDocument();
    expect(queryButton("13. Maintenance")).toBeNull();
  });

  it("s'affiche en anglais", async () => {
    await i18n.changeLanguage("en");
    try {
      renderPage();
      expect(section(/^14\. HR and payroll/)).toHaveAttribute("aria-expanded", "false");
      expect(screen.getByLabelText("Search for a section")).toBeInTheDocument();
    } finally {
      await i18n.changeLanguage("fr");
    }
  });
});

describe("Contenu de la documentation", () => {
  const shape = (value: unknown, key = ""): unknown => {
    if (Array.isArray(value)) return value.map((item) => shape(item));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v, k)]));
    return ["id", "type", "path"].includes(key) ? value : typeof value;
  };

  it("a la même structure en français et en anglais, avec des ancres uniques", () => {
    expect(shape(en)).toEqual(shape(fr));
    const ids = fr.sections.flatMap((s) => [s.id, ...s.children.map((c) => c.id)]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("décrit exactement les écrans du menu", () => {
    const entries = NAV_SECTIONS.flatMap((s) => [...(s.modules ?? []).flatMap((m) => m.items), ...(s.links ?? [])]);
    const menu = new Set([...entries, ...Object.values(TRANSACTION_TABS).flat()].map((item) => item.url));
    const cited = new Set((fr.sections as GuideSection[]).flatMap((s) => s.blocks)
      .flatMap((block) => (block.type === "screens" ? block.rows.map((row) => row.path) : [])));
    expect([...cited].filter((path) => !menu.has(path))).toEqual([]);
    expect([...menu].filter((path) => !cited.has(path))).toEqual(["/docs"]);
  });
});
