package com.quoreich.qerp.modules.ledger;

import com.quoreich.qerp.platform.ApiRefusal;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Portée facultative d'une lecture d'écritures : mois, lot de saisie ({@code lot}, identifiant), lot du journal
 * ({@code batch}, numéro), une écriture, un texte. Avec {@code limit}, la lecture rend les écritures les plus récentes
 * <em>et</em> toutes celles qui restent à traiter, même anciennes : un brouillon oublié ne disparaît pas de l'écran.
 *
 * <p>Le SQL n'est fait que de fragments constants ; les valeurs du client voyagent en paramètres liés.
 */
record EntryScope(String period, UUID lot, String batch, UUID entry, String q, Integer limit) {

  private static final String OPEN = "e.status IN ('draft', 'validated', 'pending')";

  /** Écritures avec toutes leurs colonnes : même contenu que la lecture sans portée. */
  private static final String ENTRIES = """
      , li AS (SELECT l.entry_id, jsonb_agg(to_jsonb(l) || jsonb_build_object('account', a.account) ORDER BY l.ctid) AS lines
          FROM s JOIN public.journal_lines l ON l.entry_id = s.id
          LEFT JOIN (SELECT id, jsonb_build_object('id', id, 'code', code, 'name', name) AS account FROM public.gl_accounts) a ON a.id = l.account_id
         GROUP BY l.entry_id)
      SELECT s.*, coalesce(li.lines, '[]'::jsonb) AS lines FROM s LEFT JOIN li ON li.entry_id = s.id ORDER BY s.entry_date DESC, s.id""";

  /** Écritures avec leurs lots : même contenu que la lecture sans portée. */
  private static final String TRANSACTIONS = """
      , li AS (SELECT l.entry_id, jsonb_agg(jsonb_build_object('debit', l.debit, 'credit', l.credit, 'description', l.description, 'account', a.account) ORDER BY l.ctid) AS lines
          FROM s JOIN public.journal_lines l ON l.entry_id = s.id
          LEFT JOIN (SELECT id, jsonb_build_object('code', code, 'name', name) AS account FROM public.gl_accounts) a ON a.id = l.account_id
         GROUP BY l.entry_id),
      ar AS (SELECT i.journal_entry_id, jsonb_agg(jsonb_build_object('entry_batch', b.entry_batch)) AS ar_invoices FROM public.ar_invoices i
          LEFT JOIN (SELECT id, jsonb_build_object('id', id, 'batch_number', batch_number) AS entry_batch FROM public.ar_invoice_batches) b ON b.id = i.entry_batch_id
         WHERE i.journal_entry_id IN (SELECT id FROM s) GROUP BY i.journal_entry_id),
      ap AS (SELECT i.journal_entry_id, jsonb_agg(jsonb_build_object('entry_batch', b.entry_batch)) AS ap_invoices FROM public.ap_invoices i
          LEFT JOIN (SELECT id, jsonb_build_object('id', id, 'batch_number', batch_number) AS entry_batch FROM public.ap_invoice_batches) b ON b.id = i.entry_batch_id
         WHERE i.journal_entry_id IN (SELECT id FROM s) GROUP BY i.journal_entry_id)
      SELECT s.id, s.entry_number, s.piece_number, s.journal_code, s.entry_date, s.description, s.source, s.status, s.approval_status,
             jb.batch, ar.ar_invoices, ap.ap_invoices, s.entry_batch_id, eb.entry_batch, coalesce(li.lines, '[]'::jsonb) AS lines
        FROM s LEFT JOIN li ON li.entry_id = s.id LEFT JOIN ar ON ar.journal_entry_id = s.id LEFT JOIN ap ON ap.journal_entry_id = s.id
        LEFT JOIN (SELECT id, jsonb_build_object('batch_number', batch_number) AS batch FROM public.journal_batches) jb ON jb.id = s.batch_id
        LEFT JOIN (SELECT id, jsonb_build_object('id', id, 'batch_number', batch_number, 'description', description) AS entry_batch
                     FROM public.gl_entry_batches) eb ON eb.id = s.entry_batch_id
       ORDER BY s.entry_date DESC, s.piece_number DESC""";

  /** Requête prête à exécuter, avec ses valeurs dans l'ordre des paramètres. */
  record Query(String sql, Object[] args) {}

  boolean isEmpty() {
    return blank(period) && lot == null && blank(batch) && entry == null && blank(q) && limit == null;
  }

  Query entries() {
    return query(ENTRIES);
  }

  Query transactions() {
    return query(TRANSACTIONS);
  }

  private Query query(String select) {
    if (limit != null && limit < 1) throw new ApiRefusal(400, "Paramètre « limit » : nombre positif attendu");
    List<Object> values = new ArrayList<>();
    String where = where(values);
    if (limit == null) return new Query("WITH s AS MATERIALIZED (SELECT e.* FROM public.journal_entries e WHERE " + where + ")" + select, values.toArray());
    // Deux lectures sur les mêmes critères : les plus récentes, puis celles qui restent à traiter.
    List<Object> args = new ArrayList<>(values);
    args.add(Math.min(limit, 20_000)); // au-delà, l'écran restreint par période, lot ou recherche
    args.addAll(values);
    return new Query("WITH s AS MATERIALIZED (SELECT x.* FROM public.journal_entries x WHERE x.id IN ("
        + "(SELECT e.id FROM public.journal_entries e WHERE " + where + " ORDER BY e.entry_date DESC, e.id LIMIT ?)"
        + " UNION SELECT e.id FROM public.journal_entries e WHERE " + where + " AND " + OPEN + "))" + select, args.toArray());
  }

  private String where(List<Object> values) {
    List<String> and = new ArrayList<>(List.of("true"));
    if (!blank(period)) {
      and.add("e.entry_date >= (? || '-01')::date AND e.entry_date < ((? || '-01')::date + interval '1 month')::date");
      values.add(period);
      values.add(period);
    }
    if (lot != null) {
      and.add("e.entry_batch_id = ?::uuid");
      values.add(lot.toString());
    }
    if (!blank(batch)) {
      and.add("e.batch_id IN (SELECT b.id FROM public.journal_batches b WHERE b.batch_number = ?)");
      values.add(batch);
    }
    if (entry != null) {
      and.add("e.id = ?::uuid");
      values.add(entry.toString());
    }
    if (!blank(q)) {
      // « % » et « _ » tapés par l'utilisateur se cherchent tels quels.
      String like = "%" + q.strip().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
      and.add("(e.entry_number ILIKE ? OR e.piece_number ILIKE ? OR e.description ILIKE ?)");
      for (int i = 0; i < 3; i++) values.add(like);
    }
    return String.join(" AND ", and);
  }

  private static boolean blank(String s) {
    return s == null || s.isBlank();
  }
}
