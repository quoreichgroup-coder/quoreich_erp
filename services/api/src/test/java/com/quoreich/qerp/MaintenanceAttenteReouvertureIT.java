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

/** Ordre en attente, reprise, réouverture après clôture technique et jours d'attente par motif (V503). */
class MaintenanceAttenteReouvertureIT {
  private static final String DB = "qerp_it_maintenance_attente";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), stranger = uuid(), viewer = uuid();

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
    profile(stranger, other, "Admin autre société", "admin");
  }

  @Test
  @DisplayName("Attente : motifs créés au premier usage, un seul à la fois, durée par motif, clôture bloquée, travail permis")
  void attente() throws Exception {
    JsonNode order = released("Remplacer la garniture");
    assertRefusal("42501", () -> rpc(viewer, "wait_order", versioned(order).put("standard_reason", "PIECES")));
    assertRefusal("22023", () -> rpc(planner, "wait_order", versioned(order)));
    assertRefusal("QG050", () -> rpc(planner, "wait_order", versioned(order).put("standard_reason", "PIECES").put("expected_on", "2020-01-01")));
    assertRefusal("QG050", () -> rpc(planner, "resume_order", versioned(order)));

    JsonNode waiting = rpc(planner, "wait_order", versioned(order).put("standard_reason", "PIECES").put("note", "Commande au fournisseur").put("expected_on", "2035-03-01")).path("order");
    // Le statut ne change pas : l'attente s'y ajoute.
    assertThat(waiting.path("status").asString()).isEqualTo("released");
    assertThat(waiting.path("extra").path("waiting").path("reason_label").asString()).isEqualTo("Pièces");
    assertThat(text("SELECT count(*) FROM eam_references WHERE kind='waiting_reason' AND tenant_id='" + tenant + "'")).isEqualTo("5");
    JsonNode listed = rpc(planner, "read_orders", scope().put("waiting", true));
    assertThat(listed.path("total").asInt()).isEqualTo(1);
    assertThat(listed.path("orders").get(0).path("waiting").path("expected_on").asString()).isEqualTo("2035-03-01");
    released("Sans attente");
    assertThat(rpc(planner, "read_orders", scope().put("waiting", true)).path("total").asInt()).isEqualTo(1);
    assertThat(rpc(planner, "read_orders", scope()).path("total").asInt()).isEqualTo(2);

    // Même motif : la note change, la durée continue. Autre motif : une nouvelle attente commence.
    JsonNode noted = rpc(planner, "wait_order", versioned(waiting).put("standard_reason", "PIECES").put("note", "Livraison lundi")).path("order");
    assertThat(noted.path("extra").path("waiting").path("id").asString()).isEqualTo(waiting.path("extra").path("waiting").path("id").asString());
    assertThat(noted.path("extra").path("waiting").path("expected_on").isNull()).isTrue();
    execute("UPDATE eam_order_waits SET started_at=now()-interval '4 days' WHERE work_order_id='" + order.path("id").asString() + "'");
    JsonNode changed = rpc(planner, "wait_order", versioned(noted).put("standard_reason", "SECURITE")).path("order");
    assertThat(text("SELECT count(*)||'/'||count(ended_at) FROM eam_order_waits WHERE work_order_id='" + order.path("id").asString() + "'")).isEqualTo("2/1");

    // Le temps se saisit, la clôture attend la reprise.
    JsonNode done = finish(changed);
    assertRefusal("QG050", () -> close(done));
    JsonNode resumed = rpc(planner, "resume_order", versioned(done)).path("order");
    assertThat(resumed.path("extra").path("waiting").isNull()).isTrue();
    assertThat(close(resumed).path("status").asString()).isEqualTo("technically_closed");

    String today = java.time.LocalDate.now().toString(), before = java.time.LocalDate.now().minusDays(30).toString();
    JsonNode reasons = rpc(planner, "read_order_waits", scope().put("from", before).put("to", today)).path("reasons");
    assertThat(reasons.size()).isEqualTo(2);
    assertThat(reasons.get(0).path("code").asString()).isEqualTo("PIECES");
    assertThat(reasons.get(0).path("days").decimalValue()).isEqualByComparingTo("4.0");
    assertRefusal("42501", () -> rpc(viewer, "read_order_waits", scope().put("from", before).put("to", today)));
    assertThat(rpc(stranger, "read_order_waits", JSON.createObjectNode().put("expected_tenant_id", other).put("from", before).put("to", today)).path("reasons").size()).isZero();
  }

  @Test
  @DisplayName("Attente : le motif réglé par la société est seul admis ; l'annulation de l'ordre termine l'attente")
  void motifsDeLaSociete() throws Exception {
    String reason = rpc(planner, "save_reference", request().put("kind", "waiting_reason").put("code", "GRUE").put("label", "Grue mobile").put("comment_required", true))
        .path("reference").path("id").asString();
    JsonNode order = released("Lever le moteur");
    // La société a ses motifs : les motifs de départ ne s'ajoutent pas.
    assertRefusal("QG050", () -> rpc(planner, "wait_order", versioned(order).put("standard_reason", "PIECES")));
    assertRefusal("QG050", () -> rpc(planner, "wait_order", versioned(order).put("reason_id", reason)));
    JsonNode waiting = rpc(planner, "wait_order", versioned(order).put("reason_id", reason).put("note", "Réservée jeudi")).path("order");
    rpc(planner, "cancel_order", versioned(waiting).put("reason", "Moteur déposé autrement"));
    assertThat(text("SELECT count(*) FROM eam_order_waits WHERE ended_at IS NULL AND tenant_id='" + tenant + "'")).isEqualTo("0");
    assertThat(text("SELECT has_table_privilege('authenticated','eam_order_waits','INSERT')")).isEqualTo("f");
  }

  @Test
  @DisplayName("Réouverture : droit de clôture et motif ; l'avis se rouvre à la demande ; refusée après la clôture financière")
  void reouverture() throws Exception {
    JsonNode setup = rpc(planner, "read_notification_types", scope());
    String type = null;
    for (JsonNode t : setup.path("types")) if (t.path("code").asString().equals("DEM")) type = t.path("id").asString();
    ObjectNode notice = request().put("equipment_id", equipment(planner, tenant, "Pompe")).put("title", "Fuite au presse-étoupe").put("priority", "high");
    if (type != null) notice.put("type_id", type);
    JsonNode notification = rpc(planner, "notify", notice).path("notification");
    JsonNode order = rpc(planner, "create_order", request().put("notification_id", notification.path("id").asString())
        .put("expected_version", notification.path("version").asInt())).path("order");
    JsonNode closed = close(finish(release(order)));
    String state = "SELECT status||'/'||(closed_at IS NOT NULL) FROM eam_notifications WHERE id='" + notification.path("id").asString() + "'";
    assertThat(text(state)).isEqualTo("closed/true");

    assertRefusal("42501", () -> rpc(viewer, "reopen_order", versioned(closed).put("reason", "Fuite revenue")));
    assertRefusal("22023", () -> rpc(planner, "reopen_order", versioned(closed)));
    JsonNode open = rpc(planner, "reopen_order", versioned(closed).put("reason", "Fuite revenue")).path("order");
    assertThat(open.path("status").asString()).isEqualTo("in_progress");
    assertThat(open.path("closed_at").isNull()).isTrue();
    // Le compte rendu reste, pour être corrigé ; l'avis ne se rouvre pas seul.
    assertThat(open.path("closing_notes").asString()).isEqualTo("Fait");
    assertThat(text(state)).isEqualTo("closed/true");
    assertRefusal("QG050", () -> rpc(planner, "reopen_order", versioned(open).put("reason", "Encore")));

    JsonNode again = close(open);
    JsonNode both = rpc(planner, "reopen_order", versioned(again).put("reason", "Avis aussi").put("reopen_notification", true)).path("order");
    assertThat(text(state)).isEqualTo("converted/false");
    JsonNode last = close(both);
    assertThat(text(state)).isEqualTo("closed/true");
    assertThat(text("SELECT count(*) FROM eam_events WHERE action='reopen' AND object_type='work_order' AND object_id='" + order.path("id").asString() + "' AND data->>'closing_notes'='Fait'")).isEqualTo("2");

    JsonNode settled = rpc(planner, "financial_close", versioned(last)).path("order");
    assertRefusal("QG050", () -> rpc(planner, "reopen_order", versioned(settled).put("reason", "Trop tard")));
  }

  @Test
  @DisplayName("Réouverture d'un sous-ordre : l'ordre supérieur clôturé se rouvre d'abord")
  void sousOrdre() throws Exception {
    JsonNode parent = released("Révision annuelle"), child = released("Contrôler le palier");
    execute("UPDATE eam_settings SET order_max_depth=3 WHERE tenant_id='" + tenant + "'");
    JsonNode attached = rpc(planner, "set_order_parent", versioned(child).put("parent_id", parent.path("id").asString()).put("reason", "Même arrêt")).path("order");
    JsonNode childClosed = close(finish(attached));
    JsonNode parentNow = rpc(planner, "read_order", scope().put("id", parent.path("id").asString())).path("order");
    JsonNode parentClosed = close(finish(parentNow));
    assertRefusal("QG050", () -> rpc(planner, "reopen_order", versioned(childClosed).put("reason", "Palier chaud")));
    rpc(planner, "reopen_order", versioned(parentClosed).put("reason", "Palier chaud"));
    assertThat(rpc(planner, "reopen_order", versioned(childClosed).put("reason", "Palier chaud")).path("order").path("status").asString()).isEqualTo("in_progress");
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
