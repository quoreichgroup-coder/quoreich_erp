-- V495 — Lots de saisie des écritures manuelles (audit 66 § 6.6, accord du propriétaire du 26/12/2026).
-- Un lot nommé regroupe des écritures manuelles : on les comptabilise ensemble ou une à une. Il est facultatif et sans
-- statut : son état est calculé. Le rangement automatique par journal et par mois existe déjà (journal_batches) et ne
-- change pas ; une écriture sans lot de saisie se comporte comme avant.

INSERT INTO public.numbering_document_types (code, module, label, default_prefix, default_format, default_reset, sort_order)
VALUES ('gl_entry_batch', 'GL', 'Lot de saisie d''écritures', 'LS-GL-', 'LS-GL-######', 'never', 16);

CREATE TABLE public.gl_entry_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  batch_number text NOT NULL,
  description text NOT NULL CHECK (length(btrim(description)) BETWEEN 1 AND 200),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  UNIQUE (tenant_id, batch_number)
);
COMMENT ON TABLE public.gl_entry_batches IS 'Lots de saisie des écritures manuelles (V495) : écrits par les seules fonctions de la base ; aucun statut, état calculé';
ALTER TABLE public.gl_entry_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_entry_batches FOR SELECT TO authenticated USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY company_module_read ON public.gl_entry_batches AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_insert ON public.gl_entry_batches AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_update ON public.gl_entry_batches AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('GL'))) WITH CHECK ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_delete ON public.gl_entry_batches AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('GL')));
REVOKE ALL ON public.gl_entry_batches FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gl_entry_batches TO authenticated;

ALTER TABLE public.journal_entries ADD COLUMN entry_batch_id uuid;
ALTER TABLE public.journal_entries ADD CONSTRAINT journal_entries_entry_batch_fkey
  FOREIGN KEY (entry_batch_id, tenant_id) REFERENCES public.gl_entry_batches (id, tenant_id);
CREATE INDEX journal_entries_entry_batch_idx ON public.journal_entries (entry_batch_id, tenant_id) WHERE entry_batch_id IS NOT NULL;

-- Vaut pour tout chemin, y compris une écriture directe : la RLS laisse un comptable modifier une écriture, et
-- protect_posted_entry ne compare qu'une liste fixe de colonnes.
CREATE FUNCTION public.guard_gl_entry_batch() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
DECLARE _changed boolean := TG_OP = 'INSERT';
BEGIN
  IF TG_OP = 'UPDATE' THEN _changed := NEW.entry_batch_id IS DISTINCT FROM OLD.entry_batch_id; END IF;
  IF TG_OP = 'UPDATE' AND _changed AND (OLD.status <> 'draft' OR OLD.approval_status IS NOT DISTINCT FROM 'submitted') THEN
    RAISE EXCEPTION 'Écriture % : seul un brouillon non soumis change de lot', OLD.entry_number USING ERRCODE = 'QG070';
  END IF;
  IF NEW.entry_batch_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.source <> 'manual' THEN
    RAISE EXCEPTION 'Un lot de saisie ne reçoit que des écritures manuelles' USING ERRCODE = 'QG070';
  END IF;
  IF _changed AND NOT EXISTS (SELECT 1 FROM public.gl_entry_batches b WHERE b.id = NEW.entry_batch_id AND b.tenant_id = NEW.tenant_id) THEN
    RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_gl_entry_batch() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_gl_entry_batch BEFORE INSERT OR UPDATE ON public.journal_entries FOR EACH ROW EXECUTE FUNCTION public.guard_gl_entry_batch();

-- La saisie choisit son lot : clé facultative « entry_batch_id » de l'en-tête, signature inchangée.
SELECT qerp_module_internal.patch_function('public.create_journal_entry(jsonb,jsonb,boolean,uuid)',
$o$source, status, created_by, client_request_id)$o$, $n$source, status, created_by, client_request_id, entry_batch_id)$n$);
SELECT qerp_module_internal.patch_function('public.create_journal_entry(jsonb,jsonb,boolean,uuid)',
$o$'manual', 'draft', auth.uid(), _request_id)$o$, $n$'manual', 'draft', auth.uid(), _request_id, nullif(_entry->>'entry_batch_id', '')::uuid)$n$);

-- ─── Créer, supprimer, déplacer ───
CREATE FUNCTION public.create_gl_entry_batch(_description text) RETURNS public.gl_entry_batches
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _row public.gl_entry_batches;
BEGIN
  PERFORM public.require_company_module('GL');
  IF _tenant IS NULL OR NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)) THEN
    RAISE EXCEPTION 'Droit requis : saisie des écritures (administrateur ou comptable)' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(COALESCE(_description, ''))) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Donner une description au lot (200 caractères au plus)' USING ERRCODE = 'QG070';
  END IF;
  INSERT INTO public.gl_entry_batches (tenant_id, batch_number, description, created_by)
  VALUES (_tenant, public.next_document_number(_tenant, 'gl_entry_batch', CURRENT_DATE), btrim(_description), auth.uid())
  RETURNING * INTO _row;
  RETURN _row;
END $function$;

CREATE FUNCTION public.delete_gl_entry_batch(_batch uuid) RETURNS void
 LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('GL');
  IF _tenant IS NULL OR NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)) THEN
    RAISE EXCEPTION 'Droit requis : saisie des écritures (administrateur ou comptable)' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.gl_entry_batches WHERE id = _batch AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070'; END IF;
  IF EXISTS (SELECT 1 FROM public.journal_entries WHERE entry_batch_id = _batch AND tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Ce lot contient des écritures : seul un lot vide se supprime' USING ERRCODE = 'QG070';
  END IF;
  DELETE FROM public.gl_entry_batches WHERE id = _batch AND tenant_id = _tenant;
END $function$;

-- _batch vide : l'écriture sort de son lot. Droits et société : RLS des écritures (fonction exécutée avec les droits de l'appelant).
CREATE FUNCTION public.move_journal_entries_to_batch(_entries uuid[], _batch uuid DEFAULT NULL) RETURNS integer
 LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _n integer;
