-- V365 — Grand livre, lot GL-6 (D-GL-SF-001 §17 Traitements périodiques ; audit 48, G-07).
--
-- Écritures d'abonnement et extourne automatique (Sage 300 « Recurring Entries » + « Auto Reverse », SAP FBD1 / F.14
-- et F.81). Un modèle porte des lignes équilibrées, une fréquence (mensuelle, trimestrielle, annuelle ou unique) et,
-- au choix, l'extourne au premier jour du mois suivant (provisions, FNP, charges et produits constatés d'avance).
--
-- Réutilisation : chaque écriture est créée par create_journal_entry (V360/V361) — mêmes droits, même approbation
-- des écritures manuelles, même atomicité ; la clé de requête est déduite du modèle et de la date, donc rejouer ne
-- crée rien deux fois. L'extourne est reverse_journal_entry (V162), datée du jour prévu, seulement quand l'écriture
-- est comptabilisée (une écriture en attente d'approbation attend). La simulation ne écrit rien. Tout ou rien.

-- ─── Droit du catalogue ───
INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('accounting.recurring', 'accounting', 'recurring', 'Gérer et exécuter les écritures d''abonnement et les extournes');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code) VALUES
  ('admin', 'accounting.recurring'), ('accountant', 'accounting.recurring')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'accounting.recurring' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin', 'accountant')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

-- ─── Modèles ───
CREATE TABLE public.gl_recurring_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{0,29}$'),
  description text NOT NULL CHECK (btrim(description) <> ''),
  frequency text NOT NULL CHECK (frequency IN ('once', 'monthly', 'quarterly', 'yearly')),
  day_of_month integer NOT NULL DEFAULT 31 CHECK (day_of_month BETWEEN 1 AND 31),
  start_date date NOT NULL,
  end_date date CHECK (end_date IS NULL OR end_date >= start_date),
  auto_reverse boolean NOT NULL DEFAULT false,
  lines jsonb NOT NULL,
  active boolean NOT NULL DEFAULT true,
  next_run_date date,
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);
COMMENT ON TABLE public.gl_recurring_entries IS
  'Modèles d''écritures d''abonnement (V365). Jour 29 à 31 = dernier jour des mois plus courts. next_run_date calculée.';

CREATE TABLE public.gl_recurring_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  template_id uuid NOT NULL REFERENCES public.gl_recurring_entries(id),
  run_date date NOT NULL,
  entry_id uuid NOT NULL REFERENCES public.journal_entries(id),
  reverse_on date,
  reversal_entry_id uuid REFERENCES public.journal_entries(id),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz,
  UNIQUE (template_id, run_date)
);
CREATE INDEX gl_recurring_runs_due ON public.gl_recurring_runs (tenant_id, reverse_on) WHERE reversal_entry_id IS NULL;
COMMENT ON TABLE public.gl_recurring_runs IS
  'Exécutions des modèles (V365) : une par modèle et par date ; écrite seulement par les fonctions de génération.';

-- ─── Dates ───
CREATE FUNCTION public.gl_recurring_step(_frequency text) RETURNS interval
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE _frequency WHEN 'quarterly' THEN interval '3 months' WHEN 'yearly' THEN interval '12 months' ELSE interval '1 month' END
$$;

-- Jour _day du mois de _month, ramené au dernier jour quand le mois est plus court.
CREATE FUNCTION public.gl_recurring_day(_month date, _day integer) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT least(date_trunc('month', _month)::date + (_day - 1), (date_trunc('month', _month) + interval '1 month - 1 day')::date)
$$;

-- Première échéance à partir de _from (incluse).
CREATE FUNCTION public.gl_recurring_first(_frequency text, _day integer, _from date) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN public.gl_recurring_day(_from, _day) >= _from THEN public.gl_recurring_day(_from, _day)
              ELSE public.gl_recurring_day((date_trunc('month', _from) + public.gl_recurring_step(_frequency))::date, _day) END
$$;

-- Échéance suivant _run ; NULL pour un modèle unique.
CREATE FUNCTION public.gl_recurring_after(_frequency text, _day integer, _run date) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE WHEN _frequency = 'once' THEN NULL
              ELSE public.gl_recurring_day((date_trunc('month', _run) + public.gl_recurring_step(_frequency))::date, _day) END
