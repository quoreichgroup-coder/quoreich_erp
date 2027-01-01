package com.quoreich.qerp.identity;

import com.sun.security.jgss.AuthorizationDataEntry;
import com.sun.security.jgss.ExtendedGSSContext;
import com.sun.security.jgss.InquireType;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.PrivilegedActionException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletionException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.security.auth.Subject;
import javax.security.auth.kerberos.KerberosKey;
import javax.security.auth.kerberos.KerberosPrincipal;
import javax.security.auth.kerberos.KeyTab;
import javax.security.auth.login.AppConfigurationEntry;
import javax.security.auth.login.Configuration;
import javax.security.auth.login.LoginContext;
import javax.security.auth.login.LoginException;
import org.ietf.jgss.GSSContext;
import org.ietf.jgss.GSSCredential;
import org.ietf.jgss.GSSException;
import org.ietf.jgss.GSSManager;
import org.ietf.jgss.Oid;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Vérifie le ticket Kerberos que le navigateur présente pour la session Windows ou Linux ouverte sur l'ordinateur (RFC 4559). Tout se passe
 * avec la clé du service ({@code QERP_IDENTITY_KERBEROS_KEYTAB}) : aucun mot de passe ne circule et aucun serveur n'est appelé.
 */
@Component
class KerberosTickets {

  /** {@code windowsId} : numéro du compte inscrit par Active Directory, absent des autres serveurs Kerberos. {@code reply} : preuve que QERP est bien le serveur attendu, à rendre au navigateur ; peut être nulle. */
  record Accepted(String name, String realm, Long windowsId, byte[] reply) {}

  private static final Logger log = LoggerFactory.getLogger(KerberosTickets.class);
  /** Une personne seulement : ni ordinateur ({@code PC$}), ni service ({@code HTTP/serveur}). */
  private static final Pattern PERSON = Pattern.compile("([^/@\\\\$\\p{Cntrl}]{1,256})@([A-Za-z0-9._-]{1,255})");

  private final Path keytab;
  private final String principal;

  KerberosTickets(IdentitySettings settings) {
    this.keytab = settings.kerberosKeytab();
    this.principal = settings.kerberosPrincipal();
    if (keytab != null && !available()) {
      log.error("Connexion avec la session Windows indisponible : fichier de clés illisible ({}) ou QERP_IDENTITY_KERBEROS_PRINCIPAL manquant", keytab);
    }
  }

  boolean available() {
    return keytab != null && principal != null && Files.isReadable(keytab);
  }

  /** {@code null} si le ticket est refusé. */
  Accepted accept(byte[] token) {
    try {
      Subject service = service();
      return Subject.callAs(service, (Callable<Accepted>) () -> accepted(token));
    } catch (LoginException e) {
      log.error("Clé du service {} inutilisable : {}", principal, e.getMessage());
    } catch (CompletionException e) {
      Throwable cause = e.getCause() instanceof PrivilegedActionException p ? p.getCause() : e.getCause();
      log.warn("Ticket de session refusé : {}", cause == null ? e.getMessage() : cause.getMessage());
    }
    return null;
  }

  private Accepted accepted(byte[] token) throws GSSException {
    GSSManager manager = GSSManager.getInstance();
    Oid[] mechanisms = {new Oid("1.3.6.1.5.5.2"), new Oid("1.2.840.113554.1.2.2")};
    GSSContext context = manager.createContext(
        manager.createCredential(manager.createName(principal, new Oid("1.2.840.113554.1.2.2.1")), GSSCredential.INDEFINITE_LIFETIME, mechanisms, GSSCredential.ACCEPT_ONLY));
    try {
      byte[] reply = context.acceptSecContext(token, 0, token.length);
      // Un seul échange : au-delà, ce n'est pas Kerberos.
      if (!context.isEstablished() || context.getSrcName() == null || context.getSrcName().isAnonymous()) return null;
      Matcher m = PERSON.matcher(context.getSrcName().toString());
      return m.matches() ? new Accepted(m.group(1), m.group(2), windowsId(context), reply) : null;
    } finally {
      context.dispose();
    }
  }

  private Long windowsId(GSSContext context) throws GSSException {
    List<byte[]> pacs = new ArrayList<>();
    if (context instanceof ExtendedGSSContext extended
        && extended.inquireSecContext(InquireType.KRB5_GET_AUTHZ_DATA) instanceof AuthorizationDataEntry[] entries) {
      for (AuthorizationDataEntry e : entries) pacs.addAll(TicketPac.find(e.getType(), e.getData()));
    }
    // Un demandeur peut joindre ses propres données à sa demande : avec deux PAC, on ne sait plus lequel vient du contrôleur de domaine.
    if (pacs.size() > 1) throw new IllegalArgumentException("plusieurs PAC dans le ticket");
    if (pacs.isEmpty()) return null;
    byte[] pac = pacs.getFirst();
    for (KerberosKey key : KeyTab.getInstance(new KerberosPrincipal(principal), keytab.toFile()).getKeys(new KerberosPrincipal(principal))) {
      if ((key.getKeyType() == 17 || key.getKeyType() == 18) && TicketPac.signed(pac, key.getEncoded())) return TicketPac.userId(pac);
    }
    throw new IllegalArgumentException("PAC sans signature valable du contrôleur de domaine (clé AES du service exigée)");
  }

  private Subject service() throws LoginException {
    Subject subject = new Subject(false, Set.of(new KerberosPrincipal(principal)), Set.of(), Set.of());
    new LoginContext("qerp", subject, null, new Configuration() {
      @Override
      public AppConfigurationEntry[] getAppConfigurationEntry(String name) {
        return new AppConfigurationEntry[] {new AppConfigurationEntry("com.sun.security.auth.module.Krb5LoginModule", AppConfigurationEntry.LoginModuleControlFlag.REQUIRED,
            Map.of("useKeyTab", "true", "keyTab", keytab.toAbsolutePath().toString(), "principal", principal, "storeKey", "true", "isInitiator", "false", "doNotPrompt", "true"))};
      }
    }).login();
    return subject;
  }
}
