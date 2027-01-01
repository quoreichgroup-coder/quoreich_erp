package com.quoreich.qerp.modules.documents;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** Portail fournisseur (V660), côté société : réglages, accès de chaque fournisseur, réponses à traiter. */
@RestController
@RequestMapping("/api/v1/procurement")
@Tag(name = "Accès des fournisseurs au portail", description = "Réglages, invitations et réponses reçues")
public class SupplierPortalAccessController {
  private final Sql sql;
  private final SupplierPortalService portal;
  private final Path files;

  SupplierPortalAccessController(Sql sql, SupplierPortalService portal, @Value("${qerp.files.dir:./data/files}") String filesDir) {
    this.sql = sql;
    this.portal = portal;
    this.files = Path.of(filesDir).toAbsolutePath().normalize();
  }

  @GetMapping("/portal-settings")
  @Operation(operationId = "getSupplierPortalSettings", summary = "Réglages du portail fournisseur")
  public JsonNode settings() {
    return configured(sql.call("purchase_portal_settings_read"));
  }

  @PutMapping("/portal-settings")
  @Operation(operationId = "saveSupplierPortalSettings", summary = "Enregistrer les réglages du portail (droit procurement.settings)")
  public JsonNode saveSettings(@RequestBody Map<String, Object> body) {
    return configured(sql.call("purchase_portal_settings_save", Sql.args("_data", body)));
  }

  @GetMapping("/suppliers/{id}/portal")
  @Operation(operationId = "getSupplierPortalAccess", summary = "Accès d'un fournisseur au portail (droit procurement.portal)")
  public JsonNode access(@PathVariable UUID id) {
    return configured(sql.call("purchase_portal_access_read", Sql.args("_supplier", id)));
  }

  @PostMapping("/suppliers/{id}/portal")
  @Operation(operationId = "inviteSupplierToPortal", summary = "Ouvrir ou prolonger l'accès, et envoyer l'invitation si demandé")
  public JsonNode invite(@PathVariable UUID id, @RequestBody Invitation b) {
    ObjectNode access = (ObjectNode) sql.call("purchase_portal_invite", Sql.args("_supplier", id, "_language", "en".equals(b.language()) ? "en" : "fr", "_rfq", b.rfqId()));
    boolean sent = Boolean.TRUE.equals(b.send()) && portal.invite(access);
    access.remove("mail");
    access.remove("access_id");
    return configured(access.put("sent", sent));
  }

  @PostMapping("/suppliers/{id}/portal/revoke")
  @Operation(operationId = "revokeSupplierPortalAccess", summary = "Fermer l'accès et les sessions ouvertes")
  public JsonNode revoke(@PathVariable UUID id) {
    return configured(sql.call("purchase_portal_revoke", Sql.args("_supplier", id)));
  }

  @GetMapping("/portal-submissions")
  @Operation(operationId = "listSupplierPortalSubmissions", summary = "Réponses des fournisseurs, les plus récentes d'abord")
  public JsonNode submissions() {
    return sql.list("SELECT p.*, jsonb_build_object('name', s.name) AS suppliers, CASE WHEN o.id IS NOT NULL THEN jsonb_build_object('po_number', o.po_number, 'supply_type', o.supply_type) END AS purchase_orders,"
        + " CASE WHEN r.id IS NOT NULL THEN jsonb_build_object('rfq_number', r.rfq_number) END AS rfqs FROM public.purchase_portal_submissions p JOIN public.suppliers s ON s.id = p.supplier_id"
        + " LEFT JOIN public.purchase_orders o ON o.id = p.po_id LEFT JOIN public.rfqs r ON r.id = p.rfq_id WHERE p.status <> 'superseded' ORDER BY (p.status = 'pending') DESC, p.created_at DESC LIMIT 1000");
  }

  @PostMapping("/portal-submissions/{id}/decide")
  @Operation(operationId = "decideSupplierPortalSubmission", summary = "Accepter ou refuser une réponse")
  public JsonNode decide(@PathVariable UUID id, @RequestBody Decision b) {
    return sql.call("purchase_portal_decide", Sql.args("_id", id, "_accept", Boolean.TRUE.equals(b.accept()), "_comment", b.comment()));
  }

  @GetMapping("/portal-submissions/{id}/file")
  @Operation(operationId = "downloadSupplierPortalFile", summary = "Fichier de la facture déposée")
  public ResponseEntity<FileSystemResource> file(@PathVariable UUID id) {
    JsonNode p = sql.one("SELECT storage_path, mime_type, file_name FROM public.purchase_portal_submissions WHERE id = ? AND storage_path IS NOT NULL", id);
    if (p == null || p.isNull() || p.isMissingNode()) throw new ApiRefusal(404, "Fichier introuvable");
    Path file = files.resolve(p.path("storage_path").asString()).normalize();
    if (!file.startsWith(files) || !Files.isRegularFile(file)) throw new ApiRefusal(404, "Fichier introuvable dans l'archive");
    return ResponseEntity.ok().contentType(MediaType.parseMediaType(p.path("mime_type").asString()))
        .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline().filename(p.path("file_name").asString(), java.nio.charset.StandardCharsets.UTF_8).build().toString())
        .body(new FileSystemResource(file));
  }

  private JsonNode configured(JsonNode body) {
    return ((ObjectNode) body).put("mail_configured", portal.mailConfigured());
  }

  public record Invitation(String language, UUID rfqId, Boolean send) {}

  public record Decision(Boolean accept, String comment) {}
}
