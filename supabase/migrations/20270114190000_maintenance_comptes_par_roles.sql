-- V479 — Comptes de la Maintenance par rôles de comptabilisation (audit 65, D1 à D6).
-- Jusqu'ici les trois comptes de la Maintenance (main-d'œuvre, contrepartie, pièces) étaient des identifiants libres
-- dans eam_settings : absents du catalogue des rôles, de l'écran central et du contrôle du plan comptable, et sans
-- contrôle de nature (un compte de banque était accepté comme charge de main-d'œuvre).
--
-- Choix :
--   * les rôles (tenant_posting_accounts) portent les comptes ; les colonnes d'eam_settings restent (D6) et sont tenues
--     égales par deux déclencheurs. AUCUNE fonction de la Maintenance n'est redéfinie : une migration ultérieure du module
--     qui recrée eam_save_settings n'efface donc rien ici ;
--   * aucun compte n'est créé ni proposé : « vide = variation de stock » (décision du 19/12/2026) reste vrai ;
--   * les trois rôles sont FACULTATIFS : ils ne rendent pas « incomplet » le paramétrage d'une société sans maintenance ;
--   * la nature attendue est une donnée du rôle (posting_roles.account_types), à valider par l'expert-comptable (D3) ;
--   * le refus porte sur le CHANGEMENT : un compte déjà choisi hors nature ne bloque ni cette migration, ni les autres
--     réglages ; le contrôle du plan comptable le signale (framework_role_expectations).

ALTER TABLE public.posting_roles ADD COLUMN optional boolean NOT NULL DEFAULT false, ADD COLUMN account_types text[];
COMMENT ON COLUMN public.posting_roles.optional IS 'Rôle facultatif : sans compte, aucune comptabilisation obligatoire n''est refusée';
COMMENT ON COLUMN public.posting_roles.account_types IS 'Natures de compte admises à la saisie ; NULL = non contrôlé';

INSERT INTO public.posting_roles (code, label, module, description, expected_prefixes, optional, account_types) VALUES
  ('MAINTENANCE_LABOUR', 'Main-d''œuvre de maintenance', 'MNT', 'Débité du coût des temps saisis sur les ordres, si leur comptabilisation est activée', ARRAY['6'], true, ARRAY['expense']),
  ('MAINTENANCE_ABSORPTION', 'Contrepartie de la main-d''œuvre de maintenance', 'MNT', 'Crédité du coût des temps : production immobilisée ou transfert de charges', ARRAY['7'], true, ARRAY['revenue']),
  ('MAINTENANCE_PARTS', 'Pièces consommées par la maintenance', 'MNT', 'Débité à la sortie d''une pièce pour un ordre ; sans compte, la variation de stock est utilisée', ARRAY['6'], true, ARRAY['expense']);

INSERT INTO public.framework_role_expectations (framework_code, role_code, prefixes)
SELECT f.code, r.code, r.expected_prefixes FROM public.accounting_frameworks f CROSS JOIN public.posting_roles r
 WHERE r.module = 'MNT' ON CONFLICT (framework_code, role_code) DO NOTHING;

-- Reprise : les comptes déjà choisis par les sociétés, tels quels (avant la pose des déclencheurs).
INSERT INTO public.tenant_posting_accounts (tenant_id, role_code, gl_account_id)
SELECT s.tenant_id, v.role, v.account FROM public.eam_settings s CROSS JOIN LATERAL (VALUES
  ('MAINTENANCE_LABOUR', s.labour_expense_account_id), ('MAINTENANCE_ABSORPTION', s.labour_absorption_account_id),
  ('MAINTENANCE_PARTS', s.parts_consumption_account_id)) AS v(role, account)
 WHERE v.account IS NOT NULL ON CONFLICT (tenant_id, role_code) DO NOTHING;

-- ─── Nature du compte, au changement seulement ───
CREATE FUNCTION qerp_module_internal.guard_posting_role_nature() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _types text[]; _label text; _a record; _old text;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.gl_account_id = OLD.gl_account_id AND NEW.role_code = OLD.role_code THEN RETURN NEW; END IF;
  SELECT r.account_types, r.label INTO _types, _label FROM public.posting_roles r WHERE r.code = NEW.role_code;
  IF _types IS NULL THEN RETURN NEW; END IF;
  SELECT g.code, g.account_type, g.is_active AND NOT COALESCE(g.is_header, false) AS postable INTO _a
    FROM public.gl_accounts g WHERE g.id = NEW.gl_account_id AND g.tenant_id = NEW.tenant_id;
  IF NOT FOUND THEN RETURN NEW; END IF; -- la clé composite (compte, société) refuse
  IF NOT _a.postable THEN
    RAISE EXCEPTION 'Compte % inactif ou de regroupement : il ne peut pas porter « % »', _a.code, _label USING ERRCODE = 'QG050';
  END IF;
  -- Remplacer un compte par un autre de même nature reste possible, même si cette nature n'est pas celle attendue :
  -- le remplacement de compte et la migration du plan ne doivent pas être bloqués par un choix ancien.
  IF TG_OP = 'UPDATE' THEN SELECT g.account_type INTO _old FROM public.gl_accounts g WHERE g.id = OLD.gl_account_id; END IF;
  IF NOT _a.account_type = ANY (_types) AND _a.account_type IS DISTINCT FROM _old THEN
    RAISE EXCEPTION 'Compte % : « % » attend un compte de %', _a.code, _label,
      CASE WHEN _types = ARRAY['revenue'] THEN 'produits' WHEN _types = ARRAY['expense'] THEN 'charges' ELSE array_to_string(_types, ' ou ') END
      USING ERRCODE = 'QG050';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.guard_posting_role_nature() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_maintenance_role_nature BEFORE INSERT OR UPDATE ON public.tenant_posting_accounts
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_posting_role_nature();

-- ─── Rôle → réglage de la Maintenance ───
CREATE FUNCTION qerp_module_internal.maintenance_role_to_settings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _r record; _new uuid; _s public.eam_settings%ROWTYPE; _field text; _before uuid; _exp uuid; _abs uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN _r := OLD; ELSE _r := NEW; _new := NEW.gl_account_id; END IF;
  _field := CASE _r.role_code WHEN 'MAINTENANCE_LABOUR' THEN 'labour_expense_account_id'
    WHEN 'MAINTENANCE_ABSORPTION' THEN 'labour_absorption_account_id' WHEN 'MAINTENANCE_PARTS' THEN 'parts_consumption_account_id' END;
  -- Suppression en cascade de la société : plus rien à tenir.
  IF _field IS NULL OR NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = _r.tenant_id) THEN RETURN NULL; END IF;
  IF _new IS NOT NULL THEN
    INSERT INTO public.eam_settings (tenant_id, updated_by) VALUES (_r.tenant_id, auth.uid()) ON CONFLICT (tenant_id) DO NOTHING;
  END IF;
  SELECT * INTO _s FROM public.eam_settings s WHERE s.tenant_id = _r.tenant_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  _before := (to_jsonb(_s) ->> _field)::uuid;
  IF _before IS NOT DISTINCT FROM _new THEN RETURN NULL; END IF; -- déjà égal : le changement vient du réglage
  _exp := CASE WHEN _field = 'labour_expense_account_id' THEN _new ELSE _s.labour_expense_account_id END;
  _abs := CASE WHEN _field = 'labour_absorption_account_id' THEN _new ELSE _s.labour_absorption_account_id END;
  IF _s.post_labour_cost AND (_exp IS NULL OR _abs IS NULL OR _exp = _abs) THEN
    RAISE EXCEPTION 'La main-d''œuvre de maintenance est comptabilisée : ses deux comptes sont requis et distincts. Désactivez d''abord sa comptabilisation dans les paramètres de la Maintenance'
      USING ERRCODE = 'QG050';
  END IF;
  UPDATE public.eam_settings SET labour_expense_account_id = _exp, labour_absorption_account_id = _abs,
    parts_consumption_account_id = CASE WHEN _field = 'parts_consumption_account_id' THEN _new ELSE parts_consumption_account_id END,
    version = version + 1, updated_at = now(), updated_by = auth.uid() WHERE tenant_id = _r.tenant_id;
  -- Même événement que V351 : le remplacement de compte redirige le rôle avant de marquer l'ancien compte, et
  -- eam_follow_replaced_account trouve alors le réglage déjà à jour.
  -- Le journal de la Maintenance exige un auteur : une écriture sans utilisateur (script, migration) n'y entre pas.
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  PERFORM qerp_module_internal.eam_log(_r.tenant_id, 'settings', _r.tenant_id,
    CASE WHEN _before IS NULL OR _new IS NULL THEN 'save' ELSE 'account_replaced' END,
    jsonb_build_object('fields', jsonb_build_array(_field), 'old_account_id', _before, 'new_account_id', _new));
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.maintenance_role_to_settings() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_maintenance_role_to_settings AFTER INSERT OR UPDATE OR DELETE ON public.tenant_posting_accounts
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.maintenance_role_to_settings();

