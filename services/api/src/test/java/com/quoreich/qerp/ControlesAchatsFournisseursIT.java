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
 * V610 à V614 — contrôles des achats et des factures fournisseurs : l'auteur vient de la base, un modificateur n'approuve pas,
 * les réglages existent dès la création de la société, une dérogation au rapprochement est réelle et tracée, le double contrôle
 * bancaire tient pour les virements, le mode de paiement par défaut est appliqué.
 */
@SpringBootTest
class ControlesAchatsFournisseursIT {

  private static final String DATABASE = "qerp_it_controles_achats";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String SAISIE = PostgresFixture.ALPHA_USER;
  private static final String AUTRE = "aaaaaaaa-0000-0000-0000-000000006101";
  private static final String TIERS = "aaaaaaaa-0000-0000-0000-000000006102";
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-000000006103";
  private static final String COMPTABLE = "aaaaaaaa-0000-0000-0000-000000006104";
  private static final String FOURNISSEUR = "00000000-0000-0000-0000-0000000f0610";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    for (String u : new String[] {AUTRE, TIERS, LECTEUR, COMPTABLE}) {
      owner("INSERT INTO auth.users (id) VALUES ('" + u + "') ON CONFLICT DO NOTHING;"
          + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + u + "', '" + A + "', 'Membre') ON CONFLICT (id) DO NOTHING");
    }
    owner("INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + FOURNISSEUR + "', '" + A + "', 'Fournisseur V610') ON CONFLICT (id) DO NOTHING;"
        + "DELETE FROM ap_approval_thresholds WHERE tenant_id = '" + A + "'; DELETE FROM procurement_approval_thresholds WHERE tenant_id = '" + A + "';"
        + "UPDATE ap_general_settings SET po_required = 'optional', three_way_match = true, approval_separation = 'author_and_editors' WHERE tenant_id = '" + A + "';"
        + "INSERT INTO procurement_settings (tenant_id) VALUES ('" + A + "') ON CONFLICT (tenant_id) DO NOTHING;"
        + "UPDATE procurement_settings SET require_gr_before_ap = true, require_pr_before_po = false, three_way_tolerance_pct = 0,"
        + " three_way_tolerance_amount = 0, grni_on_receipt = true, approval_separation = 'author_and_editors' WHERE tenant_id = '" + A + "'");
    PostgresFixture.grantRoles(DATABASE, SAISIE, "admin", A, AUTRE, "admin", A, TIERS, "admin", A, LECTEUR, "viewer", A, COMPTABLE, "accountant", A);
  }

  // ─── V610 : auteur et modificateurs ───

  @Test
  @DisplayName("V610 : l'auteur déclaré par le navigateur est ignoré, à la création comme à la modification")
  void auteurInscritParLaBase() throws SQLException {
    String po = commande(SAISIE, AUTRE);
    assertThat(texte("SELECT created_by::text FROM purchase_orders WHERE id = '" + po + "'")).isEqualTo(SAISIE);
    asUser(SAISIE, "UPDATE purchase_orders SET created_by = '" + AUTRE + "', edited_by = '{" + TIERS + "}' WHERE id = '" + po + "' RETURNING id::text");
    assertThat(texte("SELECT created_by || ' ' || cardinality(edited_by) FROM purchase_orders WHERE id = '" + po + "'")).isEqualTo(SAISIE + " 0");
    asUser(SAISIE, "SELECT procurement_submit('PO', '" + po + "')::text");
    assertThatThrownBy(() -> asUser(SAISIE, decisionAchat("PO", po, true))).hasMessageContaining("Séparation des tâches");
    asUser(AUTRE, decisionAchat("PO", po, true));

    String pr = asUser(SAISIE, "INSERT INTO purchase_requisitions (tenant_id, description, requested_by) VALUES ('" + A + "', 'Besoin', '" + AUTRE + "') RETURNING id::text");
    assertThat(texte("SELECT requested_by::text FROM purchase_requisitions WHERE id = '" + pr + "'")).isEqualTo(SAISIE);
    String gr = asUser(SAISIE, "INSERT INTO goods_receipts (tenant_id, po_id, received_by) VALUES ('" + A + "', '" + po + "', '" + AUTRE + "') RETURNING id::text");
    assertThat(texte("SELECT received_by::text FROM goods_receipts WHERE id = '" + gr + "'")).isEqualTo(SAISIE);

    String f = facture(SAISIE, AUTRE, null, "1000");
    asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text");
    assertThatThrownBy(() -> asUser(SAISIE, decisionFacture(f))).hasMessageContaining("Séparation des tâches");
  }

  @Test
  @DisplayName("V610 : qui modifie l'en-tête, une ligne ou une section d'une pièce ne la décide pas ; un tiers la décide")
  void modificateurNApprouvePas() throws SQLException {
    String f = facture(SAISIE, SAISIE, null, "1000");
    asUser(AUTRE, "UPDATE ap_invoice_lines SET unit_price = 90000 WHERE invoice_id = '" + f + "' RETURNING id::text");
    asUser(AUTRE, "SELECT ap_invoice_submit('" + f + "')::text");
    assertThatThrownBy(() -> asUser(AUTRE, decisionFacture(f))).hasMessageContaining("saisie ou modifiée");
    asUser(TIERS, decisionFacture(f));
    assertThat(texte("SELECT approval_status || ' ' || (journal_entry_id IS NOT NULL) FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("approved true");

    String po = commande(SAISIE, SAISIE);
    asUser(AUTRE, "UPDATE purchase_orders SET expected_date = CURRENT_DATE + 40 WHERE id = '" + po + "' RETURNING id::text");
    asUser(AUTRE, "SELECT procurement_submit('PO', '" + po + "')::text");
    assertThatThrownBy(() -> asUser(AUTRE, decisionAchat("PO", po, true))).hasMessageContaining("saisie ou modifiée");
    assertThatThrownBy(() -> asUser(AUTRE, decisionAchat("PO", po, false))).hasMessageContaining("saisie ou modifiée");
    asUser(TIERS, decisionAchat("PO", po, true));

    owner("INSERT INTO analytic_axes (id, tenant_id, code, name) VALUES ('00000000-0000-0000-0000-0000000a0610', '" + A + "', 'CTRL', 'Contrôle') ON CONFLICT DO NOTHING;"
        + "INSERT INTO analytic_values (id, tenant_id, axis_id, code, name) VALUES ('00000000-0000-0000-0000-0000000a0611', '" + A
        + "', '00000000-0000-0000-0000-0000000a0610', 'S1', 'Section') ON CONFLICT DO NOTHING");
    String pr = asUser(SAISIE, "INSERT INTO purchase_requisitions (tenant_id, description, requested_by) VALUES ('" + A + "', 'Besoin', auth.uid()) RETURNING id::text");
    String ligne = asUser(SAISIE, "INSERT INTO requisition_lines (requisition_id, description, quantity, estimated_unit_cost) VALUES ('" + pr + "', 'x', 1, 10) RETURNING id::text");
    asUser(AUTRE, "INSERT INTO requisition_line_analytics (tenant_id, line_id, axis_id, value_id) VALUES ('" + A + "', '" + ligne
        + "', '00000000-0000-0000-0000-0000000a0610', '00000000-0000-0000-0000-0000000a0611') RETURNING value_id::text");
    assertThat(texte("SELECT edited_by::text FROM purchase_requisitions WHERE id = '" + pr + "'")).isEqualTo("{" + AUTRE + "}");
  }

  @Test
  @DisplayName("V610 : soumettre, ou enregistrer sans rien changer, ne fait pas un modificateur ; l'enregistrement complet oui")
  void soumettreNEstPasModifier() throws SQLException {
    String f = facture(SAISIE, SAISIE, null, "1000");
    asUser(AUTRE, "UPDATE ap_invoices SET invoice_number = invoice_number WHERE id = '" + f + "' RETURNING id::text");
    asUser(AUTRE, "SELECT ap_invoice_submit('" + f + "')::text");
    assertThat(texte("SELECT cardinality(edited_by)::text FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("0");
    asUser(AUTRE, decisionFacture(f));

    String po = commande(SAISIE, SAISIE);
    asUser(AUTRE, "SELECT save_document_draft('PO', '" + po + "', '" + A + "', '{}', '[{\"description\":\"Ciment\",\"quantity\":10,\"unit_cost\":9}]')::text");
    assertThat(texte("SELECT edited_by::text FROM purchase_orders WHERE id = '" + po + "'")).isEqualTo("{" + AUTRE + "}");
  }

  @Test
  @DisplayName("V610 : la société règle la séparation : auteur seul, ou aucune")
  void separationReglable() throws SQLException {
    owner("UPDATE ap_general_settings SET approval_separation = 'author' WHERE tenant_id = '" + A + "'");
    String f = facture(SAISIE, SAISIE, null, "1000");
    asUser(AUTRE, "UPDATE ap_invoice_lines SET unit_price = 1100 WHERE invoice_id = '" + f + "' RETURNING id::text");
    asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text");
    assertThatThrownBy(() -> asUser(SAISIE, decisionFacture(f))).hasMessageContaining("Séparation des tâches");
    asUser(AUTRE, decisionFacture(f));

    owner("UPDATE procurement_settings SET approval_separation = 'none' WHERE tenant_id = '" + A + "'");
    String po = commande(SAISIE, SAISIE);
    asUser(SAISIE, "SELECT procurement_submit('PO', '" + po + "')::text");
    asUser(SAISIE, decisionAchat("PO", po, true));
    assertThat(texte("SELECT status FROM purchase_orders WHERE id = '" + po + "'")).isEqualTo("approved");
    assertThat(texte("SELECT (procurement_setting(gen_random_uuid())).approval_separation")).as("société sans ligne").isEqualTo("author_and_editors");
  }

  @Test
  @DisplayName("V610 : le comptable, qui approuve, ne lève pas la règle qui le vise ; l'administrateur la change et le changement est tracé")
  void regleReserveeALAdministrateur() throws SQLException {
    String lever = "UPDATE ap_general_settings SET approval_separation = 'none' WHERE tenant_id = '" + A + "' RETURNING tenant_id::text";
    assertThat(asUser(COMPTABLE, "UPDATE ap_general_settings SET three_way_match = true WHERE tenant_id = '" + A + "' RETURNING tenant_id::text")).isNotNull();
    assertThatThrownBy(() -> asUser(COMPTABLE, lever)).hasMessageContaining("Seul l'administrateur");
    asUser(SAISIE, lever);
    assertThat(texte("SELECT actor_id || ' ' || role_name FROM erp_authorization_audit WHERE action = 'approval_separation_changed' ORDER BY seq DESC LIMIT 1"))
        .isEqualTo(SAISIE + " Factures fournisseurs : author_and_editors → none");
  }

  @Test
  @DisplayName("V615 : l'auteur, lui seul, rappelle sa pièce soumise ; les accords donnés tombent ; une pièce décidée ne se rappelle pas")
  void rappelParLAuteur() throws SQLException {
    owner("INSERT INTO ap_approval_thresholds (tenant_id, level, max_amount, approver, sla_hours, doc_types) VALUES ('" + A + "', 'L1', 10, 'Niveau 1', 24, 'Facture'), ('"
        + A + "', 'L2', NULL, 'Niveau 2', 24, 'Facture')");
    String f = facture(SAISIE, SAISIE, null, "1000");
    assertThatThrownBy(() -> asUser(SAISIE, "SELECT ap_invoice_recall('" + f + "')::text")).hasMessageContaining("seule une facture soumise");
    asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text");
    asUser(TIERS, decisionFacture(f));
    assertThatThrownBy(() -> asUser(AUTRE, "SELECT ap_invoice_recall('" + f + "')::text")).hasMessageContaining("Seul l'auteur");
    assertThatThrownBy(() -> asUser(PostgresFixture.BETA_USER, "SELECT ap_invoice_recall('" + f + "')::text")).isInstanceOf(SQLException.class);
    asUser(SAISIE, "SELECT ap_invoice_recall('" + f + "', 'Prix à revoir')::text");
    assertThat(texte("SELECT i.approval_status || ' ' || i.status || ' ' || a.comment FROM ap_invoices i JOIN ap_invoice_approvals a ON a.invoice_id = i.id"
        + " WHERE i.id = '" + f + "' AND a.status = 'skipped'")).isEqualTo("draft draft Rappelée par l'auteur : Prix à revoir");
    asUser(SAISIE, "UPDATE ap_invoice_lines SET unit_price = 900 WHERE invoice_id = '" + f + "' RETURNING id::text");
    assertThat(asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text")).as("deux niveaux, file vierge").isEqualTo("2");
    assertThat(texte("SELECT count(*)::text FROM ap_invoice_approvals WHERE invoice_id = '" + f + "' AND status = 'pending'")).isEqualTo("2");
    asUser(TIERS, decisionFacture(f));
    asUser(AUTRE, decisionFacture(f));
    assertThatThrownBy(() -> asUser(SAISIE, "SELECT ap_invoice_recall('" + f + "')::text")).hasMessageContaining("seule une facture soumise");

    String po = commande(SAISIE, SAISIE);
    asUser(SAISIE, "SELECT procurement_submit('PO', '" + po + "')::text");
    assertThatThrownBy(() -> asUser(AUTRE, "SELECT procurement_recall('PO', '" + po + "')::text")).hasMessageContaining("Seul l'auteur");
    asUser(SAISIE, "SELECT procurement_recall('PO', '" + po + "')::text");
    asUser(SAISIE, "UPDATE po_lines SET quantity = 11 WHERE po_id = '" + po + "' RETURNING id::text");
    asUser(SAISIE, "SELECT procurement_submit('PO', '" + po + "')::text");
    asUser(TIERS, decisionAchat("PO", po, true));
    assertThatThrownBy(() -> asUser(SAISIE, "SELECT procurement_recall('PO', '" + po + "')::text")).hasMessageContaining("en attente d'approbation");
  }

  // ─── V611 : réglages dès la création ───

  @Test
  @DisplayName("V611 : une nouvelle société a ses contrôles ; ligne supprimée, les contrôles restent actifs")
  void reglagesDesLaCreation() throws SQLException {
    String t = UUID.randomUUID().toString();
    owner("INSERT INTO tenants (id, name) VALUES ('" + t + "', 'Société neuve " + t.substring(0, 5) + "')");
    assertThat(texte("SELECT po_required || ' ' || three_way_match || ' ' || approval_separation FROM ap_general_settings WHERE tenant_id = '" + t + "'"))
        .isEqualTo("mandatory true author_and_editors");

    String f = facture(SAISIE, SAISIE, null, "1000");
    owner("DELETE FROM ap_general_settings WHERE tenant_id = '" + A + "'");
    try {
      assertThatThrownBy(() -> asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text")).hasMessageContaining("exige un bon de commande");
    } finally {
      owner("INSERT INTO ap_general_settings (tenant_id) VALUES ('" + A + "')");
    }
  }

  // ─── V612 : dérogation ───

  @Test
  @DisplayName("V612 : la dérogation d'un tiers habilité laisse passer l'écart de prix, jusqu'à la comptabilisation")
  void derogationJusquALEcriture() throws SQLException {
    String[] c = commandeRecue(10);
    String f = facture(SAISIE, SAISIE, c[0], null);
    ligne(SAISIE, f, c[1], "10", "1200");
    assertThatThrownBy(() -> asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text")).hasMessageContaining("au-dessus du prix commandé");
    assertThatThrownBy(() -> asUser(SAISIE, "SELECT ap_invoice_waive_match('" + f + "', 'Hausse')::text")).hasMessageContaining("Séparation des tâches");
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT ap_invoice_waive_match('" + f + "', 'Hausse')::text")).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> asUser(PostgresFixture.BETA_USER, "SELECT ap_invoice_waive_match('" + f + "', 'Hausse')::text")).isInstanceOf(SQLException.class);
    assertThatThrownBy(() -> asUser(TIERS, "SELECT ap_invoice_waive_match('" + f + "', ' ')::text")).hasMessageContaining("Motif");
    asUser(TIERS, "SELECT ap_invoice_waive_match('" + f + "', 'Hausse acceptée')::text");
    assertThat(texte("SELECT decision || ' ' || reason || ' ' || (po_id = '" + c[0] + "') FROM procurement_match_decisions WHERE invoice_id = '" + f + "'"))
        .isEqualTo("accepted Hausse acceptée true");
    asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text");
    asUser(TIERS, decisionFacture(f));
    assertThat(texte("SELECT string_agg(g.code || ':' || l.debit::int || '/' || l.credit::int, ' ' ORDER BY g.code) FROM journal_lines l"
            + " JOIN gl_accounts g ON g.id = l.account_id WHERE l.entry_id = (SELECT journal_entry_id FROM ap_invoices WHERE id = '" + f + "')"))
        .as("408 soldé au prix commandé, écart en charge").isEqualTo("401:0/12000 408:10000/0 601:2000/0");
  }

  @Test
  @DisplayName("V612 : modifier la facture annule la dérogation ; nul ne l'écrit à la main ; la réception exigée le reste")
  void derogationAnnuleeParModification() throws SQLException {
    String[] c = commandeRecue(4);
    String f = facture(SAISIE, SAISIE, c[0], null);
    ligne(SAISIE, f, c[1], "9", "1000");
    asUser(SAISIE, "UPDATE ap_invoices SET match_waived_by = '" + TIERS + "', match_waived_at = now(), match_waiver_reason = 'x', match_waived_subtotal = subtotal"
        + " WHERE id = '" + f + "' RETURNING id::text");
    assertThatThrownBy(() -> asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text")).hasMessageContaining("reçu non encore facturé");
    asUser(TIERS, "SELECT ap_invoice_waive_match('" + f + "', 'Livraison suivra')::text");
    asUser(SAISIE, "UPDATE ap_invoice_lines SET quantity = 10 WHERE invoice_id = '" + f + "' RETURNING id::text");
    assertThat(texte("SELECT (match_waived_by IS NULL AND match_waiver_reason IS NULL)::text FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("true");
    asUser(TIERS, "SELECT ap_invoice_waive_match('" + f + "', 'Livraison suivra')::text");
    asUser(SAISIE, "UPDATE ap_invoices SET due_date = due_date + 1, due_date_manual = true WHERE id = '" + f + "' RETURNING id::text");
    assertThatThrownBy(() -> asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text")).hasMessageContaining("reçu non encore facturé");

    String[] sansReception = commandeRecue(0);
    String g = facture(SAISIE, SAISIE, sansReception[0], null);
    ligne(SAISIE, g, sansReception[1], "1", "1000");
    asUser(TIERS, "SELECT ap_invoice_waive_match('" + g + "', 'Urgent')::text");
    assertThatThrownBy(() -> asUser(SAISIE, "SELECT ap_invoice_submit('" + g + "')::text")).hasMessageContaining("réception");
  }

  @Test
  @DisplayName("V612 : « Accepter » depuis la commande dispense ses factures ; « Réviser » retire la dérogation ; jamais sans effet")
  void decisionDepuisLaCommande() throws SQLException {
    String[] c = commandeRecue(4);
    String accepter = "SELECT record_match_decision('" + c[0] + "', 'accepted', 'Accord du fournisseur')::text";
    assertThatThrownBy(() -> asUser(TIERS, accepter)).hasMessageContaining("aucune facture en préparation");
    String f = facture(SAISIE, SAISIE, c[0], null);
    ligne(SAISIE, f, c[1], "9", "1000");
    assertThatThrownBy(() -> asUser(SAISIE, accepter)).hasMessageContaining("Séparation des tâches");
    assertThat(asUser(TIERS, accepter)).isNotNull();
    assertThat(texte("SELECT match_waived_by::text FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo(TIERS);
    asUser(TIERS, "SELECT record_match_decision('" + c[0] + "', 'revision_requested', 'À revoir')::text");
    assertThatThrownBy(() -> asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text")).hasMessageContaining("reçu non encore facturé");
    String seconde = facture(SAISIE, SAISIE, c[0], null);
    ligne(SAISIE, seconde, c[1], "4", "1000");
    assertThatThrownBy(() -> asUser(TIERS, accepter)).as("deux factures : pas de dispense en bloc").hasMessageContaining("2 factures en préparation");
    asUser(SAISIE, "DELETE FROM ap_invoices WHERE id = '" + seconde + "' RETURNING id::text");
    asUser(TIERS, accepter);
    assertThat(asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text")).isEqualTo("1");
    assertThatThrownBy(() -> asUser(TIERS, "SELECT ap_invoice_waive_match('" + f + "', 'Trop tard')::text")).hasMessageContaining("déjà soumise");
  }

  // ─── V613 : double contrôle bancaire ───

  @Test
  @DisplayName("V613 : une société ne coupe pas le double contrôle des virements ; les autres modes restent au choix")
  void doubleControleDesVirements() throws SQLException {
    String maj = "UPDATE procurement_settings SET %s WHERE tenant_id = '" + A + "' RETURNING id::text";
    assertThatThrownBy(() -> asUser(SAISIE, String.format(maj, "bank_dual_control = false"))).hasMessageContaining("obligatoire pour les virements");
    assertThatThrownBy(() -> asUser(SAISIE, String.format(maj, "bank_control_methods = ARRAY['check']"))).hasMessageContaining("obligatoire pour les virements");
    assertThat(asUser(SAISIE, String.format(maj, "bank_control_methods = ARRAY['bank_transfer','check']"))).isNotNull();
    assertThat(asUser(SAISIE, String.format(maj, "bank_control_methods = ARRAY['bank_transfer']"))).isNotNull();
  }

  @Test
  @DisplayName("V613 : un virement sous un autre nom, ou des espèces tirées sur la banque, restent contrôlés")
  void modeDeguise() throws SQLException {
    String s = UUID.randomUUID().toString();
    owner("INSERT INTO suppliers (id, tenant_id, name, bank_account) VALUES ('" + s + "', '" + A + "', 'RIB changé " + s.substring(0, 5) + "', 'BF01 0009')");
    String f = facture(SAISIE, SAISIE, null, "1000");
    asUser(SAISIE, "UPDATE ap_invoices SET supplier_id = '" + s + "' WHERE id = '" + f + "' RETURNING id::text");
    asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text");
    asUser(TIERS, decisionFacture(f));
    for (String mode : new String[] {"bank_transfer", "wire", "virement", "Bank_Transfer", " "}) {
      assertThatThrownBy(() -> asUser(SAISIE, "SELECT record_settlement('ap', '" + s + "', CURRENT_DATE, '" + mode + "', NULL, '[{\"invoice_id\":\"" + f
          + "\",\"amount\":10}]')::text")).as(mode).hasMessageContaining("Paiement refusé");
      assertThatThrownBy(() -> asUser(SAISIE, "SELECT record_supplier_advance('" + s + "', CURRENT_DATE, '" + mode + "', NULL, 10)::text")).as(mode)
          .hasMessageContaining("Avance refusée");
    }
    String banque = UUID.randomUUID().toString();
    owner("INSERT INTO bank_accounts (id, tenant_id, name, bank_name, account_number, account_type, gl_account_id) SELECT '" + banque + "', '" + A
        + "', 'Banque V613', 'Banque', '" + s.substring(0, 8) + "', 'bank', id FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '521'"
        + " AND NOT EXISTS (SELECT 1 FROM bank_accounts WHERE tenant_id = '" + A + "' AND gl_account_id = gl_accounts.id)");
    String compte = texte("SELECT id::text FROM bank_accounts WHERE tenant_id = '" + A + "' AND account_type = 'bank' LIMIT 1");
    assertThatThrownBy(() -> asUser(SAISIE, "SELECT record_settlement('ap', '" + s + "', CURRENT_DATE, 'cash', NULL, '[{\"invoice_id\":\"" + f
        + "\",\"amount\":10}]', '" + compte + "')::text")).hasMessageContaining("Paiement refusé");
    asUser(SAISIE, "SELECT record_settlement('ap', '" + s + "', CURRENT_DATE, 'check', NULL, '[{\"invoice_id\":\"" + f + "\",\"amount\":10}]')::text");
  }

  // ─── V614 : mode par défaut ───

  @Test
  @DisplayName("V614 : le mode par défaut choisi est appliqué au règlement et à l'avance sans mode, et marqué pour l'écran")
  void modeParDefautApplique() throws SQLException {
    asUser(SAISIE, "SELECT seed_ap_defaults('" + A + "')::text");
    asUser(SAISIE, "UPDATE ap_general_settings SET default_payment_method = 'CHECK' WHERE tenant_id = '" + A + "' RETURNING tenant_id::text");
    assertThat(texte("SELECT string_agg(code, ',') FROM ap_payment_methods WHERE tenant_id = '" + A + "' AND is_default")).isEqualTo("CHECK");
    String f = facture(SAISIE, SAISIE, null, "1000");
    asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text");
    asUser(TIERS, decisionFacture(f));
    asUser(SAISIE, "SELECT record_settlement('ap', '" + FOURNISSEUR + "', CURRENT_DATE, NULL, NULL, '[{\"invoice_id\":\"" + f + "\",\"amount\":400}]')::text");
    assertThat(texte("SELECT payment_method FROM payments WHERE ap_invoice_id = '" + f + "'")).isEqualTo("check");
    String avance = asUser(SAISIE, "SELECT record_supplier_advance('" + FOURNISSEUR + "', CURRENT_DATE, NULL, NULL, 100)::text");
    assertThat(texte("SELECT payment_method FROM ap_supplier_advances WHERE id = '" + avance + "'")).isEqualTo("check");
    assertThatThrownBy(() -> asUser(SAISIE, "UPDATE ap_general_settings SET default_payment_method = 'CASH' WHERE tenant_id = '" + A + "' RETURNING tenant_id::text"))
        .as("espèces inactives").hasMessageContaining("inactif");
    asUser(SAISIE, "UPDATE ap_general_settings SET default_payment_method = 'WIRE' WHERE tenant_id = '" + A + "' RETURNING tenant_id::text");
    assertThat(asUser(SAISIE, "SELECT ap_default_settlement_method()")).isEqualTo("bank_transfer");
  }

  // ─── Outils ───

  /** Commande en brouillon d'une ligne (10 × 1 000), créée par {@code qui} qui déclare {@code auteur}. */
  private static String commande(String qui, String auteur) throws SQLException {
    String po = asUser(qui, "INSERT INTO purchase_orders (tenant_id, supplier_id, status, created_by) VALUES ('" + A + "', '" + FOURNISSEUR + "', 'draft', '" + auteur + "') RETURNING id::text");
    asUser(qui, "INSERT INTO po_lines (po_id, description, quantity, unit_cost) VALUES ('" + po + "', 'Ciment', 10, 1000) RETURNING id::text");
    return po;
  }

  /** Commande approuvée de 10 × 1 000 dont {@code recu} unités sont reçues ; renvoie [commande, ligne]. */
  private static String[] commandeRecue(int recu) {
    String po = UUID.randomUUID().toString(), l = UUID.randomUUID().toString(), gr = UUID.randomUUID().toString();
    owner("INSERT INTO purchase_orders (id, tenant_id, supplier_id, status, created_by) VALUES ('" + po + "', '" + A + "', '" + FOURNISSEUR + "', 'approved', '" + SAISIE + "');"
        + "INSERT INTO po_lines (id, po_id, description, quantity, unit_cost) VALUES ('" + l + "', '" + po + "', 'Ciment', 10, 1000)");
    if (recu > 0) {
      owner("INSERT INTO goods_receipts (id, tenant_id, po_id, received_by) VALUES ('" + gr + "', '" + A + "', '" + po + "', '" + SAISIE + "');"
          + "INSERT INTO gr_lines (gr_id, po_line_id, quantity_received) VALUES ('" + gr + "', '" + l + "', " + recu + ");"
          + "UPDATE goods_receipts SET status = 'completed' WHERE id = '" + gr + "'");
    }
    return new String[] {po, l};
  }

  /** Facture en brouillon ; {@code prix} non nul ajoute une ligne libre d'une unité. */
  private static String facture(String qui, String auteur, String po, String prix) throws SQLException {
    String f = asUser(qui, "INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, po_id, invoice_date, due_date, subtotal, tax_amount, total, status, approval_status, created_by)"
        + " VALUES ('" + A + "', 'FF-V610-" + UUID.randomUUID().toString().substring(0, 8) + "', '" + FOURNISSEUR + "', " + (po == null ? "NULL" : "'" + po + "'")
        + ", CURRENT_DATE, CURRENT_DATE + 30, 0, 0, 0, 'draft', 'draft', '" + auteur + "') RETURNING id::text");
    if (prix != null) ligne(qui, f, null, "1", prix);
    return f;
  }

  private static void ligne(String qui, String f, String poLine, String quantite, String prix) throws SQLException {
    asUser(qui, "INSERT INTO ap_invoice_lines (tenant_id, invoice_id, line_no, po_line_id, description, quantity, unit_price) VALUES ('" + A + "', '" + f + "', 1, "
        + (poLine == null ? "NULL" : "'" + poLine + "'") + ", 'Ciment', " + quantite + ", " + prix + ") RETURNING id::text");
  }

  private static String decisionFacture(String f) {
    return "SELECT ap_invoice_decide((SELECT id FROM ap_invoice_approvals WHERE invoice_id = '" + f + "' AND status = 'pending' ORDER BY level_order LIMIT 1), true, 'Bon à payer')::text";
  }

  private static String decisionAchat(String type, String id, boolean approuver) {
    return "SELECT " + (approuver ? "approve" : "reject") + "_procurement_step((SELECT id FROM procurement_approvals WHERE doc_type = '" + type + "' AND doc_id = '" + id
        + "' AND status = 'pending' ORDER BY level_order LIMIT 1), 'Vu')::text";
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
