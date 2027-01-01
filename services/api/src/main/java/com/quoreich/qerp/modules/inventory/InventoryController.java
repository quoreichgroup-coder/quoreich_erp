package com.quoreich.qerp.modules.inventory;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.ExactJsonPayload;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Stocks (lot 4) : articles, entrepôts, emplacements, mouvements (écrits par les pièces et les fonctions — V53),
 * inventoriages et campagnes (V91–V100), clôtures, indicateurs, paramètres. Route d'action limitée à sa liste.
 */
@RestController
@RequestMapping("/api/v1/inventory")
@Tag(name = "Stocks", description = "Articles, entrepôts, mouvements, inventaires, campagnes, clôtures et indicateurs")
public class InventoryController {

  static final Set<String> ACTIONS = Set.of("create_stock_adjustment", "transfer_stock", "close_inventory_period",
      "assign_inventory_role", "inventory_campaign", "inventory_campaign_control", "inventory_campaign_policy", "inventory_campaign_numbering",
      "inventory_campaign_catalog", "inventory_campaign_preview", "inventory_campaign_timeline", "inventory_campaign_save_counts", "inventory_campaign_save_bin_counts", "item_units_save", "item_unit_to_base",
      "create_stock_adjustment_in_unit", "set_stock_accounting_mode", "post_stock_closing_entry", "post_stock_writedown", "save_item_realisable_values", "transfer_stock_in_unit", "stock_reservation",
      "inventory_cycle_policy", "inventory_cycle_prepare", "inventory_cycle_analysis", "inventory_catalog", "inventory_import", "inventory_equipment", "item_abc_classes");
  static final Set<String> ITEM = Set.of("code", "name", "category", "unit", "unit_cost", "selling_price", "reorder_level", "status", "valuation_method", "item_type",
      "default_warehouse_id", "safety_stock", "max_stock", "abc_class", "account_set_id", "category_id", "unit_id", "series_id",
      "external_id", "sales_price_currency", "procurement_mode", "usage_tags");
  static final Set<String> WAREHOUSE = Set.of("code", "name", "address", "is_default", "status", "kind", "purpose", "country",
      "bin_managed", "receiving_bin_id", "site_id");
  /** V372 (ST-31) : sites de la société ; écriture avec inventory.settings (RLS). */
  static final Set<String> SITE = Set.of("code", "name", "country", "city", "address", "active");
  static final Set<String> SETTINGS = Set.of("valuation_method", "negative_stock_allowed", "auto_je_on_movement", "low_stock_alerts_enabled",
      "adjustment_reason_required", "campaign_tolerance_percent", "campaign_tolerance_value", "default_warehouse_id", "campaign_item_scope",
      "campaign_document_prefix", "campaign_document_width", "updated_at", "expired_batch_policy", "availability_check", "backdated_movements",
      "opening_counterpart_account_id", "opening_concordance", "closing_entry_control", "realisable_basis", "realisable_selling_cost_pct",
      "price_variance", "adjustment_reason_from_list", "count_reason_id", "scrap_reason_id",
      "critical_part_alerts_enabled", "future_adjustments", "equipment_stock_control");
  /** V574 : motifs d'ajustement ; écriture avec inventory.settings (RLS), un motif se désactive. */
  static final Set<String> REASON = Set.of("code", "label", "direction", "account_id", "analytic_value_id", "is_active");
  private static final Map<String, String> VIEWS = Map.ofEntries(
      Map.entry("valuation", "SELECT v.*, v.quantity_on_hand::text AS quantity_on_hand_exact,"
          + " v.average_cost::text AS average_cost_exact, v.stock_value::text AS stock_value_exact"
          + " FROM public.stock_valuation_view v ORDER BY v.stock_value DESC"),
      Map.entry("low-stock", "SELECT * FROM public.low_stock_alerts_view ORDER BY gap DESC"),
      Map.entry("slow-moving", "SELECT * FROM public.inventory_slow_moving_view ORDER BY stock_value DESC"),
      Map.entry("variance", "SELECT * FROM public.inventory_variance_view ORDER BY count_date DESC, count_id"),
      Map.entry("valuation-by-category", "SELECT * FROM public.inventory_valuation_by_category_view"),
      Map.entry("turnover", "SELECT * FROM public.inventory_turnover_view"),
      Map.entry("aging", "SELECT * FROM public.stock_aging_view"),
      Map.entry("period-locks", "SELECT id, period, module, closed_at AS locked_at, closed_by AS locked_by FROM public.period_locks"
          + " WHERE module = 'INVENTORY' AND status = 'closed' ORDER BY closed_at DESC, id"));

