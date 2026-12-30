package com.quoreich.qerp.modules.procurement;

import static com.quoreich.qerp.platform.Sql.args;

import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.Duration;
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

/** Suivi automatique des conteneurs (V656) : sources de la société et suivi d'un dossier. Jumeau de shipment-tracking du nuage. */
@RestController
@RequestMapping("/api/v1/procurement")
@Tag(name = "Approvisionnement", description = "Suivi automatique des conteneurs")
public class ShipmentTrackingController {

  private static final Duration WAIT = Duration.ofSeconds(25);

  private final Sql sql;
  private final ShipmentTracker tracker;

  public ShipmentTrackingController(Sql sql, ShipmentTracker tracker) {
    this.sql = sql;
    this.tracker = tracker;
  }

  @GetMapping("/tracking-sources")
  @Operation(operationId = "listTrackingSources", summary = "Sources de suivi : compagnies et prestataire, activation et état, sans les clés")
  public JsonNode sources() {
    return sql.call("shipment_tracking_options", Map.of());
  }

  @PutMapping("/tracking-sources/{provider}")
  @Operation(operationId = "saveTrackingSource", summary = "Régler une source de suivi (droit procurement.settings) ; une clé vide garde la clé posée")
  public JsonNode saveSource(@PathVariable String provider, @RequestBody Map<String, Object> b) {
    sql.call("shipment_tracking_source_save", args("_provider", provider, "_enabled", b.getOrDefault("enabled", false), "_api_key", b.get("api_key"),
        "_api_secret", b.get("api_secret")));
    return sources();
  }

  @GetMapping("/trackings")
  @Operation(operationId = "listShipmentTrackings", summary = "Suivis automatiques des dossiers et leur état")
  public JsonNode trackings() {
    return sql.list("SELECT * FROM public.shipment_trackings ORDER BY created_at, reference");
  }

  @PostMapping("/import-files/{id}/tracking")
  @Operation(operationId = "startShipmentTracking", summary = "Suivre automatiquement un dossier par son connaissement, sinon par ses conteneurs")
  public JsonNode start(@PathVariable UUID id, @RequestBody(required = false) Map<String, Object> b) {
    sql.call("shipment_tracking_start", args("_import_file", id, "_provider", b == null ? null : b.get("provider")));
    return readNow(id);
  }

  @PostMapping("/import-files/{id}/tracking/refresh")
  @Operation(operationId = "refreshShipmentTracking", summary = "Lire maintenant le suivi d'un dossier (une fois par minute au plus)")
  public JsonNode refresh(@PathVariable UUID id) {
    sql.call("shipment_tracking_refresh", args("_import_file", id));
    return readNow(id);
  }

  @PostMapping("/import-files/{id}/tracking/stop")
  @Operation(operationId = "stopShipmentTracking", summary = "Arrêter le suivi automatique d'un dossier ; les étapes déjà reçues restent")
  public JsonNode stop(@PathVariable UUID id) {
    sql.call("shipment_tracking_stop", args("_import_file", id));
    return ofFile(id);
  }

  /** Lecture dans un fil à part : la tâche travaille sans l'identité de l'utilisateur. Une source lente finit après la réponse. */
  private JsonNode readNow(UUID id) {
    try {
      Thread.ofVirtual().name("suivi-" + id).start(() -> tracker.run(id)).join(WAIT);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
    }
    return ofFile(id);
  }

  private JsonNode ofFile(UUID id) {
    return sql.list("SELECT * FROM public.shipment_trackings WHERE import_file_id = ? ORDER BY created_at, reference", id);
  }
}
