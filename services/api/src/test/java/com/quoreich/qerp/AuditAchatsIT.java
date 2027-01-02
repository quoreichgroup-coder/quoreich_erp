package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Savepoint;
import java.sql.Statement;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Audit du lot Achats (V814) : un test par défaut corrigé. Chaque scénario se joue dans une transaction annulée, sous le
 * rôle « authenticated » (RLS et gardes actives), avec un auteur et un approbateur distincts.
 */
@SpringBootTest
@AutoConfigureMockMvc
class AuditAchatsIT {

  private static final String DATABASE = "qerp_it_audit_achats";
  private static final String T = PostgresFixture.ALPHA_TENANT;
  private static final String AUTEUR = PostgresFixture.ALPHA_USER;
  private static final String TIERS = "aaaaaaaa-0000-0000-0000-000000081401";
  private static final String FOURNISSEUR = "50814000-0000-0000-0000-000000000001";
  private static final String AUTRE_FOURNISSEUR = "50814000-0000-0000-0000-000000000002";

  /** Pièces repérées par une clé : po('P', …) crée P et ses lignes P1, P2 ; gr('R', …) crée R et R_1 ; inv('F', …) crée F. */
  private static final String BANQUE_USD = "b0814000-0000-0000-0000-000000000001";
  private static final String OUTILS = """
      CREATE TEMP TABLE x (k text PRIMARY KEY, id uuid) ON COMMIT DROP;
      GRANT ALL ON x TO PUBLIC;
      CREATE FUNCTION pg_temp.act(u text) RETURNS void LANGUAGE sql AS $$
        SELECT set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true) $$;
      CREATE FUNCTION pg_temp.g(_k text) RETURNS uuid LANGUAGE sql AS $$ SELECT id FROM x WHERE k = _k $$;
      CREATE FUNCTION pg_temp.po(_k text, _lines jsonb, _cur text DEFAULT NULL, _rate numeric DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
      DECLARE _id uuid; r record;
      BEGIN
        INSERT INTO purchase_orders (tenant_id, supplier_id, order_date, created_by, currency, exchange_rate, po_number)
        VALUES ('{T}', '{F}', '2026-12-10', '{A}', _cur, _rate, 'T-' || _k) RETURNING id INTO _id;
        INSERT INTO x VALUES (_k, _id);
        FOR r IN SELECT * FROM jsonb_array_elements(_lines) WITH ORDINALITY e(l, n) LOOP
          WITH i AS (INSERT INTO po_lines (po_id, description, quantity, unit_cost) VALUES (_id, 'Ligne ' || r.n, (r.l->>'q')::numeric, (r.l->>'p')::numeric) RETURNING id)
          INSERT INTO x SELECT _k || r.n, id FROM i;
        END LOOP;
        PERFORM procurement_submit('PO', _id);
        PERFORM pg_temp.act('{B}');
        FOR r IN SELECT id FROM procurement_approvals WHERE doc_id = _id AND status = 'pending' ORDER BY level_order LOOP
          PERFORM approve_procurement_step(r.id, NULL);
        END LOOP;
        PERFORM pg_temp.act('{A}');
      END $$;
      CREATE FUNCTION pg_temp.gr(_k text, _po text, _lines jsonb, _d date) RETURNS void LANGUAGE plpgsql AS $$
      DECLARE _id uuid; r record;
      BEGIN
        INSERT INTO goods_receipts (tenant_id, gr_number, po_id, receipt_date, received_by) VALUES ('{T}', 'G-' || _k, pg_temp.g(_po), _d, auth.uid()) RETURNING id INTO _id;
        INSERT INTO x VALUES (_k, _id);
        FOR r IN SELECT * FROM jsonb_array_elements(_lines) WITH ORDINALITY e(l, n) LOOP
          WITH i AS (INSERT INTO gr_lines (gr_id, po_line_id, quantity_received) VALUES (_id, pg_temp.g(r.l->>'pl'), (r.l->>'q')::numeric) RETURNING id)
          INSERT INTO x SELECT _k || '_' || r.n, id FROM i;
        END LOOP;
        UPDATE goods_receipts SET status = 'completed' WHERE id = _id;
      END $$;
      CREATE FUNCTION pg_temp.app(_id uuid) RETURNS void LANGUAGE plpgsql AS $$
      DECLARE r record;
      BEGIN
        PERFORM ap_invoice_submit(_id);
        PERFORM pg_temp.act('{B}');
        FOR r IN SELECT id FROM ap_invoice_approvals WHERE invoice_id = _id AND status = 'pending' ORDER BY level_order LOOP
          PERFORM ap_invoice_decide(r.id, true, NULL);
        END LOOP;
        PERFORM pg_temp.act('{A}');
      END $$;
      CREATE FUNCTION pg_temp.inv(_k text, _po text, _lines jsonb, _d date, _sub numeric DEFAULT 0, _cur text DEFAULT NULL, _rate numeric DEFAULT NULL,
        _appr boolean DEFAULT true) RETURNS void LANGUAGE plpgsql AS $$
      DECLARE _id uuid; r record;
      BEGIN
        INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, created_by, po_id, currency, exchange_rate)
        VALUES ('{T}', 'F-' || _k, '{F}', _d, _d + 30, _sub, auth.uid(), pg_temp.g(_po), _cur, _rate) RETURNING id INTO _id;
        INSERT INTO x VALUES (_k, _id);
        FOR r IN SELECT * FROM jsonb_array_elements(_lines) WITH ORDINALITY e(l, n) LOOP
          INSERT INTO ap_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price, fx_unit_price, po_line_id)
          VALUES ('{T}', _id, r.n, 'Ligne', (r.l->>'q')::numeric, (r.l->>'p')::numeric, CASE WHEN _cur IS NOT NULL THEN (r.l->>'p')::numeric END, pg_temp.g(r.l->>'pl'));
        END LOOP;
        IF _appr THEN PERFORM pg_temp.app(_id); END IF;
      END $$;
      """;

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, T);
    PostgresFixture.grantRoles(DATABASE, AUTEUR, "admin", T);
  }

  private static final class Essai implements AutoCloseable {
    private final Connection c;

    /** @param engagement réceptions engagées au 408 */
    Essai(boolean engagement) throws SQLException {
      c = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
      c.setAutoCommit(false);
      sql("INSERT INTO auth.users (id) VALUES ('" + TIERS + "') ON CONFLICT DO NOTHING;"
          + "INSERT INTO profiles (id, tenant_id, full_name) VALUES ('" + TIERS + "', '" + T + "', 'Moussa Traoré') ON CONFLICT (id) DO UPDATE SET tenant_id = excluded.tenant_id;"
          + "INSERT INTO user_role_assignments (user_id, role_id, tenant_id) SELECT '" + TIERS + "', id, tenant_id FROM erp_roles WHERE tenant_id = '" + T
          + "' AND code = 'admin' ON CONFLICT DO NOTHING;"
          + "INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + FOURNISSEUR + "', '" + T + "', 'Comptoir des pompes'), ('" + AUTRE_FOURNISSEUR + "', '" + T + "', 'Sahel Matériaux');"
          + "INSERT INTO procurement_settings (tenant_id) VALUES ('" + T + "') ON CONFLICT (tenant_id) DO NOTHING;"
          + "UPDATE procurement_settings SET require_pr_before_po = false, require_gr_before_ap = true, grni_on_receipt = " + engagement
          + ", three_way_tolerance_pct = 2, three_way_tolerance_amount = 5000 WHERE tenant_id = '" + T + "';"
          + "INSERT INTO ap_general_settings (tenant_id) VALUES ('" + T + "') ON CONFLICT (tenant_id) DO NOTHING;"
          + "UPDATE ap_general_settings SET three_way_match = true WHERE tenant_id = '" + T + "'");
      sql(OUTILS.replace("{T}", T).replace("{F}", FOURNISSEUR).replace("{A}", AUTEUR).replace("{B}", TIERS));
      sql("SET LOCAL ROLE authenticated");
      agir(AUTEUR);
    }

    void agir(String user) throws SQLException {
      sql("SELECT pg_temp.act('" + user + "')");
    }

    /** Réglage ou donnée de base posés par le propriétaire, puis retour au rôle de l'application. */
    void proprietaire(String s) throws SQLException {
      sql("RESET ROLE;" + s + ";SET LOCAL ROLE authenticated");
    }

    void sql(String s) throws SQLException {
      try (Statement st = c.createStatement()) {
        st.execute(s);
      }
    }

    String val(String s) throws SQLException {
      try (Statement st = c.createStatement(); ResultSet rs = st.executeQuery(s)) {
        return rs.next() ? rs.getString(1) : null;
      }
    }

    void refus(String s, String motif) throws SQLException {
      Savepoint p = c.setSavepoint();
      assertThatThrownBy(() -> sql(s)).hasMessageContaining(motif);
      c.rollback(p);
    }

    void commande(String k, String lignes) throws SQLException {
      sql("SELECT pg_temp.po('" + k + "', '" + lignes + "')");
    }

    void reception(String k, String po, String lignes, String jour) throws SQLException {
      sql("SELECT pg_temp.gr('" + k + "', '" + po + "', '" + lignes + "', '" + jour + "')");
    }

    static String facture(String k, String po, String lignes, String jour) {
      return "SELECT pg_temp.inv('" + k + "', '" + po + "', '" + lignes + "', '" + jour + "')";
    }

    static String factureEnTete(String k, String po, int montant, String jour) {
      return "SELECT pg_temp.inv('" + k + "', '" + po + "', '[]', '" + jour + "', " + montant + ")";
    }

    void retour(String k, String reception, int quantite, boolean remplacement, String facture) throws SQLException {
      sql("INSERT INTO x SELECT '" + k + "', create_supplier_return(pg_temp.g('" + reception + "'), 'Défaut', '2026-12-14', jsonb_build_array(jsonb_build_object('gr_line_id', pg_temp.g('"
          + reception + "_1'), 'quantity', " + quantite + ")), " + remplacement + (facture == null ? "" : ", pg_temp.g('" + facture + "')") + ")");
    }

    /** Mouvement net (débit moins crédit) d'un rôle comptable pendant l'essai. */
    String solde(String role) throws SQLException {
      return val("SELECT COALESCE(sum(l.debit - l.credit), 0)::bigint::text FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id"
          + " JOIN tenant_posting_accounts p ON p.tenant_id = e.tenant_id AND p.gl_account_id = l.account_id WHERE e.tenant_id = '" + T
          + "' AND e.created_at >= now() AND e.status IN ('posted', 'reversed') AND p.role_code = '" + role + "'");
    }

    /** Chaque écriture de l'essai est équilibrée. */
    void equilibre() throws SQLException {
      assertThat(val("SELECT count(*)::text FROM (SELECT e.id FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.tenant_id = '" + T
          + "' AND e.created_at >= now() GROUP BY e.id HAVING sum(l.debit) <> sum(l.credit)) d")).isEqualTo("0");
    }

    String statutDemande() throws SQLException {
      return val("SELECT status || ' ' || (po_id IS NOT NULL) FROM purchase_requisitions WHERE id = pg_temp.g('PR')");
    }

    /** Demande à deux lignes, approuvée par le tiers. */
    void demande() throws SQLException {
      sql("WITH i AS (INSERT INTO purchase_requisitions (tenant_id, pr_number, requested_by, status) VALUES ('" + T + "', 'DA-AUDIT', '" + AUTEUR + "', 'draft') RETURNING id)"
          + " INSERT INTO x SELECT 'PR', id FROM i;"
          + "INSERT INTO requisition_lines (requisition_id, description, quantity, estimated_unit_cost) VALUES (pg_temp.g('PR'), 'Ciment', 10, 1000), (pg_temp.g('PR'), 'Sable', 5, 2000);"
          + "SELECT procurement_submit('PR', pg_temp.g('PR'))");
      agir(TIERS);
      sql("DO $$ DECLARE r record; BEGIN FOR r IN SELECT id FROM procurement_approvals WHERE doc_id = pg_temp.g('PR') AND status = 'pending' ORDER BY level_order LOOP"
          + " PERFORM approve_procurement_step(r.id, NULL); END LOOP; END $$");
      agir(AUTEUR);
    }

    /** Demande de prix attribuée à deux fournisseurs : deux commandes en brouillon, DP1 et DP2. */
    void attributionADeux() throws SQLException {
      demande();
      sql("INSERT INTO x SELECT 'RFQ', create_rfq('Matériaux', pg_temp.g('PR'), NULL, ARRAY['" + FOURNISSEUR + "'::uuid, '" + AUTRE_FOURNISSEUR + "'::uuid]);"
          + "SELECT rfq_send(pg_temp.g('RFQ'));"
          + cotation(FOURNISSEUR, 900, 2500) + cotation(AUTRE_FOURNISSEUR, 1100, 1900));
      agir(TIERS);
      sql("SELECT award_rfq(pg_temp.g('RFQ'), (SELECT jsonb_agg(jsonb_build_object('line_id', id, 'supplier_id', CASE WHEN description = 'Ciment' THEN '" + FOURNISSEUR
          + "' ELSE '" + AUTRE_FOURNISSEUR + "' END)) FROM rfq_lines WHERE rfq_id = pg_temp.g('RFQ')));"
          + "INSERT INTO x SELECT CASE supplier_id WHEN '" + FOURNISSEUR + "' THEN 'DP1' ELSE 'DP2' END, id FROM purchase_orders WHERE tenant_id = '" + T
          + "' AND supplier_id IN ('" + FOURNISSEUR + "', '" + AUTRE_FOURNISSEUR + "')");
    }

    private static String cotation(String fournisseur, int ciment, int sable) {
      return "SELECT record_rfq_quote(pg_temp.g('RFQ'), '" + fournisseur + "', (SELECT jsonb_agg(jsonb_build_object('line_id', id, 'unit_price', CASE WHEN description = 'Ciment' THEN "
          + ciment + " ELSE " + sable + " END)) FROM rfq_lines WHERE rfq_id = pg_temp.g('RFQ')));";
    }

    /** Commande et facture en dollars : 1 000 USD commandés, facturés au cours donné. */
    void factureEnDollars(int cours) throws SQLException {
      sql("SELECT pg_temp.po('U', '[{\"q\":1,\"p\":1000}]', 'USD', 600)");
      reception("RU", "U", "[{\"pl\":\"U1\",\"q\":1}]", "2026-12-11");
      sql("SELECT pg_temp.inv('FU', 'U', '[{\"pl\":\"U1\",\"q\":1,\"p\":1000}]', '2026-12-12', 0, 'USD', " + cours + ")");
    }

    /** Facture de 1 000 USD au cours donné, sur sa propre commande. */
    void factureEnDollars(String k, int cours) throws SQLException {
      sql("SELECT pg_temp.po('P" + k + "', '[{\"q\":1,\"p\":1000}]', 'USD', 600)");
      reception("R" + k, "P" + k, "[{\"pl\":\"P" + k + "1\",\"q\":1}]", "2026-12-11");
      sql("SELECT pg_temp.inv('" + k + "', 'P" + k + "', '[{\"pl\":\"P" + k + "1\",\"q\":1,\"p\":1000}]', '2026-12-12', 0, 'USD', " + cours + ")");
    }

    /** Facture de 1 000 USD payée au même cours puis créditée en entier : l'avoir AV + clé est tout entier disponible. */
    void avoirEnDollars(String k, int cours) throws SQLException {
      factureEnDollars(k, cours);
      sql("SELECT record_settlement('ap', '" + FOURNISSEUR + "', '2026-12-12', 'check', 'CHQ', jsonb_build_array(jsonb_build_object('invoice_id', pg_temp.g('" + k
          + "'), 'fx_amount', 1000)), NULL, " + cours + ");"
          + "INSERT INTO x SELECT 'AV" + k + "', create_ap_credit_note(pg_temp.g('" + k + "'), 'Retour', '2026-12-13', " + cours * 1000 + ", 0, NULL)");
    }

    @Override
    public void close() throws SQLException {
      c.rollback();
      c.close();
    }
  }

  private static final String DIX = "[{\"q\":10,\"p\":100000}]";

  private static String l(String ligne, String quantite) {
    return "[{\"pl\":\"" + ligne + "\",\"q\":" + quantite + ",\"p\":100000}]";
  }

  @Test
  @DisplayName("A1 : la même ligne de commande citée deux fois ne fait pas payer deux fois la quantité reçue")
  void ligneCiteeDeuxFois() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.commande("P", DIX);
      e.reception("R", "P", l("P1", "10"), "2026-12-11");
      e.refus(Essai.facture("F", "P", "[{\"pl\":\"P1\",\"q\":10,\"p\":100000},{\"pl\":\"P1\",\"q\":10,\"p\":100000}]", "2026-12-15"), "facturé pour 10");
      e.sql(Essai.facture("F", "P", "[{\"pl\":\"P1\",\"q\":4,\"p\":100000},{\"pl\":\"P1\",\"q\":6,\"p\":100000}]", "2026-12-15"));
      assertThat(e.solde("AP_PAYABLE")).isEqualTo("-1000000");
      e.equilibre();
    }
  }

  @Test
  @DisplayName("A2 : une facture sans ligne liée réduit ce qui reste à facturer, la réception n'est pas facturée une seconde fois")
  void factureEnTetePuisParLignes() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.commande("P", DIX);
      e.reception("R", "P", l("P1", "10"), "2026-12-11");
      e.sql(Essai.factureEnTete("F1", "P", 1000000, "2026-12-12"));
      e.refus(Essai.facture("F2", "P", l("P1", "10"), "2026-12-13"), "reçu non encore facturé");
      assertThat(e.val("SELECT COALESCE(sum(remaining), 0)::int::text FROM ap_po_lines_to_invoice(pg_temp.g('P'))")).isEqualTo("0");
    }
  }

  @Test
  @DisplayName("A3 : une ligne libre entre dans le contrôle global de la commande ; au-delà de la tolérance, un tiers peut accepter l'écart")
  void ligneLibreControlee() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.commande("P", DIX);
      e.reception("R", "P", l("P1", "10"), "2026-12-11");
      e.sql("SELECT pg_temp.inv('F', 'P', '[{\"pl\":\"P1\",\"q\":10,\"p\":100000},{\"q\":1,\"p\":600000}]', '2026-12-12', 0, NULL, NULL, false)");
      e.refus("SELECT ap_invoice_submit(pg_temp.g('F'))", "lignes hors commande comprises");
      e.agir(TIERS);
      e.sql("SELECT ap_invoice_waive_match(pg_temp.g('F'), 'Fret convenu')");
      e.agir(AUTEUR);
      e.sql("SELECT pg_temp.app(pg_temp.g('F'))");
      assertThat(e.solde("AP_PAYABLE")).isEqualTo("-1600000");
      // Dans la tolérance (2 % de 1 000 000) : aucun refus.
      e.commande("Q", DIX);
      e.reception("RQ", "Q", l("Q1", "10"), "2026-12-11");
      e.sql(Essai.facture("FQ", "Q", "[{\"pl\":\"Q1\",\"q\":10,\"p\":100000},{\"q\":1,\"p\":15000}]", "2026-12-12"));
    }
  }

  @Test
  @DisplayName("A4 : la même ligne répétée dans une réception est additionnée avant le contrôle de sur-réception")
  void receptionLigneRepetee() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.commande("P", DIX);
      e.refus("SELECT pg_temp.gr('R', 'P', '[{\"pl\":\"P1\",\"q\":10},{\"pl\":\"P1\",\"q\":10}]', '2026-12-11')", "20");
      e.reception("R", "P", "[{\"pl\":\"P1\",\"q\":4},{\"pl\":\"P1\",\"q\":6}]", "2026-12-11");
      assertThat(e.val("SELECT status FROM purchase_orders WHERE id = pg_temp.g('P')")).isEqualTo("received");
    }
  }

  @Test
  @DisplayName("A5 : demande obligatoire, attribution à deux fournisseurs : les deux commandes se soumettent")
  void attributionADeuxFournisseurs() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.proprietaire("UPDATE procurement_settings SET require_pr_before_po = true WHERE tenant_id = '" + T + "'");
      e.attributionADeux();
      e.sql("SELECT procurement_submit('PO', pg_temp.g('DP1')); SELECT procurement_submit('PO', pg_temp.g('DP2'))");
      assertThat(e.val("SELECT string_agg(DISTINCT status, ',') FROM purchase_orders WHERE id IN (pg_temp.g('DP1'), pg_temp.g('DP2'))")).isEqualTo("pending_approval");
    }
  }

  @Test
  @DisplayName("A6 : commande annulée, la demande redevient approuvée avec une trace, et ne se reconvertit qu'une fois")
  void annulationLibereLaDemande() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.demande();
      e.sql("INSERT INTO x SELECT 'P', convert_pr_to_po(pg_temp.g('PR'), '" + FOURNISSEUR + "'::uuid); SELECT procurement_cancel('PO', pg_temp.g('P'), 'Prix erroné')");
      assertThat(e.statutDemande()).isEqualTo("approved false");
      assertThat(e.val("SELECT comment FROM procurement_approvals WHERE doc_id = pg_temp.g('PR') AND status = 'skipped'")).contains("annulée", "Prix erroné");
      e.sql("SELECT convert_pr_to_po(pg_temp.g('PR'), '" + FOURNISSEUR + "'::uuid)");
      assertThat(e.statutDemande()).isEqualTo("converted true");
      Savepoint p = e.c.setSavepoint();
      assertThatThrownBy(() -> e.sql("SELECT convert_pr_to_po(pg_temp.g('PR'), '" + FOURNISSEUR + "'::uuid)")).isInstanceOf(SQLException.class);
      e.c.rollback(p);
    }
    // Deux commandes nées de la même demande : elle n'est libérée qu'à l'annulation de la dernière.
    try (Essai e = new Essai(false)) {
      e.attributionADeux();
      e.sql("SELECT procurement_cancel('PO', pg_temp.g('DP1'), 'Rupture')");
      assertThat(e.statutDemande()).startsWith("converted");
      e.sql("SELECT procurement_cancel('PO', pg_temp.g('DP2'), 'Rupture')");
      assertThat(e.statutDemande()).isEqualTo("approved false");
    }
  }

  @Test
  @DisplayName("A7 : avance en devise imputée, 401 et 4091 reviennent à zéro, l'écart de cours passe en gain ou en perte")
  void avanceEnDevise() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.factureEnDollars(650);
      e.sql("INSERT INTO x SELECT 'AV', record_supplier_advance('" + FOURNISSEUR + "', '2026-12-11', 'check', 'CHQ-1', NULL, NULL, NULL, 'USD', 1000, 600);"
          + "SELECT apply_supplier_advance(pg_temp.g('FU'), pg_temp.g('AV'), 600000, '2026-12-16')");
      assertThat(e.val("SELECT status FROM ap_invoices WHERE id = pg_temp.g('FU')")).isEqualTo("paid");
      assertThat(e.solde("AP_PAYABLE") + " " + e.solde("SUPPLIER_ADVANCE") + " " + e.solde("FX_GAIN")).isEqualTo("0 0 -50000");
      e.equilibre();
      // V818 : l'imputation garde ce qu'elle consomme (600 000) à côté de la dette soldée (650 000).
      assertThat(e.val("SELECT amount || ' ' || cash_amount || ' ' || fx_amount || ' ' || currency FROM payments WHERE source_supplier_advance_id = pg_temp.g('AV')"))
          .isEqualTo("650000.00 600000.00 1000.00 USD");
      assertThat(e.val("SELECT subledger || ' ' || ledger || ' ' || difference FROM gl_subledger_reconciliation_ledgers('2026-12-15') WHERE area = 'AP_ADVANCES'"))
          .as("à la veille de l'imputation, l'avance entière est encore disponible").isEqualTo("600000.00 600000.00 0.00");
    }
    try (Essai e = new Essai(false)) {
      e.factureEnDollars(600);
      e.sql("INSERT INTO x SELECT 'AV', record_supplier_advance('" + FOURNISSEUR + "', '2026-12-11', 'check', 'CHQ-2', NULL, NULL, NULL, 'USD', 1000, 650);"
          + "SELECT apply_supplier_advance(pg_temp.g('FU'), pg_temp.g('AV'), 325000, '2026-12-16'); SELECT apply_supplier_advance(pg_temp.g('FU'), pg_temp.g('AV'), 325000, '2026-12-17')");
      assertThat(e.val("SELECT status FROM ap_invoices WHERE id = pg_temp.g('FU')")).isEqualTo("paid");
      assertThat(e.solde("AP_PAYABLE") + " " + e.solde("SUPPLIER_ADVANCE") + " " + e.solde("FX_LOSS")).isEqualTo("0 0 50000");
      e.equilibre();
    }
  }

  @Test
  @DisplayName("V819 : le surplus d'un avoir en dollars solde une facture à un autre cours, l'écart passe en gain ou en perte et se lettre")
  void surplusAvoirEnDevise() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.avoirEnDollars("FA", 600);
      e.factureEnDollars("FB", 650);
      e.sql("SELECT apply_supplier_credit_note(pg_temp.g('FB'), pg_temp.g('AVFA'), 600000, '2026-12-16')");
      assertThat(e.val("SELECT status FROM ap_invoices WHERE id = pg_temp.g('FB')")).isEqualTo("paid");
      assertThat(e.solde("AP_PAYABLE") + " " + e.solde("FX_GAIN")).isEqualTo("0 -50000");
      e.equilibre();
      assertThat(e.val("SELECT amount || ' ' || cash_amount || ' ' || fx_amount || ' ' || currency FROM payments WHERE source_ap_credit_note_id = pg_temp.g('AVFA')"))
          .isEqualTo("650000.00 600000.00 1000.00 USD");
      assertThat(e.val("SELECT count(*)::text FROM gl_letterings WHERE ap_invoice_id = pg_temp.g('FB') AND ended_on IS NULL")).as("écart de change lettré avec la facture").isEqualTo("1");
      assertThat(e.val("SELECT count(*)::text FROM ap_aging_at('2026-12-31') WHERE supplier_id = '" + FOURNISSEUR + "'")).as("balance âgée vide").isEqualTo("0");
      assertThat(e.val("SELECT sum(outstanding)::numeric(18,0)::text FROM ap_aging_at('2026-12-15') WHERE supplier_id = '" + FOURNISSEUR + "'")).isEqualTo("50000");
      assertThat(e.val("SELECT string_agg(difference::numeric(18,0)::text, ' ') FROM (VALUES ('2026-12-15'::date), ('2026-12-31')) d(j), gl_subledger_reconciliation_ledgers(d.j) WHERE area = 'AP'"))
          .isEqualTo("0 0");
    }
    try (Essai e = new Essai(false)) {
      e.avoirEnDollars("FA", 650);
      e.factureEnDollars("FB", 600);
      e.sql("SELECT apply_supplier_credit_note(pg_temp.g('FB'), pg_temp.g('AVFA'), 325000, '2026-12-16')");
      assertThat(e.val("SELECT total - amount_paid FROM ap_invoices WHERE id = pg_temp.g('FB')")).isEqualTo("300000.00");
      assertThat(e.val("SELECT sum(outstanding)::numeric(18,0)::text FROM ap_aging_at('2026-12-31') WHERE supplier_id = '" + FOURNISSEUR + "' AND kind = 'credit_note'")).isEqualTo("-325000");
      e.sql("SELECT apply_supplier_credit_note(pg_temp.g('FB'), pg_temp.g('AVFA'), 325000, '2026-12-17')");
      assertThat(e.val("SELECT status FROM ap_invoices WHERE id = pg_temp.g('FB')")).isEqualTo("paid");
      assertThat(e.solde("AP_PAYABLE") + " " + e.solde("FX_LOSS")).isEqualTo("0 50000");
      assertThat(e.val("SELECT count(*)::text FROM gl_letterings WHERE ap_invoice_id = pg_temp.g('FB') AND ended_on IS NULL")).isEqualTo("1");
      e.equilibre();
    }
    try (Essai e = new Essai(false)) {
      e.avoirEnDollars("FA", 600);
      e.factureEnDollars("FB", 600);
      e.sql("SELECT apply_supplier_credit_note(pg_temp.g('FB'), pg_temp.g('AVFA'), 600000, '2026-12-16')");
      assertThat(e.val("SELECT amount || ' ' || COALESCE(cash_amount::text, 'vide') FROM payments WHERE source_ap_credit_note_id = pg_temp.g('AVFA')")).isEqualTo("600000.00 vide");
      assertThat(e.solde("FX_GAIN") + " " + e.solde("FX_LOSS")).as("à cours égal, aucune écriture de change").isEqualTo("0 0");
    }
  }

  @Test
  @DisplayName("V819 : une avance ou un avoir en dollars se fait rembourser en dollars, au cours du remboursement")
  void remboursementEnDevise() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.proprietaire("INSERT INTO gl_accounts (tenant_id, code, name, account_type) VALUES ('" + T + "', '521990', 'Banque en dollars', 'asset');"
          + "INSERT INTO bank_accounts (id, tenant_id, name, bank_name, account_number, account_type, currency, gl_account_id, is_default)"
          + " SELECT '" + BANQUE_USD + "', '" + T + "', 'Compte en dollars', 'Banque du Sahel', 'USD-1', 'bank', 'USD', id, false FROM gl_accounts WHERE tenant_id = '" + T + "' AND code = '521990'");
      e.avoirEnDollars("FA", 600);
      e.sql("INSERT INTO x SELECT 'AV', record_supplier_advance('" + FOURNISSEUR + "', '2026-12-11', 'check', 'CHQ-1', NULL, NULL, NULL, 'USD', 1000, 600);"
          + "SELECT refund_supplier_credit('advance', pg_temp.g('AV'), 600000, '2026-12-20', 'bank_transfer', 'VIR-1', '" + BANQUE_USD + "', 620)");
      assertThat(e.solde("SUPPLIER_ADVANCE") + " " + e.solde("FX_GAIN")).isEqualTo("0 -20000");
      e.sql("SELECT refund_supplier_credit('credit_note', pg_temp.g('AVFA'), 300000, '2026-12-21', 'bank_transfer', 'VIR-2', '" + BANQUE_USD + "', 590)");
      assertThat(e.solde("AP_PAYABLE") + " " + e.solde("FX_LOSS")).as("300 000 d'avoir encore disponibles").isEqualTo("300000 5000");
      assertThat(e.val("SELECT string_agg(amount::numeric(18,2) || ' ' || base_amount::numeric(18,0), ', ' ORDER BY transaction_date) FROM bank_transactions WHERE source = 'refund' AND bank_account_id = '" + BANQUE_USD + "'"))
          .isEqualTo("1000.00 620000, 500.00 295000");
      assertThat(e.val("SELECT amount::numeric(18,0)::text FROM ap_supplier_refunds WHERE advance_id = pg_temp.g('AV')")).as("le crédit rendu garde sa valeur comptable").isEqualTo("600000");
      assertThat(e.val("SELECT string_agg(difference::numeric(18,0)::text, ' ') FROM gl_subledger_reconciliation_ledgers('2026-12-31') WHERE area IN ('AP', 'AP_ADVANCES')")).isEqualTo("0 0");
      e.equilibre();
    }
  }

  @Test
  @DisplayName("A8 : l'avoir d'un retour en devise prend le cours de la facture créditée")
  void avoirAuCoursDeLaFacture() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.factureEnDollars(650);
      e.retour("RET", "RU", 1, false, "FU");
      assertThat(e.val("SELECT status FROM ap_invoices WHERE id = pg_temp.g('FU')")).isEqualTo("paid");
      assertThat(e.solde("AP_PAYABLE") + " " + e.solde("PURCHASES")).isEqualTo("0 0");
      e.equilibre();
    }
  }

  @Test
  @DisplayName("A9 : remplacement d'un retour déjà facturé, la charge n'est pas comptée deux fois et le 408 revient à zéro")
  void remplacementSansDoubleCharge() throws SQLException {
    try (Essai e = new Essai(true)) {
      e.commande("P", DIX);
      e.reception("R1", "P", l("P1", "10"), "2026-12-11");
      e.sql(Essai.facture("F1", "P", l("P1", "10"), "2026-12-12"));
      e.retour("RET", "R1", 10, true, null);
      e.reception("R2", "P", l("P1", "10"), "2026-12-15");
      assertThat(e.solde("PURCHASES") + " " + e.solde("GRNI")).isEqualTo("1000000 0");
      e.sql("SELECT credit_supplier_return(pg_temp.g('RET'), pg_temp.g('F1'), 'AV-1', '2026-12-16')");
      e.sql(Essai.facture("F2", "P", l("P1", "10"), "2026-12-17"));
      assertThat(e.solde("PURCHASES") + " " + e.solde("GRNI") + " " + e.solde("AP_PAYABLE")).isEqualTo("1000000 0 -1000000");
      e.equilibre();
    }
  }

  @Test
  @DisplayName("A10 : facture approuvée avant la réception, le 408 n'est engagé que pour ce qui reste à facturer")
  void factureAvantReception() throws SQLException {
    try (Essai e = new Essai(true)) {
      e.proprietaire("UPDATE procurement_settings SET require_gr_before_ap = false WHERE tenant_id = '" + T + "'; UPDATE ap_general_settings SET three_way_match = false WHERE tenant_id = '" + T + "'");
      e.commande("P", DIX);
      e.sql(Essai.facture("F", "P", l("P1", "6"), "2026-12-11"));
      e.reception("R1", "P", l("P1", "4"), "2026-12-12");
      assertThat(e.solde("GRNI")).isEqualTo("0");
      e.reception("R2", "P", l("P1", "6"), "2026-12-13");
      assertThat(e.solde("GRNI")).as("10 reçus, 6 déjà facturés").isEqualTo("-400000");
      e.sql(Essai.facture("F2", "P", l("P1", "4"), "2026-12-14"));
      assertThat(e.solde("GRNI") + " " + e.solde("PURCHASES")).isEqualTo("0 1000000");
      // Facture sans ligne : même règle.
      e.commande("Q", DIX);
      e.sql(Essai.factureEnTete("FQ", "Q", 1000000, "2026-12-11"));
      e.reception("RQ", "Q", l("Q1", "10"), "2026-12-12");
      assertThat(e.solde("GRNI") + " " + e.solde("PURCHASES")).isEqualTo("0 2000000");
      e.equilibre();
    }
  }

  @Test
  @DisplayName("A11 : après l'avoir du retour, la facture du remplacement est acceptée, pas au-delà")
  void factureDuRemplacement() throws SQLException {
    try (Essai e = new Essai(false)) {
      e.commande("P", DIX);
      e.reception("R1", "P", l("P1", "10"), "2026-12-11");
      e.sql(Essai.facture("F1", "P", l("P1", "10"), "2026-12-12"));
      e.retour("RET", "R1", 6, true, "F1");
      e.reception("R2", "P", l("P1", "6"), "2026-12-15");
      assertThat(e.val("SELECT sum(remaining)::int::text FROM ap_po_lines_to_invoice(pg_temp.g('P'))")).isEqualTo("6");
      e.refus(Essai.facture("F2", "P", l("P1", "7"), "2026-12-16"), "facturé pour");
      e.sql(Essai.facture("F2", "P", l("P1", "6"), "2026-12-16"));
      assertThat(e.solde("AP_PAYABLE")).isEqualTo("-1000000");
    }
  }

  private static void noteDeFrais(Essai e, boolean sansTva) throws SQLException {
    e.proprietaire("INSERT INTO tax_codes (tenant_id, code, name, rate) VALUES ('" + T + "', 'AUDIT18', 'TVA 18 %', 18);"
        + "INSERT INTO expense_categories (tenant_id, code, name, gl_account_id, default_tax_code_id) SELECT '" + T + "', 'AUDIT', 'Taxi', p.gl_account_id, t.id"
        + " FROM tenant_posting_accounts p, tax_codes t WHERE p.tenant_id = '" + T + "' AND p.role_code = 'PURCHASES' AND t.tenant_id = p.tenant_id AND t.code = 'AUDIT18';"
        + "INSERT INTO hr_payroll_settings (tenant_id, currency_code, employer_contribution_pct) VALUES ('" + T + "', 'XOF', 0) ON CONFLICT (tenant_id) DO NOTHING;"
        + "INSERT INTO hr_movement_references (tenant_id, kind, code, label, active) VALUES ('" + T + "', 'contract_type', 'cdi', 'CDI', true) ON CONFLICT (tenant_id, kind, code) DO NOTHING;"
        + "WITH i AS (INSERT INTO employees (tenant_id, matricule, first_name, last_name, contract_type, hire_date, base_salary, currency, status) VALUES ('" + T
        + "', 'AUDIT-1', 'Awa', 'Ouédraogo', 'CDI', CURRENT_DATE, 100000, 'XOF', 'active') RETURNING id) INSERT INTO x SELECT 'EMP', id FROM i");
    e.sql("WITH i AS (INSERT INTO expense_reports (tenant_id, employee_id, purpose, status) VALUES ('" + T + "', pg_temp.g('EMP'), 'Mission', 'draft') RETURNING id) INSERT INTO x SELECT 'N', id FROM i;"
        + "INSERT INTO expense_lines (tenant_id, report_id, line_no, expense_date, category_id, description, amount" + (sansTva ? ", no_tax" : "") + ") SELECT '" + T
        + "', pg_temp.g('N'), 1, CURRENT_DATE, id, 'Taxi', 11800" + (sansTva ? ", true" : "") + " FROM expense_categories WHERE tenant_id = '" + T + "' AND code = 'AUDIT'");
  }

  @Test
  @DisplayName("A12 : une personne qui a modifié la note de frais ne l'approuve pas")
  void modificateurNApprouvePas() throws SQLException {
    try (Essai e = new Essai(false)) {
      noteDeFrais(e, false);
      e.agir(TIERS);
      e.sql("UPDATE expense_lines SET amount = 23600 WHERE report_id = pg_temp.g('N'); SELECT expense_report_submit(pg_temp.g('N'))");
      e.refus("SELECT expense_report_decide((SELECT id FROM expense_report_approvals WHERE report_id = pg_temp.g('N') AND status = 'pending' ORDER BY level_order LIMIT 1), true, NULL)",
          "a modifié la note");
    }
    // Sans modification, le même tiers approuve.
    try (Essai e = new Essai(false)) {
      noteDeFrais(e, false);
      e.sql("SELECT expense_report_submit(pg_temp.g('N'))");
      e.agir(TIERS);
      e.sql("SELECT expense_report_decide((SELECT id FROM expense_report_approvals WHERE report_id = pg_temp.g('N') AND status = 'pending' ORDER BY level_order LIMIT 1), true, NULL)");
    }
  }

  @Test
  @DisplayName("A13 : une dépense dite sans TVA le reste, même si sa catégorie propose un code")
  void depenseSansTva() throws SQLException {
    for (boolean sansTva : new boolean[] {true, false}) {
      try (Essai e = new Essai(false)) {
        noteDeFrais(e, sansTva);
        assertThat(e.val("SELECT net_amount::int || ' ' || tax_amount::int FROM expense_lines WHERE report_id = pg_temp.g('N')")).isEqualTo(sansTva ? "11800 0" : "10000 1800");
      }
    }
  }

  @Test
  @DisplayName("A14 et A15 : délais et piste d'audit complets, date de fin comprise")
  void delaisEtPisteComplets() throws Exception {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "SET session_replication_role = replica;"
        + "INSERT INTO suppliers (id, tenant_id, name, currency) VALUES ('50814000-0000-0000-0000-000000000009', '" + T + "', 'Fournisseur des délais', 'XOF') ON CONFLICT DO NOTHING;"
        + "INSERT INTO purchase_orders (id, tenant_id, supplier_id, po_number, order_date, status, created_by, supply_type)"
        + " SELECT md5('audit-' || n)::uuid, '" + T + "', '50814000-0000-0000-0000-000000000009', 'PO-DELAI-' || n, '2026-12-10', 'approved', '" + AUTEUR + "', 'local' FROM generate_series(1, 510) n ON CONFLICT DO NOTHING;"
        + "INSERT INTO procurement_approvals (id, tenant_id, doc_type, doc_id, level_order, level_label, approver_role, amount, status, created_at)"
        + " SELECT md5('etape-' || n)::uuid, '" + T + "', 'PO', md5('audit-' || n)::uuid, 1, 'L1', 'Acheteur', 1, 'pending', '2026-12-10 15:00' FROM generate_series(1, 510) n ON CONFLICT DO NOTHING;"
        + "SET session_replication_role = origin");
    assertThat(lire("/api/v1/procurement/sla").size()).isGreaterThanOrEqualTo(510);
    assertThat(lire("/api/v1/procurement/audit?dateFrom=2026-12-10&dateTo=2026-12-10").size()).isEqualTo(510);
    assertThat(lire("/api/v1/procurement/audit?dateFrom=2026-12-09&dateTo=2026-12-09").size()).isZero();
  }

  private JsonNode lire(String path) throws Exception {
    return json.readTree(mvc.perform(get(path).with(jwt().jwt(b -> b.subject(AUTEUR)))).andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
  }

  @Test
  @DisplayName("A17 : la soumission d'une facture verrouille sa commande, deux factures simultanées ne passent pas ensemble")
  void soumissionVerrouilleLaCommande() throws SQLException {
    String po = "b0814000-0000-0000-0000-000000000017";
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), "SET session_replication_role = replica;"
        + "INSERT INTO suppliers (id, tenant_id, name, currency) VALUES ('50814000-0000-0000-0000-000000000017', '" + T + "', 'Fournisseur du verrou', 'XOF') ON CONFLICT DO NOTHING;"
        + "INSERT INTO purchase_orders (id, tenant_id, supplier_id, po_number, order_date, status, total, created_by, supply_type) VALUES ('" + po + "', '" + T
        + "', '50814000-0000-0000-0000-000000000017', 'PO-VERROU', '2026-12-10', 'approved', 1000, '" + AUTEUR + "', 'local') ON CONFLICT DO NOTHING;"
        + "SET session_replication_role = origin");
    String verrou = "SELECT 1 FROM purchase_orders WHERE id = '" + po + "' FOR NO KEY UPDATE NOWAIT";
    try (Essai e = new Essai(false);
        Connection autre = DriverManager.getConnection(PostgresFixture.urlOf(DATABASE), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD);
        Statement st = autre.createStatement()) {
      e.proprietaire("UPDATE procurement_settings SET require_gr_before_ap = false WHERE tenant_id = '" + T + "'; UPDATE ap_general_settings SET three_way_match = false WHERE tenant_id = '" + T + "'");
      e.sql("WITH i AS (INSERT INTO ap_invoices (tenant_id, invoice_number, supplier_id, po_id, invoice_date, due_date, subtotal, created_by) VALUES ('" + T
          + "', 'F-VERROU', '50814000-0000-0000-0000-000000000017', '" + po + "', '2026-12-12', '2027-01-12', 1000, '" + AUTEUR + "') RETURNING id) INSERT INTO x SELECT 'F', id FROM i");
      st.execute(verrou);
      e.sql("SELECT ap_invoice_submit(pg_temp.g('F'))");
      assertThatThrownBy(() -> st.execute(verrou)).hasMessageContaining("purchase_orders");
    }
  }
}
