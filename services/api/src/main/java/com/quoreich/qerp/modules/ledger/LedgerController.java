package com.quoreich.qerp.modules.ledger;

import static com.quoreich.qerp.platform.Sql.args;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.Arrays;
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
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Grand livre (lot 3) : plan de comptes, écritures, balance, grand livre détaillé, périodes, lots, piste
 * d'audit, contrôles (V106), journaux et compteurs de pièces, attributs de comptes (V62), états (V63).
 */
@RestController
@RequestMapping("/api/v1/gl")
@Tag(name = "Grand livre", description = "Plan de comptes, écritures, balance, périodes, contrôles et états")
public class LedgerController {

  static final Set<String> ACCOUNT = Set.of("code", "name", "account_type", "parent_id", "is_active", "is_header", "normal_balance", "posting_mode",
      "reconcilable", "analytic_policy", "default_tax_code_id", "currency_mode", "custom_attributes", "chart_id");
  static final Set<String> CONTROL_SETTINGS = Set.of("large_entry_threshold", "duplicate_window_days", "backdating_days", "subledger_tolerance",
      "disabled_checks", "manual_approval", "manual_approval_threshold", "close_checklist_blocking", "updated_at");
  static final Set<String> TENANT_JOURNAL = Set.of("code", "label", "kind", "active", "sort_order");
  static final Set<String> RECURRING = Set.of("code", "description", "frequency", "day_of_month", "start_date", "end_date", "auto_reverse",
      "lines", "active");
  static final Set<String> DOCUMENT_SETTINGS = Set.of("show_signatures", "entry_signatures", "report_signatures", "report_note", "updated_at");
  static final Set<String> ATTRIBUTE = Set.of("key", "label", "data_type", "options", "required", "is_active", "sort_order");
  private static final ObjectMapper JSON = new ObjectMapper();

  private final Sql sql;
  private final JournalEntries entries;

  public LedgerController(Sql sql, JournalEntries entries) {
    this.sql = sql;
    this.entries = entries;
  }

  // ─── Plan de comptes ───

  @GetMapping("/transfers/{module}/settings")
  @Operation(operationId = "getGlTransferSettings", summary = "Réglages effectifs de passage au grand livre (droit accounting.transfer)")
  public JsonNode transferSettings(@PathVariable String module) {
    return sql.call("gl_transfer_configuration", args("_module", module));
  }

  @PutMapping("/transfers/{module}/settings")
  @Operation(operationId = "saveGlTransferSettings", summary = "Enregistrer le mode de passage au grand livre du module")
  public JsonNode saveTransferSettings(@PathVariable String module, @RequestBody Map<String, Object> body) {
    return sql.call("save_gl_transfer_configuration", args("_module", module, "_values", body));
  }

  @GetMapping("/transfers/{module}/preview")
  @Operation(operationId = "previewGlTransfer", summary = "Simuler toutes les écritures et lignes du futur transfert")
  public JsonNode previewTransfer(@PathVariable String module, @RequestParam java.time.LocalDate to) {
    return sql.call("gl_transfer_snapshot", args("_module", module, "_to", to.toString()));
  }

  @PostMapping("/transfers/{module}/post")
  @Operation(operationId = "postGlTransfer", summary = "Transférer les écritures après vérification de la simulation")
  public JsonNode postTransfer(@PathVariable String module, @RequestBody Map<String, Object> body) {
    return sql.call("transfer_gl_snapshot", args("_module", module, "_to", body.get("to"), "_token", body.get("token")));
  }

  /** V494 : écritures choisies et/ou lots entiers ; lecture seule, en POST parce que la sélection peut être longue. */
  @PostMapping("/transfers/selection/preview")
  @Operation(operationId = "previewGlSelectionTransfer", summary = "Simuler le transfert d'écritures ou de lots choisis (V494)")
  public JsonNode previewSelection(@RequestBody Map<String, Object> body) {
    return sql.call("gl_transfer_selection_snapshot", args("_entries", body.get("entries"), "_batches", body.get("batches")));
  }

  @PostMapping("/transfers/selection/post")
  @Operation(operationId = "postGlSelectionTransfer", summary = "Transférer les écritures ou les lots choisis, en entier ou pas du tout (V494)")
  public JsonNode postSelection(@RequestBody Map<String, Object> body) {
    return sql.call("transfer_gl_selection", args("_token", body.get("token"), "_entries", body.get("entries"), "_batches", body.get("batches")));
  }

  @GetMapping("/accounts")
  @Operation(operationId = "listGlAccounts", summary = "Plan de comptes (activeOnly pour les comptes imputables)")
  public JsonNode accounts(@RequestParam(defaultValue = "false") boolean activeOnly) {
    return activeOnly ? sql.list("SELECT id, code, name, account_type, is_active, is_header, posting_mode FROM public.gl_accounts WHERE is_active ORDER BY code")
        : sql.list("SELECT * FROM public.gl_accounts ORDER BY code");
  }

  @PostMapping("/accounts")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createGlAccount", summary = "Créer un compte (droit accounting.chart ; contrôles du référentiel)")
  public JsonNode createAccount(@RequestBody Map<String, Object> body) {
    return sql.insert("gl_accounts", body, ACCOUNT);
  }

  @PatchMapping("/accounts/{id}")
  @Operation(operationId = "updateGlAccount", summary = "Modifier un compte (code et type figés une fois utilisé)")
  public JsonNode updateAccount(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("gl_accounts", id, body, ACCOUNT);
  }

  @GetMapping("/accounts/{id}/history")
  @Operation(operationId = "listGlAccountHistory", summary = "Historique des modifications d'un compte")
  public JsonNode accountHistory(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.gl_account_history WHERE account_id = ?::uuid ORDER BY id DESC LIMIT 30", id.toString());
  }

  @GetMapping("/account-balances")
  @Operation(operationId = "listGlAccountBalances", summary = "Totaux débit / crédit par compte (écritures comptabilisées, contre-passées comprises)")
  public JsonNode balances() {
    // Une écriture contre-passée garde ses lignes : l'exclure en gardant sa contre-passation doublerait l'inverse (V157).
    return sql.list("SELECT l.account_id, sum(l.debit) AS debit, sum(l.credit) AS credit FROM public.journal_lines l"
        + " JOIN public.journal_entries e ON e.id = l.entry_id WHERE e.status IN ('posted', 'reversed') GROUP BY l.account_id");
  }

