package com.quoreich.qerp.invoice;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

/**
 * Factures clients et encaissements.
 *
 * <p>Aucune règle comptable n'est recodée ici : l'écriture équilibrée, le calcul du total, le
 * solde, le statut et le verrou de période sont ceux des triggers du schéma (parité par
 * construction avec l'implémentation SQL). Aucun filtre société non plus : la RLS s'en charge,
 * comme pour les clients.
 */
@Repository
public class ArInvoiceQuery {

  private static final String COLUMNS =
      "id, invoice_number, customer_id, invoice_date, due_date, subtotal, tax_amount, total,"
          + " amount_paid, status, journal_entry_id, currency, exchange_rate, fx_subtotal, fx_tax_amount, fx_total, created_at, entry_batch_id";

  private static final RowMapper<ArInvoiceView> MAPPER =
      (rs, i) -> {
        BigDecimal total = rs.getBigDecimal("total");
        BigDecimal paid = rs.getBigDecimal("amount_paid");
        return new ArInvoiceView(
            rs.getObject("id", UUID.class),
            rs.getString("invoice_number"),
            rs.getObject("customer_id", UUID.class),
            rs.getObject("invoice_date", LocalDate.class),
            rs.getObject("due_date", LocalDate.class),
            rs.getBigDecimal("subtotal"),
            rs.getBigDecimal("tax_amount"),
            total,
            paid,
            total.subtract(paid),
            rs.getString("status"),
            rs.getObject("journal_entry_id", UUID.class),
            rs.getString("currency"),
            rs.getBigDecimal("exchange_rate"),
            rs.getBigDecimal("fx_subtotal"),
            rs.getBigDecimal("fx_tax_amount"),
            rs.getBigDecimal("fx_total"),
            rs.getObject("created_at", OffsetDateTime.class),
            rs.getObject("entry_batch_id", UUID.class));
      };

  /**
   * Droit d'écriture AR <em>dans la société courante</em> : {@code ar.invoice} pour une facture, {@code ar.receipt} pour un
   * encaissement, comme {@code guard_ar_invoice_lifecycle} et {@code guard_payment}. Un rôle propre à la société qui porte le
   * droit suffit (avant V813, seuls les rôles {@code admin} et {@code accountant} passaient).
   *
   * <p>Pourquoi le contrôle est ici et pas laissé à la base : {@code on_ar_invoice_posted} est
   * {@code SECURITY DEFINER}, si bien que l'écriture comptable qu'il insère contourne
   * {@code je_insert_accountant}, et {@code ar_invoices}/{@code payments} n'ont qu'une politique
   * d'isolation société. Sans ce contrôle, un {@code viewer} émettrait facture et écriture.
   *
   * <p>Un rôle détenu dans une autre société ne donne aucun droit ici : la matrice est lue dans
   * la société du profil.
   */
  private static final String CAN_WRITE = "SELECT has_permission(auth.uid(), ?)";

  private final JdbcTemplate jdbc;

