import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const invoke = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }));
vi.mock("@/api/client", () => ({ apiGet: vi.fn(), apiPost: vi.fn(), isApiEnabled: () => false }));
vi.mock("@/hooks/use-tenant", () => ({ useTenantId: () => ({ data: "t-1" }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));

import { ARDunningPanel } from "../ARDunningPanel";

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><ARDunningPanel /></QueryClientProvider>);
}

function respond(answer: (action: string | undefined) => unknown) {
  invoke.mockImplementation(async (_name: string, options?: { body?: { action?: string } }) => ({ data: answer(options?.body?.action), error: null }));
}

const event = { id: "e1", invoice_id: "i1", invoice_number: "FAC-1", customer_name: "Client", recipient: "a@b.bf", rule_id: "r1", rule_level: 1, status: "sent", created_at: "2026-11-20T10:00:00Z", sent_at: "2026-11-20T10:00:05Z", error_detail: null };

describe("ARDunningPanel", () => {
  beforeEach(() => invoke.mockReset());

  it("annonce une réponse inattendue du service au lieu de planter l'onglet", async () => {
    respond(action => action === "status" ? { configured: true } : { message: "Function not found" });
    renderPanel();
    expect(await screen.findByText("Impossible de charger les relances. Actualisez la liste pour réessayer.")).toBeInTheDocument();
    expect(await screen.findByText("Impossible de charger l'historique des relances.")).toBeInTheDocument();
  });

  it("nomme distinctement les deux tableaux et traduit les statuts d'envoi", async () => {
    respond(action => action === "status" ? { configured: true } : action === "history" ? [event] : []);
    renderPanel();
    expect(await screen.findByText("Envoyée")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Relances clients par courriel" })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Historique des relances" })).toBeInTheDocument();
  });
});
