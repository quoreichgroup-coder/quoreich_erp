package com.quoreich.qerp.identity;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Component;

/** Connexion par l'annuaire de l'entreprise (V740) : qui est cette personne, et quel compte QERP est le sien. */
@Component
class EnterpriseLogin {

  private static final Logger log = LoggerFactory.getLogger(EnterpriseLogin.class);

  /** {@code UNAVAILABLE_SILENT} : rien n'a été vérifié, mais le dire révélerait que l'adresse est connue (plusieurs sociétés). */
  enum Status { OK, REFUSED, NOT_LINKED, UNAVAILABLE, UNAVAILABLE_SILENT }

  /** {@code userId} : présent si le compte est connu, même quand le mot de passe est refusé. */
  record Result(Status status, UUID userId) {}

  private final IdentityStore store;
  private final IdentitySettings settings;
  private final LdapDirectory ldap;
  private final AttemptLimiter limiter;
  private final KerberosTickets tickets;
  private volatile byte[] key;

  EnterpriseLogin(IdentityStore store, IdentitySettings settings, LdapDirectory ldap, AttemptLimiter limiter, KerberosTickets tickets) {
    this.store = store;
    this.settings = settings;
    this.ldap = ldap;
    this.limiter = limiter;
    this.tickets = tickets;
  }

  /** L'exploitant a autorisé au moins un serveur d'annuaire. */
  boolean available() {
    return !settings.ldapHosts().isEmpty();
  }

  /** L'écran de connexion peut accepter un nom d'utilisateur : voir {@link #login}. */
  boolean byName() {
    return available() && store.singleCompany() && !store.ldapConnections(null).isEmpty();
  }

  /** « Se connecter avec Windows » : clé du service installée, et au moins un annuaire actif qui l'accepte. */
  boolean sessionLogin() {
    return available() && tickets.available() && !store.enterpriseRealms().isEmpty();
  }

  /**
   * Personne prouvée par le ticket de sa session. Elle est relue dans l'annuaire de ce domaine : un départ s'applique aussitôt, et c'est son
   * identifiant permanent, pas son nom, qui désigne le compte QERP.
   */
  Result session(KerberosTickets.Accepted ticket) {
    String realm = ticket.realm();
    Map<UUID, String> realms = store.enterpriseRealms();
    List<LdapDirectory.Config> all = active();
    boolean alone = oneDirectoryCompany(all);
    boolean single = store.singleCompany();
    boolean unavailable = false;
    boolean unlinked = false;
    UUID found = null;
    for (LdapDirectory.Config c : all) {
      if (!realm.equalsIgnoreCase(realms.get(c.connectionId())) || !realmAllowed(c.companyId(), alone, realm)) continue;
      try {
        LdapDirectory.Person p = ldap.findSession(c, ticket);
        if (p == null || !p.active()) continue;
        UUID user = store.enterpriseUser(c.connectionId(), p.externalId());
        // Le filtre de la société peut réserver QERP à un service : il décide aussi des comptes créés d'un clic.
        if (user == null && single && c.autoCreate()) {
          LdapDirectory.Person allowed = ldap.find(c, ticket.name());
          if (allowed != null && allowed.externalId().equals(p.externalId())) user = create(c, p);
        }
        if (user == null) {
          unlinked = true;
          continue;
        }
        // Deux sociétés sur le même domaine, et un compte dans chacune : on ne choisit pas à sa place.
        if (found != null && !found.equals(user)) return new Result(Status.REFUSED, null);
        store.enterpriseChecked(c.connectionId(), p.externalId(), true);
        found = user;
      } catch (LdapDirectory.Unavailable e) {
        log.warn("Annuaire {} indisponible ({})", c.connectionId(), e.reason);
        unavailable = true;
      }
    }
    return new Result(found != null ? Status.OK : unlinked ? Status.NOT_LINKED : unavailable ? Status.UNAVAILABLE : Status.REFUSED, found);
  }

  boolean realmAllowed(UUID company, boolean single, String realm) {
    return settings.kerberosRealms().stream().anyMatch(r -> r.name().equalsIgnoreCase(realm) && r.allows(company, single));
  }

  private synchronized byte[] key() {
    if (key == null) key = Totp.loadOrCreateKey(settings.mfaKeyFile());
    return key;
  }

  String seal(UUID connection, String secret) {
    return Totp.encrypt(key(), connection, secret.getBytes(StandardCharsets.UTF_8));
  }

  String unseal(UUID connection, String sealed) {
    return new String(Totp.decrypt(key(), connection, sealed), StandardCharsets.UTF_8);
  }

