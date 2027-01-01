package com.quoreich.qerp.identity;

import com.quoreich.qerp.platform.ApiRefusal;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Connexion avec un compte Microsoft, Google ou un autre fournisseur OpenID Connect (V780). Jumelle de la fonction « sso » du nuage.
 *
 * <p>Le fournisseur renvoie le navigateur sur la page {@code /sso} de QERP, qui remet ici le code reçu, avec le secret PKCE resté dans cet
 * onglet : un code volé ou glissé dans le navigateur d'un autre ne sert à rien. {@code state} porte tout le reste, chiffré.
 */
@RestController
@ConditionalOnProperty(name = "qerp.identity.mode", havingValue = "local", matchIfMissing = true)
@Tag(name = "Connexion d'entreprise (SSO)", description = "Microsoft, Google, OpenID Connect : réglage, essai, rattachement, connexion")
public class SsoController {

  private static final Logger log = LoggerFactory.getLogger(SsoController.class);
  private static final UUID STATE = UUID.nameUUIDFromBytes("qerp-sso-state".getBytes(StandardCharsets.US_ASCII));
  private static final int MINUTES = 10;

  private final IdentityStore store;
  private final IdentitySettings settings;
  private final OidcProvider oidc;
  private final EnterpriseLogin enterprise;
  private final AuthController auth;
  private final AttemptLimiter limiter;
  private final ObjectMapper json;
  private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder(10);

  SsoController(IdentityStore store, IdentitySettings settings, OidcProvider oidc, EnterpriseLogin enterprise, AuthController auth, AttemptLimiter limiter, ObjectMapper json) {
    this.store = store;
    this.settings = settings;
    this.oidc = oidc;
    this.enterprise = enterprise;
    this.auth = auth;
    this.limiter = limiter;
    this.json = json;
  }

  /** Une adresse de retour par connexion : le fournisseur d'une société ne peut pas recevoir la réponse de celui d'une autre (RFC 9700 §4.4). */
  private String redirect(OidcProvider.Config c) {
    return settings.publicUrl() + "/sso/" + c.connectionId();
  }

  private OidcProvider.Config config(String code, UUID connection) {
    String row = settings.sso() ? store.ssoRead(code, connection) : null;
    if (row == null) return null;
    JsonNode c = json.readTree(row);
    UUID id = UUID.fromString(c.path("connection_id").asString());
    UUID company = UUID.fromString(c.path("tenant_id").asString());
    // L'exploitant a pu retirer ce fournisseur depuis.
    if (!allowed(c.path("provider").asString(), c.path("issuer").asString(), company)) return null;
    String secret;
    try {
      secret = enterprise.unseal(id, c.path("client_secret").asString());
    } catch (IllegalStateException e) {
      log.error("Connexion d'entreprise {} : secret illisible, ressaisissez-le (la clé QERP_IDENTITY_MFA_KEY_FILE a changé)", id);
      return null;
    }
    return new OidcProvider.Config(id, company, c.path("label").asString(), c.path("enabled").asBoolean(), c.path("provider").asString(), c.path("issuer").asString(),
        c.path("client_id").asString(), secret, c.path("hosted_domain").isNull() ? null : c.path("hosted_domain").asString(),
        c.path("login_code").asString(), c.path("auto_create").asBoolean(), c.path("version").asString());
  }

  private boolean allowed(String provider, String issuer, UUID company) {
    return !"other".equals(provider) || settings.ssoIssuers().stream().anyMatch(i -> i.issuer().equals(issuer) && i.allows(company, store.singleCompany()));
  }

  private static ResponseEntity<Object> refused(String reason) {
    return switch (reason) {
      case "unavailable" -> AuthController.refus(HttpStatus.FAILED_DEPENDENCY, "sso_unavailable", "Le fournisseur de connexion ne répond pas");
      case "secret" -> AuthController.refus(HttpStatus.FAILED_DEPENDENCY, "sso_secret", "Le fournisseur refuse le secret de l'application : il a peut-être expiré");
      case "domain" -> AuthController.refus(HttpStatus.FORBIDDEN, "sso_domain", "Ce compte n'appartient pas au domaine de l'entreprise");
      case "unknown" -> AuthController.refus(HttpStatus.NOT_FOUND, "sso_unknown", "Aucune connexion d'entreprise active ne porte ce code");
      case "expired" -> AuthController.refus(HttpStatus.BAD_REQUEST, "sso_state", "Cette demande de connexion a expiré");
      case "not_linked" -> AuthController.refus(HttpStatus.FORBIDDEN, "sso_not_linked", "Ce compte n'est pas encore rattaché à QERP");
      default -> AuthController.refus(HttpStatus.FORBIDDEN, "sso_refused", "Le fournisseur de connexion n'a pas confirmé votre identité");
    };
  }

