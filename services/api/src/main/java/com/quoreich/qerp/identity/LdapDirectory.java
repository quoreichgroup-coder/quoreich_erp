package com.quoreich.qerp.identity;

import com.unboundid.ldap.sdk.DN;
import com.unboundid.ldap.sdk.Entry;
import com.unboundid.ldap.sdk.Filter;
import com.unboundid.ldap.sdk.LDAPConnection;
import com.unboundid.ldap.sdk.LDAPConnectionOptions;
import com.unboundid.ldap.sdk.LDAPException;
import com.unboundid.ldap.sdk.LDAPSearchException;
import com.unboundid.ldap.sdk.LDAPURL;
import com.unboundid.ldap.sdk.RDN;
import com.unboundid.ldap.sdk.ResultCode;
import com.unboundid.ldap.sdk.SearchRequest;
import com.unboundid.ldap.sdk.SearchResultEntry;
import com.unboundid.ldap.sdk.SearchScope;
import com.unboundid.ldap.sdk.SimpleBindRequest;
import com.unboundid.ldap.sdk.extensions.StartTLSExtendedRequest;
import com.unboundid.util.ssl.HostNameSSLSocketVerifier;
import com.unboundid.util.ssl.SSLUtil;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.cert.Certificate;
import java.security.cert.CertificateFactory;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Semaphore;
import javax.net.ssl.TrustManager;
import javax.net.ssl.TrustManagerFactory;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Annuaire d'une société (V740). Toujours chiffré (ldaps, ou StartTLS sur ldap), certificat et nom du serveur vérifiés, renvois vers
 * d'autres serveurs ignorés, et seulement vers un serveur que l'exploitant a autorisé ({@code QERP_IDENTITY_LDAP_HOSTS}) : sinon un
 * administrateur de société pourrait sonder le réseau, ou recueillir des mots de passe saisis par d'autres.
 */
@Component
class LdapDirectory {

  /** {@code secret} : mot de passe du compte de lecture, déjà déchiffré. */
  record Config(UUID connectionId, UUID companyId, String label, List<String> servers, String baseDn, String bindDn, String secret, String userFilter, String idAttribute,
      String requiredGroup, String caCertificate, boolean autoCreate, OffsetDateTime version) {}

  /** {@code MISSING} : introuvable, ou hors du groupe exigé ; un réglage ou un droit de lecture peut en être la cause. */
  enum State { ACTIVE, DISABLED, MISSING }

  record Person(String externalId, String dn, String email, String name, State state) {
    boolean active() {
      return state == State.ACTIVE;
    }
  }

  /** {@code reason} : {@code server}, {@code certificate}, {@code account} (compte de lecture refusé), {@code group} (groupe exigé introuvable), {@code search} ou {@code busy}. */
  static class Unavailable extends Exception {
    final String reason;

    Unavailable(String reason, Throwable cause) {
      super(reason, cause);
      this.reason = reason;
    }
  }

  private static final Logger log = LoggerFactory.getLogger(LdapDirectory.class);
  private static final int TIMEOUT_MS = 5_000;
  /** Active Directory : appartenance à un groupe, groupes imbriqués compris. */
  private static final String IN_CHAIN = "1.2.840.113556.1.4.1941";
  private static final Set<String> BINARY_IDS = Set.of("objectguid");

  /** Un annuaire lent n'occupe pas tout le serveur ; un annuaire qui vient de tomber n'est pas rappelé à chaque connexion. */
  private static final int MAX_CALLS = 10;
  private static final long PAUSE_MS = 15_000;
  private static final long CHECK_BUDGET_MS = 120_000;
  private final Map<UUID, Semaphore> calls = new ConcurrentHashMap<>();
  private final Semaphore decoys = new Semaphore(4);
  private final Map<UUID, Long> downUntil = new ConcurrentHashMap<>();

  private final IdentitySettings settings;

  LdapDirectory(IdentitySettings settings) {
    this.settings = settings;
  }

