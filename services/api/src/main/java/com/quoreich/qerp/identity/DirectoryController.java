package com.quoreich.qerp.identity;

import com.quoreich.qerp.platform.ApiRefusal;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Annuaire de l'entreprise (V740) : réglage et essai par la société, rattachement par chaque titulaire. Le droit est contrôlé par la base. */
@RestController
@RequestMapping("/api/v1/identity/directory")
@ConditionalOnProperty(name = "qerp.identity.mode", havingValue = "local", matchIfMissing = true)
@Tag(name = "Annuaire d'entreprise", description = "LDAP / Active Directory : réglage, essai, rattachement")
public class DirectoryController {

  private final IdentityStore store;
  private final IdentitySettings settings;
  private final EnterpriseLogin enterprise;
  private final LdapDirectory ldap;
  private final AttemptLimiter limiter;
  private final ObjectMapper json;
  private final KerberosTickets tickets;
  private final IdentityMailer mailer;
  private final BCryptPasswordEncoder bcrypt = new BCryptPasswordEncoder(10);

  DirectoryController(IdentityStore store, IdentitySettings settings, EnterpriseLogin enterprise, LdapDirectory ldap, AttemptLimiter limiter, ObjectMapper json, KerberosTickets tickets, IdentityMailer mailer) {
    this.store = store;
    this.settings = settings;
    this.enterprise = enterprise;
    this.ldap = ldap;
    this.limiter = limiter;
    this.json = json;
    this.tickets = tickets;
    this.mailer = mailer;
  }

  @GetMapping
  @Operation(operationId = "ownDirectory", summary = "Annuaires de sa société, et présence d'un mot de passe QERP")
  public JsonNode own(@AuthenticationPrincipal Jwt jwt) {
    return json.readTree(store.enterpriseOwn(UUID.fromString(jwt.getSubject())));
  }

  @GetMapping("/hosts")
  @Operation(operationId = "directoryHosts", summary = "Serveurs d'annuaire autorisés par l'exploitant")
  public List<String> hosts(@AuthenticationPrincipal Jwt jwt) {
    store.requireEnterpriseRight();
    UUID company = store.companyOf(UUID.fromString(jwt.getSubject()));
    boolean single = store.singleCompany();
    return settings.ldapHosts().stream().filter(h -> h.company() == null ? single : h.company().equals(company))
        .map(h -> h.port() == null ? h.host() : h.host() + ":" + h.port()).distinct().toList();
  }

  @PutMapping("/connections/{connection}")
  @Operation(operationId = "saveDirectory", summary = "Enregistrer les réglages LDAP (secret absent : inchangé). Annuaire actif : ils sont d'abord essayés")
  public Map<String, Object> save(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID connection, @RequestBody Map<String, Object> b) {
    store.requireEnterpriseConnection(connection);
    UUID company = store.companyOf(UUID.fromString(jwt.getSubject()));
    boolean single = store.singleCompany();
    Object servers = b.get("servers");
    if (!(servers instanceof List<?> list) || list.isEmpty() || list.size() > 3) throw new ApiRefusal(422, "Indiquez un à trois serveurs");
    for (Object s : list) {
      String refused = ldap.refusedServer(company, single, String.valueOf(s));
      if ("host".equals(refused)) throw new ApiRefusal(422, "Ce serveur n'est pas autorisé sur cette installation : demandez à l'exploitant de l'ajouter (QERP_IDENTITY_LDAP_HOSTS)");
      if (refused != null) throw new ApiRefusal(422, "Adresse de serveur invalide : ldaps://serveur:636 ou ldap://serveur:389");
    }
    for (String required : List.of("base_dn", "bind_dn", "user_filter", "id_attribute")) {
      if (AuthController.str(b, required) == null || AuthController.str(b, required).isBlank()) throw new ApiRefusal(422, "Champ obligatoire : " + required);
    }
    String filter = AuthController.str(b, "user_filter");
    if (!filter.contains("{0}") || !LdapDirectory.validFilter(filter)) throw new ApiRefusal(422, "Filtre de recherche invalide : il doit contenir {0}, l'identifiant saisi");
    String ca = AuthController.str(b, "ca_certificate");
    if (ca != null && !ca.isBlank()) {
      try {
        LdapDirectory.certificates(ca);
      } catch (GeneralSecurityException e) {
        throw new ApiRefusal(422, "Certificat illisible : collez le contenu du fichier PEM");
      }
    }
    String secret = AuthController.str(b, "bind_secret");
    if (secret != null && secret.isEmpty()) secret = null;
    boolean tested = false;
    if (store.ldapConnections(null).stream().anyMatch(c -> c.connectionId().equals(connection))) {
      // Annuaire actif : une faute de frappe couperait tout le monde. Essai d'abord, avec l'ancien secret seulement vers l'ancien serveur.
      LdapDirectory.Config now = enterprise.one(connection);
      List<String> wanted = list.stream().map(String::valueOf).toList();
      if (secret == null && (!wanted.equals(now.servers()) || !AuthController.str(b, "bind_dn").trim().equals(now.bindDn()))) {
        throw new ApiRefusal(422, "Saisissez le mot de passe du compte de lecture");
      }
      String group = AuthController.str(b, "required_group");
      tooManyTests(jwt);
      try {
        ldap.probe(new LdapDirectory.Config(connection, company, now.label(), wanted, AuthController.str(b, "base_dn").trim(), AuthController.str(b, "bind_dn").trim(),
            secret == null ? now.secret() : secret, filter.trim(), AuthController.str(b, "id_attribute").trim(), group == null || group.isBlank() ? null : group.trim(), ca == null || ca.isBlank() ? null : ca, false, null), "qerp-essai");
        tested = true;
      } catch (LdapDirectory.Unavailable e) {
        throw new ApiRefusal(422, "Cet annuaire est actif et ces réglages ne répondent pas : ils ne sont pas enregistrés");
      }
    }
    Map<String, Object> config = new LinkedHashMap<>(b);
    config.remove("bind_secret");
    store.ldapSave(connection, json.writeValueAsString(config), secret == null ? null : enterprise.seal(connection, secret), tested);
    return Map.of("saved", true);
  }

