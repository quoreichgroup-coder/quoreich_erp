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

/** V625 à V628 — échéances multiples, escompte, propositions de paiement, fichier bancaire et réponse de la banque. */
@SpringBootTest
class PaiementsFournisseursGroupesIT {

  private static final String DATABASE = "qerp_it_paiements_groupes";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String COMPTABLE = "aaaaaaaa-0000-0000-0000-000000006251";
  private static final String TRESORIER = "aaaaaaaa-0000-0000-0000-000000006252";
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-000000006253";
  private static final String BANQUE = "aaaaaaaa-0000-0000-0000-0000000625b1";
  private static final String COMPTE_FOURNISSEUR = "BF042 01001 0123456789 77";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  private String fournisseur;

  @BeforeEach
  void preparer() throws SQLException {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    for (String u : new String[] {COMPTABLE, TRESORIER, LECTEUR}) {
      owner("INSERT INTO auth.users (id) VALUES ('" + u + "') ON CONFLICT DO NOTHING; INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + u + "', '" + A + "', 'Agent') ON CONFLICT (id) DO NOTHING");
    }
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, COMPTABLE, "accountant", A, TRESORIER, "treasury_manager", A, LECTEUR, "viewer", A);
    owner("INSERT INTO ap_general_settings (tenant_id) VALUES ('" + A + "') ON CONFLICT (tenant_id) DO NOTHING;"
        + "UPDATE ap_general_settings SET discount_enabled = false, discount_vat_adjust = false, payment_rounding_step = 1 WHERE tenant_id = '" + A + "';"
        + "INSERT INTO procurement_settings (tenant_id) VALUES ('" + A + "') ON CONFLICT (tenant_id) DO NOTHING;"
        + "UPDATE procurement_settings SET bank_dual_control = true WHERE tenant_id = '" + A + "';"
        + "INSERT INTO bank_accounts (id, tenant_id, name, bank_name, account_number, currency, account_type, gl_account_id, opening_balance)"
        + " SELECT '" + BANQUE + "', '" + A + "', 'Banque V628', 'Banque', 'BF-SOCIETE-1', t.currency, 'bank', (SELECT g.id FROM gl_accounts g WHERE g.tenant_id = '" + A + "' AND g.code LIKE '521%' AND g.is_active AND NOT g.is_header ORDER BY g.code LIMIT 1), 0"
        + " FROM tenants t WHERE t.id = '" + A + "' ON CONFLICT (id) DO NOTHING;"
        // Chaque essai part sans proposition ouverte : les propositions lisent toute la société.
        + "DELETE FROM ap_payment_proposal_lines WHERE payment_id IS NULL AND proposal_id IN (SELECT id FROM ap_payment_proposals WHERE status <> 'closed'); DELETE FROM ap_payment_proposals p WHERE NOT EXISTS (SELECT 1 FROM ap_payment_proposal_lines l WHERE l.proposal_id = p.id)");
    asUser(ADMIN, "UPDATE ap_general_settings SET payment_separation = 'author_and_editors' WHERE tenant_id = '" + A + "' RETURNING 'x'");
    fournisseur = fournisseur(COMPTE_FOURNISSEUR, true);
  }

  // ─── V625 ───

