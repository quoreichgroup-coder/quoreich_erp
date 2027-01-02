package com.quoreich.qerp.identity;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/** Accès au schéma qerp_identity, uniquement par ses fonctions (V114) ; chaque appel est sa propre transaction. */
@Component
@Transactional
public class IdentityStore {

  /** {@code passwordHash} est nul pour un compte ouvert seulement par la connexion d'entreprise (V720). */
  public record Login(UUID userId, String email, String passwordHash, boolean confirmed, boolean disabled, Instant lockedUntil) {}

  public record Refresh(String status, UUID userId, UUID sessionId, String email) {}

  private final JdbcTemplate jdbc;

  public IdentityStore(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public Login lookup(String email) {
    List<Login> rows = jdbc.query("SELECT * FROM qerp_identity.login_lookup(?)", (rs, i) -> {
      Timestamp locked = rs.getTimestamp("locked_until");
      return new Login(rs.getObject("user_id", UUID.class), rs.getString("email"), rs.getString("password_hash"),
          rs.getTimestamp("email_confirmed_at") != null, rs.getBoolean("disabled"), locked == null ? null : locked.toInstant());
    }, email);
    return rows.isEmpty() ? null : rows.get(0);
  }

  public void loginResult(String email, UUID userId, String outcome, int maxAttempts, int lockMinutes, String ip, String userAgent) {
    jdbc.queryForList("SELECT qerp_identity.login_result(?, ?, ?, ?, ?, ?, ?)", email, userId, outcome, maxAttempts, lockMinutes, ip, userAgent);
  }

  public UUID openSession(UUID userId, String tokenHash, Instant expiresAt, String ip, String userAgent) {
    return jdbc.queryForObject("SELECT qerp_identity.session_open(?, ?, ?, ?, ?)", UUID.class, userId, tokenHash, Timestamp.from(expiresAt), ip, userAgent);
  }

  public Refresh refresh(String oldHash, String newHash, Instant expiresAt, int reuseSeconds) {
    return jdbc.queryForObject("SELECT * FROM qerp_identity.session_refresh(?, ?, ?, ?)", (rs, i) -> new Refresh(rs.getString("status"),
        rs.getObject("user_id", UUID.class), rs.getObject("session_id", UUID.class), rs.getString("email")), oldHash, newHash, Timestamp.from(expiresAt), reuseSeconds);
  }

  public boolean sessionActive(UUID sessionId, UUID userId) {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT qerp_identity.session_active(?, ?)", Boolean.class, sessionId, userId));
  }

  public void closeSession(UUID sessionId, UUID userId, String scope) {
    jdbc.queryForList("SELECT qerp_identity.session_close(?, ?, ?)", sessionId, userId, scope);
  }

  /** « created », « pending » (adresse à confirmer) ou « exists ». */
  public String signup(UUID userId, String email, String hash, String fullName, String language, boolean confirm) {
    return jdbc.queryForObject("SELECT qerp_identity.account_signup(?, ?, ?, ?, ?, ?)", String.class, userId, email, hash, fullName, language, confirm);
  }

  public boolean firstAccount() {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT qerp_identity.first_account()", Boolean.class));
  }

  public record Recipient(UUID userId, String email, String language) {}

  /** {@code null} : aucun courriel à envoyer (adresse inconnue, compte fermé, adresse déjà confirmée). */
  public Recipient createEmailLink(String email, String purpose, String tokenHash, int minutes, String ip) {
    List<Recipient> rows = jdbc.query("SELECT * FROM qerp_identity.email_link_create(?, ?, ?, ?, ?)",
        (rs, i) -> new Recipient(rs.getObject("user_id", UUID.class), rs.getString("email"), rs.getString("language")), email, purpose, tokenHash, minutes, ip);
    return rows.isEmpty() ? null : rows.get(0);
  }

  /** {@code null} : lien inconnu, expiré ou déjà utilisé. */
  public UUID useEmailLink(String tokenHash, String purpose, String ip, String userAgent) {
    return jdbc.queryForObject("SELECT qerp_identity.email_link_use(?, ?, ?, ?)", UUID.class, tokenHash, purpose, ip, userAgent);
  }

  public record RecoverySession(UUID userId, UUID sessionId) {}

  /** Lien « mot de passe oublié » consommé et session limitée ouverte, ensemble ou pas du tout. */
  public RecoverySession openRecovery(String linkHash, String tokenHash, int minutes, String ip, String userAgent) {
    UUID userId = useEmailLink(linkHash, "recovery", ip, userAgent);
    if (userId == null) return null;
    UUID sessionId = openSession(userId, tokenHash, Instant.now().plusSeconds(minutes * 60L), ip, userAgent);
    jdbc.queryForList("SELECT qerp_identity.session_start_recovery(?, ?)", sessionId, minutes);
    return new RecoverySession(userId, sessionId);
  }

  /** Session ouverte par un lien « mot de passe oublié » : elle ne sert qu'à en choisir un autre. */
  public boolean sessionRecovery(UUID sessionId) {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT qerp_identity.session_recovery(?)", Boolean.class, sessionId));
  }

  public record Pending(UUID userId, String email, String passwordHash) {}

  /** Compte à confirmer par ce lien, sans l'utiliser ; {@code null} si le lien ne vaut plus rien. */
  public Pending pendingSignup(String tokenHash) {
    List<Pending> rows = jdbc.query("SELECT * FROM qerp_identity.email_link_signup(?)",
        (rs, i) -> new Pending(rs.getObject("user_id", UUID.class), rs.getString("email"), rs.getString("password_hash")), tokenHash);
    return rows.isEmpty() ? null : rows.get(0);
  }

  public String language(UUID userId) {
    return jdbc.queryForObject("SELECT qerp_identity.account_language(?)", String.class, userId);
  }

  public Map<String, Object> account(UUID userId) {
    List<Map<String, Object>> rows = jdbc.queryForList("SELECT * FROM qerp_identity.account_get(?)", userId);
    return rows.isEmpty() ? null : rows.get(0);
  }

  public boolean signupAllowed(String invitationCode) {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT qerp_identity.signup_allowed(?)", Boolean.class, invitationCode));
  }

  public void setPassword(UUID userId, String hash, UUID keepSession) {
    jdbc.queryForList("SELECT qerp_identity.account_set_password(?, ?, ?)", userId, hash, keepSession);
  }

  public record Challenge(UUID id, Instant expiresAt) {}

  public List<Map<String, Object>> factors(UUID userId) {
    return jdbc.queryForList("SELECT * FROM qerp_identity.mfa_factors(?)", userId);
  }

  public void enrollFactor(UUID userId, UUID factorId, String name, String sealedSecret) {
    jdbc.queryForList("SELECT qerp_identity.mfa_enroll(?, ?, ?, ?)", userId, factorId, name, sealedSecret);
  }

  /** {@code null} si le facteur n'est pas à cet utilisateur. */
  public Challenge challenge(UUID userId, UUID sessionId, UUID factorId) {
    List<Challenge> rows = jdbc.query("SELECT * FROM qerp_identity.mfa_challenge(?, ?, ?)",
        (rs, i) -> new Challenge(rs.getObject("id", UUID.class), rs.getTimestamp("expires_at").toInstant()), userId, sessionId, factorId);
    return rows.isEmpty() ? null : rows.get(0);
  }

  public String sealedSecret(UUID userId, UUID factorId) {
    return jdbc.queryForObject("SELECT qerp_identity.mfa_secret(?, ?)", String.class, userId, factorId);
  }

  /** Faux : demande expirée ou d'une autre session, ou code déjà utilisé. */
  public boolean acceptFactor(UUID userId, UUID sessionId, UUID factorId, UUID challengeId, long step, String tokenHash, Instant expiresAt, String ip) {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT qerp_identity.mfa_accept(?, ?, ?, ?, ?, ?, ?, ?)", Boolean.class,
        userId, sessionId, factorId, challengeId, step, tokenHash, Timestamp.from(expiresAt), ip));
  }

  /** Échecs consécutifs de cette application, ou 0. */
  public int factorFailures(UUID userId, UUID factorId) {
    Integer n = jdbc.queryForObject("SELECT qerp_identity.mfa_failures(?, ?)", Integer.class, userId, factorId);
    return n == null ? 0 : n;
  }

  public void factorFailed(UUID userId, UUID factorId, String ip) {
    jdbc.queryForList("SELECT qerp_identity.mfa_failed(?, ?, ?)", userId, factorId, ip);
  }

  public boolean discardFactor(UUID userId, UUID factorId) {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT qerp_identity.mfa_discard(?, ?)", Boolean.class, userId, factorId));
  }

  /** Heure à laquelle la session a prouvé son second facteur, ou {@code null}. */
  public Instant sessionMfa(UUID sessionId) {
    Timestamp at = jdbc.queryForObject("SELECT qerp_identity.session_mfa(?)", Timestamp.class, sessionId);
    return at == null ? null : at.toInstant();
  }

  /** La session de la requête en cours est refusée : second facteur dû, membre désactivé ou inactivité (V702). */
  public boolean mfaBlocked() {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT qerp_identity.mfa_blocked()", Boolean.class));
  }

  /** Membre désactivé, session fermée ou inactive (V702), ou {@code null}. */
  public String accessRefusal() {
    return jdbc.queryForObject("SELECT qerp_identity.access_refusal()", String.class);
  }

  // ─── Annuaire de l'entreprise (V740) ───

  record EnterpriseIdentity(UUID connectionId, String externalId) {}

  /** Connexions LDAP actives, ou une seule, même arrêtée ; le secret est encore chiffré. */
  List<LdapDirectory.Config> ldapConnections(UUID connection) {
    return jdbc.query("SELECT * FROM qerp_identity.enterprise_ldap_read(?)", (rs, i) -> new LdapDirectory.Config(rs.getObject("connection_id", UUID.class),
        rs.getObject("tenant_id", UUID.class), rs.getString("label"),
        List.of((String[]) rs.getArray("servers").getArray()), rs.getString("base_dn"), rs.getString("bind_dn"), rs.getString("bind_secret"), rs.getString("user_filter"),
        rs.getString("id_attribute"), rs.getString("required_group"), rs.getString("ca_certificate"), rs.getBoolean("auto_create"),
        rs.getObject("updated_at", java.time.OffsetDateTime.class)), connection);
  }

  List<EnterpriseIdentity> ldapIdentities(UUID userId) {
    return jdbc.query("SELECT * FROM qerp_identity.enterprise_ldap_identities(?)",
        (rs, i) -> new EnterpriseIdentity(rs.getObject("connection_id", UUID.class), rs.getString("external_id")), userId);
  }

  UUID enterpriseUser(UUID connection, String externalId) {
    return jdbc.queryForObject("SELECT qerp_identity.enterprise_user(?, ?)", UUID.class, connection, externalId);
  }

  UUID companyOf(UUID userId) {
    return jdbc.queryForObject("SELECT qerp_identity.enterprise_company(?)", UUID.class, userId);
  }

  boolean singleCompany() {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT qerp_identity.enterprise_single_company()", Boolean.class));
  }

  void enterpriseAlert(UUID connection, String kind) {
    jdbc.queryForList("SELECT qerp_identity.enterprise_alert(?, ?, NULL)", connection, kind);
  }

  void enterpriseChecked(UUID connection, String externalId, boolean active) {
    jdbc.queryForList("SELECT qerp_identity.enterprise_checked(?, ?, ?)", connection, externalId, active);
  }

  /** Identifiant permanent, et s'il est déjà bloqué ; les plus anciennement vus d'abord. */
  Map<String, Boolean> enterpriseToCheck(UUID connection, int limit) {
    Map<String, Boolean> people = new java.util.LinkedHashMap<>();
    jdbc.query("SELECT * FROM qerp_identity.enterprise_to_check(?, ?)", rs -> {
      people.put(rs.getString("external_id"), rs.getBoolean("blocked"));
    }, connection, limit);
    return people;
  }

  void enterpriseProvision(UUID connection, String externalId, UUID userId, String email, String fullName, java.time.OffsetDateTime version) {
    jdbc.queryForList("SELECT qerp_identity.enterprise_provision(?, ?, ?, ?, ?, ?)", connection, externalId, userId, email, fullName, version);
  }

  /** Vrai si le mot de passe QERP a été retiré. */
  boolean enterpriseAdopt(UUID connection, String externalId, UUID userId, UUID keepSession, java.time.OffsetDateTime version) {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT qerp_identity.enterprise_adopt(?, ?, ?, ?, ?)", Boolean.class, connection, externalId, userId, keepSession, version));
  }

  String enterpriseOwn(UUID userId) {
    return jdbc.queryForObject("SELECT qerp_identity.enterprise_own(?)::text", String.class, userId);
  }

  /** Refus 42501 si l'appelant ne gère pas la connexion d'entreprise de sa société. */
  void requireEnterpriseRight() {
    requireEnterpriseConnection(new UUID(0, 0), false);
  }

  void requireEnterpriseConnection(UUID connection) {
    requireEnterpriseConnection(connection, true);
  }

  private void requireEnterpriseConnection(UUID connection, boolean mustExist) {
    Boolean own = jdbc.queryForObject("SELECT qerp_identity.enterprise_own_connection(?)", Boolean.class, connection);
    if (mustExist && !Boolean.TRUE.equals(own)) throw new com.quoreich.qerp.platform.ApiRefusal(404, "Connexion d'entreprise introuvable");
  }

  /** Annuaire actif → domaine dont la session d'ordinateur est acceptée. */
  Map<UUID, String> enterpriseRealms() {
    Map<UUID, String> realms = new java.util.HashMap<>();
    jdbc.query("SELECT * FROM qerp_identity.enterprise_realms()", rs -> {
      realms.put(rs.getObject("connection_id", UUID.class), rs.getString("realm"));
    });
    return realms;
  }

  boolean sessionByTicket(UUID sessionId) {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT qerp_identity.session_by_ticket(?)", Boolean.class, sessionId));
  }

  void sessionLogin(UUID userId, UUID sessionId, String ip, String userAgent) {
    jdbc.queryForList("SELECT qerp_identity.session_login(?, ?, ?, ?)", userId, sessionId, ip, userAgent);
  }

  void realmSave(UUID connection, String realm) {
    jdbc.queryForList("SELECT qerp_identity.enterprise_realm_save(?, ?)", connection, realm);
  }

  /** Membres pas encore associés ; refus 42501 si l'appelant n'est pas administrateur. */
  String enterpriseUnlinked(UUID connection) {
    return jdbc.queryForObject("SELECT qerp_identity.enterprise_unlinked(?)::text", String.class, connection);
  }

  void enterpriseAssign(UUID connection, String externalId, UUID userId, java.time.OffsetDateTime version) {
    jdbc.queryForList("SELECT qerp_identity.enterprise_assign(?, ?, ?, ?)", connection, externalId, userId, version);
  }

  void enterpriseAddMember(UUID connection, String externalId, UUID userId, String email, String fullName, UUID role, java.time.OffsetDateTime version) {
    jdbc.queryForList("SELECT qerp_identity.enterprise_add_member(?, ?, ?, ?, ?, ?, ?)", connection, externalId, userId, email, fullName, role, version);
  }

  void ldapSave(UUID connection, String config, String sealedSecret, boolean tested) {
    jdbc.queryForList("SELECT qerp_identity.enterprise_ldap_save(?, ?::jsonb, ?, ?)", connection, config, sealedSecret, tested);
  }

  void ldapTested(UUID connection, java.time.OffsetDateTime version) {
    jdbc.queryForList("SELECT qerp_identity.enterprise_ldap_tested(?, ?)", connection, version);
  }

  boolean enterpriseRelease(UUID connection, UUID userId, String hash) {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT qerp_identity.enterprise_release(?, ?, ?)", Boolean.class, connection, userId, hash));
  }

  // ─── Fournisseur de l'entreprise : OpenID Connect (V780), SAML (V800) ───

  /** Réglages en JSON, secret encore chiffré ; {@code null} si rien ne correspond. */
  String ssoRead(String code, UUID connection) {
    return jdbc.queryForObject("SELECT public.sso_read(?, ?)::text", String.class, code, connection);
  }

  String ssoChoices() {
    return jdbc.queryForObject("SELECT public.sso_choices()::text", String.class);
  }

  UUID ssoUser(UUID connection, String externalId) {
    return jdbc.queryForObject("SELECT public.sso_user(?, ?)", UUID.class, connection, externalId);
  }

  String ssoOwn() {
    return jdbc.queryForObject("SELECT public.sso_own()::text", String.class);
  }

  void ssoSave(UUID actor, UUID connection, String config, String sealedSecret) {
    jdbc.queryForList("SELECT public.sso_save(?, ?, ?::jsonb, ?)", actor, connection, config, sealedSecret);
  }

  void ssoTested(UUID connection, String version) {
    jdbc.queryForList("SELECT public.sso_tested(?, ?::timestamptz)", connection, version);
  }

  /** {@code false} : cette réponse SAML a déjà servi. */
  boolean ssoUse(UUID connection, String assertion, Instant until) {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT public.sso_use(?, ?, ?::timestamptz)", Boolean.class, connection, assertion, until.toString()));
  }

  void ssoLink(UUID connection, String externalId, UUID userId, String version) {
    jdbc.queryForList("SELECT public.sso_link(?, ?, ?, ?::timestamptz)", connection, externalId, userId, version);
  }

  void ssoProvision(UUID connection, String externalId, UUID userId, String email, String fullName, String version) {
    jdbc.queryForList("SELECT public.sso_provision(?, ?, ?, ?, ?, ?::timestamptz)", connection, externalId, userId, email, fullName, version);
  }

  /** Session de l'API et trace du fournisseur, ensemble ou pas du tout. */
  UUID openSsoSession(UUID connection, UUID userId, String tokenHash, Instant expiresAt, String ip, String userAgent) {
    UUID sessionId = openSession(userId, tokenHash, expiresAt, ip, userAgent);
    jdbc.queryForList("SELECT public.sso_session(?, ?, ?, ?, ?)", connection, userId, sessionId, ip, userAgent);
    return sessionId;
  }

  public void adminReset(UUID actor, UUID target, String hash) {
    jdbc.queryForList("SELECT qerp_identity.account_admin_reset(?, ?, ?)", actor, target, hash);
  }

  // ─── Clés d'accès (V810) ───

  String passkeyStatus() {
    return jdbc.queryForObject("SELECT public.passkey_status()::text", String.class);
  }

  String passkeyIds(UUID userId) {
    return jdbc.queryForObject("SELECT public.passkey_ids(?)::text", String.class, userId);
  }

  /** Clé désignée par son identifiant public, avec la raison d'un refus éventuel, ou {@code null}. */
  String passkeyRead(String credentialId) {
    return jdbc.queryForObject("SELECT public.passkey_read(?)::text", String.class, credentialId);
  }

  void passkeyAdd(UUID userId, UUID sessionId, Passkeys.Added k, String name) {
    jdbc.queryForList("SELECT public.passkey_add(?, ?, ?, ?, ?, ?, ?)", userId, sessionId, k.credentialId(), k.publicKey(), k.signCount(), k.synced(), name);
  }

  /** {@code false} : demande déjà terminée, ou clé recopiée. */
  boolean passkeyUse(UUID passkey, Passkeys.Used u, String challenge) {
    return Boolean.TRUE.equals(jdbc.queryForObject("SELECT public.passkey_use(?, ?, ?, ?)", Boolean.class, passkey, u.signCount(), u.synced(), challenge));
  }

  /** Session de l'API et trace de la clé, ensemble ou pas du tout. */
  UUID openPasskeySession(UUID passkey, UUID userId, String tokenHash, Instant expiresAt, String ip, String userAgent) {
    UUID sessionId = openSession(userId, tokenHash, expiresAt, ip, userAgent);
    jdbc.queryForList("SELECT public.passkey_session(?, ?, ?, ?, ?)", passkey, userId, sessionId, ip, userAgent);
    return sessionId;
  }
}
