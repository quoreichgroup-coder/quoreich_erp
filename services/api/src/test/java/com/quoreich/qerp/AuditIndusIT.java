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
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * V815 : corrections de l'audit Production et Maintenance. Une seule quantité et une seule valeur entre l'ordre de
 * fabrication et le stock, en-cours négatif signalé, avoir fournisseur déduit du coût d'un ordre de maintenance,
 * étape Maintenance de la clôture du mois.
 */
class AuditIndusIT {
  private static final String DB = "qerp_it_audit_indus";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid(), reviewer = uuid();
  private final String site = uuid(), center = uuid(), warehouse = uuid(), product = uuid(), first = uuid(), second = uuid(), bom = uuid();
  private String version;

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  /** Nomenclature de base 3 : 7 du premier composant (à 50) et 2 du second (à 33,33). Poste à 6 000 de l'heure. */
  @BeforeEach
  void setup() throws Exception {
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Audit indus " + tenant.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
    PostgresFixture.applySyscohada(DB, tenant);
    profile(admin, "Chef d'atelier", "admin");
    profile(reviewer, "Approbateur", "admin");
    // L'approbation des données de production n'est donnée par aucun rôle système.
    String approval = uuid();
    execute("INSERT INTO erp_roles(id,tenant_id,name) VALUES ('" + approval + "','" + tenant + "','Approbateur production');"
        + "INSERT INTO erp_role_permissions(role_id,permission_code) VALUES ('" + approval + "','production.read'),('" + approval + "','production.approve');"
        + "INSERT INTO user_role_assignments(user_id,role_id,tenant_id) VALUES ('" + reviewer + "','" + approval + "','" + tenant + "')");
    execute("INSERT INTO core_sites(id,tenant_id,code,name,timezone,created_by) VALUES ('" + site + "','" + tenant + "','ATL','Atelier','UTC','" + admin + "');"
        + "INSERT INTO eam_work_centers(id,tenant_id,code,name,hourly_rate) VALUES ('" + center + "','" + tenant + "','LIGNE','Ligne 1',6000);"
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + warehouse + "','" + tenant + "','MAG','Magasin');"
        + "INSERT INTO items(id,tenant_id,code,name,unit_id,procurement_mode)"
        + " SELECT v.id::uuid,'" + tenant + "',v.code,v.name,(SELECT u.id FROM inventory_units u WHERE u.tenant_id='" + tenant + "' ORDER BY u.code LIMIT 1),v.mode"
        + " FROM (VALUES ('" + product + "','SAVON','Savon','manufactured'),('" + first + "','HUILE','Huile','purchased'),('" + second
        + "','SOUDE','Soude','purchased')) v(id,code,name,mode);"
        + "INSERT INTO production_boms(id,tenant_id,code,site_id,item_id,unit_id,base_quantity,created_by,updated_by,state,valid_from,valid_until)"
        + " SELECT '" + bom + "','" + tenant + "','N-SAVON','" + site + "',i.id,i.unit_id,3,'" + admin + "','" + admin
        + "','approved','2026-01-01','2030-01-01' FROM items i WHERE i.id='" + product + "';"
        + "INSERT INTO production_bom_lines(tenant_id,bom_id,position,item_id,unit_id,quantity)"
        + " SELECT '" + tenant + "','" + bom + "',CASE i.code WHEN 'HUILE' THEN 10 ELSE 20 END,i.id,i.unit_id,CASE i.code WHEN 'HUILE' THEN 7 ELSE 2 END"
        + " FROM items i WHERE i.id IN ('" + first + "','" + second + "');"
        + "INSERT INTO stock_movements(tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,created_by,status,reason)"
        + " VALUES ('" + tenant + "','" + first + "','adjustment',100,50,'" + warehouse + "','2026-02-25','" + admin + "','posted','Stock initial'),"
        + "('" + tenant + "','" + second + "','adjustment',100,33.33,'" + warehouse + "','2026-02-25','" + admin + "','posted','Stock initial')");

    String binding = call(admin, "production_resources", "bind", command().put("site_id", site).put("work_center_id", center).put("source_version", 1))
        .path("id").asString();
    ObjectNode draft = command().put("source_bom_id", bom).put("source_bom_version", 1).put("name", "Cuisson");
    draft.putArray("operations").add(JSON.createObjectNode().put("name", "Cuire").put("binding_id", binding).put("binding_version", 1)
        .put("setup_minutes", "10").put("run_minutes", "2"));
    String routing = call(admin, "production_routing", "create", draft).path("id").asString();
    call(admin, "production_routing", "submit", command().put("id", routing).put("row_version", 1)
        .put("valid_from", "2026-02-01").put("valid_until", "2029-01-01"));
    call(reviewer, "production_routing", "approve", command().put("id", routing).put("row_version", 2));
    version = call(admin, "production_version", "create", command().put("bom_id", bom).put("bom_version", 1)
        .put("routing_id", routing).put("routing_version", 3)).path("id").asString();
    call(admin, "production_version", "submit", command().put("id", version).put("row_version", 1));
    call(reviewer, "production_version", "approve", command().put("id", version).put("row_version", 2));
  }

