package com.quoreich.qerp.identity;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Connexion sur site, au protocole du serveur d'identité de Supabase (sous-ensemble utilisé par supabase-js) : le
 * client du front, pointé sur l'API, gère session, renouvellement et déconnexion sans changement. Jetons d'accès
 * courts (ES256, mêmes revendications que Supabase : sub, role, aud, email, session_id), jetons de renouvellement à
 * usage unique stockés sous forme d'empreinte, verrouillage après échecs répétés, journal des connexions.
 */
@RestController
@RequestMapping
@ConditionalOnProperty(name = "qerp.identity.mode", havingValue = "local", matchIfMissing = true)
@Tag(name = "Identité", description = "Connexion, renouvellement, déconnexion, compte (protocole compatible supabase-js)")
public class AuthController {

  private static final SecureRandom RANDOM = new SecureRandom();
  /** Empreinte de comparaison pour une adresse inconnue : même durée de réponse qu'un mauvais mot de passe. */
  private static final String DUMMY_HASH = new BCryptPasswordEncoder(10).encode("qerp-adresse-inconnue");

  private final IdentityStore store;
  private final IdentitySettings settings;
  private final JwtEncoder encoder;
  private final AttemptLimiter limiter;
  private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder(10);

  public AuthController(IdentityStore store, IdentitySettings settings, JwtEncoder encoder, AttemptLimiter limiter) {
    this.store = store;
    this.settings = settings;
    this.encoder = encoder;
    this.limiter = limiter;
  }

  static ResponseEntity<Object> refus(HttpStatus status, String code, String message) {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("code", status.value());
    body.put("error_code", code);
    body.put("msg", message);
    return ResponseEntity.status(status).body(body);
  }

  /** Même réponse pour toute adresse, connue ou non : elle ne dit rien de l'existence d'un compte. */
  static ResponseEntity<Object> tooMany(long seconds) {
    ResponseEntity<Object> r = refus(HttpStatus.TOO_MANY_REQUESTS, "over_request_rate_limit", "Trop de tentatives : réessayez dans quelques minutes");
    return ResponseEntity.status(r.getStatusCode()).header("Retry-After", String.valueOf(seconds)).body(r.getBody());
  }

  private ResponseEntity<Object> weak(String reason) {
    ResponseEntity<Object> r = refus(HttpStatus.UNPROCESSABLE_ENTITY, "weak_password", switch (reason) {
      case "too_short" -> "Mot de passe trop court : au moins " + settings.passwordMinLength() + " caractères";
      case "too_long" -> "Mot de passe trop long : 72 octets au plus";
      case "contains_email" -> "Le mot de passe ne doit pas contenir votre adresse";
      default -> "Mot de passe trop courant : choisissez-en un plus difficile à deviner";
    });
    if (r.getBody() instanceof Map<?, ?> m) {
      Map<String, Object> body = new LinkedHashMap<>();
      m.forEach((k, v) -> body.put(String.valueOf(k), v));
      // Forme attendue par supabase-js pour un mot de passe faible.
      body.put("weak_password", Map.of("reasons", List.of(reason)));
      return ResponseEntity.status(r.getStatusCode()).body(body);
    }
    return r;
  }

