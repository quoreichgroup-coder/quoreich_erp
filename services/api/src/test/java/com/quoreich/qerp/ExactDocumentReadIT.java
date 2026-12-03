package com.quoreich.qerp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest
@AutoConfigureMockMvc
class ExactDocumentReadIT {
  private static final String DATABASE = "qerp_it_exact_document_read";
  private static final String A = PostgresFixture.ALPHA_TENANT;
  private static final String ACTOR = PostgresFixture.ALPHA_USER;
  private static final String QUANTITY = "12345678901234.5678";
  private static final String PRICE = "0.1251";
  private static final String LEGACY_TOTAL = "90071992547409.91";

  @Autowired private MockMvc mvc;
  @Autowired private ObjectMapper json;

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    PostgresFixture.configureContext(DATABASE, registry);
  }

  @BeforeEach
  void prepare() {
    PostgresFixture.loadReferenceDatasetOnce(DATABASE);
    PostgresFixture.applySyscohada(DATABASE, A);
    PostgresFixture.grantRoles(DATABASE, ACTOR, "admin", A);
  }

  @Test
  void documentReadsExposeExactQuantitiesAndPrices() throws Exception {
    String supplier = supplier("devises");
    String pr = write(post("/api/v1/procurement/documents/PR"), """
        {"description":"Exact PR","lines":[{"description":"Exact","quantity":"%s","estimated_unit_cost":"%s"}]}
        """.formatted(QUANTITY, PRICE), 201).get("id").asString();
    String po = write(post("/api/v1/procurement/documents/PO"), """
        {"supplier_id":"%s","currency":"EUR","exchange_rate":"2","lines":[{"description":"Exact","quantity":"%s","unit_cost":"%s"}]}
        """.formatted(supplier, QUANTITY, PRICE), 201).get("id").asString();
    assertLine(find(read("/api/v1/procurement/requisitions"), pr).get("lines").get(0), PRICE, null);
    assertLine(find(read("/api/v1/procurement/purchase-orders"), po).get("lines").get(0), "0.2502", PRICE);

    String customer = write(post("/api/v1/customers"), """
        {"name":"Client décimales exactes"}
        """, 201).get("id").asString();
    String quote = UUID.randomUUID().toString();
    String order = UUID.randomUUID().toString();
    PostgresFixture.execute(PostgresFixture.urlOf(DATABASE), """
        INSERT INTO public.quotations(id,tenant_id,customer_id,created_by,currency,exchange_rate)
          VALUES ('%1$s','%3$s','%4$s','%5$s','EUR',2);
        INSERT INTO public.sales_orders(id,tenant_id,customer_id,created_by,currency,exchange_rate)
          VALUES ('%2$s','%3$s','%4$s','%5$s','EUR',2);
        INSERT INTO public.quote_lines(quotation_id,description,quantity,unit_price,fx_unit_price)
          VALUES ('%1$s','Exact',%6$s,%7$s,%7$s);
        INSERT INTO public.so_lines(so_id,description,quantity,unit_price,fx_unit_price)
          VALUES ('%2$s','Exact',%6$s,%7$s,%7$s);
        """.formatted(quote, order, A, customer, ACTOR, QUANTITY, PRICE));
    assertLine(read("/api/v1/sales/quotations/" + quote + "/lines").get(0), "0.25", PRICE);
    assertLine(read("/api/v1/sales/orders/" + order + "/lines").get(0), "0.25", PRICE);

    String invoice = write(post("/api/v1/ap/invoices/with-lines"), """
        {"header":{"supplier_id":"%s","invoice_number":"EXACT-DEV","invoice_date":"2026-11-30","due_date":"2026-12-01","currency":"EUR","exchange_rate":"2"},
         "lines":[{"description":"Exact","quantity":"%s","unit_price":"%s","fx_unit_price":"%s"}]}
        """.formatted(supplier, QUANTITY, PRICE, PRICE), 201).get("id").asString();
    assertLine(read("/api/v1/ap/invoices/" + invoice + "/lines").get(0), "0.25", PRICE);
  }

  @Test
  void legacyInvoiceReopensAndSavesItsExactSubtotalAndControlTotal() throws Exception {
    String supplier = supplier("historique");
    String invoice = write(post("/api/v1/ap/invoices"), """
        {"supplier_id":"%s","invoice_number":"EXACT-LEGACY","invoice_date":"2026-11-30","due_date":"2026-12-01",
         "subtotal":"%s","total":"%s","control_total":"%s","tax_amount":0}
        """.formatted(supplier, LEGACY_TOTAL, LEGACY_TOTAL, LEGACY_TOTAL), 201).get("id").asString();
    assertThat(read("/api/v1/ap/invoices/" + invoice + "/lines").isEmpty()).isTrue();
    var historical = find(read("/api/v1/ap/invoices"), invoice);
    assertThat(historical.path("subtotal_text").asString()).isEqualTo(LEGACY_TOTAL);
    assertThat(historical.path("control_total_text").asString()).isEqualTo(LEGACY_TOTAL);

    write(put("/api/v1/ap/invoices/" + invoice + "/with-lines"), """
        {"header":{"supplier_id":"%s","invoice_number":"EXACT-LEGACY","invoice_date":"2026-11-30","due_date":"2027-01-02","control_total":"%s"},
         "lines":[{"description":"Montant facturé","quantity":1,"unit_price":"%s"}]}
        """.formatted(supplier, historical.get("control_total_text").asString(), historical.get("subtotal_text").asString()), 200);
    var saved = find(read("/api/v1/ap/invoices"), invoice);
    assertThat(saved.path("subtotal_text").asString()).isEqualTo(LEGACY_TOTAL);
    assertThat(saved.path("control_total_text").asString()).isEqualTo(LEGACY_TOTAL);
    assertThat(saved.path("due_date").asString()).isEqualTo("2027-01-02");
    assertThat(read("/api/v1/ap/invoices/" + invoice + "/lines").get(0).path("base_price_text").asString()).isEqualTo(LEGACY_TOTAL);
  }

  @Test
  void paginationRejectsACompanyDifferentFromTheAuthenticatedProfile() throws Exception {
    for (String module : List.of("sales", "procurement", "ar", "ap")) {
      String path = "/api/v1/" + module + "/document-items";
      mvc.perform(get(path).param("tenant", A).with(asActor())).andExpect(status().isOk());
      mvc.perform(get(path).param("tenant", PostgresFixture.BETA_TENANT).with(asActor()))
          .andExpect(status().isForbidden()).andExpect(jsonPath("$.error").value("Société active modifiée"));
    }
  }

  private static void assertLine(JsonNode line, String basePrice, String foreignPrice) {
    assertThat(line.path("quantity_text").asString()).isEqualTo(QUANTITY);
    assertThat(line.path("base_price_text").asString()).isEqualTo(basePrice);
    if (foreignPrice != null) assertThat(line.path("currency_price_text").asString()).isEqualTo(foreignPrice);
  }

  private String supplier(String qualifier) throws Exception {
    return write(post("/api/v1/ap/suppliers"), """
        {"name":"Fournisseur exact %s"}
        """.formatted(qualifier), 201).get("id").asString();
  }

  private static RequestPostProcessor asActor() {
    return jwt().jwt(b -> b.subject(ACTOR));
  }

  private JsonNode write(MockHttpServletRequestBuilder request, String body, int statusCode) throws Exception {
    return json.readTree(mvc.perform(request.with(asActor()).contentType(MediaType.APPLICATION_JSON).content(body))
        .andExpect(status().is(statusCode)).andReturn().getResponse().getContentAsString());
  }

  private JsonNode read(String path) throws Exception {
    return json.readTree(mvc.perform(get(path).with(asActor())).andExpect(status().isOk())
        .andReturn().getResponse().getContentAsString());
  }

  private static JsonNode find(JsonNode rows, String id) {
    return rows.valueStream().filter(row -> row.path("id").asString().equals(id)).findFirst().orElseThrow();
  }
}
