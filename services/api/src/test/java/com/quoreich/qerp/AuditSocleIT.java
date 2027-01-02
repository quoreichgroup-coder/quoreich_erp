package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * V816 : corrections de l'audit du socle. Numérotation continue au changement de remise à zéro, préfixe intact,
 * sections d'une pièce fermées à une autre société, historique Flyway fermé, chiffres de la prévision de trésorerie.
 */
class AuditSocleIT {
  private static final String DB = "qerp_it_audit_socle";
  private static final ObjectMapper JSON = new ObjectMapper();
  private final String tenant = uuid(), admin = uuid(), autre = uuid(), adminAutre = uuid();

  @BeforeAll
  static void migrate() {
    PostgresFixture.configureContext(DB, (key, value) -> {});
    Flyway.configure().dataSource(PostgresFixture.urlOf(DB), PostgresFixture.ADMIN_USER, PostgresFixture.ADMIN_PASSWORD)
        .load().migrate();
    PostgresFixture.loadReferenceDatasetOnce(DB);
  }

  @BeforeEach
  void setup() {
    for (String[] s : new String[][] {{tenant, admin}, {autre, adminAutre}}) {
      execute("INSERT INTO tenants(id,name) VALUES ('" + s[0] + "','Audit socle " + s[0].substring(0, 8) + "')");
      PostgresFixture.completeCompanyFixture(DB, s[0]);
      execute("INSERT INTO auth.users(id) VALUES ('" + s[1] + "'); INSERT INTO profiles(id,tenant_id,full_name) VALUES ('"
          + s[1] + "','" + s[0] + "','Administrateur')");
      PostgresFixture.grantRoles(DB, s[1], "admin", s[0]);
    }
  }

  @Test
  @DisplayName("changer la remise à zéro d'une série ne redonne jamais un numéro, et l'aperçu annonce le bon")
  void remiseAZeroSansDoublon() throws Exception {
    serie("AB-", "yearly");
    assertThat(numero("2025-05-01")).isEqualTo("AB-2025-0001");
    assertThat(numero("2026-05-01")).isEqualTo("AB-2026-0001");
    assertThat(numero("2026-05-02")).isEqualTo("AB-2026-0002");
    assertThat(asUser(admin, "SELECT (next_by_reset ->> 'never') FROM numbering_registry WHERE doc_type = 'advance'")).isEqualTo("3");
    serie("AB-", "never");
    assertThat(numero("2026-12-30")).isEqualTo("AB-2026-0003");
    assertThat(numero("2027-01-02")).isEqualTo("AB-2027-0004");
    serie("AB-", "yearly");
    assertThat(numero("2027-01-03")).isEqualTo("AB-2027-0005");
    assertThat(numero("2028-01-03")).isEqualTo("AB-2028-0001");
  }

  @Test
  @DisplayName("devis : passer de « chaque année » à « jamais » continue la suite")
  void devisRemiseAZero() {
    assertThat(devis("2026-12-30")).endsWith("2026-0001");
    assertThat(devis("2026-12-30")).endsWith("2026-0002");
    execute("UPDATE sales_numbering_series SET reset_frequency = 'never' WHERE tenant_id = '" + tenant + "' AND doc_type = 'quotation'");
    assertThat(devis("2027-01-02")).endsWith("2027-0003");
  }

  @Test
  @DisplayName("un préfixe qui contient MM, YY ou # reste tel quel dans le numéro")
  void prefixeIntact() {
    serie("COMM-#YY-", "yearly");
    assertThat(numero("2026-05-01")).isEqualTo("COMM-#YY-2026-0001");
  }

  @Test
  @DisplayName("les sections d'une pièce se lisent dans sa société et nulle part ailleurs")
  void sectionsDUneAutreSociete() throws Exception {
    String fournisseur = uuid(), commande = uuid(), axe = uuid(), section = uuid();
    execute("INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + fournisseur + "','" + tenant + "','SODIGAZ');"
        + "INSERT INTO purchase_orders(id,tenant_id,supplier_id,po_number,order_date,created_by) VALUES ('" + commande + "','" + tenant + "','"
        + fournisseur + "','CF-SOCLE',CURRENT_DATE,'" + admin + "');"
        + "INSERT INTO analytic_axes(id,tenant_id,code,name) VALUES ('" + axe + "','" + tenant + "','CHANTIER','Chantier');"
        + "INSERT INTO analytic_values(id,tenant_id,axis_id,code,name) VALUES ('" + section + "','" + tenant + "','" + axe + "','KSD','Kossodo');"
        + "INSERT INTO purchase_order_analytics(document_id,axis_id,value_id,tenant_id) VALUES ('" + commande + "','" + axe + "','" + section
        + "','" + tenant + "')");
    String lecture = "SELECT document_all_values('PO','" + commande + "')::text";
    assertThat(asUser(admin, lecture)).isEqualTo("{" + section + "}");
    assertThat(asUser(adminAutre, lecture)).isEqualTo("{}");
  }