BEGIN
  IF public.company_module_active('GL') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Grand livre dans la société courante' USING ERRCODE = '42501';
  END IF;
  UPDATE public.journal_entries SET entry_batch_id = _batch
   WHERE id = ANY (_entries) AND source = 'manual' AND status = 'draft' AND approval_status IS DISTINCT FROM 'submitted';
  GET DIAGNOSTICS _n = ROW_COUNT;
  IF _n = 0 OR _n <> (SELECT count(DISTINCT x) FROM unnest(_entries) x) THEN
    RAISE EXCEPTION 'Seuls les brouillons d''écritures manuelles non soumis changent de lot' USING ERRCODE = 'QG070';
  END IF;
  RETURN _n;
END $function$;

REVOKE ALL ON FUNCTION public.create_gl_entry_batch(text), public.delete_gl_entry_batch(uuid), public.move_journal_entries_to_batch(uuid[], uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_gl_entry_batch(text), public.delete_gl_entry_batch(uuid), public.move_journal_entries_to_batch(uuid[], uuid) TO authenticated;
-- Comptabiliser un lot : post_manual_journal_entries (V494) sur ses brouillons, sans second chemin.

-- État calculé. « booked » : écriture passée dans les livres, y compris contre-passée ensuite.
CREATE VIEW public.gl_entry_batch_summary WITH (security_invoker = true) AS
SELECT b.id, b.tenant_id, b.batch_number, b.description, b.created_at,
       count(e.id) AS entry_count,
       count(e.id) FILTER (WHERE e.status = 'draft' AND e.approval_status IS DISTINCT FROM 'submitted') AS draft_count,
       count(e.id) FILTER (WHERE e.status = 'draft' AND e.approval_status = 'submitted') AS submitted_count,
       count(e.id) FILTER (WHERE e.status <> 'draft') AS booked_count,
       COALESCE(sum(t.debit), 0) AS total_debit, COALESCE(sum(t.credit), 0) AS total_credit,
       min(e.entry_date) AS first_date, max(e.entry_date) AS last_date,
       array_agg(DISTINCT g.batch_number ORDER BY g.batch_number) FILTER (WHERE e.status <> 'draft') AS gl_batches
  FROM public.gl_entry_batches b
  LEFT JOIN public.journal_entries e ON e.entry_batch_id = b.id AND e.tenant_id = b.tenant_id
  LEFT JOIN public.journal_batches g ON g.id = e.batch_id
  LEFT JOIN LATERAL (SELECT sum(l.debit) AS debit, sum(l.credit) AS credit FROM public.journal_lines l WHERE l.entry_id = e.id) t ON true
 GROUP BY b.id;
REVOKE ALL ON public.gl_entry_batch_summary FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gl_entry_batch_summary TO authenticated;

-- Lots du grand livre : les brouillons se voient, hors des totaux comptabilisés (un lot de brouillons affichait 0 écriture).
CREATE OR REPLACE VIEW public.journal_batch_summary WITH (security_invoker = true) AS
SELECT b.id, b.tenant_id, b.batch_number, b.journal_code, COALESCE(j.label, tj.label) AS journal_label, b.period,
       count(DISTINCT e.id) FILTER (WHERE e.status IN ('posted', 'reversed')) AS entry_count,
       COALESCE(sum(l.debit) FILTER (WHERE e.status IN ('posted', 'reversed')), 0) AS total_debit,
       COALESCE(sum(l.credit) FILTER (WHERE e.status IN ('posted', 'reversed')), 0) AS total_credit,
       min(e.piece_number) FILTER (WHERE e.status IN ('posted', 'reversed')) AS first_piece,
       max(e.piece_number) FILTER (WHERE e.status IN ('posted', 'reversed')) AS last_piece,
       CASE WHEN EXISTS (SELECT 1 FROM public.period_locks pl WHERE pl.tenant_id = b.tenant_id AND pl.period = b.period
                           AND pl.module = 'GL' AND pl.status = 'closed') THEN 'closed' ELSE 'open' END AS status,
       b.created_at,
       count(DISTINCT e.id) FILTER (WHERE e.status = 'pending') AS pending_count,
       COALESCE(sum(l.debit) FILTER (WHERE e.status = 'pending'), 0) AS pending_debit,
       count(DISTINCT e.id) FILTER (WHERE e.status = 'draft') AS draft_count
  FROM public.journal_batches b
  LEFT JOIN public.accounting_journals j ON j.code = b.journal_code
  LEFT JOIN public.tenant_journals tj ON tj.tenant_id = b.tenant_id AND tj.code = b.journal_code
  LEFT JOIN public.journal_entries e ON e.batch_id = b.id AND e.status IN ('posted', 'reversed', 'pending', 'draft')
  LEFT JOIN public.journal_lines l ON l.entry_id = e.id
 GROUP BY b.id, j.label, tj.label;

-- Motifs lus par le comptable quand une écriture d'un lot est refusée : ils étaient en anglais.
SELECT qerp_module_internal.patch_function('public.enforce_balanced_entry()',
$o$'JE %: cannot post empty entry'$o$, $n$'Écriture % : aucune ligne, rien à comptabiliser'$n$);
SELECT qerp_module_internal.patch_function('public.enforce_balanced_entry()',
$o$'JE %: unbalanced (DR=% CR=%)'$o$, $n$'Écriture % non équilibrée : débit %, crédit %'$n$);

SELECT public.install_tenant_isolation_triggers();
