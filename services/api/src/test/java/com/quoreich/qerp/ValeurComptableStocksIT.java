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
 * V570 — valeur comptable du stock (audit 74, lot A) : la sortie qui vide un article solde les arrondis, l'entrée réévalue un
 * stock négatif, la concordance se fait par compte et à toute date, le changement de régime écrit sa régularisation.
 */
@SpringBootTest
class ValeurComptableStocksIT {

  private static final String DATABASE = "qerp_it_valeur_stock";
  private String societe;
  private String utilisateur;
  private String depot;
  private String transit;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  /** Une société neuve par essai : les totaux ne se mélangent pas. */
  @BeforeEach
  void societe() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    societe = UUID.randomUUID().toString();
    utilisateur = UUID.randomUUID().toString();
    depot = UUID.randomUUID().toString();
    transit = UUID.randomUUID().toString();
    owner("INSERT INTO tenants (id, name) VALUES ('" + societe + "', 'Négoce " + societe.substring(0, 6) + "');"
        + "INSERT INTO auth.users (id) VALUES ('" + utilisateur + "');"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + utilisateur + "', '" + societe + "', 'Responsable stock')"
        + " ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id;"
        + "INSERT INTO warehouses (id, tenant_id, code, name) VALUES ('" + depot + "', '" + societe + "', 'DEP', 'Dépôt principal');"
        + "INSERT INTO warehouses (id, tenant_id, code, name, kind) VALUES ('" + transit + "', '" + societe + "', 'CONSO', 'Consolidation', 'consolidation')");
    PostgresFixture.completeCompanyFixture(DATABASE, societe);
    PostgresFixture.applySyscohada(DATABASE, societe);
    PostgresFixture.grantRoles(DATABASE, utilisateur, "admin", societe);
    owner("INSERT INTO inventory_settings (tenant_id, negative_stock_allowed) VALUES ('" + societe + "', true)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET negative_stock_allowed = true, auto_je_on_movement = true");
  }

  @Test
  @DisplayName("la sortie qui vide le stock solde le reste d'arrondi au grand livre")
  void arrondiSolde() throws Exception {
    String vis = article("VIS-6");
    ajuster(vis, depot, "100000", "12.34567", "CURRENT_DATE");
    ajuster(vis, depot, "50000", "12.7111", "CURRENT_DATE");
    for (int i = 0; i < 30; i++) ajuster(vis, depot, "-4999", "NULL", "CURRENT_DATE");
    assertThat(grandLivre("311")).as("à chaque instant, la valeur comptable égale le grand livre").isEqualTo(valeur(vis));
    ajuster(vis, depot, "-30", "NULL", "CURRENT_DATE");
    assertThat(texte("SELECT quantity_on_hand::text || ' ' || stock_value FROM items WHERE id = '" + vis + "'")).isEqualTo("0.00 0.00");
    assertThat(grandLivre("311")).isEqualTo("0.00");
    assertThat(statut("CURRENT_DATE")).isEqualTo("pass");
  }

  @Test
  @DisplayName("stock négatif : l'entrée qui le couvre réévalue le reste à son propre coût")
  void stockNegatif() throws Exception {
    String ciment = article("CIM-50");
    ajuster(ciment, depot, "10", "10", "CURRENT_DATE");
    ajuster(ciment, depot, "-20", "NULL", "CURRENT_DATE");
    assertThat(valeur(ciment)).isEqualTo("-100.00");
    ajuster(ciment, depot, "5", "20", "CURRENT_DATE");
    assertThat(valeur(ciment)).as("−5 au coût moyen de 10").isEqualTo("-50.00");
    assertThat(grandLivre("311")).isEqualTo("-50.00");
    ajuster(ciment, depot, "15", "20", "CURRENT_DATE");
    assertThat(texte("SELECT quantity_on_hand::text || ' ' || average_cost::numeric(10,2) || ' ' || stock_value FROM items WHERE id = '" + ciment + "'"))
        .isEqualTo("10.00 20.00 200.00");
    assertThat(grandLivre("311")).isEqualTo("200.00");
    assertThat(statut("CURRENT_DATE")).isEqualTo("pass");
  }

  @Test
  @DisplayName("concordance par compte et à une date passée ; deux écarts opposés ne se compensent pas")
  void concordanceParCompteEtDate() throws Exception {
    String pompe = article("POMPE-A");
    ajuster(pompe, depot, "10", "1000", "CURRENT_DATE - 3");
    ajuster(pompe, transit, "4", "1000", "CURRENT_DATE - 2");
    ajuster(pompe, depot, "-3", "NULL", "CURRENT_DATE");
    assertThat(comptes("CURRENT_DATE")).isEqualTo("311 7000.00/7000.00 | 381 4000.00/4000.00");
    assertThat(comptes("CURRENT_DATE - 1")).isEqualTo("311 10000.00/10000.00 | 381 4000.00/4000.00");
    assertThat(comptes("CURRENT_DATE - 3")).isEqualTo("311 10000.00/10000.00 | 381 0.00/0.00");
    assertThat(statut("CURRENT_DATE - 1")).isEqualTo("pass");

    // Écriture passée à la main de 381 vers 311 : le total reste juste, chaque compte est faux.
    owner("WITH e AS (INSERT INTO journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + societe
        + "', 'OD-MAIN', CURRENT_DATE, 'Virement manuel', 'manual', 'draft', '" + utilisateur + "') RETURNING id)"
        + " INSERT INTO journal_lines (entry_id, account_id, debit, credit) SELECT e.id, g.id, CASE g.code WHEN '311' THEN 500 ELSE 0 END,"
        + " CASE g.code WHEN '381' THEN 500 ELSE 0 END FROM e, gl_accounts g WHERE g.tenant_id = '" + societe + "' AND g.code IN ('311', '381')");
    owner("UPDATE journal_entries SET status = 'posted' WHERE tenant_id = '" + societe + "' AND entry_number = 'OD-MAIN'");
    assertThat(statut("CURRENT_DATE")).isEqualTo("warning");
    assertThat(asUser("SELECT detail FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'STK'")).contains("311 -500.00", "381 500.00");
    assertThat(asUser("SELECT string_agg(code || ' ' || other_entries || ' ' || other_amount, ' | ' ORDER BY code) FROM stock_account_reconciliation(CURRENT_DATE)"))
        .as("l'écriture hors module est comptée").isEqualTo("311 1 500.00 | 381 1 -500.00");
  }

  @Test
  @DisplayName("changement de régime : refusé en direct, passé avec l'écriture de régularisation")
  void changementDeRegime() throws Exception {
    owner("UPDATE inventory_settings SET auto_je_on_movement = false WHERE tenant_id = '" + societe + "'");
    String fer = article("FER-12");
    ajuster(fer, depot, "50", "1000", "CURRENT_DATE - 1");
    assertThat(grandLivre("311")).as("intermittent : aucune écriture").isEqualTo("0");

    assertThatThrownBy(() -> asUser("UPDATE inventory_settings SET auto_je_on_movement = true WHERE tenant_id = '" + societe + "' RETURNING 1"))
        .hasMessageContaining("régularisation");
    assertThatThrownBy(() -> asUser("SELECT set_stock_accounting_mode(true, CURRENT_DATE - 2, 'Trop tôt')")).hasMessageContaining("dernier mouvement");
    assertThatThrownBy(() -> asUser("SELECT set_stock_accounting_mode(true, CURRENT_DATE, ' ')")).hasMessageContaining("motif");

    assertThat(asUser("SELECT (preview_stock_accounting_mode(true, CURRENT_DATE)->>'total')")).isEqualTo("50000.00");
    assertThat(grandLivre("311")).as("l'aperçu n'écrit rien").isEqualTo("0");
    asUser("SELECT set_stock_accounting_mode(true, CURRENT_DATE, 'Suivi permanent décidé')::text");
    assertThat(grandLivre("311")).isEqualTo("50000.00");
    assertThat(grandLivre("6031")).isEqualTo("-50000.00");
    assertThat(statut("CURRENT_DATE")).isEqualTo("pass");
    assertThat(statut("CURRENT_DATE - 1")).as("la veille, le régime était intermittent").isEqualTo("info");
    assertThatThrownBy(() -> asUser("SELECT set_stock_accounting_mode(true, CURRENT_DATE, 'Encore')")).hasMessageContaining("déjà en vigueur");

    // Retour en intermittent : le compte garde la valeur du jour, sans écriture.
    assertThat(asUser("SELECT set_stock_accounting_mode(false, CURRENT_DATE, 'Retour')->>'entry_id'")).isNull();
    assertThat(grandLivre("311")).isEqualTo("50000.00");

    utilisateur = UUID.randomUUID().toString();
    owner("INSERT INTO auth.users (id) VALUES ('" + utilisateur + "'); INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + utilisateur
        + "', '" + societe + "', 'Magasinier') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    PostgresFixture.grantRoles(DATABASE, utilisateur, "inventory_clerk", societe);
    assertThatThrownBy(() -> asUser("SELECT set_stock_accounting_mode(true, CURRENT_DATE, 'Sans droit')")).hasMessageContaining("Droit insuffisant");
  }

  private String article(String code) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name, item_type) VALUES ('" + id + "', '" + societe + "', '" + code + "', '" + code + "', 'stock')");
    return id;
  }

  private void ajuster(String article, String entrepot, String quantite, String cout, String date) throws SQLException {
    asUser("SELECT create_stock_adjustment('" + article + "', '" + entrepot + "', " + quantite + ", " + cout + ", " + date + ", 'Régularisation d''inventaire')::text");
  }

  private String valeur(String article) {
    return texte("SELECT stock_value::text FROM items WHERE id = '" + article + "'");
  }

  private String grandLivre(String compte) {
    return texte("SELECT coalesce(sum(l.debit - l.credit), 0)::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id"
        + " JOIN gl_accounts g ON g.id = l.account_id WHERE e.tenant_id = '" + societe + "' AND e.status = 'posted' AND g.code = '" + compte + "'");
  }

  private String statut(String date) throws SQLException {
    return asUser("SELECT status FROM gl_subledger_reconciliation(" + date + ") WHERE area = 'STK'");
  }

  private String comptes(String date) throws SQLException {
    return asUser("SELECT string_agg(code || ' ' || stock_value::numeric(18,2) || '/' || ledger::numeric(18,2), ' | ' ORDER BY code)"
        + " FROM stock_account_reconciliation(" + date + ")");
  }

  // ─── Outils ───

  private String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(
            PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + utilisateur + "\",\"role\":\"authenticated\"}");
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
