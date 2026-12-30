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
 * V109 — notes de frais : saisie TTC et TVA calculée, contrôles (justificatif, plafond), numéro à la
 * soumission, approbation par un tiers habilité, comptabilisation (HT + TVA / « à rembourser »),
 * remboursement en trésorerie, gardes et confidentialité (chacun ne voit que ses notes).
 */
@SpringBootTest
class NotesDeFraisIT {

  private static final String DATABASE = "qerp_it_notes_de_frais";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String COMPTABLE = PostgresFixture.ALPHA_USER;
  private static final String SALARIE = "aaaaaaaa-0000-0000-0000-0000000109c1";
  private static final String COLLEGUE = "aaaaaaaa-0000-0000-0000-0000000109c2";
  private static final String APPROBATEUR = "aaaaaaaa-0000-0000-0000-0000000109a1";
  private static final String CONTROLEUR = "aaaaaaaa-0000-0000-0000-0000000109b1";
  private static final String EMPLOYE = "e1090000-0000-0000-0000-000000000001";
  private static final String CATEGORIE = "c1090000-0000-0000-0000-000000000001";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    StringBuilder sql = new StringBuilder();
    for (String u : new String[] {SALARIE, COLLEGUE, APPROBATEUR, CONTROLEUR}) {
      sql.append("INSERT INTO auth.users (id) VALUES ('").append(u).append("') ON CONFLICT DO NOTHING;")
          .append("INSERT INTO profiles (id, tenant_id, full_name) VALUES ('").append(u).append("', '").append(A).append("', 'U') ON CONFLICT (id) DO NOTHING;");
    }
    sql.append("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('").append(A).append("', '6251', 'Voyages et déplacements', 'expense') ON CONFLICT DO NOTHING;")
        .append("INSERT INTO tax_codes (id, tenant_id, code, name, rate, gl_account_id) SELECT 'b1090000-0000-0000-0000-000000000018', '").append(A)
        .append("', 'TVA18NDF', 'TVA 18 %', 18, id FROM gl_accounts WHERE tenant_id = '").append(A).append("' AND code = '4452' ON CONFLICT DO NOTHING;")
        .append("INSERT INTO expense_categories (id, tenant_id, code, name, gl_account_id, default_tax_code_id, receipt_required_above, max_amount_per_line)")
        .append(" SELECT '").append(CATEGORIE).append("', '").append(A).append("', 'DEPL', 'Déplacements', id, 'b1090000-0000-0000-0000-000000000018', 10000, 500000")
        .append(" FROM gl_accounts WHERE tenant_id = '").append(A).append("' AND code = '6251' ON CONFLICT DO NOTHING;")
        .append("INSERT INTO hr_payroll_settings (tenant_id, currency_code, employer_contribution_pct) VALUES ('").append(A).append("', 'XOF', 0) ON CONFLICT (tenant_id) DO NOTHING;")
        .append("INSERT INTO hr_movement_references (tenant_id, kind, code, label, active) VALUES ('").append(A).append("', 'contract_type', 'cdi', 'CDI', true)")
        .append(" ON CONFLICT (tenant_id, kind, code) DO NOTHING;")
        .append("INSERT INTO employees (id, tenant_id, matricule, first_name, last_name, contract_type, hire_date, base_salary, currency, status) VALUES ('")
        .append(EMPLOYE).append("', '").append(A).append("', 'NDF-1', 'Awa', 'Ouédraogo', 'CDI', CURRENT_DATE, 100000, 'XOF', 'active') ON CONFLICT DO NOTHING;")
        // Caisse de la société : un remboursement en espèces laisse un mouvement de trésorerie, que l'annulation doit inverser.
        .append("INSERT INTO bank_accounts (id, tenant_id, name, bank_name, account_number, currency, account_type, gl_account_id, opening_balance, opening_date, is_active)")
        .append(" SELECT 'ca550000-0000-0000-0000-000000000109', '").append(A).append("', 'Caisse NDF', 'Caisse', 'CAISSE-NDF', 'XOF', 'cash', id, 1000000, CURRENT_DATE - 400, true")
        .append(" FROM gl_accounts WHERE tenant_id = '").append(A).append("' AND code = '571' ON CONFLICT DO NOTHING;");
    owner(sql.toString());
    PostgresFixture.grantRoles(DATABASE, COMPTABLE, "accountant", A, SALARIE, "expense_clerk", A, COLLEGUE, "expense_clerk", A,
        APPROBATEUR, "expense_approver", A, CONTROLEUR, "admin", A);
  }

  private static String note(String user) throws SQLException {
    return asUser(user, "INSERT INTO expense_reports (tenant_id, employee_id, purpose, status) VALUES (get_user_tenant_id(auth.uid()), '" + EMPLOYE
        + "', 'Mission Bobo-Dioulasso', 'draft') RETURNING id::text");
  }

  private static void ligne(String user, String note, int no, int ttc, String justificatif) throws SQLException {
    asUser(user, "INSERT INTO expense_lines (report_id, line_no, expense_date, category_id, description, amount, receipt_ref) VALUES ('" + note + "', " + no
        + ", CURRENT_DATE, '" + CATEGORIE + "', 'Hôtel', " + ttc + ", " + (justificatif == null ? "NULL" : "'" + justificatif + "'") + ") RETURNING id::text");
  }

  private static String pendingApproval(String note) {
    return texte("SELECT id::text FROM expense_report_approvals WHERE report_id = '" + note + "' AND status = 'pending' ORDER BY level_order LIMIT 1");
  }

  private static String ecriture(String colonne, String note) {
    return texte("SELECT je.journal_code || ' ' || string_agg(g.code || ':' || l.debit::numeric(18,0) || '/' || l.credit::numeric(18,0), ' ' ORDER BY g.code)"
        + " FROM expense_reports r JOIN journal_entries je ON je.id = r." + colonne + " JOIN journal_lines l ON l.entry_id = je.id"
        + " JOIN gl_accounts g ON g.id = l.account_id WHERE r.id = '" + note + "' GROUP BY je.journal_code");
  }

  @Test
  @DisplayName("cycle complet : TVA calculée sur le TTC, justificatif exigé, approbation par un tiers, écriture, remboursement")
  void cycleComplet() throws SQLException {
    String n = note(SALARIE);
    ligne(SALARIE, n, 1, 59000, null);
    assertThat(texte("SELECT total::numeric(18,0) || ' ' || subtotal::numeric(18,0) || ' ' || tax_amount::numeric(18,0) FROM expense_reports WHERE id = '" + n + "'"))
        .as("59 000 TTC à 18 % : 9 000 de TVA, 50 000 HT").isEqualTo("59000 50000 9000");
    assertThatThrownBy(() -> asUser(SALARIE, "SELECT expense_report_submit('" + n + "')::text")).hasMessageContaining("justificatif exigé");
    asUser(SALARIE, "UPDATE expense_lines SET receipt_ref = 'Facture hôtel 2041' WHERE report_id = '" + n + "' RETURNING id::text");
    asUser(SALARIE, "SELECT expense_report_submit('" + n + "')::text");
    assertThat(texte("SELECT status || ' ' || (report_number LIKE 'NDF-%')::text FROM expense_reports WHERE id = '" + n + "'")).isEqualTo("submitted true");

    assertThatThrownBy(() -> asUser(SALARIE, "UPDATE expense_lines SET amount = 1 WHERE report_id = '" + n + "' RETURNING id::text"))
        .as("note soumise : lignes figées").hasMessageContaining("plus modifiables");
    assertThatThrownBy(() -> asUser(SALARIE, "SELECT expense_report_decide('" + pendingApproval(n) + "', true, NULL)"))
        .as("l'auteur n'approuve pas sa note").isInstanceOf(SQLException.class);
    assertThat(asUser(APPROBATEUR, "SELECT expense_report_decide('" + pendingApproval(n) + "', true, 'OK')")).isEqualTo("approved");

    asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text");
    assertThat(ecriture("journal_entry_id", n)).isEqualTo("OD 422:0/59000 4452:9000/0 6251:50000/0");
    asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE, 'cash', NULL, 'Caisse')::text");
    assertThat(ecriture("payment_journal_entry_id", n)).isEqualTo("BQ 422:59000/0 571:0/59000");
    // V458 (D7 c) : les lignes du compte du personnel portent le salarié de la note, pour un solde par salarié exact.
    assertThat(texte("SELECT count(*)::text FROM journal_lines jl JOIN expense_reports r ON jl.entry_id IN (r.journal_entry_id, r.payment_journal_entry_id)"
        + " JOIN gl_accounts g ON g.id = jl.account_id WHERE r.id = '" + n + "' AND g.code = '422' AND jl.employee_id = r.employee_id")).isEqualTo("2");
    assertThat(texte("SELECT count(*)::text FROM journal_lines jl JOIN expense_reports r ON jl.entry_id IN (r.journal_entry_id, r.payment_journal_entry_id)"
        + " JOIN gl_accounts g ON g.id = jl.account_id WHERE r.id = '" + n + "' AND g.code <> '422' AND jl.employee_id IS NOT NULL")).isEqualTo("0");
    assertThat(texte("SELECT status FROM expense_reports WHERE id = '" + n + "'")).isEqualTo("paid");
  }

  @Test
  @DisplayName("rejet motivé puis nouvelle soumission ; plafond de catégorie ; gardes ; confidentialité")
  void rejetGardesConfidentialite() throws SQLException {
    String n = note(SALARIE);
    ligne(SALARIE, n, 1, 600000, "Billet");
    assertThatThrownBy(() -> asUser(SALARIE, "SELECT expense_report_submit('" + n + "')::text")).hasMessageContaining("plafond de la catégorie");
    asUser(SALARIE, "UPDATE expense_lines SET amount = 8000 WHERE report_id = '" + n + "' RETURNING id::text");
    asUser(SALARIE, "SELECT expense_report_submit('" + n + "')::text");
    assertThatThrownBy(() -> asUser(APPROBATEUR, "SELECT expense_report_decide('" + pendingApproval(n) + "', false, '')")).hasMessageContaining("Motif");
    asUser(APPROBATEUR, "SELECT expense_report_decide('" + pendingApproval(n) + "', false, 'Joindre le billet')");
    assertThat(texte("SELECT status || ' ' || rejection_reason FROM expense_reports WHERE id = '" + n + "'")).isEqualTo("rejected Joindre le billet");
    asUser(SALARIE, "UPDATE expense_reports SET purpose = 'Mission corrigée' WHERE id = '" + n + "' RETURNING id::text");
    asUser(SALARIE, "SELECT expense_report_submit('" + n + "')::text");

    assertThatThrownBy(() -> asUser(SALARIE, "UPDATE expense_reports SET status = 'approved' WHERE id = '" + n + "' RETURNING id::text"))
        .as("statut par les fonctions seulement").isInstanceOf(SQLException.class);
    assertThatThrownBy(() -> asUser(SALARIE, "INSERT INTO expense_reports (tenant_id, employee_id, status) VALUES (get_user_tenant_id(auth.uid()), '" + EMPLOYE
        + "', 'approved') RETURNING id::text")).hasMessageContaining("brouillon");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text")).hasMessageContaining("approuvée");

    assertThat(asUser(COLLEGUE, "SELECT count(*)::text FROM expense_reports WHERE id = '" + n + "'")).as("un collègue ne voit pas la note").isEqualTo("0");
    assertThat(asUser(APPROBATEUR, "SELECT count(*)::text FROM expense_reports WHERE id = '" + n + "'")).as("l'approbateur la voit").isEqualTo("1");
    String id = UUID.randomUUID().toString();
    assertThatThrownBy(() -> asUser(SALARIE, "INSERT INTO expense_categories (id, tenant_id, code, name, gl_account_id) SELECT '" + id
        + "', get_user_tenant_id(auth.uid()), 'X', 'X', gl_account_id FROM expense_categories LIMIT 1 RETURNING id::text"))
        .as("catégories : droit expenses.settings").hasMessageContaining("row-level security");
    assertThatThrownBy(() -> owner("INSERT INTO expense_categories (tenant_id, code, name, gl_account_id) SELECT '" + A
        + "', 'REGROUP', 'Regroupement', id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '411'"))
        .as("V110 : compte de charge imputable exigé").hasStackTraceContaining("compte de charge actif et imputable");
  }

  @Test
  @DisplayName("V112 : barème kilométrique, dépense en devise, avance imputée au remboursement puis restituée")
  void avancesBaremesDevises() throws SQLException {
    owner("INSERT INTO expense_rates (id, tenant_id, kind, code, name, unit, rate, category_id) VALUES ('d1120000-0000-0000-0000-000000000001', '" + A
        + "', 'mileage', 'KM', 'Indemnité kilométrique', 'km', 150, '" + CATEGORIE + "') ON CONFLICT DO NOTHING");
    String n = note(SALARIE);
    asUser(SALARIE, "INSERT INTO expense_lines (report_id, line_no, expense_date, rate_id, quantity, description, amount) VALUES ('" + n
        + "', 1, CURRENT_DATE, 'd1120000-0000-0000-0000-000000000001', 100, 'Trajet Ouaga-Koudougou', 1) RETURNING id::text");
    asUser(SALARIE, "INSERT INTO expense_lines (report_id, line_no, expense_date, category_id, description, amount, original_currency, original_amount, exchange_rate,"
        + " receipt_ref, tax_code_id) VALUES ('" + n + "', 2, CURRENT_DATE, '" + CATEGORIE + "', 'Hôtel Paris', 1, 'EUR', 100, 655.957, 'Facture', NULL) RETURNING id::text");
    assertThat(texte("SELECT string_agg(amount::numeric(18,2)::text || '/' || tax_amount::numeric(18,2)::text, ' ' ORDER BY line_no) FROM expense_lines WHERE report_id = '" + n + "'"))
        .as("100 km × 150 sans TVA ; 100 EUR au cours 655,957 (TVA 18 % de la catégorie sur la contre-valeur)").isEqualTo("15000.00/0.00 65595.70/10006.12");

    asUser(SALARIE, "SELECT expense_report_submit('" + n + "')::text");
    asUser(APPROBATEUR, "SELECT expense_report_decide('" + pendingApproval(n) + "', true, NULL)");
    asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text");

    String avance = asUser(COMPTABLE, "SELECT expense_advance_pay('" + EMPLOYE + "', CURRENT_DATE, 30000, 'Mission', 'cash', NULL, NULL)::text");
    assertThat(texte("SELECT advance_number LIKE 'AVS-%' FROM expense_advances WHERE id = '" + avance + "'")).isEqualTo("t");
    assertThat(texte("SELECT je.journal_code || ' ' || string_agg(g.code || ':' || l.debit::numeric(18,0) || '/' || l.credit::numeric(18,0), ' ' ORDER BY g.code)"
        + " FROM expense_advances a JOIN journal_entries je ON je.id = a.journal_entry_id JOIN journal_lines l ON l.entry_id = je.id JOIN gl_accounts g ON g.id = l.account_id"
        + " WHERE a.id = '" + avance + "' GROUP BY je.journal_code")).isEqualTo("BQ 4211:30000/0 571:0/30000");

    asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE, 'cash', NULL, NULL, true)::text");
    assertThat(texte("SELECT advance_applied::numeric(18,0)::text FROM expense_reports WHERE id = '" + n + "'")).isEqualTo("30000");
    assertThat(texte("SELECT amount_applied::numeric(18,0)::text FROM expense_advances WHERE id = '" + avance + "'")).isEqualTo("30000");
    assertThat(ecriture("payment_journal_entry_id", n)).as("reste 80 595,70 − 30 000 payé en caisse").isEqualTo("BQ 422:50596/0 571:0/50596");

    String avance2 = asUser(COMPTABLE, "SELECT expense_advance_pay('" + EMPLOYE + "', CURRENT_DATE, 5000, 'Divers', 'cash', NULL, NULL)::text");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_advance_refund('" + avance2 + "', CURRENT_DATE, 6000, 'cash', NULL, NULL)::text")).hasMessageContaining("solde");
    asUser(COMPTABLE, "SELECT expense_advance_refund('" + avance2 + "', CURRENT_DATE, 5000, 'cash', NULL, NULL)::text");
    assertThat(asUser(SALARIE, "SELECT count(*)::text FROM expense_advances")).as("avances : comptabilité et trésorerie seulement").isEqualTo("0");
  }

  private String noteApprouvee(int ttc) throws SQLException {
    String n = note(SALARIE);
    ligne(SALARIE, n, 1, ttc, "Facture");
    asUser(SALARIE, "SELECT expense_report_submit('" + n + "')::text");
    asUser(APPROBATEUR, "SELECT expense_report_decide('" + pendingApproval(n) + "', true, NULL)");
    return n;
  }

  private static String concordance(String zone) throws SQLException {
    return asUser(COMPTABLE, "SELECT difference::numeric(18,2) || ' ' || status FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = '" + zone + "'");
  }

  private static String lettres422(String note) {
    return texte("SELECT count(*) || ' ' || count(DISTINCT jl.lettering_code) || ' ' || count(*) FILTER (WHERE jl.lettering_code IS NULL)"
        + " FROM journal_lines jl JOIN gl_accounts g ON g.id = jl.account_id JOIN expense_reports r ON jl.entry_id IN (r.journal_entry_id, r.payment_journal_entry_id)"
        + " WHERE r.id = '" + note + "' AND g.code = '422'");
  }

  @Test
  @DisplayName("V470 : remboursement lettré puis annulé par un tiers, comptabilisation annulée, note corrigée et reprise ; concordance exacte")
  void annulationsEtLettrage() throws SQLException {
    String n = noteApprouvee(59000);
    asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text");
    String paiement = asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE, 'cash', NULL, 'Caisse')::text");
    assertThat(lettres422(n)).as("dette et remboursement lettrés ensemble").isEqualTo("2 1 0");
    assertThat(concordance("EXP_PAYABLE")).isEqualTo("0.00 pass");

    assertThatThrownBy(() -> asUser(SALARIE, "SELECT expense_payment_cancel('" + n + "', 'Erreur', CURRENT_DATE)::text")).hasMessageContaining("expenses.cancel");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_payment_cancel('" + n + "', 'Erreur de bénéficiaire', CURRENT_DATE)::text"))
        .as("celui qui a remboursé n'annule pas").hasMessageContaining("Séparation des tâches");
    // Mouvement rapproché d'un relevé : la banque l'a exécuté, l'annulation est refusée.
    owner("UPDATE bank_transactions SET is_reconciled = true WHERE journal_entry_id = '" + paiement + "'");
    assertThatThrownBy(() -> asUser(CONTROLEUR, "SELECT expense_payment_cancel('" + n + "', 'Erreur de bénéficiaire', CURRENT_DATE)::text")).hasMessageContaining("rapproché");
    owner("UPDATE bank_transactions SET is_reconciled = false WHERE journal_entry_id = '" + paiement + "'");
    assertThatThrownBy(() -> asUser(CONTROLEUR, "SELECT expense_payment_cancel('" + n + "', ' ', CURRENT_DATE)::text")).hasMessageContaining("Motif");
    assertThatThrownBy(() -> asUser(CONTROLEUR, "SELECT expense_report_reopen('" + n + "', 'Erreur', CURRENT_DATE)::text")).hasMessageContaining("d'abord le remboursement");

    String contre = asUser(CONTROLEUR, "SELECT expense_payment_cancel('" + n + "', 'Erreur de bénéficiaire', CURRENT_DATE)::text");
    assertThat(texte("SELECT status || ' ' || (payment_journal_entry_id IS NULL) || ' ' || (paid_at IS NULL) FROM expense_reports WHERE id = '" + n + "'")).isEqualTo("posted true true");
    assertThat(texte("SELECT count(*) || ' ' || sum(amount)::numeric(18,0) FROM bank_transactions WHERE journal_entry_id IN ('" + paiement + "', '" + contre + "')"))
        .as("mouvement de caisse et son inverse").isEqualTo("2 0");
    assertThat(texte("SELECT count(*)::text FROM journal_lines jl JOIN expense_reports r ON r.journal_entry_id = jl.entry_id WHERE r.id = '" + n + "' AND jl.lettering_code IS NOT NULL"))
        .as("dette délettrée").isEqualTo("0");
    assertThat(texte("SELECT end_reason FROM gl_letterings WHERE expense_report_id = '" + n + "'")).isEqualTo("cancelled");
    assertThat(concordance("EXP_PAYABLE")).isEqualTo("0.00 pass");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT reverse_journal_entry('" + contre + "', CURRENT_DATE, 'Essai')::text"))
        .as("l'annulation porte un mouvement de trésorerie : elle ne se contre-passe pas au grand livre").hasMessageContaining("mouvement de trésorerie");

    asUser(CONTROLEUR, "SELECT expense_report_reopen('" + n + "', 'Mauvaise catégorie', CURRENT_DATE)::text");
    assertThat(texte("SELECT status || ' ' || rejection_reason || ' ' || (journal_entry_id IS NULL) || ' ' || (report_number LIKE 'NDF-%') FROM expense_reports WHERE id = '" + n + "'"))
        .isEqualTo("rejected Mauvaise catégorie true true");
    assertThat(texte("SELECT count(*) || ' ' || count(jl.lettering_code) FROM expense_cancellations c JOIN journal_lines jl ON jl.entry_id IN (c.original_entry_id, c.reversal_entry_id)"
        + " JOIN gl_accounts g ON g.id = jl.account_id WHERE c.report_id = '" + n + "' AND c.kind = 'posting' AND g.code = '422'"))
        .as("dette et contre-passation lettrées : aucun poste ouvert").isEqualTo("2 2");
    String annulation = texte("SELECT reversal_entry_id::text FROM expense_cancellations WHERE report_id = '" + n + "' AND kind = 'posting'");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT reverse_journal_entry('" + annulation + "', CURRENT_DATE, 'Essai')::text"))
        .as("l'écriture d'annulation appartient au module").hasMessageContaining("Notes de frais");
    assertThat(concordance("EXP_PAYABLE")).isEqualTo("0.00 pass");

    // La note corrigée repart dans le circuit avec son numéro.
    asUser(SALARIE, "UPDATE expense_lines SET amount = 47200 WHERE report_id = '" + n + "' RETURNING id::text");
    asUser(SALARIE, "SELECT expense_report_submit('" + n + "')::text");
    asUser(APPROBATEUR, "SELECT expense_report_decide('" + pendingApproval(n) + "', true, NULL)");
    asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text");
    assertThat(ecriture("journal_entry_id", n)).isEqualTo("OD 422:0/47200 4452:7200/0 6251:40000/0");
    asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE, 'cash', NULL, NULL)::text");
    assertThat(lettres422(n)).isEqualTo("2 1 0");
    assertThat(concordance("EXP_PAYABLE")).isEqualTo("0.00 pass");
    assertThat(asUser(SALARIE, "SELECT count(*)::text FROM expense_cancellations WHERE report_id = '" + n + "'")).as("l'auteur voit l'histoire de sa note").isEqualTo("2");
    assertThat(asUser(COLLEGUE, "SELECT count(*)::text FROM expense_cancellations")).isEqualTo("0");

    // Note seulement approuvée : renvoyée à son auteur sans écriture.
    String a = noteApprouvee(11800);
    assertThat(asUser(CONTROLEUR, "SELECT expense_report_reopen('" + a + "', 'Doublon', CURRENT_DATE)::text")).isNull();
    assertThat(texte("SELECT r.status || ' ' || c.kind FROM expense_reports r JOIN expense_cancellations c ON c.report_id = r.id WHERE r.id = '" + a + "'")).isEqualTo("rejected approval");
  }

  @Test
  @DisplayName("V470 : avance annulée, imputation rendue à l'annulation du remboursement, comptes verrouillés et réservés")
  void avancesAnnuleesEtComptes() throws SQLException {
    String avance = asUser(COMPTABLE, "SELECT expense_advance_pay('" + EMPLOYE + "', CURRENT_DATE, 20000, 'Mission', 'cash', NULL, NULL)::text");
    String n = noteApprouvee(59000);
    asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text");
    asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE, 'cash', NULL, NULL, true)::text");
    assertThat(texte("SELECT amount_applied::numeric(18,0)::text FROM expense_advances WHERE id = '" + avance + "'")).isEqualTo("20000");
    String lettree = "SELECT count(*) || ' ' || count(DISTINCT jl.lettering_code) FROM gl_letterings g JOIN gl_lettering_lines x ON x.lettering_id = g.id JOIN journal_lines jl ON jl.id = x.line_id"
        + " JOIN gl_accounts a ON a.id = jl.account_id WHERE g.expense_advance_id = '" + avance + "' AND g.ended_on IS NULL AND a.code = '4211'";
    assertThat(texte(lettree)).as("V636 : versement et imputation sous une même lettre").isEqualTo("2 1");
    assertThat(texte("SELECT count(*) || ' ' || count(DISTINCT jl.lettering_code) FROM journal_lines jl JOIN gl_accounts g ON g.id = jl.account_id"
        + " WHERE g.code = '422' AND jl.lettering_code = (SELECT code FROM gl_letterings WHERE expense_report_id = '" + n + "' AND ended_on IS NULL)"))
        .as("dette, imputation d'avance et remboursement sous une même lettre").isEqualTo("3 1");
    assertThatThrownBy(() -> asUser(CONTROLEUR, "SELECT expense_advance_cancel('" + avance + "', 'Erreur', CURRENT_DATE)::text")).hasMessageContaining("déjà imputée");
    assertThat(concordance("EXP_ADVANCES")).isEqualTo("0.00 pass");

    asUser(CONTROLEUR, "SELECT expense_payment_cancel('" + n + "', 'Mauvaise caisse', CURRENT_DATE)::text");
    assertThat(texte("SELECT amount_applied::numeric(18,0) || ' ' || (SELECT advance_applied::numeric(18,0) FROM expense_reports WHERE id = '" + n + "') FROM expense_advances WHERE id = '" + avance + "'"))
        .as("l'avance retrouve son solde").isEqualTo("0 0");
    assertThat(texte(lettree)).as("V636 : l'avance rouverte est délettrée").isEqualTo("0 0");
    assertThat(concordance("EXP_ADVANCES")).isEqualTo("0.00 pass");
    assertThat(concordance("EXP_PAYABLE")).isEqualTo("0.00 pass");

    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_advance_cancel('" + avance + "', 'Mission annulée', CURRENT_DATE)::text")).hasMessageContaining("Séparation des tâches");
    asUser(CONTROLEUR, "SELECT expense_advance_cancel('" + avance + "', 'Mission annulée', CURRENT_DATE)::text");
    assertThatThrownBy(() -> asUser(CONTROLEUR, "SELECT expense_advance_cancel('" + avance + "', 'Encore', CURRENT_DATE)::text")).hasMessageContaining("déjà annulée");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_advance_refund('" + avance + "', CURRENT_DATE, 1000, 'cash', NULL, NULL)::text")).hasMessageContaining("annulée");
    asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE, 'cash', NULL, NULL, true)::text");
    assertThat(texte("SELECT advance_applied::numeric(18,0)::text FROM expense_reports WHERE id = '" + n + "'")).as("une avance annulée ne s'impute plus").isEqualTo("0");
    assertThat(concordance("EXP_ADVANCES")).isEqualTo("0.00 pass");

    // D6 : le compte de la dette ne se remplace pas tant qu'une note reste due ; écriture manuelle refusée si réservé.
    String due = noteApprouvee(23600);
    asUser(COMPTABLE, "SELECT expense_report_post('" + due + "', CURRENT_DATE)::text");
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '4281', 'Dettes de frais', 'liability') ON CONFLICT DO NOTHING");
    assertThatThrownBy(() -> asUser(CONTROLEUR, "UPDATE tenant_posting_accounts SET gl_account_id = (SELECT id FROM gl_accounts WHERE code = '4281' AND tenant_id = '" + A
        + "') WHERE role_code = 'EXPENSE_PAYABLE' RETURNING role_code")).hasMessageContaining("solde de notes de frais");
    // Dans le référentiel, 422 et 4211 servent aussi à la paie : le réglage de la paie y fait foi. Le réglage des
    // notes de frais ne réserve qu'un compte qui leur est propre.
    owner("INSERT INTO expense_settings (tenant_id, reserve_gl_accounts) VALUES ('" + A + "', true) ON CONFLICT (tenant_id) DO UPDATE SET reserve_gl_accounts = true");
    String od = asUser(COMPTABLE, "INSERT INTO journal_entries (tenant_id, entry_number, entry_date, description, status, source, created_by) VALUES (get_user_tenant_id(auth.uid()), 'OD-NDF-470', CURRENT_DATE, 'Essai', 'draft', 'manual', auth.uid()) RETURNING id::text");
    String partage = asUser(COMPTABLE, "INSERT INTO journal_lines (entry_id, account_id, debit, credit) SELECT '" + od + "', id, 1000, 0 FROM gl_accounts WHERE tenant_id = '" + A
        + "' AND code = '4211' RETURNING id::text");
    assertThat(partage).as("compte partagé avec la paie : non réservé par ce réglage").isNotNull();
    String ancien = texte("SELECT gl_account_id::text FROM tenant_posting_accounts WHERE tenant_id = '" + A + "' AND role_code = 'EXPENSE_ADVANCE'");
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '4212', 'Avances sur frais de mission', 'asset') ON CONFLICT DO NOTHING;"
        + "UPDATE tenant_posting_accounts SET gl_account_id = (SELECT id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '4212') WHERE tenant_id = '" + A
        + "' AND role_code = 'EXPENSE_ADVANCE'");
    assertThatThrownBy(() -> asUser(COMPTABLE, "INSERT INTO journal_lines (entry_id, account_id, debit, credit) SELECT '" + od + "', id, 1000, 0 FROM gl_accounts WHERE tenant_id = '" + A
        + "' AND code = '4212' RETURNING id::text")).hasMessageContaining("réservé aux notes de frais");
    owner("UPDATE tenant_posting_accounts SET gl_account_id = '" + ancien + "' WHERE tenant_id = '" + A + "' AND role_code = 'EXPENSE_ADVANCE';"
        + "UPDATE expense_settings SET reserve_gl_accounts = false WHERE tenant_id = '" + A + "'; DELETE FROM journal_entries WHERE id = '" + od + "'");
    asUser(COMPTABLE, "SELECT expense_report_pay('" + due + "', CURRENT_DATE, 'cash', NULL, NULL, false)::text");
  }

  private static void bascule(String ancien, String nouveau) {
    owner("SET session_replication_role = replica;"
        + "UPDATE tenant_posting_accounts SET gl_account_id = (SELECT id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + nouveau + "') WHERE tenant_id = '" + A
        + "' AND role_code = 'EXPENSE_PAYABLE'; SET session_replication_role = DEFAULT");
  }

  @Test
  @DisplayName("V635 : compte de dette remplacé, la concordance relit l'ancien compte ; note à cheval signalée à la clôture du premier mois")
  void compteRemplaceEtNoteACheval() throws SQLException {
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '4282', 'Notes de frais à payer', 'liability') ON CONFLICT DO NOTHING");
    String n = noteApprouvee(29500);
    asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text");
    try {
      bascule("422", "4282");
      assertThat(concordance("EXP_PAYABLE")).as("rôle changé sans remplacement : le compte des pièces reste lu").isEqualTo("0.00 pass");
      owner("UPDATE gl_accounts SET replaced_by = (SELECT id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '4282') WHERE tenant_id = '" + A + "' AND code = '422'");
      assertThat(concordance("EXP_PAYABLE")).isEqualTo("0.00 pass");
    } finally {
      owner("UPDATE gl_accounts SET replaced_by = NULL WHERE tenant_id = '" + A + "' AND code = '422'");
      bascule("4282", "422");
    }
    asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE, 'cash', NULL, NULL, false)::text");

    String cheval = note(SALARIE);
    ligne(SALARIE, cheval, 1, 11800, "Facture");
    ligne(SALARIE, cheval, 2, 23600, "Facture");
    asUser(SALARIE, "UPDATE expense_lines SET expense_date = (date_trunc('month', CURRENT_DATE) - interval '2 days')::date WHERE report_id = '" + cheval + "' AND line_no = 1 RETURNING id::text");
    asUser(SALARIE, "SELECT expense_report_submit('" + cheval + "')::text");
    String mois = texte("SELECT to_char(date_trunc('month', CURRENT_DATE) - interval '2 days', 'YYYY-MM')");
    assertThat(asUser(COMPTABLE, "SELECT issues || ' ' || amount::bigint FROM expense_close_issues('" + mois + "') WHERE code = 'STRADDLING_NOTE'"))
        .as("seule la dépense du premier mois compte, hors taxe").isEqualTo("1 10000");
    assertThat(asUser(COMPTABLE, "SELECT issues::text FROM expense_close_issues(to_char(CURRENT_DATE, 'YYYY-MM')) WHERE code = 'STRADDLING_NOTE'")).isEqualTo("0");
  }

  @Test
  @DisplayName("V635 : section du salarié par défaut, projet prioritaire sur son axe, section obligatoire absente refusée à la soumission")
  void sectionDuSalarie() throws SQLException {
    String axe = UUID.randomUUID().toString();
    String section = UUID.randomUUID().toString();
    owner("INSERT INTO analytic_axes (id, tenant_id, code, name) VALUES ('" + axe + "', '" + A + "', 'SVC635', 'Service');"
        + "INSERT INTO analytic_values (id, tenant_id, axis_id, code, name) VALUES ('" + section + "', '" + A + "', '" + axe + "', 'EXPL', 'Exploitation');"
        + "INSERT INTO analytic_rules (tenant_id, axis_id, account_prefix, requirement) VALUES ('" + A + "', '" + axe + "', '625', 'required')");
    try {
      String n = note(SALARIE);
      ligne(SALARIE, n, 1, 11800, "Facture");
      assertThatThrownBy(() -> asUser(SALARIE, "SELECT expense_report_submit('" + n + "')::text"))
          .hasMessageContaining("Service").hasMessageContaining("fiche du salarié");
      owner("INSERT INTO employee_analytics (tenant_id, employee_id, axis_id, value_id) VALUES ('" + A + "', '" + EMPLOYE + "', '" + axe + "', '" + section + "')");
      asUser(SALARIE, "SELECT expense_report_submit('" + n + "')::text");
      asUser(APPROBATEUR, "SELECT expense_report_decide('" + pendingApproval(n) + "', true, NULL)");
      owner("DELETE FROM employee_analytics WHERE employee_id = '" + EMPLOYE + "'");
      assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text")).hasMessageContaining("Section analytique manquante");
      owner("INSERT INTO employee_analytics (tenant_id, employee_id, axis_id, value_id) VALUES ('" + A + "', '" + EMPLOYE + "', '" + axe + "', '" + section + "')");
      asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text");
      assertThat(texte("SELECT string_agg(g.code || ':' || v.code, ' ') FROM expense_reports r JOIN journal_lines l ON l.entry_id = r.journal_entry_id JOIN gl_accounts g ON g.id = l.account_id"
          + " JOIN journal_line_analytics a ON a.line_id = l.id JOIN analytic_values v ON v.id = a.value_id WHERE r.id = '" + n + "'"))
          .as("la charge seule porte la section").isEqualTo("6251:EXPL");
    } finally {
      owner("DELETE FROM analytic_rules WHERE axis_id = '" + axe + "'; DELETE FROM employee_analytics WHERE axis_id = '" + axe + "'");
    }
  }

  @Test
  @DisplayName("V471 : date de comptabilisation contrôlée et proposée, remboursement après la comptabilisation, contrôle avant la clôture")
  void datesEtCloture() throws SQLException {
    String n = noteApprouvee(11800);
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE - 3)::text")).hasMessageContaining("dernière dépense");
    assertThat(asUser(COMPTABLE, "SELECT (expense_report_default_posting_date('" + n + "') = CURRENT_DATE)::text")).isEqualTo("true");
    String periode = texte("SELECT to_char(CURRENT_DATE, 'YYYY-MM')");
    assertThat(asUser(COMPTABLE, "SELECT (issues >= 1) || ' ' || control || ' ' || (detail LIKE '%NDF-%') FROM expense_close_issues('" + periode + "') WHERE code = 'UNPOSTED_NOTE'"))
        .isEqualTo("true warning true");
    assertThat(asUser(SALARIE, "SELECT (amount IS NULL) || ' ' || (detail NOT LIKE '%NDF-%') FROM expense_close_issues('" + periode + "') WHERE code = 'UNPOSTED_NOTE'"))
        .as("numéros et montants masqués à qui ne voit pas toutes les notes").isEqualTo("true true");
    assertThat(asUser(COMPTABLE, "SELECT status || ' ' || blocking FROM gl_close_checklist('" + periode + "') WHERE code = 'EXPENSES'")).isEqualTo("warning false");
    owner("INSERT INTO expense_settings (tenant_id, close_control, posting_date_tolerance_days) VALUES ('" + A + "', 'block', 5)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET close_control = 'block', posting_date_tolerance_days = 5");
    assertThat(asUser(COMPTABLE, "SELECT status || ' ' || blocking FROM gl_close_checklist('" + periode + "') WHERE code = 'EXPENSES'")).isEqualTo("fail true");
    // La clôture du grand livre est réellement refusée (porte de clôture, au nom d'un administrateur de la société).
    assertThatThrownBy(() -> owner("SELECT set_config('request.jwt.claims', '{\"sub\":\"" + CONTROLEUR + "\",\"role\":\"authenticated\"}', false);"
        + " INSERT INTO period_locks (tenant_id, period, module, status) VALUES ('" + A + "', '" + periode + "', 'GL', 'closed')"))
        .hasStackTraceContaining("Notes de frais de la période comptabilisées");
    // Avance ancienne non apurée : signalée à partir de l'âge réglé, jamais sans réglage.
    String vieille = asUser(COMPTABLE, "SELECT expense_advance_pay('" + EMPLOYE + "', CURRENT_DATE - 10, 7000, 'Ancienne', 'cash', NULL, NULL)::text");
    assertThat(asUser(COMPTABLE, "SELECT issues::text FROM expense_close_issues('" + periode + "') WHERE code = 'STALE_ADVANCE'")).isEqualTo("0");
    owner("UPDATE expense_settings SET stale_advance_days = 5 WHERE tenant_id = '" + A + "'");
    assertThat(asUser(COMPTABLE, "SELECT (issues >= 1) || ' ' || (detail LIKE '%AVS-%') FROM expense_close_issues('" + periode + "') WHERE code = 'STALE_ADVANCE'")).isEqualTo("true true");
    owner("UPDATE expense_settings SET stale_advance_days = NULL WHERE tenant_id = '" + A + "'");
    asUser(CONTROLEUR, "SELECT expense_advance_cancel('" + vieille + "', 'Fin du test', CURRENT_DATE)::text");
    asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE - 3)::text");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE - 4, 'cash', NULL, NULL, false)::text"))
        .hasMessageContaining("avant la comptabilisation");
    asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE - 3, 'cash', NULL, NULL, false)::text");
    owner("UPDATE expense_settings SET close_control = 'off', posting_date_tolerance_days = NULL WHERE tenant_id = '" + A + "'");
    assertThat(asUser(COMPTABLE, "SELECT count(*)::text FROM gl_close_checklist('" + periode + "') WHERE code = 'EXPENSES'")).as("contrôle désactivé : étape absente").isEqualTo("0");
    String libre = noteApprouvee(5900);
    asUser(COMPTABLE, "SELECT expense_report_post('" + libre + "', CURRENT_DATE - 20)::text");
    asUser(COMPTABLE, "SELECT expense_report_pay('" + libre + "', CURRENT_DATE - 20, 'cash', NULL, NULL, false)::text");
    owner("UPDATE expense_settings SET close_control = 'warning', posting_date_tolerance_days = 0 WHERE tenant_id = '" + A + "'");

    // Dernière dépense dans une période fermée : la date proposée est le premier jour ouvert qui suit.
    String ancienne = note(SALARIE);
    asUser(SALARIE, "INSERT INTO expense_lines (report_id, line_no, expense_date, category_id, description, amount, receipt_ref) VALUES ('" + ancienne
        + "', 1, CURRENT_DATE - 40, '" + CATEGORIE + "', 'Taxi', 3000, 'Reçu') RETURNING id::text");
    asUser(SALARIE, "SELECT expense_report_submit('" + ancienne + "')::text");
    asUser(APPROBATEUR, "SELECT expense_report_decide('" + pendingApproval(ancienne) + "', true, NULL)");
    assertThat(asUser(COMPTABLE, "SELECT (expense_report_default_posting_date('" + ancienne + "') = CURRENT_DATE - 40)::text")).isEqualTo("true");
    owner("INSERT INTO period_locks (tenant_id, period, module, status) VALUES ('" + A + "', to_char(CURRENT_DATE - 40, 'YYYY-MM'), 'GL', 'closed')");
    assertThat(asUser(COMPTABLE, "SELECT (expense_report_default_posting_date('" + ancienne + "') = (date_trunc('month', CURRENT_DATE - 40) + interval '1 month')::date)::text"))
        .isEqualTo("true");
    owner("DELETE FROM period_locks WHERE tenant_id = '" + A + "' AND period = to_char(CURRENT_DATE - 40, 'YYYY-MM') AND module = 'GL'");
    asUser(CONTROLEUR, "SELECT expense_report_reopen('" + ancienne + "', 'Fin du test', CURRENT_DATE)::text");
  }

  @Test
  @DisplayName("V470 : passage au grand livre à la demande, les pièces en attente s'annulent sans contre-passation")
  void annulationsEnAttenteDePassage() throws SQLException {
    owner("INSERT INTO gl_transfer_settings (tenant_id, module_code, timing) VALUES ('" + A + "', 'EXPENSES', 'on_request')"
        + " ON CONFLICT (tenant_id, module_code) DO UPDATE SET timing = 'on_request'");
    try {
      String n = noteApprouvee(35400);
      String ecriture = asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text");
      assertThat(texte("SELECT status FROM journal_entries WHERE id = '" + ecriture + "'")).isEqualTo("pending");
      String paiement = asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE, 'cash', NULL, NULL, false)::text");
      assertThat(asUser(CONTROLEUR, "SELECT expense_payment_cancel('" + n + "', 'Erreur de caisse', CURRENT_DATE)::text")).as("pas de contre-passation").isNull();
      assertThat(texte("SELECT (SELECT status FROM journal_entries WHERE id = '" + paiement + "') || ' ' || (SELECT sum(amount)::numeric(18,0) FROM bank_transactions"
          + " WHERE id IN (SELECT id FROM bank_transactions WHERE journal_entry_id = '" + paiement + "' UNION SELECT r.id FROM bank_transactions r JOIN bank_transactions o ON o.id = r.reversal_of"
          + " WHERE o.journal_entry_id = '" + paiement + "'))")).as("écriture annulée, caisse rétablie").isEqualTo("cancelled 0");
      assertThat(asUser(CONTROLEUR, "SELECT expense_report_reopen('" + n + "', 'Erreur de montant', CURRENT_DATE)::text")).isNull();
      assertThat(texte("SELECT r.status || ' ' || (SELECT status FROM journal_entries WHERE id = '" + ecriture + "') FROM expense_reports r WHERE r.id = '" + n + "'"))
          .isEqualTo("rejected cancelled");
      assertThat(asUser(COMPTABLE, "SELECT status FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'EXP_PAYABLE'")).isIn("pass", "pending");
    } finally {
      owner("DELETE FROM gl_transfer_settings WHERE tenant_id = '" + A + "' AND module_code = 'EXPENSES'");
    }
  }

  // ─── Outils ───

  @Test
  @DisplayName("V631 : le bénéficiaire n'approuve ni ne se rembourse sa note saisie par un collègue ; règle réglable par société")
  void beneficiaireSepare() throws SQLException {
    try {
      owner("UPDATE employees SET user_id = '" + APPROBATEUR + "' WHERE id = '" + EMPLOYE + "'");
      String n = note(SALARIE);
      ligne(SALARIE, n, 1, 11800, "Facture");
      asUser(SALARIE, "SELECT expense_report_submit('" + n + "')::text");
      assertThatThrownBy(() -> asUser(APPROBATEUR, "SELECT expense_report_decide('" + pendingApproval(n) + "', true, NULL)"))
          .hasMessageContaining("bénéficiaire");
      owner("INSERT INTO expense_settings (tenant_id, beneficiary_separation) VALUES ('" + A + "', false) ON CONFLICT (tenant_id) DO UPDATE SET beneficiary_separation = false");
      assertThat(asUser(APPROBATEUR, "SELECT expense_report_decide('" + pendingApproval(n) + "', true, NULL)")).isEqualTo("approved");
      owner("UPDATE expense_settings SET beneficiary_separation = true WHERE tenant_id = '" + A + "'; UPDATE employees SET user_id = '" + COMPTABLE + "' WHERE id = '" + EMPLOYE + "'");
      asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text");
      assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE, 'cash', NULL, NULL, false)::text")).hasMessageContaining("bénéficiaire");
      assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_advance_pay('" + EMPLOYE + "', CURRENT_DATE, 5000, 'Mission', 'cash', NULL, NULL)::text"))
          .hasMessageContaining("bénéficiaire");
      assertThat(asUser(CONTROLEUR, "SELECT expense_report_pay('" + n + "', CURRENT_DATE, 'cash', NULL, NULL, false)::text")).isNotNull();
    } finally {
      owner("UPDATE employees SET user_id = NULL WHERE id = '" + EMPLOYE + "'; UPDATE expense_settings SET beneficiary_separation = true WHERE tenant_id = '" + A + "'");
    }
  }

  @Test
  @DisplayName("V631 : une avance ne s'impute ni ne se restitue avant sa date ; une restitution s'annule et rend le solde")
  void datesDesAvancesEtRestitutionAnnulee() throws SQLException {
    String n = noteApprouvee(11800);
    asUser(COMPTABLE, "SELECT expense_report_post('" + n + "', CURRENT_DATE)::text");
    String avance = asUser(COMPTABLE, "SELECT expense_advance_pay('" + EMPLOYE + "', CURRENT_DATE + 1, 30000, 'Mission suivante', 'cash', NULL, NULL)::text");
    String avant = texte("SELECT COALESCE(sum(amount_applied), 0)::numeric(18,0)::text FROM expense_advances WHERE id = '" + avance + "'");
    asUser(COMPTABLE, "SELECT expense_report_pay('" + n + "', CURRENT_DATE, 'cash', NULL, NULL, true)::text");
    assertThat(texte("SELECT amount_applied::numeric(18,0)::text FROM expense_advances WHERE id = '" + avance + "'"))
        .as("l'avance de demain ne règle pas la note d'aujourd'hui").isEqualTo(avant).isEqualTo("0");

    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_advance_refund('" + avance + "', CURRENT_DATE, 10000, 'cash', NULL, NULL)::text"))
        .hasMessageContaining("avant l'avance");
    asUser(COMPTABLE, "SELECT expense_advance_refund('" + avance + "', CURRENT_DATE + 1, 10000, 'cash', NULL, NULL)::text");
    String restitution = texte("SELECT id::text FROM expense_advance_movements WHERE advance_id = '" + avance + "' AND kind = 'refund'");
    assertThatThrownBy(() -> asUser(CONTROLEUR, "SELECT expense_advance_cancel('" + avance + "', 'Mission annulée', CURRENT_DATE + 1)::text"))
        .hasMessageContaining("annulez d'abord la restitution");
    assertThatThrownBy(() -> asUser(COMPTABLE, "SELECT expense_advance_refund_cancel('" + restitution + "', 'Erreur de caisse', CURRENT_DATE + 1)::text"))
        .hasMessageContaining("Séparation des tâches");
    String inverse = asUser(CONTROLEUR, "SELECT expense_advance_refund_cancel('" + restitution + "', 'Erreur de caisse', CURRENT_DATE + 1)::text");
    assertThat(texte("SELECT a.amount_refunded::numeric(18,0) || ' ' || (m.reversal_entry_id = '" + inverse + "') FROM expense_advances a"
        + " JOIN expense_advance_movements m ON m.advance_id = a.id WHERE m.id = '" + restitution + "'")).isEqualTo("0 true");
    assertThat(texte("SELECT sum(t.amount)::numeric(18,0)::text FROM bank_transactions t JOIN expense_advance_movements m ON t.journal_entry_id IN (m.journal_entry_id, m.reversal_entry_id)"
        + " WHERE m.id = '" + restitution + "'")).as("la caisse retrouve son solde").isEqualTo("0");
    assertThat(asUser(COMPTABLE, "SELECT difference::numeric(18,2) || ' ' || status FROM gl_subledger_reconciliation(CURRENT_DATE + 1) WHERE area = 'EXP_ADVANCES'"))
        .isEqualTo("0.00 pass");
    assertThatThrownBy(() -> asUser(CONTROLEUR, "SELECT expense_advance_refund_cancel('" + restitution + "', 'Encore', CURRENT_DATE + 1)::text")).hasMessageContaining("déjà annulée");
    asUser(CONTROLEUR, "SELECT expense_advance_cancel('" + avance + "', 'Mission annulée', CURRENT_DATE + 1)::text");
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
