-- Lot GL-6 (audit 48, G-10) : journaux paramétrables par société.
--
-- Avant V366 le journal d'une écriture venait d'une table de référence globale (VT, AC, BQ, PA, OD) et d'une
-- correspondance origine → journal figée dans journal_for_source. Une société ne pouvait ni créer un journal
-- (caisse, banque secondaire, OD de clôture…) ni y orienter une origine.
--
--   - tenant_journals : journaux propres à la société, en plus des journaux de référence (code distinct de
--     ceux-ci), actifs ou non ; un journal utilisé n'est jamais supprimé, il se désactive.
--   - gl_journal_source_rules : origine → journal, par société. Sans règle, la correspondance de référence
--     s'applique : le comportement existant est inchangé.
--   - Numérotation et lots par journal sans changement (next_piece_number, period_batch) : un nouveau journal
--     a sa propre suite ODM-2043-000001 et ses lots LOT-ODM-2043-01.
--   - Les clés étrangères vers accounting_journals sont remplacées par un contrôle « journal de la société ».
--   - Droit réutilisé : accounting.chart_admin (structure comptable), aucun nouveau code au catalogue.
-- Refus : QG048.

CREATE TABLE public.tenant_journals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (code ~ '^[A-Z][A-Z0-9]{1,5}$'),
  label text NOT NULL CHECK (btrim(label) <> ''),
  kind text NOT NULL CHECK (kind IN ('sales', 'purchases', 'bank', 'cash', 'payroll', 'misc')),
  active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 100,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, code)
);

CREATE TABLE public.gl_journal_source_rules (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  source text NOT NULL,
  journal_code text NOT NULL,
  created_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, source)
);

