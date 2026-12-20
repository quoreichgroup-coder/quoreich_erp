-- V363 — Grand livre, lot GL-4 (D-GL-SF-001 §13 Rapprochement, test T15 ; audit docs/audit-erp/48, G-05).
--
-- Lettrage manuel, partiel et délettrage tracé (SAP F-44 / F-32 « clearing » et « reset cleared items »,
-- Sage 300 / Sage 100 lettrage avec code minuscule pour le partiel). Avant V363 seul le 411 était lettré,
-- automatiquement, à l'encaissement complet d'une facture (V49) ; rien pour 401, avances, comptes d'attente.
--
-- Réutilisé : journal_lines.lettering_code (V49), la suite de codes de la société (ar_lettering_counters,
-- lettering_code_of : un code n'est jamais attribué deux fois, lettrage automatique compris), et la règle
-- « compte à postes ouverts » de V165 (attribut reconcilable du compte, ou rôle de comptabilisation open_items
-- de la société ou d'un jeu de comptes). Décision D5 par défaut : tous les comptes lettrables, pas seulement 401.
--
-- Historique : un groupe n'est jamais supprimé. gl_letterings garde la date de lettrage (date de la dernière
-- ligne) et la date de fin (délettrage ou absorption par un groupe plus large) ; gl_lettering_lines garde la
-- composition. La situation d'un compte à une date passée est donc exacte (gl_open_items).
-- Lettrage complet = code en majuscules ; partiel = code en minuscules, résidu = débit − crédit du groupe.

-- ─── Droit du catalogue ───
INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('accounting.lettering', 'accounting', 'lettering', 'Lettrer et délettrer les comptes à postes ouverts');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code) VALUES
  ('admin', 'accounting.lettering'), ('accountant', 'accounting.lettering')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT r.id, 'accounting.lettering' FROM public.erp_roles r WHERE r.is_system AND r.code IN ('admin', 'accountant')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

-- ─── Groupes de lettrage et leur composition ───
CREATE TABLE public.gl_letterings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.gl_accounts(id),
  code text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('full', 'partial')),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual')),
  lettered_on date NOT NULL,
  debit_total numeric(18, 2) NOT NULL DEFAULT 0,
  credit_total numeric(18, 2) NOT NULL DEFAULT 0,
  residual numeric(18, 2) GENERATED ALWAYS AS (debit_total - credit_total) STORED,
  note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  ended_on date,
  end_reason text CHECK (end_reason IN ('cancelled', 'merged')),
  merged_into uuid REFERENCES public.gl_letterings(id),
  cancel_reason text,
  cancelled_by uuid,
  cancelled_at timestamptz,
  CONSTRAINT gl_letterings_tenant_code_key UNIQUE (tenant_id, code),
  CONSTRAINT gl_letterings_end_check CHECK ((ended_on IS NULL) = (end_reason IS NULL))
);
CREATE INDEX gl_letterings_account ON public.gl_letterings (account_id, lettered_on);
COMMENT ON TABLE public.gl_letterings IS
  'Groupes de lettrage manuel (V363) : jamais supprimés ; ended_on = délettrage ou absorption, pour la situation à date.';

CREATE TABLE public.gl_lettering_lines (
  lettering_id uuid NOT NULL REFERENCES public.gl_letterings(id) ON DELETE CASCADE,
  line_id uuid NOT NULL REFERENCES public.journal_lines(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  PRIMARY KEY (lettering_id, line_id)
);
CREATE INDEX gl_lettering_lines_line ON public.gl_lettering_lines (line_id);

ALTER TABLE public.gl_letterings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gl_lettering_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_letterings FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Lecture société" ON public.gl_lettering_lines FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.gl_letterings, public.gl_lettering_lines FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.gl_letterings, public.gl_lettering_lines TO authenticated;

DO $company_module_policies$
DECLARE _table text;
BEGIN
  FOREACH _table IN ARRAY ARRAY['gl_letterings', 'gl_lettering_lines'] LOOP
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''GL''))) WITH CHECK ((SELECT public.company_module_active(''GL'')))', _table);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''GL'')))', _table);
  END LOOP;
