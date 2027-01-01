package com.quoreich.qerp.identity;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import com.nimbusds.jose.proc.BadJOSEException;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.GeneralSecurityException;
import java.text.ParseException;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import javax.net.ssl.SSLContext;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Dialogue avec un fournisseur OpenID Connect (V780), par code d'autorisation et PKCE. Jumelle de {@code supabase/functions/sso/oidc.ts}. La
 * réponse du navigateur n'est jamais crue : l'identité vient du jeton signé, reçu directement du fournisseur.
 */
@Component
class OidcProvider {

  static final String GOOGLE = "https://accounts.google.com";
  static final String MICROSOFT = "https://login.microsoftonline.com/";
  /** Annuaire des comptes Microsoft personnels : ce n'est l'entreprise de personne. */
  private static final String PERSONAL = "9188040d-6c67-4c5b-b112-36a304b66dad";
  private static final Duration TIMEOUT = Duration.ofSeconds(10);
  private static final int MAX_BYTES = 1_000_000;

  record Config(UUID connectionId, UUID companyId, String label, boolean enabled, String provider, String issuer, String clientId, String secret,
      String hostedDomain, String code, boolean autoCreate, String version, SamlProvider.Trust saml) {

    Config(UUID connectionId, UUID companyId, String label, boolean enabled, String provider, String issuer, String clientId, String secret, String hostedDomain, String code, boolean autoCreate,
        String version) {
      this(connectionId, companyId, label, enabled, provider, issuer, clientId, secret, hostedDomain, code, autoCreate, version, null);
    }
  }

  /** {@code creatable} : l'adresse est garantie par le fournisseur, un compte QERP peut être créé avec elle. */
  record Person(String externalId, String email, String name, boolean creatable) {}

  /** {@code reason} : unavailable, secret, refused, domain ; SAML : encrypted, identifier. */
  static class Refused extends Exception {
    final String reason;

    Refused(String reason, String detail) {
      super(detail);
      this.reason = reason;
    }
  }

  private record Metadata(String authorization, String token, String jwks, boolean post, boolean iss, Instant until) {}

  private record Keys(JWKSet set, Instant read) {}

  private final IdentitySettings settings;
  private final ObjectMapper json;
  private final Map<String, Metadata> metadata = new ConcurrentHashMap<>();
  private final Map<String, Keys> keys = new ConcurrentHashMap<>();
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(TIMEOUT).followRedirects(HttpClient.Redirect.NEVER).build();
  private volatile HttpClient internal;

  OidcProvider(IdentitySettings settings, ObjectMapper json) {
    this.settings = settings;
    this.json = json;
  }

  /** Adresse de l'émetteur pour ces réglages, ou {@code null} s'ils sont invalides. */
  static String issuer(String provider, String directory, String address) {
    return switch (provider == null ? "" : provider) {
      case "google" -> GOOGLE;
      case "microsoft" -> {
        UUID id = directory != null && directory.trim().length() == 36 ? IdentityConfig.uuid(directory.trim()) : null;
        yield id == null || PERSONAL.equals(id.toString()) ? null : MICROSOFT + id + "/v2.0";
      }
      case "other" -> address != null && address.trim().matches("https://[^\\s?#@]{3,400}") ? address.trim() : null;
      default -> null;
    };
  }

  String authorizationUrl(Config c, String redirect, String state, String nonce, String challenge, boolean choose) throws Refused {
    Map<String, String> q = new LinkedHashMap<>();
    q.put("client_id", c.clientId());
    q.put("response_type", "code");
    q.put("response_mode", "query");
    q.put("redirect_uri", redirect);
    q.put("scope", "openid profile email");
    q.put("state", state);
    q.put("nonce", nonce);
    q.put("code_challenge", challenge);
    q.put("code_challenge_method", "S256");
    if (c.hostedDomain() != null) q.put("google".equals(c.provider()) ? "hd" : "domain_hint", c.hostedDomain());
    // Essai et rattachement : la personne voit quel compte elle choisit.
    if (choose) q.put("prompt", "select_account");
    String endpoint = metadata(c).authorization();
    return endpoint + (endpoint.contains("?") ? "&" : "?") + form(q);
  }

  /** Émetteur joint à la réponse (RFC 9207) : exact s'il est présent, exigé si le fournisseur l'annonce. */
  void checkIssuer(Config c, String iss) throws Refused {
    if (iss == null ? metadata(c).iss() : !iss.equals(c.issuer())) throw new Refused("refused", "émetteur de la réponse");
  }