  /** Demande d'un essai, d'un rattachement ou d'une connexion : l'adresse du fournisseur, où le navigateur se rend. */
  private ResponseEntity<Object> send(OidcProvider.Config c, String purpose, UUID userId, String challenge) {
    if (challenge == null || !challenge.matches("[A-Za-z0-9_-]{43}")) return AuthController.refus(HttpStatus.BAD_REQUEST, "validation_failed", "Demande invalide");
    String nonce = AuthController.randomToken();
    Map<String, Object> state = new LinkedHashMap<>();
    state.put("c", c.connectionId());
    state.put("v", c.version());
    state.put("p", purpose);
    if (userId != null) state.put("u", userId);
    state.put("n", nonce);
    state.put("h", challenge);
    state.put("e", Instant.now().plusSeconds(MINUTES * 60L).getEpochSecond());
    String sealed = enterprise.seal(STATE, json.writeValueAsString(state)).replace('+', '-').replace('/', '_').replace("=", "");
    try {
      return ResponseEntity.ok(Map.of("url", oidc.authorizationUrl(c, redirect(c), sealed, nonce, challenge, !"login".equals(purpose)),
          "connection", Map.of("id", c.connectionId(), "code", c.code(), "label", c.label(), "provider", c.provider())));
    } catch (OidcProvider.Refused e) {
      log.warn("Connexion d'entreprise {} : {} ({})", c.connectionId(), e.reason, e.getMessage());
      return refused(e.reason);
    }
  }

  @PostMapping("/auth/v1/sso/start")
  @Operation(operationId = "startSso", summary = "Commencer une connexion par le fournisseur de l'entreprise, désignée par son code")
  public ResponseEntity<Object> start(@RequestBody Map<String, Object> b, HttpServletRequest request) {
    String key = "sso:" + AttemptLimiter.source(request.getRemoteAddr());
    long wait = limiter.acquire(key, settings.attemptsPerAddress(), settings.lockMinutes());
    if (wait > 0) return AuthController.tooMany(wait);
    String code = AuthController.str(b, "code");
    OidcProvider.Config c = code == null || code.length() > 60 ? null : config(code, null);
    if (c == null) return refused("unknown");
    limiter.release(key);
    return send(c, "login", null, AuthController.str(b, "challenge"));
  }

  @PostMapping("/auth/v1/sso/finish")
  @Operation(operationId = "finishSso", summary = "Terminer la demande : ouvre la session, rattache le compte ou rend le résultat de l'essai")
  public ResponseEntity<Object> finish(@RequestBody Map<String, Object> b, HttpServletRequest request) {
    String key = "sso:" + AttemptLimiter.source(request.getRemoteAddr());
    long wait = limiter.acquire(key, settings.attemptsPerAddress(), settings.lockMinutes());
    if (wait > 0) return AuthController.tooMany(wait);
    String verifier = AuthController.str(b, "verifier");
    String code = AuthController.str(b, "code");
    JsonNode s = state(AuthController.str(b, "state"));
    if (s == null || verifier == null || code == null || code.length() > 4000 || !MessageDigest.isEqual(challenge(verifier).getBytes(StandardCharsets.US_ASCII),
        s.path("h").asString().getBytes(StandardCharsets.US_ASCII))) {
      return refused("expired");
    }
    String purpose = s.path("p").asString();
    OidcProvider.Config c = config(null, UUID.fromString(s.path("c").asString()));
    // Réglée ou arrêtée entre-temps : la réponse du fournisseur ne vaut plus pour ces réglages.
    if (c == null || !c.version().equals(s.path("v").asString()) || !c.enabled() && !"test".equals(purpose)) return refused("expired");
    // Réponse arrivée à l'adresse d'une autre connexion : elle ne part pas vers ce fournisseur.
    if (!c.connectionId().toString().equals(AuthController.str(b, "connection"))) return refused("expired");
    OidcProvider.Person p;
    try {
      oidc.checkIssuer(c, AuthController.str(b, "iss"));
      p = oidc.person(c, redirect(c), code, verifier, s.path("n").asString());
    } catch (OidcProvider.Refused e) {
      log.warn("Connexion d'entreprise {} : {} ({})", c.connectionId(), e.reason, e.getMessage());
      return refused(e.reason);
    }
    limiter.release(key);
    Map<String, Object> r = new LinkedHashMap<>();
    r.put("purpose", purpose);
    if ("test".equals(purpose)) {
      store.ssoTested(c.connectionId(), c.version());
      r.put("person", person(p, store.ssoUser(c.connectionId(), p.externalId()) != null));
      return ResponseEntity.ok(r);
    }
    if ("link".equals(purpose)) {
      store.ssoLink(c.connectionId(), p.externalId(), UUID.fromString(s.path("u").asString()), c.version());
      return ResponseEntity.ok(r);
    }
    UUID user = store.ssoUser(c.connectionId(), p.externalId());
    if (user == null && c.autoCreate() && p.creatable()) user = create(c, p);
    if (user == null) return refused("not_linked");
    IdentityStore.Login l = store.lookup(String.valueOf(store.account(user).get("email")));
    if (l == null || l.disabled()) return AuthController.refus(HttpStatus.FORBIDDEN, "user_banned", "Compte désactivé : contactez l'administrateur");
    r.put("user_id", user);
    r.put("session", auth.ssoSession(c.connectionId(), user, l.email(), request));
    return ResponseEntity.ok(r);
  }

