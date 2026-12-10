-- V176 — Trésorerie : règles d'affectation des lignes de relevé, préconfigurées et modifiables.
-- Objectif : ne plus choisir à la main le compte de chaque frais, agio ou intérêt que seule la banque connaît.
-- Une règle = mots-clés (séparés par « | ») cherchés dans le libellé et la référence de la ligne, sens (entrée, sortie
-- ou les deux), compte général de contrepartie et libellé d'écriture. Des règles par défaut sont fournies par
-- référentiel comptable (données de référence, non validées par un expert-comptable : modifiables et désactivables) ;
-- elles sont installées une seule fois par société, sur les comptes de SON plan. La comptabilisation passe toujours
-- par post_statement_line (droits, périodes, analytique et journal BQ inchangés). Rien n'est imposé : désactiver ou
-- supprimer une règle suffit, et la comptabilisation automatique à l'import est désactivée par défaut.

CREATE TABLE public.bank_statement_rule_defaults (
  framework_code text NOT NULL REFERENCES public.accounting_frameworks(code),
  keywords text NOT NULL CHECK (btrim(keywords) <> ''),
  direction text NOT NULL CHECK (direction IN ('in', 'out', 'any')),
  account_code text NOT NULL CHECK (account_code ~ '^[0-9]+$'),
  label text NOT NULL CHECK (btrim(label) <> ''),
  priority integer NOT NULL,
  PRIMARY KEY (framework_code, account_code, direction)
);
COMMENT ON TABLE public.bank_statement_rule_defaults IS
  'Règles d''affectation proposées par référentiel ; comptes à confirmer par l''expert-comptable de la société.';
ALTER TABLE public.bank_statement_rule_defaults ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture" ON public.bank_statement_rule_defaults FOR SELECT TO authenticated USING (true);
CREATE POLICY company_module_read ON public.bank_statement_rule_defaults AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_insert ON public.bank_statement_rule_defaults AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_update ON public.bank_statement_rule_defaults AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.company_module_active('Treasury'))) WITH CHECK ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_delete ON public.bank_statement_rule_defaults AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.company_module_active('Treasury')));
REVOKE ALL ON public.bank_statement_rule_defaults FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.bank_statement_rule_defaults TO authenticated;

INSERT INTO public.bank_statement_rule_defaults (framework_code, keywords, direction, account_code, label, priority) VALUES
  ('SYSCOHADA_REVISE', 'AGIOS|INTERETS DEBITEURS|INT. DEBITEURS|INT DEB|INTERETS SUR DECOUVERT', 'out', '671', 'Agios et intérêts débiteurs', 10),
  ('SYSCOHADA_REVISE', 'INTERETS CREDITEURS|INT. CREDITEURS|INT CRED|REMUNERATION DU COMPTE', 'in', '771', 'Intérêts créditeurs', 10),
  ('SYSCOHADA_REVISE', 'FRAIS|COMMISSION|COMM.|TENUE DE COMPTE|TENUE CPTE|TAF|CHARGES BANCAIRES|COTISATION CARTE|ABONNEMENT', 'out', '631', 'Frais bancaires', 20),
  ('PCG_FR', 'AGIOS|INTERETS DEBITEURS|INT. DEBITEURS|INT DEB|INTERETS SUR DECOUVERT', 'out', '661', 'Agios et intérêts débiteurs', 10),
  ('PCG_FR', 'INTERETS CREDITEURS|INT. CREDITEURS|INT CRED|REMUNERATION DU COMPTE', 'in', '768', 'Intérêts créditeurs', 10),
  ('PCG_FR', 'FRAIS|COMMISSION|COMM.|TENUE DE COMPTE|TENUE CPTE|CHARGES BANCAIRES|COTISATION CARTE|ABONNEMENT', 'out', '627', 'Frais bancaires', 20);

CREATE TABLE public.bank_statement_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  keywords text NOT NULL CHECK (btrim(keywords) <> '' AND char_length(keywords) <= 300),
  direction text NOT NULL DEFAULT 'any' CHECK (direction IN ('in', 'out', 'any')),
  gl_account_id uuid NOT NULL,
  label text CHECK (char_length(label) <= 200),
  priority integer NOT NULL DEFAULT 100 CHECK (priority BETWEEN 0 AND 1000),
  is_active boolean NOT NULL DEFAULT true,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('preset', 'manual')),
  created_by uuid DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Un compte de la société elle-même (isolation stricte).
  FOREIGN KEY (gl_account_id, tenant_id) REFERENCES public.gl_accounts(id, tenant_id)
);
CREATE INDEX bank_statement_rules_tenant_idx ON public.bank_statement_rules (tenant_id, priority);
ALTER TABLE public.bank_statement_rules ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.bank_statement_rules FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Paramétrage habilité" ON public.bank_statement_rules FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'treasury.settings'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'treasury.settings'));
-- Activation du module (même règle que les autres tables de trésorerie, V161 / V163).
CREATE POLICY company_module_read ON public.bank_statement_rules AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_insert ON public.bank_statement_rules AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_update ON public.bank_statement_rules AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.company_module_active('Treasury'))) WITH CHECK ((SELECT public.company_module_active('Treasury')));
CREATE POLICY company_module_delete ON public.bank_statement_rules AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.company_module_active('Treasury')));
REVOKE ALL ON public.bank_statement_rules FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.bank_statement_rules TO authenticated;

