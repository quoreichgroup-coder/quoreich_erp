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
 * V451 — Grand livre + Stocks (audit 57) : la ligne « Stock » de la concordance additionne les comptes de stock et de
 * stock en route, compare au centime, et devient « info » (non comparable) en inventaire intermittent ou à une date
 * passée, au lieu d'un faux écart compté par le cockpit de clôture.
 */
@SpringBootTest
class GrandLivreStocksIT {

  private static final String DATABASE = "qerp_it_gl_stocks";
  private static final String T = "00000000-0000-0000-0000-0000000a0451";
  private static final String U = "00000000-0000-0000-0000-0000000b0451";
  private static final String ART = "00000000-0000-0000-0000-0000000c0451";
  private static final String DEPOT = "00000000-0000-0000-0000-0000000d0451";
  private static final String TRANSIT = "00000000-0000-0000-0000-0000000e0451";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Test
  @DisplayName("stock et stock en route concordent au centime ; intermittent et date passée : non comparable")
  void concordanceDuStock() throws Exception {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    owner("INSERT INTO tenants (id, name) VALUES ('" + T + "', 'Société V451') ON CONFLICT DO NOTHING;"
        + "INSERT INTO auth.users (id) VALUES ('" + U + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + U + "', '" + T + "', 'Magasinier') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO warehouses (id, tenant_id, code, name) VALUES ('" + DEPOT + "', '" + T + "', 'DEP', 'Dépôt');"
        + "INSERT INTO warehouses (id, tenant_id, code, name, kind) VALUES ('" + TRANSIT + "', '" + T + "', 'CONSO', 'Consolidation', 'consolidation');"
        + "INSERT INTO items (id, tenant_id, code, name, item_type) VALUES ('" + ART + "', '" + T + "', 'VIS', 'Vis', 'stock')");
    PostgresFixture.completeCompanyFixture(DATABASE, T);
    PostgresFixture.applySyscohada(DATABASE, T);
    PostgresFixture.grantRoles(DATABASE, U, "admin", T);

    // 10 au dépôt (311) puis 5 en consolidation (381) : 15 × 1 000 au stock, 10 000 + 5 000 au grand livre.
    asUser("SELECT create_stock_adjustment('" + ART + "', '" + DEPOT + "', 10, 1000, CURRENT_DATE, 'Stock initial')::text");
    asUser("SELECT create_stock_adjustment('" + ART + "', '" + TRANSIT + "', 5, 1000, CURRENT_DATE, 'Arrivé en consolidation')::text");
    assertThat(texte("SELECT string_agg(g.code || ':' || (l.debit - l.credit)::bigint, ' ' ORDER BY g.code) FROM journal_lines l"
        + " JOIN journal_entries e ON e.id = l.entry_id JOIN gl_accounts g ON g.id = l.account_id WHERE e.tenant_id = '" + T + "' AND g.code LIKE '3%'"))
        .as("le dépôt de consolidation passe au compte de stock en route").isEqualTo("311:10000 381:5000");
    assertThat(stk("CURRENT_DATE")).isEqualTo("15000.00/15000.00 pass");

    // Coût moyen avec des décimales : l'écart non arrondi (0,0015) ne fait plus un faux « warning » à 0,00.
    owner("UPDATE items SET average_cost = average_cost + 0.0001 WHERE id = '" + ART + "'");
    assertThat(stk("CURRENT_DATE")).isEqualTo("15000.00/15000.00 pass");

    // Date passée : la valeur du stock n'est connue qu'au jour, la ligne n'est pas comparable (le cockpit ne la compte pas).
    assertThat(stk("CURRENT_DATE - 1")).startsWith("15000.00/0.00 info");
    assertThat(asUser("SELECT count(*)::text FROM gl_subledger_reconciliation(CURRENT_DATE - 1) WHERE status = 'warning' AND area = 'STK'"))
        .isEqualTo("0");
    // Cockpit de clôture (V364, étape 6) au mois précédent : la ligne Stock n'y figure plus comme écart.
    assertThat(asUser("SELECT status FROM gl_close_checklist(to_char(CURRENT_DATE - interval '1 month', 'YYYY-MM')) WHERE code = 'RECONCILIATION'"))
        .isEqualTo("pass");

    // Inventaire intermittent : le compte de stock ne bouge qu'à l'inventaire, la ligne n'est pas comparable.
    owner("INSERT INTO inventory_settings (tenant_id, auto_je_on_movement) VALUES ('" + T + "', false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement = false");
    asUser("SELECT create_stock_adjustment('" + ART + "', '" + DEPOT + "', 5, 1000, CURRENT_DATE, 'Sans écriture')::text");
    assertThat(stk("CURRENT_DATE")).startsWith("20000.00/15000.00 info");
    assertThat(asUser("SELECT detail FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'STK'")).contains("intermittent");
    // Cockpit du mois en cours : l'écart de 5 000 sans écriture (intermittent) n'est pas compté.
    assertThat(asUser("SELECT status FROM gl_close_checklist(to_char(CURRENT_DATE, 'YYYY-MM')) WHERE code = 'RECONCILIATION'"))
        .isEqualTo("pass");
  }

  private static String stk(String date) throws SQLException {
    return asUser("SELECT round(subledger)::numeric(18,2) || '/' || ledger::numeric(18,2) || ' ' || status FROM gl_subledger_reconciliation("
        + date + ") WHERE area = 'STK'");
  }

  // ─── Outils ───

  private static String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(
            PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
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

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private static String texte(String sql) {
    try (Connection c = DriverManager.getConnection(
            PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
        Statement st = c.createStatement();
        var rs = st.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }
}