  private final Sql sql;

  public InventoryController(Sql sql) {
    this.sql = sql;
  }

  @PostMapping("/actions/{function}")
  @Operation(operationId = "runInventoryAction", summary = "Opération de stock (fonction de la liste autorisée, arguments nommés)")
  public JsonNode action(@PathVariable String function, @RequestBody(required = false) ExactJsonPayload a) {
    if (!ACTIONS.contains(function)) throw new ApiRefusal(404, "Opération inconnue : " + function);
    return sql.call(function, a == null ? Map.of() : a);
  }

  // ─── Articles, entrepôts ───

  @GetMapping("/items")
  @Operation(operationId = "listItems", summary = "Articles de la société (tous)")
  public JsonNode items() {
    return sql.list("SELECT i.*, i.unit_cost::text AS unit_cost_exact, i.selling_price::text AS selling_price_exact,"
        + " i.quantity_on_hand::text AS quantity_on_hand_exact, i.average_cost::text AS average_cost_exact,"
        + " i.reorder_level::text AS reorder_level_exact, i.safety_stock::text AS safety_stock_exact, i.max_stock::text AS max_stock_exact"
        + " FROM public.items i ORDER BY i.code, i.id");
  }

  @PostMapping("/items")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createItem", summary = "Créer un article (droit inventory.manage_catalog et code automatique si omis)")
  public JsonNode createItem(@RequestBody ExactJsonPayload body) {
    return saveItem(null, body);
  }

  @PatchMapping("/items/{id}")
  @Operation(operationId = "updateItem", summary = "Modifier un article")
  public JsonNode updateItem(@PathVariable UUID id, @RequestBody ExactJsonPayload body) {
    return saveItem(id, body);
  }

  private JsonNode saveItem(UUID id, Map<String, Object> body) {
    // Keep the historical route's field allowlist; the catalogue owns validation,
    // reference resolution, exact prices, permissions and numbering in both modes.
    Map<String, Object> data = new LinkedHashMap<>(body);
    data.keySet().retainAll(ITEM);
    if (id != null) {
      if (data.isEmpty()) throw new ApiRefusal(422, "Aucun champ article modifiable");
      data.put("id", id);
    }
    return sql.call("inventory_catalog", Map.of("_action", "save_item", "_data", data));
  }

  @GetMapping("/items/{id}/locations")
  @Operation(operationId = "listItemLocations", summary = "Emplacements d'un article par entrepôt")
  public JsonNode locations(@PathVariable UUID id) {
    return sql.list("SELECT l.*, (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = l.warehouse_id) x) AS warehouse"
        + " FROM public.item_locations l WHERE l.item_id = ?::uuid", id.toString());
  }

  /** Référentiel des Stocks : la fiche article le lit sans le module Approvisionnement. */
  @GetMapping("/replenishment-rules")
  @Operation(operationId = "listReplenishmentRules", summary = "Règles de réapprovisionnement par article")
  public JsonNode replenishmentRules() {
    return sql.list("SELECT r.*, (SELECT to_jsonb(x) FROM (SELECT code, name, unit FROM public.items WHERE id = r.item_id) x) AS item,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = r.warehouse_id) x) AS warehouse"
        + " FROM public.item_replenishment_rules r ORDER BY r.created_at, r.id");
  }

  @GetMapping("/warehouses")
  @Operation(operationId = "listWarehouses", summary = "Entrepôts")
  public JsonNode warehouses() {
    return sql.list("SELECT id, code, name, is_default, status, address, kind, purpose, country, bin_managed, receiving_bin_id, site_id"
        + " FROM public.warehouses ORDER BY code, id");
  }

  @PostMapping("/warehouses")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createWarehouse", summary = "Créer un entrepôt")
  public JsonNode createWarehouse(@RequestBody Map<String, Object> body) {
    return sql.insert("warehouses", body, WAREHOUSE);
  }

  @PatchMapping("/warehouses/{id}")
  @Operation(operationId = "updateWarehouse", summary = "Modifier un entrepôt")
  public JsonNode updateWarehouse(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("warehouses", id, body, WAREHOUSE);
  }

  @GetMapping("/sites")
  @Operation(operationId = "listSites", summary = "Sites de la société (V372)")
  public JsonNode sites() {
    return sql.list("SELECT id, code, name, country, city, address, active FROM public.sites ORDER BY code, id");
  }

  @PostMapping("/sites")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createSite", summary = "Créer un site")
  public JsonNode createSite(@RequestBody Map<String, Object> body) {
    return sql.insert("sites", body, SITE);
  }

