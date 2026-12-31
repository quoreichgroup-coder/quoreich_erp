package com.quoreich.qerp.modules.procurement;

import com.quoreich.qerp.tenant.TenantContextHolder;
import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Suivi automatique des conteneurs (V656) : lit les suivis arrivés à échéance chez la compagnie maritime (format DCSA) ou chez ShipsGo.
 * La base choisit quoi lire, à quelle adresse, et interprète la réponse ; cette classe ne fait que l'échange HTTP. Jumeau de la
 * fonction shipment-tracking du nuage. Les clés ne figurent ni dans le journal, ni dans un message.
 */
@Component
public class ShipmentTracker {

  @Configuration(proxyBeanMethods = false)
  @EnableScheduling
  @ConditionalOnProperty(name = "qerp.purchasing.tracking-enabled", havingValue = "true", matchIfMissing = true)
  static class Activation {}

  private static final Logger log = LoggerFactory.getLogger(ShipmentTracker.class);
  private static final ObjectMapper JSON = new ObjectMapper();
  private static final Pattern CURSOR = Pattern.compile("[?&]cursor=([^&>\\s\"]+)");
  private static final int MAX_PAGES = 20;
  // Peu à la fois : le bail d'un quart d'heure couvre la lecture de tout le lot, même chez une source lente.
  private static final int BATCH = 5;
  private static final int MAX_BATCHES = 40;

