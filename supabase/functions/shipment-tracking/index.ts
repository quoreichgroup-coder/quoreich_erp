// Edge function : shipment-tracking (V656) — jumelle de ShipmentTracker (API Java sur site).
// Lit les suivis de conteneurs arrivés à échéance chez la compagnie maritime ou chez ShipsGo, puis les enregistre.
//
// AUTH : `verify_jwt = false`, la fonction s'authentifie elle-même :
//   1. planificateur (pg_cron ou externe) : en-tête `x-scheduler-secret: <SHIPMENT_TRACKING_SECRET>`, tous les suivis à échéance ;
//   2. utilisateur : son jeton et { "import_file_id": "…" }, ce dossier seulement, avec le droit procurement.import.
// Les clés des sources ne sortent ni dans la réponse, ni dans le journal.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.98.0";
import { readSource, type Job } from "./source.ts";

const cors = {
  "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-scheduler-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (request.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
  const url = Deno.env.get("SUPABASE_URL"), anon = Deno.env.get("SUPABASE_ANON_KEY"), key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !key) return json({ error: "Service non configuré." }, 503);
  const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const secret = Deno.env.get("SHIPMENT_TRACKING_SECRET") ?? "";
  let file: string | null = null;
  if (!secret || request.headers.get("x-scheduler-secret") !== secret) {
    const authorization = request.headers.get("authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) return json({ error: "Authentification requise." }, 401);
    const user = createClient(url, anon, { ...options, global: { headers: { Authorization: authorization } } });
    const { data: identity, error } = await user.auth.getUser();
    if (error || !identity.user) return json({ error: "Session invalide ou expirée." }, 401);
    const input = await request.json().catch(() => null);
    if (typeof input?.import_file_id !== "string" || !uuid.test(input.import_file_id)) return json({ error: "Dossier invalide." }, 400);
    file = input.import_file_id;
    const allowed = await user.rpc("has_permission", { _user_id: identity.user.id, _code: "procurement.import" });
    // Lu avec les droits de l'appelant : le dossier d'une autre société reste invisible.
    const visible = await user.from("import_files").select("id").eq("id", file).maybeSingle();
    if (allowed.data !== true || !visible.data) return json({ error: "Dossier inaccessible." }, 403);
  }

  const service = createClient(url, key, options);
  const claimed = await service.rpc("shipment_tracking_claim", { _limit: 20, _import_file: file });
  if (claimed.error) { console.error("shipment-tracking claim", claimed.error.code); return json({ error: "Suivi indisponible." }, 500); }
  let added = 0;
  // Cinq lectures à la fois : la fonction tient dans sa durée sans dépasser les limites des sources.
  const jobs = (claimed.data ?? []) as Job[];
  for (let i = 0; i < jobs.length; i += 5) {
    const results = await Promise.all(jobs.slice(i, i + 5).map(async (job) => {
      const answer = await readSource(job);
      const store = (result: object) => service.rpc("shipment_tracking_store", { _tracking: job.id, _result: { ...result, lease: job.lease } });
      let stored = await store(answer);
      if (stored.error) {
        console.error("shipment-tracking store", job.id, stored.error.code);
        // Sans cet état, le suivi serait relu tous les quarts d'heure et l'inscription payante refaite.
        stored = await store({ outcome: "error", message: "Réponse illisible", external_id: answer.external_id });
      }
      return Number(stored.data?.added ?? 0);
    }));
    added += results.reduce((a, b) => a + b, 0);
  }
  console.log(JSON.stringify({ audit: "shipment-tracking", read: jobs.length, added, scheduled: file === null, ts: new Date().toISOString() }));
  return json({ read: jobs.length, added });
});
