package com.quoreich.qerp.identity;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyStore;
import java.security.PrivateKey;
import java.util.Base64;
import java.util.List;
import javax.xml.crypto.dsig.XMLSignatureFactory;
import javax.xml.crypto.dsig.dom.DOMSignContext;
import javax.xml.crypto.dsig.spec.C14NMethodParameterSpec;
import javax.xml.crypto.dsig.spec.TransformParameterSpec;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.transform.OutputKeys;
import javax.xml.transform.Transformer;
import javax.xml.transform.TransformerFactory;
import javax.xml.transform.dom.DOMSource;
import javax.xml.transform.stream.StreamResult;
import org.w3c.dom.Document;
import org.w3c.dom.Element;

/** Fournisseur SAML d'essai : une clé, son certificat, et de quoi signer une réponse. */
public final class SamlIdp {

  private static final String C14N = "http://www.w3.org/2001/10/xml-exc-c14n#";
  private final PrivateKey key;
  public final String certificate;

  public SamlIdp() throws Exception {
    File store = new File(Files.createTempDirectory("saml").toFile(), "idp.p12");
    Process p = new ProcessBuilder(System.getProperty("java.home") + "/bin/keytool", "-genkeypair", "-alias", "f", "-keyalg", "RSA", "-keysize", "2048", "-dname", "CN=idp", "-validity", "30", "-storetype",
        "PKCS12", "-storepass", "fournisseur", "-keystore", store.getPath()).redirectErrorStream(true).start();
    String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    if (p.waitFor() != 0) throw new IllegalStateException(out);
    KeyStore ks = KeyStore.getInstance("PKCS12");
    try (FileInputStream in = new FileInputStream(store)) {
      ks.load(in, "fournisseur".toCharArray());
    }
    key = (PrivateKey) ks.getKey("f", "fournisseur".toCharArray());
    certificate = Base64.getEncoder().encodeToString(ks.getCertificate("f").getEncoded());
  }

  /** Signe l'élément {@code element} (Assertion ou Response), signature placée après son émetteur. */
  public String sign(String xml, String element, boolean sha1) throws Exception {
    DocumentBuilderFactory f = DocumentBuilderFactory.newInstance();
    f.setNamespaceAware(true);
    Document d = f.newDocumentBuilder().parse(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8)));
    Element e = (Element) d.getElementsByTagNameNS("*", element).item(0);
    e.setIdAttribute("ID", true);
    XMLSignatureFactory x = XMLSignatureFactory.getInstance("DOM");
    var reference = x.newReference("#" + e.getAttribute("ID"), x.newDigestMethod(sha1 ? "http://www.w3.org/2000/09/xmldsig#sha1" : "http://www.w3.org/2001/04/xmlenc#sha256", null),
        List.of(x.newTransform("http://www.w3.org/2000/09/xmldsig#enveloped-signature", (TransformParameterSpec) null), x.newTransform(C14N, (TransformParameterSpec) null)), null, null);
    var info = x.newSignedInfo(x.newCanonicalizationMethod(C14N, (C14NMethodParameterSpec) null),
        x.newSignatureMethod(sha1 ? "http://www.w3.org/2000/09/xmldsig#rsa-sha1" : "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", null), List.of(reference));
    x.newXMLSignature(info, null).sign(new DOMSignContext(key, e, e.getFirstChild().getNextSibling()));
    Transformer t = TransformerFactory.newInstance().newTransformer();
    t.setOutputProperty(OutputKeys.OMIT_XML_DECLARATION, "yes");
    StringWriter w = new StringWriter();
    t.transform(new DOMSource(d), new StreamResult(w));
    return w.toString();
  }
}
