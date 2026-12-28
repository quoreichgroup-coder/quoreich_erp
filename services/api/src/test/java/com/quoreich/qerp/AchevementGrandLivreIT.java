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
 * Audit 72, V541 à V544 : réouverture exceptionnelle d'un exercice clos, import d'écritures avec journal et sections,
 * reprise des factures clients ouvertes, TVA exigible à l'encaissement.
 */
@SpringBootTest
class AchevementGrandLivreIT {

  private static final String DATABASE = "qerp_it_achevement_grand_livre";
  private static final String T = "33333333-3333-3333-3333-333333333541";
  private static final String U1 = "cccccccc-0000-0000-0000-000000000541";
  private static final String U2 = "cccccccc-0000-0000-0000-000000000542";
  private static final String LECTEUR = "cccccccc-0000-0000-0000-000000000543";
  private static final String CLIENT = "c0000054-0000-0000-0000-000000000001";
  private static final String FOURNISSEUR = "f0000054-0000-0000-0000-000000000001";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    if (!texte("SELECT count(*) FROM tenants WHERE id = '" + T + "'").equals("0")) {
      return;
    }
    owner("INSERT INTO tenants (id, name) VALUES ('" + T + "', 'Sahel Conseil et Travaux');"
        + "INSERT INTO auth.users (id) VALUES ('" + U1 + "'), ('" + U2 + "'), ('" + LECTEUR + "');"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + U1 + "', '" + T + "', 'Awa Comptable'), ('" + U2 + "', '" + T
        + "', 'Issa Directeur'), ('" + LECTEUR + "', '" + T + "', 'Moussa Lecteur') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    PostgresFixture.completeCompanyFixture(DATABASE, T);
    PostgresFixture.applySyscohada(DATABASE, T);
    PostgresFixture.grantRoles(DATABASE, U1, "admin", T);
    PostgresFixture.grantRoles(DATABASE, U2, "admin", T);
    PostgresFixture.grantRoles(DATABASE, LECTEUR, "viewer", T);
    owner("INSERT INTO customers (id, tenant_id, name, tax_id) VALUES ('" + CLIENT + "', '" + T + "', 'Mairie de Koudougou', 'IFU-C541');"
        + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + FOURNISSEUR + "', '" + T + "', 'Cabinet Zongo');"
        + "INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + T + "', '44391', 'TVA facturée non encore exigible', 'liability'), ('"
        + T + "', '44591', 'TVA récupérable non encore exigible', 'asset') ON CONFLICT DO NOTHING;"
        + "INSERT INTO gl_control_settings (tenant_id, close_checklist_blocking) VALUES ('" + T + "', false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET close_checklist_blocking = false");
    String premier = as(U1, "SELECT create_fiscal_year('2031-01-01')::text");
    String second = as(U1, "SELECT create_fiscal_year('2032-01-01')::text");
    as(U1, "SELECT open_fiscal_year('" + premier + "')::text");
    as(U1, "SELECT open_fiscal_year('" + second + "')::text");
  }

  // ─── V541 ───

