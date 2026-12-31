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

/** Double authentification (V701) : son propre compte d'un côté, la règle de la société et les membres de l'autre. */
@RestController
@RequestMapping("/api/v1/identity")
@Tag(name = "Sécurité des accès", description = "Double authentification : compte, règle de la société, membres")
public class AccountSecurityController {

  private static final Set<String> OWN = Set.of("mfa_status", "mfa_generate_recovery_codes", "mfa_use_recovery_code", "mfa_disable");
  private static final Set<String> COMPANY = Set.of("security_settings", "set_mfa_policy", "mfa_admin_reset");

  private final Sql sql;

  public AccountSecurityController(Sql sql) {
    this.sql = sql;
  }

  @PostMapping("/mfa/actions/{function}")
  @Operation(operationId = "runMfaAction", summary = "Second facteur de son propre compte (mfa_status, mfa_generate_recovery_codes, mfa_use_recovery_code, mfa_disable)")
  public JsonNode own(@PathVariable String function, @RequestBody(required = false) Map<String, Object> a) {
    return run(OWN, function, a);
  }

  @PostMapping("/security/actions/{function}")
  @Operation(operationId = "runSecurityAction", summary = "Règle de la société et second facteur d'un membre (security_settings, set_mfa_policy, mfa_admin_reset)")
  public JsonNode company(@PathVariable String function, @RequestBody(required = false) Map<String, Object> a) {
    return run(COMPANY, function, a);
  }

  private JsonNode run(Set<String> allowed, String function, Map<String, Object> a) {
    if (!allowed.contains(function)) throw new ApiRefusal(404, "Opération inconnue : " + function);
    return sql.call(function, a == null ? Map.of() : a);
  }
}
