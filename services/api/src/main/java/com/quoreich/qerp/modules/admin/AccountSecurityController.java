package com.quoreich.qerp.modules.admin;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.Map;
import java.util.Set;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/** Double authentification (V701), appareils, inactivité et journal (V702) : son propre compte d'un côté, la société et ses membres de l'autre. */
@RestController
@RequestMapping("/api/v1/identity")
@Tag(name = "Sécurité des accès", description = "Double authentification, appareils, membres désactivés, inactivité, journal")
public class AccountSecurityController {

  private static final Set<String> OWN = Set.of("mfa_status", "mfa_generate_recovery_codes", "mfa_use_recovery_code", "mfa_disable",
      "session_touch", "account_sessions", "account_close_sessions", "sso_own", "passkey_status", "passkey_rename", "passkey_remove");
  private static final Set<String> COMPANY = Set.of("enterprise_connections", "enterprise_connection_create", "enterprise_connection_delete", "enterprise_connection_enable", "enterprise_members",
      "security_settings", "set_mfa_policy", "mfa_admin_reset", "set_idle_timeout", "set_security_alerts", "set_passkey_policy",
      "member_suspend", "member_reactivate", "member_close_sessions", "security_log");

  private final Sql sql;

  public AccountSecurityController(Sql sql) {
    this.sql = sql;
  }

  @PostMapping("/mfa/actions/{function}")
  @Operation(operationId = "runMfaAction", summary = "Son propre compte : second facteur (mfa_status, mfa_generate_recovery_codes, mfa_use_recovery_code, mfa_disable), activité et appareils (session_touch, account_sessions, account_close_sessions), connexions d'entreprise proposées (sso_own), clés d'accès (passkey_status, passkey_rename, passkey_remove)")
  public JsonNode own(@PathVariable String function, @RequestBody(required = false) Map<String, Object> a) {
    return run(OWN, function, a);
  }

  @PostMapping("/security/actions/{function}")
  @Operation(operationId = "runSecurityAction", summary = "Société : réglages (security_settings, set_mfa_policy, set_idle_timeout, set_security_alerts), membres (mfa_admin_reset, member_suspend, member_reactivate, member_close_sessions), journal (security_log), connexions d'entreprise (enterprise_connections, enterprise_connection_create, enterprise_connection_delete, enterprise_connection_enable, enterprise_members)")
  public JsonNode company(@PathVariable String function, @RequestBody(required = false) Map<String, Object> a) {
    return run(COMPANY, function, a);
  }

  private JsonNode run(Set<String> allowed, String function, Map<String, Object> a) {
    if (!allowed.contains(function)) throw new ApiRefusal(404, "Opération inconnue : " + function);
    return sql.call(function, a == null ? Map.of() : a);
  }
}
