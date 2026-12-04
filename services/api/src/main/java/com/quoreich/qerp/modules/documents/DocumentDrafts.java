package com.quoreich.qerp.modules.documents;

import com.quoreich.qerp.platform.Sql;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;
import tools.jackson.databind.JsonNode;
import org.springframework.transaction.annotation.Transactional;

@Service
public class DocumentDrafts {
  private final Sql sql;
  public DocumentDrafts(Sql sql) { this.sql = sql; }

  @Transactional
  public JsonNode save(String kind, UUID id, Map<String, Object> header, Map<String, Object> body) {
    Object tenant = header.get("tenant_id");
    if (tenant == null) tenant = sql.value(UUID.class, "SELECT public.get_user_tenant_id(auth.uid())");
    Object lines = body.get("lines");
    if (lines == null) lines = List.of();
    return sql.call("save_document_draft", Sql.args("_kind", kind, "_id", id, "_expected_tenant", tenant,
        "_header", header, "_lines", lines, "_analytics", body.get("analytics")));
  }
}