  @PostMapping("/connections/{connection}/test")
  @Operation(operationId = "testDirectory", summary = "Essayer les réglages enregistrés ; identifiant facultatif : dit si cette personne est trouvée, sans son mot de passe")
  public Map<String, Object> test(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID connection, @RequestBody(required = false) Map<String, Object> b) {
    store.requireEnterpriseConnection(connection);
    tooManyTests(jwt);
    LdapDirectory.Config c = enterprise.one(connection);
    if (c == null) throw new ApiRefusal(422, "Enregistrez d'abord les réglages");
    Map<String, Object> r = new LinkedHashMap<>();
    String identifier = AuthController.str(b, "identifier");
    try {
      LdapDirectory.Person p = ldap.probe(c, identifier == null || identifier.isBlank() ? "qerp-essai" : identifier.trim());
      r.put("ok", true);
      if (identifier != null && !identifier.isBlank()) {
        r.put("person", p == null ? null : java.util.stream.Stream.of("x").collect(LinkedHashMap::new, (m, x) -> {
          m.put("name", p.name());
          m.put("email", p.email());
          m.put("active", p.active());
        }, Map::putAll));
      }
      store.ldapTested(connection, c.version());
    } catch (LdapDirectory.Unavailable e) {
      r.put("ok", false);
      r.put("reason", e.reason);
    }
    return r;
  }

  @GetMapping("/realms")
  @Operation(operationId = "directoryRealms", summary = "Domaines dont la session d'ordinateur peut ouvrir QERP, autorisés par l'exploitant ; vide : non installé")
  public List<String> realms(@AuthenticationPrincipal Jwt jwt) {
    store.requireEnterpriseRight();
    if (!tickets.available()) return List.of();
    UUID company = store.companyOf(UUID.fromString(jwt.getSubject()));
    boolean single = store.singleCompany();
    return settings.kerberosRealms().stream().filter(r -> r.allows(company, single)).map(IdentitySettings.Realm::name).distinct().toList();
  }

  @PutMapping("/connections/{connection}/realm")
  @Operation(operationId = "saveDirectoryRealm", summary = "Accepter la session d'ordinateur de ce domaine ; domaine absent : ne plus la proposer")
  public Map<String, Object> realm(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID connection, @RequestBody Map<String, Object> b) {
    store.requireEnterpriseConnection(connection);
    String realm = AuthController.str(b, "realm");
    if (realm != null && !enterprise.realmAllowed(store.companyOf(UUID.fromString(jwt.getSubject())), store.singleCompany(), realm.trim())) {
      throw new ApiRefusal(422, "Ce domaine n'est pas autorisé sur cette installation : demandez à l'exploitant de l'ajouter (QERP_IDENTITY_KERBEROS_REALMS)");
    }
    store.realmSave(connection, realm);
    return Map.of("saved", true);
  }

