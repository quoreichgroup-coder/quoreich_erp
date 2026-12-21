package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import com.quoreich.qerp.tenant.TenantContextHolder;
import java.nio.charset.StandardCharsets;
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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * V413 : l'API dépose des demandes, sous les droits de l'appelant et pour sa seule société ; un Load attend une autre
 * personne ; le journal reste fermé. L'exécution (service.sh) n'est pas testée ici : elle exige psql et pg_dump.
 */
@SpringBootTest
@AutoConfigureMockMvc
class SauvegardesApiIT {

  private static final String DATABASE = "qerp_it_sauvegardes_api";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String ADMIN_B = PostgresFixture.BETA_USER;
  private static final String SECOND = "aaaaaaaa-0000-0000-0000-0000000000b2";
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-0000000000b3";
  private static final String ARCHIVE = "cccccccc-0000-0000-0000-000000000001";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    for (String u : new String[] {SECOND, LECTEUR}) {
      base("INSERT INTO auth.users(id) VALUES ('" + u + "') ON CONFLICT DO NOTHING");
      base("INSERT INTO profiles(id, tenant_id, full_name) VALUES ('" + u + "', '" + A + "', 'Membre') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    }
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, SECOND, "admin", A, LECTEUR, "viewer", A, ADMIN_B, "admin", B);
    base("DELETE FROM qerp_jobs.backup_requests");
    base("DELETE FROM qerp_jobs.backup_archives");
    base("INSERT INTO qerp_jobs.backup_archives(id, tenant_id, file_name, sha256, schema_version, row_count, file_count, missing_files, size_bytes) VALUES ('"
        + ARCHIVE + "', '" + A + "', 'societe-a.tar.gz', repeat('a', 64), 'V413', 10, 0, 0, 100)");
    base("INSERT INTO qerp_jobs.backup_service DEFAULT VALUES ON CONFLICT (singleton) DO UPDATE SET last_seen = now()");
    TenantContextHolder.clear();
  }

  private static void base(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private JsonNode appeler(MockHttpServletRequestBuilder req, String user, int attendu) throws Exception {
    var r = mvc.perform(req.with(jwt().jwt(j -> j.subject(user))).contentType(MediaType.APPLICATION_JSON)).andReturn().getResponse();
    String corps = r.getContentAsString(StandardCharsets.UTF_8);
    assertThat(r.getStatus()).as(corps).isEqualTo(attendu);
    return corps.isBlank() ? null : json.readTree(corps);
  }

  private JsonNode poster(String chemin, String user, String corps, int attendu) throws Exception {
    return appeler(post("/api/v1/admin/backups" + chemin).content(corps), user, attendu);
  }

  private JsonNode vue(String user) throws Exception {
    return appeler(get("/api/v1/admin/backups"), user, 200);
  }

  private String nom() {
    return PostgresFixture.textAsAdmin(DATABASE, "SELECT name FROM tenants WHERE id = '" + A + "'");
  }

  @Test
  @DisplayName("sauvegarde : droit, motif, service présent, une demande à la fois, annulation par le demandeur")
  void sauvegarde() throws Exception {
    poster("/dumps", LECTEUR, "{\"reason\":\"x\"}", 403);
    appeler(get("/api/v1/admin/backups"), LECTEUR, 403);
    poster("/dumps", ADMIN, "{\"reason\":\" \"}", 422);
    String id = poster("/dumps", ADMIN, "{\"reason\":\"Avant clôture\"}", 200).asString();
    assertThat(poster("/dumps", SECOND, "{\"reason\":\"bis\"}", 422).toString()).contains("déjà en cours");
    poster("/requests/" + id + "/cancel", SECOND, "{}", 422);
    poster("/requests/" + id + "/cancel", ADMIN, "{}", 200);
    assertThat(vue(ADMIN).get("requests").get(0).get("status").asString()).isEqualTo("cancelled");
    base("UPDATE qerp_jobs.backup_service SET last_seen = now() - interval '10 minutes'");
    assertThat(poster("/dumps", ADMIN, "{\"reason\":\"x\"}", 422).toString()).contains("ne répond pas");
    assertThat(vue(ADMIN).get("service_available").asBoolean()).isFalse();
  }

  @Test
  @DisplayName("rechargement : nom exact, autre personne, motif du refus, jamais l'archive d'une autre société")
  void rechargement() throws Exception {
    String corps = "{\"archiveId\":\"" + ARCHIVE + "\",\"companyName\":\"%s\",\"reason\":\"Retour\"}";
    poster("/loads", LECTEUR, corps.formatted(nom()), 403);
    assertThat(poster("/loads", ADMIN, corps.formatted("autre"), 422).toString()).contains("nom exact");
    assertThat(poster("/loads", ADMIN_B, corps.formatted(nom()), 422).toString()).contains("introuvable");
    String id = poster("/loads", ADMIN, corps.formatted(nom()), 200).asString();
    assertThat(vue(ADMIN_B).get("archives").size()).isZero();
    assertThat(vue(ADMIN_B).get("requests").size()).isZero();
    assertThat(poster("/requests/" + id + "/decision", ADMIN, "{\"approve\":true}", 422).toString()).contains("autre personne");
    poster("/requests/" + id + "/decision", ADMIN_B, "{\"approve\":true}", 422);
    poster("/requests/" + id + "/decision", LECTEUR, "{\"approve\":true}", 403);
    poster("/requests/" + id + "/decision", SECOND, "{\"approve\":false}", 422);
    poster("/requests/" + id + "/decision", SECOND, "{\"approve\":false,\"comment\":\"Pas maintenant\"}", 200);
    id = poster("/loads", ADMIN, corps.formatted(nom()), 200).asString();
    poster("/requests/" + id + "/decision", SECOND, "{\"approve\":true}", 200);
    JsonNode demande = vue(ADMIN).get("requests").get(0);
    assertThat(demande.get("status").asString()).isEqualTo("queued");
    assertThat(demande.has("tenant_id")).isFalse();
    poster("/requests/" + id + "/decision", SECOND, "{\"approve\":true}", 422);
  }

  @Test
  @DisplayName("journal et archives fermés aux rôles applicatifs")
  void journalFerme() {
    for (String role : new String[] {"authenticated", "qerp_api"}) {
      for (String table : new String[] {"backup_requests", "backup_archives", "backup_service"}) {
        assertThat(PostgresFixture.textAsAdmin(DATABASE,
            "SELECT has_table_privilege('" + role + "', 'qerp_jobs." + table + "', 'SELECT, INSERT, UPDATE, DELETE')::text")).isEqualTo("false");
      }
    }
    assertThat(PostgresFixture.textAsAdmin(DATABASE,
        "SELECT has_function_privilege('qerp_api', 'qerp_jobs.backup_insert(uuid, text, uuid, text, text)', 'EXECUTE')::text")).isEqualTo("false");
  }
}
