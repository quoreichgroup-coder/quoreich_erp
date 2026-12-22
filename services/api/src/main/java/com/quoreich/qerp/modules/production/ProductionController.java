package com.quoreich.qerp.modules.production;

import com.quoreich.qerp.platform.ExactJsonPayload;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import java.util.Map;
import org.springframework.web.bind.annotation.*;
import tools.jackson.databind.JsonNode;

/** Tenant and permission checks remain authoritative in the shared database contract. */
@RestController
@RequestMapping("/api/v1/production")
public class ProductionController {
  private final Sql sql;
  public ProductionController(Sql sql) { this.sql = sql; }

  @PostMapping("/forecasts/{action}")
  @Operation(operationId = "productionForecast", summary = "Enregistrer et consulter les versions de prévisions de production")
  public JsonNode forecasts(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    return sql.call("production_forecast", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/settings/{action}")
  @Operation(operationId = "productionSettings", summary = "Lire et modifier les paramètres de la production")
  public JsonNode settings(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    return sql.call("production_settings", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/orders/{action}")
  @Operation(operationId = "productionOrders", summary = "Ordres de fabrication : création, lancement, sorties, confirmations, entrées, clôture")
  public JsonNode orders(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    return sql.call("production_order", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/boms/{action}")
  @Operation(operationId = "productionBom", summary = "Consulter et préparer les nomenclatures en brouillon")
  public JsonNode action(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    return sql.call("production_bom", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/structure/{action}")
  @Operation(operationId = "productionBomStructure", summary = "Liens de révisions et calcul des composants")
  public JsonNode structure(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    return sql.call("production_bom_structure", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/resources/{action}")
  @Operation(operationId = "productionResources", summary = "Rattacher les postes Maintenance aux sites de production")
  public JsonNode resources(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    return sql.call("production_resources", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/routings/{action}")
  @Operation(operationId = "productionRouting", summary = "Préparer les gammes discrètes et calculer leurs temps exacts")
  public JsonNode routings(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    return sql.call("production_routing", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/versions/{action}")
  @Operation(operationId = "productionVersion", summary = "Associer les nomenclatures et gammes approuvées en versions productives")
  public JsonNode versions(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    return sql.call("production_version", Map.of("_action", action, "_data", body));
  }
}
