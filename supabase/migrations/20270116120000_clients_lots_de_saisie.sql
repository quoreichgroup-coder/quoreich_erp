-- V492 — Lots de saisie des factures clients (audit 66 L1, accord du propriétaire du 25/12/2026).
-- Un lot regroupe plusieurs factures en brouillon : on comptabilise tout le lot, une sélection ou une seule facture.
-- Le lot ne porte ni statut ni montant : son état est calculé. Un brouillon n'a aucun effet sur la dette du client, la
-- TVA ni le grand livre ; l'émission reste celle d'avant (numéro légal, écriture, période, comptes : mêmes déclencheurs).

INSERT INTO public.numbering_document_types (code, module, label, default_prefix, default_format, default_reset, sort_order)
VALUES ('ar_invoice_batch', 'AR', 'Lot de saisie de factures clients', 'LS-FC-', 'LS-FC-######', 'never', 15);

CREATE TABLE public.ar_invoice_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  batch_number text NOT NULL,
  description text CHECK (length(btrim(description)) BETWEEN 1 AND 200),
  -- Lot automatique : le mois des factures qu'il reçoit. Vide = lot créé par un utilisateur, chaque facture garde sa date.
  auto_period text CHECK (auto_period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, batch_number),
  UNIQUE (tenant_id, auto_period),
  CHECK (auto_period IS NOT NULL OR description IS NOT NULL)
);
COMMENT ON TABLE public.ar_invoice_batches IS 'Lots de saisie des factures clients (V492) : écrits par les seules fonctions de la base ; aucun statut, état calculé';
ALTER TABLE public.ar_invoice_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.ar_invoice_batches FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.ar_invoice_batches AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('AR')));
CREATE POLICY company_module_insert ON public.ar_invoice_batches AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('AR')));
CREATE POLICY company_module_update ON public.ar_invoice_batches AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('AR'))) WITH CHECK ((SELECT public.company_module_active('AR')));
CREATE POLICY company_module_delete ON public.ar_invoice_batches AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('AR')));
REVOKE ALL ON public.ar_invoice_batches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ar_invoice_batches TO authenticated;

ALTER TABLE public.ar_invoices ADD COLUMN entry_batch_id uuid;
ALTER TABLE public.ar_invoices ADD CONSTRAINT ar_invoices_entry_batch_fkey
  FOREIGN KEY (entry_batch_id, tenant_id) REFERENCES public.ar_invoice_batches (id, tenant_id);
CREATE INDEX ar_invoices_entry_batch_idx ON public.ar_invoices (entry_batch_id, tenant_id) WHERE entry_batch_id IS NOT NULL;
CREATE INDEX ar_invoices_journal_entry_idx ON public.ar_invoices (journal_entry_id) WHERE journal_entry_id IS NOT NULL;

-- ─── Rangement automatique, quel que soit le chemin (écran, API, livraison, import, cession) ───
CREATE FUNCTION qerp_module_internal.ar_month_batch(_tenant uuid, _period text, _by uuid) RETURNS uuid
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _id uuid;
BEGIN
  SELECT id INTO _id FROM public.ar_invoice_batches WHERE tenant_id = _tenant AND auto_period = _period;
  IF FOUND THEN RETURN _id; END IF;
  INSERT INTO public.ar_invoice_batches (tenant_id, batch_number, auto_period, created_by)
  VALUES (_tenant, public.next_document_number(_tenant, 'ar_invoice_batch', to_date(_period || '-01', 'YYYY-MM-DD')), _period, _by)
  ON CONFLICT (tenant_id, auto_period) DO NOTHING RETURNING id INTO _id;
  IF _id IS NULL THEN
    SELECT id INTO _id FROM public.ar_invoice_batches WHERE tenant_id = _tenant AND auto_period = _period;
  END IF;
  RETURN _id;
END $function$;
REVOKE ALL ON FUNCTION qerp_module_internal.ar_month_batch(uuid, text, uuid) FROM PUBLIC;

