package com.quoreich.qerp.identity;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.PublicKey;
import java.security.cert.CertificateException;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAPublicKey;
import java.time.Duration;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;
import javax.xml.XMLConstants;
import javax.xml.crypto.dsig.Reference;
import javax.xml.crypto.dsig.XMLSignature;
import javax.xml.crypto.dsig.XMLSignatureFactory;
import javax.xml.crypto.dsig.dom.DOMValidateContext;
import javax.xml.parsers.DocumentBuilder;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;
import org.xml.sax.SAXException;
import org.xml.sax.SAXParseException;
import org.xml.sax.ErrorHandler;

/**
 * Dialogue avec un fournisseur SAML 2.0 (V800) : profil Web SSO, demande par redirection, réponse par formulaire. Jumelle de
 * {@code supabase/functions/sso/saml.ts}.
 *
 * <p>Une seule règle protège des réponses truquées (« signature wrapping ») : rien n'est lu dans le document reçu, mais dans les octets que la
 * signature a vérifiés, relus à part. La clé vient des réglages, jamais de la réponse.
 */
final class SamlProvider {

  static final int MAX_BYTES = 300_000;
  /** Aucune vraie réponse n'approche ces nombres ; une fausse, énorme, coûterait cher avant d'être refusée. */
  private static final int MAX_ELEMENTS = 5_000;
  private static final int MAX_ATTRIBUTES = 20_000;
  private static final int MAX_DEPTH = 50;
  private static final String PROTOCOL = "urn:oasis:names:tc:SAML:2.0:protocol";
  private static final String ASSERTION = "urn:oasis:names:tc:SAML:2.0:assertion";
  private static final String METADATA = "urn:oasis:names:tc:SAML:2.0:metadata";
  private static final String DSIG = XMLSignature.XMLNS;
  private static final String REDIRECT = "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect";
  private static final String PERSISTENT = "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent";
  private static final String C14N = "http://www.w3.org/2001/10/xml-exc-c14n#";
  private static final List<String> TRANSFORMS = List.of("http://www.w3.org/2000/09/xmldsig#enveloped-signature", C14N);
  /** Jamais SHA-1. */
  private static final Set<String> SIGNATURES = Set.of("http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512");
  private static final Set<String> DIGESTS = Set.of("http://www.w3.org/2001/04/xmlenc#sha256", "http://www.w3.org/2001/04/xmlenc#sha512");
  /** Horloges du fournisseur et de QERP un peu décalées. */
  private static final Duration SKEW = Duration.ofMinutes(2);
  private static final List<String> EMAILS = List.of("http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress", "urn:oid:0.9.2342.19200300.100.1.3", "mail", "email", "emailAddress");
  private static final List<String> NAMES = List.of("http://schemas.microsoft.com/identity/claims/displayname", "urn:oid:2.16.840.1.113730.3.1.241", "displayName");

  /** Ce qui désigne le fournisseur et prouve ses réponses. {@code idAttribute} null : NameID permanent. */
  record Trust(String ssoUrl, List<String> certificates, String idAttribute) {}

  /** Métadonnées du fournisseur ; {@code until} : fin de validité du dernier certificat. */
  record Metadata(String entityId, String ssoUrl, List<String> certificates, Instant until) {}

  /** {@code request} null : réponse que personne n'a demandée. {@code until} : au-delà, elle ne vaudrait plus rien. {@code authenticated} : moment où la
   * personne s'est identifiée chez le fournisseur. */
  record Answer(String request, String assertionId, Instant until, Instant authenticated, OidcProvider.Person person) {}

  private SamlProvider() {}

  // ─── Réglage ───

