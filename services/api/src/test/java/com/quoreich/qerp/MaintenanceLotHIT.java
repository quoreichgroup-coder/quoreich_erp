package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.TemporalAdjusters;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Lot H (V487) : criticité calculée, pièces critiques, mode de détection, coût sur valeur de remplacement, objectifs. */
class MaintenanceLotHIT {
  private static final String DB = "qerp_it_maintenance_lot_h";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), stranger = uuid(), viewer = uuid(), technician = uuid();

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
    // La séparation des tâches est active par défaut : elle est coupée ici, puis testée à part.
    secondPerson(false);
    company(other);
    profile(planner, tenant, "Préparateur maintenance", "admin");
    profile(technician, tenant, "Technicien", "maintenance_technician");
    profile(viewer, tenant, "Lecteur", "viewer");
    profile(stranger, other, "Admin autre société", "admin");
  }

  @Test
  @DisplayName("Criticité : le niveau le plus haut l'emporte, la saisie manuelle et l'import ne la contournent pas")
  void criticite() throws Exception {
    String mill = object("Broyeur");
    JsonNode d = rpc(planner, "assess_criticality", assess(mill, "low", "low", "high", "medium").put("note", "Ligne unique"));
    assertThat(d.path("object").path("criticality").asString()).isEqualTo("high");
    assertThat(d.path("assessment").path("production").asString()).isEqualTo("high");
    assertRefusal("QG050", () -> rpc(planner, "save_object", request().put("equipment_id", mill).put("expected_version", objectVersion(mill)).put("criticality", "low")));
    rpc(planner, "save_object", request().put("equipment_id", mill).put("expected_version", objectVersion(mill)).put("criticality", "high"));
    ObjectNode file = request();
    file.putArray("objects").add(JSON.createObjectNode().put("equipment_code", text("SELECT code FROM inventory_equipment WHERE id='" + mill + "'")).put("criticality", "low"));
    assertRefusal("QG050", () -> rpc(planner, "import_master_data", file));

    // Une conséquence désactivée n'est plus demandée ; la dernière ne se désactive pas.
    ObjectNode off = request().put("expected_version", 0);
    off.putObject("criteria").putObject("environment").put("active", false);
    assertThat(rpc(planner, "save_reliability_settings", off).path("criteria").path("environment").path("active").asBoolean()).isFalse();
    assertRefusal("QG050", () -> rpc(planner, "assess_criticality", assess(mill, "low", "low", "low", "low")));
    ObjectNode again = assess(mill, "low", "low", "low", "medium");
    again.remove("environment");
    assertThat(rpc(planner, "assess_criticality", again).path("object").path("criticality").asString()).isEqualTo("medium");
    ObjectNode partial = assess(mill, "low", "low", "low", "low");
    partial.remove("environment");
    partial.remove("cost");
    assertRefusal("QG050", () -> rpc(planner, "assess_criticality", partial));
    ObjectNode none = request().put("expected_version", 1);
    ObjectNode criteria = none.putObject("criteria");
    for (String k : new String[] {"safety", "environment", "production", "cost"}) criteria.putObject(k).put("active", false);
    assertRefusal("QG050", () -> rpc(planner, "save_reliability_settings", none));

    // Sans évaluation, le choix manuel reprend, au dernier niveau.
    JsonNode cleared = rpc(planner, "assess_criticality", request().put("equipment_id", mill).put("expected_version", objectVersion(mill)).put("clear", true));
    assertThat(cleared.path("assessment").isNull()).isTrue();
    assertThat(cleared.path("object").path("criticality").asString()).isEqualTo("medium");
    rpc(planner, "save_object", request().put("equipment_id", mill).put("expected_version", objectVersion(mill)).put("criticality", "low"));

    assertRefusal("42501", () -> rpc(technician, "assess_criticality", assess(mill, "low", "low", "low", "low")));
    assertRefusal("42501", () -> rpc(technician, "save_reliability_settings", request().put("expected_version", 1)));
    assertRefusal("42501", () -> rpc(stranger, "assess_criticality", foreign().put("equipment_id", mill).put("expected_version", 1).put("safety", "low")));
    assertRefusal("40001", () -> rpc(planner, "assess_criticality", assess(mill, "low", "low", "low", "low").put("expected_version", 1)));
  }

  @Test
  @DisplayName("Objectifs : saisis par la société, bornés, effaçables ; aucun n'est prérempli")
  void objectifs() throws Exception {
    assertThat(rpc(technician, "read_reliability_settings", scope()).path("targets").size()).isZero();
    ObjectNode set = request().put("expected_version", 0);
    set.putObject("targets").put("compliance", 90).put("backlog_weeks", 4);
    assertThat(rpc(planner, "save_reliability_settings", set).path("targets").path("compliance").asInt()).isEqualTo(90);
    ObjectNode over = request().put("expected_version", 1);
    over.putObject("targets").put("availability", 101);
    assertRefusal("QG050", () -> rpc(planner, "save_reliability_settings", over));
    ObjectNode unknown = request().put("expected_version", 1);
    unknown.putObject("targets").put("autre", 1);
    assertRefusal("22023", () -> rpc(planner, "save_reliability_settings", unknown));
    ObjectNode erase = request().put("expected_version", 1);
    erase.putObject("targets").putNull("compliance");
    JsonNode left = rpc(planner, "save_reliability_settings", erase).path("targets");
    assertThat(left.has("compliance")).isFalse();
    assertThat(left.path("backlog_weeks").asInt()).isEqualTo(4);
  }

  @Test
  @DisplayName("Défaillance : le mode de détection se choisit au catalogue et entre dans le classement")
  void detection() throws Exception {
    String mill = equipment(planner, tenant, "Broyeur");
    String visual = rpc(planner, "save_reference", request().put("kind", "detection").put("code", "VIS").put("label", "Contrôle visuel")).path("reference").path("id").asString();
    String cause = rpc(planner, "save_reference", request().put("kind", "cause").put("code", "USU").put("label", "Usure")).path("reference").path("id").asString();
    JsonNode n = rpc(planner, "notify", request().put("equipment_id", mill).put("title", "Fuite").put("priority", "high")).path("notification");
    String id = n.path("id").asString();
    n = rpc(technician, "qualify_failure", request().put("id", id).put("expected_version", n.path("version").asInt()).put("detection_id", visual)).path("notification");
    assertThat(n.path("detection_id").asString()).isEqualTo(visual);
    // V488 : la fiche relue porte le libellé, pas seulement l'identifiant.
    assertThat(rpc(planner, "read_notification", scope().put("id", id)).path("notification").path("detection_label").asString()).isEqualTo("Contrôle visuel");
    int v = n.path("version").asInt();
    assertRefusal("QG050", () -> rpc(planner, "update_notification", request().put("id", id).put("expected_version", v).put("detection_id", cause)));
    JsonNode rows = rpc(planner, "read_reliability", scope()).path("pareto").path("detection");
    assertThat(rows.size()).isEqualTo(1);
    assertThat(rows.get(0).path("label").asString()).isEqualTo("Contrôle visuel");
    ObjectNode clear = request().put("id", id).put("expected_version", v);
    clear.putNull("detection_id");
    assertThat(rpc(planner, "update_notification", clear).path("notification").path("detection_id").isNull()).isTrue();
  }

  @Test
  @DisplayName("Pièces critiques : proposées par la criticité, marquées avec un motif, comparées au seuil des Stocks")
  void piecesCritiques() throws Exception {
    String mill = object("Broyeur"), bearing = uuid(), stranger1 = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name,unit,quantity_on_hand,reorder_level,safety_stock,item_type,status) VALUES ('" + bearing + "','" + tenant
        + "','ROUL','Roulement 6205','PCE',0,2,5,'stock','active'),('" + stranger1 + "','" + other + "','X','Autre','PCE',1,0,0,'stock','active')");
    execute("INSERT INTO eam_equipment_bom(tenant_id,equipment_id,item_id,quantity) VALUES ('" + tenant + "','" + mill + "','" + bearing + "',2)");
    assertThat(parts().size()).isZero();
    rpc(planner, "assess_criticality", assess(mill, "high", "low", "low", "low"));
    JsonNode p = parts().get(0);
    assertThat(p.path("marked").asBoolean()).isFalse();
    assertThat(p.path("status").asString()).isEqualTo("out");
    assertThat(p.path("threshold").asInt()).isEqualTo(5);
    rpc(planner, "mark_critical_part", request().put("item_id", bearing).put("reason", "Délai de douze semaines"));
    execute("SET session_replication_role='replica'; UPDATE items SET quantity_on_hand=5 WHERE id='" + bearing + "'");
    assertThat(parts().get(0).path("marked").asBoolean()).isTrue();
    assertThat(parts().get(0).path("status").asString()).isEqualTo("low");
    execute("SET session_replication_role='replica'; UPDATE items SET quantity_on_hand=6 WHERE id='" + bearing + "'");
    assertThat(parts().get(0).path("status").asString()).isEqualTo("ok");
    execute("UPDATE items SET reorder_level=0,safety_stock=0 WHERE id='" + bearing + "'");
    assertThat(parts().get(0).path("status").asString()).isEqualTo("no_threshold");
    rpc(planner, "mark_critical_part", request().put("item_id", bearing).put("critical", false));
    assertThat(parts().get(0).path("marked").asBoolean()).isFalse();
    assertRefusal("22023", () -> rpc(planner, "mark_critical_part", request().put("item_id", bearing)));
    assertRefusal("42501", () -> rpc(planner, "mark_critical_part", request().put("item_id", stranger1).put("reason", "X")));
    assertRefusal("42501", () -> rpc(technician, "mark_critical_part", request().put("item_id", bearing).put("reason", "X")));
  }

  @Test
  @DisplayName("Coût sur valeur de remplacement : douze mois, mêmes montants que les tendances, valeur masquée sans droit")
  void coutSurValeur() throws Exception {
    String center = rpc(planner, "save_work_center", request().put("name", "Atelier").put("hours_per_day", 8).put("headcount", 1).put("hourly_rate", 5000)).path("work_center").path("id").asString();
    String mill = object("Broyeur"), pump = object("Pompe");
    LocalDate today = LocalDate.now(), lastWeek = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY)).minusWeeks(1);
    confirm(order(mill, center, 10, lastWeek), 10, true, lastWeek);
    confirm(order(pump, center, 2, lastWeek), 2, true, today);
    JsonNode d = rpc(planner, "set_replacement_value", request().put("equipment_id", mill).put("expected_version", objectVersion(mill)).put("value", 1000000));
    assertThat(d.path("object").path("replacement_value").asInt()).isEqualTo(1000000);
    JsonNode c = rpc(planner, "read_equipment_costs", scope());
    assertThat(c.path("total_cost").asDouble()).isEqualTo(60000);
    assertThat(c.path("valued_cost").asDouble()).isEqualTo(50000);
    assertThat(c.path("ratio_pct").asDouble()).isEqualTo(5);
    assertThat(c.path("valued_count").asInt()).isEqualTo(1);
    assertThat(c.path("equipment").get(1).path("ratio_pct").isNull()).isTrue();
    double trends = 0;
    for (JsonNode point : rpc(planner, "read_trends", scope().put("months", 12)).path("points")) trends += point.path("costs").path("total").asDouble();
    assertThat(trends).isEqualTo(60000);

    // Planning par semaine : une opération tenue, l'autre finie après sa semaine.
    JsonNode weeks = rpc(planner, "read_schedule_weeks", scope()).path("weeks");
    assertThat(weeks.size()).isEqualTo(12);
    assertThat(weeks.get(11).path("scheduled").asInt()).isEqualTo(2);
    assertThat(weeks.get(11).path("done").asInt()).isEqualTo(1);

    assertThat(rpc(technician, "read_equipment_detail", scope().put("id", mill)).path("object").has("replacement_value")).isFalse();
    assertRefusal("42501", () -> rpc(technician, "read_equipment_costs", scope()));
    assertRefusal("42501", () -> rpc(technician, "read_schedule_weeks", scope()));
    assertRefusal("QG050", () -> rpc(planner, "set_replacement_value", request().put("equipment_id", mill).put("expected_version", objectVersion(mill)).put("value", 0)));
    assertRefusal("QG050", () -> rpc(planner, "set_replacement_value", request().put("equipment_id", mill).put("expected_version", objectVersion(mill)).put("value", 5).put("value_on", "2099-01-01")));
  }

  private String object(String name) throws Exception {
    String id = equipment(planner, tenant, name);
    if (text("SELECT count(*) FROM eam_technical_objects WHERE equipment_id='" + id + "'").equals("0")) {
      rpc(planner, "save_object", request().put("equipment_id", id).put("expected_version", 0));
    }
    return id;
  }

  private ObjectNode assess(String equipment, String safety, String environment, String production, String cost) {
    return request().put("equipment_id", equipment).put("expected_version", objectVersion(equipment)).put("safety", safety)
        .put("environment", environment).put("production", production).put("cost", cost);
  }

  private JsonNode parts() throws Exception { return rpc(planner, "read_critical_parts", scope()).path("parts"); }
  private ObjectNode foreign() { return JSON.createObjectNode().put("expected_tenant_id", other).put("request_id", uuid()); }
  private static int objectVersion(String equipment) { return Integer.parseInt(text("SELECT version FROM eam_technical_objects WHERE equipment_id='" + equipment + "'")); }

  private void secondPerson(boolean required) {
    execute("INSERT INTO eam_settings(tenant_id,release_second_person) VALUES ('" + tenant + "'," + required + ") ON CONFLICT (tenant_id) DO UPDATE SET release_second_person=" + required);
  }

  /** Ordre libéré d'une opération, prévue un jour donné. */
  private String order(String equipment, String center, int hours, LocalDate day) throws Exception {
    String id = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Révision")).path("order").path("id").asString();
    ObjectNode save = request().put("id", id).put("expected_version", version(id));
    save.putArray("operations").add(JSON.createObjectNode().put("description", "Réviser").put("planned_hours", hours).put("work_center_id", center).put("scheduled_on", day.toString()));
    rpc(planner, "save_order", save);
    rpc(planner, "release_order", request().put("id", id).put("expected_version", version(id)));
    return id;
  }

  private void confirm(String order, int hours, boolean last, LocalDate day) throws Exception {
    rpc(planner, "confirm", request().put("id", order).put("expected_version", version(order)).put("operation_id", text("SELECT id FROM eam_work_order_operations WHERE work_order_id='" + order + "'"))
        .put("hours", hours).put("final", last).put("work_date", day.toString()));
  }

  private static int version(String order) { return Integer.parseInt(text("SELECT version FROM eam_work_orders WHERE id='" + order + "'")); }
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
