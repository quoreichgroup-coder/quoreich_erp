-- V162 — Passage des journaux auxiliaires au grand livre, paramétrable par module et par société.
--
-- Décision du propriétaire (28 nov. 2026, docs/audit-erp/35) : comme les options d'intégration de Sage 300,
-- chaque module choisit (1) le moment du transfert : à la validation de la pièce (défaut, comportement
-- inchangé, comme SAP et Odoo) ou à la demande (« Créer le lot ») ; (2) le lot : ajouter au lot de la période
-- ou ouvrir un nouveau lot à chaque transfert ; (3) le regroupement : aucun (défaut), par compte et période,
-- ou par compte, période et origine. Le regroupement ne fait jamais perdre le détail (table de liens) et ne
-- touche jamais une pièce qui mouvemente un compte à postes ouverts (clients, fournisseurs, avances, FNP…) :
-- le lettrage et l'exploration restent possibles.
--
-- Conception retenue par le propriétaire : « écriture en attente ». 24 traitements existants (lettrage,
-- annulation de règlements, de paie, acomptes, trésorerie, contrôles) lisent journal_entry_id dès la
-- validation ; l'écriture est donc créée à la validation, avec tous les contrôles d'une comptabilisation
-- (équilibre, analytique QG002, période ouverte QG003, comptes QG001 par les fonctions de comptabilisation),
-- puis placée au statut « pending » : hors grand livre. Tous les soldes, éditions, états et contrôles lisent
-- « posted » et « reversed » : une écriture en attente n'y apparaît pas.
--   • Numéro de pièce provisoire « ATT-<journal>-… » à la création ; numéro définitif et lot attribués au
--     transfert, dans l'ordre chronologique (date de pièce, puis création) : aucun trou.
--   • Une écriture en attente est figée comme une écriture comptabilisée (lignes comprises) ; seule la
--     fonction de transfert la fait évoluer (indicateur de session qerp.gl_transfer).
--   • Contre-passer une pièce dont l'écriture est encore en attente l'annule (« cancelled ») au lieu de
--     passer au grand livre une contre-passation antérieure à l'original.
--   • La clôture d'une période GL est refusée tant qu'elle contient des écritures en attente ; revenir au
--     transfert à la validation est refusé tant qu'un module a des écritures en attente.
--   • gl_transfer_preview simule le transfert (comme la simulation de la comptabilisation de la paie SAP)
--     avant create_gl_batch.
-- QG040 = refus du passage au grand livre.

-- ─── 1. Référentiel : modules et origines ───
CREATE TABLE public.gl_transfer_modules (
  code text PRIMARY KEY CHECK (code ~ '^[A-Z]{2,12}$'),
  label text NOT NULL,
  sort_order integer NOT NULL DEFAULT 0
);
INSERT INTO public.gl_transfer_modules (code, label, sort_order) VALUES
  ('AR', 'Comptes clients', 10), ('AP', 'Comptes fournisseurs', 20), ('PURCHASING', 'Approvisionnement', 30),
  ('INVENTORY', 'Stocks', 40), ('TREASURY', 'Trésorerie', 50), ('EXPENSES', 'Notes de frais', 60),
  ('PAYROLL', 'Paie', 70), ('ASSETS', 'Immobilisations', 80);

-- Origine (journal_entries.source) → module. Une origine absente (saisie manuelle, contre-passation,
-- reclassement, détermination du résultat, réévaluation des devises) passe toujours à la validation.
CREATE TABLE public.gl_transfer_sources (
  source text PRIMARY KEY,
  module_code text NOT NULL REFERENCES public.gl_transfer_modules(code)
);
INSERT INTO public.gl_transfer_sources (source, module_code) VALUES
  ('ar_invoice', 'AR'), ('ar_credit_note', 'AR'), ('ar_receipt', 'AR'), ('ar_advance', 'AR'),
  ('ar_advance_application', 'AR'), ('ar_refund', 'AR'),
  ('ap_invoice', 'AP'), ('ap_credit_note', 'AP'), ('ap_payment', 'AP'), ('ap_advance', 'AP'), ('ap_advance_application', 'AP'),
  ('goods_receipt', 'PURCHASING'), ('grni_return', 'PURCHASING'), ('landed_cost', 'PURCHASING'),
  ('stock_movement', 'INVENTORY'), ('inventory_campaign', 'INVENTORY'),
  ('treasury', 'TREASURY'), ('statement', 'TREASURY'),
  ('expense_report', 'EXPENSES'), ('expense_payment', 'EXPENSES'), ('expense_advance', 'EXPENSES'),
  ('expense_advance_refund', 'EXPENSES'), ('expense_advance_application', 'EXPENSES'),
  ('payroll', 'PAYROLL'), ('payroll_payment', 'PAYROLL'),
  ('depreciation', 'ASSETS'), ('asset_disposal', 'ASSETS');

