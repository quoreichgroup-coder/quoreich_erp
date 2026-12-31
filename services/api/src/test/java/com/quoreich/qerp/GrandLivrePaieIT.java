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
 * Couple « grand livre + paie » (audit 60). Chaque test décrit le comportement décidé par le propriétaire
 * (D1 à D8) ; il échoue tant que la migration correspondante n'existe pas. Les taux sont des valeurs de TEST.
 */
@SpringBootTest
class GrandLivrePaieIT {

  private static final String DATABASE = "qerp_it_gl_paie";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String APPROVER = "aaaaaaaa-0000-0000-0000-000000000003";
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-000000000009";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A);
    owner("INSERT INTO auth.users (id) VALUES ('" + APPROVER + "') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + APPROVER + "', '" + A + "', 'Approbateur paie') ON CONFLICT (id) DO NOTHING");
    PostgresFixture.grantRoles(DATABASE, APPROVER, "hr_approver", A);
    owner("INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur') ON CONFLICT (id) DO NOTHING");
    PostgresFixture.grantRoles(DATABASE, LECTEUR, "viewer", A);
    owner("INSERT INTO hr_movement_references (tenant_id, kind, code, label) VALUES"
        + " ('" + A + "', 'contract_type', 'cdi', 'CDI'), ('" + A + "', 'payroll_category', 'non-cadre', 'Non-cadre')"
        + " ON CONFLICT (tenant_id, kind, code) DO NOTHING;"
        + "UPDATE employees SET status = 'inactive' WHERE tenant_id = '" + A + "'");
    if ("0".equals(texte("SELECT count(*) FROM payroll_rule_versions WHERE tenant_id = '" + A + "' AND status = 'validated'"))) {
      asUser("SELECT validate_payroll_rule_version('" + asUser("SELECT save_payroll_rule_version('{\"country_code\":\"BF\",\"currency_code\":\"XOF\","
          + "\"effective_from\":\"2030-01-01\",\"reference\":\"Texte de test GL paie\",\"income_tax_bands\":[{\"up_to\":null,\"rate_pct\":0}],"
          + "\"contributions\":[{\"code\":\"SOC\",\"label\":\"Sociale\",\"employee_rate_pct\":10}]}'::jsonb)::text") + "')::text");
    }
  }

  @Test
  @DisplayName("D1 — un cycle dont un lot est approuvé, émis ou payé ne se contrepasse pas ; un lot d'un cycle contrepassé ne se paie pas")
  void cycleEnPaiementNonContrepassable() throws SQLException {
    String banque = banque();
    String format = format();
    String un = salarie(100000), deux = salarie(50000);
    owner("UPDATE employees SET bank_account = 'BF001 0001' WHERE id IN ('" + un + "', '" + deux + "')");
    String run = cycle("2043-01");
    asUser("SELECT generate_payroll_lines('" + run + "')::text");
    approuverEtComptabiliser(run);

    String batch = asUser("SELECT create_payroll_payment_batch('" + run + "', '" + banque + "', '" + format + "', '2043-01-31', NULL)::text");
    // Brouillon : rien n'est parti, le cycle reste contrepassable seulement après annulation du lot.
    assertThatThrownBy(() -> asUser("SELECT reverse_payroll_run('" + run + "', 'Erreur de cycle', '2043-01-31')::text"))
        .as("un lot en cours bloque la contre-passation").hasMessageContaining("lot de paiement");
    asUser(APPROVER, "SELECT approve_payroll_payment_batch('" + batch + "')::text");
    asUser("SELECT generate_payroll_payment_file('" + batch + "')::text");
    assertThatThrownBy(() -> asUser("SELECT reverse_payroll_run('" + run + "', 'Erreur de cycle', '2043-01-31')::text"))
        .as("lot émis à la banque").hasMessageContaining("lot de paiement");

    String m1 = texte("SELECT matricule FROM employees WHERE id = '" + un + "'"), m2 = texte("SELECT matricule FROM employees WHERE id = '" + deux + "'");
    asUser("SELECT record_payroll_payment_results('" + batch + "', '[{\"matricule\":\"" + m1 + "\",\"status\":\"paid\"},"
        + "{\"matricule\":\"" + m2 + "\",\"status\":\"rejected\",\"reason\":\"RIB invalide\"}]'::jsonb, '2043-02-02')::text");
    assertThatThrownBy(() -> asUser("SELECT reverse_payroll_run('" + run + "', 'Erreur de cycle', '2043-02-03')::text"))
        .as("un salaire payé bloque la contre-passation : annuler le paiement ou régulariser").hasMessageContaining("salaire payé");
    assertThat(texte("SELECT status FROM payroll_runs WHERE id = '" + run + "'")).isEqualTo("posted");

    // Cycle contrepassé alors qu'un lot ancien resterait ouvert : le paiement est refusé (ceinture et bretelles).
    String autre = cycle("2043-02");
    asUser("SELECT generate_payroll_lines('" + autre + "')::text");
    approuverEtComptabiliser(autre);
    String lot = asUser("SELECT create_payroll_payment_batch('" + autre + "', '" + banque + "', '" + format + "', '2043-02-28', NULL)::text");
    asUser(APPROVER, "SELECT approve_payroll_payment_batch('" + lot + "')::text");
    asUser("SELECT generate_payroll_payment_file('" + lot + "')::text");
    owner("ALTER TABLE payroll_runs DISABLE TRIGGER USER; UPDATE payroll_runs SET status = 'reversed' WHERE id = '" + autre + "';"
        + " ALTER TABLE payroll_runs ENABLE TRIGGER USER");
    assertThatThrownBy(() -> asUser("SELECT record_payroll_payment_results('" + lot + "', '[{\"matricule\":\"" + m1 + "\",\"status\":\"paid\"}]'::jsonb, '2043-03-01')::text"))
        .as("on ne paie pas un cycle qui n'est plus comptabilisé").hasMessageContaining("n'est plus comptabilisé");
  }

