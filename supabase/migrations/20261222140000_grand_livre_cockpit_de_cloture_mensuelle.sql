-- V364 — Grand livre, lot GL-5 (D-GL-SF-001 §18 Clôture mensuelle, §5 « Clôtures et reports » ; audit 48, G-09).
--
-- Cockpit de clôture mensuelle (SAP Financial Closing cockpit, D365 « Financial period close workspace »,
-- Sage 300 « Period end »). Les contrôles sont CALCULÉS par la base, jamais cochés à la main (§6 Automation First) :
-- modules auxiliaires clôturés, passages au grand livre faits, brouillons, anomalies de la période (V106),
-- intégrité (V120), concordance auxiliaires / grand livre (V162), balance de la période.
-- La clôture du grand livre est refusée sur une anomalie bloquante ; une exception non critique (avertissement) doit
-- être justifiée avant la clôture ; chaque clôture garde sa preuve : la photographie des contrôles et la justification.
--
-- Décision D2 (par défaut) : pas de nouveau statut de période ni de période 13. « Future saisissable » existe
-- déjà (période ouverte), « définitivement fermée » = exercice clôturé (V33), et l'ordre de clôture (auxiliaires puis
-- grand livre) tient lieu de fermeture souple. Les écritures d'inventaire sont datées du dernier jour de l'exercice.
--
-- Aucune fonction de clôture n'est réécrite : le contrôle est un déclencheur sur l'événement « période GL fermée »
-- de period_locks, que seules les fonctions de clôture écrivent (V33). Désactivable par société
-- (gl_control_settings.close_checklist_blocking, droit accounting.controls) ; les brouillons, les passages en attente
-- et l'ordre de clôture restent bloquants quoi qu'il arrive (règles antérieures).

ALTER TABLE public.gl_control_settings
  ADD COLUMN close_checklist_blocking boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.gl_control_settings.close_checklist_blocking IS
  'Clôture GL : anomalie critique bloquante et exceptions à justifier (V364) ; true par défaut.';

CREATE OR REPLACE FUNCTION public.gl_control_setting() RETURNS public.gl_control_settings
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT s FROM public.gl_control_settings s WHERE s.tenant_id = public.get_user_tenant_id(auth.uid())),
    ROW(public.get_user_tenant_id(auth.uid()), NULL, 3, NULL, 0, '{}'::text[], now(), NULL, false, NULL, true)::public.gl_control_settings)
$$;

-- ─── Preuves : justifications des exceptions et photographies de clôture ───
CREATE TABLE public.gl_close_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  period text NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  kind text NOT NULL CHECK (kind IN ('justification', 'closing')),
  checklist jsonb NOT NULL,
  justification text,
  justification_id uuid REFERENCES public.gl_close_evidence(id),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX gl_close_evidence_period ON public.gl_close_evidence (tenant_id, period, created_at DESC);
COMMENT ON TABLE public.gl_close_evidence IS
  'Cockpit de clôture (V364) : justification des exceptions puis photographie des contrôles à chaque clôture GL. Lecture seule.';

ALTER TABLE public.gl_close_evidence ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_close_evidence FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.gl_close_evidence FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gl_close_evidence TO authenticated;
CREATE POLICY company_module_read ON public.gl_close_evidence AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_insert ON public.gl_close_evidence AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_update ON public.gl_close_evidence AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active('GL'))) WITH CHECK ((SELECT public.company_module_active('GL')));
CREATE POLICY company_module_delete ON public.gl_close_evidence AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('GL')));

-- ─── Liste des contrôles d'une période (société de l'appelant) ───
CREATE FUNCTION public.gl_close_checklist(_period text)
RETURNS TABLE (seq integer, code text, label text, status text, blocking boolean, issues bigint, detail text)
LANGUAGE plpgsql STABLE SET search_path = public AS $$
#variable_conflict use_column
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _from date; _to date;
  _strict boolean := (public.gl_control_setting()).close_checklist_blocking;
  _txt text; _n bigint; _m bigint; _d numeric; _c numeric;