  private final JdbcTemplate jdbc;
  private final TransactionTemplate tx;
  private final String relay;
  // Aucune redirection : les en-têtes portent la clé de la société, elle ne part que vers l'adresse de référence.
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).followRedirects(HttpClient.Redirect.NEVER).build();

  public ShipmentTracker(JdbcTemplate jdbc, TransactionTemplate tx, @Value("${qerp.purchasing.tracking-relay-url:}") String relay) {
    this.jdbc = jdbc;
    this.tx = tx;
    this.relay = relay;
  }

  private record Answer(String outcome, String externalId, String message, JsonNode payload) {
    static Answer failure(String outcome, String message) {
      return new Answer(outcome, null, message, null);
    }
  }

  /** Lit les suivis à échéance, d'un seul dossier si {@code importFile} est donné. À appeler hors du contexte d'un utilisateur. */
  public int run(UUID importFile) {
    TenantContextHolder.clear();
    int events = 0;
    for (int batch = 0; batch < MAX_BATCHES; batch++) {
      List<String> due = tx.execute(s -> jdbc.queryForList("SELECT public.shipment_tracking_claim(?, ?::uuid)::text", String.class, BATCH,
          importFile == null ? null : importFile.toString()));
      if (due == null || due.isEmpty()) break;
      for (String row : due) events += track(JSON.readTree(row));
      if (due.size() < BATCH) break;
    }
    return events;
  }

  private int track(JsonNode job) {
    Answer a = read(job);
    ObjectNode result = JSON.createObjectNode().put("lease", job.path("lease").asString()).put("outcome", a.outcome()).put("external_id", a.externalId()).put("message", a.message());
    if (a.payload() != null) result.set("payload", a.payload());
    try {
      return store(job, result);
    } catch (RuntimeException e) {
      log.warn("Suivi {} non enregistré : {}", job.path("id").asString(), e.getClass().getSimpleName());
      // La réponse n'entre pas en base : sans cet état, le suivi serait relu tous les quarts d'heure, et l'inscription payante refaite.
      result.remove("payload");
      try {
        return store(job, result.put("outcome", "error").put("message", "Réponse illisible"));
      } catch (RuntimeException again) {
        log.warn("Suivi {} : état non enregistré ({})", job.path("id").asString(), again.getClass().getSimpleName());
        return 0;
      }
    }
  }

  private int store(JsonNode job, ObjectNode result) {
    String stored = tx.execute(s -> jdbc.queryForObject("SELECT public.shipment_tracking_store(?::uuid, ?::jsonb)::text", String.class, job.path("id").asString(), result.toString()));
    return JSON.readTree(stored).path("added").asInt(0);
  }

  private Answer read(JsonNode job) {
    String provider = job.path("provider").asString();
    try {
      return "shipsgo".equals(job.path("protocol").asString()) ? shipsgo(job) : dcsa(job);
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      return Answer.failure("error", "Lecture interrompue");
    } catch (IOException e) {
      log.info("Suivi {} : source injoignable ({})", provider, e.getClass().getSimpleName());
      return Answer.failure("error", "Source injoignable");
    } catch (RuntimeException e) {
      log.warn("Suivi {} : réponse illisible ({})", provider, e.getClass().getSimpleName());
      return Answer.failure("error", "Réponse illisible");
    }
  }

  private String address(String reference) {
    if (relay.isBlank()) return reference;
    return relay.replaceAll("/+$", "") + URI.create(reference).getRawPath();
  }

  private HttpRequest.Builder request(JsonNode job, String url) {
    HttpRequest.Builder r = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(20)).header("Accept", "application/json")
        .header(job.path("key_header").asString(), job.path("api_key").asString());
    if (job.path("secret_header").isString()) r.header(job.path("secret_header").asString(), job.path("api_secret").asString());
    return r;
  }

  private static Answer refusal(int status) {
    return switch (status) {
      case 401 -> Answer.failure("refused", "Clé refusée par la source");
      // Clé acceptée mais expédition d'un autre client : les autres dossiers de la société continuent.
      case 403 -> Answer.failure("not_found", "La source refuse l'accès à cette référence");
      case 402 -> Answer.failure("no_credit", "Crédit épuisé chez le prestataire");
      case 404 -> Answer.failure("not_found", "Référence inconnue de la source");
      case 429 -> Answer.failure("error", "Trop de demandes, nouvel essai plus tard");
      default -> Answer.failure("error", "Réponse " + status + " de la source");
    };
  }

  /** Track &amp; Trace DCSA 2.2 : une liste d'événements, paginée par un curseur donné dans l'en-tête Next-Page. */
  private Answer dcsa(JsonNode job) throws IOException, InterruptedException {
    String bearer = null;
    if (job.path("token_url").isString()) {
      String form = "grant_type=client_credentials&client_id=" + encode(job.path("api_key").asString()) + "&client_secret=" + encode(job.path("api_secret").asString());
      HttpResponse<String> t = http.send(request(job, address(job.path("token_url").asString())).header("Content-Type", "application/x-www-form-urlencoded")
          .POST(HttpRequest.BodyPublishers.ofString(form)).build(), HttpResponse.BodyHandlers.ofString());
      if (t.statusCode() == 400) return Answer.failure("refused", "Clé refusée par la source");
      if (t.statusCode() != 200) return refusal(t.statusCode());
      bearer = JSON.readTree(t.body()).path("access_token").asString();
    }
    String reference = job.path("reference").asString();
    // Maersk numérote ses connaissements sans le préfixe de la compagnie, que le document papier affiche.
    if ("maersk".equals(job.path("provider").asString()) && reference.matches("MAEU[A-Z0-9]{9}")) reference = reference.substring(4);
    String url = address(job.path("base_url").asString()) + "?" + ("container".equals(job.path("reference_type").asString()) ? "equipmentReference" : "transportDocumentReference")
        + "=" + encode(reference) + "&limit=100";
    ArrayNode events = JSON.createArrayNode();
    String cursor = null;
    for (int page = 0; page < MAX_PAGES; page++) {
      HttpRequest.Builder r = request(job, cursor == null ? url : url + "&cursor=" + cursor);
      if (bearer != null) r.header("Authorization", "Bearer " + bearer);
      HttpResponse<String> res = http.send(r.GET().build(), HttpResponse.BodyHandlers.ofString());
      if (res.statusCode() != 200) {
        if (res.statusCode() == 204) break;
        // Un droit perdu en cours de pagination ne doit pas effacer ce qui est déjà connu : tout ou rien.
        return refusal(res.statusCode());
      }
      JsonNode body = JSON.readTree(res.body());
      JsonNode list = body.isArray() ? body : body.path("events");
      if (!list.isArray()) return Answer.failure("error", "Réponse illisible");
      list.forEach(events::add);
      Matcher next = CURSOR.matcher(res.headers().firstValue("Next-Page").orElse(""));
      if (!next.find() || next.group(1).equals(cursor)) break;
      cursor = next.group(1);
      // Une liste tronquée effacerait des étapes connues : mieux vaut ne rien enregistrer.
      if (page == MAX_PAGES - 1) return Answer.failure("error", "Réponse trop longue");
    }
    if (events.isEmpty()) return Answer.failure("not_found", "Référence inconnue de la source");
    return new Answer("ok", null, null, JSON.createObjectNode().set("events", events));
  }

  /** ShipsGo v2 : une inscription (un crédit) au premier passage, puis des lectures gratuites. */
  private Answer shipsgo(JsonNode job) throws IOException, InterruptedException {
    String base = address(job.path("base_url").asString());
    String id = job.path("external_id").isString() ? job.path("external_id").asString() : null;
    if (id == null) {
      ObjectNode body = JSON.createObjectNode().put("reference", "QERP-" + job.path("id").asString());
      body.put("container".equals(job.path("reference_type").asString()) ? "container_number" : "booking_number", job.path("reference").asString());
      HttpResponse<String> res = http.send(request(job, base).header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body.toString())).build(),
          HttpResponse.BodyHandlers.ofString());
      // 409 : déjà inscrit, la réponse donne l'inscription existante et rien n'est facturé.
      if (res.statusCode() != 200 && res.statusCode() != 409) {
        return res.statusCode() == 422 ? Answer.failure("not_found", "Référence refusée par le prestataire") : refusal(res.statusCode());
      }
      JsonNode created = JSON.readTree(res.body()).path("shipment").path("id");
      if (created.isMissingNode() || created.isNull()) return Answer.failure("error", "Réponse illisible");
      id = created.asString();
    }
    HttpResponse<String> res = http.send(request(job, base + "/" + encode(id)).GET().build(), HttpResponse.BodyHandlers.ofString());
    if (res.statusCode() != 200) {
      Answer a = refusal(res.statusCode());
      return new Answer(a.outcome(), id, a.message(), null);
    }
    JsonNode payload = JSON.readTree(res.body());
    if ("UNTRACKED".equals(payload.path("shipment").path("status").asString(""))) return new Answer("not_found", id, "Référence inconnue de la source", null);
    return new Answer("ok", id, null, payload);
  }

  private static String encode(String s) {
    return URLEncoder.encode(s, StandardCharsets.UTF_8);
  }

  /** Passage périodique ; désactivable (qerp.purchasing.tracking-enabled=false), toujours désactivé en test. */
  @Component
  @ConditionalOnProperty(name = "qerp.purchasing.tracking-enabled", havingValue = "true", matchIfMissing = true)
  static class Periodic {
    private final ShipmentTracker tracker;

    Periodic(ShipmentTracker tracker) {
      this.tracker = tracker;
    }

    @Scheduled(initialDelayString = "${qerp.purchasing.tracking-initial-delay-ms:150000}", fixedDelayString = "${qerp.purchasing.tracking-delay-ms:600000}")
    public void tick() {
      try {
        int n = tracker.run(null);
        if (n > 0) log.info("Suivi des conteneurs : {} événement(s) ajouté(s)", n);
      } catch (RuntimeException e) {
        log.warn("Suivi des conteneurs non lu : {}", e.getMessage());
      }
    }
  }
}
