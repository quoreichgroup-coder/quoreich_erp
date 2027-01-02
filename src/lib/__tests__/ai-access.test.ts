import { describe, expect, it } from "vitest";
import { mayRunAi } from "../../../supabase/functions/_shared/ai-access";

const client = (roles: string[], active: boolean, error: unknown = null) => ({
  rpc: async (name: string) => ({ data: name === "my_access" ? { roles, permissions: [] } : active, error }),
});

describe("accès aux analyses IA dans le nuage", () => {
  it("suit la règle de la route Java : administrateur et module Reporting actif", async () => {
    expect(await mayRunAi(client(["admin"], true))).toBe(true);
    expect(await mayRunAi(client(["accountant"], true))).toBe(false);
    expect(await mayRunAi(client(["admin"], false))).toBe(false);
    expect(await mayRunAi(client(["admin"], true, { message: "panne" }))).toBe(false);
  });
});
