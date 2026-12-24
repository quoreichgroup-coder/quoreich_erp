-- V473 : Projets et grand livre (audit 62, D2, D3, D4, D5, D6, D8).
--
-- D2. La section d'un projet se modifiait hors du projet (Paramètres → Analytique) : désactivée, bornée, renommée
--     ou recodée par un comptable, le projet restant « actif ». Un projet supprimé laissait sa section.
-- D3. Les dates prévues du projet devenaient la validité de la section : une pièce datée après la fin prévue
--     était refusée. Elles sont indicatives par défaut ; un réglage les rend bloquantes.
-- D4. Une ligne de note de frais exigeait un projet « actif » ; commandes, factures et écritures s'imputaient à
--     un projet suspendu ou prévu. Un réglage dit quels statuts acceptent de nouvelles pièces (défaut : actif).
--     Les pièces déjà approuvées se comptabilisent toujours : le contrôle porte sur la saisie de la section.
-- D5. La clôture ne regardait rien. Liste des pièces en cours, niveau paramétrable (aucun, avertir, bloquer).
-- D6. L'axe des projets se changeait avec des projets existants.
-- D8. Budgets par section du module Budget lisibles depuis le projet.

-- ─── Réglages ───
ALTER TABLE public.project_settings
  ADD COLUMN enforce_planned_dates boolean NOT NULL DEFAULT false,
  ADD COLUMN open_statuses text[] NOT NULL DEFAULT ARRAY['active'],
  ADD COLUMN close_control text NOT NULL DEFAULT 'warn',
  ADD CONSTRAINT project_settings_open_statuses_check
    CHECK (open_statuses <@ ARRAY['planned', 'active', 'on_hold'] AND 'active' = ANY (open_statuses)),
  ADD CONSTRAINT project_settings_close_control_check CHECK (close_control IN ('off', 'warn', 'block'));
COMMENT ON COLUMN public.project_settings.enforce_planned_dates IS
  'Vrai : une pièce datée hors des dates prévues du projet est refusée. Faux (défaut) : dates indicatives.';
COMMENT ON COLUMN public.project_settings.open_statuses IS
  'Statuts de projet qui acceptent de nouvelles pièces (toujours « active » ; « planned » et « on_hold » au choix).';
COMMENT ON COLUMN public.project_settings.close_control IS
  'Pièces en cours à la clôture d''un projet : off = ignorées, warn = listées, block = clôture refusée.';

-- ─── D3 : la section suit les dates seulement si la société le demande ───
CREATE OR REPLACE FUNCTION public.project_analytic_value() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _axis uuid; _dates boolean;
BEGIN
  SELECT project_axis_id, enforce_planned_dates INTO _axis, _dates FROM public.project_settings WHERE tenant_id = NEW.tenant_id;
  _dates := COALESCE(_dates, false);
  IF TG_OP = 'INSERT' THEN
    IF _axis IS NULL THEN
      RAISE EXCEPTION 'Choisir d''abord l''axe analytique des projets (Projets → Paramètres)' USING ERRCODE = 'QG028';
    END IF;
    IF NEW.analytic_value_id IS NULL THEN
      INSERT INTO public.analytic_values (tenant_id, axis_id, code, name, valid_from, valid_to, is_active)
      VALUES (NEW.tenant_id, _axis, NEW.project_code, NEW.name, CASE WHEN _dates THEN NEW.start_date END,
              CASE WHEN _dates THEN NEW.end_date END, NEW.status NOT IN ('closed', 'cancelled'))
      RETURNING id INTO NEW.analytic_value_id;
    END IF;
  ELSIF NEW.analytic_value_id IS NOT NULL AND (NEW.name IS DISTINCT FROM OLD.name OR NEW.start_date IS DISTINCT FROM OLD.start_date
        OR NEW.end_date IS DISTINCT FROM OLD.end_date OR NEW.status IS DISTINCT FROM OLD.status) THEN
    -- Projet clôturé ou annulé : sa section n'accepte plus d'imputation ; rouvert : de nouveau.
    UPDATE public.analytic_values SET name = NEW.name, valid_from = CASE WHEN _dates THEN NEW.start_date END,
           valid_to = CASE WHEN _dates THEN NEW.end_date END,
           is_active = NEW.status NOT IN ('closed', 'cancelled') WHERE id = NEW.analytic_value_id;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;