  /** Secret déchiffré, et seulement les serveurs encore autorisés pour cette société. */
  private LdapDirectory.Config open(LdapDirectory.Config c, boolean single) {
    return new LdapDirectory.Config(c.connectionId(), c.companyId(), c.label(), c.servers().stream().filter(s -> ldap.refusedServer(c.companyId(), single, s) == null).toList(),
        c.baseDn(), c.bindDn(), unseal(c.connectionId(), c.secret()),
        c.userFilter(), c.idAttribute(), c.requiredGroup(), c.caCertificate(), c.autoCreate(), c.version());
  }

  /**
   * Un serveur sans société désignée reste utilisable tant qu'une seule société a un annuaire : l'arrivée d'une autre société ne doit pas
   * fermer la première. En enregistrer un nouveau est alors refusé (voir le réglage).
   */
  private static boolean oneDirectoryCompany(List<LdapDirectory.Config> rows) {
    return rows.stream().map(LdapDirectory.Config::companyId).distinct().count() <= 1;
  }

  /** Connexions actives ; une connexion illisible (clé changée) n'empêche pas les autres. */
  private List<LdapDirectory.Config> active() {
    List<LdapDirectory.Config> all = new ArrayList<>();
    if (available()) {
      List<LdapDirectory.Config> rows = store.ldapConnections(null);
      boolean alone = oneDirectoryCompany(rows);
      for (LdapDirectory.Config c : rows) {
        try {
          all.add(open(c, alone));
        } catch (RuntimeException e) {
          log.error("Annuaire {} : réglages illisibles, ressaisissez le mot de passe du compte de lecture", c.connectionId(), e);
        }
      }
    }
    return all;
  }

  LdapDirectory.Config one(UUID connection) {
    List<LdapDirectory.Config> rows = store.ldapConnections(connection);
    if (rows.isEmpty()) return null;
    List<LdapDirectory.Config> all = new ArrayList<>(store.ldapConnections(null));
    all.add(rows.getFirst());
    return open(rows.getFirst(), oneDirectoryCompany(all));
  }

  /**
   * Identifiant et mot de passe de l'annuaire.
   *
   * <p>Un mot de passe ne part que vers l'annuaire de la société de la personne. Compte QERP connu ({@code known}) : celui de sa société, et
   * son identité rattachée s'il en a une, jamais une ressemblance d'adresse. Identifiant inconnu : seulement si une seule société utilise cette
   * installation, sinon on ne saurait pas à qui le confier. {@code locked} : le compte est verrouillé, rien ne part non plus.
   */
  Result login(IdentityStore.Login known, boolean locked, String identifier, String password) {
    boolean single = store.singleCompany();
    List<LdapDirectory.Config> all = active();
    if (all.isEmpty()) return new Result(Status.REFUSED, null);
    List<IdentityStore.EnterpriseIdentity> own = known == null ? List.of() : store.ldapIdentities(known.userId());
    UUID company = known == null ? null : store.companyOf(known.userId());
    List<LdapDirectory.Config> chosen = locked ? List.of()
        : !own.isEmpty() ? all.stream().filter(c -> identity(own, c) != null).toList()
        : known != null ? all.stream().filter(c -> c.companyId().equals(company)).toList()
        : single ? all : List.of();
    if (chosen.isEmpty()) {
      ldap.decoy(all.getFirst());
      return new Result(Status.REFUSED, known == null ? null : known.userId());
    }
    boolean unavailable = false;
    boolean unlinked = false;
    UUID seen = known == null ? null : known.userId();
    for (LdapDirectory.Config c : chosen) {
      try {
        String mine = identity(own, c);
        LdapDirectory.Person p = mine != null ? ldap.findById(c, mine) : ldap.find(c, identifier);
        UUID user = mine != null ? known.userId() : known != null || p == null ? null : store.enterpriseUser(c.connectionId(), p.externalId());
        if (user != null) seen = user;
        // Toujours une vérification, même sans personne trouvée : la durée ne dit pas qui existe.
        if (!proves(c, p, password)) continue;
        if (user == null && known == null && c.autoCreate()) user = create(c, p);
        if (user == null) {
          unlinked = true;
          continue;
        }
        store.enterpriseChecked(c.connectionId(), p.externalId(), true);
        return new Result(Status.OK, user);
      } catch (LdapDirectory.Unavailable e) {
        log.warn("Annuaire {} indisponible ({})", c.connectionId(), e.reason);
        unavailable = true;
      } catch (DataIntegrityViolationException | IllegalArgumentException e) {
        log.error("Annuaire {} : identité illisible", c.connectionId(), e);
        unavailable = true;
      }
    }
    return new Result(unlinked ? Status.NOT_LINKED : unavailable ? single ? Status.UNAVAILABLE : Status.UNAVAILABLE_SILENT : Status.REFUSED, seen);
  }

