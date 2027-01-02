package com.quoreich.qerp.identity;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Clés d'accès (passkeys, V810) : se connecter avec l'empreinte, le visage, le code de l'appareil ou une clé de sécurité. Jumelle de la
 * fonction « passkeys » du nuage.
 *
 * <p>La demande repart chez l'écran, chiffrée ({@code state}) : rien n'est écrit en base tant qu'aucune signature valable n'est présentée.
 */
@RestController
@ConditionalOnProperty(name = "qerp.identity.mode", havingValue = "local", matchIfMissing = true)
@Tag(name = "Clés d'accès", description = "Connexion par empreinte, visage, code de l'appareil ou clé de sécurité")
public class PasskeyController {

  private static final Logger log = LoggerFactory.getLogger(PasskeyController.class);
  private static final UUID STATE = UUID.nameUUIDFromBytes("qerp-passkey".getBytes(StandardCharsets.US_ASCII));
  private static final int SECONDS = 300;

  private final IdentityStore store;
  private final IdentitySettings settings;
  private final EnterpriseLogin enterprise;
  private final AuthController auth;
  private final AttemptLimiter limiter;
  private final IdentityMailer mailer;
  private final ObjectMapper json;

  PasskeyController(IdentityStore store, IdentitySettings settings, EnterpriseLogin enterprise, AuthController auth, AttemptLimiter limiter, IdentityMailer mailer, ObjectMapper json) {
    this.store = store;
    this.settings = settings;
    this.enterprise = enterprise;
    this.auth = auth;
    this.limiter = limiter;
    this.mailer = mailer;
    this.json = json;
  }

  private static ResponseEntity<Object> refused(String reason) {
    return switch (reason) {
      // 424 : supabase-js masque le motif d'un 503.
      case "unavailable" -> AuthController.refus(HttpStatus.FAILED_DEPENDENCY, "passkey_unavailable", "Les clés d'accès ne sont pas disponibles sur cette installation");
      case "expired" -> AuthController.refus(HttpStatus.BAD_REQUEST, "passkey_expired", "Cette demande a expiré ou a déjà servi");
      case "unknown" -> AuthController.refus(HttpStatus.BAD_REQUEST, "passkey_unknown", "Cette clé d'accès n'est plus enregistrée dans QERP");
      case "disabled" -> AuthController.refus(HttpStatus.FORBIDDEN, "passkey_disabled", "Votre société n'autorise pas les clés d'accès");
      case "company" -> AuthController.refus(HttpStatus.FORBIDDEN, "passkey_company", "Connectez-vous avec le compte de votre entreprise");
      case "stale" -> AuthController.refus(HttpStatus.FORBIDDEN, "passkey_stale", "Confirmez d'abord votre identité");
      case "account" -> AuthController.refus(HttpStatus.FORBIDDEN, "user_banned", "Compte désactivé : contactez l'administrateur");
      default -> AuthController.refus(HttpStatus.BAD_REQUEST, "passkey_refused", "La clé d'accès n'a pas pu être vérifiée");
    };
  }

  /** {@code userId} absent : connexion. La demande d'ajout n'est utilisable que par le compte qui l'a faite. */
  private Map<String, Object> demand(String challenge, UUID userId) {
    Map<String, Object> s = new LinkedHashMap<>();
    s.put("c", challenge);
    if (userId != null) s.put("u", userId);
    s.put("e", Instant.now().plusSeconds(SECONDS).getEpochSecond());
    return s;
  }

  private String challenge(Map<String, Object> b, UUID userId) {
    String sealed = AuthController.str(b, "state");
    if (sealed == null || sealed.length() > 1000) return null;
    try {
      JsonNode s = json.readTree(enterprise.unseal(STATE, sealed));
      boolean same = userId == null ? !s.has("u") : userId.toString().equals(s.path("u").asString());
      return same && s.path("e").asLong() >= Instant.now().getEpochSecond() ? s.path("c").asString() : null;
    } catch (IllegalArgumentException | IllegalStateException | JacksonException e) {
      return null;
    }
  }

  private String credential(Map<String, Object> b) {
    String c = b.get("credential") instanceof Map<?, ?> m ? json.writeValueAsString(m) : null;
    return c == null || c.length() > 20_000 ? null : c;
  }

  // ─── Connexion ───

  @PostMapping("/auth/v1/passkeys/start")
  @Operation(operationId = "startPasskeyLogin", summary = "Commencer une connexion par clé d'accès : ce que l'appareil doit signer")
  public ResponseEntity<Object> start() {
    URI site = settings.passkeySite();
    if (site == null) return refused("unavailable");
    String challenge = AuthController.randomToken();
    // Aucune liste de clés : l'appareil propose les siennes, et la réponse ne dit rien des comptes qui existent.
    return ResponseEntity.ok(Map.of("state", enterprise.seal(STATE, json.writeValueAsString(demand(challenge, null))),
        "options", Map.of("challenge", challenge, "rpId", site.getHost(), "timeout", SECONDS * 1000, "userVerification", "required", "allowCredentials", List.of())));
  }

