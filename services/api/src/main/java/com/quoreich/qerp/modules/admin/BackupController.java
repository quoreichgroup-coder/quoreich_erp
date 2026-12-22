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
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Demandes de sauvegarde (Dump) et de rechargement (Load) de la société (V413). L'API n'exécute rien et n'a accès ni aux
 * archives ni au journal : elle appelle les fonctions de la base, qui contrôlent le droit et la société.
 */
@RestController
@RequestMapping("/api/v1/admin/backups")
@Tag(name = "Sauvegardes", description = "Demandes de sauvegarde et de rechargement de la société, exécutées par le service sur site")
public class BackupController {

  private final Sql sql;

  public BackupController(Sql sql) {
    this.sql = sql;
  }

  @GetMapping
  @Operation(operationId = "getBackupOverview", summary = "État du service, archives et demandes de la société")
  public JsonNode overview() {
    return sql.call("backup_overview", args());
  }

  @PostMapping("/dumps")
  @Operation(operationId = "requestCompanyDump", summary = "Demander une sauvegarde de la société (reason)")
  public JsonNode dump(@RequestBody Map<String, Object> b) {
    return sql.call("request_company_dump", args("_reason", b.get("reason")));
  }

  @PostMapping("/loads")
  @Operation(operationId = "requestCompanyLoad", summary = "Demander un rechargement (archiveId, companyName exact, reason)")
  public JsonNode load(@RequestBody Map<String, Object> b) {
    return sql.call("request_company_load", args("_archive_id", b.get("archiveId"), "_company_name", b.get("companyName"), "_reason", b.get("reason")));
  }

  @PostMapping("/requests/{id}/decision")
  @Operation(operationId = "decideCompanyLoad", summary = "Approuver ou refuser un rechargement, par une autre personne (approve, comment)")
  public JsonNode decide(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("decide_company_load", args("_request_id", id, "_approve", b.get("approve"), "_comment", b.get("comment")));
  }

  @PostMapping("/requests/{id}/cancel")
  @Operation(operationId = "cancelBackupRequest", summary = "Annuler sa demande avant son exécution")
  public JsonNode cancel(@PathVariable UUID id) {
    return sql.call("cancel_backup_request", args("_request_id", id));
  }
}
