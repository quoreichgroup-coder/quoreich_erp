package com.quoreich.qerp.modules.downtime;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.ExactJsonPayload;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import java.util.Map;
import java.util.Set;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/** F024 staging relay. Database scope and permission checks remain authoritative. */
@RestController
@RequestMapping("/api/v1/downtime")
public class DowntimeController {
  /** Mêmes actions que la fonction de la base : DowntimeAvisSelonClasseIT compare les deux listes. */
  public static final Set<String> STOP_ACTIONS = Set.of("snapshot", "detail", "planned", "declare", "resume", "qualify", "cancel", "correct", "accept_duration",
      "confirm_running", "checks", "withdraw_check", "search_notices", "link_notice", "create_notice", "notify_maintenance", "end_breakdown", "withdraw_notice",
      "undo_resume", "gaps");

  private final Sql sql;

  public DowntimeController(Sql sql) { this.sql = sql; }

  @PostMapping("/imports/{action}")
  @Operation(operationId = "stageDowntimeImport", summary = "Stage a synthetic Downtime import batch for review")
  public JsonNode importBatch(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    if (!"stage_synthetic_batch".equals(action)) throw new ApiRefusal(404, "Action Downtime inconnue");
    return sql.call("downtime_import", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/pilot/{action}")
  @Operation(operationId = "downtimePilot", summary = "Pilote synthétique des points et événements Downtime")
  public JsonNode pilot(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    if (!java.util.Set.of("snapshot", "initialize_synthetic_points", "observe_point", "declare_event", "confirm_resumption").contains(action)) {
      throw new ApiRefusal(404, "Action Downtime inconnue");
    }
    return sql.call("downtime_pilot", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/master/{action}")
  @Operation(operationId = "downtimeMaster", summary = "Lignes, points d'arrêt, motifs, quarts et règles Downtime")
  public JsonNode master(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    if (!java.util.Set.of("snapshot", "search_equipment", "propose_reasons", "save_line", "save_point", "save_reason", "save_shift", "save_settings")
        .contains(action)) {
      throw new ApiRefusal(404, "Action Downtime inconnue");
    }
    return sql.call("downtime_master", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/stop/{action}")
  @Operation(operationId = "downtimeStop", summary = "Arrêts réels : registre, reprise, parts de motif et avis de maintenance")
  public JsonNode stop(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    if (!STOP_ACTIONS.contains(action)) {
      throw new ApiRefusal(404, "Action Downtime inconnue");
    }
    return sql.call("downtime_stop", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/report/{action}")
  @Operation(operationId = "downtimeReport", summary = "Indicateurs provisoires : temps requis, couverture, disponibilité par point et Pareto")
  public JsonNode report(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    if (!java.util.Set.of("summary", "contributions").contains(action)) {
      throw new ApiRefusal(404, "Action Downtime inconnue");
    }
    return sql.call("downtime_report", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/shift/{action}")
  @Operation(operationId = "downtimeShift", summary = "Relevé d'un quart : consignes, soumission, accusé de réception, approbation et réouverture")
  public JsonNode shift(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    if (!java.util.Set.of("list", "detail", "save_notes", "submit", "acknowledge", "approve", "return", "reopen").contains(action)) {
      throw new ApiRefusal(404, "Action Downtime inconnue");
    }
    return sql.call("downtime_shift", Map.of("_action", action, "_data", body));
  }

  @PostMapping("/official/{action}")
  @Operation(operationId = "downtimeOfficial", summary = "Rapport officiel des arrêts : aperçu, publication, versions et retrait")
  public JsonNode official(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    if (!java.util.Set.of("list", "preview", "detail", "publish", "withdraw").contains(action)) {
      throw new ApiRefusal(404, "Action Downtime inconnue");
    }
    return sql.call("downtime_official", Map.of("_action", action, "_data", body));
  }
}
