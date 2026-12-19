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
import tools.jackson.databind.ObjectMapper;

/**
 * V372 (ST-31) — sites d'une société : un dépôt se rattache à un site actif de sa société ; un site qui a des dépôts
 * actifs ne se désactive pas ; écriture réservée au droit inventory.settings ; stock et valeur par site.
 */
class SitesEtDepotsIT {
  private static final String DB = "qerp_it_sites";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), autreSociete = uuid(), admin = uuid(), lecteur = uuid();
  private final String depot = uuid(), depot2 = uuid(), article = uuid(), siteAutre = uuid();
  private String user;

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    user = admin;
    execute("INSERT INTO tenants(id,name) VALUES ('" + tenant + "','Sites " + tenant.substring(0, 8) + "'),('" + autreSociete
        + "','Autre " + autreSociete.substring(0, 8) + "')");
    PostgresFixture.completeCompanyFixture(DB, tenant);
    execute("INSERT INTO auth.users(id) VALUES ('" + admin + "'),('" + lecteur + "');"
        + "INSERT INTO profiles(id,tenant_id,full_name) VALUES ('" + admin + "','" + tenant + "','Admin'),('" + lecteur + "','" + tenant + "','Lecteur')");
    PostgresFixture.grantRoles(DB, admin, "admin", tenant);
    PostgresFixture.grantRoles(DB, lecteur, "viewer", tenant);
    execute("INSERT INTO inventory_settings(tenant_id,auto_je_on_movement) VALUES ('" + tenant + "',false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement=false;"
        + "INSERT INTO warehouses(id,tenant_id,code,name) VALUES ('" + depot + "','" + tenant + "','D1','Dépôt 1'),('" + depot2 + "','"
        + tenant + "','D2','Dépôt 2');"
        + "INSERT INTO items(id,tenant_id,code,name,average_cost) VALUES ('" + article + "','" + tenant + "','ART-1','Vis',0);"
        + "INSERT INTO sites(id,tenant_id,code,name) VALUES ('" + siteAutre + "','" + autreSociete + "','ZZ','Site étranger')");
  }

  @Test
  @DisplayName("site créé, dépôt rattaché, refus (site d'une autre société, site inactif, désactivation, lecteur), stock par site")
  void sitesEtDepots() throws Exception {
    String ouaga = asUser("INSERT INTO sites(tenant_id,code,name,country,city) VALUES ('" + tenant + "','OUA','Ouagadougou','BF','Ouagadougou') RETURNING id::text");
    String bobo = asUser("INSERT INTO sites(tenant_id,code,name,active) VALUES ('" + tenant + "','BOB','Bobo-Dioulasso',false) RETURNING id::text");
    assertRefusal("QG059", () -> asUser("UPDATE warehouses SET site_id = '" + siteAutre + "' WHERE id = '" + depot + "' RETURNING id::text"));
    assertRefusal("QG059", () -> asUser("UPDATE warehouses SET site_id = '" + bobo + "' WHERE id = '" + depot + "' RETURNING id::text"));
    asUser("UPDATE warehouses SET site_id = '" + ouaga + "' WHERE id = '" + depot + "' RETURNING id::text");
    assertRefusal("QG059", () -> asUser("UPDATE sites SET active = false WHERE id = '" + ouaga + "' RETURNING id::text"));
    assertRefusal("23503", () -> asUser("DELETE FROM sites WHERE id = '" + ouaga + "' RETURNING id::text"));

    user = lecteur;
    assertThat(asUser("SELECT count(*)::text FROM sites")).isEqualTo("2");
    assertThat(asUser("UPDATE sites SET name = 'Piraté' WHERE id = '" + ouaga + "' RETURNING id::text")).as("RLS : aucune ligne").isNull();
    assertRefusal("42501", () -> asUser("INSERT INTO sites(tenant_id,code,name) VALUES ('" + tenant + "','X','X') RETURNING id::text"));

    user = admin;
    asUser("SELECT create_stock_adjustment('" + article + "','" + depot + "',10,5,CURRENT_DATE,'Ouverture')::text");
    asUser("SELECT create_stock_adjustment('" + article + "','" + depot2 + "',4,5,CURRENT_DATE,'Ouverture')::text");
    assertThat(asUser("SELECT string_agg(coalesce(s.code,'-') || '=' || trim_scale(v.quantity) || '/' || trim_scale(v.value), ',' ORDER BY s.code NULLS LAST)"
        + " FROM stock_by_site v LEFT JOIN sites s ON s.id = v.site_id")).isEqualTo("OUA=10/50,-=4/20");
    assertThat(asUser("SELECT count(*)::text FROM sites WHERE code = 'ZZ'")).as("site d'une autre société invisible").isEqualTo("0");
  }

  // ─── Outils ───

  private void adjust(String item, String warehouse, int qty, int cost, String reason) throws SQLException {
    asUser("SELECT create_stock_adjustment('" + item + "','" + warehouse + "'," + qty + "," + cost + ",CURRENT_DATE,'" + reason + "')::text");
  }

  private String bin(String bin, String item) {
    String v = observe("SELECT trim_scale(quantity) FROM item_bin_stock WHERE bin_id = '" + bin + "' AND item_id = '" + item + "'");
    return v == null ? "0" : v;
  }

  private String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (var s = c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) {
        s.setString(1, JSON.createObjectNode().put("sub", user).put("role", "authenticated").toString());
        s.execute();
      }
      try (var s = c.createStatement(); var r = s.executeQuery(sql)) {
        String value = r.next() ? r.getString(1) : null;
        c.commit();
        return value;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }

  private static void assertRefusal(String state, org.assertj.core.api.ThrowableAssert.ThrowingCallable action) {
    assertThatThrownBy(action).isInstanceOfSatisfying(SQLException.class, error -> assertThat(error.getSQLState()).isEqualTo(state));
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
