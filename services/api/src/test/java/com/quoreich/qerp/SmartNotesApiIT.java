package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

import com.quoreich.qerp.tenant.TenantContextHolder;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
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
 * V575 : Smart Notes est éteint par défaut, s'allume par module après décision d'une autre personne, et une note n'est
 * accessible qu'à son auteur, dans sa société, tant que la fonctionnalité est en service.
 */
@SpringBootTest
@AutoConfigureMockMvc
class SmartNotesApiIT {

  private static final String DATABASE = "qerp_it_smart_notes_api";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String ADMIN_B = PostgresFixture.BETA_USER;
  private static final String SECOND = "aaaaaaaa-0000-0000-0000-0000000000c2";
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-0000000000c3";
  private static final String FONCTIONS = "/api/v1/admin/capabilities";
  private static final String NOTES = "/api/v1/notes";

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
    base("DELETE FROM qerp_notes.notes; DELETE FROM qerp_notes.calculations; DELETE FROM qerp_capabilities.activations; DELETE FROM qerp_capabilities.requests");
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
    return appeler(post(chemin).content(corps), user, attendu);
  }

  private String demander(String module) throws Exception {
    return poster(FONCTIONS + "/requests", ADMIN, "{\"capability\":\"smart_notes\",\"module\":\"" + module + "\",\"reason\":\"Besoin\"}", 200).asString();
  }

  private static String etat(String module, boolean allume, int version) {
    return "{\"capability\":\"smart_notes\",\"module\":\"" + module + "\",\"enabled\":" + allume
        + ",\"expectedVersion\":" + version + ",\"reason\":\"Essai\"}";
  }

  private void allumer(String module) throws Exception {
    poster(FONCTIONS + "/requests/" + demander(module) + "/decision", SECOND, "{\"approve\":true}", 200);
    poster(FONCTIONS + "/state", ADMIN, etat(module, true, 0), 200);
  }

  private JsonNode notes(String user, String module, int attendu) throws Exception {
    return chercher(user, module, "", attendu);
  }

  private JsonNode chercher(String user, String module, String texte, int attendu) throws Exception {
    return poster(NOTES + "/search?module=" + module, user, "{\"search\":\"" + texte + "\"}", attendu);
  }

  @Test
  @DisplayName("activation : éteint par défaut, jamais sans décision d'une autre personne, limité au module et à la société")
  void activation() throws Exception {
    assertThat(appeler(get("/api/v1/capabilities/mine"), ADMIN, 200).size()).isZero();
    notes(ADMIN, "GL", 403);
    poster(FONCTIONS + "/state", ADMIN, etat("GL", true, 0), 422);
    poster(FONCTIONS + "/requests", ADMIN, "{\"capability\":\"smart_notes\",\"module\":\"Sales\",\"reason\":\"x\"}", 422);
    poster(FONCTIONS + "/requests", ADMIN, "{\"capability\":\"smart_notes\",\"module\":\"GL\",\"reason\":\" \"}", 422);
    appeler(get(FONCTIONS), LECTEUR, 403);

    String id = demander("GL");
    String decision = FONCTIONS + "/requests/" + id + "/decision";
    assertThat(poster(decision, ADMIN, "{\"approve\":true}", 422).toString()).contains("autre personne");
    poster(decision, ADMIN_B, "{\"approve\":true}", 422);
    poster(decision, LECTEUR, "{\"approve\":true}", 403);
    poster(decision, SECOND, "{\"approve\":false}", 422);
    poster(decision, SECOND, "{\"approve\":true}", 200);
    notes(ADMIN, "GL", 403); // approuvée n'est pas en service
    poster(FONCTIONS + "/state", ADMIN, etat("GL", true, 0), 200);

    notes(ADMIN, "GL", 200);
    notes(ADMIN, "Inventory", 403);
    notes(ADMIN_B, "GL", 403);
    assertThat(appeler(get(FONCTIONS), ADMIN_B, 200).get("requests").size()).isZero();
    poster(FONCTIONS + "/state", ADMIN, etat("GL", false, 0), 409);
    poster(FONCTIONS + "/state", ADMIN, etat("GL", false, 1), 200);
    notes(ADMIN, "GL", 403);
    poster(FONCTIONS + "/state", ADMIN, etat("GL", true, 2), 422); // la demande a déjà servi
  }

  @Test
  @DisplayName("module parent désactivé : la fonctionnalité s'éteint, son retour ne la rallume pas, les notes sont conservées")
  void moduleParent() throws Exception {
    allumer("Maintenance");
    poster(NOTES + "?module=Maintenance", ADMIN, "{\"title\":\"Pompe\"}", 200);
    base("UPDATE tenant_modules SET status = 'inactive' WHERE tenant_id = '" + A + "' AND module_name = 'Maintenance'");
    notes(ADMIN, "Maintenance", 403);
    base("UPDATE tenant_modules SET status = 'active' WHERE tenant_id = '" + A + "' AND module_name = 'Maintenance'");
    notes(ADMIN, "Maintenance", 403);
    rallumer("Maintenance");
    assertThat(notes(ADMIN, "Maintenance", 200).get("total").asInt()).isEqualTo(1);
  }

  private void rallumer(String module) throws Exception {
    poster(FONCTIONS + "/requests/" + demander(module) + "/decision", SECOND, "{\"approve\":true}", 200);
    poster(FONCTIONS + "/state", ADMIN, etat(module, true, 2), 200);
  }

  @Test
  @DisplayName("notes : l'auteur seul lit, modifie et supprime ; un autre administrateur, un lecteur et une autre société n'y accèdent pas")
  void notesPrivees() throws Exception {
    allumer("GL");
    JsonNode n = poster(NOTES + "?module=GL", ADMIN,
        "{\"title\":\"Confidentiel\",\"body\":\"remise 50%\",\"checklist\":[{\"text\":\"appeler\",\"done\":false}],\"pinned\":true}", 200);
    String chemin = NOTES + "/" + n.get("id").asString();
    assertThat(n.has("owner_id")).isFalse();
    assertThat(chercher(ADMIN, "GL", "50%", 200).get("total").asInt()).isEqualTo(1);
    assertThat(chercher(ADMIN, "GL", "5_%", 200).get("total").asInt()).isZero();

    assertThat(notes(SECOND, "GL", 200).get("total").asInt()).isZero();
    appeler(put(chemin).param("module", "GL").content("{\"expected_version\":1,\"body\":\"x\"}"), SECOND, 422);
    appeler(delete(chemin).param("module", "GL").param("expectedVersion", "1"), SECOND, 403);
    notes(LECTEUR, "GL", 403);
    notes(ADMIN_B, "GL", 403);

    assertThat(appeler(put(chemin).param("module", "GL").content("{\"expected_version\":1,\"body\":\"v2\"}"), ADMIN, 200).get("title").asString())
        .isEqualTo("Confidentiel");
    appeler(put(chemin).param("module", "GL").content("{\"expected_version\":1,\"body\":\"perdu\"}"), ADMIN, 409);
    appeler(put(chemin).param("module", "GL").content("{\"body\":\"sans version\"}"), ADMIN, 409);
    // Réponse perdue : la même création, puis la même modification, renvoyées par le même éditeur.
    String editeur = "\"editor\":\"" + UUID.randomUUID() + "\",\"editor_seq\":";
    String cle = "{\"id\":\"" + UUID.randomUUID() + "\"," + editeur;
    JsonNode un = poster(NOTES + "?module=GL", ADMIN, cle + "1,\"body\":\"a\"}", 200);
    JsonNode deux = poster(NOTES + "?module=GL", ADMIN, cle + "2,\"body\":\"ab\"}", 200);
    assertThat(deux.get("id")).isEqualTo(un.get("id"));
    assertThat(deux.get("body").asString()).isEqualTo("ab");
    poster(NOTES + "?module=GL", ADMIN, cle + "1,\"body\":\"a\"}", 409); // première demande arrivée en retard
    poster(NOTES + "?module=GL", SECOND, cle + "3,\"body\":\"vol\"}", 403);
    String neuve = NOTES + "/" + un.get("id").asString();
    assertThat(appeler(put(neuve).param("module", "GL").content("{\"expected_version\":1," + editeur + "3,\"body\":\"abc\"}"), ADMIN, 200).get("version").asInt()).isEqualTo(3);
    appeler(put(neuve).param("module", "GL").content("{\"expected_version\":3,\"body\":\"autre fenêtre\"}"), ADMIN, 200);
    appeler(put(neuve).param("module", "GL").content("{\"expected_version\":3," + editeur + "4,\"body\":\"abcd\"}"), ADMIN, 409);
    assertThat(chercher(ADMIN, "GL", "autre fenêtre", 200).get("total").asInt()).isEqualTo(1);
    appeler(delete(neuve).param("module", "GL").param("expectedVersion", "4"), ADMIN, 200);
    appeler(put(neuve).param("module", "GL").content("{\"body\":\"sans version\"}"), ADMIN, 422);
    poster(NOTES + "?module=GL", ADMIN, "{\"owner_id\":\"" + SECOND + "\"}", 422);
    poster(NOTES + "?module=GL", ADMIN, "{\"body\":\"a\\u0000b\"}", 422);
    assertThat(notes(ADMIN, "GL", 200).get("rows").get(0).get("body").asString()).isEqualTo("v2");
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM qerp_capabilities.events e WHERE e::text ILIKE '%confidentiel%'")).isZero();
    appeler(delete(chemin).param("module", "GL").param("expectedVersion", "2"), ADMIN, 200);
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM qerp_notes.notes")).isZero();
  }

  @Test
  @DisplayName("changement de société : la fonction étant en service des deux côtés, notes et calculs restent dans leur société")
  void changementDeSociete() throws Exception {
    allumer("GL");
    String chemin = NOTES + "/" + poster(NOTES + "?module=GL", ADMIN, "{\"title\":\"Société A\"}", 200).get("id").asString();
    String calculs = NOTES + "/calculations?module=GL";
    poster(calculs, ADMIN, "{\"mode\":\"standard\",\"expression\":\"12*14500\",\"result\":\"174000\"}", 200);
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", B, SECOND, "admin", B);
    base("INSERT INTO tenant_modules(tenant_id, module_name, status) VALUES ('" + B + "', 'GL', 'active') ON CONFLICT DO NOTHING");
    try {
      rattacher(B);
      allumer("GL");
      for (String u : new String[] {ADMIN, ADMIN_B}) {
        assertThat(notes(u, "GL", 200).get("total").asInt()).isZero();
        assertThat(appeler(get(calculs), u, 200).size()).isZero();
        appeler(put(chemin).param("module", "GL").content("{\"expected_version\":1,\"body\":\"x\"}"), u, 422);
        appeler(delete(chemin).param("module", "GL").param("expectedVersion", "1"), u, 403);
      }
    } finally {
      rattacher(A);
    }
    assertThat(notes(ADMIN, "GL", 200).get("rows").get(0).get("title").asString()).isEqualTo("Société A");
    assertThat(appeler(get(calculs), ADMIN, 200).size()).isEqualTo(1);
  }

  private static void rattacher(String societe) {
    base("UPDATE profiles SET tenant_id = '" + societe + "' WHERE id IN ('" + ADMIN + "', '" + SECOND + "')");
  }

  @Test
  @DisplayName("calculs : historique de l'auteur seul, contenu borné, 100 au plus, effaçable un par un ou en entier")
  void historiqueDesCalculs() throws Exception {
    String calculs = NOTES + "/calculations?module=GL";
    String valide = "{\"mode\":\"standard\",\"expression\":\"12*14500\",\"result\":\"174000\"}";
    poster(calculs, ADMIN, valide, 403); // éteint
    allumer("GL");
    String id = poster(calculs, ADMIN, valide, 200).asString();
    poster(calculs, ADMIN, "{\"mode\":\"time\",\"expression\":\"6+24-22\",\"result\":\"8\",\"unit\":\"h\",\"rounded\":false}", 200);
    JsonNode lignes = appeler(get(calculs), ADMIN, 200);
    assertThat(lignes.get(0).get("unit").asString()).isEqualTo("h");
    assertThat(lignes.get(1).get("result").asString()).isEqualTo("174000");
    assertThat(lignes.get(0).has("owner_id")).isFalse();

    for (String refuse : new String[] {"{}", valide.replace("12*14500", "alert(1)"), valide.replace("174000", "1e9"), valide.replace("standard", "autre"),
        valide.replace("}", ",\"owner_id\":\"" + SECOND + "\"}"), valide.replace("}", ",\"unit\":\"<b>\"}")}) {
      assertThat(poster(calculs, ADMIN, refuse, 422).toString()).contains("Calcul invalide").doesNotContain("alert");
    }

    assertThat(appeler(get(calculs), SECOND, 200).size()).isZero();
    appeler(delete(NOTES + "/calculations/" + id).param("module", "GL"), SECOND, 200);
    appeler(delete(calculs), SECOND, 200);
    appeler(get(calculs), LECTEUR, 403);
    appeler(get(calculs), ADMIN_B, 403);
    assertThat(appeler(get(calculs), ADMIN, 200).size()).isEqualTo(2);

    appeler(delete(NOTES + "/calculations/" + id).param("module", "GL"), ADMIN, 200);
    assertThat(appeler(get(calculs), ADMIN, 200).size()).isEqualTo(1);
    base("INSERT INTO qerp_notes.calculations(tenant_id, owner_id, mode, expression, result, created_at) SELECT '" + A + "', '" + ADMIN
        + "', 'standard', '1+1', '2', now() - interval '1 day' FROM generate_series(1, 100)");
    poster(calculs, ADMIN, valide, 200);
    assertThat(appeler(get(calculs), ADMIN, 200).size()).isEqualTo(100);
    appeler(delete(calculs), ADMIN, 200);
    assertThat(appeler(get(calculs), ADMIN, 200).size()).isZero();
  }

  @Test
  @DisplayName("schémas fermés : aucun rôle applicatif ne lit les tables, le journal ne se réécrit pas")
  void schemasFermes() {
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM pg_roles r, (VALUES ('qerp_notes'),('qerp_capabilities')) s(n)"
        + " WHERE r.rolname IN ('anon','authenticated','service_role','qerp_api') AND has_schema_privilege(r.rolname, s.n, 'USAGE')")).isZero();
    assertThat(PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM pg_trigger WHERE tgname = 'trg_guard_capability_events' AND tgenabled = 'O'")).isEqualTo(1);
  }
}
