package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V188 — commandes locales et commandes import séparées (décisions du propriétaire, 4 décembre 2026) : la nature est
 * proposée par la base (pays du fournisseur ≠ pays de la société, UEMOA comprise sauf paramètre ; devise étrangère à
 * défaut de pays), suit le fournisseur tant qu'elle n'est pas choisie, et l'approbation d'une commande import ouvre son
 * dossier depuis la commande et la fiche fournisseur, avec les frais estimés des règles.
 */
@SpringBootTest
class CommandesImportIT {

  private static final String DATABASE = "qerp_it_commandes_import";
  private static final String T = "33333333-3333-3333-3333-333333333188";
  private static final String U = "cccccccc-0000-0000-0000-000000000188";
  private static final String CN = "00000000-0000-0000-0000-0000000f0188";
  private static final String BF = "00000000-0000-0000-0000-0000000f1188";
  private static final String CI = "00000000-0000-0000-0000-0000000f2188";
  private static final String NOPAYS_USD = "00000000-0000-0000-0000-0000000f3188";
  private static final String FW = "00000000-0000-0000-0000-0000000f4188";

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

  /** Comme l'écran : connexion qerp_api sous l'identité de l'acheteur (RLS, droits du catalogue). */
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

  private static String commande(String id, String supplier, String currency) {
    owner("INSERT INTO purchase_orders (id, tenant_id, po_number, supplier_id, order_date, expected_date, status, currency, exchange_rate, created_by)"
        + " VALUES ('" + id + "', '" + T + "', 'PO-" + id.substring(30) + "', '" + supplier + "', '2031-03-01', '2031-05-15', 'draft', "
        + (currency == null ? "NULL, NULL" : "'" + currency + "', 600") + ", '" + U + "');"
        + "INSERT INTO po_lines (po_id, description, quantity, unit_cost) VALUES ('" + id + "', 'Pompe', 2, 1000)");
    return texte("SELECT supply_type FROM purchase_orders WHERE id = '" + id + "'");
  }

  private static String po(int n) {
    return String.format("00000000-0000-0000-0000-0000%08d", 1880000 + n);
  }

  @Test
  @DisplayName("nature proposée par pays, UEMOA, devise ; choix explicite gardé ; dossier ouvert à l'approbation")
  void commandesImport() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    owner("INSERT INTO tenants (id, name) VALUES ('" + T + "', 'Importateur V188') ON CONFLICT DO NOTHING;"
        + "INSERT INTO auth.users (id) VALUES ('" + U + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + U + "', '" + T + "', 'Acheteur V188') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO suppliers (id, tenant_id, name, country) VALUES ('" + FW + "', '" + T + "', 'Transitaire', 'BF');"
        + "INSERT INTO suppliers (id, tenant_id, name, country, default_incoterm, default_forwarder_id, default_transport_mode) VALUES ('"
        + CN + "', '" + T + "', 'Usine Shenzhen', 'CN', 'FOB', '" + FW + "', 'sea');"
        + "INSERT INTO suppliers (id, tenant_id, name, country) VALUES ('" + BF + "', '" + T + "', 'Grossiste Ouaga', 'BF');"
        + "INSERT INTO suppliers (id, tenant_id, name, country) VALUES ('" + CI + "', '" + T + "', 'Négoce Abidjan', 'CI');"
        + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + NOPAYS_USD + "', '" + T + "', 'Sans pays');"
        + "INSERT INTO import_settings (tenant_id) VALUES ('" + T + "') ON CONFLICT (tenant_id) DO NOTHING");

    // Création par un utilisateur (chemin de l'écran) : la proposition ne doit pas exiger de droit sur po_supply_type.
    PostgresFixture.grantRoles(DATABASE, U, "admin", T);
    PostgresFixture.completeCompanyFixture(DATABASE, T);
    assertThat(asUser("INSERT INTO purchase_orders (tenant_id, po_number, supplier_id, order_date, status, created_by) VALUES ('" + T
        + "', 'PO-USR-188', '" + NOPAYS_USD + "', '2031-03-01', 'draft', '" + U + "') RETURNING supply_type")).isEqualTo("local");

    // Sans pays de la société : seule la devise étrangère classe en import.
    assertThat(commande(po(1), CN, null)).isEqualTo("local");
    assertThat(commande(po(2), NOPAYS_USD, "USD")).isEqualTo("import");

