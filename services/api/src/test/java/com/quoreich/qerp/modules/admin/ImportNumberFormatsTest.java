package com.quoreich.qerp.modules.admin;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anySet;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.quoreich.qerp.platform.Sql;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class ImportNumberFormatsTest {

  private final Sql sql = mock(Sql.class);
  private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new DataImportController(sql)).build();
  private final List<Map<String, Object>> inserted = new ArrayList<>();
  private final ObjectMapper json = new ObjectMapper();

  @BeforeEach
  void captureInserts() {
    for (String entity : List.of("ar_invoices", "ap_invoices", "customers")) {
      when(sql.insert(eq(entity), anyMap(), anySet(), anyMap())).thenAnswer(invocation -> {
        inserted.add(invocation.getArgument(1));
        return null;
      });
    }
  }

  @Test
  void importsFrenchGroupsAndKeepsOptionalZeroDistinctFromAbsence() throws Exception {
    JsonNode result = importRows("""
        {"entity":"ar_invoices","number_format":"fr","rows":[
          {"invoice_number":"A","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"12,50","tax_amount":" "},
          {"invoice_number":"B","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"1 234,50"},
          {"invoice_number":"C","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"1\u00a0234,50"},
          {"invoice_number":"D","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"1\u202f234,50"},
          {"invoice_number":"E","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"0,00","subtotal":"-1,5","tax_amount":"1,50"}
        ]}
        """);

    assertThat(result.get("inserted").asInt()).isEqualTo(5);
    assertThat(inserted).extracting(row -> row.get("total"))
        .containsExactly(new BigDecimal("12.50"), new BigDecimal("1234.50"),
            new BigDecimal("1234.50"), new BigDecimal("1234.50"), new BigDecimal("0.00"));
    assertThat(inserted.getFirst()).doesNotContainKey("tax_amount").containsEntry("subtotal", new BigDecimal("12.50"));
    assertThat(inserted.getLast()).containsEntry("subtotal", new BigDecimal("-1.5"));
  }

  @Test
  void declaresEnglishGroupingAndPreservesAmountsBeyondDoublePrecision() throws Exception {
    JsonNode result = importRows("""
        {"entity":"ar_invoices","number_format":"en","rows":[
          {"invoice_number":"A","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"1,234.50"},
          {"invoice_number":"B","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"9,007,199,254,740,993.25"},
          {"invoice_number":"C","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":9007199254740993.25}
        ]}
        """);

    assertThat(result.get("inserted").asInt()).isEqualTo(3);
    assertThat(inserted).extracting(row -> row.get("total"))
        .containsExactly(new BigDecimal("1234.50"), new BigDecimal("9007199254740993.25"),
            new BigDecimal("9007199254740993.25"));
  }

  @Test
  void identifiesMalformedFieldsAndStillInsertsOtherRows() throws Exception {
    JsonNode result = importRows("""
        {"entity":"ar_invoices","number_format":"fr","rows":[
          {"invoice_number":"A","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"1,234.50","tax_amount":"NaN"},
          {"invoice_number":"B","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"1 23,50"},
          {"invoice_number":"C","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"12,50 USD"},
          {"invoice_number":"D","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"0,25"},
          {"invoice_number":"E","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"Infinity"}
        ]}
        """);

    assertThat(result.get("inserted").asInt()).isEqualTo(1);
    assertThat(result.get("skipped").asInt()).isEqualTo(4);
    JsonNode errors = result.get("errors");
    assertThat(errors.get(0).get("row").asInt()).isEqualTo(1);
    assertThat(errors.get(0).get("message").asString()).contains("total", "tax_amount");
    assertThat(errors.get(3).get("row").asInt()).isEqualTo(5);
    assertThat(errors.get(3).get("message").asString()).contains("total");
    assertThat(inserted.getFirst()).containsEntry("total", new BigDecimal("0.25"));
  }

  @Test
  void keepsCanonicalValuesCompatibleAndRejectsUndeclaredComma() throws Exception {
    JsonNode result = importRows("""
        {"entity":"ar_invoices","rows":[
          {"invoice_number":"A","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"-12.50","subtotal":"0.00","tax_amount":"-12.50"},
          {"invoice_number":"B","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"12,50"},
          {"invoice_number":"C","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":42.25}
        ]}
        """);

    assertThat(result.get("inserted").asInt()).isEqualTo(2);
    assertThat(result.get("errors").get(0).get("message").asString()).contains("total");
    assertThat(inserted.getFirst()).containsEntry("total", new BigDecimal("-12.50"))
        .containsEntry("subtotal", new BigDecimal("0.00")).containsEntry("tax_amount", new BigDecimal("-12.50"));
    assertThat(inserted.getLast()).containsEntry("subtotal", new BigDecimal("42.25"));
  }

  @Test
  void keepsSignedPaymentTermsAndExistingRounding() throws Exception {
    JsonNode result = importRows("""
        {"entity":"customers","number_format":"fr","rows":[
          {"name":"A","payment_terms":"-2,50"},
          {"name":"B","payment_terms":"0"},
          {"name":"C","payment_terms":" "},
          {"name":"D","payment_terms":"invalid"}
        ]}
        """);

    assertThat(result.get("inserted").asInt()).isEqualTo(3);
    assertThat(result.get("errors").get(0).get("message").asString()).contains("payment_terms");
    assertThat(inserted).extracting(row -> row.get("payment_terms"))
        .containsExactly(-2, 0, 30);
  }

  @Test
  void neverInsertsAnInvalidRequiredAmount() throws Exception {
    JsonNode result = importRows("""
        {"entity":"ar_invoices","number_format":"en","rows":[
          {"invoice_number":"A","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"12.50 USD"}
        ]}
        """);

    assertThat(result.get("inserted").asInt()).isZero();
    assertThat(result.get("errors").get(0).get("message").asString()).contains("total");
    verifyNoInteractions(sql);
  }

  @Test
  void skipsInvoicesThatWouldOverflowAndPassesExactInRangeAmountsToStorage() throws Exception {
    JsonNode result = importRows("""
        {"entity":"ap_invoices","number_format":"en","rows":[
          {"invoice_number":"A","supplier_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"10000000000000000.00"},
          {"invoice_number":"B","supplier_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"12.50","subtotal":"9999999999999999.995","tax_amount":"-9999999999999999.995"},
          {"invoice_number":"C","supplier_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"9999999999999999.9949","subtotal":"9999999999999999.9949","tax_amount":"0.00"}
        ]}
        """);

    assertThat(result.get("inserted").asInt()).isEqualTo(1);
    assertThat(result.get("skipped").asInt()).isEqualTo(2);
    JsonNode errors = result.get("errors");
    assertThat(errors.get(0).get("row").asInt()).isEqualTo(1);
    assertThat(errors.get(0).get("message").asString()).contains("total");
    assertThat(errors.get(1).get("row").asInt()).isEqualTo(2);
    assertThat(errors.get(1).get("message").asString()).contains("subtotal", "tax_amount");
    assertThat(inserted).singleElement().satisfies(row -> assertThat(row)
        .containsEntry("total", new BigDecimal("9999999999999999.9949"))
        .containsEntry("subtotal", new BigDecimal("9999999999999999.9949"))
        .containsEntry("tax_amount", new BigDecimal("0.00")));
  }

  @Test
  void groupsMissingAndMalformedFieldsInTheSameRowDiagnostic() throws Exception {
    JsonNode result = importRows("""
        {"entity":"ar_invoices","number_format":"fr","rows":[
          {"invoice_number":"A","customer_id":"11111111-1111-1111-1111-111111111111","total":"12,50 USD"},
          {"invoice_number":"B","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","tax_amount":"invalid"}
        ]}
        """);

    assertThat(result.get("skipped").asInt()).isEqualTo(2);
    assertThat(result.get("errors").get(0).get("message").asString()).contains("due_date", "total");
    String secondError = result.get("errors").get(1).get("message").asString();
    assertThat(secondError).contains("tax_amount").containsOnlyOnce("total");
    verifyNoInteractions(sql);
  }

  @Test
  void treatsBomAndUnicodeLineSeparatorsAsSurroundingWhitespace() throws Exception {
    JsonNode result = importRows("""
        {"entity":"ar_invoices","number_format":"fr","rows":[
          {"invoice_number":"A","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-07-23","total":"\uFEFF\u202812,50\u2029","tax_amount":"\u2029\uFEFF\u2028"}
        ]}
        """);

    assertThat(result.get("inserted").asInt()).isEqualTo(1);
    assertThat(inserted).singleElement().satisfies(row -> assertThat(row)
        .containsEntry("total", new BigDecimal("12.50")).doesNotContainKey("tax_amount"));
  }

  @Test
  void completesTheMissingAmountAndRefusesInconsistentOnes() throws Exception {
    JsonNode result = importRows("""
        {"entity":"ap_invoices","number_format":"fr","rows":[
          {"invoice_number":"A","supplier_id":"11111111-1111-1111-1111-111111111111","due_date":"10/03/2026","invoice_date":"05/02/2026","total":"118 000","tax_amount":"18 000"},
          {"invoice_number":"B","supplier_id":"11111111-1111-1111-1111-111111111111","due_date":"2026-03-10","total":"118 000","subtotal":"100 000","currency":"EUR"},
          {"invoice_number":"C","supplier_id":"11111111-1111-1111-1111-111111111111","due_date":"10/03/2026","total":"118 000","subtotal":"100 000","tax_amount":"17 000"},
          {"invoice_number":"D","supplier_id":"11111111-1111-1111-1111-111111111111","due_date":"31/02/2026","total":"1"},
          {"invoice_number":"E","supplier_id":"11111111-1111-1111-1111-111111111111","due_date":"10/03/2026","total":"100 000","amount_paid":"40 000"},
          {"invoice_number":"F","supplier_id":"11111111-1111-1111-1111-111111111111","due_date":"10/03/2026","total":"1","status":"paid"}
        ]}
        """);

    assertThat(result.get("inserted").asInt()).isEqualTo(2);
    assertThat(inserted.getFirst()).containsEntry("subtotal", new BigDecimal("100000.00"))
        .containsEntry("invoice_date", "2026-02-05").containsEntry("due_date", "2026-03-10");
    assertThat(inserted.getLast()).containsEntry("tax_amount", new BigDecimal("18000.00"))
        .containsEntry("fx_subtotal", new BigDecimal("100000")).containsEntry("fx_tax_amount", new BigDecimal("18000.00"));
    JsonNode errors = result.get("errors");
    assertThat(errors.get(0).get("message").asString()).contains("Montants incohérents");
    assertThat(errors.get(1).get("message").asString()).contains("due_date", "Date inexistante");
    assertThat(errors.get(2).get("message").asString()).contains("reprise des soldes d'ouverture");
    assertThat(errors.get(3).get("message").asString()).contains("status");
  }

  @Test
  void refusesADayMonthDateWithoutTheFrenchFormat() throws Exception {
    JsonNode result = importRows("""
        {"entity":"ar_invoices","number_format":"en","rows":[
          {"invoice_number":"A","customer_id":"11111111-1111-1111-1111-111111111111","due_date":"05/02/2026","total":"1"}
        ]}
        """);
    assertThat(result.get("errors").get(0).get("message").asString()).contains("AAAA-MM-JJ");
  }

  @Test
  void findsThePartyByNameOrTaxNumber() throws Exception {
    when(sql.list("SELECT id, name, tax_id FROM public.customers ORDER BY id")).thenReturn(json.readTree("""
        [{"id":"a","name":"SODIGAZ","tax_id":"BF1"},{"id":"b","name":"Kossodo","tax_id":null},{"id":"c","name":"kossodo ","tax_id":null}]
        """));
    JsonNode result = importRows("""
        {"entity":"ar_invoices","rows":[
          {"invoice_number":"A","customer_id":"sodigaz","due_date":"2026-07-23","total":"1"},
          {"invoice_number":"B","customer_id":"bf1","due_date":"2026-07-23","total":"1"},
          {"invoice_number":"C","customer_id":"Kossodo","due_date":"2026-07-23","total":"1"},
          {"invoice_number":"D","customer_id":"Inconnu","due_date":"2026-07-23","total":"1"}
        ]}
        """);
    assertThat(inserted).extracting(row -> row.get("customer_id")).containsExactly("a", "a");
    assertThat(result.get("errors").get(0).get("message").asString()).contains("Plusieurs tiers");
    assertThat(result.get("errors").get(1).get("message").asString()).contains("Aucun tiers");
  }

  private JsonNode importRows(String body) throws Exception {
    String response = mvc.perform(post("/api/v1/import").contentType(MediaType.APPLICATION_JSON).content(body))
        .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    return json.readTree(response);
  }
}
