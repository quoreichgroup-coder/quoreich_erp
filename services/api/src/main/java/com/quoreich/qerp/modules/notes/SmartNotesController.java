package com.quoreich.qerp.modules.notes;

import static com.quoreich.qerp.platform.Sql.args;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.Sql;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/**
 * Notes et historique de calculs personnels (Smart Notes, V575 et V576). La base ne sert que les notes de l'appelant, dans sa société, et seulement si
 * la fonctionnalité est en service pour le module d'où il l'ouvre ({@code module}). Aucun contenu n'est journalisé.
 */
@RestController
@RequestMapping("/api/v1/notes")
@Tag(name = "Smart Notes", description = "Notes strictement personnelles")
public class SmartNotesController {

  private final Sql sql;

  public SmartNotesController(Sql sql) {
    this.sql = sql;
  }

  /** Lecture en POST : le texte cherché reste dans le corps, une adresse finit dans les journaux des serveurs. */
  @PostMapping("/search")
  @Operation(operationId = "searchSmartNotes", summary = "Mes notes, épinglées d'abord (search, limit, offset ; titre et texte)")
  public JsonNode search(@RequestParam String module, @RequestBody Map<String, Object> b) {
    storable(b);
    return sql.call("smart_notes_list", args("_module", module, "_search", b.get("search"),
        "_limit", b.getOrDefault("limit", 50), "_offset", b.getOrDefault("offset", 0)));
  }

  @PostMapping
  @Operation(operationId = "createSmartNote", summary = "Créer une note (title, body, checklist, pinned ; id choisi par l'appelant : la renvoyer ne crée pas de doublon)")
  public JsonNode create(@RequestParam String module, @RequestBody Map<String, Object> note) {
    if (note.containsKey("expected_version")) throw new ApiRefusal(422, "Une nouvelle note n'a pas de version");
    return save(module, note);
  }

  @PutMapping("/{id}")
  @Operation(operationId = "updateSmartNote", summary = "Modifier une note (expected_version obligatoire, 409 si modifiée ailleurs)")
  public JsonNode update(@PathVariable UUID id, @RequestParam String module, @RequestBody Map<String, Object> note) {
    Map<String, Object> body = new LinkedHashMap<>(note);
    body.put("id", id.toString());
    body.putIfAbsent("expected_version", null); // sans version : une modification refusée (409), jamais une création
    return save(module, body);
  }

  @DeleteMapping("/{id}")
  @Operation(operationId = "deleteSmartNote", summary = "Supprimer une note (409 si modifiée ailleurs)")
  public JsonNode delete(@PathVariable UUID id, @RequestParam String module, @RequestParam int expectedVersion) {
    return sql.call("smart_note_delete", args("_module", module, "_note_id", id, "_expected_version", expectedVersion));
  }

  @GetMapping("/calculations")
  @Operation(operationId = "listSmartCalculations", summary = "Mes 100 derniers calculs")
  public JsonNode calculations(@RequestParam String module) {
    return sql.call("smart_calculations_list", args("_module", module));
  }

  @PostMapping("/calculations")
  @Operation(operationId = "addSmartCalculation", summary = "Garder un calcul (mode, expression, result, rounded, unit)")
  public JsonNode addCalculation(@RequestParam String module, @RequestBody Map<String, Object> entry) {
    storable(entry);
    return sql.call("smart_calculation_add", args("_module", module, "_entry", entry));
  }

  @DeleteMapping("/calculations")
  @Operation(operationId = "clearSmartCalculations", summary = "Effacer tout mon historique de calculs")
  public JsonNode clearCalculations(@RequestParam String module) {
    return sql.call("smart_calculations_clear", args("_module", module));
  }

  @DeleteMapping("/calculations/{id}")
  @Operation(operationId = "deleteSmartCalculation", summary = "Effacer un calcul de mon historique")
  public JsonNode deleteCalculation(@PathVariable UUID id, @RequestParam String module) {
    return sql.call("smart_calculations_clear", args("_module", module, "_calculation_id", id));
  }

  private JsonNode save(String module, Map<String, Object> note) {
    storable(note);
    return sql.call("smart_note_save", args("_module", module, "_note", note));
  }

  /** PostgreSQL refuse le caractère nul en citant le texte reçu : refusé ici, pour qu'une note n'atteigne jamais les journaux. */
  private static void storable(Object value) {
    if (value instanceof String s && s.indexOf('\0') >= 0) throw new ApiRefusal(422, "Caractère non autorisé dans le texte");
    if (value instanceof Map<?, ?> m) {
      m.keySet().forEach(SmartNotesController::storable);
      m.values().forEach(SmartNotesController::storable);
    }
    if (value instanceof Collection<?> c) c.forEach(SmartNotesController::storable);
  }
}
