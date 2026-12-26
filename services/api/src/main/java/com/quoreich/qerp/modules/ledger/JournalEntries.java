package com.quoreich.qerp.modules.ledger;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.Sql;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;

/**
 * Écriture manuelle : un seul appel à {@code create_journal_entry} (V360), la fonction que le nuage appelle aussi.
 * Brouillon, lignes, sections et comptabilisation se font en une transaction ; un refus n'en laisse rien.
 * {@code request_id} rend une relance sans effet (même écriture rendue, {@code replayed = true}).
 */
@Service
public class JournalEntries {

  private final Sql sql;

  public JournalEntries(Sql sql) {
    this.sql = sql;
  }

  @Transactional
  public JsonNode create(Map<String, Object> body) {
    List<Map<String, Object>> lines = lines(body);
    Map<String, Object> entry = entry(body, "entry_number", "entry_date", "description", "entry_batch_id");
    Object requestId = body.get("request_id");
    return sql.call("create_journal_entry", Sql.args(
        "_entry", entry,
        "_lines", lines,
        "_post", "posted".equals(body.get("status")),
        "_request_id", requestId == null ? null : UUID.fromString(requestId.toString())));
  }

  /** Brouillon corrigé (V496) : refusé si {@code revision} n'est plus celle de l'écriture. */
  @Transactional
  public JsonNode update(UUID id, Map<String, Object> body) {
    return sql.call("update_journal_entry", Sql.args(
        "_id", id,
        "_entry", entry(body, "entry_date", "description", "entry_batch_id"),
        "_lines", lines(body),
        "_revision", body.get("revision"),
        "_post", "posted".equals(body.get("status"))));
  }

  @SuppressWarnings("unchecked")
  private static List<Map<String, Object>> lines(Map<String, Object> body) {
    List<Map<String, Object>> lines = (List<Map<String, Object>>) body.get("lines");
    if (lines == null || lines.size() < 2) throw new ApiRefusal(422, "Une écriture comporte au moins deux lignes");
    return lines;
  }

  private static Map<String, Object> entry(Map<String, Object> body, String... keys) {
    Map<String, Object> entry = new LinkedHashMap<>();
    for (String k : keys) entry.put(k, body.get(k));
    return entry;
  }
}
