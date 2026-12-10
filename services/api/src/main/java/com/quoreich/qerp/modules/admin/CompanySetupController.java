package com.quoreich.qerp.modules.admin;

import static com.quoreich.qerp.platform.Sql.args;

import com.quoreich.qerp.platform.Sql;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/** Setup always resolves the company and administrator from the authenticated database session. */
@RestController
@RequestMapping("/api/v1/company/setup")
public class CompanySetupController {
  private final Sql sql;

  public CompanySetupController(Sql sql) { this.sql = sql; }

  @GetMapping
  public JsonNode state() { return sql.call("company_setup_state"); }

  @PutMapping("/steps/{step}")
  public JsonNode save(@PathVariable int step, @RequestBody Map<String, Object> values) {
    return sql.call("save_company_setup_step", args("_step", step, "_values", values));
  }

  @PostMapping("/complete")
  public JsonNode complete() { return sql.call("finish_company_setup"); }
}
