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
 * Gestion des travaux, lot WM-1 (V466) : types d'avis par société, délais par priorité, panne dès la déclaration, clôture de
 * l'avis avec son ordre ou à la main, coûts de l'ordre réservés au droit maintenance.reports, isolation des sociétés.
 */
class MaintenanceAvisTypesIT {
  private static final String DB = "qerp_it_maintenance_avis_types";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), approver = uuid(), technician = uuid(), stranger = uuid();
  private String equipment;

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
  }

  @Test
  @DisplayName("WM-1 : trois types créés à la première déclaration, type par défaut, type d'ordre proposé, dates souhaitées selon les délais")
  void typesEtDelais() throws Exception {
    // Société créée après la migration : aucun type tant que personne n'a déclaré.
    assertThat(rpc(planner, "read_notification_types", scope()).path("types").size()).isZero();
    JsonNode first = notify(request().put("title", "Graissage demandé"));
    assertThat(first.path("type_code").asString()).isEqualTo("DEM");
    assertThat(first.path("desired_start").isNull()).isTrue();
    JsonNode setup = rpc(planner, "read_notification_types", scope());
    assertThat(codes(setup)).containsExactly("DEM", "PAN", "CRA");
    assertThat(setup.path("delays").size()).isZero();

    // Délais : réservés au droit de paramétrage, entiers, fin après début ; sans ligne, rien n'est calculé.
    assertRefusal("42501", () -> rpc(technician, "save_priority_delay", request().put("priority", "urgent").put("start_days", 0).put("end_days", 1)));
    assertRefusal("QG050", () -> rpc(planner, "save_priority_delay", request().put("priority", "urgent").put("start_days", 3).put("end_days", 1)));
    assertRefusal("22023", () -> rpc(planner, "save_priority_delay", request().put("priority", "urgent").put("start_days", 1.5)));
    rpc(planner, "save_priority_delay", request().put("priority", "urgent").put("start_days", 0).put("end_days", 2));
    LocalDate observed = LocalDate.now().minusDays(3);
    JsonNode urgent = notify(request().put("title", "Fuite").put("priority", "urgent")
        .put("observed_at", observed.atTime(8, 0).atOffset(OffsetDateTime.now().getOffset()).toString()));
    assertThat(LocalDate.parse(urgent.path("desired_end").asString()).toEpochDay()
        - LocalDate.parse(urgent.path("desired_start").asString()).toEpochDay()).isEqualTo(2);
    assertThat(notify(request().put("title", "Bruit").put("priority", "low")).path("desired_end").isNull()).isTrue();

    // Type sur mesure : inspection ; l'ordre créé depuis l'avis prend ce type d'ordre.
    JsonNode types = rpc(planner, "save_notification_type", request().put("code", "insp").put("name", "Ronde d'inspection")
        .put("category", "request").put("default_order_type", "inspection"));
    String inspection = type(types, "INSP").path("id").asString();
    assertRefusal("QG050", () -> rpc(planner, "save_notification_type", request().put("code", "INSP").put("name", "Doublon")));
    assertRefusal("42501", () -> rpc(technician, "save_notification_type", request().put("code", "TEC").put("name", "Interdit")));
    JsonNode round = notify(request().put("title", "Ronde hebdomadaire").put("type_id", inspection));
    JsonNode order = rpc(planner, "create_order", request().put("notification_id", round.path("id").asString())
        .put("expected_version", round.path("version").asInt())).path("order");
    assertThat(order.path("order_type").asString()).isEqualTo("inspection");
    // Utilisé : code et nature figés ; le libellé reste modifiable.
    assertRefusal("QG050", () -> rpc(planner, "save_notification_type", versioned(type(types, "INSP")).put("category", "activity")));
    rpc(planner, "save_notification_type", versioned(type(types, "INSP")).put("name", "Inspection"));

    // Un seul type par défaut ; un type désactivé ne se déclare plus ; il en reste toujours un actif.
    JsonNode after = rpc(planner, "save_notification_type", versioned(type(rpc(planner, "read_notification_types", scope()), "PAN"))
        .put("is_default", true));
    assertThat(type(after, "DEM").path("is_default").asBoolean()).isFalse();
    assertThat(notify(request().put("title", "Sans type")).path("type_code").asString()).isEqualTo("PAN");
    JsonNode off = rpc(planner, "save_notification_type", versioned(type(after, "CRA")).put("active", false));
    String report = type(off, "CRA").path("id").asString();
    assertRefusal("QG050", () -> notify(request().put("title", "Compte rendu").put("type_id", report)));
    assertRefusal("QG050", () -> rpc(planner, "save_notification_type", versioned(type(off, "PAN")).put("active", false)));
    assertThat(rpc(planner, "read_notifications", scope().put("type_id", inspection)).path("total").asInt()).isEqualTo(1);
  }

  @Test
  @DisplayName("WM-1 : panne dès la déclaration, fin donnée à la clôture de l'ordre, l'avis se clôt avec lui ; clôture à la main sans ordre")
  void panneEtCloture() throws Exception {
    notify(request().put("title", "Amorce"));
    JsonNode setup = rpc(planner, "read_notification_types", scope());
    String breakdownType = type(setup, "PAN").path("id").asString();
    // L'arrêt de l'équipement ne se déclare que sur un avis de panne.
    assertRefusal("QG050", () -> notify(request().put("title", "Demande").put("breakdown", true)));
    JsonNode failure = notify(request().put("title", "Moteur bloqué").put("type_id", breakdownType).put("breakdown", true));
    assertThat(failure.path("breakdown").asBoolean()).isTrue();
    assertThat(failure.path("breakdown_start").isNull()).isFalse();
    // Deux pannes ouvertes du même équipement ne se chevauchent pas.
    assertRefusal("QG050", () -> notify(request().put("title", "Encore").put("type_id", breakdownType).put("breakdown", true)));

    JsonNode order = closable(failure);
    // Sans fin de panne, l'ordre se clôt mais l'avis reste ouvert : l'indisponibilité court encore.
    assertRefusal("QG050", () -> rpc(planner, "close_technical", versioned(order).put("closing_notes", "Fini")
        .put("equipment_condition", "serviceable").put("breakdown_end", OffsetDateTime.now().plusHours(2).toString())));
    JsonNode closed = rpc(planner, "close_technical", versioned(order).put("closing_notes", "Moteur remplacé")
        .put("equipment_condition", "serviceable").put("breakdown_end", OffsetDateTime.now().toString())).path("order");
    assertThat(closed.path("status").asString()).isEqualTo("technically_closed");
    assertThat(observe("SELECT status||'/'||(breakdown_end IS NOT NULL)||'/'||(closed_at IS NOT NULL) FROM eam_notifications WHERE id='"
        + failure.path("id").asString() + "'")).isEqualTo("closed/true/true");
    assertThat(rpc(planner, "read_notifications", scope().put("status", "closed")).path("total").asInt()).isEqualTo(1);

    // Panne sans fin donnée : l'ordre se clôt, l'avis attend la fin de la panne.
    JsonNode second = notify(request().put("title", "Courroie rompue").put("type_id", breakdownType).put("breakdown", true));
    JsonNode secondOrder = closable(second);
    rpc(planner, "close_technical", versioned(secondOrder).put("closing_notes", "Courroie posée").put("equipment_condition", "serviceable"));
    assertThat(observe("SELECT status FROM eam_notifications WHERE id='" + second.path("id").asString() + "'")).isEqualTo("converted");

    // Type qui ne se clôt pas avec l'ordre : paramètre du type.
    JsonNode types = rpc(planner, "save_notification_type", versioned(type(setup, "DEM")).put("closes_with_order", false));
    JsonNode request = notify(request().put("title", "Peinture").put("type_id", type(types, "DEM").path("id").asString()));
    rpc(planner, "close_technical", versioned(closable(request)).put("closing_notes", "Peint").put("equipment_condition", "serviceable"));
    assertThat(observe("SELECT status FROM eam_notifications WHERE id='" + request.path("id").asString() + "'")).isEqualTo("converted");

    // Clôture à la main : motif obligatoire, droit de préparation, jamais un avis déjà converti.
    JsonNode report = notify(request().put("title", "Resserrage fait sur place").put("type_id", type(setup, "CRA").path("id").asString()));
    assertRefusal("42501", () -> rpc(technician, "close_notification", versioned(report).put("closing_note", "Fait")));
    assertRefusal("22023", () -> rpc(planner, "close_notification", versioned(report)));
    JsonNode done = rpc(planner, "close_notification", versioned(report).put("closing_note", "Travail fait sans ordre")).path("notification");
    assertThat(done.path("status").asString()).isEqualTo("closed");
    assertRefusal("QG050", () -> rpc(planner, "close_notification", versioned(done).put("closing_note", "Deux fois")));
    assertRefusal("QG050", () -> rpc(planner, "create_order", request().put("notification_id", done.path("id").asString())
        .put("expected_version", done.path("version").asInt())));
  }

  @Test
  @DisplayName("WM-1 : les coûts de l'ordre ne sont pas renvoyés sans le droit de rapport ; les types d'une autre société sont hors d'atteinte")
  void coutsEtIsolation() throws Exception {
    JsonNode notification = notify(request().put("title", "Fuite"));
    JsonNode order = rpc(planner, "create_order", request().put("notification_id", notification.path("id").asString())
        .put("expected_version", notification.path("version").asInt())).path("order");
    ObjectNode read = JSON.createObjectNode().put("id", order.path("id").asString());
    assertThat(rpc(planner, "read_order", read.deepCopy()).path("order").path("extra").path("costs").isObject()).isTrue();
    JsonNode seen = rpc(technician, "read_order", read.deepCopy()).path("order");
    assertThat(seen.path("number").asString()).isEqualTo(order.path("number").asString());
    assertThat(seen.path("extra").has("availability")).isTrue();
    assertThat(seen.path("extra").path("costs").isNull()).isTrue();

    String mine = type(rpc(planner, "read_notification_types", scope()), "DEM").path("id").asString();
    ObjectNode abroad = JSON.createObjectNode().put("expected_tenant_id", other).put("request_id", uuid());
    String theirEquipment = equipment(stranger, other, "Pompe");
    assertRefusal("42501", () -> rpc(stranger, "notify", abroad.deepCopy().put("equipment_id", theirEquipment).put("title", "Vol de type")
        .put("type_id", mine)));
    assertThat(codes(rpc(stranger, "read_notification_types", JSON.createObjectNode().put("expected_tenant_id", other)))).isEmpty();
    try (Connection c = connection(planner); var s = c.createStatement()) {
      assertThatThrownBy(() -> s.executeUpdate("UPDATE eam_notification_types SET name='Forcé' WHERE tenant_id='" + tenant + "'"))
          .isInstanceOf(SQLException.class);
    }
  }

  @Test
  @DisplayName("WM-1 : fiche de l'avis avec historique ; modification avant l'ordre par le préparateur ou par l'auteur tant que l'avis est nouveau")
  void ficheEtModification() throws Exception {
    rpc(planner, "save_priority_delay", request().put("priority", "high").put("start_days", 1).put("end_days", 4));
    // L'auteur corrige son avis tant qu'il est nouveau ; un autre déclarant ne le peut pas.
    JsonNode mine = rpc(technician, "notify", request().put("equipment_id", equipment).put("title", "Bruit anormal")).path("notification");
    assertThat(mine.path("desired_start").isNull()).isTrue();
    JsonNode fixed = rpc(technician, "update_notification", versioned(mine).put("title", "Bruit anormal au palier").put("priority", "high"))
        .path("notification");
    assertThat(fixed.path("title").asString()).isEqualTo("Bruit anormal au palier");
    // La priorité changée recalcule les dates souhaitées avec les délais de la société.
    assertThat(LocalDate.parse(fixed.path("desired_end").asString()).toEpochDay()
        - LocalDate.parse(fixed.path("desired_start").asString()).toEpochDay()).isEqualTo(3);
    assertRefusal("40001", () -> rpc(technician, "update_notification", versioned(mine).put("title", "Version périmée")));
    assertRefusal("22023", () -> rpc(technician, "update_notification", versioned(fixed).put("status", "closed")));
    JsonNode theirs = notify(request().put("title", "Avis du préparateur"));
    assertRefusal("42501", () -> rpc(technician, "update_notification", versioned(theirs).put("title", "Pas le mien")));

    // Qualifié : l'auteur ne le corrige plus, le préparateur oui.
    JsonNode qualified = rpc(planner, "qualify_notification", versioned(fixed)).path("notification");
    assertRefusal("42501", () -> rpc(technician, "update_notification", versioned(qualified).put("title", "Trop tard")));
    JsonNode replanned = rpc(planner, "update_notification", versioned(qualified).put("description", "Palier côté moteur")).path("notification");
    assertThat(replanned.path("description").asString()).isEqualTo("Palier côté moteur");

    // Une panne déclarée reste sur un type de panne.
    JsonNode setup = rpc(planner, "read_notification_types", scope());
    JsonNode breakdown = notify(request().put("title", "Arrêt").put("type_id", type(setup, "PAN").path("id").asString()).put("breakdown", true));
    assertRefusal("QG050", () -> rpc(planner, "update_notification", versioned(breakdown).put("type_id", type(setup, "DEM").path("id").asString())));

    // Fiche : données, libellés et historique dans l'ordre des événements ; hors société, introuvable.
    JsonNode sheet = rpc(technician, "read_notification", JSON.createObjectNode().put("id", replanned.path("id").asString())).path("notification");
    assertThat(sheet.path("number").asString()).isEqualTo(mine.path("number").asString());
    assertThat(sheet.path("type_code").asString()).isEqualTo("DEM");
    java.util.List<String> actions = new java.util.ArrayList<>();
    sheet.path("events").forEach(e -> actions.add(e.path("action").asString()));
    assertThat(actions).containsExactly("create", "update", "qualify", "update");
    assertThat(sheet.path("events").get(0).has("actor_id")).isFalse();
    assertRefusal("42501", () -> rpc(stranger, "read_notification", JSON.createObjectNode().put("expected_tenant_id", other)
        .put("id", replanned.path("id").asString())));

    // Traité : plus de modification, même par le préparateur.
    JsonNode closed = rpc(planner, "close_notification", versioned(replanned).put("closing_note", "Réglé sur place")).path("notification");
    assertRefusal("QG050", () -> rpc(planner, "update_notification", versioned(closed).put("title", "Après clôture")));
  }

  /** Ordre créé depuis l'avis, préparé, libéré par une autre personne, confirmé : prêt pour la clôture technique. */
  private JsonNode closable(JsonNode notification) throws Exception {
    JsonNode order = rpc(planner, "create_order", request().put("notification_id", notification.path("id").asString())
        .put("expected_version", notification.path("version").asInt())).path("order");
    ObjectNode preparation = versioned(order);
    preparation.putArray("operations").add(JSON.createObjectNode().put("description", "Intervention").put("planned_hours", 1));
    order = rpc(planner, "save_order", preparation).path("order");
    order = rpc(approver, "release_order", versioned(order)).path("order");
    return rpc(planner, "confirm", versioned(order).put("hours", 1).put("final", true)
        .put("operation_id", order.path("operations").get(0).path("id").asString())).path("order");
  }

  private JsonNode notify(ObjectNode data) throws Exception {
    return rpc(planner, "notify", data.put("equipment_id", equipment)).path("notification");
  }

  private static JsonNode type(JsonNode setup, String code) {
    for (JsonNode t : setup.path("types")) if (code.equals(t.path("code").asString())) return t;
    throw new AssertionError("Type absent : " + code);
  }

  private static java.util.List<String> codes(JsonNode setup) {
    java.util.List<String> out = new java.util.ArrayList<>();
    setup.path("types").forEach(t -> out.add(t.path("code").asString()));
    return out;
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