  /** Motif de refus d'une adresse de serveur, ou {@code null}. */
  String refusedServer(UUID company, boolean single, String server) {
    try {
      LDAPURL url = new LDAPURL(server);
      if (!url.hostProvided() || url.baseDNProvided() || url.filterProvided() || url.attributesProvided() || !Set.of("ldap", "ldaps").contains(url.getScheme())) return "invalid";
      return settings.ldapHosts().stream().anyMatch(h -> h.allows(company, single, url.getScheme(), url.getHost(), url.getPort())) ? null : "host";
    } catch (LDAPException e) {
      return "invalid";
    }
  }

  static boolean validFilter(String template) {
    try {
      Filter.create(template.replace("{0}", "essai"));
      return true;
    } catch (LDAPException e) {
      return false;
    }
  }

  /** La personne que désigne cet identifiant, sans vérifier son mot de passe ; {@code null} si aucune ou plusieurs. */
  Person find(Config c, String identifier) throws Unavailable {
    return with(c, l -> search(l, c, byIdentifier(c, identifier)));
  }

  Person findById(Config c, String externalId) throws Unavailable {
    return with(c, l -> search(l, c, byId(c, externalId)));
  }

  /**
   * La personne d'une session d'ordinateur. Jamais le filtre de la société, qui accepte aussi une adresse. Le domaine du ticket doit être celui
   * de la fiche trouvée, et dans Active Directory le numéro du compte inscrit dans le ticket doit être le sien : un nom se prête, pas un SID.
   */
  Person findSession(Config c, KerberosTickets.Accepted ticket) throws Unavailable {
    String realm = ticket.realm().toUpperCase(Locale.ROOT);
    Filter uid = Filter.createEqualityFilter("uid", ticket.name());
    Filter account = binary(c)
        ? Filter.createANDFilter(Filter.createEqualityFilter("objectCategory", "person"), Filter.createEqualityFilter("sAMAccountName", ticket.name()))
        : Filter.createORFilter(Filter.createEqualityFilter("krbPrincipalName", ticket.name() + "@" + realm),
            Filter.createANDFilter(uid, Filter.createNOTFilter(Filter.createPresenceFilter("krbPrincipalName"))));
    return with(c, l -> {
      List<SearchResultEntry> found;
      SearchRequest request = new SearchRequest(c.baseDn(), SearchScope.SUB, account, "objectSid", "krbPrincipalName");
      request.setSizeLimit(2);
      request.setTimeLimitSeconds(TIMEOUT_MS / 1000);
      try {
        found = l.search(request).getSearchEntries();
      } catch (LDAPSearchException e) {
        if (e.getResultCode() == ResultCode.SIZE_LIMIT_EXCEEDED) return null;
        throw e;
      }
      if (found.size() != 1) return null;
      SearchResultEntry e = found.getFirst();
      if (!e.hasAttribute("krbPrincipalName") && !realm.equals(domain(e.getDN()))) {
        log.warn("Session refusée : la fiche {} n'est pas dans le domaine {}", e.getDN(), realm);
        return null;
      }
      if (binary(c)) {
        byte[] sid = e.getAttributeValueBytes("objectSid");
        if (ticket.windowsId() == null || sid == null || sid.length < 12 || TicketPac.lastOf(sid) != ticket.windowsId()) {
          log.warn("Session refusée : le compte Windows du ticket n'est pas celui de {} (objectSid illisible, ou nom usurpé)", e.getDN());
          return null;
        }
      }
      return search(l, c, account);
    });
  }

  /** {@code DC=exemple,DC=local} → {@code EXEMPLE.LOCAL}. */
  private static String domain(String dn) throws LDAPException {
    List<String> parts = new ArrayList<>();
    for (RDN rdn : new DN(dn).getRDNs()) if (rdn.hasAttribute("dc")) parts.add(rdn.getAttributeValues()[0]);
    return String.join(".", parts).toUpperCase(Locale.ROOT);
  }

