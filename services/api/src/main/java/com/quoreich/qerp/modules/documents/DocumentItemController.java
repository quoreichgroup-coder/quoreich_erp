package com.quoreich.qerp.modules.documents;

import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/** Same projection for document writers, under each document's own permission namespace. */
@RestController
@RequestMapping("/api/v1")
public class DocumentItemController {
  private static final String EXPECTED_COMPANY = "Société attendue pour poursuivre la pagination. Un écart avec la société active du profil est refusé.";
  private final Sql sql;
  public DocumentItemController(Sql sql) { this.sql = sql; }

  public record PriceRequest(UUID itemId, UUID supplierId, String currency, LocalDate date, @io.swagger.v3.oas.annotations.media.Schema(types = {"string", "number"}) BigDecimal quantity, UUID unitId) {}

  private JsonNode items(String side, UUID tenant, UUID after) {
    return sql.call("document_item_page", Sql.args("_side", side, "_after", after, "_expected_tenant", tenant));
  }

  private JsonNode price(String side, PriceRequest body) {
    return sql.call("resolve_item_price", Sql.args("_side", side, "_item_id", body.itemId(), "_supplier_id", body.supplierId(),
        "_currency", body.currency(), "_date", body.date(), "_quantity", body.quantity(), "_unit_id", body.unitId()));
  }

  @GetMapping("/sales/document-items")
  @Operation(operationId = "listSalesDocumentItems", summary = "Articles actifs de la pièce par page ordonnée")
  public JsonNode salesItems(@Parameter(description = EXPECTED_COMPANY) @RequestParam UUID tenant,
      @RequestParam(required = false) UUID after) {
    return items("sale", tenant, after);
  }

  @PostMapping("/sales/document-items/resolve-price")
  @Operation(operationId = "resolveSalesDocumentItemPrice", summary = "Proposer le prix dans le contexte de la pièce")
  public JsonNode salesPrice(@RequestBody PriceRequest body) {
    return price("sale", body);
  }

  @GetMapping("/procurement/document-items")
  @Operation(operationId = "listProcurementDocumentItems", summary = "Articles actifs de la pièce par page ordonnée")
  public JsonNode procurementItems(@Parameter(description = EXPECTED_COMPANY) @RequestParam UUID tenant,
      @RequestParam(required = false) UUID after) {
    return items("purchase", tenant, after);
  }

  @PostMapping("/procurement/document-items/resolve-price")
  @Operation(operationId = "resolveProcurementDocumentItemPrice", summary = "Proposer le prix dans le contexte de la pièce")
  public JsonNode procurementPrice(@RequestBody PriceRequest body) {
    return price("purchase", body);
  }

  @GetMapping("/ar/document-items")
  @Operation(operationId = "listArDocumentItems", summary = "Articles actifs de la pièce par page ordonnée")
  public JsonNode arItems(@Parameter(description = EXPECTED_COMPANY) @RequestParam UUID tenant,
      @RequestParam(required = false) UUID after) {
    return items("ar", tenant, after);
  }

  @PostMapping("/ar/document-items/resolve-price")
  @Operation(operationId = "resolveArDocumentItemPrice", summary = "Proposer le prix dans le contexte de la pièce")
  public JsonNode arPrice(@RequestBody PriceRequest body) {
    return price("ar", body);
  }

  @GetMapping("/ap/document-items")
  @Operation(operationId = "listApDocumentItems", summary = "Articles actifs de la pièce par page ordonnée")
  public JsonNode apItems(@Parameter(description = EXPECTED_COMPANY) @RequestParam UUID tenant,
      @RequestParam(required = false) UUID after) {
    return items("ap", tenant, after);
  }

  @PostMapping("/ap/document-items/resolve-price")
  @Operation(operationId = "resolveApDocumentItemPrice", summary = "Proposer le prix dans le contexte de la pièce")
  public JsonNode apPrice(@RequestBody PriceRequest body) {
    return price("ap", body);
  }
}
