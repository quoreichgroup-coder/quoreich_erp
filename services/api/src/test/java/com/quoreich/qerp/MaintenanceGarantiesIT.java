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
 * Maintenance après MVP, lot E3a (V460) : garanties fournisseur des équipements (date et compteur, premier terme atteint),
 * contrôle à la libération d'un ordre selon le paramètre société, alerte avant l'échéance, isolation des sociétés.
 */
class MaintenanceGarantiesIT {
  private static final String DB = "qerp_it_maintenance_garanties";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), technician = uuid(), stranger = uuid();
  private final LocalDate today = LocalDate.now();
  private String equipment, supplier;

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
    equipment = equipment(planner, tenant, "Compresseur");
    supplier = supplier(tenant, "Atlas Garant");
  }

  @Test
  @DisplayName("E3a : état calculé (à venir, active, expirée par la date), alerte selon le délai de la société, aucune alerte sans délai")
  void etatEtAlerte() throws Exception {
    String active = save(warranty("supplier", today.minusDays(10), today.plusDays(20)).put("supplier_id", supplier)
        .put("contract_ref", "CT-1")).path("warranty").path("id").asString();
    save(warranty("contractor", today.plusDays(5), today.plusDays(40)).put("supplier_id", supplier));
    save(warranty("manufacturer", today.minusDays(400), today.minusDays(1)).put("guarantor", "Constructeur sans fiche"));

    JsonNode read = rpc(planner, "read_warranties", scope().put("equipment_id", equipment));
    assertThat(read.path("check").asString()).isEqualTo("warn");
    assertThat(read.path("alert_days").isNull()).isTrue();
    assertThat(states(read)).containsExactly("active", "upcoming", "expired_date");
    JsonNode first = read.path("warranties").get(0);
    assertThat(first.path("id").asString()).isEqualTo(active);
    assertThat(first.path("guarantor_name").asString()).isEqualTo("Atlas Garant");
    assertThat(first.path("days_left").asInt()).isEqualTo(20);
    // Sans délai paramétré, aucune garantie n'est signalée « à échéance » : aucun seuil n'est imposé.
    assertThat(first.path("expiring").asBoolean()).isFalse();
    assertThat(read.path("warranties").get(2).path("guarantor_name").asString()).isEqualTo("Constructeur sans fiche");
    // Les listes de choix ne sont renvoyées que sur demande, à qui peut saisir.
    assertThat(read.has("suppliers")).isFalse();
    assertThat(rpc(planner, "read_warranties", scope().put("options", true)).path("suppliers").size()).isEqualTo(1);
    assertThat(rpc(technician, "read_warranties", scope().put("options", true)).has("suppliers")).isFalse();

    rpc(planner, "save_settings", request().put("expected_version", settingsVersion()).put("warranty_alert_days", 30));
    assertThat(rpc(planner, "read_warranties", scope()).path("warranties").get(0).path("expiring").asBoolean()).isTrue();
    rpc(planner, "save_settings", request().put("expected_version", settingsVersion()).put("warranty_alert_days", 10));
    assertThat(rpc(planner, "read_warranties", scope()).path("warranties").get(0).path("expiring").asBoolean()).isFalse();
    assertRefusal("QG050", () -> rpc(planner, "save_settings", request().put("expected_version", settingsVersion())
        .put("warranty_alert_days", 0)));
    // Clé présente et vide : l'alerte est retirée.
    rpc(planner, "save_settings", request().put("expected_version", settingsVersion()).putNull("warranty_alert_days"));
    assertThat(rpc(planner, "read_warranties", scope()).path("alert_days").isNull()).isTrue();

    // Désactivée : elle reste dans l'historique et ne compte plus.
    JsonNode row = rpc(planner, "read_warranties", scope()).path("warranties").get(0);
    save(versioned(row).put("active", false));
    assertThat(states(rpc(planner, "read_warranties", scope()))).containsExactly("upcoming", "expired_date", "inactive");
  }

  @Test
  @DisplayName("E3a : garantie au compteur, le premier terme atteint l'emporte ; compteur d'un autre équipement ou simple mesure refusés")
  void compteur() throws Exception {
    String hours = point(equipment, "H", "counter"), temp = point(equipment, "T", "measurement");
    String otherEquipment = equipment(planner, tenant, "Pompe");
    String foreignPoint = point(otherEquipment, "HP", "counter");
    ObjectNode base = warranty("supplier", today.minusDays(5), today.plusDays(300)).put("supplier_id", supplier);

    assertRefusal("QG050", () -> save(base.deepCopy().put("point_id", hours)));
    assertRefusal("QG050", () -> save(base.deepCopy().put("counter_limit", 4000)));
    assertRefusal("QG050", () -> save(base.deepCopy().put("point_id", temp).put("counter_limit", 4000)));
    assertRefusal("QG050", () -> save(base.deepCopy().put("point_id", foreignPoint).put("counter_limit", 4000)));
    save(base.deepCopy().put("point_id", hours).put("counter_limit", 4000));

    // Sans relevé, seule la date compte.
    assertThat(states(rpc(planner, "read_warranties", scope().put("equipment_id", equipment)))).containsExactly("active");
    reading(hours, 3999);
    JsonNode read = rpc(planner, "read_warranties", scope().put("equipment_id", equipment));
    assertThat(states(read)).containsExactly("active");
    assertThat(new java.math.BigDecimal(read.path("warranties").get(0).path("reading").asString()).intValue()).isEqualTo(3999);
    assertThat(read.path("warranties").get(0).path("unit").asString()).isEqualTo("h");
    reading(hours, 4000);
    assertThat(states(rpc(planner, "read_warranties", scope().put("equipment_id", equipment)))).containsExactly("expired_counter");
  }

  @Test
  @DisplayName("E3a : libération d'un ordre sous garantie : rien si « avertir », motif exigé si la société le choisit, motif gardé sur l'ordre")
  void liberation() throws Exception {
    save(warranty("supplier", today.minusDays(1), today.plusDays(90)).put("supplier_id", supplier));

    // Avertir (défaut) : la libération passe sans motif.
    JsonNode free = rpc(approver, "release_order", versioned(preparedOrder(equipment))).path("order");
    assertThat(free.path("status").asString()).isEqualTo("released");
    assertThat(free.path("warranty_reason").isNull()).isTrue();

    rpc(planner, "save_settings", request().put("expected_version", settingsVersion()).put("warranty_check", "reason"));
    JsonNode order = preparedOrder(equipment);
    assertThatThrownBy(() -> rpc(approver, "release_order", versioned(order))).isInstanceOfSatisfying(SQLException.class, e -> {
      assertThat(e.getSQLState()).isEqualTo("QG050");
      assertThat(e.getMessage()).contains("Équipement sous garantie").contains("Atlas Garant");
    });
    assertRefusal("QG050", () -> rpc(approver, "release_order", versioned(order).put("warranty_reason", "   ")));
    JsonNode released = rpc(approver, "release_order", versioned(order).put("warranty_reason", "Arrêt de production, fournisseur à 3 jours"))
        .path("order");
    assertThat(released.path("warranty_reason").asString()).isEqualTo("Arrêt de production, fournisseur à 3 jours");
    assertThat(observe("SELECT data->>'warranty_reason' FROM eam_events WHERE object_id='" + released.path("id").asString()
        + "' AND action='release'")).isEqualTo("Arrêt de production, fournisseur à 3 jours");

    // Équipement hors garantie : aucun motif demandé, et un motif envoyé n'est pas gardé.
    String bare = equipment(planner, tenant, "Convoyeur");
    JsonNode plain = rpc(approver, "release_order", versioned(preparedOrder(bare)).put("warranty_reason", "Inutile")).path("order");
    assertThat(plain.path("warranty_reason").isNull()).isTrue();

    // Contrôle désactivé : plus aucune exigence.
    rpc(planner, "save_settings", request().put("expected_version", settingsVersion()).put("warranty_check", "off"));
    assertThat(rpc(approver, "release_order", versioned(preparedOrder(equipment))).path("order").path("status").asString())
        .isEqualTo("released");
    assertRefusal("22023", () -> rpc(planner, "save_settings", request().put("expected_version", settingsVersion())
        .put("warranty_check", "bloquer")));
  }

  @Test
  @DisplayName("E3a : règles de saisie, droits, version et isolation des sociétés")
  void reglesDroitsIsolation() throws Exception {
    ObjectNode ok = warranty("supplier", today, today.plusDays(100)).put("supplier_id", supplier);
    JsonNode row = save(ok.deepCopy()).path("warranty");

    // Même type, même équipement, périodes qui se chevauchent : refusé. Autre type : accepté.
    assertRefusal("QG050", () -> save(warranty("supplier", today.plusDays(100), today.plusDays(200)).put("supplier_id", supplier)));
    save(warranty("supplier", today.plusDays(101), today.plusDays(200)).put("supplier_id", supplier));
    save(warranty("manufacturer", today, today.plusDays(100)).put("guarantor", "Constructeur"));

    assertRefusal("QG050", () -> save(warranty("contractor", today, today.plusDays(10))));
    assertRefusal("QG050", () -> save(warranty("manufacturer", today.plusDays(300), today.plusDays(310))));
    assertRefusal("QG050", () -> save(warranty("contractor", today.plusDays(10), today).put("supplier_id", supplier)));
    assertRefusal("22023", () -> save(warranty("gratuite", today, today.plusDays(10)).put("supplier_id", supplier)));
    assertRefusal("22023", () -> save(warranty("contractor", today, today.plusDays(10)).put("supplier_id", supplier).put("prix", 1)));

    // L'équipement ne change pas ; une version périmée est refusée.
    String otherEquipment = equipment(planner, tenant, "Pompe");
    assertRefusal("QG050", () -> save(versioned(row).put("equipment_id", otherEquipment)));
    save(versioned(row).put("note", "Contrat renouvelé"));
    assertThatThrownBy(() -> save(versioned(row).put("note", "Version périmée"))).isInstanceOf(SQLException.class);

    // Droits : le technicien lit (il doit voir la garantie), il ne saisit pas.
    assertThat(rpc(technician, "read_warranties", scope().put("equipment_id", equipment)).path("warranties").size()).isEqualTo(3);
    assertRefusal("42501", () -> rpc(technician, "save_warranty", ok.deepCopy().put("request_id", uuid())));

    // Isolation : fournisseur et équipement d'une autre société refusés ; l'autre société ne voit rien.
    String foreignSupplier = supplier(other, "Garant étranger");
    assertRefusal("42501", () -> save(warranty("contractor", today.plusDays(300), today.plusDays(310)).put("supplier_id", foreignSupplier)));
    ObjectNode abroad = JSON.createObjectNode().put("expected_tenant_id", other).put("request_id", uuid()).put("equipment_id", equipment)
        .put("kind", "manufacturer").put("guarantor", "X").put("starts_on", today.toString()).put("ends_on", today.plusDays(5).toString());
    assertRefusal("42501", () -> rpc(stranger, "save_warranty", abroad));
    assertThat(rpc(stranger, "read_warranties", JSON.createObjectNode().put("expected_tenant_id", other)).path("warranties").size()).isZero();
    assertRefusal("42501", () -> rpc(stranger, "read_warranties", JSON.createObjectNode().put("expected_tenant_id", other)
        .put("equipment_id", equipment)));
    assertThat(observe("SELECT count(*) FROM eam_warranties WHERE tenant_id='" + other + "'")).isEqualTo("0");

    // Aucune écriture directe : la table est en lecture seule pour les utilisateurs.
    try (Connection c = connection(planner); var s = c.createStatement()) {
      assertThatThrownBy(() -> s.executeUpdate("UPDATE eam_warranties SET ends_on=ends_on+3650 WHERE tenant_id='" + tenant + "'"))
          .isInstanceOfSatisfying(SQLException.class, e -> assertThat(e.getSQLState()).isEqualTo("42501"));
    }
  }

  private ObjectNode warranty(String kind, LocalDate from, LocalDate to) {
    return request().put("equipment_id", equipment).put("kind", kind).put("starts_on", from.toString()).put("ends_on", to.toString());
  }

  private JsonNode save(ObjectNode data) throws Exception { return rpc(planner, "save_warranty", data); }

  private static java.util.List<String> states(JsonNode read) {
    java.util.List<String> out = new java.util.ArrayList<>();
    read.path("warranties").forEach(w -> out.add(w.path("state").asString()));
    return out;
  }

  private String point(String equipmentId, String code, String kind) throws Exception {
    return rpc(planner, "save_measuring_point", request().put("equipment_id", equipmentId).put("code", code)
        .put("label", "Point " + code).put("kind", kind).put("unit", kind.equals("counter") ? "h" : "°C")).path("point").path("id").asString();
  }

  private void reading(String point, int value) throws Exception {
    rpc(planner, "record_measurement", request().put("point_id", point).put("value", value));
  }

  private JsonNode preparedOrder(String equipmentId) throws Exception {
    JsonNode order = rpc(planner, "create_direct_order", request().put("equipment_id", equipmentId).put("title", "Révision"))
        .path("order");
    ObjectNode preparation = versioned(order);
    preparation.putArray("operations").add(JSON.createObjectNode().put("description", "Étape 1").put("planned_hours", 2));
    return rpc(planner, "save_order", preparation).path("order");
  }

  private static String supplier(String company, String name) {
    String id = uuid();
    execute("INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + id + "','" + company + "','" + name + "')");
    return id;
  }

  private int settingsVersion() {
    return Integer.parseInt(observe("SELECT coalesce((SELECT version FROM eam_settings WHERE tenant_id='" + tenant + "'),0)"));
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
