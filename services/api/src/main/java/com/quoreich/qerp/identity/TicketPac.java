package com.quoreich.qerp.identity;

import java.math.BigInteger;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Numéro du compte Windows inscrit par le contrôleur de domaine dans le ticket (PAC, MS-PAC §2.5). Le nom seul ne suffit pas : dans Active
 * Directory, une personne qui peut modifier un compte ordinaire peut lui faire obtenir un ticket au nom d'un autre. Le numéro, lui, reste celui
 * du compte réel.
 */
final class TicketPac {

  private static final int IF_RELEVANT = 1;
  private static final int WIN2K_PAC = 128;
  private static final int LOGON_INFO = 1;
  private static final int SERVER_SIGNATURE = 6;
  private static final int KDC_SIGNATURE = 7;
  private static final int HMAC_MD5 = -138;
  /** KERB_VALIDATION_INFO : en-tête NDR (20), six dates (48), six textes (48), deux compteurs (4), puis UserId. */
  private static final int USER_ID = 120;

  private TicketPac() {}

  /** Les PAC du ticket ; {@code type} et {@code data} viennent de l'entrée d'autorisation lue par le JDK. */
  static List<byte[]> find(int type, byte[] data) {
    List<byte[]> found = new ArrayList<>();
    if (type == WIN2K_PAC) found.add(data);
    if (type == IF_RELEVANT) {
      // AuthorizationData ::= SEQUENCE OF SEQUENCE { ad-type [0] INTEGER, ad-data [1] OCTET STRING } (RFC 4120 §5.2.6)
      ByteBuffer list = value(ByteBuffer.wrap(data), 0x30);
      while (list.hasRemaining()) {
        ByteBuffer entry = value(list, 0x30);
        ByteBuffer number = value(value(entry, 0xA0), 0x02);
        byte[] n = new byte[number.remaining()];
        number.get(n);
        ByteBuffer content = value(value(entry, 0xA1), 0x04);
        byte[] c = new byte[content.remaining()];
        content.get(c);
        found.addAll(find(new BigInteger(n).intValueExact(), c));
      }
    }
    return found;
  }

  /**
   * Signature du contrôleur de domaine, faite avec la clé du service (MS-PAC §2.8.1). Un demandeur peut glisser ses propres données dans un
   * ticket : sans cette signature, son numéro ne prouve rien. {@code key} : clé AES du service, lue dans son fichier de clés.
   */
  static boolean signed(byte[] pac, byte[] key) {
    ByteBuffer b = ByteBuffer.wrap(pac.clone()).order(ByteOrder.LITTLE_ENDIAN);
    byte[] given = null;
    int count = b.getInt(0);
    for (int i = 0; i < count && i < 64; i++) {
      int type = b.getInt(8 + 16 * i);
      if (type != SERVER_SIGNATURE && type != KDC_SIGNATURE) continue;
      int at = Math.toIntExact(b.getLong(8 + 16 * i + 8));
      int kind = b.getInt(at);
      byte[] value = new byte[kind == HMAC_MD5 ? 16 : 12];
      b.get(at + 4, value);
      b.put(at + 4, new byte[value.length]);
      if (type == SERVER_SIGNATURE) {
        // 15 et 16 : AES 128 et 256. RC4 n'est pas accepté.
        if (given != null || kind != (key.length == 32 ? 16 : 15)) return false;
        given = value;
      }
    }
    return given != null && MessageDigest.isEqual(given, checksum(key, 17, b.array()));
  }

  /** HMAC-SHA1-96 avec une clé dérivée par usage (RFC 3961 §5.3, RFC 3962). */
  private static byte[] checksum(byte[] key, int usage, byte[] data) {
    try {
      Cipher aes = Cipher.getInstance("AES/ECB/NoPadding");
      aes.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"));
      byte[] block = nFold(new byte[] {0, 0, 0, (byte) usage, (byte) 0x99}, 16);
      byte[] derived = new byte[key.length];
      for (int i = 0; i < key.length; i += 16) {
        block = aes.doFinal(block);
        System.arraycopy(block, 0, derived, i, 16);
      }
      Mac mac = Mac.getInstance("HmacSHA1");
      mac.init(new SecretKeySpec(derived, "HmacSHA1"));
      return Arrays.copyOf(mac.doFinal(data), 12);
    } catch (GeneralSecurityException e) {
      throw new IllegalStateException(e);
    }
  }

  /** Étalement de la RFC 3961 §5.1 : copies décalées de 13 bits, additionnées en complément à un. */
  static byte[] nFold(byte[] in, int size) {
    int bits = in.length * 8;
    int total = size / BigInteger.valueOf(size).gcd(BigInteger.valueOf(in.length)).intValue() * in.length;
    int[] sum = new int[size];
    for (int i = 0; i < total; i++) {
      int rotation = 13 * (i / in.length) % bits;
      int value = 0;
      for (int bit = 0; bit < 8; bit++) {
        int from = Math.floorMod(i % in.length * 8 + bit - rotation, bits);
        value = value << 1 | in[from / 8] >> (7 - from % 8) & 1;
      }
      sum[i % size] += value;
    }
    int carry = 0;
    do {
      for (int i = size - 1; i >= 0; i--) {
        int v = sum[i] + carry;
        sum[i] = v & 0xFF;
        carry = v >> 8;
      }
    } while (carry != 0);
    byte[] out = new byte[size];
    for (int i = 0; i < size; i++) out[i] = (byte) sum[i];
    return out;
  }

  /** Dernier élément du SID de la personne. */
  static long userId(byte[] pac) {
    ByteBuffer b = ByteBuffer.wrap(pac).order(ByteOrder.LITTLE_ENDIAN);
    int count = b.getInt(0);
    for (int i = 0; i < count && i < 64; i++) {
      int entry = 8 + 16 * i;
      if (b.getInt(entry) == LOGON_INFO) return Integer.toUnsignedLong(b.getInt(Math.toIntExact(b.getLong(entry + 8)) + USER_ID));
    }
    throw new IllegalArgumentException("PAC sans identité");
  }

  /** Dernier élément d'un objectSid Active Directory. */
  static long lastOf(byte[] sid) {
    return Integer.toUnsignedLong(ByteBuffer.wrap(sid).order(ByteOrder.LITTLE_ENDIAN).getInt(sid.length - 4));
  }

  private static ByteBuffer value(ByteBuffer in, int tag) {
    if ((in.get() & 0xFF) != tag) throw new IllegalArgumentException("DER inattendu");
    int length = in.get() & 0xFF;
    if (length > 0x80) {
      int bytes = length & 0x7F;
      if (bytes > 3) throw new IllegalArgumentException("DER trop long");
      length = 0;
      for (int i = 0; i < bytes; i++) length = length << 8 | in.get() & 0xFF;
    }
    if (length > in.remaining()) throw new IllegalArgumentException("DER tronqué");
    ByteBuffer out = in.slice(in.position(), length);
    in.position(in.position() + length);
    return out;
  }
}
