package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Savepoint;
import java.sql.Statement;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V690 à V695 (audit 85) : réceptions non facturées à la clôture, compte 408 soldé, frais d'import facturés, avoirs et
 * compléments, clôture d'un dossier, sections obligatoires, cours du jour de réception, écritures d'une pièce.
 * Chaque essai se déroule dans une transaction annulée à la fin.
 */
@SpringBootTest
class GrandLivreApprovisionnementIT {

  private static final String DATABASE = "qerp_it_gl_approvisionnement";
  private static final String T = "33333333-3333-3333-3333-333333333637";
  private static final String U = "cccccccc-0000-0000-0000-000000000637";
  private static final String F = "00000000-0000-0000-0000-0000000f0637";
  private static final String TR = "00000000-0000-0000-0000-0000000f1637";
  private static final String A = "00000000-0000-0000-0000-0000000a0637";
  private static final String B = "00000000-0000-0000-0000-0000000b0637";
  private static final String PO = "00000000-0000-0000-0000-0000000d0637";
  private static final String POT = "00000000-0000-0000-0000-0000000d1637";
  private static final String PLA = "00000000-0000-0000-0000-0000000c0637";
  private static final String PLB = "00000000-0000-0000-0000-0000000c1637";
  private static final String PLT = "00000000-0000-0000-0000-0000000c2637";
  private static final String GR = "00000000-0000-0000-0000-0000000e0637";
  private static final String WD = "00000000-0000-0000-0000-000000010637";
  private static final String FILE = "00000000-0000-0000-0000-000000020637";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  /** Société d'import avec 10 pompes à 1 000 et 5 moteurs à 2 000 reçus le 05/10/2026. */
  private static final class Essai implements AutoCloseable {
    private final Connection c;

    Essai(boolean grni) throws SQLException {
      PostgresFixture.loadReferenceDatasetOnce(DATABASE);
      if (PostgresFixture.countAsAdmin(DATABASE, "SELECT count(*) FROM tenants WHERE id = '" + T + "'") == 0) {
        PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO tenants (id, name) VALUES ('" + T + "', 'Comptoir du Sahel');"
            + "INSERT INTO auth.users (id) VALUES ('" + U + "'); INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + U + "', '" + T + "', 'Awa Ouédraogo')"
            + " ON CONFLICT (id) DO UPDATE SET tenant_id = excluded.tenant_id;");
        PostgresFixture.completeCompanyFixture(DATABASE, T);
        PostgresFixture.applySyscohada(DATABASE, T);
        PostgresFixture.grantRoles(DATABASE, U, "admin", T);
      }
      c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
      c.setAutoCommit(false);
      sql("INSERT INTO inventory_settings (tenant_id, auto_je_on_movement) VALUES ('" + T + "', true) ON CONFLICT (tenant_id) DO UPDATE SET auto_je_on_movement = true;"
          + "INSERT INTO procurement_settings (tenant_id, grni_on_receipt) VALUES ('" + T + "', " + grni + ") ON CONFLICT (tenant_id) DO UPDATE SET grni_on_receipt = " + grni + ";"
          + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + F + "', '" + T + "', 'Shenzhen Pumps'), ('" + TR + "', '" + T + "', 'Transit Express');"
          + "INSERT INTO warehouses (id, tenant_id, code, name) VALUES ('" + WD + "', '" + T + "', 'OUA', 'Dépôt Ouagadougou');"
          + "INSERT INTO items (id, tenant_id, code, name) VALUES ('" + A + "', '" + T + "', 'POMPE', 'Pompe'), ('" + B + "', '" + T + "', 'MOTEUR', 'Moteur');"
          + "INSERT INTO purchase_orders (id, tenant_id, po_number, supplier_id, order_date, status, created_by) VALUES ('" + PO + "', '" + T + "', 'PO-A', '" + F + "', '2026-09-01', 'approved', '" + U + "'),"
          + " ('" + POT + "', '" + T + "', 'PO-T', '" + TR + "', '2026-09-01', 'approved', '" + U + "');"
          + "INSERT INTO po_lines (id, po_id, item_id, description, quantity, unit_cost) VALUES ('" + PLA + "', '" + PO + "', '" + A + "', 'Pompe', 10, 1000), ('" + PLB + "', '" + PO + "', '" + B + "', 'Moteur', 5, 2000);"
          + "SELECT set_config('request.jwt.claims', '{\"sub\":\"" + U + "\",\"role\":\"authenticated\"}', true)");
      sql("INSERT INTO goods_receipts (id, tenant_id, gr_number, po_id, receipt_date, received_by, warehouse_id) VALUES ('" + GR + "', '" + T + "', 'GR-A', '" + PO + "', '2026-10-05', '" + U + "', '" + WD + "');"
          + "INSERT INTO gr_lines (gr_id, po_line_id, item_id, quantity_received) SELECT '" + GR + "', id, item_id, quantity FROM po_lines WHERE po_id = '" + PO + "';"
          + "UPDATE goods_receipts SET status = 'completed' WHERE id = '" + GR + "'");
    }

