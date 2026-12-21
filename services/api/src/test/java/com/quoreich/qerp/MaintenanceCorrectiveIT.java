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

/** V265 — maintenance corrective : notification, ordre, pièces, temps, clôture technique. */
class MaintenanceCorrectiveIT {
  private static final String DB = "qerp_it_maintenance";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), planner = uuid(), approver = uuid();
  private String equipment, item, warehouse;

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() throws Exception {
    company(tenant);
    PostgresFixture.applySyscohada(DB, tenant);
    profile(planner, tenant, "Préparateur maintenance", "admin");
    profile(approver, tenant, "Approbateur maintenance", "admin");
    equipment = equipment(planner, tenant, "Compresseur");
    item = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name) VALUES ('" + item + "','" + tenant + "','JOINT','Joint')");
    warehouse = uuid();
    execute("INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + warehouse + "','" + tenant
        + "','MAG','Magasin','stock')");
    execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,created_by)"
        + " VALUES ('" + tenant + "','" + item + "','" + warehouse + "','adjustment',10,5,CURRENT_DATE-1,'" + planner + "')");
  }

  @Test
  @DisplayName("parcours corrigé : notification → ordre → libération par un tiers → pièces → temps → clôture technique")
  void parcoursCorrectif() throws Exception {
    JsonNode notification = rpc(planner, "notify", request().put("equipment_id", equipment).put("title", "Fuite d'huile")
        .put("priority", "high").put("description", "Fuite au palier")).path("notification");
    assertThat(notification.path("number").asString()).startsWith("AVM-");
    assertThat(notification.path("status").asString()).isEqualTo("new");
    assertThat(notification.path("reported_by_name").asString()).isEqualTo("Préparateur maintenance");

    JsonNode qualified = rpc(planner, "qualify_notification", versioned(notification).put("priority", "urgent")).path("notification");
    assertThat(qualified.path("status").asString()).isEqualTo("qualified");

    JsonNode order = rpc(planner, "create_order", request().put("notification_id", qualified.path("id").asString())
        .put("expected_version", qualified.path("version").asInt())).path("order");
    assertThat(order.path("number").asString()).startsWith("OTM-");
    assertThat(order.path("status").asString()).isEqualTo("draft");
    assertThat(order.path("title").asString()).isEqualTo("Fuite d'huile");
    assertThat(order.path("priority").asString()).isEqualTo("urgent");
    assertThat(order.path("equipment_id").asString()).isEqualTo(equipment);
    assertThat(observe("SELECT status FROM eam_notifications WHERE id='" + qualified.path("id").asString() + "'")).isEqualTo("converted");

    ObjectNode preparation = versioned(order);
    preparation.putArray("operations").add(JSON.createObjectNode().put("description", "Démonter le palier").put("planned_hours", 2))
        .add(JSON.createObjectNode().put("description", "Remplacer le joint").put("planned_hours", 1));
    preparation.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse)
        .put("planned_quantity", 3));
    order = rpc(planner, "save_order", preparation).path("order");
    assertThat(order.path("operations").size()).isEqualTo(2);
    assertThat(order.path("materials").get(0).path("available").decimalValue()).isEqualByComparingTo("10");

    JsonNode prepared = order;
    assertRefusal("QG050", () -> rpc(planner, "release_order", versioned(prepared)));
    order = rpc(approver, "release_order", versioned(order)).path("order");
    assertThat(order.path("status").asString()).isEqualTo("released");

    String material = order.path("materials").get(0).path("id").asString();
    ObjectNode issue = versioned(order);
    issue.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 2));
    JsonNode issued = rpc(planner, "issue_parts", issue).path("order");
    assertThat(issued.path("status").asString()).isEqualTo("in_progress");
    assertThat(balance()).isEqualTo("8");
    assertThat(observe("SELECT movement_type||':'||trim_scale(quantity)||':'||trim_scale(unit_cost) FROM stock_movements"
        + " WHERE reference_type='eam_work_order' AND reference_id='" + order.path("id").asString() + "'")).isEqualTo("maintenance_issue:-2:5");
    // Idempotence : la même requête rejouée rend la même réponse sans second mouvement.
    assertThat(rpc(planner, "issue_parts", issue).path("order")).isEqualTo(issued);
    assertThat(observe("SELECT count(*) FROM stock_movements WHERE reference_type='eam_work_order'")).isEqualTo("1");
    assertRefusal("22023", () -> rpc(planner, "issue_parts", issue.deepCopy().put("movement_date", "2000-01-01")));

    ObjectNode tooMuch = versioned(issued);
    tooMuch.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 3));
    assertRefusal("QG050", () -> rpc(planner, "return_parts", tooMuch));
    ObjectNode giveBack = versioned(issued);
    giveBack.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 1));
    JsonNode returned = rpc(planner, "return_parts", giveBack).path("order");
    assertThat(balance()).isEqualTo("9");
    assertThat(returned.path("materials").get(0).path("returned_quantity").decimalValue()).isEqualByComparingTo("1");

    JsonNode stale = issued;
    assertRefusal("40001", () -> rpc(planner, "confirm", versioned(stale).put("hours", 1)));
    assertRefusal("QG050", () -> rpc(planner, "close_technical", versioned(returned).put("closing_notes", "Fini")
        .put("equipment_condition", "serviceable")));
    assertRefusal("QG050", () -> rpc(planner, "confirm", versioned(returned).put("hours", 25)));

    JsonNode confirmed = rpc(planner, "confirm", versioned(returned).put("hours", 1.5).put("final", true)
        .put("operation_id", returned.path("operations").get(1).path("id").asString())).path("order");
    assertThat(confirmed.path("confirmations").get(0).path("hours").decimalValue()).isEqualByComparingTo("1.5");
    assertThat(confirmed.path("operations").get(1).path("actual_hours").decimalValue()).isEqualByComparingTo("1.5");

    // V435 : la première opération n'est pas terminée ; une seule confirmation finale ne suffit plus.
    assertRefusal("QG050", () -> rpc(planner, "close_technical", versioned(confirmed).put("closing_notes", "Fini")
        .put("equipment_condition", "serviceable")));
    JsonNode finished = rpc(planner, "confirm", versioned(confirmed).put("hours", 0).put("final", true).put("notes", "Fait avec le remontage")
        .put("operation_id", confirmed.path("operations").get(0).path("id").asString())).path("order");

    JsonNode closed = rpc(planner, "close_technical", versioned(finished).put("closing_notes", "Joint remplacé, essai OK")
        .put("equipment_condition", "serviceable")).path("order");
    assertThat(closed.path("status").asString()).isEqualTo("technically_closed");
    assertRefusal("QG050", () -> rpc(planner, "confirm", versioned(closed).put("hours", 1)));

    JsonNode history = rpc(planner, "read_equipment", scope().put("id", equipment));
    assertThat(history.path("orders").size()).isEqualTo(1);
    assertThat(history.path("orders").get(0).path("actual_hours").decimalValue()).isEqualByComparingTo("1.5");
    assertThat(history.path("orders").get(0).path("parts_value").decimalValue()).isEqualByComparingTo("5");
    assertThat(history.path("notifications").size()).isEqualTo(1);
    assertThat(closed.path("events").size()).isGreaterThanOrEqualTo(6);
  }

  @Test
  @DisplayName("contre-passation des temps, annulation qui libère la notification, refus du motif vide")
  void correctionsEtAnnulation() throws Exception {
    JsonNode notification = rpc(planner, "notify", request().put("equipment_id", equipment).put("title", "Bruit")).path("notification");
    assertRefusal("QG050", () -> rpc(planner, "reject_notification", versioned(notification)));
    JsonNode order = rpc(planner, "create_order", request().put("notification_id", notification.path("id").asString())
        .put("expected_version", notification.path("version").asInt())).path("order");
    ObjectNode prep = versioned(order);
    prep.putArray("operations").add(JSON.createObjectNode().put("description", "Diagnostic"));
    order = rpc(planner, "save_order", prep).path("order");
    order = rpc(approver, "release_order", versioned(order)).path("order");
    JsonNode released = order;
    assertRefusal("22023", () -> rpc(planner, "cancel_order", versioned(released)));
    JsonNode cancelled = rpc(planner, "cancel_order", versioned(order).put("reason", "Doublon")).path("order");
    assertThat(cancelled.path("status").asString()).isEqualTo("cancelled");
    assertThat(observe("SELECT status FROM eam_notifications WHERE id='" + notification.path("id").asString() + "'"))
        .isEqualTo("qualified");

    JsonNode again = rpc(planner, "read_notifications", scope()).path("notifications").get(0);
    order = rpc(planner, "create_order", request().put("notification_id", again.path("id").asString())
        .put("expected_version", again.path("version").asInt())).path("order");
    prep = versioned(order);
    prep.putArray("operations").add(JSON.createObjectNode().put("description", "Diagnostic"));
    order = rpc(planner, "save_order", prep).path("order");
    order = rpc(approver, "release_order", versioned(order)).path("order");
    order = rpc(planner, "confirm", versioned(order).put("hours", 2).put("final", true)).path("order");
    String first = order.path("confirmations").get(0).path("id").asString();
    order = rpc(planner, "reverse_confirmation", versioned(order).put("confirmation_id", first).put("reason", "Mauvais ordre")).path("order");
    assertThat(order.path("confirmations").size()).isEqualTo(2);
    JsonNode reversed = order;
    assertRefusal("QG050", () -> rpc(planner, "reverse_confirmation", versioned(reversed).put("confirmation_id", first)
        .put("reason", "Deux fois")));
    assertRefusal("QG050", () -> rpc(planner, "close_technical", versioned(reversed).put("closing_notes", "x")
        .put("equipment_condition", "serviceable")));
  }

  @Test
  @DisplayName("données de base : hiérarchie sans boucle, code figé")
  void donneesDeBase() throws Exception {
    JsonNode site = rpc(planner, "save_location", request().put("code", "SITE").put("name", "Usine")).path("location");
    JsonNode line = rpc(planner, "save_location", request().put("code", "L1").put("name", "Ligne 1")
        .put("parent_id", site.path("id").asString())).path("location");
    assertRefusal("QG050", () -> rpc(planner, "save_location", versioned(site).put("name", "Usine")
        .put("parent_id", line.path("id").asString())));
    assertRefusal("QG050", () -> rpc(planner, "save_location", versioned(site).put("code", "AUTRE").put("name", "Usine")));
    assertRefusal("23505", () -> rpc(planner, "save_location", request().put("code", "site").put("name", "Doublon")));

    JsonNode object = rpc(planner, "save_object", request().put("equipment_id", equipment).put("expected_version", 0)
        .put("functional_location_id", line.path("id").asString()).put("criticality", "high")).path("object");
    assertThat(object.path("criticality").asString()).isEqualTo("high");
    JsonNode notification = rpc(planner, "notify", request().put("equipment_id", equipment).put("title", "Arrêt")).path("notification");
    assertThat(notification.path("functional_location_id").asString()).isEqualTo(line.path("id").asString());

    JsonNode setup = rpc(planner, "read_setup", scope());
    assertThat(setup.path("permissions").path("maintenance.release").asBoolean()).isTrue();
    assertThat(setup.path("settings").path("release_second_person").asBoolean()).isTrue();
    JsonNode saved = rpc(planner, "save_settings", request().put("expected_version", 0).put("release_second_person", false));
    assertThat(saved.path("settings").path("version").asInt()).isEqualTo(1);
  }

  @Test
  @DisplayName("isolation, droits et module : autre société, lecteur, écriture directe, module désactivé")
  void isolationEtDroits() throws Exception {
    String other = uuid(), outsider = uuid(), reader = uuid();
    company(other);
    profile(outsider, other, "Autre société", "admin");
    profile(reader, tenant, "Lecteur", "viewer");
    JsonNode notification = rpc(planner, "notify", request().put("equipment_id", equipment).put("title", "Vibration")).path("notification");

    assertRefusal("42501", () -> rpc(outsider, "notify", JSON.createObjectNode().put("expected_tenant_id", other)
        .put("request_id", uuid()).put("equipment_id", equipment).put("title", "Intrusion")));
    assertRefusal("42501", () -> rpc(outsider, "read_setup", scope()));
    assertThat(observeAs(outsider, "SELECT count(*) FROM eam_notifications")).isEqualTo("0");
    assertRefusal("42501", () -> rpc(reader, "notify", request().put("equipment_id", equipment).put("title", "Lecteur")));
    assertRefusal("42501", () -> asUser(planner, "UPDATE eam_notifications SET status='rejected'"));
    assertRefusal("42501", () -> asUser(planner, "INSERT INTO eam_events(tenant_id,object_type,object_id,action,actor_id,actor_name)"
        + " VALUES ('" + tenant + "','notification','" + notification.path("id").asString() + "','x','" + planner + "','x')"));
    assertRefusal("42501", () -> asUser(planner, "SELECT qerp_module_internal.eam_settings_of('" + tenant + "')"));
    assertThat(observeAs(planner, "SELECT count(*) FROM eam_notifications")).isEqualTo("1");

    execute("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + tenant + "' AND module_name='Maintenance'");
    assertRefusal("42501", () -> rpc(planner, "read_setup", scope()));
    assertThat(observeAs(planner, "SELECT count(*) FROM eam_notifications")).isEqualTo("0");
  }

  @Test
  @DisplayName("idempotence et concurrence : requête rejouée sans doublon, requête modifiée ou d'un autre refusée, version périmée refusée")
  void idempotenceEtConcurrence() throws Exception {
    ObjectNode request = request().put("equipment_id", equipment).put("title", "Bruit au roulement");
    JsonNode first = rpc(planner, "notify", request.deepCopy());
    // Même request_id rejoué (double clic, réseau coupé) : même réponse, une seule notification.
    assertThat(rpc(planner, "notify", request.deepCopy())).isEqualTo(first);
    assertThat(observe("SELECT count(*) FROM eam_notifications WHERE tenant_id='" + tenant + "' AND title='Bruit au roulement'"))
        .isEqualTo("1");
    // Même request_id avec un autre contenu, ou présenté par une autre personne : refusé, rien n'est créé.
    assertRefusal("22023", () -> rpc(planner, "notify", request.deepCopy().put("title", "Autre titre")));
    assertRefusal("42501", () -> rpc(approver, "notify", request.deepCopy()));
    assertThat(observe("SELECT count(*) FROM eam_notifications WHERE tenant_id='" + tenant + "'")).isEqualTo("1");

    // Deux personnes modifient la même version : la seconde est refusée, la première n'est pas écrasée.
    JsonNode notification = first.path("notification");
    rpc(planner, "qualify_notification", versioned(notification).put("priority", "high"));
    assertRefusal("40001", () -> rpc(approver, "qualify_notification", versioned(notification).put("priority", "low")));
    assertThat(observe("SELECT priority FROM eam_notifications WHERE id='" + notification.path("id").asString() + "'"))
        .isEqualTo("high");
  }

  // ─── Outils ───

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

  private static void asUser(String user, String sql) throws SQLException {
    try (Connection c = connection(user); var s = c.createStatement()) { s.execute(sql); c.commit(); }
  }

  private static String observeAs(String user, String sql) throws SQLException {
    try (Connection c = connection(user); var s = c.createStatement(); var r = s.executeQuery(sql)) {
      r.next();
      String value = r.getString(1);
      c.commit();
      return value;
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

  private String balance() {
    return observe("SELECT trim_scale(quantity_on_hand) FROM item_locations WHERE item_id='" + item + "' AND warehouse_id='" + warehouse + "'");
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