  /** Échange le code contre le jeton d'identité, et le vérifie. */
  Person person(Config c, String redirect, String code, String verifier, String nonce) throws Refused {
    Metadata m = metadata(c);
    Map<String, String> q = new LinkedHashMap<>();
    q.put("grant_type", "authorization_code");
    q.put("code", code);
    q.put("redirect_uri", redirect);
    q.put("code_verifier", verifier);
    HttpRequest.Builder request = request(m.token()).header("Content-Type", "application/x-www-form-urlencoded");
    if (m.post()) {
      q.put("client_id", c.clientId());
      q.put("client_secret", c.secret());
    } else {
      request.header("Authorization", "Basic " + Base64.getEncoder().encodeToString((encode(c.clientId()) + ":" + encode(c.secret())).getBytes(StandardCharsets.UTF_8)));
    }
    Answer answer = send(c, request.POST(HttpRequest.BodyPublishers.ofString(form(q))).build());
    if (answer.status() >= 500) throw new Refused("unavailable", "échange du code : " + answer.status());
    String error = answer.body().path("error").asString("");
    if (Set.of("invalid_client", "unauthorized_client").contains(error)) throw new Refused("secret", error);
    String token = answer.body().path("id_token").asString("");
    if (answer.status() != 200 || token.isEmpty()) throw new Refused("refused", "échange du code : " + answer.status() + " " + error);
    return check(c, claims(c, m, token), nonce, Instant.now());
  }

  private JWTClaimsSet claims(Config c, Metadata m, String token) throws Refused {
    for (boolean fresh : new boolean[] {false, true}) {
      DefaultJWTProcessor<SecurityContext> processor = new DefaultJWTProcessor<>();
      // Jamais « none » ni un algorithme à secret partagé.
      processor.setJWSKeySelector(new JWSVerificationKeySelector<>(Set.of(JWSAlgorithm.RS256, JWSAlgorithm.PS256, JWSAlgorithm.ES256),
          new ImmutableJWKSet<>(keys(c, m.jwks(), fresh))));
      // Le contenu est contrôlé par check() ; ici, la signature seulement.
      processor.setJWTClaimsSetVerifier((claims, context) -> {});
      try {
        return processor.process(token, null);
      } catch (BadJOSEException e) {
        // Le fournisseur change ses clés sans prévenir : une seule relecture.
        if (fresh) throw new Refused("refused", "signature : " + e.getMessage());
      } catch (ParseException | com.nimbusds.jose.JOSEException e) {
        throw new Refused("refused", "jeton illisible : " + e.getMessage());
      }
    }
    throw new IllegalStateException();
  }

  /** Contenu du jeton, règles du fournisseur comprises (OpenID Connect Core §3.1.3.7). */
  static Person check(Config c, JWTClaimsSet t, String nonce, Instant now) throws Refused {
    if (!c.issuer().equals(t.getIssuer()) && !(GOOGLE.equals(c.issuer()) && "accounts.google.com".equals(t.getIssuer()))) throw new Refused("refused", "émetteur");
    Object azp = t.getClaim("azp");
    if (!t.getAudience().contains(c.clientId()) || (t.getAudience().size() > 1 || azp != null) && !c.clientId().equals(azp)) throw new Refused("refused", "destinataire");
    if (t.getExpirationTime() == null || t.getExpirationTime().toInstant().isBefore(now.minusSeconds(60))) throw new Refused("refused", "jeton expiré");
    if (t.getIssueTime() == null || t.getIssueTime().toInstant().isAfter(now.plusSeconds(60)) || t.getIssueTime().toInstant().isBefore(now.minusSeconds(600))) {
      throw new Refused("refused", "date du jeton");
    }
    if (nonce == null || !nonce.equals(t.getClaim("nonce"))) throw new Refused("refused", "nonce");
    String email = text(t, "email");
    boolean verified = Boolean.TRUE.equals(t.getClaim("email_verified")) || "true".equals(t.getClaim("email_verified"));
    String id = t.getSubject();
    boolean creatable = verified && EnterpriseLogin.usable(email);
    if ("microsoft".equals(c.provider())) {
      id = text(t, "oid");
      if (!c.issuer().equals(MICROSOFT + text(t, "tid") + "/v2.0")) throw new Refused("refused", "annuaire");
      // « email » n'est pas garanti par Microsoft ; le nom de connexion, lui, est dans un domaine vérifié de l'entreprise. Un invité vient d'ailleurs.
      String idp = text(t, "idp");
      String login = text(t, "preferred_username");
      creatable = EnterpriseLogin.usable(login) && (idp == null || idp.equals(c.issuer()) || idp.equals("https://sts.windows.net/" + text(t, "tid") + "/"))
          && !"1".equals(String.valueOf(t.getClaim("acct")));
      if (creatable) email = login;
    } else if ("google".equals(c.provider()) && !java.util.Objects.equals(c.hostedDomain(), text(t, "hd"))) {
      throw new Refused("domain", "domaine");
    }
    if (id == null || id.isBlank() || id.length() > 255) throw new Refused("refused", "identifiant absent");
    return new Person(id, email, text(t, "name"), creatable);
  }

