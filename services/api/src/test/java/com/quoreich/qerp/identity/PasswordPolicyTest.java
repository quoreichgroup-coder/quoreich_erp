package com.quoreich.qerp.identity;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class PasswordPolicyTest {

  /** Mêmes cas que src/lib/__tests__/password-policy.test.ts : l'écran et le serveur doivent répondre pareil. */
  @Test
  void casDeReferenceCommunsAvecLEcran() throws Exception {
    JsonNode cases = new ObjectMapper().readTree(new ClassPathResource("password-policy-cases.json").getInputStream());
    assertThat(cases.size()).isGreaterThan(10);
    for (JsonNode c : cases) {
      String email = c.get("email").isNull() ? null : c.get("email").asString();
      String expected = c.get("result").isNull() ? null : c.get("result").asString();
      assertThat(PasswordPolicy.refusal(c.get("password").asString(), email, 12)).as(c.get("password").asString()).isEqualTo(expected);
    }
  }
}
