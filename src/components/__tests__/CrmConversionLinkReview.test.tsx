import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CrmConversionLinkReview } from "@/components/CrmConversionLinkReview";

const mocks = vi.hoisted(() => ({ admin: false, api: false, confirm: vi.fn(), rpc: vi.fn(), post: vi.fn() }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { roles: [mocks.admin ? "admin" : "crm_manager"] } }) }));
vi.mock("@/lib/app-dialogs", () => ({ appConfirm: mocks.confirm }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock("@/api/client", () => ({ apiPost: mocks.post, isApiEnabled: () => mocks.api, ApiHttpError: Error }));

function show() {
  const client = new QueryClient();
  return render(<QueryClientProvider client={client}><CrmConversionLinkReview opportunityId="opp-1" quoteId="quote-9" /></QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.confirm.mockResolvedValue(true);
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  mocks.post.mockResolvedValue(null);
});

describe("vérification du lien historique", () => {
  it("indique au lecteur CRM que la vérification appartient à un administrateur", () => {
    mocks.admin = false;
    show();
    expect(screen.getByText(/doit vérifier le lien historique/)).toBeVisible();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/quote-9/)).toBeNull();
  });

  it.each([true, false])("transmet la décision et le couple exact sur le transport API %s", async api => {
    mocks.admin = true;
    mocks.api = api;
    const user = userEvent.setup();
    show();
    expect(screen.getByText(/opp-1.*quote-9/)).toBeVisible();
    const confirm = screen.getByRole("button", { name: "Confirmer le lien vérifié" });
    mocks.confirm.mockResolvedValueOnce(false);
    await user.click(confirm);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.post).not.toHaveBeenCalled();
    for (const accepted of [true, false]) {
      await user.click(accepted ? confirm : screen.getByRole("button", { name: "Retirer le lien erroné" }));
      const args = { _opportunity_id: "opp-1", _expected_quote_id: "quote-9", _confirm: accepted };
      await waitFor(() => {
        if (api) expect(mocks.post).toHaveBeenCalledWith("/api/v1/crm/actions/review_crm_conversion_link", args);
        else expect(mocks.rpc).toHaveBeenCalledWith("review_crm_conversion_link", args);
      });
    }
  });
});