  public ArInvoiceQuery(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  private void requirePermission(String permission) {
    if (!Boolean.TRUE.equals(jdbc.queryForObject(CAN_WRITE, Boolean.class, permission))) {
      throw new ArWriteForbidden(permission);
    }
  }

  @Transactional(readOnly = true)
  public List<ArInvoiceView> findVisible() {
    return jdbc.query(
        "SELECT " + COLUMNS + " FROM ar_invoices ORDER BY invoice_date DESC, invoice_number",
        MAPPER);
  }

  @Transactional(readOnly = true)
  public Optional<ArInvoiceView> findById(UUID id) {
    return jdbc.query("SELECT " + COLUMNS + " FROM ar_invoices WHERE id = ?", MAPPER, id).stream()
        .findFirst();
  }

  /**
   * Crée une facture, émise sauf demande de brouillon : insertion en 'draft', puis passage à 'sent' dans la même transaction.
   *
   * <p>Les deux temps sont nécessaires. À l'INSERT, {@code trg_on_ar_invoice_posted} s'exécute
   * avant {@code trg_validate_ar_invoice} (ordre alphabétique des triggers BEFORE) : le total n'est
   * pas encore calculé et l'écriture serait déséquilibrée (DR=0). Au passage à 'sent', le total est
   * déjà posé et le trigger comptabilise l'écriture équilibrée.
   */
  @Transactional
  public ArInvoiceView create(CreateArInvoice in) {
    requirePermission("ar.invoice");
    UUID id =
        jdbc.queryForObject(
            "INSERT INTO ar_invoices (tenant_id, invoice_number, customer_id, invoice_date,"
                + " due_date, subtotal, tax_amount, status, created_by, currency, exchange_rate, fx_subtotal, fx_tax_amount, entry_batch_id)"
                + " VALUES (get_user_tenant_id(auth.uid()), ?, ?, COALESCE(?, CURRENT_DATE), ?, ?,"
                + " COALESCE(?, 0), 'draft', auth.uid(), ?, ?, ?, ?, ?) RETURNING id",
            UUID.class,
            in.invoiceNumber() == null || in.invoiceNumber().isBlank()
                ? "BROUILLON-" + UUID.randomUUID().toString().substring(0, 8).toUpperCase()
                : in.invoiceNumber().strip(),
            in.customerId(),
            in.invoiceDate(),
            in.dueDate(),
            // Avec des lignes, l'en-tête part de zéro : la base le recalcule à chaque ligne.
            in.linesOrEmpty().isEmpty() ? in.subtotal() : java.math.BigDecimal.ZERO,
            in.linesOrEmpty().isEmpty() ? in.taxAmount() : java.math.BigDecimal.ZERO,
            // Devise (V125) : la base convertit au cours ; sans lignes, les montants d'en-tête sont en devise.
            in.currency() == null || in.currency().isBlank() ? null : in.currency().strip().toUpperCase(),
            in.exchangeRate(),
            in.linesOrEmpty().isEmpty() ? in.subtotal() : null,
            in.linesOrEmpty().isEmpty() ? in.taxAmount() : null,
            in.entryBatchId());
    // Sections choisies : posées sur la facture encore en brouillon, lues par
    // on_ar_invoice_posted au passage à 'sent'. Une section d'un autre axe, ou d'une autre
    // société (invisible sous la RLS), est refusée ici avec un message clair ; une section
    // inactive l'est à la comptabilisation (QG002), qui connaît la date.
    // Lignes (V21) : comptes et codes TVA contrôlés ici pour un message clair ; la base calcule
    // les montants et met l'en-tête à jour (somme des lignes).
    int lineNo = 1;
    for (CreateArInvoice.InvoiceLine l : in.linesOrEmpty()) {
      if (l.taxCodeId() != null
          && !exists("SELECT EXISTS (SELECT 1 FROM tax_codes WHERE id = ? AND is_active)", l.taxCodeId())) {
        throw new ArInvoiceUnprocessable("Code TVA inconnu ou inactif dans la société (ligne " + lineNo + ")");
      }
      if (l.revenueAccountId() != null
          && !exists("SELECT EXISTS (SELECT 1 FROM gl_accounts WHERE id = ? AND is_active)", l.revenueAccountId())) {
        throw new ArInvoiceUnprocessable("Compte de vente inconnu ou inactif dans la société (ligne " + lineNo + ")");
      }
      jdbc.update(
          "INSERT INTO ar_invoice_lines (tenant_id, invoice_id, line_no, description, quantity, unit_price,"
              + " discount_pct, tax_code_id, revenue_account_id, item_id, price_amount, price_unit, price_currency, price_source, supplier_item_id) VALUES (get_user_tenant_id(auth.uid()),"
              + " ?, ?, ?, ?, ?, COALESCE(?, 0), ?, ?, ?, ?, ?, ?, ?, ?)",
          id, lineNo++, l.description().strip(), l.quantity(), l.unitPrice(), l.discountPct(),
          l.taxCodeId(), l.revenueAccountId(), l.itemId(), l.unitPrice().toPlainString(), l.priceUnit(), l.priceCurrency(), l.priceSource(), l.supplierItemId());
    }
    for (CreateArInvoice.InvoiceAnalytic a : in.analyticsOrEmpty()) {
      Boolean ok =
          jdbc.queryForObject(
              "SELECT EXISTS (SELECT 1 FROM analytic_values v JOIN analytic_axes x ON x.id = v.axis_id"
                  + " WHERE v.id = ? AND v.axis_id = ?)",
              Boolean.class,
              a.valueId(),
              a.axisId());
      if (!Boolean.TRUE.equals(ok)) {
        throw new ArInvoiceUnprocessable("Section analytique inconnue pour cet axe dans la société");
      }
      jdbc.update(
          "INSERT INTO ar_invoice_analytics (tenant_id, invoice_id, axis_id, value_id)"
              + " VALUES (get_user_tenant_id(auth.uid()), ?, ?, ?)",
          id,
          a.axisId(),
          a.valueId());
    }
    // Lot de saisie (V492) : le brouillon attend d'être comptabilisé, seul ou avec son lot.
    if (!Boolean.TRUE.equals(in.draft())) {
      jdbc.update("UPDATE ar_invoices SET status = 'sent' WHERE id = ?", id);
    }
    return findById(id).orElseThrow();
  }

  /**
   * Enregistre un encaissement ; vide si la facture n'est pas visible (autre société).
   *
   * <p>Visibilité avant droit : une autre société reçoit 404, pas 403, et n'apprend donc pas que
   * la facture existe.
   */
  @Transactional
  public Optional<ArInvoiceView> pay(UUID invoiceId, RecordArPayment in) {
    if (findById(invoiceId).isEmpty()) {
      return Optional.empty();
    }
    requirePermission("ar.receipt");
    jdbc.update(
        "INSERT INTO payments (tenant_id, payment_type, ar_invoice_id, amount, payment_date,"
            + " reference, payment_method, created_by, fx_amount, exchange_rate) VALUES (get_user_tenant_id(auth.uid()),"
            + " 'ar_receipt', ?, COALESCE(?, 0), COALESCE(?, CURRENT_DATE), ?, COALESCE(?, 'bank_transfer'),"
            + " auth.uid(), ?, ?)",
        invoiceId,
        in.amount(),
        in.paymentDate(),
        in.reference(),
        in.paymentMethod(),
        in.fxAmount(),
        in.exchangeRate());
    return findById(invoiceId);
  }

  /** Règlements d'une facture visible, annulations comprises ; vide si la facture n'est pas visible. */
  @Transactional(readOnly = true)
  public Optional<List<ArPaymentView>> payments(UUID invoiceId) {
    if (findById(invoiceId).isEmpty()) {
      return Optional.empty();
    }
    return Optional.of(
        jdbc.query(
            "SELECT id, payment_date, amount, payment_method, reference, reversal_of, reversal_reason, payment_type"
                + " FROM payments WHERE ar_invoice_id = ? AND payment_type IN ('ar_receipt', 'ar_credit', 'ar_advance')"
                + " ORDER BY created_at, id",
            (rs, i) ->
                new ArPaymentView(
                    rs.getObject("id", UUID.class),
                    rs.getObject("payment_date", LocalDate.class),
                    rs.getBigDecimal("amount"),
                    rs.getString("payment_method"),
                    rs.getString("reference"),
                    rs.getObject("reversal_of", UUID.class),
                    rs.getString("reversal_reason"),
                    rs.getString("payment_type")),
            invoiceId));
  }

  /**
   * Annule un encaissement par contre-passation ({@code reverse_settlement}, V42) : droit
   * {@code ar.reverse_receipt}, motif, une seule fois, contrôlés par la base. Vide si la facture
   * n'est pas visible ou si le règlement n'est pas l'un des siens.
   */
  @Transactional
  public Optional<ArInvoiceView> reverse(UUID invoiceId, UUID paymentId, ReverseArPayment in) {
    if (findById(invoiceId).isEmpty()
        || !exists("SELECT EXISTS (SELECT 1 FROM payments WHERE id = ? AND ar_invoice_id = ?)", paymentId, invoiceId)) {
      return Optional.empty();
    }
    jdbc.queryForObject(
        "SELECT reverse_settlement(?, ?, COALESCE(?, CURRENT_DATE))::text",
        String.class,
        paymentId,
        in.reason().strip(),
        in.reversalDate());
    return findById(invoiceId);
  }

  /**
   * Émet un avoir sur une facture visible ({@code create_ar_credit_note}, V45) : droit
   * {@code ar.credit_note}, motif, quantités ≤ facturé non crédité, écriture miroir et imputation
   * contrôlés par la base. Vide si la facture n'est pas visible.
   */
  @Transactional
  public Optional<ArCreditNoteView> creditNote(UUID invoiceId, CreateArCreditNote in) {
    if (findById(invoiceId).isEmpty()) {
      return Optional.empty();
    }
    String lines = null;
    if (in.lines() != null && !in.lines().isEmpty()) {
      StringBuilder b = new StringBuilder("[");
      for (CreateArCreditNote.CreditedLine l : in.lines()) {
        if (b.length() > 1) b.append(',');
        b.append("{\"invoice_line_id\":\"").append(l.invoiceLineId()).append("\",\"quantity\":")
            .append(l.quantity().toPlainString()).append('}');
      }
      lines = b.append(']').toString();
    }
    UUID id = jdbc.queryForObject(
        "SELECT create_ar_credit_note(?, ?, COALESCE(?, CURRENT_DATE), ?::jsonb)",
        UUID.class, invoiceId, in.reason().strip(), in.creditDate(), lines);
    return creditNotes(invoiceId).stream().filter(n -> n.id().equals(id)).findFirst();
  }

  /** Avoirs d'une facture (ou de toute la société si {@code invoiceId} est nul), lignes comprises. */
  @Transactional(readOnly = true)
  public List<ArCreditNoteView> creditNotes(UUID invoiceId) {
    List<ArCreditNoteView> notes = jdbc.query(
        "SELECT c.id, c.credit_note_number, c.invoice_id, i.invoice_number, c.customer_id, cu.name, c.credit_date,"
            + " c.reason, c.subtotal, c.tax_amount, c.total, c.amount_allocated, cu.address, cu.tax_id"
            + " FROM ar_credit_notes c JOIN ar_invoices i ON i.id = c.invoice_id JOIN customers cu ON cu.id = c.customer_id"
            + " WHERE (?::uuid IS NULL OR c.invoice_id = ?::uuid) ORDER BY c.credit_date DESC, c.credit_note_number DESC",
        (rs, i) -> new ArCreditNoteView(rs.getObject(1, UUID.class), rs.getString(2), rs.getObject(3, UUID.class),
            rs.getString(4), rs.getObject(5, UUID.class), rs.getString(6), rs.getObject(7, LocalDate.class),
            rs.getString(8), rs.getBigDecimal(9), rs.getBigDecimal(10), rs.getBigDecimal(11), rs.getBigDecimal(12),
            new java.util.ArrayList<>(), rs.getString(13), rs.getString(14)),
        invoiceId, invoiceId);
    for (ArCreditNoteView n : notes) {
      n.lines().addAll(jdbc.query(
          "SELECT l.line_no, l.description, l.quantity, l.unit_price, l.discount_pct, t.code, l.net_amount, l.tax_amount, t.rate"
              + " FROM ar_credit_note_lines l LEFT JOIN tax_codes t ON t.id = l.tax_code_id"
              + " WHERE l.credit_note_id = ? ORDER BY l.line_no",
          (rs, i) -> new ArCreditNoteView.NoteLine(rs.getInt(1), rs.getString(2), rs.getBigDecimal(3), rs.getBigDecimal(4),
              rs.getBigDecimal(5), rs.getString(6), rs.getBigDecimal(7), rs.getBigDecimal(8), rs.getBigDecimal(9)),
          n.id()));
    }
    return notes;
  }

  private boolean exists(String sql, Object... args) {
    return Boolean.TRUE.equals(jdbc.queryForObject(sql, Boolean.class, args));
  }

  public record ArInvoiceLineView(
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED) UUID id,
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED) int lineNo,
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED) String description,
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED) BigDecimal quantity,
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED) BigDecimal unitPrice,
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED) BigDecimal discountPct,
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.NOT_REQUIRED) String taxCode,
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED) BigDecimal netAmount,
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED) BigDecimal taxAmount,
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.REQUIRED) BigDecimal creditedQuantity,
      // Impression : taux du code TVA et prix unitaire dans la devise d'une facture en devise (V125).
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.NOT_REQUIRED) BigDecimal taxRate,
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.NOT_REQUIRED) BigDecimal fxUnitPrice,
      @io.swagger.v3.oas.annotations.media.Schema(requiredMode = io.swagger.v3.oas.annotations.media.Schema.RequiredMode.NOT_REQUIRED) BigDecimal fxNetAmount,
      UUID itemId, String priceAmount, String priceUnit, String priceCurrency, String priceSource, UUID supplierItemId) {}

  /** Lignes d'une facture visible ; vide si la facture n'en a pas (facture d'en-tête). */
  @Transactional(readOnly = true)
  public Optional<List<ArInvoiceLineView>> lines(UUID invoiceId) {
    if (findById(invoiceId).isEmpty()) return Optional.empty();
    return Optional.of(jdbc.query(
        "SELECT l.id, l.line_no, l.description, l.quantity, l.unit_price, l.discount_pct, t.code, l.net_amount, l.tax_amount,"
            + " COALESCE((SELECT SUM(c.quantity) FROM ar_credit_note_lines c WHERE c.invoice_line_id = l.id), 0),"
            + " t.rate, l.fx_unit_price, l.fx_net_amount"
            + ", l.item_id,l.price_amount,l.price_unit,l.price_currency,l.price_source,l.supplier_item_id"
            + " FROM ar_invoice_lines l LEFT JOIN tax_codes t ON t.id = l.tax_code_id"
            + " WHERE l.invoice_id = ? ORDER BY l.line_no",
        (rs, i) -> new ArInvoiceLineView(rs.getObject(1, UUID.class), rs.getInt(2), rs.getString(3), rs.getBigDecimal(4),
            rs.getBigDecimal(5), rs.getBigDecimal(6), rs.getString(7), rs.getBigDecimal(8), rs.getBigDecimal(9),
            rs.getBigDecimal(10), rs.getBigDecimal(11), rs.getBigDecimal(12), rs.getBigDecimal(13), rs.getObject(14, UUID.class), rs.getString(15),
            rs.getString(16), rs.getString(17), rs.getString(18), rs.getObject(19, UUID.class)),
        invoiceId));
  }
}