  @PostMapping("/connections/{connection}/people")
  @Operation(operationId = "searchDirectoryPeople", summary = "Chercher des personnes de l'annuaire, et les membres pas encore associés (administrateur)")
  public Map<String, Object> people(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID connection, @RequestBody Map<String, Object> b) {
    JsonNode members = json.readTree(store.enterpriseUnlinked(connection));
    String query = AuthController.str(b, "query");
    if (query == null || query.trim().length() < 2) throw new ApiRefusal(422, "Saisissez au moins deux lettres");
    if (limiter.acquire("annuaire-recherche:" + jwt.getSubject(), 120, 15) > 0) throw new ApiRefusal(429, "Trop de recherches : réessayez dans quelques minutes");
    List<Map<String, Object>> people = new java.util.ArrayList<>();
    try {
      for (LdapDirectory.Person p : ldap.people(enterprise.one(connection), query.trim())) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("id", p.externalId());
        row.put("name", p.name());
        row.put("email", p.email());
        row.put("active", p.active());
        row.put("linked", store.enterpriseUser(connection, p.externalId()) != null);
        people.add(row);
      }
    } catch (LdapDirectory.Unavailable e) {
      throw new ApiRefusal(422, "L'annuaire de l'entreprise ne répond pas");
    }
    return Map.of("people", people, "members", members);
  }

  /** Associer une personne donne accès à un compte : l'administrateur confirme que c'est bien lui, une session laissée ouverte ne suffit pas. */
  @PostMapping("/connections/{connection}/people/assign")
  @Operation(operationId = "assignDirectoryPerson", summary = "Associer une personne de l'annuaire à un membre (user_id), ou l'ajouter comme membre (role_id)")
  public ResponseEntity<Object> assign(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID connection, @RequestBody Map<String, Object> b) {
    store.enterpriseUnlinked(connection);
    UUID member = IdentityConfig.uuid(AuthController.str(b, "user_id"));
    UUID role = IdentityConfig.uuid(AuthController.str(b, "role_id"));
    String person = AuthController.str(b, "person");
    if (person == null || (member == null) == (role == null)) return AuthController.refus(HttpStatus.BAD_REQUEST, "validation_failed", "Champs obligatoires manquants");
    UUID admin = UUID.fromString(jwt.getSubject());
    long wait = limiter.acquire("confirmation:" + admin, settings.attemptsPerAccountAndAddress(), settings.lockMinutes());
    if (wait > 0) return AuthController.tooMany(wait);
    if (!confirmed(jwt, AuthController.str(b, "current_password"))) {
      return AuthController.refus(HttpStatus.BAD_REQUEST, "current_password_invalid", "Mot de passe actuel incorrect");
    }
    limiter.reset("confirmation:" + admin);
    LdapDirectory.Config c = enterprise.one(connection);
    LdapDirectory.Person p;
    try {
      p = ldap.findById(c, person);
    } catch (LdapDirectory.Unavailable e) {
      return AuthController.directoryDown();
    } catch (IllegalArgumentException e) {
      p = null;
    }
    if (p == null || !p.active()) throw new ApiRefusal(422, "Cette personne n'est plus active dans l'annuaire");
    if (member != null) {
      store.enterpriseAssign(connection, p.externalId(), member, c.version());
      mailer.sendAssociated(member, p.name() == null ? String.valueOf(p.email()) : p.name());
    } else {
      if (!EnterpriseLogin.usable(p.email())) throw new ApiRefusal(422, "Cette personne n'a pas d'adresse email dans l'annuaire : ajoutez-la avant de créer son compte");
      store.enterpriseAddMember(connection, p.externalId(), UUID.randomUUID(), p.email().trim().toLowerCase(java.util.Locale.ROOT), p.name(), role, c.version());
    }
    return ResponseEntity.ok(Map.of("linked", true));
  }

  /** Mot de passe QERP, ou celui de l'annuaire pour un administrateur qui n'en a pas. */
  private boolean confirmed(Jwt jwt, String password) {
    IdentityStore.Login l = store.lookup(jwt.getClaimAsString("email"));
    if (password == null || password.isEmpty() || l == null || !l.userId().toString().equals(jwt.getSubject())) return false;
    if (l.passwordHash() != null) return password.getBytes(StandardCharsets.UTF_8).length <= 72 && bcrypt.matches(password, l.passwordHash());
    EnterpriseLogin.Result r = enterprise.login(l, false, l.email(), password);
    return r.status() == EnterpriseLogin.Status.OK && l.userId().equals(r.userId());
  }

  private void tooManyTests(Jwt jwt) {
    if (limiter.acquire("annuaire-essai:" + jwt.getSubject(), 30, 15) > 0) throw new ApiRefusal(429, "Trop d'essais : réessayez dans quelques minutes");
  }

  @PostMapping("/link")
  @Operation(operationId = "linkDirectory", summary = "Rattacher son compte à l'annuaire : mot de passe QERP actuel et identifiants de l'annuaire exigés")
  public ResponseEntity<Object> link(@AuthenticationPrincipal Jwt jwt, @RequestBody Map<String, Object> b, HttpServletRequest request) {
    UUID userId = UUID.fromString(jwt.getSubject());
    UUID connection = IdentityConfig.uuid(AuthController.str(b, "connection"));
    String identifier = AuthController.str(b, "identifier");
    String password = AuthController.str(b, "password");
    String current = AuthController.str(b, "current_password");
    if (connection == null || identifier == null || identifier.isBlank() || password == null || current == null) {
      return AuthController.refus(HttpStatus.BAD_REQUEST, "validation_failed", "Champs obligatoires manquants");
    }
    // Session limitée, inactive, ou second facteur dû : rien ne se rattache.
    if (store.mfaBlocked() || store.sessionRecovery(IdentityConfig.uuid(jwt.getClaimAsString("session_id")))) {
      return AuthController.refus(HttpStatus.FORBIDDEN, "insufficient_aal", "Confirmez d'abord votre identité");
    }
    long wait = limiter.acquire("rattachement:" + userId, settings.attemptsPerAccountAndAddress(), settings.lockMinutes());
    if (wait > 0) return AuthController.tooMany(wait);
    IdentityStore.Login l = store.lookup(jwt.getClaimAsString("email"));
    if (l == null || !userId.equals(l.userId()) || l.passwordHash() == null || current.getBytes(StandardCharsets.UTF_8).length > 72 || !bcrypt.matches(current, l.passwordHash())) {
      return AuthController.refus(HttpStatus.BAD_REQUEST, "current_password_invalid", "Mot de passe actuel incorrect");
    }
    // Un annuaire d'une autre société n'est même pas interrogé.
    JsonNode own = json.readTree(store.enterpriseOwn(userId)).path("connections");
    boolean mine = false;
    for (JsonNode c : own) mine |= connection.toString().equals(c.path("id").asString());
    if (!mine) return AuthController.refus(HttpStatus.NOT_FOUND, "directory_not_found", "Annuaire introuvable");
    EnterpriseLogin.Proof proof;
    try {
      proof = enterprise.prove(connection, identifier.trim(), password);
    } catch (LdapDirectory.Unavailable e) {
      return AuthController.directoryDown();
    }
    if (proof == null) return AuthController.refus(HttpStatus.BAD_REQUEST, "directory_refused", "Identifiant ou mot de passe refusé par l'annuaire");
    boolean removed = store.enterpriseAdopt(connection, proof.person().externalId(), userId, IdentityConfig.uuid(jwt.getClaimAsString("session_id")), proof.config().version());
    limiter.reset("rattachement:" + userId);
    return ResponseEntity.ok(Map.of("password_removed", removed));
  }

  @PostMapping("/connections/{connection}/members/{userId}/release")
  @Operation(operationId = "releaseDirectoryMember", summary = "Détacher un membre ; s'il n'a pas de mot de passe QERP, un mot de passe provisoire est rendu une seule fois")
  public Map<String, Object> release(@PathVariable UUID connection, @PathVariable UUID userId) {
    store.requireEnterpriseConnection(connection);
    String password = AuthController.randomToken().substring(0, 16);
    return store.enterpriseRelease(connection, userId, bcrypt.encode(password)) ? Map.of("password", password) : Map.of();
  }
}
