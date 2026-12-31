package com.quoreich.qerp.modules.documents;

import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.quoreich.qerp.platform.Sql;
import com.quoreich.qerp.platform.DatabaseRefusalAdvice;
import com.quoreich.qerp.modules.sales.SalesController;
import com.quoreich.qerp.modules.procurement.ProcurementController;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.ObjectMapper;

class DocumentItemControllerTest {
  private final Sql sql = mock(Sql.class);
  private final ObjectMapper json = new ObjectMapper();
  private final UUID id = UUID.randomUUID();
  private final org.springframework.test.web.servlet.MockMvc mvc =
      MockMvcBuilders.standaloneSetup(new DocumentItemController(sql), new SalesController(sql), new ProcurementController(sql, null))
          .setControllerAdvice(new DatabaseRefusalAdvice()).build();

  @Test void bindsScopeToEachDocumentsOwnRouteAndRetainsDecimalStrings() throws Exception {
    when(sql.call(eq("document_item_page"), anyMap())).thenReturn(json.createArrayNode());
    when(sql.call(eq("resolve_item_price"), anyMap())).thenReturn(json.readTree("""
        {"amount":"12345678901234.9876","matched":true}
        """));
    for (var route : Map.of("sales","sale","procurement","purchase","ar","ar","ap","ap").entrySet()) {
      String url = "/api/v1/" + route.getKey() + "/document-items";
      mvc.perform(get(url).param("tenant",id.toString())).andExpect(status().isOk());
      verify(sql).call("document_item_page",Sql.args("_side",route.getValue(),"_after",null,"_expected_tenant",id));
      mvc.perform(post(url + "/resolve-price").contentType(MediaType.APPLICATION_JSON)
          .content("{\"itemId\":\""+id+"\",\"date\":\"2026-11-30\",\"currency\":\"EUR\",\"quantity\":\"1.125\",\"unitId\":\""+id+"\"}"))
          .andExpect(status().isOk()).andExpect(jsonPath("$.amount").value("12345678901234.9876"));
      verify(sql).call("resolve_item_price", Sql.args("_side",route.getValue(),"_item_id",id,"_supplier_id",null,
          "_currency","EUR","_date",LocalDate.of(2026,11,30),"_quantity",new BigDecimal("1.125"),"_unit_id",id));
    }
  }

  @Test void openApi31PublishesBothDecimalRepresentations() throws Exception {
    var models = io.swagger.v3.core.converter.ModelConverters.getInstance(true);
    for (var field : Map.of(DocumentItemController.PriceRequest.class, "quantity",
        com.quoreich.qerp.invoice.CreateArInvoice.InvoiceLine.class, "unitPrice",
        ProcurementController.ReplenishmentPrice.class, "amount").entrySet()) {
      var model = models.read(field.getKey()).get(field.getKey().getSimpleName());
      var schema = (io.swagger.v3.oas.models.media.Schema<?>) model.getProperties().get(field.getValue());
      var encoded = json.readTree(io.swagger.v3.core.util.Json31.mapper().writeValueAsString(schema));
      org.assertj.core.api.Assertions.assertThat(encoded.get("type").isArray()).isTrue();
      org.assertj.core.api.Assertions.assertThat(encoded.get("type").valueStream().map(n -> n.asString()).toList())
          .containsExactlyInAnyOrder("string", "number");
    }
  }

  @Test void replenishmentManualEstimateAcceptsExactStringAndLegacyNumber() throws Exception {
    for (String amount : List.of("\"12345678901234.9876\"", "12345678901234.9876")) {
      mvc.perform(post("/api/v1/procurement/replenishment-proposals/" + id + "/price").contentType(MediaType.APPLICATION_JSON)
          .content("{\"amount\":" + amount + ",\"currency\":\"EUR\"}")).andExpect(status().isNoContent());
    }
    verify(sql, times(2)).call("resolve_replenishment_proposal_price",
        Sql.args("_id",id,"_amount","12345678901234.9876","_currency","EUR"));
  }

  @Test void replenishmentManualEstimateRejectsOutOfRangeAmountsBeforeCallingSql() throws Exception {
    for (String amount : List.of("\"1e+10000\"", "1e+10000", "\"1e-10000\"", "-1", "0.00001", "100000000000000", "null")) {
      mvc.perform(post("/api/v1/procurement/replenishment-proposals/" + id + "/price").contentType(MediaType.APPLICATION_JSON)
          .content("{\"amount\":" + amount + ",\"currency\":\"EUR\"}"))
          .andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.error").exists());
    }
    verifyNoInteractions(sql);
  }

  @Test void existingNumericSalesClientsKeepExactNestedUnitPrices() throws Exception {
    mvc.perform(post("/api/v1/sales/actions/create_sales_quotation").contentType(MediaType.APPLICATION_JSON)
        .content("""
          {"_lines":[{"unit_price":90071992547409.91}]}
          """)).andExpect(status().isOk());
    verify(sql).call("create_sales_quotation", Map.of("_lines",List.of(Map.of("unit_price",new BigDecimal("90071992547409.91")))));
  }
}
