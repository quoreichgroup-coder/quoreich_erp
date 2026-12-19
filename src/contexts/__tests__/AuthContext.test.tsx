import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { AuthProvider, useAuth } from "../AuthContext";
import { queryClient } from "@/lib/query-client";

const auth = vi.hoisted(() => ({ callback: null as ((event: AuthChangeEvent, session: Session | null) => void) | null,
  initial: vi.fn(), unsubscribe: vi.fn() }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: {
  onAuthStateChange: (callback: typeof auth.callback) => { auth.callback = callback; return { data: { subscription: { unsubscribe: auth.unsubscribe } } }; },
  getSession: () => auth.initial(),
} } }));
const session = (id: string) => ({ user: { id }, access_token: "synthetic-test-token" }) as Session;
function Viewer() { const { user, loading } = useAuth(); return <output>{loading ? "loading" : user?.id ?? "signed-out"}</output>; }
function show() { return render(<AuthProvider><Viewer /></AuthProvider>); }
beforeEach(() => { queryClient.clear(); auth.callback = null; auth.initial.mockReset(); auth.unsubscribe.mockReset();
  auth.initial.mockResolvedValue({ data: { session: session("account-a") } }); });

it("removes the prior tenant and business data when sign-in directly replaces the account", async () => {
  show(); await screen.findByText("account-a");
  queryClient.setQueryData(["tenant-id"], "tenant-a");
  queryClient.setQueryData(["bank-accounts", "tenant-a"], [{ id: "account-from-a" }]);
  act(() => auth.callback!("SIGNED_IN", session("account-b")));
  expect(screen.getByText("account-b")).toBeInTheDocument();
  expect(queryClient.getQueryData(["tenant-id"])).toBeUndefined();
  expect(queryClient.getQueryData(["bank-accounts", "tenant-a"])).toBeUndefined();
});

it("preserves the current account cache during a token refresh and clears it at logout", async () => {
  show(); await screen.findByText("account-a");
  queryClient.setQueryData(["tenant-id"], "tenant-a");
  act(() => auth.callback!("TOKEN_REFRESHED", session("account-a")));
  expect(queryClient.getQueryData(["tenant-id"])).toBe("tenant-a");
  act(() => auth.callback!("SIGNED_OUT", null));
  expect(screen.getByText("signed-out")).toBeInTheDocument();
  expect(queryClient.getQueryData(["tenant-id"])).toBeUndefined();
});

it("does not restore an obsolete initial session after a newer authentication event", async () => {
  let resolve!: (value: { data: { session: Session } }) => void;
  auth.initial.mockReturnValue(new Promise(done => { resolve = done; }));
  show();
  act(() => auth.callback!("SIGNED_IN", session("account-b")));
  await act(async () => { resolve({ data: { session: session("account-a") } }); });
  await waitFor(() => expect(screen.getByText("account-b")).toBeInTheDocument());
});