  @Test
  @DisplayName("constats 9 et 10 — la contre-passation d'un cycle est protégée au grand livre et ne précède pas le jour de paie")
  void contrepassationProtegee() throws SQLException {
    salarie(80000);
    String run = cycle("2043-05");
    asUser("SELECT generate_payroll_lines('" + run + "')::text");
    String paie = approuverEtComptabiliser(run);

    assertThatThrownBy(() -> asUser("SELECT reverse_payroll_run('" + run + "', 'Erreur de saisie', '2043-05-01')::text"))
        .as("la date de contre-passation ne précède pas l'écriture du cycle").hasMessageContaining("précède la date de l'écriture");
    assertThatThrownBy(() -> asUser("SELECT reverse_journal_entry('" + paie + "', '2043-05-31', 'Depuis le grand livre')::text"))
        .as("l'écriture du cycle ne se contrepasse pas seule depuis le grand livre").hasMessageContaining("cycle de paie");

    assertThat(texte("SELECT entry_date::text FROM journal_entries WHERE id = '" + paie + "'"))
        .as("D5 : par défaut, la charge est datée du dernier jour de la période travaillée").isEqualTo("2043-05-31");
    assertThatThrownBy(() -> asUser("SELECT reverse_payroll_run('" + run + "', 'Erreur de saisie', '2043-05-29')::text"))
        .as("le jour de paie précède maintenant l'écriture").hasMessageContaining("précède la date de l'écriture");
    String contre = asUser("SELECT reverse_payroll_run('" + run + "', 'Erreur de saisie', '2043-05-31')::text");
    assertThat(texte("SELECT status || '|' || (reversal_entry_id = '" + contre + "')::text FROM payroll_runs WHERE id = '" + run + "'")).isEqualTo("reversed|true");
    assertThatThrownBy(() -> asUser("SELECT reverse_journal_entry('" + contre + "', '2043-05-31', 'Annuler la contre-passation')::text"))
        .as("constat 9 : la contre-passation d'un cycle ne se contrepasse pas depuis le grand livre").hasMessageContaining("cycle de paie");
  }

  @Test
  @DisplayName("D3 et D4 — concordance paie / grand livre tirée des pièces, étape « Paie » du cockpit de clôture réglable")
  void concordanceEtCloture() throws SQLException {
    String banque = banque();
    String format = format();
    String un = salarie(120000);
    owner("UPDATE employees SET bank_account = 'BF001 0009' WHERE id = '" + un + "'");
    owner("DELETE FROM payroll_ledger_settings WHERE tenant_id = '" + A + "'");
    String avant = asUser("SELECT subledger::bigint::text FROM gl_subledger_reconciliation('2043-12-31') WHERE area = 'PAY_NET'");

    assertThat(asUser("SELECT issues::text FROM payroll_close_issues('1999-01') WHERE code = 'NO_RUN'"))
        .as("un mois antérieur à toute paie saisie ici ne manque de rien").isEqualTo("0");
    cycle("2042-11");
    assertThat(asUser("SELECT status || '|' || issues || '|' || blocking FROM gl_close_checklist('2043-08') WHERE code = 'PAYROLL'"))
        .as("la société tient sa paie ici, salarié actif, aucun cycle ce mois : avertissement par défaut, non bloquant").isEqualTo("warning|1|false");
    String run = cycle("2043-08");
    asUser("SELECT generate_payroll_lines('" + run + "')::text");
    assertThat(asUser("SELECT status || '|' || issues FROM gl_close_checklist('2043-08') WHERE code = 'PAYROLL'"))
        .as("cycle en brouillon : un seul constat").isEqualTo("warning|1");
    asUser("INSERT INTO payroll_ledger_settings (tenant_id, close_control) VALUES ('" + A + "', 'block') RETURNING close_control");
    assertThat(asUser("SELECT status || '|' || blocking FROM gl_close_checklist('2043-08') WHERE code = 'PAYROLL'")).isEqualTo("fail|true");
    assertThatThrownBy(() -> owner("INSERT INTO period_locks (tenant_id, period, module, status) VALUES ('" + A + "', '2043-08', 'PAYROLL', 'closed')"))
        .as("en blocage, la période Paie ne se clôture pas avec un cycle non comptabilisé").hasMessageContaining("Comptabilisez la paie");

    approuverEtComptabiliser(run);
    assertThat(asUser("SELECT status || '|' || issues || '|' || blocking FROM gl_close_checklist('2043-08') WHERE code = 'PAYROLL'"))
        .as("comptabilisé, net non réglé : simple information").isEqualTo("info|1|false");
    assertThat(asUser("SELECT status || '|' || (subledger - " + avant + ")::bigint || '|' || difference::bigint FROM gl_subledger_reconciliation('2043-12-31') WHERE area = 'PAY_NET'"))
        .as("le net du cycle (120 000 moins 10 %) entre dans les deux côtés").isEqualTo("pass|108000|0");
    // Un membre sans droit de paie ni de contrôle du grand livre ne lit aucun total de paie.
    assertThat(asUser(LECTEUR, "SELECT count(*)::text FROM payroll_ledger_reconciliation('2043-12-31')")).isEqualTo("0");
    assertThat(asUser(LECTEUR, "SELECT count(*)::text FROM gl_subledger_reconciliation('2043-12-31') WHERE area LIKE 'PAY_%'")).isEqualTo("0");
    assertThat(asUser(LECTEUR, "SELECT detail FROM payroll_close_issues('2043-08') WHERE code = 'UNPAID_NET'"))
        .as("le constat reste lisible, sans le montant").contains("1 cycle(s)").doesNotContain("108000");
    assertThat(asUser("SELECT detail FROM payroll_close_issues('2043-08') WHERE code = 'UNPAID_NET'")).contains("108000");

    String batch = asUser("SELECT create_payroll_payment_batch('" + run + "', '" + banque + "', '" + format + "', '2043-08-31', NULL)::text");
    asUser(APPROVER, "SELECT approve_payroll_payment_batch('" + batch + "')::text");
    asUser("SELECT generate_payroll_payment_file('" + batch + "')::text");
    asUser("SELECT record_payroll_payment_results('" + batch + "', '[{\"matricule\":\"" + texte("SELECT matricule FROM employees WHERE id = '" + un + "'")
        + "\",\"status\":\"paid\"}]'::jsonb, '2043-09-02')::text");
    assertThat(asUser("SELECT status || '|' || (subledger - " + avant + ")::bigint || '|' || difference::bigint FROM gl_subledger_reconciliation('2043-12-31') WHERE area = 'PAY_NET'"))
        .as("payé : plus rien n'est dû, des deux côtés").isEqualTo("pass|0|0");
    assertThat(asUser("SELECT (subledger - " + avant + ")::bigint::text FROM gl_subledger_reconciliation('2043-08-31') WHERE area = 'PAY_NET'"))
        .as("à la fin du mois, avant le paiement du 2 septembre, le net est encore dû").isEqualTo("108000");
    assertThat(asUser("SELECT status FROM gl_close_checklist('2043-08') WHERE code = 'PAYROLL'")).isEqualTo("pass");
    assertThat(asUser("SELECT string_agg(area, ',' ORDER BY area) FROM gl_subledger_reconciliation('2043-12-31') WHERE area LIKE 'PAY_%'"))
        .isEqualTo("PAY_ADVANCES,PAY_NET,PAY_SOCIAL,PAY_TAX");

    asUser("UPDATE payroll_ledger_settings SET close_control = 'off' WHERE tenant_id = '" + A + "' RETURNING close_control");
    assertThat(asUser("SELECT count(*)::text FROM gl_close_checklist('2043-08') WHERE code = 'PAYROLL'")).as("contrôle désactivé : étape absente").isEqualTo("0");
    owner("DELETE FROM payroll_ledger_settings WHERE tenant_id = '" + A + "'");
  }

