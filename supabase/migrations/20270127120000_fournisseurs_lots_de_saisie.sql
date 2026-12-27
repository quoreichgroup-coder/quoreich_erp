-- V513 : lots de saisie des factures fournisseurs (audit 68, lot E ; décision D6 du propriétaire, 27/12/2026).
-- Même modèle que les factures clients (V492, V493) : un lot regroupe des factures en brouillon, sans statut ni montant
-- enregistré. Différence voulue : le lot se SOUMET en une fois ; chaque facture se comptabilise à son approbation, avec
-- les contrôles, les niveaux et la séparation des tâches d'avant.

INSERT INTO public.numbering_document_types (code, module, label, default_prefix, default_format, default_reset, sort_order)
VALUES ('ap_invoice_batch', 'AP', 'Lot de saisie de factures fournisseurs', 'LS-FF-', 'LS-FF-######', 'never', 16);

CREATE TABLE public.ap_invoice_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  batch_number text NOT NULL,
  description text CHECK (length(btrim(description)) BETWEEN 1 AND 200),
  auto_period text CHECK (auto_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, batch_number),
  UNIQUE (tenant_id, auto_period),
  CHECK (auto_period IS NOT NULL OR description IS NOT NULL)
);
COMMENT ON TABLE public.ap_invoice_batches IS 'Lots de saisie des factures fournisseurs (V513) : écrits par les seules fonctions de la base ; aucun statut, état calculé';
ALTER TABLE public.ap_invoice_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.ap_invoice_batches FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.ap_invoice_batches AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_insert ON public.ap_invoice_batches AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_update ON public.ap_invoice_batches AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('AP'))) WITH CHECK ((SELECT public.company_module_active('AP')));
CREATE POLICY company_module_delete ON public.ap_invoice_batches AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('AP')));
REVOKE ALL ON public.ap_invoice_batches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ap_invoice_batches TO authenticated;

ALTER TABLE public.ap_invoices ADD COLUMN entry_batch_id uuid;
ALTER TABLE public.ap_invoices ADD CONSTRAINT ap_invoices_entry_batch_fkey FOREIGN KEY (entry_batch_id, tenant_id) REFERENCES public.ap_invoice_batches (id, tenant_id);
CREATE INDEX ap_invoices_entry_batch_idx ON public.ap_invoices (entry_batch_id, tenant_id) WHERE entry_batch_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ap_invoices_journal_entry_idx ON public.ap_invoices (journal_entry_id) WHERE journal_entry_id IS NOT NULL;

CREATE FUNCTION qerp_module_internal.ap_month_batch(_tenant uuid, _period text, _by uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE _id uuid;
BEGIN
  SELECT id INTO _id FROM public.ap_invoice_batches WHERE tenant_id = _tenant AND auto_period = _period;
  IF FOUND THEN RETURN _id; END IF;
  INSERT INTO public.ap_invoice_batches (tenant_id, batch_number, auto_period, created_by)
  VALUES (_tenant, public.next_document_number(_tenant, 'ap_invoice_batch', to_date(_period || '-01', 'YYYY-MM-DD')), _period, _by)
  ON CONFLICT (tenant_id, auto_period) DO NOTHING RETURNING id INTO _id;
  IF _id IS NULL THEN SELECT id INTO _id FROM public.ap_invoice_batches WHERE tenant_id = _tenant AND auto_period = _period; END IF;
  RETURN _id;
END $function$;

-- Rangement automatique, quel que soit le chemin (écran, API, commande, import). Une dette reprise n'a pas de lot de saisie.
CREATE FUNCTION public.assign_ap_invoice_batch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  _period text := to_char(COALESCE(NEW.invoice_date, CURRENT_DATE), 'YYYY-MM');
  _batch public.ap_invoice_batches%ROWTYPE;
BEGIN
  IF NEW.opening_batch_id IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.approval_status NOT IN ('draft', 'rejected', 'pending') THEN
      IF NEW.entry_batch_id IS DISTINCT FROM OLD.entry_batch_id THEN
        RAISE EXCEPTION 'La facture % est soumise ou comptabilisée : elle ne change plus de lot', OLD.invoice_number USING ERRCODE = 'QG070';
      END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.entry_batch_id IS NOT NULL THEN
    SELECT * INTO _batch FROM public.ap_invoice_batches WHERE id = NEW.entry_batch_id AND tenant_id = NEW.tenant_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070'; END IF;
    IF _batch.auto_period IS NULL OR _batch.auto_period = _period THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' OR NEW.entry_batch_id IS DISTINCT FROM OLD.entry_batch_id THEN
      RAISE EXCEPTION 'Le lot % reçoit les factures de % : la date de la facture est en %', _batch.batch_number, _batch.auto_period, _period
        USING ERRCODE = 'QG070', HINT = 'Changer la date, ou créer un lot.';
    END IF;
  END IF;
  NEW.entry_batch_id := qerp_module_internal.ap_month_batch(NEW.tenant_id, _period, NEW.created_by);
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.assign_ap_invoice_batch() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_ap_invoice_batch BEFORE INSERT OR UPDATE ON public.ap_invoices FOR EACH ROW EXECUTE FUNCTION public.assign_ap_invoice_batch();

-- Factures modifiables existantes : rangées dans le lot de leur mois. Rien d'autre que le lot ne change.
ALTER TABLE public.ap_invoices DISABLE TRIGGER USER;
UPDATE public.ap_invoices i SET entry_batch_id = b.id
  FROM (SELECT d.tenant_id, d.period, qerp_module_internal.ap_month_batch(d.tenant_id, d.period, NULL) AS id
          FROM (SELECT DISTINCT tenant_id, to_char(invoice_date, 'YYYY-MM') AS period FROM public.ap_invoices
                 WHERE approval_status IN ('draft', 'rejected', 'pending') AND opening_batch_id IS NULL ORDER BY 1, 2) d) b
 WHERE i.approval_status IN ('draft', 'rejected', 'pending') AND i.opening_batch_id IS NULL AND b.tenant_id = i.tenant_id AND b.period = to_char(i.invoice_date, 'YYYY-MM');
ALTER TABLE public.ap_invoices ENABLE TRIGGER USER;

SELECT qerp_module_internal.patch_function('public.save_document_draft(text,uuid,uuid,jsonb,jsonb,jsonb)',
  $o$'goods_received_date','posting_date'];$o$, $n$'goods_received_date','posting_date','entry_batch_id'];$n$);