-- Comptes à postes ouverts : jamais regroupés (lettrage, exploration par tiers).
ALTER TABLE public.posting_roles ADD COLUMN open_items boolean NOT NULL DEFAULT false;
UPDATE public.posting_roles SET open_items = true
 WHERE code IN ('AR_RECEIVABLE', 'AP_PAYABLE', 'CUSTOMER_ADVANCE', 'SUPPLIER_ADVANCE', 'GRNI',
                'EXPENSE_PAYABLE', 'EXPENSE_ADVANCE', 'PAYROLL_NET_PAYABLE');
COMMENT ON COLUMN public.posting_roles.open_items IS 'Compte à postes ouverts (tiers, avances, FNP) : jamais regroupé au passage au grand livre (V161).';

ALTER TABLE public.gl_transfer_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gl_transfer_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture" ON public.gl_transfer_modules FOR SELECT TO authenticated USING (true);
CREATE POLICY "Lecture" ON public.gl_transfer_sources FOR SELECT TO authenticated USING (true);
REVOKE ALL ON public.gl_transfer_modules, public.gl_transfer_sources FROM anon, authenticated;
GRANT SELECT ON public.gl_transfer_modules, public.gl_transfer_sources TO authenticated;

-- ─── 2. Réglages par société et module ───
CREATE TABLE public.gl_transfer_settings (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  module_code text NOT NULL REFERENCES public.gl_transfer_modules(code),
  timing text NOT NULL DEFAULT 'on_post' CHECK (timing IN ('on_post', 'on_request')),
  batch_mode text NOT NULL DEFAULT 'append' CHECK (batch_mode IN ('append', 'new')),
  consolidation text NOT NULL DEFAULT 'none' CHECK (consolidation IN ('none', 'account_period', 'account_period_source')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid DEFAULT auth.uid(),
  PRIMARY KEY (tenant_id, module_code)
);
COMMENT ON TABLE public.gl_transfer_settings IS
  'Passage au grand livre par module (V161). Absente = à la validation, lot de la période, sans regroupement.';

INSERT INTO public.erp_permission_catalog (code, module, action, label)
VALUES ('accounting.transfer', 'accounting', 'transfer', 'Paramétrer le passage au grand livre et créer les lots en attente')
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.erp_system_role_permissions (role_code, permission_code)
VALUES ('admin', 'accounting.transfer'), ('accountant', 'accounting.transfer')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'on', true) IS NOT NULL AS alimentation;
INSERT INTO public.erp_role_permissions (role_id, permission_code)
SELECT r.id, sp.permission_code
  FROM public.erp_roles r
  JOIN public.erp_system_role_permissions sp ON sp.role_code = r.code
 WHERE r.is_system AND r.code IN ('admin', 'accountant') AND sp.permission_code = 'accounting.transfer'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true) IS NOT NULL AS fin_alimentation;

ALTER TABLE public.gl_transfer_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_transfer_settings FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
CREATE POLICY "Paramétrage habilité" ON public.gl_transfer_settings FOR ALL TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'accounting.transfer'))
  WITH CHECK (tenant_id = public.get_user_tenant_id(auth.uid()) AND public.has_permission(auth.uid(), 'accounting.transfer'));
REVOKE ALL ON public.gl_transfer_settings FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.gl_transfer_settings TO authenticated;

