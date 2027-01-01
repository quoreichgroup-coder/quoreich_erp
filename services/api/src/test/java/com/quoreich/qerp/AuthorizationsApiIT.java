package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.tenant.TenantContextHolder;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Matrice des autorisations par HTTP (V23, V25) : rôles sur mesure, droits du catalogue,
 * affectations, avec leur effet réel dans la base et le journal.
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class AuthorizationsApiIT {

  private static final String DATABASE = "qerp_it_authorizations";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String COMPTABLE = "aaaaaaaa-0000-0000-0000-000000000005";
  private static final String CAISSIER = "aaaaaaaa-0000-0000-0000-000000000006";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mockMvc;
  @Autowired private ObjectMapper json;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE),
        "INSERT INTO auth.users (id) VALUES ('" + COMPTABLE + "'), ('" + CAISSIER + "') ON CONFLICT DO NOTHING;"
            + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + COMPTABLE + "', '" + A + "', 'Comptable Alpha'),"
            + " ('" + CAISSIER + "', '" + A + "', 'Caissier Alpha') ON CONFLICT (id) DO NOTHING");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, COMPTABLE, "accountant", A);
    TenantContextHolder.clear();
  }

  private ResultActions send(MockHttpServletRequestBuilder r, String user, String body) throws Exception {
    return mockMvc.perform(r.with(jwt().jwt(b -> b.subject(user))).contentType(MediaType.APPLICATION_JSON).content(body));
  }

  private JsonNode view() throws Exception {
    return json.readTree(mockMvc.perform(get("/api/v1/authorizations").with(jwt().jwt(b -> b.subject(ADMIN))))
        .andReturn().getResponse().getContentAsString());
  }

  private String roleId(String name) throws Exception {
    for (JsonNode r : view().get("roles")) if (name.equals(r.get("name").asString())) return r.get("id").asString();
    throw new AssertionError("rôle " + name);
  }

  private String systemRoleId(String code) throws Exception {
    for (JsonNode r : view().get("roles")) if (code.equals(r.path("code").asString(""))) return r.get("id").asString();
    throw new AssertionError("rôle système " + code);
  }

  private static String sql(String query) {
    return String.valueOf(PostgresFixture.countAsAdmin(DATABASE, query));
  }

  @Test
  @Order(1)
  @DisplayName("lecture : catalogue de 140 droits (incluant les droits de saisie des achats, V116), rôles système ; seul l'administrateur gère")
  void lecture() throws Exception {
    mockMvc.perform(get("/api/v1/authorizations").with(jwt().jwt(b -> b.subject(ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.canManage").value(true))
        .andExpect(jsonPath("$.catalog.length()").value(238)); // V720 security.enterprise_login ; V702 security.manage_members, security.audit ; V701 security.settings ; V660 procurement.portal ; V653 procurement.contract, contract_approve ; V652 procurement.email ; V627 ap.pay_approve ; V620 crm.settings ; V616 suppliers.view_bank ; V575 capabilities.* (4) et notes.use ; V573 inventory.valuation_close ; V571 inventory.opening_import ; V556 production.export ; V565 downtime.publish ; V564 downtime.export ; V562 downtime.approve, downtime.reopen ; V561 downtime.correct ; V541 periods.reopen_year, V543 ar.opening_import ; V523 maintenance.permit_issue ; V514 treasury.reopen_recon ; V519 treasury.cash_count ; V511 ap.refund ; V481 maintenance.layouts ; V470 expenses.cancel ; V461 maintenance.warranty_claim ; V421 accounting.reverse_entry, treasury.reverse_txn ; V430–V432 downtime.* (6) ; V413 backups.* (2) ; V271–V286, V380–V381 production.* (10) ; V223 assets.view_sensitive ; V265–V270 maintenance.* (14) ; V330 ap.opening_import ; V340 numbering.settings ; V346 inventory.stock_status ; V349 inventory.reserve ; V361 accounting.approve_entry ; V363 accounting.lettering ; V365 accounting.recurring ; V368 accounting.vat
    long systeme = 0;
    for (JsonNode r : view().get("roles")) if (r.get("system").asBoolean()) systeme++;
    assertThat(systeme).isEqualTo(59); // V556 : production_operator, production_planner, production_manager ; V561 : downtime_operator, downtime_shift_lead, downtime_manager ; V402 : maintenance_technician, maintenance_planner, maintenance_manager
    mockMvc.perform(get("/api/v1/authorizations").with(jwt().jwt(b -> b.subject(COMPTABLE))))
        .andExpect(jsonPath("$.canManage").value(false));
    send(post("/api/v1/authorizations/roles"), COMPTABLE, "{\"name\":\"Pirate\"}").andExpect(status().isForbidden());
  }

  @Test
  @Order(2)
  @DisplayName("rôle sur mesure copié d'un rôle système, droits ajustés : effet réel dans la base")
  void roleSurMesure() throws Exception {
    send(post("/api/v1/authorizations/roles"), ADMIN,
            "{\"name\":\"Caissier\",\"description\":\"Encaissements\",\"copyFromRoleId\":\"" + systemRoleId("treasury_clerk") + "\"}")
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.roles[?(@.name == 'Caissier')].permissions.length()").value(10)); // V616 suppliers.view_bank ; V519 treasury.cash_count ; 4 + ar.receipt, ap.pay (V42), documents.attach (V138), hr.self_service (V153)
    send(post("/api/v1/authorizations/roles"), ADMIN, "{\"name\":\"Caissier\"}").andExpect(status().isConflict());

    String caissier = roleId("Caissier");
    send(put("/api/v1/authorizations/roles/" + caissier + "/permissions"), ADMIN,
            "{\"permissions\":[\"treasury.match\",\"treasury.export\"]}")
        .andExpect(status().isOk());
    send(put("/api/v1/authorizations/roles/" + caissier + "/permissions"), ADMIN, "{\"permissions\":[\"treasury.inventer\"]}")
        .andExpect(status().is(422))
        .andExpect(jsonPath("$.error").value("Droits inconnus du catalogue : treasury.inventer"));
    send(put("/api/v1/authorizations/roles/" + systemRoleId("viewer")), ADMIN, "{\"name\":\"Lecteur\",\"active\":true}")
        .andExpect(status().isConflict());

    send(post("/api/v1/authorizations/assignments"), ADMIN, "{\"userId\":\"" + CAISSIER + "\",\"roleId\":\"" + caissier + "\"}")
        .andExpect(status().isOk());
    assertThat(sql("SELECT count(*) FROM (SELECT 1 WHERE has_treasury_perm('" + CAISSIER + "', 'export')"
            + " AND NOT has_treasury_perm('" + CAISSIER + "', 'close_period')) x"))
        .isEqualTo("1");
  }

  @Test
  @Order(3)
  @DisplayName("affectations : utilisateur hors société 404, rôle à revoir 409, rôle système effectif pour les modules")
  void affectations() throws Exception {
    send(post("/api/v1/authorizations/assignments"), ADMIN,
            "{\"userId\":\"" + PostgresFixture.BETA_USER + "\",\"roleId\":\"" + roleId("Caissier") + "\"}")
        .andExpect(status().isNotFound());

    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE),
        "INSERT INTO erp_roles (tenant_id, name, needs_review) VALUES ('" + A + "', 'Ancien rôle', true) ON CONFLICT DO NOTHING");
    send(post("/api/v1/authorizations/assignments"), ADMIN,
            "{\"userId\":\"" + CAISSIER + "\",\"roleId\":\"" + roleId("Ancien rôle") + "\"}")
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error").value("Rôle à revoir : vérifiez ses droits et activez-le avant de l'affecter"));
    send(put("/api/v1/authorizations/roles/" + roleId("Ancien rôle")), ADMIN, "{\"name\":\"Ancien rôle\",\"active\":true}")
        .andExpect(jsonPath("$.roles[?(@.name == 'Ancien rôle')].needsReview").value(false));

    // Un rôle système affecté depuis la matrice vaut pour les contrôles des modules (has_role).
    String manager = systemRoleId("treasury_manager");
    send(post("/api/v1/authorizations/assignments"), ADMIN, "{\"userId\":\"" + CAISSIER + "\",\"roleId\":\"" + manager + "\"}");
    assertThat(sql("SELECT count(*) FROM profiles WHERE id = '" + CAISSIER + "' AND has_role(id, 'treasury_manager')")).isEqualTo("1");
    mockMvc.perform(delete("/api/v1/authorizations/assignments/" + CAISSIER + "/" + manager).with(jwt().jwt(b -> b.subject(ADMIN))))
        .andExpect(status().isOk());
    assertThat(sql("SELECT count(*) FROM profiles WHERE id = '" + CAISSIER + "' AND has_role(id, 'treasury_manager')")).isEqualTo("0");
  }

  @Test
  @Order(5)
  @DisplayName("mes accès : rôles système et droits de la société, rôles sur mesure compris, hors rôles à revoir")
  void mesAcces() throws Exception {
    String caissier2 = "aaaaaaaa-0000-0000-0000-000000000007";
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE),
        "INSERT INTO auth.users (id) VALUES ('" + caissier2 + "') ON CONFLICT DO NOTHING;"
            + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + caissier2 + "', '" + A + "', 'Caissière') ON CONFLICT (id) DO NOTHING");
    send(post("/api/v1/authorizations/roles"), ADMIN, "{\"name\":\"Rapprocheur\"}");
    String r = roleId("Rapprocheur");
    send(put("/api/v1/authorizations/roles/" + r + "/permissions"), ADMIN, "{\"permissions\":[\"treasury.match\"]}");
    send(post("/api/v1/authorizations/assignments"), ADMIN, "{\"userId\":\"" + caissier2 + "\",\"roleId\":\"" + r + "\"}");
    send(post("/api/v1/authorizations/assignments"), ADMIN, "{\"userId\":\"" + caissier2 + "\",\"roleId\":\"" + systemRoleId("budget_planner") + "\"}");

    mockMvc.perform(get("/api/v1/authorizations/me").with(jwt().jwt(b -> b.subject(caissier2))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.roles").value(org.hamcrest.Matchers.contains("budget_planner")))
        .andExpect(jsonPath("$.permissions").value(org.hamcrest.Matchers.containsInAnyOrder("budget.manage", "budget.forecast", "documents.attach", "hr.self_service", "treasury.match"))); // budget_planner : budget.manage (V73), budget.forecast (V78), documents.attach (V138), hr.self_service (V153)
    mockMvc.perform(get("/api/v1/authorizations/me").with(jwt().jwt(b -> b.subject(ADMIN))))
        .andExpect(jsonPath("$.roles").value(org.hamcrest.Matchers.hasItem("admin")))
        .andExpect(jsonPath("$.permissions.length()").value(237)); // V720 security.enterprise_login ; V702 security.manage_members, security.audit ; V701 security.settings ; V660 procurement.portal ; V653 procurement.contract, contract_approve ; V652 procurement.email ; V627 ap.pay_approve ; V620 crm.settings ; V616 suppliers.view_bank ; V575 capabilities.* (4) et notes.use ; V573 inventory.valuation_close ; V571 inventory.opening_import ; V556 production.export ; V565 downtime.publish ; V564 downtime.export ; V562 downtime.approve, downtime.reopen ; V561 downtime.correct ; V541 periods.reopen_year, V543 ar.opening_import ; V523 maintenance.permit_issue ; V514 treasury.reopen_recon ; V519 treasury.cash_count ; V511 ap.refund ; V498 accounting.entry, accounting.post_entry ; V481 maintenance.layouts ; V470 expenses.cancel ; V461 maintenance.warranty_claim ; V421 (2) ; V430–V432 downtime.* (6) ; V413 backups.* (2) ; V271–V286, V380–V381 production.* sauf production.approve, jamais accordé d'office à l'admin (V272) (9) ; V223 assets.view_sensitive ; V265–V270 maintenance.* (14) ; V330 ap.opening_import ; V340 numbering.settings ; V346 inventory.stock_status ; V349 inventory.reserve ; V361 accounting.approve_entry ; V363 accounting.lettering ; V365 accounting.recurring ; V368 accounting.vat
  }

  @Test
  @Order(11)
  @DisplayName("V680 : l'administrateur voit les adresses et corrige un nom ; ni les autres, ni l'autre société")
  void nomsEtAdresses() throws Exception {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE),
        "INSERT INTO qerp_identity.accounts (user_id, email, password_hash) VALUES ('" + CAISSIER + "', 'caissier@alpha.invalid', '$2a$10$'"
            + " || repeat('a', 53)) ON CONFLICT DO NOTHING; UPDATE profiles SET full_name = ' ' WHERE id = '" + CAISSIER + "'");
    String url = "/api/v1/authorizations/members/" + CAISSIER + "/name";
    mockMvc.perform(get("/api/v1/authorizations").with(jwt().jwt(b -> b.subject(ADMIN))))
        .andExpect(jsonPath("$.users[?(@.id == '" + CAISSIER + "')].email").value("caissier@alpha.invalid"))
        .andExpect(jsonPath("$.users[?(@.id == '" + CAISSIER + "')].fullName").value(""));
    // Un membre ordinaire lit les noms, jamais les adresses.
    mockMvc.perform(get("/api/v1/authorizations").with(jwt().jwt(b -> b.subject(COMPTABLE))))
        .andExpect(jsonPath("$.users[?(@.email != null)]").isEmpty());
    send(put(url), COMPTABLE, "{\"fullName\":\"Pirate\"}").andExpect(status().isForbidden());
    send(put(url), ADMIN, "{\"fullName\":\"  \"}").andExpect(status().isBadRequest());
    send(put("/api/v1/authorizations/members/" + PostgresFixture.BETA_USER + "/name"), ADMIN, "{\"fullName\":\"Voisin\"}")
        .andExpect(status().isNotFound());

    send(put(url), ADMIN, "{\"fullName\":\" Moussa Kaboré \"}").andExpect(status().isOk())
        .andExpect(jsonPath("$.users[?(@.id == '" + CAISSIER + "')].fullName").value("Moussa Kaboré"));
    // Même nom : rien à tracer une seconde fois.
    send(put(url), ADMIN, "{\"fullName\":\"Moussa Kaboré\"}").andExpect(status().isOk());
    assertThat(sql("SELECT count(*) FROM erp_authorization_audit WHERE action = 'user_renamed' AND target_user_id = '" + CAISSIER
        + "' AND actor_id = '" + ADMIN + "' AND detail = 'Sans nom → Moussa Kaboré'")).isEqualTo("1");
    mockMvc.perform(get("/api/v1/authorizations/audit").with(jwt().jwt(b -> b.subject(ADMIN))))
        .andExpect(jsonPath("$[0].detail").value("Sans nom → Moussa Kaboré"));
  }

  @Test
  @Order(4)
  @DisplayName("garde-fous : dernier administrateur intouchable, rôle affecté non supprimable ; journal tenu")
  void gardeFousEtJournal() throws Exception {
    String admin = systemRoleId("admin");
    mockMvc.perform(delete("/api/v1/authorizations/assignments/" + ADMIN + "/" + admin).with(jwt().jwt(b -> b.subject(ADMIN))))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.error").value("Impossible de retirer le dernier administrateur de la société"));

    String caissier = roleId("Caissier");
    mockMvc.perform(delete("/api/v1/authorizations/roles/" + caissier).with(jwt().jwt(b -> b.subject(ADMIN))))
        .andExpect(status().isConflict());
    mockMvc.perform(delete("/api/v1/authorizations/assignments/" + CAISSIER + "/" + caissier).with(jwt().jwt(b -> b.subject(ADMIN))));
    mockMvc.perform(delete("/api/v1/authorizations/roles/" + caissier).with(jwt().jwt(b -> b.subject(ADMIN))))
        .andExpect(status().isOk());

    mockMvc.perform(get("/api/v1/authorizations/audit").with(jwt().jwt(b -> b.subject(ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].action").value("role_deleted"))
        .andExpect(jsonPath("$[0].roleName").value("Caissier"))
        .andExpect(jsonPath("$[?(@.action == 'role_assigned' && @.targetUser == 'Caissier Alpha')]").exists())
        .andExpect(jsonPath("$[?(@.action == 'permission_granted' && @.permission == 'treasury.export')]").exists());
    mockMvc.perform(get("/api/v1/authorizations/audit").with(jwt().jwt(b -> b.subject(COMPTABLE))))
        .andExpect(status().isForbidden());
  }

  @Test
  @Order(6)
  @DisplayName("journal : l'ordre des événements d'une même opération est celui des faits (V28)")
  void ordreDuJournal() throws Exception {
    // Une seule requête = une seule transaction : created_at (now()) y est identique partout.
    send(post("/api/v1/authorizations/roles"), ADMIN,
        "{\"name\":\"Copie ordonnée\",\"copyFromRoleId\":\"" + systemRoleId("treasury_clerk") + "\"}");
    String r = roleId("Copie ordonnée");
    send(put("/api/v1/authorizations/roles/" + r + "/permissions"), ADMIN, "{\"permissions\":[\"treasury.match\"]}");

    assertThat(sql("SELECT count(DISTINCT created_at) FROM erp_authorization_audit WHERE role_id = '" + r
        + "' AND action IN ('role_created', 'permission_granted')")).isEqualTo("1");
    assertThat(sql("SELECT count(*) FROM (SELECT string_agg(action, ',' ORDER BY seq) AS suite"
        + " FROM erp_authorization_audit WHERE role_id = '" + r + "') x WHERE suite = 'role_created,"
        + "permission_granted,permission_granted,permission_granted,permission_granted,"
        + "permission_granted,permission_granted," // ar.receipt, ap.pay (V42)
        + "permission_granted," // documents.attach (V138)
        + "permission_granted,permission_granted,permission_granted," // suppliers.view_bank (V616), hr.self_service (V153), treasury.cash_count (V519)
        + "permission_removed,permission_removed,permission_removed,permission_removed,permission_removed,permission_removed,"
        + "permission_removed,permission_removed,permission_removed'"))
        .isEqualTo("1");
    mockMvc.perform(get("/api/v1/authorizations/audit").with(jwt().jwt(b -> b.subject(ADMIN))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$[0].action").value("permission_removed"))
        .andExpect(jsonPath("$[9].action").value("permission_granted"))
        .andExpect(jsonPath("$[19].action").value("role_created"));
  }
}