-- Le réglage change : toutes les sections de projet de la société suivent.
CREATE FUNCTION public.project_settings_sync_sections() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.analytic_values v
     SET valid_from = CASE WHEN NEW.enforce_planned_dates THEN p.start_date END,
         valid_to = CASE WHEN NEW.enforce_planned_dates THEN p.end_date END
    FROM public.projects p
   WHERE p.tenant_id = NEW.tenant_id AND p.analytic_value_id = v.id
     AND (v.valid_from IS DISTINCT FROM CASE WHEN NEW.enforce_planned_dates THEN p.start_date END
       OR v.valid_to IS DISTINCT FROM CASE WHEN NEW.enforce_planned_dates THEN p.end_date END);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.project_settings_sync_sections() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_project_settings_sync_sections AFTER INSERT OR UPDATE OF enforce_planned_dates ON public.project_settings
  FOR EACH ROW EXECUTE FUNCTION public.project_settings_sync_sections();

-- Reprise : le réglage naît à « indicatives », les sections existantes perdent donc leurs bornes.
UPDATE public.analytic_values v SET valid_from = NULL, valid_to = NULL
  FROM public.projects p
 WHERE p.analytic_value_id = v.id AND (v.valid_from IS NOT NULL OR v.valid_to IS NOT NULL);

-- ─── D6 : axe des projets figé dès qu'un projet existe ───
-- Pas SECURITY DEFINER : la suppression de la ligne n'est refusée qu'aux utilisateurs (la suppression d'une
-- société par son propriétaire emporte ses réglages). Recréer la ligne avec un autre axe est refusé à tous.
CREATE FUNCTION public.guard_project_settings() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user IN ('authenticated', 'anon', 'qerp_api')
       AND EXISTS (SELECT 1 FROM public.projects p WHERE p.tenant_id = OLD.tenant_id) THEN
      RAISE EXCEPTION 'Les réglages des projets ne se suppriment pas tant qu''un projet existe' USING ERRCODE = 'QG028';
    END IF;
    RETURN OLD;
  END IF;
  IF (TG_OP = 'INSERT' OR NEW.project_axis_id IS DISTINCT FROM OLD.project_axis_id)
     AND EXISTS (SELECT 1 FROM public.projects p JOIN public.analytic_values v ON v.id = p.analytic_value_id
                  WHERE p.tenant_id = NEW.tenant_id AND v.axis_id <> NEW.project_axis_id) THEN
    RAISE EXCEPTION 'L''axe analytique des projets ne change plus dès qu''un projet existe' USING ERRCODE = 'QG028';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_project_settings BEFORE INSERT OR UPDATE OR DELETE ON public.project_settings
  FOR EACH ROW EXECUTE FUNCTION public.guard_project_settings();

