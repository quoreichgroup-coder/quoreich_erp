// V660 : portail fournisseur, jumeau de SupplierPortalController (API Java sur site) : mêmes chemins, mêmes réponses.
// Le fournisseur n'a pas de compte. La base vérifie le lien, le code puis la session, et choisit seule la société.
// `invite` et `status` servent l'acheteur, avec son propre jeton. SMTP en TLS implicite sur 465.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.98.0";
import { sendSmtp, validateSmtpConfig, type SmtpConfig, type SmtpConnect } from "../ar-dunning/smtp.ts";

const cors = {
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-portal-session",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const refuse = (error: string, status = error === "session_expired" ? 401 : error === "not_found" ? 404 : 422) => json({ error }, status);
const SECRET = /^[0-9a-f]{64}$/, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACTIONS = ["home", "order", "rfq", "confirm", "ship", "quote", "logout"];
const MAX_FILE = 10 * 1024 * 1024;
const connectTls: SmtpConnect = (hostname, port) => Deno.connectTls({ hostname, port });
function smtpConfig(): SmtpConfig | null {
  try {
    return validateSmtpConfig({ host: Deno.env.get("QERP_SMTP_HOST") ?? "", port: Number(Deno.env.get("QERP_SMTP_PORT") ?? 0), username: Deno.env.get("QERP_SMTP_USERNAME") ?? "",
      password: Deno.env.get("QERP_SMTP_PASSWORD") ?? "", from: Deno.env.get("QERP_SMTP_FROM") ?? "" });
  } catch { return null; }
}
type Mail = { to: string; from_name: string; reply_to?: string | null; subject: string; text: string };
const send = (config: SmtpConfig, m: Mail) => sendSmtp(config, m.to, m.subject, m.text, connectTls, { fromName: m.from_name, replyTo: m.reply_to ?? undefined });

function mimeOf(b: Uint8Array): string | null {
  const starts = (...bytes: number[]) => b.length > 8 && bytes.every((value, i) => b[i] === value);
  return starts(0x25, 0x50, 0x44, 0x46, 0x2d) ? "application/pdf" : starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a) ? "image/png" : starts(0xff, 0xd8, 0xff) ? "image/jpeg" : null;
}
const sha256 = async (bytes: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
/** Clé de refus de la base ; tout autre détail reste dans le journal. */
function refusal(error: { code?: string; message?: string }): Response {
  if (error.code === "QG096" && /^[a-z_]{3,40}$/.test(error.message ?? "")) return refuse(error.message!);
  if (/^(QG|22|23)/.test(error.code ?? "")) return refuse("refused");
  console.error("supplier-portal", error.code);
  return refuse("unavailable", 500);
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return refuse("not_found");
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !key) return refuse("unavailable", 503);
  if (Number(request.headers.get("content-length") ?? 0) > MAX_FILE + 65_536) return refuse("file_too_large");
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const service = createClient(url, key, options);
  const action = new URL(request.url).pathname.split("/").pop() ?? "";
  const session = request.headers.get("x-portal-session") ?? "";
  const portal = (name: string, data: unknown) => service.rpc("purchase_portal_call", { _session: session, _action: name, _data: data });
  try {
    if (action === "invoice") {
      if (!SECRET.test(session)) return refuse("session_expired");
      const me = await portal("whoami", {});
      if (me.error) return refusal(me.error);
      const form = await request.formData(), file = form.get("file"), text = String(form.get("data") ?? "");
      if (!(file instanceof File) || text.length > 10_000) return refuse("refused");
      if (file.size > me.data.max_size_mb * 1024 * 1024) return refuse("file_too_large");
      const bytes = new Uint8Array(await file.arrayBuffer()), mime = mimeOf(bytes);
      if (!mime) return refuse("invalid_file");
      const data = JSON.parse(text);
      if (!data || typeof data !== "object" || Array.isArray(data)) return refuse("refused");
      const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/\.{2,}/g, ".").slice(-80);
      const path = `${me.data.tenant_id}/purchase_portal/${crypto.randomUUID()}/${safe}`;
      const stored = await service.storage.from("documents").upload(path, bytes, { contentType: mime, upsert: false });
      if (stored.error) return refuse("unavailable", 503);
      const done = await portal("invoice", { ...data, storage_path: path, mime_type: mime, file_name: file.name, size_bytes: bytes.length, sha256: await sha256(bytes) });
      if (done.error) { await service.storage.from("documents").remove([path]); return refusal(done.error); }
      return json(done.data);
    }

    const raw = await request.text();
    if (raw.length > 524_288) return refuse("refused");
    const input = JSON.parse(raw || "{}");
    if (!input || typeof input !== "object" || Array.isArray(input)) return refuse("refused");

    if (action === "status" || action === "invite") {
      const user = createClient(url, anon, { ...options, global: { headers: { Authorization: request.headers.get("authorization") ?? "" } } });
      const { data: identity, error } = await user.auth.getUser();
      if (error || !identity.user) return json({ error: "Session invalide ou expirée." }, 401);
      const config = smtpConfig();
      if (action === "status") return json({ mail_configured: config !== null });
      if (!UUID.test(input.supplier_id ?? "") || (input.rfq_id && !UUID.test(input.rfq_id))) return json({ error: "Fournisseur invalide." }, 400);
      const invited = await user.rpc("purchase_portal_invite", { _supplier: input.supplier_id, _language: input.language === "en" ? "en" : "fr", _rfq: input.rfq_id ?? null });
      if (invited.error) {
        const { code, message } = invited.error, known = code === "42501" || /^QG\d{3}$/.test(code ?? "");
        return json(known ? { code, error: message } : { error: "L'invitation n'a pas pu être préparée." }, code === "42501" ? 403 : known ? 422 : 500);
      }
      const { mail, access_id, ...access } = invited.data;
      let sent = false;
      if (input.send === true && config) {
        try { await send(config, mail); sent = true; await service.rpc("purchase_portal_invited", { _access: access_id }); } catch { /* lien rendu à l'acheteur, qui peut le copier */ }
      }
      return json({ ...access, sent, mail_configured: config !== null });
    }

    if (action === "code") {
      if (!SECRET.test(input.token ?? "")) return refuse("invalid_link");
      const config = smtpConfig();
      if (!config) return refuse("mail_unavailable", 503);
      const { data, error } = await service.rpc("purchase_portal_code", { _token: input.token });
      if (error) return refusal(error);
      const { mail, ...rest } = data;
      if (mail) { try { await send(config, mail); } catch { return refuse("mail_unavailable", 503); } }
      return json(rest);
    }
    if (action === "open") {
      if (!SECRET.test(input.token ?? "")) return refuse("invalid_link");
      const { data, error } = await service.rpc("purchase_portal_open", { _token: input.token, _code: String(input.code ?? "") });
      return error ? refusal(error) : json(data);
    }

    if (!SECRET.test(session)) return refuse("session_expired");
    if (action === "document") {
      if (!UUID.test(input.poId ?? "")) return refuse("refused");
      const { data, error } = await service.rpc("purchase_portal_document", { _session: session, _po: input.poId });
      if (error) return refusal(error);
      const file = await service.storage.from("issued-documents").download(data.storage_path);
      if (file.error) return refuse("not_found");
      const pdf = new Uint8Array(await file.data.arrayBuffer());
      if (await sha256(pdf) !== data.pdf_sha256) return refuse("not_found");
      return new Response(pdf, { headers: { ...cors, "Content-Type": "application/pdf", "Cache-Control": "no-store" } });
    }
    if (!ACTIONS.includes(action)) return refuse("not_found");
    const { data, error } = await portal(action, input);
    return error ? refusal(error) : json(data);
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) return refuse("refused");
    console.error("supplier-portal", error instanceof Error ? error.name : "erreur");
    return refuse("unavailable", 500);
  }
});