  /** Personnes dont le nom, l'identifiant ou l'adresse commence par ce texte ; vingt au plus. */
  List<Person> people(Config c, String text) throws Unavailable {
    List<Filter> any = new ArrayList<>();
    for (String attribute : List.of("cn", "displayName", "sn", "mail", "sAMAccountName", "uid")) any.add(Filter.createSubstringFilter(attribute, text, null, null));
    Filter kind = binary(c) ? Filter.createEqualityFilter("objectCategory", "person") : Filter.createPresenceFilter("mail");
    return with(c, l -> {
      SearchRequest request = request(c, Filter.createANDFilter(kind, Filter.createORFilter(any)), 20);
      List<SearchResultEntry> found;
      try {
        found = l.search(request).getSearchEntries();
      } catch (LDAPSearchException e) {
        // Plus de vingt : les vingt premières suffisent, la recherche se précise.
        if (e.getResultCode() != ResultCode.SIZE_LIMIT_EXCEEDED) throw e;
        found = e.getSearchEntries();
      }
      List<Person> people = new ArrayList<>();
      for (SearchResultEntry e : found) {
        Person p = person(l, c, e);
        if (p != null) people.add(p);
      }
      return people;
    });
  }

  /** Essai demandé par un administrateur : toujours fait, sans effet sur les connexions en cours ; le groupe exigé doit exister. */
  Person probe(Config c, String identifier) throws Unavailable {
    Person found = first(c, l -> {
      if (c.requiredGroup() != null && l.getEntry(c.requiredGroup(), "1.1") == null) throw new GroupMissing();
      return search(l, c, byIdentifier(c, identifier));
    });
    downUntil.remove(c.connectionId());
    return found;
  }

  private static class GroupMissing extends LDAPException {
    GroupMissing() {
      super(ResultCode.NO_SUCH_OBJECT);
    }
  }

  /**
   * Une recherche et une vérification perdues d'avance, pour que la durée ne dise pas qui existe. Places à part : des essais anonymes ne
   * prennent pas celles des membres.
   */
  void decoy(Config c) {
    if (!decoys.tryAcquire()) return;
    try {
      if (downUntil.getOrDefault(c.connectionId(), 0L) > System.currentTimeMillis()) return;
      first(c, l -> search(l, c, byIdentifier(c, UUID.randomUUID().toString())));
      first(c, l -> refused(l, "cn=qerp-personne," + c.baseDn(), UUID.randomUUID().toString()));
    } catch (Unavailable e) {
      // Rien n'en dépend.
    } finally {
      decoys.release();
    }
  }

  private static boolean refused(LDAPConnection l, String dn, String password) {
    try {
      l.bind(new SimpleBindRequest(dn, password));
      return false;
    } catch (LDAPException e) {
      return true;
    }
  }

  /** Plusieurs personnes sur une même connexion au serveur ; s'arrête au bout de deux minutes, la suite viendra au contrôle suivant. */
  Map<String, State> checkAll(Config c, List<String> externalIds) throws Unavailable {
    return with(c, l -> {
      Map<String, State> found = new HashMap<>();
      long end = System.currentTimeMillis() + CHECK_BUDGET_MS;
      for (String id : externalIds) {
        if (System.currentTimeMillis() > end) break;
        Person p = search(l, c, byId(c, id));
        found.put(id, p == null ? State.MISSING : p.state());
      }
      return found;
    });
  }

  /** Vrai si l'annuaire accepte ce mot de passe pour cette personne. Personne {@code null} : un essai perdu d'avance, de même durée. */
  boolean accepts(Config c, Person person, String password) throws Unavailable {
    // Une connexion sans mot de passe « réussit » sans rien prouver (RFC 4513 §5.1.2).
    if (password == null || password.isEmpty()) return false;
    String dn = person == null ? "cn=qerp-personne," + c.baseDn() : person.dn();
    String given = person == null ? UUID.randomUUID().toString() : password;
    return with(c, l -> {
      try {
        return l.bind(new SimpleBindRequest(dn, given)).getResultCode() == ResultCode.SUCCESS && person != null;
      } catch (LDAPException e) {
        if (person == null || Set.of(ResultCode.INVALID_CREDENTIALS, ResultCode.UNWILLING_TO_PERFORM, ResultCode.CONSTRAINT_VIOLATION, ResultCode.INSUFFICIENT_ACCESS_RIGHTS)
            .contains(e.getResultCode())) return false;
        throw e;
      }
    });
  }

  private static Filter byIdentifier(Config c, String identifier) throws LDAPException {
    return Filter.create(c.userFilter().replace("{0}", Filter.encodeValue(identifier)));
  }