-- ─── D2 : seule la fiche du projet modifie sa section ───
-- Code du projet propriétaire d'une section (NULL si aucune). Limité à la société de l'appelant.
CREATE FUNCTION public.project_section_owner(_value uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  /* company_module_guard : sans le module Projets, aucune section n'est protégée (pas de refus). */
  SELECT p.project_code FROM public.projects p
   WHERE p.analytic_value_id = _value AND p.tenant_id = public.get_user_tenant_id(auth.uid())
     AND public.company_module_active('ProjectAccounting')
$$;
REVOKE ALL ON FUNCTION public.project_section_owner(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_section_owner(uuid) TO authenticated;

-- Volontairement pas SECURITY DEFINER : elle regarde le rôle courant. Le projet (code du propriétaire) passe.
CREATE FUNCTION public.guard_project_section() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE _code text;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api') THEN RETURN COALESCE(NEW, OLD); END IF;
  _code := public.project_section_owner(OLD.id);
  IF _code IS NULL THEN RETURN COALESCE(NEW, OLD); END IF;
  IF TG_OP = 'DELETE' OR NEW.code IS DISTINCT FROM OLD.code OR NEW.name IS DISTINCT FROM OLD.name
     OR NEW.parent_id IS DISTINCT FROM OLD.parent_id OR NEW.axis_id IS DISTINCT FROM OLD.axis_id
     OR NEW.valid_from IS DISTINCT FROM OLD.valid_from OR NEW.valid_to IS DISTINCT FROM OLD.valid_to
     OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    RAISE EXCEPTION 'Cette section appartient au projet % : la modifier depuis le projet (Projets → Données de base)', _code
      USING ERRCODE = 'QG028';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_project_section BEFORE UPDATE OR DELETE ON public.analytic_values
  FOR EACH ROW EXECUTE FUNCTION public.guard_project_section();

-- Un projet supprimé (prévu, jamais imputé) emporte sa section. Citée par une pièce, la suppression est refusée.
CREATE FUNCTION public.project_drop_section() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF OLD.analytic_value_id IS NULL THEN RETURN NULL; END IF;
  BEGIN
    DELETE FROM public.analytic_values WHERE id = OLD.analytic_value_id;
  EXCEPTION WHEN foreign_key_violation THEN
    RAISE EXCEPTION 'Le projet % est déjà cité par des pièces ou porte des sous-sections : l''annuler plutôt que le supprimer',
      OLD.project_code USING ERRCODE = 'QG028';
  END;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.project_drop_section() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_project_drop_section AFTER DELETE ON public.projects
  FOR EACH ROW EXECUTE FUNCTION public.project_drop_section();

-- ─── D4 : statuts qui acceptent de nouvelles pièces ───
CREATE FUNCTION public.project_open_statuses() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  /* company_module_guard : réglage lu seulement si le module Projets est actif. */
  SELECT COALESCE((SELECT s.open_statuses FROM public.project_settings s
                    WHERE s.tenant_id = public.get_user_tenant_id(auth.uid())
                      AND public.company_module_active('ProjectAccounting')), ARRAY['active'])
$$;
REVOKE ALL ON FUNCTION public.project_open_statuses() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_open_statuses() TO authenticated;

-- Motif de refus d'une section (elle ou un de ses parents est la section d'un projet fermé aux nouvelles
-- pièces) ; NULL si elle est utilisable. Limité à la société de l'appelant.
CREATE FUNCTION public.project_section_refusal(_value uuid) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH RECURSIVE up AS (
    SELECT v.id, v.parent_id FROM public.analytic_values v
     WHERE v.id = _value AND v.tenant_id = public.get_user_tenant_id(auth.uid())
    UNION SELECT v.id, v.parent_id FROM public.analytic_values v JOIN up ON v.id = up.parent_id)
  SELECT 'Le projet ' || p.project_code || ' (' ||
         CASE p.status WHEN 'planned' THEN 'prévu' WHEN 'on_hold' THEN 'suspendu' WHEN 'closed' THEN 'clôturé'
                       WHEN 'cancelled' THEN 'annulé' ELSE p.status END ||
         ') n''accepte pas de nouvelle pièce'
    FROM up JOIN public.projects p ON p.analytic_value_id = up.id
   WHERE NOT (p.status = ANY (public.project_open_statuses()))
     /* company_module_guard : sans le module Projets, aucun refus. */
     AND public.company_module_active('ProjectAccounting')
   LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.project_section_refusal(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_section_refusal(uuid) TO authenticated;

-- Saisie d'une section sur une pièce ou une écriture manuelle. Pas SECURITY DEFINER : le code des modules
-- (conversion d'une demande, comptabilisation d'une pièce déjà approuvée) n'est pas concerné.
CREATE FUNCTION public.guard_project_section_use() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE _why text;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api') THEN RETURN NEW; END IF;
  -- Section recopiée par un autre déclencheur (commande vers facture, ligne vers ligne) : la pièce d'origine a
  -- déjà été acceptée, sa suite passe.
  IF pg_trigger_depth() > 1 THEN RETURN NEW; END IF;
  _why := public.project_section_refusal(NEW.value_id);
  IF _why IS NOT NULL THEN RAISE EXCEPTION '%', _why USING ERRCODE = 'QG028'; END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['purchase_requisition_analytics', 'requisition_line_analytics', 'purchase_order_analytics',
                            'po_line_analytics', 'ap_invoice_analytics', 'ap_invoice_line_analytics',
                            'ar_invoice_analytics', 'journal_line_analytics'] LOOP
    EXECUTE format('CREATE TRIGGER trg_guard_project_section_use BEFORE INSERT OR UPDATE OF value_id ON public.%I
                    FOR EACH ROW EXECUTE FUNCTION public.guard_project_section_use()', _t);
  END LOOP;
END $$;

-- La ligne de note de frais suit le même réglage (elle exigeait « actif » en dur).
DO $$
DECLARE
  _def text := pg_get_functiondef('public.guard_expense_line()'::regprocedure);
  _old constant text := 'p.id = NEW.project_id AND p.status = ''active'') THEN
    RAISE EXCEPTION ''Une dépense ne s''''impute qu''''à un projet actif''';
  _new constant text := 'p.id = NEW.project_id AND p.status = ANY (public.project_open_statuses())) THEN
    RAISE EXCEPTION ''Ce projet n''''accepte pas de nouvelle pièce dans son statut actuel''';
BEGIN
  IF length(_def) - length(replace(_def, _old, '')) <> length(_old) THEN
    RAISE EXCEPTION 'V473 : ancre introuvable ou multiple dans guard_expense_line';
  END IF;
  EXECUTE replace(_def, _old, _new);
END $$;

-- ─── D5 : pièces en cours d'un projet ───
CREATE FUNCTION qerp_module_internal.project_open_documents(_tenant uuid, _project uuid)
RETURNS TABLE (kind text, doc_id uuid, doc_number text, doc_status text, doc_date date, amount numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH pr AS (SELECT p.id, p.analytic_value_id AS val, qerp_module_internal.analytic_value_scope(p.analytic_value_id) AS scope
                FROM public.projects p WHERE p.id = _project AND p.tenant_id = _tenant)
  SELECT 'PR', r.id, r.pr_number, r.status, r.request_date, qerp_module_internal.document_amount_in_scope('PR', r.id, pr.val)
    FROM pr, public.purchase_requisitions r
   WHERE r.tenant_id = _tenant AND r.po_id IS NULL AND r.status IN ('draft', 'pending_approval', 'approved', 'rejected')
     AND qerp_module_internal.document_all_values('PR', r.id) && pr.scope
  UNION ALL
  SELECT 'PO', po.id, po.po_number, po.status, po.order_date, x.rest
    FROM pr, public.purchase_orders po,
         LATERAL (SELECT greatest(qerp_module_internal.document_amount_in_scope('PO', po.id, pr.val)
                    - COALESCE((SELECT sum(qerp_module_internal.document_amount_in_scope('AP', i.id, pr.val))
                                  FROM public.ap_invoices i WHERE i.po_id = po.id AND i.approval_status = 'approved'), 0), 0) AS rest) x
   WHERE po.tenant_id = _tenant AND qerp_module_internal.document_all_values('PO', po.id) && pr.scope
     AND (po.status IN ('draft', 'pending_approval', 'rejected')
          OR (po.status IN ('approved', 'ordered', 'partially_received', 'received') AND x.rest > 0))
  UNION ALL
  SELECT 'AP', i.id, i.invoice_number, i.approval_status, i.invoice_date, qerp_module_internal.document_amount_in_scope('AP', i.id, pr.val)
    FROM pr, public.ap_invoices i
   WHERE i.tenant_id = _tenant AND i.approval_status IN ('draft', 'submitted', 'rejected')
     AND qerp_module_internal.document_all_values('AP', i.id) && pr.scope
  UNION ALL
  SELECT 'AR', i.id, i.invoice_number, i.status, i.invoice_date, i.subtotal
    FROM pr, public.ar_invoices i
   WHERE i.tenant_id = _tenant AND i.status = 'draft'
     AND EXISTS (SELECT 1 FROM public.ar_invoice_analytics a WHERE a.invoice_id = i.id AND a.value_id = ANY (pr.scope))
  UNION ALL
  SELECT 'NDF', e.id, e.report_number, e.status, e.submission_date,
         (SELECT COALESCE(sum(l.net_amount), 0) FROM public.expense_lines l WHERE l.report_id = e.id AND l.project_id = pr.id)
    FROM pr, public.expense_reports e
   WHERE e.tenant_id = _tenant AND e.status IN ('draft', 'submitted', 'approved', 'rejected')
     AND EXISTS (SELECT 1 FROM public.expense_lines l WHERE l.report_id = e.id AND l.project_id = pr.id)
  UNION ALL
  SELECT 'JE', e.id, COALESCE(e.piece_number, e.entry_number), e.status, e.entry_date,
         (SELECT COALESCE(sum(l.debit), 0) FROM public.journal_lines l JOIN public.journal_line_analytics a ON a.line_id = l.id
           WHERE l.entry_id = e.id AND a.value_id = ANY (pr.scope))
    FROM pr, public.journal_entries e
   WHERE e.tenant_id = _tenant AND e.status IN ('draft', 'pending')
     AND EXISTS (SELECT 1 FROM public.journal_lines l JOIN public.journal_line_analytics a ON a.line_id = l.id
                  WHERE l.entry_id = e.id AND a.value_id = ANY (pr.scope))
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.project_open_documents(uuid, uuid) FROM PUBLIC;

CREATE FUNCTION public.project_open_documents(_project uuid)
RETURNS TABLE (kind text, doc_id uuid, doc_number text, doc_status text, doc_date date, amount numeric)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  /* company_module_guard */ PERFORM public.require_company_module('ProjectAccounting');
  IF NOT (public.has_permission(auth.uid(), 'projects.close') OR public.has_permission(auth.uid(), 'projects.manage')) THEN
    RAISE EXCEPTION 'Droit insuffisant : « projects.close » ou « projects.manage » requis' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = _project AND p.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'Projet introuvable dans la société active' USING ERRCODE = 'QG028';
  END IF;
  RETURN QUERY SELECT * FROM qerp_module_internal.project_open_documents(_tenant, _project) d ORDER BY d.kind, d.doc_date, d.doc_number;
END $$;
REVOKE ALL ON FUNCTION public.project_open_documents(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_open_documents(uuid) TO authenticated;

-- Clôture : selon le réglage, refusée tant que des pièces sont en cours.
CREATE OR REPLACE FUNCTION qerp_module_internal.project_set_status(_project uuid, _status text, _reason text DEFAULT NULL::text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _p public.projects%ROWTYPE; _n integer; _kinds text;
BEGIN
  SELECT * INTO _p FROM public.projects WHERE id = _project AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Projet introuvable dans la société active' USING ERRCODE = 'QG028'; END IF;
  IF _status NOT IN ('active', 'on_hold', 'closed', 'cancelled') THEN RAISE EXCEPTION 'Statut inconnu : %', _status USING ERRCODE = 'QG028'; END IF;
  IF NOT public.has_permission(auth.uid(), CASE WHEN _status = 'active' AND _p.status = 'planned' THEN 'projects.manage' ELSE 'projects.close' END) THEN
    RAISE EXCEPTION 'Droit insuffisant pour changer le statut du projet' USING ERRCODE = '42501';
  END IF;
  IF _status = 'cancelled' AND EXISTS (SELECT 1 FROM public.journal_line_analytics a WHERE a.value_id = _p.analytic_value_id) THEN
    RAISE EXCEPTION 'Projet déjà imputé en comptabilité : le clôturer plutôt que l''annuler' USING ERRCODE = 'QG028';
  END IF;
  IF _status IN ('closed', 'cancelled', 'on_hold') AND btrim(COALESCE(_reason, '')) = '' THEN
    RAISE EXCEPTION 'Motif obligatoire' USING ERRCODE = 'QG028';
  END IF;
  IF _p.status = 'cancelled' THEN RAISE EXCEPTION 'Un projet annulé ne se rouvre pas' USING ERRCODE = 'QG028'; END IF;
  IF _status IN ('closed', 'cancelled')
     AND COALESCE((SELECT s.close_control FROM public.project_settings s WHERE s.tenant_id = _tenant), 'warn') = 'block' THEN
    SELECT count(*), string_agg(DISTINCT CASE d.kind WHEN 'PR' THEN 'demandes d''achat' WHEN 'PO' THEN 'commandes'
             WHEN 'AP' THEN 'factures fournisseurs' WHEN 'AR' THEN 'factures clients' WHEN 'NDF' THEN 'notes de frais'
             ELSE 'écritures' END, ', ')
      INTO _n, _kinds FROM qerp_module_internal.project_open_documents(_tenant, _project) d;
    IF _n > 0 THEN
      RAISE EXCEPTION 'Projet % : % pièce(s) en cours (%). Les solder ou les annuler avant la clôture', _p.project_code, _n, _kinds
        USING ERRCODE = 'QG028';
    END IF;
  END IF;
  PERFORM set_config('qerp.project_status', 'on', true);
  UPDATE public.projects SET status = _status, status_reason = NULLIF(btrim(_reason), ''),
         closed_at = CASE WHEN _status IN ('closed', 'cancelled') THEN now() END WHERE id = _project;
  PERFORM set_config('qerp.project_status', 'off', true);
END $$;

-- ─── D8 : budgets par section du module Budget, vus depuis le projet (lecture, droits de l'appelant) ───
CREATE FUNCTION public.project_section_budgets(_project uuid)
RETURNS TABLE (budget_id uuid, budget_name text, fiscal_year text, is_control boolean, planned numeric)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT b.id, b.name, b.fiscal_year::text, COALESCE(b.is_control, false), sum(l.planned_amount)
    FROM public.projects p
    JOIN public.budget_lines l ON l.analytic_value_id = ANY (public.analytic_value_scope(p.analytic_value_id))
    JOIN public.budgets b ON b.id = l.budget_id AND b.status = 'approved'
   WHERE p.id = _project AND p.tenant_id = public.get_user_tenant_id(auth.uid())
   GROUP BY b.id, b.name, b.fiscal_year, b.is_control
   ORDER BY b.fiscal_year DESC, b.name
$$;
REVOKE ALL ON FUNCTION public.project_section_budgets(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.project_section_budgets(uuid) TO authenticated;
