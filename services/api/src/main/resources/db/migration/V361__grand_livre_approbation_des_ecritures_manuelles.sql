-- V361 — Grand livre, lot GL-2 (D-GL-SF-001 T06, audit docs/audit-erp/48, G-02).
--
-- Approbation des écritures manuelles et séparation des tâches (SAP « parked documents » + workflow FBV0,
-- Sage 300 « approval » des lots, D365 journal approval). Décision D1 par défaut : DÉSACTIVÉE, paramétrable par
-- société dans les contrôles du grand livre (droit accounting.controls), avec un seuil facultatif.
--
-- Quand elle s'applique (écriture d'origine « manual », montant au débit ≥ seuil, ou toute écriture sans seuil) :
--   brouillon → submit_journal_entry (auteur) → decide_journal_entry (une AUTRE personne, droit
--   accounting.approve_entry) → comptabilisée, ou rejetée avec motif (modifiable, puis soumise à nouveau).
-- Aucun chemin direct ne la contourne : guard_manual_entry_approval refuse (QG043), pour les rôles applicatifs,
-- la comptabilisation sans approbation, toute écriture des colonnes d'approbation et toute modification d'une
-- écriture soumise ou de ses lignes. Les écritures des modules (factures, règlements…) ne sont pas concernées :
-- elles ont leurs propres circuits d'approbation.

-- ─── Paramètre société ───
ALTER TABLE public.gl_control_settings
  ADD COLUMN manual_approval boolean NOT NULL DEFAULT false,
  ADD COLUMN manual_approval_threshold numeric(18, 2)
    CHECK (manual_approval_threshold IS NULL OR manual_approval_threshold > 0);
COMMENT ON COLUMN public.gl_control_settings.manual_approval IS
  'Approbation des écritures manuelles par une autre personne (V361) ; false par défaut.';
COMMENT ON COLUMN public.gl_control_settings.manual_approval_threshold IS
  'Montant au débit à partir duquel l''approbation s''applique ; NULL = toute écriture manuelle.';

-- Ligne par défaut : ordre des colonnes de la table (ajouter une colonne = mettre à jour ce ROW).
CREATE OR REPLACE FUNCTION public.gl_control_setting() RETURNS public.gl_control_settings
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT s FROM public.gl_control_settings s WHERE s.tenant_id = public.get_user_tenant_id(auth.uid())),
    ROW(public.get_user_tenant_id(auth.uid()), NULL, 3, NULL, 0, '{}'::text[], now(), NULL, false, NULL)::public.gl_control_settings)
$$;

-- ─── Droit du catalogue ───
INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('accounting.approve_entry', 'accounting', 'approve_entry', 'Approuver ou rejeter une écriture manuelle d''une autre personne');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code) VALUES
  ('admin', 'accounting.approve_entry'), ('accountant', 'accounting.approve_entry')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'accounting.approve_entry' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin', 'accountant')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

-- ─── État d'approbation sur l'écriture ───
ALTER TABLE public.journal_entries
  ADD COLUMN approval_status text CHECK (approval_status IN ('submitted', 'approved', 'rejected')),
  ADD COLUMN submitted_by uuid,
  ADD COLUMN submitted_at timestamptz,
  ADD COLUMN decided_by uuid,
  ADD COLUMN decided_at timestamptz,
  ADD COLUMN approval_comment text;
COMMENT ON COLUMN public.journal_entries.approval_status IS
  'NULL = pas de circuit ; submitted / approved / rejected (V361). Écrit seulement par submit_ / decide_journal_entry.';