-- ─── Créer, supprimer, déplacer ───
CREATE FUNCTION public.create_ap_invoice_batch(_description text) RETURNS public.ap_invoice_batches
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _row public.ap_invoice_batches;
BEGIN
  PERFORM public.require_company_module('AP');
  IF NOT public.has_permission(auth.uid(), 'ap.invoice') THEN
    RAISE EXCEPTION 'Droit requis : saisir les factures fournisseurs (ap.invoice)' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(COALESCE(_description, ''))) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Donner une description au lot (200 caractères au plus)' USING ERRCODE = 'QG070';
  END IF;
  INSERT INTO public.ap_invoice_batches (tenant_id, batch_number, description, created_by)
  VALUES (_tenant, public.next_document_number(_tenant, 'ap_invoice_batch', CURRENT_DATE), btrim(_description), auth.uid()) RETURNING * INTO _row;
  RETURN _row;
END $function$;

CREATE FUNCTION public.delete_ap_invoice_batch(_batch uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('AP');
  IF NOT public.has_permission(auth.uid(), 'ap.invoice') THEN
    RAISE EXCEPTION 'Droit requis : saisir les factures fournisseurs (ap.invoice)' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.ap_invoice_batches WHERE id = _batch AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070'; END IF;
  IF EXISTS (SELECT 1 FROM public.ap_invoices WHERE entry_batch_id = _batch) THEN
    RAISE EXCEPTION 'Ce lot contient des factures : seul un lot vide se supprime' USING ERRCODE = 'QG070';
  END IF;
  DELETE FROM public.ap_invoice_batches WHERE id = _batch AND tenant_id = _tenant;
END $function$;

CREATE FUNCTION public.move_ap_invoices_to_batch(_invoices uuid[], _batch uuid DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public' AS $function$ /* company_module_guard : company_module_active */
DECLARE _n integer;
BEGIN
  IF public.company_module_active('AP') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Comptes fournisseurs dans la société courante' USING ERRCODE = '42501';
  END IF;
  UPDATE public.ap_invoices SET entry_batch_id = _batch WHERE id = ANY (_invoices) AND approval_status IN ('draft', 'rejected', 'pending');
  GET DIAGNOSTICS _n = ROW_COUNT;
  IF _n = 0 OR _n <> (SELECT count(DISTINCT x) FROM unnest(_invoices) x) THEN
    RAISE EXCEPTION 'Seules les factures en brouillon ou rejetées changent de lot' USING ERRCODE = 'QG070';
  END IF;
  RETURN _n;
END $function$;

-- ─── Vérifier et soumettre : un lot, une sélection ou une seule facture ───
-- _simulate : la même soumission, annulée facture par facture. Un refus métier laisse sa facture en brouillon et n'arrête
-- pas les autres ; une panne technique annule tout. Droits et contrôles : ceux de ap_invoice_submit, facture par facture.
CREATE FUNCTION public.submit_ap_invoice_batch(_batch uuid, _invoices uuid[] DEFAULT NULL, _simulate boolean DEFAULT false)
RETURNS TABLE(invoice_id uuid, invoice_number text, submitted boolean, levels integer, code text, message text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public' AS $function$ /* company_module_guard : company_module_active */
DECLARE _i record; _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF public.company_module_active('AP') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Comptes fournisseurs dans la société courante' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_permission(auth.uid(), 'ap.invoice') THEN
    RAISE EXCEPTION 'Droit requis : soumettre les factures fournisseurs (ap.invoice)' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ap_invoice_batches b WHERE b.id = _batch AND b.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070';
  END IF;
  FOR _i IN SELECT a.id, a.invoice_number AS n FROM public.ap_invoices a
             WHERE a.tenant_id = _tenant AND a.entry_batch_id = _batch AND a.approval_status IN ('draft', 'rejected', 'pending')
               AND (_invoices IS NULL OR a.id = ANY (_invoices))
             ORDER BY a.invoice_date, a.created_at, a.id FOR UPDATE LOOP
    invoice_id := _i.id; invoice_number := _i.n; submitted := false; levels := NULL; code := NULL; message := NULL;
    BEGIN
      levels := public.ap_invoice_submit(_i.id);
      IF _simulate THEN RAISE EXCEPTION 'simulation' USING ERRCODE = 'QG07S'; END IF;
      submitted := true;
    EXCEPTION WHEN OTHERS THEN
      IF SQLSTATE = 'QG07S' THEN NULL;
      ELSIF SQLSTATE LIKE 'QG%' OR SQLSTATE = 'P0001' OR left(SQLSTATE, 2) IN ('22', '23') THEN
        levels := NULL; code := SQLSTATE; message := SQLERRM;
      ELSE RAISE;
      END IF;
    END;
    RETURN NEXT;
  END LOOP;
END $function$;

-- ─── Comptes débités et crédités ───
-- Débits d'abord, puis par compte : l'ordre de lecture d'une écriture.
CREATE FUNCTION qerp_module_internal.entry_lines_json(_entry uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('debit', l.debit, 'credit', l.credit, 'description', l.description,
           'account', jsonb_build_object('code', ga.code, 'name', ga.name),
           'sections', (SELECT string_agg(v.code || ' ' || v.name, ', ' ORDER BY v.code) FROM public.journal_line_analytics x
                          JOIN public.analytic_values v ON v.id = x.value_id WHERE x.line_id = l.id))
           ORDER BY (l.debit = 0), ga.code, l.id), '[]'::jsonb)
    FROM public.journal_lines l JOIN public.gl_accounts ga ON ga.id = l.account_id WHERE l.entry_id = _entry
$function$;

-- Prévision d'une facture non approuvée : la vraie approbation est exécutée, lue, puis annulée. Pas de second calcul des
-- comptes. Rien n'est conservé, ni numéro, ni écriture.
CREATE FUNCTION public.ap_invoice_entry_preview(_invoice uuid) RETURNS TABLE(entry_date date, journal_code text, code text, message text, lines jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _e uuid; _st text;
BEGIN
  PERFORM public.require_company_module('AP');
  SELECT a.approval_status INTO _st FROM public.ap_invoices a WHERE a.id = _invoice AND a.tenant_id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Facture introuvable dans la société' USING ERRCODE = 'QG070'; END IF;
  lines := '[]'::jsonb;
  IF _st = 'approved' THEN RETURN NEXT; RETURN; END IF;
  IF NOT (public.has_permission(auth.uid(), 'ap.invoice') OR public.has_permission(auth.uid(), 'ap.approve_l1') OR public.has_permission(auth.uid(), 'ap.approve_l2')
          OR public.has_permission(auth.uid(), 'ap.approve_l3') OR public.has_permission(auth.uid(), 'ap.approve_l4')) THEN
    code := '42501'; message := 'Droit requis pour prévoir l''écriture : saisir ou approuver les factures fournisseurs'; RETURN NEXT; RETURN;
  END IF;
  BEGIN
    UPDATE public.ap_invoices a SET approval_status = 'approved', status = 'open' WHERE a.id = _invoice RETURNING a.journal_entry_id INTO _e;
    SELECT je.entry_date, je.journal_code INTO entry_date, journal_code FROM public.journal_entries je WHERE je.id = _e;
    lines := qerp_module_internal.entry_lines_json(_e);
    RAISE EXCEPTION 'apercu' USING ERRCODE = 'QG07S';
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = 'QG07S' THEN NULL;
    ELSIF SQLSTATE LIKE 'QG%' OR SQLSTATE = 'P0001' OR left(SQLSTATE, 2) IN ('22', '23') THEN
      entry_date := NULL; journal_code := NULL; code := SQLSTATE; message := SQLERRM; lines := '[]'::jsonb;
    ELSE RAISE;
    END IF;
  END;
  RETURN NEXT;
END $function$;

-- Écriture réelle lue avec les droits de l'appelant (RLS du grand livre) ; prévision sinon.
CREATE FUNCTION public.ap_invoice_batch_entries(_batch uuid, _invoices uuid[] DEFAULT NULL)
RETURNS TABLE(invoice_id uuid, preview boolean, entry_id uuid, piece_number text, journal_code text, entry_date date,
              status text, gl_batch text, code text, message text, lines jsonb)
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public' AS $function$ /* company_module_guard : company_module_active */
DECLARE _i record; _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF public.company_module_active('AP') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Comptes fournisseurs dans la société courante' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ap_invoice_batches b WHERE b.id = _batch AND b.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070';
  END IF;
  FOR _i IN SELECT a.id, a.journal_entry_id AS e FROM public.ap_invoices a
             WHERE a.tenant_id = _tenant AND a.entry_batch_id = _batch AND (_invoices IS NULL OR a.id = ANY (_invoices))
             ORDER BY a.invoice_date, a.created_at, a.id LOOP
    invoice_id := _i.id; preview := _i.e IS NULL;
    entry_id := NULL; piece_number := NULL; journal_code := NULL; entry_date := NULL; status := NULL; gl_batch := NULL; code := NULL; message := NULL; lines := '[]'::jsonb;
    IF preview THEN
      SELECT p.entry_date, p.journal_code, p.code, p.message, p.lines INTO entry_date, journal_code, code, message, lines FROM public.ap_invoice_entry_preview(_i.id) p;
    ELSE
      SELECT je.id, je.piece_number, je.journal_code, je.entry_date, je.status, g.batch_number INTO entry_id, piece_number, journal_code, entry_date, status, gl_batch
        FROM public.journal_entries je LEFT JOIN public.journal_batches g ON g.id = je.batch_id WHERE je.id = _i.e;
      SELECT COALESCE(jsonb_agg(jsonb_build_object('debit', l.debit, 'credit', l.credit, 'description', l.description, 'account', jsonb_build_object('code', ga.code, 'name', ga.name),
               'sections', (SELECT string_agg(v.code || ' ' || v.name, ', ' ORDER BY v.code) FROM public.journal_line_analytics x
                              JOIN public.analytic_values v ON v.id = x.value_id WHERE x.line_id = l.id))
               ORDER BY (l.debit = 0), ga.code, l.id), '[]'::jsonb)
        INTO lines FROM public.journal_lines l JOIN public.gl_accounts ga ON ga.id = l.account_id WHERE l.entry_id = _i.e;
    END IF;
    RETURN NEXT;
  END LOOP;
END $function$;

REVOKE ALL ON FUNCTION public.create_ap_invoice_batch(text), public.delete_ap_invoice_batch(uuid), public.move_ap_invoices_to_batch(uuid[], uuid),
  public.submit_ap_invoice_batch(uuid, uuid[], boolean), public.ap_invoice_entry_preview(uuid), public.ap_invoice_batch_entries(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_ap_invoice_batch(text), public.delete_ap_invoice_batch(uuid), public.move_ap_invoices_to_batch(uuid[], uuid),
  public.submit_ap_invoice_batch(uuid, uuid[], boolean), public.ap_invoice_entry_preview(uuid), public.ap_invoice_batch_entries(uuid, uuid[]) TO authenticated;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_month_batch(uuid, text, uuid), qerp_module_internal.entry_lines_json(uuid) FROM PUBLIC, anon, authenticated, service_role;

CREATE VIEW public.ap_invoice_batch_summary WITH (security_invoker = true) AS
SELECT b.id, b.tenant_id, b.batch_number, b.description, b.auto_period, b.created_at,
       count(i.id) AS invoice_count, count(i.id) FILTER (WHERE i.approval_status IN ('draft', 'rejected', 'pending')) AS draft_count,
       count(i.id) FILTER (WHERE i.approval_status = 'submitted') AS submitted_count,
       count(i.id) FILTER (WHERE i.approval_status = 'approved') AS posted_count,
       COALESCE(sum(i.total), 0) AS total, min(i.invoice_date) AS first_date, max(i.invoice_date) AS last_date,
       (SELECT array_agg(DISTINCT g.batch_number ORDER BY g.batch_number)
          FROM public.ap_invoices x JOIN public.journal_entries e ON e.id = x.journal_entry_id JOIN public.journal_batches g ON g.id = e.batch_id
         WHERE x.entry_batch_id = b.id) AS gl_batches
  FROM public.ap_invoice_batches b LEFT JOIN public.ap_invoices i ON i.entry_batch_id = b.id AND i.tenant_id = b.tenant_id
 GROUP BY b.id;
REVOKE ALL ON public.ap_invoice_batch_summary FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ap_invoice_batch_summary TO authenticated;

SELECT public.install_tenant_isolation_triggers();