-- Journal connu de la société : référence ou journal propre (actif ou non : l'historique reste valide).
CREATE FUNCTION public.company_journal_exists(_tenant uuid, _code text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.accounting_journals WHERE code = _code)
      OR EXISTS (SELECT 1 FROM public.tenant_journals WHERE tenant_id = _tenant AND code = _code)
$$;
REVOKE EXECUTE ON FUNCTION public.company_journal_exists(uuid, text) FROM PUBLIC, anon, authenticated;

-- Origines qui produisent des écritures : celles des modules (gl_transfer_sources) et celles du grand livre.
CREATE FUNCTION public.gl_known_source(_source text) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT _source IN ('manual', 'reversal', 'reclassification', 'opening_balance', 'year_end_result')
      OR EXISTS (SELECT 1 FROM public.gl_transfer_sources WHERE source = _source)
$$;

-- Journal d'une origine pour une société : sa règle (journal actif), sinon la correspondance de référence.
CREATE FUNCTION public.journal_for_source(_tenant uuid, _source text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(
    (SELECT r.journal_code FROM public.gl_journal_source_rules r
       LEFT JOIN public.tenant_journals t ON t.tenant_id = r.tenant_id AND t.code = r.journal_code
      WHERE r.tenant_id = _tenant AND r.source = _source
        AND (t.active OR EXISTS (SELECT 1 FROM public.accounting_journals a WHERE a.code = r.journal_code))),
    public.journal_for_source(_source))
$$;
REVOKE EXECUTE ON FUNCTION public.journal_for_source(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assign_journal_batch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || NEW.tenant_id::text, 0));
  NEW.journal_code := public.journal_for_source(NEW.tenant_id, NEW.source);
  NEW.batch_id := public.period_batch(NEW.tenant_id, NEW.journal_code, NEW.entry_date);
  -- Écriture d'un module transféré à la demande : numéro provisoire, le définitif est attribué au transfert
  -- dans l'ordre chronologique (pas de trou). La fonction de transfert numérote ses propres écritures.
  IF current_setting('qerp.gl_transfer', true) IS DISTINCT FROM 'on' AND public.gl_transfer_deferred(NEW.tenant_id, NEW.source) THEN
    NEW.piece_number := 'ATT-' || NEW.journal_code || '-' || upper(substr(replace(NEW.id::text, '-', ''), 1, 12));
  ELSE
    NEW.piece_number := public.next_piece_number(NEW.tenant_id, NEW.journal_code, NEW.entry_date);
  END IF;
  RETURN NEW;
END $$;

-- Les clés étrangères vers le référentiel global ne connaissent pas les journaux des sociétés.
ALTER TABLE public.journal_batches DROP CONSTRAINT journal_batches_journal_code_fkey;
ALTER TABLE public.journal_piece_counters DROP CONSTRAINT journal_piece_counters_journal_code_fkey;
ALTER TABLE public.journal_entries DROP CONSTRAINT journal_entries_journal_code_fkey;

-- SECURITY DEFINER : le contrôle lit les journaux de la société quel que soit l'appelant (déclencheur seulement).
CREATE FUNCTION public.check_company_journal_code() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.journal_code IS NOT NULL AND NOT public.company_journal_exists(NEW.tenant_id, NEW.journal_code) THEN
    RAISE EXCEPTION 'Journal % inconnu de la société.', NEW.journal_code USING ERRCODE = 'QG048';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.check_company_journal_code() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_check_company_journal_code BEFORE INSERT OR UPDATE OF journal_code ON public.journal_batches
  FOR EACH ROW EXECUTE FUNCTION public.check_company_journal_code();
CREATE TRIGGER trg_check_company_journal_code BEFORE INSERT OR UPDATE OF journal_code ON public.journal_piece_counters
  FOR EACH ROW EXECUTE FUNCTION public.check_company_journal_code();
-- Sur les écritures, le contrôle passe après assign_journal_batch (ordre alphabétique des déclencheurs).
CREATE TRIGGER trg_zy_check_company_journal_code BEFORE INSERT OR UPDATE OF journal_code ON public.journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.check_company_journal_code();

-- Journaux de la société : code distinct des journaux de référence ; un journal vers lequel une règle oriente
-- reste actif ; un journal utilisé (écritures, lots, compteurs) ne se supprime pas.
CREATE FUNCTION public.guard_tenant_journal() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE _row public.tenant_journals%ROWTYPE := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
BEGIN
  IF TG_OP <> 'INSERT' AND (NEW IS NULL OR NEW.code <> OLD.code OR NEW.tenant_id <> OLD.tenant_id) THEN
    IF EXISTS (SELECT 1 FROM public.gl_journal_source_rules WHERE tenant_id = OLD.tenant_id AND journal_code = OLD.code)
       OR EXISTS (SELECT 1 FROM public.journal_entries WHERE tenant_id = OLD.tenant_id AND journal_code = OLD.code)
       OR EXISTS (SELECT 1 FROM public.journal_batches WHERE tenant_id = OLD.tenant_id AND journal_code = OLD.code) THEN
      RAISE EXCEPTION 'Le journal % est utilisé : désactivez-le au lieu de le supprimer ou de le renommer.', OLD.code USING ERRCODE = 'QG048';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF EXISTS (SELECT 1 FROM public.accounting_journals WHERE code = NEW.code) THEN
    RAISE EXCEPTION 'Le code % est celui d''un journal de référence : choisissez un autre code.', NEW.code USING ERRCODE = 'QG048';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.active AND NOT NEW.active
     AND EXISTS (SELECT 1 FROM public.gl_journal_source_rules WHERE tenant_id = NEW.tenant_id AND journal_code = NEW.code) THEN
    RAISE EXCEPTION 'Des origines sont orientées vers le journal % : modifiez ces règles avant de le désactiver.', NEW.code USING ERRCODE = 'QG048';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_tenant_journal BEFORE INSERT OR UPDATE OR DELETE ON public.tenant_journals
  FOR EACH ROW EXECUTE FUNCTION public.guard_tenant_journal();

CREATE FUNCTION public.guard_gl_journal_source_rule() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NOT public.gl_known_source(NEW.source) THEN
    RAISE EXCEPTION 'Origine d''écriture inconnue : %.', NEW.source USING ERRCODE = 'QG048';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.accounting_journals WHERE code = NEW.journal_code)
     AND NOT EXISTS (SELECT 1 FROM public.tenant_journals WHERE tenant_id = NEW.tenant_id AND code = NEW.journal_code AND active) THEN
    RAISE EXCEPTION 'Journal % inconnu ou inactif dans la société.', NEW.journal_code USING ERRCODE = 'QG048';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_gl_journal_source_rule BEFORE INSERT OR UPDATE ON public.gl_journal_source_rules
  FOR EACH ROW EXECUTE FUNCTION public.guard_gl_journal_source_rule();