$$;

-- ─── Garde des modèles : lignes équilibrées sur des comptes utilisables de la société ───
-- Pas SECURITY DEFINER : les comptes sont lus sous la RLS de l'appelant.
CREATE FUNCTION public.guard_gl_recurring_entry() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  _line jsonb;
  _debit numeric := 0; _credit numeric := 0;
  _d numeric; _c numeric;
  _acc public.gl_accounts;
  _last date;
BEGIN
  IF jsonb_typeof(NEW.lines) IS DISTINCT FROM 'array' OR jsonb_array_length(NEW.lines) < 2 THEN
    RAISE EXCEPTION 'Un modèle comporte au moins deux lignes' USING ERRCODE = 'QG047';
  END IF;
  FOR _line IN SELECT value FROM jsonb_array_elements(NEW.lines) LOOP
    BEGIN
      _d := coalesce((_line->>'debit')::numeric, 0); _c := coalesce((_line->>'credit')::numeric, 0);
      SELECT * INTO _acc FROM public.gl_accounts WHERE id = (_line->>'account_id')::uuid AND tenant_id = NEW.tenant_id;
    EXCEPTION WHEN invalid_text_representation OR data_exception THEN
      RAISE EXCEPTION 'Ligne illisible dans le modèle %', NEW.code USING ERRCODE = 'QG047';
    END;
    IF _acc.id IS NULL THEN RAISE EXCEPTION 'Compte inconnu dans le modèle %', NEW.code USING ERRCODE = 'QG047'; END IF;
    IF NOT _acc.is_active OR _acc.is_header OR _acc.posting_mode <> 'manual' THEN
      RAISE EXCEPTION 'Le compte % n''accepte pas la saisie (inactif, de regroupement ou réservé aux écritures automatiques)', _acc.code
        USING ERRCODE = 'QG047';
    END IF;
    IF _d < 0 OR _c < 0 OR (_d > 0 AND _c > 0) OR (_d = 0 AND _c = 0) THEN
      RAISE EXCEPTION 'Chaque ligne porte un débit ou un crédit positif (compte %)', _acc.code USING ERRCODE = 'QG047';
    END IF;
    _debit := _debit + _d; _credit := _credit + _c;
  END LOOP;
  IF _debit <> _credit THEN
    RAISE EXCEPTION 'Modèle % déséquilibré : débit %, crédit %', NEW.code, _debit, _credit USING ERRCODE = 'QG047';
  END IF;

  NEW.updated_at := now();
  IF TG_OP = 'INSERT' OR NEW.frequency IS DISTINCT FROM OLD.frequency OR NEW.day_of_month IS DISTINCT FROM OLD.day_of_month
     OR NEW.start_date IS DISTINCT FROM OLD.start_date THEN
    SELECT max(run_date) INTO _last FROM public.gl_recurring_runs WHERE template_id = NEW.id;
    NEW.next_run_date := CASE
      WHEN _last IS NULL THEN public.gl_recurring_first(NEW.frequency, NEW.day_of_month, NEW.start_date)
      ELSE public.gl_recurring_after(NEW.frequency, NEW.day_of_month, _last) END;
  ELSIF TG_OP = 'UPDATE' AND NEW.next_run_date IS DISTINCT FROM OLD.next_run_date
        AND current_setting('qerp.gl_recurring', true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'La prochaine échéance est calculée, elle ne se saisit pas' USING ERRCODE = 'QG047';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_gl_recurring_entry BEFORE INSERT OR UPDATE ON public.gl_recurring_entries
  FOR EACH ROW EXECUTE FUNCTION public.guard_gl_recurring_entry();

-- ─── Droits ───
ALTER TABLE public.gl_recurring_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gl_recurring_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_recurring_entries FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Modèles : droit accounting.recurring" ON public.gl_recurring_entries FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'accounting.recurring'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'accounting.recurring'));
CREATE POLICY "Lecture société" ON public.gl_recurring_runs FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.gl_recurring_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gl_recurring_runs TO authenticated;
REVOKE ALL ON public.gl_recurring_entries FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.gl_recurring_entries TO authenticated;

DO $$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['gl_recurring_entries', 'gl_recurring_runs'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''GL''))) WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
  END LOOP;
