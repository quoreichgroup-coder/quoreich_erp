package com.quoreich.qerp.modules.assets;

import com.quoreich.qerp.platform.ApiRefusal;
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
 * Immobilisations (V75) : catégories (comptes contrôlés par la base), fiches, registre, amortissements
 * (calcul, contre-passation), cessions, paramètres. Les montants cumulés et la VNC sont tenus par la base.
 */
@RestController
@RequestMapping("/api/v1/assets")
@Tag(name = "Immobilisations", description = "Catégories, fiches, amortissements, cessions et paramètres")
public class AssetsController {

  static final Set<String> ACTIONS = Set.of("create_asset", "import_asset_opening_balances", "run_depreciation", "reverse_last_depreciation", "dispose_asset", "dispose_asset_from_ar_line", "cancel_asset_disposal", "assign_fixed_asset_role", "create_asset_from_ap_line", "cancel_asset_acquisition", "set_asset_location", "record_asset_movement");
  static final Set<String> CATEGORY = Set.of("name", "depreciation_method", "useful_life_years", "gl_asset_account_id", "gl_depreciation_account_id", "gl_expense_account_id");
  static final Set<String> SETTINGS = Set.of("declining_coef_short", "declining_coef_mid", "declining_coef_long", "first_month_prorata", "depreciation_close_control", "reserve_gl_accounts", "updated_at");

  private final Sql sql;

  public AssetsController(Sql sql) {
    this.sql = sql;
  }

  @PostMapping("/actions/{function}")
  @Operation(operationId = "runAssetsAction", summary = "Opération sur les immobilisations (fonction de la liste autorisée, arguments nommés)")
  public JsonNode action(@PathVariable String function, @RequestBody(required = false) Map<String, Object> a) {
    if (!ACTIONS.contains(function)) throw new ApiRefusal(404, "Opération inconnue : " + function);
    return sql.call(function, a == null ? Map.of() : a);
  }

  @GetMapping("/categories")
  @Operation(operationId = "listAssetCategories", summary = "Catégories d'immobilisations")
  public JsonNode categories() {
    return sql.list("SELECT * FROM public.asset_categories ORDER BY name");
  }

  @PostMapping("/categories")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createAssetCategory", summary = "Créer une catégorie (droit assets.settings ; comptes 2x / 28x / 68x)")
  public JsonNode createCategory(@RequestBody Map<String, Object> body) {
    return sql.insert("asset_categories", body, CATEGORY);
  }

  @PatchMapping("/categories/{id}")
  @Operation(operationId = "updateAssetCategory", summary = "Modifier une catégorie")
  public JsonNode updateCategory(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("asset_categories", id, body, CATEGORY);
  }

  @GetMapping
  @Operation(operationId = "listAssets", summary = "Immobilisations avec leur catégorie")
  public JsonNode assets() {
    return sql.list("SELECT * FROM public.asset_read_view ORDER BY asset_code");
  }

  @PostMapping
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createAsset", summary = "Créer une immobilisation (droit assets.manage ; cumul et VNC calculés)")
  public JsonNode createAsset(@RequestBody Map<String, Object> body) {
    return sql.call("create_asset", Map.of("_input", body));
  }

  @GetMapping("/register")
  @Operation(operationId = "listAssetRegister", summary = "Registre des immobilisations")
  public JsonNode register() {
    return sql.list("SELECT * FROM public.fixed_assets_register_view ORDER BY acquisition_date DESC");
  }

  @GetMapping("/locations")
  @Operation(operationId = "listAssetLocations", summary = "Localisations réutilisables de la société et immobilisations suivies dans le matériel")
  public JsonNode locations() {
    return sql.call("list_asset_locations", Map.of());
  }

  @GetMapping("/movements")
  @Operation(operationId = "listAssetMovements", summary = "Historique des transferts et affectations hors Stocks")
  public JsonNode movements() {
    return sql.list("SELECT * FROM public.asset_movement_events_read_view ORDER BY movement_date DESC, created_at DESC, id");
  }

  @GetMapping("/kpis")
  @Operation(operationId = "getAssetKpis", summary = "Indicateurs des immobilisations")
  public JsonNode kpis() {
    return sql.one("SELECT * FROM public.asset_kpis_view");
  }

  @GetMapping("/{id}/depreciation-plan")
  @Operation(operationId = "getAssetDepreciationPlan", summary = "Dotations enregistrées et projection par le moteur de la société, sans écriture")
  public JsonNode depreciationPlan(@PathVariable UUID id) {
    return sql.call("get_asset_depreciation_plan", Map.of("_asset", id.toString()));
  }

  @GetMapping("/{id}/cost-adjustments")
  @Operation(operationId = "listAssetCostAdjustments", summary = "Réductions du coût d'une immobilisation par un avoir fournisseur")
  public JsonNode costAdjustments(@PathVariable UUID id) {
    return sql.list("""
        SELECT x.id, x.adjustment_date, x.amount, x.depreciation_amount,
               CASE WHEN n.id IS NULL THEN NULL ELSE jsonb_build_object('credit_note_number', n.credit_note_number) END AS credit_note
          FROM public.asset_cost_adjustments x LEFT JOIN public.ap_credit_notes n ON n.id = x.ap_credit_note_id
         WHERE x.asset_id = ? ORDER BY x.adjustment_date, x.id""", id);
  }