  @Test
  @DisplayName("D2 — un salaire payé s'annule : autre personne, motif, date, écriture et banque inversées, salaire de nouveau payable")
  void salairePayeAnnulable() throws SQLException {
    String banque = banque();
    String format = format();
    String un = salarie(120000);
    owner("UPDATE employees SET bank_account = 'BF001 0010' WHERE id = '" + un + "'");
    owner("DELETE FROM payroll_ledger_settings WHERE tenant_id = '" + A + "'");
    String run = cycle("2044-02");
    asUser("SELECT generate_payroll_lines('" + run + "')::text");
    approuverEtComptabiliser(run);
    String lot = "SELECT create_payroll_payment_batch('" + run + "', '" + banque + "', '" + format + "', '2044-02-29', NULL)::text";
    String batch = asUser(lot);
    asUser(APPROVER, "SELECT approve_payroll_payment_batch('" + batch + "')::text");
    asUser("SELECT generate_payroll_payment_file('" + batch + "')::text");
    String paiement = asUser("SELECT record_payroll_payment_results('" + batch + "', '[{\"matricule\":\"" + texte("SELECT matricule FROM employees WHERE id = '" + un + "'")
        + "\",\"status\":\"paid\"}]'::jsonb, '2044-03-02')->>'journal_entry_id'");
    String ligne = texte("SELECT id FROM payroll_payment_lines WHERE batch_id = '" + batch + "'");
    // V459 : les listes de la paie rendent le numéro de pièce, sans droit sur le grand livre.
    assertThat(asUser("SELECT (x->>'entry_piece') || '|' || (x->>'entry_status') FROM jsonb_array_elements(public.list_payroll_runs()) x WHERE x->>'id' = '" + run + "'"))
        .as("le cycle porte la pièce de son écriture et son état")
        .isEqualTo(texte("SELECT e.piece_number || '|posted' FROM payroll_runs r JOIN journal_entries e ON e.id = r.journal_entry_id WHERE r.id = '" + run + "'"));
    assertThat(asUser("SELECT (l->>'entry_piece') || '|' || (l->>'treasury_recorded') FROM jsonb_array_elements(public.list_payroll_payment_batches('" + run + "')) b,"
        + " jsonb_array_elements(b->'lines') l"))
        .as("la ligne payée porte la pièce du règlement et dit que le mouvement de trésorerie existe")
        .isEqualTo(texte("SELECT piece_number FROM journal_entries WHERE id = '" + paiement + "'") + "|true");
    String du = "SELECT subledger::bigint || '|' || difference::bigint FROM gl_subledger_reconciliation('2044-12-31') WHERE area = 'PAY_NET'";
    String avant = asUser(du);

    assertThatThrownBy(() -> asUser("SELECT cancel_payroll_payment('" + ligne + "', 'Virement non parti', '2044-03-05')::text"))
        .as("jamais par la personne qui a saisi le paiement").hasMessageContaining("Séparation des tâches");
    assertThatThrownBy(() -> asUser(APPROVER, "SELECT cancel_payroll_payment('" + ligne + "', ' ', '2044-03-05')::text")).hasMessageContaining("Motif");
    assertThatThrownBy(() -> asUser(APPROVER, "SELECT cancel_payroll_payment('" + ligne + "', 'Virement non parti', '2044-03-01')::text"))
        .hasMessageContaining("avant le paiement");
    owner("UPDATE bank_transactions SET is_reconciled = true WHERE journal_entry_id = '" + paiement + "'");
    assertThatThrownBy(() -> asUser(APPROVER, "SELECT cancel_payroll_payment('" + ligne + "', 'Virement non parti', '2044-03-05')::text"))
        .as("un mouvement rapproché a été exécuté par la banque").hasMessageContaining("rapproché");
    owner("UPDATE bank_transactions SET is_reconciled = false WHERE journal_entry_id = '" + paiement + "'");

    String annulation = asUser(APPROVER, "SELECT cancel_payroll_payment('" + ligne + "', 'Virement non parti', '2044-03-05')::text");
    assertThat(texte("SELECT string_agg(g.code || ':' || l.debit::bigint || '/' || l.credit::bigint, ' ' ORDER BY g.code) FROM journal_lines l"
        + " JOIN gl_accounts g ON g.id = l.account_id WHERE l.entry_id = '" + annulation + "'")).isEqualTo("422:0/108000 521:108000/0");
    assertThat(texte("SELECT employee_id::text FROM journal_lines WHERE entry_id = '" + annulation + "' AND credit > 0")).as("le net redevient dû à ce salarié").isEqualTo(un);
    assertThat(texte("SELECT amount::bigint || '|' || source FROM bank_transactions WHERE journal_entry_id = '" + annulation + "'")).isEqualTo("108000|payroll");
    assertThat(texte("SELECT status || '|' || cancelled_at || '|' || (cancel_entry_id = '" + annulation + "')::text FROM payroll_payment_lines WHERE id = '" + ligne + "'"))
        .isEqualTo("cancelled|2044-03-05|true");
    assertThatThrownBy(() -> asUser(APPROVER, "SELECT cancel_payroll_payment('" + ligne + "', 'Encore', '2044-03-06')::text")).hasMessageContaining("Seul un salaire payé");
    assertThatThrownBy(() -> asUser("SELECT reverse_journal_entry('" + annulation + "', '2044-03-06', 'Depuis le grand livre')::text"))
        .as("l'écriture d'annulation porte un mouvement de banque : elle ne se contrepasse pas depuis le grand livre").hasMessageContaining("mouvement de trésorerie");

    String apres = asUser(du);
    assertThat(Long.parseLong(apres.split("\\|")[0]) - Long.parseLong(avant.split("\\|")[0])).as("108 000 de nouveau dus").isEqualTo(108000L);
    assertThat(apres.split("\\|")[1]).as("paie et grand livre concordent toujours").isEqualTo(avant.split("\\|")[1]);
    assertThat(asUser("SELECT (subledger - (SELECT subledger FROM gl_subledger_reconciliation('2044-03-01') WHERE area = 'PAY_NET'))::bigint::text"
        + " FROM gl_subledger_reconciliation('2044-03-04') WHERE area = 'PAY_NET'"))
        .as("entre le paiement du 2 et l'annulation du 5, le salaire comptait comme payé").isEqualTo("-108000");
    String second = asUser(lot);
    assertThat(texte("SELECT line_count || '|' || total_amount FROM payroll_payment_batches WHERE id = '" + second + "'"))
        .as("le salaire annulé est payable dans un nouveau lot").isEqualTo("1|108000.00");
  }

