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
 * V530 à V533 — numérotation des comptes généraux (audit 70) : longueur fixe par société et zéros automatiques sur tous
 * les chemins, budget qui suit les sous-comptes à longueur égale, complément contrôlé d'un plan existant sans écriture ni
 * changement d'état financier, numéro de sous-compte proposé. Chaque essai a sa propre société.
 */
@SpringBootTest
class NumerotationDesComptesIT {

  private static final String DATABASE = "qerp_it_numerotation_comptes";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void jeuDeReference() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
  }

  /** Une société prête, avec un administrateur et une deuxième personne. */
  private record Societe(String id, String awa, String issa) {

    static Societe creer(String nom) {
      Societe s = new Societe(UUID.randomUUID().toString(), UUID.randomUUID().toString(), UUID.randomUUID().toString());
      owner("INSERT INTO auth.users (id) VALUES ('" + s.awa + "'), ('" + s.issa + "');"
          + "INSERT INTO tenants (id, name) VALUES ('" + s.id + "', '" + nom + "');"
          + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + s.awa + "', '" + s.id + "', 'Awa Traoré'), ('" + s.issa + "', '" + s.id + "', 'Issa Ouédraogo')"
          + " ON CONFLICT (id) DO UPDATE SET tenant_id = excluded.tenant_id;"
          + "INSERT INTO company_setup (tenant_id, status) VALUES ('" + s.id + "', 'complete') ON CONFLICT (tenant_id) DO UPDATE SET status = 'complete';"
          + "INSERT INTO tenant_modules (tenant_id, module_name, status) SELECT '" + s.id + "', unnest(ARRAY['GL', 'Budget', 'AP', 'AR', 'Treasury', 'Reporting', 'HR']), 'active'"
          + " ON CONFLICT DO NOTHING");
      PostgresFixture.grantRoles(DATABASE, s.awa, "admin", s.id, s.issa, "admin", s.id);
      return s;
    }

    String awa(String sql) {
      return asUser(awa, sql);
    }

    String issa(String sql) {
      return asUser(issa, sql);
    }

    /** Crée un compte par la voie de l'écran et rend le numéro enregistré. */
    String compte(String code, String nom, String type) {
      return awa("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + id + "', '" + code + "', '" + nom + "', '" + type + "') RETURNING code");
    }

    String lire(String expression) {
      return ownerValue("SELECT (" + expression.replace("$T", "'" + id + "'") + ")::text");
    }

    void ecriture(String date, String debit, String credit, int montant) {
      String e = UUID.randomUUID().toString();
      owner("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + e + "', '" + id
          + "', 'JE-" + e.substring(0, 8) + "', '" + date + "', 'Facture d''électricité', 'manual', 'draft', '" + awa + "');"
          + "INSERT INTO journal_lines (entry_id, account_id, debit, credit) SELECT '" + e + "', id, CASE WHEN code = '" + debit + "' THEN " + montant
          + " ELSE 0 END, CASE WHEN code = '" + credit + "' THEN " + montant + " ELSE 0 END FROM gl_accounts WHERE tenant_id = '" + id + "' AND code IN ('" + debit + "', '" + credit + "');"
          + "UPDATE journal_entries SET status = 'posted' WHERE id = '" + e + "'");
    }
  }

  @Test
  @DisplayName("Regroupement : un numéro complété de zéros représente son compte du référentiel le plus précis")
  void regleDeRegroupement() {
    assertThat(ownerValue("""
        SELECT string_agg(x.f || ' ' || x.p || ' ' || x.c, ', ' ORDER BY x.p, x.c) FROM (VALUES
          ('SYSCOHADA_REVISE', '606', '6061', true), ('SYSCOHADA_REVISE', '4110', '4111', true),
          ('SYSCOHADA_REVISE', '60510000', '60510001', true), ('SYSCOHADA_REVISE', '60510000', '60511000', true),
          ('SYSCOHADA_REVISE', '60510010', '60510011', false), ('SYSCOHADA_REVISE', '41100000', '41200000', false),
          ('PCG_FR', '120', '129', false), ('PCG_FR', '12000000', '12900000', false), ('PCG_FR', '12000000', '12010000', true)
        ) x(f, p, c, attendu) WHERE public.gl_account_groups(x.f, x.p, x.c) IS DISTINCT FROM x.attendu""")).isNull();
  }

  @Test
  @DisplayName("N1 à N3 : 2442 devient 24420000 sur chaque chemin ; trop long et lettres refusés selon le réglage")
  void zerosAutomatiques() {
    Societe s = Societe.creer("Atelier du Faso");
    assertThat(s.compte("2442", "Matériel informatique", "asset")).as("longueur libre : rien ne change").isEqualTo("2442");
    assertThatThrownBy(() -> s.awa("SELECT set_gl_account_code_settings(8, false)::text")).hasMessageContaining("Compléter les numéros");
    owner("DELETE FROM gl_accounts WHERE tenant_id = '" + s.id + "'");

    s.awa("SELECT set_gl_account_code_settings(8, false)::text");
    s.awa("SELECT apply_accounting_framework('SYSCOHADA_REVISE')::text");
    assertThat(s.lire("SELECT count(*) FROM gl_accounts WHERE tenant_id = $T AND length(code) <> 8")).isEqualTo("0");
    assertThat(s.lire("SELECT g.code FROM tenant_posting_accounts p JOIN gl_accounts g ON g.id = p.gl_account_id WHERE p.tenant_id = $T AND p.role_code = 'AR_RECEIVABLE'"))
        .as("les rôles retrouvent leur compte").isEqualTo("41100000");
    assertThat(s.compte("2442", "Matériel informatique", "asset")).isEqualTo("24420000");
    assertThat(s.awa("INSERT INTO gl_accounts (tenant_id, code, name, account_type, is_header) VALUES ('" + s.id + "', '244', 'Matériel', 'asset', true) RETURNING code"))
        .as("un regroupement garde son numéro court").isEqualTo("244");

    assertThatThrownBy(() -> s.compte("244200001", "Trop long", "asset")).hasMessageContaining("trop long");
    assertThatThrownBy(() -> s.compte("24AB", "Lettres", "asset")).hasMessageContaining("format du référentiel");
    s.awa("SELECT set_gl_account_code_settings(8, true)::text");
    assertThat(s.compte("401dup", "Dupont et fils", "liability")).isEqualTo("401DUP00");
    assertThatThrownBy(() -> s.awa("SELECT set_gl_account_code_settings(8, false)::text")).hasMessageContaining("401DUP00");

    // Numéros cités par un fichier ou un paramètre : le numéro court désigne le compte complété, jamais le regroupement.
    assertThat(s.lire("SELECT g.code FROM gl_accounts g WHERE g.id = resolve_gl_account($T, '2442')")).isEqualTo("24420000");
    assertThat(s.lire("SELECT g.code FROM gl_accounts g WHERE g.id = hr_component_posting_account($T, '422', 'PAYROLL_NET_PAYABLE')")).isEqualTo("42200000");
    assertThat(s.lire("SELECT string_agg(coalesce(error, 'ok'), ';') FROM budget_import_resolve($T, '[{\"account\":\"601\",\"period\":\"2041\",\"amount\":\"10\"}]', true, '2041')")).isEqualTo("ok");
  }

  @Test
  @DisplayName("N2 : l'import d'un plan court crée les comptes complétés, garde le numéro du fichier et rattache les parents")
  void importComplete() {
    Societe s = Societe.creer("Import Sahel");
    s.awa("SELECT set_gl_account_code_settings(8, false)::text");
    s.awa("SELECT apply_accounting_framework('SYSCOHADA_REVISE')::text");
    String run = s.awa("""
        SELECT prepare_chart_import(NULL, 'plan.csv', '[
          {"code":"605","name":"Autres achats","type":"expense","header":"oui"},
          {"code":"6051","name":"Fournitures non stockables Eau","type":"expense","parent":"605"},
          {"code":"60510001","name":"Eau siège","type":"expense","parent":"6051"},
          {"code":"605100012","name":"Trop long","type":"expense"}]')::text""");
    assertThat(s.lire("SELECT string_agg(code || ' ' || status, ',' ORDER BY line_no) FROM chart_import_rows WHERE run_id = '" + run + "'"))
        .isEqualTo("605 ok,60510000 ok,60510001 ok,605100012 error");
    assertThat(s.lire("SELECT array_to_string(messages, '|') FROM chart_import_rows WHERE run_id = '" + run + "' AND line_no = 2")).contains("6051 devient 60510000");
    s.awa("SELECT update_chart_import_row((SELECT id FROM chart_import_rows WHERE run_id = '" + run + "' AND line_no = 4), '605100012', 'Trop long', 'expense', NULL, false, true)::text");
    s.issa("SELECT validate_chart_import('" + run + "')::text");
    assertThat(s.lire("SELECT string_agg(g.code || '<' || coalesce(p.code, '-'), ',' ORDER BY g.code) FROM gl_accounts g LEFT JOIN gl_accounts p ON p.id = g.parent_id WHERE g.tenant_id = $T AND g.code LIKE '605%'"))
        .isEqualTo("605<-,60510000<605,60510001<60510000");
  }

  @Test
  @DisplayName("N-d : un budget sur 60510000 couvre 60510001 et 60511000, jamais le voisin de 60510010")
  void budgetSuitLesSousComptes() {
    Societe s = Societe.creer("Budget Volta");
    s.awa("SELECT set_gl_account_code_settings(8, false)::text");
    s.awa("SELECT apply_accounting_framework('SYSCOHADA_REVISE')::text");
    for (String c : new String[] {"6051", "60510001", "60510010", "60510011", "60511000", "6052"}) s.compte(c, "Charge " + c, "expense");
    int m = 1;
    for (String c : new String[] {"60510000", "60510001", "60510010", "60510011", "60511000", "60520000"}) {
      s.ecriture("2041-03-15", c, "52100000", m);
      m *= 10;
    }
    assertThat(s.lire("budget_actual($T, '60510000', '2041-01-01', '2041-12-31')")).startsWith("11111");
    assertThat(s.lire("budget_actual($T, '60510010', '2041-01-01', '2041-12-31')")).as("60510011 est un voisin").startsWith("100").doesNotStartWith("1100");
    assertThat(s.lire("budget_actual($T, '605', '2041-01-01', '2041-12-31')")).startsWith("111111");

    owner("INSERT INTO budgets (id, tenant_id, name, fiscal_year, status, is_control, created_by) VALUES ('" + UUID.randomUUID() + "', '" + s.id + "', 'Budget 2041', '2041', 'draft', false, '" + s.awa + "');"
        + "INSERT INTO budget_lines (budget_id, gl_account_id, period, planned_amount) SELECT b.id, g.id, '2041', 50000 FROM budgets b, gl_accounts g WHERE b.tenant_id = '" + s.id
        + "' AND g.tenant_id = b.tenant_id AND g.code IN ('60510000', '60511000');"
        + "UPDATE budgets SET status = 'approved', is_control = true WHERE tenant_id = '" + s.id + "'");
    assertThat(s.awa("SELECT string_agg(account_code || '=' || round(actual) || ' sous ' || array_to_string(ARRAY(SELECT a FROM unnest(account_ancestors) a WHERE length(a) = 8 ORDER BY a), '+'), ';' ORDER BY account_code) FROM budget_status('2041')"))
        .isEqualTo("60510000=11111 sous 60510000;60511000=10000 sous 60510000+60511000");
    assertThat(s.lire("SELECT string_agg(budget_code, ',') FROM budget_availability($T, (SELECT id FROM gl_accounts WHERE tenant_id = $T AND code = '60511000'), '2041-05-01')"))
        .as("du plus précis au plus large").isEqualTo("60511000,60510000");
    assertThat(s.awa("SELECT string_agg(account_code || '>' || coalesce(budget_code, '-'), ',' ORDER BY account_code) FROM budget_gl_reconciliation('2041')"))
        .isEqualTo("60510000>60510000,60510001>60510000,60510010>60510000,60510011>60510000,60511000>60511000,60520000>-");
    assertThat(s.awa("SELECT sum(amount)::text FROM budget_line_entries((SELECT l.id FROM budget_lines l JOIN gl_accounts g ON g.id = l.gl_account_id WHERE g.code = '60510000'))")).startsWith("11111");
  }

  @Test
  @DisplayName("N4 : simulation, conflit, deuxième personne ; mêmes comptes, mêmes états, aucune écriture, ancien numéro gardé")
  void completerUnPlanExistant() {
    Societe s = Societe.creer("Commerce Mouhoun");
    s.awa("SELECT apply_accounting_framework('SYSCOHADA_REVISE')::text");
    s.compte("605", "Autres achats", "expense");
    s.compte("6051", "Fournitures Eau", "expense");
    s.compte("60510", "Ancien doublon", "expense");
    s.ecriture("2041-02-10", "6051", "521", 250000);
    s.ecriture("2041-02-11", "411", "701", 900000);
    String etats = "SELECT string_agg(l || ':' || f.line_code || '=' || round(f.amount), ',' ORDER BY l, f.line_code) FROM unnest(ARRAY['CR_SYSCOHADA', 'BILAN_SYSCOHADA', 'TFT_SYSCOHADA']) l,"
        + " LATERAL financial_statement(l, '2041-01-01', '2041-12-31') f WHERE f.amount <> 0";
    String avant = s.awa(etats);
    String ids = s.lire("SELECT md5(string_agg(id::text, ',' ORDER BY id)) FROM gl_accounts WHERE tenant_id = $T");
    String ecritures = s.lire("SELECT count(*) FROM journal_entries WHERE tenant_id = $T");
    assertThat(avant).contains("CR_SYSCOHADA");

    String refusee = s.awa("SELECT simulate_gl_code_completion(8, 'Passage à 8 chiffres')::text");
    assertThat(s.lire("SELECT blocking FROM gl_code_completions WHERE id = '" + refusee + "'")).isEqualTo("2");
    assertThat(s.lire("SELECT string_agg(x ->> 'problem', '|') FROM gl_code_completions, jsonb_array_elements(plan) x WHERE id = '" + refusee + "' AND x ->> 'problem' IS NOT NULL"))
        .contains("Même numéro que 60510", "Même numéro que 6051");
    assertThatThrownBy(() -> s.issa("SELECT apply_gl_code_completion('" + refusee + "')::text")).hasMessageContaining("anomalie");
    assertThat(s.lire("SELECT count(*) FROM gl_accounts WHERE tenant_id = $T AND length(code) = 8")).as("une simulation n'écrit rien").isEqualTo("0");

    s.awa("UPDATE gl_accounts SET is_active = false WHERE code = '60510' RETURNING code");
    String bonne = s.awa("SELECT simulate_gl_code_completion(8, 'Passage à 8 chiffres')::text");
    assertThat(s.lire("SELECT status FROM gl_code_completions WHERE id = '" + refusee + "'")).isEqualTo("cancelled");
    assertThatThrownBy(() -> s.awa("SELECT apply_gl_code_completion('" + bonne + "')::text")).hasMessageContaining("autre personne");
    s.issa("SELECT apply_gl_code_completion('" + bonne + "')::text");

    assertThat(s.lire("SELECT string_agg(code, ',') FROM gl_accounts WHERE tenant_id = $T AND length(code) <> 8")).as("désactivé : numéro conservé").isEqualTo("60510");
    assertThat(s.lire("SELECT md5(string_agg(id::text, ',' ORDER BY id)) FROM gl_accounts WHERE tenant_id = $T")).isEqualTo(ids);
    assertThat(s.lire("SELECT count(*) FROM journal_entries WHERE tenant_id = $T")).isEqualTo(ecritures);
    assertThat(s.awa(etats)).as("états SYSCOHADA identiques").isEqualTo(avant);
    assertThat(s.lire("SELECT code_length FROM gl_account_code_settings WHERE tenant_id = $T")).isEqualTo("8");
    assertThat(s.lire("SELECT h.changes ->> 'code' FROM gl_account_history h JOIN gl_accounts g ON g.id = h.account_id WHERE g.tenant_id = $T AND g.code = '60510000' AND h.changes ? 'code' AND h.action = 'update'"))
        .isEqualTo("[\"6051\", \"60510000\"]");
    assertThat(s.lire("SELECT count(*) FROM tenant_posting_accounts p JOIN gl_accounts g ON g.id = p.gl_account_id WHERE p.tenant_id = $T AND length(g.code) = 8"))
        .isEqualTo(s.lire("SELECT count(*) FROM tenant_posting_accounts WHERE tenant_id = $T"));

    // Le compte mouvementé garde ensuite son numéro ; le doublon désactivé ne peut pas revenir.
    assertThatThrownBy(() -> owner("UPDATE gl_accounts SET code = '60519999' WHERE tenant_id = '" + s.id + "' AND code = '60510000'")).hasMessageContaining("figés");
    assertThatThrownBy(() -> s.awa("UPDATE gl_accounts SET is_active = true WHERE code = '60510' RETURNING code")).hasMessageContaining("existe déjà");
    assertThatThrownBy(() -> s.issa("SELECT apply_gl_code_completion('" + bonne + "')::text")).hasMessageContaining("en cours");
  }

  @Test
  @DisplayName("N4 : un plan modifié après la simulation, ou une rubrique d'état qui changerait, arrête l'opération")
  void completerRefuse() {
    Societe s = Societe.creer("Transport Nakambé");
    s.compte("411", "Clients", "asset");
    String sim = s.awa("SELECT simulate_gl_code_completion(8, 'Essai')::text");
    s.compte("401", "Fournisseurs", "liability");
    assertThatThrownBy(() -> s.issa("SELECT apply_gl_code_completion('" + sim + "')::text")).hasMessageContaining("a changé depuis la simulation");
    s.compte("59", "Dépréciations", "liability");
    String rub = s.awa("SELECT simulate_gl_code_completion(8, 'Essai')::text");
    assertThat(s.lire("SELECT string_agg(x ->> 'problem', '|') FROM gl_code_completions, jsonb_array_elements(plan) x WHERE id = '" + rub + "' AND x ->> 'problem' IS NOT NULL"))
        .as("59 deviendrait 590").contains("BILAN_SYSCOHADA");
    s.awa("SELECT cancel_gl_code_completion('" + rub + "')::text");

    String lecteur = UUID.randomUUID().toString();
    owner("INSERT INTO auth.users (id) VALUES ('" + lecteur + "'); INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + lecteur + "', '" + s.id
        + "', 'Lecteur') ON CONFLICT (id) DO UPDATE SET tenant_id = excluded.tenant_id");
    PostgresFixture.grantRoles(DATABASE, lecteur, "viewer", s.id);
    for (String sql : new String[] {"SELECT set_gl_account_code_settings(6, false)::text", "SELECT simulate_gl_code_completion(6, 'x')::text",
        "SELECT cancel_gl_code_completion('" + rub + "')::text", "SELECT next_gl_sub_account_code('" + rub + "')"}) {
      assertThatThrownBy(() -> asUser(lecteur, sql)).as(sql).hasMessageContaining("Droit insuffisant");
    }
    assertThatThrownBy(() -> asUser(lecteur, "INSERT INTO gl_account_code_settings (tenant_id, code_length) VALUES ('" + s.id + "', 6) RETURNING 'x'")).hasMessageContaining("permission denied");

    // Une autre société ne lit ni le réglage, ni les simulations, ni les comptes.
    Societe autre = Societe.creer("Société voisine");
    assertThat(autre.awa("SELECT count(*)::text FROM gl_code_completions")).isEqualTo("0");
    assertThat(autre.awa("SELECT cardinality(gl_account_scope('" + s.id + "', '4'))::text")).isEqualTo("0");
    assertThatThrownBy(() -> autre.awa("SELECT cancel_gl_code_completion('" + sim + "')::text")).hasMessageContaining("Aucune simulation");
  }

  @Test
  @DisplayName("N5 et N6 : prochain sous-compte libre, compte du référentiel, comptes de même racine")
  void sousComptes() {
    Societe s = Societe.creer("Services Comoé");
    s.compte("419", "Clients créditeurs", "liability");
    assertThat(s.awa("SELECT next_gl_sub_account_code((SELECT id FROM gl_accounts WHERE code = '419'))"))
        .as("longueur libre : 4191 désigne un autre compte du référentiel, il n'est pas proposé").isEqualTo("4192");
    s.compte("2442", "Matériel informatique", "asset");
    s.compte("244200", "Matériel informatique bis", "asset");
    assertThat(s.awa("SELECT string_agg(code || ' ' || severity, ',' ORDER BY code) FROM chart_of_accounts_issues() WHERE issue = 'Comptes de même racine'")).isEqualTo("2442 warning,244200 warning");
    s.awa("UPDATE gl_accounts SET is_active = false WHERE code = '244200' RETURNING code");
    String sim = s.awa("SELECT simulate_gl_code_completion(8, 'Passage à 8 chiffres')::text");
    s.issa("SELECT apply_gl_code_completion('" + sim + "')::text");

    String suivant = "SELECT next_gl_sub_account_code((SELECT id FROM gl_accounts WHERE code = '24420000'))";
    assertThat(s.awa(suivant)).isEqualTo("24420001");
    for (int i = 1; i <= 9; i++) s.compte("2442000" + i, "Portable " + i, "asset");
    assertThat(s.awa(suivant)).as("24420010 est réservé à un regroupement").isEqualTo("24420011");
    assertThatThrownBy(() -> s.awa("SELECT next_gl_sub_account_code((SELECT id FROM gl_accounts WHERE code = '24420001'))")).hasMessageContaining("Plus de numéro libre");
    assertThat(s.awa("SELECT root || ' ' || reference_code FROM gl_account_references() r JOIN gl_accounts g ON g.id = r.account_id WHERE g.code = '24420000'")).isEqualTo("2442 244");
  }

  // ─── Outils ───

  private static String asUser(String user, String sql) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + user + "\",\"role\":\"authenticated\"}");
        claims.execute();
      }
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
        String v = rs.next() ? rs.getString(1) : null;
        c.commit();
        return v;
      }
    } catch (SQLException e) {
      throw new IllegalStateException(e.getMessage(), e);
    }
  }

  private static void owner(String sql) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
        Statement st = c.createStatement()) {
      st.execute(sql);
    } catch (SQLException e) {
      throw new IllegalStateException(e.getMessage(), e);
    }
  }

  private static String ownerValue(String sql) {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
        Statement st = c.createStatement(); ResultSet rs = st.executeQuery(sql)) {
      return rs.next() ? rs.getString(1) : null;
    } catch (SQLException e) {
      throw new IllegalStateException(e.getMessage(), e);
    }
  }
}
