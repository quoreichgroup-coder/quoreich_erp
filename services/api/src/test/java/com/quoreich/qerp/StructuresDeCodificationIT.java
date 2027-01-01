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
  @DisplayName("V750 : rôles normalisés, niveaux sans séparateur, types de machine contrôlés, une seule structure par défaut")
  void structureNormalisee() throws Exception {
    String industrie = normalisee("IND", "XXX-XXX-XXX-XXX-AANNN", "{3,7,11,15,21}", "{Site,Usine,Zone,Système,Position}",
        "{site,plant,area,system,position}", "warn", false);
    assertThat(observe("SELECT is_default::text FROM code_structures WHERE id='" + industrie + "'")).isEqualTo("true");
    // Deux niveaux dans un même bloc, comme XX-XNN : la position suit la zone sans séparateur.
    String compacte = normalisee("COMPACTE", "XX-XNN", "{2,4,6}", "{Site,Zone,Position}", "{site,area,position}", "warn", false);
    assertThat(observe("SELECT string_agg(code,',') FROM code_structures WHERE tenant_id='" + tenant + "' AND is_default"))
        .as("la nouvelle structure par défaut remplace l'ancienne").isEqualTo("COMPACTE");
    rpc(admin, "save_location", request().put("code", "KO").put("name", "Kossodo"));
    rpc(admin, "save_location", request().put("code", "KO-B").put("name", "Broyage"));
    JsonNode pos = rpc(admin, "save_location", request().put("code", "KO-B01").put("name", "Broyeur 1")).path("location");
    assertThat(pos.path("structure_id").asString()).isEqualTo(compacte);
    assertThat(observe("SELECT p.code FROM eam_functional_locations l JOIN eam_functional_locations p ON p.id=l.parent_id WHERE l.id='"
        + pos.path("id").asString() + "'")).isEqualTo("KO-B");

    assertRefusal("QG051", () -> normalisee("DESORDRE", "XX-XX", "{2,5}", "{A,B}", "{area,site}", "warn", false));
    assertRefusal("QG051", () -> normalisee("MILIEU", "XX-XX", "{2,5}", "{A,B}", "{position,position}", "warn", false));
    assertRefusal("23514", () -> normalisee("INCOMPLET", "XX-XX", "{2,5}", "{A,B}", "{site}", "warn", false));
    assertRefusal("QG051", () -> observeAs(admin, "UPDATE code_structures SET machine_types='[{\"code\":\"cr\",\"label\":\"X\"}]' WHERE id='" + industrie + "' RETURNING id::text"));
    assertRefusal("QG051", () -> observeAs(admin, "UPDATE code_structures SET machine_types='[{\"code\":\"CR\",\"label\":\"X\"},{\"code\":\"CR\",\"label\":\"Y\"}]' WHERE id='" + industrie + "' RETURNING id::text"));
    assertThat(observeAs(admin, "UPDATE code_structures SET machine_types='[{\"code\":\"CR\",\"label\":\"Concasseur\"}]', level_names='{Site,Secteur,Position}' WHERE id='"
        + compacte + "' RETURNING level_names[2]")).as("libellés et types restent modifiables après usage").isEqualTo("Secteur");
  }

  @Test
  @DisplayName("V750 : un site fictif complet dans chacun des trois modèles, parents lus dans le code")
  void siteCompletDansLesTroisModeles() throws Exception {
    site("SIMPLE", "XXX-XXX-AANNN", "{3,7,13}", "{Site,Zone,Position}", "{site,area,position}",
        "KOS", "KOS-BRO", "KOS-BRO-CR001", "KOS-BRO-CR002", "KOS-ENE", "KOS-ENE-GE001");
    site("INDUSTRIE", "XXX-XXX-XXX-XXX-AANNN", "{3,7,11,15,21}", "{Site,Usine,Zone,Système,Position}", "{site,plant,area,system,position}",
        "BOB", "BOB-USN", "BOB-USN-BRO", "BOB-USN-BRO-PRI", "BOB-USN-BRO-PRI-CR001", "BOB-USN-BRO-PRI-CV001", "BOB-USN-BRO-SEC", "BOB-USN-BRO-SEC-BR001");
    site("PERSO", "AA.NN/XX:N", "{2,5,8,10}", "{Région,Dépôt,Hall,Travée}", "{site,plant,area,area}",
        "OU", "OU.01", "OU.01/H1", "OU.01/H1:1", "OU.01/H1:2");
    ObjectNode fichier = request();
    fichier.putArray("locations").add(JSON.createObjectNode().put("code", "OU.01/H1:3").put("name", "Travée 3").put("parent_code", "OU.01/H1"));
    rpc(admin, "import_master_data", fichier);
    assertThat(observe("SELECT count(*)::text FROM eam_functional_locations WHERE tenant_id='" + tenant + "'")).isEqualTo("20");
  }

  private void site(String code, String mask, String ends, String names, String roles, String... codes) throws Exception {
    normalisee(code, mask, ends, names, roles, "warn", false);
    for (String c : codes) {
      JsonNode l = rpc(admin, "save_location", request().put("code", c).put("name", "Poste " + c)).path("location");
      String parent = observe("SELECT coalesce((SELECT code FROM eam_functional_locations WHERE id=l.parent_id),'') FROM eam_functional_locations l WHERE id='"
          + l.path("id").asString() + "'");
      assertThat(parent).as(c).isEqualTo(c.contains("-") || c.contains(".") ? c.replaceFirst("[^A-Z0-9][A-Z0-9]+$", "") : "");
    }
  }

  @Test
  @DisplayName("V750 : pose d'une machine, avertir laisse faire, bloquer exige une position, place unique")
  void poseDesMachines() throws Exception {
    String id = normalisee("POSE", "XXX-AANNN", "{3,9}", "{Zone,Position}", "{area,position}", "warn", false);
    String zone = rpc(admin, "save_location", request().put("code", "BRO").put("name", "Broyage")).path("location").path("id").asString();
    String position = rpc(admin, "save_location", request().put("code", "BRO-CR001").put("name", "Concasseur")).path("location").path("id").asString();
    String a = objet("Concasseur A"), b = objet("Concasseur B"), c = objet("Chargeuse");
    installer(a, zone);
    observeAs(admin, "UPDATE code_structures SET machine_place_rule='block', single_machine=true WHERE id='" + id + "' RETURNING id::text");
    assertRefusal("QG051", () -> installer(b, zone));
    installer(b, position);
    assertRefusal("QG051", () -> installer(c, position));
    assertThat(observe("SELECT functional_location_id::text FROM eam_technical_objects WHERE equipment_id='" + a + "'"))
        .as("une machine déjà posée ne bouge pas").isEqualTo(zone);
    rpc(admin, "save_object", request().put("equipment_id", c).put("expected_version", 1).put("is_mobile", true));
    rpc(admin, "save_object", request().put("equipment_id", c).put("expected_version", 2).put("functional_location_id", zone));
    assertThat(observe("SELECT functional_location_id::text FROM eam_technical_objects WHERE equipment_id='" + c + "'"))
        .as("un engin mobile peut dépendre d'une zone").isEqualTo(zone);
  }

  @Test
  @DisplayName("V750 : postes à code libre rattachés sans changer de code, tout ou rien, refus nommés")
  void rattachement() throws Exception {
    JsonNode site = rpc(admin, "save_location", request().put("code", "KOS").put("name", "Kossodo")).path("location");
    JsonNode zone = rpc(admin, "save_location", request().put("code", "KOS-BRO").put("name", "Broyage")).path("location");
    JsonNode libre = rpc(admin, "save_location", request().put("code", "ATELIER").put("name", "Atelier")).path("location");
    String id = normalisee("RAT", "XXX-XXX", "{3,7}", "{Site,Zone}", "{site,area}", "warn", false);
    String bacs = observeAs(admin, "INSERT INTO code_structures(tenant_id,object_kind,code,label,edit_mask,level_ends,level_names) VALUES ('"
        + tenant + "','warehouse_bin','BACS','Bacs','XXX-XXX','{3,7}','{Allée,Bac}') RETURNING id::text");

    ObjectNode tous = request().put("structure_id", id);
    tous.putArray("ids").add(site.path("id").asString()).add(zone.path("id").asString()).add(libre.path("id").asString());
    assertThatThrownBy(() -> rpc(admin, "attach_locations", tous)).isInstanceOf(SQLException.class)
        .hasMessageContaining("Aucun poste rattaché").hasMessageContaining("ATELIER");
    assertThat(observe("SELECT count(*)::text FROM eam_functional_locations WHERE tenant_id='" + tenant + "' AND structure_id IS NOT NULL")).isEqualTo("0");

    ObjectNode deux = request().put("structure_id", id);
    deux.putArray("ids").add(zone.path("id").asString()).add(site.path("id").asString());
    assertRefusal("42501", () -> rpc(lecteur, "attach_locations", deux.deepCopy().put("request_id", uuid())));
    assertThat(rpc(admin, "attach_locations", deux).path("attached").asInt()).isEqualTo(2);
    assertThat(observe("SELECT code||'>'||parent_id::text FROM eam_functional_locations WHERE id='" + zone.path("id").asString() + "'"))
        .isEqualTo("KOS-BRO>" + site.path("id").asString());

    assertRefusal("QG051", () -> rpc(admin, "save_location", request().put("id", libre.path("id").asString()).put("expected_version", 1)
        .put("name", "Atelier").put("structure_id", bacs)));
    assertRefusal("QG051", () -> rpc(admin, "save_location", request().put("code", "ABC").put("name", "Bac").put("structure_id", bacs)));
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

  private String normalisee(String code, String mask, String ends, String names, String roles, String rule, boolean single) throws SQLException {
    return observeAs(admin, "INSERT INTO code_structures(tenant_id,object_kind,code,label,edit_mask,level_ends,level_names,level_roles,machine_place_rule,single_machine,is_default)"
        + " VALUES ('" + tenant + "','functional_location','" + code + "','Structure " + code + "','" + mask + "','" + ends + "','" + names + "','" + roles
        + "','" + rule + "'," + single + ",true) RETURNING id::text");
  }

  private String objet(String name) throws Exception {
    String id = equipment(name, null).path("id").asString();
    rpc(admin, "save_object", request().put("equipment_id", id).put("expected_version", 0));
    return id;
  }

  private void installer(String equipment, String location) throws Exception {
    rpc(admin, "install", request().put("equipment_id", equipment).put("expected_version", 1).put("functional_location_id", location)
        .put("installed_at", java.time.Instant.now().toString()));
  }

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
