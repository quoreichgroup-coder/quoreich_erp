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
 * V616 et V617 — confidentialité et délégation : le compte bancaire d'un fournisseur n'est lisible en clair que par le droit dédié,
 * et un approbateur délègue ses niveaux sans que la séparation des tâches ne cède.
 */
@SpringBootTest
class ConfidentialiteEtDelegationIT {

  private static final String DATABASE = "qerp_it_confidentialite_delegation";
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
    owner("DELETE FROM approval_delegations; DELETE FROM approval_delegation_settings");
  }

  // ─── V616 : compte bancaire ───

  @Test
  @DisplayName("V616 : la fiche et le journal ne montrent qu'un masque ; le compte complet demande le droit, dans sa société")
  void compteMasque() throws SQLException {
    String s = fournisseur("BF01 0002 1234 5678");
    assertThat(asUser(LECTEUR, "SELECT bank_account FROM suppliers WHERE id = '" + s + "'")).isEqualTo("•••• 5678");
    assertThat(asUser(LECTEUR, "SELECT to_jsonb(x)::text FROM suppliers x WHERE id = '" + s + "'")).doesNotContain("0002");
    assertThat(asUser(COMPTABLE, revele(s))).isEqualTo("BF01 0002 1234 5678");
    assertThatThrownBy(() -> asUser(LECTEUR, revele(s))).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT account FROM qerp_module_internal.supplier_bank_accounts")).hasMessageContaining("permission denied");
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "admin", PostgresFixture.BETA_TENANT);
    assertThatThrownBy(() -> asUser(PostgresFixture.BETA_USER, revele(s))).hasMessageContaining("introuvable");

    asUser(SAISIE, "UPDATE suppliers SET bank_account = 'CI99 7777 0000 1111' WHERE id = '" + s + "' RETURNING id::text");
    assertThat(asUser(COMPTABLE, revele(s))).isEqualTo("CI99 7777 0000 1111");
    assertThat(asUser(COMPTABLE, "SELECT old_value || ' ' || new_value FROM supplier_change_log WHERE supplier_id = '" + s + "' AND field = 'bank_account'"))
        .isEqualTo("•••• 5678 •••• 1111");
    assertThat(texte("SELECT count(*)::text FROM qerp_module_internal.supplier_bank_accounts WHERE supplier_id = '" + s + "'")).as("ancien compte conservé").isEqualTo("2");
    owner("DELETE FROM suppliers WHERE id = '" + s + "'");
    assertThat(texte("SELECT count(*)::text FROM qerp_module_internal.supplier_bank_accounts WHERE supplier_id = '" + s + "'")).isEqualTo("0");
  }

  @Test
  @DisplayName("V616 : enregistrer la fiche avec son masque ne touche pas au compte ; masque périmé refusé ; même fin de compte détectée")
  void masqueRenvoye() throws SQLException {
    String s = fournisseur("BF01 0002 1234 5678");
    asUser(COMPTABLE, "SELECT verify_supplier_bank_details('" + s + "')::text");
    asUser(SAISIE, "UPDATE suppliers SET phone = '70', bank_account = '•••• 5678' WHERE id = '" + s + "' RETURNING id::text");
    asUser(SAISIE, "UPDATE suppliers SET bank_account = 'BF01 0002 1234 5678' WHERE id = '" + s + "' RETURNING id::text");
    assertThat(texte("SELECT bank_verified::text FROM suppliers WHERE id = '" + s + "'")).as("même compte : validation gardée").isEqualTo("true");
    assertThatThrownBy(() -> asUser(SAISIE, "UPDATE suppliers SET bank_account = '•••• 0000' WHERE id = '" + s + "' RETURNING id::text")).hasMessageContaining("rechargez-la");
    assertThatThrownBy(() -> asUser(SAISIE, "UPDATE suppliers SET bank_changed_by = '" + TIERS + "' WHERE id = '" + s + "' RETURNING id::text")).hasMessageContaining("Valider les coordonnées");

    asUser(SAISIE, "UPDATE suppliers SET bank_account = 'XX99 9999 9999 5678' WHERE id = '" + s + "' RETURNING id::text");
    assertThat(texte("SELECT bank_verified || ' ' || bank_account || ' ' || (bank_changed_by = '" + SAISIE + "') FROM suppliers WHERE id = '" + s + "'"))
        .as("même terminaison : à revalider").isEqualTo("false •••• 5678 true");
    assertThat(texte("SELECT count(*)::text FROM supplier_change_log WHERE supplier_id = '" + s + "' AND field = 'bank_account'")).isEqualTo("1");
    asUser(SAISIE, "UPDATE suppliers SET bank_account = NULL WHERE id = '" + s + "' RETURNING id::text");
    assertThat(asUser(COMPTABLE, revele(s))).isNull();
  }

  // ─── V617 : délégation ───

  @Test
  @DisplayName("V617 : le remplaçant approuve au nom du délégant, dans la période et sur les pièces choisies ; retirée, elle ne vaut plus rien")
  void remplacantApprouve() throws SQLException {
    String po = commande(SAISIE, SAISIE);
    asUser(SAISIE, "SELECT procurement_submit('PO', '" + po + "')::text");
    assertThatThrownBy(() -> asUser(LECTEUR, decisionAchat("PO", po, true))).hasMessageContaining("Droit insuffisant");
    asUser(TIERS, delegue(LECTEUR, "AP", 0, 5, null));
    assertThatThrownBy(() -> asUser(LECTEUR, decisionAchat("PO", po, true))).as("factures seulement").hasMessageContaining("Droit insuffisant");
    asUser(TIERS, delegue(LECTEUR, "PO", 2, 5, null));
    assertThatThrownBy(() -> asUser(LECTEUR, decisionAchat("PO", po, true))).as("pas encore commencée").hasMessageContaining("Droit insuffisant");
    String d = asUser(TIERS, delegue(LECTEUR, "PO", 0, 5, null));
    assertThat(asUser(LECTEUR, "SELECT string_agg(delegator_id::text, ',') FROM my_delegated_approvals()")).contains(TIERS);
    asUser(LECTEUR, decisionAchat("PO", po, true));
    assertThat(texte("SELECT decided_by || ' ' || on_behalf_of FROM procurement_approvals WHERE doc_id = '" + po + "'")).isEqualTo(LECTEUR + " " + TIERS);
    assertThat(texte("SELECT status FROM purchase_orders WHERE id = '" + po + "'")).isEqualTo("approved");
    assertThatThrownBy(() -> asUser(LECTEUR, "INSERT INTO purchase_orders (tenant_id, supplier_id, status) VALUES ('" + A + "', '" + FOURNISSEUR + "', 'draft') RETURNING id::text"))
        .as("aucun autre droit").hasMessageContaining("row-level security");

    asUser(TIERS, "SELECT revoke_approval_delegation('" + d + "')::text");
    String autre = commande(SAISIE, SAISIE);
    asUser(SAISIE, "SELECT procurement_submit('PO', '" + autre + "')::text");
    assertThatThrownBy(() -> asUser(LECTEUR, decisionAchat("PO", autre, false))).hasMessageContaining("Droit insuffisant");
  }

  @Test
  @DisplayName("V617 : ni l'auteur par son remplaçant, ni deux niveaux par la même autorité ; le droit perdu ne se délègue plus")
  void separationConservee() throws SQLException {
    String po = commande(SAISIE, SAISIE);
    asUser(SAISIE, "SELECT procurement_submit('PO', '" + po + "')::text");
    asUser(SAISIE, delegue(LECTEUR, "PO", 0, 5, null));
    assertThatThrownBy(() -> asUser(LECTEUR, decisionAchat("PO", po, true))).as("le délégant a saisi la pièce").hasMessageContaining("Droit insuffisant");

    owner("INSERT INTO ap_approval_thresholds (tenant_id, level, max_amount, approver, doc_types) VALUES ('" + A + "', 'L1', 10, 'Un', 'Facture'), ('" + A + "', 'L2', NULL, 'Deux', 'Facture')");
    String f = facture(SAISIE, SAISIE, null, "1000");
    assertThat(asUser(SAISIE, "SELECT ap_invoice_submit('" + f + "')::text")).isEqualTo("2");
    asUser(TIERS, delegue(LECTEUR, "AP", 0, 5, null));
    asUser(LECTEUR, decisionFacture(f));
    assertThat(texte("SELECT on_behalf_of::text FROM ap_invoice_approvals WHERE invoice_id = '" + f + "' AND status = 'approved'")).isEqualTo(TIERS);
    assertThatThrownBy(() -> asUser(TIERS, decisionFacture(f))).as("déjà approuvée en son nom").hasMessageContaining("déjà approuvé un niveau");
    asUser(AUTRE, decisionFacture(f));
    assertThat(texte("SELECT approval_status FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("approved");

    String g = facture(SAISIE, SAISIE, null, "5");
    asUser(SAISIE, "SELECT ap_invoice_submit('" + g + "')::text");
    owner("DELETE FROM user_role_assignments WHERE user_id = '" + TIERS + "'");
    assertThatThrownBy(() -> asUser(LECTEUR, decisionFacture(g))).as("le délégant n'est plus approbateur").hasMessageContaining("Droit insuffisant");
  }

  @Test
  @DisplayName("V617 : création refusée hors des règles ; réglages de la société appliqués ; écriture directe impossible")
  void reglesDeCreation() throws SQLException {
    assertThatThrownBy(() -> asUser(COMPTABLE, delegue(LECTEUR, "PO", 0, 5, null))).hasMessageContaining("n'approuve pas les commandes");
    assertThatThrownBy(() -> asUser(TIERS, delegue(TIERS, "PO", 0, 5, null))).hasMessageContaining("remplaçant différent");
    assertThatThrownBy(() -> asUser(TIERS, delegue(PostgresFixture.BETA_USER, "PO", 0, 5, null))).hasMessageContaining("membres de la société");
    assertThatThrownBy(() -> asUser(TIERS, delegue(LECTEUR, "PO", 0, 90, null))).hasMessageContaining("90 jours");
    assertThatThrownBy(() -> asUser(TIERS, delegue(LECTEUR, "PO", -1, 5, null))).hasMessageContaining("Période invalide");
    assertThatThrownBy(() -> asUser(TIERS, delegue(LECTEUR, "XX", 0, 5, null))).hasMessageContaining("type de pièce");
    assertThatThrownBy(() -> asUser(COMPTABLE, delegue(LECTEUR, "AP", 0, 5, TIERS))).hasMessageContaining("Seul un administrateur");
    assertThatThrownBy(() -> asUser(AUTRE, delegue(AUTRE, "AP", 0, 5, COMPTABLE))).hasMessageContaining("vous attribuer");
    String d = asUser(AUTRE, delegue(LECTEUR, "AP", 0, 5, COMPTABLE));
    assertThat(texte("SELECT delegator_id || ' ' || created_by FROM approval_delegations WHERE id = '" + d + "'")).isEqualTo(COMPTABLE + " " + AUTRE);
    assertThat(asUser(SAISIE, "SELECT count(*)::text FROM approval_delegations")).as("administrateur : toutes").isEqualTo("1");
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "admin", PostgresFixture.BETA_TENANT);
    assertThat(asUser(PostgresFixture.BETA_USER, "SELECT count(*)::text FROM approval_delegations")).isEqualTo("0");
    assertThatThrownBy(() -> asUser(COMPTABLE, "UPDATE approval_delegations SET valid_to = valid_to + 300 RETURNING id::text")).hasMessageContaining("permission denied");
    assertThatThrownBy(() -> asUser(COMPTABLE, "INSERT INTO approval_delegation_settings (tenant_id, max_days) VALUES ('" + A + "', 300) RETURNING max_days::text"))
        .hasMessageContaining("row-level security");
    asUser(AUTRE, "INSERT INTO approval_delegation_settings (tenant_id, enabled) VALUES ('" + A + "', false) RETURNING max_days::text");
    assertThatThrownBy(() -> asUser(TIERS, delegue(LECTEUR, "PO", 0, 5, null))).hasMessageContaining("n'autorise pas");
    assertThat(asUser(LECTEUR, "SELECT count(*)::text FROM my_delegated_approvals()")).as("coupées aussitôt").isEqualTo("0");
  }

  // ─── Outils ───

  private static String fournisseur(String compte) throws SQLException {
    return asUser(SAISIE, "INSERT INTO suppliers (tenant_id, name, bank_account) VALUES ('" + A + "', 'Compte masqué', '" + compte + "') RETURNING id::text");
  }

  private static String revele(String fournisseur) {
    return "SELECT reveal_supplier_account('" + fournisseur + "')";
  }

  private static String delegue(String a, String type, int debut, int fin, String de) {
    return "SELECT create_approval_delegation('" + a + "', ARRAY['" + type + "'], CURRENT_DATE + " + debut + ", CURRENT_DATE + " + fin + ", 'Congés', "
        + (de == null ? "NULL" : "'" + de + "'") + ")::text";
  }

  /** Commande en brouillon d'une ligne (10 × 1 000), créée par {@code qui} qui déclare {@code auteur}. */
  private static String commande(String qui, String auteur) throws SQLException {
    String po = asUser(qui, "INSERT INTO purchase_orders (tenant_id, supplier_id, status, created_by) VALUES ('" + A + "', '" + FOURNISSEUR + "', 'draft', '" + auteur + "') RETURNING id::text");
    asUser(qui, "INSERT INTO po_lines (po_id, description, quantity, unit_cost) VALUES ('" + po + "', 'Ciment', 10, 1000) RETURNING id::text");
    return po;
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
