package com.quoreich.qerp.authorization;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import com.quoreich.qerp.platform.Sql;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import org.springframework.web.util.UriUtils;

/** Reads current database permissions before entering a module, including for GET requests. */
@Configuration(proxyBeanMethods = false)
public class ModuleAccessConfiguration implements WebMvcConfigurer {
  private final ModuleAccessPolicy policy;
  private final AuthorizationQuery authorizations;
  private final Sql sql;

  public ModuleAccessConfiguration(ModuleAccessPolicy policy, AuthorizationQuery authorizations, Sql sql) {
    this.policy = policy;
    this.authorizations = authorizations;
    this.sql = sql;
  }

  @Override
  public void addInterceptors(InterceptorRegistry registry) {
    registry.addInterceptor(new HandlerInterceptor() {
      @Override
      public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) throws Exception {
        // Use the matched server pattern, so encoded path segments cannot evade a namespace check.
        Object matched = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        String pattern = matched == null ? request.getRequestURI() : matched.toString();
        String path = pattern;
        Object variables = request.getAttribute(HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE);
        if (variables instanceof Map<?, ?> values) {
          for (var entry : values.entrySet()) {
            path = path.replace("{" + entry.getKey() + "}", UriUtils.encodePathSegment(String.valueOf(entry.getValue()), StandardCharsets.UTF_8));
          }
        }
        var rules = policy.forApi(path, pattern, request.getMethod());
        Map<String, Boolean> active = new HashMap<>();
        final String resolvedPath = path;
        if (rules.isEmpty()) {
          // Bootstrap metadata has its own existing checks. Shared business endpoints still need activation.
          var modules = fallbackModules(path, request.getMethod());
          if (modules.isEmpty() || modules.stream().anyMatch(module -> active(module, active))) return true;
        } else {
          MyAccessView access = authorizations.me();
          if (rules.stream().anyMatch(rule -> policy.allows(rule, access.roles(), access.permissions())
              && modulesForRule(rule, resolvedPath, request.getMethod()).stream().anyMatch(module -> active(module, active)))) return true;
        }
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setContentType("application/json");
        response.setCharacterEncoding("UTF-8");
        response.getWriter().write("{\"error\":\"Accès refusé à ce module dans la société courante\"}");
        return false;
      }
    }).addPathPatterns("/api/v1/**");
  }

  private boolean active(String module, Map<String, Boolean> cache) {
    return cache.computeIfAbsent(module, key -> Boolean.TRUE.equals(sql.value(Boolean.class,
        "SELECT public.company_module_active(?)", key)));
  }

  private static List<String> modulesForRule(ModuleAccessPolicy.Rule rule, String path, String method) {
    if (coreDocumentMetadata(path, method)) return List.of("Admin");
    if (method.equals("GET") && (path.equals("/api/v1/customers") || path.equals("/api/v1/customers/account-sets"))) {
      return List.of("AR", "Sales", "CRM");
    }
    if (path.startsWith("/api/v1/admin/workflow-rules")) return List.of("AP", "Procurement");
    if (!rule.permissions().isEmpty()) {
      return rule.permissions().stream().map(ModuleAccessConfiguration::permissionModule).distinct().toList();
    }
    var modules = fallbackModules(path, method);
    return modules.isEmpty() ? List.of("Admin") : modules;
  }

  private static String permissionModule(String permission) {
    return switch (permission.split("\\.", 2)[0]) {
      case "accounting", "periods", "currency" -> "GL";
      case "ar", "customers" -> "AR";
      case "ap", "suppliers" -> "AP";
      case "assets" -> "FixedAssets";
      case "treasury" -> "Treasury";
      case "budget" -> "Budget";
      case "projects" -> "ProjectAccounting";
      case "risk", "risks" -> "RiskManagement";
      case "compliance" -> "Compliance";
      case "inventory" -> "Inventory";
      case "maintenance" -> "Maintenance";
      case "downtime" -> "Downtime";
      case "procurement" -> "Procurement";
      case "sales" -> "Sales";
      case "expenses" -> "Expenses";
      case "hr" -> "HR";
      case "crm" -> "CRM";
      case "reports" -> "Reporting";
      default -> "Admin";
    };
  }

  private static List<String> fallbackModules(String path, String method) {
    if (coreDocumentMetadata(path, method)) return List.of("Admin");
    if (path.startsWith("/api/v1/pilotage") || path.startsWith("/api/v1/reports") || path.startsWith("/api/v1/ai")) return List.of("Reporting");
    if (path.startsWith("/api/v1/import")) return List.of("GL", "Procurement");
    if (path.startsWith("/api/v1/fiscal-calendar") || path.startsWith("/api/v1/exchange-rates")
        || path.startsWith("/api/v1/currency-settings") || path.startsWith("/api/v1/fx-revaluation")) return List.of("GL");
    if (path.startsWith("/api/v1/document-editions")) return List.of("AR", "Procurement");
    if (path.startsWith("/api/v1/document-analytics") || path.startsWith("/api/v1/line-analytics")) return List.of("GL");
    if (path.startsWith("/api/v1/approval-thresholds/")) {
      return List.of(path.contains("/procurement") ? "Procurement" : path.contains("/expense") ? "Expenses" : "AP");
    }
    if (path.startsWith("/api/v1/attachments")) return List.of("GL", "CRM", "Downtime");
    return List.of();
  }

  private static boolean coreDocumentMetadata(String path, String method) {
    return path.equals("/api/v1/attachments/settings") || path.equals("/api/v1/attachments/categories")
        || (method.equals("PATCH") && path.matches("/api/v1/attachments/categories/[^/]+"))
        || path.equals("/api/v1/document-templates") || path.equals("/api/v1/document-templates/purchase-orders/defaults")
        || path.matches("/api/v1/document-templates/[^/]+/(publish|default)");
  }
}
