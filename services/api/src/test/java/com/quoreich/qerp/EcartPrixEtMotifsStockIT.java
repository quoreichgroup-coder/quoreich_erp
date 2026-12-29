package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Random;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** V574 (audit 74, lot E) : écart de prix d'une facture sur le stock présent, motifs d'ajustement avec compte et section. */
@SpringBootTest
class EcartPrixEtMotifsStockIT {

  private static final String DATABASE = "qerp_it_ecart_prix";
  private static final int AN = java.time.LocalDate.now().getYear() - 1;
  private String societe;
  private String utilisateur;
  private String comptable;
  private String fournisseur;
  private String depot;
  private String transit;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void societe() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    societe = UUID.randomUUID().toString();
    utilisateur = UUID.randomUUID().toString();
    comptable = UUID.randomUUID().toString();
    fournisseur = UUID.randomUUID().toString();
    depot = UUID.randomUUID().toString();
    transit = UUID.randomUUID().toString();
    owner("INSERT INTO tenants (id, name) VALUES ('" + societe + "', 'Matériaux " + societe.substring(0, 6) + "');"
        + "INSERT INTO auth.users (id) VALUES ('" + utilisateur + "'), ('" + comptable + "');"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + utilisateur + "', '" + societe + "', 'Responsable'), ('" + comptable + "', '" + societe + "', 'Comptable')"
        + " ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id;"
        + "INSERT INTO warehouses (id, tenant_id, code, name) VALUES ('" + depot + "', '" + societe + "', 'DEP', 'Dépôt principal');"
        + "INSERT INTO warehouses (id, tenant_id, code, name, kind) VALUES ('" + transit + "', '" + societe + "', 'CONSO', 'Consolidation', 'consolidation');"
        + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + fournisseur + "', '" + societe + "', 'Cimenterie du Faso')");
    PostgresFixture.completeCompanyFixture(DATABASE, societe);
    PostgresFixture.applySyscohada(DATABASE, societe);
    PostgresFixture.grantRoles(DATABASE, utilisateur, "admin", societe, comptable, "admin", societe);
    owner("DELETE FROM ap_approval_thresholds WHERE tenant_id = '" + societe + "';"
        + "INSERT INTO ap_general_settings (tenant_id, po_required, three_way_match) VALUES ('" + societe + "', 'optional', false)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET po_required = 'optional', three_way_match = false;"
        + "INSERT INTO procurement_settings (tenant_id, require_gr_before_ap, grni_on_receipt) VALUES ('" + societe + "', false, true)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET require_gr_before_ap = false, grni_on_receipt = true;"
        + "INSERT INTO inventory_settings (tenant_id) VALUES ('" + societe + "') ON CONFLICT (tenant_id) DO NOTHING;"
        + "UPDATE inventory_settings SET auto_je_on_movement = true, price_variance = 'stock' WHERE tenant_id = '" + societe + "'");
  }

  @Test
  @DisplayName("réglage de départ : l'écart de prix reste en charge, rien n'est ajouté")
  void parDefaut() throws Exception {
    owner("UPDATE inventory_settings SET price_variance = DEFAULT WHERE tenant_id = '" + societe + "'");
    String ciment = article("CIMENT", "CMP"), ligne = commande(ciment, 10, 1000);
    recevoir(ligne, depot, 10, "03-05");
    facturer(ligne, 10, 1100, "03-10");
    assertThat(grandLivre("311") + " " + grandLivre("6031") + " " + grandLivre("601")).isEqualTo("10000.00 -10000.00 11000.00");
    assertThat(texte("SELECT count(*)::text FROM ap_price_variances WHERE tenant_id = '" + societe + "'")).isEqualTo("0");
  }

  @Test
  @DisplayName("la part encore en stock monte le coût, la part sortie reste en charge, en coût moyen et en FIFO")
  void partPresente() throws Exception {
    for (String methode : new String[] {"CMP", "FIFO"}) {
      String avant = grandLivre("311");
      String ciment = article("CIMENT-" + methode, methode), ligne = commande(ciment, 10, 1000);
      recevoir(ligne, depot, 10, "03-05");
      sortir(ciment, depot, 4, "03-07");
      String facture = facturer(ligne, 10, 1100, "03-10");
      assertThat(new BigDecimal(grandLivre("311")).subtract(new BigDecimal(avant))).as("6 restants à 1 100").isEqualByComparingTo("6600");
      assertThat(texte("SELECT average_cost::numeric(18,2) || ' ' || stock_value FROM items WHERE id = '" + ciment + "'")).isEqualTo("1100.00 6600.00");
      assertThat(texte("SELECT variance || ' ' || to_stock || ' ' || effective_date FROM ap_price_variances WHERE invoice_id = '" + facture + "'")).isEqualTo("1000.00 600.00 " + AN + "-03-10");
      assertThat(texte("SELECT string_agg(g.code || ':' || l.debit || '/' || l.credit, ' ' ORDER BY g.code) FROM journal_lines l JOIN gl_accounts g ON g.id = l.account_id"
          + " WHERE l.entry_id = (SELECT journal_entry_id FROM ap_price_variances WHERE invoice_id = '" + facture + "')")).isEqualTo("311:600.00/0.00 6031:0.00/600.00");
      concordant();
      assertThat(cloture(ciment)).as("la clôture rejoue la même valeur").isEqualTo("6600.00");
      sortir(ciment, depot, 6, "03-20");
      concordant();
    }
    assertThat(grandLivre("311")).isEqualTo("0.00");
  }

  @Test
  @DisplayName("rien en stock : tout reste en charge ; prix en baisse : le stock baisse ; facture partielle en deux fois")
  void casSimples() throws Exception {
    String fer = article("FER", "CMP"), a = commande(fer, 5, 1000);
    recevoir(a, depot, 5, "03-05");
    sortir(fer, depot, 5, "03-06");
    String f = facturer(a, 5, 1200, "03-10");
    assertThat(texte("SELECT to_stock || ' ' || (journal_entry_id IS NULL) FROM ap_price_variances WHERE invoice_id = '" + f + "'")).isEqualTo("0.00 true");
    String b = commande(fer, 10, 1000);
    recevoir(b, depot, 10, "03-11");
    facturer(b, 4, 900, "03-12");
    assertThat(grandLivre("311")).isEqualTo("9600.00");
    facturer(b, 6, 1100, "03-13");
    assertThat(grandLivre("311")).isEqualTo("10200.00");
    concordant();
    assertThat(cloture(fer)).isEqualTo("10200.00");
  }

  @Test
  @DisplayName("facturé avant d'être reçu en entier : seule la part reçue passe au stock")
  void receptionPartielle() throws Exception {
    String fer = article("FER", "FIFO"), a = commande(fer, 10, 1000);
    recevoir(a, depot, 4, "03-05");
    facturer(a, 10, 1100, "03-10");
    assertThat(grandLivre("311")).as("4 reçus à 1 100").isEqualTo("4400.00");
    concordant();
  }

  @Test
  @DisplayName("stock en route : le 381 et le 311 prennent chacun leur part")
  void partEnRoute() throws Exception {
    String pompe = article("POMPE", "CMP"), a = commande(pompe, 10, 1000);
    recevoir(a, transit, 10, "03-05");
    transferer(pompe, transit, depot, 4, "03-06");
    facturer(a, 10, 1100, "03-10");
    assertThat(grandLivre("381") + " " + grandLivre("311")).isEqualTo("6600.00 4400.00");
    concordant();
    assertThat(asUser("SELECT string_agg(code || ' ' || round(difference, 2), ' | ' ORDER BY code) FROM stock_account_reconciliation('" + AN + "-03-08')"))
        .as("avant la facture, chaque compte garde son ancienne valeur").isEqualTo("311 0.00 | 381 0.00");
    transferer(pompe, transit, depot, 6, "03-11");
    assertThat(grandLivre("381") + " " + grandLivre("311")).isEqualTo("0.00 11000.00");
  }

  @Test
  @DisplayName("mois de stock clôturé : la facture passe, l'écart reste en charge et la raison est gardée")
  void moisClos() throws Exception {
    String fer = article("FER", "CMP"), a = commande(fer, 10, 1000);
    recevoir(a, depot, 10, "03-05");
    owner("INSERT INTO period_locks (tenant_id, period, module, status) VALUES ('" + societe + "', '" + AN + "-03', 'INVENTORY', 'closed')");
    String f = facturer(a, 10, 1100, "03-10");
    assertThat(texte("SELECT to_stock || ' ' || note FROM ap_price_variances WHERE invoice_id = '" + f + "'")).isEqualTo("0.00 period");
    assertThat(texte("SELECT (journal_entry_id IS NOT NULL)::text FROM ap_invoices WHERE id = '" + f + "'")).isEqualTo("true");
    assertThat(grandLivre("311")).isEqualTo("10000.00");
    concordant();
  }

  @Test
  @DisplayName("inventaire intermittent : le coût de l'article suit, sans écriture")
  void intermittent() throws Exception {
    owner("UPDATE inventory_settings SET auto_je_on_movement = false WHERE tenant_id = '" + societe + "'");
    String fer = article("FER", "CMP"), a = commande(fer, 10, 1000);
    recevoir(a, depot, 10, "03-05");
    String f = facturer(a, 10, 1100, "03-10");
    assertThat(texte("SELECT to_stock || ' ' || (journal_entry_id IS NULL) FROM ap_price_variances WHERE invoice_id = '" + f + "'")).isEqualTo("1000.00 true");
    assertThat(texte("SELECT stock_value::text FROM items WHERE id = '" + fer + "'")).isEqualTo("11000.00");
    assertThat(grandLivre("311")).isEqualTo("0");
  }

  @Test
  @DisplayName("avoir de prix : reprend l'écart au plus ; avoir d'un retour : ne le reprend pas")
  void avoirs() throws Exception {
    String fer = article("FER", "CMP"), a = commande(fer, 10, 1000);
    String gr = recevoir(a, depot, 10, "03-05");
    String f = facturer(a, 10, 1100, "03-10");
    asUser("SELECT create_ap_credit_note('" + f + "', 'Prix corrigé', '" + AN + "-03-15', 400, 0, NULL)::text");
    assertThat(grandLivre("311")).isEqualTo("10600.00");
    asUser("SELECT create_ap_credit_note('" + f + "', 'Prix corrigé et geste', '" + AN + "-03-16', 1500, 0, NULL)::text");
    assertThat(grandLivre("311")).as("jamais sous le prix de la commande").isEqualTo("10000.00");
    asUser("SELECT create_ap_credit_note('" + f + "', 'Geste', '" + AN + "-03-17', 100, 0, NULL)::text");
    assertThat(grandLivre("311")).isEqualTo("10000.00");
    concordant();

    String b = commande(fer, 10, 1000);
    gr = recevoir(b, depot, 10, "03-20");
    f = facturer(b, 10, 1100, "03-21");
    String avant = grandLivre("311");
    asUser("SELECT create_supplier_return('" + gr + "', 'Rouille', '" + AN + "-03-22', '[{\"gr_line_id\":\""
        + texte("SELECT id::text FROM gr_lines WHERE gr_id = '" + gr + "'") + "\",\"quantity\":2}]'::jsonb, false, '" + f + "', NULL)::text");
    assertThat(texte("SELECT count(*)::text FROM ap_price_variances WHERE invoice_id = '" + f + "' AND credit_note_id IS NOT NULL")).isEqualTo("0");
    assertThat(new BigDecimal(grandLivre("311"))).isLessThan(new BigDecimal(avant));
    concordant();
  }

  @Test
  @DisplayName("60 opérations au hasard : le stock égale le grand livre après chacune")
  void hasard() throws Exception {
    Random h = new Random(574);
    String[] articles = {article("A-CMP", "CMP"), article("B-FIFO", "FIFO")};
    java.util.List<String[]> recus = new java.util.ArrayList<>();
    for (int n = 0; n < 60; n++) {
      int k = h.nextInt(2);
      String lieu = h.nextBoolean() ? depot : transit, autre = lieu.equals(depot) ? transit : depot;
      String jour = String.format("%02d-%02d", 1 + n / 10, 1 + n % 10 * 2);
      try {
        switch (h.nextInt(4)) {
          case 0 -> {
            int q = 1 + h.nextInt(30);
            String l = commande(articles[k], q, 100 + h.nextInt(900));
            recevoir(l, lieu, q, jour);
            recus.add(new String[] {l, "" + q});
          }
          case 1 -> sortir(articles[k], lieu, 1 + h.nextInt(12), jour);
          case 2 -> transferer(articles[k], lieu, autre, (1 + h.nextInt(8)), jour);
          default -> {
            if (!recus.isEmpty()) {
              String[] r = recus.remove(0);
              String f = facturer(r[0], Integer.parseInt(r[1]), 100 + h.nextInt(900), jour);
              if (h.nextBoolean()) asUser("SELECT create_ap_credit_note('" + f + "', 'Remise', '" + AN + "-" + jour + "', " + (1 + h.nextInt(90)) + ", 0, NULL)::text");
            }
          }
        }
      } catch (SQLException e) {
        assertThat(e.getMessage()).contains("Stock insuffisant");
      }
      concordant();
    }
    assertThat(texte("SELECT (count(*) FILTER (WHERE to_stock <> 0) > 3)::text FROM ap_price_variances WHERE tenant_id = '" + societe + "'")).isEqualTo("true");
    cloture(articles[0]);
    cloture(articles[1]);
  }

  @Test
  @DisplayName("motif : son compte, sa section, son sens ; la section choisie l'emporte")
  void motifs() throws Exception {
    String fer = article("FER", "CMP"), casse = compte("6588", "Casse et pertes"), axe = UUID.randomUUID().toString(), s1 = UUID.randomUUID().toString(), s2 = UUID.randomUUID().toString();
    owner("INSERT INTO analytic_axes (id, tenant_id, code, name) VALUES ('" + axe + "', '" + societe + "', 'SITE', 'Site');"
        + "INSERT INTO analytic_values (id, tenant_id, axis_id, code, name) VALUES ('" + s1 + "', '" + societe + "', '" + axe + "', 'OUA', 'Ouagadougou'), ('" + s2 + "', '" + societe + "', '" + axe + "', 'BOB', 'Bobo')");
    ajuster(fer, "10", "1000", null, null);
    assertThat(grandLivre("6031")).as("sans motif : comme avant").isEqualTo("-10000.00");
    String motif = motif("CASSE", "Casse", "out", casse, s1);
    ajuster(fer, "-1", null, motif, null);
    assertThat(grandLivre("6588") + " " + section("OUA")).isEqualTo("1000.00 1000.00");
    ajuster(fer, "-2", null, motif, s2);
    assertThat(section("OUA") + " " + section("BOB")).isEqualTo("1000.00 2000.00");
    String activite = UUID.randomUUID().toString(), s3 = UUID.randomUUID().toString();
    owner("INSERT INTO analytic_axes (id, tenant_id, code, name) VALUES ('" + activite + "', '" + societe + "', 'ACT', 'Activité');"
        + "INSERT INTO analytic_values (id, tenant_id, axis_id, code, name) VALUES ('" + s3 + "', '" + societe + "', '" + activite + "', 'NEG', 'Négoce')");
    ajuster(fer, "-1", null, motif, s3);
    assertThat(section("OUA") + " " + section("NEG")).as("l'axe non rempli garde la section du motif").isEqualTo("2000.00 1000.00");
    assertThat(texte("SELECT reason FROM stock_movements WHERE reason_id = '" + motif + "' LIMIT 1")).isEqualTo("Casse : Essai");
    assertThatThrownBy(() -> ajuster(fer, "1", null, motif, null)).hasMessageContaining("ne vaut que pour un manquant");
    concordant();
    assertThatThrownBy(() -> asUser("DELETE FROM stock_adjustment_reasons WHERE id = '" + motif + "' RETURNING 1")).hasMessageContaining("permission denied");
    asUser("UPDATE stock_adjustment_reasons SET is_active = false WHERE id = '" + motif + "' RETURNING 1::text");
    assertThatThrownBy(() -> ajuster(fer, "-1", null, motif, null)).hasMessageContaining("inactif");
    asUser("UPDATE inventory_settings SET adjustment_reason_from_list = true WHERE tenant_id = '" + societe + "' RETURNING 1::text");
    assertThatThrownBy(() -> ajuster(fer, "-1", null, null, null)).hasMessageContaining("dans la liste");
    assertThatThrownBy(() -> motif("STOCK", "Stock", "both", texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + societe + "' AND code = '311'"), null)).hasMessageContaining("charge ou de produit");
  }

  @Test
  @DisplayName("inventaire et rebut : motif par défaut de la société ; motif par défaut protégé")
  void motifsParDefaut() throws Exception {
    String fer = article("FER", "CMP"), ecart = compte("6589", "Écarts d'inventaire"), rebut = compte("6587", "Rebuts");
    ajuster(fer, "10", "1000", null, null);
    String inventaire = motif("INV", "Écart d'inventaire", "both", ecart, null), mr = motif("REB", "Rebut", "out", rebut, null);
    asUser("UPDATE inventory_settings SET count_reason_id = '" + inventaire + "', scrap_reason_id = '" + mr + "', adjustment_reason_from_list = true WHERE tenant_id = '" + societe + "' RETURNING 1::text");
    for (String type : new String[] {"inventory_count", "inventory_count_campaign"}) {
      owner("INSERT INTO stock_movements (tenant_id, item_id, warehouse_id, movement_type, quantity, unit_cost, status, created_by, reference_type, reference_id) VALUES ('" + societe + "', '" + fer
          + "', '" + depot + "', 'adjustment', -1, 1000, 'posted', '" + utilisateur + "', '" + type + "', gen_random_uuid())");
    }
    assertThat(grandLivre("6589")).isEqualTo("2000.00");
    asUser("SELECT change_stock_type('" + fer + "', '" + depot + "', 3, 'unrestricted', 'blocked', 'Humide')::text");
    asUser("SELECT scrap_restricted_stock('" + fer + "', '" + depot + "', 3, 'blocked', 'Humide')::text");
    assertThat(grandLivre("6587")).isEqualTo("3000.00");
    concordant();
    assertThatThrownBy(() -> asUser("UPDATE stock_adjustment_reasons SET is_active = false WHERE id = '" + inventaire + "' RETURNING 1::text")).hasMessageContaining("choisissez-en d'abord un autre");
    assertThatThrownBy(() -> asUser("UPDATE inventory_settings SET count_reason_id = '" + mr + "' WHERE tenant_id = '" + societe + "' RETURNING 1::text")).hasMessageContaining("en plus et en moins");
  }

  @Test
  @DisplayName("droits et isolation : un lecteur ne crée rien ; une autre société ne voit ni n'utilise rien")
  void droits() throws Exception {
    String fer = article("FER", "CMP"), motif = motif("CASSE", "Casse", "both", null, null);
    String lecteur = comptable;
    owner("DELETE FROM user_role_assignments WHERE user_id = '" + lecteur + "'");
    PostgresFixture.grantRoles(DATABASE, lecteur, "viewer", societe);
    assertThatThrownBy(() -> en(lecteur, "INSERT INTO stock_adjustment_reasons (tenant_id, code, label) VALUES ('" + societe + "', 'X', 'X') RETURNING 1::text")).hasMessageContaining("row-level security");
    assertThatThrownBy(() -> asUser("INSERT INTO ap_price_variances (tenant_id) VALUES ('" + societe + "') RETURNING 1::text")).hasMessageContaining("permission denied");
    assertThat(en(PostgresFixture.ALPHA_USER, "SELECT count(*)::text FROM stock_adjustment_reasons WHERE id = '" + motif + "'")).isEqualTo("0");
    PostgresFixture.applySyscohada(DATABASE, PostgresFixture.ALPHA_TENANT);
    String autre = texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + PostgresFixture.ALPHA_TENANT + "' AND code = '601'");
    assertThat(autre).isNotNull();
    assertThatThrownBy(() -> motif("Z", "Z", "both", autre, null)).isInstanceOf(SQLException.class);
    owner("INSERT INTO stock_adjustment_reasons (id, tenant_id, code, label) VALUES (gen_random_uuid(), '" + PostgresFixture.ALPHA_TENANT + "', 'E" + societe.substring(0, 6) + "', 'Étranger')");
    assertThatThrownBy(() -> ajuster(fer, "1", "10", texte("SELECT id::text FROM stock_adjustment_reasons WHERE code = 'E" + societe.substring(0, 6) + "'"), null)).hasMessageContaining("inconnu");
  }

  private String commande(String article, int quantite, int prix) {
    String po = UUID.randomUUID().toString(), l = UUID.randomUUID().toString();
    owner("INSERT INTO purchase_orders (id, tenant_id, supplier_id, status, created_by) VALUES ('" + po + "', '" + societe + "', '" + fournisseur + "', 'approved', '" + utilisateur + "');"
        + "INSERT INTO po_lines (id, po_id, item_id, description, quantity, unit_cost) VALUES ('" + l + "', '" + po + "', '" + article + "', 'Marchandise', " + quantite + ", " + prix + ")");
    return l;
  }

  private String recevoir(String ligne, String lieu, int quantite, String jour) {
    String gr = UUID.randomUUID().toString();
    owner("INSERT INTO goods_receipts (id, tenant_id, gr_number, po_id, receipt_date, received_by, warehouse_id) SELECT '" + gr + "', '" + societe + "', 'REC-" + gr.substring(0, 8)
        + "', po_id, '" + AN + "-" + jour + "', '" + utilisateur + "', '" + lieu + "' FROM po_lines WHERE id = '" + ligne + "';"
        + "INSERT INTO gr_lines (gr_id, po_line_id, quantity_received) VALUES ('" + gr + "', '" + ligne + "', " + quantite + ");"
        + "UPDATE goods_receipts SET status = 'completed' WHERE id = '" + gr + "'");
    return gr;
  }

  private String facturer(String ligne, int quantite, int prix, String jour) throws SQLException {
    String f = asUser("INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, po_id, invoice_date, due_date, subtotal, tax_amount, total, status, approval_status, created_by)"
        + " SELECT '" + societe + "', 'FF-" + UUID.randomUUID().toString().substring(0, 8) + "', '" + fournisseur + "', po_id, '" + AN + "-" + jour + "', '" + AN + "-12-31', 0, 0, 0, 'draft', 'draft', auth.uid()"
        + " FROM po_lines WHERE id = '" + ligne + "' RETURNING id::text");
    asUser("INSERT INTO ap_invoice_lines (tenant_id, invoice_id, line_no, po_line_id, description, quantity, unit_price) VALUES ('" + societe + "', '" + f + "', 1, '" + ligne + "', 'Marchandise', "
        + quantite + ", " + prix + ") RETURNING id::text");
    owner("UPDATE procurement_settings SET three_way_tolerance_pct = 1000, three_way_tolerance_amount = 100000000 WHERE tenant_id = '" + societe + "'");
    asUser("SELECT ap_invoice_submit('" + f + "')::text");
    en(comptable, "SELECT ap_invoice_decide((SELECT id FROM ap_invoice_approvals WHERE invoice_id = '" + f + "' AND status = 'pending' ORDER BY level_order LIMIT 1), true, 'Bon à payer')::text");
    return f;
  }

  private void transferer(String article, String de, String vers, int quantite, String jour) throws SQLException {
    ownerRefus("SELECT set_config('request.jwt.claims', '{\"sub\":\"" + utilisateur + "\"}', false); SELECT inventory_transfer_pair('" + societe + "', '" + article + "', '" + de + "', '" + vers + "', " + quantite + ", '" + AN + "-" + jour + "', 'Livraison')");
  }

  /** Transfert daté : l'écran prend la date du jour, l'essai en choisit une. */
  private static void ownerRefus(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD); Statement st = c.createStatement()) {
      st.execute(sql);
    }
  }

  private void sortir(String article, String lieu, int quantite, String jour) throws SQLException {
    asUser("SELECT create_stock_adjustment('" + article + "', '" + lieu + "', -" + quantite + ", NULL, '" + AN + "-" + jour + "', 'Consommation')::text");
  }

  private void ajuster(String article, String quantite, String cout, String motif, String section) throws SQLException {
    asUser("SELECT create_stock_adjustment('" + article + "', '" + depot + "', " + quantite + ", " + cout + ", CURRENT_DATE, 'Essai', " + (motif == null ? "NULL" : "'" + motif + "'") + ", "
        + (section == null ? "NULL" : "ARRAY['" + section + "']::uuid[]") + ")::text");
  }

  private String motif(String code, String libelle, String sens, String compte, String section) throws SQLException {
    return asUser("INSERT INTO stock_adjustment_reasons (tenant_id, code, label, direction, account_id, analytic_value_id) VALUES ('" + societe + "', '" + code + "', '" + libelle.replace("'", "''") + "', '" + sens
        + "', " + (compte == null ? "NULL" : "'" + compte + "'") + ", " + (section == null ? "NULL" : "'" + section + "'") + ") RETURNING id::text");
  }

  private String compte(String code, String nom) {
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + societe + "', '" + code + "', '" + nom.replace("'", "''") + "', 'expense')");
    return texte("SELECT id::text FROM gl_accounts WHERE tenant_id = '" + societe + "' AND code = '" + code + "'");
  }

  private String section(String code) {
    return texte("SELECT coalesce(sum(l.debit - l.credit), 0)::text FROM journal_line_analytics a JOIN journal_lines l ON l.id = a.line_id JOIN analytic_values v ON v.id = a.value_id"
        + " WHERE v.tenant_id = '" + societe + "' AND v.code = '" + code + "'");
  }

  private String article(String code, String methode) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name, item_type, valuation_method) VALUES ('" + id + "', '" + societe + "', '" + code + "', '" + code + "', 'stock', '" + methode + "')");
    return id;
  }

  private String cloture(String article) {
    return texte("SELECT coalesce(sum((x->>'value')::numeric), 0)::text FROM jsonb_array_elements(inventory_month_end_replay('" + societe + "', '" + AN + "-12-31', '" + article + "')->'lines') x");
  }

  private void concordant() throws SQLException {
    assertThat(asUser("SELECT string_agg(code || ' ' || round(difference, 2), ' | ' ORDER BY code) FROM stock_account_reconciliation(CURRENT_DATE)")).isEqualTo("311 0.00 | 381 0.00");
  }

  private String grandLivre(String compte) {
    return texte("SELECT coalesce(sum(l.debit - l.credit), 0)::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id"
        + " JOIN gl_accounts g ON g.id = l.account_id WHERE e.tenant_id = '" + societe + "' AND e.status IN ('posted', 'reversed') AND g.code = '" + compte + "'");
  }

  private String asUser(String sql) throws SQLException {
    return en(utilisateur, sql);
  }

  private static String en(String utilisateur, String sql) throws SQLException {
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

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }
}
