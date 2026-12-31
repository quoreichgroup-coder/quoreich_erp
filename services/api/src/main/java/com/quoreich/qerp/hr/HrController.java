package com.quoreich.qerp.hr;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import tools.jackson.databind.JsonNode;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/** Contrat RH/Paie on-premise; PostgreSQL reste l'autorité pour tenant, RLS et mutations. */
@RestController
@RequestMapping("/api/v1/hr")
@Tag(name = "RH et paie", description = "Dossiers salariés et cycles de paie de la société courante")
public class HrController {

  private static final Logger LOG = LoggerFactory.getLogger(HrController.class);
  private static final Set<String> AUDIT_EVENTS = Set.of(
      "all", "created", "lines_generated", "prechecked", "approved", "posted", "status_changed", "deleted");
  private final HrQuery query;

  public HrController(HrQuery query) {
    this.query = query;
  }

  @GetMapping("/employees")
  @Operation(operationId = "listHrEmployees", summary = "Lister les salariés visibles dans la société courante")
  public List<Map<String, Object>> employees() {
    return query.employees();
  }

  @GetMapping("/company-context")
  @Operation(operationId = "getHrCompanyContext", summary = "Lire la devise et l'exercice de la société courante")
  public Map<String, Object> companyContext() {
    return query.companyContext();
  }

  @GetMapping("/roles/audit")
  @Operation(operationId = "listHrRoleAudit", summary = "Lire le journal des rôles RH autorisé")
  public List<Map<String, Object>> hrRoleAudit() {
    return query.hrRoleAudit();
  }

