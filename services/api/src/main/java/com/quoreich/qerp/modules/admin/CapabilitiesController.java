package com.quoreich.qerp.modules.admin;

import static com.quoreich.qerp.platform.Sql.args;

import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.Map;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Fonctionnalités activables par société et par module (V575), éteintes par défaut : demande, décision par une autre
 * personne, mise en service. Les droits, la société et la séparation des personnes sont contrôlés par la base.
 */
@RestController
@Tag(name = "Fonctionnalités", description = "Demande, décision et mise en service des fonctionnalités par module")
public class CapabilitiesController {

  private final Sql sql;

  public CapabilitiesController(Sql sql) {
    this.sql = sql;
  }

  @GetMapping("/api/v1/capabilities/mine")
  @Operation(operationId = "getMyCapabilities", summary = "Fonctionnalités que l'appelant peut effectivement utiliser, par module")
  public JsonNode mine() {
    return sql.call("my_capabilities");
  }

  @GetMapping("/api/v1/admin/capabilities")
  @Operation(operationId = "getCapabilityOverview", summary = "États, demandes et journal des fonctionnalités de la société")
  public JsonNode overview() {
    return sql.call("capability_overview");
  }

  @PostMapping("/api/v1/admin/capabilities/requests")
  @Operation(operationId = "requestCapabilityActivation", summary = "Demander l'activation (capability, module, reason)")
  public JsonNode request(@RequestBody Map<String, Object> b) {
    return sql.call("request_capability_activation",
        args("_capability", b.get("capability"), "_module", b.get("module"), "_reason", b.get("reason")));
  }

  @PostMapping("/api/v1/admin/capabilities/requests/{id}/decision")
  @Operation(operationId = "decideCapabilityRequest", summary = "Approuver ou refuser, par une autre personne (approve, comment)")
  public JsonNode decide(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("decide_capability_request", args("_request_id", id, "_approve", b.get("approve"), "_comment", b.get("comment")));
  }

  @PostMapping("/api/v1/admin/capabilities/requests/{id}/withdraw")
  @Operation(operationId = "withdrawCapabilityRequest", summary = "Retirer sa demande avant la mise en service")
  public JsonNode withdraw(@PathVariable UUID id) {
    return sql.call("withdraw_capability_request", args("_request_id", id));
  }

  @PostMapping("/api/v1/admin/capabilities/state")
  @Operation(operationId = "setCapabilityState",
      summary = "Mettre en service ou éteindre (capability, module, enabled, expectedVersion, reason)")
  public JsonNode state(@RequestBody Map<String, Object> b) {
    return sql.call("set_capability_state", args("_capability", b.get("capability"), "_module", b.get("module"),
        "_enabled", b.get("enabled"), "_expected_version", b.get("expectedVersion"), "_reason", b.get("reason")));
  }
}
