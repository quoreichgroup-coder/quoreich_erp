package com.quoreich.qerp;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/**
 * V474 à V476 (audit 63, grand livre + budget) : engagé net de la réception comptabilisée, commande reprenant une
 * demande, ligne mère contrôlée, repli annuel du contrôle mensuel, budget clôturé lisible, exercice décalé et
 * exercice clos, écritures en attente, module désactivé, facture sans commande, note de frais, dérogation
 * plafonnée, engagements ouverts, concordance avec le grand livre.
 */
@SpringBootTest
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class GrandLivreBudgetIT {
  private static final String DATABASE = "qerp_it_gl_budget";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String F = "00000000-0000-0000-0000-0000000f0063";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) { PostgresFixture.configureContext(DATABASE, registry); }

  private static String compte(String code) { return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'"); }
  private static String budget(String an, String lignes) {
    String b = UUID.randomUUID().toString();
    owner("INSERT INTO budgets (id, tenant_id, name, fiscal_year, scenario, total_amount, status, is_control, created_by, approved_by, approved_at) VALUES ('" + b
        + "', '" + A + "', 'Budget " + an + "', '" + an + "', 'base', 0, 'approved', true, '" + ADMIN + "', '" + ADMIN + "', now())");
    for (String l : lignes.split(";")) { String[] x = l.split("=");
      owner("INSERT INTO budget_lines (tenant_id, budget_id, gl_account_id, period, planned_amount) VALUES ('" + A + "', '" + b + "', '" + compte(x[0]) + "', '" + an + "', " + x[1] + ")"); }
    return b;
  }
  private static String commande(String date, int total) {
    String po = UUID.randomUUID().toString();
    owner("INSERT INTO purchase_orders (id, tenant_id, supplier_id, order_date, total, status, created_by) VALUES ('" + po + "', '" + A + "', '" + F + "', '" + date + "', " + total + ", 'draft', '" + ADMIN + "')");
    return po;
  }
  private static void ecriture(String date, String debit, int montant) {
    String e = UUID.randomUUID().toString();
    owner("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + e + "', '" + A + "', 'JE-63-" + e.substring(0, 8) + "', '" + date + "', 'Sonde', 'manual', 'draft', '" + ADMIN + "');"
        + "INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ('" + e + "', '" + compte(debit) + "', " + montant + ", 0), ('" + e + "', '" + compte("521") + "', 0, " + montant + ");"
        + "UPDATE journal_entries SET status = 'posted' WHERE id = '" + e + "'");
  }
  private static String situation(String an) throws SQLException {
    return asUser(ADMIN, "SELECT string_agg(account_code || ':' || trim_scale(planned) || '/' || trim_scale(precommitted) || '/' || trim_scale(committed) || '/' || trim_scale(actual) || '/' || trim_scale(available), ' | ' ORDER BY account_code) FROM budget_status('" + an + "')");
  }

  private static void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A);
    owner("INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + F + "', '" + A + "', 'Fournisseur 63') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO gl_accounts (tenant_id, code, name, account_type, is_header) VALUES ('" + A + "', '60', 'Achats', 'expense', true) ON CONFLICT (tenant_id, code) DO NOTHING;"
        + "INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '605', 'Autres achats', 'expense') ON CONFLICT (tenant_id, code) DO NOTHING;"
        + "INSERT INTO budget_settings (tenant_id, control_mode) VALUES ('" + A + "', 'block') ON CONFLICT (tenant_id) DO UPDATE SET control_mode = 'block', precommit_requisitions = true, control_level = 'year', control_expense_reports = false");
  }
  private static void soumettre(String po) { owner("UPDATE purchase_orders SET status = 'pending_approval' WHERE id = '" + po + "'"); }
  private static void approuver(String po) { soumettre(po); owner("UPDATE purchase_orders SET status = 'approved' WHERE id = '" + po + "'"); }

  @Test
  @Order(1)
  @DisplayName("contrôle : demande reprise, ligne mère, repli annuel, dérogation plafonnée, module désactivé")
  void controle() throws SQLException {
    preparer();
    // D2 : la commande qui reprend la demande approuvée passe, puis prend sa place.
    budget("2046", "60=10000");
    String pr = UUID.randomUUID().toString(), prl = UUID.randomUUID().toString();
    owner("INSERT INTO purchase_requisitions (id, tenant_id, requested_by, request_date, description, estimated_total, status) VALUES ('" + pr + "', '" + A + "', '" + ADMIN + "', '2046-03-02', 'D63', 0, 'draft');"
        + "INSERT INTO requisition_lines (id, requisition_id, description, quantity, estimated_unit_cost) VALUES ('" + prl + "', '" + pr + "', 'Gants', 10, 1000);"
        + "UPDATE purchase_requisitions SET status = 'pending_approval' WHERE id = '" + pr + "'; UPDATE purchase_requisitions SET status = 'approved' WHERE id = '" + pr + "'");
    assertThat(situation("2046")).isEqualTo("60:10000/10000/0/0/0");
    String po5 = commande("2046-03-05", 10000);
    owner("INSERT INTO po_lines (po_id, description, quantity, unit_cost, requisition_line_id) VALUES ('" + po5 + "', 'Gants', 10, 1000, '" + prl + "')");
    approuver(po5);
    assertThat(situation("2046")).as("la commande remplace la demande, sans double compte").isEqualTo("60:10000/0/10000/0/0");
    String po5b = commande("2046-03-06", 1);
    assertThatThrownBy(() -> soumettre(po5b)).as("le budget est bien épuisé").hasStackTraceContaining("Budget dépassé");

    // D3 : la ligne mère 60, presque consommée par 605, s'oppose à une commande sur 601 dont la ligne est libre.
    budget("2047", "60=100000;601=100000");
    ecriture("2047-02-10", "605", 95000);
    String po15 = commande("2047-03-01", 50000);
    assertThatThrownBy(() -> soumettre(po15)).hasStackTraceContaining("Budget dépassé (compte 60,").hasStackTraceContaining("5000.00 disponibles");
    String po15b = commande("2047-03-01", 5000);
    soumettre(po15b);

    // D11 : dérogation valable pour le montant dérogé seulement ; elle ne s'écrit pas directement.
    asUser(ADMIN, "SELECT budget_override_document('PO', '" + po15 + "', 'Urgence')::text");
    soumettre(po15);
    assertThat(texte("SELECT budget_override_amount::int || ' ' || (budget_warning IS NOT NULL) FROM purchase_orders WHERE id = '" + po15 + "'")).isEqualTo("50000 true");
    owner("UPDATE purchase_orders SET status = 'draft' WHERE id = '" + po15 + "'; UPDATE purchase_orders SET total = 90000 WHERE id = '" + po15 + "'");
    assertThatThrownBy(() -> soumettre(po15)).as("montant relevé après la dérogation").hasStackTraceContaining("Budget dépassé");
    String po15c = commande("2047-03-02", 70000);
    assertThatThrownBy(() -> asUser(ADMIN, "UPDATE purchase_orders SET budget_override_reason = 'x', budget_override_amount = 999999 WHERE id = '" + po15c + "' RETURNING id::text"))
        .hasMessageContaining("Autoriser le dépassement");

    // D4 : contrôle au mois, ligne annuelle de 1 000 : elle sert de repli.
    budget("2048", "60=1000");
    owner("UPDATE budget_settings SET control_level = 'month' WHERE tenant_id = '" + A + "'");
    String po8 = commande("2048-03-01", 50000);
    assertThatThrownBy(() -> soumettre(po8)).hasStackTraceContaining("du 2048-01-01 au 2048-12-31").hasStackTraceContaining("1000 disponibles");
    owner("UPDATE budget_settings SET control_level = 'year' WHERE tenant_id = '" + A + "'");

    // D13 : sans le module Budget, plus aucun blocage.
    owner("UPDATE tenant_modules SET status = 'inactive' WHERE tenant_id = '" + A + "' AND module_name = canonical_company_module('Budget')");
    try { soumettre(po8); } finally {
      owner("UPDATE tenant_modules SET status = 'active' WHERE tenant_id = '" + A + "' AND module_name = canonical_company_module('Budget')");
    }
    assertThat(texte("SELECT status FROM purchase_orders WHERE id = '" + po8 + "'")).isEqualTo("pending_approval");
  }

  @Test
  @Order(2)
  @DisplayName("réalisé et engagé : réception comptabilisée, écriture en attente, facture sans commande, note de frais, états")
  void realiseEtEngage() throws SQLException {
    preparer();
    // D1 : réception réelle de 20 000 comptabilisée, non facturée.
    budget("2049", "60=100000");
    owner("INSERT INTO procurement_settings (tenant_id, grni_on_receipt) VALUES ('" + A + "', true) ON CONFLICT (tenant_id) DO UPDATE SET grni_on_receipt = true");
    String po1 = commande("2049-03-01", 80000), l1 = UUID.randomUUID().toString(), gr = UUID.randomUUID().toString();
    owner("INSERT INTO po_lines (id, po_id, description, quantity, unit_cost) VALUES ('" + l1 + "', '" + po1 + "', 'Travaux', 4, 20000)");
    approuver(po1);
    owner("INSERT INTO goods_receipts (id, tenant_id, gr_number, po_id, receipt_date, received_by) VALUES ('" + gr + "', '" + A + "', 'REC-63-1', '" + po1 + "', '2049-03-05', '" + ADMIN + "');"
        + "INSERT INTO gr_lines (gr_id, po_line_id, quantity_received) VALUES ('" + gr + "', '" + l1 + "', 1);"
        + "UPDATE goods_receipts SET status = 'completed' WHERE id = '" + gr + "'");
    owner("UPDATE procurement_settings SET grni_on_receipt = false WHERE tenant_id = '" + A + "'");
    assertThat(situation("2049")).as("20 000 reçus : au réalisé, plus à l'engagé").isEqualTo("60:100000/0/60000/20000/20000");
    assertThat(asUser(ADMIN, "SELECT trim_scale(total) || '/' || trim_scale(received_not_invoiced) || '/' || trim_scale(remaining) FROM budget_open_commitments('2049')"))
        .as("engagements ouverts de l'exercice").isEqualTo("80000/20000/60000");

    // D9 : concordance, charge hors budget visible, écritures d'une ligne.
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '6281', 'Téléphone', 'expense') ON CONFLICT (tenant_id, code) DO NOTHING");
    ecriture("2049-04-01", "6281", 7000);
    assertThat(asUser(ADMIN, "SELECT string_agg(account_code || ':' || COALESCE(budget_code, '-') || ':' || trim_scale(gl_amount), ' ' ORDER BY account_code) FROM budget_gl_reconciliation('2049')"))
        .isEqualTo("601:60:20000 6281:-:7000");
    String ligne = texte("SELECT l.id::text FROM budget_lines l JOIN budgets b ON b.id = l.budget_id WHERE b.tenant_id = '" + A + "' AND b.fiscal_year = '2049'");
    assertThat(asUser(ADMIN, "SELECT count(*) || ' ' || trim_scale(sum(amount)) FROM budget_line_entries('" + ligne + "')")).isEqualTo("1 20000");

    // D8 : écriture en attente de transfert au grand livre, comptée au réalisé.
    String e = UUID.randomUUID().toString();
    owner("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + e + "', '" + A + "', 'JE-63-ATT', '2049-05-02', 'En attente', 'manual', 'draft', '" + ADMIN + "');"
        + "INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ('" + e + "', '" + compte("601") + "', 3000, 0), ('" + e + "', '" + compte("521") + "', 0, 3000);"
        + "ALTER TABLE journal_entries DISABLE TRIGGER USER; UPDATE journal_entries SET status = 'pending' WHERE id = '" + e + "'; ALTER TABLE journal_entries ENABLE TRIGGER USER");
    assertThat(situation("2049")).as("3 000 en attente : déjà une dépense").isEqualTo("60:100000/0/60000/23000/17000");
    assertThat(asUser(ADMIN, "SELECT trim_scale(sum(pending_amount)) FROM budget_gl_reconciliation('2049')")).isEqualTo("3000");

    // D11 : facture sans commande sur deux comptes d'une même ligne de budget : leurs montants s'ajoutent.
    budget("2054", "60=100");
    String fa = UUID.randomUUID().toString();
    owner("INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, status, approval_status, created_by)"
        + " VALUES ('" + fa + "', '" + A + "', 'FF-63-1', '" + F + "', '2054-05-02', '2054-06-02', 0, 0, 'draft', 'draft', '" + ADMIN + "');"
        + "INSERT INTO ap_invoice_lines (invoice_id, line_no, description, quantity, unit_price, expense_account_id) VALUES ('" + fa + "', 1, 'A', 1, 80, '" + compte("601") + "'), ('"
        + fa + "', 2, 'B', 1, 80, '" + compte("605") + "')");
    assertThatThrownBy(() -> owner("UPDATE ap_invoices SET approval_status = 'submitted' WHERE id = '" + fa + "'"))
        .hasStackTraceContaining("Budget dépassé").hasStackTraceContaining("facture 160");
    asUser(ADMIN, "SELECT budget_override_document('AP', '" + fa + "', 'Régularisation')::text");
    owner("UPDATE ap_invoices SET approval_status = 'submitted' WHERE id = '" + fa + "'");
    assertThat(texte("SELECT budget_warning FROM ap_invoices WHERE id = '" + fa + "'")).contains("Dépassement du budget 60");

    // D10 : note de frais contrôlée à la soumission quand le réglage est actif.
    String cat = UUID.randomUUID().toString(), emp = UUID.randomUUID().toString(), note = UUID.randomUUID().toString();
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '6181', 'Voyages', 'expense') ON CONFLICT (tenant_id, code) DO NOTHING");
    owner("INSERT INTO hr_payroll_settings (tenant_id, currency_code, employer_contribution_pct) VALUES ('" + A + "', 'XOF', 0) ON CONFLICT (tenant_id) DO NOTHING;"
        + "INSERT INTO hr_movement_references (tenant_id, kind, code, label, active) VALUES ('" + A + "', 'contract_type', 'cdi', 'CDI', true) ON CONFLICT (tenant_id, kind, code) DO NOTHING");
    owner("INSERT INTO expense_categories (id, tenant_id, code, name, gl_account_id) VALUES ('" + cat + "', '" + A + "', 'V63', 'Voyages', '" + compte("6181") + "');"
        + "INSERT INTO employees (id, tenant_id, matricule, first_name, last_name, contract_type, hire_date, base_salary, currency, status) VALUES ('" + emp + "', '" + A
        + "', 'M63', 'A', 'B', 'CDI', '2020-01-01', 1, 'XOF', 'active')");
    String b55 = budget("2055", "60=100");
    owner("INSERT INTO budget_lines (tenant_id, budget_id, gl_account_id, period, planned_amount) VALUES ('" + A + "', '" + b55 + "', '" + compte("6181") + "', '2055', 500)");
    owner("INSERT INTO expense_reports (id, tenant_id, employee_id, purpose, status, period_end, created_by) VALUES ('" + note + "', '" + A + "', '" + emp + "', 'Mission', 'draft', '2055-03-31', '" + ADMIN + "');"
        + "INSERT INTO expense_lines (report_id, line_no, expense_date, category_id, description, amount) VALUES ('" + note + "', 1, '2055-03-10', '" + cat + "', 'Billet', 900)");
    owner("UPDATE expense_reports SET status = 'submitted' WHERE id = '" + note + "'; UPDATE expense_reports SET status = 'draft' WHERE id = '" + note + "'");
    owner("UPDATE budget_settings SET control_expense_reports = true WHERE tenant_id = '" + A + "'");
    assertThatThrownBy(() -> owner("UPDATE expense_reports SET status = 'submitted' WHERE id = '" + note + "'"))
        .hasStackTraceContaining("note de frais 900").hasStackTraceContaining("500 disponibles");
    asUser(ADMIN, "SELECT budget_override_document('NDF', '" + note + "', 'Mission urgente')::text");
    owner("UPDATE expense_reports SET status = 'submitted' WHERE id = '" + note + "'");
    assertThat(texte("SELECT budget_override_amount::int::text FROM expense_reports WHERE id = '" + note + "'")).isEqualTo("900");
    assertThat(texte("SELECT budget_warning FROM expense_reports WHERE id = '" + note + "'")).contains("Dépassement du budget 6181");
  }

  @Test
  @Order(3)
  @DisplayName("exercice : bornes du calendrier fiscal, exercice clos, budget clôturé lisible")
  void exercice() throws SQLException {
    preparer();
    owner("INSERT INTO fiscal_years (tenant_id, code, start_date, end_date, status, created_by) VALUES ('" + A + "', '2052-2053', '2052-07-01', '2053-06-30', 'open', '" + ADMIN + "')");
    String b = budget("2052", "60=100000");
    assertThat(asUser(ADMIN, "SELECT year_from || ' ' || year_to FROM budget_year_bounds(get_user_tenant_id(auth.uid()), '2052')")).isEqualTo("2052-07-01 2053-06-30");
    assertThat(asUser(ADMIN, "SELECT budget_year_of(get_user_tenant_id(auth.uid()), DATE '2053-02-10') || ' ' || budget_year_of(get_user_tenant_id(auth.uid()), DATE '2060-02-10')"))
        .isEqualTo("2052 2060");
    owner("INSERT INTO budget_lines (tenant_id, budget_id, gl_account_id, period, planned_amount) VALUES ('" + A + "', '" + b + "', '" + compte("605") + "', '2053-02', 10)");
    assertThatThrownBy(() -> owner("INSERT INTO budget_lines (tenant_id, budget_id, gl_account_id, period, planned_amount) VALUES ('" + A + "', '" + b + "', '" + compte("605") + "', '2052-03', 10)"))
        .hasStackTraceContaining("n'appartient pas à l'exercice");
    String po = commande("2053-03-01", 30000);
    approuver(po);
    assertThat(asUser(ADMIN, "SELECT trim_scale(committed) FROM budget_status('2052') WHERE account_code = '60'")).as("commande de mars 2053 : exercice 2052-2053").isEqualTo("30000");
    String po2 = commande("2053-04-01", 90000);
    assertThatThrownBy(() -> soumettre(po2)).hasStackTraceContaining("du 2052-07-01 au 2053-06-30");

    String ligne = texte("SELECT id::text FROM budget_lines WHERE budget_id = '" + b + "' AND period = '2052'");
    // Demande de révision déposée avant la clôture : elle ne se valide plus après.
    owner("UPDATE budget_settings SET revision_second_person = true WHERE tenant_id = '" + A + "'");
    assertThat(asUser(ADMIN, "SELECT budget_revise_line('" + ligne + "', 110000, 'Avant clôture')::text")).isEqualTo("pending");
    String demande = texte("SELECT id::text FROM budget_revisions WHERE budget_line_id = '" + ligne + "' AND status = 'pending'");
    owner("UPDATE fiscal_years SET status = 'closed' WHERE tenant_id = '" + A + "' AND code = '2052-2053'");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT budget_revision_decide('" + demande + "', true, NULL)::text")).hasMessageContaining("est clos");
    owner("DELETE FROM budget_revisions WHERE id = '" + demande + "'; UPDATE budget_settings SET revision_second_person = false WHERE tenant_id = '" + A + "'");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT budget_revise_line('" + ligne + "', 120000, 'Trop tard')::text")).hasMessageContaining("est clos");
    owner("UPDATE fiscal_years SET status = 'open' WHERE tenant_id = '" + A + "' AND code = '2052-2053'");
    asUser(ADMIN, "SELECT budget_revise_line('" + ligne + "', 120000, 'Extension')::text");

    // V632 (E7) : tant que l'exercice est ouvert, clôturer le budget arrêterait le contrôle.
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT budget_close('" + b + "')::text")).hasMessageContaining("encore ouvert");
    assertThat(texte("SELECT status || ' ' || is_control FROM budgets WHERE id = '" + b + "'")).isEqualTo("approved true");
    owner("UPDATE fiscal_years SET status = 'closed' WHERE tenant_id = '" + A + "' AND code = '2052-2053'");
    asUser(ADMIN, "SELECT budget_close('" + b + "')::text");
    assertThat(asUser(ADMIN, "SELECT trim_scale(planned) || '/' || trim_scale(committed) FROM budget_status('2052') WHERE account_code = '60'"))
        .as("budget clôturé : toujours lisible").isEqualTo("120000/30000");
    owner("DELETE FROM fiscal_years WHERE tenant_id = '" + A + "' AND code = '2052-2053'");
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
  @Test
  @Order(4)
  @DisplayName("réservation à la soumission (V477) : l'approbation ne recontrôle pas, la commande reprend sa demande")
  void reservationALaSoumission() throws SQLException {
    preparer();
    budget("2060", "601=5000");
    String pr1 = UUID.randomUUID().toString(), l1 = UUID.randomUUID().toString(), pr2 = UUID.randomUUID().toString();
    owner("INSERT INTO purchase_requisitions (id, tenant_id, requested_by, request_date, description, estimated_total, status) VALUES ('" + pr1 + "', '" + A + "', '" + ADMIN + "', '2060-03-02', 'Ciment', 0, 'draft');"
        + "INSERT INTO requisition_lines (id, requisition_id, description, quantity, estimated_unit_cost) VALUES ('" + l1 + "', '" + pr1 + "', 'Ciment', 4, 500);"
        + "UPDATE purchase_requisitions SET status = 'pending_approval' WHERE id = '" + pr1 + "'");
    assertThat(situation("2060")).isEqualTo("601:5000/2000/0/0/3000");

    // Une seconde demande dépasse : refusée, puis passée par dérogation. Le disponible devient négatif.
    owner("INSERT INTO purchase_requisitions (id, tenant_id, requested_by, request_date, description, estimated_total, status) VALUES ('" + pr2 + "', '" + A + "', '" + ADMIN + "', '2060-03-03', 'Fers', 0, 'draft');"
        + "INSERT INTO requisition_lines (requisition_id, description, quantity, estimated_unit_cost) VALUES ('" + pr2 + "', 'Fers', 7, 500)");
    assertThatThrownBy(() -> owner("UPDATE purchase_requisitions SET status = 'pending_approval' WHERE id = '" + pr2 + "'"))
        .hasStackTraceContaining("demande 3500 pour 3000 disponibles");
    asUser(ADMIN, "SELECT budget_override_document('PR', '" + pr2 + "', 'Hausse de l''acier')::text");
    owner("UPDATE purchase_requisitions SET status = 'pending_approval' WHERE id = '" + pr2 + "'");
    assertThat(situation("2060")).isEqualTo("601:5000/5500/0/0/-500");

    // La première demande, déjà réservée, s'approuve : aucune hausse de consommation.
    owner("UPDATE purchase_requisitions SET status = 'approved' WHERE id = '" + pr1 + "'");

    // Convertie, elle reste réservée tant que la commande est un brouillon.
    String po = commande("2060-03-05", 2000);
    owner("INSERT INTO po_lines (po_id, description, quantity, unit_cost, requisition_line_id) VALUES ('" + po + "', 'Ciment', 4, 500, '" + l1 + "');"
        + "UPDATE purchase_requisitions SET status = 'converted', po_id = '" + po + "' WHERE id = '" + pr1 + "'");
    assertThat(situation("2060")).as("pas de trou entre la conversion et la soumission").isEqualTo("601:5000/5500/0/0/-500");

    // La commande reprend la réservation de sa demande : elle passe malgré le disponible négatif.
    soumettre(po);
    assertThat(situation("2060")).as("commande soumise : pré-engagée").isEqualTo("601:5000/5500/0/0/-500");
    owner("UPDATE purchase_orders SET status = 'approved' WHERE id = '" + po + "'");
    assertThat(situation("2060")).isEqualTo("601:5000/3500/2000/0/-500");

    // Une hausse reste contrôlée : nouvelle commande, ou commande plus chère que sa demande.
    String autre = commande("2060-03-06", 1);
    assertThatThrownBy(() -> soumettre(autre)).hasStackTraceContaining("Budget dépassé");

    // Demandes non contrôlées : la demande n'a jamais été vérifiée, la commande reste le point de contrôle.
    budget("2061", "601=1000");
    owner("UPDATE budget_settings SET control_requisitions = false WHERE tenant_id = '" + A + "'");
    try {
      String pr3 = UUID.randomUUID().toString(), l3 = UUID.randomUUID().toString();
      owner("INSERT INTO purchase_requisitions (id, tenant_id, requested_by, request_date, description, estimated_total, status) VALUES ('" + pr3 + "', '" + A + "', '" + ADMIN + "', '2061-03-02', 'Grue', 0, 'draft');"
          + "INSERT INTO requisition_lines (id, requisition_id, description, quantity, estimated_unit_cost) VALUES ('" + l3 + "', '" + pr3 + "', 'Grue', 1, 10000);"
          + "UPDATE purchase_requisitions SET status = 'pending_approval' WHERE id = '" + pr3 + "'; UPDATE purchase_requisitions SET status = 'approved' WHERE id = '" + pr3 + "'");
      String po3 = commande("2061-03-05", 10000);
      owner("INSERT INTO po_lines (po_id, description, quantity, unit_cost, requisition_line_id) VALUES ('" + po3 + "', 'Grue', 1, 10000, '" + l3 + "');"
          + "UPDATE purchase_requisitions SET status = 'converted', po_id = '" + po3 + "' WHERE id = '" + pr3 + "'");
      assertThatThrownBy(() -> soumettre(po3)).as("dix fois le budget, demande jamais contrôlée").hasStackTraceContaining("Budget dépassé");
    } finally {
      owner("UPDATE budget_settings SET control_requisitions = true WHERE tenant_id = '" + A + "'");
    }
  }

  private static String facture(String numero, String date, String dateComptable, String compte, int montant) {
    String f = UUID.randomUUID().toString();
    owner("INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, due_date, posting_date, subtotal, tax_amount, status, approval_status, created_by)"
        + " VALUES ('" + f + "', '" + A + "', '" + numero + "', '" + F + "', '" + date + "', '" + date + "', " + (dateComptable == null ? "NULL" : "'" + dateComptable + "'")
        + ", 0, 0, 'draft', 'draft', '" + ADMIN + "');"
        + "INSERT INTO ap_invoice_lines (invoice_id, line_no, description, quantity, unit_price, expense_account_id) VALUES ('" + f + "', 1, 'Entretien', 1, " + montant + ", '" + compte(compte) + "')");
    return f;
  }
  private static void soumettreFacture(String f) { owner("UPDATE ap_invoices SET approval_status = 'submitted' WHERE id = '" + f + "'"); }

  @Test
  @Order(5)
  @DisplayName("V632 : factures sans commande réservées dès la soumission, contrôlées à leur date comptable")
  void facturesReservees() throws SQLException {
    preparer();
    budget("2062", "601=1000");
    String f1 = facture("ENTRETIEN-2062-01", "2062-03-02", null, "601", 700), f2 = facture("ENTRETIEN-2062-02", "2062-03-03", null, "601", 700);
    soumettreFacture(f1);
    assertThat(situation("2062")).as("la première facture réserve son montant").isEqualTo("601:1000/700/0/0/300");
    assertThatThrownBy(() -> soumettreFacture(f2)).as("la seconde ne passe plus").hasStackTraceContaining("facture 700").hasStackTraceContaining("300");
    owner("UPDATE ap_invoices SET approval_status = 'rejected' WHERE id = '" + f1 + "'");
    assertThat(situation("2062")).as("rejetée : le budget est libéré").isEqualTo("601:1000/0/0/0/1000");
    soumettreFacture(f2);
    owner("UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + f2 + "'");
    assertThat(situation("2062")).as("approuvée : au réalisé seulement").isEqualTo("601:1000/0/0/700/300");

    // Facture de décembre 2063 comptabilisée en janvier 2064 : c'est le budget 2064 qui la reçoit.
    budget("2063", "601=5000");
    budget("2064", "601=100");
    String f3 = facture("ENTRETIEN-2063-12", "2063-12-28", "2064-01-05", "601", 900);
    assertThatThrownBy(() -> soumettreFacture(f3)).hasStackTraceContaining("du 2064-01-01 au 2064-12-31").hasStackTraceContaining("facture 900");
  }

  @Test
  @Order(6)
  @DisplayName("V632 : compte sans ligne de budget ignoré, signalé ou bloqué")
  void compteSansBudget() throws SQLException {
    preparer();
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '6282', 'Internet', 'expense') ON CONFLICT (tenant_id, code) DO NOTHING");
    budget("2066", "601=1000");
    String f1 = facture("INTERNET-2066-01", "2066-02-01", null, "6282", 50);
    soumettreFacture(f1);
    assertThat(texte("SELECT budget_warning FROM ap_invoices WHERE id = '" + f1 + "'")).as("avertir est la valeur par défaut")
        .isEqualTo("Aucune ligne au budget 2066 pour le compte 6282");
    String couverte = facture("ENTRETIEN-2066-01", "2066-02-01", null, "601", 50);
    soumettreFacture(couverte);
    assertThat(texte("SELECT COALESCE(budget_warning, 'aucune') FROM ap_invoices WHERE id = '" + couverte + "'")).isEqualTo("aucune");

    owner("UPDATE budget_settings SET no_budget_action = 'block' WHERE tenant_id = '" + A + "'");
    try {
      String f2 = facture("INTERNET-2066-02", "2066-03-01", null, "6282", 50);
      assertThatThrownBy(() -> soumettreFacture(f2)).hasStackTraceContaining("Aucune ligne au budget 2066 pour le compte 6282");
      asUser(ADMIN, "SELECT budget_override_document('AP', '" + f2 + "', 'Abonnement oublié au budget')::text");
      soumettreFacture(f2);
      String po = commande("2067-02-01", 100);
      assertThatThrownBy(() -> soumettre(po)).as("exercice sans aucun budget").hasStackTraceContaining("Aucune ligne au budget 2067");

      owner("UPDATE budget_settings SET no_budget_action = 'ignore' WHERE tenant_id = '" + A + "'");
      String f3 = facture("INTERNET-2066-03", "2066-04-01", null, "6282", 50);
      soumettreFacture(f3);
      assertThat(texte("SELECT COALESCE(budget_warning, 'aucune') FROM ap_invoices WHERE id = '" + f3 + "'")).isEqualTo("aucune");
    } finally {
      owner("UPDATE budget_settings SET no_budget_action = 'warn' WHERE tenant_id = '" + A + "'");
    }
  }
}
