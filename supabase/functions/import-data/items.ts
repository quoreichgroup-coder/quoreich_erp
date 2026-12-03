/** Keep the original JSON numbers intact as the request is relayed to PostgREST. */
export async function relayCatalogueImport(
  request: Request,
  action: string | null,
  connection: { url: string; key: string; authorization: string },
  send: typeof fetch = fetch,
): Promise<Response> {
  if (request.method !== "POST") return Response.json({ error: "Méthode non admise" }, { status: 405 });
  if (action !== "preview" && action !== "apply") {
    return Response.json({ error: "Action d’import inconnue" }, { status: 404 });
  }

  const reader = request.body?.getReader();
  if (!reader) return Response.json({ error: "Objet de lot requis" }, { status: 400 });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "";
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2_097_152) {
        await reader.cancel();
        return Response.json({ error: "Le lot dépasse 2 Mo" }, { status: 413 });
      }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    const shape: unknown = JSON.parse(raw);
    if (!shape || typeof shape !== "object" || Array.isArray(shape)) {
      return Response.json({ error: "Objet de lot requis" }, { status: 400 });
    }
  } catch {
    return Response.json({ error: "Objet JSON de lot invalide" }, { status: 400 });
  } finally {
    reader.releaseLock();
  }

  const headers = new Headers({
    apikey: connection.key,
    Authorization: connection.authorization,
    "Content-Type": "application/json",
  });
  const selectedTenant = request.headers.get("x-tenant-id");
  // The selected company is an assertion. The RPC resolves identity and scope from the JWT.
  if (selectedTenant) headers.set("x-tenant-id", selectedTenant);
  return send(new URL("/rest/v1/rpc/inventory_import", connection.url), {
    method: "POST",
    headers,
    body: '{"_action":"' + action + '","_data":' + raw + '}',
    signal: request.signal,
  });
}
