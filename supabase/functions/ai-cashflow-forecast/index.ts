// Edge function: ai-cashflow-forecast
// Aggregates AR/AP open invoices + bank balances and asks the AI to project cash flow
// over user-supplied horizons (default 30/60/90 days) or a custom date range.
// Persists each run into ai_analysis_history.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.0";
import { chatCompletion, readAiConfig, toolArguments } from "../_shared/ai-provider.ts";
import { AI_REFUSED, mayRunAi } from "../_shared/ai-access.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

interface RequestBody {
  horizons?: number[];
  from?: string;
  to?: string;
  trigger_source?: "manual" | "scheduled";
  tenant_id?: string; // Only honored when called by service role (scheduler)
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const startedAt = Date.now();

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const body = (await req.json().catch(() => ({}))) as RequestBody;

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const anonKey = Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ?? Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

    // Detect service-role invocation (scheduler)
    const isService = authHeader.includes(serviceKey);
    const triggerSource = body.trigger_source ?? (isService ? "scheduled" : "manual");

    let tenantId: string | null = null;
    let userId: string | null = null;
    // Données lues avec le jeton de la personne (RLS) ; la clé de service ne lit que pour le planificateur.
    let reader = createClient(supabaseUrl, serviceKey);

    if (isService && body.tenant_id) {
      tenantId = body.tenant_id;
    } else {
      const supaUser = createClient(supabaseUrl, anonKey, {
        global: { headers: { Authorization: authHeader } },
      });
      const { data: { user } } = await supaUser.auth.getUser();
      if (!user) {
        return new Response(JSON.stringify({ error: "Unauthorized" }), {
          status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      userId = user.id;
      // Par la fonction de contrôle, pas par le profil : elle ne rend rien tant que le second facteur dû n'est pas donné (V701).
      const { data: tenant } = await supaUser.rpc("get_user_tenant_id", { _user_id: user.id });
      tenantId = tenant ?? null;
      if (tenantId && !(await mayRunAi(supaUser))) {
        return new Response(JSON.stringify({ error: AI_REFUSED }), {
          status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }
      reader = supaUser;
    }

    if (!tenantId) {
      return new Response(JSON.stringify({ error: "No tenant" }), {
        status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Use service role for history persistence only (tenant_id set here)
    const supabase = createClient(supabaseUrl, serviceKey);

    // Resolve horizons
    let horizons: number[] = [30, 60, 90];
    if (Array.isArray(body.horizons) && body.horizons.length > 0) {
      horizons = [...new Set(body.horizons.map((n) => Math.max(1, Math.min(365, Math.round(Number(n))))))]
        .sort((a, b) => a - b)
        .slice(0, 6);
    } else if (body.from && body.to) {
      const from = new Date(body.from);
      const to = new Date(body.to);
      const diff = Math.max(1, Math.round((to.getTime() - from.getTime()) / 86400000));
      horizons = [diff];
    }

    // Chiffres calculés par la base (V816), les mêmes que sur site.
    const { data: inputs, error: inputsError } = await reader.rpc("ai_cashflow_inputs", { _tenant: tenantId, _horizons: horizons });
    if (inputsError) throw inputsError;
    const summary = inputs as { currency: string } & Record<string, unknown>;

    // Fournisseur d'IA choisi par les secrets AI_BASE_URL / AI_API_KEY / AI_MODEL (voir _shared).
    const aiConfig = readAiConfig((name) => Deno.env.get(name));
    if ("error" in aiConfig) throw new Error(aiConfig.error);

    const horizonEnum = horizons.map((d) => `${d}j`);
    const aiResp = await chatCompletion(aiConfig, {
        messages: [
          {
            role: "system",
            content: "Tu es un analyste financier ERP. Tu produis des prévisions de trésorerie courtes, en français, basées uniquement sur les chiffres fournis. Sois factuel et concis.",
          },
          {
            role: "user",
            content: `Données du tenant (devise ${summary.currency}):\n${JSON.stringify(summary, null, 2)}\n\nProduis une prévision pour CHACUN des horizons demandés (${horizonEnum.join(", ")}) et 2-3 recommandations.`,
          },
        ],
        tools: [{
          type: "function",
          function: {
            name: "cashflow_forecast",
            description: "Prévision de trésorerie structurée",
            parameters: {
              type: "object",
              properties: {
                projections: {
                  type: "array",
                  items: {
                    type: "object",
                    properties: {
                      horizon: { type: "string", enum: horizonEnum },
                      projected_cash: { type: "number" },
                      net_movement: { type: "number" },
                      confidence: { type: "string", enum: ["low", "medium", "high"] },
                    },
                    required: ["horizon", "projected_cash", "net_movement", "confidence"],
                  },
                },
                summary: { type: "string" },
                recommendations: { type: "array", items: { type: "string" } },
                risk_level: { type: "string", enum: ["low", "medium", "high"] },
              },
              required: ["projections", "summary", "recommendations", "risk_level"],
            },
          },
        }],
        tool_choice: { type: "function", function: { name: "cashflow_forecast" } },
    });

    if (!aiResp.ok) {
      const code = aiResp.status;
      const errMsg = aiResp.message;
      await supabase.from("ai_analysis_history").insert({
        tenant_id: tenantId,
        analysis_type: "cashflow_forecast",
        trigger_source: triggerSource,
        status: "error",
        params: { horizons, from: body.from, to: body.to },
        result: {},
        inputs: summary,
        error_message: errMsg,
        duration_ms: Date.now() - startedAt,
        created_by: userId,
      });
      return new Response(JSON.stringify({ error: errMsg }), {
        status: code === 429 || code === 402 || code === 503 ? code : 502,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const aiJson = aiResp.json;
    const forecast = toolArguments(aiJson) ?? null;

    const payload = { forecast, inputs: summary };

    await supabase.from("ai_analysis_history").insert({
      tenant_id: tenantId,
      analysis_type: "cashflow_forecast",
      trigger_source: triggerSource,
      status: forecast ? "success" : "partial",
      params: { horizons, from: body.from, to: body.to },
      result: payload,
      inputs: summary,
      duration_ms: Date.now() - startedAt,
      created_by: userId,
    });

    return new Response(JSON.stringify(payload), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    console.error("ai-cashflow-forecast error", e);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