-- ─── Réglage de la Maintenance → rôle ───
CREATE FUNCTION qerp_module_internal.maintenance_settings_to_roles() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _v record; _o public.eam_settings%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN _o := OLD; END IF;
  -- Seules les colonnes changées sont reportées : eam_save_settings réécrit les trois à chaque enregistrement.
  FOR _v IN SELECT v.role, v.account FROM (VALUES
      ('MAINTENANCE_LABOUR', NEW.labour_expense_account_id, _o.labour_expense_account_id),
      ('MAINTENANCE_ABSORPTION', NEW.labour_absorption_account_id, _o.labour_absorption_account_id),
      ('MAINTENANCE_PARTS', NEW.parts_consumption_account_id, _o.parts_consumption_account_id)) AS v(role, account, previous)
    WHERE v.account IS DISTINCT FROM v.previous
  LOOP
    IF _v.account IS NULL THEN
      DELETE FROM public.tenant_posting_accounts p WHERE p.tenant_id = NEW.tenant_id AND p.role_code = _v.role;
      CONTINUE;
    END IF;
    -- Pas d'INSERT … ON CONFLICT : le contrôle de nature (BEFORE INSERT) y perdrait le compte précédent.
    UPDATE public.tenant_posting_accounts p SET gl_account_id = _v.account, updated_by = auth.uid(), updated_at = now()
     WHERE p.tenant_id = NEW.tenant_id AND p.role_code = _v.role AND p.gl_account_id <> _v.account;
    IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM public.tenant_posting_accounts p WHERE p.tenant_id = NEW.tenant_id AND p.role_code = _v.role) THEN
      INSERT INTO public.tenant_posting_accounts (tenant_id, role_code, gl_account_id, updated_by)
      VALUES (NEW.tenant_id, _v.role, _v.account, auth.uid());
    END IF;
  END LOOP;
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.maintenance_settings_to_roles() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER trg_maintenance_settings_to_roles
  AFTER INSERT OR UPDATE OF labour_expense_account_id, labour_absorption_account_id, parts_consumption_account_id ON public.eam_settings
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.maintenance_settings_to_roles();