  @PatchMapping("/sites/{id}")
  @Operation(operationId = "updateSite", summary = "Modifier un site")
  public JsonNode updateSite(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("sites", id, body, SITE);
  }

  @GetMapping("/adjustment-reasons")
  @Operation(operationId = "listStockAdjustmentReasons", summary = "Motifs d'ajustement de stock de la société (V574)")
  public JsonNode adjustmentReasons() {
    return sql.list("SELECT r.*, (SELECT jsonb_build_object('code', a.code, 'name', a.name) FROM public.gl_accounts a WHERE a.id = r.account_id) AS account,"
        + " (SELECT jsonb_build_object('code', v.code, 'name', v.name, 'axis_id', v.axis_id) FROM public.analytic_values v WHERE v.id = r.analytic_value_id) AS section"
        + " FROM public.stock_adjustment_reasons r ORDER BY r.code, r.id");
  }

  @PostMapping("/adjustment-reasons")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createStockAdjustmentReason", summary = "Créer un motif d'ajustement (droit inventory.settings)")
  public JsonNode createAdjustmentReason(@RequestBody Map<String, Object> body) {
    return sql.insert("stock_adjustment_reasons", body, REASON);
  }

  @PatchMapping("/adjustment-reasons/{id}")
  @Operation(operationId = "updateStockAdjustmentReason", summary = "Modifier ou désactiver un motif d'ajustement (droit inventory.settings)")
  public JsonNode updateAdjustmentReason(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("stock_adjustment_reasons", id, body, REASON);
  }

  @GetMapping("/stock-by-site")
  @Operation(operationId = "listStockBySite", summary = "Stock et valeur par site et article (V372)")
  public JsonNode stockBySite() {
    return sql.list("SELECT site_id, item_id, quantity, value, warehouses FROM public.stock_by_site ORDER BY site_id NULLS LAST, item_id");
  }

  // ─── Mouvements ───

  @GetMapping("/movements")
  @Operation(operationId = "listStockMovements", summary = "Mouvements (filtres facultatifs ; all=true : tous, avec la pièce comptable)")
  public JsonNode movements(@RequestParam(required = false) String from, @RequestParam(required = false) String to,
      @RequestParam(required = false) UUID itemId, @RequestParam(required = false) UUID warehouseId, @RequestParam(defaultValue = "false") boolean all) {
    String i = itemId == null ? null : itemId.toString(), w = warehouseId == null ? null : warehouseId.toString();
    return sql.list("SELECT m.*, m.quantity::text AS quantity_exact, m.unit_cost::text AS unit_cost_exact,"
        + " m.total_value::text AS total_value_exact, (SELECT to_jsonb(x) FROM (SELECT name, code, unit FROM public.items WHERE id = m.item_id) x) AS item,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = m.warehouse_id) x) AS warehouse,"
        + " (SELECT to_jsonb(x) FROM (SELECT piece_number FROM public.journal_entries WHERE id = m.journal_entry_id) x) AS entry"
        + " FROM public.stock_movements m WHERE (?::date IS NULL OR m.movement_date >= ?::date) AND (?::date IS NULL OR m.movement_date <= ?::date)"
        + " AND (?::uuid IS NULL OR m.item_id = ?::uuid) AND (?::uuid IS NULL OR m.warehouse_id = ?::uuid)"
        + " ORDER BY m.movement_date DESC, m.created_at DESC, m.id DESC" + (all ? "" : " LIMIT 500"), from, from, to, to, i, i, w, w);
  }

  @GetMapping("/movements/audit")
  @Operation(operationId = "listStockMovementsAudit", summary = "Piste d'audit complète des mouvements (filtres facultatifs)")
  public JsonNode movementsAudit(@RequestParam(required = false) String from, @RequestParam(required = false) String to, @RequestParam(required = false) UUID itemId) {
    String i = itemId == null ? null : itemId.toString();
    return sql.list("SELECT * FROM public.stock_movements_audit_view WHERE (?::date IS NULL OR movement_date >= ?::date) AND (?::date IS NULL OR movement_date <= ?::date)"
        + " AND (?::uuid IS NULL OR item_id = ?::uuid) ORDER BY movement_date DESC, created_at DESC, id DESC", from, from, to, to, i, i);
  }

  // ─── Inventoriages ───

  @GetMapping("/counts")
  @Operation(operationId = "listInventoryCounts", summary = "Inventaires, avec l'entrepôt")
  public JsonNode counts() {
    return sql.list("SELECT c.*, (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = c.warehouse_id) x) AS warehouse"
        + " FROM public.inventory_counts c ORDER BY c.count_date DESC");
  }

