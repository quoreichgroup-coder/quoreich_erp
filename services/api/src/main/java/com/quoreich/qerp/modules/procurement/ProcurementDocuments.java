package com.quoreich.qerp.modules.procurement;

import com.quoreich.qerp.modules.documents.DocumentDrafts;
import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.Sql;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

/** Enregistrement des brouillons et validation des réceptions sous les droits de la société active. */
@Service
public class ProcurementDocuments {

  // Le numéro est attribué par la base (V370), jamais par le client.
  static final Set<String> GR = Set.of("po_id", "receipt_date", "warehouse_id");
  static final Set<String> GR_LINE = Set.of("gr_id", "po_line_id", "item_id", "quantity_received", "quantity_rejected", "bin_id",
      "entry_unit_id", "entry_quantity");

  private final Sql sql;
  private final DocumentDrafts drafts;

  public ProcurementDocuments(Sql sql, DocumentDrafts drafts) {
    this.sql = sql;
    this.drafts = drafts;
  }

  @Transactional
  public JsonNode save(String docType, UUID existing, Map<String, Object> body) {
    if (!Set.of("PR", "PO").contains(docType)) throw new ApiRefusal(400, "Type de pièce inconnu");
    return drafts.save(docType, existing, body, body);
  }

  /** Réception : en attente, ses lignes, puis validée si demandé (la base refuse une réception créée validée). */
  @Transactional
  @SuppressWarnings("unchecked")
  public JsonNode receive(Map<String, Object> body) {
    Map<String, Object> header = new LinkedHashMap<>(body);
    List<Map<String, Object>> lines = (List<Map<String, Object>>) header.remove("lines");
    boolean complete = Boolean.TRUE.equals(header.remove("complete"));
    if (lines == null || lines.isEmpty()) throw new ApiRefusal(422, "Une réception comporte au moins une ligne.");
    JsonNode gr = sql.insert("goods_receipts", header, GR, Map.of("status", "'pending'", "received_by", "auth.uid()"));
    UUID id = UUID.fromString(gr.get("id").asString());
    for (Map<String, Object> raw : lines) {
      Map<String, Object> l = new LinkedHashMap<>(raw);
      l.put("gr_id", id);
      if (l.get("quantity_rejected") == null) l.put("quantity_rejected", 0);
      if (l.get("item_id") == null || "".equals(l.get("item_id"))) l.remove("item_id");
      sql.insert("gr_lines", l, GR_LINE);
    }
    if (complete) return sql.update("goods_receipts", id, Map.of("status", "completed"), Set.of("status"));
    return gr;
  }
}