  @Test
  @DisplayName("D5 et D7 — date de l'écriture réglée par la société ; comptes de paie réservés et compte de dette figé")
  void dateEcritureEtComptesProteges() throws SQLException {
    salarie(70000);
    owner("DELETE FROM payroll_ledger_settings WHERE tenant_id = '" + A + "'");
    assertThat(asUser("SELECT entry_date_mode || '|' || payment_cancel_second_person || '|' || reserve_gl_accounts FROM payroll_ledger_settings_view()"))
        .as("valeurs par défaut d'une société qui n'a rien réglé").isEqualTo("period_end|true|false");
    asUser("INSERT INTO payroll_ledger_settings (tenant_id, entry_date_mode) VALUES ('" + A + "', 'pay_date') RETURNING entry_date_mode");
    String run = cycle("2044-06");
    asUser("SELECT generate_payroll_lines('" + run + "')::text");
    String paie = approuverEtComptabiliser(run);
    assertThat(texte("SELECT entry_date::text FROM journal_entries WHERE id = '" + paie + "'")).as("réglage « jour de paie »").isEqualTo("2044-06-28");

    // D7 (b) : le compte du net à payer porte une dette, il ne change pas.
    String autre = texte("SELECT id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '431'");
    assertThatThrownBy(() -> asUser("UPDATE tenant_posting_accounts SET gl_account_id = '" + autre + "' WHERE tenant_id = '" + A + "' AND role_code = 'PAYROLL_NET_PAYABLE' RETURNING role_code"))
        .hasMessageContaining("porte encore un solde de paie");
    // Le remplacement de compte du plan comptable, lui, passe : il redirige le rôle et garde l'ancien compte en historique.
    String social = texte("SELECT gl_account_id FROM tenant_posting_accounts WHERE tenant_id = '" + A + "' AND role_code = 'PAYROLL_SOCIAL'");
    assertThat(asUser("SELECT payroll_liability_balance('" + social + "')::bigint::text")).as("cotisations dues sur le compte").isNotEqualTo("0");
    // V458 : le dû et la concordance suivent le compte remplacé (les lignes passées restent sur l'ancien compte).
    String duAvant = asUser("SELECT due::bigint::text FROM payroll_declaration_dues('2044-06') WHERE kind = 'social'");
    String concordanceAvant = asUser("SELECT string_agg(area || ':' || ledger::bigint || ':' || difference::bigint, ',' ORDER BY area)"
        + " FROM payroll_ledger_reconciliation('2046-12-31') WHERE area IN ('PAY_SOCIAL', 'PAY_NET')");
    assertThat(duAvant).isNotEqualTo("0");
    String net = texte("SELECT gl_account_id FROM tenant_posting_accounts WHERE tenant_id = '" + A + "' AND role_code = 'PAYROLL_NET_PAYABLE'");
    asUser("SELECT replace_gl_account('" + net + "', '4228', 'Personnel, rémunérations dues (remplaçant)', 'liability')::text");
    asUser("SELECT replace_gl_account('" + social + "', '4318', 'Organismes sociaux (remplaçant)', 'liability')::text");
    assertThat(asUser("SELECT due::bigint::text FROM payroll_declaration_dues('2044-06') WHERE kind = 'social'"))
        .as("dû inchangé après remplacement du compte").isEqualTo(duAvant);
    assertThat(asUser("SELECT string_agg(area || ':' || ledger::bigint || ':' || difference::bigint, ',' ORDER BY area)"
        + " FROM payroll_ledger_reconciliation('2046-12-31') WHERE area IN ('PAY_SOCIAL', 'PAY_NET')"))
        .as("concordance inchangée après remplacement des comptes").isEqualTo(concordanceAvant);
    owner("UPDATE tenant_posting_accounts SET gl_account_id = '" + net + "' WHERE tenant_id = '" + A + "' AND role_code = 'PAYROLL_NET_PAYABLE';"
        + " UPDATE gl_accounts SET is_active = true, replaced_by = NULL WHERE id = '" + net + "'");
    assertThat(texte("SELECT g.code FROM tenant_posting_accounts t JOIN gl_accounts g ON g.id = t.gl_account_id WHERE t.tenant_id = '" + A + "' AND t.role_code = 'PAYROLL_SOCIAL'"))
        .isEqualTo("4318");
    owner("UPDATE tenant_posting_accounts SET gl_account_id = '" + social + "' WHERE tenant_id = '" + A + "' AND role_code = 'PAYROLL_SOCIAL';"
        + " UPDATE gl_accounts SET is_active = true, replaced_by = NULL WHERE id = '" + social + "'");

    // D7 (a) : réglage désactivé, une écriture manuelle sur le 422 passe ; activé, elle est refusée.
    String compte422 = texte("SELECT id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '422'");
    // L'en-tête d'abord, dans sa propre transaction : la politique des lignes relit l'écriture.
    String enTete = asUser("INSERT INTO journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)"
        + " VALUES ('" + A + "', 'MAN-' || substr(gen_random_uuid()::text, 1, 8), '2044-06-30', 'Manuelle sur 422', 'manual', 'draft', '" + ADMIN + "') RETURNING id");
    String manuelle = "INSERT INTO journal_lines (entry_id, account_id, debit, credit, description) VALUES ('" + enTete + "', '" + compte422 + "', 10, 0, 'Test') RETURNING id";
    assertThat(asUser(manuelle)).isNotNull();
    asUser("UPDATE payroll_ledger_settings SET reserve_gl_accounts = true WHERE tenant_id = '" + A + "' RETURNING reserve_gl_accounts");
    assertThatThrownBy(() -> asUser(manuelle)).hasMessageContaining("réservé à la paie");
    owner("DELETE FROM journal_lines WHERE description = 'Test' AND entry_id IN (SELECT id FROM journal_entries WHERE tenant_id = '" + A + "' AND description = 'Manuelle sur 422');"
        + " DELETE FROM journal_entries WHERE tenant_id = '" + A + "' AND description = 'Manuelle sur 422';"
        + " DELETE FROM payroll_ledger_settings WHERE tenant_id = '" + A + "'");
  }

