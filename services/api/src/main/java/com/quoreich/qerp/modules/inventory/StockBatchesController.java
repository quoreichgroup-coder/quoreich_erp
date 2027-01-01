package com.quoreich.qerp.modules.inventory;

import com.quoreich.qerp.platform.Sql;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Lots (V343, STK-LOT étape 1) : liste des lots avec leur stock, création à l'avance (numéro du fournisseur),
 * correction de la péremption (motif et trace dès que le lot a bougé, V740). La base crée les lots des entrées sans lot et applique le FEFO.
 */
@RestController
@RequestMapping("/api/v1/inventory")
public class StockBatchesController {
  static final Set<String> BATCH = Set.of("item_id", "batch_number", "production_date", "expiry_date");

  private final Sql sql;

  public StockBatchesController(Sql sql) { this.sql = sql; }

  @GetMapping("/batches")
  public JsonNode batches(@RequestParam(required = false) UUID itemId) {
    String i = itemId == null ? null : itemId.toString();
    return sql.list("SELECT b.id, b.item_id, b.batch_number, b.production_date, b.expiry_date, b.created_at,"
        + " coalesce((SELECT sum(s.quantity) FROM public.item_batch_stock s WHERE s.batch_id = b.id), 0)::text AS quantity,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name, unit FROM public.items WHERE id = b.item_id) x) AS item,"
        + " (SELECT to_jsonb(x) FROM (SELECT corrected_at, corrected_by, reason FROM public.stock_batch_corrections WHERE batch_id = b.id"
        + " ORDER BY corrected_at DESC LIMIT 1) x) AS correction"
        + " FROM public.stock_batches b WHERE (?::uuid IS NULL OR b.item_id = ?::uuid)"
        + " ORDER BY b.expiry_date NULLS LAST, b.created_at DESC LIMIT 2000", i, i);
  }

  @PostMapping("/batches")
  public JsonNode createBatch(@RequestBody Map<String, Object> body) {
    return sql.insert("stock_batches", body, BATCH);
  }

  @PatchMapping("/batches/{id}")
  public JsonNode updateBatch(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    Map<String, Object> args = new java.util.LinkedHashMap<>();
    args.put("_batch", id);
    args.put("_production_date", body.get("production_date"));
    args.put("_expiry_date", body.get("expiry_date"));
    args.put("_reason", body.get("reason"));
    return sql.call("correct_stock_batch", args);
  }

  @GetMapping("/batch-stock")
  public JsonNode batchStock(@RequestParam(required = false) UUID warehouseId, @RequestParam(required = false) UUID itemId) {
    String w = warehouseId == null ? null : warehouseId.toString(), i = itemId == null ? null : itemId.toString();
    return sql.list("SELECT s.item_id, s.warehouse_id, s.batch_id, s.quantity::text AS quantity,"
        + " (SELECT to_jsonb(x) FROM (SELECT batch_number, expiry_date FROM public.stock_batches WHERE id = s.batch_id) x) AS batch,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = s.warehouse_id) x) AS warehouse"
        + " FROM public.item_batch_stock s WHERE s.quantity <> 0 AND (?::uuid IS NULL OR s.warehouse_id = ?::uuid)"
        + " AND (?::uuid IS NULL OR s.item_id = ?::uuid) ORDER BY s.item_id, s.batch_id", w, w, i, i);
  }

  /** Numéros de série (V344) : statut, dépôt et équipement créé à la réception dans un parc. */
  @GetMapping("/serials")
  public JsonNode serials(@RequestParam(required = false) UUID itemId) {
    String i = itemId == null ? null : itemId.toString();
    return sql.list("SELECT s.id, s.item_id, s.serial_number, s.status, s.warehouse_id, s.equipment_id, s.received_at,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.items WHERE id = s.item_id) x) AS item,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = s.warehouse_id) x) AS warehouse,"
        + " s.equipment_code"
        + " FROM public.stock_serials s WHERE (?::uuid IS NULL OR s.item_id = ?::uuid) ORDER BY s.received_at DESC LIMIT 5000", i, i);
  }
}