  private static Map<String, Object> person(OidcProvider.Person p, boolean linked) {
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("name", p.name());
    m.put("email", p.email());
    m.put("linked", linked);
    m.put("creatable", p.creatable());
    return m;
  }

  private UUID create(OidcProvider.Config c, OidcProvider.Person p) {
    UUID id = UUID.randomUUID();
    try {
      store.ssoProvision(c.connectionId(), p.externalId(), id, p.email().toLowerCase(Locale.ROOT), p.name(), c.version());
      return id;
    } catch (DataIntegrityViolationException e) {
      // Adresse déjà prise par un compte QERP : son titulaire le rattache lui-même. Ou deux premières connexions au même instant.
      return store.ssoUser(c.connectionId(), p.externalId());
    }
  }

  private JsonNode state(String sealed) {
    if (sealed == null || sealed.length() > 2000) return null;
    try {
      String padded = sealed.replace('-', '+').replace('_', '/') + "=".repeat((4 - sealed.length() % 4) % 4);
      JsonNode s = json.readTree(enterprise.unseal(STATE, padded));
      return s.path("e").asLong() >= Instant.now().getEpochSecond() ? s : null;
    } catch (IllegalArgumentException | IllegalStateException | JacksonException e) {
      return null;
    }
  }

  private static String challenge(String verifier) {
    return Base64.getUrlEncoder().withoutPadding().encodeToString(java.util.HexFormat.of().parseHex(AuthController.sha256(verifier)));
  }

  // ─── Connecté ───

  @PostMapping("/api/v1/identity/sso/setup")
  @Operation(operationId = "ssoSetup", summary = "Ce que l'administrateur recopie chez le fournisseur, et les autres fournisseurs autorisés par l'exploitant")
  public Map<String, Object> setup(@AuthenticationPrincipal Jwt jwt) {
    store.requireEnterpriseRight();
    UUID company = store.companyOf(UUID.fromString(jwt.getSubject()));
    boolean single = store.singleCompany();
    List<String> issuers = settings.ssoIssuers().stream().filter(i -> i.allows(company, single)).map(IdentitySettings.SsoIssuer::issuer).distinct().toList();
    return Map.of("available", settings.sso(), "redirect_uri", settings.sso() ? settings.publicUrl() + "/sso/" : "", "issuers", issuers);
  }