  @Test
  void reglementDesDeclarationsEtSectionObligatoire() throws SQLException {
    String banque = banque();
    salarie(100000);
    owner("DELETE FROM payroll_ledger_settings WHERE tenant_id = '" + A + "'");
    String run = cycle("2045-03");
    asUser("SELECT generate_payroll_lines('" + run + "')::text");

    // D8 : un axe obligatoire sur les comptes 66, un salarié sans section : le précontrôle le dit et l'approbation est refusée.
    String axe = UUID.randomUUID().toString();
    String section = UUID.randomUUID().toString();
    owner("INSERT INTO analytic_axes (id, tenant_id, code, name) VALUES ('" + axe + "', '" + A + "', 'PAIE" + axe.substring(0, 4).toUpperCase() + "', 'Service paie');"
        + "INSERT INTO analytic_values (id, tenant_id, axis_id, code, name, is_active) VALUES ('" + section + "', '" + A + "', '" + axe + "', 'ADM', 'Administration', true);"
        + "INSERT INTO analytic_rules (tenant_id, axis_id, account_prefix, requirement) VALUES ('" + A + "', '" + axe + "', '66', 'required')");
    assertThat(asUser(APPROVER, "SELECT precheck_payroll_run('" + run + "')::text")).contains("sans section sur un axe analytique obligatoire");
    assertThatThrownBy(() -> asUser(APPROVER, "SELECT approve_payroll_run('" + run + "')")).isNotNull();
    owner("INSERT INTO employee_analytics (tenant_id, employee_id, axis_id, value_id)"
        + " SELECT '" + A + "', pl.employee_id, '" + axe + "', '" + section + "' FROM payroll_lines pl WHERE pl.run_id = '" + run + "'");
    asUser("SELECT generate_payroll_lines('" + run + "')::text");
    assertThat(asUser(APPROVER, "SELECT precheck_payroll_run('" + run + "')::text")).doesNotContain("sans section");
    asUser(APPROVER, "SELECT approve_payroll_run('" + run + "')");

    // D6 : rien n'est dû tant que le cycle n'est pas comptabilisé.
    assertThat(asUser("SELECT due::bigint::text FROM payroll_declaration_dues('2045-03') WHERE kind = 'social'")).isEqualTo("0");
    assertThatThrownBy(() -> asUser(APPROVER, "SELECT record_payroll_declaration_payment('2045-03', 'social', 1000, '" + banque + "', '2045-04-10', NULL)::text"))
        .hasMessageContaining("dépasse ce qui reste dû");
    asUser("SELECT post_payroll_run('" + run + "')::text");
    assertThat(asUser("SELECT due::bigint || '|' || remaining::bigint FROM payroll_declaration_dues('2045-03') WHERE kind = 'social'"))
        .as("cotisation salariale de 10 %").isEqualTo("10000|10000");
    String avant = asUser("SELECT subledger::bigint::text FROM payroll_ledger_reconciliation('2045-12-31') WHERE area = 'PAY_SOCIAL'");
    String ecart = asUser("SELECT difference::bigint::text FROM payroll_ledger_reconciliation('2045-12-31') WHERE area = 'PAY_SOCIAL'");

    assertThatThrownBy(() -> asUser(APPROVER, "SELECT record_payroll_declaration_payment('2045-03', 'social', 10001, '" + banque + "', '2045-04-10', NULL)::text"))
        .hasMessageContaining("dépasse ce qui reste dû");
    String reglement = asUser(APPROVER, "SELECT record_payroll_declaration_payment('2045-03', 'social', 4000, '" + banque + "', '2045-04-10', 'Bordereau 2045-03')::text");
    assertThat(asUser("SELECT paid::bigint || '|' || remaining::bigint FROM payroll_declaration_dues('2045-03') WHERE kind = 'social'")).isEqualTo("4000|6000");
    assertThat(texte("SELECT t.amount::bigint::text FROM bank_transactions t JOIN payroll_declaration_payments p ON p.bank_transaction_id = t.id WHERE p.id = '" + reglement + "'"))
        .as("sortie de banque").isEqualTo("-4000");
    assertThat(asUser("SELECT (subledger - " + avant + ")::bigint || '|' || (difference - " + ecart + ")::bigint FROM payroll_ledger_reconciliation('2045-12-31') WHERE area = 'PAY_SOCIAL'"))
        .as("la dette baisse du règlement, des deux côtés").isEqualTo("-4000|0");

    // Un cycle dont la déclaration est réglée ne se contrepasse pas : la dette passerait en débit.
    assertThatThrownBy(() -> asUser("SELECT reverse_payroll_run('" + run + "', 'Erreur de cycle', '2045-04-30')::text"))
        .hasMessageContaining("est réglée");
    // L'écriture appartient au règlement : pas de contre-passation depuis le grand livre.
    String ecriture = texte("SELECT journal_entry_id FROM payroll_declaration_payments WHERE id = '" + reglement + "'");
    assertThatThrownBy(() -> asUser("SELECT reverse_journal_entry('" + ecriture + "', '2045-04-11', 'Erreur')::text")).isNotNull();
    // Annulation : une autre personne, un motif ; la dette revient.
    assertThatThrownBy(() -> asUser(APPROVER, "SELECT cancel_payroll_declaration_payment('" + reglement + "', 'Mauvais compte', '2045-04-12')::text"))
        .hasMessageContaining("Séparation des tâches");
    assertThatThrownBy(() -> asUser("SELECT cancel_payroll_declaration_payment('" + reglement + "', ' ', '2045-04-12')::text")).hasMessageContaining("Motif");
    asUser("SELECT cancel_payroll_declaration_payment('" + reglement + "', 'Mauvais compte de banque', '2045-04-12')::text");
    assertThat(asUser("SELECT paid::bigint || '|' || remaining::bigint FROM payroll_declaration_dues('2045-03') WHERE kind = 'social'")).isEqualTo("0|10000");
    assertThat(asUser("SELECT (subledger - " + avant + ")::bigint || '|' || (difference - " + ecart + ")::bigint FROM payroll_ledger_reconciliation('2045-12-31') WHERE area = 'PAY_SOCIAL'"))
        .isEqualTo("0|0");
    assertThat(asUser("SELECT (subledger - " + avant + ")::bigint::text FROM payroll_ledger_reconciliation('2045-04-11') WHERE area = 'PAY_SOCIAL'"))
        .as("entre le règlement et son annulation, il comptait comme réglé").isEqualTo("-4000");
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT count(*)::text FROM payroll_declaration_dues('2045-03')")).isNotNull();
    assertThat(asUser(LECTEUR, "SELECT count(*)::text FROM payroll_declaration_payments")).isEqualTo("0");

    owner("DELETE FROM employee_analytics WHERE axis_id = '" + axe + "'; DELETE FROM analytic_rules WHERE axis_id = '" + axe + "';"
        + " UPDATE analytic_axes SET is_active = false WHERE id = '" + axe + "'");
  }