  @Test
  @DisplayName("Échéances : 30 % à réception, 70 % à 60 jours fin de mois ; la somme fait le total ; un règlement solde la plus ancienne")
  void echeances() throws SQLException {
    rattacher(condition("30-70", "[{\"percentage\":30,\"days\":0},{\"percentage\":70,\"days\":60,\"end_of_month\":true}]", ""));
    String f = facture("2031-01-10", "1001", "0");
    assertThat(echeancier(f)).isEqualTo("1:2031-01-10:300, 2:2031-03-31:701");
    assertThat(texte("SELECT due_date || ' ' || due_date_manual FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("2031-01-10 false");
    // Écran d'avant V625 : « date de facture + 30 jours » n'est pas une échéance saisie.
    String g = asUser(COMPTABLE, "INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, status, approval_status, created_by) VALUES ('" + A
        + "', 'G-" + court() + "', '" + fournisseur + "', '2031-01-10', '2031-02-09', 1000, 0, 'draft', 'draft', auth.uid()) RETURNING id::text");
    assertThat(texte("SELECT count(*) FROM ap_invoice_installments WHERE invoice_id = '" + g + "'")).isEqualTo("2");
    // Échéance saisie : elle l'emporte, une seule échéance.
    asUser(COMPTABLE, "UPDATE ap_invoices SET due_date = '2031-05-05', due_date_manual = true WHERE id = '" + g + "' RETURNING id::text");
    assertThat(texte("SELECT count(*) || ' ' || (SELECT due_date FROM ap_invoices WHERE id = '" + g + "') FROM ap_invoice_installments WHERE invoice_id = '" + g + "'")).isEqualTo("0 2031-05-05");
    asUser(COMPTABLE, "UPDATE ap_invoices SET due_date_manual = false WHERE id = '" + g + "' RETURNING id::text");
    assertThat(texte("SELECT count(*) FROM ap_invoice_installments WHERE invoice_id = '" + g + "'")).isEqualTo("2");

    regler(f, "500", "2031-02-15");
    assertThat(texte("SELECT due_date || ' ' || status || ' ' || amount_paid::int FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("2031-03-31 partially_paid 500");
    // Balance âgée relue à une date passée : le règlement du 15 février n'existe pas encore le 14.
    assertThat(balance("2031-02-14")).isEqualTo("2031-01-10:300:35, 2031-03-31:701:0");
    assertThat(balance("2031-02-15")).isEqualTo("2031-03-31:501:0");
    // Annulé : la première échéance redevient la prochaine.
    asUser(ADMIN, "SELECT reverse_settlement((SELECT id FROM payments WHERE ap_invoice_id = '" + f + "'), 'Erreur', '2031-02-20')::text");
    assertThat(texte("SELECT due_date FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("2031-01-10");
    assertThat(balance("2031-04-10")).isEqualTo("2031-01-10:300:90, 2031-03-31:701:10");
  }

  @Test
  @DisplayName("Sans condition, rien ne change ; petits montants sans échéance nulle ; condition utilisée figée ; somme différente de 100 refusée")
  void conditions() throws SQLException {
    String f = facture("2031-01-10", "1000", "0");
    assertThat(echeancier(f)).isNull();
    assertThat(texte("SELECT due_date FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("2031-02-09");
    String c = condition("TIERS", "[{\"percentage\":33.3333,\"days\":30},{\"percentage\":33.3333,\"days\":60},{\"percentage\":33.3334,\"days\":90}]", "");
    rattacher(c);
    assertThat(echeancier(facture("2031-01-01", "100", "0"))).isEqualTo("1:2031-01-31:33, 2:2031-03-02:33, 3:2031-04-01:34");
    assertThat(echeancier(facture("2031-01-01", "1", "0"))).as("un franc ne se partage pas").isEqualTo("3:2031-04-01:1");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT save_ap_payment_term('" + c + "', '{\"code\":\"TIERS\",\"label\":\"x\",\"lines\":[{\"percentage\":100,\"days\":5}]}')::text")).hasMessageContaining("ne changent plus");
    asUser(ADMIN, "SELECT save_ap_payment_term('" + c + "', '{\"code\":\"TIERS\",\"label\":\"Trois tiers\",\"is_active\":false,\"lines\":[{\"percentage\":33.3333,\"days\":30},{\"percentage\":33.3333,\"days\":60},{\"percentage\":33.3334,\"days\":90}]}')::text");
    assertThat(echeancier(facture("2031-01-01", "100", "0"))).as("condition désactivée : délai du fournisseur").isNull();
    assertThatThrownBy(() -> condition("FAUX", "[{\"percentage\":30,\"days\":0},{\"percentage\":60,\"days\":60}]", "")).hasMessageContaining("100 %");
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT save_ap_payment_term(NULL, '{\"code\":\"L\",\"label\":\"L\",\"lines\":[{\"percentage\":100,\"days\":5}]}')::text")).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> asUser(COMPTABLE, "DELETE FROM ap_invoice_installments RETURNING invoice_id::text")).hasMessageContaining("permission denied");
    assertThat(asUser(PostgresFixture.BETA_USER, "SELECT count(*)::text FROM ap_payment_terms")).isEqualTo("0");
  }

  // ─── V627, V628 ───

  @Test
  @DisplayName("Du calcul à la banque : écartées avec leur raison, autre approbateur, compte complet dans le fichier seul, payé = comptabilisé, rejeté = repayable")
  void parcoursComplet() throws SQLException {
    String a = facture("CURRENT_DATE - 40", "1000", "180");
    String b = facture("CURRENT_DATE - 40", "500", "0");
    String autre = fournisseur;
    fournisseur = fournisseur("CI-RIB-9988776655", true);
    String c = facture("CURRENT_DATE - 40", "700", "0");
    fournisseur = fournisseur(null, false);
    String sansCompte = facture("CURRENT_DATE - 40", "10", "0");
    fournisseur = fournisseur("SN-RIB-1122334455", false);
    String nonValide = facture("CURRENT_DATE - 40", "20", "0");
    fournisseur = autre;
    String brouillon = UUID.randomUUID().toString();
    owner("INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, subtotal, tax_amount, status, approval_status, created_by) VALUES ('" + brouillon + "', '" + A + "', 'BR-" + court() + "', '" + fournisseur
        + "', CURRENT_DATE - 60, 30, 0, 'draft', 'draft', '" + ADMIN + "')");
    String nonDue = facture("CURRENT_DATE", "40", "0");

    String demande = UUID.randomUUID().toString();
    String p = proposer(COMPTABLE, "\"request_id\":\"" + demande + "\"");
    assertThat(proposer(COMPTABLE, "\"request_id\":\"" + demande + "\"")).as("double clic : la même proposition").isEqualTo(p);
    assertThat(raison(p, a)).isEqualTo("retenue");
    assertThat(raison(p, sansCompte)).isEqualTo("no_account");
    assertThat(raison(p, nonValide)).isEqualTo("account_unverified");
    assertThat(raison(p, brouillon)).isEqualTo("not_approved");
    assertThat(raison(p, nonDue)).as("pas encore due : pas listée").isNull();
    seulement(p, a, b, c);
    String second = proposer(TRESORIER, "\"note\":0");
    assertThat(raison(second, a)).as("déjà dans une autre proposition").isEqualTo("in_proposal");
    action(TRESORIER, second, "cancel", "Doublon");

    // Montant partiel, puis approbation par une autre personne.
    assertThatThrownBy(() -> ligne(COMPTABLE, p, b, true, "501", null)).hasMessageContaining("reste dû");
    ligne(COMPTABLE, p, b, true, "200", null);
    assertThatThrownBy(() -> action(LECTEUR, p, "submit", null)).hasMessageContaining("Droit insuffisant");
    action(COMPTABLE, p, "submit", null);
    assertThatThrownBy(() -> action(COMPTABLE, p, "approve", null)).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> asUser(TRESORIER, "SELECT ap_payment_proposal_action('" + p + "', 'approve', NULL, 1)::text")).hasMessageContaining("rechargez");
    action(TRESORIER, p, "approve", null);
    assertThat(texte("SELECT string_agg(line_number || ':' || amount::int, ', ' ORDER BY amount DESC) FROM ap_payment_transfers WHERE proposal_id = '" + p + "'")).as("un virement par fournisseur").contains(":1380").contains(":700");
    assertThat(texte("SELECT count(*) FROM payments WHERE ap_invoice_id IN ('" + a + "','" + b + "','" + c + "')")).as("rien n'est comptabilisé").isEqualTo("0");

    // Facture réservée : ni règlement, ni avance ; un avoir reste possible et n'entame pas la réserve.
    assertThatThrownBy(() -> regler(a, "1", "CURRENT_DATE")).hasMessageContaining("proposition de paiement");
    regler(b, "300", "CURRENT_DATE");
    asUser(COMPTABLE, "SELECT create_ap_credit_note('" + a + "', 'Remise', CURRENT_DATE, 100, 18)::text");
    assertThat(texte("SELECT amount_allocated::int || ' ' || total::int FROM ap_credit_notes WHERE invoice_id = '" + a + "'")).isEqualTo("0 118");

    // Fichier : modèle de la banque, compte complet, une seule fois.
    assertThatThrownBy(() -> fichier(COMPTABLE, p)).hasMessageContaining("Aucun modèle");
    assertThat(asUser(COMPTABLE, "SELECT ap_transfer_order('" + p + "')::text")).contains(COMPTE_FOURNISSEUR);
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT ap_transfer_order('" + p + "')::text")).hasMessageContaining("Droit insuffisant");
    modele();
    assertThatThrownBy(() -> fichier(LECTEUR, p)).hasMessageContaining("Droit insuffisant");
    String contenu = fichier(COMPTABLE, p);
    assertThat(contenu).startsWith("Compte;Montant;Date;Ref;Code\r\n").contains(COMPTE_FOURNISSEUR + ";1380;").contains(";VIR\r\n");
    assertThat(fichier(COMPTABLE, p)).isEqualTo(contenu);
    assertThat(texte("SELECT status FROM ap_payment_proposals WHERE id = '" + p + "'")).isEqualTo("sent");
    assertThat(texte("SELECT string_agg(to_jsonb(t)::text, '') FROM ap_payment_transfers t WHERE proposal_id = '" + p + "'")).as("jamais le compte complet dans une table lisible").doesNotContain("0123456789").doesNotContain("9988776655");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT content FROM qerp_module_internal.ap_payment_files")).hasMessageContaining("permission denied");
    assertThatThrownBy(() -> action(TRESORIER, p, "return", "Trop tard")).hasMessageContaining("Action impossible");

    // La fiche change après le départ de l'ordre : l'argent est parti, le paiement s'enregistre quand même.
    asUser(ADMIN, "UPDATE suppliers SET bank_account = 'BF-NOUVEAU-000111' WHERE id = '" + fournisseur + "' RETURNING id::text");
    assertThatThrownBy(() -> retours(COMPTABLE, p, "{\"reference\":\"" + ref(p, c) + "\",\"status\":\"rejected\"}")).hasMessageContaining("motif du rejet");
    retours(COMPTABLE, p, "{\"reference\":\"" + ref(p, a) + "\",\"status\":\"paid\"},{\"reference\":\"" + ref(p, c) + "\",\"status\":\"rejected\",\"reason\":\"Compte clos\"}");
    assertThat(texte("SELECT status FROM ap_payment_proposals WHERE id = '" + p + "'")).isEqualTo("closed");
    assertThat(texte("SELECT string_agg(status, ',' ORDER BY total DESC) FROM ap_invoices WHERE id IN ('" + a + "','" + b + "','" + c + "')")).isEqualTo("paid,open,paid");
    assertThat(texte("SELECT count(DISTINCT reference) || ' ' || sum(-amount)::int FROM bank_transactions WHERE bank_account_id = '" + BANQUE + "' AND reference = '" + ref(p, a) + "'")).as("même référence pour le rapprochement").isEqualTo("1 1380");
    equilibre(a);
    assertThatThrownBy(() -> retours(COMPTABLE, p, "{\"reference\":\"" + ref(p, a) + "\",\"status\":\"paid\"}")).hasMessageContaining("proposition transmise");
    assertThat(raison(proposer(COMPTABLE, "\"note\":1"), c)).as("rejeté : repayable").isEqualTo("retenue");
  }

  @Test
  @DisplayName("Contrôles avant départ : compte changé après l'approbation, facture réglée entre-temps, modificateur qui approuve, séparation coupée")
  void controles() throws SQLException {
    String a = facture("CURRENT_DATE - 40", "1000", "0");
    modele();
    String p = proposer(COMPTABLE, "\"note\":0");
    seulement(p, a);
    regler(a, "100", "CURRENT_DATE");
    assertThatThrownBy(() -> action(COMPTABLE, p, "submit", null)).hasMessageContaining("ont changé depuis le calcul");
    action(COMPTABLE, p, "refresh", null);
    seulement(p, a);
    assertThat(texte("SELECT amount::int FROM ap_payment_proposal_lines WHERE proposal_id = '" + p + "' AND invoice_id = '" + a + "'")).isEqualTo("900");
    ligne(TRESORIER, p, a, true, "800", null);
    action(COMPTABLE, p, "refresh", null);
    assertThat(texte("SELECT amount::int FROM ap_payment_proposal_lines WHERE proposal_id = '" + p + "' AND invoice_id = '" + a + "'")).as("le montant choisi survit au recalcul").isEqualTo("800");
    action(COMPTABLE, p, "submit", null);
    assertThatThrownBy(() -> action(TRESORIER, p, "approve", null)).hasMessageContaining("Séparation des tâches");
    action(ADMIN, p, "approve", null);
    asUser(ADMIN, "UPDATE suppliers SET bank_account = 'BF-NOUVEAU-000222' WHERE id = '" + fournisseur + "' RETURNING id::text");
    assertThatThrownBy(() -> fichier(COMPTABLE, p)).hasMessageContaining("Compte bancaire changé");
    assertThatThrownBy(() -> action(COMPTABLE, p, "mark_sent", null)).hasMessageContaining("Compte bancaire changé");
    action(COMPTABLE, p, "return", "Compte changé");
    assertThat(texte("SELECT count(*) FROM ap_payment_transfers WHERE proposal_id = '" + p + "'")).isEqualTo("0");
    regler(a, "100", "CURRENT_DATE");
    asUser(COMPTABLE, "SELECT verify_supplier_bank_details('" + fournisseur + "')::text");
    action(ADMIN, p, "refresh", null);
    action(ADMIN, p, "submit", null);
    assertThatThrownBy(() -> action(ADMIN, p, "approve", null)).hasMessageContaining("Séparation des tâches");
    owner("INSERT INTO erp_role_permissions (role_id, permission_code) SELECT id, 'ap.settings' FROM erp_roles WHERE tenant_id = '" + A + "' AND code = 'accountant' ON CONFLICT DO NOTHING");
    assertThatThrownBy(() -> asUser(COMPTABLE, "UPDATE ap_general_settings SET payment_separation = 'none' WHERE tenant_id = '" + A + "' RETURNING 'x'")).hasMessageContaining("Seul l'administrateur");
    asUser(ADMIN, "UPDATE ap_general_settings SET payment_separation = 'none' WHERE tenant_id = '" + A + "' RETURNING 'x'");
    action(ADMIN, p, "approve", null);
    action(COMPTABLE, p, "mark_sent", null);
    assertThatThrownBy(() -> asUser(PostgresFixture.BETA_USER, "SELECT ap_payment_proposal_action('" + p + "', 'return', 'x', 5)::text")).isInstanceOf(SQLException.class);
    assertThat(asUser(PostgresFixture.BETA_USER, "SELECT count(*)::text FROM ap_payment_proposals")).isEqualTo("0");
    assertThatThrownBy(() -> asUser(COMPTABLE, "UPDATE ap_payment_transfers SET amount = 1 RETURNING id::text")).hasMessageContaining("permission denied");
  }

  // ─── V626 ───

  @Test
  @DisplayName("Escompte : éteint par défaut, activé après le choix du compte, écriture équilibrée avec retenue et TVA, annulation complète")
  void escompte() throws SQLException {
    rattacher(condition("ESC", "[{\"percentage\":100,\"days\":90}]", ",\"discount_pct\":2,\"discount_days\":60"));
    String a = facture("CURRENT_DATE - 10", "1000", "180");
    String fournisseurEscompte = fournisseur;
    fournisseur = fournisseur("TG-RIB-5566", true);
    facture("CURRENT_DATE - 40", "15", "0");
    fournisseur = fournisseurEscompte;
    String sans = proposer(COMPTABLE, "\"note\":0");
    assertThat(raison(sans, a)).as("escompte éteint : la facture n'est pas encore à payer").isNull();
    action(COMPTABLE, sans, "cancel", "Essai");
    owner("DELETE FROM tenant_posting_accounts WHERE tenant_id = '" + A + "' AND role_code = 'PURCHASE_DISCOUNT'");
    assertThatThrownBy(() -> asUser(ADMIN, "UPDATE ap_general_settings SET discount_enabled = true WHERE tenant_id = '" + A + "' RETURNING 'x'")).hasMessageContaining("Escomptes obtenus");
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '773', 'Escomptes obtenus', 'revenue') ON CONFLICT (tenant_id, code) DO NOTHING;"
        + "INSERT INTO tenant_posting_accounts (tenant_id, role_code, gl_account_id) SELECT '" + A + "', 'PURCHASE_DISCOUNT', id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '773'");
    asUser(ADMIN, "UPDATE ap_general_settings SET discount_enabled = true, discount_vat_adjust = true WHERE tenant_id = '" + A + "' RETURNING 'x'");
    // Le règlement un par un ne prend pas l'escompte.
    String b = facture("CURRENT_DATE - 10", "100", "0");
    regler(b, "50", "CURRENT_DATE");
    assertThat(texte("SELECT discount_amount::int FROM payments WHERE ap_invoice_id = '" + b + "'")).isEqualTo("0");
    owner("ALTER TABLE ap_invoices DISABLE TRIGGER USER; UPDATE ap_invoices SET withholding_amount = 50 WHERE id = '" + a + "'; ALTER TABLE ap_invoices ENABLE TRIGGER USER");
    String p = proposer(COMPTABLE, "\"note\":0");
    seulement(p, a);
    // 2 % de 1 180 = 23,6, arrondi au franc : 24. 1 180 − 24 − 50 = 1 106.
    assertThat(texte("SELECT discount_amount::int || ' ' || withholding_amount::int || ' ' || cash_amount::int FROM ap_payment_proposal_lines WHERE proposal_id = '" + p + "' AND invoice_id = '" + a + "'")).isEqualTo("24 50 1106");
    action(COMPTABLE, p, "submit", null);
    action(TRESORIER, p, "approve", null);
    action(COMPTABLE, p, "mark_sent", null);
    // Après le départ, la société coupe l'escompte : la banque a payé 1 106, l'enregistrement tient.
    owner("UPDATE ap_general_settings SET discount_enabled = false WHERE tenant_id = '" + A + "'");
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "INSERT INTO ap_withholding_rates (tenant_id, category, rate_pct, gl_account) SELECT '" + A + "', 'V626', 5, '447' WHERE NOT EXISTS (SELECT 1 FROM ap_withholding_rates WHERE tenant_id = '" + A + "' AND category = 'V626');"
        + "INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '447', 'État, impôts retenus', 'liability') ON CONFLICT (tenant_id, code) DO NOTHING;"
        + "ALTER TABLE ap_invoices DISABLE TRIGGER USER; UPDATE ap_invoices SET withholding_rate_id = (SELECT id FROM ap_withholding_rates WHERE tenant_id = '" + A + "' AND category = 'V626' LIMIT 1) WHERE id = '" + a + "'; ALTER TABLE ap_invoices ENABLE TRIGGER USER");
    retours(COMPTABLE, p, "{\"reference\":\"" + ref(p, a) + "\",\"status\":\"paid\"}");
    assertThat(ecriture(a)).as("DR 401 1180 / CR 521 1106 / retenue 50 / escompte 20,34 / TVA 3,66").contains("401:1180.00:0.00").contains("521:0.00:1106.00").contains("447:0.00:50.00").contains("773:0.00:20.34").contains(":0.00:3.66");
    assertThat(texte("SELECT b.amount::int FROM bank_transactions b JOIN payments p ON p.id = b.payment_id WHERE p.ap_invoice_id = '" + a + "'")).as("la banque ne sort que le net").isEqualTo("-1106");
    equilibre(a);
    asUser(ADMIN, "SELECT reverse_settlement((SELECT id FROM payments WHERE ap_invoice_id = '" + a + "'), 'Retour de fonds', CURRENT_DATE)::text");
    assertThat(texte("SELECT sum(amount)::int || ' ' || sum(discount_amount)::int || ' ' || sum(withholding_amount)::int || ' ' || sum(cash_amount)::int FROM payments WHERE ap_invoice_id = '" + a + "'")).isEqualTo("0 0 0 0");
    assertThat(texte("SELECT amount_paid::int FROM ap_invoices WHERE id = '" + a + "'")).isEqualTo("0");
  }

  @Test
  @DisplayName("Facture en devise : virement en devise, écart de change sans l'escompte, montant exact au cours de la banque")
  void devise() throws SQLException {
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + A + "', '773', 'Escomptes obtenus', 'revenue') ON CONFLICT (tenant_id, code) DO NOTHING;"
        + "INSERT INTO tenant_posting_accounts (tenant_id, role_code, gl_account_id) SELECT '" + A + "', 'PURCHASE_DISCOUNT', id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '773' ON CONFLICT DO NOTHING;"
        + "UPDATE ap_general_settings SET discount_enabled = true WHERE tenant_id = '" + A + "'");
    rattacher(condition("ESC-FX", "[{\"percentage\":100,\"days\":30}]", ",\"discount_pct\":1,\"discount_days\":60"));
    String a = UUID.randomUUID().toString();
    owner("INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, currency, exchange_rate, fx_subtotal, fx_tax_amount, status, approval_status, created_by) VALUES ('" + a + "', '" + A + "', 'USD-" + court() + "', '" + fournisseur
        + "', CURRENT_DATE - 40, 'USD', 600, 1000, 0, 'draft', 'draft', '" + ADMIN + "'); UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + a + "'");
    assertThat(texte("SELECT total::int FROM ap_invoices WHERE id = '" + a + "'")).isEqualTo("600000");
    String p = proposer(COMPTABLE, "\"currency\":\"USD\"");
    seulement(p, a);
    assertThat(texte("SELECT cash_amount::int || ' ' || base_amount::int FROM ap_payment_proposal_lines WHERE proposal_id = '" + p + "' AND invoice_id = '" + a + "'")).isEqualTo("990 600000");
    action(COMPTABLE, p, "submit", null);
    action(TRESORIER, p, "approve", null);
    action(COMPTABLE, p, "mark_sent", null);
    asUser(COMPTABLE, "SELECT record_ap_transfer_results('" + p + "', '[{\"reference\":\"" + ref(p, a) + "\",\"status\":\"paid\"}]', CURRENT_DATE, 610, " + version(p) + ")::text");
    // 1 000 USD × 610 = 610 000 : perte de change 10 000 ; escompte 10 USD = 6 100 ; banque 603 900.
    assertThat(ecriture(a)).contains("401:600000.00:0.00").contains("521:0.00:603900.00").contains("773:0.00:6100.00").contains(":10000.00:0.00");
    equilibre(a);
    assertThat(texte("SELECT status FROM ap_invoices WHERE id = '" + a + "'")).isEqualTo("paid");
  }

  // ─── Outils ───

  private static String court() {
    return UUID.randomUUID().toString().substring(0, 8);
  }

  private static String fournisseur(String compte, boolean valide) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO suppliers (id, tenant_id, name, payment_terms, bank_account) VALUES ('" + id + "', '" + A + "', 'F-" + id.substring(0, 8) + "', 30, " + (compte == null ? "NULL" : "'" + compte + "'") + ");"
        + (valide ? "UPDATE suppliers SET bank_verified = true WHERE id = '" + id + "'" : ""));
    return id;
  }

  private static String condition(String code, String lignes, String suite) throws SQLException {
    String existante = texte("SELECT id FROM ap_payment_terms WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
    return existante != null ? existante : asUser(ADMIN, "SELECT save_ap_payment_term(NULL, '{\"code\":\"" + code + "\",\"label\":\"" + code + "\",\"lines\":" + lignes + suite + "}')::text");
  }

  private void rattacher(String condition) {
    owner("UPDATE suppliers SET payment_term_id = '" + condition + "' WHERE id = '" + fournisseur + "'");
  }

  private String facture(String date, String ht, String tva) {
    String id = UUID.randomUUID().toString();
    String d = date.startsWith("CURRENT") ? date : "'" + date + "'";
    owner("INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, subtotal, tax_amount, status, approval_status, created_by) VALUES ('" + id + "', '" + A + "', 'FF-" + id.substring(0, 8) + "', '" + fournisseur
        + "', " + d + ", " + ht + ", " + tva + ", 'draft', 'draft', '" + ADMIN + "'); UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + id + "'");
    return id;
  }

  private void regler(String facture, String montant, String date) throws SQLException {
    asUser(ADMIN, "SELECT record_settlement('ap', '" + fournisseur + "', " + (date.startsWith("CURRENT") ? date : "'" + date + "'") + ", 'cash', 'R', '[{\"invoice_id\":\"" + facture + "\",\"amount\":" + montant + "}]')::text");
  }

  private static String echeancier(String facture) {
    return texte("SELECT string_agg(installment_no || ':' || due_date || ':' || amount::int, ', ' ORDER BY installment_no) FROM ap_invoice_installments WHERE invoice_id = '" + facture + "'");
  }

  private String balance(String jour) throws SQLException {
    return asUser(ADMIN, "SELECT string_agg(due_date || ':' || outstanding::int || ':' || days_overdue, ', ' ORDER BY due_date) FROM ap_aging_at('" + jour + "') WHERE supplier_id = '" + fournisseur + "'");
  }

  private static String proposer(String user, String suite) throws SQLException {
    return asUser(user, "SELECT create_ap_payment_proposal(jsonb_build_object('due_until', CURRENT_DATE, 'execution_date', CURRENT_DATE, 'bank_account_id', '" + BANQUE + "') || '{" + suite + "}')::text");
  }

  private static String raison(String proposition, String facture) {
    return texte("SELECT coalesce(exclusion_code, 'retenue') FROM ap_payment_proposal_lines WHERE proposal_id = '" + proposition + "' AND invoice_id = '" + facture + "'");
  }

  /** Écarte les factures laissées par les autres essais. */
  private static void seulement(String proposition, String... factures) throws SQLException {
    String reste;
    while ((reste = texte("SELECT invoice_id FROM ap_payment_proposal_lines WHERE proposal_id = '" + proposition + "' AND included AND invoice_id NOT IN ('" + String.join("','", factures) + "') LIMIT 1")) != null) {
      ligne(COMPTABLE, proposition, reste, false, null, "Autre essai");
    }
  }

  private static String version(String proposition) {
    return texte("SELECT version FROM ap_payment_proposals WHERE id = '" + proposition + "'");
  }

  private static void ligne(String user, String proposition, String facture, boolean retenue, String montant, String motif) throws SQLException {
    asUser(user, "SELECT set_ap_payment_proposal_line((SELECT id FROM ap_payment_proposal_lines WHERE proposal_id = '" + proposition + "' AND invoice_id = '" + facture + "'), " + retenue + ", " + montant + ", "
        + (motif == null ? "NULL" : "'" + motif + "'") + ", " + version(proposition) + ")::text");
  }

  private static void action(String user, String proposition, String action, String motif) throws SQLException {
    asUser(user, "SELECT ap_payment_proposal_action('" + proposition + "', '" + action + "', " + (motif == null ? "NULL" : "'" + motif.replace("'", "''") + "'") + ", " + version(proposition) + ")::text");
  }

  private static void modele() throws SQLException {
    String id = texte("SELECT id FROM ap_transfer_formats WHERE tenant_id = '" + A + "' AND code = 'essai'");
    asUser(ADMIN, "SELECT save_ap_transfer_format(" + (id == null ? "NULL" : "'" + id + "'") + ", '{\"code\":\"essai\",\"label\":\"Banque d essai\",\"columns\":[{\"header\":\"Compte\",\"field\":\"bank_account\"},{\"header\":\"Montant\",\"field\":\"amount\"},"
        + "{\"header\":\"Date\",\"field\":\"payment_date\"},{\"header\":\"Ref\",\"field\":\"reference\"},{\"header\":\"Code\",\"value\":\"VIR\"}],\"bank_account_ids\":[\"" + BANQUE + "\"]}')::text");
  }

  private static String fichier(String user, String proposition) throws SQLException {
    return asUser(user, "SELECT generate_ap_payment_file('" + proposition + "', " + version(proposition) + ") ->> 'content'");
  }

  private static String ref(String proposition, String facture) {
    return texte("SELECT t.reference FROM ap_payment_transfers t JOIN ap_payment_proposal_lines l ON l.transfer_id = t.id WHERE l.proposal_id = '" + proposition + "' AND l.invoice_id = '" + facture + "'");
  }

  private static void retours(String user, String proposition, String lignes) throws SQLException {
    asUser(user, "SELECT record_ap_transfer_results('" + proposition + "', '[" + lignes + "]', CURRENT_DATE, NULL, " + version(proposition) + ")::text");
  }

  private static String ecriture(String facture) {
    return texte("SELECT string_agg(g.code || ':' || l.debit || ':' || l.credit, ' ' ORDER BY g.code) FROM payments p JOIN journal_lines l ON l.entry_id = p.journal_entry_id JOIN gl_accounts g ON g.id = l.account_id WHERE p.ap_invoice_id = '" + facture + "' AND p.reversal_of IS NULL");
  }

  private static void equilibre(String facture) {
    assertThat(texte("SELECT sum(l.debit) = sum(l.credit) AND bool_and(e.status = 'posted') FROM payments p JOIN journal_entries e ON e.id = p.journal_entry_id JOIN journal_lines l ON l.entry_id = e.id WHERE p.ap_invoice_id = '" + facture + "'")).isEqualTo("t");
  }

  private static String asUser(String user, String sql) throws SQLException {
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

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private static String texte(String sql) {
    return PostgresFixture.textAsAdmin(DATABASE, sql);
  }
}
