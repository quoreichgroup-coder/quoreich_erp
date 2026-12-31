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

/**
 * V572 — méthode FIFO au grand livre (audit 74, lot C) : la sortie vaut les couches consommées, dans le mouvement, l'écriture et les
 * coûts des autres modules ; la valeur du stock est la somme des couches ; la méthode est figée après le premier mouvement.
 */
@SpringBootTest
class FifoGrandLivreIT {

  private static final String DATABASE = "qerp_it_fifo";
  private String societe;
  private String utilisateur;
  private String depot;
  private String transit;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  /** Une société neuve par essai : les totaux ne se mélangent pas. */
  @BeforeEach
  void societe() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    societe = UUID.randomUUID().toString();
    utilisateur = UUID.randomUUID().toString();
    depot = UUID.randomUUID().toString();
    transit = UUID.randomUUID().toString();
    owner("INSERT INTO tenants (id, name) VALUES ('" + societe + "', 'Quincaillerie " + societe.substring(0, 6) + "');"
        + "INSERT INTO auth.users (id) VALUES ('" + utilisateur + "');"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + utilisateur + "', '" + societe + "', 'Responsable stock')"
        + " ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id;"
        + "INSERT INTO warehouses (id, tenant_id, code, name) VALUES ('" + depot + "', '" + societe + "', 'DEP', 'Dépôt principal');"
        + "INSERT INTO warehouses (id, tenant_id, code, name, kind) VALUES ('" + transit + "', '" + societe + "', 'CONSO', 'Consolidation', 'consolidation')");
    PostgresFixture.completeCompanyFixture(DATABASE, societe);
    PostgresFixture.applySyscohada(DATABASE, societe);
    PostgresFixture.grantRoles(DATABASE, utilisateur, "admin", societe);
    owner("INSERT INTO inventory_settings (tenant_id, negative_stock_allowed) VALUES ('" + societe + "', true)"
        + " ON CONFLICT (tenant_id) DO UPDATE SET negative_stock_allowed = true, auto_je_on_movement = true, valuation_method = 'FIFO'");
    owner("UPDATE inventory_settings SET valuation_method = 'FIFO' WHERE tenant_id = '" + societe + "'");
  }

  @Test
  @DisplayName("la sortie prend les couches les plus anciennes ; grand livre et stock restent égaux")
  void sortieAuxCouches() throws Exception {
    String ciment = article("CIM-50");
    bouger(ciment, depot, "10", "100");
    bouger(ciment, depot, "10", "200");
    bouger(ciment, depot, "-10", null);
    assertThat(dernier(ciment)).as("avant V572 : 1 500 au grand livre").isEqualTo("100.00 -1000.00");
    assertThat(stock(ciment)).isEqualTo("10.00 200.00 2000.00");
    assertThat(grandLivre("311")).isEqualTo("2000.00");
    bouger(ciment, depot, "10", "300");
    bouger(ciment, depot, "-15", null);
    assertThat(dernier(ciment)).as("10 à 200 puis 5 à 300").isEqualTo("233.33 -3500.00");
    assertThat(stock(ciment)).isEqualTo("5.00 300.00 1500.00");
    concordant();
    assertThat(texte("SELECT stock_value::text FROM stock_valuation_view WHERE item_id = '" + ciment + "'")).isEqualTo("1500.00");
  }

  @Test
  @DisplayName("méthode de la société : nouveaux articles et articles sans mouvement ; figée après le premier mouvement")
  void choixDeLaMethode() throws Exception {
    String fer = article("FER-12");
    String clou = article("CLOU-80");
    assertThat(methode(fer)).isEqualTo("FIFO");
    bouger(fer, depot, "5", "100");
    asUser("UPDATE inventory_settings SET valuation_method = 'CMP' WHERE tenant_id = '" + societe + "' RETURNING 1");
    assertThat(methode(fer) + " " + methode(clou) + " " + methode(article("VIS-6"))).isEqualTo("FIFO CMP CMP");
    assertThatThrownBy(() -> asUser("UPDATE items SET valuation_method = 'CMP' WHERE id = '" + fer + "' RETURNING 1"))
        .hasMessageContaining("FER-12").hasMessageContaining("premier mouvement");
    asUser("UPDATE items SET valuation_method = 'FIFO' WHERE id = '" + clou + "' RETURNING 1");
    assertThat(methode(clou)).isEqualTo("FIFO");
    assertThatThrownBy(() -> asUser("UPDATE inventory_settings SET valuation_method = 'LIFO' WHERE tenant_id = '" + societe + "' RETURNING 1"))
        .hasMessageContaining("CMP ou FIFO");
    // Vidé, l'article garde sa méthode : ses anciens mouvements ont été valorisés ainsi.
    bouger(fer, depot, "-5", null);
    assertThatThrownBy(() -> asUser("UPDATE items SET valuation_method = 'CMP' WHERE id = '" + fer + "' RETURNING 1")).isInstanceOf(SQLException.class);
  }

  @Test
  @DisplayName("transfert vers un dépôt de consolidation : 311 et 381 suivent les couches déplacées, à toute date")
  void transfertEntreComptes() throws Exception {
    String tole = article("TOLE");
    bouger(tole, depot, "10", "100");
    bouger(tole, depot, "10", "250");
    asUser("SELECT transfer_stock('" + tole + "', '" + depot + "', '" + transit + "', 12, 'Départ chantier')::text");
    assertThat(grandLivre("381") + " " + grandLivre("311")).as("10 à 100 et 2 à 250").isEqualTo("1500.00 2000.00");
    concordant();
    bouger(tole, transit, "-11", null);
    assertThat(dernier(tole)).as("10 à 100 et 1 à 250").endsWith("-1250.00");
    assertThat(grandLivre("381") + " " + grandLivre("311")).isEqualTo("250.00 2000.00");
    concordant();
    assertThat(texte("SELECT string_agg(value::text, '/') FROM consolidation_stock WHERE item_id = '" + tole + "'")).isEqualTo("250.00");
    assertThat(asUser("SELECT coalesce(sum(stock_value), 0)::numeric(9,2)::text FROM stock_account_values(CURRENT_DATE - 1)")).isEqualTo("0.00");
  }

  @Test
  @DisplayName("stock négatif : le manque vaut le dernier coût, l'entrée qui le couvre ne laisse en couche que le reste")
  void stockNegatif() throws Exception {
    String sable = article("SABLE");
    bouger(sable, depot, "10", "100");
    bouger(sable, depot, "-15", null);
    assertThat(stock(sable)).isEqualTo("-5.00 100.00 -500.00");
    concordant();
    bouger(sable, depot, "12", "300");
    assertThat(stock(sable)).isEqualTo("7.00 300.00 2100.00");
    assertThat(couches(sable)).isEqualTo("7.00 2100.00");
    concordant();
    bouger(sable, depot, "-7", null);
    assertThat(stock(sable)).startsWith("0.00 ").endsWith(" 0.00");
    concordant();
  }

  @Test
  @DisplayName("deux entrées simultanées à prix différents : ordre d'enregistrement, clôture possible ; reprise annulée puis corrigée")
  void entreesSimultanees() throws Exception {
    String peinture = article("PEINT");
    owner("INSERT INTO stock_movements (tenant_id, item_id, warehouse_id, movement_type, quantity, unit_cost, movement_date, reference_type, status, created_by) SELECT '" + societe
        + "', '" + peinture + "', '" + depot + "', 'receipt', 10, c, (date_trunc('month', CURRENT_DATE) - interval '1 day')::date, 'goods_receipt', 'posted', '" + utilisateur
        + "' FROM unnest(ARRAY[300, 100]) WITH ORDINALITY x(c, n) ORDER BY n");
    bouger(peinture, depot, "-10", null);
    assertThat(dernier(peinture)).as("première entrée enregistrée d'abord").isEqualTo("300.00 -3000.00");
    String mois = texte("SELECT to_char(date_trunc('month', CURRENT_DATE) - interval '1 day', 'YYYY-MM')");
    asUser("SELECT close_inventory_period('" + mois + "')::text");
    assertThat(texte("SELECT total_value::numeric(12,2)::text FROM inventory_period_closes WHERE tenant_id = '" + societe + "'")).isEqualTo("4000.00");

    String colle = article("COLLE");
    String lot = lot("COLLE", "500");
    asUser("SELECT cancel_stock_opening_batch('" + lot + "', 'Prix faux')::text");
    assertThat(stock(colle)).startsWith("0.00 ").endsWith(" 0.00");
    lot("COLLE", "100");
    assertThat(stock(colle)).as("reprise corrigée, à son coût").isEqualTo("4.00 100.00 400.00");
  }

  @Test
  @DisplayName("stock de départ en FIFO : chaque dépôt garde son coût, l'écriture tombe juste malgré les demi-centimes")
  void stockDeDepart() throws Exception {
    String cable = article("CABLE");
    owner("INSERT INTO gl_accounts (tenant_id, code, name, account_type) SELECT '" + societe + "', '101', 'Capital social', 'equity'"
        + " WHERE NOT EXISTS (SELECT 1 FROM gl_accounts WHERE tenant_id = '" + societe + "' AND code = '101')");
    asUser("UPDATE inventory_settings SET opening_counterpart_account_id = (SELECT id FROM gl_accounts WHERE tenant_id = '" + societe
        + "' AND code = '101') WHERE tenant_id = '" + societe + "' RETURNING 1");
    String fichier = "'[{\"item\":\"CABLE\",\"warehouse\":\"DEP\",\"quantity\":\"1\",\"unit_cost\":\"100.005\"},"
        + "{\"item\":\"CABLE\",\"warehouse\":\"CONSO\",\"quantity\":\"1\",\"unit_cost\":\"400.005\"}]'::jsonb)";
    assertThat(asUser("SELECT string_agg((a->>'code') || '=' || (a->>'taken'), ' ' ORDER BY a->>'code') FROM jsonb_array_elements(preview_stock_opening(CURRENT_DATE, 'c.xlsx', "
        + fichier + "->'accounts') a WHERE (a->>'taken')::numeric <> 0")).isEqualTo("311=100.01 381=400.01");
    asUser("SELECT import_stock_opening(CURRENT_DATE, 'c.xlsx', " + fichier + "::text");
    assertThat(stock(cable)).endsWith(" 500.01");
    assertThat(new BigDecimal(grandLivre("311")).add(new BigDecimal(grandLivre("381")))).isEqualByComparingTo("500.01");
    concordant();
    bouger(cable, transit, "-1", null);
    assertThat(grandLivre("311") + " " + grandLivre("381")).as("V573 : chaque compte au centime").isEqualTo("100.01 0.00");
    concordant();
  }

  @Test
  @DisplayName("pièce de maintenance et composant de production : l'ordre reçoit le coût des couches, comme le stock")
  void autresModules() throws Exception {
    String joint = article("JOINT");
    bouger(joint, depot, "4", "100");
    bouger(joint, depot, "10", "400");
    String ot = UUID.randomUUID().toString(), piece = UUID.randomUUID().toString(), of = UUID.randomUUID().toString(), machine = UUID.randomUUID().toString(), composant = UUID.randomUUID().toString();
    // Ordres réduits à ce que lisent les fonctions : leurs références amont ne sont pas l'objet de l'essai.
    owner("SET session_replication_role = replica;"
        + "INSERT INTO inventory_equipment (id, tenant_id, code, name, origin, condition, version, created_at, updated_at) VALUES ('" + machine + "', '" + societe
        + "', 'EQ-1', 'Pompe', 'administrative', 'serviceable', 1, now(), now());"
        + "INSERT INTO eam_work_orders (id, tenant_id, number, equipment_id, title, priority, status, released_at, created_by, created_by_name) VALUES ('" + ot + "', '" + societe
        + "', 'OT-1', '" + machine + "', 'Joint', 'high', 'released', now(), '" + utilisateur + "', 'Chef');"
        + "INSERT INTO eam_work_order_materials (id, tenant_id, work_order_id, item_id, warehouse_id, planned_quantity) VALUES ('" + piece + "', '" + societe
        + "', '" + ot + "', '" + joint + "', '" + depot + "', 5);"
        + "INSERT INTO production_orders (id, tenant_id, number, version_id, version_snapshot, site_id, item_id, unit_id, quantity, start_date, issue_warehouse_id, receipt_warehouse_id, created_by, status)"
        + " VALUES ('" + of + "', '" + societe + "', 'OF-1', gen_random_uuid(), '{}', gen_random_uuid(), '" + joint + "', gen_random_uuid(), 1, CURRENT_DATE, '" + depot + "', '" + depot + "', '" + utilisateur + "', 'released');"
        + "INSERT INTO production_order_components (id, tenant_id, order_id, position, item_id, unit_id, planned_quantity, backflush) VALUES ('" + composant + "', '" + societe
        + "', '" + of + "', 1, '" + joint + "', gen_random_uuid(), 3, false);"
        + "SET session_replication_role = origin");
    owner(claims() + "SELECT qerp_module_internal.eam_move_parts('" + societe + "', jsonb_build_object('id', '" + ot + "', 'expected_version', 1, 'lines',"
        + " jsonb_build_array(jsonb_build_object('material_id', '" + piece + "', 'quantity', 5))), false)");
    assertThat(texte("SELECT issued_value::numeric(12,2)::text FROM eam_work_order_materials WHERE id = '" + piece + "'")).as("4 à 100 et 1 à 400").isEqualTo("800.00");
    assertThat(dernier(joint)).isEqualTo("160.00 -800.00");
    owner(claims() + "SELECT qerp_module_internal.pp_order_issue(o, '" + composant + "', 3, CURRENT_DATE, NULL) FROM production_orders o WHERE o.id = '" + of + "'");
    assertThat(texte("SELECT issued_value::numeric(12,2)::text FROM production_orders WHERE id = '" + of + "'")).isEqualTo("1200.00");
    assertThat(dernier(joint)).isEqualTo("400.00 -1200.00");
    concordant();
    // V636 : l'entrée annulée se dit comme telle, et l'ordre retrouve ses écritures.
    owner("UPDATE production_orders SET planned_unit_cost = 1200 WHERE id = '" + of + "'");
    owner(claims() + "SELECT qerp_module_internal.pp_order_receive(o, 1, CURRENT_DATE, NULL) FROM production_orders o WHERE o.id = '" + of + "'");
    owner(claims() + "SELECT qerp_module_internal.pp_order_unreceive(o, m.id, CURRENT_DATE, 'Erreur de quantité', NULL) FROM production_orders o"
        + " JOIN production_order_movements m ON m.order_id = o.id AND m.kind = 'receipt' WHERE o.id = '" + of + "'");
    String ecritures = "SELECT count(*)::text || ' ' || count(*) FILTER (WHERE description LIKE '%entrée de production annulée%') FROM production_order_entries('" + of + "')";
    assertThat(asUser(ecritures)).as("sortie, entrée, entrée annulée").isEqualTo("3 1");
    String lecteur = UUID.randomUUID().toString();
    owner("INSERT INTO auth.users (id) VALUES ('" + lecteur + "'); INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + lecteur + "', '" + societe
        + "', 'Lecteur') ON CONFLICT (id) DO UPDATE SET tenant_id = EXCLUDED.tenant_id");
    PostgresFixture.grantRoles(DATABASE, lecteur, "viewer", societe);
    assertThat(texte("WITH c AS MATERIALIZED (SELECT set_config('request.jwt.claims', '{\"sub\":\"" + lecteur + "\",\"role\":\"authenticated\"}', false) AS x)"
        + " SELECT count(e.*)::text FROM c LEFT JOIN LATERAL production_order_entries(CASE WHEN c.x <> '' THEN '" + of + "'::uuid END) e ON true")).as("coûts réservés").isEqualTo("0");
  }

  @Test
  @DisplayName("article FIFO mouvementé avant V572 : le prochain mouvement ramène la valeur aux couches, sans toucher au passé")
  void reprise() throws Exception {
    String brique = article("BRIQUE");
    owner("UPDATE items SET valuation_method = 'CMP' WHERE id = '" + brique + "'");
    bouger(brique, depot, "10", "100");
    bouger(brique, depot, "10", "200");
    bouger(brique, depot, "-10", null);
    owner("ALTER TABLE items DISABLE TRIGGER trg_guard_item_valuation_method; UPDATE items SET valuation_method = 'FIFO' WHERE id = '" + brique
        + "'; ALTER TABLE items ENABLE TRIGGER trg_guard_item_valuation_method; UPDATE stock_valuation_layers SET posting_seq = NULL WHERE item_id = '" + brique + "'");
    concordant();
    bouger(brique, depot, "-1", null);
    assertThat(dernier(brique)).as("sortie de 200, et 500 d'écart passé repris").isEqualTo("200.00 300.00");
    assertThat(stock(brique)).isEqualTo("9.00 200.00 1800.00");
    concordant();
  }

  @Test
  @DisplayName("240 opérations au hasard, FIFO et CMP : stock, couches et grand livre égaux, puis clôture rejouée")
  void auHasard() throws Exception {
    Random hasard = new Random(572);
    owner("UPDATE inventory_settings SET negative_stock_allowed = false WHERE tenant_id = '" + societe + "'");
    String fifo = article("ALEA-F"), cmp = article("ALEA-C");
    owner("UPDATE items SET valuation_method = 'CMP' WHERE id = '" + cmp + "'");
    int refus = 0;
    for (int n = 0; n < 240; n++) {
      String article = n % 4 == 0 ? cmp : fifo;
      String lieu = hasard.nextBoolean() ? depot : transit;
      String autre = lieu.equals(depot) ? transit : depot;
      BigDecimal quantite = BigDecimal.valueOf(1 + hasard.nextInt(4000), 2);
      try {
        switch (hasard.nextInt(5)) {
          case 0, 1 -> bouger(article, lieu, quantite.toString(), BigDecimal.valueOf(1 + hasard.nextInt(900000), 3).toString());
          case 2, 3 -> bouger(article, lieu, "-" + quantite, null);
          default -> asUser("SELECT transfer_stock('" + article + "', '" + lieu + "', '" + autre + "', " + quantite + ", NULL)::text");
        }
      } catch (SQLException e) {
        assertThat(e.getMessage()).contains("Stock insuffisant");
        refus++;
      }
    }
    assertThat(refus).as("la plupart des opérations passent").isLessThan(120);
    assertThat(texte("SELECT (stock_value - round((SELECT sum(qty_remaining * cost_in) FROM stock_valuation_layers l WHERE l.item_id = i.id), 2))::text FROM items i WHERE id = '" + fifo + "'"))
        .isEqualTo("0.00");
    assertThat(texte("SELECT (quantity_on_hand - (SELECT sum(qty_remaining) FROM stock_valuation_layers l WHERE l.item_id = i.id))::numeric(9,2)::text FROM items i WHERE id = '" + fifo + "'"))
        .isEqualTo("0.00");
    assertThat(texte("SELECT ((SELECT sum(stock_value) FROM items WHERE tenant_id = '" + societe + "') - " + grandLivre("311") + " - " + grandLivre("381") + ")::text")).isEqualTo("0.00");
    owner("SELECT inventory_month_end_replay('" + societe + "', CURRENT_DATE, NULL)");
  }

  private String article(String code) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name, item_type) VALUES ('" + id + "', '" + societe + "', '" + code + "', '" + code + "', 'stock')");
    return id;
  }

  private void bouger(String article, String lieu, String quantite, String cout) throws SQLException {
    asUser("SELECT create_stock_adjustment('" + article + "', '" + lieu + "', " + quantite + ", " + (cout == null ? "NULL" : cout) + ", CURRENT_DATE, 'Essai')::text");
  }

  private String lot(String code, String cout) throws SQLException {
    return asUser("SELECT import_stock_opening(CURRENT_DATE, 'b.xlsx', '[{\"item\":\"" + code + "\",\"warehouse\":\"DEP\",\"quantity\":\"4\",\"unit_cost\":\"" + cout + "\"}]'::jsonb)->>'batch_id'");
  }

  private String claims() {
    return "SELECT set_config('request.jwt.claims', '{\"sub\":\"" + utilisateur + "\",\"role\":\"authenticated\"}', false);";
  }

  private String methode(String article) {
    return texte("SELECT valuation_method FROM items WHERE id = '" + article + "'");
  }

  /** Coût unitaire et variation de valeur du dernier mouvement. */
  private String dernier(String article) {
    return texte("SELECT unit_cost::numeric(18,2) || ' ' || book_value FROM stock_movements WHERE item_id = '" + article + "' ORDER BY posting_seq DESC LIMIT 1");
  }

  private String stock(String article) {
    return texte("SELECT quantity_on_hand::text || ' ' || average_cost::numeric(18,2) || ' ' || stock_value FROM items WHERE id = '" + article + "'");
  }

  private String couches(String article) {
    return texte("SELECT sum(qty_remaining)::numeric(9,2) || ' ' || sum(qty_remaining * cost_in)::numeric(12,2) FROM stock_valuation_layers WHERE item_id = '" + article + "'");
  }

  private void concordant() throws SQLException {
    assertThat(asUser("SELECT status FROM gl_subledger_reconciliation(CURRENT_DATE) WHERE area = 'STK'")).isEqualTo("pass");
  }

  private String grandLivre(String compte) {
    return texte("SELECT coalesce(sum(l.debit - l.credit), 0)::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id"
        + " JOIN gl_accounts g ON g.id = l.account_id WHERE e.tenant_id = '" + societe + "' AND e.status IN ('posted', 'reversed') AND g.code = '" + compte + "'");
  }

  // ─── Outils ───

  private String asUser(String sql) throws SQLException {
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
