package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

class InventoryEquipmentDatabaseIT {
  private static final String DB = "qerp_it_equipment_db";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), actor = uuid();

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureEmptyContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .target(System.getProperty("qerp.equipment.target", "171")).load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    company(tenant);
    profile(actor, tenant, "Responsable du parc", "inventory_manager");
  }

  @Test
  void administrativeCustodyReplaysOriginalReplyAndDamagedReturnBlocksRedistribution() throws Exception {
    disable("FixedAssets");
    disable("HR");
    JsonNode registered = saveAdmin("Projecteur");
    ObjectNode issue = event(registered).put("holder_kind", "service").put("holder_name", "Formation")
        .put("accessories", "Télécommande").put("due_on", today());
    JsonNode handed = rpc("handover", issue);
    assertThat(handed.path("equipment").path("availability").asString()).isEqualTo("assigned");
    assertThat(handed.path("equipment").path("condition").asString()).isEqualTo("serviceable");
    assertThat(handed.path("event").path("actor_name").asString()).isEqualTo("Responsable du parc");
    assertThat(handed.path("event").path("equipment_snapshot").path("code").asString())
        .isEqualTo(registered.path("code").asString()).isNotBlank();

    ObjectNode second = event(handed.path("equipment")).put("holder_kind", "person").put("holder_name", "Autre personne");
    assertRefusal("55000", () -> rpc("handover", second));

    JsonNode returned = rpc("return", event(handed.path("equipment")).put("condition", "damaged"));
    assertThat(returned.path("equipment").path("current_custody").isNull()).isTrue();
    assertThat(returned.path("equipment").path("availability").asString()).isEqualTo("blocked");
    assertThat(returned.path("event").path("holder").path("name").asString()).isEqualTo("Formation");
    assertThat(rpc("handover", issue)).isEqualTo(handed);
    assertRefusal("22023", () -> rpc("handover", issue.deepCopy().put("holder_name", "Changement")));
    assertRefusal("55000", () -> rpc("handover", event(returned.path("equipment"))
        .put("holder_kind", "person").put("holder_name", "Nouvelle personne")));

    JsonNode changed = rpc("save", update(returned.path("equipment")).put("name", "Nouveau nom")).path("equipment");
    JsonNode detail = rpc("read", scope().put("id", changed.path("id").asString()));
    assertThat(detail.path("events").size()).isEqualTo(4);
    assertThat(detail.path("events").get(2).path("equipment_snapshot").path("name").asString()).isEqualTo("Projecteur");
    assertThat(detail.path("equipment").path("name").asString()).isEqualTo("Nouveau nom");
    assertThat(observe("SELECT count(*) FROM stock_movements WHERE tenant_id='" + tenant + "'")).isEqualTo("0");
  }

  @Test
  void registryEnforcesTenantPermissionModuleAndPrivateJournal() throws Exception {
    JsonNode registered = saveAdmin("Équipement de la société");
    String id = registered.path("id").asString(), reader = uuid(), otherTenant = uuid(), outsider = uuid();
    profile(reader, tenant, "Lecteur des stocks", "inventory_clerk");
    company(otherTenant);
    profile(outsider, otherTenant, "Autre société", "admin");
    assertThat(rpc(reader, "read", scope().put("id", id)).path("equipment").path("id").asString()).isEqualTo(id);
    assertRefusal("42501", () -> rpc(reader, "save", update(registered).put("name", "Interdit")));
    assertRefusal("42501", () -> rpc(outsider, "read", scope().put("id", id)));
    assertRefusal("42501", () -> rpc(outsider, "read", JSON.createObjectNode().put("expected_tenant_id", otherTenant).put("id", id)));
    assertRefusal("42501", () -> asUser(actor, "DELETE FROM public.inventory_equipment_events"));
    assertRefusal("42501", () -> asUser(actor, "SELECT * FROM public.inventory_equipment_events"));

    disable("Inventory");
    assertRefusal("42501", () -> rpc("read", scope()));
    assertRefusal("42501", () -> rpc("inspect", event(registered).put("condition", "serviceable")));
  }

  @Test
  void heldStockConservesCmpFifoAndProtectsDamageUntilAnInspectionReleasesIt() throws Exception {
    PostgresFixture.applySyscohada(DB, tenant);
    String source = warehouse("MAG", "stock"), park = warehouse("PARC", "equipment_custody"), item = item();
    receipt(item, source, "0.75", "4", 2);
    receipt(item, source, "1.50", "8", 1);
    String before = observe("SELECT quantity_on_hand||'/'||average_cost FROM items WHERE id='" + item + "'");
    JsonNode registered = stock(item, source, park, "1.25");
    assertThat(registered.path("base_quantity").asString()).isEqualTo("1.25");
    assertThat(registered.path("base_unit").asString()).isNotBlank();
    assertRefusal("22023", () -> stock(item, source, park, "1.001"));

    JsonNode handover = rpc("handover", event(registered).put("holder_kind", "person").put("holder_name", "Aïcha"));
    assertThat(handover.path("event").path("transfer_id").asString()).isNotBlank();
    assertThat(balance(item, source)).isEqualTo("1");
    assertThat(balance(item, park)).isEqualTo("1.25");
    assertThat(observe("SELECT quantity_on_hand||'/'||average_cost FROM items WHERE id='" + item + "'")).isEqualTo(before);
    assertThat(observe("SELECT string_agg(trim_scale(l.qty_remaining)||'/'||trim_scale(l.cost_in),',' ORDER BY l.layer_date)"
        + " FROM stock_valuation_layers l WHERE l.warehouse_id='" + park + "' AND l.qty_remaining>0")).isEqualTo("0.75/4,0.5/8");
    assertThat(observe("SELECT string_agg(movement_type||':'||trim_scale(quantity),',' ORDER BY movement_type) FROM stock_movements"
        + " WHERE reference_id='" + handover.path("event").path("transfer_id").asString() + "'"))
        .isEqualTo("transfer_in:1.25,transfer_out:-1.25");
    assertRefusal("55000", () -> stock(item, park, park, "0.01"));
    assertRefusal("55000", () -> asUser(actor, "SELECT transfer_stock('" + item + "','" + park + "','" + source + "',0.01,'Ordinaire')"));
    assertRefusal("55000", () -> asUser(actor, "SELECT create_stock_adjustment('" + item + "','" + park
        + "',-0.01,0,CURRENT_DATE,'Ordinaire')"));
    assertRefusal("55000", () -> asUser(actor, "UPDATE warehouses SET purpose='stock' WHERE id='" + park + "'"));

    execute("UPDATE items SET name='Catalogue modifié' WHERE id='" + item + "'");
    JsonNode reassigned = rpc("reassign", event(handover.path("equipment")).put("holder_kind", "service").put("holder_name", "Terrain"));
    assertThat(reassigned.path("event").path("previous_holder").path("name").asString()).isEqualTo("Aïcha");
    assertThat(reassigned.path("event").path("transfer_id").isNull()).isTrue();
    assertThat(reassigned.path("event").path("equipment_snapshot").path("item_name").asString()).isEqualTo("Outil");
    assertThat(balance(item, park)).isEqualTo("1.25");
    assertRefusal("22023", () -> rpc("return", event(reassigned.path("equipment")).put("condition", "damaged").put("warehouse_id", source)));
    JsonNode returned = rpc("return", event(reassigned.path("equipment")).put("condition", "damaged"));
    assertThat(returned.path("equipment").path("availability").asString()).isEqualTo("blocked");
    assertThat(balance(item, park)).isEqualTo("1.25");
    JsonNode cleared = rpc("inspect", event(returned.path("equipment")).put("condition", "serviceable").put("warehouse_id", source));
    assertThat(cleared.path("equipment").path("availability").asString()).isEqualTo("available");
    assertThat(balance(item, park)).isEqualTo("0");
    assertThat(balance(item, source)).isEqualTo("2.25");
    assertThat(observe("SELECT quantity_on_hand||'/'||average_cost FROM items WHERE id='" + item + "'")).isEqualTo(before);
  }

  @Test
  void concurrentHandoversCannotShareAnEquipmentOrOverdrawAStockSource() throws Exception {
    PostgresFixture.applySyscohada(DB, tenant);
    String source = warehouse("SOURCE", "stock"), park = warehouse("GARDE", "equipment_custody"), item = item();
    receipt(item, source, "1", "12", 1);
    JsonNode one = stock(item, source, park, "1"), two = stock(item, source, park, "1");
    ObjectNode first = event(one).put("holder_kind", "person").put("holder_name", "Ana");
    ObjectNode other = event(two).put("holder_kind", "person").put("holder_name", "Pat");
    assertThat(race(() -> rpc("handover", first), () -> rpc("handover", other))).containsExactlyInAnyOrder("ok", "QG015");
    assertThat(balance(item, park)).isEqualTo("1");

    JsonNode tablet = saveAdmin("Tablette");
    assertThat(race(() -> rpc("handover", event(tablet).put("holder_kind", "person").put("holder_name", "A")),
        () -> rpc("handover", event(tablet).put("holder_kind", "person").put("holder_name", "B"))))
        .containsExactlyInAnyOrder("ok", "55000");
    assertThat(rpc("read", scope().put("id", tablet.path("id").asString())).path("events").size()).isEqualTo(2);
  }

  @Test
  void concurrentRegistrationsInAnExistingParkClaimTheBalanceOnceAndReplayedHandoverPostsNoMove() throws Exception {
    PostgresFixture.applySyscohada(DB, tenant);
    String park = warehouse("PARC", "equipment_custody"), item = item();
    receipt(item, park, "1", "12", 1);
    assertThat(race(() -> stock(item, park, park, "1"), () -> stock(item, park, park, "1")))
        .containsExactlyInAnyOrder("ok", "55000");
    JsonNode registered = rpc("read", scope()).path("equipment").get(0);
    ObjectNode issue = event(registered).put("holder_kind", "person").put("holder_name", "Kadi");
    assertThat(race(() -> rpc("handover", issue), () -> rpc("handover", issue))).containsExactly("ok", "ok");
    JsonNode detail = rpc("read", scope().put("id", registered.path("id").asString()));
    assertThat(detail.path("events").size()).isEqualTo(2);
    assertThat(detail.path("events").get(0).path("transfer_id").isNull()).isTrue();
    assertThat(balance(item, park)).isEqualTo("1");
    assertThat(observe("SELECT count(*) FROM stock_movements WHERE tenant_id='" + tenant
        + "' AND reference_type='stock_transfer'")).isEqualTo("0");
  }

  @Test
  void assignmentPermissionAloneCannotMovePhysicalStock() throws Exception {
    String operator = uuid(), role = uuid();
    profile(operator, tenant, "Gestionnaire de garde", "viewer");
    execute("INSERT INTO erp_roles(id,tenant_id,name) VALUES ('" + role + "','" + tenant + "','Garde sans transfert');"
        + "INSERT INTO erp_role_permissions(role_id,permission_code) VALUES ('" + role + "','inventory.assign_equipment');"
        + "INSERT INTO user_role_assignments(user_id,role_id,tenant_id) VALUES ('" + operator + "','" + role + "','" + tenant + "')");
    String source = warehouse("MAG", "stock"), park = warehouse("PARC", "equipment_custody"), item = item();
    String baseUnit = observe("SELECT unit FROM items WHERE id='" + item + "'");
    ObjectNode registration = request().put("name", "Outil").put("origin", "stock").put("item_id", item)
        .put("warehouse_id", source).put("park_id", park).put("base_quantity", "1").put("base_unit", baseUnit);
    assertRefusal("42501", () -> rpc(operator, "save", registration));
    JsonNode stocked = rpc("save", registration).path("equipment");
    ObjectNode issue = event(stocked).put("holder_kind", "service").put("holder_name", "Atelier");
    assertRefusal("42501", () -> rpc(operator, "handover", issue));
    JsonNode administrative = saveAdmin("Étui");
    assertThat(rpc(operator, "handover", event(administrative).put("holder_kind", "person").put("holder_name", "Sana"))
        .path("equipment").path("availability").asString()).isEqualTo("assigned");
  }

  @Test
  void handoverAndDamageInspectionRollBackWhenANegativeParkCannotBackTheirClaim() throws Exception {
    PostgresFixture.applySyscohada(DB, tenant);
    String source = warehouse("MAG", "stock"), park = warehouse("PARC", "equipment_custody"), item = item();
    execute("UPDATE inventory_settings SET negative_stock_allowed=true WHERE tenant_id='" + tenant + "'");
    receipt(item, source, "2", "12", 1);
    asUser(actor, "SELECT create_stock_adjustment('" + item + "','" + park + "',-1,0,CURRENT_DATE,'Écart de stock')");
    assertThat(balance(item, park)).isEqualTo("-1");
    JsonNode registered = stock(item, source, park, "1");
    String id = registered.path("id").asString();
    String stockPosition = observe("SELECT quantity_on_hand||'/'||average_cost FROM items WHERE id='" + item + "'");
    ObjectNode handover = event(registered).put("holder_kind", "person").put("holder_name", "Kadi");
    ObjectNode inspection = event(registered).put("condition", "damaged");
    String reader = uuid();
    profile(reader, tenant, "Lecteur", "inventory_clerk");
    assertRefusal("42501", () -> rpc(reader, "handover", handover));
    for (String action : List.of("handover", "inspect")) {
      assertRefusal("55000", () -> rpc(action, action.equals("handover") ? handover : inspection));
      assertThat(balance(item, source)).isEqualTo("2");
      assertThat(balance(item, park)).isEqualTo("-1");
      assertThat(observe("SELECT quantity_on_hand||'/'||average_cost FROM items WHERE id='" + item + "'")).isEqualTo(stockPosition);
      assertThat(observe("SELECT count(*) FROM stock_movements WHERE tenant_id='" + tenant
          + "' AND reference_type='stock_transfer'")).isEqualTo("0");
      assertThat(observe("SELECT string_agg(l.warehouse_id||':'||trim_scale(l.qty_remaining),',' ORDER BY l.warehouse_id)"
          + " FROM stock_valuation_layers l WHERE l.item_id='" + item + "' AND l.qty_remaining>0")).isEqualTo(source + ":2");
      JsonNode detail = rpc("read", scope().put("id", id));
      assertThat(detail.path("events").size()).isEqualTo(1);
      assertThat(detail.path("equipment")).isEqualTo(registered);
    }

    asUser(actor, "SELECT create_stock_adjustment('" + item + "','" + park + "',1,0,CURRENT_DATE,'Rapprochement du parc')");
    JsonNode completed = rpc("handover", handover);
    assertThat(completed.path("equipment").path("warehouse_id").asString()).isEqualTo(park);
    assertThat(completed.path("equipment").path("availability").asString()).isEqualTo("assigned");
    assertThat(balance(item, park)).isEqualTo("1");
  }

  @Test
  void existingAssetLinkAndTenantLocalHolderPreserveEvidenceWithoutAnAccountingEvent() throws Exception {
    String asset = uuid(), other = uuid(), stranger = uuid(), holder = uuid();
    profile(holder, tenant, "Détenteur local", "viewer");
    company(other);
    profile(stranger, other, "Détenteur externe", "viewer");
    PostgresFixture.grantRoles(DB, actor, "asset_clerk", tenant);
    execute("INSERT INTO assets(id,tenant_id,asset_code,name,acquisition_date,created_by) VALUES ('" + asset + "','" + tenant
        + "','IMM-21','Ordinateur',CURRENT_DATE,'" + actor + "')");
    JsonNode registered = rpc("save", request().put("name", "Ordinateur").put("origin", "capitalized").put("asset_id", asset)).path("equipment");
    assertThat(registered.path("asset_code").asString()).isEqualTo("IMM-21");
    assertRefusal("23505", () -> rpc("save", request().put("name", "Doublon").put("origin", "capitalized").put("asset_id", asset)));
    assertRefusal("22023", () -> rpc("save", request().put("name", "Contradictoire").put("origin", "stock").put("asset_id", asset)));
    assertRefusal("42501", () -> rpc("handover", event(registered).put("holder_kind", "person").put("holder_name", "Externe")
        .put("holder_profile_id", stranger)));
    ObjectNode linkedRequest = event(registered).put("holder_kind", "person").put("holder_name", "Nom différent")
        .put("holder_profile_id", holder);
    JsonNode issue = rpc("handover", linkedRequest);
    assertThat(issue.path("event").path("holder").path("profile_id").asString()).isEqualTo(holder);
    assertThat(issue.path("event").path("holder").path("name").asString()).isEqualTo("Détenteur local");
    execute("UPDATE profiles SET full_name='Compte renommé' WHERE id='" + holder + "'");
    assertThat(rpc("handover", linkedRequest)).isEqualTo(issue);
    JsonNode detail = rpc("read", scope().put("id", registered.path("id").asString()));
    assertThat(detail.path("events").get(0).path("holder")).isEqualTo(issue.path("event").path("holder"));
    JsonNode manual = rpc("reassign", event(issue.path("equipment")).put("holder_kind", "person").put("holder_name", "Invité sans compte"));
    assertThat(manual.path("event").path("holder").path("name").asString()).isEqualTo("Invité sans compte");
    assertThat(manual.path("event").path("holder").path("profile_id").isNull()).isTrue();
    execute("UPDATE assets SET asset_code='IMM-22' WHERE id='" + asset + "'");
    assertThat(rpc("read", scope().put("id", registered.path("id").asString())).path("events").get(0)
        .path("equipment_snapshot").path("asset_code").asString()).isEqualTo("IMM-21");
    assertThat(observe("SELECT count(*) FROM assets WHERE tenant_id='" + tenant + "'")).isEqualTo("1");
    assertThat(observe("SELECT count(*) FROM stock_movements WHERE tenant_id='" + tenant + "'")).isEqualTo("0");
    assertThat(observe("SELECT count(*) FROM journal_entries WHERE tenant_id='" + tenant + "'")).isEqualTo("0");
  }

  private JsonNode saveAdmin(String name) throws Exception {
    return rpc("save", request().put("name", name).put("origin", "administrative")).path("equipment");
  }

  private JsonNode stock(String item, String source, String park, String quantity) throws Exception {
    return rpc("save", request().put("name", "Équipement physique").put("origin", "stock")
        .put("item_id", item).put("warehouse_id", source).put("park_id", park).put("base_quantity", quantity)
        .put("base_unit", observe("SELECT unit FROM items WHERE id='" + item + "'"))).path("equipment");
  }

  private ObjectNode scope() { return JSON.createObjectNode().put("expected_tenant_id", tenant); }
  private ObjectNode request() { return scope().put("request_id", uuid()); }
  private ObjectNode update(JsonNode unit) {
    return request().put("id", unit.path("id").asString()).put("expected_version", unit.path("version").asInt());
  }
  private ObjectNode event(JsonNode unit) {
    return update(unit).put("occurred_on", today()).put("condition", "serviceable").put("location", "Site A").put("reason", "Contrôle");
  }
  private static String today() { return observe("SELECT CURRENT_DATE::text"); }

  private JsonNode rpc(String action, ObjectNode data) throws Exception { return rpc(actor, action, data); }
  private JsonNode rpc(String uid, String action, ObjectNode data) throws Exception {
    try (var c = connection(uid);
        var statement = c.prepareStatement("SELECT public.inventory_equipment(?,?::jsonb)::text")) {
      statement.setString(1, action);
      statement.setString(2, data.toString());
      try (var result = statement.executeQuery()) {
        assertThat(result.next()).isTrue();
        JsonNode response = JSON.readTree(result.getString(1));
        c.commit();
        return response;
      }
    }
  }
  private static void asUser(String user, String sql) throws SQLException {
    try (var c = connection(user); var s = c.createStatement()) { s.execute(sql); c.commit(); }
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
  private static List<String> race(Callable<JsonNode> first, Callable<JsonNode> second) throws Exception {
    CyclicBarrier start = new CyclicBarrier(2);
    try (var pool = Executors.newFixedThreadPool(2)) {
      var a = pool.submit(() -> runTogether(start, first));
      var b = pool.submit(() -> runTogether(start, second));
      return List.of(a.get(20, TimeUnit.SECONDS), b.get(20, TimeUnit.SECONDS));
    }
  }
  private static String runTogether(CyclicBarrier start, Callable<JsonNode> mutation) throws Exception {
    start.await(10, TimeUnit.SECONDS);
    try {
      mutation.call();
      return "ok";
    } catch (SQLException refused) {
      return refused.getSQLState();
    }
  }

  private String item() {
    String id = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name) VALUES ('" + id + "','" + tenant + "','OUTIL','Outil')");
    return id;
  }
  private String warehouse(String code, String purpose) {
    String id = uuid();
    execute("INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + id + "','" + tenant
        + "','" + code + "','" + code + "','" + purpose + "')");
    return id;
  }
  private void receipt(String item, String warehouse, String qty, String cost, int daysAgo) {
    execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,created_by)"
        + " VALUES ('" + tenant + "','" + item + "','" + warehouse + "','adjustment'," + qty + "," + cost
        + ",CURRENT_DATE-" + daysAgo + ",'" + actor + "')");
  }
  private static String balance(String item, String warehouse) {
    return observe("SELECT trim_scale(l.quantity_on_hand) FROM item_locations l WHERE l.item_id='" + item
        + "' AND l.warehouse_id='" + warehouse + "'");
  }
  private void disable(String module) {
    execute("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + tenant + "' AND module_name='" + module + "'");
  }
  private static void profile(String actor, String tenant, String name, String role) {
    execute("INSERT INTO auth.users(id) VALUES ('" + actor + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + actor + "','" + tenant + "','" + name + "')");
    PostgresFixture.grantRoles(DB, actor, role, tenant);
  }
  private static void company(String tenant) {
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Vérification équipement')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
  }
  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
