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
 * V571 — reprise du stock de départ par fichier (audit 74, lot B) : contrôle sans enregistrement, tout ou rien, jamais au résultat,
 * concordance par compte, rejouable, annulable tant que rien n'a bougé.
 */
@SpringBootTest
class RepriseStocksIT {

  private static final String DATABASE = "qerp_it_reprise_stock";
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
        + " ON CONFLICT (tenant_id) DO UPDATE SET negative_stock_allowed = true, auto_je_on_movement = true");
  }

  @Test
  @DisplayName("sans contrepartie : la valeur vient des soldes d'ouverture, aucune écriture, et l'aperçu n'enregistre rien")
  void sansContrepartie() throws Exception {
    article("CIM-50", "none");
    article("FER-12", "none");
    soldeOuverture("311", "250000", "101");
    String fichier = "[{\"line\":2,\"item\":\"cim-50\",\"warehouse\":\"DEP\",\"quantity\":\"40\",\"unit_cost\":\"5000\"},"
        + "{\"line\":3,\"item\":\"FER-12\",\"warehouse\":\"Dépôt principal\",\"quantity\":\"10\",\"value\":\"50000\"}]";
    assertThat(lire("preview", fichier, "->>'total'")).isEqualTo("250000.00");
    assertThat(lire("preview", fichier, "->>'concordant'")).isEqualTo("true");
    assertThat(mouvements()).as("l'aperçu n'enregistre rien").isEqualTo("0");

    assertThat(lire("import", fichier, "->>'lines'")).isEqualTo("2");
    assertThat(stock("CIM-50")).isEqualTo("40.00 5000.00 200000.00");
    assertThat(stock("FER-12")).isEqualTo("10.00 5000.00 50000.00");
    assertThat(texte("SELECT count(*)::text FROM journal_entries WHERE tenant_id = '" + societe + "' AND source <> 'opening_balance'")).isEqualTo("0");
    assertThat(grandLivre("311")).isEqualTo("250000.00");
    assertThat(grandLivre("6031")).as("rien au résultat").isEqualTo("0");
    assertThat(asUser("SELECT status FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'STK'")).isEqualTo("pass");

    // Rejouer le même fichier ne double rien ; une ligne différente est refusée avec le nom du lot.
    assertThat(lire("import", fichier, "->>'skipped'")).isEqualTo("2");
    assertThat(mouvements()).isEqualTo("2");
    assertThat(lire("preview", fichier.replace("\"40\"", "\"41\""), "->'anomalies'->0->>'message'")).contains("déjà repris", "REPS-");
  }

  @Test
  @DisplayName("avec contrepartie : une seule écriture de bilan, par compte de stock ; l'annulation la retire")
  void avecContrepartie() throws Exception {
    article("CIM-50", "none");
    assertThatThrownBy(() -> reglage("opening_counterpart_account_id = (SELECT id FROM gl_accounts WHERE tenant_id = '" + societe + "' AND code = '601')"))
        .hasMessageContaining("compte de résultat");
    assertThatThrownBy(() -> reglage("opening_counterpart_account_id = (SELECT id FROM gl_accounts WHERE tenant_id = '" + societe + "' AND code = '311')"))
        .hasMessageContaining("compte de stock");
    compteCapital();
    reglage("opening_counterpart_account_id = (SELECT id FROM gl_accounts WHERE tenant_id = '" + societe + "' AND code = '101')");
    String fichier = "[{\"item\":\"CIM-50\",\"warehouse\":\"DEP\",\"quantity\":\"40\",\"unit_cost\":\"5000\"},"
        + "{\"item\":\"CIM-50\",\"warehouse\":\"CONSO\",\"quantity\":\"10\",\"unit_cost\":\"6000\"}]";
    String lot = lire("import", fichier, "->>'batch_id'");
    // Un seul coût moyen par article (260 000 / 50 = 5 200) : le partage entre 311 et 381 le suit.
    assertThat(lire("preview", fichier, "->>'skipped'")).isEqualTo("2");
    assertThat(grandLivre("311") + " " + grandLivre("381") + " " + grandLivre("101")).isEqualTo("208000.00 52000.00 -260000.00");
    assertThat(texte("SELECT count(*)::text FROM journal_entries WHERE tenant_id = '" + societe + "'")).as("une écriture pour tout le lot").isEqualTo("1");
    assertThat(asUser("SELECT status FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'STK'")).isEqualTo("pass");
    assertThatThrownBy(() -> asUser("SELECT reverse_journal_entry((SELECT journal_entry_id FROM stock_opening_batches WHERE id = '" + lot
        + "'), CURRENT_DATE, 'Depuis le GL')::text")).hasMessageContaining("reprise du stock de départ");

    assertThatThrownBy(() -> asUser("SELECT cancel_stock_opening_batch('" + lot + "', ' ')::text")).hasMessageContaining("Motif");
    asUser("SELECT cancel_stock_opening_batch('" + lot + "', 'Mauvais dépôt')::text");
    assertThat(stock("CIM-50")).startsWith("0.00 ").endsWith(" 0.00");
    assertThat(new java.math.BigDecimal(grandLivre("311"))).isZero();
    assertThat(new java.math.BigDecimal(grandLivre("101"))).isZero();
    assertThat(asUser("SELECT status FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'STK'")).isEqualTo("pass");
    assertThat(asUser("SELECT sum(other_entries)::text FROM stock_account_reconciliation(CURRENT_DATE)")).as("l'annulation vient des Stocks").isEqualTo("0");
    assertThatThrownBy(() -> asUser("SELECT reverse_journal_entry((SELECT cancel_entry_id FROM stock_opening_batches WHERE id = '" + lot
        + "'), CURRENT_DATE, 'Depuis le GL')::text")).hasMessageContaining("annulation d'une reprise");
    // Lot annulé : le fichier corrigé passe.
    assertThat(lire("import", fichier, "->>'lines'")).isEqualTo("2");
    assertThatThrownBy(() -> asUser("SELECT cancel_stock_opening_batch('" + lot + "', 'Encore')::text")).hasMessageContaining("déjà annulé");
  }

  @Test
  @DisplayName("valeurs indivisibles, partagées entre deux comptes : l'écriture égale la valeur du stock au centime")
  void arrondis() throws Exception {
    article("VIS-6", "none");
    article("BOULON", "none");
    compteCapital();
    reglage("opening_counterpart_account_id = (SELECT id FROM gl_accounts WHERE tenant_id = '" + societe + "' AND code = '101')");
    String fichier = "[{\"item\":\"VIS-6\",\"warehouse\":\"DEP\",\"quantity\":\"30000\",\"value\":\"100000.01\"},"
        + "{\"item\":\"VIS-6\",\"warehouse\":\"CONSO\",\"quantity\":\"7777\",\"value\":\"33333.33\"},"
        + "{\"item\":\"BOULON\",\"warehouse\":\"CONSO\",\"quantity\":\"3\",\"value\":\"100\"}]";
    assertThat(lire("import", fichier, "->>'total'")).isEqualTo("133433.34");
    assertThat(grandLivre("101")).isEqualTo("-133433.34");
    assertThat(texte("SELECT sum(stock_value)::text FROM items WHERE tenant_id = '" + societe + "'")).isEqualTo("133433.34");
    assertThat(asUser("SELECT status FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'STK'")).isEqualTo("pass");
    assertThat(asUser("SELECT count(*)::text FROM stock_account_reconciliation(CURRENT_DATE) WHERE difference <> 0")).isEqualTo("0");
  }

  @Test
  @DisplayName("stock déjà dans les soldes d'ouverture : pas de seconde écriture ; contrôle bloquant : l'écart refuse la reprise")
  void doubleCompteEtBlocage() throws Exception {
    article("CIM-50", "none");
    soldeOuverture("311", "250000", "101");
    String fichier = "[{\"item\":\"CIM-50\",\"warehouse\":\"DEP\",\"quantity\":\"40\",\"unit_cost\":\"5000\"}]";
    reglage("opening_counterpart_account_id = (SELECT id FROM gl_accounts WHERE tenant_id = '" + societe + "' AND code = '101')");
    assertThatThrownBy(() -> lire("import", fichier, "->>'ok'")).hasMessageContaining("comptée deux fois");
    reglage("opening_counterpart_account_id = NULL, opening_concordance = 'block'");
    assertThat(lire("preview", fichier, "->'accounts'->0->>'gap'")).isEqualTo("-50000.00");
    assertThatThrownBy(() -> lire("import", fichier, "->>'ok'")).hasMessageContaining("ne concorde pas");
    assertThat(mouvements()).isEqualTo("0");
    reglage("opening_concordance = 'warn'");
    assertThat(lire("import", fichier, "->>'concordant'")).isEqualTo("false");
  }

  @Test
  @DisplayName("une ligne fausse refuse tout le fichier et chaque ligne dit quoi corriger")
  void anomalies() throws Exception {
    article("CIM-50", "none");
    article("LOT-A", "batch");
    String serie = article("MOT-1", "serial");
    owner("INSERT INTO items (tenant_id, code, name, item_type) VALUES ('" + societe + "', 'TRANSP', 'Transport', 'service')");
    asUser("SELECT create_stock_adjustment('" + serie + "', '" + depot + "', 1, 10, CURRENT_DATE, 'Trouvé')::text");
    String fichier = "[{\"line\":2,\"item\":\"INCONNU\",\"quantity\":\"1\",\"unit_cost\":\"1\"},"
        + "{\"line\":3,\"item\":\"TRANSP\",\"warehouse\":\"DEP\",\"quantity\":\"1\",\"unit_cost\":\"1\"},"
        + "{\"line\":4,\"item\":\"CIM-50\",\"warehouse\":\"NORD\",\"quantity\":\"1\",\"unit_cost\":\"1\"},"
        + "{\"line\":5,\"item\":\"CIM-50\",\"warehouse\":\"DEP\",\"quantity\":\"abc\",\"unit_cost\":\"1\"},"
        + "{\"line\":6,\"item\":\"CIM-50\",\"warehouse\":\"DEP\",\"quantity\":\"2\",\"unit_cost\":\"10\",\"value\":\"50\"},"
        + "{\"line\":7,\"item\":\"MOT-1\",\"warehouse\":\"DEP\",\"quantity\":\"1\",\"unit_cost\":\"1\"},"
        + "{\"line\":8,\"item\":\"CIM-50\",\"warehouse\":\"DEP\",\"quantity\":\"1\",\"unit_cost\":\"1\",\"batch\":\"L1\"},"
        + "{\"line\":9,\"item\":\"LOT-A\",\"warehouse\":\"DEP\",\"quantity\":\"1\",\"unit_cost\":\"1\",\"batch\":\"L1\",\"expiry_date\":\"2041-02-30\"},"
        + "{\"line\":10,\"item\":\"LOT-A\",\"warehouse\":\"DEP\",\"quantity\":\"5\",\"unit_cost\":\"1\",\"batch\":\"L2\"}]";
    assertThat(lire("import", fichier, "->>'ok'")).isEqualTo("false");
    assertThat(asUser("SELECT string_agg((a->>'line') || ' ' || (a->>'message'), ' | ') FROM jsonb_array_elements(" + appel("preview", fichier) + "->'anomalies') a"))
        .contains("2 Article « INCONNU » inconnu", "3 L'article TRANSP n'est pas géré en stock", "4 Dépôt « NORD » inconnu", "5 Quantité « abc » illisible",
            "6 Valeur 50 différente", "7 L'article MOT-1 a déjà du stock", "8 L'article CIM-50 n'est pas suivi par lot", "9 Date de péremption")
        .doesNotContain("10 ");
    assertThat(mouvements()).as("tout ou rien").isEqualTo("0");
  }

  @Test
  @DisplayName("lots et numéros de série repris, puis retirés par l'annulation ; un article qui a bougé bloque l'annulation")
  void lotsEtSeries() throws Exception {
    String engrais = article("ENG-A", "batch");
    article("MOT-1", "serial");
    String lot = lire("import", "[{\"item\":\"ENG-A\",\"warehouse\":\"DEP\",\"quantity\":\"12\",\"unit_cost\":\"800\",\"batch\":\"L2040\",\"expiry_date\":\"2041-06-30\"},"
        + "{\"item\":\"ENG-A\",\"warehouse\":\"DEP\",\"quantity\":\"8\",\"unit_cost\":\"900\",\"batch\":\"L2041\"},"
        + "{\"item\":\"MOT-1\",\"warehouse\":\"DEP\",\"quantity\":\"2\",\"unit_cost\":\"75000\",\"serials\":\"SN-001; SN-002\"}]", "->>'batch_id'");
    assertThat(texte("SELECT string_agg(k.batch_number || ' ' || z.quantity::numeric(9,0) || coalesce(' ' || k.expiry_date, ''), ' | ' ORDER BY k.batch_number)"
        + " FROM stock_movement_batches z JOIN stock_batches k ON k.id = z.batch_id WHERE z.tenant_id = '" + societe + "'")).isEqualTo("L2040 12 2041-06-30 | L2041 8");
    assertThat(texte("SELECT string_agg(serial_number, ',' ORDER BY serial_number) FROM stock_serials WHERE tenant_id = '" + societe + "'")).isEqualTo("SN-001,SN-002");
    asUser("SELECT cancel_stock_opening_batch('" + lot + "', 'À refaire')::text");
    assertThat(stock("ENG-A")).startsWith("0.00 ");
    assertThat(stock("MOT-1")).startsWith("0.00 ");

    // Sans numéro dans le fichier, la base crée le lot ; rejouer le même fichier ne refait rien.
    article("ENG-B", "batch");
    String sansLot = "[{\"item\":\"ENG-B\",\"warehouse\":\"DEP\",\"quantity\":\"5\",\"unit_cost\":\"700\"}]";
    assertThat(lire("import", sansLot, "->>'lines'")).isEqualTo("1");
    assertThat(lire("import", sansLot, "->>'skipped'")).isEqualTo("1");

    String second = lire("import", "[{\"item\":\"ENG-A\",\"warehouse\":\"DEP\",\"quantity\":\"12\",\"unit_cost\":\"800\",\"batch\":\"L2040\"}]", "->>'batch_id'");
    asUser("SELECT create_stock_adjustment('" + engrais + "', '" + depot + "', -2, NULL, CURRENT_DATE, 'Casse')::text");
    assertThatThrownBy(() -> asUser("SELECT cancel_stock_opening_batch('" + second + "', 'Trop tard')::text")).hasMessageContaining("ont bougé", "ENG-A");
  }

  @Test
  @DisplayName("droit exigé, table en lecture seule, autre société invisible, reprise hors des consommations")
  void droitsEtIsolation() throws Exception {
    article("CIM-50", "none");
    String fichier = "[{\"item\":\"CIM-50\",\"warehouse\":\"DEP\",\"quantity\":\"40\",\"unit_cost\":\"5000\"}]";
    String lot = lire("import", fichier, "->>'batch_id'");
    asUser("SELECT cancel_stock_opening_batch('" + lot + "', 'Erreur de fichier')::text");
    assertThat(asUser("SELECT coalesce(sum(cogs_12m), 0)::numeric(9,2)::text FROM inventory_turnover_view")).as("annuler une reprise n'est pas consommer").isEqualTo("0.00");
    assertThatThrownBy(() -> asUser("UPDATE stock_opening_batches SET total_value = 1 RETURNING 1")).hasMessageContaining("permission");
    String autre = UUID.randomUUID().toString();
    owner("INSERT INTO tenants (id, name) VALUES ('" + autre + "', 'Autre société')");
    PostgresFixture.completeCompanyFixture(DATABASE, autre);
    utilisateur = UUID.randomUUID().toString();
    owner("INSERT INTO auth.users (id) VALUES ('" + utilisateur + "'); INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + utilisateur
        + "', '" + autre + "', 'Voisin') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    PostgresFixture.grantRoles(DATABASE, utilisateur, "admin", autre);
    assertThat(asUser("SELECT count(*)::text FROM stock_opening_batches")).isEqualTo("0");
    assertThatThrownBy(() -> asUser("SELECT cancel_stock_opening_batch('" + lot + "', 'Pas à moi')::text")).hasMessageContaining("introuvable");
    utilisateur = UUID.randomUUID().toString();
    owner("INSERT INTO auth.users (id) VALUES ('" + utilisateur + "'); INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + utilisateur
        + "', '" + societe + "', 'Magasinier') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    PostgresFixture.grantRoles(DATABASE, utilisateur, "inventory_clerk", societe);
    assertThatThrownBy(() -> lire("preview", fichier, "->>'ok'")).hasMessageContaining("Droit insuffisant");
  }

  private String article(String code, String suivi) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name, item_type, tracking_mode) VALUES ('" + id + "', '" + societe + "', '" + code + "', '" + code
        + "', 'stock', '" + suivi + "')");
    return id;
  }

  private void compteCapital() {
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) SELECT '" + societe + "', '101', 'Capital social', 'equity'"
        + " WHERE NOT EXISTS (SELECT 1 FROM gl_accounts WHERE tenant_id = '" + societe + "' AND code = '101')");
  }

  private void soldeOuverture(String compte, String montant, String contre) {
    compteCapital();
    owner("WITH e AS (INSERT INTO journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + societe
        + "', 'OUVERTURE', CURRENT_DATE, 'Soldes d''ouverture', 'opening_balance', 'draft', '" + utilisateur + "') RETURNING id)"
        + " INSERT INTO journal_lines (entry_id, account_id, debit, credit) SELECT e.id, g.id, CASE g.code WHEN '" + compte + "' THEN " + montant
        + " ELSE 0 END, CASE g.code WHEN '" + contre + "' THEN " + montant + " ELSE 0 END FROM e, gl_accounts g WHERE g.tenant_id = '" + societe
        + "' AND g.code IN ('" + compte + "', '" + contre + "')");
    owner("UPDATE journal_entries SET status = 'posted' WHERE tenant_id = '" + societe + "' AND entry_number = 'OUVERTURE'");
  }

  private void reglage(String valeurs) throws SQLException {
    asUser("UPDATE inventory_settings SET " + valeurs + " WHERE tenant_id = '" + societe + "' RETURNING 1");
  }

  private static String appel(String action, String fichier) {
    return action + "_stock_opening(CURRENT_DATE, 'stock.xlsx', '" + fichier.replace("'", "''") + "'::jsonb)";
  }

  private String lire(String action, String fichier, String chemin) throws SQLException {
    return asUser("SELECT " + appel(action, fichier) + chemin);
  }

  private String stock(String code) {
    return texte("SELECT quantity_on_hand::text || ' ' || average_cost::numeric(18,2) || ' ' || stock_value FROM items WHERE tenant_id = '" + societe + "' AND code = '" + code + "'");
  }

  private String mouvements() {
    return texte("SELECT count(*)::text FROM stock_movements WHERE tenant_id = '" + societe + "' AND movement_type = 'opening'");
  }

  private String grandLivre(String compte) {
    return texte("SELECT coalesce(sum(l.debit - l.credit), 0)::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id"
        + " JOIN gl_accounts g ON g.id = l.account_id WHERE e.tenant_id = '" + societe + "' AND e.status IN ('posted', 'reversed') AND g.code = '" + compte + "'");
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
