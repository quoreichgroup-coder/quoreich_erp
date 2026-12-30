package com.quoreich.qerp.modules.documents;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.SmtpMailer;
import com.quoreich.qerp.platform.Sql;
import com.quoreich.qerp.tenant.TenantContextHolder;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.Map;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** V652 : bon de commande par courriel, relu et envoyé par l'acheteur. Jumeau de la fonction nuage purchase-email. */
@RestController
@RequestMapping("/api/v1/procurement")
@Tag(name = "Bons de commande par courriel", description = "Aperçu, envoi confirmé et journal")
public class PurchaseEmailController {
  private final Sql sql;
  private final SmtpMailer mailer;
  private final DocumentEditionsService editions;

  PurchaseEmailController(Sql sql, SmtpMailer mailer, DocumentEditionsService editions) {
    this.sql = sql;
    this.mailer = mailer;
    this.editions = editions;
  }

  @GetMapping("/email-settings")
  @Operation(operationId = "getPurchaseEmailSettings", summary = "Paramètres d'envoi des bons de commande par courriel")
  public JsonNode settings() {
    return configured(sql.call("purchase_email_settings_read"));
  }

  @PutMapping("/email-settings")
  @Operation(operationId = "savePurchaseEmailSettings", summary = "Enregistrer les paramètres d'envoi")
  public JsonNode saveSettings(@RequestBody Map<String, Object> body) {
    return configured(sql.call("purchase_email_settings_save", Sql.args("_data", body)));
  }

  @GetMapping("/purchase-orders/{id}/email")
  @Operation(operationId = "getPurchaseOrderEmailDraft", summary = "Message proposé, pièce jointe et envois précédents")
  public JsonNode draft(@PathVariable UUID id) {
    return configured(sql.call("purchase_order_email_draft", Sql.args("_po", id)));
  }

  @PostMapping("/purchase-orders/{id}/email")
  @Operation(operationId = "sendPurchaseOrderEmail", summary = "Envoyer le bon de commande relu au fournisseur")
  public JsonNode send(@PathVariable UUID id, @RequestBody SendOrder b) {
    if (!mailer.configured()) throw new ApiRefusal(503, "Le serveur de courriel n’est pas configuré");
    JsonNode prepared = sql.call("purchase_order_email_prepare", Sql.args("_po", id, "_edition", b.editionId(), "_recipient", b.recipient(), "_copy", b.copyTo(),
        "_subject", b.subject(), "_message", b.message(), "_again", Boolean.TRUE.equals(b.again())));
    UUID mail = UUID.fromString(prepared.path("id").asString());
    UUID actor = TenantContextHolder.current().orElseThrow(ApiRefusal::untouched).userId();
    JsonNode claimed = sql.call("purchase_order_email_claim", Sql.args("_id", mail, "_actor", actor));
    String outcome = "sent";
    String error = null;
    try {
      var pdf = editions.download(UUID.fromString(claimed.path("edition_id").asString()));
      mailer.send(new SmtpMailer.Mail(claimed.path("recipient").asString(), claimed.path("copy_to").isNull() ? null : claimed.path("copy_to").asString(),
          claimed.path("reply_to").asString(), claimed.path("sender_name").asString(), claimed.path("subject").asString(), claimed.path("message").asString(),
          pdf.filename(), pdf.bytes()));
    } catch (ApiRefusal e) {
      outcome = "failed";
      error = "Document archivé indisponible";
    } catch (Exception e) {
      boolean refused = SmtpMailer.certainlyNotSent(e);
      outcome = refused ? "failed" : "uncertain";
      error = refused ? "Le serveur de courriel a refusé le message" : "Le serveur de courriel n’a pas confirmé l’acceptation";
    }
    return sql.call("purchase_order_email_finish", Sql.args("_id", mail, "_outcome", outcome, "_error", error));
  }

  private JsonNode configured(JsonNode body) {
    return ((ObjectNode) body).put("configured", mailer.configured());
  }

  public record SendOrder(UUID editionId, String recipient, String copyTo, String subject, String message, Boolean again) {}
}
