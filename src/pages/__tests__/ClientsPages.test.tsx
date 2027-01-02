import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

/* Lignes rendues par table : la société tient ses comptes en GNF pour repérer toute devise codée en dur. */
const tables = vi.hoisted((): Record<string, any[]> => {
  const invoice = (n: string, status: string, total: number, paid: number) => ({
    id: n, invoice_number: n, status, total, amount_paid: paid, subtotal: total, tax_amount: 0, customer_id: "c1",
    invoice_date: "2026-12-01", due_date: "2026-12-31", customer: { id: "c1", name: "Hôtel Laico", credit_limit: 0, payment_terms: 0 },
  });
  return {
    profiles: [{ id: "u1", tenant_id: "t1" }],
    tenants: [{ id: "t1", name: "Société", currency: "GNF" }],
    customers: [{ id: "c1", tenant_id: "t1", name: "Hôtel Laico", status: "inactive", credit_limit: 5000, payment_terms: 0, currency: null },
      { id: "c2", tenant_id: "t1", name: "Boutique du Marché", status: "active", credit_limit: 0, payment_terms: 0, currency: null }],
    ar_invoices: [invoice("F-1", "sent", 1000.5, 400), invoice("BR-1", "draft", 9000, 0), invoice("F-0", "cancelled", 7000, 0)],
    ar_numbering_series: [{ id: "s1", doc_type: "invoice", prefix: "FAC-", format: "PREFIX-YYYY-####", next_number: 1, reset_frequency: "yearly" }],
    ar_dunning_rules: [{ id: "d1", level: 1, days_overdue: 5, action: "Rappel", fee_amount: 0, template: "", is_active: true },
      { id: "d3", level: 3, days_overdue: 30, action: "Mise en demeure", fee_amount: 2500, template: "", is_active: false }],
  };
});
vi.mock("@/integrations/supabase/client", () => ({ supabase: {
  auth: { getUser: async () => ({ data: { user: { id: "u1" } }, error: null }), getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }) },
  rpc: async (name: string) => ({ data: name === "my_access" ? { roles: [], permissions: ["ar.invoice", "ar.receipt"] } : null, error: null }),
  from: (table: string) => {
    const rows = tables[table] ?? [];
    let single = false;
    const q: any = new Proxy({}, { get: (_t, key) => {
      if (key === "then") return (ok: any, ko: any) => Promise.resolve({ data: single ? rows[0] ?? null : rows, error: null, count: rows.length }).then(ok, ko);
      return () => { if (key === "single" || key === "maybeSingle") single = true; return q; };
    } });
    return q;
  },
} }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, session: null, loading: false }), useOptionalAuth: () => ({ user: { id: "u1" } }) }));
vi.mock("@/components/PageShell", () => ({ PageShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));

import { i18n } from "@/i18n";
import { LEGACY_LOCALE, setFormatPreferences } from "@/lib/locale-format";
import ARSettings from "@/pages/ARSettings";
import ARTransactions from "@/pages/ARTransactions";
import Customers from "@/pages/Customers";

const show = (page: ReactNode) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter>{page}</MemoryRouter></QueryClientProvider>);
const english = async () => {
  await i18n.loadNamespaces(["receivables", "settings", "maintenance"]);
  await act(async () => { setFormatPreferences("en-GB"); await i18n.changeLanguage("en"); });
};

// Pages entières montées : le délai par défaut (5 s) est trop court sur un poste chargé.
vi.setConfig({ testTimeout: 20_000 });

