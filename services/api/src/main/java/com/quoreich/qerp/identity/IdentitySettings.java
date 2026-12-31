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
      @Value("${qerp.identity.mfa-max-failures:50}") int mfaMaxFailures) {
    this.mode = mode;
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
}
