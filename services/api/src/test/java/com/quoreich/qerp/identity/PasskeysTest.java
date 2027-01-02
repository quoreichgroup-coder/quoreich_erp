package com.quoreich.qerp.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.net.URI;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Mêmes cas que passkey-webauthn.test.ts (fonction « passkeys » du nuage). */
class PasskeysTest {

  private static final JsonNode CAS = new ObjectMapper().readTree(PasskeysTest.class.getResourceAsStream("/fixtures/passkey-cases.json"));
  private static final URI SITE = URI.create(CAS.path("site").asString());

  @TestFactory
  @DisplayName("ajout d'une clé")
  Stream<DynamicTest> ajouts() {
    return CAS.path("registrations").valueStream().map(c -> DynamicTest.dynamicTest(c.path("name").asString(), () -> {
      String reponse = c.path("credential").toString();
      if (!c.path("ok").asBoolean()) {
        assertThatThrownBy(() -> Passkeys.register(SITE, c.path("challenge").asString(), reponse)).isInstanceOf(Passkeys.Refused.class);
        return;
      }
      Passkeys.Added k = Passkeys.register(SITE, c.path("challenge").asString(), reponse);
      assertThat(k.credentialId()).isEqualTo(c.path("credential").path("id").asString());
      assertThat(k.synced()).isEqualTo(c.path("synced").asBoolean());
      assertThat(k.publicKey()).matches("[A-Za-z0-9_-]+");
    }));
  }

  @TestFactory
  @DisplayName("connexion")
  Stream<DynamicTest> connexions() {
    return CAS.path("assertions").valueStream().map(c -> DynamicTest.dynamicTest(c.path("name").asString(), () -> {
      JsonNode k = c.path("key");
      String reponse = c.path("credential").toString();
      assertThat(Passkeys.credentialId(reponse)).isEqualTo(k.path("credentialId").asString());
      if (!c.path("ok").asBoolean()) {
        assertThatThrownBy(() -> verifier(c, k, reponse)).isInstanceOf(Passkeys.Refused.class);
        return;
      }
      assertThat(verifier(c, k, reponse)).isEqualTo(new Passkeys.Used(c.path("count").asLong(), k.path("synced").asBoolean()));
    }));
  }

  private static Passkeys.Used verifier(JsonNode c, JsonNode k, String reponse) throws Passkeys.Refused {
    return Passkeys.authenticate(SITE, c.path("challenge").asString(), reponse, k.path("credentialId").asString(), k.path("publicKey").asString(), k.path("signCount").asLong(),
        k.path("synced").asBoolean(), UUID.fromString(k.path("userId").asString()));
  }

  @Test
  @DisplayName("réponse illisible : refusée sans erreur")
  void illisible() {
    for (String r : new String[] {"{}", "[]", "x", "{\"id\":\"a\",\"response\":{}}"}) {
      assertThat(Passkeys.credentialId(r)).isNull();
      assertThatThrownBy(() -> Passkeys.register(SITE, "eHh4eHh4eHh4eHh4eHh4eA", r)).isInstanceOf(Passkeys.Refused.class);
    }
  }
}