    owner("UPDATE import_settings SET home_country = 'BF' WHERE tenant_id = '" + T + "'");
    assertThat(commande(po(3), CN, null)).isEqualTo("import");
    assertThat(commande(po(4), BF, null)).isEqualTo("local");
    assertThat(commande(po(5), CI, null)).as("UEMOA = import par défaut").isEqualTo("import");
    owner("UPDATE import_settings SET uemoa_as_local = true WHERE tenant_id = '" + T + "'");
    assertThat(commande(po(6), CI, null)).as("UEMOA traitée comme locale").isEqualTo("local");
    owner("UPDATE import_settings SET uemoa_as_local = false, auto_detect_import = false WHERE tenant_id = '" + T + "'");
    assertThat(commande(po(7), CN, null)).as("détection désactivée").isEqualTo("local");
    owner("UPDATE import_settings SET auto_detect_import = true WHERE tenant_id = '" + T + "'");

    // Le brouillon suit son fournisseur tant que la nature n'est pas choisie ; un choix explicite est gardé.
    owner("UPDATE purchase_orders SET supplier_id = '" + CN + "' WHERE id = '" + po(4) + "'");
    assertThat(texte("SELECT supply_type FROM purchase_orders WHERE id = '" + po(4) + "'")).isEqualTo("import");
    owner("UPDATE purchase_orders SET supply_type = 'local' WHERE id = '" + po(4) + "'");
    owner("UPDATE purchase_orders SET supplier_id = '" + BF + "', supply_type = 'import' WHERE id = '" + po(4) + "'");
    assertThat(texte("SELECT supply_type FROM purchase_orders WHERE id = '" + po(4) + "'")).as("choix explicite").isEqualTo("import");
    owner("UPDATE purchase_orders SET supply_type = NULL WHERE id = '" + po(4) + "'");
    assertThat(texte("SELECT supply_type FROM purchase_orders WHERE id = '" + po(4) + "'")).as("retour à l'automatique").isEqualTo("local");

    // Approbation d'une commande import : dossier ouvert depuis la commande et la fiche fournisseur, frais estimés.
    owner("INSERT INTO landed_cost_types (tenant_id, code, label, category, allocation_basis, capitalize) VALUES ('" + T + "', 'FRET', 'Fret', 'freight', 'value', true);"
        + "INSERT INTO landed_cost_rules (tenant_id, cost_type_id, method, value, is_active)"
        + " SELECT '" + T + "', id, 'percent', 10, true FROM landed_cost_types WHERE tenant_id = '" + T + "' AND code = 'FRET';"
        // L'approbation est toujours le fait d'une personne connectée (approve_procurement_step).
        + "SELECT set_config('request.jwt.claims', '{\"sub\":\"" + U + "\",\"role\":\"authenticated\"}', false);"
        + "UPDATE purchase_orders SET status = 'approved' WHERE id = '" + po(3) + "'");
    assertThat(texte("SELECT f.supplier_id || '|' || f.forwarder_id || '|' || f.transport_mode || '|' || f.incoterm || '|' || f.origin_country"
        + " || '|' || f.destination_country || '|' || f.eta FROM import_files f JOIN import_file_orders o ON o.import_file_id = f.id WHERE o.po_id = '" + po(3) + "'"))
        .isEqualTo(CN + "|" + FW + "|sea|FOB|CN|BF|2031-05-15");
    assertThat(texte("SELECT c.amount::numeric(12,2)::text || '|' || c.is_estimate FROM import_file_costs c JOIN import_file_orders o ON o.import_file_id = c.import_file_id"
        + " WHERE o.po_id = '" + po(3) + "'")).isEqualTo("200.00|true");

    // Une commande locale approuvée n'ouvre rien ; le paramètre manuel coupe l'ouverture automatique.
    owner("UPDATE purchase_orders SET status = 'approved' WHERE id = '" + po(4) + "'");
    owner("UPDATE import_settings SET auto_create_file = false WHERE tenant_id = '" + T + "';"
        + "UPDATE purchase_orders SET status = 'approved' WHERE id = '" + po(5) + "'");
    assertThat(texte("SELECT count(*)::text FROM import_file_orders WHERE po_id IN ('" + po(4) + "', '" + po(5) + "')")).isEqualTo("0");

    // « Ouvrir le dossier » depuis la commande reprend les mêmes valeurs par défaut.
    owner("SELECT set_config('request.jwt.claims', '{\"sub\":\"" + U + "\",\"role\":\"authenticated\"}', false);"
        + "SELECT public.create_import_file_from_po('" + po(5) + "')");
    assertThat(texte("SELECT f.destination_country FROM import_files f JOIN import_file_orders o ON o.import_file_id = f.id WHERE o.po_id = '" + po(5) + "'"))
        .isEqualTo("BF");
  }
}
