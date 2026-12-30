package com.quoreich.qerp.modules.approvals;

import static com.quoreich.qerp.platform.Sql.args;

import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/** Délégation des approbations d'achat et de factures fournisseurs (V617) ; toutes les règles sont dans la base. */
@RestController
@RequestMapping("/api/v1/approval-delegations")
public class ApprovalDelegationsController {
  private static final Set<String> SETTINGS = Set.of("enabled", "max_days");

  private final Sql sql;

  public ApprovalDelegationsController(Sql sql) { this.sql = sql; }

  @GetMapping
  @Operation(operationId = "listApprovalDelegations", summary = "Délégations de l'utilisateur (toutes pour un administrateur)")
  public JsonNode list() {
    return sql.list("SELECT * FROM public.approval_delegations ORDER BY created_at DESC, id LIMIT 200");
  }

  @GetMapping("/mine")
  @Operation(operationId = "listMyDelegatedApprovals", summary = "Approbations que l'utilisateur peut prendre aujourd'hui au nom d'autres personnes")
  public JsonNode mine() {
    return sql.call("my_delegated_approvals");
  }

  @PostMapping
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createApprovalDelegation", summary = "Déléguer ses approbations (ou celles d'un autre, administrateur)")
  public JsonNode create(@RequestBody Map<String, Object> b) {
    return sql.call("create_approval_delegation", args("_delegate_id", b.get("delegate_id"), "_doc_types", b.get("doc_types"), "_valid_from", b.get("valid_from"),
        "_valid_to", b.get("valid_to"), "_reason", b.get("reason"), "_delegator_id", b.get("delegator_id")));
  }

  @PostMapping("/{id}/revoke")
  @Operation(operationId = "revokeApprovalDelegation", summary = "Retirer une délégation")
  public JsonNode revoke(@PathVariable UUID id) {
    return sql.call("revoke_approval_delegation", args("_id", id));
  }

  @GetMapping("/settings")
  @Operation(operationId = "getApprovalDelegationSettings", summary = "Réglages de la délégation (vide : réglages par défaut)")
  public JsonNode settings() {
    return sql.one("SELECT enabled, max_days FROM public.approval_delegation_settings");
  }

  @PutMapping("/settings")
  @Operation(operationId = "saveApprovalDelegationSettings", summary = "Enregistrer les réglages de la délégation (administrateur)")
  public JsonNode saveSettings(@RequestBody Map<String, Object> body) {
    return sql.upsert("approval_delegation_settings", body, SETTINGS, List.of("tenant_id"));
  }
}
