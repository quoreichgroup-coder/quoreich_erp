package com.quoreich.qerp.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import java.io.ByteArrayInputStream;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import java.util.zip.Inflater;
import java.util.zip.InflaterInputStream;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestFactory;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Réponses SAML (V800) : mêmes cas que la fonction du nuage (src/lib/__tests__/sso-saml.test.ts). */
class SamlProviderTest {

  private static JsonNode cas;
  private static SamlIdp bon;
  private static SamlIdp autre;

  @BeforeAll
  static void preparer() throws Exception {
    cas = JsonMapper.shared().readTree(SamlProviderTest.class.getResourceAsStream("/fixtures/saml-cases.json"));
    bon = new SamlIdp();
    autre = new SamlIdp();
  }

  @TestFactory
  Stream<DynamicTest> reponses() {
    return cas.path("cases").valueStream().map(c -> DynamicTest.dynamicTest(c.path("name").asString(), () -> jouer(c)));
  }

  private static void jouer(JsonNode c) throws Exception {
    String xml = cas.path("template").asString();
    for (JsonNode r : c.path("before")) xml = remplacer(xml, r.get(0).asString(), r.get(1).asString());
    xml = remplir(xml);
    if (!c.path("sign").isNull()) xml = ("other".equals(c.path("key").asString("")) ? autre : bon).sign(xml, c.path("sign").asString(), "sha1".equals(c.path("algorithm").asString("")));
    for (JsonNode r : c.path("after")) xml = falsifier(xml, r.get(0).asString(), r.get(1).asString());
    SamlProvider.Trust t = new SamlProvider.Trust("https://idp.exemple.invalid/redirect", List.of(bon.certificate), c.has("id_attribute") ? c.path("id_attribute").asString() : null);
    String recu = Base64.getEncoder().encodeToString(xml.getBytes(StandardCharsets.UTF_8));
    String attendu = c.path("expect").asString();
    if (!"ok".equals(attendu)) {
      OidcProvider.Refused e = catchThrowableOfType(OidcProvider.Refused.class, () -> lire(t, recu));
      assertThat(e).as("aurait dû être refusée").isNotNull();
      assertThat(e.reason).as(e.getMessage()).isEqualTo(attendu);
      return;
    }
    SamlProvider.Answer a = lire(t, recu);
    assertThat(a.request()).isEqualTo(c.has("request") ? null : "_d1");
    assertThat(a.authenticated()).isBetween(Instant.now().minusSeconds(60), Instant.now());
    assertThat(a.assertionId()).isEqualTo("_a1");
    assertThat(a.person()).isEqualTo(new OidcProvider.Person(c.has("id") ? c.path("id").asString() : "perso-42", "awa@exemple.invalid", "Awa Exemple", true));
  }

  private static SamlProvider.Answer lire(SamlProvider.Trust t, String recu) throws OidcProvider.Refused {
    return SamlProvider.check(t, cas.path("issuer").asString(), cas.path("entity").asString(), cas.path("acs").asString(), recu, Instant.now());
  }

  private static String remplacer(String texte, String de, String par) {
    assertThat(texte).contains(de);
    return texte.replace(de, par);
  }

  private static String remplir(String xml) {
    Instant now = Instant.now();
    return xml.replace("{MANY}", "<c/>".repeat(6000)).replace("{DEEP}", "<c>".repeat(60) + "</c>".repeat(60)).replace("{NOW}", now.toString()).replace("{SOON}", now.plusSeconds(300).toString()).replace("{PAST}", now.minusSeconds(600).toString()).replace("{LATER}", now.plusSeconds(1800).toString())
        .replace("{ACS}", cas.path("acs").asString()).replace("{ISSUER}", cas.path("issuer").asString()).replace("{ENTITY}", cas.path("entity").asString());
  }

  private static String falsifier(String xml, String de, String par) {
    String assertion = extrait(xml, "<saml:Assertion.*</saml:Assertion>");
    String signature = extrait(assertion, "<Signature.*</Signature>");
    String avec = signature.replace("</Signature>", "<Object>" + assertion + "</Object></Signature>");
    String[][] valeurs = {{"{ASSERTION}", assertion}, {"{EVIL}", fausse(assertion, signature, "_mal", "")}, {"{EVIL_SIGNED}", fausse(assertion, signature, "_mal", avec)}, {"{EVIL_SAME_ID}", fausse(assertion, signature, "_a1", avec)}};
    for (String[] v : valeurs) {
      de = de.replace(v[0], v[1]);
      par = par.replace(v[0], v[1]);
    }
    return remplacer(xml, de, par);
  }

  private static String fausse(String assertion, String signature, String id, String dedans) {
    return assertion.replace(signature, "{S}").replace("ID=\"_a1\"", "ID=\"" + id + "\"").replace("perso-42", "perso-1").replace("{S}", dedans);
  }

  private static String extrait(String xml, String motif) {
    Matcher m = Pattern.compile(motif, Pattern.DOTALL).matcher(xml);
    return m.find() ? m.group() : "\u0000";
  }

  @Test
  @DisplayName("Métadonnées : fournisseur, adresse et certificat lus ; le reste refusé avec son motif")
  void metadonnees() {
    String modele = cas.path("metadata").asString();
    SamlProvider.Metadata m = SamlProvider.metadata(modele.replace("{CERTIFICATE}", bon.certificate));
    assertThat(m.entityId()).isEqualTo(cas.path("issuer").asString());
    assertThat(m.ssoUrl()).isEqualTo("https://idp.exemple.invalid/redirect");
    assertThat(m.certificates()).containsExactly(bon.certificate);
    assertThat(m.until()).isAfter(Instant.now());
    for (JsonNode b : cas.path("bad_metadata")) {
      String faux = remplacer(modele, b.path("replace").get(0).asString(), b.path("replace").get(1).asString()).replace("{CERTIFICATE}", bon.certificate);
      assertThatThrownBy(() -> SamlProvider.metadata(faux)).as(b.path("name").asString()).isInstanceOf(IllegalArgumentException.class).hasMessageContaining(b.path("message").asString());
    }
  }

  @Test
  @DisplayName("Demande : adresse du fournisseur gardée, identifiant permanent exigé, personne redemandée pour un rattachement")
  void demande() throws Exception {
    String acs = cas.path("acs").asString();
    String url = SamlProvider.authorizationUrl(new SamlProvider.Trust("https://idp.exemple.invalid/sso?a=1", List.of(), null), "https://qerp", acs, "_d1", Instant.now(), true);
    assertThat(url).startsWith("https://idp.exemple.invalid/sso?a=1&SAMLRequest=").endsWith("&RelayState=_d1");
    assertThat(lue(url)).contains("ID=\"_d1\"", "ForceAuthn=\"true\"", "nameid-format:persistent", "AssertionConsumerServiceURL=\"" + acs + "\"");
    assertThat(lue(SamlProvider.authorizationUrl(new SamlProvider.Trust("https://idp.exemple.invalid/sso", List.of(), "uid"), "https://qerp", acs, "_d1", Instant.now(), false)))
        .doesNotContain("ForceAuthn", "NameIDPolicy");
  }

  private static String lue(String url) throws Exception {
    String q = URLDecoder.decode(url.substring(url.indexOf("SAMLRequest=") + 12, url.lastIndexOf('&')), StandardCharsets.UTF_8);
    return new String(new InflaterInputStream(new ByteArrayInputStream(Base64.getDecoder().decode(q)), new Inflater(true)).readAllBytes(), StandardCharsets.UTF_8);
  }
}