BEGIN
  IF _tenant IS NULL THEN RETURN; END IF;
  IF _period IS NULL OR _period !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' THEN
    RAISE EXCEPTION 'Période invalide : % (format AAAA-MM)', _period USING ERRCODE = '22023';
  END IF;
  _from := to_date(_period || '-01', 'YYYY-MM-DD');
  _to := (_from + interval '1 month - 1 day')::date;

  -- 1. Ordre de clôture (V33) : tous les modules auxiliaires d'abord.
  SELECT string_agg(m.label, ', ' ORDER BY m.sort_order), count(*) INTO _txt, _n
    FROM public.fiscal_modules m
   WHERE NOT m.is_ledger
     AND NOT EXISTS (SELECT 1 FROM public.period_locks l WHERE l.tenant_id = _tenant AND l.period = _period
                       AND l.module = m.code AND l.status = 'closed');
  RETURN QUERY SELECT 1, 'SUBLEDGERS'::text, 'Modules auxiliaires clôturés'::text,
    CASE WHEN _n > 0 THEN 'fail' ELSE 'pass' END, _n > 0, _n,
    coalesce('Encore ouverts : ' || _txt, 'Tous les modules auxiliaires sont clôturés.');

  -- 2. Passages au grand livre en attente (V162).
  SELECT count(*) INTO _n FROM public.journal_entries
   WHERE tenant_id = _tenant AND entry_date BETWEEN _from AND _to AND status = 'pending';
  RETURN QUERY SELECT 2, 'GL_TRANSFER'::text, 'Passages au grand livre effectués'::text,
    CASE WHEN _n > 0 THEN 'fail' ELSE 'pass' END, _n > 0, _n,
    CASE WHEN _n > 0 THEN format('%s écriture(s) attendent leur lot de passage', _n) ELSE 'Aucune écriture en attente.' END;

  -- 3. Brouillons, dont écritures soumises à approbation (V361).
  SELECT count(*), count(*) FILTER (WHERE approval_status = 'submitted') INTO _n, _m FROM public.journal_entries
   WHERE tenant_id = _tenant AND entry_date BETWEEN _from AND _to AND status IN ('draft', 'validated');
  RETURN QUERY SELECT 3, 'DRAFTS'::text, 'Aucune écriture en brouillon ni à approuver'::text,
    CASE WHEN _n > 0 THEN 'fail' ELSE 'pass' END, _n > 0, _n,
    CASE WHEN _n > 0 THEN format('%s brouillon(s), dont %s à approuver : comptabilisez-les, rejetez-les ou supprimez-les', _n, _m)
         ELSE 'Aucun brouillon dans la période.' END;

  -- 4. Anomalies de la période non examinées (V106).
  SELECT count(*) FILTER (WHERE f.severity = 'critical'), count(*) FILTER (WHERE f.severity = 'warning') INTO _n, _m
    FROM public.gl_control_findings(_from, _to) f WHERE NOT f.reviewed;
  RETURN QUERY SELECT 4, 'ANOMALIES'::text, 'Anomalies de la période examinées'::text,
    CASE WHEN _n > 0 THEN 'fail' WHEN _m > 0 THEN 'warning' ELSE 'pass' END, _n > 0 AND _strict, _n + _m,
    CASE WHEN _n + _m > 0 THEN format('%s critique(s), %s avertissement(s) non examiné(s) : examinez-les dans Contrôle → Anomalies', _n, _m)
         ELSE 'Toutes les anomalies sont examinées.' END;

  -- 5. Intégrité du grand livre (V120 : chaîne d'audit, équilibre, numérotation…).
  SELECT count(*) FILTER (WHERE i.status = 'fail' AND i.issues > 0), count(*) FILTER (WHERE i.status = 'warning' AND i.issues > 0),
         string_agg(i.label, ' ; ') FILTER (WHERE i.status IN ('fail', 'warning') AND i.issues > 0)
    INTO _n, _m, _txt FROM public.gl_integrity_checks() i;
  RETURN QUERY SELECT 5, 'INTEGRITY'::text, 'Intégrité du grand livre'::text,
    CASE WHEN _n > 0 THEN 'fail' WHEN _m > 0 THEN 'warning' ELSE 'pass' END, _n > 0 AND _strict, _n + _m,
    coalesce('À traiter : ' || _txt, 'Tous les contrôles d''intégrité sont satisfaits.');

  -- 6. Concordance auxiliaires / grand livre à la fin de la période (V162).
  SELECT count(*) FILTER (WHERE r.status = 'warning'), string_agg(r.label, ' ; ') FILTER (WHERE r.status = 'warning')
    INTO _n, _txt FROM public.gl_subledger_reconciliation(_to) r;
  RETURN QUERY SELECT 6, 'RECONCILIATION'::text, format('Concordance des auxiliaires au %s', to_char(_to, 'DD/MM/YYYY')),
    CASE WHEN _n > 0 THEN 'warning' ELSE 'pass' END, false, _n,
    coalesce('Écart sur : ' || _txt, 'Auxiliaires et grand livre concordent.');

  -- 7. Balance de la période.
  SELECT coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0) INTO _d, _c
    FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
   WHERE e.tenant_id = _tenant AND e.entry_date BETWEEN _from AND _to AND e.status IN ('posted', 'reversed');
  RETURN QUERY SELECT 7, 'BALANCE'::text, 'Balance de la période équilibrée'::text,
    CASE WHEN _d <> _c THEN 'fail' ELSE 'pass' END, _d <> _c AND _strict, CASE WHEN _d <> _c THEN 1::bigint ELSE 0::bigint END,
    format('Débit %s, crédit %s', _d, _c);
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_close_checklist(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_close_checklist(text) TO authenticated;

-- ─── Justifier les exceptions non critiques d'une période ───
CREATE FUNCTION public.justify_gl_close_warnings(_period text, _justification text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _row public.gl_close_evidence;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'periods.close') THEN
    RAISE EXCEPTION 'Droit requis : clôturer une période (periods.close)' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(_justification), '') IS NULL THEN
    RAISE EXCEPTION 'Justification obligatoire' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.gl_close_evidence (tenant_id, period, kind, checklist, justification, created_by)
  SELECT _tenant, _period, 'justification', coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.seq), '[]'::jsonb), btrim(_justification), auth.uid()
    FROM public.gl_close_checklist(_period) c
  RETURNING * INTO _row;
  RETURN to_jsonb(_row);
