package com.quoreich.qerp.modules.production;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.quoreich.qerp.platform.DatabaseRefusalAdvice;
import com.quoreich.qerp.platform.ExactJsonPayload;
import com.quoreich.qerp.platform.Sql;
import java.math.BigDecimal;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import tools.jackson.databind.ObjectMapper;

class ProductionControllerTest {
  private final Sql sql = mock(Sql.class);
  private final ObjectMapper json = new ObjectMapper();
  private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new ProductionController(sql))
      .setControllerAdvice(new DatabaseRefusalAdvice()).build();

  @Test void preservesExactProductionVersionLotsAndMapsStateRefusals() throws Exception {
    when(sql.call(eq("production_version"), anyMap())).thenReturn(json.readTree("{\"tenant_id\":\"demo\"}"));
    mvc.perform(post("/api/v1/production/versions/create").contentType(MediaType.APPLICATION_JSON)
        .content("{\"lot_min\":0.000000001,\"lot_max\":9007199254740993.123456789}"))
        .andExpect(status().isOk());
    @SuppressWarnings("unchecked") ArgumentCaptor<Map<String,Object>> arguments = ArgumentCaptor.forClass(Map.class);
    verify(sql).call(eq("production_version"), arguments.capture());
    var body = (ExactJsonPayload) arguments.getValue().get("_data");
    assertThat(body.get("lot_min")).isEqualTo(new BigDecimal("0.000000001"));
    assertThat(body.get("lot_max")).isEqualTo(new BigDecimal("9007199254740993.123456789"));
    when(sql.call(eq("production_version"), anyMap())).thenThrow(
        new DataAccessResourceFailureException("refusal", new SQLException("Version approuvée active requise", "55000")));
    mvc.perform(post("/api/v1/production/versions/calculate").contentType(MediaType.APPLICATION_JSON).content("{}"))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("55000"));
  }

  @Test void passesExactNestedDecimalQuantitiesToTheSharedContract() throws Exception {
    when(sql.call(eq("production_bom"), anyMap())).thenReturn(json.readTree("{\"tenant_id\":\"demo\"}"));
    mvc.perform(post("/api/v1/production/boms/create").contentType(MediaType.APPLICATION_JSON)
        .content("""
          {"base_quantity":9007199254740993.123456789,"lines":[{"quantity":0.000000001}]}
          """)).andExpect(status().isOk());
    @SuppressWarnings("unchecked") ArgumentCaptor<Map<String,Object>> arguments = ArgumentCaptor.forClass(Map.class);
    verify(sql).call(eq("production_bom"), arguments.capture());
    assertThat(arguments.getValue().get("_action")).isEqualTo("create");
    assertThat(arguments.getValue().get("_data")).isInstanceOf(ExactJsonPayload.class);
    var body = (ExactJsonPayload) arguments.getValue().get("_data");
    assertThat(body.get("base_quantity")).isEqualTo(new BigDecimal("9007199254740993.123456789"));
    assertThat(((Map<?,?>) ((List<?>) body.get("lines")).getFirst()).get("quantity"))
        .isEqualTo(new BigDecimal("0.000000001"));
  }

  @Test void preservesStringQuantitiesAndStructureRoute() throws Exception {
    when(sql.call(eq("production_bom_structure"), anyMap())).thenReturn(json.readTree("{\"totals\":[]}"));
    mvc.perform(post("/api/v1/production/structure/explode").contentType(MediaType.APPLICATION_JSON)
        .content("{\"quantity\":\"9007199254740993.123456789\"}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.totals").isArray());
    verify(sql).call("production_bom_structure", Map.of("_action","explode",
        "_data",Map.of("quantity","9007199254740993.123456789")));
  }

  @Test void reportsWrongDocumentStateAsAConflictRatherThanAServerFailure() throws Exception {
    refuse("55000", "Seule la dernière révision approuvée peut être révisée");
    mvc.perform(post("/api/v1/production/boms/revise").contentType(MediaType.APPLICATION_JSON).content("{}"))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("55000"))
        .andExpect(jsonPath("$.error").value("Seule la dernière révision approuvée peut être révisée"));
  }

  @Test void reportsForecastStateRefusalsAsConflicts() throws Exception {
    when(sql.call(eq("production_forecast"), anyMap())).thenThrow(new DataAccessResourceFailureException("refused",
        new SQLException("ERROR: No published demand buckets\nWhere: private function context", "55000")));
    mvc.perform(post("/api/v1/production/forecasts/publish_mps").contentType(MediaType.APPLICATION_JSON).content("{}"))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("55000"))
        .andExpect(jsonPath("$.error").value("No published demand buckets"));
  }

  @Test void exposesStaleVersionForExplicitRecovery() throws Exception {
    refuse("40001", "Nomenclature modifiée : recharger");
    mvc.perform(post("/api/v1/production/boms/save").contentType(MediaType.APPLICATION_JSON).content("{}"))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("40001"));
  }

  @Test void preservesPermissionAndValidationRefusals() throws Exception {
    for (var refusal : Map.of("42501",403,"22023",422).entrySet()) {
      refuse(refusal.getKey(), "Refus métier");
      mvc.perform(post("/api/v1/production/boms/submit").contentType(MediaType.APPLICATION_JSON).content("{}"))
          .andExpect(status().is(refusal.getValue())).andExpect(jsonPath("$.code").value(refusal.getKey()));
    }
  }

  @Test void doesNotExposeUnexpectedDatabaseDetails() throws Exception {
    refuse("XX000", "secret-technical-detail");
    mvc.perform(post("/api/v1/production/boms/read").contentType(MediaType.APPLICATION_JSON).content("{}"))
        .andExpect(status().isInternalServerError())
        .andExpect(jsonPath("$.error").value("Le serveur a rencontré une erreur : réessayez, ou contactez l'administrateur"))
        .andExpect(jsonPath("$.code").doesNotExist());
  }

  @Test void rejectsArrayBodiesBeforeCallingTheDatabase() throws Exception {
    mvc.perform(post("/api/v1/production/boms/create").contentType(MediaType.APPLICATION_JSON).content("[]"))
        .andExpect(status().isBadRequest());
    verifyNoInteractions(sql);
  }

  @Test void relaysResourceProvenanceAndReportsDisabledBindingsAsConflicts() throws Exception {
    when(sql.call(eq("production_resources"), anyMap())).thenReturn(json.readTree("{\"tenant_id\":\"demo\",\"availability\":\"UNKNOWN\"}"));
    mvc.perform(post("/api/v1/production/resources/bind").contentType(MediaType.APPLICATION_JSON)
        .content("{\"source_version\":3,\"calendar_version\":4}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.availability").value("UNKNOWN"));
    verify(sql).call("production_resources", Map.of("_action","bind","_data",Map.of("source_version",3,"calendar_version",4)));
    when(sql.call(eq("production_resources"), anyMap())).thenThrow(new DataAccessResourceFailureException("refused",
        new SQLException("ERROR: Rattachement déjà désactivé","55000")));
    mvc.perform(post("/api/v1/production/resources/disable").contentType(MediaType.APPLICATION_JSON).content("{}"))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("55000"));
  }

  private void refuse(String state, String message) {
    when(sql.call(eq("production_bom"), anyMap())).thenThrow(new DataAccessResourceFailureException("refused",
        new SQLException("ERROR: " + message + "\nWhere: private function context",state)));
  }
}
