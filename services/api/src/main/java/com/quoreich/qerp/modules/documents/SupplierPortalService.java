package com.quoreich.qerp.modules.documents;

import com.quoreich.qerp.platform.ApiRefusal;
import com.quoreich.qerp.platform.SmtpMailer;
import com.quoreich.qerp.tenant.TenantContextHolder;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.SQLException;
import java.util.HexFormat;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * Portail fournisseur (V660) : relais entre le navigateur du fournisseur et la base. Aucun compte QUOREICH ici : la base vérifie le lien, le
 * code puis la session, et choisit seule la société. Les refus rendus sont des clés, traduites par l'écran du portail.
 */
@Service
class SupplierPortalService {
  private static final Logger LOG = LoggerFactory.getLogger(SupplierPortalService.class);
  private static final ObjectMapper JSON = new ObjectMapper();

  private final JdbcTemplate jdbc;
  private final TransactionTemplate tx;
  private final SmtpMailer mailer;
  private final DocumentArchive archive;
  private final Path files;

  SupplierPortalService(JdbcTemplate jdbc, TransactionTemplate tx, SmtpMailer mailer, DocumentArchive archive, @Value("${qerp.files.dir:./data/files}") String filesDir) {
    this.jdbc = jdbc;
    this.tx = tx;
    this.mailer = mailer;
    this.archive = archive;
    this.files = Path.of(filesDir).toAbsolutePath().normalize();
  }

  JsonNode code(String token) {
    if (!mailer.configured()) throw new ApiRefusal(503, "mail_unavailable");
    ObjectNode sent = (ObjectNode) query("purchase_portal_code(?)", secret(token, "invalid_link"));
    JsonNode mail = sent.remove("mail");
    if (mail == null) return sent;
    try {
      send(mail);
    } catch (Exception e) {
      LOG.warn("Code du portail fournisseur non envoyé : {}", e.getClass().getSimpleName());
      throw new ApiRefusal(503, "mail_unavailable");
    }
    return sent;
  }

  JsonNode open(String token, String code) {
    return query("purchase_portal_open(?, ?)", secret(token, "invalid_link"), code);
  }

  JsonNode call(String session, String action, JsonNode data) {
    return query("purchase_portal_call(?, ?, ?::jsonb)", secret(session, "session_expired"), action, data.toString());
  }

  long maxFileBytes(String session) {
    return call(session, "whoami", JSON.createObjectNode()).path("max_size_mb").asInt() * 1024L * 1024L;
  }

  /** Facture : la session et la société sont vérifiées avant d'écrire le fichier ; il est retiré si la base refuse le dépôt. */
  JsonNode invoice(String session, ObjectNode data, String fileName, byte[] bytes) throws IOException {
    JsonNode me = call(session, "whoami", JSON.createObjectNode());
    if (bytes.length > me.path("max_size_mb").asInt() * 1024L * 1024L) throw new ApiRefusal(422, "file_too_large");
    String mime = mimeOf(bytes);
    if (mime == null) throw new ApiRefusal(422, "invalid_file");
    String name = String.valueOf(fileName);
    String safe = name.replaceAll("[^A-Za-z0-9._-]+", "_").replaceAll("\\.{2,}", ".");
    String rel = me.path("tenant_id").asString() + "/purchase_portal/" + UUID.randomUUID() + "/" + safe.substring(Math.max(0, safe.length() - 80));
    Path target = files.resolve(rel).normalize();
    if (!target.startsWith(files)) throw new ApiRefusal(422, "invalid_file");
    data.put("storage_path", rel).put("mime_type", mime).put("file_name", name).put("size_bytes", bytes.length).put("sha256", sha256(bytes));
    Files.createDirectories(target.getParent());
    Files.write(target, bytes);
    try {
      return call(session, "invoice", data);
    } catch (RuntimeException e) {
      Files.deleteIfExists(target);
      Files.deleteIfExists(target.getParent());
      throw e;
    }
  }

