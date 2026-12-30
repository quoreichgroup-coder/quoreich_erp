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
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** V623 et V624 — coût rendu avant commande, vue d'ensemble d'un fournisseur, alertes d'achat et d'échéance. */
@SpringBootTest
class FicheCoutRenduAlertesAchatsIT {

  private static final String DATABASE = "qerp_it_fiche_cout_alertes";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String ACHETEUR = "aaaaaaaa-0000-0000-0000-000000006231";
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-000000006232";
  private static final JsonMapper JSON = JsonMapper.builder().build();

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  /** Un fournisseur neuf par essai : aucun essai ne voit les pièces d'un autre. */
  private String fournisseur;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    fournisseur = UUID.randomUUID().toString();
    for (String[] p : new String[][] {{ACHETEUR, "Acheteur"}, {LECTEUR, "Lecteur"}}) {
      owner("INSERT INTO auth.users (id) VALUES ('" + p[0] + "') ON CONFLICT DO NOTHING; INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + p[0] + "', '" + A + "', '" + p[1] + "') ON CONFLICT (id) DO NOTHING");
    }
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, ACHETEUR, "procurement_l1", A, LECTEUR, "viewer", A);
    owner("INSERT INTO suppliers (id, tenant_id, name, country, default_transport_mode) VALUES ('" + fournisseur + "', '" + A + "', 'F-" + fournisseur.substring(0, 8) + "', 'CN', 'sea');"
        + "INSERT INTO import_settings (tenant_id, home_country) VALUES ('" + A + "', 'BF') ON CONFLICT (tenant_id) DO UPDATE SET home_country = 'BF', estimate_follow_incoterm = true;"
        + "INSERT INTO procurement_settings (tenant_id) VALUES ('" + A + "') ON CONFLICT (tenant_id) DO NOTHING;"
        + "UPDATE procurement_settings SET alert_late_orders = true, alert_late_shipments = true, alert_missing_document_days = 7, alerts_since = '2000-01-01', followup_grace_days = 0 WHERE tenant_id = '" + A + "';"
        + "INSERT INTO ap_general_settings (tenant_id) VALUES ('" + A + "') ON CONFLICT (tenant_id) DO NOTHING;"
        + "UPDATE ap_general_settings SET alert_due_days = 3, alerts_since = '2000-01-01' WHERE tenant_id = '" + A + "';"
        + "DELETE FROM landed_cost_rules WHERE tenant_id = '" + A + "'; UPDATE attachment_categories SET is_active = false WHERE tenant_id = '" + A + "' AND code = 'V624'");
  }

  // ─── Coût rendu ───

  @Test
  @DisplayName("L'exemple du cahier : 10 000 + 1 500 + 100 + 500 + 1 400 + 200 = 13 700, et chaque total est la somme de ses lignes")
  void exempleDuCahier() throws SQLException {
    regle("FRET", "freight", "fixed", "1500");
    regle("ASSUR", "insurance", "fixed", "100");
    regle("MANUT", "handling", "fixed", "500");
    regle("DD", "customs_duty", "fixed", "1400");
    regle("TRANSIT", "transit", "fixed", "200");
    JsonNode e = estimer("[{\"description\":\"Pompe\",\"quantity\":7,\"unit_cost\":1000},{\"description\":\"Joint\",\"quantity\":3,\"unit_cost\":1000}]", "'FOB'", "'ZZ'");
    assertThat(n(e, "landed_value")).isEqualByComparingTo("13700");
    assertThat(somme(e.get("costs"), "amount").add(n(e, "goods_value"))).isEqualByComparingTo("13700");
    assertThat(somme(e.get("lines"), "landed_value")).isEqualByComparingTo("13700");
    assertThat(n(e.get("lines").get(0), "landed_unit_cost")).isEqualByComparingTo("1370");
    assertThat(e.get("supply_type").asString()).isEqualTo("import");
    // Pays sans tarif enregistré : signalé, jamais compté comme zéro droit en silence.
    assertThat(manques(e)).containsExactly("no_tariff");
  }

  @Test
  @DisplayName("Incoterm : CFR comprend le fret mais pas l'assurance, CIF les deux, DDP aussi la douane ; la société peut couper la règle")
  void incoterm() throws SQLException {
    regle("FRET", "freight", "fixed", "1500");
    regle("ASSUR", "insurance", "fixed", "100");
    String ligne = "[{\"item_id\":\"" + article("10") + "\",\"quantity\":1,\"unit_cost\":10000}]";
    assertThat(montants(estimer(ligne, "'FOB'", "'BF'"), "rule")).isEqualByComparingTo("1600");
    JsonNode cfr = estimer(ligne, "'CFR'", "'BF'");
    assertThat(montants(cfr, "rule")).isEqualByComparingTo("100");
    assertThat(n(cfr, "cif_value")).as("la valeur en douane garde l'assurance à payer").isEqualByComparingTo("10100");
    assertThat(montants(estimer(ligne, "'CIF'", "'BF'"), "rule")).isEqualByComparingTo("0");
    JsonNode ddp = estimer(ligne, "'DDP'", "'BF'");
    assertThat(n(ddp, "landed_value")).isEqualByComparingTo("10000");
    assertThat(ddp.get("costs").get(2).get("included").asBoolean()).isTrue();
    owner("UPDATE import_settings SET estimate_follow_incoterm = false WHERE tenant_id = '" + A + "'");
    assertThat(montants(estimer(ligne, "'CIF'", "'BF'"), "rule")).isEqualByComparingTo("1600");
  }

  @Test
  @DisplayName("Droits par catégorie TEC : même montant que le dossier d'import ; deux catégories séparées ; une règle ne double pas un droit")
  void droits() throws SQLException {
    regle("FRET", "freight", "percent", "10");
    regle("ASSUR", "insurance", "percent", "1");
    String dix = article("10");
    String vingt = article("20");
    JsonNode e = estimer("[{\"item_id\":\"" + dix + "\",\"quantity\":3,\"unit_cost\":3333.33}]", "'FOB'", "'BF'");
    // Le dossier ouvert depuis la même commande, avec les mêmes règles, donne les mêmes frais et les mêmes droits.
    String po = commande("draft", "CURRENT_DATE + 30", dix, "3", "3333.33");
    String dossier = asUser(ADMIN, "SELECT create_import_file_from_po('" + po + "')::text");
    asUser(ADMIN, "SELECT apply_landed_cost_rules('" + dossier + "')::text");
    assertThat(montants(e, "rule")).isEqualByComparingTo(texte("SELECT sum(amount) FROM import_file_costs WHERE import_file_id = '" + dossier + "'"));
    String cif = texte("SELECT round((SELECT sum(total) FROM po_lines WHERE po_id = '" + po + "') + (SELECT sum(amount) FROM import_file_costs WHERE import_file_id = '" + dossier + "'))");
    assertThat(montants(e, "tariff")).isEqualByComparingTo(asUser(ADMIN, "SELECT sum(amount)::text FROM customs_estimate('BF', 10, " + cif + ")"));
    assertThat(n(e, "recoverable_tax")).isEqualByComparingTo(asUser(ADMIN, "SELECT sum(amount)::text FROM customs_estimate('BF', 10, " + cif + ") WHERE NOT capitalize"));
    assertThat(somme(e.get("lines"), "landed_value")).isEqualByComparingTo(n(e, "landed_value"));
    assertThat(manques(e)).isEmpty();

    JsonNode deux = estimer("[{\"item_id\":\"" + dix + "\",\"quantity\":1,\"unit_cost\":10000},{\"item_id\":\"" + vingt + "\",\"quantity\":1,\"unit_cost\":10000},{\"description\":\"Libre\",\"quantity\":1,\"unit_cost\":500}]", "'FOB'", "'BF'");
    assertThat(droit(deux, "10")).isEqualByComparingTo("1110");
    assertThat(droit(deux, "20")).isEqualByComparingTo("2220");
    assertThat(manques(deux)).as("une ligne non classée rend l'estimation incomplète").containsExactly("unclassified");
    assertThat(somme(deux.get("lines"), "landed_value")).isEqualByComparingTo(n(deux, "landed_value"));

    regle("DD", "customs_duty", "percent", "5");
    JsonNode regle = estimer("[{\"item_id\":\"" + dix + "\",\"quantity\":1,\"unit_cost\":10000}]", "'FOB'", "'BF'");
    assertThat(java.util.stream.StreamSupport.stream(regle.get("costs").spliterator(), false).filter(c -> c.get("code").asString().equals("DD")).count()).isEqualTo(1);
  }

  @Test
  @DisplayName("Devise au cours du jour, cours absent, prix nul, poids absent : signalés sans erreur ni division par zéro")
  void manquesSignales() throws SQLException {
    regle("FRET", "freight", "fixed", "1000");
    owner("UPDATE landed_cost_types SET allocation_basis = 'weight' WHERE tenant_id = '" + A + "' AND code = 'FRET'");
    try {
      String lignes = "[{\"item_id\":\"" + article("10") + "\",\"quantity\":2,\"unit_cost\":10}]";
      JsonNode eur = lire(asUser(ACHETEUR, "SELECT landed_cost_estimate('" + fournisseur + "', '" + lignes + "', 'EUR', NULL, CURRENT_DATE, NULL, 'FOB', 'BF')::text"));
      assertThat(n(eur, "goods_value")).isEqualByComparingTo("13119.14");
      assertThat(manques(eur)).containsExactly("basis_weight");
      String pese = article("10");
      owner("UPDATE items SET weight_kg = 2 WHERE id = '" + pese + "'");
      JsonNode partiel = estimer("[{\"item_id\":\"" + pese + "\",\"quantity\":1,\"unit_cost\":10},{\"item_id\":\"" + article("10") + "\",\"quantity\":1,\"unit_cost\":10}]", "'FOB'", "'BF'");
      assertThat(manques(partiel)).as("un seul article sans poids suffit à fausser la répartition").containsExactly("basis_weight");
      JsonNode sansCours = lire(asUser(ACHETEUR, "SELECT landed_cost_estimate('" + fournisseur + "', '" + lignes + "', 'JPY', NULL, '2001-01-01')::text"));
      assertThat(manques(sansCours)).containsExactly("no_rate");
      assertThat(sansCours.get("landed_value")).isNull();
      JsonNode gratuit = estimer("[{\"item_id\":\"" + article("10") + "\",\"quantity\":2,\"unit_cost\":0}]", "'FOB'", "'BF'");
      assertThat(manques(gratuit)).contains("zero_price");
      assertThat(n(gratuit, "landed_value")).as("un prix nul est permis : les frais restent dus").isGreaterThanOrEqualTo(new BigDecimal("1000"));
    } finally {
      owner("UPDATE landed_cost_types SET allocation_basis = 'value' WHERE tenant_id = '" + A + "' AND code = 'FRET'");
    }
  }

  @Test
  @DisplayName("Coût rendu : droit d'achat exigé, rien d'une autre société")
  void accesCoutRendu() throws SQLException {
    String appel = "SELECT landed_cost_estimate('" + fournisseur + "', '[{\"description\":\"x\",\"quantity\":1,\"unit_cost\":1}]')::text";
    assertThat(asUser(ACHETEUR, appel)).contains("goods_value");
    assertThatThrownBy(() -> asUser(LECTEUR, appel)).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> asUser(PostgresFixture.BETA_USER, appel)).isInstanceOf(SQLException.class);
    String ailleurs = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name, customs_tec) VALUES ('" + ailleurs + "', '" + PostgresFixture.BETA_TENANT + "', 'B" + ailleurs.substring(0, 8) + "', 'Secret Beta', 10)");
    JsonNode e = estimer("[{\"item_id\":\"" + ailleurs + "\",\"description\":\"Ma ligne\",\"quantity\":1,\"unit_cost\":1}]", "'FOB'", "'BF'");
    assertThat(e.toString()).contains("Ma ligne").doesNotContain("Secret Beta");
  }

  // ─── Fiche fournisseur ───

  @Test
  @DisplayName("Fiche : soldes égaux à la balance âgée, commandes, dossiers et règlements ; une partie sans droit est vide, pas à zéro")
  void fiche() throws SQLException {
    String facture = facture("CURRENT_DATE - 5", "1000");
    facture("CURRENT_DATE + 20", "500");
    asUser(ADMIN, "SELECT record_settlement('ap', '" + fournisseur + "', CURRENT_DATE, 'cash', 'R1', '[{\"invoice_id\":\"" + facture + "\",\"amount\":400}]'::jsonb)::text");
    commande("approved", "CURRENT_DATE - 2", article("10"), "4", "100");

    JsonNode f = lire(asUser(ADMIN, "SELECT supplier_overview('" + fournisseur + "')::text"));
    JsonNode dettes = f.get("payables");
    assertThat(n(dettes, "invoices_due")).isEqualByComparingTo("1100")
        .isEqualByComparingTo(asUser(ADMIN, "SELECT sum(outstanding)::text FROM ap_aging_at(CURRENT_DATE) WHERE supplier_id = '" + fournisseur + "'"));
    assertThat(n(dettes, "overdue")).isEqualByComparingTo("600");
    assertThat(n(dettes, "net_balance")).isEqualByComparingTo("1100");
    assertThat(dettes.get("invoices")).hasSize(2);
    assertThat(dettes.get("payments")).hasSize(1);
    JsonNode achats = f.get("purchasing");
    assertThat(achats.get("late_orders").asInt()).isEqualTo(1);
    assertThat(n(achats, "open_value")).isEqualByComparingTo("400");
    assertThat(achats.get("orders").get(0).get("followup_state").asString()).isEqualTo("late");

    JsonNode acheteur = lire(asUser(ACHETEUR, "SELECT supplier_overview('" + fournisseur + "')::text"));
    assertThat(acheteur.get("payables").isNull()).isTrue();
    assertThat(acheteur.get("purchasing").isNull()).isFalse();
    JsonNode lecteur = lire(asUser(LECTEUR, "SELECT supplier_overview('" + fournisseur + "')::text"));
    assertThat(lecteur.get("payables").isNull() && lecteur.get("purchasing").isNull()).isTrue();
    assertThatThrownBy(() -> asUser(PostgresFixture.BETA_USER, "SELECT supplier_overview('" + fournisseur + "')::text")).hasMessageContaining("introuvable");
  }

  // ─── Alertes ───

  @Test
  @DisplayName("Commande en retard : une alerte par commande, même pour la même date ; fermée à la livraison ; résolue à la main, elle le reste")
  void commandesEnRetard() throws SQLException {
    String article = article("10");
    String premiere = commande("approved", "CURRENT_DATE - 2", article, "4", "100");
    commande("approved", "CURRENT_DATE", article, "4", "100");
    passage();
    assertThat(ouvertes("purchase_order_late")).isEqualTo("1");
    assertThat(texte("SELECT link FROM erp_alerts WHERE source_key LIKE 'purchase-order-late:" + premiere + "%'")).isEqualTo("/procurement/transactions?tab=po&po=" + premiere);
    asUser(ADMIN, "SELECT resolve_erp_alert((SELECT id FROM erp_alerts WHERE source_key LIKE 'purchase-order-late:" + premiere + "%'))::text");
    String seconde = commande("approved", "CURRENT_DATE - 2", article, "4", "100");
    passage();
    assertThat(ouvertes("purchase_order_late")).as("la seconde alerte, la première reste résolue").isEqualTo("1");
    // Nouvelle date promise, dépassée à son tour : nouvelle alerte.
    owner("UPDATE purchase_orders SET supplier_confirmed_date = CURRENT_DATE - 1 WHERE id = '" + premiere + "'");
    passage();
    assertThat(ouvertes("purchase_order_late")).isEqualTo("2");
    recevoir(seconde, "4");
    passage();
    assertThat(ouvertes("purchase_order_late")).isEqualTo("1");
    owner("UPDATE procurement_settings SET followup_grace_days = 5 WHERE tenant_id = '" + A + "'");
    passage();
    assertThat(ouvertes("purchase_order_late")).as("dans la tolérance de la société").isEqualTo("0");
    owner("UPDATE procurement_settings SET followup_grace_days = 0, alerts_since = CURRENT_DATE WHERE tenant_id = '" + A + "'");
    passage();
    assertThat(ouvertes("purchase_order_late")).as("retard antérieur à la mise en service").isEqualTo("0");
  }

  @Test
  @DisplayName("Pièce obligatoire : annoncée avant l'arrivée, texte à jour, fermée au dépôt ; même règle que le blocage au dédouanement")
  void piecesManquantes() throws SQLException {
    owner("INSERT INTO attachment_categories (tenant_id, code, label, doc_types, required_for) VALUES ('" + A + "', 'V624', 'Certificat d''origine', ARRAY['import_file'], ARRAY['import_file'])");
    String categorie = texte("SELECT id FROM attachment_categories WHERE tenant_id = '" + A + "' AND code = 'V624'");
    String dossier = dossier("CURRENT_DATE + 20");
    passage();
    assertThat(ouvertes("purchase_document_missing")).as("trop tôt").isEqualTo("0");
    owner("UPDATE import_files SET eta = CURRENT_DATE + 6 WHERE id = '" + dossier + "'");
    passage();
    assertThat(texte("SELECT message FROM erp_alerts WHERE source_key = 'purchase-document-missing:" + dossier + "' AND NOT is_resolved")).contains("Certificat d'origine");
    owner("UPDATE attachment_categories SET label = 'Certificat EUR.1' WHERE id = '" + categorie + "'");
    owner("UPDATE erp_alerts SET read_at = now() WHERE source_key = 'purchase-document-missing:" + dossier + "'");
    passage();
    assertThat(texte("SELECT message || (read_at IS NOT NULL) FROM erp_alerts WHERE source_key = 'purchase-document-missing:" + dossier + "'")).as("texte à jour, sans prévenir de nouveau").contains("EUR.1").endsWith("true");
    assertThatThrownBy(() -> owner("UPDATE import_files SET status = 'cleared' WHERE id = '" + dossier + "'")).hasMessageContaining("Certificat EUR.1");
    owner("INSERT INTO document_attachments (tenant_id, doc_type, doc_id, category_id, file_name, mime_type, size_bytes, storage_path, uploaded_by) VALUES ('" + A + "', 'import_file', '" + dossier + "', '"
        + categorie + "', 'eur1.pdf', 'application/pdf', 10, '" + A + "/import_file/" + dossier + "/eur1.pdf', '" + ADMIN + "')");
    passage();
    assertThat(ouvertes("purchase_document_missing")).isEqualTo("0");
    owner("UPDATE import_files SET status = 'cleared' WHERE id = '" + dossier + "'");
    assertThat(lire(asUser(ADMIN, "SELECT supplier_overview('" + fournisseur + "')::text")).get("documents").get("total").asInt()).isEqualTo(1);
  }

  @Test
  @DisplayName("Expédition : arrivée repoussée, puis dépassée, puis enregistrée")
  void expeditions() throws SQLException {
    String dossier = dossier("CURRENT_DATE + 5");
    owner("UPDATE import_files SET initial_eta = CURRENT_DATE + 5, eta = CURRENT_DATE + 9 WHERE id = '" + dossier + "'");
    passage();
    assertThat(ouvertes("purchase_shipment_delayed")).isEqualTo("1");
    owner("UPDATE import_files SET eta = CURRENT_DATE - 1 WHERE id = '" + dossier + "'");
    passage();
    assertThat(ouvertes("purchase_shipment_delayed") + ouvertes("purchase_shipment_late")).isEqualTo("01");
    owner("UPDATE import_files SET arrival_date = CURRENT_DATE, status = 'arrived' WHERE id = '" + dossier + "'");
    passage();
    assertThat(ouvertes("purchase_shipment_late")).isEqualTo("0");
  }

  @Test
  @DisplayName("Facture : à payer puis échue, d'accord avec la balance âgée, fermée au règlement ; délai vide ou module inactif = silence")
  void echeances() throws SQLException {
    String facture = facture("CURRENT_DATE + 2", "1000");
    facture("CURRENT_DATE + 10", "1000");
    passage();
    assertThat(ouvertes("ap_invoice_due")).isEqualTo("1");
    // La personne sans droit fournisseurs ne voit pas l'alerte ; l'autre société non plus.
    String vues = "SELECT count(*)::text FROM erp_alerts WHERE source_key LIKE 'purchase-invoice-%" + facture + "%'";
    assertThat(asUser(ADMIN, vues) + asUser(ACHETEUR, vues) + asUser(PostgresFixture.BETA_USER, vues)).isEqualTo("100");
    owner("SET session_replication_role = replica; UPDATE ap_invoices SET due_date = CURRENT_DATE - 1 WHERE id = '" + facture + "'; SET session_replication_role = DEFAULT");
    passage();
    assertThat(ouvertes("ap_invoice_due") + ouvertes("ap_invoice_overdue")).isEqualTo("01");
    assertThat(asUser(ADMIN, "SELECT string_agg(document_id::text, ',') FROM ap_aging_at(CURRENT_DATE) WHERE supplier_id = '" + fournisseur + "' AND due_date < CURRENT_DATE")).isEqualTo(facture);
    owner("UPDATE ap_general_settings SET alert_due_days = NULL WHERE tenant_id = '" + A + "'");
    passage();
    assertThat(ouvertes("ap_invoice_overdue")).isEqualTo("0");
    owner("UPDATE ap_general_settings SET alert_due_days = 0 WHERE tenant_id = '" + A + "'");
    passage();
    assertThat(ouvertes("ap_invoice_overdue")).as("fermée par le système, elle revient").isEqualTo("1");
    asUser(ADMIN, "SELECT record_settlement('ap', '" + fournisseur + "', CURRENT_DATE, 'cash', 'R2', '[{\"invoice_id\":\"" + facture + "\",\"amount\":1000}]'::jsonb)::text");
    passage();
    assertThat(ouvertes("ap_invoice_overdue")).isEqualTo("0");
  }

  @Test
  @DisplayName("Le passage est réservé au serveur ; une société dont le module est inactif garde ses alertes fermées")
  void passageReserve() throws SQLException {
    assertThat(texte("SELECT has_function_privilege('authenticated', 'qerp_jobs.purchasing_alert_tick()', 'EXECUTE')::text || has_function_privilege('anon', 'qerp_jobs.purchasing_alert_tick()', 'EXECUTE')"
        + " || has_function_privilege('qerp_api', 'qerp_jobs.purchasing_alert_tick()', 'EXECUTE')")).isEqualTo("falsefalsetrue");
    commande("approved", "CURRENT_DATE - 2", article("10"), "4", "100");
    passage();
    assertThat(ouvertes("purchase_order_late")).isEqualTo("1");
    String etat = "SET session_replication_role = replica; UPDATE tenant_modules SET status = '%s' WHERE tenant_id = '" + A + "' AND module_name = 'Procurement'; SET session_replication_role = DEFAULT";
    owner(etat.formatted("inactive"));
    try {
      passage();
      assertThat(ouvertes("purchase_order_late")).isEqualTo("0");
    } finally {
      owner(etat.formatted("active"));
    }
  }

  // ─── Outils ───

  private JsonNode estimer(String lignes, String incoterm, String pays) throws SQLException {
    return lire(asUser(ACHETEUR, "SELECT landed_cost_estimate('" + fournisseur + "', '" + lignes + "', NULL, NULL, CURRENT_DATE, NULL, " + incoterm + ", " + pays + ")::text"));
  }

  private static JsonNode lire(String json) {
    return JSON.readTree(json);
  }

  private static BigDecimal n(JsonNode node, String champ) {
    return node.get(champ).decimalValue();
  }

  private static BigDecimal somme(JsonNode liste, String champ) {
    BigDecimal total = BigDecimal.ZERO;
    for (JsonNode x : liste) total = total.add(n(x, champ));
    return total;
  }

  private static BigDecimal montants(JsonNode e, String source) {
    BigDecimal total = BigDecimal.ZERO;
    for (JsonNode c : e.get("costs")) if (c.get("source").asString().equals(source)) total = total.add(n(c, "amount"));
    return total;
  }

  private static BigDecimal droit(JsonNode e, String tec) {
    for (JsonNode c : e.get("costs")) if (c.get("code").asString().equals("DD") && !c.get("tec").isNull() && n(c, "tec").compareTo(new BigDecimal(tec)) == 0) return n(c, "amount");
    throw new IllegalStateException("droit de douane absent : " + tec);
  }

  private static java.util.List<String> manques(JsonNode e) {
    java.util.List<String> codes = new java.util.ArrayList<>();
    for (JsonNode g : e.get("gaps")) codes.add(g.get("code").asString());
    return codes;
  }

  private static void regle(String code, String categorie, String methode, String valeur) {
    owner("INSERT INTO landed_cost_types (tenant_id, code, label, category) VALUES ('" + A + "', '" + code + "', '" + code + "', '" + categorie + "') ON CONFLICT (tenant_id, code) DO NOTHING;"
        + "INSERT INTO landed_cost_rules (tenant_id, cost_type_id, method, value) SELECT '" + A + "', id, '" + methode + "', " + valeur + " FROM landed_cost_types WHERE tenant_id = '" + A + "' AND code = '" + code + "'");
  }

  private static String article(String tec) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name, customs_tec) VALUES ('" + id + "', '" + A + "', 'V623-" + id.substring(0, 8) + "', 'Article " + tec + "', " + tec + ")");
    return id;
  }

  private String commande(String statut, String promise, String article, String quantite, String prix) {
    String po = UUID.randomUUID().toString();
    owner("INSERT INTO purchase_orders (id, tenant_id, supplier_id, order_date, expected_date, incoterm, status, created_by) VALUES ('" + po + "', '" + A + "', '" + fournisseur + "', CURRENT_DATE - 10, " + promise + ", 'FOB', 'draft', '" + ADMIN + "');"
        + "INSERT INTO po_lines (po_id, item_id, description, quantity, unit_cost) VALUES ('" + po + "', '" + article + "', 'Article', " + quantite + ", " + prix + ");"
        + "UPDATE purchase_orders SET supply_type = 'local', status = '" + statut + "' WHERE id = '" + po + "'");
    return po;
  }

  private static void recevoir(String po, String quantite) {
    String gr = UUID.randomUUID().toString();
    String depot = UUID.randomUUID().toString();
    owner("INSERT INTO warehouses (id, tenant_id, code, name) VALUES ('" + depot + "', '" + A + "', 'D" + depot.substring(0, 6) + "', 'Dépôt V624');"
        + "INSERT INTO goods_receipts (id, tenant_id, po_id, warehouse_id, received_by) VALUES ('" + gr + "', '" + A + "', '" + po + "', '" + depot + "', '" + ADMIN + "');"
        + "INSERT INTO gr_lines (gr_id, po_line_id, item_id, quantity_received) SELECT '" + gr + "', id, item_id, " + quantite + " FROM po_lines WHERE po_id = '" + po + "';"
        + "UPDATE goods_receipts SET status = 'completed' WHERE id = '" + gr + "'");
  }

  private String dossier(String eta) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO import_files (id, tenant_id, supplier_id, eta, created_by) VALUES ('" + id + "', '" + A + "', '" + fournisseur + "', " + eta + ", '" + ADMIN + "')");
    return id;
  }

  private String facture(String echeance, String montant) {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, amount_paid, status, approval_status, created_by) VALUES ('" + id + "', '" + A
        + "', 'FF-" + id.substring(0, 8) + "', '" + fournisseur + "', CURRENT_DATE - 30, " + echeance + ", " + montant + ", 0, 0, 'open', 'approved', '" + ADMIN + "')");
    return id;
  }

  private static void passage() throws SQLException {
    texte("SELECT count(*) FROM qerp_jobs.purchasing_alert_tick()");
  }

  /** Alertes encore ouvertes de ce type, pour le fournisseur de l'essai (nom ou numéro de ses pièces). */
  private String ouvertes(String type) {
    return texte("SELECT count(*) FROM erp_alerts a WHERE a.alert_type = '" + type + "' AND NOT a.is_resolved AND EXISTS (SELECT 1 FROM (SELECT id FROM purchase_orders WHERE supplier_id = '" + fournisseur
        + "' UNION ALL SELECT id FROM import_files WHERE supplier_id = '" + fournisseur + "' UNION ALL SELECT id FROM ap_invoices WHERE supplier_id = '" + fournisseur + "') d WHERE a.source_key LIKE '%' || d.id || '%')");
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
