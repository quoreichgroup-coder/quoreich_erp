package com.quoreich.qerp.modules.inventory;

import static com.quoreich.qerp.platform.Sql.args;

import com.quoreich.qerp.platform.Sql;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Emplacements dans les dépôts (V342, STK-EMP) : emplacements codifiés, emplacement fixe d'un article, stock par
 * emplacement et transferts entre emplacements. Les règles (entrée R1, sortie R2, passage R3, gel des emplacements
 * mouvementés) sont tenues par la base ; ces routes ne font que lire et transmettre.
 */
@RestController
@RequestMapping("/api/v1/inventory")
public class WarehouseBinsController {
  static final Set<String> BIN = Set.of("warehouse_id", "code", "bin_type", "structure_id", "active");
  static final Set<String> FIXED = Set.of("item_id", "warehouse_id", "bin_id");

  private final Sql sql;

  public WarehouseBinsController(Sql sql) { this.sql = sql; }

  @GetMapping("/bins")
  public JsonNode bins(@RequestParam(required = false) UUID warehouseId) {
    String w = warehouseId == null ? null : warehouseId.toString();
    return sql.list("SELECT b.*, coalesce((SELECT sum(s.quantity) FROM public.item_bin_stock s WHERE s.bin_id = b.id), 0)::text AS quantity"
        + " FROM public.warehouse_bins b WHERE (?::uuid IS NULL OR b.warehouse_id = ?::uuid) ORDER BY b.code", w, w);
  }

  /** Création d'un ou plusieurs emplacements (génération en masse depuis le masque, dans une seule transaction). */
  @PostMapping("/bins")
  public JsonNode createBins(@RequestBody List<Map<String, Object>> rows) {
    return sql.insertAll("warehouse_bins", rows, BIN);
  }

  @PatchMapping("/bins/{id}")
  public JsonNode updateBin(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("warehouse_bins", id, body, BIN);
  }

  @DeleteMapping("/bins/{id}")
  public void deleteBin(@PathVariable UUID id) {
    sql.delete("warehouse_bins", id);
  }

  @GetMapping("/bin-stock")
  public JsonNode binStock(@RequestParam(required = false) UUID warehouseId, @RequestParam(required = false) UUID itemId) {
    String w = warehouseId == null ? null : warehouseId.toString(), i = itemId == null ? null : itemId.toString();
    return sql.list("SELECT s.item_id, s.warehouse_id, s.bin_id, s.quantity::text AS quantity, s.first_in_at,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name, unit FROM public.items WHERE id = s.item_id) x) AS item,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, bin_type FROM public.warehouse_bins WHERE id = s.bin_id) x) AS bin"
        + " FROM public.item_bin_stock s WHERE s.quantity <> 0 AND (?::uuid IS NULL OR s.warehouse_id = ?::uuid)"
        + " AND (?::uuid IS NULL OR s.item_id = ?::uuid) ORDER BY s.bin_id, s.item_id", w, w, i, i);
  }

  @GetMapping("/fixed-bins")
  public JsonNode fixedBins(@RequestParam(required = false) UUID warehouseId) {
    String w = warehouseId == null ? null : warehouseId.toString();
    return sql.list("SELECT * FROM public.item_fixed_bins WHERE (?::uuid IS NULL OR warehouse_id = ?::uuid)", w, w);
  }

  @PutMapping("/fixed-bins")
  public JsonNode setFixedBin(@RequestBody Map<String, Object> body) {
    return sql.upsert("item_fixed_bins", body, FIXED, List.of("tenant_id", "item_id", "warehouse_id"));
  }

  @DeleteMapping("/fixed-bins")
  public void removeFixedBin(@RequestParam UUID itemId, @RequestParam UUID warehouseId) {
    sql.deleteWhere("item_fixed_bins", "item_id = ?::uuid AND warehouse_id = ?::uuid", itemId.toString(), warehouseId.toString());
  }

  @GetMapping("/bin-transfers")
  public JsonNode binTransfers(@RequestParam(required = false) UUID warehouseId) {
    String w = warehouseId == null ? null : warehouseId.toString();
    return sql.list("SELECT t.*, t.quantity::text AS quantity_exact FROM public.bin_transfers t"
        + " WHERE (?::uuid IS NULL OR t.warehouse_id = ?::uuid) ORDER BY t.created_at DESC LIMIT 500", w, w);
  }

  @PostMapping("/bin-transfers")
  public JsonNode transfer(@RequestBody Map<String, Object> b) {
    return sql.call("transfer_between_bins", args("_item", b.get("item_id"), "_from_bin", b.get("from_bin_id"),
        "_to_bin", b.get("to_bin_id"), "_quantity", b.get("quantity"), "_reason", b.get("reason")));
  }

  /** Détail compté par emplacement (V347) : la politique ne montre que le sien pendant le comptage. */
  @GetMapping("/campaign-bin-counts")
  public JsonNode campaignBinCounts(@RequestParam UUID campaignId, @RequestParam(required = false) UUID itemId) {
    String i = itemId == null ? null : itemId.toString();
    return sql.list("SELECT c.bin_id, c.item_id, c.quantity::text AS quantity, c.counted_at FROM public.inventory_campaign_bin_counts c"
        + " WHERE c.campaign_id = ?::uuid AND (?::uuid IS NULL OR c.item_id = ?::uuid) ORDER BY c.counted_at", campaignId.toString(), i, i);
  }
}
