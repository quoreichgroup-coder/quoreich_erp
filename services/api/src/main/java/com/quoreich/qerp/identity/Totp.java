package com.quoreich.qerp.identity;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.UUID;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Codes à six chiffres d'une application d'authentification (RFC 6238 : HMAC-SHA1, intervalles de 30 secondes, réglages
 * que toutes les applications acceptent) et chiffrement de leur secret. Le secret doit être relu pour vérifier un code :
 * il est chiffré en AES-256-GCM, lié à son facteur, avec une clé gardée hors de la base. La perdre oblige chacun à
 * enregistrer de nouveau son application (les codes de secours, eux, restent valables).
 */
public final class Totp {

  private static final Logger log = LoggerFactory.getLogger(Totp.class);
  private static final SecureRandom RANDOM = new SecureRandom();
  private static final String BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  private static final int STEP_SECONDS = 30;
  /** Un intervalle avant et un après : horloge de téléphone légèrement décalée, saisie en fin d'intervalle. */
  private static final int WINDOW = 1;

  private Totp() {}

  static byte[] newSecret() {
    byte[] secret = new byte[20];
    RANDOM.nextBytes(secret);
    return secret;
  }

  static String base32(byte[] data) {
    StringBuilder out = new StringBuilder();
    int buffer = 0;
    int bits = 0;
    for (byte b : data) {
      buffer = (buffer << 8) | (b & 0xff);
      bits += 8;
      while (bits >= 5) {
        bits -= 5;
        out.append(BASE32.charAt((buffer >> bits) & 31));
      }
    }
    if (bits > 0) out.append(BASE32.charAt((buffer << (5 - bits)) & 31));
    return out.toString();
  }

  public static String code(byte[] secret, long step) {
    try {
      Mac mac = Mac.getInstance("HmacSHA1");
      mac.init(new SecretKeySpec(secret, "HmacSHA1"));
      byte[] h = mac.doFinal(ByteBuffer.allocate(8).putLong(step).array());
      int offset = h[h.length - 1] & 0xf;
      int value = ByteBuffer.wrap(h, offset, 4).getInt() & 0x7fffffff;
      return String.format("%06d", value % 1_000_000);
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException(e);
    }
  }

  /** Intervalle auquel correspond le code, ou -1. L'appelant refuse ensuite un intervalle déjà utilisé. */
  static long matchingStep(byte[] secret, String code, long epochSecond) {
    if (code == null || !code.matches("[0-9]{6}")) return -1;
    long now = epochSecond / STEP_SECONDS;
    long found = -1;
    for (long step = now - WINDOW; step <= now + WINDOW; step++) {
      if (MessageDigest.isEqual(code(secret, step).getBytes(StandardCharsets.US_ASCII), code.getBytes(StandardCharsets.US_ASCII))) found = step;
    }
    return found;
  }

  static String encrypt(byte[] key, UUID factor, byte[] secret) {
    try {
      byte[] iv = new byte[12];
      RANDOM.nextBytes(iv);
      byte[] sealed = cipher(Cipher.ENCRYPT_MODE, key, iv, factor).doFinal(secret);
      return Base64.getEncoder().encodeToString(ByteBuffer.allocate(iv.length + sealed.length).put(iv).put(sealed).array());
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException(e);
    }
  }

  static byte[] decrypt(byte[] key, UUID factor, String sealed) {
    try {
      byte[] all = Base64.getDecoder().decode(sealed);
      byte[] iv = java.util.Arrays.copyOf(all, 12);
      return cipher(Cipher.DECRYPT_MODE, key, iv, factor).doFinal(all, 12, all.length - 12);
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException("Secret d'authentification illisible : la clé QERP_IDENTITY_MFA_KEY_FILE a-t-elle changé ?", e);
    }
  }

  private static Cipher cipher(int mode, byte[] key, byte[] iv, UUID factor) throws GeneralSecurityException {
    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
    c.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
    c.updateAAD(factor.toString().getBytes(StandardCharsets.US_ASCII));
    return c;
  }

  /** Clé de chiffrement des secrets ; créée au premier usage, à sauvegarder comme la clé de signature. */
  static byte[] loadOrCreateKey(String file) {
    Path path = Path.of(file).toAbsolutePath().normalize();
    try {
      if (!Files.exists(path)) {
        byte[] key = new byte[32];
        RANDOM.nextBytes(key);
        Files.createDirectories(path.getParent());
        Files.writeString(path, Base64.getEncoder().encodeToString(key), StandardCharsets.US_ASCII);
        try {
          Files.setPosixFilePermissions(path, PosixFilePermissions.fromString("rw-------"));
        } catch (UnsupportedOperationException e) {
          log.warn("Droits du fichier de clé non restreints (système sans permissions POSIX) : protégez {} manuellement.", path);
        }
        log.info("Clé de chiffrement de la double authentification créée : {}", path);
      }
      byte[] key = Base64.getDecoder().decode(Files.readString(path, StandardCharsets.US_ASCII).trim());
      if (key.length != 32) throw new IllegalStateException("Clé de la double authentification invalide : " + path);
      return key;
    } catch (IOException e) {
      throw new UncheckedIOException("Clé de la double authentification illisible ou non enregistrable : " + path, e);
    }
  }
}
