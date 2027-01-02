package com.quoreich.qerp.invoice;

import io.swagger.v3.oas.annotations.media.Schema;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.UUID;

/** Facture client telle qu'exposée par l'API (le solde est calculé, jamais saisi). */
public record ArInvoiceView(
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED) UUID id,
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED) String invoiceNumber,
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED) UUID customerId,
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED) LocalDate invoiceDate,
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED) LocalDate dueDate,
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal subtotal,
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal taxAmount,
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal total,
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal amountPaid,
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED) BigDecimal balance,
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED) String status,
    @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED) UUID journalEntryId,
    @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "Devise de la facture (V125) ; absente = devise de la société") String currency,
    @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED) BigDecimal exchangeRate,
    @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "Hors taxes dans la devise de la facture") BigDecimal fxSubtotal,
    @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "TVA dans la devise de la facture") BigDecimal fxTaxAmount,
    @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED) BigDecimal fxTotal,
    @Schema(requiredMode = Schema.RequiredMode.REQUIRED, description = "Ordre de saisie : départage deux brouillons de même date à l'émission groupée") OffsetDateTime createdAt,
    @Schema(requiredMode = Schema.RequiredMode.NOT_REQUIRED, description = "Lot de saisie (V492) ; absent pour une facture émise avant les lots") UUID entryBatchId) {}
