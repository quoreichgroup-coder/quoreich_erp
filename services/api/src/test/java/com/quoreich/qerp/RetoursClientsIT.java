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
 * V50 — retour client sur livraison : stock ré-entré au coût de la sortie, avoir lié sur la facture
 * de la livraison, livré non retourné seul refacturable ; un brouillon issu de livraison se supprime
 * et libère la livraison.
 */
@SpringBootTest
class RetoursClientsIT {

  private static final String DATABASE = "qerp_it_retours";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String CLIENT = "c0000003-0000-0000-0000-000000000000";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    owner("INSERT INTO sales_settings (tenant_id, auto_invoice_on_delivery) VALUES ('" + A + "', true)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET auto_invoice_on_delivery = true");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A);
  }

  /** Commande confirmée de 8 articles à 12 000, livrée à 6 ; renvoie l'id de la livraison. */
  private static String livraison() throws SQLException {
    return livraison("NULL");
  }

  /** Même livraison, à la date donnée (expression SQL ; NULL = aujourd'hui). */
  private static String livraison(String date) throws SQLException {
    String article = UUID.randomUUID().toString(), commande = UUID.randomUUID().toString(), ligne = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name, quantity_on_hand, average_cost) VALUES ('" + article + "', '" + A
        + "', 'R-" + article.substring(0, 6) + "', 'Article retour', 10, 5000);"
        + "INSERT INTO stock_valuation_layers (tenant_id, item_id, layer_date, qty_in, cost_in, qty_remaining) VALUES ('"
        + A + "', '" + article + "', CURRENT_DATE, 10, 5000, 10);"
        + "INSERT INTO sales_orders (id, tenant_id, so_number, customer_id, total, status, created_by, order_date) VALUES ('" + commande
        + "', '" + A + "', 'SO-" + commande.substring(0, 6) + "', '" + CLIENT + "', 0, 'confirmed', '" + ADMIN + "', CURRENT_DATE - 5);"
        + "INSERT INTO so_lines (id, so_id, item_id, description, quantity, unit_price) VALUES ('" + ligne + "', '"
        + commande + "', '" + article + "', 'Article retour', 8, 12000)");
    return asUser("SELECT post_delivery('" + commande + "', jsonb_build_array(jsonb_build_object('so_line_id', '" + ligne
        + "', 'quantity', 6)), " + date + ")::text");
  }

  private static String lignes(String dn, int qte) {
    return "(SELECT jsonb_agg(jsonb_build_object('dn_line_id', id, 'quantity', " + qte + ")) FROM dn_lines WHERE dn_id = '" + dn + "')";
  }

  @Test
  @DisplayName("livraison facturée : retour partiel → stock ré-entré au coût de sortie, avoir lié imputé sur la facture")
  void retourAvecAvoir() throws SQLException {
    String dn = livraison();
    String article = texte("SELECT item_id::text FROM dn_lines WHERE dn_id = '" + dn + "'");
    asUser("UPDATE ar_invoices SET status = 'sent' WHERE dn_id = '" + dn + "' RETURNING id::text");

    String ret = asUser("SELECT create_customer_return('" + dn + "', 'Casse au transport', CURRENT_DATE, " + lignes(dn, 2) + ", true)::text");
    assertThat(texte("SELECT quantity_on_hand::text FROM items WHERE id = '" + article + "'")).as("10 − 6 + 2").isEqualTo("6.00");
    assertThat(texte("SELECT quantity::text || ' ' || unit_cost::text FROM stock_movements WHERE reference_type = 'customer_return'"
            + " AND reference_id = '" + ret + "'"))
        .isEqualTo("2.00 5000");
    assertThat(texte("SELECT c.total::text || ' ' || c.amount_allocated::text FROM customer_returns r JOIN ar_credit_notes c"
            + " ON c.id = r.credit_note_id WHERE r.id = '" + ret + "'"))
        .as("2 × 12 000, imputé sur la facture")
        .isEqualTo("24000.00 24000.00");
    assertThat(texte("SELECT status || ' ' || amount_paid::text FROM ar_invoices WHERE dn_id = '" + dn + "'"))
        .isEqualTo("partially_paid 24000.00");

    assertThatThrownBy(() -> asUser("SELECT create_customer_return('" + dn + "', 'Trop', CURRENT_DATE, " + lignes(dn, 5) + ", false)::text"))
        .hasMessageContaining("reste 4");
    assertThatThrownBy(() -> asUser("SELECT create_customer_return('" + dn + "', ' ', CURRENT_DATE, " + lignes(dn, 1) + ", false)::text"))
        .hasMessageContaining("Motif");
  }

  @Test
  @DisplayName("brouillon issu de livraison : retour refusé tant qu'il existe ; supprimé, la livraison se refacture sans le retourné")
  void retourAvantFacturation() throws SQLException {
    String dn = livraison();
    assertThatThrownBy(() -> asUser("SELECT create_customer_return('" + dn + "', 'Casse', CURRENT_DATE, " + lignes(dn, 1) + ", false)::text"))
        .hasMessageContaining("encore en brouillon");

    asUser("DELETE FROM ar_invoices WHERE dn_id = '" + dn + "' AND status = 'draft' RETURNING id::text");
    assertThat(texte("SELECT (ar_invoice_id IS NULL)::text FROM delivery_notes WHERE id = '" + dn + "'"))
        .as("le brouillon supprimé libère la livraison")
        .isEqualTo("true");

    String ret = asUser("SELECT create_customer_return('" + dn + "', 'Refusé à la livraison', CURRENT_DATE, " + lignes(dn, 1) + ", true)::text");
    assertThat(texte("SELECT (credit_note_id IS NULL)::text FROM customer_returns WHERE id = '" + ret + "'"))
        .as("pas de facture émise : pas d'avoir")
        .isEqualTo("true");
    asUser("SELECT invoice_from_delivery('" + dn + "')::text");
    assertThat(texte("SELECT l.quantity::text || ' ' || i.subtotal::text FROM ar_invoices i JOIN ar_invoice_lines l ON l.invoice_id = i.id"
            + " WHERE i.dn_id = '" + dn + "'"))
        .as("refacturé : 6 livrés − 1 retourné")
        .isEqualTo("5.0000 60000.00");
  }

  @Test
  @DisplayName("audit 58, constat 6 : un retour antérieur à la facture ne donne pas un second crédit après l'émission")
  void retourAvantFacturePasDeSecondCredit() throws SQLException {
    String dn = livraison();
    asUser("DELETE FROM ar_invoices WHERE dn_id = '" + dn + "' AND status = 'draft' RETURNING id::text");
    String ret = asUser("SELECT create_customer_return('" + dn + "', 'Refusé à la livraison', CURRENT_DATE, " + lignes(dn, 3) + ", true)::text");
    asUser("SELECT invoice_from_delivery('" + dn + "')::text");
    assertThat(texte("SELECT l.quantity::text FROM ar_invoices i JOIN ar_invoice_lines l ON l.invoice_id = i.id WHERE i.dn_id = '" + dn + "'"))
        .as("facturé : 6 livrés − 3 retournés")
        .isEqualTo("3.0000");
    asUser("UPDATE ar_invoices SET status = 'sent' WHERE dn_id = '" + dn + "' RETURNING id::text");

    assertThatThrownBy(() -> asUser("SELECT credit_customer_return('" + ret + "')::text"))
        .as("la facture exclut déjà le retourné : aucun avoir à émettre")
        .isInstanceOf(SQLException.class);
    assertThat(texte("SELECT count(*)::text FROM ar_credit_notes c JOIN ar_invoices i ON i.id = c.invoice_id WHERE i.dn_id = '" + dn + "'"))
        .isEqualTo("0");
  }

  private static String resteALivrerFacturer(String dn, String date) throws SQLException {
    return asUser("SELECT COALESCE((SELECT trim_scale(quantity)::text FROM sales_delivered_not_invoiced(" + date + ") WHERE dn_id = '" + dn + "'), 'rien')");
  }

  @Test
  @DisplayName("V633 : mois Ventes clos, une commande de ce mois se livre et sa livraison se facture ; sa date et ses montants restent protégés")
  void moisVentesClos() throws SQLException {
    owner("UPDATE sales_settings SET auto_invoice_on_delivery = false WHERE tenant_id = '" + A + "'");
    String article = UUID.randomUUID().toString(), commande = UUID.randomUUID().toString(), ligne = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name, quantity_on_hand, average_cost) VALUES ('" + article + "', '" + A + "', 'V1-CIMENT', 'Ciment', 10, 5000);"
        + "INSERT INTO stock_valuation_layers (tenant_id, item_id, layer_date, qty_in, cost_in, qty_remaining) VALUES ('" + A + "', '" + article + "', CURRENT_DATE - 60, 10, 5000, 10);"
        + "INSERT INTO sales_orders (id, tenant_id, so_number, customer_id, total, status, created_by, order_date) VALUES ('" + commande + "', '" + A + "', 'SO-MOIS-CLOS', '" + CLIENT
        + "', 0, 'confirmed', '" + ADMIN + "', (date_trunc('month', CURRENT_DATE) - interval '10 days')::date);"
        + "INSERT INTO so_lines (id, so_id, item_id, description, quantity, unit_price) VALUES ('" + ligne + "', '" + commande + "', '" + article + "', 'Ciment', 8, 12000)");
    String periode = texte("SELECT to_char(date_trunc('month', CURRENT_DATE) - interval '10 days', 'YYYY-MM')");
    owner("INSERT INTO period_locks (tenant_id, period, module, status) VALUES ('" + A + "', '" + periode + "', 'SALES', 'closed')"
        + " ON CONFLICT (tenant_id, period, module) DO UPDATE SET status = 'closed'");
    try {
      String dn = asUser("SELECT post_delivery('" + commande + "', jsonb_build_array(jsonb_build_object('so_line_id', '" + ligne + "', 'quantity', 6)), CURRENT_DATE)::text");
      asUser("SELECT invoice_from_delivery('" + dn + "')::text");
      assertThatThrownBy(() -> owner("UPDATE sales_orders SET total = total + 1 WHERE id = '" + commande + "'")).hasStackTraceContaining("module Ventes");
      assertThatThrownBy(() -> owner("UPDATE sales_orders SET order_date = order_date - 1 WHERE id = '" + commande + "'")).hasStackTraceContaining("module Ventes");
    } finally {
      owner("DELETE FROM period_locks WHERE tenant_id = '" + A + "' AND period = '" + periode + "' AND module = 'SALES'");
    }
  }

  @Test
  @DisplayName("V633 : livré non facturé exact à une date passée ; retour à une date future refusé")
  void etatADatePassee() throws SQLException {
    String dn = livraison("CURRENT_DATE - 3");
    asUser("DELETE FROM ar_invoices WHERE dn_id = '" + dn + "' AND status = 'draft' RETURNING id::text");
    assertThatThrownBy(() -> asUser("SELECT create_customer_return('" + dn + "', 'Casse', CURRENT_DATE + 1, " + lignes(dn, 1) + ", false)::text"))
        .hasMessageContaining("date future");
    asUser("SELECT create_customer_return('" + dn + "', 'Casse', CURRENT_DATE, " + lignes(dn, 2) + ", false)::text");
    assertThat(resteALivrerFacturer(dn, "CURRENT_DATE - 1")).as("avant le retour : les 6 livrés").isEqualTo("6");
    assertThat(resteALivrerFacturer(dn, "CURRENT_DATE")).isEqualTo("4");
  }

  @Test
  @DisplayName("V633 : retour facturé sans avoir signalé à la clôture, jusqu'à son avoir")
  void retourSansAvoirSignale() throws SQLException {
    String dn = livraison();
    asUser("UPDATE ar_invoices SET status = 'sent' WHERE dn_id = '" + dn + "' RETURNING id::text");
    String ret = asUser("SELECT create_customer_return('" + dn + "', 'Erreur de référence', CURRENT_DATE, " + lignes(dn, 2) + ", false)::text");
    String signale = "SELECT COALESCE((SELECT trim_scale(amount)::text FROM sales_returns_without_credit(CURRENT_DATE) WHERE return_id = '" + ret + "'), 'rien')";
    assertThat(asUser(signale)).isEqualTo("24000");
    assertThat(asUser("SELECT status FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'SALES_RETURNS'")).isEqualTo("info");
    asUser("SELECT credit_customer_return('" + ret + "')::text");
    assertThat(asUser(signale)).isEqualTo("rien");
  }

  @Test
  @DisplayName("V633 : livraison entièrement créditée de nouveau facturable ; la ligne d'un brouillon de livraison ne se retire pas")
  void livraisonCrediteeRefacturable() throws SQLException {
    String dn = livraison();
    assertThatThrownBy(() -> asUser("DELETE FROM ar_invoice_lines WHERE invoice_id = (SELECT id FROM ar_invoices WHERE dn_id = '" + dn + "') RETURNING id::text"))
        .hasMessageContaining("vient d'une livraison");
    assertThatThrownBy(() -> asUser("UPDATE ar_invoice_lines SET quantity = 1 WHERE invoice_id = (SELECT id FROM ar_invoices WHERE dn_id = '" + dn + "') RETURNING id::text"))
        .hasMessageContaining("vient d'une livraison");
    String facture = asUser("UPDATE ar_invoices SET status = 'sent' WHERE dn_id = '" + dn + "' RETURNING id::text");
    assertThat(resteALivrerFacturer(dn, "CURRENT_DATE")).isEqualTo("rien");
    asUser("SELECT create_ar_credit_note('" + facture + "', 'Erreur de prix', CURRENT_DATE, NULL)::text");
    assertThat(resteALivrerFacturer(dn, "CURRENT_DATE")).as("créditée : le produit n'est plus au grand livre").isEqualTo("6");
    String seconde = asUser("SELECT invoice_from_delivery('" + dn + "')::text");
    assertThat(seconde).isNotEqualTo(facture);
    asUser("UPDATE ar_invoices SET status = 'sent' WHERE id = '" + seconde + "' RETURNING id::text");
    assertThat(resteALivrerFacturer(dn, "CURRENT_DATE")).isEqualTo("rien");
    // Tout est rendu : l'avoir total ne rouvre pas une facturation sans objet.
    asUser("SELECT create_customer_return('" + dn + "', 'Tout refusé', CURRENT_DATE, " + lignes(dn, 6) + ", true)::text");
    assertThat(texte("SELECT ar_invoice_id::text FROM delivery_notes WHERE id = '" + dn + "'")).isEqualTo(seconde);
  }

  @Test
  @DisplayName("audit 58, constat 8 : une livraison entièrement retournée ne se facture pas")
  void livraisonEntierementRetourneeNonFacturable() throws SQLException {
    String dn = livraison();
    asUser("DELETE FROM ar_invoices WHERE dn_id = '" + dn + "' AND status = 'draft' RETURNING id::text");
    asUser("SELECT create_customer_return('" + dn + "', 'Tout refusé', CURRENT_DATE, " + lignes(dn, 6) + ", false)::text");
    assertThatThrownBy(() -> asUser("SELECT invoice_from_delivery('" + dn + "')::text"))
        .as("rien à facturer")
        .isInstanceOf(SQLException.class);
    assertThat(texte("SELECT count(*)::text FROM ar_invoices WHERE dn_id = '" + dn + "'")).isEqualTo("0");
  }

  @Test
  @DisplayName("V452 : livré non facturé, ligne Ventes de la concordance selon le réglage de la société")
  void livreNonFacture() throws SQLException {
    String dn = livraison();
    assertThat(asUser("SELECT amount::text || ' ' || invoice_status FROM sales_delivered_not_invoiced(CURRENT_DATE) WHERE dn_id = '" + dn + "'"))
        .as("6 × 12 000 HT, facture en brouillon")
        .isEqualTo("72000.00 draft");
    assertThat(asUser("SELECT count(*)::text FROM sales_delivered_not_invoiced(CURRENT_DATE - 1) WHERE dn_id = '" + dn + "'"))
        .as("pas encore livrée la veille")
        .isEqualTo("0");
    assertThat(asUser("SELECT status FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'SALES'")).isEqualTo("info");
    owner("UPDATE sales_settings SET uninvoiced_delivery_control = 'warning' WHERE tenant_id = '" + A + "'");
    assertThat(asUser("SELECT status FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'SALES'")).isEqualTo("warning");
    owner("UPDATE sales_settings SET uninvoiced_delivery_control = 'off' WHERE tenant_id = '" + A + "'");
    assertThat(asUser("SELECT count(*)::text FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'SALES'")).isEqualTo("0");
    owner("UPDATE sales_settings SET uninvoiced_delivery_control = 'info' WHERE tenant_id = '" + A + "'");

    asUser("UPDATE ar_invoices SET status = 'sent' WHERE dn_id = '" + dn + "' RETURNING id::text");
    assertThat(asUser("SELECT count(*)::text FROM sales_delivered_not_invoiced(CURRENT_DATE) WHERE dn_id = '" + dn + "'"))
        .as("facture émise : la livraison sort de l'état")
        .isEqualTo("0");
    assertThat(asUser("SELECT count(*)::text FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area IN ('AR', 'AP', 'STK')"))
        .as("les livres auxiliaires restent dans la concordance")
        .isEqualTo("3");
  }

  @Test
  @DisplayName("V452 : la livraison prend la date saisie, jamais dans le futur ni avant la commande")
  void dateDeLivraison() throws SQLException {
    String dn = livraison("CURRENT_DATE - 2");
    assertThat(texte("SELECT (delivery_date = CURRENT_DATE - 2)::text FROM delivery_notes WHERE id = '" + dn + "'")).isEqualTo("true");
    assertThat(texte("SELECT bool_and(movement_date = CURRENT_DATE - 2)::text FROM stock_movements WHERE reference_id = '" + dn + "'"))
        .as("le coût sort à la date de la livraison")
        .isEqualTo("true");
    assertThat(texte("SELECT (invoice_date = CURRENT_DATE - 2)::text FROM ar_invoices WHERE dn_id = '" + dn + "'"))
        .as("période ouverte : la facture garde la date de la livraison")
        .isEqualTo("true");
    assertThatThrownBy(() -> livraison("CURRENT_DATE + 1")).hasMessageContaining("futur");
  }

  @Test
  @DisplayName("V452 (D1) : livraison d'un mois clos aux Clients, facture préparée au premier jour ouvert ; mois clos aux Ventes, livraison refusée")
  void facturePrepareeAuPremierJourOuvert() throws SQLException {
    String mois = texte("SELECT to_char(CURRENT_DATE - 40, 'YYYY-MM')");
    owner("INSERT INTO period_locks (tenant_id, period, module, status) VALUES ('" + A + "', '" + mois + "', 'AR', 'closed')");
    try {
      String dn = livraison("CURRENT_DATE - 40");
      assertThat(texte("SELECT (invoice_date = (date_trunc('month', CURRENT_DATE - 40) + interval '1 month')::date)::text FROM ar_invoices WHERE dn_id = '" + dn + "'"))
          .as("premier jour du mois ouvert suivant, pas la date de la livraison")
          .isEqualTo("true");
      assertThat(asUser("SELECT count(*)::text FROM sales_delivered_not_invoiced((date_trunc('month', CURRENT_DATE - 40) + interval '1 month - 1 day')::date) WHERE dn_id = '" + dn + "'"))
          .as("la livraison figure dans l'état de la période close")
          .isEqualTo("1");
      owner("INSERT INTO period_locks (tenant_id, period, module, status) VALUES ('" + A + "', '" + mois + "', 'SALES', 'closed')");
      assertThatThrownBy(() -> livraison("CURRENT_DATE - 40")).hasMessageContaining("clôturée");
    } finally {
      owner("DELETE FROM period_locks WHERE tenant_id = '" + A + "' AND period = '" + mois + "' AND module IN ('AR', 'SALES')");
    }
  }

  @Test
  @DisplayName("V452 (D1) : un brouillon de livraison d'une période Clients close prend le premier jour ouvert à l'émission")
  void brouillonDePeriodeCloseRedateALEmission() throws SQLException {
    String dn = livraison();
    owner("UPDATE ar_invoices SET invoice_date = DATE '2020-01-15', due_date = DATE '2020-02-14' WHERE dn_id = '" + dn + "'");
    owner("INSERT INTO period_locks (tenant_id, period, module, status) SELECT '" + A + "', '2020-01', 'AR', 'closed'"
        + " WHERE NOT EXISTS (SELECT 1 FROM period_locks WHERE tenant_id = '" + A + "' AND period = '2020-01' AND module = 'AR')");
    asUser("UPDATE ar_invoices SET status = 'sent' WHERE dn_id = '" + dn + "' RETURNING id::text");
    assertThat(texte("SELECT (invoice_date = DATE '2020-02-01')::text || ' ' || (due_date = DATE '2020-03-02')::text FROM ar_invoices WHERE dn_id = '" + dn + "'"))
        .as("premier jour ouvert (février 2020), échéance au même délai de 30 jours")
        .isEqualTo("true true");
  }

  @Test
  @DisplayName("V453 : pipeline (livré valorisé, facturé = émis, hors taxes) et délai livraison → facture jusqu'à l'émission")
  void controleDesVentes() throws SQLException {
    String etape = "SELECT coalesce((SELECT docs::text || ' ' || amount::text FROM sales_pipeline_view WHERE stage = '%s'), '0 0')";
    String[] livre = asUser(etape.formatted("delivered")).split(" ");
    String[] facture = asUser(etape.formatted("invoiced")).split(" ");

    String dn = livraison("CURRENT_DATE - 2");
    String delai = "SELECT coalesce(dn_to_invoice_days::text, 'vide') FROM sales_sla_view WHERE so_id = (SELECT so_id FROM delivery_notes WHERE id = '" + dn + "')";
    assertThat(asUser(etape.formatted("delivered")))
        .as("une livraison de plus, valorisée 6 × 12 000 hors taxes")
        .isEqualTo((Integer.parseInt(livre[0]) + 1) + " " + new java.math.BigDecimal(livre[1]).add(new java.math.BigDecimal("72000.00")));
    assertThat(asUser(etape.formatted("invoiced"))).as("le brouillon ne compte pas comme facturé").isEqualTo(facture[0] + " " + facture[1]);
    assertThat(asUser(delai)).as("pas encore facturée").isEqualTo("vide");

    asUser("UPDATE ar_invoices SET status = 'sent' WHERE dn_id = '" + dn + "' RETURNING id::text");
    assertThat(asUser(etape.formatted("invoiced")))
        .as("la facture émise compte, hors taxes")
        .isEqualTo((Integer.parseInt(facture[0]) + 1) + " " + new java.math.BigDecimal(facture[1]).add(new java.math.BigDecimal("72000.00")));
    assertThat(asUser(delai)).as("livrée il y a deux jours, facturée aujourd'hui").isEqualTo("2");
  }

  // ─── Outils ───

  private static String asUser(String sql) throws SQLException {
    try (Connection c = DriverManager.getConnection(
            PostgresFixture.urlOf(DATABASE), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (PreparedStatement claims = c.prepareStatement("SELECT set_config('request.jwt.claims', ?, true)")) {
        claims.setString(1, "{\"sub\":\"" + ADMIN + "\",\"role\":\"authenticated\"}");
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
