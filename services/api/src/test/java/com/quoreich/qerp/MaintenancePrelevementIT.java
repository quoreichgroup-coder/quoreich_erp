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

/** Liste de prélèvement (V482) : reste à sortir, emplacements, stock partagé entre ordres. */
class MaintenancePrelevementIT {
  private static final String DB = "qerp_it_maintenance_prelevement";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), stranger = uuid();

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
    profile(stranger, other, "Admin autre société", "admin");
  }

  @Test
  @DisplayName("Lot D : reste à sortir réparti par emplacement, l'ordre prévu le plus tôt d'abord, manque annoncé, lecture seule")
  void prelevement() throws Exception {
    String equipment = equipment(planner, tenant, "Broyeur"), item = uuid(), warehouse = uuid(), reception = uuid(), fixed = uuid(), older = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name) VALUES ('" + item + "','" + tenant + "','JOINT','Joint')");
    execute("INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + warehouse + "','" + tenant + "','MAG','Magasin','stock')");
    execute("INSERT INTO warehouse_bins(id,tenant_id,warehouse_id,code,bin_type) VALUES ('" + reception + "','" + tenant + "','" + warehouse
        + "','REC','receiving'),('" + fixed + "','" + tenant + "','" + warehouse + "','Z-09','picking'),('" + older + "','" + tenant + "','" + warehouse
        + "','A-01','storage'); UPDATE warehouses SET bin_managed=true,receiving_bin_id='" + reception + "' WHERE id='" + warehouse + "'");
    execute("INSERT INTO item_fixed_bins(tenant_id,item_id,warehouse_id,bin_id) VALUES ('" + tenant + "','" + item + "','" + warehouse + "','" + fixed + "')");
    stock(item, warehouse, older, 4);
    stock(item, warehouse, fixed, 3);

    JsonNode late = order(equipment, item, warehouse, 5, "2030-03-10"), early = order(equipment, item, warehouse, 4, "2030-02-10");
    JsonNode draft = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Brouillon")).path("order");
    JsonNode list = pick(planner, late, early, draft);
    assertThat(list.path("orders").size()).isEqualTo(3);
    assertThat(list.path("lines").size()).isEqualTo(2);
    // Emplacement fixe d'abord, puis la plus ancienne entrée ; l'ordre prévu le plus tôt est servi le premier.
    JsonNode first = line(list, early), second = line(list, late);
    assertThat(places(first)).isEqualTo("Z-09=3 A-01=1");
    assertThat(first.path("proposed").decimalValue()).isEqualByComparingTo("4");
    assertThat(places(second)).isEqualTo("A-01=3");
    assertThat(second.path("proposed").decimalValue()).isEqualByComparingTo("3");
    assertThat(second.path("to_pick").decimalValue()).isEqualByComparingTo("5");
    assertThat(second.path("on_hand").decimalValue()).isEqualByComparingTo("7");
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT count(*) FROM stock_movements WHERE reference_type='eam_work_order'")).isEqualTo("0");

    // La sortie existante prend aux emplacements annoncés, et la liste relue ne montre plus que le reste.
    ObjectNode issue = versioned(early);
    issue.putArray("lines").add(JSON.createObjectNode().put("material_id", first.path("material_id").asString()).put("quantity", 4));
    rpc(planner, "issue_parts", issue);
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT string_agg(b.code||'='||trim_scale(-x.quantity),' ' ORDER BY b.code DESC) FROM stock_movement_bins x"
        + " JOIN warehouse_bins b ON b.id=x.bin_id JOIN stock_movements m ON m.id=x.movement_id WHERE m.reference_type='eam_work_order'")).isEqualTo("Z-09=3 A-01=1");
    JsonNode after = pick(planner, late, early);
    assertThat(after.path("lines").size()).isEqualTo(1);
    assertThat(places(line(after, late))).isEqualTo("A-01=3");

    // Ordre d'une autre société, liste vide : refusés.
    ObjectNode foreign = JSON.createObjectNode().put("expected_tenant_id", other);
    foreign.putArray("ids").add(late.path("id").asString());
    assertRefusal("42501", () -> rpc(stranger, "read_pick_list", foreign));
    assertRefusal("22023", () -> pick(planner));
  }

  @Test
  @DisplayName("V500 : ordres à servir, sortie non prévue (le prévu d'abord, l'excédent ajouté), motif et stock exigés")
  void sortieNonPrevue() throws Exception {
    String equipment = equipment(planner, tenant, "Concasseur"), joint = uuid(), rag = uuid(), warehouse = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name) VALUES ('" + joint + "','" + tenant + "','JOINT','Joint'),('" + rag + "','" + tenant + "','CHIFFON','Chiffon')");
    execute("INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + warehouse + "','" + tenant + "','MAG','Magasin','stock')");
    stock(joint, warehouse, 10);
    stock(rag, warehouse, 5);
    JsonNode order = order(equipment, joint, warehouse, 4, "2030-02-10");

    JsonNode waiting = rpc(planner, "read_pick_orders", scope()).path("orders");
    assertThat(waiting.size()).isEqualTo(1);
    assertThat(waiting.get(0).path("number").asString()).isEqualTo(order.path("number").asString());
    assertThat(waiting.get(0).path("short").asInt()).isZero();
    JsonNode items = rpc(planner, "read_issue_stock", scope().put("warehouse_id", warehouse)).path("items");
    assertThat(items.size()).isEqualTo(2);
    assertThat(items.get(1).path("code").asString()).isEqualTo("JOINT");
    assertThat(items.get(1).path("reserved").decimalValue()).isEqualByComparingTo("4");

    assertRefusal("QG050", () -> rpc(planner, "issue_unplanned", unplanned(order, warehouse, null, joint, 1)));
    // Au-delà du stock : ni mouvement, ni ligne ajoutée à l'ordre.
    assertThatThrownBy(() -> rpc(planner, "issue_unplanned", unplanned(order, warehouse, "Trop", rag, 6))).isInstanceOf(SQLException.class);
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT count(*) FROM eam_work_order_materials WHERE work_order_id='" + order.path("id").asString() + "'")).isEqualTo("1");

    JsonNode served = rpc(planner, "issue_unplanned", unplanned(order, warehouse, "Joint abîmé au démontage", joint, 6)).path("order");
    JsonNode material = served.path("materials").get(0);
    assertThat(material.path("planned_quantity").decimalValue()).isEqualByComparingTo("6");
    assertThat(material.path("issued_quantity").decimalValue()).isEqualByComparingTo("6");
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT trim_scale(added_quantity) FROM eam_work_order_materials WHERE work_order_id='"
        + order.path("id").asString() + "'")).isEqualTo("2");
    rpc(planner, "issue_unplanned", unplanned(served, warehouse, "Nettoyage", rag, 2));
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT string_agg(i.code||'='||trim_scale(l.quantity_on_hand),' ' ORDER BY i.code) FROM item_locations l"
        + " JOIN items i ON i.id=l.item_id WHERE l.warehouse_id='" + warehouse + "'")).isEqualTo("CHIFFON=3 JOINT=4");
    assertThat(rpc(planner, "read_pick_orders", scope()).path("orders").size()).isZero();
    assertRefusal("42501", () -> rpc(stranger, "read_issue_stock", JSON.createObjectNode().put("expected_tenant_id", other).put("warehouse_id", warehouse)));
  }

  @Test
  @DisplayName("V500 : semaine des ressources, prévu, terminé, ajouté, non terminé et motif de report")
  void semaine() throws Exception {
    String equipment = equipment(planner, tenant, "Pompe");
    java.time.LocalDate today = java.time.LocalDate.now(), monday = today.with(java.time.DayOfWeek.MONDAY);
    JsonNode created = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Révision")).path("order");
    ObjectNode prepared = versioned(created).put("planned_start", monday.toString());
    var operations = prepared.putArray("operations");
    operations.add(JSON.createObjectNode().put("description", "Vidanger").put("planned_hours", 3));
    operations.add(JSON.createObjectNode().put("description", "Contrôler").put("planned_hours", 2));
    JsonNode saved = rpc(planner, "save_order", prepared).path("order");
    ObjectNode plan = versioned(saved);
    var days = plan.putArray("operations");
    for (JsonNode op : saved.path("operations")) days.add(JSON.createObjectNode().put("id", op.path("id").asString()).put("scheduled_on", monday.toString()));
    JsonNode released = rpc(approver, "release_order", versioned(rpc(planner, "schedule_order", plan).path("order"))).path("order");
    rpc(planner, "confirm", versioned(released).put("operation_id", released.path("operations").get(0).path("id").asString())
        .put("hours", 4).put("final", true).put("work_date", today.toString()));

    JsonNode week = rpc(planner, "read_week_resources", scope().put("week", today.toString()));
    assertThat(week.path("from").asString()).isEqualTo(monday.toString());
    JsonNode first = week.path("days").get(0), worked = week.path("days").get(today.getDayOfWeek().getValue() - 1);
    assertThat(first.path("planned").decimalValue()).isEqualByComparingTo("5");
    assertThat(first.path("done").decimalValue()).isEqualByComparingTo("3");
    assertThat(first.path("operations_done").asInt()).isEqualTo(1);
    assertThat(worked.path("actual").decimalValue()).isEqualByComparingTo("4");
    assertThat(worked.path("extra").decimalValue()).isEqualByComparingTo("0");
    assertThat(week.path("pending").size()).isEqualTo(today.equals(monday) ? 0 : 1);
    assertThat(week.path("people").size()).isEqualTo(1);
    // Une autre semaine : rien de prévu, sans erreur.
    assertThat(rpc(planner, "read_week_resources", scope().put("week", monday.plusWeeks(9).toString())).path("days").size()).isEqualTo(7);
    assertRefusal("42501", () -> rpc(planner, "read_week_resources", scope().put("work_center_id", uuid())));
  }

  private ObjectNode unplanned(JsonNode order, String warehouse, String reason, String item, int quantity) {
    ObjectNode data = versioned(order).put("reason", reason);
    data.putArray("lines").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("quantity", quantity));
    return data;
  }

  private void stock(String item, String warehouse, int quantity) {
    execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,created_by) VALUES ('"
        + tenant + "','" + item + "','" + warehouse + "','adjustment'," + quantity + ",5,CURRENT_DATE-1,'" + planner + "')");
  }

  private static String places(JsonNode line) {
    StringBuilder text = new StringBuilder();
    for (JsonNode bin : line.path("bins"))
      text.append(text.isEmpty() ? "" : " ").append(bin.path("code").asString()).append('=')
          .append(bin.path("quantity").decimalValue().stripTrailingZeros().toPlainString());
    return text.toString();
  }

  private static JsonNode line(JsonNode list, JsonNode order) {
    for (JsonNode l : list.path("lines")) if (l.path("order_id").asString().equals(order.path("id").asString())) return l;
    throw new AssertionError("ligne absente");
  }

  private JsonNode pick(String user, JsonNode... orders) throws Exception {
    ObjectNode data = scope();
    var ids = data.putArray("ids");
    for (JsonNode o : orders) ids.add(o.path("id").asString());
    return rpc(user, "read_pick_list", data);
  }

  private void stock(String item, String warehouse, String bin, int quantity) {
    execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,bin_id,movement_type,quantity,unit_cost,movement_date,created_by) VALUES ('"
        + tenant + "','" + item + "','" + warehouse + "','" + bin + "','adjustment'," + quantity + ",5,CURRENT_DATE-1,'" + planner + "')");
  }

  private JsonNode order(String equipment, String item, String warehouse, int quantity, String start) throws Exception {
    JsonNode created = rpc(planner, "create_direct_order", request().put("equipment_id", equipment).put("title", "Prélever " + start)).path("order");
    ObjectNode prepared = versioned(created).put("planned_start", start);
    prepared.putArray("operations").add(JSON.createObjectNode().put("description", "Remplacer").put("planned_hours", 1));
    prepared.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("planned_quantity", quantity));
    return rpc(approver, "release_order", versioned(rpc(planner, "save_order", prepared).path("order"))).path("order");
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
  private static String uuid() { return UUID.randomUUID().toString(); }
}