  @GetMapping("/balance")
  @Operation(operationId = "getGlBalance", summary = "Balance générale à six colonnes sur une période (V157)")
  public JsonNode balance(@RequestParam String from, @RequestParam String to, @RequestParam(defaultValue = "false") boolean withClosing) {
    return sql.list("SELECT * FROM public.gl_balance(?::date, ?::date, ?)", from, to, withClosing);
  }

  @GetMapping("/general-ledger")
  @Operation(operationId = "getGlGeneralLedger", summary = "Grand livre par compte et par période, report à nouveau et solde progressif (V157)")
  public JsonNode generalLedger(@RequestParam String from, @RequestParam String to, @RequestParam(required = false) UUID accountId,
      @RequestParam(defaultValue = "false") boolean withClosing) {
    return sql.list("SELECT * FROM public.gl_ledger(?::date, ?::date, ?::uuid, ?)", from, to, accountId == null ? null : accountId.toString(), withClosing);
  }

  @GetMapping("/document-settings")
  @Operation(operationId = "getGlDocumentSettings", summary = "Réglages d'impression des pièces et états comptables (V157)")
  public JsonNode documentSettings() {
    return sql.one("SELECT * FROM public.gl_document_setting()");
  }

  @PutMapping("/document-settings")
  @Operation(operationId = "saveGlDocumentSettings", summary = "Enregistrer les réglages d'impression (droit accounting.documents)")
  public JsonNode saveDocumentSettings(@RequestBody Map<String, Object> body) {
    Map<String, Object> b = new LinkedHashMap<>(body);
    b.put("updated_at", java.time.OffsetDateTime.now().toString());
    return sql.upsertWith("gl_document_settings", b, DOCUMENT_SETTINGS, List.of("tenant_id"), Map.of("updated_by", "auth.uid()"));
  }

  @GetMapping("/attribute-definitions")
  @Operation(operationId = "listGlAttributeDefinitions", summary = "Attributs personnalisés des comptes")
  public JsonNode attributes() {
    return sql.list("SELECT * FROM public.gl_account_attribute_definitions ORDER BY sort_order, label");
  }

  @PutMapping("/attribute-definitions")
  @Operation(operationId = "saveGlAttributeDefinition", summary = "Créer ou modifier un attribut (par clé ; droit accounting.chart_admin)")
  public JsonNode saveAttribute(@RequestBody Map<String, Object> body) {
    return sql.upsert("gl_account_attribute_definitions", body, ATTRIBUTE, List.of("tenant_id", "key"));
  }

  // ─── Écritures ───

  @GetMapping("/journal-entries")
  @Operation(operationId = "listJournalEntries", summary = "Écritures avec leurs lignes et comptes ; toutes sans paramètre, sinon par mois, lot, écriture ou recherche")
  public JsonNode journalEntries(@RequestParam(required = false) String period, @RequestParam(required = false) UUID lot,
      @RequestParam(required = false) String batch, @RequestParam(required = false) UUID entry, @RequestParam(required = false) String q,
      @RequestParam(required = false) Integer limit) {
    EntryScope scope = new EntryScope(period, lot, batch, entry, q, limit);
    if (!scope.isEmpty()) {
      EntryScope.Query scoped = scope.entries();
      return sql.list(scoped.sql(), scoped.args());
    }
    return sql.list("SELECT e.*, coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT l.*, (SELECT to_jsonb(a) FROM (SELECT id, code, name FROM public.gl_accounts"
        + " WHERE id = l.account_id) a) AS account FROM public.journal_lines l WHERE l.entry_id = e.id) x), '[]'::jsonb) AS lines"
        + " FROM public.journal_entries e ORDER BY e.entry_date DESC");
  }

  @GetMapping("/journal-entries/summary")
  @Operation(operationId = "summarizeJournalEntries", summary = "Nombre et totaux des écritures de la société par origine, statut et approbation, toutes dates et sur une plage (V499)")
  public JsonNode entrySummary(@RequestParam(required = false) String from, @RequestParam(required = false) String to) {
    return sql.list("SELECT * FROM public.gl_entry_summary(?::date, ?::date)", from, to);
  }

  @PostMapping("/journal-entries")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createJournalEntry", summary = "Écriture manuelle : brouillon, lignes, sections, comptabilisation, en une transaction")
  public JsonNode createEntry(@RequestBody Map<String, Object> body) {
    return entries.create(body);
  }

  @GetMapping("/journal-entries/{id}")
  @Operation(operationId = "getJournalEntry", summary = "Une écriture avec ses lignes (aperçu depuis une pièce)")
  public JsonNode entry(@PathVariable UUID id) {
    return sql.one("SELECT e.id, e.entry_number, e.entry_date, e.status, e.piece_number, e.journal_code, e.description, e.source, e.approval_status, e.entry_batch_id, e.revision,"
        + " (SELECT to_jsonb(b) FROM (SELECT batch_number FROM public.journal_batches WHERE id = e.batch_id) b) AS batch, coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT l.debit, l.credit, l.description,"
        + " l.account_id, l.cost_center, l.department, l.project, coalesce((SELECT jsonb_agg(jsonb_build_object('axis_id', a.axis_id, 'value_id', a.value_id))"
        + " FROM public.journal_line_analytics a WHERE a.line_id = l.id), '[]'::jsonb) AS journal_line_analytics,"
        + " (SELECT to_jsonb(a) FROM (SELECT code, name FROM public.gl_accounts WHERE id = l.account_id) a) AS account FROM public.journal_lines l WHERE l.entry_id = e.id) x), '[]'::jsonb) AS lines"
        + " FROM public.journal_entries e WHERE e.id = ?::uuid", id.toString());
  }

