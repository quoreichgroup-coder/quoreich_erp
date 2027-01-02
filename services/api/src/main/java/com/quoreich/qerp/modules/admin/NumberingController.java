package com.quoreich.qerp.modules.admin;

import com.quoreich.qerp.platform.Sql;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Registre transverse des numérotations (V340, CODIF-1) : une série par type de pièce, paramétrée au même endroit
 * pour tous les modules. Lecture par tout membre de la société ; écriture filtrée par la base (droit
 * numbering.settings, ou ar.settings), une série ne visant qu'un type du catalogue.
 */
@RestController
@RequestMapping("/api/v1/numbering")
public class NumberingController {
  static final Set<String> SERIES = Set.of("doc_type", "prefix", "format", "reset_frequency");

  private final Sql sql;

  public NumberingController(Sql sql) { this.sql = sql; }

  @GetMapping("/series")
  public JsonNode series() {
    return sql.list("SELECT doc_type, module, label, sort_order, series_id, configured, prefix, format, reset_frequency, next_number, next_by_reset"
        + " FROM public.numbering_registry ORDER BY sort_order, doc_type");
  }

  @PutMapping("/series/{docType}")
  public JsonNode save(@PathVariable String docType, @RequestBody Map<String, Object> body) {
    Map<String, Object> values = new HashMap<>(body);
    values.put("doc_type", docType);
    return sql.upsert("ar_numbering_series", values, SERIES, List.of("tenant_id", "doc_type"));
  }

  /** Structures de codification (V341) : masque N/A/X et niveaux, figés par la base dès le premier usage. */
  static final Set<String> STRUCTURE = Set.of("object_kind", "code", "label", "edit_mask", "level_ends", "level_names", "is_default", "active",
      "level_roles", "machine_place_rule", "single_machine", "machine_types");

  @GetMapping("/structures")
  public JsonNode structures() {
    return sql.list("SELECT s.*, EXISTS (SELECT 1 FROM public.eam_functional_locations l WHERE l.tenant_id = s.tenant_id"
        + " AND l.structure_id = s.id) OR EXISTS (SELECT 1 FROM public.warehouse_bins b WHERE b.tenant_id = s.tenant_id"
        + " AND b.structure_id = s.id) AS used FROM public.code_structures s ORDER BY s.object_kind, s.code");
  }

  @PostMapping("/structures")
  public JsonNode createStructure(@RequestBody Map<String, Object> body) {
    return sql.insert("code_structures", body, STRUCTURE);
  }

  @PutMapping("/structures/{id}")
  public JsonNode updateStructure(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("code_structures", id, body, STRUCTURE);
  }
}
