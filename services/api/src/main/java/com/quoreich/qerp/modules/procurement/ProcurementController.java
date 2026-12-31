package com.quoreich.qerp.modules.procurement;

import static com.quoreich.qerp.platform.Sql.args;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.Sql;
import com.quoreich.qerp.platform.ExactJsonPayload;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.math.BigDecimal;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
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
 * Approvisionnement (lot 3) : demandes, commandes, réceptions, circuits d'approbation (V39), suivi des
 * livraisons (V56), rapprochement à 3 voies, réapprovisionnement (V54), paramètres (V57).
 */
@RestController
@RequestMapping("/api/v1/procurement")
@Tag(name = "Approvisionnement", description = "Demandes, commandes, réceptions, approbations, suivi et réapprovisionnement")
public class ProcurementController {

  static final Set<String> SETTINGS = Set.of("three_way_tolerance_pct", "three_way_tolerance_amount", "require_pr_before_po", "require_gr_before_ap",
      "sla_pr_hours", "sla_pr_to_po_hours", "sla_po_to_gr_days", "sla_gr_to_ap_days", "sla_warning_pct", "sla_critical_pct", "sla_color_ok",
      "sla_color_warning", "sla_color_critical", "bank_dual_control", "bank_control_methods", "followup_grace_days", "default_lead_time_days",
      "replenishment_include_requisitions", "replenishment_include_reservations", "replenishment_include_production", "grni_on_receipt", "service_acceptance_second_person", "approval_separation", "updated_at",
      // V160 — impression des pièces d'achat.
      "print_requisition_terms", "print_po_terms", "print_receipt_terms", "print_rfq_terms", "print_return_terms", "print_signatures",
      "requisition_signatures", "po_signatures", "receipt_signatures", "rfq_signatures", "rfq_comparison_signatures", "return_signatures",
      "import_file_signatures",
      // V624 — alertes d'achat.
      "alert_late_orders", "alert_late_shipments", "alert_missing_document_days",
      // V654, V655 — contrats fournisseurs et évaluation.
      "contract_control", "alert_contract_days", "alert_contract_pct", "score_weight_delay", "score_weight_quantity", "score_weight_quality",
      "score_weight_price", "score_min_receipts", "score_good", "score_fair",
      // V690, V692, V694 — clôture et cours de réception.
      "uninvoiced_receipt_control", "import_cost_close_control", "receipt_rate_basis");
  static final Set<String> SUPPLIER_ITEM = Set.of("supplier_id", "item_id", "supplier_ref", "unit_price", "unit_id", "currency", "lead_time_days",
      "min_order_qty", "order_multiple", "is_preferred", "valid_from", "valid_to", "active", "updated_at", "price_needs_confirmation");
  static final Set<String> RULE = Set.of("item_id", "warehouse_id", "method", "reorder_point", "safety_stock", "order_qty", "max_qty", "active",
      "updated_at");

  private final Sql sql;
  private final ProcurementDocuments documents;

  public ProcurementController(Sql sql, ProcurementDocuments documents) {
    this.sql = sql;
    this.documents = documents;
  }

  private static String table(String docType) {
    return switch (docType) {
      case "PR" -> "purchase_requisitions";
      case "PO" -> "purchase_orders";
      default -> throw new ApiRefusal(400, "Type de pièce inconnu : " + docType);
    };
  }

  // ─── Demandes, commandes ───

  @GetMapping("/requisitions")
  @Operation(operationId = "listRequisitions", summary = "Demandes d'achat avec leurs lignes")
  public JsonNode requisitions() {
    return sql.list("SELECT r.*, coalesce((SELECT jsonb_agg(to_jsonb(l)"
        + " || jsonb_build_object('base_price_text',l.estimated_unit_cost::text,'quantity_text',l.quantity::text) ORDER BY l.line_seq)"
        + " FROM public.requisition_lines l WHERE l.requisition_id = r.id), '[]'::jsonb) AS lines"
        + " FROM public.purchase_requisitions r ORDER BY r.created_at DESC");
  }

  @GetMapping("/purchase-orders")
  @Operation(operationId = "listPurchaseOrders", summary = "Commandes avec le fournisseur et les lignes")
  public JsonNode purchaseOrders() {
    return sql.list("SELECT o.*, (SELECT to_jsonb(x) FROM (SELECT name FROM public.suppliers WHERE id = o.supplier_id) x) AS supplier,"
        + " coalesce((SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object('base_price_text',l.unit_cost::text,'currency_price_text',l.fx_unit_cost::text,'quantity_text',l.quantity::text,"
        // V654 : contrat qui porte la ligne, pour l'afficher sur la commande.
        + "'contract_line',(SELECT jsonb_build_object('contract', jsonb_build_object('id', c.id, 'contract_number', c.contract_number))"
        + " FROM public.purchase_contract_lines x JOIN public.purchase_contracts c ON c.id = x.contract_id WHERE x.id = l.contract_line_id)) ORDER BY l.line_seq)"
        + " FROM public.po_lines l WHERE l.po_id = o.id), '[]'::jsonb) AS lines,"
        // V188 : dossier d'import de la commande, pour la vue « Commandes import ».
        + " coalesce((SELECT jsonb_agg(jsonb_build_object('import_file', jsonb_build_object('id', f.id, 'file_number', f.file_number,"
        + " 'status', f.status, 'eta', f.eta))) FROM public.import_file_orders io JOIN public.import_files f ON f.id = io.import_file_id"
        + " WHERE io.po_id = o.id), '[]'::jsonb) AS import_file_orders,"
        // V618 : soldes et réouvertures du reliquat, avec leur motif.
        + " coalesce((SELECT jsonb_agg(jsonb_build_object('event', e.event, 'reason', e.reason, 'created_at', e.created_at) ORDER BY e.id)"
        + " FROM public.purchase_order_followup_log e WHERE e.po_id = o.id AND e.event IN ('closed', 'reopened')), '[]'::jsonb) AS closures"
        + " FROM public.purchase_orders o ORDER BY o.created_at DESC");
  }

