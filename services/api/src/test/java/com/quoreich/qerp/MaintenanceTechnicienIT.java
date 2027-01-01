package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.LocalDate;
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

/**
 * Gestion des travaux, lot WM-3 (V468) : démarrer une opération, heures de début et de fin, travail restant, « Mes travaux »
 * enrichi, contrôles avant la clôture technique choisis par la société (pièces, achats, dommage et cause d'une panne).
 */
class MaintenanceTechnicienIT {
  private static final String DB = "qerp_it_maintenance_technicien";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), technician = uuid(), stranger = uuid(), second = uuid();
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
  @DisplayName("WM-3 : démarrer, confirmer avec début et fin, travail restant ; « Mes travaux » suit")
  void demarrerEtConfirmer() throws Exception {
    JsonNode order = released(draft(notify(request().put("title", "Fuite"))), true);
    String op = order.path("operations").get(0).path("id").asString();

    // Avant le démarrage : la carte du technicien porte l'avis, sans heure de début.
    JsonNode card = rpc(technician, "read_my_work", scope()).path("items").get(0);
    assertThat(card.path("started_at").isNull()).isTrue();
    assertThat(card.path("notification_number").asString()).startsWith("AVM-");
    assertThat(card.path("open_operations").asInt()).isEqualTo(1);
    assertThat(card.path("parts_to_issue").asInt()).isZero();
    assertThat(card.path("breakdown_open").asBoolean()).isFalse();

    JsonNode started = rpc(technician, "start_operation", versioned(order).put("operation_id", op)).path("order");
    assertThat(started.path("status").asString()).isEqualTo("in_progress");
    assertThat(started.path("operations").get(0).path("started_at").isNull()).isFalse();
    assertThat(started.path("operations").get(0).path("started_by").asString()).isEqualTo(technician);
    assertRefusal("QG050", () -> rpc(technician, "start_operation", versioned(started).put("operation_id", op)));
    assertRefusal("QG050", () -> rpc(technician, "start_operation", versioned(started).put("operation_id", uuid())));
    assertThat(rpc(technician, "read_my_work", scope()).path("items").get(0).path("started_at").isNull()).isFalse();

    // Début et fin sans durée : la durée s'en déduit. Le travail restant se garde.
    OffsetDateTime end = OffsetDateTime.now().minusMinutes(10), begin = end.minusMinutes(90);
    JsonNode partial = rpc(technician, "confirm", versioned(started).put("operation_id", op)
        .put("started_at", begin.toString()).put("ended_at", end.toString()).put("remaining_hours", 2)).path("order");
    assertThat(observe("SELECT trim_scale(hours)||'|'||trim_scale(remaining_hours)||'|'||(started_at IS NOT NULL)::text FROM eam_confirmations WHERE work_order_id='"
        + partial.path("id").asString() + "'")).isEqualTo("1.5|2|true");

    // Refus : fin avant début, plus de 24 heures, date future, opération terminée avec du travail restant.
    assertRefusal("QG050", () -> rpc(technician, "confirm", versioned(partial).put("operation_id", op)
        .put("started_at", end.toString()).put("ended_at", begin.toString())));
    assertRefusal("QG050", () -> rpc(technician, "confirm", versioned(partial).put("operation_id", op)
        .put("started_at", end.minusHours(30).toString()).put("ended_at", end.toString())));
    assertRefusal("QG050", () -> rpc(technician, "confirm", versioned(partial).put("operation_id", op)
        .put("hours", 1).put("ended_at", OffsetDateTime.now().plusHours(2).toString())));
    assertRefusal("QG050", () -> rpc(technician, "confirm", versioned(partial).put("operation_id", op)
        .put("hours", 1).put("final", true).put("remaining_hours", 1)));

    // Durée saisie : elle l'emporte sur l'écart entre début et fin. Opération terminée : plus de démarrage, carte retirée.
    JsonNode done = rpc(technician, "confirm", versioned(partial).put("operation_id", op).put("hours", 0.5).put("final", true)
        .put("started_at", begin.toString()).put("ended_at", end.toString())).path("order");
    assertThat(observe("SELECT trim_scale(sum(hours)) FROM eam_confirmations WHERE work_order_id='" + done.path("id").asString() + "'"))
        .isEqualTo("2");
    assertThat(rpc(technician, "read_my_work", scope()).path("items").size()).isZero();

    // Réglage « seul l'affecté » : un autre exécutant ne démarre pas l'opération d'autrui sans le droit de planifier.
    rpc(planner, "save_settings", request().put("assignee_only_confirms", true).put("expected_version", settingsVersion()));
    profile(second, tenant, "Issa Technicien", "maintenance_technician");
    JsonNode next = released(draft(notify(request().put("title", "Bruit"))), true);
    assertRefusal("42501", () -> rpc(second, "start_operation", versioned(next).put("operation_id", next.path("operations").get(0).path("id").asString())));
  }

  @Test
  @DisplayName("WM-3 : contrôles avant clôture réglés par société ; panne sans dommage ni cause bloquée, pièces non sorties signalées")
  void controlesDeCloture() throws Exception {
    // Les types de départ naissent à la première déclaration de la société.
    notify(request().put("title", "Première déclaration"));
    JsonNode setup = rpc(planner, "read_notification_types", scope());
    String breakdownType = "";
    for (JsonNode t : setup.path("types")) if ("PAN".equals(t.path("code").asString())) breakdownType = t.path("id").asString();
    String cause = rpc(planner, "save_reference", request().put("kind", "cause").put("code", "USURE").put("label", "Usure"))
        .path("reference").path("id").asString();
    String damage = rpc(planner, "save_reference", request().put("kind", "damage").put("code", "FUITE").put("label", "Fuite"))
        .path("reference").path("id").asString();

    // Sans réglage : la clôture passe comme avant, même sur une panne sans cause.
    JsonNode free = confirmed(released(draft(notify(request().put("title", "Arrêt").put("type_id", breakdownType).put("breakdown", true))), false));
    assertThat(rpc(planner, "close_technical", versioned(free).put("closing_notes", "Réparé").put("equipment_condition", "serviceable")
        .put("breakdown_end", OffsetDateTime.now().toString())).path("order").path("status").asString()).isEqualTo("technically_closed");

    rpc(planner, "save_release_check", request().put("check", "close_parts").put("mode", "warn").put("expected_version", 0));
    rpc(planner, "save_release_check", request().put("check", "close_purchases").put("mode", "warn").put("expected_version", 0));
    rpc(planner, "save_release_check", request().put("check", "close_failure").put("mode", "block").put("expected_version", 0));

    JsonNode prepared = prepared(draft(notify(request().put("title", "Moteur bloqué").put("type_id", breakdownType).put("breakdown", true))));
    ObjectNode parts = versioned(prepared);
    parts.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("planned_quantity", 2));
    JsonNode order = confirmed(rpc(approver, "release_order", versioned(rpc(planner, "save_order", parts).path("order"))).path("order"));

    // Les contrôles de clôture ne gênent pas la libération ; lus sur l'ordre, ils nomment ce qui manque.
    JsonNode read = rpc(planner, "read_release_checks", scope().put("id", order.path("id").asString()));
    assertThat(read.path("findings").size()).isZero();
    java.util.List<String> codes = new java.util.ArrayList<>();
    read.path("close_findings").forEach(f -> codes.add(f.path("check").asString() + ":" + f.path("mode").asString()));
    assertThat(codes).containsExactly("close_parts:warn", "close_failure:block", "close_breakdown:warn"); // V741 : panne encore ouverte
    assertThat(read.path("close_findings").get(0).path("message").asString()).contains("JOINT");

    // Bloqué sans dommage ni cause, puis avec la cause seule ; passe avec les deux, et garde l'avertissement.
    String end = OffsetDateTime.now().toString();
    assertRefusal("QG050", () -> rpc(planner, "close_technical", versioned(order).put("closing_notes", "Réparé").put("equipment_condition", "serviceable").put("breakdown_end", end)));
    assertRefusal("QG050", () -> rpc(planner, "close_technical", versioned(order).put("closing_notes", "Réparé").put("equipment_condition", "serviceable").put("breakdown_end", end)
        .put("cause_id", cause)));
    assertRefusal("QG050", () -> rpc(planner, "close_technical", versioned(order).put("closing_notes", "Réparé").put("equipment_condition", "serviceable").put("breakdown_end", end)
        .put("cause_id", cause).put("damage_id", cause)));
    assertThat(observe("SELECT status FROM eam_work_orders WHERE id='" + order.path("id").asString() + "'")).isEqualTo("in_progress");
    JsonNode closed = rpc(planner, "close_technical", versioned(order).put("closing_notes", "Réparé").put("equipment_condition", "serviceable").put("breakdown_end", end)
        .put("cause_id", cause).put("damage_id", damage)).path("order");
    assertThat(closed.path("status").asString()).isEqualTo("technically_closed");
    assertThat(observe("SELECT damage_id FROM eam_notifications WHERE id='" + closed.path("notification_id").asString() + "'")).isEqualTo(damage);
    assertThat(observe("SELECT data->'warnings' FROM eam_events WHERE object_id='" + closed.path("id").asString()
        + "' AND action='close_technical'")).contains("close_parts").doesNotContain("close_failure");

    // Un ordre sans avis ne reçoit pas de dommage.
    JsonNode direct = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Graissage")
        ).path("order");
    JsonNode directDone = confirmed(released(prepared(direct), false));
    assertRefusal("QG050", () -> rpc(planner, "close_technical", versioned(directDone).put("closing_notes", "Fait").put("equipment_condition", "serviceable").put("damage_id", damage)));
  }

  private JsonNode draft(JsonNode notification) throws Exception {
    return rpc(planner, "create_order", request().put("notification_id", notification.path("id").asString())
        .put("expected_version", notification.path("version").asInt())).path("order");
  }

  /** Ordre préparé (une opération, affectée au technicien si demandé) puis libéré par une autre personne. */
  private JsonNode released(JsonNode order, boolean assigned) throws Exception {
    ObjectNode preparation = versioned(order);
    ObjectNode op = JSON.createObjectNode().put("description", "Intervention").put("planned_hours", 1);
    if (order.path("operations").size() > 0) op.put("id", order.path("operations").get(0).path("id").asString());
    if (assigned) op.put("assigned_to", technician);
    preparation.putArray("operations").add(op);
    return rpc(approver, "release_order", versioned(rpc(planner, "save_order", preparation).path("order"))).path("order");
  }

  private JsonNode confirmed(JsonNode order) throws Exception {
    return rpc(planner, "confirm", versioned(order).put("hours", 1).put("final", true)
        .put("operation_id", order.path("operations").get(0).path("id").asString())).path("order");
  }

  private int settingsVersion() {
    return Integer.parseInt(observe("SELECT coalesce((SELECT version FROM eam_settings WHERE tenant_id='" + tenant + "'),0)"));
  }

  /** Ordre avec une opération, sans dates, sans poste, sans jour ni personne. */
  private JsonNode prepared(JsonNode order) throws Exception {
    ObjectNode preparation = versioned(order);
    preparation.putArray("operations").add(JSON.createObjectNode().put("description", "Intervention").put("planned_hours", 1));
    return rpc(planner, "save_order", preparation).path("order");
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
