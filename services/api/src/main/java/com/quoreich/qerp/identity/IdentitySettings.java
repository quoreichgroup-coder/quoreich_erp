package com.quoreich.qerp.identity;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Réglages de l'identité sur site (installation, pas société : ce sont des règles de sécurité de l'instance).
 * {@code QERP_IDENTITY_MODE=local} (défaut) : l'API émet et vérifie ses propres jetons ; {@code external} : jetons
 * d'un émetteur externe ({@code spring.security.oauth2.resourceserver.jwt.*}, par exemple Supabase en transition).
 */
@Component
public class IdentitySettings {

  private final String mode;
  private final String issuer;
  private final String keyFile;
  private final int accessTokenMinutes;
  private final int refreshTokenDays;
  private final int maxFailedAttempts;
  private final int lockMinutes;
  private final int passwordMinLength;
  private final boolean signupEnabled;
  private final int refreshReuseSeconds;
  private final int attemptsPerAddress;
  private final int attemptsPerAccountAndAddress;
  private final int signupsPerAddress;
  private final boolean mfaEnabled;
  private final String mfaKeyFile;
  private final int mfaMaxFailures;
  private final String publicUrl;
  private final boolean emailRecovery;
  private final boolean emailConfirmation;
  private final boolean emailNotices;
  private final int emailLinkMinutes;
  private final int emailsPerAddress;
  private final int emailsPerAccount;
  private final java.util.List<LdapHost> ldapHosts;
  private final int directoryAttempts;
  private final int directoryAttemptMinutes;
  private final java.nio.file.Path kerberosKeytab;
  private final String kerberosPrincipal;
  private final java.util.List<Realm> kerberosRealms;
  private final boolean ssoEnabled;
  private final java.util.List<SsoIssuer> ssoIssuers;
  private final java.nio.file.Path ssoCaFile;
  private final String apiUrl;
  private final boolean passkeysEnabled;