  @PostMapping("/documents/{docType}")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createProcurementDocument", summary = "Créer une demande (PR) ou une commande (PO) avec lignes et sections, en une transaction")
  public JsonNode create(@PathVariable String docType, @RequestBody ExactJsonPayload body) {
    return documents.save(docType, null, body);
  }

  @PutMapping("/documents/{docType}/{id}")
  @Operation(operationId = "updateProcurementDocument", summary = "Remplacer l'en-tête et les lignes d'un brouillon ou d'une pièce rejetée")
  public JsonNode update(@PathVariable String docType, @PathVariable UUID id, @RequestBody ExactJsonPayload body) {
    return documents.save(docType, id, body);
  }

  @DeleteMapping("/documents/{docType}/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  @Operation(operationId = "deleteProcurementDocument", summary = "Supprimer un brouillon ou une pièce rejetée")
  public void delete(@PathVariable String docType, @PathVariable UUID id) {
    sql.delete(table(docType), id);
  }

  @PostMapping("/documents/{docType}/{id}/submit")
  @Operation(operationId = "submitProcurementDocument", summary = "Soumettre à l'approbation (file construite à partir des seuils)")
  public JsonNode submit(@PathVariable String docType, @PathVariable UUID id) {
    return sql.call("procurement_submit", args("_doc_type", docType, "_doc_id", id));
  }

  @PostMapping("/documents/{docType}/{id}/cancel")
  @Operation(operationId = "cancelProcurementDocument", summary = "Annuler une pièce avec motif")
  public JsonNode cancel(@PathVariable String docType, @PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.call("procurement_cancel", args("_doc_type", docType, "_doc_id", id, "_reason", body.get("reason")));
  }

  @PostMapping("/documents/{docType}/{id}/recall")
  @Operation(operationId = "recallProcurementDocument", summary = "Rappeler en brouillon une pièce soumise (son auteur, V615)")
  public JsonNode recall(@PathVariable String docType, @PathVariable UUID id, @RequestBody(required = false) Map<String, Object> body) {
    return sql.call("procurement_recall", args("_doc_type", docType, "_doc_id", id, "_reason", body == null ? null : body.get("reason")));
  }

  @PostMapping("/requisitions/{id}/convert")
  @Operation(operationId = "convertRequisition", summary = "Convertir une demande approuvée en commande")
  public JsonNode convert(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.call("convert_pr_to_po", args("_pr_id", id, "_supplier_id", body.get("supplier_id")));
  }

  // ─── Approbations ───

  @GetMapping("/approvals")
  @Operation(operationId = "listProcurementApprovals", summary = "Files d'approbation (filtres facultatifs : type, statut)")
  public JsonNode approvals(@RequestParam(required = false) String docType, @RequestParam(defaultValue = "pending") String status) {
    return sql.list("SELECT * FROM public.procurement_approvals WHERE (?::text IS NULL OR doc_type = ?::text) AND (?::text = 'all' OR status = ?::text)"
        + " ORDER BY created_at DESC", docType, docType, status, status);
  }

  @PostMapping("/approvals/{id}/approve")
  @Operation(operationId = "approveProcurementStep", summary = "Approuver le niveau en cours (droit du niveau, jamais l'auteur)")
  public JsonNode approve(@PathVariable UUID id, @RequestBody(required = false) Map<String, Object> body) {
    return sql.call("approve_procurement_step", args("_approval_id", id, "_comment", body == null ? null : body.get("comment")));
  }

  @PostMapping("/approvals/{id}/reject")
  @Operation(operationId = "rejectProcurementStep", summary = "Rejeter le niveau en cours (motif obligatoire)")
  public JsonNode reject(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.call("reject_procurement_step", args("_approval_id", id, "_comment", body.get("comment")));
  }

  @GetMapping("/thresholds")
  @Operation(operationId = "listProcurementThresholds", summary = "Seuils d'approbation des achats")
  public JsonNode thresholds(@RequestParam(required = false) String docType) {
    return sql.list("SELECT * FROM public.procurement_approval_thresholds WHERE (?::text IS NULL OR doc_type = ?::text)"
        + " ORDER BY doc_type, max_amount ASC NULLS LAST", docType, docType);
  }

  // ─── Réceptions ───

  @GetMapping("/goods-receipts")
  @Operation(operationId = "listGoodsReceipts", summary = "Réceptions avec la commande, le fournisseur et les lignes")
  public JsonNode receipts() {
    return sql.list("SELECT g.*, (SELECT to_jsonb(x) FROM (SELECT o.po_number, (SELECT to_jsonb(s) FROM (SELECT name FROM public.suppliers WHERE id = o.supplier_id) s) AS supplier"
        + " FROM public.purchase_orders o WHERE o.id = g.po_id) x) AS po,"
        + " coalesce((SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object('bin', (SELECT jsonb_build_object('code', b.code)"
        + " FROM public.warehouse_bins b WHERE b.id = l.bin_id))) FROM public.gr_lines l WHERE l.gr_id = g.id), '[]'::jsonb) AS lines"
        + " FROM public.goods_receipts g ORDER BY g.created_at DESC");
  }

  @PostMapping("/goods-receipts")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createGoodsReceipt", summary = "Réception en attente avec ses lignes, validée si demandé (stock et statut de la commande par la base)")
  public JsonNode receive(@RequestBody Map<String, Object> body) {
    return documents.receive(body);
  }

  @PostMapping("/goods-receipts/{id}/complete")
  @Operation(operationId = "completeGoodsReceipt", summary = "Valider une réception en attente")
  public JsonNode complete(@PathVariable UUID id) {
    return sql.update("goods_receipts", id, Map.of("status", "completed"), Set.of("status"));
  }

  // ─── Rapprochement, suivi, indicateurs ───

  @GetMapping("/three-way-match")
  @Operation(operationId = "listThreeWayMatch", summary = "Rapprochement commande / réception / facture")
  public JsonNode threeWay(@RequestParam(defaultValue = "all") String status) {
    return sql.list("SELECT * FROM public.three_way_match_view WHERE (?::text = 'all' OR match_status = ?::text) ORDER BY order_date DESC", status, status);
  }

  @PostMapping("/purchase-orders/{id}/match-decision")
  @Operation(operationId = "recordMatchDecision", summary = "Décision sur un écart de rapprochement")
  public JsonNode matchDecision(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.call("record_match_decision", args("_po_id", id, "_decision", body.get("decision"), "_reason", body.get("reason")));
  }

  @GetMapping("/match-decisions")
  @Operation(operationId = "listMatchDecisions", summary = "Décisions de rapprochement")
  public JsonNode matchDecisions(@RequestParam(required = false) UUID poId) {
    String p = poId == null ? null : poId.toString();
    return sql.list("SELECT * FROM public.procurement_match_decisions WHERE (?::uuid IS NULL OR po_id = ?::uuid) ORDER BY created_at DESC", p, p);
  }

  @GetMapping("/kpis")
  @Operation(operationId = "getProcurementKpis", summary = "Indicateurs des achats")
  public JsonNode kpis() {
    return sql.one("SELECT * FROM public.procurement_kpis_view");
  }

  @GetMapping("/sla")
  @Operation(operationId = "listProcurementSla", summary = "Délais du circuit achat")
  public JsonNode sla() {
    return sql.list("SELECT * FROM public.procurement_sla_view ORDER BY po_date DESC LIMIT 200");
  }

  @GetMapping("/audit")
  @Operation(operationId = "listProcurementAudit", summary = "Piste d'audit des achats")
  public JsonNode audit(@RequestParam(required = false) String dateFrom, @RequestParam(required = false) String dateTo,
      @RequestParam(defaultValue = "all") String eventType) {
    return sql.list("SELECT * FROM public.procurement_audit_view WHERE (?::timestamptz IS NULL OR event_at >= ?::timestamptz)"
        + " AND (?::timestamptz IS NULL OR event_at <= ?::timestamptz) AND (?::text = 'all' OR event_type = ?::text) ORDER BY event_at DESC LIMIT 500",
        dateFrom, dateFrom, dateTo, dateTo, eventType, eventType);
  }

  @GetMapping("/role-audit")
  @Operation(operationId = "listProcurementRoleAudit", summary = "Journal des rôles achats")
  public JsonNode roleAudit() {
    return sql.list("SELECT * FROM public.procurement_role_audit ORDER BY created_at DESC LIMIT 200");
  }

  @PostMapping("/roles")
  @Operation(operationId = "assignProcurementRole", summary = "Attribuer ou retirer un rôle achats")
  public JsonNode assignRole(@RequestBody Map<String, Object> b) {
    return sql.call("assign_procurement_role", args("_target_user", b.get("target_user"), "_role", b.get("role"), "_action", b.get("action"),
        "_comment", b.get("comment")));
  }

  @GetMapping("/received-not-invoiced")
  @Operation(operationId = "listReceivedNotInvoiced", summary = "Commandes reçues non facturées, avec leur ancienneté")
  public JsonNode receivedNotInvoiced() {
    return sql.list("SELECT * FROM public.purchase_received_not_invoiced_view ORDER BY waiting_since, po_number");
  }

  @GetMapping("/followup")
  @Operation(operationId = "listPurchaseFollowup", summary = "Suivi des livraisons attendues")
  public JsonNode followup() {
    return sql.list("SELECT * FROM public.purchase_order_followup_view ORDER BY promised_date ASC");
  }

  @PostMapping("/purchase-orders/{id}/acknowledge")
  @Operation(operationId = "acknowledgePurchaseOrder", summary = "Accusé de réception du fournisseur")
  public JsonNode acknowledge(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("acknowledge_purchase_order", args("_po_id", id, "_supplier_reference", b.get("supplier_reference"), "_confirmed_date", b.get("confirmed_date")));
  }

  @PostMapping("/purchase-orders/{id}/reschedule")
  @Operation(operationId = "reschedulePurchaseOrder", summary = "Nouvelle date de livraison (motif)")
  public JsonNode reschedule(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("reschedule_purchase_order", args("_po_id", id, "_new_date", b.get("new_date"), "_reason", b.get("reason")));
  }

  @PostMapping("/purchase-orders/{id}/close")
  @Operation(operationId = "closePurchaseOrder", summary = "Solder le reliquat d'une commande, ou de certaines lignes (motif)")
  public JsonNode closeRemainder(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("close_purchase_order", args("_po_id", id, "_reason", b.get("reason"), "_line_ids", b.get("line_ids")));
  }

  @PostMapping("/purchase-orders/{id}/reopen")
  @Operation(operationId = "reopenPurchaseOrder", summary = "Rouvrir le reliquat soldé d'une commande (motif)")
  public JsonNode reopenRemainder(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("reopen_purchase_order", args("_po_id", id, "_reason", b.get("reason")));
  }

  @GetMapping("/report")
  @Operation(operationId = "getProcurementReport", summary = "Données des rapports achats : commandes et dates de livraison complète")
  public JsonNode report() {
    ObjectNodeBuilder out = new ObjectNodeBuilder();
    out.put("pos", sql.list("SELECT o.id, o.po_number, o.order_date, o.expected_date, o.total, o.status,"
        + " (SELECT coalesce(jsonb_agg(jsonb_build_object('quantity_closed', l.quantity_closed, 'unit_cost', l.unit_cost)), '[]'::jsonb)"
        + " FROM public.po_lines l WHERE l.po_id = o.id AND l.quantity_closed > 0) AS closed_lines,"
        + " (SELECT to_jsonb(x) FROM (SELECT name, category FROM public.suppliers WHERE id = o.supplier_id) x) AS supplier FROM public.purchase_orders o ORDER BY o.order_date"));
    out.put("deliveries", sql.list("SELECT po_id, delivered_on FROM public.purchase_order_delivery"));
    return out.build();
  }

  // ─── Paramètres ───

  @GetMapping("/settings")
  @Operation(operationId = "getProcurementSettings", summary = "Paramètres des achats de la société")
  public JsonNode settings() {
    return sql.one("SELECT * FROM public.procurement_settings");
  }

  @PatchMapping("/settings/{id}")
  @Operation(operationId = "updateProcurementSettings", summary = "Modifier les paramètres des achats (droit procurement.settings)")
  public JsonNode updateSettings(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("procurement_settings", id, body, SETTINGS);
  }

  // ─── Réapprovisionnement ───

  // ─── Dossiers d'importation, frais d'approche, douane (V129) ───
  static final Set<String> IMPORT_FILE = Set.of("supplier_id", "forwarder_id", "incoterm", "transport_mode", "bill_of_lading", "containers",
      "origin_country", "destination_country", "tec_category", "customs_office", "customs_declaration", "customs_date", "eta", "arrival_date",
      "status", "notes", "consolidation_warehouse_id", "transit_warehouse_id", "destination_warehouse_id", "carrier", "vessel", "voyage",
      "port_of_loading", "port_of_discharge", "etd", "close_reason");
  static final Set<String> IMPORT_COST = Set.of("import_file_id", "cost_type_id", "description", "amount", "allocation_basis", "ap_invoice_id");
  static final Set<String> COST_TYPE = Set.of("code", "label", "category", "allocation_basis", "capitalize", "is_active");

  @GetMapping("/import-files")
  @Operation(operationId = "listImportFiles", summary = "Dossiers d'importation (V129)")
  public JsonNode importFiles() {
    return sql.list("SELECT f.*, (SELECT name FROM public.suppliers WHERE id = f.supplier_id) AS supplier_name,"
        + " (SELECT name FROM public.suppliers WHERE id = f.forwarder_id) AS forwarder_name,"
        + " (SELECT COALESCE(jsonb_agg(o.po_id), '[]') FROM public.import_file_orders o WHERE o.import_file_id = f.id) AS po_ids"
        + " FROM public.import_files f ORDER BY f.created_at DESC");
  }

  @PostMapping("/import-files")
  @Operation(operationId = "createImportFile", summary = "Ouvrir un dossier d'importation (droit procurement.import)")
  public JsonNode createImportFile(@RequestBody Map<String, Object> b) {
    return sql.insert("import_files", b, IMPORT_FILE, Map.of("created_by", "auth.uid()"));
  }

  @PatchMapping("/import-files/{id}")
  @Operation(operationId = "updateImportFile", summary = "Modifier un dossier d'importation tant que ses frais ne sont pas répartis")
  public JsonNode updateImportFile(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.update("import_files", id, b, IMPORT_FILE);
  }

  @PostMapping("/import-files/{id}/orders")
  @Operation(operationId = "addImportFileOrder", summary = "Rattacher une commande au dossier")
  public JsonNode addImportFileOrder(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.insert("import_file_orders", Map.of("import_file_id", id.toString(), "po_id", b.get("po_id")), Set.of("import_file_id", "po_id"));
  }

  @DeleteMapping("/import-files/{id}/orders/{poId}")
  @Operation(operationId = "removeImportFileOrder", summary = "Détacher une commande du dossier")
  public void removeImportFileOrder(@PathVariable UUID id, @PathVariable UUID poId) {
    sql.deleteWhere("import_file_orders", "import_file_id = ?::uuid AND po_id = ?::uuid", id.toString(), poId.toString());
  }

  @GetMapping("/import-files/{id}/costs")
  @Operation(operationId = "listImportFileCosts", summary = "Frais d'approche du dossier")
  public JsonNode importFileCosts(@PathVariable UUID id) {
    return sql.list("SELECT c.*, t.code AS type_code, t.label AS type_label, t.capitalize, t.allocation_basis AS type_basis,"
        + " (SELECT invoice_number FROM public.ap_invoices WHERE id = c.ap_invoice_id) AS ap_invoice_number"
        + " FROM public.import_file_costs c JOIN public.landed_cost_types t ON t.id = c.cost_type_id WHERE c.import_file_id = ? ORDER BY c.created_at", id);
  }

  @PostMapping("/import-files/{id}/costs")
  @Operation(operationId = "addImportFileCost", summary = "Ajouter un frais au dossier")
  public JsonNode addImportFileCost(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    java.util.Map<String, Object> body = new java.util.HashMap<>(b);
    body.put("import_file_id", id.toString());
    return sql.insert("import_file_costs", body, IMPORT_COST, Map.of("created_by", "auth.uid()"));
  }

  @DeleteMapping("/import-files/{id}/costs/{costId}")
  @Operation(operationId = "deleteImportFileCost", summary = "Retirer un frais du dossier")
  public void deleteImportFileCost(@PathVariable UUID id, @PathVariable UUID costId) {
    sql.deleteWhere("import_file_costs", "id = ?::uuid AND import_file_id = ?::uuid", costId.toString(), id.toString());
  }

  @GetMapping("/import-files/{id}/received-lines")
  @Operation(operationId = "listImportFileReceivedLines", summary = "Lignes reçues des commandes du dossier (bases de répartition)")
  public JsonNode importFileReceivedLines(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.import_file_received_lines(?)", id);
  }

  @GetMapping("/import-files/{id}/allocations")
  @Operation(operationId = "listImportFileAllocations", summary = "Répartition des frais par ligne reçue")
  public JsonNode importFileAllocations(@PathVariable UUID id) {
    return sql.list("SELECT a.*, (SELECT name FROM public.items WHERE id = a.item_id) AS item_name FROM public.import_file_allocations a"
        + " WHERE a.import_file_id = ? ORDER BY a.cost_id, a.allocated DESC", id);
  }

  @PostMapping("/import-files/{id}/allocate")
  @Operation(operationId = "allocateImportCosts", summary = "Répartir les frais dans le coût du stock (dossier figé ensuite)")
  public JsonNode allocateImportCosts(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("allocate_import_costs", args("_file", id, "_date", b.getOrDefault("date", java.time.LocalDate.now().toString())));
  }

  @GetMapping("/import-files/{id}/cost-duplicates")
  @Operation(operationId = "listImportCostDuplicates", summary = "Frais saisis à la main alors qu'une facture du même type est arrivée (V691)")
  public JsonNode importCostDuplicates(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.import_cost_duplicates(?)", id);
  }

  @PostMapping("/import-costs/{id}/resolve")
  @Operation(operationId = "resolveImportCostDuplicate", summary = "Remplacer le frais saisi par la facture, ou garder les deux (V691)")
  public JsonNode resolveImportCostDuplicate(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("resolve_import_cost_duplicate", args("_id", id, "_replace", Boolean.TRUE.equals(b.get("replace"))));
  }

  @GetMapping("/import-files/{id}/cost-adjustments")
  @Operation(operationId = "listImportCostAdjustments", summary = "Factures et avoirs de frais arrivés après la répartition du dossier (V691)")
  public JsonNode importCostAdjustments(@PathVariable UUID id) {
    return sql.list("SELECT a.*, t.label AS type_label FROM public.import_file_adjustments a JOIN public.landed_cost_types t ON t.id = a.cost_type_id"
        + " WHERE a.import_file_id = ? ORDER BY a.created_at", id);
  }

  @PostMapping("/import-files/{id}/cost-adjustments/allocate")
  @Operation(operationId = "allocateImportCostAdjustments", summary = "Répartir les compléments de frais d'un dossier déjà réparti (V691)")
  public JsonNode allocateImportCostAdjustments(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("allocate_import_adjustments", args("_file", id, "_date", b.getOrDefault("date", java.time.LocalDate.now().toString())));
  }

  @GetMapping("/documents/{kind}/{id}/entries")
  @Operation(operationId = "listPurchaseDocumentEntries", summary = "Écritures d'une réception, d'un retour ou d'un dossier d'import (V695)")
  public JsonNode purchaseDocumentEntries(@PathVariable String kind, @PathVariable UUID id) {
    return sql.list("SELECT * FROM public.purchase_document_entries(?, ?)", kind, id);
  }

  @PostMapping("/import-files/{id}/receive")
  @Operation(operationId = "receiveImportFile", summary = "Réceptionner tout le dossier en une action (une réception par commande)")
  public JsonNode receiveImportFile(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("receive_import_file", args("_file", id, "_warehouse", b.get("warehouse_id"),
        "_date", b.getOrDefault("date", java.time.LocalDate.now().toString())));
  }

  @GetMapping("/import-files/{id}/cost-report")
  @Operation(operationId = "listImportCostReport", summary = "Coût de revient par article du dossier (achat, frais répartis, coût unitaire)")
  public JsonNode importCostReport(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.import_file_cost_report WHERE import_file_id = ? ORDER BY item_code, item_name", id);
  }

  @GetMapping("/import-files/{id}/customs")
  @Operation(operationId = "getImportFileCustoms", summary = "Douane du dossier : catégorie et taux par ligne, droits estimés, données manquantes (V650)")
  public JsonNode importFileCustoms(@PathVariable UUID id) {
    return sql.call("import_file_customs", args("_file", id));
  }

  @PutMapping("/import-files/{id}/customs/{poLineId}")
  @Operation(operationId = "setImportLineCustoms", summary = "Catégorie TEC d'une ligne du dossier (vide = celle de l'article)")
  public void setImportLineCustoms(@PathVariable UUID id, @PathVariable UUID poLineId, @RequestBody Map<String, Object> b) {
    sql.call("set_import_line_customs", args("_file", id, "_po_line", poLineId, "_tec", b.get("tec")));
  }

  @PostMapping("/import-files/{id}/customs/estimate")
  @Operation(operationId = "estimateImportDuties", summary = "Enregistrer les droits du dossier comme estimations (jamais réparties dans le stock)")
  public JsonNode estimateImportDuties(@PathVariable UUID id) {
    return sql.call("estimate_import_duties", args("_file", id));
  }

  @GetMapping("/customs-estimate")
  @Operation(operationId = "estimateCustoms", summary = "Droits et taxes à l'importation estimés (taux UEMOA du pays, catégorie TEC)")
  public JsonNode customsEstimate(@RequestParam String country, @RequestParam(required = false) java.math.BigDecimal category, @RequestParam java.math.BigDecimal cif) {
    return sql.list("SELECT * FROM public.customs_estimate(?, ?, ?)", country, category, cif);
  }

  @PostMapping("/landed-cost-estimate")
  @Operation(operationId = "estimateLandedCost", summary = "Coût rendu estimé d'un achat avant commande : frais selon les règles, droits, coût unitaire (V623)")
  public JsonNode landedCostEstimate(@RequestBody Map<String, Object> b) {
    return sql.call("landed_cost_estimate", args("_supplier", b.get("supplier_id"), "_lines", b.get("lines"), "_currency", b.get("currency"),
        "_rate", b.get("exchange_rate"), "_date", b.getOrDefault("date", java.time.LocalDate.now().toString()), "_transport_mode", b.get("transport_mode"),
        "_incoterm", b.get("incoterm"), "_country", b.get("country")));
  }

  // ─── Catégorie TEC par article ou catégorie d'article (V205) ───
  @GetMapping("/import-files/{id}/tec-suggestion")
  @Operation(operationId = "listImportTecSuggestion", summary = "Valeur des marchandises du dossier par catégorie TEC des articles (vide = non classé)")
  public JsonNode importTecSuggestion(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.import_file_tec_suggestion(?)", id);
  }

  @GetMapping("/customs-classification")
  @Operation(operationId = "listCustomsClassification", summary = "Catégories d'articles et articles avec leur catégorie TEC")
  public JsonNode customsClassification() {
    return sql.list("SELECT 'category' AS kind, c.id, c.code, c.name, NULL::uuid AS category_id, c.customs_tec"
        + " FROM public.inventory_categories c WHERE c.active"
        + " UNION ALL SELECT 'item', i.id, i.code, i.name, i.category_id, i.customs_tec"
        + " FROM public.items i WHERE i.status = 'active' ORDER BY 1, 3");
  }

  @PostMapping("/customs-tec")
  @Operation(operationId = "setCustomsTec", summary = "Classer une catégorie d'articles ou un article dans une catégorie TEC (vide = hériter)")
  public JsonNode setCustomsTec(@RequestBody Map<String, Object> b) {
    return sql.call("set_customs_tec", args("_kind", b.get("kind"), "_id", b.get("id"), "_tec", b.get("tec")));
  }

  // ─── Suivi des commandes et des expéditions (V131) ───
  static final Set<String> SHIPMENT_EVENT = Set.of("import_file_id", "po_id", "event_code", "event_class", "event_at", "location", "vessel", "voyage",
      "container_number", "notes");

  // ─── Processus d'importation sans fichier Excel (V132) ───
  static final Set<String> IMPORT_SETTINGS = Set.of("number_format", "mode_codes", "last_sequence", "auto_transit_transfers", "default_consolidation_warehouse_id",
      "default_transit_warehouse_id", "default_destination_warehouse_id", "updated_at", "updated_by",
      "home_country", "auto_detect_import", "uemoa_as_local", "auto_create_file", "estimate_follow_incoterm", "tracking_refresh_hours", "tracking_auto_start");
  static final Set<String> COST_RULE = Set.of("cost_type_id", "transport_mode", "supplier_id", "method", "value", "is_active");

  @GetMapping("/import-files/{id}/cost-comparison")
  @Operation(operationId = "listImportCostComparison", summary = "Frais estimés et réels du dossier, par type")
  public JsonNode importCostComparison(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.import_file_cost_comparison WHERE import_file_id = ?", id);
  }

  @GetMapping("/import-files/{id}/transfers")
  @Operation(operationId = "listImportTransfers", summary = "Transferts de transit du dossier (expédition, arrivée)")
  public JsonNode importTransfers(@PathVariable UUID id) {
    return sql.list("SELECT t.*, (SELECT name FROM public.items WHERE id = t.item_id) AS item_name FROM public.import_file_transfers t"
        + " WHERE t.import_file_id = ? ORDER BY t.created_at", id);
  }

  @PostMapping("/import-files/{id}/estimate")
  @Operation(operationId = "applyLandedCostRules", summary = "Frais estimés du dossier d'après les règles de la société")
  public JsonNode applyLandedCostRules(@PathVariable UUID id) {
    return sql.call("apply_landed_cost_rules", args("_file", id));
  }

  @PostMapping("/import-files/{id}/transport-po")
  @Operation(operationId = "createTransportPo", summary = "Créer la commande de transport du transitaire depuis le dossier")
  public JsonNode createTransportPo(@PathVariable UUID id) {
    return sql.call("create_transport_po", args("_file", id));
  }

  @PostMapping("/import-files/{id}/transit")
  @Operation(operationId = "transitTransfer", summary = "Transfert de transit en un clic : expédition (ship) ou arrivée (deliver)")
  public JsonNode transitTransfer(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("import_file_transit_transfer", args("_file", id, "_stage", b.get("stage"), "_date", b.getOrDefault("date", java.time.LocalDate.now().toString())));
  }

  @GetMapping("/consolidation-stock")
  @Operation(operationId = "listConsolidationStock", summary = "Marchandises en consolidation ou en transit (381)")
  public JsonNode consolidationStock() {
    return sql.list("SELECT * FROM public.consolidation_stock ORDER BY warehouse_code, item_code");
  }

  @GetMapping("/import-settings")
  @Operation(operationId = "getImportSettings", summary = "Paramètres des dossiers d'importation")
  public JsonNode importSettings() {
    return sql.one("SELECT * FROM public.import_settings WHERE tenant_id = public.get_user_tenant_id(auth.uid())");
  }

  @PutMapping("/import-settings")
  @Operation(operationId = "saveImportSettings", summary = "Enregistrer les paramètres des dossiers d'importation (droit procurement.settings)")
  public JsonNode saveImportSettings(@RequestBody Map<String, Object> b) {
    java.util.Map<String, Object> body = new java.util.HashMap<>(b);
    body.keySet().retainAll(IMPORT_SETTINGS);
    return sql.upsertWith("import_settings", body, IMPORT_SETTINGS, List.of("tenant_id"), Map.of("updated_at", "now()", "updated_by", "auth.uid()"));
  }

  @GetMapping("/landed-cost-rules")
  @Operation(operationId = "listLandedCostRules", summary = "Règles de frais estimés")
  public JsonNode landedCostRules() {
    return sql.list("SELECT * FROM public.landed_cost_rules ORDER BY cost_type_id");
  }

  @PostMapping("/landed-cost-rules")
  @Operation(operationId = "createLandedCostRule", summary = "Ajouter une règle de frais estimés")
  public JsonNode createLandedCostRule(@RequestBody Map<String, Object> b) {
    return sql.insert("landed_cost_rules", b, COST_RULE);
  }

  @DeleteMapping("/landed-cost-rules/{ruleId}")
  @Operation(operationId = "deleteLandedCostRule", summary = "Retirer une règle de frais estimés")
  public void deleteLandedCostRule(@PathVariable UUID ruleId) {
    sql.delete("landed_cost_rules", ruleId);
  }

  @GetMapping("/shipment-event-codes")
  @Operation(operationId = "listShipmentEventCodes", summary = "Étapes de suivi de référence (inspirées de DCSA Track & Trace)")
  public JsonNode shipmentEventCodes() {
    return sql.list("SELECT * FROM public.shipment_event_codes ORDER BY stage");
  }

  @GetMapping("/tracking-status")
  @Operation(operationId = "listTrackingStatus", summary = "État de suivi des dossiers : dernier événement, ETA initiale et actuelle, retard")
  public JsonNode trackingStatus() {
    return sql.list("SELECT * FROM public.shipment_tracking_status");
  }

  @GetMapping("/import-files/{id}/timeline")
  @Operation(operationId = "listShipmentTimeline", summary = "Chronologie du dossier : faits de l'ERP et événements de suivi")
  public JsonNode shipmentTimeline(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.shipment_timeline(?, NULL)", id);
  }

  @PostMapping("/import-files/{id}/events")
  @Operation(operationId = "addShipmentEvent", summary = "Ajouter un événement de suivi (droit procurement.import ou procurement.followup)")
  public JsonNode addShipmentEvent(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    java.util.Map<String, Object> body = new java.util.HashMap<>(b);
    body.put("import_file_id", id.toString());
    return sql.insert("shipment_events", body, SHIPMENT_EVENT, Map.of("created_by", "auth.uid()"));
  }

  @PostMapping("/import-files/{id}/events/import")
  @Operation(operationId = "importShipmentEvents", summary = "Importer un fichier de suivi (tout ou rien, sans doublon)")
  public JsonNode importShipmentEvents(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.call("import_shipment_events", args("_import_file", id, "_rows", b.get("rows")));
  }

  @DeleteMapping("/shipment-events/{eventId}")
  @Operation(operationId = "deleteShipmentEvent", summary = "Retirer un événement de suivi")
  public void deleteShipmentEvent(@PathVariable UUID eventId) {
    sql.delete("shipment_events", eventId);
  }

  @PostMapping("/purchase-orders/{poId}/import-file")
  @Operation(operationId = "createImportFileFromPo", summary = "Ouvrir un dossier d'importation depuis une commande, déjà rempli")
  public JsonNode createImportFileFromPo(@PathVariable UUID poId) {
    return sql.call("create_import_file_from_po", args("_po", poId));
  }

  @GetMapping("/landed-cost-types")
  @Operation(operationId = "listLandedCostTypes", summary = "Types de frais d'approche de la société")
  public JsonNode landedCostTypes() {
    return sql.list("SELECT * FROM public.landed_cost_types ORDER BY code");
  }

  @PostMapping("/landed-cost-types")
  @Operation(operationId = "createLandedCostType", summary = "Créer un type de frais d'approche")
  public JsonNode createLandedCostType(@RequestBody Map<String, Object> b) {
    return sql.insert("landed_cost_types", b, COST_TYPE);
  }

  @PatchMapping("/landed-cost-types/{id}")
  @Operation(operationId = "updateLandedCostType", summary = "Modifier un type de frais d'approche")
  public JsonNode updateLandedCostType(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.update("landed_cost_types", id, b, COST_TYPE);
  }

  static final Set<String> CUSTOMS_TARIFF = Set.of("country", "code", "label", "tec_category", "rate", "base", "capitalize", "sort_order", "is_validated", "source");

  @GetMapping("/customs-tariffs")
  @Operation(operationId = "listCustomsTariffs", summary = "Droits et taxes à l'importation : lignes de référence (sans société) et lignes propres, qui les remplacent")
  public JsonNode customsTariffs() {
    return sql.list("SELECT * FROM public.customs_tariffs ORDER BY country, sort_order, code, tec_category NULLS FIRST");
  }

  @PostMapping("/customs-tariffs")
  @Operation(operationId = "createCustomsTariff", summary = "Ajouter un taux propre à la société (V661)")
  public JsonNode createCustomsTariff(@RequestBody Map<String, Object> b) {
    return sql.insert("customs_tariffs", b, CUSTOMS_TARIFF);
  }

  @PatchMapping("/customs-tariffs/{id}")
  @Operation(operationId = "updateCustomsTariff", summary = "Modifier un taux propre à la société")
  public JsonNode updateCustomsTariff(@PathVariable UUID id, @RequestBody Map<String, Object> b) {
    return sql.update("customs_tariffs", id, b, CUSTOMS_TARIFF);
  }

  @DeleteMapping("/customs-tariffs/{id}")
  @Operation(operationId = "deleteCustomsTariff", summary = "Retirer un taux propre : la ligne de référence s'applique de nouveau")
  public void deleteCustomsTariff(@PathVariable UUID id) {
    sql.delete("customs_tariffs", id);
  }

  @GetMapping("/supplier-items")
  @Operation(operationId = "listSupplierItems", summary = "Catalogue fournisseurs (prix, délais, minimum, multiple)")
  public JsonNode supplierItems() {
    return sql.list("SELECT s.*, s.unit_price::text AS unit_price_text, s.min_order_qty::text AS min_order_qty_text, s.order_multiple::text AS order_multiple_text,"
        + " (SELECT jsonb_build_object('code', u.code) FROM public.inventory_units u WHERE u.id = s.unit_id) AS purchase_unit, (SELECT to_jsonb(x) FROM (SELECT name FROM public.suppliers WHERE id = s.supplier_id) x) AS supplier,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name, unit FROM public.items WHERE id = s.item_id) x) AS item FROM public.supplier_items s ORDER BY s.created_at, s.id");
  }

  @PostMapping("/supplier-items")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createSupplierItem", summary = "Ajouter une ligne au catalogue fournisseur")
  public JsonNode createSupplierItem(@RequestBody Map<String, Object> body) {
    return sql.insert("supplier_items", body, SUPPLIER_ITEM);
  }

  @PatchMapping("/supplier-items/{id}")
  @Operation(operationId = "updateSupplierItem", summary = "Modifier une ligne du catalogue fournisseur")
  public JsonNode updateSupplierItem(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("supplier_items", id, stamp(body), SUPPLIER_ITEM);
  }

  @DeleteMapping("/supplier-items/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  @Operation(operationId = "deleteSupplierItem", summary = "Supprimer une ligne du catalogue fournisseur")
  public void deleteSupplierItem(@PathVariable UUID id) {
    sql.delete("supplier_items", id);
  }

  @GetMapping("/replenishment-rules")
  @Operation(operationId = "listReplenishmentRules", summary = "Règles de réapprovisionnement par article")
  public JsonNode rules() {
    return sql.list("SELECT r.*, (SELECT to_jsonb(x) FROM (SELECT code, name, unit FROM public.items WHERE id = r.item_id) x) AS item,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = r.warehouse_id) x) AS warehouse"
        + " FROM public.item_replenishment_rules r ORDER BY r.created_at, r.id");
  }

  @PostMapping("/replenishment-rules")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createReplenishmentRule", summary = "Créer une règle de réapprovisionnement")
  public JsonNode createRule(@RequestBody Map<String, Object> body) {
    return sql.insert("item_replenishment_rules", body, RULE);
  }

  @PatchMapping("/replenishment-rules/{id}")
  @Operation(operationId = "updateReplenishmentRule", summary = "Modifier une règle de réapprovisionnement")
  public JsonNode updateRule(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("item_replenishment_rules", id, stamp(body), RULE);
  }

  @DeleteMapping("/replenishment-rules/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  @Operation(operationId = "deleteReplenishmentRule", summary = "Supprimer une règle de réapprovisionnement")
  public void deleteRule(@PathVariable UUID id) {
    sql.delete("item_replenishment_rules", id);
  }

  @GetMapping("/warehouses")
  @Operation(operationId = "listProcurementWarehouses", summary = "Dépôts exploitables pour les achats")
  public JsonNode warehouses() {
    return sql.list("SELECT w.id,w.code,w.name,w.kind FROM public.warehouses w WHERE w.status='active' AND w.purpose='stock' ORDER BY w.code,w.id");
  }

  @GetMapping("/stock-projection")
  @Operation(operationId = "listStockProjection", summary = "Stock projeté : disponible + commandé − réservé")
  public JsonNode projection() {
    return sql.list("SELECT * FROM public.stock_projection_view");
  }

  @GetMapping("/stock-projection/by-warehouse")
  @Operation(operationId = "listStockProjectionByWarehouse", summary = "Stock et reliquats par dépôt, y compris les quantités sans affectation")
  public JsonNode projectionByWarehouse() {
    return sql.list("SELECT v.* FROM public.stock_projection_by_warehouse_view v ORDER BY v.item_id, v.warehouse_id");
  }

  @GetMapping("/replenishment-rule-scope")
  @Operation(operationId = "listReplenishmentRuleScope", summary = "Prévisionnel utilisé pour le calcul par règle")
  public JsonNode replenishmentRuleScope() {
    return sql.list("SELECT v.* FROM public.replenishment_rule_scope_view v ORDER BY v.rule_id");
  }

  @GetMapping("/replenishment-proposals")
  @Operation(operationId = "listReplenishmentProposals", summary = "Propositions de réapprovisionnement")
  public JsonNode proposals() {
    return sql.list("SELECT p.*, p.unit_price::text AS unit_price_text, (SELECT to_jsonb(x) FROM (SELECT code, name, unit FROM public.items WHERE id = p.item_id) x) AS item,"
        + " (SELECT to_jsonb(x) FROM (SELECT code, name FROM public.warehouses WHERE id = p.warehouse_id) x) AS warehouse,"
        + " (SELECT to_jsonb(x) FROM (SELECT name FROM public.suppliers WHERE id = p.supplier_id) x) AS supplier,"
        + " (SELECT to_jsonb(x) FROM (SELECT pr_number FROM public.purchase_requisitions WHERE id = p.requisition_id) x) AS requisition"
        + " FROM public.replenishment_proposals p ORDER BY p.created_at DESC, p.id");
  }

  @PostMapping("/replenishment-proposals/generate")
  @Operation(operationId = "generateReplenishmentProposals", summary = "Calculer les propositions (remplace les propositions en attente)")
  public JsonNode generate() {
    return sql.call("generate_replenishment_proposals");
  }

  @PostMapping("/replenishment-proposals/convert")
  @Operation(operationId = "convertReplenishmentProposals", summary = "Convertir les propositions en demandes par fournisseur, destination et date de besoin")
  public JsonNode convertProposals(@RequestBody Map<String, Object> body) {
    return sql.call("convert_replenishment_proposals", args("_ids", body.get("ids")));
  }

  public record ReplenishmentPrice(
      @Schema(types = {"string", "number"}, requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal amount,
      @Schema(requiredMode = Schema.RequiredMode.REQUIRED) String currency) {}

  @PostMapping("/replenishment-proposals/{id}/price")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  @Operation(operationId = "resolveReplenishmentProposalPrice", summary = "Confirmer une estimation manuelle en devise de société")
  public void resolveProposalPrice(@PathVariable UUID id, @RequestBody ReplenishmentPrice body) {
    sql.call("resolve_replenishment_proposal_price", args("_id", id, "_amount", replenishmentPriceText(body.amount()), "_currency", body.currency()));
  }

  private static String replenishmentPriceText(BigDecimal amount) {
    // The exponent can be much larger than the request. Bound its expansion before formatting.
    if (amount != null && amount.signum() >= 0
        && (amount.signum() == 0 || (long) amount.precision() - amount.scale() <= 14)) {
      BigDecimal normalized = amount.stripTrailingZeros();
      if (normalized.scale() <= 4) return normalized.toPlainString();
    }
    throw new ApiRefusal(422, "Confirmez un prix positif ou nul avec au plus quatorze chiffres entiers et quatre décimales");
  }

  @PostMapping("/replenishment-proposals/{id}/dismiss")
  @Operation(operationId = "dismissReplenishmentProposal", summary = "Écarter une proposition (motif)")
  public JsonNode dismiss(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.call("dismiss_replenishment_proposal", args("_id", id, "_reason", body.get("reason")));
  }

  private static Map<String, Object> stamp(Map<String, Object> body) {
    Map<String, Object> b = new LinkedHashMap<>(body);
    b.put("updated_at", java.time.OffsetDateTime.now().toString());
    return b;
  }

  /** Petit assembleur d'objet JSON pour les réponses composées. */
  static final class ObjectNodeBuilder {
    private final tools.jackson.databind.node.ObjectNode node = new tools.jackson.databind.ObjectMapper().createObjectNode();

    void put(String key, JsonNode value) {
      node.set(key, value);
    }

    JsonNode build() {
      return node;
    }
  }
}
