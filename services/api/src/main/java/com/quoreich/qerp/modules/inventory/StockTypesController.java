package com.quoreich.qerp.modules.inventory;

import static com.quoreich.qerp.platform.Sql.args;

import com.quoreich.qerp.platform.Sql;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Types de stock (V346, STK-LOT étape 3) : stock libre, en contrôle qualité et bloqué par article et dépôt ;
 * changements de type et mises au rebut, par les fonctions de la base (droit inventory.stock_status).
 */
@RestController
@RequestMapping("/api/v1/inventory")
public class StockTypesController {
  private final Sql sql;

  public StockTypesController(Sql sql) { this.sql = sql; }

  /** Une ligne par article et dépôt ayant du stock ou une part restreinte. */
  @GetMapping("/stock-types")
  public JsonNode stockTypes() {
    return sql.list("SELECT l.item_id, l.warehouse_id, l.quantity_on_hand::text AS on_hand,"
        + " coalesce(t.quality_qty, 0)::text AS quality_qty, coalesce(t.blocked_qty, 0)::text AS blocked_qty,"
        + " (l.quantity_on_hand - coalesce(t.quality_qty, 0) - coalesce(t.blocked_qty, 0))::text AS unrestricted_qty,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name, unit FROM public.items WHERE id = l.item_id) x) AS item,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = l.warehouse_id) x) AS warehouse"
        + " FROM public.item_locations l LEFT JOIN public.item_stock_types t"
        + " ON t.tenant_id = l.tenant_id AND t.item_id = l.item_id AND t.warehouse_id = l.warehouse_id"
        + " WHERE l.quantity_on_hand <> 0 OR coalesce(t.quality_qty, 0) + coalesce(t.blocked_qty, 0) <> 0"
        + " ORDER BY coalesce(t.quality_qty, 0) + coalesce(t.blocked_qty, 0) DESC, l.item_id, l.warehouse_id");
  }

  @GetMapping("/stock-type-postings")
  public JsonNode postings() {
    return sql.list("SELECT p.*, p.quantity::text AS quantity,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.items WHERE id = p.item_id) x) AS item,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = p.warehouse_id) x) AS warehouse"
        + " FROM public.stock_type_postings p ORDER BY p.created_at DESC LIMIT 500");
  }

  /** Changement de type ; vers « scrapped » = mise au rebut d'un stock en contrôle ou bloqué. */
  @PostMapping("/stock-type-postings")
  public JsonNode post(@RequestBody Map<String, Object> b) {
    if ("scrapped".equals(b.get("to_type"))) {
      return sql.call("scrap_restricted_stock", args("_item", b.get("item_id"), "_warehouse", b.get("warehouse_id"),
          "_quantity", b.get("quantity"), "_from", b.get("from_type"), "_reason", b.get("reason"),
          "_batch_id", b.get("batch_id"), "_serial_numbers", b.get("serial_numbers")));
    }
    return sql.call("change_stock_type", args("_item", b.get("item_id"), "_warehouse", b.get("warehouse_id"),
        "_quantity", b.get("quantity"), "_from", b.get("from_type"), "_to", b.get("to_type"), "_reason", b.get("reason")));
  }

  /** Unités alternatives d'un article (V348) avec le code de l'unité. */
  @GetMapping("/item-units")
  public JsonNode itemUnits(@org.springframework.web.bind.annotation.RequestParam java.util.UUID itemId) {
    return sql.list("SELECT u.*, u.numerator::text AS numerator, u.denominator::text AS denominator,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name, precision FROM public.inventory_units WHERE id = u.unit_id) x) AS unit"
        + " FROM public.item_units u WHERE u.item_id = ?::uuid ORDER BY u.numerator / u.denominator", itemId.toString());
  }

  /** Réservations manuelles (V349), ouvertes d'abord. */
  @GetMapping("/reservations")
  public JsonNode reservations() {
    return sql.list("SELECT r.*, r.quantity::text AS quantity, r.issued_quantity::text AS issued_quantity,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name, unit FROM public.items WHERE id = r.item_id) x) AS item,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = r.warehouse_id) x) AS warehouse"
        + " FROM public.stock_reservations r ORDER BY (r.status = 'open') DESC, r.needed_date, r.created_at DESC");
  }

  /** Alertes du contrôle de disponibilité en mode « avertir » (V349). */
  @GetMapping("/availability-warnings")
  public JsonNode availabilityWarnings() {
    return sql.list("SELECT w.*, w.free_quantity::text AS free_quantity, w.reserved_quantity::text AS reserved_quantity,"
        + " w.shortfall::text AS shortfall,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name, unit FROM public.items WHERE id = w.item_id) x) AS item,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = w.warehouse_id) x) AS warehouse"
        + " FROM public.stock_availability_warnings w ORDER BY w.created_at DESC LIMIT 500");
  }
}
