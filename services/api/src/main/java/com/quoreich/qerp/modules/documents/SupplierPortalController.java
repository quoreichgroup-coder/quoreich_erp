package com.quoreich.qerp.modules.documents;

import com.quoreich.qerp.platform.ApiRefusal;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.io.IOException;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/** Portail fournisseur (V660), ouvert sans compte : jumeau de la fonction nuage {@code supplier-portal}, mêmes chemins et mêmes réponses. */
@RestController
@RequestMapping("/api/v1/supplier-portal")
@Tag(name = "Portail fournisseur", description = "Entrée du fournisseur : lien personnel, code à usage unique, session courte")
public class SupplierPortalController {
  private static final Set<String> ACTIONS = Set.of("home", "order", "rfq", "confirm", "ship", "quote", "logout");
  private static final ObjectMapper JSON = new ObjectMapper();
  private static final int MAX_BODY = 512 * 1024;

  private final SupplierPortalService portal;

  SupplierPortalController(SupplierPortalService portal) {
    this.portal = portal;
  }

  @PostMapping("/code")
  @Operation(operationId = "requestSupplierPortalCode", summary = "Envoyer un code à usage unique à l'adresse du fournisseur")
  public JsonNode code(@RequestBody Code b) {
    return portal.code(b.token());
  }

  @PostMapping("/open")
  @Operation(operationId = "openSupplierPortal", summary = "Ouvrir une session avec le code reçu")
  public JsonNode open(@RequestBody Open b) {
    return portal.open(b.token(), b.code());
  }

  @PostMapping("/document")
  @Operation(operationId = "downloadSupplierPortalOrder", summary = "Bon de commande archivé, au format PDF")
  public ResponseEntity<byte[]> document(@RequestHeader(value = "X-Portal-Session", required = false) String session, @RequestBody Order b) {
    if (b.poId() == null) throw new ApiRefusal(422, "refused");
    var pdf = portal.document(session, b.poId());
    return ResponseEntity.ok().contentType(MediaType.APPLICATION_PDF).header(HttpHeaders.CACHE_CONTROL, "no-store")
        .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(pdf.filename()).build().toString()).body(pdf.bytes());
  }

  @PostMapping(value = "/invoice", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
  @Operation(operationId = "depositSupplierPortalInvoice", summary = "Déposer une facture (PDF ou image) avec ses montants")
  public JsonNode invoice(@RequestHeader(value = "X-Portal-Session", required = false) String session, @RequestParam("file") MultipartFile file, @RequestParam("data") String data) throws IOException {
    if (data.length() > 10_000) throw new ApiRefusal(422, "refused");
    ObjectNode fields;
    try {
      fields = (ObjectNode) JSON.readTree(data);
    } catch (RuntimeException e) {
      throw new ApiRefusal(422, "refused");
    }
    return portal.invoice(session, fields, file.getOriginalFilename(), file.getBytes());
  }

  @PostMapping("/{action}")
  @Operation(operationId = "callSupplierPortal", summary = "Lire ses pièces ou répondre : home, order, rfq, confirm, ship, quote, logout")
  public JsonNode call(@PathVariable String action, @RequestHeader(value = "X-Portal-Session", required = false) String session, @RequestBody JsonNode data) {
    if (!ACTIONS.contains(action)) throw new ApiRefusal(404, "not_found");
    if (!data.isObject() || data.toString().length() > MAX_BODY) throw new ApiRefusal(422, "refused");
    return portal.call(session, action, data);
  }

  public record Code(String token) {}

  public record Open(String token, String code) {}

  public record Order(UUID poId) {}
}
