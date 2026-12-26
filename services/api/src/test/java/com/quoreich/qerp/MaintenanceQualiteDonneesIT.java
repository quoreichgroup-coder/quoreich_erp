package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Qualité des données (V469) : champs attendus par type d'avis, correction complète selon le statut, contrôles de l'ordre. */
class MaintenanceQualiteDonneesIT {
  private static final String DB = "qerp_it_maintenance_qualite";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), technician = uuid(), stranger = uuid();
  private String equipment, item, warehouse;

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .outOfOrder(true).load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() throws Exception {
    company(tenant);
    company(other);
    profile(planner, tenant, "Préparateur maintenance", "admin");
    profile(approver, tenant, "Approbateur maintenance", "admin");
    profile(technician, tenant, "Awa Technicienne", "maintenance_technician");
    profile(stranger, other, "Admin autre société", "admin");
    equipment = equipment(planner, tenant, "Broyeur");
    item = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name) VALUES ('" + item + "','" + tenant + "','JOINT','Joint')");
    warehouse = uuid();
    execute("INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + warehouse + "','" + tenant
        + "','MAG','Magasin','stock')");
  }

  @Test
  @DisplayName("Lot B : champs attendus par type ; avertir signale, bloquer refuse qualification et ordre, l'urgence passe")
  void champsAttendus() throws Exception {
    JsonNode first = notify(request().put("title", "Fuite"));
    assertThat(first.path("missing_fields").size()).isZero();
    JsonNode type = type(first.path("type_id").asString());

    // Une valeur que personne ne peut choisir ne s'attend pas ; un code inconnu et une personne sans droit sont refusés.
    assertRefusal("QG050", () -> rpc(planner, "save_notification_type", expected(type, "block", "symptom")));
    assertRefusal("22023", () -> rpc(planner, "save_notification_type", expected(type, "block", "couleur")));
    assertRefusal("42501", () -> rpc(technician, "save_notification_type", expected(type, "block", "description")));

    rpc(planner, "save_notification_type", expected(type, "warn", "description", "desired_dates"));
    JsonNode warned = notify(request().put("title", "Bruit"));
    assertThat(warned.path("missing_fields").toString()).contains("description").contains("desired_dates");
    assertThat(rpc(planner, "qualify_notification", versioned(warned)).path("notification").path("status").asString()).isEqualTo("qualified");

    rpc(planner, "save_notification_type", expected(type(first.path("type_id").asString()), "block", "description"));
    // La déclaration n'est jamais bloquée ; la suite l'est, sans rien changer à l'avis.
    JsonNode blocked = notify(request().put("title", "Choc"));
    assertRefusal("QG050", () -> rpc(planner, "qualify_notification", versioned(blocked)));
    assertRefusal("QG050", () -> rpc(planner, "create_order", orderFrom(blocked)));
    assertThat(observe("SELECT status FROM eam_notifications WHERE id='" + blocked.path("id").asString() + "'")).isEqualTo("new");
    JsonNode urgent = notify(request().put("title", "Incendie").put("priority", "urgent"));
    assertThat(rpc(planner, "create_order", orderFrom(urgent)).path("order").path("status").asString()).isEqualTo("draft");
    JsonNode complete = rpc(planner, "update_notification", versioned(blocked).put("description", "Bruit au palier")).path("notification");
    assertThat(complete.path("missing_fields").size()).isZero();
    assertThat(rpc(planner, "create_order", orderFrom(complete)).path("order").path("status").asString()).isEqualTo("draft");
  }

  @Test
  @DisplayName("Lot B : toute la fiche d'un avis se corrige ; après l'ordre, seuls description, symptôme et défaillance")
  void ficheAvisModifiable() throws Exception {
    String second = equipment(planner, tenant, "Pompe"), foreign = equipment(stranger, other, "Étranger");
    rpc(planner, "save_priority_delay", request().put("priority", "high").put("start_days", 1).put("end_days", 3));
    rpc(planner, "save_priority_delay", request().put("priority", "low").put("start_days", 5).put("end_days", 9));
    JsonNode n = notify(request().put("title", "Fuite").put("priority", "high"));

    // Dates calculées : elles suivent la priorité. Dates saisies : elles restent.
    JsonNode low = rpc(planner, "update_notification", versioned(n).put("priority", "low")).path("notification");
    assertThat(low.path("desired_start").asString()).isNotEqualTo(n.path("desired_start").asString());
    assertRefusal("QG050", () -> rpc(planner, "update_notification", versioned(low).put("desired_start", "2030-02-10").put("desired_end", "2030-02-01")));
    JsonNode typed = rpc(planner, "update_notification", versioned(low).put("desired_start", "2030-02-10").put("desired_end", "2030-02-12")).path("notification");
    JsonNode kept = rpc(planner, "update_notification", versioned(typed).put("priority", "high")).path("notification");
    assertThat(kept.path("desired_start").asString()).isEqualTo("2030-02-10");

    // Équipement corrigé dans la société seulement ; une panne ne chevauche pas celle du nouvel équipement.
    assertRefusal("42501", () -> rpc(planner, "update_notification", versioned(kept).put("equipment_id", foreign)));
    JsonNode moved = rpc(planner, "update_notification", versioned(kept).put("equipment_id", second)).path("notification");
    assertThat(moved.path("equipment_id").asString()).isEqualTo(second);
    String malfunction = typeByCode("PAN");
    String start = OffsetDateTime.now().minusHours(4).toString();
    JsonNode broken = rpc(planner, "update_notification", versioned(moved).put("type_id", malfunction).put("breakdown", true)
        .put("breakdown_start", start)).path("notification");
    assertThat(broken.path("breakdown").asBoolean()).isTrue();
    notify(request().put("title", "Autre panne").put("type_id", malfunction).put("breakdown", true));
    assertRefusal("QG050", () -> rpc(planner, "update_notification", versioned(broken).put("equipment_id", equipment)));

    // Auteur sans droit de planifier : sa déclaration, pas la défaillance d'un autre.
    assertRefusal("42501", () -> rpc(technician, "update_notification", versioned(broken).put("title", "Pris")));

    JsonNode order = rpc(planner, "create_order", orderFrom(broken)).path("order");
    JsonNode converted = rpc(planner, "read_notification", scope().put("id", broken.path("id").asString())).path("notification");
    assertRefusal("QG050", () -> rpc(planner, "update_notification", versioned(converted).put("title", "Autre objet")));
    assertRefusal("QG050", () -> rpc(planner, "update_notification", versioned(converted).put("equipment_id", equipment)));
    JsonNode corrected = rpc(planner, "update_notification", versioned(converted).put("description", "Joint usé")
        .put("breakdown_end", OffsetDateTime.now().minusHours(1).toString())).path("notification");
    assertThat(corrected.path("description").asString()).isEqualTo("Joint usé");
    assertThat(corrected.path("breakdown_end").isNull()).isFalse();
    assertRefusal("40001", () -> rpc(planner, "update_notification", versioned(converted).put("description", "Périmé")));

    // L'équipement et le type d'un ordre issu d'un avis : l'équipement vient de l'avis.
    assertRefusal("QG050", () -> rpc(planner, "save_order", versioned(order).put("equipment_id", equipment)));
  }

  @Test
  @DisplayName("Lot B : ordre direct corrigé en brouillon, en-tête après libération, contrôles description, durée et effectif")
  void ordreModifiableEtControles() throws Exception {
    String second = equipment(planner, tenant, "Convoyeur");
    JsonNode direct = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Réglage")).path("order");
    JsonNode changed = rpc(planner, "save_order", versioned(direct).put("equipment_id", second).put("order_type", "inspection")).path("order");
    assertThat(changed.path("equipment_id").asString()).isEqualTo(second);
    assertThat(changed.path("order_type").asString()).isEqualTo("inspection");
    assertRefusal("22023", () -> rpc(planner, "save_order", versioned(changed).put("order_type", "preventive")));

    for (String check : new String[] {"description", "planned_hours", "crew_size"})
      rpc(planner, "save_release_check", request().put("check", check).put("mode", "block").put("expected_version", 0));
    ObjectNode bare = versioned(changed);
    bare.putArray("operations").add(JSON.createObjectNode().put("description", "Contrôle"));
    JsonNode prepared = rpc(planner, "save_order", bare).path("order");
    JsonNode findings = rpc(planner, "read_release_checks", scope().put("id", prepared.path("id").asString())).path("findings");
    assertThat(findings.findValuesAsString("check")).containsExactly("description", "planned_hours", "crew_size");
    assertRefusal("QG050", () -> rpc(approver, "release_order", versioned(prepared)));
    ObjectNode full = versioned(prepared).put("description", "Vérifier l'alignement");
    full.putArray("operations").add(JSON.createObjectNode().put("description", "Contrôle").put("planned_hours", 2).put("crew_size", 1));
    JsonNode released = rpc(approver, "release_order", versioned(rpc(planner, "save_order", full).path("order"))).path("order");
    assertThat(released.path("status").asString()).isEqualTo("released");

    JsonNode renamed = rpc(planner, "save_order", versioned(released).put("title", "Réglage fin").put("priority", "high")).path("order");
    assertThat(renamed.path("title").asString()).isEqualTo("Réglage fin");
    assertThat(renamed.path("operations").size()).isEqualTo(1);
    assertRefusal("QG050", () -> rpc(planner, "save_order", versioned(renamed).put("equipment_id", equipment)));
    assertRefusal("QG050", () -> rpc(planner, "save_order", versioned(renamed).put("planned_start", "2030-01-01")));
    assertRefusal("42501", () -> rpc(technician, "save_order", versioned(renamed).put("title", "Interdit")));
  }

  private JsonNode type(String id) throws Exception {
    for (JsonNode t : rpc(planner, "read_notification_types", scope()).path("types")) if (t.path("id").asString().equals(id)) return t;
    throw new AssertionError("type absent");
  }

  private String typeByCode(String code) throws Exception {
    for (JsonNode t : rpc(planner, "read_notification_types", scope()).path("types")) if (t.path("code").asString().equals(code)) return t.path("id").asString();
    throw new AssertionError("type absent");
  }

  private ObjectNode expected(JsonNode type, String mode, String... fields) {
    ObjectNode data = versioned(type).put("required_mode", mode);
    var list = data.putArray("required_fields");
    for (String f : fields) list.add(f);
    return data;
  }

  private ObjectNode orderFrom(JsonNode n) {
    return request().put("notification_id", n.path("id").asString()).put("expected_version", n.path("version").asInt());
  }

  private JsonNode notify(ObjectNode data) throws Exception {
    return rpc(planner, "notify", data.put("equipment_id", equipment)).path("notification");
  }

  private String equipment(String actor, String company, String name) throws Exception {
    try (Connection c = connection(actor); var s = c.prepareStatement("SELECT public.inventory_equipment('save',?::jsonb)::text")) {
      s.setString(1, JSON.createObjectNode().put("expected_tenant_id", company).put("request_id", uuid())
          .put("name", name).put("origin", "administrative").toString());
      try (var r = s.executeQuery()) {
        r.next();
        String id = JSON.readTree(r.getString(1)).path("equipment").path("id").asString();
        c.commit();
        return id;
      }
    }
  }

  private ObjectNode scope() { return JSON.createObjectNode().put("expected_tenant_id", tenant); }
  private ObjectNode request() { return scope().put("request_id", uuid()); }
  private ObjectNode versioned(JsonNode row) {
    return request().put("id", row.path("id").asString()).put("expected_version", row.path("version").asInt());
  }

  private JsonNode rpc(String uid, String action, ObjectNode data) throws Exception {
    try (Connection c = connection(uid); var s = c.prepareStatement("SELECT public.maintenance(?,?::jsonb)::text")) {
      s.setString(1, action);
      s.setString(2, data.toString());
      try (var r = s.executeQuery()) {
        assertThat(r.next()).isTrue();
        JsonNode response = JSON.readTree(r.getString(1));
        c.commit();
        return response;
      }
    }
  }

  private static Connection connection(String user) throws SQLException {
    Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD);
    c.setAutoCommit(false);
    try (var s = c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) {
      s.setString(1, JSON.createObjectNode().put("sub", user).put("role", "authenticated").toString());
      s.execute();
      return c;
    } catch (SQLException e) {
      c.close();
      throw e;
    }
  }

  private static void assertRefusal(String state, org.assertj.core.api.ThrowableAssert.ThrowingCallable action) {
    assertThatThrownBy(action).isInstanceOfSatisfying(SQLException.class, error -> assertThat(error.getSQLState()).isEqualTo(state));
  }


  private static void profile(String actor, String company, String name, String role) {
    execute("INSERT INTO auth.users(id) VALUES ('" + actor + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + actor + "','" + company + "','" + name + "')");
    PostgresFixture.grantRoles(DB, actor, role, company);
  }

  private static void company(String id) {
    execute("INSERT INTO tenants(id,name) VALUES ('" + id + "','Maintenance " + id.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, id);
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
