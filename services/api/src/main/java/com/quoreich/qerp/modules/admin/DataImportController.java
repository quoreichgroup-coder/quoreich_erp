package com.quoreich.qerp.modules.admin;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.ExactJsonPayload;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Import en masse (jumeau de la fonction import-data du nuage, supabase/functions/import-data/lib.ts) : colonnes
 * importables limitées par entité, champs requis, société et auteur posés par le serveur, insertion sous la RLS
 * de l'utilisateur en une transaction (tout ou rien).
 */
@RestController
@RequestMapping("/api/v1/import")
@Tag(name = "Import", description = "Import en masse de tiers, comptes, articles et factures")
public class DataImportController {

  static final Map<String, List<String>> REQUIRED = Map.of(
      "customers", List.of("name"), "suppliers", List.of("name"), "gl_accounts", List.of("code", "name", "account_type"),
      "ar_invoices", List.of("invoice_number", "customer_id", "due_date", "total"),
      "ap_invoices", List.of("invoice_number", "supplier_id", "due_date", "total"));
  static final Map<String, Set<String>> ALLOWED = Map.of(
      "customers", Set.of("name", "email", "phone", "address", "tax_id", "currency", "payment_terms"),
      "suppliers", Set.of("name", "email", "phone", "address", "tax_id", "currency", "payment_terms"),
      "gl_accounts", Set.of("code", "name", "account_type", "parent_code", "currency", "is_active"),
      "ar_invoices", Set.of("invoice_number", "customer_id", "invoice_date", "due_date", "subtotal", "tax_amount", "total", "currency"),
      "ap_invoices", Set.of("invoice_number", "supplier_id", "invoice_date", "due_date", "subtotal", "tax_amount", "total", "currency"));
  private static final ObjectMapper JSON = new ObjectMapper();
  private static final Map<String, List<String>> NUMERIC_FIELDS = Map.of(
      "ar_invoices", List.of("total", "subtotal", "tax_amount"),
      "ap_invoices", List.of("total", "subtotal", "tax_amount"),
      "customers", List.of("payment_terms"), "suppliers", List.of("payment_terms"));
  private static final Pattern CANONICAL = Pattern.compile("[+-]?[0-9]+(?:\\.[0-9]+)?");
  private static final Pattern FRENCH = Pattern.compile("[+-]?(?:[0-9]+|[0-9]{1,3}(?:[ \u00a0\u202f][0-9]{3})+)(?:,[0-9]+)?");
  private static final Pattern ENGLISH = Pattern.compile("[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\\.[0-9]+)?");
  private static final Pattern OUTER_WHITESPACE = Pattern.compile("^[\\s\\p{Z}\\x{FEFF}]+|[\\s\\p{Z}\\x{FEFF}]+$");
  // numeric(18,2) overflows at 10^16 after rounding ties away from zero.
  private static final BigDecimal FIRST_INVOICE_OVERFLOW = new BigDecimal("9999999999999999.995");

  private static final class RowValidationException extends IllegalArgumentException {
    RowValidationException(String message) {
      super(message);
    }
  }

  private final Sql sql;

  public DataImportController(Sql sql) {
    this.sql = sql;
  }

  private static BigDecimal decimal(Object value, Pattern format, boolean optional) {
    if (value instanceof BigDecimal exact) return exact;
    // ExactJsonPayload reads integer tokens as integer types and decimal tokens as BigDecimal.
    if (value instanceof Number number) return new BigDecimal(number.toString());
    String text = value instanceof String s ? OUTER_WHITESPACE.matcher(s).replaceAll("") : null;
    if (value == null || "".equals(text)) {
      if (optional) return null;
      throw new IllegalArgumentException("Nombre requis");
    }
    if (text == null || !format.matcher(text).matches()) {
      throw new IllegalArgumentException("Format de nombre invalide");
    }
    if (format == FRENCH) text = text.replaceAll("[ \u00a0\u202f]", "").replace(',', '.');
    if (format == ENGLISH) text = text.replace(",", "");
    return new BigDecimal(text);
  }

  private static int paymentTerms(BigDecimal days) {
    if (days == null) return 30;
    try {
      // Preserve the historical Math.round tie toward positive infinity.
      return days.setScale(0, days.signum() < 0 ? RoundingMode.HALF_DOWN : RoundingMode.HALF_UP).intValueExact();
    } catch (ArithmeticException e) {
      throw new IllegalArgumentException("Nombre de jours hors limites");
    }
  }