  public IdentitySettings(
      @Value("${qerp.identity.mode:local}") String mode,
      @Value("${qerp.identity.issuer:qerp}") String issuer,
      @Value("${qerp.identity.key-file:./data/identity/signing-key.json}") String keyFile,
      @Value("${qerp.identity.access-token-minutes:60}") int accessTokenMinutes,
      @Value("${qerp.identity.refresh-token-days:30}") int refreshTokenDays,
      @Value("${qerp.identity.max-failed-attempts:20}") int maxFailedAttempts,
      @Value("${qerp.identity.lock-minutes:15}") int lockMinutes,
      @Value("${qerp.identity.password-min-length:12}") int passwordMinLength,
      @Value("${qerp.identity.signup-enabled:false}") boolean signupEnabled,
      @Value("${qerp.identity.refresh-reuse-seconds:10}") int refreshReuseSeconds,
      @Value("${qerp.identity.attempts-per-address:60}") int attemptsPerAddress,
      @Value("${qerp.identity.attempts-per-account-and-address:5}") int attemptsPerAccountAndAddress,
      @Value("${qerp.identity.signups-per-address:10}") int signupsPerAddress,
      @Value("${qerp.identity.mfa-enabled:true}") boolean mfaEnabled,
      @Value("${qerp.identity.mfa-key-file:./data/identity/mfa.key}") String mfaKeyFile,
      @Value("${qerp.identity.mfa-max-failures:50}") int mfaMaxFailures,
      @Value("${qerp.identity.public-url:}") String publicUrl,
      @Value("${qerp.api.cors.allowed-origins:}") String allowedOrigins,
      @Value("${qerp.identity.email-recovery:true}") boolean emailRecovery,
      @Value("${qerp.identity.email-confirmation:true}") boolean emailConfirmation,
      @Value("${qerp.identity.email-notices:true}") boolean emailNotices,
      @Value("${qerp.identity.email-link-minutes:60}") int emailLinkMinutes,
      @Value("${qerp.identity.emails-per-address:20}") int emailsPerAddress,
      @Value("${qerp.identity.emails-per-account:3}") int emailsPerAccount,
      @Value("${qerp.identity.ldap-hosts:}") String ldapHosts,
      @Value("${qerp.identity.directory-attempts-per-person:4}") int directoryAttempts,
      @Value("${qerp.identity.directory-attempt-minutes:60}") int directoryAttemptMinutes,
      @Value("${qerp.identity.kerberos-keytab:}") String kerberosKeytab,
      @Value("${qerp.identity.kerberos-principal:}") String kerberosPrincipal,
      @Value("${qerp.identity.kerberos-realms:}") String kerberosRealms,
      @Value("${qerp.identity.sso-enabled:true}") boolean ssoEnabled,
      @Value("${qerp.identity.sso-issuers:}") String ssoIssuers,
      @Value("${qerp.identity.sso-ca-file:}") String ssoCaFile,
      @Value("${qerp.identity.api-url:}") String apiUrl,
      @Value("${qerp.identity.passkeys-enabled:true}") boolean passkeysEnabled) {
    this.mode = mode;
    this.passkeysEnabled = passkeysEnabled;
    this.issuer = issuer;
    this.keyFile = keyFile;
    this.accessTokenMinutes = Math.max(1, accessTokenMinutes);
    this.refreshTokenDays = Math.max(1, refreshTokenDays);
    this.maxFailedAttempts = Math.max(1, maxFailedAttempts);
    this.lockMinutes = Math.max(1, lockMinutes);
    this.passwordMinLength = Math.max(8, passwordMinLength);
    this.signupEnabled = signupEnabled;
    this.refreshReuseSeconds = Math.max(0, refreshReuseSeconds);
    this.attemptsPerAddress = Math.max(1, attemptsPerAddress);
    this.attemptsPerAccountAndAddress = Math.max(1, attemptsPerAccountAndAddress);
    this.signupsPerAddress = Math.max(1, signupsPerAddress);
    this.mfaEnabled = mfaEnabled;
    this.mfaKeyFile = mfaKeyFile;
    this.mfaMaxFailures = Math.max(5, mfaMaxFailures);
    this.publicUrl = publicUrl(publicUrl, allowedOrigins);
    this.apiUrl = apiUrl.isBlank() ? this.publicUrl : publicUrl(apiUrl, "");
    this.emailRecovery = emailRecovery;
    this.emailConfirmation = emailConfirmation;
    this.emailNotices = emailNotices;
    this.emailLinkMinutes = Math.max(5, emailLinkMinutes);
    this.emailsPerAddress = Math.max(1, emailsPerAddress);
    this.emailsPerAccount = Math.max(1, emailsPerAccount);
    this.ldapHosts = java.util.Arrays.stream(ldapHosts.split(",")).map(String::trim).filter(h -> !h.isEmpty()).map(LdapHost::parse).toList();
    this.directoryAttempts = Math.max(1, directoryAttempts);
    this.directoryAttemptMinutes = Math.max(1, directoryAttemptMinutes);
    this.kerberosKeytab = kerberosKeytab.isBlank() ? null : java.nio.file.Path.of(kerberosKeytab.trim());
    this.kerberosPrincipal = kerberosPrincipal.isBlank() ? null : kerberosPrincipal.trim();
    // Sans liste, le domaine du service lui-même.
    String realms = !kerberosRealms.isBlank() ? kerberosRealms : kerberosPrincipal.contains("@") ? kerberosPrincipal.substring(kerberosPrincipal.lastIndexOf('@') + 1) : "";
    this.kerberosRealms = java.util.Arrays.stream(realms.split(",")).map(String::trim).filter(r -> !r.isEmpty()).map(Realm::parse).toList();
    this.ssoEnabled = ssoEnabled;
    this.ssoIssuers = java.util.Arrays.stream(ssoIssuers.split(",")).map(String::trim).filter(i -> !i.isEmpty()).map(SsoIssuer::parse).toList();
    this.ssoCaFile = ssoCaFile.isBlank() ? null : java.nio.file.Path.of(ssoCaFile.trim());
  }

  /** Adresse de QERP pour les liens des courriels : le réglage, sinon la première origine admise du client web. */
  static String publicUrl(String configured, String allowedOrigins) {
    String url = configured.isBlank() ? allowedOrigins.split(",")[0] : configured;
    url = url.trim().replaceAll("/+$", "");
    return url.matches("https?://[^\\s/?#@]+(/[^\\s?#@]*)?") ? url : "";
  }

  /**
   * Clés d'accès (V810) : adresse de QERP à laquelle elles sont liées, ou {@code null} si cette installation ne peut pas en proposer. Un
   * navigateur n'en accepte que sur un nom de domaine en HTTPS, ou sur {@code localhost} : jamais sur une adresse IP.
   */
  public java.net.URI passkeySite() {
    if (!passkeysEnabled || publicUrl.isEmpty()) return null;
    java.net.URI url = java.net.URI.create(publicUrl);
    String host = url.getHost();
    if (host == null || host.startsWith("[") || host.matches("[0-9.]+")) return null;
    // Le navigateur calcule l'empreinte du nom en minuscules.
    if (!"https".equals(url.getScheme()) && !"localhost".equalsIgnoreCase(host)) return null;
    return java.net.URI.create(url.getScheme() + "://" + host.toLowerCase(java.util.Locale.ROOT) + (url.getPort() < 0 ? "" : ":" + url.getPort()));
  }