  /** Lit les métadonnées collées par l'administrateur ; le message de l'exception lui est destiné. */
  static Metadata metadata(String xml) {
    Element root;
    try {
      root = parse(xml.replace("\uFEFF", "").strip().getBytes(StandardCharsets.UTF_8));
    } catch (IOException | SAXException e) {
      throw new IllegalArgumentException("Ce texte n'est pas un fichier de métadonnées SAML");
    }
    if (!is(root, METADATA, "EntityDescriptor")) throw new IllegalArgumentException("Collez les métadonnées d'un seul fournisseur (EntityDescriptor)");
    String entity = root.getAttribute("entityID").strip();
    List<Element> idps = children(root, METADATA, "IDPSSODescriptor");
    if (entity.isEmpty() || entity.length() > 1024 || entity.matches(".*\\s.*") || idps.size() != 1) throw new IllegalArgumentException("Ces métadonnées ne décrivent pas un fournisseur d'identité");
    String url = children(idps.getFirst(), METADATA, "SingleSignOnService").stream().filter(s -> REDIRECT.equals(s.getAttribute("Binding"))).map(s -> s.getAttribute("Location").strip())
        .findFirst().orElse("");
    if (!url.matches("https://[^\\s#@]{3,990}")) throw new IllegalArgumentException("Le fournisseur doit accepter la demande par redirection (HTTP-Redirect), à une adresse https");
    Set<String> certificates = new LinkedHashSet<>();
    Instant until = null;
    for (Element key : children(idps.getFirst(), METADATA, "KeyDescriptor")) {
      if ("encryption".equals(key.getAttribute("use"))) continue;
      NodeList found = key.getElementsByTagNameNS(DSIG, "X509Certificate");
      for (int i = 0; i < found.getLength(); i++) {
        X509Certificate c = certificate(found.item(i).getTextContent());
        certificates.add(encoded(c));
        if (until == null || c.getNotAfter().toInstant().isAfter(until)) until = c.getNotAfter().toInstant();
      }
    }
    if (certificates.isEmpty() || certificates.size() > 10) throw new IllegalArgumentException("Aucun certificat de signature dans ces métadonnées");
    if (until.isBefore(Instant.now())) throw new IllegalArgumentException("Le certificat de ces métadonnées a expiré : demandez-en de nouvelles à votre fournisseur");
    return new Metadata(entity, url, List.copyOf(certificates), until);
  }

  private static X509Certificate certificate(String base64) {
    try {
      X509Certificate c = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(new ByteArrayInputStream(Base64.getMimeDecoder().decode(base64.strip())));
      if (c.getPublicKey() instanceof RSAPublicKey k && k.getModulus().bitLength() >= 2048) return c;
    } catch (CertificateException | IllegalArgumentException e) {
      throw new IllegalArgumentException("Certificat illisible dans ces métadonnées");
    }
    throw new IllegalArgumentException("Le certificat de signature doit être RSA, de 2048 bits au moins");
  }

  private static String encoded(X509Certificate c) {
    try {
      return Base64.getEncoder().encodeToString(c.getEncoded());
    } catch (CertificateException e) {
      throw new IllegalArgumentException("Certificat illisible dans ces métadonnées");
    }
  }

  // ─── Demande ───

  /** {@code again} : le fournisseur redemande qui est là, pour ne pas rattacher le compte de la personne d'avant. */
  static String authorizationUrl(Trust t, String entity, String acs, String id, Instant now, boolean again) {
    String request = "<samlp:AuthnRequest xmlns:samlp=\"" + PROTOCOL + "\" xmlns:saml=\"" + ASSERTION + "\" ID=\"" + id + "\" Version=\"2.0\" IssueInstant=\"" + now.truncatedTo(ChronoUnit.SECONDS)
        + "\" Destination=\"" + escape(t.ssoUrl()) + "\" AssertionConsumerServiceURL=\"" + escape(acs) + "\" ProtocolBinding=\"urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST\""
        + (again ? " ForceAuthn=\"true\"" : "") + "><saml:Issuer>" + escape(entity) + "</saml:Issuer>"
        + (t.idAttribute() == null ? "<samlp:NameIDPolicy Format=\"" + PERSISTENT + "\" AllowCreate=\"true\"/>" : "") + "</samlp:AuthnRequest>";
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    Deflater deflater = new Deflater(Deflater.DEFAULT_COMPRESSION, true);
    try (DeflaterOutputStream d = new DeflaterOutputStream(out, deflater)) {
      d.write(request.getBytes(StandardCharsets.UTF_8));
    } catch (IOException e) {
      throw new IllegalStateException(e);
    } finally {
      deflater.end();
    }
    return t.ssoUrl() + (t.ssoUrl().contains("?") ? "&" : "?") + "SAMLRequest=" + URLEncoder.encode(Base64.getEncoder().encodeToString(out.toByteArray()), StandardCharsets.UTF_8) + "&RelayState=" + id;
  }

  private static String escape(String s) {
    return s.replace("&", "&amp;").replace("<", "&lt;").replace("\"", "&quot;");
  }

