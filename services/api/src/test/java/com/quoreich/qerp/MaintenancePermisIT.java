package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Permis de travail et consignation (V523). */
class MaintenancePermisIT {
  private static final String DB = "qerp_it_maintenance_permis";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), stranger = uuid(), viewer = uuid();
  private final String technician = uuid(), colleague = uuid();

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
    PostgresFixture.applySyscohada(DB, tenant);
    company(other);
    profile(planner, tenant, "Préparateur maintenance", "admin");
    profile(approver, tenant, "Approbateur maintenance", "admin");
    profile(viewer, tenant, "Lecteur", "viewer");
    profile(technician, tenant, "Technicien A", "maintenance_technician");
    profile(colleague, tenant, "Technicien B", "maintenance_technician");
    profile(stranger, other, "Admin autre société", "admin");
  }

  @Test
  @DisplayName("Éteint par défaut : rien ne change ; allumer demande le droit de paramétrer et propose cinq types")
  void eteintParDefaut() throws Exception {
    JsonNode off = rpc(planner, "read_permits", scope());
    assertThat(off.path("enabled").asBoolean()).isFalse();
    assertThat(off.path("types").size()).isZero();
    JsonNode order = released("Sans permis");
    assertRefusal("QG050", () -> rpc(planner, "save_permit", request().put("work_order_id", order.path("id").asString()).put("type_id", uuid()).put("hazards", "x")));
    assertThat(close(finish(order)).path("status").asString()).isEqualTo("technically_closed");
    assertRefusal("42501", () -> rpc(technician, "save_permit_settings", request().put("enabled", true).put("expected_version", 0)));
    JsonNode on = enable();
    assertThat(on.path("enabled").asBoolean()).isTrue();
    assertThat(on.path("types").size()).isEqualTo(5);
    assertRefusal("40001", () -> rpc(planner, "save_permit_settings", request().put("enabled", false).put("expected_version", 0)));
    // Sans exigence sur l'équipement ni permis préparé, un ordre ordinaire continue sans permis.
    assertThat(finish(released("Graissage")).path("status").asString()).isEqualTo("in_progress");
  }

  @Test
  @DisplayName("Équipement à consigner : ni départ ni temps sans permis valable ; cadenas, contrôle, autorisation par un autre, retrait, clôture")
  void cycleComplet() throws Exception {
    JsonNode types = enable().path("types");
    JsonNode order = released("Remplacer le moteur");
    String equipment = order.path("equipment_id").asString(), op = order.path("operations").get(0).path("id").asString();
    // Un équipement jamais décrit dans la maintenance ne porte pas encore d'exigence.
    assertRefusal("42501", () -> rpc(planner, "set_permit_requirement", request().put("equipment_id", equipment).put("type_id", type(types, "CONS"))));
    rpc(planner, "save_object", request().put("equipment_id", equipment).put("expected_version", 0));
    assertRefusal("42501", () -> rpc(technician, "set_permit_requirement", request().put("equipment_id", equipment).put("type_id", type(types, "CONS"))));
    rpc(planner, "set_permit_requirement", request().put("equipment_id", equipment).put("type_id", type(types, "CONS")));
    assertThat(permits(order).path("blocker").asString()).contains("Consignation");
    assertRefusal("QG050", () -> rpc(technician, "start_operation", versioned(order).put("operation_id", op)));
    assertRefusal("QG050", () -> finish(order));

    assertRefusal("42501", () -> rpc(viewer, "save_permit", draft(order, type(types, "CONS"), true)));
    JsonNode permit = rpc(technician, "save_permit", draft(order, type(types, "CONS"), true)).path("permit");
    assertThat(permit.path("number").asString()).matches("PT-\\d{4}-\\d{4}");
    String first = permit.path("locks").get(0).path("id").asString(), second = permit.path("locks").get(1).path("id").asString();
    // Un cadenas ne se vérifie pas avant sa pose ; rien ne s'autorise avant.
    assertRefusal("QG050", () -> lock(technician, permit, first, "verify", null, null));
    assertRefusal("QG050", () -> issue(planner, permit, 8));
    JsonNode one = lock(technician, permit, first, "apply", "CAD-01", null);
    assertRefusal("40001", () -> lock(technician, permit, second, "apply", "CAD-02", null));
    assertRefusal("QG050", () -> lock(technician, one, second, "apply", "cad-01", null));
    JsonNode two = lock(technician, one, second, "apply", "CAD-02", null);
    JsonNode checked = lock(technician, lock(technician, two, first, "verify", null, null), second, "verify", null, null);
    assertRefusal("42501", () -> issue(technician, checked, 8));
    assertRefusal("QG050", () -> issue(planner, checked, 48)); // 12 heures au plus pour ce type
    assertRefusal("QG050", () -> rpc(technician, "start_operation", versioned(order).put("operation_id", op)));
    JsonNode issued = issue(planner, checked, 8);
    assertThat(issued.path("status").asString()).isEqualTo("issued");
    assertThat(permits(order).path("blocker").isNull()).isTrue();
    assertRefusal("QG050", () -> rpc(planner, "save_permit_settings", request().put("enabled", false).put("expected_version", 2)));

    JsonNode started = rpc(technician, "start_operation", versioned(order).put("operation_id", op)).path("order");
    JsonNode done = finish(started);
    // Ordre terminé mais installation encore consignée : ni clôture ni annulation.
    assertRefusal("QG050", () -> close(done));
    assertRefusal("QG050", () -> rpc(planner, "end_permit", versioned(issued)));
    // Chacun retire son cadenas ; un responsable le retire à la place de l'absent avec un motif.
    assertRefusal("42501", () -> lock(colleague, issued, first, "remove", null, "Il est parti"));
    assertRefusal("QG050", () -> lock(planner, issued, first, "remove", null, null));
    JsonNode partly = lock(planner, issued, first, "remove", null, "Technicien absent, zone vérifiée");
    assertThat(permits(order).path("blocker").asString()).contains("déjà retiré");
    JsonNode free = lock(technician, partly, second, "remove", null, null);
    assertRefusal("42501", () -> rpc(technician, "end_permit", versioned(free)));
    assertThat(rpc(planner, "end_permit", versioned(free)).path("permit").path("status").asString()).isEqualTo("closed");
    assertThat(close(rpc(planner, "read_order", scope().put("id", order.path("id").asString())).path("order")).path("status").asString()).isEqualTo("technically_closed");
    assertThat(text("SELECT count(*) FROM eam_events WHERE action LIKE 'permit_%' AND object_id='" + order.path("id").asString() + "'")).isEqualTo("9");
  }

  @Test
  @DisplayName("Deuxième personne, précautions, expiration, prolongation et temps saisi après coup")
  void validite() throws Exception {
    JsonNode types = enable().path("types");
    JsonNode order = released("Souder le châssis");
    JsonNode open = rpc(planner, "save_permit", draft(order, type(types, "CHAUD"), false)).path("permit");
    assertRefusal("QG050", () -> issue(approver, open, 4)); // précaution non confirmée
    ObjectNode complete = versioned(open).put("hazards", "Projection d'étincelles");
    complete.putArray("precautions").add(JSON.createObjectNode().put("label", "Extincteur sur place").put("done", true));
    JsonNode ready = rpc(planner, "save_permit", complete).path("permit");
    assertRefusal("QG050", () -> issue(planner, ready, 4)); // préparé par la même personne
    JsonNode issued = issue(approver, ready, 4);
    // Permis expiré : le travail s'arrête jusqu'à la prolongation.
    execute("UPDATE eam_permits SET issued_at=now()-interval '6 hours',valid_to=now()-interval '1 hour' WHERE id='" + issued.path("id").asString() + "'");
    String op = order.path("operations").get(0).path("id").asString();
    assertThat(permits(order).path("permits").get(0).path("expired").asBoolean()).isTrue();
    assertRefusal("QG050", () -> rpc(technician, "start_operation", versioned(order).put("operation_id", op)));
    issue(approver, issued, 4);
    JsonNode started = rpc(technician, "start_operation", versioned(order).put("operation_id", op)).path("order");
    // Un temps daté d'un jour sans permis est refusé dès que la fonction était en service ce jour-là.
    execute("UPDATE eam_permit_settings SET enabled_on=CURRENT_DATE-30 WHERE tenant_id='" + tenant + "'");
    String before = java.time.LocalDate.now(java.time.ZoneOffset.UTC).minusDays(5).toString();
    assertRefusal("QG050", () -> rpc(planner, "confirm", versioned(started).put("operation_id", op).put("hours", 1).put("work_date", before)));
    execute("UPDATE eam_permit_settings SET enabled_on=CURRENT_DATE WHERE tenant_id='" + tenant + "'");
    assertThat(rpc(planner, "confirm", versioned(started).put("operation_id", op).put("hours", 1).put("work_date", before)).path("order").path("status").asString()).isEqualTo("in_progress");
  }

  @Test
  @DisplayName("Ordre annulé : refusé sous cadenas, sinon le permis en préparation s'annule avec lui")
  void annulation() throws Exception {
    JsonNode types = enable().path("types");
    JsonNode order = released("Changer la courroie");
    JsonNode permit = rpc(technician, "save_permit", draft(order, type(types, "CONS"), true)).path("permit");
    String point = permit.path("locks").get(0).path("id").asString();
    JsonNode locked = lock(technician, permit, point, "apply", "CAD-09", null);
    assertRefusal("QG050", () -> rpc(planner, "cancel_order", versioned(order).put("reason", "Reporté")));
    ObjectNode without = versioned(locked).put("hazards", "Pièces en mouvement");
    without.putArray("points");
    assertRefusal("QG050", () -> rpc(technician, "save_permit", without));
    lock(technician, locked, point, "remove", null, null);
    rpc(planner, "cancel_order", versioned(order).put("reason", "Reporté"));
    assertThat(permits(order).path("permits").get(0).path("status").asString()).isEqualTo("cancelled");
  }

  @Test
  @DisplayName("Sociétés séparées et écritures directes refusées")
  void isolation() throws Exception {
    JsonNode types = enable().path("types");
    JsonNode order = released("Pompe de relevage");
    JsonNode permit = rpc(technician, "save_permit", draft(order, type(types, "CONS"), true)).path("permit");
    ObjectNode foreign = JSON.createObjectNode().put("expected_tenant_id", other).put("request_id", uuid());
    rpc(stranger, "save_permit_settings", foreign.deepCopy().put("enabled", true).put("expected_version", 0));
    assertRefusal("42501", () -> rpc(stranger, "end_permit", foreign.deepCopy().put("request_id", uuid()).put("id", permit.path("id").asString()).put("expected_version", 1).put("note", "x")));
    assertThat(rpc(stranger, "read_permits", JSON.createObjectNode().put("expected_tenant_id", other).put("open", true)).path("permits").size()).isZero();
    for (String table : new String[] {"eam_permit_settings", "eam_permit_types", "eam_permits", "eam_permit_locks"})
      for (String right : new String[] {"INSERT", "UPDATE", "DELETE"})
        assertThat(text("SELECT has_table_privilege('authenticated','" + table + "','" + right + "')")).isEqualTo("f");
  }

  private JsonNode enable() throws Exception {
    return rpc(planner, "save_permit_settings", request().put("enabled", true).put("expected_version", 0));
  }

  private static String type(JsonNode types, String code) {
    for (JsonNode t : types) if (t.path("code").asString().equals(code)) return t.path("id").asString();
    throw new AssertionError(code);
  }

  private ObjectNode draft(JsonNode order, String type, boolean done) {
    ObjectNode data = request().put("work_order_id", order.path("id").asString()).put("type_id", type).put("hazards", "Pièces en mouvement");
    data.putArray("precautions").add(JSON.createObjectNode().put("label", "Extincteur sur place").put("done", done));
    if (done) data.putArray("points").add(JSON.createObjectNode().put("energy", "electrical").put("point", "Disjoncteur Q12"))
        .add(JSON.createObjectNode().put("energy", "hydraulic").put("point", "Vanne V3"));
    return data;
  }

  private JsonNode lock(String actor, JsonNode permit, String lock, String step, String number, String reason) throws Exception {
    ObjectNode data = versioned(permit).put("lock_id", lock).put("step", step);
    if (number != null) data.put("lock_number", number);
    if (reason != null) data.put("reason", reason);
    return rpc(actor, "permit_lock_step", data).path("permit");
  }

  private JsonNode issue(String actor, JsonNode permit, int hours) throws Exception {
    return rpc(actor, "issue_permit", versioned(permit).put("valid_to", java.time.Instant.now().plusSeconds(hours * 3600L).toString())).path("permit");
  }

  private JsonNode permits(JsonNode order) throws Exception {
    return rpc(planner, "read_permits", scope().put("work_order_id", order.path("id").asString()));
  }

  private JsonNode released(String title) throws Exception {
    return release(rpc(planner, "create_direct_order", request().put("equipment_id", equipment(planner, tenant, "Pompe " + title)).put("title", title)).path("order"));
  }

  private JsonNode release(JsonNode created) throws Exception {
    ObjectNode prepared = versioned(created).put("planned_start", java.time.LocalDate.now().toString());
    prepared.putArray("operations").add(JSON.createObjectNode().put("description", "Remplacer").put("planned_hours", 1));
    return rpc(approver, "release_order", versioned(rpc(planner, "save_order", prepared).path("order"))).path("order");
  }

  private JsonNode finish(JsonNode order) throws Exception {
    return rpc(planner, "confirm", versioned(order).put("operation_id", order.path("operations").get(0).path("id").asString()).put("hours", 1).put("final", true)).path("order");
  }

  private JsonNode close(JsonNode order) throws Exception {
    return rpc(planner, "close_technical", versioned(order).put("closing_notes", "Fait").put("equipment_condition", "serviceable")).path("order");
  }

  private static String text(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }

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
  private static String uuid() { return UUID.randomUUID().toString(); }
}
