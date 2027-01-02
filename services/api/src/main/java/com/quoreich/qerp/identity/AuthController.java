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
  private final IdentityMailer mailer;
  private final EnterpriseLogin enterprise;
  private final tools.jackson.databind.ObjectMapper json;
  private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder(10);

  public AuthController(IdentityStore store, IdentitySettings settings, JwtEncoder encoder, AttemptLimiter limiter, IdentityMailer mailer, EnterpriseLogin enterprise,
      tools.jackson.databind.ObjectMapper json) {
    this.store = store;
    this.settings = settings;
    this.encoder = encoder;
    this.limiter = limiter;
    this.mailer = mailer;
    this.enterprise = enterprise;
    this.json = json;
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
    if (user != null && user.get("app_metadata") instanceof Map<?, ?> m && Boolean.TRUE.equals(m.get("must_change_password")) && !store.sessionByTicket(sessionId)) {
      claims.claim(IdentityConfig.PASSWORD_CHANGE, true);
    }
    if (store.sessionRecovery(sessionId)) claims.claim(IdentityConfig.PASSWORD_CHANGE, true).claim(IdentityConfig.RECOVERY, true);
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

  /** Session ouverte par le ticket de l'ordinateur (V750). */
  Map<String, Object> ticketSession(UUID userId, String email, HttpServletRequest request) {
    String refresh = randomToken();
    UUID sid = store.openSession(userId, sha256(refresh), Instant.now().plus(settings.refreshTokenDays(), ChronoUnit.DAYS),
        request.getRemoteAddr(), request.getHeader("User-Agent"));
    store.sessionLogin(userId, sid, request.getRemoteAddr(), request.getHeader("User-Agent"));
    return session(userId, email, sid, refresh);
  }

  /** Session ouverte par le fournisseur de l'entreprise (V780). */
  Map<String, Object> ssoSession(UUID connection, UUID userId, String email, HttpServletRequest request) {
    String refresh = randomToken();
    UUID sid = store.openSsoSession(connection, userId, sha256(refresh), Instant.now().plus(settings.refreshTokenDays(), ChronoUnit.DAYS),
        request.getRemoteAddr(), request.getHeader("User-Agent"));
    return session(userId, email, sid, refresh);
  }

  /** Session ouverte avec une clé d'accès (V810). */
  Map<String, Object> passkeySession(UUID passkey, UUID userId, String email, HttpServletRequest request) {
    String refresh = randomToken();
    UUID sid = store.openPasskeySession(passkey, userId, sha256(refresh), Instant.now().plus(settings.refreshTokenDays(), ChronoUnit.DAYS),
        request.getRemoteAddr(), request.getHeader("User-Agent"));
    return session(userId, email, sid, refresh);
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
    String fromAddress = "ip:" + AttemptLimiter.source(ip);
    String fromAccount = "compte:" + sha256(email) + ":" + AttemptLimiter.source(ip);
    long wait = limiter.acquire(fromAddress, settings.attemptsPerAddress(), settings.lockMinutes());
    if (wait == 0) {
      wait = limiter.acquire(fromAccount, settings.attemptsPerAccountAndAddress(), settings.lockMinutes());
      if (wait > 0) limiter.release(fromAddress);
    }
    if (wait > 0) return tooMany(wait);

    IdentityStore.Login l = store.lookup(email);
    boolean matches = matches(password, l);
    // Annuaire de l'entreprise (V740) : consulté après tout refus du mot de passe QERP, compte inconnu compris.
    EnterpriseLogin.Result directory = matches ? null
        : enterprise.login(l, l != null && l.lockedUntil() != null && l.lockedUntil().isAfter(Instant.now()), email, password);
    if (directory != null && directory.status() == EnterpriseLogin.Status.OK) {
      // Relu : un compte créé à l'instant, ou que l'annuaire vient de rétablir.
      l = store.lookup(String.valueOf(store.account(directory.userId()).get("email")));
      matches = l != null;
    }
    // Identifiant d'annuaire d'un compte rattaché : l'échec compte pour ce compte, verrou compris.
    if (l == null && directory != null && directory.userId() != null) l = store.lookup(String.valueOf(store.account(directory.userId()).get("email")));
    String outcome = l == null ? "login_unknown"
        : l.lockedUntil() != null && l.lockedUntil().isAfter(Instant.now()) ? "login_locked"
        : !matches ? "login_failed"
        : l.disabled() ? "login_disabled" : "login";
    if ("login".equals(outcome) && !l.confirmed()) return refus(HttpStatus.BAD_REQUEST, "email_not_confirmed", "Adresse non confirmée");
    // Annuaire en panne et aucun mot de passe QERP : rien n'a été vérifié, ce n'est pas un échec de la personne.
    if (directory != null && List.of(EnterpriseLogin.Status.UNAVAILABLE, EnterpriseLogin.Status.UNAVAILABLE_SILENT).contains(directory.status())
        && "login_failed".equals(outcome) && l.passwordHash() == null) {
      return directory.status() == EnterpriseLogin.Status.UNAVAILABLE ? directoryDown()
          : refus(HttpStatus.BAD_REQUEST, "invalid_credentials", "Adresse ou mot de passe incorrect");
    }
    store.loginResult(email, l == null ? null : l.userId(), outcome, settings.maxFailedAttempts(), settings.lockMinutes(), ip,
        request.getHeader("User-Agent"));
    // « Désactivé » n'est dit qu'à qui connaît le mot de passe ; un verrou n'est pas annoncé, l'écran rappelle l'attente.
    if ("login_disabled".equals(outcome)) return refus(HttpStatus.BAD_REQUEST, "user_banned", "Compte désactivé : contactez l'administrateur");
    if (directory != null && directory.status() == EnterpriseLogin.Status.NOT_LINKED) {
      // Dit seulement à qui vient de donner le bon mot de passe de l'annuaire.
      return refus(HttpStatus.FORBIDDEN, "directory_not_linked", "Votre compte d'entreprise n'est pas encore rattaché à QERP");
    }
    if (directory != null && directory.status() == EnterpriseLogin.Status.UNAVAILABLE) {
      return directoryDown();
    }
    if (!"login".equals(outcome)) return refus(HttpStatus.BAD_REQUEST, "invalid_credentials", "Adresse ou mot de passe incorrect");
    limiter.release(fromAddress);
    limiter.reset(fromAccount);
    return ResponseEntity.ok(newSession(l.userId(), l.email(), request));
  }

  /** Pas 503 : supabase-js y voit une panne du réseau et masque le motif. */
  static ResponseEntity<Object> directoryDown() {
    return refus(HttpStatus.FAILED_DEPENDENCY, "directory_unavailable", "L'annuaire de l'entreprise ne répond pas");
  }

  @GetMapping("/auth/v1/settings")
  @Operation(operationId = "authSettings", summary = "Réglages publics de la connexion (inscription, e-mail, longueur du mot de passe)")
  public ResponseEntity<Object> settings() {
    Map<String, Object> s = new LinkedHashMap<>();
    // Premier compte de l'installation : aucun code à demander.
    s.put("disable_signup", !settings.signupEnabled() && !store.signupAllowed(null));
    s.put("mailer_autoconfirm", !mailer.confirmation());
    s.put("external", Map.of("email", true));
    // Propres à QERP : l'écran n'annonce que ce que l'installation sait faire.
    s.put("password_min_length", settings.passwordMinLength());
    s.put("email_recovery", mailer.recovery());
    // L'identifiant peut être un nom d'utilisateur, pas seulement une adresse.
    s.put("directory", enterprise.byName());
    // Bouton « Se connecter avec Windows ».
    s.put("session_login", enterprise.sessionLogin());
    // Boutons « Microsoft », « Google »… ou saisie du code de connexion de la société.
    s.put("sso", settings.sso() ? json.readTree(store.ssoChoices()) : null);
    s.put("passkeys", settings.passkeySite() != null);
    return ResponseEntity.ok(s);
  }

  @PostMapping("/auth/v1/signup")
  @Operation(operationId = "authSignup", summary = "Créer un compte (sans société ; rattachement par création ou invitation)")
  public ResponseEntity<Object> signup(@RequestBody Map<String, Object> b, HttpServletRequest request) {
    long wait = limiter.acquire("inscription:" + AttemptLimiter.source(request.getRemoteAddr()), settings.signupsPerAddress(), 60);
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
    if (fullName != null && fullName.length() > 200) return refus(HttpStatus.BAD_REQUEST, "validation_failed", "Nom trop long");
    String language = data.get("language") == null ? null : String.valueOf(data.get("language"));
    UUID id = UUID.randomUUID();
    email = email.trim().toLowerCase();
    boolean confirm = mailer.confirmation() && !store.firstAccount();
    // Avant toute écriture : sans courriel à envoyer, le compte en attente ne doit pas changer non plus.
    if (confirm && (wait = limiter.acquire("courriel:signup:" + sha256(email), settings.emailsPerAccount(), 60)) > 0) return tooMany(wait);
    String outcome;
    try {
      outcome = store.signup(id, email, bcrypt.encode(password), fullName, language, confirm);
    } catch (DuplicateKeyException e) {
      outcome = "exists";
    }
    if (confirm) {
      // Même réponse que l'adresse soit libre ou prise ; la suite arrive dans la boîte de son titulaire.
      if ("pending".equals(outcome)) mailer.sendLink(email, "signup", request.getRemoteAddr());
      else mailer.sendAlreadyRegistered(email);
      return ResponseEntity.ok(awaiting(email));
    }
    if ("exists".equals(outcome)) return refus(HttpStatus.UNPROCESSABLE_ENTITY, "user_already_exists", "Un compte existe déjà pour cette adresse");
    return ResponseEntity.ok(newSession(id, email, request));
  }

  /** Utilisateur sans session : supabase-js comprend que l'adresse reste à confirmer. L'identifiant ne désigne aucun compte. */
  private static Map<String, Object> awaiting(String email) {
    Map<String, Object> u = new LinkedHashMap<>();
    u.put("id", UUID.randomUUID().toString());
    u.put("aud", "authenticated");
    u.put("role", "authenticated");
    u.put("email", email);
    u.put("confirmation_sent_at", Instant.now().toString());
    u.put("app_metadata", Map.of("provider", "email", "providers", List.of("email")));
    u.put("user_metadata", Map.of());
    u.put("identities", List.of());
    return u;
  }

  /** Demande d'un courriel : limitée par adresse IP et par destinataire, et réponse identique pour une adresse inconnue. */
  private ResponseEntity<Object> emailLink(Map<String, Object> b, String purpose, HttpServletRequest request) {
    String email = str(b, "email");
    if (email == null || email.isBlank() || email.length() > 320) return refus(HttpStatus.BAD_REQUEST, "validation_failed", "Adresse e-mail invalide");
    email = email.trim().toLowerCase();
    long wait = limiter.acquire("courriels-ip:" + AttemptLimiter.source(request.getRemoteAddr()), settings.emailsPerAddress(), 60);
    if (wait == 0) wait = limiter.acquire("courriel:" + purpose + ":" + sha256(email), settings.emailsPerAccount(), 60);
    if (wait > 0) return tooMany(wait);
    mailer.sendLink(email, purpose, request.getRemoteAddr());
    return ResponseEntity.ok(Map.of());
  }

  @PostMapping("/auth/v1/recover")
  @Operation(operationId = "authRecover", summary = "Mot de passe oublié : envoie un lien à usage unique, si la messagerie est réglée")
  public ResponseEntity<Object> recover(@RequestBody(required = false) Map<String, Object> b, HttpServletRequest request) {
    if (!mailer.recovery()) {
      return refus(HttpStatus.BAD_REQUEST, "email_provider_disabled",
          "L'envoi de courriels n'est pas réglé sur cette installation : demandez un mot de passe provisoire à un administrateur de votre société");
    }
    return emailLink(b, "recovery", request);
  }

  @PostMapping("/auth/v1/resend")
  @Operation(operationId = "authResend", summary = "Renvoyer le lien de confirmation d'adresse")
  public ResponseEntity<Object> resend(@RequestBody(required = false) Map<String, Object> b, HttpServletRequest request) {
    if (!mailer.available()) return refus(HttpStatus.BAD_REQUEST, "email_provider_disabled", "L'envoi de courriels n'est pas réglé sur cette installation");
    if (!"signup".equals(str(b, "type"))) return refus(HttpStatus.BAD_REQUEST, "validation_failed", "Type de courriel non pris en charge");
    return emailLink(b, "signup", request);
  }

  @PostMapping("/auth/v1/verify")
  @Operation(operationId = "authVerify", summary = "Utiliser un lien reçu par courriel (type=recovery : session limitée au changement de mot de passe ; type=signup : adresse confirmée, avec le mot de passe choisi à l'inscription)")
  public ResponseEntity<Object> verify(@RequestBody(required = false) Map<String, Object> b, HttpServletRequest request) {
    long wait = limiter.acquire("lien:" + AttemptLimiter.source(request.getRemoteAddr()), settings.attemptsPerAddress(), settings.lockMinutes());
    if (wait > 0) return tooMany(wait);
    String token = str(b, "token_hash");
    String type = str(b, "type");
    String ip = request.getRemoteAddr();
    String agent = request.getHeader("User-Agent");
    if (token != null && "recovery".equals(type)) {
      String refresh = randomToken();
      IdentityStore.RecoverySession s = store.openRecovery(sha256(token), sha256(refresh), settings.emailLinkMinutes(), ip, agent);
      if (s != null) return ResponseEntity.ok(session(s.userId(), String.valueOf(store.account(s.userId()).get("email")), s.sessionId(), refresh));
    } else if (token != null && "signup".equals(type)) {
      IdentityStore.Pending account = store.pendingSignup(sha256(token));
      if (account != null) {
        // Le lien seul ne suffit pas : un titulaire confirmerait sans le savoir un compte préparé par un autre à son adresse.
        String key = "confirmation:" + account.userId();
        wait = limiter.acquire(key, settings.attemptsPerAccountAndAddress(), settings.lockMinutes());
        if (wait > 0) return tooMany(wait);
        String password = str(b, "password");
        if (password == null || password.getBytes(StandardCharsets.UTF_8).length > 72 || !bcrypt.matches(password, account.passwordHash())) {
          return refus(HttpStatus.BAD_REQUEST, "invalid_credentials", "Mot de passe incorrect");
        }
        limiter.reset(key);
        if (store.useEmailLink(sha256(token), "signup", ip, agent) != null) return ResponseEntity.ok(newSession(account.userId(), account.email(), request));
      }
    }
    return refus(HttpStatus.FORBIDDEN, "otp_expired", "Ce lien a expiré ou a déjà servi");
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
      UUID sessionId = IdentityConfig.uuid(jwt.getClaimAsString("session_id"));
      if (store.sessionRecovery(sessionId)) return choosePassword(userId, sessionId, password);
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
      store.setPassword(userId, bcrypt.encode(password), sessionId);
      mailer.sendPasswordChanged(userId, l.email());
    }
    return ResponseEntity.ok(user(userId));
  }

  /** Après un lien « mot de passe oublié » : le mot de passe actuel est inconnu, la session ouverte par le lien, courte, en tient lieu. */
  private ResponseEntity<Object> choosePassword(UUID userId, UUID sessionId, String password) {
    // « Différent de l'actuel » dirait sinon, à force d'essais, quel est le mot de passe actuel.
    long wait = limiter.acquire("choix:" + userId, settings.attemptsPerAccountAndAddress() * 2, settings.lockMinutes());
    if (wait > 0) return tooMany(wait);
    String email = String.valueOf(store.account(userId).get("email"));
    String reason = PasswordPolicy.refusal(password, email, settings.passwordMinLength());
    if (reason != null) return weak(reason);
    IdentityStore.Login l = store.lookup(email);
    if (l != null && l.passwordHash() != null && bcrypt.matches(password, l.passwordHash())) {
      return refus(HttpStatus.UNPROCESSABLE_ENTITY, "same_password", "Choisissez un mot de passe différent de l'actuel");
    }
    store.setPassword(userId, bcrypt.encode(password), sessionId);
    mailer.sendPasswordChanged(userId, email);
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