  // ─── Réponse ───

  /** {@code reason} : refused, encrypted, identifier. */
  static Answer check(Trust t, String issuer, String entity, String acs, String response, Instant now) throws OidcProvider.Refused {
    try {
      if (response.length() > MAX_BYTES * 3 / 2) throw refused("taille");
      byte[] received = Base64.getMimeDecoder().decode(response);
      if (received.length > MAX_BYTES) throw refused("taille");
      Element root = parse(received);
      int[] left = {MAX_ELEMENTS, MAX_ATTRIBUTES};
      if (!reasonable(root, 0, left)) throw refused("document démesuré");
      if (!is(root, PROTOCOL, "Response")) throw refused("ce n'est pas une réponse");
      status(root);
      Element trusted = signed(root, t.certificates());
      if (trusted != null) root = trusted;
      else if (children(root, ASSERTION, "Assertion").size() != 1) throw refused(children(root, ASSERTION, "EncryptedAssertion").isEmpty() ? null : "encrypted", "une assertion attendue");
      if (children(root, ASSERTION, "Assertion").size() != 1 || !children(root, ASSERTION, "EncryptedAssertion").isEmpty()) {
        throw refused(children(root, ASSERTION, "EncryptedAssertion").isEmpty() ? null : "encrypted", "une assertion attendue");
      }
      if (root.hasAttribute("Destination") && !root.getAttribute("Destination").equals(acs)) throw refused("destination");
      for (Element i : children(root, ASSERTION, "Issuer")) if (!issuer.equals(text(i))) throw refused("émetteur de la réponse");
      Element assertion = children(root, ASSERTION, "Assertion").getFirst();
      if (trusted == null) assertion = signed(assertion, t.certificates());
      if (assertion == null) throw refused("réponse non signée");
      return read(t, assertion, issuer, entity, acs, now);
    } catch (IOException | SAXException | IllegalArgumentException | DateTimeParseException e) {
      throw refused("réponse illisible : " + e);
    }
  }

  private static void status(Element root) throws OidcProvider.Refused {
    List<Element> status = children(root, PROTOCOL, "Status");
    List<Element> codes = status.size() == 1 ? children(status.getFirst(), PROTOCOL, "StatusCode") : List.of();
    if (codes.size() == 1 && "urn:oasis:names:tc:SAML:2.0:status:Success".equals(codes.getFirst().getAttribute("Value"))) return;
    List<Element> detail = codes.size() == 1 ? children(codes.getFirst(), PROTOCOL, "StatusCode") : List.of();
    throw refused("état " + (codes.isEmpty() ? "absent" : codes.getFirst().getAttribute("Value")) + (detail.isEmpty() ? "" : " " + detail.getFirst().getAttribute("Value")));
  }

  /** L'élément tel que signé, relu à part ; {@code null} s'il ne porte pas de signature. */
  private static Element signed(Element e, List<String> certificates) throws OidcProvider.Refused, IOException, SAXException {
    List<Element> signatures = children(e, DSIG, "Signature");
    if (signatures.isEmpty()) return null;
    String id = e.getAttribute("ID");
    Element info = only(signatures, DSIG, "SignedInfo");
    Element reference = only(List.of(info), DSIG, "Reference");
    List<String> transforms = children(only(List.of(reference), DSIG, "Transforms"), DSIG, "Transform").stream().map(SamlProvider::algorithm).toList();
    if (id.isBlank() || occurrences(e.getOwnerDocument(), id) != 1 || !reference.getAttribute("URI").equals("#" + id) || !transforms.equals(TRANSFORMS)
        || !C14N.equals(algorithm(only(List.of(info), DSIG, "CanonicalizationMethod"))) || !SIGNATURES.contains(algorithm(only(List.of(info), DSIG, "SignatureMethod")))
        || !DIGESTS.contains(algorithm(only(List.of(reference), DSIG, "DigestMethod"))) || !children(signatures.getFirst(), DSIG, "Object").isEmpty()) {
      throw refused("signature d'une forme non admise");
    }
    for (String certificate : certificates) {
      byte[] content = verified(signatures.getFirst(), e, certificate(certificate).getPublicKey());
      if (content == null) continue;
      Element read = parse(content);
      if (!is(read, e.getNamespaceURI(), e.getLocalName()) || !id.equals(read.getAttribute("ID"))) throw refused("contenu signé inattendu");
      return read;
    }
    throw refused("signature : aucun certificat enregistré ne la vérifie");
  }