  static String sha256(String s) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }

  static String randomToken() {
    byte[] b = new byte[32];
    RANDOM.nextBytes(b);
    return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
  }

  static String str(Map<String, Object> b, String k) {
    Object v = b == null ? null : b.get(k);
    return v == null ? null : String.valueOf(v);
  }

  /** Toujours une comparaison bcrypt, compte inconnu, verrouillé ou sans mot de passe compris : même durée, même réponse. */
  private boolean matches(String password, IdentityStore.Login l) {
    String hash = l == null ? null : l.passwordHash();
    boolean same = bcrypt.matches(password.getBytes(StandardCharsets.UTF_8).length > 72 ? "" : password, hash == null ? DUMMY_HASH : hash);
    return hash != null && same;
  }

  private Map<String, Object> user(UUID userId) {
    Map<String, Object> a = store.account(userId);
    if (a == null) return null;
    Map<String, Object> u = new LinkedHashMap<>();
    u.put("id", userId.toString());
    u.put("aud", "authenticated");
    u.put("role", "authenticated");
    u.put("email", a.get("email"));
    u.put("email_confirmed_at", a.get("email_confirmed_at"));
    u.put("confirmed_at", a.get("email_confirmed_at"));
    u.put("last_sign_in_at", a.get("last_sign_in_at"));
    u.put("app_metadata", Map.of("provider", "email", "providers", List.of("email"),
        "must_change_password", Boolean.TRUE.equals(a.get("must_change_password"))));
    if (settings.mfaEnabled()) u.put("factors", store.factors(userId));
    Map<String, Object> meta = new LinkedHashMap<>();
    if (a.get("full_name") != null) meta.put("full_name", a.get("full_name"));
    u.put("user_metadata", meta);
    u.put("identities", List.of());
    u.put("created_at", a.get("created_at"));
    u.put("updated_at", a.get("created_at"));
    return u;
  }

  Map<String, Object> session(UUID userId, String email, UUID sessionId, String refreshToken) {
    Instant now = Instant.now();
    Instant exp = now.plus(settings.accessTokenMinutes(), ChronoUnit.MINUTES);
    Map<String, Object> user = user(userId);
    JwtClaimsSet.Builder claims = JwtClaimsSet.builder().issuer(settings.issuer()).subject(userId.toString()).audience(List.of("authenticated"))
        .issuedAt(now).expiresAt(exp).claim("role", "authenticated").claim("email", email).claim("session_id", sessionId.toString())
        .claim("amr", List.of(Map.of("method", "password", "timestamp", now.getEpochSecond())));
    if (settings.mfaEnabled()) {
      Instant mfa = store.sessionMfa(sessionId);
      claims.claim("aal", mfa == null ? "aal1" : "aal2");
      if (mfa != null) {
        claims.claim("amr", List.of(Map.of("method", "totp", "timestamp", mfa.getEpochSecond()),
            Map.of("method", "password", "timestamp", now.getEpochSecond())));
      }
    }
    if (user != null && user.get("app_metadata") instanceof Map<?, ?> m && Boolean.TRUE.equals(m.get("must_change_password"))) {
      claims.claim(IdentityConfig.PASSWORD_CHANGE, true);
    }
    String token = encoder.encode(JwtEncoderParameters.from(JwsHeader.with(SignatureAlgorithm.ES256).type("JWT").build(), claims.build())).getTokenValue();
    Map<String, Object> s = new LinkedHashMap<>();
    s.put("access_token", token);
    s.put("token_type", "bearer");
    s.put("expires_in", settings.accessTokenMinutes() * 60);
    s.put("expires_at", exp.getEpochSecond());
    s.put("refresh_token", refreshToken);
    s.put("user", user);
    return s;
  }

  private Map<String, Object> newSession(UUID userId, String email, HttpServletRequest request) {
    String refresh = randomToken();
    UUID sid = store.openSession(userId, sha256(refresh), Instant.now().plus(settings.refreshTokenDays(), ChronoUnit.DAYS),
        request.getRemoteAddr(), request.getHeader("User-Agent"));
    return session(userId, email, sid, refresh);
  }

  @PostMapping("/auth/v1/token")
  @Operation(operationId = "authToken", summary = "Connexion (grant_type=password) ou renouvellement (grant_type=refresh_token)")
  public ResponseEntity<Object> token(@RequestParam("grant_type") String grantType, @RequestBody(required = false) Map<String, Object> b,
      HttpServletRequest request) {
    if ("refresh_token".equals(grantType)) {
      String rt = str(b, "refresh_token");
      if (rt == null || rt.isBlank()) return refus(HttpStatus.BAD_REQUEST, "refresh_token_not_found", "Session expirée : reconnectez-vous");
      String next = randomToken();
      IdentityStore.Refresh r = store.refresh(sha256(rt), sha256(next), Instant.now().plus(settings.refreshTokenDays(), ChronoUnit.DAYS),
          settings.refreshReuseSeconds());
      if ("reused".equals(r.status())) return refus(HttpStatus.BAD_REQUEST, "refresh_token_already_used", "Session fermée par sécurité : reconnectez-vous");
      if (!"ok".equals(r.status())) return refus(HttpStatus.BAD_REQUEST, "refresh_token_not_found", "Session expirée : reconnectez-vous");
      return ResponseEntity.ok(session(r.userId(), r.email(), r.sessionId(), next));
    }
    if (!"password".equals(grantType)) return refus(HttpStatus.BAD_REQUEST, "unsupported_grant_type", "Type de connexion non pris en charge");
    String email = str(b, "email");
    String password = str(b, "password");
    if (email == null || password == null || email.isBlank() || password.isEmpty()) {
      return refus(HttpStatus.BAD_REQUEST, "validation_failed", "Adresse et mot de passe requis");
    }
    email = email.trim().toLowerCase();
    String ip = request.getRemoteAddr();
    String fromAddress = "ip:" + ip;
    String fromAccount = "compte:" + sha256(email) + ":" + ip;
    long wait = limiter.acquire(fromAddress, settings.attemptsPerAddress(), settings.lockMinutes());
    if (wait == 0) {
      wait = limiter.acquire(fromAccount, settings.attemptsPerAccountAndAddress(), settings.lockMinutes());
      if (wait > 0) limiter.release(fromAddress);
    }
    if (wait > 0) return tooMany(wait);

    IdentityStore.Login l = store.lookup(email);
    boolean matches = matches(password, l);
    String outcome = l == null ? "login_unknown"
        : l.lockedUntil() != null && l.lockedUntil().isAfter(Instant.now()) ? "login_locked"
        : !matches ? "login_failed"
        : l.disabled() ? "login_disabled" : "login";
    if ("login".equals(outcome) && !l.confirmed()) return refus(HttpStatus.BAD_REQUEST, "email_not_confirmed", "Adresse non confirmée");
    store.loginResult(email, l == null ? null : l.userId(), outcome, settings.maxFailedAttempts(), settings.lockMinutes(), ip,
        request.getHeader("User-Agent"));
    // « Désactivé » n'est dit qu'à qui connaît le mot de passe ; un verrou n'est pas annoncé, l'écran rappelle l'attente.
    if ("login_disabled".equals(outcome)) return refus(HttpStatus.BAD_REQUEST, "user_banned", "Compte désactivé : contactez l'administrateur");
    if (!"login".equals(outcome)) return refus(HttpStatus.BAD_REQUEST, "invalid_credentials", "Adresse ou mot de passe incorrect");
    limiter.release(fromAddress);
    limiter.reset(fromAccount);
    return ResponseEntity.ok(newSession(l.userId(), l.email(), request));
  }

  @GetMapping("/auth/v1/settings")
  @Operation(operationId = "authSettings", summary = "Réglages publics de la connexion (inscription, e-mail, longueur du mot de passe)")
  public ResponseEntity<Object> settings() {
    Map<String, Object> s = new LinkedHashMap<>();
    // Premier compte de l'installation : aucun code à demander.
    s.put("disable_signup", !settings.signupEnabled() && !store.signupAllowed(null));
    s.put("mailer_autoconfirm", true);
    s.put("external", Map.of("email", true));
    // Propres à QERP : l'écran n'annonce que ce que l'installation sait faire.
    s.put("password_min_length", settings.passwordMinLength());
    s.put("email_recovery", false);
    return ResponseEntity.ok(s);
  }

  @PostMapping("/auth/v1/signup")
  @Operation(operationId = "authSignup", summary = "Créer un compte (sans société ; rattachement par création ou invitation)")
  public ResponseEntity<Object> signup(@RequestBody Map<String, Object> b, HttpServletRequest request) {
    long wait = limiter.acquire("inscription:" + request.getRemoteAddr(), settings.signupsPerAddress(), 60);
    if (wait > 0) return tooMany(wait);
    Map<?, ?> data = b.get("data") instanceof Map<?, ?> d ? d : Map.of();
    if (!settings.signupEnabled() && !store.signupAllowed(data.get("invitation_code") == null ? null : String.valueOf(data.get("invitation_code")))) {
      return refus(HttpStatus.FORBIDDEN, "signup_disabled", "Inscription sur invitation : demandez un code à l'administrateur de votre société");
    }
    String email = str(b, "email");
    String password = str(b, "password");
    if (email == null || !email.trim().matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+")) return refus(HttpStatus.BAD_REQUEST, "validation_failed", "Adresse e-mail invalide");
    String reason = PasswordPolicy.refusal(password == null ? "" : password, email, settings.passwordMinLength());
    if (reason != null) return weak(reason);
    String fullName = data.get("full_name") == null ? null : String.valueOf(data.get("full_name"));
    UUID id = UUID.randomUUID();
    try {
      store.createAccount(id, email.trim().toLowerCase(), bcrypt.encode(password), fullName);
    } catch (DuplicateKeyException e) {
      return refus(HttpStatus.UNPROCESSABLE_ENTITY, "user_already_exists", "Un compte existe déjà pour cette adresse");
    }
    return ResponseEntity.ok(newSession(id, email.trim().toLowerCase(), request));
  }

  @PostMapping("/auth/v1/recover")
  @Operation(operationId = "authRecover", summary = "Réinitialisation par e-mail (pas encore disponible sur site)")
  public ResponseEntity<Object> recover() {
    return refus(HttpStatus.BAD_REQUEST, "email_provider_disabled",
        "La réinitialisation par e-mail n'est pas encore disponible sur site : demandez un mot de passe provisoire à un administrateur de votre société");
  }

  @GetMapping("/auth/v1/user")
  @Operation(operationId = "authUser", summary = "Compte connecté")
  public ResponseEntity<Object> me(@AuthenticationPrincipal Jwt jwt) {
    Map<String, Object> u = user(UUID.fromString(jwt.getSubject()));
    return u == null ? refus(HttpStatus.UNAUTHORIZED, "user_not_found", "Compte introuvable") : ResponseEntity.ok(u);
  }

  @PutMapping("/auth/v1/user")
  @Operation(operationId = "authUpdateUser", summary = "Changer son mot de passe (les autres sessions sont fermées)")
  public ResponseEntity<Object> update(@AuthenticationPrincipal Jwt jwt, @RequestBody Map<String, Object> b) {
    UUID userId = UUID.fromString(jwt.getSubject());
    String password = str(b, "password");
    if (password != null) {
      // Le mot de passe seul ne suffit pas à changer le mot de passe d'un compte qui a un second facteur.
      if (store.mfaBlocked() && store.factors(userId).stream().anyMatch(f -> "verified".equals(f.get("status")))) {
        return refus(HttpStatus.FORBIDDEN, "insufficient_aal", "Confirmez d'abord votre identité avec un code");
      }
      // Une session laissée ouverte ne suffit pas pour prendre le compte : le mot de passe actuel est exigé.
      String current = str(b, "current_password");
      if (current == null || current.isEmpty()) return refus(HttpStatus.BAD_REQUEST, "current_password_required", "Mot de passe actuel requis");
      String key = "changement:" + userId;
      long wait = limiter.acquire(key, settings.attemptsPerAccountAndAddress(), settings.lockMinutes());
      if (wait > 0) return tooMany(wait);
      IdentityStore.Login l = store.lookup(jwt.getClaimAsString("email"));
      if (l != null && userId.equals(l.userId()) && l.passwordHash() == null) {
        limiter.release(key);
        return refus(HttpStatus.UNPROCESSABLE_ENTITY, "password_managed_by_company", "Le mot de passe de ce compte se change dans l'annuaire de l'entreprise");
      }
      if (l == null || !userId.equals(l.userId()) || current.getBytes(StandardCharsets.UTF_8).length > 72 || !matches(current, l)) {
        return refus(HttpStatus.BAD_REQUEST, "current_password_invalid", "Mot de passe actuel incorrect");
      }
      limiter.reset(key);
      if (password.equals(current)) return refus(HttpStatus.UNPROCESSABLE_ENTITY, "same_password", "Choisissez un mot de passe différent de l'actuel");
      String reason = PasswordPolicy.refusal(password, l.email(), settings.passwordMinLength());
      if (reason != null) return weak(reason);
      store.setPassword(userId, bcrypt.encode(password), IdentityConfig.uuid(jwt.getClaimAsString("session_id")));
    }
    return ResponseEntity.ok(user(userId));
  }

  @PostMapping("/auth/v1/logout")
  @Operation(operationId = "authLogout", summary = "Déconnexion (scope local, global ou others)")
  public ResponseEntity<Void> logout(@AuthenticationPrincipal Jwt jwt, @RequestParam(defaultValue = "global") String scope) {
    String s = switch (scope) {
      case "local", "others" -> scope;
      default -> "global";
    };
    store.closeSession(IdentityConfig.uuid(jwt.getClaimAsString("session_id")), UUID.fromString(jwt.getSubject()), s);
    return ResponseEntity.noContent().build();
  }

  @PostMapping("/api/v1/identity/members/{userId}/temporary-password")
  @Operation(operationId = "setTemporaryPassword", summary = "Mot de passe provisoire d'un membre de la société (administrateur) ; affiché une seule fois, à remplacer à la première connexion")
  public ResponseEntity<Object> temporaryPassword(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID userId) {
    String password = randomToken().substring(0, 16);
    store.adminReset(UUID.fromString(jwt.getSubject()), userId, bcrypt.encode(password));
    return ResponseEntity.ok(Map.of("password", password));
  }
}