END $$;
REVOKE EXECUTE ON FUNCTION public.justify_gl_close_warnings(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.justify_gl_close_warnings(text, text) TO authenticated;

-- ─── Contrôle à la clôture du grand livre ───
CREATE FUNCTION public.gl_period_close_gate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _checklist jsonb;
  _strict boolean;
  _blocking text; _warnings text;
  _justification public.gl_close_evidence;
BEGIN
  IF NEW.module <> 'GL' OR NEW.status <> 'closed' OR (TG_OP = 'UPDATE' AND OLD.status = 'closed') THEN RETURN NEW; END IF;
  -- Chemins système (migration, maintenance) : pas d'utilisateur de la société, pas de cockpit.
  IF public.get_user_tenant_id(auth.uid()) IS DISTINCT FROM NEW.tenant_id THEN RETURN NEW; END IF;
  -- L'upsert de fiscal_period_set déclenche BEFORE INSERT puis, en cas de conflit, BEFORE UPDATE :
  -- la ligne existe déjà, c'est le déclenchement UPDATE (avec l'ancien statut) qui contrôle.
  IF TG_OP = 'INSERT' AND EXISTS (SELECT 1 FROM public.period_locks l WHERE l.tenant_id = NEW.tenant_id
       AND l.period = NEW.period AND l.module = NEW.module) THEN RETURN NEW; END IF;

  SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.seq), '[]'::jsonb),
         string_agg(c.label, ' ; ' ORDER BY c.seq) FILTER (WHERE c.blocking),
         string_agg(c.label, ' ; ' ORDER BY c.seq) FILTER (WHERE c.status = 'warning' OR (c.status = 'fail' AND NOT c.blocking))
    INTO _checklist, _blocking, _warnings
    FROM public.gl_close_checklist(NEW.period) c;
  _strict := (public.gl_control_setting()).close_checklist_blocking;

  IF _strict THEN
    IF _blocking IS NOT NULL THEN
      RAISE EXCEPTION 'Clôture de % refusée : %', NEW.period, _blocking USING ERRCODE = 'QG046';
    END IF;
    IF _warnings IS NOT NULL THEN
      SELECT * INTO _justification FROM public.gl_close_evidence j
       WHERE j.tenant_id = NEW.tenant_id AND j.period = NEW.period AND j.kind = 'justification'
         AND NOT EXISTS (SELECT 1 FROM public.gl_close_evidence c WHERE c.justification_id = j.id)
       ORDER BY j.created_at DESC LIMIT 1;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Exceptions à justifier avant de clôturer % : %', NEW.period, _warnings USING ERRCODE = 'QG046';
      END IF;
    END IF;
  END IF;

  INSERT INTO public.gl_close_evidence (tenant_id, period, kind, checklist, justification, justification_id, created_by)
  VALUES (NEW.tenant_id, NEW.period, 'closing', _checklist, _justification.justification, _justification.id, auth.uid());
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.gl_period_close_gate() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_gl_period_close_gate
  BEFORE INSERT OR UPDATE OF status ON public.period_locks
  FOR EACH ROW EXECUTE FUNCTION public.gl_period_close_gate();

SELECT public.install_tenant_isolation_triggers();
