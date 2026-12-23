import { describe, expect, it, beforeEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { usePaged } from "@/components/maintenance/common/lists";

vi.mock("@/i18n", () => ({ tr: (key: string, values?: Record<string, unknown>) => values ? `${key} ${JSON.stringify(values)}` : key }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => values ? `${key} ${values.from}-${values.to}/${values.total}` : key }) }));

type Row = { id: string; code: string; label: string; version: number };
const make = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: `uuid-${i}`, code: `C${String(i).padStart(3, "0")}`, label: i === 40 ? "Roulement" : "Pompe", version: 7 }));

function List({ rows }: { rows: Row[] }) {
  const paged = usePaged(rows);
  return <div>{paged.search}<ul>{paged.rows.map((r) => <li key={r.id}>{r.code}</li>)}</ul>{paged.bar}</div>;
}

describe("usePaged", () => {
  beforeEach(() => window.localStorage.clear());

  it("n'affiche ni recherche ni barre quand tout tient en 15 lignes", () => {
    render(<List rows={make(15)} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(15);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(screen.queryByTestId("eam-paged-bar")).toBeNull();
  });

  it("coupe à 15 lignes et retrouve par la recherche une ligne d'une autre page", () => {
    render(<List rows={make(50)} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(15);
    expect(screen.queryByText("C040")).toBeNull();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "roulement" } });
    expect(screen.getAllByRole("listitem").map((li) => li.textContent)).toEqual(["C040"]);
  });

  it("ne cherche ni dans les identifiants ni dans les versions", () => {
    render(<List rows={make(50)} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "uuid" } });
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "7" } });
    // « 7 » ne trouve que les codes qui le contiennent, pas la version 7 de chaque ligne.
    expect(screen.getAllByRole("listitem").every((li) => li.textContent!.includes("7"))).toBe(true);
  });

  it("garde le nombre de lignes par page dans le navigateur et ramène une page devenue trop loin", () => {
    const { rerender } = render(<List rows={make(50)} />);
    // Trois pages plus loin : la quatrième ne porte que les cinq dernières lignes.
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole("button", { name: "table.next_page" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "30" } });
    expect(screen.getAllByRole("listitem")).toHaveLength(30);
    expect(window.localStorage.getItem("qerp.maintenance.page-size")).toBe("30");
    rerender(<List rows={make(20)} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(20);
  });

  it("ignore une préférence hors de la liste permise", () => {
    window.localStorage.setItem("qerp.maintenance.page-size", "100000");
    render(<List rows={make(50)} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(15);
  });
});
