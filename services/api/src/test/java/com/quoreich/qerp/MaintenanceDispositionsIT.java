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

/** Dispositions nommées des listes (V481) : personnelles, de la société, ouverture de chacun. */
class MaintenanceDispositionsIT {
  private static final String DB = "qerp_it_maintenance_dispositions";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), technician = uuid(), stranger = uuid();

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
    profile(technician, tenant, "Awa Technicienne", "maintenance_technician");
    profile(stranger, other, "Admin autre société", "admin");
  }

  @Test
  @DisplayName("Lot C : disposition personnelle privée, publique avec le droit dédié, ouverture de chacun, société isolée")
  void dispositions() throws Exception {
    JsonNode own = rpc(technician, "save_layout", layout("Ma semaine", false)).path("layout");
    assertThat(own.path("public").asBoolean()).isFalse();
    assertThat(read(technician).path("layouts").size()).isEqualTo(1);
    // Un collègue, même administrateur, ne la voit pas et ne la touche pas.
    assertThat(read(planner).path("layouts").size()).isZero();
    assertRefusal("42501", () -> rpc(planner, "delete_layout", versioned(own)));
    assertRefusal("42501", () -> rpc(planner, "choose_layout", open(own.path("id").asString())));
    assertRefusal("QG050", () -> rpc(technician, "save_layout", layout("ma semaine", false)));

    assertRefusal("42501", () -> rpc(technician, "save_layout", layout("Atelier", true)));
    assertRefusal("QG050", () -> rpc(planner, "save_layout", layout("Atelier", false).put("is_default", true)));
    JsonNode shared = rpc(planner, "save_layout", layout("Atelier", true).put("is_default", true)).path("layout");
    assertThat(read(technician).path("opening_id").asString()).isEqualTo(shared.path("id").asString());
    assertThat(read(technician).path("can_publish").asBoolean()).isFalse();
    assertRefusal("42501", () -> rpc(technician, "save_layout", versioned(shared).put("name", "Autre")));
    // Une autre société ne voit ni ne touche la disposition commune.
    ObjectNode foreign = JSON.createObjectNode().put("expected_tenant_id", other).put("list_id", "orders");
    assertThat(rpc(stranger, "read_layouts", foreign).path("layouts").size()).isZero();
    ObjectNode steal = versioned(shared).put("expected_tenant_id", other);
    assertRefusal("42501", () -> rpc(stranger, "delete_layout", steal));

    // Le choix de chacun passe avant celui de la société, y compris « système » (vide).
    rpc(technician, "choose_layout", open(own.path("id").asString()));
    assertThat(read(technician).path("opening_id").asString()).isEqualTo(own.path("id").asString());
    rpc(technician, "choose_layout", open(null));
    assertThat(read(technician).path("opening_id").isNull()).isTrue();
    assertThat(read(technician).path("chosen").asBoolean()).isTrue();

    // Une seule disposition proposée à tous ; version périmée refusée ; suppression qui rend l'ouverture d'origine.
    JsonNode second = rpc(planner, "save_layout", layout("Bureau", true).put("is_default", true)).path("layout");
    assertThat(read(planner).path("opening_id").asString()).isEqualTo(second.path("id").asString());
    assertRefusal("40001", () -> rpc(planner, "save_layout", versioned(shared).put("name", "Atelier 2")));
    rpc(planner, "choose_layout", open(second.path("id").asString()));
    rpc(planner, "delete_layout", versioned(second));
    assertThat(read(planner).path("chosen").asBoolean()).isFalse();
    assertThat(read(planner).path("opening_id").isNull()).isTrue();

    ObjectNode wrong = layout("Fausse", false);
    ((ObjectNode) wrong.path("definition")).put("sql", "x");
    assertRefusal("22023", () -> rpc(planner, "save_layout", wrong));
    // Lecture directe de la table : la politique cache la disposition personnelle d'un collègue.
    assertThat(visiblePersonalLayouts(planner)).isZero();
    assertThat(visiblePersonalLayouts(technician)).isEqualTo(1);
  }

  private static int visiblePersonalLayouts(String user) throws SQLException {
    try (Connection c = connection(user); var s = c.prepareStatement("SELECT count(*) FROM eam_list_layouts WHERE owner_id IS NOT NULL");
        var r = s.executeQuery()) {
      r.next();
      return r.getInt(1);
    }
  }

  private ObjectNode layout(String name, boolean shared) {
    ObjectNode data = request().put("list_id", "orders").put("name", name).put("public", shared);
    data.putObject("definition").putArray("hidden").add("priority");
    return data;
  }

  private ObjectNode open(String id) { return request().put("list_id", "orders").put("layout_id", id); }

  private JsonNode read(String user) throws Exception { return rpc(user, "read_layouts", scope().put("list_id", "orders")); }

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
