package com.quoreich.qerp.modules.payable;

import com.quoreich.qerp.modules.documents.DocumentDrafts;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Service;

@Service
public class PayableInvoices {
  private final DocumentDrafts drafts;
  public PayableInvoices(DocumentDrafts drafts) { this.drafts = drafts; }

  @SuppressWarnings("unchecked")
  public UUID save(UUID existing, Map<String, Object> body) {
    var draft = drafts.save("AP", existing, (Map<String, Object>) body.getOrDefault("header", Map.of()), body);
    return UUID.fromString(draft.get("id").asString());
  }
}