  private static byte[] verified(Element signature, Element e, PublicKey key) throws IOException {
    try {
      DOMValidateContext context = new DOMValidateContext(key, signature);
      context.setIdAttributeNS(e, null, "ID");
      context.setProperty("org.jcp.xml.dsig.secureValidation", Boolean.TRUE);
      context.setProperty("javax.xml.crypto.dsig.cacheReference", Boolean.TRUE);
      XMLSignature s = XMLSignatureFactory.getInstance("DOM").unmarshalXMLSignature(context);
      if (!s.validate(context) || s.getSignedInfo().getReferences().size() != 1) return null;
      return ((Reference) s.getSignedInfo().getReferences().getFirst()).getDigestInputStream().readAllBytes();
    } catch (javax.xml.crypto.MarshalException | javax.xml.crypto.dsig.XMLSignatureException x) {
      return null;
    }
  }

  private static Answer read(Trust t, Element a, String issuer, String entity, String acs, Instant now) throws OidcProvider.Refused {
    if (!issuer.equals(text(only(List.of(a), ASSERTION, "Issuer")))) throw refused("émetteur");
    Element conditions = only(List.of(a), ASSERTION, "Conditions");
    if (conditions.hasAttribute("NotBefore") && instant(conditions, "NotBefore").isAfter(now.plus(SKEW))) throw refused("pas encore valable");
    if (conditions.hasAttribute("NotOnOrAfter") && !instant(conditions, "NotOnOrAfter").isAfter(now.minus(SKEW))) throw refused("expirée");
    List<Element> audiences = children(conditions, ASSERTION, "AudienceRestriction");
    if (audiences.isEmpty() || !audiences.stream().allMatch(r -> children(r, ASSERTION, "Audience").stream().anyMatch(x -> entity.equals(text(x))))) throw refused("destinataire");
    Instant authenticated = null;
    List<Element> statements = children(a, ASSERTION, "AuthnStatement");
    if (statements.isEmpty()) throw refused("aucune connexion déclarée");
    for (Element s : statements) if (s.hasAttribute("SessionNotOnOrAfter") && !instant(s, "SessionNotOnOrAfter").isAfter(now.minus(SKEW))) throw refused("session terminée");
    for (Element s : statements) {
      Instant at = instant(s, "AuthnInstant");
      if (authenticated == null || at.isAfter(authenticated)) authenticated = at;
    }

    Element subject = only(List.of(a), ASSERTION, "Subject");
    Element confirmation = null;
    for (Element c : children(subject, ASSERTION, "SubjectConfirmation")) {
      List<Element> data = children(c, ASSERTION, "SubjectConfirmationData");
      if (confirmation == null && "urn:oasis:names:tc:SAML:2.0:cm:bearer".equals(c.getAttribute("Method")) && data.size() == 1 && acs.equals(data.getFirst().getAttribute("Recipient")) && !data.getFirst().hasAttribute("NotBefore")
          && data.getFirst().hasAttribute("NotOnOrAfter") && instant(data.getFirst(), "NotOnOrAfter").isAfter(now.minus(SKEW))) {
        confirmation = data.getFirst();
      }
    }
    if (confirmation == null) throw refused("réponse destinée à une autre adresse, ou expirée");
    String request = confirmation.getAttribute("InResponseTo");
    String id = a.getAttribute("ID");
    return new Answer(request.isBlank() ? null : request, id, instant(confirmation, "NotOnOrAfter").plus(SKEW), authenticated, person(t, a, subject));
  }