  @Test
  @DisplayName("besoin au tiers : l'ordre et le stock portent la même quantité et la même valeur, sortie comme retour")
  void uneSeuleQuantiteUneSeuleValeur() throws Exception {
    JsonNode order = released("1");
    String id = order.path("id").asString();
    assertThat(component(id, 10, "planned_quantity")).isEqualTo("2.33");
    assertThat(component(id, 20, "planned_quantity")).isEqualTo("0.67");

    order = order("issue", command().put("id", id).put("date", "2026-03-02").put("all", true));
    assertThat(component(id, 10, "issued_quantity")).isEqualTo("2.33");
    assertThat(component(id, 20, "issued_value")).isEqualTo("22.33"); // 0,67 × 33,33 = 22,3311
    assertSameAsStock(id, 2);
    assertRefusal("22023", () -> order("issue", command().put("id", id).put("date", "2026-03-02").put("all", true)));

    // Plus fin que le stock : refusé, sans effet.
    assertRefusal("22023", () -> order("issue", lines(id, "2026-03-02", component(id, 10, "id"), "0.014")));
    assertRefusal("22023", () -> order("issue", lines(id, "2026-03-02", component(id, 10, "id"), "0.004")));
    assertRefusal("22023", () -> released("1.333"));
    assertSameAsStock(id, 2);

    // Retour en deux fois : la valeur sortie revient en entier.
    order("return", lines(id, "2026-03-03", component(id, 20, "id"), "0.2"));
    order("return", lines(id, "2026-03-03", component(id, 20, "id"), "0.47"));
    order("return", lines(id, "2026-03-03", component(id, 10, "id"), "2.33"));
    assertThat(observe("SELECT trim_scale(issued_value-returned_value)::text FROM production_orders WHERE id='" + id + "'")).isEqualTo("0");
    assertSameAsStock(id, 5);
    assertThat(observe("SELECT trim_scale(quantity_on_hand)::text FROM items WHERE id='" + second + "'")).isEqualTo("100");
  }

  @Test
  @DisplayName("consommation automatique pièce par pièce : la somme des sorties fait exactement le besoin de l'ordre")
  void consommationAutomatiqueCumulee() throws Exception {
    JsonNode order = released("3");
    String id = order.path("id").asString(), operation = order.path("operations").get(0).path("id").asString();
    execute("UPDATE production_order_components SET backflush=true WHERE order_id='" + id + "'");
    for (int i = 0; i < 3; i++) {
      order("confirm", command().put("id", id).put("operation_id", operation).put("date", "2026-03-02").put("yield_quantity", "1").put("minutes", "4"));
    }
    assertThat(component(id, 10, "issued_quantity")).isEqualTo("7");
    assertThat(component(id, 20, "issued_quantity")).isEqualTo("2");
    assertSameAsStock(id, 6);
    assertThat(observe("SELECT trim_scale(quantity_on_hand)::text FROM items WHERE id='" + first + "'")).isEqualTo("93");
  }