  // ─── Outils ───

  /** Un seul compte de trésorerie par compte comptable : la banque de paie est créée une fois, puis réutilisée. */
  @Test
  @DisplayName("V631 H1 — la paie se tient dans la devise de la société : règles refusées, précontrôle en échec, comptabilisation refusée")
  void deviseDeLaSociete() throws SQLException {
    String version = asUser("SELECT save_payroll_rule_version('{\"country_code\":\"BF\",\"currency_code\":\"EUR\","
        + "\"effective_from\":\"2049-01-01\",\"reference\":\"Texte en euros\",\"income_tax_bands\":[{\"up_to\":null,\"rate_pct\":0}],"
        + "\"contributions\":[{\"code\":\"SOC\",\"label\":\"Sociale\",\"employee_rate_pct\":10}]}'::jsonb)::text");
    assertThatThrownBy(() -> asUser("SELECT validate_payroll_rule_version('" + version + "')::text")).hasMessageContaining("comptabilité de la société est en XOF");
    asUser("SELECT delete_payroll_rule_version('" + version + "')::text");

    // Cycle déjà approuvé en euros avant V631.
    salarie(100000);
    String run = cycle("2045-01");
    asUser("SELECT generate_payroll_lines('" + run + "')::text");
    owner("ALTER TABLE payroll_runs DISABLE TRIGGER USER; UPDATE payroll_runs SET payroll_currency_code = 'EUR' WHERE id = '" + run + "'; ALTER TABLE payroll_runs ENABLE TRIGGER USER");
    assertThat(asUser(APPROVER, "SELECT (r->>'passed') || ' ' || (r->>'findings' LIKE '%comptabilité de la société est en XOF%')::text"
        + " FROM precheck_payroll_run('" + run + "') r")).isEqualTo("false true");
    owner("ALTER TABLE payroll_runs DISABLE TRIGGER USER; UPDATE payroll_runs SET status = 'approved' WHERE id = '" + run + "'; ALTER TABLE payroll_runs ENABLE TRIGGER USER");
    assertThatThrownBy(() -> asUser("SELECT post_payroll_run('" + run + "')::text")).hasMessageContaining("comptabilité de la société est en XOF");
  }