-- Réglage effectif (interne : appelé par les déclencheurs, quel que soit l'appelant).
CREATE FUNCTION public.gl_transfer_setting_for(_tenant uuid, _source text)
RETURNS TABLE (module_code text, timing text, batch_mode text, consolidation text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.module_code, COALESCE(t.timing, 'on_post'), COALESCE(t.batch_mode, 'append'), COALESCE(t.consolidation, 'none')
    FROM public.gl_transfer_sources s
    LEFT JOIN public.gl_transfer_settings t ON t.tenant_id = _tenant AND t.module_code = s.module_code
   WHERE s.source = _source
$$;
REVOKE EXECUTE ON FUNCTION public.gl_transfer_setting_for(uuid, text) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.gl_transfer_deferred(_tenant uuid, _source text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT timing = 'on_request' FROM public.gl_transfer_setting_for(_tenant, _source)), false)
$$;
REVOKE EXECUTE ON FUNCTION public.gl_transfer_deferred(uuid, text) FROM PUBLIC, anon, authenticated;

-- Revenir à « à la validation » laisserait des écritures en attente sans transfert : refusé (comme Sage 300).
CREATE FUNCTION public.guard_gl_transfer_settings() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF NEW.timing = 'on_post' AND (TG_OP = 'INSERT' OR OLD.timing = 'on_request')
     AND EXISTS (SELECT 1 FROM public.journal_entries e JOIN public.gl_transfer_sources s ON s.source = e.source
                  WHERE e.tenant_id = NEW.tenant_id AND s.module_code = NEW.module_code AND e.status = 'pending') THEN
    RAISE EXCEPTION 'Des écritures du module % attendent leur transfert : créez le lot avant de revenir au transfert à la validation.', NEW.module_code
      USING ERRCODE = 'QG040';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_gl_transfer_settings BEFORE INSERT OR UPDATE ON public.gl_transfer_settings
  FOR EACH ROW EXECUTE FUNCTION public.guard_gl_transfer_settings();

-- ─── 3. Lots : plusieurs lots par journal et période (option « nouveau lot ») ───
ALTER TABLE public.journal_batches ADD COLUMN seq integer NOT NULL DEFAULT 1 CHECK (seq >= 1);
ALTER TABLE public.journal_batches DROP CONSTRAINT journal_batches_tenant_id_journal_code_period_key;
ALTER TABLE public.journal_batches ADD CONSTRAINT journal_batches_tenant_journal_period_seq_key UNIQUE (tenant_id, journal_code, period, seq);

-- Liens d'une écriture regroupée vers les écritures d'origine (exploration).
CREATE TABLE public.gl_transfer_links (
  consolidated_entry_id uuid NOT NULL REFERENCES public.journal_entries(id),
  source_entry_id uuid NOT NULL REFERENCES public.journal_entries(id),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  reversal_entry_id uuid REFERENCES public.journal_entries(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_entry_id)
);
CREATE INDEX gl_transfer_links_consolidated_idx ON public.gl_transfer_links (consolidated_entry_id);
ALTER TABLE public.gl_transfer_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.gl_transfer_links FOR SELECT TO authenticated
  USING (tenant_id = public.get_user_tenant_id(auth.uid()));
REVOKE ALL ON public.gl_transfer_links FROM anon, authenticated;
GRANT SELECT ON public.gl_transfer_links TO authenticated;

-- ─── 4. Numérotation : provisoire pour une écriture différée, définitive au transfert ───
CREATE FUNCTION public.next_piece_number(_tenant uuid, _journal text, _date date) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _year integer := extract(year FROM _date)::integer; _n integer;
BEGIN
  INSERT INTO public.journal_piece_counters AS c (tenant_id, journal_code, year, last_value)
  VALUES (_tenant, _journal, _year, 1)
  ON CONFLICT (tenant_id, journal_code, year) DO UPDATE SET last_value = c.last_value + 1
  RETURNING last_value INTO _n;
  RETURN _journal || '-' || _year || '-' || lpad(_n::text, 6, '0');
END $$;
REVOKE EXECUTE ON FUNCTION public.next_piece_number(uuid, text, date) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.period_batch(_tenant uuid, _journal text, _date date) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _period text := to_char(_date, 'YYYY-MM'); _id uuid;
BEGIN
  INSERT INTO public.journal_batches (tenant_id, journal_code, period, batch_number, seq)
  VALUES (_tenant, _journal, _period, 'LOT-' || _journal || '-' || _period, 1)
  ON CONFLICT (tenant_id, journal_code, period, seq) DO NOTHING;
  SELECT id INTO _id FROM public.journal_batches WHERE tenant_id = _tenant AND journal_code = _journal AND period = _period AND seq = 1;
  RETURN _id;
END $$;
REVOKE EXECUTE ON FUNCTION public.period_batch(uuid, text, date) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.assign_journal_batch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  NEW.journal_code := public.journal_for_source(NEW.source);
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

-- ─── 5. Mise en attente : dernier déclencheur BEFORE, après tous les contrôles d'une comptabilisation ───
-- SECURITY DEFINER : lit le réglage interne quel que soit l'utilisateur qui comptabilise.
CREATE FUNCTION public.defer_gl_transfer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.status = 'posted' AND (TG_OP = 'INSERT' OR OLD.status IN ('draft', 'validated'))
     AND current_setting('qerp.gl_transfer', true) IS DISTINCT FROM 'on'
     AND public.gl_transfer_deferred(NEW.tenant_id, NEW.source) THEN
    NEW.status := 'pending';
    NEW.posted_at := NULL;
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.defer_gl_transfer() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_zzz_defer_gl_transfer BEFORE INSERT OR UPDATE OF status ON public.journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.defer_gl_transfer();

-- ─── 6. Intangibilité étendue aux écritures en attente et regroupées ───
CREATE OR REPLACE FUNCTION public.protect_posted_entry() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE _transfer boolean := current_setting('qerp.gl_transfer', true) = 'on';
BEGIN
  IF TG_OP = 'DELETE' AND OLD.status IN ('posted', 'pending', 'consolidated') THEN
    RAISE EXCEPTION 'Écriture % : une écriture comptabilisée ou en attente de transfert ne se supprime pas (contre-passation)', OLD.piece_number;
  END IF;
  -- Transfert (V161) : seule la fonction de transfert fait évoluer une écriture en attente.
  IF TG_OP = 'UPDATE' AND OLD.status = 'pending' THEN
    IF NOT _transfer OR NEW.status NOT IN ('posted', 'consolidated', 'cancelled') THEN
      RAISE EXCEPTION 'Écriture % : une écriture en attente de transfert ne change que par le passage au grand livre', OLD.piece_number
        USING ERRCODE = 'QG040';
    END IF;
    IF (NEW.tenant_id, NEW.entry_number, NEW.entry_date, NEW.description, NEW.source, NEW.journal_code, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM (OLD.tenant_id, OLD.entry_number, OLD.entry_date, OLD.description, OLD.source, OLD.journal_code, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Écriture % : une écriture en attente est intangible', OLD.piece_number;
    END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status IN ('posted', 'reversed', 'cancelled', 'consolidated') THEN
    IF NEW.status NOT IN ('posted', 'reversed', 'cancelled', 'consolidated') OR (OLD.status = 'consolidated' AND NEW.status <> 'consolidated') THEN
      RAISE EXCEPTION 'Écriture % : une écriture comptabilisée ne peut être que contre-passée ou annulée', OLD.piece_number;
    END IF;
    IF (NEW.tenant_id, NEW.entry_number, NEW.entry_date, NEW.description, NEW.source, NEW.journal_code, NEW.batch_id,
        NEW.piece_number, NEW.created_by, NEW.created_at)
       IS DISTINCT FROM
       (OLD.tenant_id, OLD.entry_number, OLD.entry_date, OLD.description, OLD.source, OLD.journal_code, OLD.batch_id,
        OLD.piece_number, OLD.created_by, OLD.created_at) THEN
      RAISE EXCEPTION 'Écriture % : une écriture comptabilisée est intangible (seul son statut évolue)', OLD.piece_number;
    END IF;
  END IF;
  -- Journal, lot et numéro de pièce sont attribués à l'insertion et ne se modifient jamais (sauf au transfert).
  IF TG_OP = 'UPDATE' AND NOT _transfer AND (NEW.journal_code, NEW.batch_id, NEW.piece_number) IS DISTINCT FROM (OLD.journal_code, OLD.batch_id, OLD.piece_number) THEN
    RAISE EXCEPTION 'Écriture % : journal, lot et numéro de pièce ne se modifient pas', OLD.piece_number;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

CREATE OR REPLACE FUNCTION public.protect_posted_lines() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  _status text;
BEGIN
  SELECT status INTO _status FROM public.journal_entries
   WHERE id = COALESCE(NEW.entry_id, OLD.entry_id);
  IF _status IN ('posted', 'reversed', 'cancelled', 'pending', 'consolidated') THEN
    -- Lettrage (V49) : code posé ou retiré par la fonction de lettrage, montants et comptes intacts.
    IF TG_OP = 'UPDATE' AND current_user NOT IN ('authenticated', 'anon', 'qerp_api')
       AND (NEW.entry_id, NEW.account_id, NEW.debit, NEW.credit, NEW.description, NEW.cost_center, NEW.department, NEW.project)
           IS NOT DISTINCT FROM (OLD.entry_id, OLD.account_id, OLD.debit, OLD.credit, OLD.description, OLD.cost_center, OLD.department, OLD.project) THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Cannot modify lines of a posted journal entry';
  END IF;
  RETURN COALESCE(NEW, OLD);
END; $$;

-- ─── 7. Contre-passation : une écriture encore en attente est annulée, jamais transférée ───
CREATE OR REPLACE FUNCTION public.reverse_journal_entry(_entry_id uuid, _reverse_date date DEFAULT CURRENT_DATE, _reason text DEFAULT 'Contre-passation'::text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _src public.journal_entries%ROWTYPE;
  _line public.journal_lines%ROWTYPE;
  _new_id uuid;
  _new_line uuid;
  _new_number text;
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _link public.gl_transfer_links%ROWTYPE;
BEGIN
  SELECT * INTO _src FROM public.journal_entries WHERE id = _entry_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Entry not found'; END IF;
  IF _src.tenant_id <> _tenant THEN RAISE EXCEPTION 'Tenant mismatch'; END IF;

  IF _src.status = 'pending' THEN
    PERFORM set_config('qerp.gl_transfer', 'on', true);
    UPDATE public.journal_entries SET status = 'cancelled' WHERE id = _src.id;
    PERFORM set_config('qerp.gl_transfer', 'off', true);
    RETURN _src.id;
  END IF;

  IF _src.status = 'consolidated' THEN
    SELECT * INTO _link FROM public.gl_transfer_links WHERE source_entry_id = _src.id FOR UPDATE;
    IF _link.reversal_entry_id IS NOT NULL THEN
      RAISE EXCEPTION 'Écriture % déjà contre-passée', _src.piece_number USING ERRCODE = 'QG040';
    END IF;
  ELSIF _src.status <> 'posted' THEN
    RAISE EXCEPTION 'Only posted entries can be reversed (status=%)', _src.status;
  END IF;

  _new_number := 'REV-' || _src.entry_number || '-' || to_char(now(),'YYYYMMDDHH24MISS');

  INSERT INTO public.journal_entries
    (tenant_id, entry_number, entry_date, description, source, status, created_by)
  VALUES
    (_src.tenant_id, _new_number, _reverse_date,
     'Reversal of '||_src.entry_number||' — '||COALESCE(_reason,''),
     'reversal', 'draft', auth.uid())
  RETURNING id INTO _new_id;

  FOR _line IN SELECT * FROM public.journal_lines WHERE entry_id = _src.id ORDER BY id LOOP
    INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description, cost_center, department, project)
    VALUES (_new_id, _line.account_id, _line.credit, _line.debit,
            'Reversal: '||COALESCE(_line.description,''), _line.cost_center, _line.department, _line.project)
    RETURNING id INTO _new_line;
    INSERT INTO public.journal_line_analytics (line_id, axis_id, value_id)
    SELECT _new_line, la.axis_id, la.value_id FROM public.journal_line_analytics la WHERE la.line_id = _line.id;
  END LOOP;

  UPDATE public.journal_entries
     SET status='posted', posted_by=auth.uid(), posted_at=now()
   WHERE id = _new_id;

  IF _src.status = 'consolidated' THEN
    -- Ses montants sont dans l'écriture regroupée : l'origine reste « regroupée », la contre-passation est tracée.
    UPDATE public.gl_transfer_links SET reversal_entry_id = _new_id WHERE source_entry_id = _src.id;
  ELSE
    UPDATE public.journal_entries SET status='reversed' WHERE id = _src.id;
  END IF;

  RETURN _new_id;
END; $$;

-- ─── 8. Clôture : refusée avec des écritures en attente ───
CREATE OR REPLACE FUNCTION public.close_gl_period(_period text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _unbalanced int;
  _pending int;
BEGIN
  IF _tenant IS NULL THEN RAISE EXCEPTION 'No tenant'; END IF;
  IF NOT public.has_permission(auth.uid(), 'periods.close') THEN
    RAISE EXCEPTION 'Droit requis : clôturer une période (periods.close)' USING ERRCODE = '42501';
  END IF;

  -- Refuse close if draft/unbalanced entries exist in the period
  SELECT count(*) INTO _unbalanced
    FROM public.journal_entries je
   WHERE je.tenant_id = _tenant
     AND to_char(je.entry_date,'YYYY-MM') = _period
     AND je.status IN ('draft','validated');
  IF _unbalanced > 0 THEN
    RAISE EXCEPTION 'Cannot close % : % entries are still draft/validated', _period, _unbalanced;
  END IF;

  SELECT count(*) INTO _pending FROM public.journal_entries je
   WHERE je.tenant_id = _tenant AND to_char(je.entry_date, 'YYYY-MM') = _period AND je.status = 'pending';
  IF _pending > 0 THEN
    RAISE EXCEPTION 'Clôture de % refusée : % écriture(s) attendent leur passage au grand livre (créez le lot).', _period, _pending
      USING ERRCODE = 'QG040';
  END IF;

  PERFORM public.fiscal_period_set(_tenant, _period, 'GL', true);
  RETURN (SELECT id FROM public.period_locks WHERE tenant_id = _tenant AND period = _period AND module = 'GL');
END; $$;

-- ─── 9. Simulation du transfert ───
-- Une ligne par lot futur × compte (× section analytique) : ce que create_gl_batch passera, avec ou sans regroupement.
CREATE FUNCTION public.gl_transfer_preview(_module text DEFAULT NULL, _to date DEFAULT CURRENT_DATE)
RETURNS TABLE (module_code text, journal_code text, period text, consolidated boolean, entry_count bigint,
  account_id uuid, account_code text, account_name text, debit numeric, credit numeric)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public AS $$
  WITH e AS (
    SELECT je.*, s.module_code,
           COALESCE(t.consolidation, 'none') AS consolidation,
           EXISTS (SELECT 1 FROM public.journal_lines l JOIN public.gl_accounts a ON a.id = l.account_id
                    WHERE l.entry_id = je.id AND (a.reconcilable OR l.account_id IN (
                      SELECT tp.gl_account_id FROM public.tenant_posting_accounts tp JOIN public.posting_roles r ON r.code = tp.role_code
                       WHERE tp.tenant_id = je.tenant_id AND r.open_items
                      UNION SELECT sl.gl_account_id FROM public.posting_account_set_lines sl JOIN public.posting_roles r ON r.code = sl.role_code
                       WHERE sl.tenant_id = je.tenant_id AND r.open_items))) AS open_items
      FROM public.journal_entries je
      JOIN public.gl_transfer_sources s ON s.source = je.source
      LEFT JOIN public.gl_transfer_settings t ON t.tenant_id = je.tenant_id AND t.module_code = s.module_code
     WHERE je.tenant_id = public.get_user_tenant_id(auth.uid()) AND je.status = 'pending' AND je.entry_date <= _to
       AND (_module IS NULL OR s.module_code = _module)
  )
  SELECT e.module_code, e.journal_code, to_char(e.entry_date, 'YYYY-MM'),
         (e.consolidation <> 'none' AND NOT e.open_items) AS consolidated,
         count(DISTINCT e.id), a.id, a.code, a.name, sum(l.debit), sum(l.credit)
    FROM e JOIN public.journal_lines l ON l.entry_id = e.id JOIN public.gl_accounts a ON a.id = l.account_id
   GROUP BY 1, 2, 3, 4, a.id, a.code, a.name
   ORDER BY 1, 2, 3, 4 DESC, a.code
$$;
GRANT EXECUTE ON FUNCTION public.gl_transfer_preview(text, date) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.gl_transfer_preview(text, date) FROM anon;

-- ─── 10. Création du lot (transfert) ───
CREATE FUNCTION public.create_gl_batch(_module text, _to date DEFAULT CURRENT_DATE)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  _tenant uuid := public.get_user_tenant_id(auth.uid());
  _set record;
  _e record;
  _g record;
  _new_batches jsonb := '{}'::jsonb;
  _batch uuid;
  _key text;
  _posted int := 0;
  _grouped int := 0;
  _cons int := 0;
  _cid uuid;
  _lid uuid;
  _l record;
BEGIN
  IF _tenant IS NULL THEN RAISE EXCEPTION 'No tenant'; END IF;
  IF NOT public.has_permission(auth.uid(), 'accounting.transfer') THEN
    RAISE EXCEPTION 'Droit requis : créer les lots du grand livre (accounting.transfer)' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.gl_transfer_modules WHERE code = _module) THEN
    RAISE EXCEPTION 'Module inconnu : %', _module USING ERRCODE = 'QG040';
  END IF;
  -- Un transfert à la fois par société : numérotation chronologique sans croisement.
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || _tenant::text, 0));
  SELECT COALESCE(t.batch_mode, 'append') AS batch_mode, COALESCE(t.consolidation, 'none') AS consolidation INTO _set
    FROM (SELECT 1) x LEFT JOIN public.gl_transfer_settings t ON t.tenant_id = _tenant AND t.module_code = _module;

  PERFORM set_config('qerp.gl_transfer', 'on', true);

  CREATE TEMP TABLE IF NOT EXISTS _gl_transfer_queue (id uuid, entry_date date, created_at timestamptz, journal_code text, source text, open_items boolean) ON COMMIT DROP;
  TRUNCATE _gl_transfer_queue;
  INSERT INTO _gl_transfer_queue
  SELECT je.id, je.entry_date, je.created_at, je.journal_code, je.source,
         EXISTS (SELECT 1 FROM public.journal_lines l JOIN public.gl_accounts a ON a.id = l.account_id
                  WHERE l.entry_id = je.id AND (a.reconcilable OR l.account_id IN (
                    SELECT tp.gl_account_id FROM public.tenant_posting_accounts tp JOIN public.posting_roles r ON r.code = tp.role_code
                     WHERE tp.tenant_id = _tenant AND r.open_items
                    UNION SELECT sl.gl_account_id FROM public.posting_account_set_lines sl JOIN public.posting_roles r ON r.code = sl.role_code
                     WHERE sl.tenant_id = _tenant AND r.open_items)))
    FROM public.journal_entries je JOIN public.gl_transfer_sources s ON s.source = je.source
   WHERE je.tenant_id = _tenant AND je.status = 'pending' AND je.entry_date <= _to AND s.module_code = _module
   FOR UPDATE OF je;

  -- Lot cible : celui de la période, ou un nouveau lot par journal × période pour ce transfert.
  CREATE TEMP TABLE IF NOT EXISTS _gl_transfer_batches (journal_code text, period text, batch_id uuid) ON COMMIT DROP;
  TRUNCATE _gl_transfer_batches;
  FOR _g IN SELECT DISTINCT q.journal_code, to_char(q.entry_date, 'YYYY-MM') AS period, min(q.entry_date) AS d
              FROM _gl_transfer_queue q GROUP BY 1, 2 LOOP
    IF _set.batch_mode = 'new' THEN
      INSERT INTO public.journal_batches (tenant_id, journal_code, period, batch_number, seq)
      SELECT _tenant, _g.journal_code, _g.period, 'LOT-' || _g.journal_code || '-' || _g.period || '-' || lpad((COALESCE(max(b.seq), 0) + 1)::text, 2, '0'),
             COALESCE(max(b.seq), 0) + 1
        FROM public.journal_batches b WHERE b.tenant_id = _tenant AND b.journal_code = _g.journal_code AND b.period = _g.period
      RETURNING id INTO _batch;
    ELSE
      _batch := public.period_batch(_tenant, _g.journal_code, _g.d);
    END IF;
    INSERT INTO _gl_transfer_batches VALUES (_g.journal_code, _g.period, _batch);
  END LOOP;

  -- Pièces transférées une à une (sans regroupement, ou mouvementant un compte à postes ouverts), dans l'ordre chronologique.
  FOR _e IN SELECT q.* FROM _gl_transfer_queue q
             WHERE _set.consolidation = 'none' OR q.open_items
             ORDER BY q.entry_date, q.created_at, q.id LOOP
    UPDATE public.journal_entries
       SET status = 'posted', posted_at = now(), posted_by = COALESCE(posted_by, auth.uid()),
           batch_id = (SELECT b.batch_id FROM _gl_transfer_batches b WHERE b.journal_code = _e.journal_code AND b.period = to_char(_e.entry_date, 'YYYY-MM')),
           piece_number = CASE WHEN piece_number LIKE 'ATT-%' THEN public.next_piece_number(_tenant, _e.journal_code, _e.entry_date) ELSE piece_number END
     WHERE id = _e.id;
    _posted := _posted + 1;
  END LOOP;

  -- Regroupement : une écriture par journal × période (× origine), lignes nettes par compte et section analytique.
  IF _set.consolidation <> 'none' THEN
    FOR _g IN SELECT k.journal_code, k.period, min(k.source) AS source, max(k.entry_date) AS d, count(*) AS n
                FROM (SELECT q.journal_code, q.source, q.entry_date, to_char(q.entry_date, 'YYYY-MM') AS period,
                             CASE WHEN _set.consolidation = 'account_period_source' THEN q.source ELSE '' END AS source_key
                        FROM _gl_transfer_queue q WHERE NOT q.open_items) k
               GROUP BY k.journal_code, k.period, k.source_key
               ORDER BY max(k.entry_date) LOOP
      INSERT INTO public.journal_entries (tenant_id, entry_number, entry_date, description, source, status, created_by)
      VALUES (_tenant, 'CONS-' || _g.journal_code || '-' || _g.period || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)), _g.d,
              format('Regroupement de %s pièce(s) — module %s, période %s', _g.n, _module, _g.period), _g.source, 'draft', auth.uid())
      RETURNING id INTO _cid;
      UPDATE public.journal_entries SET batch_id = (SELECT b.batch_id FROM _gl_transfer_batches b WHERE b.journal_code = _g.journal_code AND b.period = _g.period)
       WHERE id = _cid;
      FOR _l IN
        WITH src AS (
          SELECT q.id FROM _gl_transfer_queue q
           WHERE NOT q.open_items AND q.journal_code = _g.journal_code AND to_char(q.entry_date, 'YYYY-MM') = _g.period
             AND (_set.consolidation <> 'account_period_source' OR q.source = _g.source)
        ), li AS (
          SELECT l.id, l.account_id, l.debit - l.credit AS net,
                 COALESCE((SELECT string_agg(la.axis_id::text || ':' || la.value_id::text, ',' ORDER BY la.axis_id) FROM public.journal_line_analytics la WHERE la.line_id = l.id), '') AS akey
            FROM public.journal_lines l JOIN src ON src.id = l.entry_id
        )
        SELECT li.account_id, li.akey, sum(li.net) AS net, min(li.id::text)::uuid AS sample_line
          FROM li GROUP BY li.account_id, li.akey HAVING round(sum(li.net), 2) <> 0
      LOOP
        INSERT INTO public.journal_lines (entry_id, account_id, debit, credit, description)
        VALUES (_cid, _l.account_id, GREATEST(_l.net, 0), GREATEST(-_l.net, 0), format('Regroupement %s %s', _g.journal_code, _g.period))
        RETURNING id INTO _lid;
        INSERT INTO public.journal_line_analytics (line_id, axis_id, value_id)
        SELECT _lid, la.axis_id, la.value_id FROM public.journal_line_analytics la WHERE la.line_id = _l.sample_line;
      END LOOP;
      UPDATE public.journal_entries SET status = 'posted', posted_at = now(), posted_by = auth.uid() WHERE id = _cid;
      INSERT INTO public.gl_transfer_links (consolidated_entry_id, source_entry_id, tenant_id)
      SELECT _cid, q.id, _tenant FROM _gl_transfer_queue q
       WHERE NOT q.open_items AND q.journal_code = _g.journal_code AND to_char(q.entry_date, 'YYYY-MM') = _g.period
         AND (_set.consolidation <> 'account_period_source' OR q.source = _g.source);
      UPDATE public.journal_entries SET status = 'consolidated'
       WHERE id IN (SELECT source_entry_id FROM public.gl_transfer_links WHERE consolidated_entry_id = _cid);
      _cons := _cons + 1;
      _grouped := _grouped + _g.n;
    END LOOP;
  END IF;

  PERFORM set_config('qerp.gl_transfer', 'off', true);
  RETURN jsonb_build_object('module', _module, 'to', _to, 'posted', _posted, 'grouped', _grouped, 'consolidated_entries', _cons,
    'batches', (SELECT COALESCE(jsonb_agg(jsonb_build_object('journal', b.journal_code, 'period', b.period, 'batch', jb.batch_number)), '[]'::jsonb)
                  FROM _gl_transfer_batches b JOIN public.journal_batches jb ON jb.id = b.batch_id));
