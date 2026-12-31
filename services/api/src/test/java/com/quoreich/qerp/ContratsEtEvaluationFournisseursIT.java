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
 * V653 à V655 — contrats-cadres fournisseurs (cycle de vie, avenants, prix proposé, plafonds, alertes) et note des fournisseurs.
 */
@SpringBootTest
class ContratsEtEvaluationFournisseursIT {

  private static final String DATABASE = "qerp_it_contrats_fournisseurs";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;
  private static final String ACHETEUR = "aaaaaaaa-0000-0000-0000-000000006531";
  private static final String LECTEUR = "aaaaaaaa-0000-0000-0000-000000006532";

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    owner("INSERT INTO auth.users (id) VALUES ('" + LECTEUR + "'), ('" + ACHETEUR + "') ON CONFLICT DO NOTHING;"
        + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + LECTEUR + "', '" + A + "', 'Lecteur'), ('" + ACHETEUR + "', '" + A + "', 'Acheteur') ON CONFLICT (id) DO NOTHING;"
        + "INSERT INTO procurement_settings (tenant_id) VALUES ('" + A + "') ON CONFLICT (tenant_id) DO NOTHING;"
        + "UPDATE procurement_settings SET contract_control = 'warn', approval_separation = 'author_and_editors', grni_on_receipt = false, require_pr_before_po = false WHERE tenant_id = '" + A + "'");
    PostgresFixture.grantRoles(DATABASE, ADMIN, "admin", A, ACHETEUR, "procurement_l1", A, LECTEUR, "viewer", A);
  }

  @Test
  @DisplayName("Le contrat se prépare, se soumet et s'active par une autre personne ; il est en lecture seule et invisible hors des achats")
  void cycleDeVie() throws SQLException {
    String f = fournisseur();
    String item = article();
    assertThatThrownBy(() -> enregistrer(LECTEUR, null, f, ligne(item, 100, 50), "")).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> enregistrer(ACHETEUR, null, f, ligne(item, 0, 50), "")).hasMessageContaining("prix négocié");
    assertThatThrownBy(() -> enregistrer(ACHETEUR, null, f, ligne(item, 100, 50) + "," + ligne(item, 90, 5), "")).hasMessageContaining("deux fois");
    String c = enregistrer(ACHETEUR, null, f, ligne(item, 100, 50), "");
    assertThat(texte("SELECT contract_number || ' ' || status || ' ' || version FROM purchase_contracts WHERE id = '" + c + "'")).startsWith("CTF-").endsWith("draft 1");

    assertThatThrownBy(() -> decider(ADMIN, c, true, null)).hasMessageContaining("Aucune décision");
    asUser(ACHETEUR, "SELECT purchase_contract_submit('" + c + "')::text");
    assertThatThrownBy(() -> enregistrer(ACHETEUR, c, f, ligne(item, 90, 50), "")).hasMessageContaining("attend une décision");
    assertThatThrownBy(() -> decider(ACHETEUR, c, true, null)).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> decider(ADMIN, c, false, " ")).hasMessageContaining("motif du rejet");
    decider(ADMIN, c, false, "Prix à revoir");
    enregistrer(ADMIN, c, f, "{\"id\":\"" + ligneDe(c) + "\"," + ligne(item, 95, 50).substring(1), "");
    asUser(ACHETEUR, "SELECT purchase_contract_submit('" + c + "')::text");
    assertThatThrownBy(() -> decider(ADMIN, c, true, null)).as("l'administrateur a modifié le contrat").hasMessageContaining("autre personne");
    owner("UPDATE procurement_settings SET approval_separation = 'author' WHERE tenant_id = '" + A + "'");
    decider(ADMIN, c, true, null);
    assertThat(etat(c)).isEqualTo("active");
    assertThat(texte("SELECT string_agg(event, ',' ORDER BY id) FROM purchase_contract_events WHERE contract_id = '" + c + "'")).isEqualTo("created,submitted,rejected,submitted,approved");

    assertThatThrownBy(() -> asUser(ADMIN, "UPDATE purchase_contracts SET amount_limit = 1 WHERE id = '" + c + "' RETURNING id::text")).hasMessageContaining("permission denied");
    assertThat(asUser(LECTEUR, "SELECT count(*)::text FROM purchase_contract_usage WHERE id = '" + c + "'")).as("prix négociés réservés aux achats").isEqualTo("0");
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "admin", PostgresFixture.BETA_TENANT);
    assertThat(asUser(PostgresFixture.BETA_USER, "SELECT count(*)::text FROM purchase_contract_line_usage WHERE contract_id = '" + c + "'")).isEqualTo("0");
    assertThatThrownBy(() -> asUser(PostgresFixture.BETA_USER, "SELECT purchase_contract_close('" + c + "', 'X')::text")).hasMessageContaining("introuvable");
    assertThatThrownBy(() -> asUser(ADMIN, "SELECT purchase_contract_delete('" + c + "')::text")).hasMessageContaining("brouillon");

    // Un second contrat sur le même article et la même période laisserait le prix au hasard.
    String autre = enregistrer(ACHETEUR, null, f, ligne(item, 80, 0), "");
    assertThatThrownBy(() -> asUser(ACHETEUR, "SELECT purchase_contract_submit('" + autre + "')::text")).hasMessageContaining("déjà au contrat");
  }

  @Test
  @DisplayName("Un avenant attend l'approbation : l'ancien prix s'applique jusque-là, l'ancienne version reste au journal")
  void avenant() throws SQLException {
    String f = fournisseur();
    String item = article();
    String c = actif(f, ligne(item, 100, 50), "");
    String id = "{\"id\":\"" + ligneDe(c) + "\",";
    assertThatThrownBy(() -> enregistrer(ACHETEUR, c, f, id + ligne(item, 110, 50).substring(1), "")).hasMessageContaining("motif de l'avenant");
    assertThatThrownBy(() -> enregistrer(ACHETEUR, c, f, id + ligne(item, 0, 50).substring(1), ",\"reason\":\"Hausse\"")).hasMessageContaining("prix négocié");
    assertThatThrownBy(() -> enregistrer(ACHETEUR, c, fournisseur(), id + ligne(item, 110, 50).substring(1), ",\"reason\":\"Hausse\"")).hasMessageContaining("créez un autre contrat");
    enregistrer(ACHETEUR, c, f, id + ligne(item, 110, 60).substring(1), ",\"reason\":\"Hausse du ciment\"");
    assertThat(prix(item, f, "1")).as("pas encore approuvé").isEqualTo("contract 100");
    assertThatThrownBy(() -> enregistrer(ACHETEUR, c, f, id + ligne(item, 120, 60).substring(1), ",\"reason\":\"Encore\"")).hasMessageContaining("attend déjà");
    decider(ADMIN, c, true, null);
    assertThat(prix(item, f, "1")).isEqualTo("contract 110");
    assertThat(texte("SELECT version || ' ' || (SELECT reason || ' ' || (previous->'lines'->0->>'unit_price')::numeric::int || ' ' || (previous->>'version') FROM purchase_contract_events e"
        + " WHERE e.contract_id = c.id AND event = 'amended') FROM purchase_contracts c WHERE id = '" + c + "'")).isEqualTo("2 Hausse du ciment 100 1");
    asUser(ACHETEUR, "SELECT purchase_contract_close('" + c + "', 'Fin de chantier')::text");
    assertThat(prix(item, f, "1")).as("contrat clos : plus de prix").isEqualTo("missing_price");
  }

  @Test
  @DisplayName("Le prix du contrat passe avant le catalogue, dans l'unité demandée ; la commande cite le contrat toute seule et le consomme une fois approuvée")
  void commandeSurContrat() throws SQLException {
    String f = fournisseur();
    String item = article();
    String carton = UUID.randomUUID().toString();
    owner("INSERT INTO inventory_units (id, tenant_id, code, name, precision) VALUES ('" + carton + "', '" + A + "', 'CT" + carton.substring(0, 6) + "', 'Carton', 0);"
        + "INSERT INTO item_units (tenant_id, item_id, unit_id, numerator, denominator) VALUES ('" + A + "', '" + item + "', '" + carton + "', 12, 1);"
        + "INSERT INTO supplier_items (tenant_id, supplier_id, item_id, unit_price, currency) VALUES ('" + A + "', '" + f + "', '" + item + "', 900, 'XOF')");
    assertThat(prix(item, f, "12")).isEqualTo("supplier_item 900");
    String c = actif(f, "{\"item_id\":\"" + item + "\",\"unit_id\":\"" + carton + "\",\"unit_price\":7200,\"target_quantity\":10},{\"description\":\"Transport\",\"unit_price\":5000}", ",\"amount_limit\":100000");
    assertThat(prix(item, f, "12")).isEqualTo("contract 600");
    assertThat(asUser(ACHETEUR, "SELECT resolve_item_price('" + item + "', 'purchase', '" + f + "', 'XOF', CURRENT_DATE, 1, '" + carton + "')->>'amount'")).isEqualTo("7200");
    assertThat(asUser(ACHETEUR, "SELECT resolve_item_price('" + item + "', 'purchase', '" + f + "', 'XOF', CURRENT_DATE + 800, 12)->>'source'")).as("hors période").isEqualTo("supplier_item");

    String po = commande(f, item, 60, 600, "contract");
    assertThat(texte("SELECT l.contract_id::text FROM po_lines p JOIN purchase_contract_lines l ON l.id = p.contract_line_id WHERE p.po_id = '" + po + "'")).isEqualTo(c);
    assertThat(usage(c)).isEqualTo("0 0 10");
    soumettre(po);
    assertThat(usage(c)).as("en approbation : pas encore consommé").isEqualTo("0 5 10");
    owner("SET session_replication_role = replica; UPDATE purchase_orders SET status = 'approved' WHERE id = '" + po + "'");
    assertThat(usage(c)).isEqualTo("5 0 5");
    assertThat(texte("SELECT ordered_amount || ' ' || remaining_amount || ' ' || used_pct || ' ' || state FROM purchase_contract_usage WHERE id = '" + c + "'")).isEqualTo("36000.00 64000.00 50.0 active");
    assertThat(texte("SELECT coalesce(contract_warning, '-') FROM purchase_orders WHERE id = '" + po + "'")).isEqualTo("-");
    owner("SET session_replication_role = replica; UPDATE po_lines SET quantity_closed = 24 WHERE po_id = '" + po + "'");
    assertThat(usage(c)).as("le reliquat soldé revient au contrat").isEqualTo("3 0 7");
    assertThatThrownBy(() -> enregistrer(ACHETEUR, c, f, "{\"description\":\"Transport\",\"unit_price\":5000}", ",\"reason\":\"Retrait\"")).hasMessageContaining("figure déjà sur une commande");

    // Autre fournisseur, autre devise, autre date : la ligne ne cite plus le contrat.
    String ailleurs = commande(fournisseur(), item, 12, 600, "manual");
    assertThat(texte("SELECT coalesce(contract_line_id::text, '-') FROM po_lines WHERE po_id = '" + ailleurs + "'")).isEqualTo("-");
  }

  @Test
  @DisplayName("Au-delà du contrat : averti par défaut, refusé si la société le choisit, ignoré si elle le coupe")
  void plafonds() throws SQLException {
    String f = fournisseur();
    String item = article();
    String c = actif(f, ligne(item, 100, 10), ",\"amount_limit\":900");
    String po = commande(f, item, 12, 120, "manual");
    reglage("contract_control", "'block'");
    assertThatThrownBy(() -> soumettre(po)).hasMessageContaining("Commande hors contrat").hasMessageContaining("12 unit demandés, reste 10").hasMessageContaining("1440 XOF demandés, reste 900")
        .hasMessageContaining("prix 120 au lieu de 100");
    assertThat(texte("SELECT status FROM purchase_orders WHERE id = '" + po + "'")).isEqualTo("draft");
    reglage("contract_control", "'warn'");
    soumettre(po);
    assertThat(texte("SELECT status || ' ' || contract_warning FROM purchase_orders WHERE id = '" + po + "'")).startsWith("pending_approval Hors contrat : ").contains("prix 120 au lieu de 100");
    // La première commande attend encore : elle compte déjà pour la suivante.
    String suite = commande(f, item, 1, 100, "contract");
    soumettre(suite);
    assertThat(texte("SELECT contract_warning FROM purchase_orders WHERE id = '" + suite + "'")).contains("1 unit demandés, reste 0");
    reglage("contract_control", "'off'");
    String libre = commande(f, item, 50, 100, "contract");
    soumettre(libre);
    assertThat(texte("SELECT coalesce(contract_warning, '-') FROM purchase_orders WHERE id = '" + libre + "'")).isEqualTo("-");
    assertThat(usage(c)).isEqualTo("0 63 10");
  }

  @Test
  @DisplayName("La cloche annonce la fin prochaine et le plafond presque atteint ; chaque délai se coupe")
  void alertes() throws SQLException {
    String f = fournisseur();
    String item = article();
    String c = actif(f, ligne(item, 100, 10), "");
    owner("SET session_replication_role = replica; UPDATE purchase_contracts SET valid_to = CURRENT_DATE + 20 WHERE id = '" + c + "'");
    String po = commande(f, item, 9, 100, "contract");
    assertThat(alertes(c)).isEqualTo("purchase_contract_ending");
    owner("SET session_replication_role = replica; UPDATE purchase_orders SET status = 'approved' WHERE id = '" + po + "'");
    assertThat(alertes(c)).isEqualTo("purchase_contract_ending,purchase_contract_used");
    reglage("alert_contract_days", "10");
    reglage("alert_contract_pct", "NULL");
    assertThat(alertes(c)).isNull();
    reglage("alert_contract_days", "30");
    reglage("alert_contract_pct", "90");
  }

  @Test
  @DisplayName("La note : délai, quantité, qualité et prix, poids de la société ; rien n'est inventé quand les données manquent")
  void note() throws SQLException {
    String f = fournisseur();
    String item = article();
    assertThat(note(f, "receipts || ' ' || level || ' ' || coalesce(score::text, '-') || ' ' || coalesce(quality_rate::text, '-') || ' ' || coalesce(price_rate::text, '-')")).isEqualTo("0 none - - -");
    // Une livraison complète et à l'heure, une livraison en deux fois dont la seconde en retard.
    String bonne = livrable(f, item, 10, 100, 20);
    recevoir(bonne, 10, 25);
    String lente = livrable(f, item, 10, 100, 20);
    recevoir(lente, 4, 25);
    assertThat(note(f, "level || ' ' || enough")).as("deux réceptions : trop peu").isEqualTo("none false");
    assertThat(note(f, "delay_rate::text")).as("la livraison partielle ne vaut pas livrée à l'heure").isEqualTo("50.0");
    assertThat(asUser(ADMIN, "SELECT supplier_overview('" + f + "')->'purchasing'->>'on_time_rate'")).as("la commande encore ouverte n'est pas livrée").isEqualTo("100.0");
    recevoir(lente, 6, 5);
    assertThat(asUser(ADMIN, "SELECT supplier_overview('" + f + "')->'purchasing'->>'on_time_rate'")).isEqualTo("50.0");
    assertThat(note(f, "delay_rate || ' ' || quantity_rate || ' ' || quality_rate || ' ' || score || ' ' || level")).as("(50×40 + 100×20 + 100×30) / 90").isEqualTo("50.0 100.0 100.0 78 fair");

    // Promise dans dix jours : livrée en entier elle compte déjà, livrée en partie elle attend sa date.
    String autre = fournisseur();
    recevoir(livrable(autre, item, 10, 100, -10), 10, 0);
    recevoir(livrable(autre, item, 10, 100, -10), 4, 0);
    assertThat(note(autre, "lines_due || ' ' || delay_rate || ' ' || lines_settled || ' ' || quantity_rate")).as("livraison en avance").isEqualTo("1 100.0 1 100.0");

    // Un retour ne compte que si le fournisseur en est la cause.
    retour(bonne, 1, "our_error");
    assertThat(note(f, "quality_rate::text")).isEqualTo("100.0");
    retour(bonne, 4, "defect");
    assertThat(note(f, "quality_rate || ' ' || returned_value")).isEqualTo("80.0 400.00");
    assertThatThrownBy(() -> retour(bonne, 1, "inconnue")).isInstanceOf(SQLException.class);

    owner("UPDATE procurement_settings SET score_weight_delay = 0 WHERE tenant_id = '" + A + "'");
    assertThat(note(f, "score::text")).as("critère retiré : (100×20 + 80×30) / 50").isEqualTo("88");
    owner("UPDATE procurement_settings SET score_weight_delay = 40 WHERE tenant_id = '" + A + "'");

    // Le prix facturé contre le prix commandé.
    String fac = UUID.randomUUID().toString();
    owner("SET session_replication_role = replica; INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, due_date, due_date_manual, subtotal, tax_amount, amount_paid, status, approval_status, created_by)"
        + " VALUES ('" + fac + "', '" + A + "', 'V655-" + fac.substring(0, 8) + "', '" + f + "', CURRENT_DATE, CURRENT_DATE, true, 1100, 0, 0, 'open', 'approved', '" + ADMIN + "');"
        + "INSERT INTO ap_invoice_lines (tenant_id, invoice_id, line_no, po_line_id, description, quantity, unit_price, net_amount, tax_amount) SELECT '" + A + "', '" + fac + "', 1, id, 'Ciment', 10, 110, 1100, 0"
        + " FROM po_lines WHERE po_id = '" + bonne + "'");
    assertThat(note(f, "price_rate || ' ' || invoiced_value || ' ' || overcharged_value")).isEqualTo("90.0 1000.00 100.00");

    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT purchase_supplier_opinion_add('" + f + "', 4, NULL)::text")).hasMessageContaining("Droit insuffisant");
    assertThatThrownBy(() -> asUser(LECTEUR, "SELECT score::text FROM purchase_supplier_scores()")).hasMessageContaining("Droit insuffisant");
    asUser(ACHETEUR, "SELECT purchase_supplier_opinion_add('" + f + "', 2, 'Injoignable')::text");
    asUser(ACHETEUR, "SELECT purchase_supplier_opinion_add('" + f + "', 4, 'Mieux')::text");
    asUser(ADMIN, "SELECT purchase_supplier_opinion_add('" + f + "', 5, NULL)::text");
    assertThat(note(f, "opinion || ' ' || opinions || ' ' || score")).as("le dernier avis de chacun, sans effet sur la note").isEqualTo("4.5 2 73");
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "admin", PostgresFixture.BETA_TENANT);
    assertThat(asUser(PostgresFixture.BETA_USER, "SELECT count(*)::text FROM purchase_supplier_scores('" + f + "')")).isEqualTo("0");
  }

  // ─── Outils ───
  private static String ligne(String item, int prix, int quantite) {
    return "{\"item_id\":\"" + item + "\",\"unit_price\":" + prix + (quantite > 0 ? ",\"target_quantity\":" + quantite : "") + "}";
  }

  private static String enregistrer(String user, String id, String fournisseur, String lignes, String plus) throws SQLException {
    String version = id == null ? "" : ",\"version\":" + texte("SELECT version::text FROM purchase_contracts WHERE id = '" + id + "'");
    String data = "{\"supplier_id\":\"" + fournisseur + "\",\"title\":\"Ciment de l'année\",\"currency\":\"XOF\",\"valid_from\":\"" + texte("SELECT (CURRENT_DATE - 400)::text") + "\",\"valid_to\":\""
        + texte("SELECT (CURRENT_DATE + 400)::text") + "\"" + plus + version + ",\"lines\":[" + lignes + "]}";
    return asUser(user, "SELECT purchase_contract_save(" + (id == null ? "NULL" : "'" + id + "'") + ", '" + data.replace("'", "''") + "')::text");
  }

  private static String actif(String fournisseur, String lignes, String plus) throws SQLException {
    String c = enregistrer(ACHETEUR, null, fournisseur, lignes, plus);
    asUser(ACHETEUR, "SELECT purchase_contract_submit('" + c + "')::text");
    decider(ADMIN, c, true, null);
    return c;
  }

  private static void decider(String user, String c, boolean oui, String motif) throws SQLException {
    asUser(user, "SELECT purchase_contract_decide('" + c + "', " + oui + ", " + (motif == null ? "NULL" : "'" + motif + "'") + ")::text");
  }

  private static String ligneDe(String c) {
    return texte("SELECT id::text FROM purchase_contract_lines WHERE contract_id = '" + c + "' ORDER BY line_no LIMIT 1");
  }

  private static String etat(String c) {
    return texte("SELECT state FROM purchase_contract_usage WHERE id = '" + c + "'");
  }

  private static String usage(String c) {
    return texte("SELECT trim_scale(ordered_quantity) || ' ' || trim_scale(pending_quantity) || ' ' || trim_scale(remaining_quantity) FROM purchase_contract_line_usage WHERE contract_id = '" + c + "' ORDER BY line_no LIMIT 1");
  }

  private static String prix(String item, String fournisseur, String quantite) throws SQLException {
    return asUser(ACHETEUR, "SELECT coalesce((r->>'source') || ' ' || (r->>'amount'), r->>'reason') FROM resolve_item_price('" + item + "', 'purchase', '" + fournisseur + "', 'XOF', CURRENT_DATE, " + quantite + ") r");
  }

  private static String alertes(String c) {
    return texte("SELECT string_agg(alert_type, ',' ORDER BY alert_type) FROM qerp_module_internal.purchasing_alerts('" + A + "') WHERE link LIKE '%contract=" + c + "'");
  }

  private static String note(String f, String colonnes) throws SQLException {
    return asUser(ADMIN, "SELECT " + colonnes + " FROM purchase_supplier_scores('" + f + "')");
  }

  private static void reglage(String nom, String valeur) {
    owner("UPDATE procurement_settings SET " + nom + " = " + valeur + " WHERE tenant_id = '" + A + "'");
  }

  private static String fournisseur() {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + id + "', '" + A + "', 'Fournisseur " + id.substring(0, 8) + "')");
    return id;
  }

  private static String article() {
    String id = UUID.randomUUID().toString();
    owner("INSERT INTO items (id, tenant_id, code, name) VALUES ('" + id + "', '" + A + "', 'V653-" + id.substring(0, 8) + "', 'Ciment')");
    return id;
  }

  private static String commande(String f, String item, int quantite, int prix, String source) throws SQLException {
    String po = asUser(ACHETEUR, "INSERT INTO purchase_orders (tenant_id, supplier_id, order_date, status) VALUES ('" + A + "', '" + f + "', CURRENT_DATE, 'draft') RETURNING id::text");
    asUser(ACHETEUR, "INSERT INTO po_lines (po_id, item_id, description, quantity, unit_cost, price_source) VALUES ('" + po + "', '" + item + "', 'Ciment', " + quantite + ", " + prix + ", '" + source + "') RETURNING id::text");
    return po;
  }

  private static void soumettre(String po) throws SQLException {
    asUser(ACHETEUR, "SELECT procurement_submit('PO', '" + po + "')::text");
  }

  /** Commande approuvée passée il y a deux mois, attendue il y a [attendue] jours. */
  private static String livrable(String f, String item, int quantite, int prix, int attendue) {
    String po = UUID.randomUUID().toString();
    String depot = UUID.randomUUID().toString();
    owner("INSERT INTO warehouses (id, tenant_id, code, name) VALUES ('" + depot + "', '" + A + "', 'D" + depot.substring(0, 6) + "', 'Dépôt V655');"
        + "INSERT INTO purchase_orders (id, tenant_id, supplier_id, warehouse_id, order_date, expected_date, status, created_by) VALUES ('" + po + "', '" + A + "', '" + f + "', '" + depot
        + "', CURRENT_DATE - 60, CURRENT_DATE - " + attendue + ", 'draft', '" + ADMIN + "');"
        + "INSERT INTO po_lines (po_id, item_id, description, quantity, unit_cost) VALUES ('" + po + "', '" + item + "', 'Ciment', " + quantite + ", " + prix + ");"
        + "UPDATE purchase_orders SET status = 'approved' WHERE id = '" + po + "'");
    return po;
  }

  private static void recevoir(String po, int quantite, int ilYA) {
    String gr = UUID.randomUUID().toString();
    owner("INSERT INTO goods_receipts (id, tenant_id, po_id, warehouse_id, received_by, receipt_date) SELECT '" + gr + "', '" + A + "', id, warehouse_id, '" + ADMIN + "', CURRENT_DATE - " + ilYA
        + " FROM purchase_orders WHERE id = '" + po + "';"
        + "INSERT INTO gr_lines (gr_id, po_line_id, item_id, quantity_received) SELECT '" + gr + "', id, item_id, " + quantite + " FROM po_lines WHERE po_id = '" + po + "';"
        + "UPDATE goods_receipts SET status = 'completed' WHERE id = '" + gr + "'");
  }

  private static void retour(String po, int quantite, String cause) throws SQLException {
    asUser(ADMIN, "SELECT create_supplier_return((SELECT id FROM goods_receipts WHERE po_id = '" + po + "' LIMIT 1), 'Retour', CURRENT_DATE,"
        + " jsonb_build_array(jsonb_build_object('gr_line_id', (SELECT l.id FROM gr_lines l JOIN goods_receipts g ON g.id = l.gr_id WHERE g.po_id = '" + po + "' LIMIT 1), 'quantity', " + quantite + ")),"
        + " false, NULL, NULL, '" + cause + "')::text");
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