  @GetMapping("/counts/{id}/lines")
  @Operation(operationId = "listInventoryCountLines", summary = "Lignes d'un inventaire, avec l'article")
  public JsonNode countLines(@PathVariable UUID id) {
    return sql.list("SELECT l.*, (SELECT to_jsonb(x) FROM (SELECT code, name, unit FROM public.items WHERE id = l.item_id) x) AS item"
        + " FROM public.inventory_count_lines l WHERE l.count_id = ?::uuid", id.toString());
  }

  // ─── Clôtures, journaux, indicateurs ───

  @GetMapping("/period-closes")
  @Operation(operationId = "listInventoryPeriodCloses", summary = "Clôtures de stock (filtres, tri ; toutes les lignes)")
  public JsonNode closes(@RequestParam(defaultValue = "period") String sortKey, @RequestParam(defaultValue = "desc") String sortDir,
      @RequestParam(required = false) String from, @RequestParam(required = false) String to, @RequestParam(required = false) String periodSearch) {
    String key = "closed_at".equals(sortKey) ? "closed_at" : "period";
    String dir = "asc".equalsIgnoreCase(sortDir) ? "ASC" : "DESC";
    String search = periodSearch == null || periodSearch.isBlank() ? null : periodSearch.trim();
    return sql.list("SELECT id, period, closed_at, closed_by, total_value, total_qty, items_count, snapshot FROM public.inventory_period_closes"
        + " WHERE (?::date IS NULL OR closed_at >= ?::date) AND (?::date IS NULL OR closed_at < ?::date + 1) AND (?::text IS NULL OR period ILIKE '%' || ?::text || '%')"
        + " ORDER BY " + key + " " + dir, from, from, to, to, search, search);
  }

  @GetMapping("/role-audit")
  @Operation(operationId = "listInventoryRoleAudit", summary = "Journal des stocks : rôles, clôtures, exports (filtre facultatif par actions)")
  public JsonNode roleAudit(@RequestParam(required = false) String actions, @RequestParam(defaultValue = "500") int limit,
      @RequestParam(defaultValue = "false") boolean all) {
    String a = actions == null || actions.isBlank() ? null : "{" + actions + "}";
    String query = "SELECT * FROM public.inventory_role_audit WHERE (?::text[] IS NULL OR action = ANY (?::text[])) ORDER BY created_at DESC, id DESC";
    return all ? sql.list(query, a, a) : sql.list(query + " LIMIT ?", a, a, Math.min(Math.max(limit, 1), 1000));
  }

