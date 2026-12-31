package com.quoreich.qerp.modules.receivable;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.SmtpMailer;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/api/v1/ar/dunning")
@Tag(name = "Relances clients", description = "Aperçu et envoi manuel des relances par courriel")
public class ArDunningController {
  private final Sql sql;
  private final SmtpMailer mailer;

  ArDunningController(Sql sql, SmtpMailer mailer) {
    this.sql = sql;
    this.mailer = mailer;
  }

  @GetMapping("/candidates")
  @Operation(operationId = "listArDunningCandidates", summary = "Lister les prochaines relances par courriel éligibles")
  public JsonNode candidates() {
    return sql.call("ar_dunning_candidates");
  }

  @GetMapping("/status")
  @Operation(operationId = "getArDunningDeliveryStatus", summary = "Vérifier si le serveur SMTP est configuré")
  public Map<String, Boolean> status() {
    return Map.of("configured", mailer.configured());
  }

  @PostMapping("/probe")
  @Operation(operationId = "probeArDunningDelivery", summary = "Tester la connexion SMTP sans envoyer de message")
  public Map<String, Boolean> probe() {
    if (!mailer.configured()) throw new ApiRefusal(503, "Le service SMTP n’est pas configuré");
    return Map.of("ok", mailer.probe());
  }

  @GetMapping("/history")
  @Operation(operationId = "listArDunningHistory", summary = "Consulter les relances et leur statut d’envoi")
  public JsonNode history() {
    return sql.list("SELECT * FROM public.ar_dunning_events WHERE tenant_id=public.get_user_tenant_id(auth.uid()) ORDER BY created_at DESC LIMIT 200");
  }

  @PostMapping("/{invoiceId}/send")
  @Operation(operationId = "sendArDunningEmail", summary = "Envoyer une relance par courriel après confirmation")
  public JsonNode send(@PathVariable UUID invoiceId, @RequestBody SendDunning request) {
    if (request == null || request.ruleId() == null) throw new ApiRefusal(422, "La règle de relance est obligatoire");
    if (!mailer.configured()) throw new ApiRefusal(503, "Le service SMTP n’est pas configuré");
    JsonNode event = sql.call("prepare_ar_dunning_event", Sql.args("_invoice_id", invoiceId, "_rule_id", request.ruleId()));
    UUID eventId = UUID.fromString(event.path("id").asText());
    JsonNode claimed = sql.call("claim_ar_dunning_event", Map.of("_event_id", eventId));
    // Une fonction PL/pgSQL qui retourne un composite NULL peut être sérialisée
    // par PostgreSQL comme un objet dont tous les champs sont nuls.
    if (claimed == null || claimed.isNull() || claimed.isMissingNode()
        || !"sending".equals(claimed.path("status").asText())) return event;

    try {
      mailer.send(new SmtpMailer.Mail(claimed.path("recipient").asText(), claimed.path("subject").asText(), claimed.path("message").asText()));
    } catch (jakarta.mail.internet.AddressException e) {
      return sql.call("finish_ar_dunning_event", Sql.args("_event_id", eventId, "_outcome", "failed", "_error", "Adresse de destination invalide"));
    } catch (Exception e) {
      String detail = e.getClass().getSimpleName() + ": échec ou acceptation SMTP impossible à confirmer";
      return sql.call("finish_ar_dunning_event", Sql.args("_event_id", eventId, "_outcome", "uncertain", "_error", detail));
    }
    return sql.call("finish_ar_dunning_event", Sql.args("_event_id", eventId, "_outcome", "sent", "_error", null));
  }

  public record SendDunning(@JsonProperty("rule_id") UUID ruleId) {}
}
