package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V650 — douane par article d'un dossier d'import : catégorie lue sur l'article ou choisie sur la ligne, droit réel réparti selon le
 * taux de chaque article, droits estimés jamais incorporés au stock, fret estimé et réel jamais comptés deux fois.
 */
@SpringBootTest
class DouaneParArticleIT {

  private static final String DATABASE = "qerp_it_douane_article";
  private static final String T = "33333333-3333-3333-3333-333333333650";
  private static final String U = "cccccccc-0000-0000-0000-000000000650";
  private static final String LECTEUR = "cccccccc-0000-0000-0000-000000000651";
  private static final String F = "00000000-0000-0000-0000-0000000f0650";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private static String texte(String sql) {
    return PostgresFixture.textAsAdmin(DATABASE, sql);
  }

  private static String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + U + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
        String r = rs.next() ? rs.getString(1) : null;
        c.commit();
        return r;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }

  private static String asLecteur(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + LECTEUR + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
        return rs.next() ? rs.getString(1) : null;
      }
    }
  }

  private static String type(String code) {
    return texte("SELECT id::text FROM landed_cost_types WHERE tenant_id = '" + T + "' AND code = '" + code + "'");
  }

  /** Dossier d'une commande de deux articles de 1 000 000 ; tec vide = article non classé. Renvoie dossier, commande, articles et lignes. */
  private String[] dossier(String tecA, String tecB, boolean recu) throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    owner("INSERT INTO tenants (id, name) VALUES ('" + T + "', 'Importateur V650') ON CONFLICT DO NOTHING;"
        + "INSERT INTO auth.users (id) VALUES ('" + U + "'), ('" + LECTEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + U + "', '" + T + "', 'Acheteur'), ('" + LECTEUR + "', '" + T + "', 'Lecteur') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + F + "', '" + T + "', 'Fournisseur Chine') ON CONFLICT (id) DO NOTHING");
    PostgresFixture.completeCompanyFixture(DATABASE, T);
    PostgresFixture.applySyscohada(DATABASE, T);
    PostgresFixture.grantRoles(DATABASE, U, "admin", T, LECTEUR, "viewer", T);
    String a = UUID.randomUUID().toString();
    String b = UUID.randomUUID().toString();
    String po = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name, customs_tec) VALUES ('" + a + "', '" + T + "', '" + a.substring(0, 12) + "', 'Pompe " + a.substring(0, 6) + "', " + tecA + "),"
        + " ('" + b + "', '" + T + "', '" + b.substring(0, 12) + "', 'Moteur " + b.substring(0, 6) + "', " + tecB + ");"
        + "INSERT INTO purchase_orders (id, tenant_id, po_number, supplier_id, order_date, status, created_by) VALUES ('" + po + "', '" + T + "', 'x', '" + F + "', '2031-03-01', 'approved', '" + U + "');"
        + "INSERT INTO po_lines (po_id, item_id, description, quantity, unit_cost) VALUES ('" + po + "', '" + a + "', 'Pompe', 10, 100000), ('" + po + "', '" + b + "', 'Moteur', 5, 200000)");
    String id = asUser("INSERT INTO import_files (tenant_id, supplier_id, destination_country) VALUES ('" + T + "', '" + F + "', 'BF') RETURNING id::text");
    asUser("INSERT INTO import_file_orders (import_file_id, po_id) VALUES ('" + id + "', '" + po + "') RETURNING po_id::text");
    if (recu) recevoir(po);
    return new String[] {id, po, a, b, ligne(po, a), ligne(po, b)};
  }

  private static String ligne(String po, String item) {
    return texte("SELECT id::text FROM po_lines WHERE po_id = '" + po + "' AND item_id = '" + item + "'");
  }

  private static void recevoir(String po) {
    String gr = UUID.randomUUID().toString();
    owner("INSERT INTO goods_receipts (id, tenant_id, gr_number, po_id, receipt_date, received_by) VALUES ('" + gr + "', '" + T + "', 'x', '" + po + "', '2031-04-01', '" + U + "');"
        + "INSERT INTO gr_lines (gr_id, po_line_id, item_id, quantity_received) SELECT '" + gr + "', id, item_id, quantity FROM po_lines WHERE po_id = '" + po + "';"
        + "UPDATE goods_receipts SET status = 'completed' WHERE id = '" + gr + "'");
  }

  private static String droitReel(String dossier, String montant) throws SQLException {
    return asUser("INSERT INTO import_file_costs (import_file_id, cost_type_id, amount) VALUES ('" + dossier + "', '" + type("DD") + "', " + montant + ") RETURNING id::text");
  }

  private static String part(String dossier, String article) {
    return texte("SELECT sum(allocated)::bigint::text FROM import_file_allocations WHERE import_file_id = '" + dossier + "' AND item_id = '" + article + "'");
  }

  @Test
  @DisplayName("Deux articles de 1 000 000 à 5 % et 20 % : le droit de 250 000 va à 50 000 et 200 000, et la catégorie est figée")
  void droitSelonLeTaux() throws SQLException {
    String[] d = dossier("5", "20", true);
    assertThat(asUser("SELECT string_agg((x->>'tec') || ':' || (x->>'amount'), ' ' ORDER BY (x->>'tec')::numeric) FROM jsonb_array_elements(import_file_customs('" + d[0] + "')->'duties') x WHERE x->>'code' = 'DD'"))
        .isEqualTo("5.00:50000 20.00:200000");
    droitReel(d[0], "250000");
    asUser("SELECT allocate_import_costs('" + d[0] + "', '2031-04-15')::text");
    assertThat(part(d[0], d[2]) + " " + part(d[0], d[3])).isEqualTo("50000 200000");
    assertThat(texte("SELECT DISTINCT basis FROM import_file_allocations WHERE import_file_id = '" + d[0] + "'")).isEqualTo("duty");
    owner("UPDATE items SET customs_tec = 35 WHERE id = '" + d[2] + "'");
    assertThat(asUser("SELECT tec_category::text FROM import_file_customs_lines('" + d[0] + "') WHERE po_line_id = '" + d[4] + "'")).as("dossier réparti : catégorie figée").isEqualTo("5.00");
    assertThatThrownBy(() -> asUser("SELECT set_import_line_customs('" + d[0] + "', '" + d[4] + "', 10)::text")).hasMessageContaining("figés");
  }

  @Test
  @DisplayName("Le droit estimé reste une estimation : il n'entre jamais dans le stock, se refait sans doublon et suit le fret")
  void estimationJamaisRepartie() throws SQLException {
    String[] d = dossier("5", "20", false);
    assertThat(asUser("SELECT import_file_customs('" + d[0] + "')->>'basis'")).as("avant réception : quantités commandées").isEqualTo("ordered");
    assertThat(asUser("SELECT estimate_import_duties('" + d[0] + "')::text")).isEqualTo("4");
    asUser("SELECT estimate_import_duties('" + d[0] + "')::text");
    assertThat(texte("SELECT count(*) || ' ' || bool_and(is_estimate) || ' ' || sum(amount) FILTER (WHERE cost_type_id = '" + type("DD") + "')::bigint FROM import_file_costs WHERE import_file_id = '" + d[0] + "'"))
        .isEqualTo("4 true 250000");
    recevoir(d[1]);
    assertThatThrownBy(() -> asUser("SELECT allocate_import_costs('" + d[0] + "', '2031-04-15')::text")).hasMessageContaining("aucun frais réel");
    owner("INSERT INTO landed_cost_rules (tenant_id, cost_type_id, method, value) VALUES ('" + T + "', '" + type("FRET") + "', 'percent', 10)");
    try {
      asUser("SELECT apply_landed_cost_rules('" + d[0] + "')::text");
      assertThat(texte("SELECT sum(amount)::bigint::text FROM import_file_costs WHERE import_file_id = '" + d[0] + "' AND cost_type_id = '" + type("DD") + "'")).as("droit refait sur 2 200 000").isEqualTo("275000");
      asUser("INSERT INTO import_file_costs (import_file_id, cost_type_id, amount) VALUES ('" + d[0] + "', '" + type("FRET") + "', 100000) RETURNING id::text");
      assertThat(asUser("SELECT (import_file_customs('" + d[0] + "')->>'customs_value')::numeric::bigint::text")).as("le fret réel remplace l'estimation").isEqualTo("2100000");
    } finally {
      owner("DELETE FROM landed_cost_rules WHERE tenant_id = '" + T + "'");
    }
    droitReel(d[0], "260000");
    asUser("SELECT allocate_import_costs('" + d[0] + "', '2031-04-15')::text");
    assertThat(texte("SELECT sum(allocated)::bigint::text FROM import_file_allocations WHERE import_file_id = '" + d[0] + "'")).as("fret réel + droit réel, sans les estimations").isEqualTo("360000");
  }

  @Test
  @DisplayName("Catégorie manquante : l'article est nommé ; le choix sur la ligne l'emporte ; aucun article classé = à la valeur, comme avant")
  void categoriesManquantes() throws SQLException {
    String[] d = dossier("5", "NULL", true);
    droitReel(d[0], "250000");
    assertThat(asUser("SELECT import_file_customs('" + d[0] + "')->'gaps'->0->>'code'")).isEqualTo("unclassified");
    assertThatThrownBy(() -> asUser("SELECT allocate_import_costs('" + d[0] + "', '2031-04-15')::text")).hasMessageContaining("Moteur " + d[3].substring(0, 6));
    asUser("SELECT set_import_line_customs('" + d[0] + "', '" + d[5] + "', 20)::text");
    asUser("SELECT set_import_line_customs('" + d[0] + "', '" + d[4] + "', 10)::text");
    assertThat(asUser("SELECT string_agg(tec_source || tec_category, ' ' ORDER BY tec_category) FROM import_file_customs_lines('" + d[0] + "')")).isEqualTo("line10.00 line20.00");
    asUser("SELECT set_import_line_customs('" + d[0] + "', '" + d[4] + "', NULL)::text");
    assertThat(asUser("SELECT tec_source || tec_category FROM import_file_customs_lines('" + d[0] + "') WHERE po_line_id = '" + d[4] + "'")).isEqualTo("item5.00");
    asUser("SELECT allocate_import_costs('" + d[0] + "', '2031-04-15')::text");
    assertThat(part(d[0], d[2]) + " " + part(d[0], d[3])).isEqualTo("50000 200000");

    String[] sans = dossier("NULL", "NULL", true);
    droitReel(sans[0], "250000");
    asUser("SELECT allocate_import_costs('" + sans[0] + "', '2031-04-15')::text");
    assertThat(part(sans[0], sans[2]) + " " + part(sans[0], sans[3])).isEqualTo("125000 125000");
    assertThat(texte("SELECT DISTINCT basis FROM import_file_allocations WHERE import_file_id = '" + sans[0] + "'")).isEqualTo("value");

    String[] parDefaut = dossier("NULL", "20", false);
    asUser("UPDATE import_files SET tec_category = 10 WHERE id = '" + parDefaut[0] + "' RETURNING id::text");
    assertThat(asUser("SELECT string_agg(tec_source || tec_category, ' ' ORDER BY tec_category) FROM import_file_customs_lines('" + parDefaut[0] + "')")).isEqualTo("file10.00 item20.00");
  }

  @Test
  @DisplayName("Un lecteur ne classe ni n'estime ; une ligne d'une autre commande est refusée ; un taux inconnu est signalé, jamais compté à zéro")
  void refus() throws SQLException {
    String[] d = dossier("5", "15", false);
    String[] autre = dossier("5", "20", false);
    assertThatThrownBy(() -> asLecteur("SELECT set_import_line_customs('" + d[0] + "', '" + d[4] + "', 10)::text")).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> asLecteur("SELECT estimate_import_duties('" + d[0] + "')::text")).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> asUser("SELECT set_import_line_customs('" + d[0] + "', '" + autre[4] + "', 10)::text")).hasMessageContaining("n'est pas une marchandise");
    assertThat(asUser("SELECT (import_file_customs('" + d[0] + "')->'gaps'->0->>'code') || ' ' || (import_file_customs('" + d[0] + "')->'gaps'->0->>'detail')")).isEqualTo("no_rate 15 %");
    asUser("UPDATE import_files SET destination_country = NULL WHERE id = '" + d[0] + "' RETURNING id::text");
    assertThat(asUser("SELECT import_file_customs('" + d[0] + "')->'gaps'->0->>'code'")).isEqualTo("no_country");
    assertThat(asUser("SELECT estimate_import_duties('" + d[0] + "')::text")).isEqualTo("0");
  }
}