  private static Filter byId(Config c, String externalId) {
    return binary(c) ? Filter.createEqualityFilter(c.idAttribute(), HexFormat.of().parseHex(externalId)) : Filter.createEqualityFilter(c.idAttribute(), externalId);
  }

  private static boolean binary(Config c) {
    return BINARY_IDS.contains(c.idAttribute().toLowerCase(Locale.ROOT));
  }

  private static SearchRequest request(Config c, Filter filter, int limit) {
    SearchRequest request = new SearchRequest(c.baseDn(), SearchScope.SUB, filter, c.idAttribute(), "mail", "userPrincipalName", "displayName", "cn",
        "userAccountControl", "nsAccountLock", "accountExpires");
    request.setSizeLimit(limit);
    request.setTimeLimitSeconds(TIMEOUT_MS / 1000);
    return request;
  }

  private static Person search(LDAPConnection l, Config c, Filter filter) throws LDAPException {
    SearchRequest request = request(c, filter, 2);
    List<SearchResultEntry> found;
    try {
      found = l.search(request).getSearchEntries();
    } catch (LDAPException e) {
      if (e.getResultCode() == ResultCode.SIZE_LIMIT_EXCEEDED) return null;
      throw e;
    }
    // Deux personnes pour un même identifiant : on ne choisit pas.
    return found.size() == 1 ? person(l, c, found.getFirst()) : null;
  }

  private static Person person(LDAPConnection l, Config c, SearchResultEntry e) throws LDAPException {
    String id;
    if (binary(c)) {
      byte[] raw = e.getAttributeValueBytes(c.idAttribute());
      id = raw == null || raw.length == 0 ? null : HexFormat.of().formatHex(raw);
    } else {
      id = e.getAttributeValue(c.idAttribute());
    }
    if (id == null || id.isBlank()) return null;
    String upn = e.getAttributeValue("userPrincipalName");
    String email = e.getAttributeValue("mail") != null ? e.getAttributeValue("mail") : upn;
    String name = e.getAttributeValue("displayName") != null ? e.getAttributeValue("displayName") : e.getAttributeValue("cn");
    return new Person(id.trim(), e.getDN(), email, name, !enabled(e) ? State.DISABLED : inGroup(l, c, e.getDN()) ? State.ACTIVE : State.MISSING);
  }

  private static boolean enabled(Entry e) {
    Integer control = e.getAttributeValueAsInteger("userAccountControl");
    if (control != null && (control & 2) != 0) return false;
    if ("true".equalsIgnoreCase(e.getAttributeValue("nsAccountLock"))) return false;
    // Active Directory : centaines de nanosecondes depuis 1601 ; 0 et le maximum veulent dire « jamais ».
    Long expires = e.getAttributeValueAsLong("accountExpires");
    return expires == null || expires == 0 || expires == Long.MAX_VALUE
        || expires / 10_000 - 11_644_473_600_000L > System.currentTimeMillis();
  }

  private static boolean inGroup(LDAPConnection l, Config c, String dn) throws LDAPException {
    if (c.requiredGroup() == null) return true;
    Filter member = binary(c)
        ? Filter.createExtensibleMatchFilter("member", IN_CHAIN, false, dn)
        : Filter.createORFilter(Filter.createEqualityFilter("member", dn), Filter.createEqualityFilter("uniqueMember", dn));
    try {
      return l.search(c.requiredGroup(), SearchScope.BASE, member, "1.1").getEntryCount() == 1;
    } catch (LDAPException e) {
      if (e.getResultCode() == ResultCode.NO_SUCH_OBJECT) return false;
      throw e;
    }
  }

  private interface Work<T> {
    T run(LDAPConnection l) throws LDAPException;
  }

  /** Premier serveur joignable, connecté avec le compte de lecture. */
  private <T> T with(Config c, Work<T> work) throws Unavailable {
    if (downUntil.getOrDefault(c.connectionId(), 0L) > System.currentTimeMillis()) throw new Unavailable("server", null);
    Semaphore slots = calls.computeIfAbsent(c.connectionId(), k -> new Semaphore(MAX_CALLS));
    if (!slots.tryAcquire()) throw new Unavailable("busy", null);
    try {
      return first(c, work);
    } catch (Unavailable e) {
      if ("server".equals(e.reason)) downUntil.put(c.connectionId(), System.currentTimeMillis() + PAUSE_MS);
      throw e;
    } finally {
      slots.release();
    }
  }