  @Test
  @DisplayName("produit entré avant ses coûts : l'en-cours négatif est signalé, sans bloquer ni entrer dans le total")
  void enCoursNegatifSignale() throws Exception {
    JsonNode order = released("3");
    String id = order.path("id").asString(), number = order.path("number").asString();
    order("receive", command().put("id", id).put("date", "2026-03-02").put("quantity", "3"));

    JsonNode preview = call(admin, "production_order", "wip_preview", JSON.createObjectNode().put("expected_tenant", tenant).put("date", "2026-03-31"));
    assertThat(preview.path("rows").size()).isZero();
    assertThat(preview.path("total").decimalValue()).isEqualByComparingTo("0");
    assertThat(preview.path("anomalies").size()).isEqualTo(1);
    assertThat(preview.path("anomalies").get(0).path("number").asString()).isEqualTo(number);
    assertThat(preview.path("anomalies").get(0).path("value").decimalValue()).isNegative();

    String issue = "SELECT control||'|'||issues||'|'||(label LIKE '%" + number + "%') FROM production_close_issues('2026-03') WHERE kind='WIP_NEGATIVE'";
    assertThat(readAs(admin, issue)).isEqualTo("warning|1|true");
    execute("INSERT INTO production_settings(tenant_id,close_control) VALUES ('" + tenant + "','block')"
        + " ON CONFLICT (tenant_id) DO UPDATE SET close_control='block'");
    assertThat(readAs(admin, issue)).as("jamais bloquant").isEqualTo("warning|1|true");

    // Les composants sortis et le temps saisi couvrent l'entrée : plus rien à signaler.
    order("issue", command().put("id", id).put("date", "2026-03-03").put("all", true));
    order("confirm", command().put("id", id).put("operation_id", order.path("operations").get(0).path("id").asString())
        .put("date", "2026-03-03").put("yield_quantity", "3").put("minutes", "12"));
    assertThat(readAs(admin, "SELECT count(*)::text FROM production_close_issues('2026-03') WHERE kind='WIP_NEGATIVE'")).isEqualTo("0");
  }

  @Test
  @DisplayName("avoir fournisseur : le coût de la prestation baisse, à la date de l'avoir, tant que l'ordre n'est pas clôturé financièrement")
  void avoirFournisseurDeduit() throws Exception {
    JsonNode order = maintenanceOrder();
    String id = order.path("id").asString(), service = uuid(), pr = uuid(), rl = uuid(), po = uuid(), pl = uuid(), invoice = uuid();
    LocalDate today = LocalDate.now();
    execute("SET session_replication_role = replica;"
        + "INSERT INTO eam_work_order_services(id,tenant_id,work_order_id,description,quantity,estimated_unit_cost) VALUES ('" + service + "','" + tenant + "','" + id + "','Rebobinage',1,60000);"
        + "INSERT INTO purchase_requisitions(id,tenant_id,pr_number,requested_by) VALUES ('" + pr + "','" + tenant + "','DA-I1','" + admin + "');"
        + "INSERT INTO requisition_lines(id,requisition_id,description,quantity) VALUES ('" + rl + "','" + pr + "','Rebobinage',1);"
        + "INSERT INTO eam_order_requisitions(tenant_id,work_order_id,service_id,requisition_id,requisition_line_id,quantity) VALUES ('" + tenant + "','" + id + "','" + service + "','" + pr + "','" + rl + "',1);"
        + "INSERT INTO purchase_orders(id,tenant_id,po_number,supplier_id,status,supply_type,created_by) VALUES ('" + po + "','" + tenant + "','BC-I1','" + uuid() + "','received','local','" + admin + "');"
        + "INSERT INTO po_lines(id,po_id,description,quantity,unit_cost,requisition_line_id) VALUES ('" + pl + "','" + po + "','Rebobinage',1,60000,'" + rl + "');"
        + "INSERT INTO ap_invoices(id,tenant_id,invoice_number,supplier_id,due_date,created_by,due_date_manual,approval_status,invoice_date,subtotal) VALUES ('" + invoice + "','" + tenant + "','FF-I1','" + uuid() + "',CURRENT_DATE,'" + admin + "',false,'approved',CURRENT_DATE-40,100000);"
        + "INSERT INTO ap_invoice_lines(tenant_id,invoice_id,line_no,description,quantity,unit_price,po_line_id,net_amount) VALUES ('" + tenant + "','" + invoice + "',1,'Rebobinage',1,60000,'" + pl + "',60000),"
        + "('" + tenant + "','" + invoice + "',2,'Autre travail',1,40000,NULL,40000);"
        + "SET session_replication_role = origin");
    assertThat(services(id)).isEqualTo("60000");

    // Avoir de 50 000 sur la facture de 100 000 : la ligne de 60 000 en porte 30 000.
    credit(invoice, "AVF-I1", today, 50000, false);
    assertThat(services(id)).isEqualTo("30000");
    assertThat(dated(today.minusDays(45), today.minusDays(30))).isEqualTo("60000");
    assertThat(dated(today.minusDays(1), today)).isEqualTo("-30000");

    // Avoir d'un retour de marchandise d'une autre commande : sans effet sur la prestation.
    credit(invoice, "AVF-I2", today, 10000, true);
    assertThat(services(id)).isEqualTo("30000");

    order = maintenance(admin, "confirm", versioned(fresh(id)).put("hours", 1).put("final", true)).path("order");
    order = maintenance(admin, "close_technical", versioned(order).put("closing_notes", "Fait").put("equipment_condition", "serviceable")).path("order");
    maintenance(admin, "financial_close", versioned(order));
    credit(invoice, "AVF-I3", today, 20000, false);
    assertThat(observe("SELECT trim_scale((financial_costs->'actual'->>'services')::numeric)::text FROM eam_work_orders WHERE id='" + id + "'")).isEqualTo("30000");
    assertThat(dated(today.minusDays(1), today)).as("le coût daté reste celui du coût figé").isEqualTo("-30000");
  }

