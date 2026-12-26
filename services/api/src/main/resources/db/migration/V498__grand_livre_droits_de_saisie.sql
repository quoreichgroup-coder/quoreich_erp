-- V498 — Droits de saisie des écritures dans le catalogue (audit 67).
-- Saisir et comptabiliser dépendaient des rôles « Administrateur » et « Comptable » écrits dans le code. Deux droits les
-- remplacent, donnés au départ exactement à ces deux rôles, à attribuer ou retirer dans Paramètres → Rôles et autorisations.

INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('accounting.entry', 'accounting', 'entry', 'Saisir, corriger, soumettre et supprimer les écritures manuelles et leurs lots'),
  ('accounting.post_entry', 'accounting', 'post_entry', 'Comptabiliser les écritures manuelles');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code)
SELECT r, p FROM unnest(ARRAY['admin', 'accountant']) r, unnest(ARRAY['accounting.entry', 'accounting.post_entry']) p;
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, p FROM public.erp_roles r, unnest(ARRAY['accounting.entry', 'accounting.post_entry']) p
 WHERE r.is_system AND r.code IN ('admin', 'accountant')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

-- ─── Règles d'écriture ───
ALTER POLICY je_insert_accountant ON public.journal_entries
  WITH CHECK (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'accounting.entry')));
ALTER POLICY je_update_accountant ON public.journal_entries
  WITH CHECK (tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))
    AND ((SELECT public.has_permission(auth.uid(), 'accounting.entry')) OR (SELECT public.has_permission(auth.uid(), 'accounting.post_entry'))));
ALTER POLICY je_delete_admin ON public.journal_entries
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'accounting.entry')));
ALTER POLICY jl_insert_accountant ON public.journal_lines
  WITH CHECK ((SELECT public.has_permission(auth.uid(), 'accounting.entry')) AND EXISTS (SELECT 1 FROM public.journal_entries je
    WHERE je.id = journal_lines.entry_id AND je.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))));
ALTER POLICY jl_update_accountant ON public.journal_lines
  WITH CHECK ((SELECT public.has_permission(auth.uid(), 'accounting.entry')) AND EXISTS (SELECT 1 FROM public.journal_entries je
    WHERE je.id = journal_lines.entry_id AND je.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))));
ALTER POLICY jl_delete_admin ON public.journal_lines
  USING ((SELECT public.has_permission(auth.uid(), 'accounting.entry')) AND EXISTS (SELECT 1 FROM public.journal_entries je
    WHERE je.id = journal_lines.entry_id AND je.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))));
ALTER POLICY "Gestion comptable" ON public.journal_line_analytics
  USING ((SELECT public.has_permission(auth.uid(), 'accounting.entry')) AND EXISTS (SELECT 1 FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
    WHERE l.id = journal_line_analytics.line_id AND e.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))))
  WITH CHECK ((SELECT public.has_permission(auth.uid(), 'accounting.entry')) AND EXISTS (SELECT 1 FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
    WHERE l.id = journal_line_analytics.line_id AND e.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))));

-- Comptabiliser est un droit à part : la règle ci-dessus ne voit pas le changement d'état, ce contrôle si.
-- Les écritures passées par les modules viennent des fonctions de la base et ne sont pas concernées.
CREATE FUNCTION public.guard_entry_posting_right() RETURNS trigger
 LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon', 'qerp_api') AND NEW.status = 'posted'
     AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'posted')
     AND NOT public.has_permission(auth.uid(), 'accounting.post_entry') THEN
    RAISE EXCEPTION 'Droit requis : comptabiliser les écritures manuelles (accounting.post_entry)' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.guard_entry_posting_right() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_entry_posting_right BEFORE INSERT OR UPDATE OF status ON public.journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.guard_entry_posting_right();

-- ─── Fonctions de saisie ───
CREATE OR REPLACE FUNCTION public.create_gl_entry_batch(_description text)
 RETURNS gl_entry_batches
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _row public.gl_entry_batches;
BEGIN
  PERFORM public.require_company_module('GL');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.entry') THEN
    RAISE EXCEPTION 'Droit requis : saisir les écritures manuelles (accounting.entry)' USING ERRCODE = '42501';
  END IF;
  IF length(btrim(COALESCE(_description, ''))) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Donner une description au lot (200 caractères au plus)' USING ERRCODE = 'QG070';
  END IF;
  INSERT INTO public.gl_entry_batches (tenant_id, batch_number, description, created_by)
  VALUES (_tenant, public.next_document_number(_tenant, 'gl_entry_batch', CURRENT_DATE), btrim(_description), auth.uid())
  RETURNING * INTO _row;
  RETURN _row;
END $function$;

