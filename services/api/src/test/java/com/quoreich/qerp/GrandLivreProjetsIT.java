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
 * V472, V473 — projets et grand livre (audit 62) : engagé net des factures approuvées et jusqu'à la réception
 * complète, coûts portés à l'actif, section modifiable par le projet seulement, dates prévues indicatives ou
 * bloquantes, statuts ouverts aux nouvelles pièces, clôture contrôlée, axe figé.
 */
@SpringBootTest
class GrandLivreProjetsIT {

  private static final String DATABASE = "qerp_it_gl_projets";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String COMPTABLE = PostgresFixture.ALPHA_USER;
  private static final String CHEF = "aaaaaaaa-0000-0000-0000-0000000472c1";
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-0000000472e9";
  private static final String AXE = "a4720000-0000-0000-0000-000000000001";
  private static final String AUTRE_AXE = "a4720000-0000-0000-0000-000000000002";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    StringBuilder sql = new StringBuilder();
    for (String u : new String[] {CHEF, LECTEUR}) {
      sql.append("INSERT INTO auth.users (id) VALUES ('").append(u).append("') ON CONFLICT DO NOTHING;")
          .append("INSERT INTO profiles (id, tenant_id, full_name) VALUES ('").append(u).append("', '").append(A).append("', 'U') ON CONFLICT (id) DO NOTHING;");
    }
    sql.append("INSERT INTO analytic_axes (id, tenant_id, code, name) VALUES ('").append(AXE).append("', '").append(A).append("', 'PROJ', 'Projets'), ('")
        .append(AUTRE_AXE).append("', '").append(A).append("', 'AUTRE', 'Autre') ON CONFLICT DO NOTHING;")
        .append("INSERT INTO project_settings (tenant_id, project_axis_id) VALUES ('").append(A).append("', '").append(AXE).append("') ON CONFLICT DO NOTHING;")
        .append("UPDATE project_settings SET enforce_planned_dates = false, open_statuses = ARRAY['active'], close_control = 'warn' WHERE tenant_id = '")
        .append(A).append("';");
    owner(sql.toString());
    PostgresFixture.grantRoles(DATABASE, COMPTABLE, "accountant", A, CHEF, "project_admin", A, LECTEUR, "viewer", A);
  }

  private static String compte(String code) {
    return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
  }

  private static String projet(String code, String statut, String fin) throws SQLException {
    return asUser(CHEF, "INSERT INTO projects (tenant_id, project_code, name, status, start_date, end_date) VALUES (get_user_tenant_id(auth.uid()), '" + code
        + "', 'Projet " + code + "', '" + statut + "', CURRENT_DATE - 60, " + (fin == null ? "NULL" : fin) + ") RETURNING id::text");
  }

  private static String section(String projet) {
    return texte("SELECT analytic_value_id::text FROM projects WHERE id = '" + projet + "'");
  }

  /** Écriture comptabilisée par le propriétaire (code des modules) ; la ligne débitée porte la section. */
  private static void ecriture(String sectionId, String debit, String credit, int montant) {
    String e = UUID.randomUUID().toString(), l1 = UUID.randomUUID().toString(), l2 = UUID.randomUUID().toString();
    owner("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + e + "', '" + A
        + "', 'JE-472-" + e.substring(0, 8) + "', CURRENT_DATE, 'Projet', 'manual', 'draft', '" + COMPTABLE + "');"
        + "INSERT INTO journal_lines (id, entry_id, account_id, debit, credit) VALUES ('" + l1 + "', '" + e + "', '" + compte(debit) + "', " + montant + ", 0), ('"
        + l2 + "', '" + e + "', '" + compte(credit) + "', 0, " + montant + ");"
        + "INSERT INTO journal_line_analytics (line_id, axis_id, value_id) VALUES ('" + l1 + "', '" + AXE + "', '" + sectionId + "');"
        + "UPDATE journal_entries SET status = 'posted' WHERE id = '" + e + "'");
  }

  /** Commande approuvée de 80 000, imputée à la section (en-tête). */
  private static String commande(String sectionId) {
    String fournisseur = UUID.randomUUID().toString(), po = UUID.randomUUID().toString();
    owner("INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + fournisseur + "', '" + A + "', 'Fournisseur " + fournisseur.substring(0, 6) + "');"
        + "INSERT INTO purchase_orders (id, tenant_id, supplier_id, total, status, created_by) VALUES ('" + po + "', '" + A + "', '" + fournisseur
        + "', 80000, 'approved', '" + COMPTABLE + "');"
        + "INSERT INTO purchase_order_analytics (tenant_id, document_id, axis_id, value_id) VALUES ('" + A + "', '" + po + "', '" + AXE + "', '" + sectionId + "')");
    return po;
  }

  private static String chiffres(String projet) throws SQLException {
    return asUser(CHEF, "SELECT actual_costs::numeric(18,0) || ' ' || committed::numeric(18,0) || ' ' || capitalized::numeric(18,0)"
        + " FROM project_financials() WHERE project_id = '" + projet + "'");
  }

  @Test
  @DisplayName("engagé : net des factures approuvées, gardé jusqu'à la facture d'une commande reçue, nul après clôture ; porté à l'actif ; période")
  void engageNetEtPorteALActif() throws SQLException {
    String p = projet("P472A", "active", null);
    String v = section(p);
    String po = commande(v);
    assertThat(chiffres(p)).as("commande approuvée : engagée en entier").isEqualTo("0 80000 0");

    // Facture approuvée de 30 000 sur la commande : elle reprend la section et passe au réalisé.
    owner("INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, po_id, invoice_date, due_date, subtotal, tax_amount, status, approval_status, created_by)"
        + " SELECT '" + A + "', 'F-472-1', supplier_id, id, CURRENT_DATE, CURRENT_DATE + 30, 30000, 0, 'open', 'approved', '" + COMPTABLE
        + "' FROM purchase_orders WHERE id = '" + po + "'");
    assertThat(chiffres(p)).as("la part facturée et approuvée quitte l'engagé").endsWith(" 50000 0");

    owner("UPDATE purchase_orders SET status = 'partially_received' WHERE id = '" + po + "'");
    assertThat(chiffres(p)).as("reçue en partie : la part facturée n'est plus engagée").endsWith(" 50000 0");
    owner("UPDATE purchase_orders SET status = 'received' WHERE id = '" + po + "'");
    assertThat(chiffres(p)).as("reçue, reste non facturé : toujours engagé").endsWith(" 50000 0");

    // Coût porté à l'actif : ni charge ni produit, total distinct.
    ecriture(v, "411", "521", 12000);
    ecriture(v, "601", "521", 30000);
    assertThat(chiffres(p)).as("réalisé, engagé, porté à l'actif").endsWith("30000 50000 12000");
    assertThat(asUser(CHEF, "SELECT count(*)::text FROM project_ledger('" + p + "', CURRENT_DATE + 1, NULL)")).as("période").isEqualTo("0");
    assertThat(asUser(CHEF, "SELECT count(*)::text FROM project_ledger('" + p + "', CURRENT_DATE, CURRENT_DATE)")).isNotEqualTo("0");

    asUser(CHEF, "SELECT project_set_status('" + p + "', 'closed', 'Livré')::text");
    assertThat(chiffres(p)).as("projet clôturé : plus d'engagé").endsWith(" 0 12000");
  }

  @Test
  @DisplayName("V633 : le réalisé compte les écritures en attente ; un projet dont une sous-section est imputée ne s'annule pas")
  void attenteEtSousSection() throws SQLException {
    String p = projet("P633A", "active", null);
    ecriture(section(p), "601", "521", 7000);
    owner("ALTER TABLE journal_entries DISABLE TRIGGER USER; UPDATE journal_entries SET status = 'pending' WHERE id IN (SELECT l.entry_id FROM journal_lines l"
        + " JOIN journal_line_analytics a ON a.line_id = l.id WHERE a.value_id = '" + section(p) + "'); ALTER TABLE journal_entries ENABLE TRIGGER USER");
    assertThat(chiffres(p)).as("en attente de transfert : déjà une dépense").isEqualTo("7000 0 0");
    assertThat(asUser(CHEF, "SELECT entry_status || ' ' || debit::int FROM project_ledger('" + p + "')")).isEqualTo("pending 7000");

    String q = projet("P633B", "active", null), sous = UUID.randomUUID().toString();
    owner("INSERT INTO analytic_values (id, tenant_id, axis_id, code, name, parent_id) VALUES ('" + sous + "', '" + A + "', '" + AXE + "', 'P633B-LOT1', 'Terrassement', '" + section(q) + "')");
    ecriture(sous, "601", "521", 900);
    assertThatThrownBy(() -> asUser(CHEF, "SELECT project_set_status('" + q + "', 'cancelled', 'Abandon')::text")).hasMessageContaining("déjà imputé");
  }

  @Test
  @DisplayName("la section d'un projet ne se modifie que par le projet ; un projet supprimé emporte sa section ; axe figé")
  void sectionProtegee() throws SQLException {
    String p = projet("P472B", "planned", null);
    String v = section(p);
    for (String modif : new String[] {"is_active = false", "code = 'AUTRE'", "name = 'Renommée'", "valid_to = CURRENT_DATE"}) {
      assertThatThrownBy(() -> asUser(COMPTABLE, "UPDATE analytic_values SET " + modif + " WHERE id = '" + v + "' RETURNING id::text"))
          .as(modif).hasMessageContaining("appartient au projet P472B");
    }
    assertThatThrownBy(() -> asUser(COMPTABLE, "DELETE FROM analytic_values WHERE id = '" + v + "' RETURNING id::text"))
        .hasMessageContaining("appartient au projet");
    asUser(CHEF, "UPDATE projects SET name = 'Renommé par le projet' WHERE id = '" + p + "' RETURNING id::text");
    assertThat(texte("SELECT name FROM analytic_values WHERE id = '" + v + "'")).isEqualTo("Renommé par le projet");

    assertThatThrownBy(() -> asUser(CHEF, "UPDATE project_settings SET project_axis_id = '" + AUTRE_AXE + "' RETURNING tenant_id::text"))
        .hasMessageContaining("ne change plus");

    asUser(CHEF, "DELETE FROM projects WHERE id = '" + p + "' RETURNING id::text");
    assertThat(texte("SELECT count(*)::text FROM analytic_values WHERE id = '" + v + "'")).as("section emportée").isEqualTo("0");
    String p2 = projet("P472B", "planned", null);
    assertThat(section(p2)).as("le même code se recrée").isNotNull();

    commande(section(p2));
    assertThatThrownBy(() -> asUser(CHEF, "DELETE FROM projects WHERE id = '" + p2 + "' RETURNING id::text"))
        .hasMessageContaining("déjà cité par des pièces");
  }

  @Test
  @DisplayName("réception comptabilisée : la valeur reçue quitte l'engagé ; réglages ni supprimés ni recréés sur un autre axe ; projet clôturé : section fermée")
  void casLimites() throws SQLException {
    String p = projet("P472Z", "active", null);
    String v = section(p);
    String po = commande(v);
    String ligne = UUID.randomUUID().toString();
    owner("INSERT INTO po_lines (id, po_id, description, quantity, unit_cost) VALUES ('" + ligne + "', '" + po + "', 'Travaux', 1, 80000)");
    assertThat(chiffres(p)).isEqualTo("0 80000 0");
    // Réception de 20 000 comptabilisée (grni_on_receipt) : son écriture porte déjà la section au réalisé.
    owner("INSERT INTO grni_ledger (tenant_id, po_line_id, source, source_id, amount) VALUES ('" + A + "', '" + ligne + "', 'receipt', gen_random_uuid(), 20000)");
    assertThat(chiffres(p)).as("la valeur reçue non facturée ne compte pas deux fois").isEqualTo("0 60000 0");

    try { asUser(CHEF, "DELETE FROM project_settings RETURNING tenant_id::text"); } catch (Exception attendu) { /* refus QG028 */ }
    assertThat(texte("SELECT count(*)::text FROM project_settings WHERE tenant_id = '" + A + "'")).as("un utilisateur ne supprime pas les réglages").isEqualTo("1");
    assertThatThrownBy(() -> owner("DELETE FROM project_settings WHERE tenant_id = '" + A + "';"
        + "INSERT INTO project_settings (tenant_id, project_axis_id) VALUES ('" + A + "', '" + AUTRE_AXE + "')"))
        .hasStackTraceContaining("ne change plus");
    owner("INSERT INTO project_settings (tenant_id, project_axis_id) VALUES ('" + A + "', '" + AXE + "') ON CONFLICT DO NOTHING");

    asUser(CHEF, "SELECT project_set_status('" + p + "', 'closed', 'Fin')::text");
    assertThatThrownBy(() -> ecriture(v, "601", "521", 1000)).as("après clôture, plus aucune écriture sur la section").hasStackTraceContaining("n'est pas utilisable");
  }

  @Test
  @DisplayName("dates prévues indicatives par défaut, bloquantes sur réglage")
  void datesPrevues() throws SQLException {
    String p = projet("P472C", "active", "CURRENT_DATE - 10");
    String v = section(p);
    assertThat(texte("SELECT (valid_from IS NULL AND valid_to IS NULL)::text FROM analytic_values WHERE id = '" + v + "'")).isEqualTo("true");
    ecriture(v, "601", "521", 1000);

    asUser(CHEF, "UPDATE project_settings SET enforce_planned_dates = true RETURNING tenant_id::text");
    assertThat(texte("SELECT (valid_to = CURRENT_DATE - 10)::text FROM analytic_values WHERE id = '" + v + "'")).as("les sections suivent le réglage").isEqualTo("true");
    assertThatThrownBy(() -> ecriture(v, "601", "521", 1000)).hasStackTraceContaining("n'est pas utilisable");

    asUser(CHEF, "UPDATE project_settings SET enforce_planned_dates = false RETURNING tenant_id::text");
    ecriture(v, "601", "521", 1000);
    assertThat(chiffres(p)).isEqualTo("2000 0 0");
  }

  @Test
  @DisplayName("statuts : un projet suspendu ou prévu refuse une nouvelle section saisie, sauf réglage ; le code des modules passe")
  void statutsOuverts() throws SQLException {
    String p = projet("P472D", "active", null);
    String v = section(p);
    asUser(CHEF, "SELECT project_set_status('" + p + "', 'on_hold', 'Attente client')::text");

    String e = asUser(COMPTABLE, "INSERT INTO journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)"
        + " VALUES (get_user_tenant_id(auth.uid()), 'JE-472-D', CURRENT_DATE, 'Saisie', 'manual', 'draft', auth.uid()) RETURNING id::text");
    String l = asUser(COMPTABLE, "INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ('" + e + "', '" + compte("601") + "', 500, 0) RETURNING id::text");
    String imputer = "INSERT INTO journal_line_analytics (line_id, axis_id, value_id) VALUES ('" + l + "', '" + AXE + "', '" + v + "') RETURNING line_id::text";
    assertThatThrownBy(() -> asUser(COMPTABLE, imputer)).hasMessageContaining("Le projet P472D (suspendu) n'accepte pas de nouvelle pièce");

    ecriture(v, "601", "521", 700);
    assertThat(chiffres(p)).as("une pièce déjà engagée se comptabilise toujours").isEqualTo("700 0 0");

    asUser(CHEF, "UPDATE project_settings SET open_statuses = ARRAY['active', 'on_hold'] RETURNING tenant_id::text");
    assertThat(asUser(COMPTABLE, imputer)).isEqualTo(l);
    assertThatThrownBy(() -> asUser(CHEF, "UPDATE project_settings SET open_statuses = ARRAY['on_hold'] RETURNING tenant_id::text"))
        .as("« actif » reste toujours ouvert").hasMessageContaining("project_settings_open_statuses_check");

    String prevu = projet("P472E", "planned", null);
    String l2 = asUser(COMPTABLE, "INSERT INTO journal_lines (entry_id, account_id, debit, credit) VALUES ('" + e + "', '" + compte("601") + "', 100, 0) RETURNING id::text");
    assertThatThrownBy(() -> asUser(COMPTABLE, "INSERT INTO journal_line_analytics (line_id, axis_id, value_id) VALUES ('" + l2 + "', '" + AXE + "', '" + section(prevu)
        + "') RETURNING line_id::text")).hasMessageContaining("(prévu)");
  }

  @Test
  @DisplayName("clôture : pièces en cours listées ; refusée au niveau « bloquer », acceptée au niveau « avertir »")
  void clotureControlee() throws SQLException {
    String p = projet("P472F", "active", null);
    commande(section(p));
    assertThat(asUser(CHEF, "SELECT string_agg(kind || ' ' || doc_status || ' ' || amount::numeric(18,0), ', ') FROM project_open_documents('" + p + "')"))
        .isEqualTo("PO approved 80000");
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT count(*)::text FROM project_open_documents('" + p + "')")).hasMessageContaining("Droit insuffisant");

    asUser(CHEF, "UPDATE project_settings SET close_control = 'block' RETURNING tenant_id::text");
    assertThatThrownBy(() -> asUser(CHEF, "SELECT project_set_status('" + p + "', 'closed', 'Fin')::text"))
        .hasMessageContaining("1 pièce(s) en cours (commandes)");
    asUser(CHEF, "SELECT project_set_status('" + p + "', 'on_hold', 'Pause')::text");

    asUser(CHEF, "UPDATE project_settings SET close_control = 'warn' RETURNING tenant_id::text");
    asUser(CHEF, "SELECT project_set_status('" + p + "', 'closed', 'Fin')::text");
    assertThat(texte("SELECT status FROM projects WHERE id = '" + p + "'")).isEqualTo("closed");
    assertThat(asUser(CHEF, "SELECT count(*)::text FROM project_section_budgets('" + p + "')")).isEqualTo("0");
  }

  /** Écriture d'une facture fournisseur, telle que le code des modules la comptabilise ; section facultative. */
  private static String ecritureFacture(String numero, String sectionId) {
    String e = UUID.randomUUID().toString(), l = UUID.randomUUID().toString();
    owner("INSERT INTO journal_entries (id, tenant_id, entry_number, entry_date, description, source, status, created_by) VALUES ('" + e + "', '" + A
        + "', '" + numero + "', CURRENT_DATE, 'Facture', 'ap_invoice', 'draft', '" + COMPTABLE + "');"
        + "INSERT INTO journal_lines (id, entry_id, account_id, debit, credit) VALUES ('" + l + "', '" + e + "', '" + compte("601") + "', 700, 0), (gen_random_uuid(), '"
        + e + "', '" + compte("401") + "', 0, 700);"
        + (sectionId == null ? "" : "INSERT INTO journal_line_analytics (line_id, axis_id, value_id) VALUES ('" + l + "', '" + AXE + "', '" + sectionId + "');")
        + "UPDATE journal_entries SET status = 'posted' WHERE id = '" + e + "'");
    return texte("SELECT status FROM journal_entries WHERE id = '" + e + "'");
  }

  @Test
  @DisplayName("V630 : un projet clôturé ne bloque pas le transfert des pièces déjà validées ; une pièce nouvelle sur sa section reste refusée")
  void transfertApresCloture() throws SQLException {
    String p = projet("P630A", "active", null);
    String v = section(p);
    owner("INSERT INTO gl_transfer_settings (tenant_id, module_code, timing) VALUES ('" + A + "', 'AP', 'on_request')"
        + " ON CONFLICT (tenant_id, module_code) DO UPDATE SET timing = 'on_request'");
    assertThat(ecritureFacture("JE-630-PROJET", v)).isEqualTo("pending");
    assertThat(ecritureFacture("JE-630-SANS", null)).isEqualTo("pending");
    asUser(CHEF, "SELECT project_set_status('" + p + "', 'closed', 'Livré')::text");

    assertThatThrownBy(() -> ecritureFacture("JE-630-TARD", v)).as("pièce nouvelle après clôture").hasStackTraceContaining("n'est pas utilisable");
    asUser(COMPTABLE, "SELECT transfer_gl_snapshot('AP', CURRENT_DATE, gl_transfer_snapshot('AP', CURRENT_DATE) ->> 'token')::text");
    assertThat(texte("SELECT string_agg(status, ',') FROM journal_entries WHERE entry_number IN ('JE-630-PROJET', 'JE-630-SANS')")).isEqualTo("posted,posted");
    owner("UPDATE gl_transfer_settings SET timing = 'on_post' WHERE tenant_id = '" + A + "' AND module_code = 'AP'");
  }

  @Test
  @DisplayName("V630 : l'avoir d'une facture imputée au projet passe après sa clôture et garde la section")
  void avoirApresCloture() throws SQLException {
    String p = projet("P630B", "active", null);
    String po = commande(section(p));
    owner("INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, po_id, invoice_date, due_date, subtotal, tax_amount, status, approval_status, created_by)"
        + " SELECT '" + A + "', 'F-630-B', supplier_id, id, CURRENT_DATE, CURRENT_DATE + 30, 30000, 0, 'draft', 'draft', '" + COMPTABLE
        + "' FROM purchase_orders WHERE id = '" + po + "';"
        + "UPDATE ap_invoices SET status = 'open', approval_status = 'approved' WHERE invoice_number = 'F-630-B' AND tenant_id = '" + A + "'");
    assertThat(chiffres(p)).startsWith("30000 ");
    asUser(CHEF, "SELECT project_set_status('" + p + "', 'closed', 'Livré')::text");

    asUser(COMPTABLE, "SELECT create_ap_credit_note((SELECT id FROM ap_invoices WHERE invoice_number = 'F-630-B' AND tenant_id = '" + A
        + "'), 'Remise tardive', CURRENT_DATE, 10000, 0, 'AV-630')::text");
    assertThat(chiffres(p)).as("le coût du projet clôturé baisse de l'avoir").startsWith("20000 ");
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
}