  @GetMapping("/transactions")
  @Operation(operationId = "listGlTransactions", summary = "Écritures du grand livre avec lot, journal, pièce et lignes ; toutes sans paramètre, sinon par mois, lot, écriture ou recherche")
  public JsonNode transactions(@RequestParam(required = false) String period, @RequestParam(required = false) UUID lot,
      @RequestParam(required = false) String batch, @RequestParam(required = false) UUID entry, @RequestParam(required = false) String q,
      @RequestParam(required = false) Integer limit) {
    EntryScope scope = new EntryScope(period, lot, batch, entry, q, limit);
    if (!scope.isEmpty()) {
      EntryScope.Query scoped = scope.transactions();
      return sql.list(scoped.sql(), scoped.args());
    }
    return sql.list("SELECT e.id, e.entry_number, e.piece_number, e.journal_code, e.entry_date, e.description, e.source, e.status, e.approval_status,"
        + " (SELECT to_jsonb(b) FROM (SELECT batch_number FROM public.journal_batches WHERE id = e.batch_id) b) AS batch,"
        // Lot de saisie d'origine (V492), même forme que la lecture Supabase.
        + " (SELECT jsonb_agg(jsonb_build_object('entry_batch', (SELECT to_jsonb(b) FROM (SELECT id, batch_number FROM public.ar_invoice_batches WHERE id = i.entry_batch_id) b)))"
        + " FROM public.ar_invoices i WHERE i.journal_entry_id = e.id) AS ar_invoices,"
        + " (SELECT jsonb_agg(jsonb_build_object('entry_batch', (SELECT to_jsonb(b) FROM (SELECT id, batch_number FROM public.ap_invoice_batches WHERE id = i.entry_batch_id) b)))"
        + " FROM public.ap_invoices i WHERE i.journal_entry_id = e.id) AS ap_invoices, e.entry_batch_id,"
        + " (SELECT to_jsonb(b) FROM (SELECT id, batch_number, description FROM public.gl_entry_batches WHERE id = e.entry_batch_id) b) AS entry_batch,"
        + " coalesce((SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT l.debit, l.credit, l.description, (SELECT to_jsonb(a) FROM (SELECT code, name FROM public.gl_accounts"
        + " WHERE id = l.account_id) a) AS account FROM public.journal_lines l WHERE l.entry_id = e.id) x), '[]'::jsonb) AS lines"
        + " FROM public.journal_entries e ORDER BY e.entry_date DESC, e.piece_number DESC");
  }

  @PutMapping("/journal-entries/{id}")
  @Operation(operationId = "updateJournalEntry", summary = "Corriger un brouillon d'écriture manuelle, en-tête et lignes, puis le comptabiliser au besoin (V496)")
  public JsonNode updateEntry(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return entries.update(id, body);
  }