  private static String text(JWTClaimsSet t, String name) {
    return t.getClaim(name) instanceof String s && !s.isBlank() ? s.trim() : null;
  }

  private Metadata metadata(Config c) throws Refused {
    Metadata known = metadata.get(c.issuer());
    if (known != null && known.until().isAfter(Instant.now())) return known;
    Answer a = send(c, request(c.issuer().replaceAll("/+$", "") + "/.well-known/openid-configuration").GET().build());
    if (a.status() != 200 || !c.issuer().equals(a.body().path("issuer").asString(""))) throw new Refused("unavailable", "description du fournisseur : " + a.status());
    Set<String> methods = a.body().path("token_endpoint_auth_methods_supported").valueStream().map(JsonNode::asString).collect(Collectors.toSet());
    Metadata m = new Metadata(endpoint(a, "authorization_endpoint"), endpoint(a, "token_endpoint"), endpoint(a, "jwks_uri"),
        methods.contains("client_secret_post"),
        a.body().path("authorization_response_iss_parameter_supported").asBoolean(false), Instant.now().plus(Duration.ofHours(1)));
    metadata.put(c.issuer(), m);
    return m;
  }

  private static String endpoint(Answer a, String name) throws Refused {
    String url = a.body().path(name).asString("");
    if (!url.matches("https://[^\\s#@]+")) throw new Refused("unavailable", name);
    return url;
  }

  private JWKSet keys(Config c, String url, boolean fresh) throws Refused {
    Keys known = keys.get(url);
    // Relues au plus une fois par minute : un jeton falsifié ne doit pas faire marteler le fournisseur.
    if (known != null && known.read().isAfter(Instant.now().minus(fresh ? Duration.ofMinutes(1) : Duration.ofHours(1)))) return known.set();
    Answer a = send(c, request(url).GET().build());
    try {
      if (a.status() != 200) throw new Refused("unavailable", "clés : " + a.status());
      JWKSet set = JWKSet.parse(json.writeValueAsString(a.body()));
      keys.put(url, new Keys(set, Instant.now()));
      return set;
    } catch (ParseException e) {
      throw new Refused("unavailable", "clés illisibles");
    }
  }

  private record Answer(int status, JsonNode body) {}

  private static HttpRequest.Builder request(String url) {
    return HttpRequest.newBuilder(URI.create(url)).timeout(TIMEOUT).header("Accept", "application/json");
  }

  private Answer send(Config c, HttpRequest request) throws Refused {
    try {
      HttpResponse<InputStream> r = ("other".equals(c.provider()) ? internal() : http).send(request, HttpResponse.BodyHandlers.ofInputStream());
      try (InputStream in = r.body()) {
        byte[] body = in.readNBytes(MAX_BYTES);
        JsonNode node;
        try {
          node = json.readTree(body);
        } catch (JacksonException e) {
          node = json.createObjectNode();
        }
        return new Answer(r.statusCode(), node);
      }
    } catch (IOException | GeneralSecurityException e) {
      throw new Refused("unavailable", e.toString());
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      throw new Refused("unavailable", "interrompu");
    }
  }

  /** Fournisseur de l'entreprise : son certificat peut être signé par une autorité interne. */
  private HttpClient internal() throws IOException, GeneralSecurityException {
    if (settings.ssoCaFile() == null) return http;
    if (internal == null) {
      SSLContext tls = SSLContext.getInstance("TLS");
      tls.init(null, LdapDirectory.trust(Files.readString(settings.ssoCaFile())), null);
      internal = HttpClient.newBuilder().sslContext(tls).connectTimeout(TIMEOUT).followRedirects(HttpClient.Redirect.NEVER).build();
    }
    return internal;
  }

  private static String encode(String s) {
    return URLEncoder.encode(s, StandardCharsets.UTF_8);
  }

  private static String form(Map<String, String> q) {
    return q.entrySet().stream().map(e -> encode(e.getKey()) + "=" + encode(e.getValue())).collect(Collectors.joining("&"));
  }
}
