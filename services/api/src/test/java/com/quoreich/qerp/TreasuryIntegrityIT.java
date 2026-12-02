package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

/** Disposable PostgreSQL: API and direct authenticated SQL use the same business rules. */
@SpringBootTest
@AutoConfigureMockMvc
class TreasuryIntegrityIT {
  private static final String DB = "qerp_it_treasury_integrity";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String USER = PostgresFixture.ALPHA_USER;
  @Autowired private MockMvc mvc;

  @DynamicPropertySource static void properties(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DB, registry);
  }

  @BeforeEach void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DB);
    PostgresFixture.grantRoles(DB, USER, "admin", A);
    PostgresFixture.applySyscohada(DB, A);
  }

  @Test void apiNormalizesWeekAndRejectsInvalidAmounts() throws Exception {
    mvc.perform(post("/api/v1/treasury/forecasts").with(jwt().jwt(b -> b.subject(USER)))
        .contentType("application/json").content("{\"week_start\":\"2026-12-02\",\"category\":\" Salaires \",\"direction\":\"outflow\",\"amount_forecast\":1000}"))
        .andExpect(status().isCreated()).andExpect(jsonPath("$.week_start").value("2026-11-30"))
        .andExpect(jsonPath("$.category").value("Salaires"));
    for (String amount : new String[] {"-1", "0", "\"NaN\""}) {
      mvc.perform(post("/api/v1/treasury/forecasts").with(jwt().jwt(b -> b.subject(USER)))
          .contentType("application/json").content("{\"week_start\":\"2026-12-02\",\"category\":\"Invalid\",\"direction\":\"inflow\",\"amount_forecast\":" + amount + "}"))
          .andExpect(status().is4xxClientError());
    }
  }

  @Test void directSqlCannotBypassForecastValidation() {
    for (String values : new String[] {"' ', 100, 0", "'Bad', -1, 0", "'Bad', 'NaN', 0", "'Bad', 100, -1"}) {
      assertThatThrownBy(() -> owner("BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','" + USER + "',true);"
          + "INSERT INTO cashflow_forecasts(tenant_id,week_start,category,amount_forecast,amount_actual,direction) VALUES ('"
          + A + "',current_date," + values + ",'inflow'); COMMIT;"))
          .isInstanceOf(IllegalStateException.class).hasMessageContaining("prévision");
    }
  }

  @Test void infiniteForecastDateIsRejected() throws Exception {
    mvc.perform(post("/api/v1/treasury/forecasts").with(jwt().jwt(b -> b.subject(USER)))
        .contentType("application/json").content("{\"week_start\":\"infinity\",\"category\":\"Invalid date\",\"direction\":\"inflow\",\"amount_forecast\":10}"))
        .andExpect(status().is4xxClientError());
  }

  @Test void forecastIncludesPartiallyPaidResidualsAndNeverConvertsBaseAmountsAgain() throws Exception {
    String supplier = UUID.randomUUID().toString();
    owner("INSERT INTO suppliers(id,tenant_id,name) VALUES ('" + supplier + "','" + A + "','Supplier forecast');"
        + "INSERT INTO ar_invoices(tenant_id,invoice_number,customer_id,due_date,subtotal,amount_paid,status,created_by) VALUES ('"
        + A + "','FC-AR','c0000001-0000-0000-0000-000000000000',current_date+1,1000,250,'partially_paid','" + USER + "');"
        + "INSERT INTO ap_invoices(tenant_id,invoice_number,supplier_id,due_date,subtotal,amount_paid,status,created_by) VALUES ('"
        + A + "','FC-AP','" + supplier + "',current_date+1,2000,500,'partially_paid','" + USER + "');"
        + "INSERT INTO bank_accounts(tenant_id,name,bank_name,currency,opening_balance) VALUES ('" + A + "','Forecast','Test','XOF',0)");
    assertThat(text("SELECT sum(inflow_ar)::text FROM treasury_13w_forecast_view WHERE tenant_id='" + A + "'" )).isEqualTo("750.00");
    assertThat(text("SELECT sum(outflow_ap)::text FROM treasury_13w_forecast_view WHERE tenant_id='" + A + "'" )).isEqualTo("1500.00");
    owner("UPDATE ar_invoices SET status='paid',amount_paid=total WHERE invoice_number='FC-AR';"
        + "UPDATE ap_invoices SET status='paid',amount_paid=total WHERE invoice_number='FC-AP'");
    assertThat(text("SELECT sum(inflow_ar+outflow_ap)::text FROM treasury_13w_forecast_view WHERE tenant_id='" + A + "'" )).isEqualTo("0");
    mvc.perform(get("/api/v1/treasury/views/forecast-13w").with(jwt().jwt(b -> b.subject(USER))))
        .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(13));
  }

  @Test void closeUsesMonthEndBookBalancesAndKeepsCurrenciesSeparate() throws Exception {
    String bank = UUID.randomUUID().toString();
    owner("INSERT INTO bank_accounts(id,tenant_id,name,bank_name,currency,opening_balance,opening_date) VALUES ('" + bank + "','" + A
        + "','Close XOF','Test','XOF',1000,'2026-10-01');"
        + "INSERT INTO bank_accounts(tenant_id,name,bank_name,currency,opening_balance,opening_date,is_active) VALUES "
        + "('" + A + "','Close EUR','Test','EUR',10.25,'2026-10-01',true),"
        + "('" + A + "','Inactive','Test','XOF',50,'2026-10-01',false),"
        + "('" + A + "','Later account','Test','XOF',9000,'2026-11-01',true);"
        + "INSERT INTO bank_transactions(tenant_id,bank_account_id,transaction_date,amount,description,transaction_type) VALUES "
        + "('" + A + "','" + bank + "','2026-10-20',200,'October','credit'),"
        + "('" + A + "','" + bank + "','2026-11-02',500,'November','credit')");
    mvc.perform(post("/api/v1/treasury/actions/close_treasury_period").with(jwt().jwt(b -> b.subject(USER)))
        .contentType("application/json").content("{\"_period\":\"2026-10\"}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.total_balance").value(1200));
    mvc.perform(get("/api/v1/treasury/views/close-history").with(jwt().jwt(b -> b.subject(USER))))
        .andExpect(status().isOk()).andExpect(jsonPath("$[0].balance_currency").value("XOF"))
        .andExpect(jsonPath("$[0].balance_basis").value("book_at_period_end"))
        .andExpect(jsonPath("$[0].balance_as_of").value("2026-10-31"))
        .andExpect(jsonPath("$[0].currency_totals.EUR").value(10.25))
        .andExpect(jsonPath("$[0].currency_totals.XOF").value(1250));
    assertThat(text("SELECT snapshot->'accounts'->0->>'balance' FROM treasury_period_closes WHERE tenant_id='" + A + "' AND period='2026-10'" )).isNotBlank();
    mvc.perform(post("/api/v1/treasury/actions/close_treasury_period").with(jwt().jwt(b -> b.subject(USER)))
        .contentType("application/json").content("{\"_period\":\"2026-10\"}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.total_balance").value(1200));
  }

  private static void owner(String sql) { PostgresFixture.execute(PostgresFixture.urlOf(DB), sql); }
  private static String text(String sql) { return PostgresFixture.textAsAdmin(DB, sql); }
}