  @Test
  @DisplayName("V631 H2 — trop-perçu d'une régularisation proposé en reprise, modifiable, soldé sans écriture de plus")
  void tropPercuRepris() throws SQLException {
    String banque = banque();
    String un = salarie(100000);
    owner("UPDATE employees SET payment_method = 'cheque' WHERE id = '" + un + "'");
    String initial = cycle("2045-07");
    asUser("SELECT generate_payroll_lines('" + initial + "')::text");
    approuverEtComptabiliser(initial);
    payer(lot(initial, banque, "2045-07-31", "NULL"), "2045-07-31");

    // Retenue oubliée de 100 000 : net de la régularisation -100 000, plus que le net mensuel de 90 000.
    owner("INSERT INTO hr_payroll_components (tenant_id, code, label, kind, calculation_method, amount, effective_from, active)"
        + " VALUES ('" + A + "', 'oubli-631', 'Retenue oubliée', 'deduction', 'fixed', 100000, '2045-07-01', true);"
        + "INSERT INTO hr_employee_payroll_components (tenant_id, employee_id, component_id, effective_from, effective_to)"
        + " SELECT '" + A + "', '" + un + "', id, '2045-07-01', '2045-07-31' FROM hr_payroll_components WHERE tenant_id = '" + A + "' AND code = 'oubli-631'");
    String regul = asUser("SELECT create_payroll_regularization('" + initial + "', '2045-08-15', 'Retenue de mars oubliée')::text");
    asUser("SELECT generate_payroll_lines('" + regul + "')::text");
    assertThat(texte("SELECT net::bigint::text FROM payroll_lines WHERE run_id = '" + regul + "' AND employee_id = '" + un + "'")).isEqualTo("-100000");
    approuverEtComptabiliser(regul);

    String avril = cycle("2045-08");
    asUser("SELECT generate_payroll_lines('" + avril + "')::text");
    approuverEtComptabiliser(avril);
    assertThat(proposition(avril, un)).as("net, trop-perçu, reprise proposée").isEqualTo("90000 100000 90000");
    assertThatThrownBy(() -> lot(avril, banque, "2045-08-30", "'[{\"employee_id\":\"" + un + "\",\"amount\":90001}]'"))
        .hasMessageContaining("Reprise de trop-perçu supérieure");

    // Montant réduit par la personne qui prépare : 40 000 repris, 50 000 versés.
    String partiel = lot(avril, banque, "2045-08-30", "'[{\"employee_id\":\"" + un + "\",\"amount\":40000}]'");
    assertThat(ligneDe(partiel, un)).isEqualTo("50000 40000 pending");
    payer(partiel, "2045-08-30");
    assertThat(du(un)).as("reste 60 000 à reprendre").isEqualTo("-60000");
    assertThatThrownBy(() -> asUser("SELECT reverse_payroll_run('" + regul + "', 'Retenue finalement non due', '2045-08-30')::text"))
        .hasMessageContaining("déjà repris");

    // Sans choix explicite, la reprise proposée s'applique : elle ne dépasse pas le reste.
    String mai = cycle("2045-10");
    asUser("SELECT generate_payroll_lines('" + mai + "')::text");
    approuverEtComptabiliser(mai);
    String solde = lot(mai, banque, "2045-10-31", "NULL");
    assertThat(ligneDe(solde, un)).isEqualTo("30000 60000 pending");
    payer(solde, "2045-10-31");
    assertThat(du(un)).as("le compte du salarié est soldé").isEqualTo("0");
    assertThat(asUser("SELECT difference::bigint || ' ' || status FROM gl_subledger_reconciliation('2045-10-31') WHERE area = 'PAY_NET'")).isEqualTo("0 pass");
    assertThat(asUser("SELECT payroll_run_payment_status('" + mai + "')->>'recovered'")).isEqualTo("60000.00");
  }

  @Test
  @DisplayName("V631 H2 — net entièrement repris : rien à virer ni à comptabiliser, la ligne se clôt et s'annule")
  void netEntierementRepris() throws SQLException {
    String banque = banque();
    String un = salarie(100000);
    owner("UPDATE employees SET payment_method = 'cheque' WHERE id = '" + un + "'");
    String initial = cycle("2046-01");
    asUser("SELECT generate_payroll_lines('" + initial + "')::text");
    approuverEtComptabiliser(initial);
    owner("INSERT INTO hr_payroll_components (tenant_id, code, label, kind, calculation_method, amount, effective_from, active)"
        + " VALUES ('" + A + "', 'oubli-632', 'Retenue oubliée', 'deduction', 'fixed', 95000, '2046-01-01', true);"
        + "INSERT INTO hr_employee_payroll_components (tenant_id, employee_id, component_id, effective_from, effective_to)"
        + " SELECT '" + A + "', '" + un + "', id, '2046-01-01', '2046-01-31' FROM hr_payroll_components WHERE tenant_id = '" + A + "' AND code = 'oubli-632'");
    String regul = asUser("SELECT create_payroll_regularization('" + initial + "', '2046-02-10', 'Retenue de janvier oubliée')::text");
    asUser("SELECT generate_payroll_lines('" + regul + "')::text");
    approuverEtComptabiliser(regul);

    String batch = lot(initial, banque, "2046-02-15", "NULL");
    assertThat(ligneDe(batch, un)).isEqualTo("0 90000 pending");
    payer(batch, "2046-02-15");
    assertThat(texte("SELECT status || ' ' || (journal_entry_id IS NULL) FROM payroll_payment_lines WHERE batch_id = '" + batch + "' AND employee_id = '" + un + "'"))
        .isEqualTo("paid true");
    assertThat(du(un)).isEqualTo("-5000");
    String ligne = texte("SELECT id::text FROM payroll_payment_lines WHERE batch_id = '" + batch + "' AND employee_id = '" + un + "'");
    asUser(APPROVER, "SELECT cancel_payroll_payment('" + ligne + "', 'Reprise contestée', '2046-02-20')::text");
    assertThat(proposition(initial, un)).as("la reprise annulée redevient à proposer").isEqualTo("90000 95000 90000");
  }