  @Test
  @DisplayName("exercice clos rouvert par une autre personne, avec motif, résultat annulé, puis clôturé de nouveau sans doublon")
  void reouvertureDExercice() throws SQLException {
    // Société à part : les périodes closes ici ne gênent pas les autres essais.
    String s = "33333333-3333-3333-3333-333333333599";
    String cloture = "cccccccc-0000-0000-0000-000000000598";
    String autre = "cccccccc-0000-0000-0000-000000000599";
    owner("INSERT INTO tenants (id, name) VALUES ('" + s + "', 'Faso Négoce');INSERT INTO auth.users (id) VALUES ('" + cloture + "'), ('" + autre + "');"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + cloture + "', '" + s + "', 'Awa'), ('" + autre + "', '" + s
        + "', 'Issa') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    PostgresFixture.completeCompanyFixture(DATABASE, s);
    PostgresFixture.applySyscohada(DATABASE, s);
    PostgresFixture.grantRoles(DATABASE, cloture, "admin", s);
    PostgresFixture.grantRoles(DATABASE, autre, "admin", s);
    owner("INSERT INTO gl_control_settings (tenant_id, close_checklist_blocking) VALUES ('" + s + "', false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET close_checklist_blocking = false");
    String fy = as(cloture, "SELECT create_fiscal_year('2031-01-01')::text");
    String fy2 = as(cloture, "SELECT create_fiscal_year('2032-01-01')::text");
    as(cloture, "SELECT open_fiscal_year('" + fy + "')::text");
    as(cloture, "SELECT open_fiscal_year('" + fy2 + "')::text");
    ecriture(s, cloture, "2031-05-10", "411", "701", 900_000);
    ecriture(s, cloture, "2031-06-10", "601", "521", 300_000);
    assertThatThrownBy(() -> as(autre, "SELECT reopen_fiscal_year('" + fy + "', 'Essai')::text")).hasMessageContaining("n'est pas clôturé");
    for (int m = 1; m <= 12; m++) {
      for (String mod : new String[] {"SALES", "PURCHASING", "INVENTORY", "AR", "AP", "TREASURY", "ASSETS", "PAYROLL", "GL"}) {
        as(cloture, "SELECT set_period_status('" + String.format("2031-%02d", m) + "', '" + mod + "', 'closed')::text");
      }
    }
    as(cloture, "SELECT close_fiscal_year('" + fy + "')::text");
    String clo = texte("SELECT result_entry_id::text FROM fiscal_years WHERE id = '" + fy + "'");

    assertThatThrownBy(() -> as(autre, "SELECT reopen_fiscal_year('" + fy + "', '  ')::text")).hasMessageContaining("Motif obligatoire");
    assertThatThrownBy(() -> as(cloture, "SELECT reopen_fiscal_year('" + fy + "', 'Facture oubliée')::text")).hasMessageContaining("autre personne");
    String rendu = as(autre, "SELECT reopen_fiscal_year('" + fy + "', 'Facture de gardiennage oubliée')::text");
    assertThat(rendu).contains("reversal_entry_id");
    assertThat(texte("SELECT status || ' ' || coalesce(result_amount::text, '-') || ' ' || coalesce(result_entry_id::text, '-') || ' ' || reopen_count FROM fiscal_years WHERE id = '" + fy + "'"))
        .isEqualTo("open - - 1");
    assertThat(texte("SELECT status FROM journal_entries WHERE id = '" + clo + "'")).isEqualTo("reversed");
    // Résultat annulé : 131 revient à zéro, les comptes de gestion retrouvent leur solde, le compte de résultat est inchangé.
    assertThat(solde(s, "131")).isEqualTo("0.00");
    assertThat(solde(s, "701")).isEqualTo("-900000.00");
    assertThat(as(autre, "SELECT COALESCE(sum(amount), 0)::int::text FROM report_compute('CR_SYSCOHADA', '" + s + "', '2031-01-01', '2031-12-31') WHERE line_code = 'XI'")).isEqualTo("600000");
    assertThat(texte("SELECT action || ' ' || reason FROM fiscal_calendar_audit WHERE tenant_id = '" + s + "' ORDER BY seq DESC LIMIT 1"))
        .isEqualTo("fiscal_year_reopened Facture de gardiennage oubliée");
    // Les périodes restent closes : rien ne se comptabilise sans rouvrir la période, avec son propre motif.
    assertThatThrownBy(() -> ecriture(s, cloture, "2031-12-20", "601", "521", 50_000)).hasMessageContaining("2031-12");
    as(autre, "SELECT set_period_status('2031-12', 'GL', 'open', 'Facture de gardiennage oubliée')::text");
    ecriture(s, cloture, "2031-12-20", "601", "521", 50_000);
    as(autre, "SELECT set_period_status('2031-12', 'GL', 'closed')::text");
    as(cloture, "SELECT close_fiscal_year('" + fy + "')::text");
    assertThat(texte("SELECT f.status || ' ' || f.result_amount::int || ' ' || e.entry_number FROM fiscal_years f JOIN journal_entries e ON e.id = f.result_entry_id WHERE f.id = '" + fy + "'"))
        .isEqualTo("closed 550000 CLO-2031-2");
    assertThat(solde(s, "131")).isEqualTo("-550000.00");
    assertThat(solde(s, "701")).isEqualTo("0.00");
    assertThat(as(autre, "SELECT count(*)::text FROM gl_audit_chain_breaks()")).isEqualTo("0");

    // Séparation désactivée par la société : la même personne peut rouvrir, le droit reste exigé.
    owner("INSERT INTO fiscal_close_settings (tenant_id, reopen_second_person) VALUES ('" + s + "', false) ON CONFLICT (tenant_id) DO UPDATE SET reopen_second_person = false");
    as(cloture, "SELECT reopen_fiscal_year('" + fy + "', 'Seconde correction')::text");
    assertThat(solde(s, "131")).isEqualTo("0.00");
    assertThatThrownBy(() -> as(LECTEUR, "SELECT reopen_fiscal_year('" + fy + "', 'Essai')::text")).hasMessageContaining("Droit requis");
  }

  // ─── V545 ───

  @Test
  @DisplayName("société sans Stocks ni Trésorerie : l'exercice se clôture quand même")
  void clotureSansModuleAuxiliaire() throws SQLException {
    String s = "33333333-3333-3333-3333-333333333545";
    String u = "cccccccc-0000-0000-0000-000000000545";
    owner("INSERT INTO tenants (id, name) VALUES ('" + s + "', 'Cabinet Sahel Conseil');INSERT INTO auth.users (id) VALUES ('" + u + "');"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + u + "', '" + s + "', 'Mariam') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    PostgresFixture.completeCompanyFixture(DATABASE, s);
    PostgresFixture.applySyscohada(DATABASE, s);
    PostgresFixture.grantRoles(DATABASE, u, "admin", s);
    owner("UPDATE tenant_modules SET status = 'inactive' WHERE tenant_id = '" + s + "' AND module_name IN ('Inventory', 'Treasury')");
    owner("INSERT INTO gl_control_settings (tenant_id, close_checklist_blocking) VALUES ('" + s + "', false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET close_checklist_blocking = false");
    String fy = as(u, "SELECT create_fiscal_year('2031-01-01')::text");
    as(u, "SELECT open_fiscal_year('" + fy + "')::text");
    for (int m = 1; m <= 12; m++) {
      for (String mod : new String[] {"SALES", "PURCHASING", "INVENTORY", "AR", "AP", "TREASURY", "ASSETS", "PAYROLL", "GL"}) {
        as(u, "SELECT set_period_status('" + String.format("2031-%02d", m) + "', '" + mod + "', 'closed')::text");
      }
    }
    as(u, "SELECT close_fiscal_year('" + fy + "')::text");
    assertThat(texte("SELECT status FROM fiscal_years WHERE id = '" + fy + "'")).isEqualTo("closed");
    assertThat(texte("SELECT count(*) FROM inventory_period_closes WHERE tenant_id = '" + s + "'")).as("rien à photographier").isEqualTo("0");
  }

  // ─── V542 ───

  @Test
  @DisplayName("import : journal choisi, sections reconnues, erreurs dites ligne par ligne, fichier sans ces colonnes inchangé")
  void importAvecJournalEtSections() throws SQLException {
    owner("INSERT INTO analytic_axes (tenant_id, code, name) VALUES ('" + T + "', 'SITE', 'Site'), ('" + T + "', 'DEP', 'Département');"
        + "INSERT INTO analytic_values (tenant_id, axis_id, code, name) SELECT '" + T + "', id, 'OUAGA', 'Ouagadougou' FROM analytic_axes WHERE tenant_id = '" + T + "' AND code = 'SITE';"
        + "INSERT INTO analytic_values (tenant_id, axis_id, code, name) SELECT '" + T + "', id, x.c, x.c FROM analytic_axes, (VALUES ('OUAGA'), ('TECH')) x(c) WHERE tenant_id = '" + T + "' AND code = 'DEP'");
    String bon = "[{\"piece\":\"GARD-01\",\"date\":\"15/03/2031\",\"code\":\"601\",\"label\":\"Gardiennage mars\",\"debit\":\"150000\",\"journal\":\"ac\",\"sections\":\"site/ouaga | TECH\"},"
        + "{\"piece\":\"GARD-01\",\"date\":\"15/03/2031\",\"code\":\"521\",\"credit\":\"150000\"},"
        + "{\"piece\":\"DIV-02\",\"date\":\"16/03/2031\",\"code\":\"601\",\"debit\":\"10\"},{\"piece\":\"DIV-02\",\"date\":\"16/03/2031\",\"code\":\"521\",\"credit\":\"10\"}]";
    String run = as(U1, "SELECT prepare_gl_entry_import('gardiennage.xlsx', '" + bon + "'::jsonb)->>'id'");
    assertThat(texte("SELECT string_agg(row_no || ':' || status || ':' || coalesce(message, '-') || ':' || coalesce(journal_code, '-'), ' ' ORDER BY row_no) FROM gl_entry_import_rows WHERE import_id = '" + run + "'"))
        .isEqualTo("1:ok:-:AC 2:ok:-:- 3:ok:-:- 4:ok:-:-");
    as(U2, "SELECT validate_gl_entry_import('" + run + "')::text");
    assertThat(texte("SELECT string_agg(e.journal_code || ' ' || left(e.piece_number, 3) || ' ' || e.entry_number, ',' ORDER BY e.entry_number) FROM journal_entries e WHERE e.tenant_id = '" + T
        + "' AND e.entry_number ~ 'GARD-01|DIV-02'")).matches("OD OD- .*DIV-02.*,AC AC- .*GARD-01.*");
    assertThat(texte("SELECT string_agg(x.code || '/' || v.code, ' ' ORDER BY x.code) FROM journal_line_analytics a JOIN journal_lines l ON l.id = a.line_id JOIN journal_entries e ON e.id = l.entry_id"
        + " JOIN analytic_values v ON v.id = a.value_id JOIN analytic_axes x ON x.id = v.axis_id WHERE e.tenant_id = '" + T + "' AND e.entry_number ~ 'GARD-01'")).isEqualTo("DEP/TECH SITE/OUAGA");

    String faux = "[{\"piece\":\"A\",\"date\":\"15/03/2031\",\"code\":\"601\",\"debit\":\"1\",\"journal\":\"ZZZ\"},{\"piece\":\"A\",\"date\":\"15/03/2031\",\"code\":\"521\",\"credit\":\"1\"},"
        + "{\"piece\":\"B\",\"date\":\"15/03/2031\",\"code\":\"601\",\"debit\":\"1\",\"sections\":\"OUAGA\"},{\"piece\":\"B\",\"date\":\"15/03/2031\",\"code\":\"521\",\"credit\":\"1\"},"
        + "{\"piece\":\"C\",\"date\":\"15/03/2031\",\"code\":\"601\",\"debit\":\"1\",\"sections\":\"BOBO\"},{\"piece\":\"C\",\"date\":\"15/03/2031\",\"code\":\"521\",\"credit\":\"1\"},"
        + "{\"piece\":\"D\",\"date\":\"15/03/2031\",\"code\":\"601\",\"debit\":\"1\",\"journal\":\"AC\"},{\"piece\":\"D\",\"date\":\"15/03/2031\",\"code\":\"521\",\"credit\":\"1\",\"journal\":\"OD\"}]";
    String rejete = as(U1, "SELECT prepare_gl_entry_import('erreurs.xlsx', '" + faux + "'::jsonb)->>'id'");
    assertThat(texte("SELECT string_agg(row_no || ':' || message, E'\\n' ORDER BY row_no) FROM gl_entry_import_rows WHERE import_id = '" + rejete + "' AND row_no IN (1, 3, 5, 7)"))
        .contains("1:Journal « ZZZ » inconnu", "3:Section « OUAGA » présente sur plusieurs axes", "5:Section « BOBO » inconnue", "7:Pièce D : plusieurs journaux");
    assertThat(texte("SELECT count(*) FROM gl_entry_import_rows WHERE import_id = '" + rejete + "' AND status = 'ok'")).isEqualTo("0");
  }

  // ─── V543 ───

  @Test
  @DisplayName("reprise clients : aucune écriture, numéro d'origine gardé et sauté, encaissement, concordance, annulation du lot")
  void repriseDesCreances() throws SQLException {
    String lignes = "[{\"line\":2,\"customer\":\"mairie de koudougou\",\"invoice_number\":\"F-2030-118\",\"invoice_date\":\"2030-11-20\",\"due_date\":\"2030-12-20\",\"amount\":400000,\"original_total\":1000000},"
        + "{\"line\":3,\"customer_tax_id\":\"IFU-C541\",\"invoice_number\":\"F-2030-131\",\"invoice_date\":\"2030-12-05\",\"amount\":250000}]";
    assertThatThrownBy(() -> as(LECTEUR, "SELECT import_ar_opening_balances('2030-12-31', 'x.csv', '" + lignes + "'::jsonb)::text")).hasMessageContaining("Droit insuffisant");
    assertThat(as(U1, "SELECT import_ar_opening_balances('2030-12-31', 'creances.xlsx', '[{\"line\":2,\"customer\":\"Inconnu SA\",\"invoice_number\":\"X\",\"invoice_date\":\"2030-01-01\",\"amount\":1}]'::jsonb)::text"))
        .contains("\"ok\": false", "Client « Inconnu SA » inconnu");
    String ecrituresAvant = texte("SELECT count(*) FROM journal_entries WHERE tenant_id = '" + T + "'");
    String r = as(U1, "SELECT import_ar_opening_balances('2030-12-31', 'creances.xlsx', '" + lignes + "'::jsonb)::text");
    assertThat(r).contains("\"ok\": true", "\"created\": 2");
    assertThat(texte("SELECT count(*) FROM journal_entries WHERE tenant_id = '" + T + "'")).isEqualTo(ecrituresAvant);
    assertThat(as(U1, "SELECT import_ar_opening_balances('2030-12-31', 'creances.xlsx', '" + lignes + "'::jsonb)::text")).contains("\"created\": 0", "\"skipped\": 2");
    assertThat(texte("SELECT string_agg(invoice_number || ' ' || status || ' ' || total::int || ' ' || due_date || ' ' || (journal_entry_id IS NULL) || ' ' || (entry_batch_id IS NULL), ',' ORDER BY invoice_number)"
        + " FROM ar_invoices WHERE tenant_id = '" + T + "' AND opening_batch_id IS NOT NULL")).isEqualTo("F-2030-118 sent 400000 2030-12-20 true true,F-2030-131 sent 250000 2030-12-05 true true");
    assertThat(as(U1, "SELECT issues::text FROM gl_integrity_checks() WHERE check_code = 'SUBLEDGER_LINKS'")).isEqualTo("0");
    assertThatThrownBy(() -> as(U1, "INSERT INTO ar_invoices (tenant_id, invoice_number, customer_id, invoice_date, due_date, subtotal, created_by, opening_batch_id) SELECT '" + T + "', 'F-X', '" + CLIENT
        + "', '2031-01-05', '2031-01-05', 1, '" + U1 + "', id FROM ar_opening_batches LIMIT 1 RETURNING id::text")).hasMessageContaining("uniquement par la reprise");

    // Concordance : 650 000 repris au compte clients, 650 000 de factures.
    String soldes = as(U1, "SELECT prepare_gl_opening_import('2030-12-31', 'balance.csv', '[{\"code\":\"411\",\"debit\":\"650000\"},{\"code\":\"131\",\"credit\":\"650000\"}]'::jsonb)->>'id'");
    assertThat(as(U1, "SELECT gl_opening_ar_concordance('2030-12-31', '" + soldes + "')::text")).contains("\"concordant\": true", "\"ar_total\": 650000");
    as(U1, "SELECT ar_concordance FROM set_gl_opening_ar_concordance('block')");
    assertThat(as(U2, "SELECT (validate_gl_opening_import('" + soldes + "')->'ar_concordance'->>'concordant')")).isEqualTo("true");

    // Encaissement : créance soldée sur 411, facture payée, puis lot non annulable.
    String reglement = as(U1, "SELECT (record_settlement('ar', '" + CLIENT + "', '2031-01-15', 'check', 'CHQ 118', jsonb_build_array(jsonb_build_object('invoice_id', (SELECT id FROM ar_invoices WHERE tenant_id = '" + T
        + "' AND invoice_number = 'F-2030-118'), 'amount', 400000))))[1]::text");
    assertThat(texte("SELECT status FROM ar_invoices WHERE tenant_id = '" + T + "' AND invoice_number = 'F-2030-118'")).isEqualTo("paid");
    assertThat(texte("SELECT string_agg(a.code || ':' || l.debit::int || '/' || l.credit::int, ' ' ORDER BY a.code) FROM payments p JOIN journal_lines l ON l.entry_id = p.journal_entry_id JOIN gl_accounts a ON a.id = l.account_id WHERE p.id = '"
        + reglement + "'")).isEqualTo("411:0/400000 521:400000/0");
    String lot = texte("SELECT id::text FROM ar_opening_batches WHERE tenant_id = '" + T + "' AND status = 'imported'");
    assertThatThrownBy(() -> as(U1, "SELECT cancel_ar_opening_batch('" + lot + "', 'Erreur')::text")).hasMessageContaining("ne s'annule plus");

    // Le numéro automatique saute un numéro porté par une facture reprise.
    owner("UPDATE ar_general_settings SET auto_numbering = true WHERE tenant_id = '" + T + "'; INSERT INTO ar_general_settings (tenant_id, auto_numbering) VALUES ('" + T + "', true) ON CONFLICT (tenant_id) DO NOTHING;"
        + "DELETE FROM ar_numbering_series WHERE tenant_id = '" + T + "' AND doc_type = 'invoice';"
        + "INSERT INTO ar_numbering_series (tenant_id, doc_type, prefix, format, next_number, reset_frequency) VALUES ('" + T + "', 'invoice', 'FC-', 'FC-YYYY-####', 1, 'yearly')");
    as(U1, "SELECT import_ar_opening_balances('2030-12-31', 'complement.xlsx', '[{\"line\":2,\"customer\":\"Mairie de Koudougou\",\"invoice_number\":\"FC-2031-0001\",\"invoice_date\":\"2030-12-30\",\"amount\":1000}]'::jsonb)::text");
    String neuve = facture("2031-02-01", null, 5000);
    assertThat(texte("SELECT invoice_number FROM ar_invoices WHERE id = '" + neuve + "'")).isEqualTo("FC-2031-0002");
    String complement = texte("SELECT id::text FROM ar_opening_batches WHERE tenant_id = '" + T + "' AND file_name = 'complement.xlsx'");
    assertThat(as(U1, "SELECT cancel_ar_opening_batch('" + complement + "', 'Facture déjà réglée')::text")).contains("\"deleted\": 1");
    owner("UPDATE ar_general_settings SET auto_numbering = false WHERE tenant_id = '" + T + "'");
  }

  // ─── V544 ───

  @Test
  @DisplayName("vente à l'encaissement : TVA en attente, exigible par part encaissée, reprise à l'annulation, juste après un avoir")
  void tvaVenteALEncaissement() throws SQLException {
    String code = code("TVA18EV", "44391");
    String f = facture("2031-04-05", code, 1_000_000);
    assertThat(ligne(f, "44391")).as("TVA en attente à la facture").isEqualTo("0.00/180000.00");
    assertThat(declaration("2031-04-01", "2031-04-30")).as("rien à déclarer à la facture").isEqualTo("0 0 0.00 true");
    assertThat(as(U1, "SELECT vat_pending::int || ' ' || account_code FROM vat_deferred_items() WHERE invoice_id = '" + f + "'")).isEqualTo("180000 44391");

    // Mai : la moitié est encaissée, la moitié de la TVA devient exigible.
    String moitie = encaisser(f, "2031-05-10", 590_000);
    assertThat(declaration("2031-05-01", "2031-05-31")).isEqualTo("90000.00 0 0.00 true");
    assertThat(as(U1, "SELECT string_agg(l->>'origin' || ' ' || (l->>'tax_code') || ' ' || (l->>'base') || ' ' || (l->>'vat'), ',') FROM vat_return_preview('2031-05-01', '2031-05-31') j, jsonb_array_elements(j->'lines') l"))
        .isEqualTo("ar_vat_exigibility TVA18EV 500000.00 90000.00");
    assertThat(solde("44391")).isEqualTo("-90000.00");

    // Encaissement annulé en juin : la TVA redevient non exigible.
    as(U1, "SELECT reverse_settlement('" + moitie + "', 'Chèque impayé', '2031-06-05')::text");
    assertThat(declaration("2031-06-01", "2031-06-30")).isEqualTo("-90000.00 0 0.00 true");
    assertThat(solde("44391")).isEqualTo("-180000.00");

    // Avoir de 20 % puis solde encaissé : 144 000 exigibles au total, compte d'attente soldé.
    as(U1, "SELECT create_ar_credit_note('" + f + "', 'Remise accordée', '2031-07-02', jsonb_build_array(jsonb_build_object('invoice_line_id', (SELECT id FROM ar_invoice_lines WHERE invoice_id = '" + f + "'), 'quantity', 2)))::text");
    assertThat(solde("44391")).isEqualTo("-144000.00");
    assertThat(declaration("2031-07-01", "2031-07-31")).as("l'avoir ne touche que l'attente").isEqualTo("0 0 0.00 true");
    encaisser(f, "2031-08-10", 944_000);
    assertThat(declaration("2031-08-01", "2031-08-31")).isEqualTo("144000.00 0 0.00 true");
    assertThat(solde("44391")).isEqualTo("0.00");
    assertThat(as(U1, "SELECT count(*)::text FROM vat_deferred_items() WHERE invoice_id = '" + f + "'")).isEqualTo("0");
    // L'écriture de transfert ne se contre-passe pas à part : elle suit le règlement.
    assertThatThrownBy(() -> as(U1, "SELECT reverse_journal_entry((SELECT journal_entry_id FROM gl_vat_exigibility WHERE ar_invoice_id = '" + f + "' ORDER BY movement_date DESC LIMIT 1), '2031-08-31', 'Essai')::text"))
        .hasMessageContaining("TVA devenue exigible");

    // Avoir après paiement complet : la TVA exigible recule d'autant, l'attente reste soldée.
    as(U1, "SELECT create_ar_credit_note('" + f + "', 'Second geste', '2031-09-02', jsonb_build_array(jsonb_build_object('invoice_line_id', (SELECT id FROM ar_invoice_lines WHERE invoice_id = '" + f + "'), 'quantity', 4)))::text");
    assertThat(solde("44391")).isEqualTo("0.00");
    assertThat(declaration("2031-09-01", "2031-09-30")).isEqualTo("-72000.00 0 0.00 true");
  }

  @Test
  @DisplayName("achat à l'encaissement : TVA déduite au paiement, avoir fournisseur juste, code figé après usage")
  void tvaAchatALEncaissement() throws SQLException {
    String code = code("TVA18EA", "44591");
    String f = UUID.randomUUID().toString();
    owner("INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, status, approval_status, created_by) VALUES ('" + f + "', '" + T
        + "', 'HON-2031-07', '" + FOURNISSEUR + "', '2031-10-03', '2031-11-03', 0, 0, 'draft', 'pending', '" + U1 + "');"
        + "INSERT INTO ap_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price, tax_code_id) VALUES ('" + T + "', '" + f + "', 1, 'Honoraires', 1, 300000, '" + code + "');"
        + "UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + f + "'");
    assertThat(solde("44591")).isEqualTo("54000.00");
    assertThat(declaration("2031-10-01", "2031-10-31")).isEqualTo("0 0 0.00 true");
    // Avoir d'un tiers, puis paiement du reste : 36 000 déductibles, en novembre seulement.
    as(U1, "SELECT create_ap_credit_note('" + f + "', 'Mission réduite', '2031-10-20', 100000, 18000)::text");
    assertThat(solde("44591")).isEqualTo("36000.00");
    assertThat(declaration("2031-10-01", "2031-10-31")).as("l'avoir ne réduit pas une TVA jamais déduite").isEqualTo("0 0 0.00 true");
    as(U1, "SELECT (record_settlement('ap', '" + FOURNISSEUR + "', '2031-11-12', 'check', 'CHQ 9', '[{\"invoice_id\":\"" + f + "\",\"amount\":236000}]'::jsonb))[1]::text");
    assertThat(solde("44591")).isEqualTo("0.00");
    assertThat(declaration("2031-11-01", "2031-11-30")).isEqualTo("0 36000.00 0.00 true");

    assertThatThrownBy(() -> as(U1, "UPDATE tax_codes SET exigibility = 'debit' WHERE id = '" + code + "' RETURNING id::text")).hasMessageContaining("déjà servi");
    assertThatThrownBy(() -> as(U1, "INSERT INTO tax_codes (tenant_id, code, name, rate, exigibility) VALUES ('" + T + "', 'SANSCPT', 'x', 18, 'receipt') RETURNING id::text")).hasMessageContaining("compte d'attente");
    assertThatThrownBy(() -> code("MAUVAIS", "521")).hasMessageContaining("réservé à cet usage");
    assertThatThrownBy(() -> as(U1, "INSERT INTO gl_vat_exigibility (tenant_id, side, ap_invoice_id, tax_code_id, movement_date, base, vat, journal_entry_id) SELECT tenant_id, side, ap_invoice_id, tax_code_id, movement_date, 1, 1, journal_entry_id"
        + " FROM gl_vat_exigibility LIMIT 1 RETURNING id::text")).hasMessageContaining("permission denied");
  }

  // ─── Outils ───

  private static String code(String code, String attente) throws SQLException {
    return as(U1, "INSERT INTO tax_codes (tenant_id, code, name, rate, exigibility, deferred_account_id) VALUES ('" + T + "', '" + code + "', 'TVA 18 % à l''encaissement', 18, 'receipt', (SELECT id FROM gl_accounts WHERE tenant_id = '"
        + T + "' AND code = '" + attente + "')) RETURNING id::text");
  }

  /** Facture émise de 10 unités pour un total HT donné. */
  private static String facture(String date, String taxe, int ht) {
    String f = UUID.randomUUID().toString();
    owner("INSERT INTO ar_invoices (id, tenant_id, invoice_number, customer_id, invoice_date, due_date, status, created_by) VALUES ('" + f + "', '" + T + "', 'FC-" + f.substring(0, 8) + "', '" + CLIENT + "', '" + date
        + "', '" + date + "', 'draft', '" + U1 + "');INSERT INTO ar_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price, tax_code_id) VALUES ('" + T + "', '" + f + "', 1, 'Étude technique', 10, " + (ht / 10)
        + ", " + (taxe == null ? "NULL" : "'" + taxe + "'") + ");UPDATE ar_invoices SET status = 'sent' WHERE id = '" + f + "'");
    return f;
  }

  private static String encaisser(String facture, String date, int montant) throws SQLException {
    return as(U1, "SELECT (record_settlement('ar', '" + CLIENT + "', '" + date + "', 'check', 'CHQ', '[{\"invoice_id\":\"" + facture + "\",\"amount\":" + montant + "}]'::jsonb))[1]::text");
  }

  private static String declaration(String du, String au) throws SQLException {
    return as(U1, "SELECT (CASE WHEN (j->>'output_vat')::numeric = 0 THEN '0' ELSE j->>'output_vat' END) || ' ' || (CASE WHEN (j->>'input_vat')::numeric = 0 THEN '0' ELSE j->>'input_vat' END) || ' ' || (j->>'gap')::numeric(18,2) || ' ' || (j->>'concordant')"
        + " FROM vat_return_preview('" + du + "', '" + au + "') j");
  }

  private static String ligne(String facture, String compte) {
    return texte("SELECT l.debit || '/' || l.credit FROM ar_invoices i JOIN journal_lines l ON l.entry_id = i.journal_entry_id JOIN gl_accounts a ON a.id = l.account_id WHERE i.id = '" + facture + "' AND a.code = '" + compte + "'");
  }

  private static String solde(String compte) {
    return solde(T, compte);
  }

  private static String solde(String societe, String compte) {
    return texte("SELECT coalesce(sum(l.debit - l.credit), 0)::numeric(18,2)::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN gl_accounts a ON a.id = l.account_id WHERE e.tenant_id = '" + societe
        + "' AND e.status IN ('posted', 'reversed') AND a.code = '" + compte + "'");
  }

  private static void ecriture(String societe, String auteur, String date, String debit, String credit, int montant) {
    String e = UUID.randomUUID().toString();
    owner("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + e + "', '" + societe + "', 'JE-" + e.substring(0, 8) + "', '" + date
        + "', 'Pièce', 'manual', 'draft', '" + auteur + "');INSERT INTO journal_lines (entry_id, account_id, debit, credit) SELECT '" + e + "', id, CASE code WHEN '" + debit + "' THEN " + montant + " ELSE 0 END, CASE code WHEN '"
        + credit + "' THEN " + montant + " ELSE 0 END FROM gl_accounts WHERE tenant_id = '" + societe + "' AND code IN ('" + debit + "', '" + credit + "');UPDATE journal_entries SET status = 'posted' WHERE id = '" + e + "'");
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private static String texte(String sql) {
    return PostgresFixture.textAsAdmin(DATABASE, sql);
  }

  private static String as(String user, String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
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
}
