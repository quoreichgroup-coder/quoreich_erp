import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Documentation from "@/pages/Documentation";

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
});