CREATE OR REPLACE FUNCTION public.delete_gl_entry_batch(_batch uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ /* company_module_guard */
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  PERFORM public.require_company_module('GL');
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.entry') THEN
    RAISE EXCEPTION 'Droit requis : saisir les écritures manuelles (accounting.entry)' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.gl_entry_batches WHERE id = _batch AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lot de saisie introuvable dans la société' USING ERRCODE = 'QG070'; END IF;
  IF EXISTS (SELECT 1 FROM public.journal_entries WHERE entry_batch_id = _batch AND tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Ce lot contient des écritures : seul un lot vide se supprime' USING ERRCODE = 'QG070';
  END IF;
  DELETE FROM public.gl_entry_batches WHERE id = _batch AND tenant_id = _tenant;
END $function$;

CREATE OR REPLACE FUNCTION public.lock_journal_entry_draft(_id uuid)
 RETURNS journal_entries
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _e public.journal_entries;
BEGIN
  IF public.company_module_active('GL') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Grand livre dans la société courante' USING ERRCODE = '42501';
  END IF;
  IF auth.uid() IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.entry') THEN
    RAISE EXCEPTION 'Droit requis : saisir les écritures manuelles (accounting.entry)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _e FROM public.journal_entries WHERE id = _id AND tenant_id = public.get_user_tenant_id(auth.uid()) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Écriture introuvable dans votre société' USING ERRCODE = 'QG071'; END IF;
  IF _e.source <> 'manual' THEN
    RAISE EXCEPTION 'Écriture % : elle vient d''un module, corrigez sa pièce d''origine', _e.piece_number USING ERRCODE = 'QG071';
  END IF;
  IF _e.status <> 'draft' THEN
    RAISE EXCEPTION 'Écriture % déjà comptabilisée : contre-passez-la', _e.piece_number USING ERRCODE = 'QG071';
  END IF;
  IF _e.approval_status IS NOT DISTINCT FROM 'submitted' THEN
    RAISE EXCEPTION 'Écriture % soumise à approbation : elle se corrige après un rejet', _e.piece_number USING ERRCODE = 'QG071';
  END IF;
  RETURN _e;
END $function$;

CREATE OR REPLACE FUNCTION public.submit_journal_entry(_entry_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _e public.journal_entries;
  _debit numeric; _credit numeric; _n integer;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL
     -- Comptabiliser soumet d'abord les écritures qui exigent une approbation : ce droit suffit aussi.
     OR NOT (public.has_permission(auth.uid(), 'accounting.entry') OR public.has_permission(auth.uid(), 'accounting.post_entry')) THEN
    RAISE EXCEPTION 'Droit requis : saisir les écritures manuelles (accounting.entry)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _e FROM public.journal_entries WHERE id = _entry_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Écriture introuvable dans votre société' USING ERRCODE = '42501'; END IF;
  IF _e.source <> 'manual' OR _e.status <> 'draft' OR _e.approval_status IS NOT DISTINCT FROM 'submitted' THEN
    RAISE EXCEPTION 'Seul un brouillon d''écriture manuelle non soumis se soumet' USING ERRCODE = 'QG043';
  END IF;
  SELECT count(*), coalesce(sum(debit), 0), coalesce(sum(credit), 0) INTO _n, _debit, _credit
    FROM public.journal_lines WHERE entry_id = _entry_id;
  IF _n < 2 OR _debit <= 0 OR _debit <> _credit THEN
    RAISE EXCEPTION 'Écriture % : au moins deux lignes et débit = crédit avant soumission', _e.entry_number USING ERRCODE = '22023';
  END IF;
  IF NOT public.manual_entry_needs_approval(_entry_id) THEN
    RAISE EXCEPTION 'Écriture % : aucune approbation requise, comptabilisez-la', _e.entry_number USING ERRCODE = '22023';
  END IF;
  UPDATE public.journal_entries
     SET approval_status = 'submitted', submitted_by = auth.uid(), submitted_at = now(),
         decided_by = NULL, decided_at = NULL, approval_comment = NULL
   WHERE id = _entry_id RETURNING * INTO _e;
  RETURN to_jsonb(_e);
END $function$;

CREATE OR REPLACE FUNCTION public.post_manual_journal_entries(_entries uuid[], _simulate boolean DEFAULT false)
 RETURNS TABLE(entry_id uuid, entry_number text, outcome text, code text, message text)
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$ /* company_module_guard : company_module_active */
DECLARE _i record; _tenant uuid := public.get_user_tenant_id(auth.uid()); _seen int := 0;
BEGIN
  IF public.company_module_active('GL') IS NOT TRUE THEN
    RAISE EXCEPTION 'module_inactive: activez le module Grand livre dans la société courante' USING ERRCODE = '42501';
  END IF;
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.post_entry') THEN
    RAISE EXCEPTION 'Droit requis : comptabiliser les écritures manuelles (accounting.post_entry)' USING ERRCODE = '42501';
  END IF;
  FOR _i IN SELECT e.id, e.entry_number AS n, e.source AS src, e.status AS st FROM public.journal_entries e
             WHERE e.tenant_id = _tenant AND e.id = ANY (_entries) ORDER BY e.entry_date, e.created_at, e.id FOR UPDATE LOOP
    _seen := _seen + 1;
    entry_id := _i.id; entry_number := _i.n; outcome := 'refused'; code := NULL; message := NULL;
    BEGIN
      IF _i.src <> 'manual' OR _i.st <> 'draft' THEN
        RAISE EXCEPTION 'Écriture % : seul un brouillon d''écriture manuelle se comptabilise ici', _i.n USING ERRCODE = 'QG043';
      END IF;
      IF public.manual_entry_needs_approval(_i.id) THEN
        PERFORM public.submit_journal_entry(_i.id);
        outcome := 'submitted';
      ELSE
        UPDATE public.journal_entries e SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE e.id = _i.id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Comptabilisation refusée : droit insuffisant' USING ERRCODE = '42501'; END IF;
        outcome := 'posted';
      END IF;
      IF _simulate THEN RAISE EXCEPTION 'simulation' USING ERRCODE = 'QG07S'; END IF;
    EXCEPTION WHEN OTHERS THEN
      IF SQLSTATE = 'QG07S' THEN NULL;
      ELSIF SQLSTATE LIKE 'QG%' OR SQLSTATE = 'P0001' OR left(SQLSTATE, 2) IN ('22', '23') THEN
        outcome := 'refused'; code := SQLSTATE; message := SQLERRM;
      ELSE RAISE;
      END IF;
    END;
    RETURN NEXT;
  END LOOP;
  IF _seen = 0 OR _seen <> (SELECT count(DISTINCT x) FROM unnest(_entries) x) THEN
    RAISE EXCEPTION 'Écriture introuvable dans la société' USING ERRCODE = 'QG043';
  END IF;
END $function$;