  @Test
  @DisplayName("clôture du mois : étape Maintenance en avertissement, absente sans le module ou sans accès à la Maintenance")
  void etapeMaintenanceDeLaCloture() throws Exception {
    String period = LocalDate.now().toString().substring(0, 7);
    String step = "SELECT coalesce((SELECT status||'|'||blocking||'|'||issues FROM gl_close_checklist('" + period + "') WHERE code='MAINTENANCE'),'absente')";
    assertThat(readAs(admin, step)).isEqualTo("pass|false|0");

    JsonNode order = maintenanceOrder();
    maintenance(admin, "confirm", versioned(order).put("hours", 2).put("work_date", LocalDate.now().toString()));
    assertThat(readAs(admin, step)).as("main-d'œuvre non comptabilisée par réglage").isEqualTo("pass|false|0");

    String labour = uuid(), absorption = uuid();
    execute("INSERT INTO gl_accounts(id,tenant_id,code,name,account_type) VALUES ('" + labour + "','" + tenant + "','6242','Main-d''œuvre de maintenance','expense'),('"
        + absorption + "','" + tenant + "','7812','Transfert de charges de maintenance','revenue')");
    JsonNode settings = maintenance(admin, "read_setup", JSON.createObjectNode().put("expected_tenant_id", tenant)).path("settings");
    maintenance(admin, "save_settings", request().put("post_labour_cost", true).put("labour_expense_account_id", labour)
        .put("labour_absorption_account_id", absorption).put("expected_version", settings.path("version").asInt()));
    assertThat(readAs(admin, step)).isEqualTo("warning|false|1");

    String accountant = uuid();
    profile(accountant, "Comptable", "accountant");
    assertThat(readAs(accountant, step)).isEqualTo("absente");
    execute("UPDATE tenant_modules SET status='inactive' WHERE tenant_id='" + tenant + "' AND module_name='Maintenance'");
    assertThat(readAs(admin, step)).isEqualTo("absente");
  }

  // ---------- Production ----------
  private ObjectNode command() { return JSON.createObjectNode().put("expected_tenant", tenant).put("request_id", uuid()); }

  private JsonNode order(String action, ObjectNode data) throws Exception { return call(admin, "production_order", action, data); }

  private JsonNode released(String quantity) throws Exception {
    JsonNode order = order("create", command().put("version_id", version).put("quantity", quantity).put("start_date", "2026-03-01")
        .put("issue_warehouse_id", warehouse).put("receipt_warehouse_id", warehouse));
    return order("release", command().put("id", order.path("id").asString()).put("row_version", order.path("row_version").asInt()));
  }

  private ObjectNode lines(String id, String date, String component, String quantity) {
    ObjectNode data = command().put("id", id).put("date", date);
    ArrayNode lines = data.putArray("lines");
    lines.add(JSON.createObjectNode().put("component_id", component).put("quantity", quantity));
    return data;
  }