  private static Map<String, Object> normalize(String entity, Map<String, Object> raw, List<String> required, Pattern format) {
    Set<String> allowed = ALLOWED.get(entity);
    Map<String, Object> r = new LinkedHashMap<>();
    raw.forEach((k, v) -> {
      if (allowed.contains(k)) r.put(k, v);
    });
    boolean invoice = entity.endsWith("_invoices");
    List<String> missing = required.stream().filter(f -> raw.get(f) == null || "".equals(raw.get(f))).toList();
    List<String> errors = new ArrayList<>();
    if (!missing.isEmpty()) errors.add("Champ(s) requis manquant(s) : " + String.join(", ", missing));
    for (String field : NUMERIC_FIELDS.getOrDefault(entity, List.of())) {
      if (missing.contains(field)) continue;
      try {
        BigDecimal amount = decimal(r.get(field), format, !field.equals("total"));
        if (invoice && amount != null && amount.abs().compareTo(FIRST_INVOICE_OVERFLOW) >= 0) {
          throw new IllegalArgumentException("Montant hors capacité de la colonne");
        }
        if (field.equals("payment_terms")) r.put(field, paymentTerms(amount));
        else if (amount == null) r.remove(field);
        else r.put(field, amount);
      } catch (IllegalArgumentException e) {
        errors.add(field + " — " + e.getMessage());
      }
    }
    if (!errors.isEmpty()) throw new RowValidationException(String.join(" ; ", errors));
    if (invoice) r.putIfAbsent("subtotal", r.get("total"));
    return r;
  }

  @PostMapping("/items/{action}")
  @Operation(operationId = "importInventoryCatalogue", summary = "Prévisualiser ou appliquer un lot du catalogue Stocks")
  public JsonNode importItems(@PathVariable String action, @RequestBody ExactJsonPayload body) {
    if (!action.equals("preview") && !action.equals("apply")) throw new ApiRefusal(404, "Action d’import inconnue");
    return sql.call("inventory_import", Map.of("_action", action, "_data", body));
  }

  @PostMapping
  @Transactional
  @Operation(operationId = "importData", summary = "Importer des lignes d'une entité ({ entity, rows, number_format }) : lignes invalides listées, le reste en une transaction")
  public ResponseEntity<JsonNode> importRows(@RequestBody ExactJsonPayload body) {
    Object entityRaw = body.get("entity");
    if ("items".equals(entityRaw)) throw new ApiRefusal(400, "Utilisez l’aperçu de l’import du catalogue pour les articles.");
    if (entityRaw == null || !(body.get("rows") instanceof List<?> rows)) throw new ApiRefusal(400, "Données invalides : entity et rows sont requis");
    String entity = String.valueOf(entityRaw);
    List<String> required = REQUIRED.get(entity);
    if (required == null) throw new ApiRefusal(400, "Entité non prise en charge : " + entity);
    Pattern format = CANONICAL;
    if (body.containsKey("number_format")) {
      Object declared = body.get("number_format");
      if ("fr".equals(declared)) format = FRENCH;
      else if ("en".equals(declared)) format = ENGLISH;
      else throw new ApiRefusal(400, "number_format doit être fr ou en");
    }
    List<Map<String, Object>> errors = new ArrayList<>();
    List<Map<String, Object>> valid = new ArrayList<>();
    int idx = 0;
    for (Object o : rows) {
      idx++;
      if (!(o instanceof Map<?, ?> m)) {
        errors.add(Map.of("row", idx, "message", "Ligne invalide"));
        continue;
      }
      @SuppressWarnings("unchecked")
      Map<String, Object> raw = (Map<String, Object>) m;
      try {
        valid.add(normalize(entity, raw, required, format));
      } catch (RowValidationException e) {
        errors.add(Map.of("row", idx, "message", e.getMessage()));
      }
    }
    Map<String, String> server = entity.endsWith("_invoices") ? Map.of("created_by", "auth.uid()") : Map.of();
    for (Map<String, Object> r : valid) sql.insert(entity, r, ALLOWED.get(entity), server);
    ObjectNode out = JSON.createObjectNode();
    out.put("success", true);
    out.put("entity", entity);
    out.put("total", rows.size());
    out.put("inserted", valid.size());
    out.put("skipped", rows.size() - valid.size());
    out.set("errors", JSON.valueToTree(errors));
    return ResponseEntity.ok(out);
  }
}
