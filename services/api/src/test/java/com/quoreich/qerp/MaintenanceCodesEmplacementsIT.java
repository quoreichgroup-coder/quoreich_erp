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

/** Codes attribués par la numérotation (V484), fiche d'emplacement et nomenclature éclatée (V485). */
class MaintenanceCodesEmplacementsIT {
  private static final String DB = "qerp_it_maintenance_codes_emplacements";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), other = uuid();
  private final String planner = uuid(), stranger = uuid(), viewer = uuid();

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
        profile(viewer, tenant, "Lecteur", "viewer");
    profile(stranger, other, "Admin autre société", "admin");
  }

  @Test
  @DisplayName("Code absent : attribué selon la numérotation de la société ; code transmis : gardé ; code pris : passé")
  void codes() throws Exception {
    assertThat(workCenter(null)).isEqualTo("PTR-001");
    assertThat(workCenter("PTR-002")).isEqualTo("PTR-002");
    assertThat(workCenter("")).isEqualTo("PTR-003");
    assertThat(workCenter("ELEC")).isEqualTo("ELEC");
    // Le format se règle par société, comme pour les autres pièces.
    execute("UPDATE ar_numbering_series SET prefix='ATELIER-',format='ATELIER-##' WHERE tenant_id='" + tenant + "' AND doc_type='eam_work_center'");
    assertThat(workCenter(null)).startsWith("ATELIER-");
    execute("UPDATE ar_numbering_series SET prefix='É ',format='É ##' WHERE tenant_id='" + tenant + "' AND doc_type='eam_work_center'");
    assertRefusal("QG050", () -> workCenter(null));

    String equipment = equipment(planner, tenant, "Broyeur");
    object(equipment, null, null);
    ObjectNode point = request().put("equipment_id", equipment).put("label", "Heures").put("kind", "counter").put("unit", "h");
    assertThat(rpc(planner, "save_measuring_point", point).toString()).contains("\"PTM-00001\"");
    // Demande rejouée : même point, même code, aucun numéro perdu.
    assertThat(rpc(planner, "save_measuring_point", point).toString()).contains("\"PTM-00001\"");
    assertThat(PostgresFixture.textAsAdmin(DB, "SELECT count(*) FROM eam_measuring_points WHERE tenant_id='" + tenant + "'")).isEqualTo("1");
    ObjectNode list = request().put("name", "Ronde").put("kind", "generic");
    list.putArray("operations").add(JSON.createObjectNode().put("description", "Contrôler").put("planned_hours", 1));
    list.putArray("materials");
    assertThat(rpc(planner, "save_task_list", list).toString()).contains("\"GAM-00001\"");
    ObjectNode plan = request().put("equipment_id", equipment).put("name", "Mensuel").put("kind", "time").put("start_date", "2031-01-01").put("status", "inactive");
    plan.putArray("cycles").add(JSON.createObjectNode().put("label", "Mois").put("interval_value", 1).put("unit", "month"));
    assertThat(rpc(planner, "save_plan", plan).toString()).contains("\"PM-00001\"");
    ObjectNode strategy = request().put("name", "Moteurs").put("unit", "month");
    strategy.putArray("packages").add(JSON.createObjectNode().put("code", "P1").put("label", "Graissage").put("interval_value", 1));
    assertThat(rpc(planner, "save_strategy", strategy).toString()).contains("\"STR-001\"");
    assertThat(rpc(planner, "save_shutdown", request().put("name", "Annuel").put("start_date", "2031-01-01").put("end_date", "2031-01-05")).toString()).containsPattern("\"ARP-\\d{4}-001\"");
    assertThat(rpc(planner, "save_characteristic", request().put("label", "Puissance").put("data_type", "text")).toString()).contains("\"CAR-001\"");
    ObjectNode klass = request().put("name", "Moteurs");
    klass.putArray("characteristics");
    assertThat(rpc(planner, "save_class", klass).toString()).contains("\"CLA-001\"");
    ObjectNode calendar = request().put("name", "Semaine").put("active", true);
    calendar.putArray("working_days").add(1).add(2);
    calendar.putArray("exceptions");
    assertThat(rpc(planner, "save_calendar", calendar).toString()).contains("\"CAL-001\"");
    ObjectNode rotation = request().put("name", "Une semaine").put("active", true);
    rotation.putArray("day_hours").add(8).add(0);
    assertThat(rpc(planner, "save_rotation", rotation).toString()).contains("\"CYC-001\"");
    ObjectNode crew = request().put("name", "Équipe A").put("active", true)
        .put("work_center_id", PostgresFixture.textAsAdmin(DB, "SELECT id FROM eam_work_centers WHERE tenant_id='" + tenant + "' AND code='ELEC'"));
    crew.putArray("members");
    assertThat(rpc(planner, "save_crew", crew).toString()).contains("\"EQP-001\"");
    assertRefusal("42501", () -> rpc(viewer, "save_work_center", request().put("name", "X").put("hours_per_day", 8).put("headcount", 1)));
  }

  @Test
  @DisplayName("Fiche d'emplacement : sous-emplacements, équipements, sous-équipements et pièces éclatées avec quantités cumulées")
  void emplacement() throws Exception {
    String site = location("SITE", null), line = location("SITE-L1", site);
    String mill = equipment(planner, tenant, "Broyeur"), motor = equipment(planner, tenant, "Moteur"), away = equipment(planner, tenant, "Pompe ailleurs");
    object(mill, line, null);
    object(motor, line, mill);
    object(away, null, null);
    String gear = item("REDUCTEUR", "none"), bearing = item("ROULEMENT", "none"), ball = item("BILLE", "none"), lamp = item("LAMPE", "none");
    rpc(planner, "save_bom", bom("equipment_id", motor, 0, gear, 2));
    rpc(planner, "save_object_bom", bom("functional_location_id", line, 0, lamp, 4));
    rpc(planner, "save_object_bom", bom("assembly_item_id", gear, 0, bearing, 3));
    rpc(planner, "save_object_bom", bom("assembly_item_id", bearing, 0, ball, 8));

    JsonNode sheet = rpc(planner, "read_location", scope().put("id", site));
    assertThat(shape(sheet.path("structure"))).isEqualTo("0:SITE 1:SITE-L1 2:LAMPE=4/4 2:Broyeur 3:Moteur 4:REDUCTEUR=2/2 5:ROULEMENT=3/6 6:BILLE=8/48");
    assertThat(sheet.path("counts").path("locations").asInt()).isEqualTo(1);
    assertThat(sheet.path("counts").path("equipment").asInt()).isEqualTo(2);
    assertThat(rpc(planner, "read_location", scope().put("id", line)).path("path").get(0).path("code").asString()).isEqualTo("SITE");
    assertThat(shape(rpc(planner, "read_structure", scope().put("equipment_id", mill)))).isEqualTo("0:Broyeur 1:Moteur 2:REDUCTEUR=2/2 3:ROULEMENT=3/6 4:BILLE=8/48");

    // Boucle, doublon, version périmée, droit, autre société.
    assertRefusal("QG050", () -> rpc(planner, "save_object_bom", bom("assembly_item_id", ball, 0, gear, 1)));
    assertRefusal("QG050", () -> rpc(planner, "save_object_bom", bom("assembly_item_id", ball, 0, ball, 1)));
    ObjectNode twice = bom("functional_location_id", site, 0, lamp, 1);
    twice.withArray("lines").add(JSON.createObjectNode().put("item_id", lamp).put("quantity", 1));
    assertRefusal("QG050", () -> rpc(planner, "save_object_bom", twice));
    assertRefusal("40001", () -> rpc(planner, "save_object_bom", bom("functional_location_id", line, 0, lamp, 1)));
    assertRefusal("42501", () -> rpc(viewer, "save_object_bom", bom("functional_location_id", site, 0, lamp, 1)));
    assertRefusal("42501", () -> rpc(stranger, "read_location", JSON.createObjectNode().put("expected_tenant_id", other).put("id", site)));
    assertRefusal("42501", () -> rpc(stranger, "read_assembly", JSON.createObjectNode().put("expected_tenant_id", other).put("item_id", gear)));
    try (Connection c = connection(stranger); var s = c.prepareStatement("SELECT count(*) FROM eam_object_bom"); var r = s.executeQuery()) {
      r.next();
      assertThat(r.getInt(1)).isZero();
    }
  }

  @Test
  @DisplayName("V507 : dix niveaux au plus, aucune boucle même par import, rien d'actif sous un emplacement inactif")
  void hierarchie() throws Exception {
    String[] ids = new String[10];
    for (int i = 0; i < 10; i++) ids[i] = location("N" + (i + 1), i == 0 ? null : ids[i - 1]);
    assertThat(rpc(planner, "read_location", scope().put("id", ids[0])).path("counts").path("locations").asInt()).isEqualTo(9);
    assertThatThrownBy(() -> location("N11", ids[9])).hasMessageContaining("dix niveaux");
    // Déplacer un emplacement compte aussi ce qu'il porte.
    String site = location("SITE", null), line = location("SITE-L1", site);
    location("SITE-L1-P1", line);
    assertThatThrownBy(() -> save(line, "SITE-L1", ids[8], true)).hasMessageContaining("dix niveaux");
    save(line, "SITE-L1", ids[7], true);
    save(line, "SITE-L1", site, true);
    assertThatThrownBy(() -> save(site, "SITE", line, true)).hasMessageContaining("boucle");
    ObjectNode file = request();
    file.putArray("objects");
    file.putArray("locations").add(JSON.createObjectNode().put("code", "SITE").put("name", "Site").put("parent_code", "SITE-L1-P1"));
    assertThatThrownBy(() -> rpc(planner, "import_master_data", file)).hasMessageContaining("boucle");

    // Désactiver : d'abord ce qui est dessous, équipements compris ; un équipement réformé ne retient rien.
    assertThatThrownBy(() -> save(line, "SITE-L1", site, false)).hasMessageContaining("SITE-L1-P1");
    String yard = location("PARC", null), pump = equipment(planner, tenant, "Pompe");
    object(pump, yard, null);
    assertThatThrownBy(() -> save(yard, "PARC", null, false)).hasMessageContaining("déplacez ou désactivez");
    execute("UPDATE eam_technical_objects SET technical_status='decommissioned',decommissioned_on=CURRENT_DATE,decommission_reason='Usée' WHERE equipment_id='" + pump + "'");
    save(yard, "PARC", null, false);
    assertThatThrownBy(() -> location("PARC-1", yard)).hasMessageContaining("PARC est inactif");
  }

  private void save(String id, String name, String parent, boolean active) throws Exception {
    rpc(planner, "save_location", request().put("id", id).put("name", name).put("parent_id", parent).put("active", active)
        .put("expected_version", Integer.parseInt(PostgresFixture.textAsAdmin(DB, "SELECT version FROM eam_functional_locations WHERE id='" + id + "'"))));
  }

  /** Arborescence en une ligne : « niveau:code » et, pour une pièce, quantité pour un parent / quantité cumulée. */
  private static String shape(JsonNode structure) {
    StringBuilder out = new StringBuilder();
    for (JsonNode n : structure.path("nodes")) {
      out.append(' ').append(n.path("depth").asInt()).append(':').append(n.path(n.path("kind").asString().equals("equipment") ? "name" : "code").asString());
      if (n.path("kind").asString().equals("item")) out.append('=').append(n.path("quantity").asInt()).append('/').append(n.path("total").asInt());
    }
    return out.toString().trim();
  }

  private String workCenter(String code) throws Exception {
    ObjectNode data = request().put("name", "Atelier").put("hours_per_day", 8).put("headcount", 1);
    if (code != null) data.put("code", code);
    return rpc(planner, "save_work_center", data).path("work_center").path("code").asString();
  }

  private String location(String code, String parent) throws Exception {
    return rpc(planner, "save_location", request().put("code", code).put("name", code).put("parent_id", parent).put("active", true)).path("location").path("id").asString();
  }

  private void object(String equipment, String location, String parent) {
    execute("INSERT INTO eam_technical_objects(tenant_id,equipment_id,functional_location_id,parent_equipment_id) VALUES ('" + tenant + "','" + equipment + "'," + quoted(location) + "," + quoted(parent) + ")");
  }

  private ObjectNode bom(String holder, String id, int version, String item, int quantity) {
    ObjectNode data = request().put(holder, id).put("expected_version", version);
    data.putArray("lines").add(JSON.createObjectNode().put("item_id", item).put("quantity", quantity));
    return data;
  }

  private static String quoted(String id) { return id == null ? "NULL" : "'" + id + "'"; }

  private String item(String code, String tracking) {
    String id = uuid();
    execute("INSERT INTO items(id,tenant_id,code,name,tracking_mode) VALUES ('" + id + "','" + tenant + "','" + code + "','" + code + "','" + tracking + "')");
    return id;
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
