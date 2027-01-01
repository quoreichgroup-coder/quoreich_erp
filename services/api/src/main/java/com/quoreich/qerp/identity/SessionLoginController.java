package com.quoreich.qerp.identity;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/** « Se connecter avec Windows » (V750) : la session de l'ordinateur ouvre QERP, sans mot de passe. */
@RestController
@ConditionalOnProperty(name = "qerp.identity.mode", havingValue = "local", matchIfMissing = true)
@Tag(name = "Connexion avec la session de l'ordinateur", description = "Kerberos / SPNEGO, annuaire d'entreprise")
public class SessionLoginController {

  private static final String SCHEME = "Negotiate";

  private final KerberosTickets tickets;
  private final EnterpriseLogin enterprise;
  private final IdentityStore store;
  private final IdentitySettings settings;
  private final AttemptLimiter limiter;
  private final AuthController auth;

  SessionLoginController(KerberosTickets tickets, EnterpriseLogin enterprise, IdentityStore store, IdentitySettings settings, AttemptLimiter limiter, AuthController auth) {
    this.tickets = tickets;
    this.enterprise = enterprise;
    this.store = store;
    this.settings = settings;
    this.limiter = limiter;
    this.auth = auth;
  }

  /**
   * Sans ticket, 401 avec {@code WWW-Authenticate: Negotiate} : le navigateur refait alors l'appel avec le ticket, si l'adresse de QERP est
   * déclarée sur le poste. {@code X-QERP-Login} oblige une page d'un autre site à demander l'autorisation (CORS) : elle ne peut pas ouvrir une
   * session à l'insu de la personne.
   */
  @PostMapping("/auth/v1/session-login")
  @Operation(operationId = "authSessionLogin", summary = "Connexion avec la session Windows ou Linux de l'ordinateur (Negotiate)")
  public ResponseEntity<Object> login(@RequestHeader(name = "X-QERP-Login", required = false) String page,
      @RequestHeader(name = HttpHeaders.AUTHORIZATION, required = false) String authorization, HttpServletRequest request) {
    if (!enterprise.sessionLogin()) return AuthController.refus(HttpStatus.NOT_FOUND, "session_login_unavailable", "Connexion avec la session de l'ordinateur indisponible");
    if (page == null) return AuthController.refus(HttpStatus.BAD_REQUEST, "validation_failed", "En-tête X-QERP-Login manquant");
    if (authorization == null || !authorization.regionMatches(true, 0, SCHEME + " ", 0, SCHEME.length() + 1)) {
      ResponseEntity<Object> r = AuthController.refus(HttpStatus.UNAUTHORIZED, "session_login_no_ticket", "Cet ordinateur n'a pas présenté de session d'entreprise");
      return ResponseEntity.status(r.getStatusCode()).header(HttpHeaders.WWW_AUTHENTICATE, SCHEME).body(r.getBody());
    }
    long wait = limiter.acquire("session:" + AttemptLimiter.source(request.getRemoteAddr()), settings.attemptsPerAddress(), settings.lockMinutes());
    if (wait > 0) return AuthController.tooMany(wait);
    byte[] token;
    try {
      token = Base64.getDecoder().decode(authorization.substring(SCHEME.length() + 1).trim());
    } catch (IllegalArgumentException e) {
      return refused();
    }
    // Poste hors du domaine : Windows propose alors NTLM, que QERP n'accepte pas. 403 et non 401, sinon le navigateur redemande sans fin.
    if (token.length < 8 || new String(token, 0, 7, StandardCharsets.US_ASCII).equals("NTLMSSP")) {
      return AuthController.refus(HttpStatus.FORBIDDEN, "session_login_no_ticket", "Cet ordinateur n'a pas présenté de session d'entreprise");
    }
    KerberosTickets.Accepted ticket = tickets.accept(token);
    if (ticket == null) return refused();
    EnterpriseLogin.Result found = enterprise.session(ticket);
    if (found.status() == EnterpriseLogin.Status.UNAVAILABLE) return AuthController.directoryDown();
    if (found.status() == EnterpriseLogin.Status.NOT_LINKED) {
      return AuthController.refus(HttpStatus.FORBIDDEN, "directory_not_linked", "Votre compte d'entreprise n'est pas encore rattaché à QERP");
    }
    if (found.status() != EnterpriseLogin.Status.OK) return refused();
    IdentityStore.Login l = store.lookup(String.valueOf(store.account(found.userId()).get("email")));
    if (l == null || l.disabled()) return AuthController.refus(HttpStatus.FORBIDDEN, "user_banned", "Compte désactivé : contactez l'administrateur");
    limiter.release("session:" + AttemptLimiter.source(request.getRemoteAddr()));
    ResponseEntity.BodyBuilder ok = ResponseEntity.ok();
    if (ticket.reply() != null) ok.header(HttpHeaders.WWW_AUTHENTICATE, SCHEME + " " + Base64.getEncoder().encodeToString(ticket.reply()));
    return ok.body(auth.ticketSession(l.userId(), l.email(), request));
  }

  private static ResponseEntity<Object> refused() {
    return AuthController.refus(HttpStatus.FORBIDDEN, "session_login_refused", "La session de cet ordinateur n'a pas été acceptée");
  }
}