CREATE FUNCTION public.assign_ar_invoice_batch() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE
  _period text := to_char(COALESCE(NEW.invoice_date, CURRENT_DATE), 'YYYY-MM');
  _batch public.ar_invoice_batches%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'draft' THEN
      -- Une facture comptabilisée ne change plus de lot (les factures d'avant V492 restent sans lot).
      IF NEW.entry_batch_id IS DISTINCT FROM OLD.entry_batch_id THEN
        RAISE EXCEPTION 'La facture % est comptabilisée : elle ne change plus de lot', OLD.invoice_number USING ERRCODE = 'QG070';
      END IF;
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.entry_batch_id IS NOT NULL THEN
    SELECT * INTO _batch FROM public.ar_invoice_batches WHERE id = NEW.entry_batch_id AND tenant_id = NEW.tenant_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070'; END IF;
    IF _batch.auto_period IS NULL OR _batch.auto_period = _period THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' OR NEW.entry_batch_id IS DISTINCT FROM OLD.entry_batch_id THEN
      RAISE EXCEPTION 'Le lot % reçoit les factures de % : la date de la facture est en %', _batch.batch_number, _batch.auto_period, _period
        USING ERRCODE = 'QG070', HINT = 'Changer la date, ou créer un lot.';
    END IF;
  END IF;
  -- Sans lot choisi, ou date passée à un autre mois : lot du mois de la facture.
  NEW.entry_batch_id := qerp_module_internal.ar_month_batch(NEW.tenant_id, _period, NEW.created_by);
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.assign_ar_invoice_batch() FROM PUBLIC, anon, authenticated;
-- Après trg_aa_delivery_invoice_date, qui peut changer la date à l'émission.
CREATE TRIGGER trg_ar_invoice_batch BEFORE INSERT OR UPDATE ON public.ar_invoices FOR EACH ROW EXECUTE FUNCTION public.assign_ar_invoice_batch();

-- Brouillons existants : rangés dans le lot de leur mois. Les déclencheurs sont suspendus pour cette seule mise à jour :
-- un brouillon d'une période close ne doit pas bloquer la migration, et rien d'autre que le lot ne change.
ALTER TABLE public.ar_invoices DISABLE TRIGGER USER;
UPDATE public.ar_invoices i
   SET entry_batch_id = b.id
  FROM (SELECT d.tenant_id, d.period, qerp_module_internal.ar_month_batch(d.tenant_id, d.period, NULL) AS id
          FROM (SELECT DISTINCT tenant_id, to_char(invoice_date, 'YYYY-MM') AS period FROM public.ar_invoices
                 WHERE status = 'draft' ORDER BY 1, 2) d) b
 WHERE i.status = 'draft' AND b.tenant_id = i.tenant_id AND b.period = to_char(i.invoice_date, 'YYYY-MM');
ALTER TABLE public.ar_invoices ENABLE TRIGGER USER;

-- ─── Créer, supprimer, déplacer ───
CREATE FUNCTION public.create_ar_invoice_batch(_description text) RETURNS public.ar_invoice_batches
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _row public.ar_invoice_batches;
BEGIN
  PERFORM public.require_company_module('AR');
  IF NOT public.has_permission(auth.uid(), 'ar.invoice') THEN
    RAISE EXCEPTION 'Droit requis : saisir les factures clients (ar.invoice)' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(COALESCE(_description, ''))) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Donner une description au lot (200 caractères au plus)' USING ERRCODE = 'QG070';
  END IF;
  INSERT INTO public.ar_invoice_batches (tenant_id, batch_number, description, created_by)
  VALUES (_tenant, public.next_document_number(_tenant, 'ar_invoice_batch', CURRENT_DATE), btrim(_description), auth.uid())
  RETURNING * INTO _row;
  RETURN _row;
END $function$;