-- L'écriture manuelle doit-elle être approuvée ? (droits de l'appelant : paramètre lu sous RLS)
CREATE FUNCTION public.manual_entry_needs_approval(_entry_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT e.source = 'manual' AND coalesce(s.manual_approval, false)
     AND (s.manual_approval_threshold IS NULL
          OR coalesce((SELECT sum(l.debit) FROM public.journal_lines l WHERE l.entry_id = e.id), 0) >= s.manual_approval_threshold)
    FROM public.journal_entries e
    LEFT JOIN public.gl_control_settings s ON s.tenant_id = e.tenant_id
   WHERE e.id = _entry_id
$$;
REVOKE EXECUTE ON FUNCTION public.manual_entry_needs_approval(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.manual_entry_needs_approval(uuid) TO authenticated;

-- Garde : pas SECURITY DEFINER, elle regarde current_user ; les fonctions d'approbation (propriétaire) passent.
CREATE FUNCTION public.guard_manual_entry_approval() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api') THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD.approval_status = 'submitted' THEN
      RAISE EXCEPTION 'Écriture % soumise à approbation : elle ne se supprime pas', OLD.entry_number USING ERRCODE = 'QG043';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.approval_status IS NOT NULL OR NEW.submitted_by IS NOT NULL OR NEW.decided_by IS NOT NULL THEN
      RAISE EXCEPTION 'L''approbation d''une écriture passe par la soumission' USING ERRCODE = 'QG043';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.approval_status, NEW.submitted_by, NEW.submitted_at, NEW.decided_by, NEW.decided_at, NEW.approval_comment)
     IS DISTINCT FROM (OLD.approval_status, OLD.submitted_by, OLD.submitted_at, OLD.decided_by, OLD.decided_at, OLD.approval_comment) THEN
    RAISE EXCEPTION 'Écriture % : l''approbation passe par la soumission et la décision', OLD.entry_number USING ERRCODE = 'QG043';
  END IF;
  IF OLD.approval_status = 'submitted' THEN
    RAISE EXCEPTION 'Écriture % soumise à approbation : elle ne se modifie pas', OLD.entry_number USING ERRCODE = 'QG043';
  END IF;
  IF NEW.status = 'posted' AND OLD.status = 'draft' AND NEW.approval_status IS DISTINCT FROM 'approved'
     AND public.manual_entry_needs_approval(OLD.id) THEN
    RAISE EXCEPTION 'Écriture % : approbation requise par une autre personne, soumettez-la', OLD.entry_number USING ERRCODE = 'QG043';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.guard_manual_entry_approval() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_manual_entry_approval BEFORE INSERT OR UPDATE OR DELETE ON public.journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.guard_manual_entry_approval();

-- Lignes et sections d'une écriture soumise : figées pour les rôles applicatifs.
CREATE FUNCTION public.guard_submitted_entry_lines() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE _entry uuid;
BEGIN
  IF current_user NOT IN ('authenticated', 'anon', 'qerp_api') THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  IF TG_TABLE_NAME = 'journal_lines' THEN
    _entry := CASE WHEN TG_OP = 'DELETE' THEN OLD.entry_id ELSE NEW.entry_id END;
  ELSE
    SELECT l.entry_id INTO _entry FROM public.journal_lines l
     WHERE l.id = CASE WHEN TG_OP = 'DELETE' THEN OLD.line_id ELSE NEW.line_id END;
  END IF;
  IF EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = _entry AND e.approval_status = 'submitted') THEN
    RAISE EXCEPTION 'Écriture soumise à approbation : ses lignes ne se modifient pas' USING ERRCODE = 'QG043';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
REVOKE EXECUTE ON FUNCTION public.guard_submitted_entry_lines() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_guard_submitted_entry_lines BEFORE INSERT OR UPDATE OR DELETE ON public.journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.guard_submitted_entry_lines();
CREATE TRIGGER trg_guard_submitted_entry_lines BEFORE INSERT OR UPDATE OR DELETE ON public.journal_line_analytics
  FOR EACH ROW EXECUTE FUNCTION public.guard_submitted_entry_lines();