  @GetMapping("/reporting")
  @Operation(operationId = "getAssetReporting", summary = "Dotations et valeurs de clôture mensuelles ; historique inconnu rendu indisponible")
  public JsonNode reporting(@RequestParam String from, @RequestParam String to) {
    return sql.call("get_asset_reporting", Map.of("_from", from, "_to", to));
  }

  @GetMapping("/acquisition-sources")
  @Operation(operationId = "listAssetAcquisitionSources", summary = "Lignes de factures fournisseurs comptabilisées éligibles à une fiche sans ressaisie")
  public JsonNode acquisitionSources() {
    return sql.call("list_asset_acquisition_sources", Map.of());
  }

  @GetMapping("/sale-invoice-sources")
  @Operation(operationId = "listAssetSaleInvoiceSources", summary = "Lignes de factures clients comptabilisées éligibles à une cession d’immobilisation")
  public JsonNode saleInvoiceSources() {
    return sql.call("list_asset_sale_invoice_sources", Map.of());
  }

  @GetMapping("/disposals")
  @Operation(operationId = "listAssetDisposals", summary = "Cessions et mises au rebut")
  public JsonNode disposals() {
    return sql.list("SELECT * FROM public.asset_disposals_read_view ORDER BY disposal_date DESC, id");
  }

  @GetMapping("/depreciation-runs")
  @Operation(operationId = "listDepreciationRuns", summary = "Calculs d'amortissement (24 derniers)")
  public JsonNode runs() {
    return sql.list("SELECT * FROM public.asset_depreciation_runs_read_view ORDER BY period DESC, id LIMIT 24");
  }

  @GetMapping("/depreciation-entries")
  @Operation(operationId = "listDepreciationEntries", summary = "Dotations (filtres facultatifs : immobilisation, plage de dates), avec l'immobilisation et la pièce")
  public JsonNode entries(@RequestParam(required = false) UUID assetId, @RequestParam(required = false) String from, @RequestParam(required = false) String to) {
    String a = assetId == null ? null : assetId.toString();
    return sql.list("SELECT * FROM public.asset_depreciation_entries_read_view d"
        + " WHERE (?::uuid IS NULL OR d.asset_id = ?::uuid) AND (?::date IS NULL OR d.period_date >= ?::date) AND (?::date IS NULL OR d.period_date <= ?::date)"
        + " ORDER BY d.period_date " + (a == null ? "DESC" : "ASC"), a, a, from, from, to, to);
  }

  @GetMapping("/depreciation-gaps")
  @Operation(operationId = "listAssetDepreciationGaps", summary = "Immobilisations amortissables sans dotation pour le mois (AAAA-MM), avec le niveau du contrôle de la société")
  public JsonNode depreciationGaps(@RequestParam String period) {
    return sql.list("SELECT * FROM public.asset_depreciation_gaps(?)", period);
  }

  @GetMapping("/register-accounts")
  @Operation(operationId = "listAssetRegisterAccounts", summary = "Registre à une date, par compte général : valeur brute (2x) et amortissements cumulés (28x)")
  public JsonNode registerAccounts(@RequestParam(required = false) String asOf) {
    return sql.list("SELECT * FROM public.asset_register_accounts(COALESCE(?::date, CURRENT_DATE)) ORDER BY kind DESC, code", asOf);
  }

  @GetMapping("/disposal-cancellations")
  @Operation(operationId = "listAssetDisposalCancellations", summary = "Cessions annulées, avec leur motif et leurs écritures")
  public JsonNode disposalCancellations() {
    return sql.list("SELECT c.*, a.asset_code, a.name AS asset_name FROM public.asset_disposal_cancellations c"
        + " JOIN public.asset_read_view a ON a.id = c.asset_id ORDER BY c.cancelled_at DESC");
  }

  @GetMapping("/settings")
  @Operation(operationId = "getAssetSettings", summary = "Paramètres des amortissements")
  public JsonNode settings() {
    return sql.one("SELECT * FROM public.asset_settings WHERE tenant_id = public.get_user_tenant_id(auth.uid())");
  }

  @PutMapping("/settings")
  @Operation(operationId = "saveAssetSettings", summary = "Enregistrer les paramètres des amortissements (droit assets.settings)")
  public JsonNode saveSettings(@RequestBody Map<String, Object> body) {
    Map<String, Object> b = new LinkedHashMap<>(body);
    b.put("updated_at", java.time.OffsetDateTime.now().toString());
    return sql.upsert("asset_settings", b, SETTINGS, List.of("tenant_id"));
  }

  @GetMapping("/role-audit")
  @Operation(operationId = "listFixedAssetRoleAudit", summary = "Journal complet des rôles des immobilisations")
  public JsonNode roleAudit() {
    return sql.list("SELECT * FROM public.fixed_asset_role_audit ORDER BY created_at DESC, id");
  }
}
