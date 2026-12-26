package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Relations logiques entre ordres (V501) : pose, boucle, dates non respectées, recalage à la demande, droits et sociétés. */
class MaintenanceRelationsOrdresIT {
  private static final String DB = "qerp_it_maintenance_relations";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), technician = uuid(), stranger = uuid();
  private final LocalDate today = LocalDate.now();
  private String equipment;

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
    company(other);
    profile(planner, tenant, "Préparateur maintenance", "admin");
    profile(approver, tenant, "Approbateur maintenance", "admin");
    profile(technician, tenant, "Awa Technicienne", "maintenance_technician");
    profile(stranger, other, "Admin autre société", "admin");
    equipment = equipment(planner, tenant, "Broyeur");
  }

  @Test
  @DisplayName("V501 : relation posée puis modifiée, boucle refusée, trop tôt signalé, retrait journalisé")
  void relations() throws Exception {
    JsonNode dismantle = dated("Dépose du moteur", 10, 12), rewind = dated("Rebobinage", 11, 13), refit = dated("Remontage", 20, 20);
    String link = link(dismantle, rewind, "finish_start", 0);
    // Même paire : la relation change, elle ne se double pas.
    assertThat(link(dismantle, rewind, "finish_start", 1)).isEqualTo(link);
    link(rewind, refit, "finish_start", 0);
    JsonNode view = links(rewind);
    assertThat(view.size()).isEqualTo(2);
    JsonNode first = byId(view, link);
    assertThat(first.path("earliest").asString()).isEqualTo(today.plusDays(13).toString());
    assertThat(first.path("conflict").asBoolean()).isTrue();
    assertThat(first.path("waiting").asBoolean()).isTrue();
    // Début-début : le suivant peut commencer le même jour que le précédent.
    link(dismantle, rewind, "start_start", 1);
    assertThat(byId(links(rewind), link).path("conflict").asBoolean()).isFalse();

    assertThatThrownBy(() -> link(refit, dismantle, "finish_start", 0)).hasMessageContaining("Boucle refusée");
    assertRefusal("QG050", () -> link(refit, refit, "finish_start", 0));
    assertRefusal("QG050", () -> link(dismantle, refit, "finish_start", 366));
    assertRefusal("22023", () -> link(dismantle, refit, "finish_finish", 0));
    assertRefusal("42501", () -> rpc(technician, "save_order_link", pair(dismantle, refit).put("kind", "finish_start")));
    assertRefusal("42501", () -> rpc(stranger, "read_order_links", JSON.createObjectNode().put("expected_tenant_id", other)
        .put("id", rewind.path("id").asString())));
    assertThat(rpc(stranger, "read_order_links", JSON.createObjectNode().put("expected_tenant_id", other)).path("links").size()).isZero();

    rpc(planner, "delete_order_link", request().put("id", link));
    assertThat(links(dismantle).size()).isZero();
    assertThat(observe("SELECT count(*) FROM eam_events WHERE action='delete_order_link' AND object_id IN ('" + dismantle.path("id").asString()
        + "','" + rewind.path("id").asString() + "')")).isEqualTo("2");

    // Un ordre annulé ne se relie plus.
    JsonNode dropped = rpc(planner, "cancel_order", versioned(refit).put("reason", "Travail abandonné")).path("order");
    assertThatThrownBy(() -> link(dismantle, dropped, "finish_start", 0)).hasMessageContaining("deux ordres ouverts");
  }

  @Test
  @DisplayName("V501 : recalage en chaîne montré puis appliqué, durée gardée, sans date reçoit la première, calcul périmé refusé")
  void recalage() throws Exception {
    String reason = rpc(planner, "save_reference", request().put("kind", "postponement_reason").put("code", "PIECE").put("label", "Pièce en attente"))
        .path("reference").path("id").asString();
    JsonNode a = dated("Dépose", 10, 14), b = dated("Usinage", 11, 13), c = dated("Remontage", 12, 12), late = dated("Peinture", 40, 41), free = direct("Essai");
    link(a, b, "finish_start", 0);
    link(b, c, "finish_start", 2);
    link(c, late, "finish_start", 0);
    link(c, free, "start_start", 1);
    JsonNode moves = moves(a);
    // La peinture, déjà assez loin, ne bouge pas.
    assertThat(moves.size()).isEqualTo(3);
    assertThat(moves.get(0).path("new_start").asString()).isEqualTo(today.plusDays(14).toString());
    assertThat(moves.get(0).path("new_end").asString()).isEqualTo(today.plusDays(16).toString());
    assertThat(moves.get(1).path("new_start").asString()).isEqualTo(today.plusDays(18).toString());
    assertThat(moves.get(2).path("old_start").isNull()).isTrue();
    assertThat(moves.get(2).path("new_start").asString()).isEqualTo(today.plusDays(19).toString());

    // Reporter exige un motif ; refusé, rien n'a bougé.
    assertRefusal("QG050", () -> realign(a, moves, null));
    assertThat(start(b)).isEqualTo(today.plusDays(11).toString());
    rpc(planner, "schedule_order", versioned(c).put("planned_start", today.plusDays(13).toString()).put("reason_id", reason));
    assertRefusal("40001", () -> realign(a, moves, reason));
    realign(a, moves(a), reason);
    assertThat(start(b)).isEqualTo(today.plusDays(14).toString());
    assertThat(start(c)).isEqualTo(today.plusDays(18).toString());
    assertThat(start(free)).isEqualTo(today.plusDays(19).toString());
    assertThat(moves(a).size()).isZero();
    assertRefusal("QG050", () -> realign(a, moves(a), reason));
    assertRefusal("42501", () -> rpc(technician, "read_successor_moves", scope().put("id", a.path("id").asString())));
  }

  private ObjectNode pair(JsonNode from, JsonNode to) {
    return request().put("predecessor_id", from.path("id").asString()).put("successor_id", to.path("id").asString());
  }
  private String link(JsonNode from, JsonNode to, String kind, int lag) throws Exception {
    return rpc(planner, "save_order_link", pair(from, to).put("kind", kind).put("lag_days", lag)).path("id").asString();
  }
  private JsonNode links(JsonNode order) throws Exception {
    return rpc(planner, "read_order_links", scope().put("id", order.path("id").asString())).path("links");
  }
  private JsonNode moves(JsonNode order) throws Exception {
    return rpc(planner, "read_successor_moves", scope().put("id", order.path("id").asString())).path("moves");
  }
  private void realign(JsonNode order, JsonNode moves, String reason) throws Exception {
    ObjectNode data = request().put("id", order.path("id").asString()).put("reason_id", reason);
    data.set("moves", moves);
    rpc(planner, "realign_successors", data);
  }
  private static JsonNode byId(JsonNode rows, String id) {
    for (JsonNode r : rows) if (r.path("id").asString().equals(id)) return r;
    throw new AssertionError("relation absente");
  }
  private String start(JsonNode order) { return observe("SELECT planned_start FROM eam_work_orders WHERE id='" + order.path("id").asString() + "'"); }
  private JsonNode dated(String title, int from, int to) throws Exception {
    return rpc(planner, "schedule_order", versioned(direct(title)).put("planned_start", today.plusDays(from).toString())
        .put("planned_end", today.plusDays(to).toString())).path("order");
  }
  private JsonNode direct(String title) throws Exception {
    return rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", title)).path("order");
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