  private static String component(String order, int position, String column) {
    String value = column.equals("id") ? "id::text" : "trim_scale(" + column + ")::text";
    return observe("SELECT " + value + " FROM production_order_components WHERE order_id='" + order + "' AND position=" + position);
  }

  /** Chaque mouvement de l'ordre a la quantité et la valeur de son mouvement de stock. */
  private static void assertSameAsStock(String order, int movements) {
    assertThat(observe("SELECT count(*)||'|'||count(*) FILTER (WHERE abs(m.quantity)=p.quantity AND m.total_value=p.value)"
        + " FROM production_order_movements p LEFT JOIN stock_movements m ON m.id=p.stock_movement_id WHERE p.order_id='" + order + "'"))
        .isEqualTo(movements + "|" + movements);
  }

  // ---------- Maintenance ----------
  private ObjectNode request() { return JSON.createObjectNode().put("expected_tenant_id", tenant).put("request_id", uuid()); }

  private ObjectNode versioned(JsonNode row) {
    return request().put("id", row.path("id").asString()).put("expected_version", row.path("version").asInt());
  }

  private JsonNode maintenance(String uid, String action, ObjectNode data) throws Exception { return call(uid, "maintenance", action, data); }

  private static JsonNode fresh(String id) {
    return JSON.readTree(observe("SELECT jsonb_build_object('id',id,'version',version)::text FROM eam_work_orders WHERE id='" + id + "'"));
  }

  private JsonNode maintenanceOrder() throws Exception {
    String equipment = call(admin, "inventory_equipment", "save", request().put("name", "Pompe").put("origin", "administrative"))
        .path("equipment").path("id").asString();
    JsonNode order = maintenance(admin, "create_direct_order", request().put("equipment_id", equipment).put("title", "Fuite")
        .put("planned_start", LocalDate.now().toString())).path("order");
    ObjectNode prep = versioned(order);
    prep.putArray("operations").add(JSON.createObjectNode().put("description", "Intervenir").put("planned_hours", 1).put("work_center_id", center));
    order = maintenance(admin, "save_order", prep).path("order");
    return maintenance(reviewer, "release_order", versioned(order)).path("order");
  }

  private void credit(String invoice, String number, LocalDate date, int amount, boolean goodsReturn) {
    execute("SET session_replication_role = replica;"
        + "INSERT INTO ap_credit_notes(tenant_id,credit_note_number,invoice_id,supplier_id,credit_date,reason,subtotal,tax_amount,total,created_by,supplier_return_id)"
        + " SELECT tenant_id,'" + number + "',id,supplier_id,'" + date + "','Essai'," + amount + ",0," + amount + ",'" + admin + "',"
        + (goodsReturn ? "gen_random_uuid()" : "NULL") + " FROM ap_invoices WHERE id='" + invoice + "';"
        + "SET session_replication_role = origin");
  }

  private String services(String order) {
    return observe("SELECT trim_scale((qerp_module_internal.eam_order_costs('" + tenant + "','" + order + "')->'actual'->>'services')::numeric)::text");
  }

  private String dated(LocalDate from, LocalDate to) {
    return observe("SELECT trim_scale(coalesce(sum(services),0))::text FROM qerp_module_internal.eam_dated_costs('" + tenant + "','" + from + "','" + to + "')");
  }

  // ---------- Commun ----------
  private static JsonNode call(String uid, String function, String action, ObjectNode data) throws SQLException {
    try (Connection c = connection(uid); var s = c.prepareStatement("SELECT public." + function + "(?,?::jsonb)::text")) {
      s.setString(1, action);
      s.setString(2, data.toString());
      try (var r = s.executeQuery()) {
        r.next();
        JsonNode response = JSON.readTree(r.getString(1));
        c.commit();
        return response;
      }
    }
  }

  private static String readAs(String user, String sql) throws SQLException {
    try (Connection c = connection(user); var s = c.createStatement(); var r = s.executeQuery(sql)) {
      String value = r.next() ? r.getString(1) : null;
      c.rollback();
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

  private void profile(String user, String name, String role) {
    execute("INSERT INTO auth.users(id) VALUES ('" + user + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + user + "','" + tenant + "','" + name.replace("'", "''") + "')");
    PostgresFixture.grantRoles(DB, user, role, tenant);
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