  @PostMapping("/api/v1/identity/sso/save")
  @Operation(operationId = "saveSso", summary = "Enregistrer les réglages d'une connexion (secret absent : inchangé)")
  public Map<String, Object> save(@AuthenticationPrincipal Jwt jwt, @RequestBody Map<String, Object> b) {
    UUID connection = connection(b);
    String provider = AuthController.str(b, "provider");
    String issuer = OidcProvider.issuer(provider, AuthController.str(b, "directory"), AuthController.str(b, "issuer"));
    if (issuer == null) {
      throw new ApiRefusal(422, "microsoft".equals(provider) ? "L'identifiant de l'annuaire Microsoft est une suite de 36 caractères, celui de votre entreprise" : "Adresse du fournisseur invalide");
    }
    UUID actor = UUID.fromString(jwt.getSubject());
    if (!allowed(provider, issuer, store.companyOf(actor))) {
      throw new ApiRefusal(422, "Ce fournisseur n'est pas autorisé sur cette installation : demandez à l'exploitant de l'ajouter (QERP_IDENTITY_SSO_ISSUERS)");
    }
    String client = AuthController.str(b, "client_id");
    if (client == null || !client.trim().matches("\\S{1,300}")) throw new ApiRefusal(422, "Saisissez l'identifiant de l'application");
    String domain = AuthController.str(b, "hosted_domain");
    if ("google".equals(provider) && (domain == null || !domain.trim().matches("(?i)[a-z0-9-]+(\\.[a-z0-9-]+)+"))) throw new ApiRefusal(422, "Saisissez le domaine Google de votre entreprise");
    String secret = AuthController.str(b, "client_secret");
    if (secret != null && secret.length() > 2000) throw new ApiRefusal(422, "Secret trop long");
    Map<String, Object> config = new LinkedHashMap<>(b);
    config.remove("client_secret");
    config.put("issuer", issuer);
    config.put("hosted_domain", "google".equals(provider) ? domain.trim() : null);
    store.ssoSave(actor, connection, json.writeValueAsString(config), secret == null || secret.isBlank() ? null : enterprise.seal(connection, secret.trim()));
    return Map.of("saved", true);
  }

  @PostMapping("/api/v1/identity/sso/test")
  @Operation(operationId = "testSso", summary = "Essayer les réglages enregistrés en se connectant chez le fournisseur ; n'ouvre aucune session")
  public ResponseEntity<Object> test(@AuthenticationPrincipal Jwt jwt, @RequestBody Map<String, Object> b) {
    OidcProvider.Config c = config(null, connection(b));
    if (c == null) throw new ApiRefusal(422, "Enregistrez d'abord les réglages");
    return send(c, "test", UUID.fromString(jwt.getSubject()), AuthController.str(b, "challenge"));
  }

  private UUID connection(Map<String, Object> b) {
    UUID connection = IdentityConfig.uuid(AuthController.str(b, "connection"));
    if (connection == null) throw new ApiRefusal(422, "Connexion d'entreprise introuvable");
    store.requireEnterpriseConnection(connection);
    return connection;
  }

  @PostMapping("/api/v1/identity/sso/link")
  @Operation(operationId = "linkSso", summary = "Rattacher son compte : mot de passe QERP actuel exigé, puis connexion chez le fournisseur")
  public ResponseEntity<Object> link(@AuthenticationPrincipal Jwt jwt, @RequestBody Map<String, Object> b) {
    UUID userId = UUID.fromString(jwt.getSubject());
    UUID connection = IdentityConfig.uuid(AuthController.str(b, "connection"));
    String current = AuthController.str(b, "current_password");
    if (connection == null || current == null) return AuthController.refus(HttpStatus.BAD_REQUEST, "validation_failed", "Champs obligatoires manquants");
    if (store.mfaBlocked() || store.sessionRecovery(IdentityConfig.uuid(jwt.getClaimAsString("session_id")))) {
      return AuthController.refus(HttpStatus.FORBIDDEN, "insufficient_aal", "Confirmez d'abord votre identité");
    }
    boolean mine = false;
    for (JsonNode c : json.readTree(store.ssoOwn())) mine |= connection.toString().equals(c.path("id").asString()) && !c.path("linked").asBoolean();
    OidcProvider.Config c = mine ? config(null, connection) : null;
    if (c == null) return refused("unknown");
    long wait = limiter.acquire("rattachement:" + userId, settings.attemptsPerAccountAndAddress(), settings.lockMinutes());
    if (wait > 0) return AuthController.tooMany(wait);
    IdentityStore.Login l = store.lookup(jwt.getClaimAsString("email"));
    if (l == null || !userId.equals(l.userId()) || l.passwordHash() == null || current.getBytes(StandardCharsets.UTF_8).length > 72 || !bcrypt.matches(current, l.passwordHash())) {
      return AuthController.refus(HttpStatus.BAD_REQUEST, "current_password_invalid", "Mot de passe actuel incorrect");
    }
    limiter.reset("rattachement:" + userId);
    return send(c, "link", userId, AuthController.str(b, "challenge"));
  }
}