  private <T> T first(Config c, Work<T> work) throws Unavailable {
    Unavailable last = null;
    for (String server : c.servers()) {
      try (LDAPConnection l = open(c, server)) {
        try {
          l.bind(c.bindDn(), c.secret());
        } catch (LDAPException e) {
          log.warn("Annuaire {} : compte de lecture refusé ({})", server, e.getResultCode());
          throw new Unavailable("account", e);
        }
        try {
          return work.run(l);
        } catch (LDAPException e) {
          log.warn("Annuaire {} : recherche refusée ({})", server, e.getResultCode());
          throw new Unavailable(e instanceof GroupMissing ? "group" : "search", e);
        }
      } catch (Unavailable e) {
        last = e;
        // Compte de lecture ou recherche refusés : un autre serveur du même annuaire répondrait pareil.
        if (!Set.of("server", "certificate").contains(e.reason)) throw e;
      }
    }
    throw last == null ? new Unavailable("server", null) : last;
  }

  private LDAPConnection open(Config c, String server) throws Unavailable {
    LDAPConnectionOptions options = new LDAPConnectionOptions();
    options.setConnectTimeoutMillis(TIMEOUT_MS);
    options.setResponseTimeoutMillis(TIMEOUT_MS);
    options.setFollowReferrals(false);
    options.setSSLSocketVerifier(new HostNameSSLSocketVerifier(false));
    LDAPConnection l = null;
    try {
      LDAPURL url = new LDAPURL(server);
      SSLUtil ssl = new SSLUtil(trust(c.caCertificate()));
      if ("ldaps".equals(url.getScheme())) return new LDAPConnection(ssl.createSSLSocketFactory(), options, url.getHost(), url.getPort());
      l = new LDAPConnection(options, url.getHost(), url.getPort());
      var tls = l.processExtendedOperation(new StartTLSExtendedRequest(ssl.createSSLContext()));
      if (tls.getResultCode() != ResultCode.SUCCESS) throw new LDAPException(tls.getResultCode());
      return l;
    } catch (LDAPException | GeneralSecurityException e) {
      if (l != null) l.close();
      log.warn("Serveur d'annuaire {} : {}", server, e.getMessage());
      throw new Unavailable(certificateProblem(e) ? "certificate" : "server", e);
    }
  }

  private static boolean certificateProblem(Throwable e) {
    for (Throwable t = e; t != null; t = t.getCause()) {
      if (t instanceof java.security.cert.CertificateException || t instanceof javax.net.ssl.SSLException) return true;
    }
    String m = String.valueOf(e.getMessage());
    return e instanceof GeneralSecurityException || m.contains("SSL") || m.contains("Hostname verification") || m.contains("certificat");
  }

  /** Autorités du système, ou celle que la société a donnée pour son annuaire interne. */
  private static TrustManager[] trust(String pem) throws GeneralSecurityException {
    TrustManagerFactory factory = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());
    if (pem == null) {
      factory.init((KeyStore) null);
      return factory.getTrustManagers();
    }
    try {
      KeyStore store = KeyStore.getInstance(KeyStore.getDefaultType());
      store.load(null, null);
      int i = 0;
      for (Certificate certificate : certificates(pem)) store.setCertificateEntry("ca-" + i++, certificate);
      factory.init(store);
      return factory.getTrustManagers();
    } catch (java.io.IOException e) {
      throw new GeneralSecurityException(e);
    }
  }

  static List<Certificate> certificates(String pem) throws GeneralSecurityException {
    List<Certificate> all = List.copyOf(CertificateFactory.getInstance("X.509").generateCertificates(new ByteArrayInputStream(pem.getBytes(StandardCharsets.US_ASCII))));
    if (all.isEmpty()) throw new java.security.cert.CertificateException("aucun certificat");
    return all;
  }
}