describe("écrans Clients", () => {
  afterEach(async () => { await act(async () => { setFormatPreferences(LEGACY_LOCALE); await i18n.changeLanguage("fr"); }); });

  it("relances : devise de la société, niveau suivant sans écraser l'existant, doublon refusé", async () => {
    show(<ARSettings />);
    await userEvent.click(await screen.findByRole("tab", { name: "Règles de relance" }));
    expect(await screen.findByRole("columnheader", { name: "Frais de retard (GNF)" })).toBeInTheDocument();
    await screen.findByText("Mise en demeure");
    await userEvent.click(screen.getByRole("button", { name: "+ Nouveau niveau" }));
    const level = screen.getByRole("spinbutton", { name: "Niveau" });
    expect(level).toHaveValue(4); // niveaux 1 et 3 : « nombre + 1 » aurait remplacé le niveau 3
    await userEvent.type(screen.getByRole("textbox", { name: "Action" }), "Contentieux");
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeEnabled();
    // Champ vidé = niveau 1, déjà pris.
    await userEvent.clear(level);
    expect(screen.getByRole("alert")).toHaveTextContent("Ce niveau existe déjà");
    expect(screen.getByRole("button", { name: "Enregistrer" })).toBeDisabled();
  });

  it("numérotation et notifications : valeurs stockées proposées sous un libellé lisible", async () => {
    show(<ARSettings />);
    const options = (name: string) => within(screen.getByRole("combobox", { name })).getAllByRole("option").map((o) => [(o as HTMLOptionElement).value, o.textContent]);
    await userEvent.click(await screen.findByRole("tab", { name: "Numérotation" }));
    await userEvent.click(await screen.findByRole("button", { name: "Modifier" }));
    expect(options("Fréquence de remise à zéro")).toEqual([["yearly", "Annuelle"], ["monthly", "Mensuelle"], ["never", "Jamais"]]);
    await userEvent.click(screen.getByRole("button", { name: "Annuler" }));
    await userEvent.click(screen.getByRole("tab", { name: "Notifications" }));
    await userEvent.click(await screen.findByRole("button", { name: "+ Nouvelle règle" }));
    expect(options("Canal")).toEqual([["email", "E-mail"], ["sms", "SMS"], ["email+sms", "E-mail et SMS"], ["in-app", "Dans l'application"]]);
  });

  it("clients : statut lisible et montants dans la devise de la société, en français puis en anglais", async () => {
    const { unmount } = show(<Customers />);
    const row = (await screen.findByText("Hôtel Laico")).closest("tr")!;
    expect(within(row).getByText("Inactif")).toBeInTheDocument();
    await waitFor(() => expect(row).toHaveTextContent(/5\s000\sGNF/));
    unmount();
    await english();
    show(<Customers />);
    await screen.findByText("Hôtel Laico");
    expect(screen.getByRole("button", { name: "Add a customer" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Tax ID" })).toBeInTheDocument();
  });

  it("factures : le restant ignore brouillons et factures annulées ; dates lisibles", async () => {
    const { unmount } = show(<ARTransactions />);
    const row = (await screen.findByRole("button", { name: "F-1" })).closest("tr")!;
    expect(row).toHaveTextContent("31/12/2026");
    expect(within(row).getByText("Émise")).toBeInTheDocument();
    expect(await screen.findByText(/^3 factures · Restant : 600,5\sGNF$/)).toBeInTheDocument();
    unmount();
    await english();
    show(<ARTransactions />);
    expect(await screen.findByText(/^3 invoices · Outstanding: 600\.5\sGNF$/)).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "New customer invoice" })).toBeInTheDocument();
  });

  it("nouvelle facture : un client au comptant (0 jour) est dû le jour même", async () => {
    show(<ARTransactions />);
    await userEvent.click(await screen.findByRole("button", { name: "Nouvelle facture client" }, { timeout: 10_000 }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("option", { name: "Boutique du Marché" });
    // Un client inactif ne reçoit plus de pièce neuve.
    expect(within(dialog).queryByRole("option", { name: "Hôtel Laico" })).toBeNull();
    await userEvent.selectOptions(within(dialog).getByLabelText("Client *"), "c2");
    expect(within(dialog).getByLabelText("Échéance")).toHaveValue((within(dialog).getByLabelText("Date") as HTMLInputElement).value);
  });
});
