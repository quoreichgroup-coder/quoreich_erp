package com.quoreich.qerp.identity;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.util.Base64;
import java.util.Map;

/** Téléphone ou ordinateur simulé : il crée une clé d'accès, puis signe les demandes de QERP (WebAuthn, ES256). */
public final class PasskeyDevice {

  private final String origin;
  private final byte[] id = new byte[32];
  private final KeyPair pair;
  private String handle;
  /** Compteur de signatures ; 0 : l'appareil n'en tient pas. */
  public int count;
  public boolean verified = true;

  public PasskeyDevice(String origin) throws GeneralSecurityException {
    this.origin = origin;
    new SecureRandom().nextBytes(id);
    KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
    g.initialize(new ECGenParameterSpec("secp256r1"));
    pair = g.generateKeyPair();
  }

  public Map<String, Object> create(String challenge, String userHandle) throws Exception {
    handle = userHandle;
    ECPublicKey k = (ECPublicKey) pair.getPublic();
    ByteArrayOutputStream cose = new ByteArrayOutputStream();
    // {1: 2, 3: -7, -1: 1, -2: x, -3: y}
    cose.writeBytes(new byte[] {(byte) 0xa5, 1, 2, 3, 0x26, 0x20, 1, 0x21, 0x58, 32});
    cose.writeBytes(coordinate(k.getW().getAffineX()));
    cose.writeBytes(new byte[] {0x22, 0x58, 32});
    cose.writeBytes(coordinate(k.getW().getAffineY()));
    ByteArrayOutputStream more = new ByteArrayOutputStream();
    more.writeBytes(new byte[16]);
    more.writeBytes(new byte[] {0, 32});
    more.writeBytes(id);
    more.writeBytes(cose.toByteArray());
    byte[] data = data(0x40, more.toByteArray());
    ByteArrayOutputStream o = new ByteArrayOutputStream();
    o.write(0xa3);
    for (String s : new String[] {"fmt", "none", "attStmt"}) text(o, s);
    o.write(0xa0);
    text(o, "authData");
    o.writeBytes(new byte[] {0x58, (byte) data.length});
    o.writeBytes(data);
    return answer(Map.of("clientDataJSON", b64(client("webauthn.create", challenge)), "attestationObject", b64(o.toByteArray())));
  }

  public Map<String, Object> sign(String challenge) throws Exception {
    byte[] client = client("webauthn.get", challenge);
    byte[] data = data(0, new byte[0]);
    Signature s = Signature.getInstance("SHA256withECDSA");
    s.initSign(pair.getPrivate());
    s.update(data);
    s.update(sha(client));
    return answer(Map.of("clientDataJSON", b64(client), "authenticatorData", b64(data), "signature", b64(s.sign()), "userHandle", handle));
  }

  private Map<String, Object> answer(Map<String, Object> response) {
    return Map.of("id", b64(id), "rawId", b64(id), "type", "public-key", "clientExtensionResults", Map.of(), "response", response);
  }

  private byte[] client(String type, String challenge) {
    return ("{\"type\":\"" + type + "\",\"challenge\":\"" + challenge + "\",\"origin\":\"" + origin + "\",\"crossOrigin\":false}").getBytes(StandardCharsets.UTF_8);
  }

  private byte[] data(int flags, byte[] more) throws GeneralSecurityException {
    byte[] site = sha(java.net.URI.create(origin).getHost().getBytes(StandardCharsets.UTF_8));
    return ByteBuffer.allocate(37 + more.length).put(site).put((byte) (flags | 1 | (verified ? 4 : 0))).putInt(count).put(more).array();
  }

  private static void text(ByteArrayOutputStream o, String s) {
    o.write(0x60 | s.length());
    o.writeBytes(s.getBytes(StandardCharsets.UTF_8));
  }

  private static byte[] coordinate(java.math.BigInteger n) {
    byte[] b = n.toByteArray();
    byte[] r = new byte[32];
    int l = Math.min(32, b.length);
    System.arraycopy(b, b.length - l, r, 32 - l, l);
    return r;
  }

  private static byte[] sha(byte[] b) throws GeneralSecurityException {
    return MessageDigest.getInstance("SHA-256").digest(b);
  }

  private static String b64(byte[] b) {
    return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
  }
}
