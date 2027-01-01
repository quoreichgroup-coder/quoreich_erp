package com.quoreich.qerp.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.nimbusds.jwt.JWTClaimsSet;
import java.time.Instant;
import java.util.Date;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** Règles propres à Microsoft et Google : mêmes cas que src/lib/__tests__/sso-oidc.test.ts, pour la jumelle du nuage. */
class OidcProviderTest {

  private static final String TID = "72f988bf-86f1-41af-91ab-2d7cd011db47";

  private static OidcProvider.Config config(String provider, String domain) {
    return new OidcProvider.Config(UUID.randomUUID(), UUID.randomUUID(), "x", true, provider, OidcProvider.issuer(provider, TID, null), "qerp", "s", domain, "c", true, "v");
  }

  private static OidcProvider.Person lire(OidcProvider.Config c, Map<String, Object> contenu) throws OidcProvider.Refused {
    JWTClaimsSet.Builder b = new JWTClaimsSet.Builder().issuer(c.issuer()).audience("qerp").subject("42").issueTime(new Date())
        .expirationTime(Date.from(Instant.now().plusSeconds(300))).claim("nonce", "n");
    contenu.forEach(b::claim);
    return OidcProvider.check(c, b.build(), "n", Instant.now());
  }

  @Test
  @DisplayName("Microsoft : annuaire de l'entreprise seulement, identifiant permanent, invité sans création de compte")
  void microsoft() throws Exception {
    OidcProvider.Config c = config("microsoft", null);
    Map<String, Object> bon = Map.of("tid", TID, "oid", "o-1", "preferred_username", "awa@exemple.com", "email", "autre@ailleurs.com");
    assertThat(lire(c, bon)).isEqualTo(new OidcProvider.Person("o-1", "awa@exemple.com", null, true));
    assertThat(lire(c, Map.of("tid", TID, "oid", "o-1", "preferred_username", "awa@exemple.com", "idp", "https://sts.windows.net/autre/")).creatable()).isFalse();
    assertThatThrownBy(() -> lire(c, Map.of("tid", UUID.randomUUID().toString(), "oid", "o-1"))).isInstanceOf(OidcProvider.Refused.class);
    assertThatThrownBy(() -> lire(c, Map.of("tid", TID))).isInstanceOf(OidcProvider.Refused.class);
    for (String d : new String[] {"common", "", "9188040d-6c67-4c5b-b112-36a304b66dad", TID + "/../x"}) assertThat(OidcProvider.issuer("microsoft", d, null)).as(d).isNull();
  }

  @Test
  @DisplayName("Google : domaine de l'entreprise exigé, adresse vérifiée pour créer un compte")
  void google() throws Exception {
    OidcProvider.Config c = config("google", "exemple.com");
    assertThat(lire(c, Map.of("iss", "accounts.google.com", "hd", "exemple.com", "email", "awa@exemple.com", "email_verified", true))).isEqualTo(new OidcProvider.Person("42", "awa@exemple.com", null, true));
    assertThat(lire(c, Map.of("hd", "exemple.com", "email", "awa@exemple.com")).creatable()).isFalse();
    assertThatThrownBy(() -> lire(c, Map.of("email", "awa@gmail.com", "email_verified", true))).isInstanceOfSatisfying(OidcProvider.Refused.class, e -> assertThat(e.reason).isEqualTo("domain"));
  }
}