  private static OidcProvider.Person person(Trust t, Element a, Element subject) throws OidcProvider.Refused {
    Map<String, List<String>> attributes = new LinkedHashMap<>();
    for (Element s : children(a, ASSERTION, "AttributeStatement")) {
      for (Element x : children(s, ASSERTION, "Attribute")) {
        attributes.computeIfAbsent(x.getAttribute("Name"), n -> new ArrayList<>())
            .addAll(children(x, ASSERTION, "AttributeValue").stream().map(SamlProvider::text).filter(v -> !v.isEmpty()).toList());
      }
    }
    List<Element> names = children(subject, ASSERTION, "NameID");
    String id;
    if (t.idAttribute() == null) {
      id = names.size() == 1 && PERSISTENT.equals(names.getFirst().getAttribute("Format")) ? text(names.getFirst()) : null;
    } else {
      List<String> values = attributes.getOrDefault(t.idAttribute(), List.of());
      id = values.size() == 1 ? values.getFirst() : null;
    }
    // Une adresse change et se réattribue : elle ne désigne pas durablement une personne.
    if (id == null || id.isEmpty() || id.length() > 255 || EnterpriseLogin.usable(id)) {
      throw refused("identifier", "identifiant permanent absent ; NameID " + (names.isEmpty() ? "absent" : names.getFirst().getAttribute("Format")) + ", attributs " + attributes.keySet());
    }
    String email = first(attributes, EMAILS);
    if (email == null && names.size() == 1 && EnterpriseLogin.usable(text(names.getFirst()))) email = text(names.getFirst());
    return new OidcProvider.Person(id, email, first(attributes, NAMES), EnterpriseLogin.usable(email));
  }

  private static String first(Map<String, List<String>> attributes, List<String> names) {
    return names.stream().map(n -> attributes.getOrDefault(n, List.of())).filter(v -> !v.isEmpty()).map(List::getFirst).findFirst().orElse(null);
  }

  // ─── XML ───

  private static boolean reasonable(Element e, int depth, int[] left) {
    left[1] -= e.getAttributes().getLength();
    if (depth > MAX_DEPTH || --left[0] < 0 || left[1] < 0) return false;
    for (Node n = e.getFirstChild(); n != null; n = n.getNextSibling()) if (n instanceof Element c && !reasonable(c, depth + 1, left)) return false;
    return true;
  }

  private static Element parse(byte[] xml) throws IOException, SAXException {
    try {
      DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
      f.setNamespaceAware(true);
      f.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
      // Aucune DTD : ni entité, ni fichier, ni adresse lus à la demande d'une réponse.
      f.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
      f.setXIncludeAware(false);
      f.setExpandEntityReferences(false);
      DocumentBuilder b = f.newDocumentBuilder();
      b.setErrorHandler(SILENT);
      return b.parse(new ByteArrayInputStream(xml)).getDocumentElement();
    } catch (javax.xml.parsers.ParserConfigurationException e) {
      throw new IllegalStateException(e);
    }
  }

  private static final ErrorHandler SILENT = new ErrorHandler() {
    @Override
    public void warning(SAXParseException e) {}

    @Override
    public void error(SAXParseException e) throws SAXParseException {
      throw e;
    }

    @Override
    public void fatalError(SAXParseException e) throws SAXParseException {
      throw e;
    }
  };

  private static boolean is(Element e, String ns, String name) {
    return ns.equals(e.getNamespaceURI()) && name.equals(e.getLocalName());
  }

  private static List<Element> children(Element e, String ns, String name) {
    List<Element> r = new ArrayList<>();
    for (Node n = e.getFirstChild(); n != null; n = n.getNextSibling()) if (n instanceof Element c && is(c, ns, name)) r.add(c);
    return r;
  }

  /** Le seul enfant de ce nom du seul parent donné. */
  private static Element only(List<Element> parents, String ns, String name) throws OidcProvider.Refused {
    List<Element> found = parents.size() == 1 ? children(parents.getFirst(), ns, name) : List.of();
    if (found.size() != 1) throw refused(name + " : un seul attendu");
    return found.getFirst();
  }

  private static int occurrences(Document d, String id) {
    int n = 0;
    NodeList all = d.getElementsByTagName("*");
    for (int i = 0; i < all.getLength(); i++) {
      Element e = (Element) all.item(i);
      if (id.equals(e.getAttribute("ID")) || id.equals(e.getAttribute("Id")) || id.equals(e.getAttribute("id")) || id.equals(e.getAttribute("xml:id"))) n++;
    }
    return n;
  }

  private static String algorithm(Element e) {
    return e.getAttribute("Algorithm");
  }

  private static String text(Element e) {
    return e.getTextContent().strip();
  }

  private static Instant instant(Element e, String attribute) {
    return java.time.OffsetDateTime.parse(e.getAttribute(attribute)).toInstant();
  }

  private static OidcProvider.Refused refused(String detail) {
    return refused(null, detail);
  }

  private static OidcProvider.Refused refused(String reason, String detail) {
    return new OidcProvider.Refused(reason == null ? "refused" : reason, detail);
  }
}