  public boolean local() {
    return !"external".equalsIgnoreCase(mode);
  }

  public String issuer() {
    return issuer;
  }

  public String keyFile() {
    return keyFile;
  }

  public int accessTokenMinutes() {
    return accessTokenMinutes;
  }

  public int refreshTokenDays() {
    return refreshTokenDays;
  }

  /** Échecs, toutes adresses confondues, avant le verrou du compte (en base). */
  public int maxFailedAttempts() {
    return maxFailedAttempts;
  }

  public int lockMinutes() {
    return lockMinutes;
  }

  public int passwordMinLength() {
    return passwordMinLength;
  }

  /** Faux (défaut) : inscription avec un code d'invitation seulement, sauf pour le premier compte de l'installation. */
  public boolean signupEnabled() {
    return signupEnabled;
  }

  /** Délai pendant lequel un jeton de renouvellement déjà consommé reste accepté (onglets simultanés). */
  public int refreshReuseSeconds() {
    return refreshReuseSeconds;
  }

  /** Tentatives de connexion échouées admises depuis une adresse IP, tous comptes confondus, par période de verrou. */
  public int attemptsPerAddress() {
    return attemptsPerAddress;
  }

  /** Échecs admis pour un compte depuis une même adresse IP : bloque le robot sans fermer le compte à son titulaire ailleurs. */
  public int attemptsPerAccountAndAddress() {
    return attemptsPerAccountAndAddress;
  }

  /** Inscriptions admises depuis une adresse IP par heure. */
  public int signupsPerAddress() {
    return signupsPerAddress;
  }

  /**
   * Faux : les jetons ne portent plus de niveau d'authentification, et la base n'exige de second facteur de personne
   * (postes de développement). Chez un client, la règle se choisit par société, dans Paramètres.
   */
  public boolean mfaEnabled() {
    return mfaEnabled;
  }

  /** Codes faux consécutifs, sans limite de temps, avant que l'application d'un compte soit refusée. */
  public int mfaMaxFailures() {
    return mfaMaxFailures;
  }

  public String mfaKeyFile() {
    return mfaKeyFile;
  }

  /**
   * Serveur d'annuaire autorisé par l'exploitant : {@code hôte}, {@code hôte:port}, ou {@code <id de société>=hôte[:port]}. Sans société, il ne
   * sert que si une seule société a des membres : l'annuaire d'une société ne doit pas être essayé, ni attaqué, par une autre.
   */
  public record LdapHost(java.util.UUID company, String host, Integer port) {

    static LdapHost parse(String entry) {
      int eq = entry.indexOf('=');
      String address = entry.substring(eq + 1).trim().toLowerCase(java.util.Locale.ROOT);
      int colon = address.lastIndexOf(':');
      try {
        return new LdapHost(eq < 0 ? null : java.util.UUID.fromString(entry.substring(0, eq).trim()), colon < 0 ? address : address.substring(0, colon),
            colon < 0 ? null : Integer.valueOf(address.substring(colon + 1)));
      } catch (IllegalArgumentException e) {
        throw new IllegalStateException("QERP_IDENTITY_LDAP_HOSTS illisible : « " + entry + " ». Attendu : hôte, hôte:port ou <id de société>=hôte[:port]");
      }
    }

    boolean allows(java.util.UUID forCompany, boolean single, String scheme, String toHost, int toPort) {
      return (company == null ? single : company.equals(forCompany)) && host.equals(toHost.toLowerCase(java.util.Locale.ROOT))
          && (port == null ? toPort == ("ldaps".equals(scheme) ? 636 : 389) : toPort == port);
    }
  }

  /** Domaine Kerberos autorisé : {@code DOMAINE} ou {@code <id de société>=DOMAINE}, même règle que {@link LdapHost}. */
  public record Realm(java.util.UUID company, String name) {