  DocumentEditionsService.Download document(String session, UUID po) {
    JsonNode d = query("purchase_portal_document(?, ?)", secret(session, "session_expired"), po);
    try {
      byte[] pdf = archive.download(UUID.fromString(d.path("tenant_id").asString()), UUID.fromString(d.path("id").asString()), d.path("storage_path").asString(), d.path("pdf_sha256").asString());
      return new DocumentEditionsService.Download(d.path("reference").asString().replaceAll("[^a-zA-Z0-9._-]", "_") + ".pdf", pdf);
    } catch (IOException e) {
      LOG.warn("Bon de commande du portail indisponible : {}", e.getClass().getSimpleName());
      throw new ApiRefusal(404, "not_found");
    }
  }

  /** Invitation rédigée par la base et déjà validée par ses droits : envoyée telle quelle. Rend vrai si le serveur de courriel l'a acceptée. */
  boolean invite(JsonNode invitation) {
    if (!mailer.configured()) return false;
    try {
      send(invitation.path("mail"));
    } catch (Exception e) {
      LOG.warn("Invitation au portail fournisseur non envoyée : {}", e.getClass().getSimpleName());
      return false;
    }
    tx.executeWithoutResult(s -> jdbc.query("SELECT public.purchase_portal_invited(?)", rs -> { }, UUID.fromString(invitation.path("access_id").asString())));
    return true;
  }

  boolean mailConfigured() {
    return mailer.configured();
  }

  private void send(JsonNode m) throws Exception {
    String reply = m.path("reply_to").isString() ? m.path("reply_to").asString() : null;
    mailer.send(new SmtpMailer.Mail(m.path("to").asString(), null, reply, m.path("from_name").asString(), m.path("subject").asString(), m.path("text").asString(), null, null));
  }

  private static String secret(String value, String refusal) {
    if (value == null || !value.matches("[0-9a-f]{64}")) throw new ApiRefusal("session_expired".equals(refusal) ? 401 : 422, refusal);
    return value;
  }

  /** Sans utilisateur connecté, même si le navigateur en a un : ces fonctions ne regardent que le lien ou la session du portail. */
  private JsonNode query(String call, Object... args) {
    TenantContextHolder.clear();
    try {
      String result = tx.execute(s -> jdbc.queryForObject("SELECT public." + call + "::text", String.class, args));
      return JSON.readTree(result);
    } catch (DataAccessException e) {
      for (Throwable c = e; c != null; c = c.getCause()) {
        if (!(c instanceof SQLException sql) || sql.getSQLState() == null) continue;
        String state = sql.getSQLState();
        String key = String.valueOf(sql.getMessage()).lines().findFirst().orElse("").replaceFirst("^[^:]{1,20}: ", "").trim();
        if ("QG096".equals(state) && key.matches("[a-z_]{3,40}")) throw new ApiRefusal("session_expired".equals(key) ? 401 : "not_found".equals(key) ? 404 : 422, key);
        if (state.startsWith("QG") || state.startsWith("22") || state.startsWith("23")) throw new ApiRefusal(422, "refused");
      }
      LOG.warn("Portail fournisseur : erreur de base", e);
      throw new ApiRefusal(500, "unavailable");
    }
  }

  /** Type lu dans le contenu, jamais dans le nom ni dans l'en-tête envoyé. */
  static String mimeOf(byte[] b) {
    if (b.length > 8 && b[0] == '%' && b[1] == 'P' && b[2] == 'D' && b[3] == 'F' && b[4] == '-') return "application/pdf";
    if (b.length > 8 && (b[0] & 0xff) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G' && b[4] == '\r' && b[5] == '\n') return "image/png";
    if (b.length > 8 && (b[0] & 0xff) == 0xff && (b[1] & 0xff) == 0xd8 && (b[2] & 0xff) == 0xff) return "image/jpeg";
    return null;
  }

  private static String sha256(byte[] bytes) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException(e);
    }
  }
}
