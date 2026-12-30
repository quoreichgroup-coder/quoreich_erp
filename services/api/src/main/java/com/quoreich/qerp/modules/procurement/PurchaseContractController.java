package com.quoreich.qerp.modules.procurement;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Contrats-cadres fournisseurs (V653, V654) et évaluation des fournisseurs (V655). Les tables sont en lecture seule :
 * toute écriture passe par les fonctions de la liste ; la consommation et les notes sont calculées à la lecture.
 */
@RestController
@RequestMapping("/api/v1/procurement")
@Tag(name = "Approvisionnement", description = "Contrats fournisseurs et évaluation des fournisseurs")
public class PurchaseContractController {

  static final Set<String> CONTRACT_ACTIONS =
      Set.of("purchase_contract_save", "purchase_contract_submit", "purchase_contract_decide", "purchase_contract_close", "purchase_contract_delete");

  private final Sql sql;

  public PurchaseContractController(Sql sql) {
    this.sql = sql;
  }

  @GetMapping("/contracts")
  @Operation(operationId = "listPurchaseContracts", summary = "Contrats fournisseurs avec leur état et leur consommation")
  public JsonNode contracts() {
    return sql.list("SELECT * FROM public.purchase_contract_usage ORDER BY created_at DESC, contract_number DESC");
  }

  @GetMapping("/contracts/{id}/lines")
  @Operation(operationId = "listPurchaseContractLines", summary = "Lignes d'un contrat : prix, quantité prévue, commandée et restante")
  public JsonNode lines(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.purchase_contract_line_usage WHERE contract_id = ? ORDER BY line_no", id);
  }

  @GetMapping("/contracts/{id}/orders")
  @Operation(operationId = "listPurchaseContractOrders", summary = "Commandes passées sur un contrat")
  public JsonNode orders(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.purchase_contract_orders WHERE contract_id = ? ORDER BY order_date DESC, po_number DESC", id);
  }

  @GetMapping("/contracts/{id}/events")
  @Operation(operationId = "listPurchaseContractEvents", summary = "Journal d'un contrat : décisions, avenants et versions remplacées")
  public JsonNode events(@PathVariable UUID id) {
    return sql.list("SELECT e.*, (SELECT p.full_name FROM public.profiles p WHERE p.id = e.created_by) AS author_name"
        + " FROM public.purchase_contract_events e WHERE e.contract_id = ? ORDER BY e.id DESC", id);
  }

  @PostMapping("/contracts/actions/{function}")
  @Operation(operationId = "runPurchaseContractAction", summary = "Opération sur un contrat (fonction de la liste autorisée, arguments nommés)")
  public JsonNode action(@PathVariable String function, @RequestBody(required = false) Map<String, Object> a) {
    if (!CONTRACT_ACTIONS.contains(function)) throw new ApiRefusal(404, "Opération inconnue : " + function);
    return sql.call(function, a == null ? Map.of() : a);
  }

  @GetMapping("/supplier-scores")
  @Operation(operationId = "listSupplierScores", summary = "Note des fournisseurs sur douze mois, avec le détail de chaque critère (fournisseur facultatif)")
  public JsonNode scores(@RequestParam(required = false) UUID supplierId) {
    return sql.list("SELECT * FROM public.purchase_supplier_scores(?::uuid)", supplierId == null ? null : supplierId.toString());
  }

  @GetMapping("/supplier-opinions")
  @Operation(operationId = "listSupplierOpinions", summary = "Avis donnés sur un fournisseur, du plus récent au plus ancien")
  public JsonNode opinions(@RequestParam UUID supplierId) {
    return sql.list("SELECT * FROM public.purchase_supplier_opinions WHERE supplier_id = ? ORDER BY created_at DESC", supplierId);
  }

  @PostMapping("/supplier-opinions")
  @Operation(operationId = "addSupplierOpinion", summary = "Donner son avis sur un fournisseur : note de 1 à 5 et commentaire")
  public JsonNode addOpinion(@RequestBody Map<String, Object> b) {
    return sql.call("purchase_supplier_opinion_add", Sql.args("_supplier", b.get("supplier_id"), "_rating", b.get("rating"), "_comment", b.get("comment")));
  }
}
