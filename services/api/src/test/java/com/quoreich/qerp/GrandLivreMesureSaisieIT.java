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
 * V450 — WP31 : mesure de base de la saisie. Les écritures comptabilisées sont classées par origine (générée, abonnement,
 * importée, manuelle, contre-passation, reprise) ; brouillons, clôture de l'exercice et autres sociétés sont exclus.
 */
@SpringBootTest
class GrandLivreMesureSaisieIT {

  private static final String DATABASE = "qerp_it_gl_mesure_saisie";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String B = PostgresFixture.BETA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String LECTEUR = "aaaaaaaa-0450-0000-0000-000000000002";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    PostgresFixture.applySyscohada(DATABASE, B);
    owner("INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur') ON CONFLICT (id) DO NOTHING");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, LECTEUR, "viewer", A);
  }

  private static String compte(String tenant, String code) {
    return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + tenant + "' AND code = '" + code + "'");
  }

  /** Écriture équilibrée 601 / 521, laissée en brouillon ou comptabilisée. */
  private static String ecriture(String tenant, String source, String date, boolean comptabiliser) {
    String e = UUID.randomUUID().toString();
    owner("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + e + "', '" + tenant
        + "', 'JE-450-" + e.substring(0, 8) + "', '" + date + "', 'Mesure V450', '" + source + "', 'draft', '"
        + (A.equals(tenant) ? ADMIN : PostgresFixture.BETA_USER) + "');"
        + "INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ('" + e + "', '" + compte(tenant, "601") + "', 100, 0), ('" + e + "', '"
        + compte(tenant, "521") + "', 0, 100);"
        + (comptabiliser ? "UPDATE journal_entries SET status = 'posted', posted_at = now() WHERE id = '" + e + "'" : "SELECT 1"));
    return e;
  }

  @Test
  @DisplayName("origines classées par mois ; brouillon, clôture de l'exercice et autre société exclus")
  void originesClassees() throws SQLException {
    ecriture(A, "manual", "2041-01-10", true);
    ecriture(A, "manual", "2041-02-10", true);
    ecriture(A, "manual", "2041-01-11", false);
    ecriture(A, "ar_invoice", "2041-01-12", true);
    ecriture(A, "reversal", "2041-01-13", true);
    ecriture(A, "year_end_result", "2041-01-31", true);
    ecriture(B, "manual", "2041-01-10", true);

    String importee = ecriture(A, "manual", "2041-01-14", true);
    String fichier = UUID.randomUUID().toString();
    owner("INSERT INTO gl_entry_imports (id, tenant_id, status) VALUES ('" + fichier + "', '" + A + "', 'validated');"
        + "INSERT INTO gl_entry_import_rows (import_id, tenant_id, row_no, status, entry_id) VALUES ('" + fichier + "', '" + A + "', 1, 'ok', '" + importee + "')");

    String abonnement = ecriture(A, "manual", "2041-01-15", true);
    String modele = UUID.randomUUID().toString();
    owner("INSERT INTO gl_recurring_entries (id, tenant_id, code, description, frequency, start_date, lines) VALUES ('" + modele + "', '" + A
        + "', 'LOYER-450', 'Loyer', 'monthly', '2041-01-01', jsonb_build_array("
        + "jsonb_build_object('account_id', '" + compte(A, "601") + "', 'debit', 100), jsonb_build_object('account_id', '" + compte(A, "521") + "', 'credit', 100)));"
        + "INSERT INTO gl_recurring_runs (tenant_id, template_id, run_date, entry_id) VALUES ('" + A + "', '" + modele + "', '2041-01-15', '" + abonnement + "')");

    assertThat(asUser(ADMIN, "SELECT string_agg(month || ' ' || origin || '=' || n, ', ' ORDER BY month, origin) FROM ("
        + " SELECT month, origin, sum(entries) AS n FROM gl_automation_baseline('2041-01-01', '2041-12-31') GROUP BY 1, 2) s"))
        .isEqualTo("2041-01 generated=1, 2041-01 imported=1, 2041-01 manual=1, 2041-01 recurring=1, 2041-01 reversal=1, 2041-02 manual=1");
    assertThat(asUser(LECTEUR, "SELECT has_permission(auth.uid(), 'accounting.import')::text || ' ' || sum(entries) FILTER (WHERE origin = 'imported')"
        + " FROM gl_automation_baseline('2041-01-01', '2041-12-31')"))
        .as("un lecteur sans droit d'import lit la même mesure que la lecture des écritures (même société), imports classés")
        .isEqualTo("false 1");
    assertThat(asUser(ADMIN, "SELECT count(DISTINCT journal_code) > 1 FROM gl_automation_baseline('2041-01-01', '2041-12-31')"))
        .as("ventilé par journal (OD et VT)").isEqualTo("t");
  }

  @Test
  @DisplayName("période invalide refusée ; fonction non exécutable par anon")
  void periodeEtDroits() {
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT count(*) FROM gl_automation_baseline('2041-12-31', '2041-01-01')"))
        .isInstanceOf(SQLException.class).hasMessageContaining("Période invalide");
    assertThat(texte("SELECT has_function_privilege('anon', 'public.gl_automation_baseline(date, date)', 'EXECUTE')")).isEqualTo("f");
    assertThat(texte("SELECT has_function_privilege('authenticated', 'public.gl_automation_baseline(date, date)', 'EXECUTE')")).isEqualTo("t");
  }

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
