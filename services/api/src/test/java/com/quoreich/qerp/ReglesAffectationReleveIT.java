package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V176 — règles d'affectation des lignes de relevé : installées une fois depuis le référentiel sur les comptes du plan
 * de la société, frais / agios / intérêts reconnus sans saisie, comptabilisés et rapprochés d'un clic, droits respectés.
 */
@SpringBootTest
class ReglesAffectationReleveIT {

  private static final String DATABASE = "qerp_it_regles_releve";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "aaaaaaaa-1760-0000-0000-000000000176";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    owner("INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur') ON CONFLICT (id) DO NOTHING");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, LECTEUR, "viewer", A);
  }

  private static String gl(String code, String nom, String type) {
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '" + code + "', '" + nom + "', '" + type + "') ON CONFLICT (tenant_id, code) DO NOTHING");
    return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
  }

  @Test
  @DisplayName("règles préconfigurées installées une fois, lignes reconnues comptabilisées et rapprochées, droits")
  void reglesPreconfigurees() throws SQLException {
    String frais = gl("6311", "Frais bancaires V176", "expense");
    String agios = gl("6711", "Agios V176", "expense");
    String interets = gl("7711", "Intérêts créditeurs V176", "revenue");
    String banque = asUser(ADMIN, "INSERT INTO bank_accounts (tenant_id, name, bank_name, account_type, gl_account_id, opening_balance, opening_date) VALUES ('" + A
        + "', 'Banque V176', 'Coris', 'bank', '" + gl("5216", "Banque V176", "asset") + "', 0, '2038-01-01') RETURNING id::text");

    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT ensure_bank_statement_rules()::text")).hasMessageContaining("Droit de trésorerie requis");
    assertThat(asUser(ADMIN, "SELECT ensure_bank_statement_rules()::text")).as("frais, agios, intérêts créditeurs").isEqualTo("3");
    assertThat(asUser(ADMIN, "SELECT ensure_bank_statement_rules()::text")).as("installées une seule fois").isEqualTo("0");
    assertThat(texte("SELECT string_agg(r.direction || ':' || g.code, ',' ORDER BY r.priority, g.code) FROM bank_statement_rules r JOIN gl_accounts g ON g.id = r.gl_account_id"
        + " WHERE r.tenant_id = '" + A + "' AND r.source = 'preset'"))
        .as("comptes du plan de la société (premier sous-compte de détail)").isEqualTo("out:6711,in:7711,out:6311");

    String lignes = "[{\"date\":\"2038-01-31\",\"label\":\"COMMISSION TENUE DE COMPTE\",\"amount\":-25},"
        + "{\"date\":\"2038-01-31\",\"label\":\"AGIOS DECEMBRE\",\"amount\":-40},"
        + "{\"date\":\"2038-01-31\",\"label\":\"Intérêts créditeurs\",\"amount\":10},"
        + "{\"date\":\"2038-01-15\",\"label\":\"VIR RECU CLIENT\",\"amount\":500}]";
    asUser(ADMIN, "SELECT import_bank_statement('" + banque + "', 'releve.csv', '2038-01-01', '2038-01-31', 0, 445, '" + lignes + "'::jsonb)::text");
    String releve = texte("SELECT id::text FROM bank_statements WHERE bank_account_id = '" + banque + "'");

    assertThat(asUser(ADMIN, "SELECT string_agg(g.code || '=' || m.label, ' | ' ORDER BY g.code) FROM bank_statement_rule_matches('" + releve + "') m"
        + " JOIN gl_accounts g ON g.id = m.gl_account_id"))
        .as("trois lignes reconnues sans casse ni accents ; le virement client n'est pas deviné")
        .isEqualTo("6311=Frais bancaires | 6711=Agios et intérêts débiteurs | 7711=Intérêts créditeurs");

    gl("6", "Charges (titre)", "expense");
    owner("UPDATE gl_accounts SET is_header = true WHERE tenant_id = '" + A + "' AND code = '6'");
    assertThatThrownBy(() -> asUser(ADMIN, "INSERT INTO bank_statement_rules (tenant_id, keywords, gl_account_id) VALUES ('" + A + "', 'X', '"
        + texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '6'") + "') RETURNING id::text"))
        .hasMessageContaining("Compte de contrepartie inutilisable");
    assertThat(asUser(LECTEUR, "UPDATE bank_statement_rules SET is_active = false WHERE tenant_id = '" + A + "' RETURNING id::text"))
        .as("lecteur : règles non modifiables (RLS)").isNull();

    assertThat(asUser(ADMIN, "SELECT apply_bank_statement_rules('" + releve + "')::text"))
        .isEqualTo("{\"failed\": [], \"posted\": 3}");
    assertThat(texte("SELECT count(*) FROM bank_statement_lines WHERE statement_id = '" + releve + "' AND matched_transaction_id IS NULL"))
        .as("seul le virement client reste à rapprocher").isEqualTo("1");
    assertThat(texte("SELECT string_agg(DISTINCT g.code, ',' ORDER BY g.code) FROM journal_lines jl JOIN gl_accounts g ON g.id = jl.account_id"
        + " WHERE g.id IN ('" + frais + "', '" + agios + "', '" + interets + "')"))
        .as("écritures BQ sur les comptes des règles").isEqualTo("6311,6711,7711");
    assertThat(asUser(ADMIN, "SELECT apply_bank_statement_rules('" + releve + "')::text")).as("rien à refaire").isEqualTo("{\"failed\": [], \"posted\": 0}");
  }

  // ─── Outils ───

  private static String asUser(String user, String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(
            PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}");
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
