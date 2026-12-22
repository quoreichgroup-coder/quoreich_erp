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
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * Lot GL-7 (V367, audit 48, G-12) : forage des états financiers. Chaque rubrique, détail ou total, se décompose en
 * comptes dont la somme est exactement le montant de la rubrique ; le compte mène ensuite au grand livre et à la pièce.
 */
@SpringBootTest
class ForageEtatsFinanciersIT {
  private static final String DATABASE = "qerp_it_gl_forage_etats";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String FROM = "2044-01-01", TO = "2044-12-31";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A);
    if (texte("SELECT count(*) FROM journal_entries WHERE description = 'Essai V367'").equals("0")) {
      PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('"
          + A + "', '101', 'Capital social', 'equity') ON CONFLICT DO NOTHING");
      ecriture("2043-12-15", new String[][] {{"521", "300000", "0"}, {"101", "0", "300000"}});
      ecriture("2044-03-10", new String[][] {{"411", "118000", "0"}, {"701", "0", "100000"}, {"4431", "0", "18000"}});
      ecriture("2044-03-12", new String[][] {{"601", "60000", "0"}, {"401", "0", "60000"}});
      ecriture("2044-03-31", new String[][] {{"661", "20000", "0"}, {"422", "0", "20000"}});
      ecriture("2044-04-02", new String[][] {{"521", "50000", "0"}, {"411", "0", "50000"}});
    }
  }

  @Test
  @DisplayName("chaque rubrique du compte de résultat et du bilan = somme de ses comptes, totaux compris")
  void chaqueRubriqueSeDecomposeExactement() throws SQLException {
    for (String layout : new String[] {"CR_SYSCOHADA", "BILAN_SYSCOHADA"}) {
      String from = layout.startsWith("BILAN") ? "NULL" : "'" + FROM + "'";
      String ecarts = asUser("SELECT count(*) || ' / ' || count(*) FILTER (WHERE s.amount <> 0) FROM financial_statement('" + layout + "', " + from + ", '" + TO + "') s"
          + " WHERE abs(s.amount - COALESCE((SELECT sum(a.amount) FROM financial_statement_accounts('" + layout + "', " + from + ", '" + TO + "', s.line_code) a), 0)) >= 0.01");
      assertThat(ecarts).as(layout + " : rubriques en écart / dont non nulles").isEqualTo("0 / 0");
    }
    // Le dernier total du compte de résultat (résultat net) se lit par compte, avec le signe de la rubrique.
    String resultat = asUser("WITH r AS (SELECT line_code, amount FROM financial_statement('CR_SYSCOHADA', '" + FROM + "', '" + TO + "') ORDER BY line_order DESC LIMIT 1)"
        + " SELECT r.amount || ' ' || string_agg(a.account_code || '=' || a.amount, ' ' ORDER BY a.account_code)"
        + " FROM r, financial_statement_accounts('CR_SYSCOHADA', '" + FROM + "', '" + TO + "', r.line_code) a GROUP BY r.amount");
    assertThat(resultat).isEqualTo("20000.00 601=-60000.00 661=-20000.00 701=100000.00");
    // Le bilan est cumulatif : l'apport de 2043 figure dans le capital à fin 2044.
    String capital = asUser("SELECT string_agg(a.account_code || '=' || a.amount, ' ') FROM financial_statement('BILAN_SYSCOHADA', NULL, '" + TO + "') s,"
        + " financial_statement_accounts('BILAN_SYSCOHADA', NULL, '" + TO + "', s.line_code) a WHERE s.kind = 'detail' AND a.account_code = '101'");
    assertThat(capital).isEqualTo("101=300000.00");
  }

  @Test
  @DisplayName("rubrique inconnue et tableau des flux refusés (QG019) : les flux se lisent par cash_flow_details")
  void refus() {
    assertThatThrownBy(() -> asUser("SELECT count(*) FROM financial_statement_accounts('CR_SYSCOHADA', '" + FROM + "', '" + TO + "', 'ZZZ')"))
        .hasMessageContaining("Rubrique inconnue");
    assertThatThrownBy(() -> asUser("SELECT count(*) FROM financial_statement_accounts('TFT_SYSCOHADA', '" + FROM + "', '" + TO + "', 'ZA')"))
        .hasMessageContaining("cash_flow_details");
  }

  private static String compte(String code) {
    return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
  }

  private static void ecriture(String date, String[][] lignes) {
    String e = UUID.randomUUID().toString();
    StringBuilder sql = new StringBuilder("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('"
        + e + "', '" + A + "', 'JE-V367-" + e.substring(0, 6) + "', '" + date + "', 'Essai V367', 'manual', 'draft', '" + ADMIN + "');");
    for (String[] l : lignes) {
      sql.append("INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ('").append(e).append("', '").append(compte(l[0]))
          .append("', ").append(l[1]).append(", ").append(l[2]).append(");");
    }
    sql.append("UPDATE journal_entries SET status = 'posted' WHERE id = '").append(e).append("'");
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql.toString());
  }

  private static String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + ADMIN + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
        String r = rs.next() ? rs.getString(1) : null;
        c.commit();
        return r;
      }
    }
  }

  private static String texte(String sql) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
        Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    } catch (SQLException e) {
      throw new IllegalStateException(e);
    }
  }
}