  @Test
  @DisplayName("l'historique Flyway est fermé à l'API ; les fonctions sans usage anonyme le sont à anon")
  void droitsFermes() {
    for (String sql : new String[] {"SELECT count(*)::text FROM flyway_schema_history", "DELETE FROM flyway_schema_history RETURNING version"}) {
      assertThatThrownBy(() -> asUser(admin, sql)).isInstanceOfSatisfying(SQLException.class, e -> assertThat(e.getSQLState()).isEqualTo("42501"));
    }
    assertThat(observe("SELECT count(*) FROM unnest(ARRAY['analytic_value_scope(uuid)','caller_tenant_matches(uuid)','compute_payroll_line(uuid)',"
        + "'fiscal_module_label(text)']) f WHERE has_function_privilege('anon','public.' || f,'EXECUTE')"
        + " OR NOT has_function_privilege('authenticated','public.' || f,'EXECUTE')")).isEqualTo("0");
  }

  @Test
  @DisplayName("prévision de trésorerie : seules les factures émises et encore dues, sans limite, et la devise de la société")
  void chiffresDeLaPrevision() throws Exception {
    String client = uuid(), fournisseur = uuid();
    execute("INSERT INTO customers(id,tenant_id,name) VALUES ('" + client + "','" + tenant + "','ACME');"
        + "INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + fournisseur + "','" + tenant + "','SODIGAZ');"
        // Les pièces sont posées telles quelles : seul le calcul des totaux est essayé ici.
        + "BEGIN; SET LOCAL session_replication_role = replica;"
        + "INSERT INTO ar_invoices(tenant_id,invoice_number,customer_id,invoice_date,due_date,subtotal,tax_amount,total,amount_paid,status,created_by)"
        + " SELECT '" + tenant + "','F-' || n,'" + client + "',CURRENT_DATE,CURRENT_DATE + 10,100,0,100,40,'sent','" + admin + "' FROM generate_series(1,600) n;"
        + "INSERT INTO ar_invoices(tenant_id,invoice_number,customer_id,invoice_date,due_date,subtotal,tax_amount,total,amount_paid,status,created_by)"
        + " VALUES ('" + tenant + "','BROUILLON','" + client + "',CURRENT_DATE,CURRENT_DATE,9999,0,9999,0,'draft','" + admin + "');"
        + "INSERT INTO ap_invoices(tenant_id,invoice_number,supplier_id,invoice_date,due_date,subtotal,tax_amount,total,amount_paid,status,approval_status,due_date_manual,created_by)"
        + " VALUES ('" + tenant + "','A1','" + fournisseur + "',CURRENT_DATE,CURRENT_DATE + 45,500,0,500,0,'open','approved',false,'" + admin + "'),"
        + " ('" + tenant + "','A2','" + fournisseur + "',CURRENT_DATE,CURRENT_DATE,7777,0,7777,0,'draft','submitted',false,'" + admin + "');"
        + "INSERT INTO bank_accounts(tenant_id,name,bank_name,account_number,currency,balance,is_active) VALUES ('" + tenant + "','Coris','Coris','BF1','XOF',1000,true),('" + tenant
        + "','Euro','Coris','BF2','EUR',50,true); COMMIT");
    JsonNode chiffres = JSON.readTree(asUser(admin, "SELECT ai_cashflow_inputs('" + tenant + "', '{30,60}')::text"));
    assertThat(chiffres.get("ar_open_total").asInt()).isEqualTo(36000);
    assertThat(chiffres.get("open_ar_count").asInt()).isEqualTo(600);
    assertThat(chiffres.get("ap_open_total").asInt()).isEqualTo(500);
    assertThat(chiffres.at("/buckets/30j/ap").asInt()).isZero();
    assertThat(chiffres.at("/buckets/60j/ap").asInt()).isEqualTo(500);
    assertThat(chiffres.get("cash_on_hand").asInt()).isEqualTo(1000);
    assertThat(chiffres.at("/cash_other_currencies/EUR").asInt()).isEqualTo(50);
    assertThat(JSON.readTree(asUser(adminAutre, "SELECT ai_cashflow_inputs('" + tenant + "', '{30}')::text")).get("ar_open_total").asInt()).isZero();
  }

  // ─── Outils ───

  private void serie(String prefixe, String remise) {
    execute("INSERT INTO ar_numbering_series(tenant_id,doc_type,prefix,format,next_number,reset_frequency) VALUES ('" + tenant + "','advance','"
        + prefixe + "','PREFIX-YYYY-####',1,'" + remise + "') ON CONFLICT (tenant_id,doc_type) DO UPDATE SET prefix = EXCLUDED.prefix,"
        + " format = EXCLUDED.format, reset_frequency = EXCLUDED.reset_frequency");
  }

  private String numero(String date) { return observe("SELECT next_document_number('" + tenant + "','advance','" + date + "')"); }
  private String devis(String date) { return observe("SELECT next_sales_document_number('" + tenant + "','quotation','" + date + "')"); }

  private static String asUser(String user, String sql) throws SQLException {
    try (var c = DriverManager.getConnection(PostgresFixture.urlOf(DB), PostgresFixture.API_USER, PostgresFixture.API_PASSWORD)) {
      c.setAutoCommit(false);
      try (var s = c.prepareStatement("SELECT set_config('request.jwt.claims',?,true)")) {
        s.setString(1, JSON.createObjectNode().put("sub", user).put("role", "authenticated").toString());
        s.execute();
      }
      try (var s = c.createStatement(); var r = s.executeQuery(sql)) {
        String value = r.next() ? r.getString(1) : null;
        c.commit();
        return value;
      } catch (SQLException e) {
        c.rollback();
        throw e;
      }
    }
  }

  private static void execute(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String observe(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
  private static String uuid() { return UUID.randomUUID().toString(); }
}
