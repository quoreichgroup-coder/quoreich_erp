package com.quoreich.qerp.modules.admin;

import static com.quoreich.qerp.platform.Sql.args;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.Map;
import java.util.List;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Administration de la société : licences (lecture), modules (administrateur, par la RLS), règles de flux,
 * invitations (fonctions V31) et rattachement à une société (création ou code d'invitation).
 */
@RestController
@RequestMapping("/api/v1/admin")
@Tag(name = "Administration", description = "Licences, modules, règles de flux, invitations, rattachement à une société")
public class AdminController {

  private final Sql sql;

  public AdminController(Sql sql) {
    this.sql = sql;
  }

  @GetMapping("/licenses")
  @Operation(operationId = "listLicenses", summary = "Licences de la société")
  public JsonNode licenses() {
    return sql.list("SELECT * FROM public.licenses ORDER BY module_name");
  }

  @GetMapping("/modules")
  @Operation(operationId = "listTenantModules", summary = "Modules de la société et leur statut")
  public JsonNode modules() {
    return sql.list("SELECT * FROM public.tenant_modules ORDER BY module_name");
  }

  @PostMapping("/modules/{module}/activate")
  @Operation(operationId = "activateModule", summary = "Activer un module (administrateur de la société)")
  public JsonNode activate(@PathVariable String module, @RequestBody(required = false) Map<String, Object> b) {
    Object modules = b == null ? null : b.get("modules");
    if (!(modules instanceof List<?>)) throw new ApiRefusal(422, "Confirmez le groupe complet de modules et de dépendances");
    return sql.call("activate_module_group", args("_module", module, "_modules", modules));
  }

  @PostMapping("/modules/{module}/preview")
  public JsonNode previewActivation(@PathVariable String module) {
    return sql.call("preview_module_activation", args("_module", module));
  }

  @PostMapping("/modules/{module}/deactivate")
  @Operation(operationId = "deactivateModule", summary = "Désactiver un module (administrateur de la société)")
  public JsonNode deactivate(@PathVariable String module) {
    return sql.call("deactivate_company_module", args("_module", module));
  }

  @GetMapping("/workflow-rules")
  @Operation(operationId = "listWorkflowRules", summary = "Règles de flux de la société")
  public JsonNode workflowRules() {
    return sql.list("SELECT * FROM public.workflow_rules ORDER BY created_at DESC");
  }

  @GetMapping("/invitations")
  @Operation(operationId = "listInvitations", summary = "Invitations de la société (administrateurs)")
  public JsonNode invitations() {
    return sql.list("SELECT id, code, role_id, note, created_at, expires_at, used_at, used_by, revoked_at FROM public.tenant_invitations ORDER BY created_at DESC LIMIT 200");
  }

  @PostMapping("/invitations")
  @Operation(operationId = "createInvitation", summary = "Émettre un code d'invitation (rôle, durée 1 à 30 jours, note)")
  public JsonNode createInvitation(@RequestBody Map<String, Object> b) {
    return sql.call("create_tenant_invitation", args("_role_id", b.get("roleId"), "_valid_days", b.get("validDays"), "_note", b.get("note")));
  }

  @PostMapping("/invitations/{id}/revoke")
  @Operation(operationId = "revokeInvitation", summary = "Révoquer une invitation")
  public JsonNode revokeInvitation(@PathVariable UUID id) {
    return sql.call("revoke_tenant_invitation", args("_id", id));
  }

  @PostMapping("/onboarding/{mode}")
  @Operation(operationId = "joinOrCreateTenant", summary = "Créer sa société (create) ou la rejoindre par un code d'invitation (join)")
  public JsonNode onboarding(@PathVariable String mode, @RequestBody Map<String, Object> b) {
    String fn = switch (mode) {
      case "create" -> "create_tenant_for_user";
      case "join" -> "join_tenant";
      default -> throw new ApiRefusal(404, "Opération inconnue : " + mode);
    };
    return sql.call(fn, args("_tenant_name", b.get("value")));
  }
}