ALTER TABLE public.tenant_journals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gl_journal_source_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.tenant_journals FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Journaux : droit accounting.chart_admin" ON public.tenant_journals FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'accounting.chart_admin'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'accounting.chart_admin'));
CREATE POLICY "Lecture société" ON public.gl_journal_source_rules FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Règles : droit accounting.chart_admin" ON public.gl_journal_source_rules FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'accounting.chart_admin'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'accounting.chart_admin'));

DO $$
DECLARE _t text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['tenant_journals', 'gl_journal_source_rules'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''GL'')))', _t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''GL''))) WITH CHECK ((SELECT public.company_module_active(''GL'')))', _t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _t);
  END LOOP;
END $$;

-- Journaux visibles par la société : référence + journaux propres, avec l'origine de chacun.
CREATE VIEW public.company_journals WITH (security_invoker = true) AS
SELECT a.code, a.label, NULL::text AS kind, a.sort_order, true AS is_reference, true AS active
  FROM public.accounting_journals a
UNION ALL
SELECT t.code, t.label, t.kind, t.sort_order, false, t.active
  FROM public.tenant_journals t
 WHERE t.tenant_id = public.get_user_tenant_id(auth.uid());
GRANT SELECT ON public.company_journals TO authenticated;

-- Origines d'écriture avec leur journal de référence et la règle de la société (écran de paramétrage).
CREATE VIEW public.gl_journal_source_map WITH (security_invoker = true) AS
SELECT s.source, COALESCE(m.label, 'Grand livre') AS module_label, COALESCE(m.sort_order, 0) AS sort_order,
       public.journal_for_source(s.source) AS default_journal, r.journal_code AS rule_journal
  FROM (SELECT source, module_code FROM public.gl_transfer_sources
        UNION ALL SELECT unnest(ARRAY['manual', 'reversal', 'reclassification', 'opening_balance', 'year_end_result']), NULL) s
  LEFT JOIN public.gl_transfer_modules m ON m.code = s.module_code
  LEFT JOIN public.gl_journal_source_rules r ON r.source = s.source AND r.tenant_id = public.get_user_tenant_id(auth.uid());
GRANT SELECT ON public.gl_journal_source_map TO authenticated;

-- Le libellé d'un lot vient du journal de référence ou du journal de la société.
CREATE OR REPLACE VIEW public.journal_batch_summary WITH (security_invoker = true) AS
SELECT b.id, b.tenant_id, b.batch_number, b.journal_code, COALESCE(j.label, tj.label) AS journal_label, b.period,
       count(DISTINCT e.id) AS entry_count,
       COALESCE(sum(l.debit), 0) AS total_debit,
       COALESCE(sum(l.credit), 0) AS total_credit,
       min(e.piece_number) AS first_piece,
       max(e.piece_number) AS last_piece,
       CASE WHEN EXISTS (SELECT 1 FROM public.period_locks pl WHERE pl.tenant_id = b.tenant_id AND pl.period = b.period
                           AND pl.module = 'GL' AND pl.status = 'closed') THEN 'closed' ELSE 'open' END AS status,
       b.created_at
  FROM public.journal_batches b
  LEFT JOIN public.accounting_journals j ON j.code = b.journal_code
  LEFT JOIN public.tenant_journals tj ON tj.tenant_id = b.tenant_id AND tj.code = b.journal_code
  LEFT JOIN public.journal_entries e ON e.batch_id = b.id AND e.status IN ('posted', 'reversed')
  LEFT JOIN public.journal_lines l ON l.entry_id = e.id
 GROUP BY b.id, j.label, tj.label;

SELECT public.install_tenant_isolation_triggers();