END $$;
REVOKE EXECUTE ON FUNCTION public.create_gl_batch(text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_gl_batch(text, date) TO authenticated;

-- ─── 11. Concordance des livres : l'écart dû aux écritures en attente n'est pas une anomalie ───
CREATE OR REPLACE FUNCTION public.gl_subledger_reconciliation(_as_of date DEFAULT CURRENT_DATE)
 RETURNS TABLE(area text, label text, subledger numeric, ledger numeric, difference numeric, status text, detail text)
 LANGUAGE sql STABLE SET search_path TO 'public'
AS $function$
  WITH t AS (SELECT public.get_user_tenant_id(auth.uid()) AS id),
  s AS (SELECT * FROM public.gl_control_setting()),
  gl AS (
    SELECT l.account_id, SUM(l.debit - l.credit) AS solde
      FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id, t
     WHERE je.tenant_id = t.id AND je.status IN ('posted', 'reversed') AND je.entry_date <= _as_of
     GROUP BY l.account_id
  ),
  pend AS (
    SELECT l.account_id, SUM(l.debit - l.credit) AS solde
      FROM public.journal_lines l JOIN public.journal_entries je ON je.id = l.entry_id, t
     WHERE je.tenant_id = t.id AND je.status = 'pending' AND je.entry_date <= _as_of
     GROUP BY l.account_id
  ),
  r AS (
    SELECT 'AR'::text AS area, 'Clients : factures ouvertes − crédits non imputés / comptes clients'::text AS label,
      (SELECT COALESCE(SUM(i.total - COALESCE(i.amount_paid, 0)), 0) FROM public.ar_invoices i, t
        WHERE i.tenant_id = t.id AND i.status NOT IN ('draft', 'cancelled') AND i.invoice_date <= _as_of)
      - (SELECT COALESCE(SUM(c.total - c.amount_allocated - c.amount_refunded), 0) FROM public.ar_credit_notes c, t
          WHERE c.tenant_id = t.id AND c.credit_date <= _as_of) AS subledger,
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('AR_RECEIVABLE'))) AS ledger,
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('AR_RECEIVABLE'))) AS pending,
      'Comptes du rôle « Compte clients » (défaut et jeux de comptes).'::text AS detail
    UNION ALL
    SELECT 'ADVANCES', 'Acomptes clients non imputés / comptes d''avances',
      (SELECT COALESCE(SUM(a.amount - a.amount_applied - a.amount_refunded), 0) FROM public.ar_customer_advances a, t
        WHERE a.tenant_id = t.id AND a.received_date <= _as_of),
      -(SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('CUSTOMER_ADVANCE'))),
      -(SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('CUSTOMER_ADVANCE'))),
      'Solde créditeur des comptes du rôle « Avances clients ».'
    UNION ALL
    SELECT 'AP', 'Fournisseurs : factures approuvées non payées − avoirs non imputés / comptes fournisseurs',
      (SELECT COALESCE(SUM(i.total - COALESCE(i.amount_paid, 0)), 0) FROM public.ap_invoices i, t
        WHERE i.tenant_id = t.id AND i.approval_status = 'approved' AND i.invoice_date <= _as_of)
      - (SELECT COALESCE(SUM(c.total - c.amount_allocated), 0) FROM public.ap_credit_notes c, t
          WHERE c.tenant_id = t.id AND c.credit_date <= _as_of),
      -(SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      -(SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('AP_PAYABLE'))),
      'Solde créditeur des comptes du rôle « Compte fournisseurs ».'
    UNION ALL
    SELECT 'TRE', 'Trésorerie : ' || b.name || ' / compte ' || g.code,
      b.balance, COALESCE((SELECT gl.solde FROM gl WHERE gl.account_id = b.gl_account_id), 0),
      COALESCE((SELECT p.solde FROM pend p WHERE p.account_id = b.gl_account_id), 0),
      CASE WHEN COALESCE(b.opening_balance, 0) <> 0
           THEN format('Solde du compte de trésorerie (dont solde d''ouverture %s, à comptabiliser par écriture d''à-nouveau si ce n''est pas fait).', b.opening_balance)
           ELSE 'Solde du compte de trésorerie et de son compte du plan.' END
      FROM public.bank_accounts b JOIN public.gl_accounts g ON g.id = b.gl_account_id, t
     WHERE b.tenant_id = t.id AND b.is_active
    UNION ALL
    SELECT 'STK', 'Stock : valeur (quantité × coût moyen) / comptes de stock',
      (SELECT COALESCE(SUM(COALESCE(it.quantity_on_hand, 0) * COALESCE(it.average_cost, 0)), 0) FROM public.items it, t WHERE it.tenant_id = t.id),
      (SELECT COALESCE(SUM(gl.solde), 0) FROM gl WHERE gl.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))),
      (SELECT COALESCE(SUM(p.solde), 0) FROM pend p WHERE p.account_id IN (SELECT public.posting_role_accounts('INVENTORY'))),
      'Valeur à la date du jour ; en inventaire intermittent, le compte de stock ne bouge qu''à l''inventaire.'
  )
  SELECT r.area, r.label, round(r.subledger, 2), round(r.ledger, 2), round(r.subledger - r.ledger, 2),
         CASE WHEN abs(r.subledger - r.ledger) <= s.subledger_tolerance THEN 'pass'
              WHEN r.pending <> 0 AND abs(r.subledger - r.ledger - r.pending) <= s.subledger_tolerance THEN 'pending'
              ELSE 'warning' END,
         r.detail || CASE WHEN r.pending <> 0 THEN format(' Dont %s en attente de transfert au grand livre.', round(r.pending, 2)) ELSE '' END
    FROM r, s
   WHERE NOT (('RECON_' || r.area) = ANY (s.disabled_checks))
$function$;

SELECT public.install_tenant_isolation_triggers();