  @PostMapping("/auth/v1/passkeys/finish")
  @Operation(operationId = "finishPasskeyLogin", summary = "Vérifier la signature de l'appareil et ouvrir la session")
  public ResponseEntity<Object> finish(@RequestBody Map<String, Object> b, HttpServletRequest request) {
    URI site = settings.passkeySite();
    if (site == null) return refused("unavailable");
    String key = "cle:" + AttemptLimiter.source(request.getRemoteAddr());
    long wait = limiter.acquire(key, settings.attemptsPerAddress(), settings.lockMinutes());
    if (wait > 0) return AuthController.tooMany(wait);
    String challenge = challenge(b, null);
    if (challenge == null) return refused("expired");
    String credential = credential(b);
    String id = credential == null ? null : Passkeys.credentialId(credential);
    if (id == null) return refused("refused");
    String row = store.passkeyRead(id);
    if (row == null) return refused("unknown");
    JsonNode k = json.readTree(row);
    UUID passkey = UUID.fromString(k.path("id").asString());
    UUID user = UUID.fromString(k.path("user_id").asString());
    Passkeys.Used used;
    try {
      used = Passkeys.authenticate(site, challenge, credential, id, k.path("public_key").asString(), k.path("sign_count").asLong(), k.path("synced").asBoolean(), user);
    } catch (Passkeys.Refused e) {
      log.warn("Clé d'accès {} refusée : {}", passkey, e.getMessage());
      return refused("refused");
    }
    if (!store.passkeyUse(passkey, used, challenge)) return refused("expired");
    limiter.release(key);
    // Dit seulement à qui vient de prouver qu'il tient la clé.
    if (!k.path("refusal").isNull()) return refused(k.path("refusal").asString());
    IdentityStore.Login l = store.lookup(String.valueOf(store.account(user).get("email")));
    if (l == null || l.disabled()) return refused("account");
    if (!l.confirmed()) return AuthController.refus(HttpStatus.BAD_REQUEST, "email_not_confirmed", "Adresse non confirmée");
    return ResponseEntity.ok(Map.of("user_id", user, "session", auth.passkeySession(passkey, user, l.email(), request)));
  }

  // ─── Connecté : ajouter une clé à son compte ───

  /** Lu avec les droits de l'appelant : une session refusée (second facteur, inactivité…) n'arrive pas ici. */
  private ResponseEntity<Object> refusal(boolean finishing) {
    JsonNode why = json.readTree(store.passkeyStatus()).path("refusal");
    // À la fin, la demande vieille de cinq minutes au plus porte déjà la preuve : sinon l'appareil garderait une clé que QERP refuse.
    return why.isNull() || finishing && "stale".equals(why.asString()) ? null : refused(why.asString());
  }

  @PostMapping("/api/v1/identity/passkeys/start")
  @Operation(operationId = "startPasskeyRegistration", summary = "Commencer l'ajout d'une clé d'accès à son compte")
  public ResponseEntity<Object> add(@AuthenticationPrincipal Jwt jwt) {
    URI site = settings.passkeySite();
    if (site == null) return refused("unavailable");
    ResponseEntity<Object> no = refusal(false);
    if (no != null) return no;
    UUID user = UUID.fromString(jwt.getSubject());
    String email = jwt.getClaimAsString("email");
    String challenge = AuthController.randomToken();
    Map<String, Object> o = new LinkedHashMap<>();
    o.put("challenge", challenge);
    o.put("rp", Map.of("id", site.getHost(), "name", "QERP"));
    o.put("user", Map.of("id", Passkeys.encode(Passkeys.handle(user)), "name", email, "displayName", email));
    o.put("pubKeyCredParams", Passkeys.ALGORITHMS.stream().map(a -> Map.of("type", "public-key", "alg", a)).toList());
    o.put("timeout", SECONDS * 1000);
    o.put("attestation", "none");
    o.put("authenticatorSelection", Map.of("residentKey", "required", "requireResidentKey", true, "userVerification", "required"));
    o.put("excludeCredentials", json.readTree(store.passkeyIds(user)).valueStream().map(c -> Map.of("type", "public-key", "id", c.asString())).toList());
    return ResponseEntity.ok(Map.of("state", enterprise.seal(STATE, json.writeValueAsString(demand(challenge, user))), "options", o));
  }

  @PostMapping("/api/v1/identity/passkeys/finish")
  @Operation(operationId = "finishPasskeyRegistration", summary = "Enregistrer la clé d'accès créée par l'appareil")
  public ResponseEntity<Object> added(@AuthenticationPrincipal Jwt jwt, @RequestBody Map<String, Object> b) {
    URI site = settings.passkeySite();
    if (site == null) return refused("unavailable");
    ResponseEntity<Object> no = refusal(true);
    if (no != null) return no;
    UUID user = UUID.fromString(jwt.getSubject());
    String challenge = challenge(b, user);
    if (challenge == null) return refused("expired");
    String credential = credential(b);
    if (credential == null) return refused("refused");
    String name = AuthController.str(b, "name");
    try {
      store.passkeyAdd(user, IdentityConfig.uuid(jwt.getClaimAsString("session_id")), Passkeys.register(site, challenge, credential), name);
    } catch (Passkeys.Refused e) {
      log.warn("Ajout d'une clé d'accès refusé : {}", e.getMessage());
      return refused("refused");
    }
    mailer.sendPasskeyAdded(user, name == null ? "QERP" : name.replaceAll("\\p{Cntrl}", "").substring(0, Math.min(80, name.replaceAll("\\p{Cntrl}", "").length())));
    return ResponseEntity.ok(Map.of("added", true));
  }
}
