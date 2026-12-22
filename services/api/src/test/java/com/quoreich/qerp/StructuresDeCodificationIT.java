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

/**
 * V341 (CODIF-2) — structures de codification des postes techniques (masque N/A/X + niveaux, poste supérieur
 * déduit du code, masque figé dès le premier usage, postes existants non touchés) et numérotation des équipements
 * par le registre transverse.
 */
class StructuresDeCodificationIT {
  private static final String DB = "qerp_it_codification";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid(), lecteur = uuid();

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Codification " + tenant.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
    profile(admin, "Administrateur", "admin");
    profile(lecteur, "Lecteur", "viewer");
  }

  private String structure(String code, String mask, String ends, String names, boolean byDefault) throws SQLException {
    return observeAs(admin, "INSERT INTO code_structures(tenant_id,object_kind,code,label,edit_mask,level_ends,level_names,is_default)"
        + " VALUES ('" + tenant + "','functional_location','" + code + "','Structure " + code + "','" + mask + "','" + ends + "','"
        + names + "'," + byDefault + ") RETURNING id::text");
  }

  @Test
  @DisplayName("structure : niveaux contrôlés, écriture réservée au droit numbering.settings")
  void structures() throws Exception {
    assertRefusal("QG051", () -> structure("MAUVAISE", "XXXX-XXX", "{5,8}", "{Site,Zone}", false));
    assertRefusal("QG051", () -> structure("SANSNOM", "XXXX-XXX", "{4,8}", "{Site,\"\"}", false));
    assertThatThrownBy(() -> observeAs(lecteur, "INSERT INTO code_structures(tenant_id,object_kind,code,label,edit_mask,level_ends,level_names)"
        + " VALUES ('" + tenant + "','functional_location','LECT','L','XXXX','{4}','{Site}') RETURNING id::text"))
        .isInstanceOfSatisfying(SQLException.class, e -> assertThat(e.getSQLState()).isEqualTo("42501"));
    assertThat(structure("SITE", "XXXX-XXX-NN", "{4,8,11}", "{Site,Zone,Poste}", true)).isNotBlank();
  }

  @Test
  @DisplayName("postes techniques : masque respecté, supérieur déduit du code, anciens postes non touchés, masque figé")
  void postesTechniques() throws Exception {
    JsonNode ancien = rpc(admin, "save_location", request().put("code", "ancien.poste").put("name", "Poste existant")).path("location");
    String id = structure("SITE", "XXXX-XXX-NN", "{4,8,11}", "{Site,Zone,Poste}", true);

    JsonNode site = rpc(admin, "save_location", request().put("code", "oua1").put("name", "Site de Ouaga")).path("location");
    assertThat(site.path("code").asString()).isEqualTo("OUA1");
    assertThat(site.path("structure_id").asString()).as("structure par défaut appliquée").isEqualTo(id);
    JsonNode zone = rpc(admin, "save_location", request().put("code", "OUA1-USN").put("name", "Usine")).path("location");
    assertThat(zone.path("parent_id").asString()).as("supérieur déduit du code").isEqualTo(site.path("id").asString());
    JsonNode poste = rpc(admin, "save_location", request().put("code", "OUA1-USN-01").put("name", "Ligne 1")).path("location");
    assertThat(poste.path("parent_id").asString()).isEqualTo(zone.path("id").asString());

    assertRefusal("QG051", () -> rpc(admin, "save_location", request().put("code", "OUA1-US").put("name", "Hors masque")));
    assertRefusal("QG051", () -> rpc(admin, "save_location", request().put("code", "OUA2-USN").put("name", "Sans supérieur")));
    assertRefusal("QG051", () -> rpc(admin, "save_location", request().put("code", "OUA1-USN-02").put("name", "Mauvais supérieur")
        .put("parent_id", site.path("id").asString())));

    JsonNode renomme = rpc(admin, "save_location", request().put("id", ancien.path("id").asString())
        .put("expected_version", ancien.path("version").asInt()).put("name", "Poste existant renommé")).path("location");
    assertThat(renomme.path("structure_id").isNull() || renomme.path("structure_id").isMissingNode())
        .as("un poste existant reste hors structure").isTrue();

    assertRefusal("QG051", () -> observeAs(admin, "UPDATE code_structures SET edit_mask = 'XXXX-XXX-XX' WHERE id = '" + id + "' RETURNING id::text"));
    assertThat(observeAs(admin, "UPDATE code_structures SET label = 'Sites et ateliers' WHERE id = '" + id + "' RETURNING label"))
        .as("le libellé reste modifiable").isEqualTo("Sites et ateliers");
  }

  @Test
  @DisplayName("équipements : numéro du registre sans code saisi, code saisi accepté et sauté, même code dans l'événement")
  void equipements() throws Exception {
    JsonNode premier = equipment("Compresseur", null);
    assertThat(premier.path("code").asString()).isEqualTo("EQ-000001");
    assertThat(equipment("Pompe saisie", "EQ-000002").path("code").asString()).isEqualTo("EQ-000002");
    assertThat(equipment("Groupe électrogène", null).path("code").asString()).as("le code saisi est sauté").isEqualTo("EQ-000003");
    assertThat(observe("SELECT equipment_snapshot->>'code' FROM inventory_equipment_events WHERE equipment_id = '"
        + premier.path("id").asString() + "' ORDER BY recorded_at LIMIT 1")).as("l'instantané porte le même code").isEqualTo("EQ-000001");
  }

  // ─── Outils ───

  private JsonNode equipment(String name, String code) throws Exception {
    ObjectNode data = request().put("name", name).put("origin", "administrative");
    if (code != null) data.put("code", code);
    try (Connection c = connection(admin); var s = c.prepareStatement("SELECT public.inventory_equipment('save',?::jsonb)::text")) {
      s.setString(1, data.toString());
      try (var r = s.executeQuery()) {
        r.next();
        JsonNode e = JSON.readTree(r.getString(1)).path("equipment");
        c.commit();
        return e;
      }
    }
  }

  private ObjectNode request() { return JSON.createObjectNode().put("expected_tenant_id", tenant).put("request_id", uuid()); }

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

  private static String observeAs(String user, String sql) throws SQLException {
    try (Connection c = connection(user); var s = c.createStatement(); var r = s.executeQuery(sql)) {
      r.next();
      String value = r.getString(1);
      c.commit();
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

  private void profile(String actor, String name, String role) {
    execute("INSERT INTO auth.users(id) VALUES ('" + actor + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
        + actor + "','" + tenant + "','" + name + "')");
    PostgresFixture.grantRoles(DB, actor, role, tenant);
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
