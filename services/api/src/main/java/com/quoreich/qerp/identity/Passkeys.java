package com.quoreich.qerp.identity;

import com.webauthn4j.WebAuthnManager;
import com.webauthn4j.converter.exception.DataConversionException;
import com.webauthn4j.converter.util.ObjectConverter;
import com.webauthn4j.credential.CredentialRecordImpl;
import com.webauthn4j.data.AuthenticationData;
import com.webauthn4j.data.AuthenticationParameters;
import com.webauthn4j.data.PublicKeyCredentialParameters;
import com.webauthn4j.data.PublicKeyCredentialType;
import com.webauthn4j.data.RegistrationData;
import com.webauthn4j.data.RegistrationParameters;
import com.webauthn4j.data.attestation.authenticator.AAGUID;
import com.webauthn4j.data.attestation.authenticator.AttestedCredentialData;
import com.webauthn4j.data.attestation.authenticator.AuthenticatorData;
import com.webauthn4j.data.attestation.authenticator.COSEKey;
import com.webauthn4j.data.attestation.statement.COSEAlgorithmIdentifier;
import com.webauthn4j.data.attestation.statement.NoneAttestationStatement;
import com.webauthn4j.data.client.CollectedClientData;
import com.webauthn4j.data.client.Origin;
import com.webauthn4j.data.client.challenge.DefaultChallenge;
import com.webauthn4j.server.ServerProperty;
import com.webauthn4j.verifier.exception.VerificationException;
import java.net.URI;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import tools.jackson.core.JacksonException;

/**
 * Vérification WebAuthn des clés d'accès (V810). Jumelle de {@code supabase/functions/passkeys/passkey.ts} : les deux jouent les mêmes cas
 * ({@code passkey-cases.json}).
 *
 * <p>Toujours exigé : la bonne demande, l'adresse de QERP, et la personne vérifiée par l'appareil (empreinte, visage ou code). Sans cette
 * dernière preuve, une clé de sécurité volée suffirait.
 */
final class Passkeys {

  /** ES256, EdDSA, RS256 : ce que produisent les téléphones, les clés de sécurité et Windows Hello. */
  static final List<Integer> ALGORITHMS = List.of(-7, -8, -257);

  record Added(String credentialId, String publicKey, long signCount, boolean synced) {}

  record Used(long signCount, boolean synced) {}

  static final class Refused extends Exception {
    Refused(String message) {
      super(message);
    }
  }

  private static final ObjectConverter CONVERTER = new ObjectConverter();
  /** Sans attestation : QERP ne demande pas la marque de l'appareil, et ne l'utiliserait pas. */
  private static final WebAuthnManager MANAGER = WebAuthnManager.createNonStrictWebAuthnManager(CONVERTER);
  private static final List<PublicKeyCredentialParameters> ACCEPTED =
      ALGORITHMS.stream().map(a -> new PublicKeyCredentialParameters(PublicKeyCredentialType.PUBLIC_KEY, COSEAlgorithmIdentifier.create(a))).toList();

  private Passkeys() {}

  static String encode(byte[] b) {
    return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
  }

  static byte[] decode(String s) {
    return Base64.getUrlDecoder().decode(s);
  }

  /** Identifiant de la personne gardé par l'appareil : le numéro du compte, jamais son adresse. */
  static byte[] handle(UUID userId) {
    return ByteBuffer.allocate(16).putLong(userId.getMostSignificantBits()).putLong(userId.getLeastSignificantBits()).array();
  }

  private static ServerProperty server(URI site, String challenge) {
    String origin = site.getScheme() + "://" + site.getHost() + (site.getPort() < 0 ? "" : ":" + site.getPort());
    return new ServerProperty(new Origin(origin), site.getHost(), new DefaultChallenge(decode(challenge)));
  }

  /** QERP ne s'affiche jamais dans la page d'un autre site. */
  private static void sameSite(CollectedClientData client) throws Refused {
    if (client != null && Boolean.TRUE.equals(client.getCrossOrigin())) throw new Refused("demande faite depuis un autre site");
  }

  static Added register(URI site, String challenge, String credential) throws Refused {
    try {
      RegistrationData d = MANAGER.verifyRegistrationResponseJSON(credential, new RegistrationParameters(server(site, challenge), ACCEPTED, true, true));
      sameSite(d.getCollectedClientData());
      AuthenticatorData<?> a = d.getAttestationObject().getAuthenticatorData();
      AttestedCredentialData k = a.getAttestedCredentialData();
      return new Added(encode(k.getCredentialId()), encode(CONVERTER.getCborConverter().writeValueAsBytes(k.getCOSEKey())), a.getSignCount(), a.isFlagBE());
    } catch (VerificationException | DataConversionException | JacksonException | IllegalArgumentException | NullPointerException e) {
      throw new Refused(String.valueOf(e.getMessage()));
    }
  }

  /** Identifiant annoncé par la réponse, à rechercher avant de la vérifier ; {@code null} si elle est illisible. */
  static String credentialId(String credential) {
    try {
      return encode(MANAGER.parseAuthenticationResponseJSON(credential).getCredentialId());
    } catch (DataConversionException | JacksonException | IllegalArgumentException | NullPointerException e) {
      return null;
    }
  }

  static Used authenticate(URI site, String challenge, String credential, String credentialId, String publicKey, long signCount, boolean synced, UUID userId) throws Refused {
    try {
      COSEKey key = CONVERTER.getCborConverter().readValue(decode(publicKey), COSEKey.class);
      CredentialRecordImpl record = new CredentialRecordImpl(new NoneAttestationStatement(), true, synced, null, signCount,
          new AttestedCredentialData(AAGUID.ZERO, decode(credentialId), key), null, null, null, Set.of());
      AuthenticationData d = MANAGER.verifyAuthenticationResponseJSON(credential, new AuthenticationParameters(server(site, challenge), record, List.of(decode(credentialId)), true, true));
      sameSite(d.getCollectedClientData());
      // L'appareil dit à quel compte appartient la clé : ce doit être celui que connaît la base.
      if (!Arrays.equals(d.getUserHandle(), handle(userId))) throw new Refused("clé d'un autre compte");
      return new Used(d.getAuthenticatorData().getSignCount(), d.getAuthenticatorData().isFlagBE());
    } catch (VerificationException | DataConversionException | JacksonException | IllegalArgumentException | NullPointerException e) {
      throw new Refused(String.valueOf(e.getMessage()));
    }
  }
}
