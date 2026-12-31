// V652 : bon de commande relu puis envoyé par l'acheteur. La réservation passe avec son jeton (droits, société, module) ;
// seul le serveur marque un envoi parti. SMTP en TLS implicite sur 465 : 25 et 587 sont fermés aux fonctions hébergées.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.98.0";
import { sendSmtp, validateSmtpConfig, type SmtpConfig, type SmtpConnect } from "../ar-dunning/smtp.ts";

const cors = {
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const smtpConfig = (): SmtpConfig => validateSmtpConfig({
  host: Deno.env.get("QERP_SMTP_HOST") ?? "", port: Number(Deno.env.get("QERP_SMTP_PORT") ?? 0),
  username: Deno.env.get("QERP_SMTP_USERNAME") ?? "", password: Deno.env.get("QERP_SMTP_PASSWORD") ?? "",
  from: Deno.env.get("QERP_SMTP_FROM") ?? "",
});
const connectTls: SmtpConnect = (hostname, port) => Deno.connectTls({ hostname, port });
const FIELDS = ["action", "po_id", "edition_id", "recipient", "copy_to", "subject", "message", "again"];

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  const authorization = request.headers.get("authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return json({ error: "Authentification requise." }, 401);
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !key) return json({ error: "Le service d'envoi n'est pas configuré." }, 503);
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const user = createClient(url, anon, { ...options, global: { headers: { Authorization: authorization } } });
  const { data: identity, error: authError } = await user.auth.getUser();
  if (authError || !identity.user) return json({ error: "Session invalide ou expirée." }, 401);

  let input: Record<string, unknown>;
  try {
    const raw = await request.text(); if (raw.length > 32_768) return json({ error: "Demande trop volumineuse." }, 413);
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((field) => !FIELDS.includes(field))) throw new Error();
    input = value as Record<string, unknown>;
  } catch { return json({ error: "Demande JSON invalide." }, 400); }

  let config: SmtpConfig | null = null;
  try { config = smtpConfig(); } catch { /* serveur de courriel absent : signalé à l'écran */ }
  if (input.action === "status") return json({ configured: config !== null });
  if (input.action !== "send") return json({ error: "Action invalide." }, 400);
  if (!config) return json({ error: "Le serveur de courriel n'est pas configuré." }, 503);
  if (![input.po_id, input.edition_id].every((id) => typeof id === "string" && uuid.test(id))) return json({ error: "Commande ou document invalide." }, 400);

  const prepared = await user.rpc("purchase_order_email_prepare", { _po: input.po_id, _edition: input.edition_id, _recipient: input.recipient ?? null,
    _copy: input.copy_to ?? null, _subject: input.subject ?? null, _message: input.message ?? null, _again: input.again === true });
  if (prepared.error) {
    const { code, message } = prepared.error;
    if (code === "42501") return json({ code, error: message }, 403);
    return json(/^QG\d{3}$/.test(code ?? "") ? { code, error: message } : { error: "L'envoi n'a pas pu être préparé." }, /^QG\d{3}$/.test(code ?? "") ? 422 : 500);
  }

  const service = createClient(url, key, options);
  const claim = await service.rpc("purchase_order_email_claim", { _id: prepared.data.id, _actor: identity.user.id });
  if (claim.error) return json({ error: "Cet envoi a déjà été traité." }, 409);
  const mail = claim.data;
  let outcome = "sent", errorText: string | null = null;
  try {
    const file = await service.storage.from("issued-documents").download(mail.storage_path);
    if (file.error || file.data.size > 25 * 1024 * 1024) throw new Error("document");
    const pdf = new Uint8Array(await file.data.arrayBuffer());
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", pdf))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    if (hash !== mail.pdf_sha256) throw new Error("document");
    await sendSmtp(config, mail.recipient, mail.subject, mail.message, connectTls, { fromName: mail.sender_name, copy: mail.copy_to, replyTo: mail.reply_to,
      fileName: `${String(mail.reference).replace(/[^A-Za-z0-9._-]/g, "_")}.pdf`, pdf });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    outcome = reason === "smtp_delivery_uncertain" ? "uncertain" : "failed";
    errorText = reason === "document" ? "Document archivé indisponible"
      : outcome === "failed" ? "Le serveur de courriel a refusé le message" : "Le serveur de courriel n'a pas confirmé l'acceptation";
  }
  const finished = await service.rpc("purchase_order_email_finish", { _id: mail.id, _outcome: outcome, _error: errorText });
  if (finished.error) return json({ error: "L'envoi est terminé mais son journal n'a pas pu être écrit : vérifiez avant de renvoyer." }, 500);
  return json(finished.data);
});