  @Test
  @DisplayName("V635 H4, H5 — soldes par salarié conservés au remplacement du compte ; régularisation de cotisations concordante")
  void soldesApresRemplacementEtRegularisationSociale() throws SQLException {
    String un = salarie(100000);
    String initial = cycle("2047-01");
    asUser("SELECT generate_payroll_lines('" + initial + "')::text");
    approuverEtComptabiliser(initial);
    String social = "SELECT difference::bigint || ' ' || status FROM gl_subledger_reconciliation('2047-12-31') WHERE area = 'PAY_SOCIAL'";
    String avant = asUser(social);
    owner("UPDATE employees SET base_salary = 150000 WHERE id = '" + un + "'");
    String regul = asUser("SELECT create_payroll_regularization('" + initial + "', '2047-02-15', 'Augmentation oubliée')::text");
    asUser("SELECT generate_payroll_lines('" + regul + "')::text");
    assertThat(texte("SELECT sum(amount)::bigint::text FROM payroll_component_lines WHERE run_id = '" + regul + "' AND source_type = 'regularization' AND kind = 'deduction'"))
        .as("10 % de 50 000 de plus").isEqualTo("5000");
    approuverEtComptabiliser(regul);
    assertThat(asUser(social)).as("la cotisation régularisée entre des deux côtés").isEqualTo(avant);

    String solde = "SELECT COALESCE((SELECT balance::bigint::text FROM payroll_employee_payable_balances('2047-12-31') WHERE employee_id = '" + un + "'), 'rien')";
    String du = asUser(solde);
    assertThat(du).isEqualTo("135000");
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '4229', 'Personnel, rémunérations dues', 'liability') ON CONFLICT DO NOTHING;"
        + "SET session_replication_role = replica;"
        + "UPDATE tenant_posting_accounts SET gl_account_id = (SELECT id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '4229') WHERE tenant_id = '" + A + "' AND role_code = 'PAYROLL_NET_PAYABLE';"
        + "UPDATE gl_accounts SET replaced_by = (SELECT id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '4229') WHERE tenant_id = '" + A + "' AND code = '422';"
        + "SET session_replication_role = DEFAULT");
    try {
      assertThat(asUser(solde)).as("le nouveau compte relit l'ancien").isEqualTo(du);
    } finally {
      owner("SET session_replication_role = replica;"
          + "UPDATE tenant_posting_accounts SET gl_account_id = (SELECT id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '422') WHERE tenant_id = '" + A + "' AND role_code = 'PAYROLL_NET_PAYABLE';"
          + "UPDATE gl_accounts SET replaced_by = NULL WHERE tenant_id = '" + A + "' AND code = '422'; SET session_replication_role = DEFAULT");
    }
  }

  private static String lot(String run, String banque, String date, String reprises) throws SQLException {
    return asUser("SELECT create_payroll_payment_batch('" + run + "', '" + banque + "', NULL, '" + date + "', NULL, " + reprises + "::jsonb)::text");
  }

  private static void payer(String lot, String date) throws SQLException {
    asUser(APPROVER, "SELECT approve_payroll_payment_batch('" + lot + "')::text");
    asUser("SELECT record_payroll_payment_results('" + lot + "', (SELECT jsonb_agg(jsonb_build_object('line_id', l->>'id', 'status', 'paid'))"
        + " FROM jsonb_array_elements(list_payroll_payment_batches(NULL)) b, jsonb_array_elements(b->'lines') l WHERE b->>'id' = '" + lot + "'), '" + date + "')::text");
  }

  private static String ligneDe(String lot, String salarie) {
    return texte("SELECT amount::bigint || ' ' || recovery_amount::bigint || ' ' || status FROM payroll_payment_lines WHERE batch_id = '" + lot + "' AND employee_id = '" + salarie + "'");
  }

  private static String proposition(String run, String salarie) throws SQLException {
    return asUser("SELECT net::bigint || ' ' || overpaid::bigint || ' ' || proposed::bigint FROM payroll_payment_proposal('" + run + "') WHERE employee_id = '" + salarie + "'");
  }

  /** Solde du compte de net à payer du salarié, au grand livre. */
  private static String du(String salarie) {
    return texte("SELECT COALESCE(sum(l.credit - l.debit), 0)::bigint::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id"
        + " JOIN gl_accounts g ON g.id = l.account_id WHERE l.employee_id = '" + salarie + "' AND g.code = '422' AND e.status IN ('posted', 'reversed')");
  }

  private static String banque() {
    String existante = texte("SELECT b.id FROM bank_accounts b JOIN gl_accounts g ON g.id = b.gl_account_id WHERE b.tenant_id = '" + A + "' AND g.code = '521'");
    if (existante != null) return existante;
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO bank_accounts (id, tenant_id, name, bank_name, account_number, currency, account_type, gl_account_id, opening_balance, opening_date, is_active)"
        + " VALUES ('" + id + "', '" + A + "', 'Banque paie " + id.substring(0, 6) + "', 'Banque test', 'BF-" + id.substring(0, 8) + "', 'XOF', 'bank', '"
        + texte("SELECT id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '521'") + "', 0, '2043-01-01', true)");
    return id;
  }

  private static String format() throws SQLException {
    return asUser("SELECT save_payroll_bank_file_profile('{\"code\":\"vir-" + UUID.randomUUID().toString().substring(0, 6)
        + "\",\"label\":\"Gabarit banque test\",\"separator\":\";\",\"date_format\":\"DD/MM/YYYY\",\"amount_decimals\":0,\"columns\":["
        + "{\"header\":\"Matricule\",\"field\":\"matricule\"},{\"header\":\"RIB\",\"field\":\"bank_account\"},"
        + "{\"header\":\"Montant\",\"field\":\"amount\"}]}'::jsonb)::text");
  }

  private static String salarie(int salaire) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO employees (id, tenant_id, matricule, first_name, last_name, contract_type, hire_date, base_salary, currency, status,"
        + " payroll_category, tax_dependents) VALUES ('" + id + "', '" + A + "', 'G-" + id.substring(0, 8) + "', 'Awa', 'Grand-Livre', 'CDI',"
        + " '2030-01-01', " + salaire + ", 'XOF', 'active', 'non-cadre', 0)");
    return id;
  }

  private static String cycle(String periode) {
    String run = UUID.randomUUID().toString();
    owner("INSERT INTO payroll_runs (id, tenant_id, period, pay_date, status, created_by) VALUES ('" + run + "', '" + A + "', '"
        + periode + "', '" + periode + "-28', 'draft', '" + ADMIN + "')");
    return run;
  }

  private static String approuverEtComptabiliser(String run) throws SQLException {
    asUser(APPROVER, "SELECT precheck_payroll_run('" + run + "')::text");
    asUser(APPROVER, "SELECT approve_payroll_run('" + run + "')");
    return asUser("SELECT post_payroll_run('" + run + "')::text");
  }

  private static String asUser(String sql) throws SQLException {
    return asUser(ADMIN, sql);
  }

  private static String asUser(String userId, String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(
            PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + userId + "\",\"role\":\"authenticated\"}");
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