  @DeleteMapping("/journal-entries/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  @Operation(operationId = "deleteJournalEntry", summary = "Supprimer un brouillon d'écriture manuelle (V496)")
  public void deleteEntry(@PathVariable UUID id) {
    sql.call("delete_journal_entry", args("_id", id));
  }

  @GetMapping("/journal-entries/{id}/maintenance-orders")
  @Operation(operationId = "listJournalEntryMaintenanceOrders", summary = "Ordres de maintenance liés à une écriture (V478)")
  public JsonNode maintenanceOrders(@PathVariable UUID id) {
    return sql.call("journal_entry_maintenance_orders", args("_entry", id));
  }

  @GetMapping("/journal-entries/{id}/origins")
  @Operation(operationId = "getGlTransferOrigins", summary = "Explorer les écritures d'origine d'un regroupement dans la société courante")
  public JsonNode transferOrigins(@PathVariable UUID id) {
    return sql.call("gl_transfer_origins", args("_entry_id", id));
  }

  // ─── V368 : déclaration de TVA préparée, concordance avec le grand livre ───

  @GetMapping("/vat-returns/preview")
  @Operation(operationId = "previewGlVatReturn", summary = "Déclaration de TVA d'une période, calculée depuis les pièces et comparée au grand livre")
  public JsonNode vatReturnPreview(@RequestParam java.time.LocalDate from, @RequestParam java.time.LocalDate to) {
    return sql.call("vat_return_preview", args("_from", from, "_to", to));
  }

  @GetMapping("/vat-returns")
  @Operation(operationId = "listGlVatReturns", summary = "Déclarations de TVA gelées ou annulées, les plus récentes d'abord")
  public JsonNode vatReturns() {
    return sql.list("SELECT id, period_from, period_to, status, output_vat, input_vat, previous_credit, vat_due, credit_to_carry, gl_gap,"
        + " sha256, note, settlement_entry_id, settlement_reversal_entry_id, frozen_by, frozen_at, cancel_reason, cancelled_by, cancelled_at FROM public.gl_vat_returns ORDER BY period_to DESC, frozen_at DESC");
  }

  @GetMapping("/vat-returns/{id}")
  @Operation(operationId = "getGlVatReturn", summary = "Déclaration de TVA gelée avec sa photographie")
  public JsonNode vatReturn(@PathVariable UUID id) {
    return sql.one("SELECT * FROM public.gl_vat_returns WHERE id = ?", id);
  }

  @PostMapping("/vat-returns")
  @Operation(operationId = "freezeGlVatReturn", summary = "Geler la déclaration d'une période terminée ; un écart avec le grand livre exige une justification")
  public JsonNode freezeVatReturn(@RequestBody Map<String, Object> body) {
    return sql.call("freeze_vat_return", args("_from", body.get("from"), "_to", body.get("to"), "_note", body.get("note")));
  }

  @PostMapping("/vat-returns/{id}/cancel")
  @Operation(operationId = "cancelGlVatReturn", summary = "Annuler la déclaration gelée la plus récente, avec motif")
  public JsonNode cancelVatReturn(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.call("cancel_vat_return", args("_id", id, "_reason", body.get("reason")));
  }

  @GetMapping("/vat-deferred")
  @Operation(operationId = "listVatDeferredItems", summary = "TVA à l'encaissement en attente : part exigible et part restante par facture (V544)")
  public JsonNode vatDeferred() {
    return sql.list("SELECT * FROM public.vat_deferred_items() ORDER BY side, invoice_date, invoice_number");
  }

  @GetMapping("/vat-settings")
  @Operation(operationId = "getGlVatSettings", summary = "Paramètre TVA de la société (liquidation passée au gel)")
  public JsonNode vatSettings() {
    return sql.list("SELECT post_settlement, updated_at FROM public.gl_vat_settings");
  }

  @PutMapping("/vat-settings")
  @Operation(operationId = "setGlVatSettings", summary = "Passer ou non l'écriture de liquidation au gel d'une déclaration")
  public JsonNode setVatSettings(@RequestBody Map<String, Object> body) {
    return sql.call("set_vat_settings", args("_post_settlement", body.get("post_settlement")));
  }

  @GetMapping("/vat-returns/{id}/recheck")
  @Operation(operationId = "recheckGlVatReturn", summary = "Revérifier une déclaration gelée : empreinte et mouvements depuis le gel")
  public JsonNode recheckVatReturn(@PathVariable UUID id) {
    return sql.call("vat_return_recheck", args("_id", id));
  }

  // ─── V363 : lettrage manuel, partiel et délettrage ───

  @GetMapping("/lettering/accounts")
  @Operation(operationId = "listGlLetterableAccounts", summary = "Comptes lettrables de la société")
  public JsonNode letterableAccounts() {
    return sql.list("SELECT * FROM public.gl_letterable_accounts()");
  }

  @GetMapping("/lettering/open-items")
  @Operation(operationId = "listGlOpenItems", summary = "Lignes non soldées d'un compte à une date, avec leur lettrage partiel")
  public JsonNode openItems(@RequestParam UUID accountId, @RequestParam(required = false) java.time.LocalDate asOf) {
    return sql.list("SELECT * FROM public.gl_open_items(?, COALESCE(?::date, current_date))", accountId, asOf);
  }

  @GetMapping("/lettering/proposals")
  @Operation(operationId = "listGlLetteringProposals", summary = "Propositions de lettrage : débit et crédit de même montant")
  public JsonNode letteringProposals(@RequestParam UUID accountId) {
    return sql.list("SELECT * FROM public.gl_lettering_proposals(?)", accountId);
  }

  @GetMapping("/letterings")
  @Operation(operationId = "listGlLetterings", summary = "Historique des lettrages d'un compte")
  public JsonNode letterings(@RequestParam UUID accountId) {
    return sql.list("SELECT * FROM public.gl_letterings WHERE account_id = ? ORDER BY created_at DESC", accountId);
  }

  @PostMapping("/letterings")
  @Operation(operationId = "letterGlLines", summary = "Lettrer des lignes : complet si débit = crédit, sinon partiel")
  public JsonNode letter(@RequestBody Map<String, Object> body) {
    Object ids = body.get("line_ids");
    return sql.call("letter_gl_lines", args("_line_ids", ids, "_note", body.get("note")));
  }

  @PostMapping("/letterings/{id}/cancel")
  @Operation(operationId = "unletterGl", summary = "Délettrer un groupe, avec motif ; l'historique est conservé")
  public JsonNode unletter(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.call("unletter_gl", args("_lettering_id", id, "_reason", body.get("reason")));
  }

  // ─── V365 : écritures d'abonnement et extournes ───

  @GetMapping("/recurring-entries")
  @Operation(operationId = "listGlRecurringEntries", summary = "Modèles d'écritures d'abonnement")
  public JsonNode recurringEntries() {
    return sql.list("SELECT * FROM public.gl_recurring_entries ORDER BY code");
  }

  @PostMapping("/recurring-entries")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createGlRecurringEntry", summary = "Créer un modèle d'écriture d'abonnement")
  public JsonNode createRecurringEntry(@RequestBody Map<String, Object> body) {
    return sql.insert("gl_recurring_entries", body, RECURRING, Map.of("created_by", "auth.uid()"));
  }

  @PutMapping("/recurring-entries/{id}")
  @Operation(operationId = "updateGlRecurringEntry", summary = "Modifier un modèle (les échéances futures suivent)")
  public JsonNode updateRecurringEntry(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("gl_recurring_entries", id, body, RECURRING);
  }

  @GetMapping("/recurring-runs")
  @Operation(operationId = "listGlRecurringRuns", summary = "Exécutions des modèles, avec leur écriture et leur extourne")
  public JsonNode recurringRuns() {
    return sql.list("SELECT r.*, t.code, e.piece_number, x.piece_number AS reversal_piece_number FROM public.gl_recurring_runs r"
        + " JOIN public.gl_recurring_entries t ON t.id = r.template_id JOIN public.journal_entries e ON e.id = r.entry_id"
        + " LEFT JOIN public.journal_entries x ON x.id = r.reversal_entry_id ORDER BY r.run_date DESC, t.code LIMIT 500");
  }

  @PostMapping("/recurring-entries/run")
  @Operation(operationId = "runGlRecurringEntries", summary = "Simuler ou générer les écritures dues et les extournes jusqu'à une date")
  public JsonNode runRecurring(@RequestBody Map<String, Object> body) {
    return sql.call("run_gl_recurring_entries", args("_up_to", body.get("up_to"), "_simulate", !Boolean.FALSE.equals(body.get("simulate"))));
  }

  // ─── V364 : cockpit de clôture mensuelle ───

  @GetMapping("/close/checklist")
  @Operation(operationId = "getGlCloseChecklist", summary = "Contrôles de clôture d'une période (AAAA-MM), calculés par la base")
  public JsonNode closeChecklist(@RequestParam String period) {
    return sql.list("SELECT * FROM public.gl_close_checklist(?) ORDER BY seq", period);
  }

  @GetMapping("/close/evidence")
  @Operation(operationId = "listGlCloseEvidence", summary = "Justifications et photographies de clôture d'une période")
  public JsonNode closeEvidence(@RequestParam String period) {
    return sql.list("SELECT e.* FROM public.gl_close_evidence e WHERE e.period = ? ORDER BY e.created_at DESC", period);
  }

  @PostMapping("/close/justifications")
  @Operation(operationId = "justifyGlCloseWarnings", summary = "Justifier les exceptions non critiques avant la clôture")
  public JsonNode justifyClose(@RequestBody Map<String, Object> body) {
    return sql.call("justify_gl_close_warnings", args("_period", body.get("period"), "_justification", body.get("justification")));
  }

  // ─── V362 : reprise des soldes d'ouverture ───

  @GetMapping("/opening-ap-concordance")
  @Operation(operationId = "getGlOpeningApConcordance", summary = "Concordance du 401 repris au grand livre avec les factures fournisseurs reprises à la même date")
  public JsonNode openingApConcordance(@RequestParam("date") String date, @RequestParam(value = "importId", required = false) UUID importId) {
    return sql.call("gl_opening_ap_concordance", args("_balance_date", date, "_import_id", importId));
  }

  @GetMapping("/opening-ar-concordance")
  @Operation(operationId = "getGlOpeningArConcordance", summary = "Concordance du 411 repris au grand livre avec les factures clients reprises à la même date (V543)")
  public JsonNode openingArConcordance(@RequestParam("date") String date, @RequestParam(value = "importId", required = false) UUID importId) {
    return sql.call("gl_opening_ar_concordance", args("_balance_date", date, "_import_id", importId));
  }

  @GetMapping("/opening-reference")
  @Operation(operationId = "getGlOpeningReference", summary = "Date des soldes de la dernière reprise validée, sinon préparée (lisible avec ap.opening_import)")
  public JsonNode openingReference() {
    return sql.call("gl_opening_reference", args());
  }

  @GetMapping("/opening-settings")
  @Operation(operationId = "getGlOpeningSettings", summary = "Paramètre du contrôle de concordance des reprises (off, warn, block)")
  public JsonNode openingSettings() {
    return sql.list("SELECT ap_concordance, ar_concordance, updated_at FROM public.gl_opening_settings");
  }

  @PutMapping("/opening-settings")
  @Operation(operationId = "setGlOpeningSettings", summary = "Régler le contrôle de concordance des reprises : off, warn (défaut) ou block")
  public JsonNode setOpeningSettings(@RequestBody Map<String, Object> body) {
    if (body.get("ar_concordance") != null) return sql.call("set_gl_opening_ar_concordance", args("_ar_concordance", body.get("ar_concordance")));
    return sql.call("set_gl_opening_settings", args("_ap_concordance", body.get("ap_concordance")));
  }

  @GetMapping("/opening-imports")
  @Operation(operationId = "listGlOpeningImports", summary = "Reprises des soldes d'ouverture de la société")
  public JsonNode openingImports() {
    return sql.list("SELECT * FROM public.gl_opening_imports WHERE tenant_id = public.get_user_tenant_id(auth.uid()) ORDER BY created_at DESC");
  }

  @GetMapping("/opening-imports/{id}/rows")
  @Operation(operationId = "listGlOpeningImportRows", summary = "Lignes contrôlées d'une reprise des soldes")
  public JsonNode openingImportRows(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.gl_opening_import_rows WHERE import_id = ? ORDER BY row_no", id);
  }

  @PostMapping("/opening-imports")
  @Operation(operationId = "prepareGlOpeningImport", summary = "Préparer une reprise des soldes (contrôle ligne par ligne, rien n'est comptabilisé)")
  public JsonNode prepareOpeningImport(@RequestBody Map<String, Object> body) {
    return sql.call("prepare_gl_opening_import", args("_balance_date", body.get("balance_date"), "_file_name", body.get("file_name"),
        "_rows", body.get("rows")));
  }

  @PostMapping("/opening-imports/{id}/validate")
  @Operation(operationId = "validateGlOpeningImport", summary = "Valider une reprise (seconde personne) : une écriture d'ouverture")
  public JsonNode validateOpeningImport(@PathVariable UUID id) {
    return sql.call("validate_gl_opening_import", args("_import_id", id));
  }

  @PostMapping("/opening-imports/{id}/cancel")
  @Operation(operationId = "cancelGlOpeningImport", summary = "Annuler une reprise préparée")
  public JsonNode cancelOpeningImport(@PathVariable UUID id) {
    return sql.call("cancel_gl_opening_import", args("_import_id", id));
  }

  @PostMapping("/opening-imports/{id}/reverse")
  @Operation(operationId = "reverseGlOpeningImport", summary = "Contre-passer une reprise des soldes comptabilisée (même date, motif obligatoire)")
  public JsonNode reverseOpeningImport(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.call("reverse_gl_opening_import", args("_import_id", id, "_reason", body.get("reason")));
  }

  @GetMapping("/entry-imports")
  @Operation(operationId = "listGlEntryImports", summary = "Imports d'écritures courantes de la société (V420)")
  public JsonNode entryImports() {
    return sql.list("SELECT * FROM public.gl_entry_imports WHERE tenant_id = public.get_user_tenant_id(auth.uid()) ORDER BY created_at DESC");
  }

  @GetMapping("/entry-imports/{id}/rows")
  @Operation(operationId = "listGlEntryImportRows", summary = "Lignes contrôlées d'un import d'écritures")
  public JsonNode entryImportRows(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.gl_entry_import_rows WHERE import_id = ? ORDER BY row_no", id);
  }

  @PostMapping("/entry-imports")
  @Operation(operationId = "prepareGlEntryImport", summary = "Préparer un import d'écritures (contrôle par ligne et par pièce, rien n'est comptabilisé)")
  public JsonNode prepareEntryImport(@RequestBody Map<String, Object> body) {
    return sql.call("prepare_gl_entry_import", args("_file_name", body.get("file_name"), "_rows", body.get("rows")));
  }

  @PostMapping("/entry-imports/{id}/validate")
  @Operation(operationId = "validateGlEntryImport", summary = "Valider un import (seconde personne) : une écriture manuelle par pièce")
  public JsonNode validateEntryImport(@PathVariable UUID id) {
    return sql.call("validate_gl_entry_import", args("_import_id", id));
  }

  @PostMapping("/entry-imports/{id}/cancel")
  @Operation(operationId = "cancelGlEntryImport", summary = "Annuler un import d'écritures préparé")
  public JsonNode cancelEntryImport(@PathVariable UUID id) {
    return sql.call("cancel_gl_entry_import", args("_import_id", id));
  }

  @PostMapping("/journal-entries/post")
  @Operation(operationId = "postManualJournalEntries", summary = "Comptabiliser des écritures manuelles en brouillon, chacune avec son résultat (V494)")
  public JsonNode postManual(@RequestBody Map<String, Object> body) {
    return sql.call("post_manual_journal_entries", args("_entries", body.get("entries"), "_simulate", Boolean.TRUE.equals(body.get("simulate"))));
  }

  @GetMapping("/entry-batches")
  @Operation(operationId = "listGlEntryBatches", summary = "Lots de saisie des écritures manuelles, avec leur état calculé (V495)")
  public JsonNode entryBatches() {
    return sql.list("SELECT * FROM public.gl_entry_batch_summary ORDER BY created_at DESC, batch_number DESC");
  }

  @PostMapping("/entry-batches")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createGlEntryBatch", summary = "Créer un lot de saisie nommé (V495)")
  public JsonNode createEntryBatch(@RequestBody Map<String, Object> body) {
    return sql.call("create_gl_entry_batch", args("_description", body.get("description")));
  }

  @DeleteMapping("/entry-batches/{id}")
  @ResponseStatus(HttpStatus.NO_CONTENT)
  @Operation(operationId = "deleteGlEntryBatch", summary = "Supprimer un lot de saisie vide (V495)")
  public void deleteEntryBatch(@PathVariable UUID id) {
    sql.call("delete_gl_entry_batch", args("_batch", id));
  }

  @PostMapping("/journal-entries/move")
  @Operation(operationId = "moveJournalEntriesToBatch", summary = "Ranger des brouillons dans un lot de saisie, ou les en sortir (V495)")
  public JsonNode moveEntries(@RequestBody Map<String, Object> body) {
    return sql.call("move_journal_entries_to_batch", args("_entries", body.get("entries"), "_batch", body.get("batch")));
  }

  @PostMapping("/journal-entries/{id}/submit")
  @Operation(operationId = "submitJournalEntry", summary = "Soumettre une écriture manuelle à approbation (V361)")
  public JsonNode submit(@PathVariable UUID id) {
    return sql.call("submit_journal_entry", args("_entry_id", id));
  }

  @PostMapping("/journal-entries/{id}/decision")
  @Operation(operationId = "decideJournalEntry", summary = "Approuver (et comptabiliser) ou rejeter une écriture soumise (V361)")
  public JsonNode decide(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.call("decide_journal_entry", args("_entry_id", id, "_approve", Boolean.TRUE.equals(body.get("approve")),
        "_comment", body.get("comment")));
  }

  @PostMapping("/journal-entries/{id}/reverse")
  @Operation(operationId = "reverseJournalEntry", summary = "Contre-passer une écriture comptabilisée (motif)")
  public JsonNode reverse(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.call("reverse_journal_entry", args("_entry_id", id, "_reverse_date", body.getOrDefault("reverse_date", java.time.LocalDate.now().toString()),
        "_reason", body.getOrDefault("reason", "Contre-passation")));
  }

  @GetMapping("/journal-entries/count")
  @Operation(operationId = "countPostedJournalEntries", summary = "Nombre d'écritures comptabilisées ou contre-passées dans une plage (historique disponible)")
  public long count(@RequestParam(required = false) String from, @RequestParam String to) {
    return sql.value(Long.class, "SELECT count(*) FROM public.journal_entries WHERE status IN ('posted', 'reversed') AND (?::date IS NULL OR entry_date >= ?::date)"
        + " AND entry_date <= ?::date", from, from, to);
  }

  // ─── Balance, grand livre, périodes, états ───

  @GetMapping("/trial-balance")
  @Operation(operationId = "listTrialBalance", summary = "Balance générale")
  public JsonNode trialBalance() {
    return sql.list("SELECT * FROM public.gl_trial_balance ORDER BY code");
  }

  @GetMapping("/ledger")
  @Operation(operationId = "listLedgerDetail", summary = "Grand livre détaillé (filtre facultatif par compte)")
  public JsonNode ledger(@RequestParam(required = false) UUID accountId) {
    String a = accountId == null ? null : accountId.toString();
    return sql.list("SELECT * FROM public.gl_ledger_detail WHERE (?::uuid IS NULL OR account_id = ?::uuid) ORDER BY entry_date, entry_number", a, a);
  }

  @GetMapping("/periods")
  @Operation(operationId = "listGlPeriods", summary = "Périodes du grand livre et leurs totaux")
  public JsonNode periods() {
    return sql.list("SELECT * FROM public.gl_periods_view ORDER BY period DESC");
  }

  @PostMapping("/periods/{period}/close")
  @Operation(operationId = "closeGlPeriod", summary = "Clôturer une période du grand livre (sous-livres d'abord)")
  public JsonNode closePeriod(@PathVariable String period) {
    return sql.call("close_gl_period", args("_period", period));
  }

  @PostMapping("/periods/{period}/reopen")
  @Operation(operationId = "reopenGlPeriod", summary = "Rouvrir une période (motif ; calendrier fiscal central)")
  public JsonNode reopenPeriod(@PathVariable String period, @RequestBody Map<String, Object> body) {
    return sql.call("set_period_status", args("_period", period, "_module", "GL", "_status", "open", "_reason", body.get("reason")));
  }

  @GetMapping("/sig")
  @Operation(operationId = "listGlSig", summary = "Soldes intermédiaires de gestion par période")
  public JsonNode sig(@RequestParam(required = false) String from, @RequestParam(required = false) String to) {
    return sql.list("SELECT * FROM public.gl_sig_view WHERE (?::text IS NULL OR period >= ?::text) AND (?::text IS NULL OR period <= ?::text) ORDER BY period",
        from, from, to, to);
  }

  @GetMapping("/financial-statement")
  @Operation(operationId = "getFinancialStatement", summary = "État par rubriques (CR / bilan SYSCOHADA) sur une plage")
  public JsonNode statement(@RequestParam String layout, @RequestParam(required = false) String from, @RequestParam String to) {
    return sql.call("financial_statement", args("_layout", layout, "_from", from, "_to", to));
  }

  @GetMapping("/report-layouts")
  @Operation(operationId = "listReportLayouts", summary = "Modèles d'états financiers : nature et rubriques de contrôle (V422)")
  public JsonNode reportLayouts() {
    return sql.list("SELECT l.code, l.name, l.kind, coalesce((SELECT jsonb_object_agg(r.control_role, r.code) FROM public.report_lines r"
        + " WHERE r.layout_code = l.code AND r.control_role IS NOT NULL), '{}'::jsonb) AS controls FROM public.report_layouts l ORDER BY l.code");
  }

  @GetMapping("/automation-baseline")
  @Operation(operationId = "listGlAutomationBaseline", summary = "Mesure de base de la saisie (WP31, V450) : écritures par mois, journal et origine (générée, abonnement, importée, manuelle, contre-passation, reprise)")
  public JsonNode automationBaseline(@RequestParam String from, @RequestParam String to) {
    return sql.list("SELECT * FROM public.gl_automation_baseline(?::date, ?::date)", from, to);
  }

  @GetMapping("/production-orders/{id}/entries")
  @Operation(operationId = "listProductionOrderEntries", summary = "Écritures d'un ordre de fabrication : mouvements de stock et clôture (V636)")
  public JsonNode productionOrderEntries(@PathVariable UUID id) {
    return sql.list("SELECT * FROM public.production_order_entries(?)", id);
  }

  @GetMapping("/cash-flow-details")
  @Operation(operationId = "listCashFlowDetails", summary = "Détail du tableau des flux par compte et par sens (V122) : contrôles (sans effet de trésorerie, non classé), ou la rubrique demandée (V367)")
  public JsonNode cashFlowDetails(@RequestParam String layout, @RequestParam String from, @RequestParam String to,
      @RequestParam(required = false) String line) {
    if (line != null && !line.isBlank()) {
      return sql.list("SELECT * FROM public.cash_flow_details(?, ?::date, ?::date) WHERE line_code = ?", layout, from, to, line);
    }
    return sql.list("SELECT * FROM public.cash_flow_details(?, ?::date, ?::date) d WHERE EXISTS (SELECT 1 FROM public.report_lines r"
        + " WHERE r.layout_code = ? AND r.code = d.line_code AND r.control_role IN ('non_cash', 'unclassified'))", layout, from, to, layout);
  }

  @GetMapping("/financial-statement/accounts")
  @Operation(operationId = "listFinancialStatementAccounts", summary = "Comptes d'une rubrique du compte de résultat ou du bilan, signés comme la rubrique (V367)")
  public JsonNode statementAccounts(@RequestParam String layout, @RequestParam(required = false) String from, @RequestParam String to,
      @RequestParam String line) {
    return sql.call("financial_statement_accounts", args("_layout", layout, "_from", from, "_to", to, "_line", line));
  }

  @GetMapping("/annex-notes")
  @Operation(operationId = "listAnnexNotes", summary = "Référentiel des notes annexes (V123)")
  public JsonNode annexNotes() {
    return sql.list("SELECT code, title, line_order, kind, normal_side, guidance FROM public.annex_notes ORDER BY line_order");
  }

  @GetMapping("/annex-notes/{code}/lines")
  @Operation(operationId = "listAnnexNoteLines", summary = "Lignes chiffrées d'une note annexe, par compte et par rubrique")
  public JsonNode annexNoteLines(@PathVariable String code, @RequestParam String from, @RequestParam String to) {
    return sql.list("SELECT * FROM public.annex_note_lines(?, ?::date, ?::date)", code, from, to);
  }

  @GetMapping("/annex-notes/texts")
  @Operation(operationId = "listAnnexNoteTexts", summary = "Commentaires des notes annexes à une date d'arrêté")
  public JsonNode annexNoteTexts(@RequestParam String periodEnd) {
    return sql.list("SELECT note_code, body, updated_at FROM public.annex_note_texts WHERE tenant_id = public.get_user_tenant_id(auth.uid()) AND period_end = ?::date", periodEnd);
  }

  @PutMapping("/annex-notes/{code}/text")
  @Operation(operationId = "saveAnnexNoteText", summary = "Rédiger le commentaire d'une note annexe (droit accounting.annex)")
  public JsonNode saveAnnexNoteText(@PathVariable String code, @RequestBody Map<String, Object> b) {
    if (b.get("period_end") == null) throw new ApiRefusal(400, "Date d'arrêté obligatoire");
    return sql.upsertWith("annex_note_texts", Map.of("note_code", code, "period_end", b.get("period_end"), "body", b.get("body") == null ? "" : b.get("body")),
        Set.of("note_code", "period_end", "body", "updated_at", "updated_by"), List.of("tenant_id", "note_code", "period_end"),
        Map.of("updated_at", "now()", "updated_by", "auth.uid()"));
  }

  @GetMapping("/company")
  @Operation(operationId = "getGlCompany", summary = "Devise et début d'exercice de la société")
  public JsonNode company() {
    return sql.one("SELECT t.currency, t.fiscal_year_start,"
        + " (SELECT to_jsonb(y) FROM (SELECT start_date, end_date FROM public.fiscal_years WHERE tenant_id = t.id AND CURRENT_DATE BETWEEN start_date AND end_date LIMIT 1) y) AS fiscal_year"
        + " FROM public.tenants t WHERE t.id = public.get_user_tenant_id(auth.uid())");
  }

  // ─── Lots, journaux, audit ───

  @GetMapping("/batches")
  @Operation(operationId = "listGlBatches", summary = "Lots du grand livre (filtre facultatif par journaux)")
  public JsonNode batches(@RequestParam(required = false) String journals) {
    String j = journals == null || journals.isBlank() ? null : "{" + String.join(",", Arrays.stream(journals.split(",")).map(String::trim).toList()) + "}";
    return sql.list("SELECT * FROM public.journal_batch_summary WHERE (?::text[] IS NULL OR journal_code = ANY (?::text[])) ORDER BY period DESC", j, j);
  }

  @GetMapping("/journals")
  @Operation(operationId = "listAccountingJournals", summary = "Journaux et compteurs de pièces de la société")
  public JsonNode journals() {
    ObjectNode out = JSON.createObjectNode();
    out.set("journals", sql.list("SELECT code, label, kind, sort_order, is_reference, active FROM public.company_journals ORDER BY sort_order, code"));
    out.set("counters", sql.list("SELECT journal_code, year, last_value FROM public.journal_piece_counters ORDER BY year DESC"));
    return out;
  }

  @GetMapping("/company-journals")
  @Operation(operationId = "listTenantJournals", summary = "Journaux propres à la société (V366)")
  public JsonNode tenantJournals() {
    return sql.list("SELECT * FROM public.tenant_journals ORDER BY sort_order, code");
  }

  @PostMapping("/company-journals")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createTenantJournal", summary = "Créer un journal de la société (droit accounting.chart_admin)")
  public JsonNode createTenantJournal(@RequestBody Map<String, Object> body) {
    return sql.insert("tenant_journals", body, TENANT_JOURNAL, Map.of("created_by", "auth.uid()"));
  }

  @PutMapping("/company-journals/{id}")
  @Operation(operationId = "updateTenantJournal", summary = "Modifier ou désactiver un journal de la société")
  public JsonNode updateTenantJournal(@PathVariable UUID id, @RequestBody Map<String, Object> body) {
    return sql.update("tenant_journals", id, body, TENANT_JOURNAL);
  }

  @GetMapping("/journal-sources")
  @Operation(operationId = "listJournalSources", summary = "Origines d'écriture, journal de référence et règle de la société")
  public JsonNode journalSources() {
    return sql.list("SELECT * FROM public.gl_journal_source_map ORDER BY sort_order, source");
  }

  @PutMapping("/journal-sources/{source}")
  @Operation(operationId = "setJournalSourceRule", summary = "Orienter une origine vers un journal ; journal vide = règle retirée")
  public JsonNode setJournalSourceRule(@PathVariable String source, @RequestBody Map<String, Object> body) {
    Object journal = body.get("journal_code");
    if (journal == null || journal.toString().isBlank()) {
      sql.deleteWhereAny("gl_journal_source_rules", "source = ?", source);
      return JSON.createObjectNode().put("source", source);
    }
    Map<String, Object> row = new LinkedHashMap<>();
    row.put("source", source);
    row.put("journal_code", journal.toString());
    return sql.upsertWith("gl_journal_source_rules", row, Set.of("source", "journal_code"), List.of("tenant_id", "source"),
        Map.of("created_by", "auth.uid()"));
  }

  @GetMapping("/audit-logs")
  @Operation(operationId = "listGlAuditLogs", summary = "Piste d'audit (200 dernières ; filtre lot, ou plage de dates)")
  public JsonNode auditLogs(@RequestParam(required = false) String batch, @RequestParam(required = false) String from, @RequestParam(required = false) String to) {
    if (from != null && to != null) {
      return sql.list("SELECT g.id, g.seq, g.created_at, g.action, g.user_name, g.details, g.entry_id, g.snapshot,"
          + " COALESCE(g.snapshot ->> 'piece_number', (SELECT e.piece_number FROM public.journal_entries e WHERE e.id = g.entry_id)) AS piece_number"
          + " FROM public.gl_audit_logs g WHERE g.created_at >= ?::date AND g.created_at < ?::date + 1 ORDER BY g.seq DESC", from, to);
    }
    return sql.list("SELECT id, batch_id, entry_id, action, user_name, details, hash, prev_hash, created_at FROM public.gl_audit_logs"
        + " WHERE (?::text IS NULL OR batch_id = ?::text) ORDER BY created_at DESC LIMIT 200", batch, batch);
  }

  // ─── Contrôles (V106) ───

  @GetMapping("/controls/findings")
  @Operation(operationId = "listGlControlFindings", summary = "Anomalies d'écritures sur une plage")
  public JsonNode findings(@RequestParam String from, @RequestParam String to) {
    return sql.call("gl_control_findings", args("_from", from, "_to", to));
  }

  @GetMapping("/controls/integrity")
  @Operation(operationId = "listGlIntegrityChecks", summary = "Contrôles d'intégrité du grand livre")
  public JsonNode integrity() {
    return sql.call("gl_integrity_checks");
  }

  @GetMapping("/controls/reconciliation")
  @Operation(operationId = "listGlSubledgerReconciliation", summary = "Rapprochement grand livre / auxiliaires à une date")
  public JsonNode reconciliation(@RequestParam String asOf) {
    return sql.call("gl_subledger_reconciliation", args("_as_of", asOf));
  }

  @GetMapping("/controls/reconciliation/treasury-gaps")
  @Operation(operationId = "listTreasuryReconciliationGaps", summary = "Écritures et mouvements qui expliquent un écart de trésorerie à une date (V421)")
  public JsonNode treasuryGaps(@RequestParam String asOf) {
    return sql.call("treasury_reconciliation_gaps", args("_as_of", asOf));
  }

  @GetMapping("/controls/maintenance-reconciliation")
  @Operation(operationId = "listMaintenanceGlReconciliation", summary = "Concordance entre le coût réel des ordres de maintenance et le grand livre sur une période (V478)")
  public JsonNode maintenanceReconciliation(@RequestParam String from, @RequestParam String to) {
    return sql.call("maintenance_gl_reconciliation", args("_from", from, "_to", to));
  }

  @GetMapping("/controls/settings")
  @Operation(operationId = "getGlControlSettings", summary = "Paramètres des contrôles du grand livre")
  public JsonNode controlSettings() {
    return sql.one("SELECT * FROM public.gl_control_settings WHERE tenant_id = public.get_user_tenant_id(auth.uid())");
  }

  @PutMapping("/controls/settings")
  @Operation(operationId = "saveGlControlSettings", summary = "Enregistrer les paramètres des contrôles (droit accounting.controls)")
  public JsonNode saveControlSettings(@RequestBody Map<String, Object> body) {
    Map<String, Object> b = new LinkedHashMap<>(body);
    b.put("updated_at", java.time.OffsetDateTime.now().toString());
    return sql.upsertWith("gl_control_settings", b, CONTROL_SETTINGS, List.of("tenant_id"), Map.of("updated_by", "auth.uid()"));
  }

  @PostMapping("/controls/reviews")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "createGlControlReview", summary = "Revue d'une anomalie (tracée)")
  public JsonNode review(@RequestBody Map<String, Object> body) {
    return sql.insert("gl_control_reviews", body, Set.of("check_code", "entry_id", "comment"), Map.of("reviewed_by", "auth.uid()"));
  }
}