END $$;

-- ─── Enregistrements (SECURITY DEFINER, seuls chemins d'écriture des exécutions) ───
-- L'exécution n'est enregistrée que pour l'écriture réellement créée par la génération (clé de requête attendue).
CREATE FUNCTION public.gl_recurring_record_run(_template_id uuid, _run_date date, _entry_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _t public.gl_recurring_entries;
  _id uuid;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.recurring') THEN
    RAISE EXCEPTION 'Droit requis : écritures d''abonnement (accounting.recurring)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _t FROM public.gl_recurring_entries WHERE id = _template_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = _entry_id AND e.tenant_id = _tenant
       AND e.client_request_id = md5(_template_id::text || ':' || _run_date::text)::uuid) THEN
    RAISE EXCEPTION 'Exécution sans écriture générée correspondante' USING ERRCODE = 'QG047';
  END IF;
  INSERT INTO public.gl_recurring_runs (tenant_id, template_id, run_date, entry_id, reverse_on, created_by)
  VALUES (_tenant, _template_id, _run_date, _entry_id,
          CASE WHEN _t.auto_reverse THEN (date_trunc('month', _run_date) + interval '1 month')::date END, auth.uid())
  ON CONFLICT (template_id, run_date) DO NOTHING
  RETURNING id INTO _id;
  PERFORM set_config('qerp.gl_recurring', 'on', true);
  UPDATE public.gl_recurring_entries
     SET next_run_date = CASE WHEN end_date IS NOT NULL AND public.gl_recurring_after(frequency, day_of_month, _run_date) > end_date THEN NULL
                              ELSE public.gl_recurring_after(frequency, day_of_month, _run_date) END
   WHERE id = _template_id AND (next_run_date IS NULL OR next_run_date <= _run_date OR frequency = 'once');
  PERFORM set_config('qerp.gl_recurring', 'off', true);
  RETURN _id;
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_recurring_record_run(uuid, date, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_recurring_record_run(uuid, date, uuid) TO authenticated;

-- Extourne d'une exécution comptabilisée, datée du jour prévu.
CREATE FUNCTION public.gl_recurring_reverse_run(_run_id uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _r public.gl_recurring_runs;
  _code text;
  _rev uuid;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.recurring') THEN
    RAISE EXCEPTION 'Droit requis : écritures d''abonnement (accounting.recurring)' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO _r FROM public.gl_recurring_runs WHERE id = _run_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND OR _r.reverse_on IS NULL THEN RAISE EXCEPTION 'Exécution sans extourne prévue' USING ERRCODE = 'QG047'; END IF;
  IF _r.reversal_entry_id IS NOT NULL THEN RETURN _r.reversal_entry_id; END IF;
  IF (SELECT status FROM public.journal_entries WHERE id = _r.entry_id) <> 'posted' THEN
    RAISE EXCEPTION 'L''écriture à extourner n''est pas comptabilisée' USING ERRCODE = 'QG047';
  END IF;
  SELECT code INTO _code FROM public.gl_recurring_entries WHERE id = _r.template_id;
  _rev := public.reverse_journal_entry(_r.entry_id, _r.reverse_on, 'Extourne automatique ' || _code);
  UPDATE public.gl_recurring_runs SET reversal_entry_id = _rev, reversed_at = now() WHERE id = _r.id;
  RETURN _rev;
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_recurring_reverse_run(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_recurring_reverse_run(uuid) TO authenticated;

-- ─── Exécution (SECURITY INVOKER : les écritures passent sous les droits et l'approbation de l'appelant) ───
-- action : generate (écriture créée ou prévue), reverse (extourne passée ou prévue), waiting (extourne due, écriture
-- pas encore comptabilisée). _simulate = true ne écrit rien.
CREATE FUNCTION public.run_gl_recurring_entries(_up_to date DEFAULT CURRENT_DATE, _simulate boolean DEFAULT true)
RETURNS TABLE (template_id uuid, code text, run_date date, action text, entry_id uuid, piece_number text, amount numeric, message text)
LANGUAGE plpgsql SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _t public.gl_recurring_entries;
  _d date;
  _amount numeric;
  _entry jsonb;
  _r record;
  _rev uuid;
BEGIN
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.recurring') THEN
    RAISE EXCEPTION 'Droit requis : écritures d''abonnement (accounting.recurring)' USING ERRCODE = '42501';
  END IF;
  IF _up_to IS NULL THEN RAISE EXCEPTION 'Date limite obligatoire' USING ERRCODE = '22023'; END IF;

  -- 1. Générations dues.
  FOR _t IN SELECT * FROM public.gl_recurring_entries t
             WHERE t.tenant_id = _tenant AND t.active AND t.next_run_date IS NOT NULL AND t.next_run_date <= _up_to
             ORDER BY t.next_run_date, t.code FOR UPDATE LOOP
    SELECT sum(coalesce((l->>'debit')::numeric, 0)) INTO _amount FROM jsonb_array_elements(_t.lines) l;
    _d := _t.next_run_date;
    WHILE _d IS NOT NULL AND _d <= _up_to AND (_t.end_date IS NULL OR _d <= _t.end_date) LOOP
      IF _simulate THEN
        RETURN QUERY SELECT _t.id, _t.code, _d, 'generate'::text, NULL::uuid, NULL::text, _amount, _t.description;
        IF _t.auto_reverse AND (date_trunc('month', _d) + interval '1 month')::date <= _up_to THEN
          RETURN QUERY SELECT _t.id, _t.code, (date_trunc('month', _d) + interval '1 month')::date, 'reverse'::text, NULL::uuid, NULL::text, _amount,
            'Extourne automatique ' || _t.code;
        END IF;
      ELSE
        _entry := public.create_journal_entry(
          jsonb_build_object('entry_number', 'ABO-' || _t.code || '-' || to_char(_d, 'YYYYMMDD'), 'entry_date', _d,
                             'description', _t.description),
          _t.lines, true, md5(_t.id::text || ':' || _d::text)::uuid);
        PERFORM public.gl_recurring_record_run(_t.id, _d, (_entry->>'id')::uuid);
        RETURN QUERY SELECT _t.id, _t.code, _d, 'generate'::text, (_entry->>'id')::uuid, _entry->>'piece_number', _amount,
          CASE WHEN _entry->>'status' = 'posted' THEN 'Comptabilisée' ELSE 'Soumise à approbation' END;
      END IF;
      _d := public.gl_recurring_after(_t.frequency, _t.day_of_month, _d);
    END LOOP;
  END LOOP;

  -- 2. Extournes dues des exécutions enregistrées.
  FOR _r IN SELECT g.id, g.template_id, g.reverse_on, g.entry_id, t.code, e.status, e.piece_number,
                   (SELECT sum(l.debit) FROM public.journal_lines l WHERE l.entry_id = g.entry_id) AS total
              FROM public.gl_recurring_runs g
              JOIN public.gl_recurring_entries t ON t.id = g.template_id
              JOIN public.journal_entries e ON e.id = g.entry_id
             WHERE g.tenant_id = _tenant AND g.reversal_entry_id IS NULL AND g.reverse_on IS NOT NULL AND g.reverse_on <= _up_to
             ORDER BY g.reverse_on, t.code LOOP
    IF _r.status <> 'posted' THEN
      RETURN QUERY SELECT _r.template_id, _r.code, _r.reverse_on, 'waiting'::text, _r.entry_id, _r.piece_number, _r.total,
        'Extourne en attente : l''écriture n''est pas comptabilisée'::text;
    ELSIF _simulate THEN
      RETURN QUERY SELECT _r.template_id, _r.code, _r.reverse_on, 'reverse'::text, _r.entry_id, _r.piece_number, _r.total,
        'Extourne automatique ' || _r.code;
    ELSE
      _rev := public.gl_recurring_reverse_run(_r.id);
      RETURN QUERY SELECT _r.template_id, _r.code, _r.reverse_on, 'reverse'::text, _rev,
        (SELECT e.piece_number FROM public.journal_entries e WHERE e.id = _rev), _r.total, 'Extourne automatique ' || _r.code;
    END IF;
  END LOOP;
END $$;
REVOKE EXECUTE ON FUNCTION public.run_gl_recurring_entries(date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.run_gl_recurring_entries(date, boolean) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
