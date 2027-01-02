// Edge Function: import-data
// Validates and bulk-inserts records from a CSV/Excel-derived JSON payload.
// Supports: customers, suppliers, gl_accounts, items, ar_invoices, ap_invoices

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { relayCatalogueImport } from "./items.ts";
import type { ImportNumberFormat } from "../_shared/import-numbers.ts";
import {
  allowedFields,
  type EntityType,
  normalizeRow,
  partyField,
  prepareImportRows,
  requiredFields,
} from "./lib.ts";
import { blank, isIdentifier, type Party } from "./rows.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-tenant-id",
};

interface ImportPayload {
  entity: EntityType;
  rows: unknown[];
  number_format?: ImportNumberFormat;
}

// Re-export for tests that import this module via index. The pure logic lives
// in ./lib.ts and is fully covered by index.test.ts.
export { allowedFields, normalizeRow, requiredFields };


Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseAnonKey = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ??
      Deno.env.get("SUPABASE_ANON_KEY")!;

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user }, error: userErr } = await supabase.auth.getUser();
    if (userErr || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const target = new URL(req.url).searchParams;
    if (target.get("entity") === "items") {
      const result = await relayCatalogueImport(req, target.get("action"), {
        url: supabaseUrl, key: supabaseAnonKey, authorization: authHeader,
      });
      return new Response(result.body, {
        status: result.status,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const incoming: unknown = await req.json().catch(() => null);
    if (incoming && typeof incoming === "object" && "entity" in incoming && incoming.entity === "items") {
      return Response.json({ error: "Utilisez l’aperçu de l’import du catalogue pour les articles." }, {
        status: 400, headers: corsHeaders,
      });
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("tenant_id")
      .eq("id", user.id)
      .single();

    if (!profile?.tenant_id) {
      return new Response(JSON.stringify({ error: "No tenant assigned" }), {
        status: 403,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = incoming as ImportPayload | null;
    if (typeof body?.entity !== "string" || !body.entity || !Array.isArray(body.rows)) {
      return new Response(
        JSON.stringify({ error: "Invalid payload: entity & rows required" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (!Object.hasOwn(requiredFields, body.entity)) {
      return new Response(
        JSON.stringify({ error: `Unsupported entity: ${body.entity}` }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const format = body.number_format;
    if (format !== undefined && format !== "fr" && format !== "en") {
      return new Response(
        JSON.stringify({ error: "number_format doit être fr ou en" }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    // Tiers désignés par leur nom ou leur numéro fiscal : lus sous la RLS de la personne, seulement si le fichier en contient.
    const parties: Party[] = [];
    const party = partyField(body.entity);
    const cell = (row: unknown) => (row && typeof row === "object" ? (row as Record<string, unknown>)[party!] : null);
    if (party && body.rows.some((row) => !blank(cell(row)) && !isIdentifier(cell(row)))) {
      for (let from = 0; ; from += 1000) {
        const { data, error } = await supabase.from(party === "customer_id" ? "customers" : "suppliers")
          .select("id, name, tax_id").eq("tenant_id", profile.tenant_id).order("id").range(from, from + 999);
        if (error) throw error;
        parties.push(...(data as Party[]));
        if (data.length < 1000) break;
      }
    }

    const { errors, validRows } = prepareImportRows(body.entity, body.rows, format, parties);
    const skipped = body.rows.length - validRows.length;
    for (const row of validRows) {
      row.tenant_id = profile.tenant_id;
      if (body.entity === "ar_invoices" || body.entity === "ap_invoices") {
        row.created_by = user.id;
      }
    }

    let inserted = 0;
    if (validRows.length) {
      const { data, error } = await supabase
        .from(body.entity)
        .insert(validRows, { defaultToNull: false })
        .select("id");
      if (error) {
        console.error("import-data insert error", error);
        // Refus de la base rendu tel quel, comme sur site (DatabaseRefusalAdvice) ; une panne reste générale.
        const code = String(error.code ?? "");
        const refused = code.startsWith("QG") || /^(42501|P0001|22|23)/.test(code);
        return new Response(
          JSON.stringify({
            error: refused ? error.message : "Le serveur a rencontré une erreur : réessayez, ou contactez l'administrateur",
            code,
            inserted: 0,
            errors,
          }),
          { status: !refused ? 500 : code === "42501" ? 403 : /^2350[35]$/.test(code) ? 409 : 422, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
      inserted = data?.length ?? 0;
    }

    // Audit trail (visible via edge function logs). Keep PII out — log only counts.
    console.log(JSON.stringify({
      audit: "import-data",
      user_id: user.id,
      tenant_id: profile.tenant_id,
      entity: body.entity,
      total: body.rows.length,
      inserted,
      skipped,
      ts: new Date().toISOString(),
    }));

    return new Response(
      JSON.stringify({
        success: true,
        entity: body.entity,
        total: body.rows.length,
        inserted,
        skipped,
        errors,
      }),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (e) {
    console.error("import-data error", e);
    return new Response(
      JSON.stringify({ error: "Internal server error" }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