    static Realm parse(String entry) {
      int eq = entry.indexOf('=');
      try {
        return new Realm(eq < 0 ? null : java.util.UUID.fromString(entry.substring(0, eq).trim()), entry.substring(eq + 1).trim().toUpperCase(java.util.Locale.ROOT));
      } catch (IllegalArgumentException e) {
        throw new IllegalStateException("QERP_IDENTITY_KERBEROS_REALMS illisible : « " + entry + " ». Attendu : DOMAINE ou <id de société>=DOMAINE");
      }
    }

    boolean allows(java.util.UUID forCompany, boolean single) {
      return company == null ? single : company.equals(forCompany);
    }
  }

  /** Fournisseur OpenID Connect autorisé, autre que Microsoft et Google : adresse de l'émetteur, ou {@code <id de société>=adresse}. */
  public record SsoIssuer(java.util.UUID company, String issuer) {

    static SsoIssuer parse(String entry) {
      int eq = entry.startsWith("https://") ? -1 : entry.indexOf('=');
      String issuer = entry.substring(eq + 1).trim();
      try {
        if (!issuer.matches("https://[^\\s?#@]+")) throw new IllegalArgumentException();
        return new SsoIssuer(eq < 0 ? null : java.util.UUID.fromString(entry.substring(0, eq).trim()), issuer);
      } catch (IllegalArgumentException e) {
        throw new IllegalStateException("QERP_IDENTITY_SSO_ISSUERS illisible : « " + entry + " ». Attendu : https://fournisseur ou <id de société>=https://fournisseur");
      }
    }

    boolean allows(java.util.UUID forCompany, boolean single) {
      return company == null ? single : company.equals(forCompany);
    }
  }

  /** Adresse de l'API vue du navigateur, où un fournisseur SAML envoie sa réponse : celle de QERP, sauf réglage. */
  public String apiUrl() {
    return apiUrl;
  }

  /** Connexion avec un compte Microsoft, Google ou un autre fournisseur ; l'adresse publique est exigée, le fournisseur y renvoie le navigateur. */
  public boolean sso() {
    return ssoEnabled && !publicUrl.isEmpty();
  }

  public java.util.List<SsoIssuer> ssoIssuers() {
    return ssoIssuers;
  }

  /** Autorité interne qui signe le certificat d'un fournisseur de l'entreprise ; {@code null} : autorités publiques seulement. */
  public java.nio.file.Path ssoCaFile() {
    return ssoCaFile;
  }

  /** Domaines dont la session d'ordinateur peut ouvrir QERP. */
  public java.util.List<Realm> kerberosRealms() {
    return kerberosRealms;
  }

  /** Fichier de clés du service ; {@code null} : connexion avec la session de l'ordinateur indisponible. */
  public java.nio.file.Path kerberosKeytab() {
    return kerberosKeytab;
  }

  /** {@code HTTP/<adresse de QERP>@DOMAINE}. */
  public String kerberosPrincipal() {
    return kerberosPrincipal;
  }

  /** Vide : connexion par annuaire indisponible. */
  public java.util.List<LdapHost> ldapHosts() {
    return ldapHosts;
  }

  /** Mots de passe refusés par l'annuaire, par personne et par fenêtre, toutes adresses confondues : sous le seuil de verrouillage usuel de Windows. */
  public int directoryAttempts() {
    return directoryAttempts;
  }

  /** Pause complète après ces essais ; plus longue que le délai de remise à zéro usuel de Windows (30 minutes). */
  public int directoryAttemptMinutes() {
    return directoryAttemptMinutes;
  }

  /**
   * Adresse publique de QERP, sans barre finale, ou vide. Jamais celle que la requête demande : un lien envoyé par courriel
   * ne doit pas pouvoir mener ailleurs.
   */
  public String publicUrl() {
    return publicUrl;
  }

  /** Mot de passe oublié par courriel, dès que la messagerie et l'adresse publique sont réglées. */
  public boolean emailRecovery() {
    return emailRecovery;
  }

  /** Un nouveau compte attend la confirmation de son adresse (sauf le premier de l'installation). */
  public boolean emailConfirmation() {
    return emailConfirmation;
  }

  /** Avertir le titulaire quand son mot de passe change. */
  public boolean emailNotices() {
    return emailNotices;
  }

  /** Durée de validité d'un lien, et de la session qui ne sert qu'à choisir un nouveau mot de passe. */
  public int emailLinkMinutes() {
    return emailLinkMinutes;
  }

  /** Courriels demandés depuis une adresse IP par heure. */
  public int emailsPerAddress() {
    return emailsPerAddress;
  }

  /** Courriels demandés pour une même adresse de messagerie par heure. */
  public int emailsPerAccount() {
    return emailsPerAccount;
  }
}