CREATE FUNCTION public.delete_ar_invoice_batch(_batch uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('AR');
  IF NOT public.has_permission(auth.uid(), 'ar.invoice') THEN
    RAISE EXCEPTION 'Droit requis : saisir les factures clients (ar.invoice)' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.ar_invoice_batches WHERE id = _batch AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070'; END IF;
  IF EXISTS (SELECT 1 FROM public.ar_invoices WHERE entry_batch_id = _batch) THEN
    RAISE EXCEPTION 'Ce lot contient des factures : seul un lot vide se supprime' USING ERRCODE = 'QG070';
  END IF;
  DELETE FROM public.ar_invoice_batches WHERE id = _batch AND tenant_id = _tenant;
END $function$;

-- Droits, société et état : RLS et garde de cycle de vie des factures (fonction exécutée avec les droits de l'appelant).
CREATE FUNCTION public.move_ar_invoices_to_batch(_invoices uuid[], _batch uuid DEFAULT NULL) RETURNS integer
 LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _n integer;
BEGIN
  IF public.company_module_active('AR') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Comptes clients dans la société courante' USING ERRCODE = '42501';
  END IF;
  UPDATE public.ar_invoices SET entry_batch_id = _batch WHERE id = ANY (_invoices) AND status = 'draft';
  GET DIAGNOSTICS _n = ROW_COUNT;
  IF _n = 0 OR _n <> (SELECT count(DISTINCT x) FROM unnest(_invoices) x) THEN
    RAISE EXCEPTION 'Seules les factures en brouillon changent de lot' USING ERRCODE = 'QG070';
  END IF;
  RETURN _n;
END $function$;

-- ─── Vérifier et comptabiliser : un lot, une sélection ou une seule facture ───
-- _simulate : la même émission, annulée facture par facture ; les refus montrés sont ceux de l'émission réelle.
-- Un refus métier laisse sa facture en brouillon et n'arrête pas les autres ; une panne technique annule tout.
-- Exécutée avec les droits de l'appelant : RLS, droit ar.invoice, périodes et comptes restent contrôlés facture par facture.
CREATE FUNCTION public.post_ar_invoice_batch(_batch uuid, _invoices uuid[] DEFAULT NULL, _simulate boolean DEFAULT false)
 RETURNS TABLE(invoice_id uuid, draft_number text, invoice_number text, posted boolean, code text, message text)
 LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _i record; _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF public.company_module_active('AR') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Comptes clients dans la société courante' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_permission(auth.uid(), 'ar.invoice') THEN
    RAISE EXCEPTION 'Droit requis : comptabiliser les factures clients (ar.invoice)' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.ar_invoice_batches b WHERE b.id = _batch AND b.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070';
  END IF;
  -- Numéros légaux dans l'ordre des dates, puis de la saisie. Verrou : deux comptabilisations ne se croisent pas.
  FOR _i IN SELECT a.id, a.invoice_number AS n FROM public.ar_invoices a
             WHERE a.tenant_id = _tenant AND a.entry_batch_id = _batch AND a.status = 'draft'
               AND (_invoices IS NULL OR a.id = ANY (_invoices))
             ORDER BY a.invoice_date, a.created_at, a.id FOR UPDATE LOOP
    invoice_id := _i.id; draft_number := _i.n; invoice_number := NULL; posted := false; code := NULL; message := NULL;
    BEGIN
      UPDATE public.ar_invoices a SET status = 'sent' WHERE a.id = _i.id AND a.status = 'draft' RETURNING a.invoice_number INTO invoice_number;
      IF NOT FOUND THEN RAISE EXCEPTION 'La facture n''est plus en brouillon' USING ERRCODE = 'QG070'; END IF;
      IF _simulate THEN RAISE EXCEPTION 'simulation' USING ERRCODE = 'QG07S'; END IF;
      posted := true;
    EXCEPTION WHEN OTHERS THEN
      IF SQLSTATE = 'QG07S' THEN invoice_number := NULL;
      ELSIF SQLSTATE LIKE 'QG%' OR SQLSTATE = 'P0001' OR left(SQLSTATE, 2) IN ('22', '23') THEN
        invoice_number := NULL; code := SQLSTATE; message := SQLERRM;
      ELSE RAISE;
      END IF;
    END;
    RETURN NEXT;
  END LOOP;
END $function$;

REVOKE ALL ON FUNCTION public.create_ar_invoice_batch(text), public.delete_ar_invoice_batch(uuid),
  public.move_ar_invoices_to_batch(uuid[], uuid), public.post_ar_invoice_batch(uuid, uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_ar_invoice_batch(text), public.delete_ar_invoice_batch(uuid),
  public.move_ar_invoices_to_batch(uuid[], uuid), public.post_ar_invoice_batch(uuid, uuid[], boolean) TO authenticated;

-- État calculé d'un lot, dans la devise de la société, et lots du grand livre où sont ses écritures.
CREATE VIEW public.ar_invoice_batch_summary WITH (security_invoker = true) AS
SELECT b.id, b.tenant_id, b.batch_number, b.description, b.auto_period, b.created_at,
       count(i.id) AS invoice_count, count(i.id) FILTER (WHERE i.status = 'draft') AS draft_count,
       count(i.id) FILTER (WHERE i.status <> 'draft') AS posted_count,
       COALESCE(sum(i.total), 0) AS total, COALESCE(sum(i.total) FILTER (WHERE i.status = 'draft'), 0) AS draft_total,
       min(i.invoice_date) AS first_date, max(i.invoice_date) AS last_date,
       (SELECT array_agg(DISTINCT g.batch_number ORDER BY g.batch_number)
          FROM public.ar_invoices x JOIN public.journal_entries e ON e.id = x.journal_entry_id JOIN public.journal_batches g ON g.id = e.batch_id
         WHERE x.entry_batch_id = b.id) AS gl_batches
  FROM public.ar_invoice_batches b LEFT JOIN public.ar_invoices i ON i.entry_batch_id = b.id AND i.tenant_id = b.tenant_id
 GROUP BY b.id;
REVOKE ALL ON public.ar_invoice_batch_summary FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.ar_invoice_batch_summary TO authenticated;

-- ─── Déclaration de TVA : le nombre de pièces en attente comptait une facture une fois par ligne ───
-- La TVA déclarée ne change pas : elle vient des pièces émises, transférées ou non.
SELECT qerp_module_internal.patch_function('public.vat_return_compute(uuid,date,date)',
$o$         count(*) FILTER (WHERE entry_status = 'pending')
    INTO _out, _in, _pending FROM$o$,
$n$         (SELECT count(*) FROM public.journal_entries e WHERE e.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status = 'pending'
             AND e.source IN ('ar_invoice', 'ar_credit_note', 'ap_invoice', 'ap_credit_note', 'expense_report'))
    INTO _out, _in, _pending FROM$n$);

SELECT public.install_tenant_isolation_triggers();
