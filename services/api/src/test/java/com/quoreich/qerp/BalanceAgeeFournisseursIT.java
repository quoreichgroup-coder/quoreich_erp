package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.tenant.TenantContextHolder;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;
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
 * Supplier aged balance at a date (V240, BL-PRC-09). The balance of an invoice at a date counts only the settlements
 * dated on or before that day. Drafts are absent. Another company sees nothing. The change in balance between two
 * dates equals the change in the "Supplier account" credit balance over the same period.
 */
@SpringBootTest
@AutoConfigureMockMvc
class BalanceAgeeFournisseursIT {

  private static final String DATABASE = "qerp_it_balance_agee_ap";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ADMIN = PostgresFixture.ALPHA_USER;

  @DynamicPropertySource
  static void proprietes(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;

  @BeforeEach
  void preparer() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    PostgresFixture.grantRoles(DATABASE, ADMIN, "accountant", A);
    PostgresFixture.grantRoles(DATABASE, PostgresFixture.BETA_USER, "admin", PostgresFixture.BETA_TENANT);
    TenantContextHolder.clear();
  }

  private static void owner(String sql) {
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), sql);
  }

  private JsonNode aging(String user, LocalDate asOf) throws Exception {
    return json.readTree(mvc.perform(get("/api/v1/ap/aging").param("asOf", asOf.toString()).with(jwt().jwt(b -> b.subject(user))))
        .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
  }

  private BigDecimal ledger(LocalDate asOf) throws Exception {
    JsonNode r = json.readTree(mvc.perform(get("/api/v1/ap/aging/ledger").param("asOf", asOf.toString()).with(jwt().jwt(b -> b.subject(ADMIN))))
        .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    return new BigDecimal(r.get("ledger").asString());
  }

  private static JsonNode row(JsonNode rows, String id) {
    for (JsonNode r : rows) if (id.equals(r.get("document_id").asString())) return r;
    return null;
  }

  private static BigDecimal sum(JsonNode rows) {
    BigDecimal s = BigDecimal.ZERO;
    for (JsonNode r : rows) s = s.add(new BigDecimal(r.get("outstanding").asString()));
    return s;
  }

  @Test
  @DisplayName("solde à date : règlement compté à sa date, brouillon absent, autre société aveugle, écart du 401 identique")
  void soldeADate() throws Exception {
    LocalDate today = LocalDate.now();
    String f = UUID.randomUUID().toString(), facture = UUID.randomUUID().toString(), brouillon = UUID.randomUUID().toString();
    String n = facture.substring(0, 6);
    owner("INSERT INTO suppliers (id, tenant_id, name) VALUES ('" + f + "', '" + A + "', 'Fournisseur V240');"
        + "INSERT INTO ap_invoices (id, tenant_id, invoice_number, supplier_id, invoice_date, due_date, subtotal, tax_amount, status,"
        + " approval_status, created_by) VALUES ('" + facture + "', '" + A + "', 'FF-V240-" + n + "', '" + f
        + "', CURRENT_DATE - 20, CURRENT_DATE - 10, 100000, 18000, 'draft', 'pending', '" + ADMIN + "'),"
        + " ('" + brouillon + "', '" + A + "', 'FF-V240-B" + n + "', '" + f
        + "', CURRENT_DATE - 20, CURRENT_DATE - 10, 5000, 0, 'draft', 'draft', '" + ADMIN + "');"
        + "UPDATE ap_invoices SET approval_status = 'approved', status = 'open' WHERE id = '" + facture + "'");

    BigDecimal ledgerBefore = ledger(today.minusDays(8));
    BigDecimal agingBefore = sum(aging(ADMIN, today.minusDays(8)));

    owner("INSERT INTO payments (tenant_id, payment_type, ap_invoice_id, amount, payment_date, payment_method, created_by)"
        + " VALUES ('" + A + "', 'ap_payment', '" + facture + "', 18000, CURRENT_DATE - 5, 'check', '" + ADMIN + "')");

    JsonNode avant = row(aging(ADMIN, today.minusDays(8)), facture);
    assertThat(avant).as("facture approuvée présente avant le règlement").isNotNull();
    assertThat(new BigDecimal(avant.get("outstanding").asString())).isEqualByComparingTo("118000");
    assertThat(avant.get("days_overdue").asInt()).isEqualTo(2);
    assertThat(avant.get("kind").asString()).isEqualTo("invoice");

    JsonNode apres = row(aging(ADMIN, today.minusDays(3)), facture);
    assertThat(new BigDecimal(apres.get("outstanding").asString())).as("règlement daté du jour J-5 déduit").isEqualByComparingTo("100000");
    assertThat(new BigDecimal(apres.get("settled").asString())).isEqualByComparingTo("18000");

    assertThat(row(aging(ADMIN, today.minusDays(25)), facture)).as("facture postérieure à la date demandée").isNull();
    assertThat(row(aging(ADMIN, today), brouillon)).as("brouillon : aucune dette").isNull();
    assertThat(row(aging(PostgresFixture.BETA_USER, today), facture)).as("autre société").isNull();

    BigDecimal ledgerAfter = ledger(today.minusDays(3));
    BigDecimal agingAfter = sum(aging(ADMIN, today.minusDays(3)));
    assertThat(ledgerAfter.subtract(ledgerBefore)).as("variation du 401 = règlement").isEqualByComparingTo("-18000");
    assertThat(agingAfter.subtract(agingBefore)).as("variation de la balance âgée = variation du 401")
        .isEqualByComparingTo(ledgerAfter.subtract(ledgerBefore));
  }
}