    void sql(String s) throws SQLException {
      try (Statement st = c.createStatement()) {
        st.execute(s);
      }
    }

    String val(String s) throws SQLException {
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(s)) {
        return rs.next() ? rs.getString(1) : null;
      }
    }

    void refus(String s, String motif) throws SQLException {
      Savepoint p = c.setSavepoint();
      assertThatThrownBy(() -> sql(s)).hasMessageContaining(motif);
      c.rollback(p);
    }

    /** Facture approuvée : [quantité, prix, ligne de commande]. */
    String facture(String fournisseur, String po, String numero, String date, Object[]... lignes) throws SQLException {
      String id = brouillon(fournisseur, po, numero, date, lignes);
      sql("UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + id + "'");
      return id;
    }

    String brouillon(String fournisseur, String po, String numero, String date, Object[]... lignes) throws SQLException {
      String id = val("INSERT INTO ap_invoices (tenant_id, supplier_id, po_id, invoice_number, invoice_date, due_date, subtotal, tax_amount, created_by) VALUES ('" + T + "', '" + fournisseur + "', '" + po
          + "', '" + numero + "', '" + date + "', '" + date + "', 0, 0, '" + U + "') RETURNING id::text");
      int n = 1;
      for (Object[] l : lignes) {
        sql("INSERT INTO ap_invoice_lines (invoice_id, line_no, description, quantity, unit_price, po_line_id) VALUES ('" + id + "', " + n++ + ", 'Ligne', " + l[0] + ", " + l[1] + ", '" + l[2] + "')");
      }
      return id;
    }

    void dossier() throws SQLException {
      sql("INSERT INTO import_files (id, tenant_id, supplier_id, incoterm, transport_mode, destination_country, tec_category) VALUES ('" + FILE + "', '" + T + "', '" + F + "', 'FOB', 'sea', 'BF', 10);"
          + "INSERT INTO import_file_orders (import_file_id, po_id, role) VALUES ('" + FILE + "', '" + PO + "', 'goods'), ('" + FILE + "', '" + POT + "', 'transport');"
          + "INSERT INTO po_lines (id, po_id, description, quantity, unit_cost, landed_cost_type_id) SELECT '" + PLT + "', '" + POT + "', 'Fret maritime', 1, 6000, id FROM landed_cost_types WHERE tenant_id = '" + T + "' AND code = 'FRET'");
    }

    void fraisSaisi(int montant) throws SQLException {
      sql("INSERT INTO import_file_costs (import_file_id, cost_type_id, amount) SELECT '" + FILE + "', id, " + montant + " FROM landed_cost_types WHERE tenant_id = '" + T + "' AND code = 'FRET'");
    }

    String solde(String compte) throws SQLException {
      return val("SELECT COALESCE(sum(l.debit - l.credit), 0)::bigint::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN gl_accounts g ON g.id = l.account_id"
          + " WHERE e.tenant_id = '" + T + "' AND e.status IN ('posted', 'reversed') AND g.code = '" + compte + "'");
    }

    String concordance(String zone) throws SQLException {
      return val("SELECT status FROM gl_subledger_reconciliation('2026-10-31') WHERE area = '" + zone + "'");
    }

    String cloture(String code) throws SQLException {
      return val("SELECT status || COALESCE(' ' || detail, '') FROM gl_close_checklist('2026-10') WHERE code = '" + code + "'");
    }

    @Override
    public void close() throws SQLException {
      c.rollback();
      c.close();
    }
  }

  @Test
  @DisplayName("408 : l'engagement se solde même si l'option change ; écart de prix, retour et écriture manuelle vus par la concordance")
  void compte408() throws SQLException {
    try (Essai e = new Essai(true)) {
      e.sql("UPDATE procurement_settings SET grni_on_receipt = false WHERE tenant_id = '" + T + "'");
      e.facture(F, PO, "F-1", "2026-10-20", new Object[] {10, 1000, PLA}, new Object[] {5, 2000, PLB});
      assertThat(e.solde("408")).isEqualTo("0");
      assertThat(e.solde("601")).isEqualTo("20000");
    }
    try (Essai e = new Essai(true)) {
      e.facture(F, PO, "F-1", "2026-10-20", new Object[] {10, 1100, PLA});
      e.sql("SELECT create_supplier_return('" + GR + "', 'Casse', '2026-10-25', (SELECT jsonb_agg(jsonb_build_object('gr_line_id', id, 'quantity', 2)) FROM gr_lines WHERE gr_id = '" + GR + "' AND item_id = '" + B + "'))");
      assertThat(e.solde("408")).isEqualTo("-6000");
      assertThat(e.concordance("GRNI")).isEqualTo("pass");
      assertThat(e.concordance("STK")).isEqualTo("pass");
      e.sql("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + FILE + "', '" + T + "', 'OD-408', '2026-10-28', 'Reclassement', 'manual', 'draft', '" + U + "');"
          + "INSERT INTO journal_lines (entry_id, account_id, debit, credit) SELECT '" + FILE + "', id, CASE code WHEN '601' THEN 500 ELSE 0 END, CASE code WHEN '408' THEN 500 ELSE 0 END FROM gl_accounts WHERE tenant_id = '" + T + "' AND code IN ('601', '408');"
          + "UPDATE journal_entries SET status = 'posted' WHERE id = '" + FILE + "'");
      assertThat(e.concordance("GRNI")).isEqualTo("warning");
    }
  }

  @Test
  @DisplayName("clôture : réceptions non facturées averties avec montant et commande, bloquantes ou ignorées selon la société")
  void receptionsNonFacturees() throws SQLException {
    try (Essai e = new Essai(false)) {
      assertThat(e.cloture("UNINVOICED_RECEIPTS")).startsWith("warning").contains(e.val("SELECT po_number FROM purchase_orders WHERE id = '" + PO + "'"));
      assertThat(e.val("SELECT amount::bigint || ' ' || uncharged::bigint FROM purchase_receipts_uninvoiced('2026-10-31')")).isEqualTo("20000 20000");
      assertThat(e.val("SELECT count(*)::text FROM purchase_receipts_uninvoiced('2026-09-30')")).isEqualTo("0");
      e.sql("UPDATE procurement_settings SET uninvoiced_receipt_control = 'block' WHERE tenant_id = '" + T + "'");
      assertThat(e.val("SELECT status || ' ' || blocking FROM gl_close_checklist('2026-10') WHERE code = 'UNINVOICED_RECEIPTS'")).isEqualTo("fail true");
      e.facture(F, PO, "F-1", "2026-10-20", new Object[] {10, 1000, PLA}, new Object[] {5, 2000, PLB});
      assertThat(e.cloture("UNINVOICED_RECEIPTS")).startsWith("pass");
      // Module inactif : l'étape disparaît, la clôture ne tombe pas en erreur.
      e.sql("UPDATE tenant_modules SET status = 'inactive' WHERE tenant_id = '" + T + "' AND module_name = 'Procurement'");
      assertThat(e.val("SELECT company_module_active('Procurement')::text")).isEqualTo("false");
      assertThat(e.val("SELECT count(*)::text FROM gl_close_checklist('2026-10') WHERE code = 'UNINVOICED_RECEIPTS'")).isEqualTo("0");
      assertThat(e.val("SELECT (count(*) > 0)::text FROM gl_close_checklist('2026-10')")).isEqualTo("true");
    }
    // Engagée au 408 : la charge est déjà dans le mois, la clôture n'avertit pas.
    try (Essai e = new Essai(true)) {
      assertThat(e.cloture("UNINVOICED_RECEIPTS")).startsWith("pass");
    }
  }

  @Test
  @DisplayName("frais d'import : avoir déduit, date contrôlée, facture et avoir tardifs répartis en complément, dossier et stock concordants")
  void fraisAvoirsComplements() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.dossier();
      String i = e.facture(TR, POT, "T-1", "2026-10-10", new Object[] {1, 6000, PLT});
      e.sql("SELECT create_ap_credit_note('" + i + "', 'Remise', '2026-10-12', 2000, 0)");
      assertThat(e.val("SELECT amount::int || ' ' || credited_amount::int FROM import_file_costs WHERE import_file_id = '" + FILE + "'")).isEqualTo("4000 2000");
      e.refus("SELECT allocate_import_costs('" + FILE + "', '2026-09-15')", "ne peut pas précéder la dernière réception");
      e.sql("SELECT allocate_import_costs('" + FILE + "', '2026-10-15')");
      assertThat(e.solde("311")).isEqualTo("24000");
      e.sql("UPDATE purchase_orders SET status = 'approved' WHERE id = '" + POT + "'");
      e.facture(TR, POT, "T-2", "2026-10-28", new Object[] {1, 900, PLT});
      e.sql("SELECT create_ap_credit_note('" + i + "', 'Autre remise', '2026-10-29', 1200, 0)");
      assertThat(e.cloture("IMPORT_COSTS")).startsWith("warning");
      e.refus("SELECT allocate_import_adjustments('" + FILE + "', '2026-10-01')", "ne peut pas précéder");
      e.sql("SELECT allocate_import_adjustments('" + FILE + "', '2026-10-30')");
      assertThat(e.solde("311")).isEqualTo("23700");
      assertThat(e.val("SELECT max(abs(difference))::int::text FROM stock_account_reconciliation('2026-10-31')")).isEqualTo("0");
      assertThat(e.cloture("IMPORT_COSTS")).startsWith("pass");
      // 6 000 facturés, 2 000 d'avoir, puis 900 et 1 200 d'avoir en complément.
      assertThat(e.val("SELECT actual::int::text FROM import_file_cost_comparison WHERE import_file_id = '" + FILE + "' AND code = 'FRET'")).isEqualTo("3700");
      assertThat(e.val("SELECT count(*)::text FROM purchase_document_entries('receipt', '" + GR + "')")).isEqualTo("2");
      assertThat(e.val("SELECT count(*)::text FROM purchase_document_entries('import_file', '" + FILE + "')")).isEqualTo("2");
      e.refus("SELECT reverse_journal_entry(journal_entry_id, '2026-10-30', 'Essai') FROM import_file_adjustments LIMIT 1", "complément de frais d'approche");
    }
  }

  @Test
  @DisplayName("frais saisi puis facturé : répartition arrêtée jusqu'au choix, puis écart seul réparti si le dossier l'était déjà")
  void fraisSaisiPuisFacture() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.dossier();
      e.fraisSaisi(6000);
      e.facture(TR, POT, "T-1", "2026-10-10", new Object[] {1, 6000, PLT});
      e.refus("SELECT allocate_import_costs('" + FILE + "', '2026-10-15')", "frais saisi et facturé");
      e.sql("SELECT resolve_import_cost_duplicate(id, true) FROM import_cost_duplicates('" + FILE + "')");
      e.sql("SELECT allocate_import_costs('" + FILE + "', '2026-10-15')");
      assertThat(e.solde("311")).isEqualTo("26000");
    }
    try (Essai e = new Essai(false)) {
      e.dossier();
      e.fraisSaisi(5000);
      e.sql("SELECT allocate_import_costs('" + FILE + "', '2026-10-15')");
      e.sql("INSERT INTO stock_movements (tenant_id, item_id, movement_type, quantity, unit_cost, movement_date, status, reason, created_by, warehouse_id)"
          + " SELECT '" + T + "', '" + A + "', 'adjustment', -5, average_cost, '2026-10-20', 'posted', 'Consommation', '" + U + "', '" + WD + "' FROM items WHERE id = '" + A + "'");
      e.facture(TR, POT, "T-1", "2026-10-28", new Object[] {1, 6000, PLT});
      e.sql("SELECT resolve_import_cost_duplicate(id, true) FROM import_cost_duplicates('" + FILE + "')");
      assertThat(e.val("SELECT allocate_import_adjustments('" + FILE + "', '2026-10-29')::text")).contains("\"to_stock\": 750", "\"to_expense\": 250");
      assertThat(e.val("SELECT max(abs(difference))::int::text FROM stock_account_reconciliation('2026-10-31')")).isEqualTo("0");
    }
  }

  @Test
  @DisplayName("dossier clos avec des frais non répartis : motif exigé, réouverture possible")
  void clotureDuDossier() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.dossier();
      e.facture(TR, POT, "T-1", "2026-10-10", new Object[] {1, 6000, PLT});
      assertThat(e.cloture("IMPORT_COSTS")).startsWith("warning").contains("IMP-");
      e.refus("UPDATE import_files SET status = 'closed' WHERE id = '" + FILE + "'", "motif");
      e.sql("UPDATE import_files SET status = 'closed', close_reason = 'Frais laissés en charge' WHERE id = '" + FILE + "'");
      e.sql("UPDATE import_files SET status = 'cleared' WHERE id = '" + FILE + "'");
      e.sql("SELECT allocate_import_costs('" + FILE + "', '2026-10-15')");
      assertThat(e.val("UPDATE import_files SET status = 'closed' WHERE id = '" + FILE + "' RETURNING status")).isEqualTo("closed");
    }
  }

  @Test
  @DisplayName("section obligatoire : facture refusée à la soumission avec la ligne, réception engagée signalée sans blocage")
  void sectionsObligatoires() throws SQLException {
    String axe = "00000000-0000-0000-0000-000000030637";
    String section = "00000000-0000-0000-0000-000000040637";
    String regle = "INSERT INTO analytic_axes (id, tenant_id, code, name) VALUES ('" + axe + "', '" + T + "', 'SRV', 'Service');"
        + "INSERT INTO analytic_values (id, tenant_id, axis_id, code, name) VALUES ('" + section + "', '" + T + "', '" + axe + "', 'LOG', 'Logistique');"
        + "INSERT INTO analytic_rules (tenant_id, axis_id, account_prefix, requirement) VALUES ('" + T + "', '" + axe + "', '601', 'required')";
    try (Essai e = new Essai(false)) {
      e.sql(regle);
      String i = e.brouillon(F, PO, "F-1", "2026-10-20", new Object[] {10, 1000, PLA});
      e.refus("SELECT ap_invoice_submit('" + i + "')", "ligne 1, compte 601 : Service");
      e.sql("INSERT INTO ap_invoice_analytics (tenant_id, document_id, axis_id, value_id) VALUES ('" + T + "', '" + i + "', '" + axe + "', '" + section + "')");
      e.sql("SELECT ap_invoice_submit('" + i + "')");
      assertThat(e.val("SELECT approval_status FROM ap_invoices WHERE id = '" + i + "'")).isNotEqualTo("draft");
    }
    try (Essai e = new Essai(true)) {
      e.sql(regle);
      assertThat(e.val("SELECT severity FROM gl_control_findings('2026-10-01', '2026-10-31') WHERE check_code = 'MISSING_SECTION'")).isEqualTo("warning");
      // Ligne couverte par la réception engagée : la charge est déjà passée, la facture n'est pas refusée.
      e.sql("SELECT ap_invoice_submit('" + e.brouillon(F, PO, "F-1", "2026-10-20", new Object[] {10, 1000, PLA}) + "')");
    }
  }

  @Test
  @DisplayName("réception en devise : cours du jour de réception figé, 408 soldé à la dernière facture ; cours de commande si la société le choisit")
  void coursDeReception() throws SQLException {
    for (String base : new String[] {"receipt", "order"}) {
      try (Essai e = new Essai(true)) {
        String po = "00000000-0000-0000-0000-0000000d2637";
        String pl = "00000000-0000-0000-0000-0000000c3637";
        e.sql("UPDATE procurement_settings SET receipt_rate_basis = '" + base + "' WHERE tenant_id = '" + T + "';"
            + "INSERT INTO exchange_rates (tenant_id, base_currency, currency, rate_date, rate) VALUES ('" + T + "', 'XOF', 'USD', '2026-09-01', 600), ('" + T + "', 'XOF', 'USD', '2026-10-10', 620), ('" + T + "', 'XOF', 'USD', '2026-10-18', 625);"
            + "INSERT INTO purchase_orders (id, tenant_id, po_number, supplier_id, order_date, status, created_by, currency) VALUES ('" + po + "', '" + T + "', 'PO-U', '" + F + "', '2026-09-01', 'approved', '" + U + "', 'USD');"
            + "INSERT INTO po_lines (id, po_id, item_id, description, quantity, fx_unit_cost, unit_cost) VALUES ('" + pl + "', '" + po + "', '" + B + "', 'Moteur', 10, 100, 0)");
        for (Object[] r : new Object[][] {{"5", "2026-10-05", 4}, {"6", "2026-10-12", 6}}) {
          String gr = "00000000-0000-0000-0000-0000000e" + r[0] + "637";
          // Un coût envoyé par l'écran est ignoré.
          e.sql("INSERT INTO goods_receipts (id, tenant_id, gr_number, po_id, receipt_date, received_by, warehouse_id) VALUES ('" + gr + "', '" + T + "', 'x', '" + po + "', '" + r[1] + "', '" + U + "', '" + WD + "');"
              + "INSERT INTO gr_lines (gr_id, po_line_id, item_id, quantity_received, receipt_unit_cost) VALUES ('" + gr + "', '" + pl + "', '" + B + "', " + r[2] + ", 1);"
              + "UPDATE goods_receipts SET status = 'completed' WHERE id = '" + gr + "'");
        }
        String recu = base.equals("receipt") ? "612000" : "600000";
        assertThat(e.val("SELECT amount::bigint::text FROM purchase_receipts_uninvoiced('2026-10-31') WHERE po_id = '" + po + "'")).isEqualTo(recu);
        int n = 0;
        for (int q : new int[] {3, 7}) {
          String i = e.val("INSERT INTO ap_invoices (tenant_id, supplier_id, po_id, invoice_number, invoice_date, due_date, subtotal, tax_amount, created_by, currency) VALUES ('" + T + "', '" + F + "', '" + po
              + "', 'U-" + ++n + "', '2026-10-20', '2026-11-20', 0, 0, '" + U + "', 'USD') RETURNING id::text");
          e.sql("INSERT INTO ap_invoice_lines (invoice_id, line_no, description, quantity, unit_price, fx_unit_price, po_line_id) VALUES ('" + i + "', 1, 'Moteur', " + q + ", 0, 100, '" + pl + "');"
              + "UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + i + "'");
        }
        assertThat(e.val("SELECT sum(amount)::bigint::text FROM grni_ledger WHERE po_line_id = '" + pl + "'")).as(base).isEqualTo("0");
        assertThat(e.solde("401")).isEqualTo("-625000");
        assertThat(e.concordance("GRNI")).isEqualTo("pass");
        assertThat(e.concordance("STK")).isEqualTo("pass");
      }
    }
  }
}