-- ─── Soumission (auteur ou comptable de la société) ───
CREATE FUNCTION public.submit_journal_entry(_entry_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _e public.journal_entries;
  _debit numeric; _credit numeric; _n integer;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL
     OR NOT (public.has_role(auth.uid(), 'admin'::public.app_role) OR public.has_role(auth.uid(), 'accountant'::public.app_role)) THEN
    RAISE EXCEPTION 'Droit requis : saisie des écritures (administrateur ou comptable)' USING ERRCODE = '42501';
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
END $$;
REVOKE EXECUTE ON FUNCTION public.submit_journal_entry(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_journal_entry(uuid) TO authenticated;

-- ─── Décision (une autre personne, droit accounting.approve_entry) ───
CREATE FUNCTION public.decide_journal_entry(_entry_id uuid, _approve boolean, _comment text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _e public.journal_entries;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.approve_entry') THEN
    RAISE EXCEPTION 'Droit requis : approbation des écritures (accounting.approve_entry)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _e FROM public.journal_entries WHERE id = _entry_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Écriture introuvable dans votre société' USING ERRCODE = '42501'; END IF;
  IF _e.approval_status IS DISTINCT FROM 'submitted' THEN
    RAISE EXCEPTION 'Écriture % : aucune approbation en attente', _e.entry_number USING ERRCODE = 'QG043';
  END IF;
  IF auth.uid() = _e.created_by OR auth.uid() = _e.submitted_by THEN
    RAISE EXCEPTION 'Écriture % : l''auteur ne l''approuve pas lui-même', _e.entry_number USING ERRCODE = 'QG043';
  END IF;
  IF NOT _approve THEN
    IF nullif(btrim(_comment), '') IS NULL THEN
      RAISE EXCEPTION 'Motif du rejet obligatoire' USING ERRCODE = '22023';
    END IF;
    UPDATE public.journal_entries
       SET approval_status = 'rejected', decided_by = auth.uid(), decided_at = now(), approval_comment = btrim(_comment)
     WHERE id = _entry_id RETURNING * INTO _e;
  ELSE
    -- Les contrôles de comptabilisation (équilibre, période, analytique, comptes) s'appliquent ici ;
    -- un refus annule la décision et l'écriture reste soumise.
    UPDATE public.journal_entries
       SET approval_status = 'approved', decided_by = auth.uid(), decided_at = now(),
           approval_comment = nullif(btrim(_comment), ''),
           status = 'posted', posted_by = auth.uid(), posted_at = now()
     WHERE id = _entry_id RETURNING * INTO _e;
  END IF;
  RETURN to_jsonb(_e);
END $$;
REVOKE EXECUTE ON FUNCTION public.decide_journal_entry(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.decide_journal_entry(uuid, boolean, text) TO authenticated;

-- ─── Saisie en un appel (V360) : une écriture à approuver est soumise au lieu d'être comptabilisée ───
CREATE OR REPLACE FUNCTION public.create_journal_entry(_entry jsonb, _lines jsonb, _post boolean DEFAULT false, _request_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _number text := nullif(btrim(_entry->>'entry_number'), '');
  _id uuid;
  _line jsonb;
  _line_id uuid;
  _n integer;
  _e public.journal_entries;
BEGIN
  IF auth.uid() IS NULL OR _tenant IS NULL THEN
    RAISE EXCEPTION 'Session et société requises' USING ERRCODE = '42501';
  END IF;
  IF _request_id IS NOT NULL THEN
    SELECT * INTO _e FROM public.journal_entries WHERE tenant_id = _tenant AND client_request_id = _request_id;
    IF FOUND THEN RETURN to_jsonb(_e) || jsonb_build_object('replayed', true); END IF;
  END IF;
  IF _number IS NULL THEN
    RAISE EXCEPTION 'Référence de l''écriture obligatoire' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(_lines) < 2 THEN
    RAISE EXCEPTION 'Une écriture comporte au moins deux lignes' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by, client_request_id)
  VALUES (_tenant, _number, coalesce((_entry->>'entry_date')::date, current_date), nullif(btrim(_entry->>'description'), ''),
          'manual', 'draft', auth.uid(), _request_id)
  ON CONFLICT (tenant_id, client_request_id) WHERE client_request_id IS NOT NULL DO NOTHING
  RETURNING id INTO _id;
  IF _id IS NULL THEN
    -- Requête identique concurrente, validée entre la lecture et l'insertion.
    SELECT * INTO _e FROM public.journal_entries WHERE tenant_id = _tenant AND client_request_id = _request_id;
    RETURN to_jsonb(_e) || jsonb_build_object('replayed', true);
  END IF;

  FOR _line IN SELECT value FROM jsonb_array_elements(_lines) LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, description, debit, credit, cost_center, department, project)
    VALUES (_id, (_line->>'account_id')::uuid, nullif(btrim(_line->>'description'), ''),
            coalesce((_line->>'debit')::numeric, 0), coalesce((_line->>'credit')::numeric, 0),
            nullif(btrim(_line->>'cost_center'), ''), nullif(btrim(_line->>'department'), ''), nullif(btrim(_line->>'project'), ''))
    RETURNING id INTO _line_id;
    IF jsonb_typeof(_line->'analytics') = 'object' THEN
      INSERT INTO public.journal_line_analytics (line_id, axis_id, value_id)
      SELECT _line_id, a.key::uuid, a.value::uuid
        FROM jsonb_each_text(_line->'analytics') AS a(key, value)
       WHERE nullif(btrim(a.value), '') IS NOT NULL;
    END IF;
  END LOOP;

  IF _post THEN
    IF public.manual_entry_needs_approval(_id) THEN
      -- V361 : comptabiliser une écriture à approuver = la soumettre ; elle sera comptabilisée à l'approbation.
      PERFORM public.submit_journal_entry(_id);
    ELSE
      UPDATE public.journal_entries SET status = 'posted', posted_by = auth.uid(), posted_at = now() WHERE id = _id;
      GET DIAGNOSTICS _n = ROW_COUNT;
      -- La RLS filtre sans erreur : zéro ligne touchée est un refus, pas un brouillon silencieux.
      IF _n = 0 THEN RAISE EXCEPTION 'Comptabilisation refusée : droit insuffisant' USING ERRCODE = '42501'; END IF;
    END IF;
  END IF;

  SELECT * INTO _e FROM public.journal_entries WHERE id = _id;
  RETURN to_jsonb(_e) || jsonb_build_object('replayed', false);
END $$;