  @PostMapping("/employees")
  @Operation(operationId = "createHrEmployee", summary = "Créer un salarié dans la société courante")
  public ResponseEntity<Map<String, UUID>> createEmployee(@RequestBody Map<String, Object> payload) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.saveEmployee(payload)));
  }

  @PostMapping("/employees/import")
  @Operation(operationId = "importHrEmployees", summary = "Importer jusqu'à 1 000 salariés après validation du fichier")
  @SuppressWarnings("unchecked")
  public ResponseEntity<Map<String, Object>> importEmployees(@RequestBody Map<String, Object> payload) {
    Object rows = payload.get("rows");
    if (!(rows instanceof List<?> list)) throw new HrRefusal(HttpStatus.BAD_REQUEST, "La liste des salariés est obligatoire");
    return ResponseEntity.status(HttpStatus.CREATED).body(query.importEmployees((List<Map<String, Object>>) list));
  }

  /** V178 : contrôle chaque ligne par les règles de la base sans rien créer, et journalise la simulation. */
  @PostMapping("/employees/import/simulation")
  @Operation(operationId = "simulateHrEmployeeImport", summary = "Simuler l'import des salariés : compte rendu par ligne, rien n'est créé")
  @SuppressWarnings("unchecked")
  public Map<String, Object> simulateEmployeeImport(@RequestBody Map<String, Object> payload) {
    Object rows = payload.get("rows");
    if (!(rows instanceof List<?> list)) throw new HrRefusal(HttpStatus.BAD_REQUEST, "La liste des salariés est obligatoire");
    Object fileName = payload.get("file_name");
    return query.simulateEmployeeImport((List<Map<String, Object>>) list, fileName == null ? null : fileName.toString());
  }

  @PostMapping("/employees/import/updates/simulation")
  @Operation(operationId = "simulateHrEmployeeUpdates", summary = "Simuler une mise à jour partielle des identités par matricule")
  @SuppressWarnings("unchecked")
  public Map<String, Object> simulateEmployeeUpdates(@RequestBody Map<String, Object> payload) {
    Object rows = payload.get("rows");
    if (!(rows instanceof List<?> list)) throw new HrRefusal(HttpStatus.BAD_REQUEST, "La liste des mises à jour est obligatoire");
    Object fileName = payload.get("file_name");
    return query.simulateEmployeeUpdates((List<Map<String, Object>>) list, fileName == null ? null : fileName.toString());
  }

  @PostMapping("/employees/import/updates")
  @Operation(operationId = "importHrEmployeeUpdates", summary = "Appliquer une simulation partielle d'identité par matricule")
  @SuppressWarnings("unchecked")
  public ResponseEntity<Map<String, Object>> importEmployeeUpdates(@RequestBody Map<String, Object> payload) {
    Object rows = payload.get("rows"), runId = payload.get("simulation_id");
    if (!(rows instanceof List<?> list) || runId == null) throw new HrRefusal(HttpStatus.BAD_REQUEST, "Lignes et simulation sont obligatoires");
    try {
      return ResponseEntity.status(HttpStatus.CREATED).body(query.importEmployeeUpdates((List<Map<String, Object>>) list, UUID.fromString(runId.toString())));
    } catch (IllegalArgumentException e) {
      throw new HrRefusal(HttpStatus.BAD_REQUEST, "Identifiant de simulation invalide");
    }
  }

  @GetMapping("/employees/import/runs")
  @Operation(operationId = "listHrEmployeeImportRuns", summary = "Journal des simulations et imports de salariés (50 derniers)")
  public List<Map<String, Object>> employeeImportRuns() {
    return query.employeeImportRuns();
  }

  @PostMapping("/employees/bulk-movements")
  @Operation(operationId = "createHrEmployeeMovementsBulk", summary = "Soumettre un mouvement RH paramétré pour plusieurs salariés")
  public ResponseEntity<Map<String, Object>> createEmployeeMovementsBulk(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(query.createEmployeeMovementsBulk(input));
  }

  @GetMapping("/employee-number-settings")
  @Operation(operationId = "getHrEmployeeNumberSettings", summary = "Lire la configuration des matricules")
  public Map<String, Object> employeeNumberSettings() {
    return query.employeeNumberSettings();
  }

  @PutMapping("/employee-number-settings")
  @Operation(operationId = "saveHrEmployeeNumberSettings", summary = "Configurer la numérotation des salariés")
  public Map<String, Object> saveEmployeeNumberSettings(@RequestBody Map<String, Object> input) {
    return query.saveEmployeeNumberSettings(input);
  }

  @GetMapping("/employees/{employeeId}/analytics")
  @Operation(operationId = "getEmployeeAnalytics", summary = "Lire la ventilation analytique d'un salarié")
  public List<Map<String, Object>> employeeAnalytics(@PathVariable UUID employeeId) {
    return query.employeeAnalytics(employeeId);
  }

  @PutMapping("/employees/{employeeId}/analytics")
  @Operation(operationId = "setEmployeeAnalytics", summary = "Remplacer la ventilation analytique d'un salarié (une section par axe)")
  public List<Map<String, Object>> setEmployeeAnalytics(@PathVariable UUID employeeId, @RequestBody List<UUID> valueIds) {
    return query.setEmployeeAnalytics(employeeId, valueIds);
  }

  @GetMapping("/employees/{employeeId}/movements")
  @Operation(operationId = "listEmployeeMovements", summary = "Lire l'historique RH daté d'un salarié")
  public List<Map<String, Object>> employeeMovements(@PathVariable UUID employeeId) {
    return query.employeeMovements(employeeId);
  }

  @GetMapping("/movement-references")
  @Operation(operationId = "listHrMovementReferences", summary = "Lister les types et motifs RH configurés")
  public List<Map<String, Object>> movementReferences(@RequestParam(defaultValue = "false") boolean includeInactive) {
    return query.movementReferences(includeInactive);
  }

  @PostMapping("/movement-references")
  @Operation(operationId = "saveHrMovementReference", summary = "Créer ou modifier un type ou motif RH")
  public ResponseEntity<Map<String, UUID>> saveMovementReference(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.saveMovementReference(input)));
  }

  @PostMapping("/employees/{employeeId}/movements")
  @Operation(operationId = "createEmployeeMovement", summary = "Soumettre un changement RH effectif-daté")
  public ResponseEntity<Map<String, Object>> createEmployeeMovement(
      @PathVariable UUID employeeId, @RequestBody Map<String, Object> input) {
    UUID id = query.createEmployeeMovement(employeeId, input);
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", id, "status", "pending"));
  }

  @PostMapping("/employee-movements/{movementId}/approve")
  @Operation(operationId = "approveEmployeeMovement", summary = "Approuver un mouvement RH soumis par un autre utilisateur")
  public Map<String, Object> approveEmployeeMovement(
      @PathVariable UUID movementId, @RequestBody(required = false) Map<String, String> input) {
    query.approveEmployeeMovement(movementId, input == null ? null : input.get("reason"));
    return Map.of("id", movementId, "status", "approved");
  }

  @PostMapping("/employee-movements/{movementId}/reject")
  @Operation(operationId = "rejectEmployeeMovement", summary = "Rejeter un mouvement RH avec motif")
  public Map<String, Object> rejectEmployeeMovement(@PathVariable UUID movementId, @RequestBody Map<String, String> input) {
    query.rejectEmployeeMovement(movementId, input.get("reason"));
    return Map.of("id", movementId, "status", "rejected");
  }

  @PutMapping("/employees/{id}")
  @Operation(operationId = "updateHrEmployee", summary = "Modifier les données non historiques d'un salarié")
  public Map<String, UUID> updateEmployee(@PathVariable UUID id, @RequestBody Map<String, Object> payload) {
    payload.put("id", id.toString());
    return Map.of("id", query.saveEmployee(payload));
  }

  @GetMapping("/payroll/settings")
  @Operation(operationId = "getHrPayrollSettings", summary = "Lire les paramètres de paie")
  public Map<String, Object> payrollSettings() {
    return query.payrollSettings();
  }

  @PutMapping("/payroll/settings")
  @Operation(operationId = "saveHrPayrollSettings", summary = "Modifier les barèmes de paie de la société")
  public Map<String, Object> savePayrollSettings(@RequestBody Map<String, Object> input) {
    return query.savePayrollSettings(input);
  }

  @GetMapping(value = "/payroll/declarations/{period}", produces = "application/json")
  @Operation(operationId = "getHrPayrollDeclaration", summary = "Déclaration sociale (par organisme) et fiscale d'une période AAAA-MM")
  public String payrollDeclaration(@PathVariable String period) {
    return query.payrollDeclaration(period);
  }

  @GetMapping(value = "/payroll/payable-balances", produces = "application/json")
  @Operation(operationId = "listHrPayrollPayableBalances", summary = "Solde du net à payer par salarié à une date")
  public String payrollPayableBalances(
      @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate asOf) {
    return query.payrollEmployeePayableBalances(asOf);
  }

  @PutMapping("/payroll/settings/ytd-start-month")
  @Operation(operationId = "setHrPayrollYtdStartMonth", summary = "Choisir le mois de départ des cumuls annuels du bulletin")
  public Map<String, Object> setPayrollYtdStartMonth(@RequestBody Map<String, Object> input) {
    Object month = input.get("ytd_start_month");
    if (!(month instanceof Number number)) {
      throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "ytd_start_month attendu");
    }
    return Map.of("ytd_start_month", query.setPayrollYtdStartMonth(number.intValue()));
  }

  @PostMapping("/payroll/settings/confirm")
  @Operation(operationId = "confirmHrPayrollSettings", summary = "Confirmer les barèmes renseignés")
  public Map<String, Object> confirmPayrollSettings() {
    return Map.of("rules_validated_at", query.confirmPayrollRules());
  }

  @GetMapping("/payroll/bases")
  @Operation(operationId = "listHrPayrollBases", summary = "Lister les bases de calcul de paie")
  public Object payrollBases() {
    return query.payrollBases();
  }

  @PostMapping("/payroll/bases")
  @Operation(operationId = "saveHrPayrollBase", summary = "Créer ou modifier une base de calcul de paie")
  public ResponseEntity<Map<String, UUID>> savePayrollBase(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.savePayrollBase(input)));
  }

  @PostMapping("/payroll/formula-test")
  @Operation(operationId = "tryHrPayrollFormula", summary = "Essayer une formule de rubrique avec des valeurs données")
  public Map<String, Object> tryPayrollFormula(@RequestBody Map<String, Object> input) {
    Object formula = input.get("formula");
    Object result = query.tryPayrollFormula(formula == null ? null : String.valueOf(formula), input.get("variables"));
    return java.util.Collections.singletonMap("result", result);
  }

  @GetMapping("/payroll/rule-versions")
  @Operation(operationId = "listHrPayrollRuleVersions", summary = "Lister les versions datées des règles légales de paie")
  public Object payrollRuleVersions() {
    return query.payrollRuleVersions();
  }

  @PostMapping("/payroll/rule-versions")
  @Operation(operationId = "saveHrPayrollRuleVersion", summary = "Créer ou modifier une version brouillon des règles de paie")
  public ResponseEntity<Map<String, UUID>> savePayrollRuleVersion(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.savePayrollRuleVersion(input)));
  }

  @PostMapping("/payroll/rule-versions/{versionId}/validate")
  @Operation(operationId = "validateHrPayrollRuleVersion", summary = "Valider une version de règles de paie")
  public Map<String, Object> validatePayrollRuleVersion(@PathVariable UUID versionId) {
    return Map.of("validated_at", query.validatePayrollRuleVersion(versionId));
  }

  @PostMapping("/payroll/rule-versions/{versionId}/archive")
  @Operation(operationId = "archiveHrPayrollRuleVersion", summary = "Archiver une version validée des règles de paie")
  public Map<String, UUID> archivePayrollRuleVersion(@PathVariable UUID versionId, @RequestBody Map<String, Object> input) {
    Object reason = input.get("reason");
    return Map.of("id", query.archivePayrollRuleVersion(versionId, reason == null ? null : String.valueOf(reason)));
  }

  @PostMapping("/payroll/rule-versions/{versionId}/delete")
  @Operation(operationId = "deleteHrPayrollRuleVersion", summary = "Supprimer une version brouillon des règles de paie")
  public Map<String, UUID> deletePayrollRuleVersion(@PathVariable UUID versionId) {
    return Map.of("id", query.deletePayrollRuleVersion(versionId));
  }

  @GetMapping("/payroll/runs")
  @Operation(operationId = "listHrPayrollRuns", summary = "Lister les cycles visibles de la société courante")
  public List<Map<String, Object>> payrollRuns() {
    return query.payrollRuns();
  }

  @GetMapping("/payroll/register")
  @Operation(operationId = "getHrPayrollRegister", summary = "Lire le registre des paies comptabilisées")
  public List<Map<String, Object>> payrollRegister(@RequestParam String from, @RequestParam String to) {
    return query.payrollRegister(from, to);
  }

  @PostMapping("/payroll/runs")
  @Operation(operationId = "createHrPayrollRun", summary = "Créer un cycle de paie")
  public ResponseEntity<Map<String, UUID>> createPayrollRun(@RequestBody Map<String, String> input) {
    UUID id = query.createPayrollRun(input.get("period"), input.get("pay_date"));
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", id));
  }

  @GetMapping("/payroll/runs/{id}/lines")
  @Operation(operationId = "listHrPayrollLines", summary = "Lire les lignes d'un cycle")
  public List<Map<String, Object>> payrollLines(@PathVariable UUID id) {
    return query.payrollLines(id);
  }

  @GetMapping("/payroll/runs/{id}/posting-preview")
  @Operation(operationId = "previewHrPayrollPosting", summary = "Prévisualiser les écritures comptables d'un cycle")
  public Object payrollPostingPreview(@PathVariable UUID id) {
    return query.payrollPostingPreview(id);
  }

  @PostMapping("/payroll/runs/{id}/generate")
  @Operation(operationId = "generateHrPayrollLines", summary = "Calculer les lignes d'un cycle brouillon")
  public Map<String, Integer> generate(@PathVariable UUID id) {
    return Map.of("count", query.generatePayrollLines(id));
  }

  @GetMapping(value = "/payroll/runs/{id}/employees/{employeeId}/year-to-date", produces = "application/json")
  @Operation(operationId = "getHrPayrollEmployeeYearToDate", summary = "Cumuls annuels du salarié jusqu'à la période du cycle")
  public String payrollEmployeeYearToDate(@PathVariable UUID id, @PathVariable UUID employeeId) {
    return query.payrollEmployeeYearToDate(id, employeeId);
  }

  @GetMapping("/payroll/runs/{id}/component-lines")
  @Operation(operationId = "listHrPayrollComponentLines", summary = "Lire les lignes détaillées et photographiées d'un cycle")
  public List<Map<String, Object>> payrollComponentLines(
      @PathVariable UUID id, @RequestParam(required = false) UUID employeeId) {
    return query.payrollComponentLines(id, employeeId);
  }

  @GetMapping("/payroll/runs/{id}/variables")
  @Operation(operationId = "listHrPayrollVariables", summary = "Lister les éléments variables d'un cycle")
  public List<Map<String, Object>> payrollRunVariables(@PathVariable UUID id) {
    return query.payrollRunVariables(id);
  }

  @PostMapping("/payroll/runs/{id}/variables")
  @Operation(operationId = "createHrPayrollVariable", summary = "Saisir un élément variable à approuver")
  public ResponseEntity<Map<String, UUID>> createPayrollRunVariable(
      @PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.createPayrollRunVariable(id, input)));
  }

  @PostMapping("/payroll/variables/{variableId}/approve")
  @Operation(operationId = "approveHrPayrollVariable", summary = "Approuver une variable de paie par un tiers")
  public Map<String, Object> approvePayrollVariable(@PathVariable UUID variableId,
      @RequestBody(required = false) Map<String, String> input) {
    query.decidePayrollRunVariable(variableId, true, input == null ? null : input.get("reason"));
    return Map.of("id", variableId, "status", "approved");
  }

  @PostMapping("/payroll/variables/{variableId}/reject")
  @Operation(operationId = "rejectHrPayrollVariable", summary = "Rejeter une variable de paie avec motif")
  public Map<String, Object> rejectPayrollVariable(@PathVariable UUID variableId,
      @RequestBody Map<String, String> input) {
    query.decidePayrollRunVariable(variableId, false, input.get("reason"));
    return Map.of("id", variableId, "status", "rejected");
  }

  @PostMapping("/payroll/runs/{id}/approve")
  @Operation(operationId = "approveHrPayrollRun", summary = "Approuver un cycle calculé")
  public Map<String, String> approve(@PathVariable UUID id) {
    query.approvePayrollRun(id);
    return Map.of("status", "approved");
  }

  @PostMapping("/payroll/runs/{id}/precheck")
  @Operation(operationId = "precheckHrPayrollRun", summary = "Enregistrer le précontrôle d'un cycle avant approbation")
  public Map<String, Object> precheck(@PathVariable UUID id) {
    return query.precheckPayrollRun(id);
  }

  @GetMapping("/payroll/runs/{id}/prechecks")
  @Operation(operationId = "listHrPayrollPrechecks", summary = "Lire les précontrôles immuables d'un cycle")
  public List<Map<String, Object>> prechecks(@PathVariable UUID id) {
    return query.payrollRunPrechecks(id);
  }

  @GetMapping("/payroll/runs/{id}/preparation")
  @Operation(operationId = "getHrPayrollPreparation", summary = "Lire la préparation des variables d'un cycle (salariés, rubriques, valeurs déjà saisies)")
  public Object preparation(@PathVariable UUID id) {
    return query.payrollPreparation(id);
  }

  @PostMapping("/payroll/runs/{id}/variables/preview")
  @Operation(operationId = "previewHrPayrollVariables", summary = "Contrôler un lot de variables de paie sans rien enregistrer")
  public Object previewVariables(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return query.preparePayrollVariables(id, input.get("rows"), false);
  }

  @PostMapping("/payroll/runs/{id}/variables/batch")
  @Operation(operationId = "saveHrPayrollVariables", summary = "Enregistrer un lot de variables de paie contrôlé")
  public Object saveVariables(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return query.preparePayrollVariables(id, input.get("rows"), true);
  }

  @PostMapping("/payroll/runs/{id}/post")
  @Operation(operationId = "postHrPayrollRun", summary = "Comptabiliser un cycle approuvé")
  public Map<String, UUID> post(@PathVariable UUID id) {
    return Map.of("journal_entry_id", query.postPayrollRun(id));
  }

  @PostMapping("/payroll/runs/{id}/reverse")
  @Operation(operationId = "reverseHrPayrollRun", summary = "Contrepasser un cycle comptabilisé (motif obligatoire)")
  public Map<String, UUID> reverse(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return Map.of("reversal_entry_id", query.reversePayrollRun(id, text(input.get("reason")), text(input.get("reverse_date"))));
  }

  @PostMapping("/payroll/runs/{id}/regularization")
  @Operation(operationId = "createHrPayrollRegularization", summary = "Créer un cycle de régularisation d'une période comptabilisée")
  public ResponseEntity<Map<String, UUID>> regularization(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id",
        query.createPayrollRegularization(id, text(input.get("pay_date")), text(input.get("reason")))));
  }

  @PostMapping("/payroll/runs/{id}/transfer-time")
  @Operation(operationId = "transferHrTimeToPayroll", summary = "Transmettre au cycle les absences et heures approuvées du mois")
  public Map<String, Integer> transferTime(@PathVariable UUID id) {
    return Map.of("count", query.transferTimeToPayroll(id));
  }

  @GetMapping("/time/types")
  @Operation(operationId = "listHrTimeTypes", summary = "Lister les types d'absence, de congé et d'heures")
  public Object timeTypes() {
    return query.timeTypes();
  }

  @PostMapping("/time/types")
  @Operation(operationId = "saveHrTimeType", summary = "Créer ou modifier un type d'absence, de congé ou d'heures")
  public ResponseEntity<Map<String, UUID>> saveTimeType(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.saveTimeType(input)));
  }

  @GetMapping("/time/requests")
  @Operation(operationId = "listHrTimeRequests", summary = "Lister les demandes d'absence, de congé et d'heures")
  public Object timeRequests(@RequestParam(required = false) String from, @RequestParam(required = false) String to) {
    return query.timeRequests(from, to);
  }

  @PostMapping("/time/requests")
  @Operation(operationId = "submitHrTimeRequest", summary = "Saisir une demande d'absence, de congé ou d'heures")
  public ResponseEntity<Map<String, UUID>> submitTimeRequest(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.submitTimeRequest(input)));
  }

  @PostMapping("/time/requests/{id}/decide")
  @Operation(operationId = "decideHrTimeRequest", summary = "Approuver ou rejeter une demande (motif obligatoire pour un rejet)")
  public Map<String, UUID> decideTimeRequest(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return Map.of("id", query.decideTimeRequest(id, Boolean.TRUE.equals(input.get("approve")), text(input.get("reason"))));
  }

  @PostMapping("/time/requests/{id}/cancel")
  @Operation(operationId = "cancelHrTimeRequest", summary = "Annuler une demande non transmise à la paie")
  public Map<String, UUID> cancelTimeRequest(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return Map.of("id", query.cancelTimeRequest(id, text(input.get("reason"))));
  }

  @GetMapping("/time/balances")
  @Operation(operationId = "listHrLeaveBalances", summary = "Lire les soldes de congés")
  public Object leaveBalances() {
    return query.leaveBalances();
  }

  @PostMapping("/time/accrue")
  @Operation(operationId = "accrueHrLeave", summary = "Acquérir les congés d'un mois (une fois par mois et par type)")
  public Map<String, Integer> accrueLeave(@RequestBody Map<String, Object> input) {
    return Map.of("count", query.accrueLeave(text(input.get("period"))));
  }

  @PostMapping("/time/adjustments")
  @Operation(operationId = "adjustHrLeaveBalance", summary = "Ajuster un solde de congés (motif obligatoire)")
  public Map<String, Long> adjustLeave(@RequestBody Map<String, Object> input) {
    return Map.of("id", query.adjustLeave(input));
  }

  @GetMapping("/time/holidays")
  @Operation(operationId = "listHrPublicHolidays", summary = "Lire le calendrier des jours fériés (définitions et dates de l'année)")
  public Object publicHolidays(@RequestParam(required = false) Integer year) {
    return query.publicHolidays(year);
  }

  @PostMapping("/time/holidays")
  @Operation(operationId = "saveHrPublicHoliday", summary = "Créer ou modifier un jour férié (date ou jour/mois récurrent)")
  public ResponseEntity<Map<String, UUID>> savePublicHoliday(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.savePublicHoliday(input)));
  }

  @PostMapping("/time/holidays/{id}/delete")
  @Operation(operationId = "deleteHrPublicHoliday", summary = "Supprimer un jour férié du calendrier")
  public Map<String, UUID> deletePublicHoliday(@PathVariable UUID id) {
    return Map.of("id", query.deletePublicHoliday(id));
  }

  @GetMapping("/me")
  @Operation(operationId = "getHrSelfService", summary = "Libre-service : ma fiche, mes demandes, mes soldes, demandes à approuver")
  public Object mySelfService() {
    return query.mySelfService();
  }

  @PostMapping("/me/time-requests")
  @Operation(operationId = "submitMyHrTimeRequest", summary = "Libre-service : saisir ma demande d'absence ou de congé")
  public ResponseEntity<Map<String, UUID>> submitMyTimeRequest(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.submitMyTimeRequest(input)));
  }

  @PostMapping("/me/time-requests/{id}/cancel")
  @Operation(operationId = "cancelMyHrTimeRequest", summary = "Libre-service : annuler ma demande non transmise à la paie")
  public Map<String, UUID> cancelMyTimeRequest(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return Map.of("id", query.cancelMyTimeRequest(id, text(input.get("reason"))));
  }

  @GetMapping("/self-service/links")
  @Operation(operationId = "listHrSelfServiceLinks", summary = "Comptes rattachés aux fiches salariés et approbateurs désignés")
  public Object selfServiceLinks() {
    return query.selfServiceLinks();
  }

  @PostMapping("/employees/{id}/self-service")
  @Operation(operationId = "setHrEmployeeSelfService", summary = "Rattacher un compte et un approbateur à une fiche salarié")
  public Map<String, UUID> setSelfService(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return Map.of("id", query.setSelfService(id, input.get("user_id"), input.get("approver_user_id")));
  }

  @GetMapping("/payments/profiles")
  @Operation(operationId = "listHrBankFileProfiles", summary = "Lister les formats de fichier de virement de la société")
  public Object bankFileProfiles() {
    return query.bankFileProfiles();
  }

  @PostMapping("/payments/profiles")
  @Operation(operationId = "saveHrBankFileProfile", summary = "Créer ou modifier un format de fichier de virement")
  public ResponseEntity<Map<String, UUID>> saveBankFileProfile(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.saveBankFileProfile(input)));
  }

  @GetMapping("/payments/batches")
  @Operation(operationId = "listHrPaymentBatches", summary = "Lister les lots de virement des salaires")
  public Object paymentBatches(@RequestParam(required = false) UUID runId) {
    return query.paymentBatches(runId);
  }

  @GetMapping("/payments/proposal")
  @Operation(operationId = "getHrPaymentProposal", summary = "Trop-perçus à reprendre sur les salaires d'un cycle comptabilisé : net, reste à reprendre, reprise proposée")
  public List<Map<String, Object>> paymentProposal(@RequestParam UUID runId) {
    return query.paymentProposal(runId);
  }

  @PostMapping("/payments/batches")
  @Operation(operationId = "createHrPaymentBatch", summary = "Préparer un lot de virement depuis un cycle comptabilisé")
  public ResponseEntity<Map<String, UUID>> createPaymentBatch(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.createPaymentBatch(input)));
  }

  @PostMapping("/payments/batches/{id}/approve")
  @Operation(operationId = "approveHrPaymentBatch", summary = "Approuver un lot de virement (autre personne que le préparateur)")
  public Map<String, UUID> approvePaymentBatch(@PathVariable UUID id) {
    return Map.of("id", query.approvePaymentBatch(id));
  }

  @PostMapping("/payments/batches/{id}/cancel")
  @Operation(operationId = "cancelHrPaymentBatch", summary = "Annuler un lot dont le fichier n'est pas émis")
  public Map<String, UUID> cancelPaymentBatch(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return Map.of("id", query.cancelPaymentBatch(id, text(input.get("reason"))));
  }

  @PostMapping("/payments/batches/{id}/file")
  @Operation(operationId = "generateHrPaymentFile", summary = "Générer (ou rééditer) le fichier de virement du lot")
  public Object paymentFile(@PathVariable UUID id) {
    return query.paymentFile(id);
  }

  @PostMapping("/payments/batches/{id}/results")
  @Operation(operationId = "recordHrPaymentResults", summary = "Saisir les retours bancaires (payé / rejeté) et comptabiliser les payés")
  public Object paymentResults(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return query.paymentResults(id, input.get("results"), text(input.get("result_date")));
  }

  @GetMapping("/payments/advances")
  @Operation(operationId = "listHrSalaryAdvances", summary = "Lister les avances sur salaire")
  public Object salaryAdvances() { return query.payrollSalaryAdvances(); }

  @PostMapping("/payments/advances")
  @Operation(operationId = "requestHrSalaryAdvance", summary = "Créer une demande d'avance sur salaire")
  public ResponseEntity<Map<String, UUID>> requestSalaryAdvance(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id",query.requestPayrollSalaryAdvance(input)));
  }

  @PostMapping("/payments/advances/{id}/decision")
  @Operation(operationId = "decideHrSalaryAdvance", summary = "Approuver ou rejeter une demande d'avance")
  public Map<String, String> decideSalaryAdvance(@PathVariable UUID id,@RequestBody Map<String, Object> input) {
    return Map.of("status",query.decidePayrollSalaryAdvance(id,Boolean.TRUE.equals(input.get("approve")),text(input.get("reason"))));
  }

  @PostMapping("/payments/advances/{id}/cancel")
  @Operation(operationId = "cancelHrSalaryAdvance", summary = "Annuler une demande d'avance non payée")
  public Map<String, String> cancelSalaryAdvance(@PathVariable UUID id,@RequestBody Map<String, Object> input) {
    return Map.of("status",query.cancelPayrollSalaryAdvance(id,text(input.get("reason"))));
  }

  @PostMapping("/payments/advances/{id}/pay")
  @Operation(operationId = "payHrSalaryAdvance", summary = "Décaisser une avance approuvée")
  public Map<String, UUID> paySalaryAdvance(@PathVariable UUID id,@RequestBody Map<String, Object> input) {
    return Map.of("journal_entry_id",query.payPayrollSalaryAdvance(id,input));
  }

  @PostMapping("/payments/advances/{id}/reversal")
  @Operation(operationId = "reverseHrSalaryAdvance", summary = "Annuler une avance payée par erreur (avant toute retenue de paie)")
  public Map<String, UUID> reverseSalaryAdvance(@PathVariable UUID id,@RequestBody Map<String, Object> input) {
    return Map.of("reversal_entry_id",query.reversePayrollSalaryAdvance(id,input));
  }

  @PutMapping("/payroll/settings/salary-advance/limit")
  @Operation(operationId = "setHrSalaryAdvanceLimit", summary = "Plafonner les avances en % du salaire de base (vide = aucun plafond)")
  public Object setSalaryAdvanceLimit(@RequestBody Map<String, Object> input) {
    return query.setPayrollSalaryAdvanceLimit(input.get("max_pct_of_base"));
  }

  @PostMapping("/payroll/runs/{runId}/salary-advances/{advanceId}/recovery")
  @Operation(operationId = "proposeHrSalaryAdvanceRecovery", summary = "Proposer la retenue liée à une avance payée")
  public Map<String, UUID> proposeSalaryAdvanceRecovery(@PathVariable UUID runId,@PathVariable UUID advanceId,
      @RequestBody Map<String, Object> input) {
    return Map.of("variable_id",query.proposePayrollSalaryAdvanceRecovery(advanceId,runId,input));
  }

  @GetMapping("/payroll/ledger/settings")
  @Operation(operationId = "getHrPayrollLedgerSettings", summary = "Lire les paramètres comptables de la paie (clôture, date de l'écriture, annulation, comptes réservés)")
  public Object payrollLedgerSettings() { return query.payrollLedgerSettings(); }

  @PutMapping("/payroll/ledger/settings")
  @Operation(operationId = "setHrPayrollLedgerSettings", summary = "Régler les paramètres comptables de la paie ; une valeur absente garde le réglage en place")
  public Object setPayrollLedgerSettings(@RequestBody Map<String, Object> input) {
    return query.setPayrollLedgerSettings(input);
  }

  @PostMapping("/payments/lines/{id}/cancel")
  @Operation(operationId = "cancelHrPayrollPayment", summary = "Annuler un salaire payé : écriture et mouvement de banque inversés, salaire de nouveau payable")
  public Map<String, UUID> cancelPayrollPayment(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    // Un salaire entièrement repris (V631) s'annule sans écriture : la pièce est alors absente.
    return java.util.Collections.singletonMap("cancel_entry_id", query.cancelPayrollPayment(id, text(input.get("reason")), text(input.get("date"))));
  }

  @GetMapping("/payroll/declarations/{period}/dues")
  @Operation(operationId = "listHrPayrollDeclarationDues", summary = "Ce qui reste dû aux organismes sociaux et à l'État pour une période")
  public List<Map<String, Object>> payrollDeclarationDues(@PathVariable String period) {
    return query.payrollDeclarationDues(period);
  }

  @GetMapping("/payroll/declarations/{period}/payments")
  @Operation(operationId = "listHrPayrollDeclarationPayments", summary = "Règlements de déclarations d'une période")
  public List<Map<String, Object>> payrollDeclarationPayments(@PathVariable String period) {
    return query.payrollDeclarationPayments(period);
  }

  @PostMapping("/payroll/declarations/payments")
  @ResponseStatus(HttpStatus.CREATED)
  @Operation(operationId = "recordHrPayrollDeclarationPayment", summary = "Régler une déclaration : écriture de banque qui solde la dette de la période")
  public Map<String, UUID> recordPayrollDeclarationPayment(@RequestBody Map<String, Object> input) {
    Object amount = input.get("amount");
    return Map.of("id", query.recordPayrollDeclarationPayment(text(input.get("period")), text(input.get("kind")),
        amount == null ? null : new java.math.BigDecimal(amount.toString()),
        input.get("bank_account_id") == null ? null : UUID.fromString(input.get("bank_account_id").toString()),
        text(input.get("payment_date")), text(input.get("reference"))));
  }

  @PostMapping("/payroll/declarations/payments/{id}/cancel")
  @Operation(operationId = "cancelHrPayrollDeclarationPayment", summary = "Annuler le règlement d'une déclaration : écriture et mouvement de banque inversés")
  public Map<String, UUID> cancelPayrollDeclarationPayment(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return Map.of("cancel_entry_id", query.cancelPayrollDeclarationPayment(id, text(input.get("reason")), text(input.get("date"))));
  }

  @GetMapping("/payroll/ledger/reconciliation")
  @Operation(operationId = "getHrPayrollLedgerReconciliation", summary = "Concordance paie / grand livre à une date (totaux, sans montant par salarié)")
  public List<Map<String, Object>> payrollLedgerReconciliation(@RequestParam(required = false) LocalDate asOf) {
    return query.payrollLedgerReconciliation(asOf);
  }

  @GetMapping("/payroll/ledger/close-issues")
  @Operation(operationId = "listHrPayrollCloseIssues", summary = "Ce qui manque à la paie d'une période avant sa clôture")
  public List<Map<String, Object>> payrollCloseIssues(@RequestParam String period) {
    return query.payrollCloseIssues(period);
  }

  @GetMapping("/payroll/settings/salary-advance")
  @Operation(operationId = "getHrSalaryAdvanceSettings", summary = "Lire la configuration de récupération des avances")
  public Object salaryAdvanceSettings() { return query.payrollSalaryAdvanceSettings(); }

  @PutMapping("/payroll/settings/salary-advance")
  @Operation(operationId = "setHrSalaryAdvanceSettings", summary = "Configurer la rubrique de retenue des avances")
  public Object setSalaryAdvanceSettings(@RequestBody Map<String, Object> input) {
    return query.setPayrollSalaryAdvanceComponent(UUID.fromString(text(input.get("deduction_component_id"))));
  }

  @GetMapping("/payroll/settings/exit")
  @Operation(operationId = "getHrExitSettings", summary = "Lire le paramétrage du solde de tout compte")
  public Object exitSettings() { return query.exitSettings(); }

  @PutMapping("/payroll/settings/exit")
  @Operation(operationId = "setHrExitSettings", summary = "Paramétrer les règles de sortie (indemnité de congés, barème d'ancienneté, texte de référence)")
  public Object setExitSettings(@RequestBody Map<String, Object> input) { return query.saveExitSettings(input); }

  @PostMapping("/payroll/settings/exit/confirm")
  @Operation(operationId = "confirmHrExitSettings", summary = "Valider les règles de sortie (seconde personne habilitée à approuver la paie)")
  public Object confirmExitSettings() { return query.confirmExitSettings(); }

  @GetMapping("/payroll/runs/{id}/exit-settlements")
  @Operation(operationId = "listHrExitSettlements", summary = "Lister les soldes de tout compte d'un cycle")
  public Object exitSettlements(@PathVariable UUID id) { return query.exitSettlements(id); }

  @GetMapping("/payroll/exit-settlements")
  @Operation(operationId = "listAllHrExitSettlements", summary = "Lister les soldes de tout compte de la société")
  public Object allExitSettlements() { return query.exitSettlements(null); }

  @GetMapping("/payroll/runs/{id}/exit-settlements/preview")
  @Operation(operationId = "previewHrExitSettlement", summary = "Calculer l'aperçu du solde de tout compte d'un salarié")
  public Object previewExitSettlement(@PathVariable UUID id, @RequestParam UUID employeeId) {
    return query.exitSettlementPreview(id, employeeId);
  }

  @PostMapping("/payroll/runs/{id}/exit-settlements")
  @Operation(operationId = "prepareHrExitSettlement", summary = "Préparer le solde de tout compte (variables à approuver)")
  public ResponseEntity<Map<String, UUID>> prepareExitSettlement(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.prepareExitSettlement(id, input)));
  }

  @PostMapping("/payroll/exit-settlements/{id}/cancel")
  @Operation(operationId = "cancelHrExitSettlement", summary = "Annuler un solde de tout compte préparé")
  public Map<String, UUID> cancelExitSettlement(@PathVariable UUID id, @RequestBody Map<String, Object> input) {
    return Map.of("id", query.cancelExitSettlement(id, text(input.get("reason"))));
  }

  @GetMapping("/payroll/runs/{id}/payment-status")
  @Operation(operationId = "getHrRunPaymentStatus", summary = "Net du cycle, payé, en cours, rejets à repayer")
  public Object runPaymentStatus(@PathVariable UUID id) {
    return query.runPaymentStatus(id);
  }

  private static String text(Object value) {
    return value == null ? null : String.valueOf(value);
  }

  @GetMapping("/payroll/runs/{id}/audit")
  @Operation(operationId = "listHrPayrollRunAudit", summary = "Lire la piste d'audit d'un cycle")
  public Map<String, Object> audit(
      @PathVariable UUID id,
      @RequestParam(defaultValue = "all") String eventType,
      @RequestParam(defaultValue = "1") int page,
      @RequestParam(defaultValue = "10") int pageSize) {
    if (!AUDIT_EVENTS.contains(eventType)) {
      throw new HrRefusal(HttpStatus.BAD_REQUEST, "Type d'événement inconnu");
    }
    return query.payrollRunAudit(id, eventType, page, pageSize);
  }

  @GetMapping("/payroll/posting-accounts")
  @Operation(operationId = "getHrPayrollPostingAccounts", summary = "Lire les comptes comptables de paie paramétrés")
  public Map<String, String> postingAccounts() {
    return query.payrollPostingAccounts();
  }

  @GetMapping("/payroll/components")
  @Operation(operationId = "listHrPayrollComponents", summary = "Lister les rubriques de paie configurées")
  public List<Map<String, Object>> payrollComponents(@RequestParam(defaultValue = "false") boolean includeInactive) {
    return query.payrollComponents(includeInactive);
  }

  @GetMapping(value = "/payroll/components/{componentId}/history", produces = "application/json")
  @Operation(operationId = "listHrPayrollComponentHistory", summary = "Historique avant / après d'une rubrique de paie")
  public String payrollComponentHistory(@PathVariable UUID componentId) {
    return query.payrollComponentHistory(componentId);
  }

  @PostMapping("/payroll/components")
  @Operation(operationId = "saveHrPayrollComponent", summary = "Créer ou modifier une rubrique de paie")
  public ResponseEntity<Map<String, UUID>> savePayrollComponent(@RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("id", query.savePayrollComponent(input)));
  }

  @GetMapping("/employees/{employeeId}/payroll-components")
  @Operation(operationId = "listEmployeePayrollComponents", summary = "Lister les rubriques affectées à un salarié")
  public List<Map<String, Object>> employeePayrollComponents(@PathVariable UUID employeeId) {
    return query.employeePayrollComponents(employeeId);
  }

  @PostMapping("/employees/{employeeId}/payroll-components")
  @Operation(operationId = "saveEmployeePayrollComponent", summary = "Affecter une rubrique à un salarié")
  public ResponseEntity<Map<String, UUID>> saveEmployeePayrollComponent(
      @PathVariable UUID employeeId, @RequestBody Map<String, Object> input) {
    return ResponseEntity.status(HttpStatus.CREATED)
        .body(Map.of("id", query.saveEmployeePayrollComponent(employeeId, input)));
  }

  @GetMapping("/payroll/templates")
  @Operation(operationId = "listHrPayrollTemplates", summary = "Lister les modèles de rubriques de paie")
  public JsonNode payrollTemplates() { return query.payrollTemplates(); }

  @PostMapping("/payroll/templates")
  @Operation(operationId = "saveHrPayrollTemplate", summary = "Créer une révision de modèle de paie")
  public JsonNode savePayrollTemplate(@RequestBody Map<String, Object> input) { return query.savePayrollTemplate(input); }

  @PostMapping("/payroll/templates/{templateId}/preview")
  @Operation(operationId = "previewHrPayrollTemplate", summary = "Simuler des affectations depuis un modèle")
  public JsonNode previewPayrollTemplate(@PathVariable UUID templateId, @RequestBody Map<String, Object> input) {
    return query.preparePayrollTemplate(templateId, input, false);
  }

  @PostMapping("/payroll/templates/{templateId}/apply")
  @Operation(operationId = "applyHrPayrollTemplate", summary = "Ajouter les affectations manquantes d'un modèle")
  public JsonNode applyPayrollTemplate(@PathVariable UUID templateId, @RequestBody Map<String, Object> input) {
    return query.preparePayrollTemplate(templateId, input, true);
  }

  @ExceptionHandler(HrRefusal.class)
  public ResponseEntity<Map<String, String>> refused(HrRefusal refusal) {
    return ResponseEntity.status(refusal.status()).body(Map.of("error", refusal.getMessage()));
  }

  /** Les codes de refus SQL connus deviennent des réponses fonctionnelles sans détail salarié dans le log. */
  @ExceptionHandler(DataAccessException.class)
  public ResponseEntity<Map<String, String>> database(DataAccessException error) {
    String state = null;
    String serverMessage = null;
    for (Throwable cause = error; cause != null && state == null; cause = cause.getCause()) {
      if (cause instanceof SQLException sql) {
        state = sql.getSQLState();
        serverMessage = firstServerLine(sql.getMessage());
      }
    }
    // Every QGxxx state is a business refusal raised on purpose by the schema (QG001 missing posting account,
    // QG003 closed period, QG023 treasury, QG040 entry owned by a document…): the user needs its reason, as in
    // the other modules. Before, only QG028 was passed on and an accounting refusal became a generic message.
    String code = state == null ? "" : state;
    HttpStatus status = code.equals("42501") ? HttpStatus.FORBIDDEN
        : code.startsWith("QG") || code.equals("22023") ? HttpStatus.UNPROCESSABLE_ENTITY
        : HttpStatus.CONFLICT;
    LOG.warn("Opération RH/Paie refusée par la base (SQLSTATE {})", state);
    // A business refusal (QG028 / 22023) carries the schema's own French reason, e.g. « Contrat « X » absent du
    // référentiel… »: return it like the other modules do, so the user knows what to correct. The log stays
    // limited to the SQLSTATE, because the reason can quote values typed for an employee.
    String message = status == HttpStatus.FORBIDDEN
        ? "Droit RH insuffisant dans la société courante"
        : status == HttpStatus.UNPROCESSABLE_ENTITY
            ? (serverMessage != null ? serverMessage : "Les données ne respectent pas les règles RH/Paie configurées")
            : "Opération RH/Paie impossible dans l'état actuel";
    return ResponseEntity.status(status).body(Map.of("error", message));
  }

  /** First line of a PostgreSQL error without its severity prefix (« ERROR: ») or its context lines. */
  static String firstServerLine(String raw) {
    if (raw == null || raw.isBlank()) return null;
    String first = raw.lines().findFirst().orElse("").trim();
    int colon = first.indexOf(": ");
    if (colon > 0 && first.substring(0, colon).matches("[A-ZÉ]+")) first = first.substring(colon + 2);
    return first.isBlank() ? null : first;
  }

  @GetMapping("/contracts")
  @Operation(operationId="listHrEmployeeContracts",summary="Registre documentaire des contrats et echeances")
  public Object contracts(@RequestParam(required=false) UUID employeeId) { return query.employeeContracts(employeeId); }
  @PostMapping("/contracts")
  @Operation(operationId="recordHrEmployeeContract",summary="Enregistrer un contrat documentaire ou sa revision")
  public Map<String,UUID> recordContract(@RequestBody Map<String,Object> input) {
    return Map.of("id",query.recordEmployeeContract(input));
  }
  @GetMapping("/contracts/settings")
  @Operation(operationId="getHrContractSettings",summary="Delai de rappel des contrats")
  public Object contractSettings() { return query.contractSettings(); }
  @PutMapping("/contracts/settings")
  @Operation(operationId="saveHrContractSettings",summary="Configurer le delai de rappel des contrats")
  public Object saveContractSettings(@RequestBody Map<String,Object> input) {
    Object days=input.get("reminder_days");
    return query.saveContractSettings(days==null ? null : new java.math.BigDecimal(days.toString()).intValueExact());
  }
}