  @PostMapping("/role-audit")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "logInventoryEvent", summary = "Tracer un export ou une tentative de clôture (journal des stocks)")
  public JsonNode log(@RequestBody Map<String, Object> body) {
    Map<String, Object> b = new LinkedHashMap<>(body);
    String action = String.valueOf(b.get("action"));
    if (!Set.of("export_csv", "export_pdf", "export_aborted", "export_failed", "period_close_attempt", "period_close_failed").contains(action)) {
      throw new ApiRefusal(422, "Événement non traçable : " + action);
    }
    return sql.insert("inventory_role_audit", b, Set.of("role", "action", "comment"), Map.of("performed_by", "auth.uid()", "target_user_id", "auth.uid()"));
  }

  @GetMapping("/views/{view}")
  @Operation(operationId = "readInventoryView", summary = "Vues des stocks : valorisation, alertes, rotation, ancienneté, écarts, verrous")
  public JsonNode view(@PathVariable String view) {
    String q = VIEWS.get(view);
    if (q != null) return sql.list(q);
    if (view.equals("kpis")) return sql.one("SELECT * FROM public.inventory_kpis_view");
    throw new ApiRefusal(404, "Vue inconnue : " + view);
  }

  @GetMapping("/accounting/reconciliation")
  @Operation(operationId = "getStockAccountReconciliation", summary = "Concordance du stock et du grand livre, compte par compte, à une date")
  public JsonNode accountReconciliation(@RequestParam(required = false) String asOf) {
    return sql.list("SELECT * FROM public.stock_account_reconciliation(COALESCE(?::date, CURRENT_DATE))", asOf);
  }

  @GetMapping("/accounting/mode-preview")
  @Operation(operationId = "previewStockAccountingMode", summary = "Écriture de régularisation d'un changement de régime d'inventaire (rien n'est enregistré)")
  public JsonNode accountingModePreview(@RequestParam boolean permanent, @RequestParam(required = false) String date) {
    return sql.one("SELECT public.preview_stock_accounting_mode(?::boolean, ?::date) AS preview", permanent, date);
  }

  @GetMapping("/accounting/closing-preview")
  @Operation(operationId = "previewStockClosingEntry", summary = "Écriture de clôture du stock en inventaire intermittent (rien n'est enregistré)")
  public JsonNode closingPreview(@RequestParam String period) {
    return sql.one("SELECT public.preview_stock_closing_entry(?) AS preview", period);
  }

  @GetMapping("/accounting/writedown-preview")
  @Operation(operationId = "previewStockWritedown", summary = "Dépréciation des stocks par article à une clôture (rien n'est enregistré)")
  public JsonNode writedownPreview(@RequestParam String period) {
    return sql.one("SELECT public.preview_stock_writedown(?) AS preview", period);
  }

  // ─── Reprise du stock de départ (V571) ───

  @GetMapping("/opening-batches")
  @Operation(operationId = "listStockOpeningBatches", summary = "Lots de reprise du stock de départ")
  public JsonNode openingBatches() {
    return sql.list("SELECT b.*, (SELECT g.code || ' ' || g.name FROM public.gl_accounts g WHERE g.id = b.counterpart_account_id) AS counterpart"
        + " FROM public.stock_opening_batches b ORDER BY b.created_at DESC");
  }

  @GetMapping("/opening-batches/gl-date")
  @Operation(operationId = "getStockOpeningGlDate", summary = "Date des soldes repris au grand livre, pour proposer la date de reprise du stock")
  public JsonNode openingGlDate() {
    return sql.call("gl_opening_reference", Map.of());
  }

  @GetMapping("/opening-batches/{id}/lines")
  @Operation(operationId = "listStockOpeningLines", summary = "Lignes d'un lot de reprise du stock")
  public JsonNode openingLines(@PathVariable UUID id) {
    return sql.list("SELECT m.id, m.quantity, m.unit_cost, m.total_value, i.code AS item_code, i.name AS item_name, i.unit, w.code AS warehouse_code,"
        + " (SELECT k.batch_number FROM public.stock_batches k WHERE k.id = m.batch_id) AS batch_number,"
        + " (SELECT z.code FROM public.warehouse_bins z WHERE z.id = m.bin_id) AS bin_code, m.serial_numbers"
        + " FROM public.stock_movements m JOIN public.items i ON i.id = m.item_id LEFT JOIN public.warehouses w ON w.id = m.warehouse_id"
        + " WHERE m.reference_type = 'stock_opening' AND m.reference_id = ?::uuid AND m.quantity > 0 ORDER BY m.posting_seq", id.toString());
  }

  @PostMapping("/opening-batches/preview")
  @Operation(operationId = "previewStockOpening", summary = "Contrôler un fichier de stock de départ sans rien enregistrer")
  public JsonNode previewOpening(@RequestBody ExactJsonPayload b) {
    return sql.call("preview_stock_opening", openingArguments(b));
  }

  @PostMapping("/opening-batches")
  @Operation(operationId = "importStockOpening", summary = "Reprendre le stock de départ : tout ou rien, jamais au résultat (droit inventory.opening_import)")
  public JsonNode importOpening(@RequestBody ExactJsonPayload b) {
    return sql.call("import_stock_opening", openingArguments(b));
  }

  @PostMapping("/opening-batches/{id}/cancel")
  @Operation(operationId = "cancelStockOpeningBatch", summary = "Annuler un lot de reprise du stock (motif obligatoire)")
  public JsonNode cancelOpening(@PathVariable UUID id, @RequestBody ExactJsonPayload b) {
    return sql.call("cancel_stock_opening_batch", Sql.args("_batch_id", id, "_reason", b.get("reason")));
  }

  private static Map<String, Object> openingArguments(Map<String, Object> b) {
    return Sql.args("_cutoff", b.get("cutoff_date"), "_file_name", b.get("file_name"), "_rows", b.get("rows"));
  }

  @GetMapping("/settings")
  @Operation(operationId = "getInventorySettings", summary = "Paramètres des stocks")
  public JsonNode settings() {
    return sql.one("SELECT * FROM public.inventory_settings WHERE tenant_id = public.get_user_tenant_id(auth.uid())");
  }

  @PutMapping("/settings")
  @Operation(operationId = "saveInventorySettings", summary = "Enregistrer les paramètres des stocks (droit inventory.settings)")
  public JsonNode saveSettings(@RequestBody Map<String, Object> body) {
    Map<String, Object> b = new LinkedHashMap<>(body);
    b.put("updated_at", java.time.OffsetDateTime.now().toString());
    return sql.upsert("inventory_settings", b, SETTINGS, List.of("tenant_id"));
  }
}
