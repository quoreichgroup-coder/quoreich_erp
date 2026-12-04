import { describe, expect, it, vi } from "vitest";
import { relayCatalogueImport } from "../../../supabase/functions/import-data/items";

const connection = {
  url: "https://example.invalid", key: "publishable-test", authorization: "Bearer user-test",
};

describe("Edge item import contract", () => {
  it("relays the exact JSON to the catalogue RPC with the actor token and selected company header", async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ batch_id: "batch-1", valid: 1 }));
    const body = '{"batch_id":"batch-1","expected_tenant_id":"company-a","rows":[{"selling_price":9007199254740993.25}]}';
    const request = new Request("https://example.invalid/import-data?entity=items&action=preview", {
      method: "POST", headers: { "x-tenant-id": "company-a" }, body,
    });

    const response = await relayCatalogueImport(request, "preview", connection, send);
    expect(await response.json()).toMatchObject({ valid: 1 });
    expect(String(send.mock.calls[0][0])).toBe("https://example.invalid/rest/v1/rpc/inventory_import");
    expect(send.mock.calls[0][1]?.headers).toEqual(new Headers({
      "x-tenant-id": "company-a", Authorization: "Bearer user-test", apikey: "publishable-test",
      "Content-Type": "application/json",
    }));
    expect(send.mock.calls[0][1]?.body).toBe('{"_action":"preview","_data":' + body + '}');
  });

  it("refuses unsupported actions and malformed lot payloads before calling the database", async () => {
    const send = vi.fn<typeof fetch>();
    const req = () => new Request("https://example.invalid", { method: "POST", body: "[]" });
    expect((await relayCatalogueImport(req(), "insert", connection, send)).status).toBe(404);
    expect((await relayCatalogueImport(req(), "apply", connection, send)).status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
});