END $company_module_policies$;

-- ─── Comptes lettrables de la société de l'appelant (règle de V165) ───
CREATE FUNCTION public.gl_account_letterable(_account_id uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.gl_accounts a
     WHERE a.id = _account_id AND a.tenant_id = public.get_user_tenant_id(auth.uid())
       AND (a.reconcilable
            OR a.id IN (SELECT p.gl_account_id FROM public.tenant_posting_accounts p JOIN public.posting_roles r ON r.code = p.role_code
                         WHERE p.tenant_id = a.tenant_id AND r.open_items
                        UNION SELECT p.gl_account_id FROM public.posting_account_set_lines p JOIN public.posting_roles r ON r.code = p.role_code
                         WHERE p.tenant_id = a.tenant_id AND r.open_items)))
$$;
REVOKE EXECUTE ON FUNCTION public.gl_account_letterable(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_account_letterable(uuid) TO authenticated;

CREATE FUNCTION public.gl_letterable_accounts()
RETURNS TABLE (id uuid, code text, name text, normal_balance text)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT a.id, a.code, a.name, a.normal_balance FROM public.gl_accounts a
   WHERE a.tenant_id = public.get_user_tenant_id(auth.uid()) AND a.is_active AND NOT a.is_header
     AND public.gl_account_letterable(a.id)
   ORDER BY a.code
$$;
REVOKE EXECUTE ON FUNCTION public.gl_letterable_accounts() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_letterable_accounts() TO authenticated;

-- ─── Lettrer : complet si débit = crédit, sinon partiel ───
CREATE FUNCTION public.letter_gl_lines(_line_ids uuid[], _note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _ids uuid[];
  _found integer; _accounts integer; _account uuid;
  _debit numeric; _credit numeric; _date date;
  _bad text;
  _n integer; _code text; _kind text;
  _row public.gl_letterings;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.lettering') THEN
    RAISE EXCEPTION 'Droit requis : lettrer (accounting.lettering)' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(DISTINCT x) INTO _ids FROM unnest(_line_ids) x WHERE x IS NOT NULL;
  IF coalesce(cardinality(_ids), 0) < 2 THEN
    RAISE EXCEPTION 'Choisissez au moins deux lignes à lettrer' USING ERRCODE = 'QG045';
  END IF;
  PERFORM 1 FROM public.journal_lines WHERE id = ANY(_ids) FOR UPDATE;
  SELECT count(*), count(DISTINCT l.account_id), min(l.account_id::text)::uuid,
         coalesce(sum(l.debit), 0), coalesce(sum(l.credit), 0), max(e.entry_date)
    INTO _found, _accounts, _account, _debit, _credit, _date
    FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
   WHERE l.id = ANY(_ids) AND e.tenant_id = _tenant AND e.status = 'posted';
  IF _found <> cardinality(_ids) THEN
    RAISE EXCEPTION 'Lignes introuvables dans votre société ou écriture non comptabilisée' USING ERRCODE = 'QG045';
  END IF;
  IF _accounts <> 1 THEN
    RAISE EXCEPTION 'Un lettrage porte sur un seul compte' USING ERRCODE = 'QG045';
  END IF;
  IF NOT public.gl_account_letterable(_account) THEN
    RAISE EXCEPTION 'Compte non lettrable : cochez « Lettrable » dans la fiche du compte' USING ERRCODE = 'QG045';
  END IF;
  IF _debit = 0 OR _credit = 0 THEN
    RAISE EXCEPTION 'Un lettrage rapproche au moins un débit et un crédit' USING ERRCODE = 'QG045';
  END IF;
  -- Une ligne déjà lettrée n'entre que si elle appartient à un lettrage partiel manuel repris en entier.
  SELECT string_agg(DISTINCT l.lettering_code, ', ') INTO _bad
    FROM public.journal_lines l
   WHERE l.id = ANY(_ids) AND l.lettering_code IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.gl_letterings g
        WHERE g.tenant_id = _tenant AND g.code = l.lettering_code AND g.kind = 'partial' AND g.ended_on IS NULL
          AND NOT EXISTS (SELECT 1 FROM public.gl_lettering_lines m WHERE m.lettering_id = g.id AND NOT (m.line_id = ANY(_ids))));
  IF _bad IS NOT NULL THEN
    RAISE EXCEPTION 'Lignes déjà lettrées (%) : délettrez d''abord, ou reprenez toutes les lignes du lettrage partiel', _bad
      USING ERRCODE = 'QG045';
  END IF;

  INSERT INTO public.ar_lettering_counters (tenant_id) VALUES (_tenant) ON CONFLICT DO NOTHING;
  UPDATE public.ar_lettering_counters SET next_number = next_number + 1 WHERE tenant_id = _tenant RETURNING next_number - 1 INTO _n;
  _kind := CASE WHEN _debit = _credit THEN 'full' ELSE 'partial' END;
  _code := CASE WHEN _kind = 'full' THEN public.lettering_code_of(_n) ELSE lower(public.lettering_code_of(_n)) END;

  INSERT INTO public.gl_letterings (tenant_id, account_id, code, kind, lettered_on, debit_total, credit_total, note, created_by)
  VALUES (_tenant, _account, _code, _kind, _date, _debit, _credit, nullif(btrim(_note), ''), auth.uid())
  RETURNING * INTO _row;
  -- Lettrages partiels absorbés : terminés à la date du nouveau groupe, composition gardée.
  UPDATE public.gl_letterings g SET ended_on = _date, end_reason = 'merged', merged_into = _row.id
    FROM public.journal_lines l
   WHERE l.id = ANY(_ids) AND g.tenant_id = _tenant AND g.code = l.lettering_code AND g.ended_on IS NULL AND g.id <> _row.id;
  INSERT INTO public.gl_lettering_lines (lettering_id, line_id, tenant_id) SELECT _row.id, x, _tenant FROM unnest(_ids) x;
  UPDATE public.journal_lines SET lettering_code = _code WHERE id = ANY(_ids);
  RETURN to_jsonb(_row);
END $$;
REVOKE EXECUTE ON FUNCTION public.letter_gl_lines(uuid[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.letter_gl_lines(uuid[], text) TO authenticated;

-- ─── Délettrer : motif obligatoire, groupe conservé ───
CREATE FUNCTION public.unletter_gl(_lettering_id uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _row public.gl_letterings;
BEGIN
  PERFORM public.require_company_module('GL');
  IF auth.uid() IS NULL OR _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'accounting.lettering') THEN
    RAISE EXCEPTION 'Droit requis : délettrer (accounting.lettering)' USING ERRCODE = '42501';
  END IF;
  IF nullif(btrim(_reason), '') IS NULL THEN
    RAISE EXCEPTION 'Motif du délettrage obligatoire' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO _row FROM public.gl_letterings WHERE id = _lettering_id AND tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lettrage introuvable dans votre société' USING ERRCODE = '42501'; END IF;
  IF _row.ended_on IS NOT NULL THEN
    RAISE EXCEPTION 'Lettrage % déjà délettré ou repris dans un autre groupe', _row.code USING ERRCODE = 'QG045';
  END IF;
  UPDATE public.gl_letterings
     SET ended_on = current_date, end_reason = 'cancelled', cancel_reason = btrim(_reason), cancelled_by = auth.uid(), cancelled_at = now()
   WHERE id = _row.id RETURNING * INTO _row;
  UPDATE public.journal_lines SET lettering_code = NULL
   WHERE lettering_code = _row.code AND id IN (SELECT line_id FROM public.gl_lettering_lines WHERE lettering_id = _row.id);
  RETURN to_jsonb(_row);
END $$;
REVOKE EXECUTE ON FUNCTION public.unletter_gl(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unletter_gl(uuid, text) TO authenticated;

-- ─── Situation d'un compte à une date : lignes non soldées, avec leur groupe partiel éventuel ───
CREATE FUNCTION public.gl_open_items(_account_id uuid, _as_of date DEFAULT current_date)
RETURNS TABLE (line_id uuid, entry_id uuid, piece_number text, entry_date date, description text, debit numeric, credit numeric,
               lettering_id uuid, lettering_code text, lettering_kind text, group_residual numeric)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH lines AS (
    SELECT l.id, l.entry_id, e.piece_number, e.entry_date, coalesce(l.description, e.description) AS description,
           l.debit, l.credit, l.lettering_code
      FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
     WHERE l.account_id = _account_id AND e.tenant_id = public.get_user_tenant_id(auth.uid())
       AND e.status IN ('posted', 'reversed') AND e.entry_date <= _as_of
  ), in_force AS (
    SELECT m.line_id, g.id, g.code, g.kind, g.residual
      FROM public.gl_letterings g JOIN public.gl_lettering_lines m ON m.lettering_id = g.id
     WHERE g.account_id = _account_id AND g.lettered_on <= _as_of AND (g.ended_on IS NULL OR g.ended_on > _as_of)
  )
  SELECT s.id, s.entry_id, s.piece_number, s.entry_date, s.description, s.debit, s.credit, f.id, f.code, f.kind, f.residual
    FROM lines s LEFT JOIN in_force f ON f.line_id = s.id
   WHERE coalesce(f.kind, '') <> 'full'
     -- Lettrage automatique des factures clients (V49) : soldé depuis sa date de lettrage.
     AND NOT EXISTS (SELECT 1 FROM public.ar_letterings a
                      WHERE f.id IS NULL AND s.lettering_code IS NOT NULL AND a.code = s.lettering_code AND a.gl_lettered
                        AND a.tenant_id = public.get_user_tenant_id(auth.uid()) AND a.lettered_at::date <= _as_of)
   ORDER BY s.entry_date, s.piece_number, s.id
$$;
REVOKE EXECUTE ON FUNCTION public.gl_open_items(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_open_items(uuid, date) TO authenticated;

-- ─── Propositions (Automation First) : un débit et un crédit non lettrés de même montant, les plus anciens d'abord ───
CREATE FUNCTION public.gl_lettering_proposals(_account_id uuid)
RETURNS TABLE (debit_line_id uuid, credit_line_id uuid, amount numeric, debit_date date, credit_date date,
               debit_piece text, credit_piece text, debit_label text, credit_label text)
LANGUAGE sql STABLE SET search_path = public AS $$
  WITH open_lines AS (
    SELECT l.id, l.debit, l.credit, e.entry_date, e.piece_number, coalesce(l.description, e.description) AS label
      FROM public.journal_lines l JOIN public.journal_entries e ON e.id = l.entry_id
     WHERE l.account_id = _account_id AND l.lettering_code IS NULL AND e.status = 'posted'
       AND e.tenant_id = public.get_user_tenant_id(auth.uid())
  ), d AS (
    SELECT *, row_number() OVER (PARTITION BY debit ORDER BY entry_date, id) AS k FROM open_lines WHERE debit > 0 AND credit = 0
  ), c AS (
    SELECT *, row_number() OVER (PARTITION BY credit ORDER BY entry_date, id) AS k FROM open_lines WHERE credit > 0 AND debit = 0
  )
  SELECT d.id, c.id, d.debit, d.entry_date, c.entry_date, d.piece_number, c.piece_number, d.label, c.label
    FROM d JOIN c ON c.credit = d.debit AND c.k = d.k
   ORDER BY least(d.entry_date, c.entry_date), d.debit
$$;
REVOKE EXECUTE ON FUNCTION public.gl_lettering_proposals(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gl_lettering_proposals(uuid) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
