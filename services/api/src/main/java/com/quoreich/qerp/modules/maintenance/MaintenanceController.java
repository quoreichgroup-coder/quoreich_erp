package com.quoreich.qerp.modules.maintenance;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.ExactJsonPayload;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.Map;
import java.util.Set;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Maintenance (EAM, V265) : un seul point d'entrée en base, {@code public.maintenance(_action, _data)}, qui contrôle
 * module, droits, société, version et idempotence. L'API ne fait que le relayer, comme le nuage (rpc PostgREST).
 */
@RestController
@RequestMapping("/api/v1/maintenance")
@Tag(name = "Maintenance", description = "Équipements, notifications et ordres de travail de maintenance corrective")
public class MaintenanceController {

  static final Set<String> ACTIONS = Set.of("maintenance");

  private final Sql sql;

  public MaintenanceController(Sql sql) {
    this.sql = sql;
  }

  @PostMapping("/actions/{function}")
  @Operation(operationId = "runMaintenanceAction", summary = "Opération de maintenance (fonction de la liste autorisée, arguments nommés)")
  public JsonNode action(@PathVariable String function, @RequestBody(required = false) ExactJsonPayload a) {
    if (!ACTIONS.contains(function)) throw new ApiRefusal(404, "Opération inconnue : " + function);
    return sql.call(function, a == null ? Map.of() : a);
  }
}