-- La contrepartie doit pouvoir recevoir une écriture saisie : compte actif, de détail, non bloqué.
CREATE FUNCTION public.guard_bank_statement_rule() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.gl_accounts g WHERE g.id = NEW.gl_account_id AND g.tenant_id = NEW.tenant_id
                 AND g.is_active AND NOT coalesce(g.is_header, false) AND g.posting_mode = 'manual') THEN
    RAISE EXCEPTION 'Compte de contrepartie inutilisable : il doit être actif, de détail et ouvert à la saisie'
      USING ERRCODE = 'QG023';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_bank_statement_rule BEFORE INSERT OR UPDATE ON public.bank_statement_rules
  FOR EACH ROW EXECUTE FUNCTION public.guard_bank_statement_rule();

ALTER TABLE public.treasury_settings
  ADD COLUMN auto_apply_statement_rules boolean NOT NULL DEFAULT false,
  ADD COLUMN statement_rules_seeded_at timestamptz;

-- Comparaison sans casse ni accents (les exports bancaires écrivent souvent en majuscules non accentuées).
CREATE FUNCTION public.bank_rule_text(_value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT translate(upper(coalesce(_value, '')), 'ÀÂÄÁÃÉÈÊËÍÎÏÔÖÓÕÙÛÜÚÇ', 'AAAAAEEEEIIIOOOOUUUUC')
$$;

-- Installe une fois les règles du référentiel de la société, sur les comptes de son plan (compte exact, sinon le
-- premier sous-compte de détail ouvert à la saisie). Une règle dont le compte manque n'est pas installée.
CREATE FUNCTION public.ensure_bank_statement_rules() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _actor uuid := auth.uid();
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _framework text;
  _count integer := 0;
BEGIN
  /* company_module_guard */ PERFORM public.require_company_module('Treasury');
  IF _actor IS NULL OR _tenant IS NULL OR NOT (public.has_permission(_actor, 'treasury.settings')
       OR public.has_permission(_actor, 'treasury.match') OR public.has_permission(_actor, 'treasury.create_txn')) THEN
    RAISE EXCEPTION 'Droit de trésorerie requis' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.treasury_settings s WHERE s.tenant_id = _tenant AND s.statement_rules_seeded_at IS NOT NULL) THEN
    RETURN 0;
  END IF;
  _framework := public.chart_framework(_tenant);
  INSERT INTO public.bank_statement_rules (tenant_id, keywords, direction, gl_account_id, label, priority, source, created_by)
  SELECT _tenant, d.keywords, d.direction, g.id, d.label, d.priority, 'preset', _actor
    FROM public.bank_statement_rule_defaults d
    CROSS JOIN LATERAL (
      SELECT a.id FROM public.gl_accounts a
       WHERE a.tenant_id = _tenant AND a.is_active AND NOT coalesce(a.is_header, false) AND a.posting_mode = 'manual'
         AND (a.code = d.account_code OR a.code LIKE d.account_code || '%')
       ORDER BY (a.code = d.account_code) DESC, length(a.code), a.code LIMIT 1) g
   WHERE d.framework_code = _framework;
  GET DIAGNOSTICS _count = ROW_COUNT;
  INSERT INTO public.treasury_settings (tenant_id, pivot_currency, statement_rules_seeded_at)
  SELECT _tenant, coalesce(t.currency, 'XOF'), now() FROM public.tenants t WHERE t.id = _tenant
  ON CONFLICT (tenant_id) DO UPDATE SET statement_rules_seeded_at = now(), updated_at = now();
  RETURN _count;
END $$;
REVOKE ALL ON FUNCTION public.ensure_bank_statement_rules() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ensure_bank_statement_rules() TO authenticated;

-- Lignes d'un relevé encore à rapprocher et reconnues par une règle active (la plus prioritaire). Lecture sous RLS.
CREATE FUNCTION public.bank_statement_rule_matches(_statement uuid)
RETURNS TABLE (line_id uuid, rule_id uuid, gl_account_id uuid, label text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT l.id, r.id, r.gl_account_id, coalesce(nullif(btrim(r.label), ''), l.description)
    FROM public.bank_statement_lines l
    CROSS JOIN LATERAL (
      SELECT x.id, x.gl_account_id, x.label FROM public.bank_statement_rules x
       WHERE x.tenant_id = l.tenant_id AND x.is_active
         AND (x.direction = 'any' OR (x.direction = 'in' AND l.amount > 0) OR (x.direction = 'out' AND l.amount < 0))
         AND EXISTS (SELECT 1 FROM unnest(string_to_array(x.keywords, '|')) k(word)
                      WHERE btrim(k.word) <> ''
                        AND strpos(public.bank_rule_text(coalesce(l.description, '') || ' ' || coalesce(l.reference, '')),
                                   public.bank_rule_text(btrim(k.word))) > 0)
       ORDER BY x.priority, x.created_at LIMIT 1) r
   WHERE l.statement_id = _statement AND l.matched_transaction_id IS NULL
   ORDER BY l.line_no
$$;

-- Comptabilise et rapproche toutes les lignes reconnues, une par une : une ligne refusée (période close, droit…)
-- n'empêche pas les autres et son motif est rendu.
CREATE FUNCTION public.apply_bank_statement_rules(_statement uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE
  _m record;
  _posted integer := 0;
  _failed jsonb := '[]'::jsonb;
BEGIN
  FOR _m IN SELECT * FROM public.bank_statement_rule_matches(_statement) LOOP
    BEGIN
      PERFORM public.post_statement_line(_m.line_id, _m.gl_account_id, _m.label);
      _posted := _posted + 1;
    EXCEPTION WHEN OTHERS THEN
      _failed := _failed || jsonb_build_object('line_id', _m.line_id, 'message', SQLERRM);
    END;
  END LOOP;
  RETURN jsonb_build_object('posted', _posted, 'failed', _failed);
END $$;
REVOKE ALL ON FUNCTION public.bank_statement_rule_matches(uuid), public.apply_bank_statement_rules(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bank_statement_rule_matches(uuid), public.apply_bank_statement_rules(uuid) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
