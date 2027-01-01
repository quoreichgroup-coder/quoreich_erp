package com.quoreich.qerp.identity;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

/**
 * Second facteur sur site (V701), au protocole de Supabase que parle déjà supabase-js : enregistrer une application,
 * demander puis vérifier un code. La règle elle-même (qui doit un second facteur, et ce qui est refusé sans lui) est en
 * base, commune aux deux modes ; un code accepté fait passer la session au second niveau.
 */
@RestController
@ConditionalOnProperty(name = "qerp.identity.mode", havingValue = "local", matchIfMissing = true)
@Tag(name = "Identité", description = "Connexion, renouvellement, déconnexion, compte (protocole compatible supabase-js)")
public class MfaController {

  private final IdentityStore store;
  private final IdentitySettings settings;
  private final AttemptLimiter limiter;
  private final AuthController auth;
  private volatile byte[] key;

  public MfaController(IdentityStore store, IdentitySettings settings, AttemptLimiter limiter, AuthController auth) {
    this.store = store;
    this.settings = settings;
    this.limiter = limiter;
    this.auth = auth;
  }

  private synchronized byte[] key() {
    if (key == null) key = Totp.loadOrCreateKey(settings.mfaKeyFile());
    return key;
  }

  private static UUID user(Jwt jwt) {
    return UUID.fromString(jwt.getSubject());
  }

  private static UUID session(Jwt jwt) {
    return IdentityConfig.uuid(jwt.getClaimAsString("session_id"));
  }

  /** Une session laissée ouverte ne doit pas permettre d'enregistrer le téléphone d'un autre. */
  private static ResponseEntity<Object> refused() {
    return AuthController.refus(HttpStatus.UNAUTHORIZED, "session_expired", "Session inactive : reconnectez-vous");
  }

  private static ResponseEntity<Object> unknownFactor() {
    return AuthController.refus(HttpStatus.NOT_FOUND, "mfa_factor_not_found", "Application introuvable : recommencez l'enregistrement");
  }

  @PostMapping("/auth/v1/factors")
  @Operation(operationId = "authMfaEnroll", summary = "Enregistrer une application d'authentification (secret rendu une seule fois, à confirmer par un code)")
  public ResponseEntity<Object> enroll(@AuthenticationPrincipal Jwt jwt, @RequestBody Map<String, Object> b) {
    if (!settings.mfaEnabled()) return AuthController.refus(HttpStatus.UNPROCESSABLE_ENTITY, "mfa_totp_enroll_not_enabled", "Double authentification désactivée sur cette installation");
    // Avoir ouvert un lien reçu par courriel ne permet pas d'enregistrer un téléphone : le mot de passe d'abord.
    if (store.accessRefusal() != null || store.sessionRecovery(session(jwt))) return refused();
    if (!"totp".equals(AuthController.str(b, "factor_type"))) return AuthController.refus(HttpStatus.BAD_REQUEST, "validation_failed", "Type de second facteur non pris en charge");
    UUID factor = UUID.randomUUID();
    byte[] secret = Totp.newSecret();
    String name = AuthController.str(b, "friendly_name");
    try {
      store.enrollFactor(user(jwt), factor, name, Totp.encrypt(key(), factor, secret));
    } catch (DuplicateKeyException e) {
      return AuthController.refus(HttpStatus.UNPROCESSABLE_ENTITY, "mfa_verified_factor_exists", "Une application est déjà enregistrée : retirez-la d'abord");
    }
    String encoded = Totp.base32(secret);
    String uri = "otpauth://totp/QERP:" + url(jwt.getClaimAsString("email")) + "?secret=" + encoded + "&issuer=QERP&algorithm=SHA1&digits=6&period=30";
    Map<String, Object> r = new LinkedHashMap<>();
    r.put("id", factor);
    r.put("type", "totp");
    r.put("friendly_name", name);
    r.put("totp", Map.of("secret", encoded, "uri", uri));
    return ResponseEntity.ok(r);
  }

  private static String url(String s) {
    return URLEncoder.encode(s == null ? "compte" : s, StandardCharsets.UTF_8).replace("+", "%20");
  }

  @PostMapping("/auth/v1/factors/{factorId}/challenge")
  @Operation(operationId = "authMfaChallenge", summary = "Demander la vérification d'un code (valable 5 minutes, pour cette session)")
  public ResponseEntity<Object> challenge(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID factorId) {
    IdentityStore.Challenge c = store.challenge(user(jwt), session(jwt), factorId);
    if (c == null) return unknownFactor();
    return ResponseEntity.ok(Map.of("id", c.id(), "type", "totp", "expires_at", c.expiresAt().getEpochSecond()));
  }

  @PostMapping("/auth/v1/factors/{factorId}/verify")
  @Operation(operationId = "authMfaVerify", summary = "Vérifier un code (il ne sert qu'une fois) ; rend une session de second niveau")
  public ResponseEntity<Object> verify(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID factorId, @RequestBody Map<String, Object> b,
      HttpServletRequest request) {
    UUID user = user(jwt);
    UUID session = session(jwt);
    if (store.accessRefusal() != null) return refused();
    // Par compte, quelle que soit l'adresse : qui arrive ici connaît déjà le mot de passe.
    String attempts = "second-facteur:" + user;
    long wait = limiter.acquire(attempts, settings.attemptsPerAccountAndAddress(), settings.lockMinutes());
    if (wait > 0) return AuthController.tooMany(wait);
    String sealed = store.sealedSecret(user, factorId);
    if (sealed == null) return unknownFactor();
    // Sans ce seuil, cinq essais par quart d'heure finiraient par tomber juste ; un code de secours ou un administrateur débloque.
    if (store.factorFailures(user, factorId) >= settings.mfaMaxFailures()) {
      return AuthController.refus(HttpStatus.FORBIDDEN, "mfa_locked", "Trop d'échecs : utilisez un code de secours ou demandez une réinitialisation à un administrateur");
    }
    String code = AuthController.str(b, "code");
    long step = Totp.matchingStep(Totp.decrypt(key(), factorId, sealed), code == null ? null : code.replaceAll("\\s", ""), Instant.now().getEpochSecond());
    UUID challenge = IdentityConfig.uuid(AuthController.str(b, "challenge_id"));
    String refresh = AuthController.randomToken();
    if (step < 0 || challenge == null || !store.acceptFactor(user, session, factorId, challenge, step, AuthController.sha256(refresh),
        Instant.now().plus(settings.refreshTokenDays(), ChronoUnit.DAYS), request.getRemoteAddr())) {
      store.factorFailed(user, factorId, request.getRemoteAddr());
      return AuthController.refus(HttpStatus.UNPROCESSABLE_ENTITY, "mfa_verification_failed", "Code incorrect, expiré ou déjà utilisé");
    }
    limiter.reset(attempts);
    return ResponseEntity.ok(auth.session(user, jwt.getClaimAsString("email"), session, refresh));
  }

  @DeleteMapping("/auth/v1/factors/{factorId}")
  @Operation(operationId = "authMfaUnenroll", summary = "Abandonner un enregistrement jamais confirmé (une application en service se retire par mfa_disable)")
  public ResponseEntity<Object> unenroll(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID factorId) {
    return store.discardFactor(user(jwt), factorId) ? ResponseEntity.ok(Map.of("id", factorId)) : unknownFactor();
  }
}
