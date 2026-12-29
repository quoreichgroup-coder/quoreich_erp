package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Random;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V573 (audit 74, lot D) : part du stock en route suivie, écriture de clôture en intermittent, dépréciation. */
@SpringBootTest
class ClotureComptableStockIT {

  private static final String DATABASE = "qerp_it_cloture_stock";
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
    owner("INSERT INTO tenants (id, name) VALUES ('" + societe + "', 'Quincaillerie " + societe.substring(0, 6) + "');"
        + "INSERT INTO auth.users (id) VALUES ('" + utilisateur + "');"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + utilisateur + "', '" + societe + "', 'Responsable stock')"
        + " ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id;"
        + "INSERT INTO warehouses (id, tenant_id, code, name) VALUES ('" + depot + "', '" + societe + "', 'DEP', 'Dépôt principal');"
        + "INSERT INTO warehouses (id, tenant_id, code, name, kind) VALUES ('" + transit + "', '" + societe + "', 'CONSO', 'Consolidation', 'consolidation')");
    PostgresFixture.completeCompanyFixture(DATABASE, societe);
    PostgresFixture.applySyscohada(DATABASE, societe);
    PostgresFixture.grantRoles(DATABASE, utilisateur, "admin", societe);
    owner("INSERT INTO inventory_settings (tenant_id, negative_stock_allowed) VALUES ('" + societe + "', true)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET negative_stock_allowed = true, auto_je_on_movement = true, valuation_method = 'FIFO'");
    owner("UPDATE inventory_settings SET valuation_method = 'FIFO' WHERE tenant_id = '" + societe + "'");
  }

  private static final int AN = java.time.LocalDate.now().getYear() - 1;
  private static final String FIN = AN + "-12";

  @Test
  @DisplayName("311 et 381 égaux au grand livre après chaque opération, en coût moyen et en FIFO, avec du stock négatif")
  void chaqueCompteAChaqueInstant() throws Exception {
    String cmp = article("HASARD-C"), fifo = article("HASARD-F");
    owner("UPDATE items SET valuation_method = 'FIFO' WHERE id = '" + fifo + "'; UPDATE items SET valuation_method = 'CMP' WHERE id = '" + cmp + "'");
    Random hasard = new Random(573);
    for (int n = 0; n < 160; n++) {
      if (n == 80) owner("UPDATE inventory_settings SET negative_stock_allowed = true WHERE tenant_id = '" + societe + "'");
      else if (n == 0) owner("UPDATE inventory_settings SET negative_stock_allowed = false WHERE tenant_id = '" + societe + "'");
      String article = n % 2 == 0 ? cmp : fifo, lieu = hasard.nextBoolean() ? depot : transit, autre = lieu.equals(depot) ? transit : depot;
      BigDecimal quantite = BigDecimal.valueOf(1 + hasard.nextInt(4000), 2);
      try {
        switch (hasard.nextInt(5)) {
          case 0, 1 -> bouger(article, lieu, quantite.toString(), BigDecimal.valueOf(1 + hasard.nextInt(900000), 3).toString());
          case 2, 3 -> bouger(article, lieu, "-" + quantite, null);
          default -> asUser("SELECT transfer_stock('" + article + "', '" + lieu + "', '" + autre + "', " + quantite + ", NULL)::text");
        }
      } catch (SQLException e) {
        assertThat(e.getMessage()).containsAnyOf("Stock insuffisant", "couches de stock incomplet");
      }
      assertThat(ecarts()).as("après l'opération " + n).isEqualTo("311 0.00 | 381 0.00");
    }
    concordant();
  }

  @Test
  @DisplayName("T19 : deux coûts dans deux dépôts, chaque compte garde le sien et se vide avec son stock")
  void deuxCouts() throws Exception {
    String pompe = article("POMPE");
    owner("UPDATE items SET valuation_method = 'CMP' WHERE id = '" + pompe + "'");
    bouger(pompe, transit, "10", "100");
    bouger(pompe, depot, "20", "200");
    assertThat(grandLivre("381") + " " + grandLivre("311")).isEqualTo("1000.00 4000.00");
    concordant();
    bouger(pompe, transit, "-4", null);
    assertThat(grandLivre("381")).as("6 restent à 100").isEqualTo("600.00");
    assertThat(grandLivre("6031")).as("la sortie garde le coût moyen de la société : 4 x 166,6667").isEqualTo("-4333.33");
    concordant();
    asUser("SELECT transfer_stock('" + pompe + "', '" + transit + "', '" + depot + "', 6, NULL)::text");
    assertThat(grandLivre("381")).isEqualTo("0.00");
    concordant();
    assertThatThrownBy(() -> asUser("UPDATE items SET transit_value = 5 WHERE id = '" + pompe + "' RETURNING 1")).hasMessageContaining("calculée");
  }

  @Test
  @DisplayName("article déjà en stock avant V573 : la part montrée est reprise, sans écriture")
  void articleAncien() throws Exception {
    String tube = article("TUBE");
    bouger(tube, transit, "10", "100");
    bouger(tube, depot, "10", "100");
    owner("UPDATE items SET transit_value = NULL WHERE id = '" + tube + "'");
    concordant();
    bouger(tube, transit, "-10", null);
    assertThat(grandLivre("381") + " " + grandLivre("311")).isEqualTo("0.00 1000.00");
    concordant();
  }

  @Test
  @DisplayName("intermittent : stock initial annulé, stock final constaté, exercice bloqué sans l'écriture")
  void clotureIntermittente() throws Exception {
    owner("UPDATE inventory_settings SET auto_je_on_movement = false, closing_entry_control = 'block' WHERE tenant_id = '" + societe + "'");
    String exercice = asUser("SELECT create_fiscal_year('" + AN + "-01-01', '" + AN + "-12-31')::text");
    asUser("SELECT open_fiscal_year('" + exercice + "')::text");
    String fer = article("FER");
    entree(fer, "50", "1000", AN + "-03-10");
    assertThatThrownBy(() -> asUser("SELECT post_stock_closing_entry('" + FIN + "')::text")).hasMessageContaining("Clôturez d'abord le stock");
    fermerStock(1, 6);
    asUser("SELECT post_stock_closing_entry('" + AN + "-06')::text");
    assertThat(grandLivre("311") + " " + grandLivre("6031")).isEqualTo("50000.00 -50000.00");
    entree(fer, "10", "1300", AN + "-09-10");
    fermerStock(7, 12);
    assertThat(asUser("SELECT x->>'opening' || ' ' || (x->>'closing') || ' ' || (x->>'variation') || ' ' || (x->>'frozen') FROM preview_stock_closing_entry('" + FIN + "') x"))
        .isEqualTo("50000.00 63000.00 13000.00 63000.00");
    assertThat(grandLivre("311")).as("l'aperçu n'écrit rien").isEqualTo("50000.00");
    fermerToutSauf("GL");
    assertThat(asUser("SELECT fiscal_year_close_preview('" + exercice + "')->>'stock_entry_missing'")).isEqualTo("block");
    owner("INSERT INTO period_locks (tenant_id, period, module, status) SELECT tenant_id, code, 'GL', 'closed' FROM fiscal_periods WHERE tenant_id = '" + societe + "' ON CONFLICT DO NOTHING");
    assertThatThrownBy(() -> asUser("SELECT close_fiscal_year('" + exercice + "')::text")).hasMessageContaining("sans écriture de stock");
    owner("DELETE FROM period_locks WHERE tenant_id = '" + societe + "' AND module = 'GL'");

    asUser("SELECT post_stock_closing_entry('" + FIN + "')::text");
    assertThat(grandLivre("311") + " " + grandLivre("6031")).isEqualTo("63000.00 -63000.00");
    assertThat(texte("SELECT string_agg(g.code || ' ' || l.debit || '/' || l.credit, ' | ' ORDER BY l.debit + l.credit, g.code) FROM journal_lines l JOIN gl_accounts g ON g.id = l.account_id"
        + " WHERE l.entry_id = (SELECT journal_entry_id FROM stock_regularisations WHERE tenant_id = '" + societe + "' AND effective_date = '" + AN + "-12-31')"))
        .isEqualTo("311 0.00/50000.00 | 6031 50000.00/0.00 | 311 63000.00/0.00 | 6031 0.00/63000.00");
    assertThatThrownBy(() -> asUser("SELECT post_stock_closing_entry('" + FIN + "')::text")).hasMessageContaining("Rien à passer");
    assertThatThrownBy(() -> asUser("SELECT post_stock_closing_entry('" + AN + "-03')::text")).hasMessageContaining("Une régularisation");
    owner("INSERT INTO period_locks (tenant_id, period, module, status) SELECT tenant_id, code, 'GL', 'closed' FROM fiscal_periods WHERE tenant_id = '" + societe + "' ON CONFLICT DO NOTHING");
    assertThat(asUser("SELECT coalesce(fiscal_year_close_preview('" + exercice + "')->>'stock_entry_missing', 'rien')")).isEqualTo("rien");
    asUser("SELECT close_fiscal_year('" + exercice + "')::text");
    assertThat(texte("SELECT result_amount::text FROM fiscal_years WHERE id = '" + exercice + "'")).isEqualTo("63000.00");
  }

  @Test
  @DisplayName("inventaire permanent : pas d'écriture de clôture ; droit exigé")
  void refus() throws Exception {
    entree(article("SAC"), "5", "10", AN + "-12-02");
    asUser("SELECT close_inventory_period('" + FIN + "')::text");
    assertThatThrownBy(() -> asUser("SELECT post_stock_closing_entry('" + FIN + "')::text")).hasMessageContaining("Inventaire permanent");
    String admin = utilisateur;
    utilisateur = UUID.randomUUID().toString();
    owner("INSERT INTO auth.users (id) VALUES ('" + utilisateur + "'); INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + utilisateur + "', '" + societe + "', 'Lecteur')"
        + " ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    PostgresFixture.grantRoles(DATABASE, utilisateur, "viewer", societe);
    for (String appel : new String[] {"preview_stock_closing_entry('" + FIN + "')", "post_stock_writedown('" + FIN + "')", "save_item_realisable_values('[]', CURRENT_DATE, 'x')"})
      assertThatThrownBy(() -> asUser("SELECT " + appel + "::text")).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> asUser("INSERT INTO stock_writedown_runs (tenant_id, period, effective_date, required, increase, decrease) VALUES ('" + societe + "', 'x', now(), 0, 0, 0) RETURNING 1"))
        .hasMessageContaining("permission denied");
    utilisateur = admin;
  }

  @Test
  @DisplayName("dépréciation : dotation, ajustement par reprise, stock sorti, prix de vente moins frais")
  void depreciation() throws Exception {
    comptes();
    String peinture = article("PEINT"), colle = article("COLLE"), vis = article("VIS");
    entree(peinture, "100", "50", AN + "-10-05");
    entree(colle, "10", "30", AN + "-10-05");
    entree(vis, "10", "7", AN + "-10-05");
    asUser("SELECT close_inventory_period('" + AN + "-10')::text");
    asUser("SELECT save_item_realisable_values('[{\"item_id\":\"" + peinture + "\",\"unit_value\":42.5},{\"item_id\":\"" + colle + "\",\"unit_value\":40}]', '" + AN + "-10-31', 'Offre écrite')::text");
    assertThat(depreciation(AN + "-10")).as("la colle vaut plus que son coût, la vis n'est pas évaluée").isEqualTo("750.00 750.00 0");
    assertThat(solde("391")).isEqualTo("0");
    asUser("SELECT post_stock_writedown('" + AN + "-10')::text");
    assertThat(solde("391") + " " + solde("659") + " " + solde("759")).isEqualTo("-750.00 750.00 0");
    assertThatThrownBy(() -> asUser("SELECT post_stock_writedown('" + AN + "-10')::text")).hasMessageContaining("à jour");

    // Mois suivant : 60 vendus, la valeur remonte, la colle baisse.
    owner("INSERT INTO stock_movements (tenant_id, item_id, warehouse_id, movement_type, quantity, unit_cost, movement_date, status, created_by) VALUES ('" + societe + "', '" + peinture
        + "', '" + depot + "', 'adjustment', -60, 50, '" + AN + "-11-03', 'posted', '" + utilisateur + "')");
    asUser("SELECT close_inventory_period('" + AN + "-11')::text");
    asUser("SELECT save_item_realisable_values('[{\"item_id\":\"" + peinture + "\",\"unit_value\":45},{\"item_id\":\"" + colle + "\",\"unit_value\":25}]', '" + AN + "-11-30', 'Tarif revu')::text");
    assertThat(depreciation(AN + "-11")).isEqualTo("250.00 50.00 550.00");
    asUser("SELECT post_stock_writedown('" + AN + "-11')::text");
    assertThat(solde("391") + " " + solde("659") + " " + solde("759")).isEqualTo("-250.00 800.00 -550.00");
    assertThatThrownBy(() -> asUser("SELECT post_stock_writedown('" + AN + "-10')::text")).hasMessageContaining("déjà ajustée");

    // Valeur retirée et prix de vente : 10 vis à 7, prix 8 moins 25 %, soit 6.
    owner("UPDATE inventory_settings SET realisable_basis = 'selling_price', realisable_selling_cost_pct = 25 WHERE tenant_id = '" + societe + "';"
        + " UPDATE items SET selling_price = 8 WHERE id = '" + vis + "'");
    asUser("SELECT save_item_realisable_values('[{\"item_id\":\"" + colle + "\",\"unit_value\":null}]', '" + AN + "-12-31', 'Plus de motif')::text");
    asUser("SELECT close_inventory_period('" + FIN + "')::text");
    assertThat(depreciation(FIN)).as("peinture 200, vis 10, colle reprise").isEqualTo("210.00 10.00 50.00");
    asUser("SELECT post_stock_writedown('" + FIN + "')::text");
    assertThat(solde("391")).isEqualTo("-210.00");
    assertThat(grandLivre("311")).as("la valeur du stock ne change pas").isEqualTo("2370.00");
    concordant();
    String ecriture = texte("SELECT journal_entry_id::text FROM stock_writedown_runs WHERE tenant_id = '" + societe + "' ORDER BY seq DESC LIMIT 1");
    assertThatThrownBy(() -> asUser("SELECT reverse_journal_entry('" + ecriture + "', CURRENT_DATE, 'Essai')::text")).hasMessageContaining("dépréciation des stocks");
  }

  @Test
  @DisplayName("dépréciation sans compte choisi : refus qui nomme le compte, solde inexpliqué montré")
  void depreciationSansCompte() throws Exception {
    String gaz = article("GAZ");
    entree(gaz, "10", "10", AN + "-12-02");
    asUser("SELECT close_inventory_period('" + FIN + "')::text");
    asUser("SELECT save_item_realisable_values('[{\"item_id\":\"" + gaz + "\",\"unit_value\":4}]', '" + AN + "-12-31', 'Périmé')::text");
    assertThat(asUser("SELECT jsonb_array_length(preview_stock_writedown('" + FIN + "')->'missing_accounts')::text")).isEqualTo("3");
    assertThatThrownBy(() -> asUser("SELECT post_stock_writedown('" + FIN + "')::text")).hasMessageContaining("épréciation des stocks");
    comptes();
    owner("WITH e AS (INSERT INTO journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + societe
        + "', 'OD-39', '" + AN + "-06-30', 'Reprise', 'manual', 'draft', '" + utilisateur + "') RETURNING id) INSERT INTO journal_lines (entry_id, account_id, debit, credit)"
        + " SELECT e.id, g.id, CASE g.code WHEN '659' THEN 25 ELSE 0 END, CASE g.code WHEN '391' THEN 25 ELSE 0 END FROM e, gl_accounts g WHERE g.tenant_id = '" + societe + "' AND g.code IN ('391', '659')");
    owner("UPDATE journal_entries SET status = 'posted' WHERE tenant_id = '" + societe + "' AND entry_number = 'OD-39'");
    assertThat(asUser("SELECT preview_stock_writedown('" + FIN + "')->>'unexplained'")).isEqualTo("25.00");
    asUser("SELECT post_stock_writedown('" + FIN + "')::text");
    assertThat(solde("391")).isEqualTo("-85.00");
  }

  private String depreciation(String periode) throws SQLException {
    return asUser("SELECT x->>'required' || ' ' || (x->>'increase') || ' ' || (x->>'decrease') FROM preview_stock_writedown('" + periode + "') x");
  }

  private String solde(String compte) {
    return grandLivre(compte);
  }

  private String ecarts() throws SQLException {
    return asUser("SELECT string_agg(code || ' ' || round(difference, 2), ' | ' ORDER BY code) FROM stock_account_reconciliation(CURRENT_DATE)");
  }

  private void entree(String article, String quantite, String cout, String date) {
    owner("INSERT INTO stock_movements (tenant_id, item_id, warehouse_id, movement_type, quantity, unit_cost, movement_date, status, created_by) VALUES ('" + societe + "', '" + article
        + "', '" + depot + "', 'adjustment', " + quantite + ", " + cout + ", '" + date + "', 'posted', '" + utilisateur + "')");
  }

  private void fermerStock(int de, int a) throws SQLException {
    for (int m = de; m <= a; m++) asUser("SELECT close_inventory_period('" + AN + "-" + String.format("%02d", m) + "')::text");
  }

  private void fermerToutSauf(String module) {
    owner("INSERT INTO period_locks (tenant_id, period, module, status) SELECT p.tenant_id, p.code, m.code, 'closed' FROM fiscal_periods p, fiscal_modules m WHERE p.tenant_id = '" + societe
        + "' AND m.code <> '" + module + "' ON CONFLICT DO NOTHING");
  }

  private void comptes() {
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) SELECT '" + societe + "', x.* FROM (VALUES ('391', 'Dépréciation marchandises', 'asset'),"
        + " ('659', 'Dotation', 'expense'), ('759', 'Reprise', 'revenue')) x(c, n, t) WHERE NOT EXISTS (SELECT 1 FROM gl_accounts g WHERE g.tenant_id = '" + societe + "' AND g.code = x.c);"
        + " INSERT INTO tenant_posting_accounts (tenant_id, role_code, gl_account_id) SELECT '" + societe + "', x.r, g.id FROM (VALUES ('STOCK_WRITEDOWN', '391'),"
        + " ('STOCK_WRITEDOWN_EXPENSE', '659'), ('STOCK_WRITEDOWN_INCOME', '759')) x(r, c) JOIN gl_accounts g ON g.tenant_id = '" + societe + "' AND g.code = x.c");
  }

  private String article(String code) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name, item_type) VALUES ('" + id + "', '" + societe + "', '" + code + "', '" + code + "', 'stock')");
    return id;
  }

  private void bouger(String article, String lieu, String quantite, String cout) throws SQLException {
    asUser("SELECT create_stock_adjustment('" + article + "', '" + lieu + "', " + quantite + ", " + (cout == null ? "NULL" : cout) + ", CURRENT_DATE, 'Essai')::text");
  }

  private void concordant() throws SQLException {
    assertThat(asUser("SELECT status FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'STK'")).isEqualTo("pass");
  }

  private String grandLivre(String compte) {
    return texte("SELECT coalesce(sum(l.debit - l.credit), 0)::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id"
        + " JOIN gl_accounts g ON g.id = l.account_id WHERE e.tenant_id = '" + societe + "' AND e.status IN ('posted', 'reversed') AND g.code = '" + compte + "'");
  }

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

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }
}