  private static String identity(List<IdentityStore.EnterpriseIdentity> own, LdapDirectory.Config c) {
    return own.stream().filter(i -> i.connectionId().equals(c.connectionId())).map(IdentityStore.EnterpriseIdentity::externalId).findFirst().orElse(null);
  }

  /**
   * Mot de passe accepté pour une personne active. Le nombre d'essais transmis à l'annuaire est limité par personne, quelle que soit l'adresse
   * d'où ils viennent : QERP ne doit pas servir à verrouiller des comptes Windows.
   */
  private boolean proves(LdapDirectory.Config c, LdapDirectory.Person p, String password) throws LdapDirectory.Unavailable {
    String attempts = p == null ? null : "annuaire:" + c.connectionId() + ":" + p.externalId();
    boolean eligible = p != null && p.active() && limiter.acquireSliding(attempts, settings.directoryAttempts(), settings.directoryAttemptMinutes()) == 0;
    try {
      boolean ok = ldap.accepts(c, eligible ? p : null, password);
      if (ok) limiter.reset(attempts);
      return ok;
    } catch (LdapDirectory.Unavailable e) {
      // Rien n'a été vérifié : l'essai ne compte pas.
      if (eligible) limiter.release(attempts);
      throw e;
    }
  }

  /** Adresse utilisable pour un nouveau compte. */
  static boolean usable(String email) {
    return email != null && email.trim().matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+");
  }

  private UUID create(LdapDirectory.Config c, LdapDirectory.Person p) {
    if (!usable(p.email())) return null;
    UUID id = UUID.randomUUID();
    try {
      store.enterpriseProvision(c.connectionId(), p.externalId(), id, p.email().trim().toLowerCase(), p.name(), c.version());
      return id;
    } catch (DataIntegrityViolationException e) {
      // Adresse déjà prise par un compte QERP : son titulaire le rattache lui-même. Ou deux premières connexions au même instant.
      return store.enterpriseUser(c.connectionId(), p.externalId());
    }
  }

  /** Annuaire et personne prouvés, pour un rattachement ; {@code null} si le mot de passe est refusé. */
  record Proof(LdapDirectory.Config config, LdapDirectory.Person person) {}

  Proof prove(UUID connection, String identifier, String password) throws LdapDirectory.Unavailable {
    LdapDirectory.Config c = active().stream().filter(x -> x.connectionId().equals(connection)).findFirst().orElse(null);
    if (c == null) return null;
    LdapDirectory.Person p = ldap.find(c, identifier);
    return proves(c, p, password) ? new Proof(c, p) : null;
  }

  /**
   * Départs : chaque personne rattachée est relue dans l'annuaire ; désactivée ou absente, elle perd l'accès à QERP. Un annuaire injoignable
   * ne change rien, et un annuaire en erreur n'arrête pas le contrôle des autres. Renvoie le nombre de personnes contrôlées.
   */
  int checkMembers() {
    int checked = 0;
    for (LdapDirectory.Config c : active()) {
      try {
        checked += checkMembers(c);
      } catch (LdapDirectory.Unavailable e) {
        log.warn("Contrôle des membres de l'annuaire {} impossible ({})", c.connectionId(), e.reason);
      } catch (RuntimeException e) {
        log.error("Contrôle des membres de l'annuaire {} interrompu", c.connectionId(), e);
      }
    }
    return checked;
  }

  private int checkMembers(LdapDirectory.Config c) throws LdapDirectory.Unavailable {
    Map<String, Boolean> blocked = store.enterpriseToCheck(c.connectionId(), 5000);
    if (blocked.isEmpty()) return 0;
    Map<String, LdapDirectory.State> states = ldap.checkAll(c, List.copyOf(blocked.keySet()));
    long expected = states.keySet().stream().filter(id -> !blocked.get(id)).count();
    long missing = states.entrySet().stream().filter(e -> !blocked.get(e.getKey()) && e.getValue() == LdapDirectory.State.MISSING).count();
    // Plus de la moitié introuvable d'un coup : un réglage, un groupe ou un droit de lecture a changé, pas l'effectif. Les administrateurs
    // sont prévenus et rien n'est coupé ; un compte désactivé dans l'annuaire, lui, est un fait et s'applique toujours.
    boolean suspicious = missing * 2 > expected;
    if (suspicious) store.enterpriseAlert(c.connectionId(), "missing");
    states.forEach((id, state) -> {
      if (state != LdapDirectory.State.MISSING || !suspicious || blocked.get(id)) store.enterpriseChecked(c.connectionId(), id, state == LdapDirectory.State.ACTIVE);
    });
    return states.size();
  }
}
