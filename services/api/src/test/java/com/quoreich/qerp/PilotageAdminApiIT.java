package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.tenant.TenantContextHolder;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Pilotage, administration, import et IA par l'API (sur site) : jeux de données des tableaux de bord limités à la
 * société, consolidation par la liste fermée, modules, invitations, import tout-ou-rien des lignes valides, analyse
 * IA refusée proprement sans fournisseur configuré (et tracée dans l'historique), planification.
 */
@SpringBootTest(properties = {"qerp.ai.base-url=", "qerp.ai.model="})
@AutoConfigureMockMvc
class PilotageAdminApiIT {

  private static final String DATABASE = "qerp_it_pilotage_admin_api";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;
  @Autowired private com.quoreich.qerp.modules.ai.AiScheduler scheduler;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A);
    TenantContextHolder.clear();
  }

  private static RequestPostProcessor as(String user) {
    return jwt().jwt(b -> b.subject(user));
  }

  private JsonNode envoyer(String method, String path, String body, int expected) throws Exception {
    var req = "PUT".equals(method) ? MockMvcRequestBuilders.put(path) : MockMvcRequestBuilders.post(path);
    var resp = mvc.perform(req.with(as(ADMIN)).contentType(MediaType.APPLICATION_JSON).content(body)).andReturn().getResponse();
    String r = resp.getContentAsString();
    assertThat(resp.getStatus()).as(path + " → " + r).isEqualTo(expected);
    return r.isBlank() ? null : json.readTree(r);
  }

  @Test
  @DisplayName("tableaux de bord de la société, échéanciers, consolidation par la liste fermée")
  void pilotage() throws Exception {
    long facturesA = Long.parseLong(PostgresFixture.textAsAdmin(DATABASE, "SELECT count(*)::text FROM ar_invoices WHERE status NOT IN ('draft', 'cancelled') AND tenant_id = '" + A + "'"));
    JsonNode tableau = json.readTree(mvc.perform(get("/api/v1/pilotage/dashboard").with(as(ADMIN))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    long factures = 0;
    java.math.BigDecimal total = java.math.BigDecimal.ZERO;
    for (JsonNode l : tableau.get("ar")) {
      factures += l.get("count").asLong();
      total = total.add(l.get("total").decimalValue());
    }
    assertThat(factures).isEqualTo(facturesA);
    assertThat(total).isEqualByComparingTo(PostgresFixture.textAsAdmin(DATABASE, "SELECT coalesce(sum(total),0)::text FROM ar_invoices WHERE status NOT IN ('draft', 'cancelled') AND tenant_id = '" + A + "'"));
    mvc.perform(get("/api/v1/pilotage/cfo").with(as(ADMIN))).andExpect(status().isOk()).andExpect(jsonPath("$.banks").isArray())
        .andExpect(jsonPath("$.draftReconciliations").isNumber());
    mvc.perform(get("/api/v1/pilotage/overdue/ar").param("ascending", "false").with(as(ADMIN))).andExpect(status().isOk());
    mvc.perform(get("/api/v1/pilotage/overdue/ar_invoices").with(as(ADMIN))).andExpect(status().isNotFound());
    JsonNode societes = envoyer("POST", "/api/v1/pilotage/actions/get_accessible_tenants", "{}", 200);
    assertThat(societes.toString()).contains(A).doesNotContain(PostgresFixture.BETA_TENANT);
    envoyer("POST", "/api/v1/pilotage/actions/delete_tenant", "{}", 404);
  }

  @Test
  @DisplayName("modules, invitations, import des lignes valides dans la société de l'appelant")
  void administration() throws Exception {
    JsonNode preview = envoyer("POST", "/api/v1/admin/modules/Projects/preview", "{}", 200);
    assertThat(preview.get("requested").asString()).isEqualTo("ProjectAccounting");
    envoyer("POST", "/api/v1/admin/modules/Projects/activate", "{\"modules\":" + preview.get("modules") + "}", 200);
    envoyer("POST", "/api/v1/admin/modules/ProjectAccounting/deactivate", "{}", 200);
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT status FROM tenant_modules WHERE tenant_id = '" + A + "' AND module_name = 'ProjectAccounting'")).isEqualTo("inactive");
    envoyer("POST", "/api/v1/admin/modules/ProjectAccounting/activate", "{\"modules\":" + preview.get("modules") + "}", 200);
    String code = envoyer("POST", "/api/v1/admin/invitations", "{\"validDays\":3,\"note\":\"Comptable\"}", 200).get("code").asString();
    mvc.perform(get("/api/v1/admin/invitations").with(as(ADMIN))).andExpect(status().isOk()).andExpect(jsonPath("$[?(@.code == '" + code + "')]").isNotEmpty());

    JsonNode r = envoyer("POST", "/api/v1/import", "{\"entity\":\"customers\",\"rows\":[{\"name\":\"Import API SARL\",\"email\":\"x@y.bf\"},{\"name\":\"Import falsifié\",\"credit_limit\":999999,\"tenant_id\":\""
        + PostgresFixture.BETA_TENANT + "\"},{\"email\":\"sans-nom@y.bf\"}]}", 200);
    assertThat(r.get("inserted").asInt()).isEqualTo(1);
    assertThat(r.get("skipped").asInt()).isEqualTo(2);
    assertThat(r.get("errors").get(0).get("message").asString()).as("colonne hors liste refusée, jamais ignorée").contains("credit_limit", "tenant_id");
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT tenant_id::text || ' ' || COALESCE(credit_limit, 0)::text FROM customers WHERE name = 'Import API SARL'"))
        .as("société imposée par le serveur").startsWith(A + " ").doesNotContain("999999");
    envoyer("POST", "/api/v1/import", "{\"entity\":\"profiles\",\"rows\":[]}", 400);
  }

  @Test
  @DisplayName("analyse IA sans fournisseur : refus explicite tracé dans l'historique ; planification")
  void ia() throws Exception {
    JsonNode refus = envoyer("POST", "/api/v1/ai/cashflow-forecast", "{\"horizons\":[30]}", 503);
    assertThat(refus.toString()).contains("IA non configurée");
    mvc.perform(get("/api/v1/ai/history").param("type", "cashflow_forecast").with(as(ADMIN))).andExpect(status().isOk())
        .andExpect(jsonPath("$[0].status").value("error")).andExpect(jsonPath("$[0].inputs.buckets.30j").exists());
    envoyer("PUT", "/api/v1/ai/schedules", "{\"analysis_type\":\"gl_anomaly_detection\",\"frequency\":\"weekly\",\"enabled\":true,\"params\":{\"days\":14}}", 200);
    mvc.perform(get("/api/v1/ai/schedules").with(as(ADMIN))).andExpect(status().isOk()).andExpect(jsonPath("$[0].frequency").value("weekly"));
  }

  @Test
  @DisplayName("analyse planifiée échue : réservée, exécutée au nom de son auteur dans sa société, tracée, reprogrammée")
  void analysePlanifiee() throws Exception {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO ai_analysis_schedules (tenant_id, analysis_type, frequency, enabled, params, next_run_at, created_by)"
        + " VALUES ('" + A + "', 'cashflow_forecast', 'weekly', true, '{\"horizons\":[45]}', now() - interval '1 hour', '" + ADMIN + "')"
        + " ON CONFLICT (tenant_id, analysis_type) DO UPDATE SET enabled = true, frequency = 'weekly', next_run_at = now() - interval '1 hour', created_by = EXCLUDED.created_by");
    assertThat(scheduler.runDue()).isGreaterThanOrEqualTo(1);
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT created_by::text || ' ' || status || ' ' || (inputs -> 'buckets' ? '45j')::text FROM ai_analysis_history"
        + " WHERE tenant_id = '" + A + "' AND trigger_source = 'scheduled' ORDER BY created_at DESC LIMIT 1"))
        .as("au nom de l'auteur, fournisseur absent = erreur tracée, paramètres de la planification").isEqualTo(ADMIN + " error true");
    assertThat(PostgresFixture.textAsAdmin(DATABASE, "SELECT (next_run_at > now() + interval '6 days')::text FROM ai_analysis_schedules WHERE tenant_id = '" + A
        + "' AND analysis_type = 'cashflow_forecast'")).isEqualTo("true");
    assertThat(scheduler.runDue()).as("rien d'échu au second passage").isZero();
  }
}
