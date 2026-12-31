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

/**
 * V478 — Grand livre + Maintenance (audit 65, D8 et D10). Concordance entre les coûts des ordres et le grand livre,
 * par les liens de pièce (mouvement de stock, temps), et ordre retrouvé depuis une écriture. Lecture seule.
 */
class GrandLivreMaintenanceIT {
  private static final String DB = "qerp_it_gl_maintenance";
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
    profile(planner, tenant, "Planificateur", "admin");
    profile(approver, tenant, "Approbateur", "admin");
    equipment = equipment(planner, tenant, "Pompe P1");
    rpc(planner, "save_object", request().put("equipment_id", equipment).put("expected_version", 0).put("criticality", "high"));
    item = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name,average_cost) VALUES ('" + item + "','" + tenant + "','FILTRE','Filtre',100)");
    warehouse = uuid();
    execute("INSERT INTO warehouses(id,tenant_id,code,name,purpose) VALUES ('" + warehouse + "','" + tenant + "','MAG','Magasin','stock')");
    execute("INSERT INTO stock_movements(tenant_id,item_id,warehouse_id,movement_type,quantity,unit_cost,movement_date,created_by)"
        + " VALUES ('" + tenant + "','" + item + "','" + warehouse + "','adjustment',50,100,CURRENT_DATE-1,'" + planner + "')");
  }

  @Test
  @DisplayName("D8 : concordance ordres / grand livre, écarts nommés ; D10 : ordre retrouvé depuis l'écriture")
  void concordanceEtLien() throws Exception {
    String today = LocalDate.now().toString(), from = LocalDate.now().minusDays(40).toString();
    String center = rpc(planner, "save_work_center", request().put("code", "MEC").put("name", "Méca").put("hourly_rate", 5000))
        .path("work_center").path("id").asString();
    JsonNode order = releasedOrder("Fuite", 5, center);
    String orderId = order.path("id").asString(), number = order.path("number").asString();
    String material = order.path("materials").get(0).path("id").asString();

    // Inventaire permanent : 2 sorties puis 1 retour, le grand livre suit.
    ObjectNode out = versioned(order);
    out.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 2));
    order = rpc(planner, "issue_parts", out).path("order");
    ObjectNode back = versioned(order);
    back.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 1));
    order = rpc(planner, "return_parts", back).path("order");
    assertThat(row(orderId, "parts", from, today)).isEqualTo("100.00|100.00|0.00|-");

    // Main-d'œuvre non comptabilisée (réglage par défaut) : écart nommé.
    order = rpc(planner, "confirm", versioned(order).put("hours", 2).put("work_date", today)).path("order");
    assertThat(row(orderId, "labour", from, today)).isEqualTo("10000.00|0.00|0.00|labour_not_posted");

    // Inventaire intermittent : la sortie suivante n'a pas d'écriture, écart nommé.
    execute("INSERT INTO inventory_settings(tenant_id,auto_je_on_movement) VALUES ('" + tenant + "',false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement=false");
    ObjectNode more = versioned(order);
    more.putArray("lines").add(JSON.createObjectNode().put("material_id", material).put("quantity", 1));
    order = rpc(planner, "issue_parts", more).path("order");
    assertThat(row(orderId, "parts", from, today)).isEqualTo("200.00|100.00|0.00|periodic_inventory");
    execute("UPDATE inventory_settings SET auto_je_on_movement=true WHERE tenant_id='" + tenant + "'");

    // Main-d'œuvre comptabilisée : le temps suivant concorde ; l'ancien reste un écart nommé.
    String labour = uuid(), absorption = uuid();
    execute("INSERT INTO gl_accounts(id,tenant_id,code,name,account_type) VALUES ('" + labour + "','" + tenant
        + "','6242','Main-d''œuvre de maintenance','expense'),('" + absorption + "','" + tenant
        + "','7812','Transfert de charges de maintenance','revenue')");
    JsonNode settings = rpc(planner, "read_setup", scope()).path("settings");
    rpc(planner, "save_settings", request().put("post_labour_cost", true).put("labour_expense_account_id", labour)
        .put("labour_absorption_account_id", absorption).put("expected_version", settings.path("version").asInt()));
    order = rpc(planner, "confirm", versioned(order).put("hours", 1).put("work_date", today)).path("order");
    assertThat(row(orderId, "labour", from, today)).isEqualTo("15000.00|5000.00|0.00|labour_awaiting_close");

    // Passage différé : l'écriture attend, le montant est montré à part.
    execute("INSERT INTO gl_transfer_settings(tenant_id,module_code,timing) VALUES ('" + tenant + "','MAINTENANCE','on_request')");
    order = rpc(planner, "confirm", versioned(order).put("hours", 1).put("work_date", today)).path("order");
    assertThat(row(orderId, "labour", from, today)).isEqualTo("20000.00|5000.00|5000.00|labour_awaiting_close");

    // Clôture financière : les temps restés sans écriture (dont un temps sans taux figé, valorisé au taux du poste)
    // passent en une écriture regroupée datée d'un autre mois que les travaux. La période s'applique aux deux côtés.
    execute("DELETE FROM gl_transfer_settings WHERE tenant_id='" + tenant + "'");
    JsonNode second = releasedOrder("Révision", 0, center);
    String secondId = second.path("id").asString();
    String lastMonth = LocalDate.now().minusDays(35).toString();
    settings = rpc(planner, "read_setup", scope()).path("settings");
    rpc(planner, "save_settings", request().put("labour_posting_timing", "financial_close").put("expected_version", settings.path("version").asInt()));
    second = rpc(planner, "confirm", versioned(second).put("hours", 2).put("work_date", lastMonth).put("final", true)).path("order");
    execute("UPDATE eam_confirmations SET hourly_rate=NULL WHERE work_order_id='" + secondId + "'");
    second = rpc(planner, "close_technical", versioned(second).put("closing_notes", "Fait").put("equipment_condition", "serviceable")).path("order");
    rpc(planner, "financial_close", versioned(second));
    assertThat(row(secondId, "labour", from, lastMonth)).isEqualTo("10000.00|0.00|0.00|entry_other_period");
    assertThat(readAs(planner, "SELECT other_period_amount::numeric(14,2) FROM maintenance_gl_reconciliation('" + from + "'::date,'"
        + lastMonth + "'::date) WHERE order_id='" + secondId + "'")).isEqualTo("10000.00");
    assertThat(row(secondId, "labour", from, today)).isEqualTo("10000.00|10000.00|0.00|-");

    // Hors période : rien.
    assertThat(readAs(planner, "SELECT count(*) FROM maintenance_gl_reconciliation('" + from + "'::date-10,'" + from + "'::date-10)")).isEqualTo("0");

    // D10 : depuis l'écriture de main-d'œuvre ou de pièces, l'ordre est retrouvé.
    String entry = observe("SELECT labour_entry_id FROM eam_confirmations WHERE work_order_id='" + orderId
        + "' AND labour_entry_id IS NOT NULL ORDER BY created_at LIMIT 1");
    assertThat(readAs(planner, "SELECT order_number||'|'||nature FROM journal_entry_maintenance_orders('" + entry + "')"))
        .isEqualTo(number + "|labour");
    String stockEntry = observe("SELECT journal_entry_id FROM stock_movements WHERE reference_type='eam_work_order' AND reference_id='"
        + orderId + "' AND journal_entry_id IS NOT NULL LIMIT 1");
    assertThat(readAs(planner, "SELECT order_number||'|'||nature FROM journal_entry_maintenance_orders('" + stockEntry + "')"))
        .isEqualTo(number + "|parts");

    // D-D : un membre sans accès à la Maintenance ne lit pas les coûts des ordres.
    String reader = uuid();
    profile(reader, tenant, "Comptable", "accountant");
    assertRefusal("42501", () -> readAs(reader, "SELECT count(*) FROM maintenance_gl_reconciliation('" + from + "'::date,'" + today + "'::date)"));
    assertThat(readAs(reader, "SELECT count(*) FROM journal_entry_maintenance_orders('" + entry + "')")).isEqualTo("0");

    // V630 (audit 76, M1) : contre-passée au grand livre, l'écriture laisserait à l'ordre un coût que la charge n'a plus.
    assertRefusal("QG040", () -> readAs(reader, "SELECT reverse_journal_entry('" + entry + "'::uuid,'" + today + "'::date,'Essai')::text"));

    // Isolation : une autre société ne voit rien.
    String otherTenant = uuid(), stranger = uuid();
    company(otherTenant);
    profile(stranger, otherTenant, "Étranger", "admin");
    assertThat(readAs(stranger, "SELECT count(*) FROM maintenance_gl_reconciliation('" + from + "'::date,'" + today + "'::date)")).isEqualTo("0");
    assertThat(readAs(stranger, "SELECT count(*) FROM journal_entry_maintenance_orders('" + entry + "')")).isEqualTo("0");
  }

  @Test
  @DisplayName("D1 à D6 : les comptes de la Maintenance sont des rôles, tenus égaux aux réglages, contrôlés par nature")
  void comptesParRoles() throws Exception {
    String labour = account("6242", "expense"), absorption = account("7812", "revenue"), parts = account("6243", "expense");
    String bank = account("5219", "asset"), other = account("6249", "expense");

    // Catalogue : trois rôles facultatifs, sans compte imposé par le référentiel.
    assertThat(observe("SELECT count(*) FROM posting_roles WHERE module='MNT' AND optional")).isEqualTo("3");
    assertThat(observe("SELECT count(*) FROM accounting_framework_role_defaults WHERE role_code LIKE 'MAINTENANCE%'")).isEqualTo("0");
    assertThat(observe("SELECT count(*) FROM tenant_posting_accounts WHERE tenant_id='" + tenant + "' AND role_code LIKE 'MAINTENANCE%'")).isEqualTo("0");

    // Rôle posé avant tout réglage : le réglage naît avec les valeurs par défaut et le compte.
    assign(planner, "MAINTENANCE_PARTS", parts);
    JsonNode settings = rpc(planner, "read_setup", scope()).path("settings");
    assertThat(settings.path("parts_consumption_account_id").asString()).isEqualTo(parts);
    assertThat(settings.path("order_max_depth").asInt()).isEqualTo(3);
    assertThat(settings.path("post_labour_cost").asBoolean()).isFalse();

    // Réglage enregistré par la Maintenance : les rôles suivent ; le compte des pièces, absent de la demande, reste.
    settings = rpc(planner, "save_settings", request().put("post_labour_cost", true).put("labour_expense_account_id", labour)
        .put("labour_absorption_account_id", absorption).put("expected_version", settings.path("version").asInt())).path("settings");
    assertThat(role("MAINTENANCE_LABOUR")).isEqualTo(labour);
    assertThat(role("MAINTENANCE_ABSORPTION")).isEqualTo(absorption);
    assertThat(role("MAINTENANCE_PARTS")).isEqualTo(parts);

    // Rôle changé : le réglage suit, sa version avance (un écran resté ouvert est refusé), le journal le dit.
    int version = settings.path("version").asInt();
    assign(planner, "MAINTENANCE_LABOUR", other);
    settings = rpc(planner, "read_setup", scope()).path("settings");
    assertThat(settings.path("labour_expense_account_id").asString()).isEqualTo(other);
    assertThat(settings.path("version").asInt()).isEqualTo(version + 1);
    assertThat(observe("SELECT count(*) FROM eam_events WHERE tenant_id='" + tenant + "' AND action='account_replaced'")).isEqualTo("1");

    // Nature : refus par les deux entrées, le message nomme le rôle et le compte.
    assertRefusal("QG050", () -> assign(planner, "MAINTENANCE_LABOUR", bank));
    assertRefusal("QG050", () -> assign(planner, "MAINTENANCE_ABSORPTION", parts));
    JsonNode current = settings;
    assertRefusal("QG050", () -> rpc(planner, "save_settings", request().put("parts_consumption_account_id", bank)
        .put("expected_version", current.path("version").asInt())));
    assertThat(role("MAINTENANCE_PARTS")).isEqualTo(parts);

    // Main-d'œuvre comptabilisée : ses comptes ne se vident pas ; celui des pièces, si (retour à la variation de stock).
    assertRefusal("QG050", () -> executeAs(planner, "DELETE FROM tenant_posting_accounts WHERE tenant_id='" + tenant + "' AND role_code='MAINTENANCE_LABOUR'"));
    executeAs(planner, "DELETE FROM tenant_posting_accounts WHERE tenant_id='" + tenant + "' AND role_code='MAINTENANCE_PARTS'");
    settings = rpc(planner, "read_setup", scope()).path("settings");
    assertThat(settings.path("parts_consumption_account_id").isNull()).isTrue();

    // Réglage vidé par la Maintenance : le rôle disparaît aussi.
    settings = rpc(planner, "save_settings", request().put("parts_consumption_account_id", parts)
        .put("expected_version", settings.path("version").asInt())).path("settings");
    assertThat(role("MAINTENANCE_PARTS")).isEqualTo(parts);
    settings = rpc(planner, "save_settings", request().putNull("parts_consumption_account_id")
        .put("expected_version", settings.path("version").asInt())).path("settings");
    assertThat(role("MAINTENANCE_PARTS")).isNull();

    // Compte hors nature choisi avant V479 : les autres réglages restent modifiables, le contrôle du plan le signale.
    execute("ALTER TABLE tenant_posting_accounts DISABLE TRIGGER trg_maintenance_role_nature");
    execute("INSERT INTO tenant_posting_accounts(tenant_id,role_code,gl_account_id) VALUES ('" + tenant + "','MAINTENANCE_PARTS','" + bank + "')");
    execute("ALTER TABLE tenant_posting_accounts ENABLE TRIGGER trg_maintenance_role_nature");
    settings = rpc(planner, "read_setup", scope()).path("settings");
    settings = rpc(planner, "save_settings", request().put("default_call_horizon_days", 21)
        .put("expected_version", settings.path("version").asInt())).path("settings");
    assertThat(settings.path("default_call_horizon_days").asInt()).isEqualTo(21);
    assertThat(readAs(planner, "SELECT count(*) FROM chart_of_accounts_issues() WHERE code='5219' AND issue='Imputation automatique hors classe attendue'"))
        .isEqualTo("1");

    // Les rôles restent réservés à l'administrateur ; une autre société n'est pas touchée.
    String reader = uuid();
    profile(reader, tenant, "Comptable", "accountant");
    assertRefusal("42501", () -> assign(reader, "MAINTENANCE_LABOUR", labour));
    assertThat(observe("SELECT count(*) FROM tenant_posting_accounts WHERE tenant_id<>'" + tenant + "' AND gl_account_id IN ('" + labour + "','" + parts + "')"))
        .isEqualTo("0");
  }

  private String account(String code, String type) {
    String id = uuid();
    execute("INSERT INTO gl_accounts(id,tenant_id,code,name,account_type) VALUES ('" + id + "','" + tenant + "','" + code + "','Compte " + code + "','" + type + "')");
    return id;
  }

  private void assign(String actor, String role, String account) throws SQLException {
    executeAs(actor, "INSERT INTO tenant_posting_accounts(tenant_id,role_code,gl_account_id) VALUES ('" + tenant + "','" + role + "','" + account
        + "') ON CONFLICT (tenant_id,role_code) DO UPDATE SET gl_account_id=EXCLUDED.gl_account_id");
  }

  private String role(String code) {
    return observe("SELECT (SELECT gl_account_id::text FROM tenant_posting_accounts WHERE tenant_id='" + tenant + "' AND role_code='" + code + "')");
  }

  private static void executeAs(String user, String sql) throws SQLException {
    try (Connection c = connection(user); var s = c.createStatement()) { s.executeUpdate(sql); c.commit(); }
  }

  private String row(String orderId, String nature, String from, String to) throws Exception {
    return readAs(planner, "SELECT order_amount::numeric(14,2)||'|'||gl_amount::numeric(14,2)||'|'||pending_amount::numeric(14,2)||'|'||coalesce(reason,'-')"
        + " FROM maintenance_gl_reconciliation('" + from + "'::date,'" + to + "'::date) WHERE order_id='" + orderId + "' AND nature='" + nature + "'");
  }

  private JsonNode releasedOrder(String title, int quantity, String center) throws Exception {
    JsonNode order = newOrder(title);
    ObjectNode prep = versioned(order).put("title", title).put("priority", "high");
    ObjectNode op = JSON.createObjectNode().put("description", "Intervenir").put("planned_hours", 1);
    if (center != null) op.put("work_center_id", center);
    prep.putArray("operations").add(op);
    if (quantity > 0) {
      prep.putArray("materials").add(JSON.createObjectNode().put("item_id", item).put("warehouse_id", warehouse).put("planned_quantity", quantity));
    }
    order = rpc(planner, "save_order", prep).path("order");
    return rpc(approver, "release_order", versioned(order)).path("order");
  }

  private JsonNode newOrder(String title) throws Exception {
    JsonNode notification = rpc(planner, "notify", request().put("equipment_id", equipment).put("title", title)).path("notification");
    return rpc(planner, "create_order", request().put("notification_id", notification.path("id").asString())
        .put("expected_version", notification.path("version").asInt())).path("order");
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

  private static String readAs(String user, String sql) throws SQLException {
    try (Connection c = connection(user); var s = c.createStatement(); var r = s.executeQuery(sql)) {
      r.next();
      String value = r.getString(1);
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

  private static void profile(String actor, String company, String name, String role) {
    execute("INSERT INTO auth.users(id) VALUES ('" + actor + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + actor + "','" + company + "','" + name + "')");
    PostgresFixture.grantRoles(DB, actor, role, company);
  }

  private static void company(String id) {
    execute("INSERT INTO tenants(id,name) VALUES ('" + id + "','Maintenance audit " + id.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, id);
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
