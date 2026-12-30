-- V620 : CRM, lot 1 « Chaîne fiable » (1/3) : réglages par société, droit de paramétrage, journaux écrits par la base seule.
--
-- 1. crm_settings : une ligne par société, valeurs de départ quand elle manque. Rien n'est écrit en dur dans les règles.
-- 2. crm.settings : modifier ces réglages est un droit du catalogue, plus une liste de rôles.
-- 3. Le journal du CRM (étapes, affectations, conversions, exports, rôles) n'est plus modifiable ni imitable par un utilisateur.
-- 4. Agent et Responsable restent deux personnes, quel que soit l'écran qui donne le rôle.

-- ─── 1. Réglages ───
CREATE TABLE public.crm_settings (
  tenant_id uuid PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  win_on_order boolean NOT NULL DEFAULT true,
  won_requires_quote boolean NOT NULL DEFAULT true,
  lost_reason_required boolean NOT NULL DEFAULT true,
  colleagues_visible boolean NOT NULL DEFAULT true,
  quote_validity_days integer NOT NULL DEFAULT 30 CHECK (quote_validity_days BETWEEN 1 AND 365),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.crm_settings IS 'Réglages du CRM par société ; sans ligne, les valeurs par défaut des colonnes s''appliquent (V620)';
COMMENT ON COLUMN public.crm_settings.win_on_order IS 'L''affaire passe à « Gagné » quand la commande issue de son devis est confirmée';
COMMENT ON COLUMN public.crm_settings.won_requires_quote IS 'Une affaire sans devis ne peut pas être gagnée (sans effet si le module Ventes est inactif)';
COMMENT ON COLUMN public.crm_settings.colleagues_visible IS 'Sans le droit « données sensibles », voir aussi les affaires des collègues (jamais leurs montants)';

INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES ('crm.settings','crm','settings','Paramétrer le CRM');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES ('admin','crm.settings'),('crm_admin','crm.settings');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code=r.code
 WHERE r.is_system AND p.permission_code='crm.settings'
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

ALTER TABLE public.crm_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_settings FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.crm_settings TO authenticated;
CREATE POLICY crm_settings_select ON public.crm_settings FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'crm.view')));
CREATE POLICY crm_settings_insert ON public.crm_settings FOR INSERT TO authenticated
  WITH CHECK (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'crm.settings')));
CREATE POLICY crm_settings_update ON public.crm_settings FOR UPDATE TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'crm.settings')))
  WITH CHECK (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'crm.settings')));
CREATE POLICY company_module_read ON public.crm_settings AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_insert ON public.crm_settings AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_update ON public.crm_settings AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.company_module_active('CRM'))) WITH CHECK ((SELECT public.company_module_active('CRM')));
CREATE POLICY company_module_delete ON public.crm_settings AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active('CRM')));

-- Une seule fonction pour lire et enregistrer (sous les règles d'accès de l'appelant).
CREATE FUNCTION public.crm_settings_get() RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
  SELECT jsonb_build_object(
    'win_on_order', coalesce(s.win_on_order, true), 'won_requires_quote', coalesce(s.won_requires_quote, true),
    'lost_reason_required', coalesce(s.lost_reason_required, true), 'colleagues_visible', coalesce(s.colleagues_visible, true),
    'quote_validity_days', coalesce(s.quote_validity_days, 30))
  FROM (SELECT public.get_user_tenant_id(auth.uid()) AS tenant) t LEFT JOIN public.crm_settings s ON s.tenant_id = t.tenant
$fn$;

CREATE FUNCTION public.crm_settings_save(_data jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE _now jsonb := public.crm_settings_get() || coalesce(_data, '{}'::jsonb);
BEGIN
  IF public.has_permission(auth.uid(), 'crm.settings') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit « Paramétrer le CRM » requis' USING ERRCODE = '42501';
  END IF;
  IF (_now->>'quote_validity_days')::integer NOT BETWEEN 1 AND 365 THEN
    RAISE EXCEPTION 'La validité d''un devis est comprise entre 1 et 365 jours' USING ERRCODE = 'QG100';
  END IF;
  INSERT INTO public.crm_settings AS s (tenant_id, win_on_order, won_requires_quote, lost_reason_required, colleagues_visible, quote_validity_days, updated_by)
  VALUES (public.get_user_tenant_id(auth.uid()), (_now->>'win_on_order')::boolean, (_now->>'won_requires_quote')::boolean,
    (_now->>'lost_reason_required')::boolean, (_now->>'colleagues_visible')::boolean, (_now->>'quote_validity_days')::integer, auth.uid())
  ON CONFLICT (tenant_id) DO UPDATE SET win_on_order = excluded.win_on_order, won_requires_quote = excluded.won_requires_quote,
    lost_reason_required = excluded.lost_reason_required, colleagues_visible = excluded.colleagues_visible,
    quote_validity_days = excluded.quote_validity_days, updated_by = excluded.updated_by, updated_at = now();
  RETURN public.crm_settings_get();
END $fn$;
REVOKE ALL ON FUNCTION public.crm_settings_get(), public.crm_settings_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_settings_get(), public.crm_settings_save(jsonb) TO authenticated;

-- ─── 2. Journaux ───
CREATE FUNCTION qerp_module_internal.guard_crm_activity() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $fn$
DECLARE _journal constant text[] := ARRAY['stage_change','assignment','conversion','so_conversion','export'];
BEGIN
  -- Les fonctions de la base écrivent hors règles d'accès : seules les écritures directes d'un utilisateur sont contrôlées ici.
  IF NOT row_security_active(TG_RELID) THEN RETURN coalesce(NEW, OLD); END IF;
  IF (TG_OP <> 'INSERT' AND OLD.type = ANY (_journal)) OR (TG_OP <> 'DELETE' AND NEW.type = ANY (_journal)) THEN
    RAISE EXCEPTION 'Le journal du CRM est tenu par la base : il ne se saisit pas et ne se modifie pas' USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF nullif(btrim(NEW.subject), '') IS NULL THEN RAISE EXCEPTION 'L''activité doit avoir un objet' USING ERRCODE = 'QG100'; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.created_by := auth.uid(); NEW.created_at := now();
  ELSE
    NEW.created_by := OLD.created_by; NEW.created_at := OLD.created_at;
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER guard_crm_activity BEFORE INSERT OR UPDATE OR DELETE ON public.crm_activities
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_crm_activity();

-- Supprimer un contact n'efface plus l'historique des affaires où il figure.
CREATE FUNCTION qerp_module_internal.keep_crm_history_of_contact() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  UPDATE public.crm_activities SET contact_id = NULL WHERE contact_id = OLD.id AND opportunity_id IS NOT NULL;
  RETURN OLD;
END $fn$;
CREATE TRIGGER trg_keep_crm_history BEFORE DELETE ON public.crm_contacts
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.keep_crm_history_of_contact();

DROP POLICY crm_role_audit_insert ON public.crm_role_audit;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.crm_role_audit FROM anon, authenticated;

CREATE OR REPLACE FUNCTION qerp_module_internal.log_crm_export(_opportunity_id uuid, _format text, _kind text, _record_id uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $fn$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF public.has_permission(auth.uid(), 'crm.export') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit « Exporter le CRM » requis' USING ERRCODE = '42501';
  END IF;
  IF lower(_format) IS NULL OR lower(_format) NOT IN ('csv', 'xlsx', 'pdf') OR nullif(btrim(_kind), '') IS NULL OR length(_kind) > 120 THEN
    RAISE EXCEPTION 'Format ou nature d''export inconnu' USING ERRCODE = 'QG100';
  END IF;
  IF _opportunity_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.crm_opportunities o WHERE o.id = _opportunity_id AND o.tenant_id = _tenant) THEN
    RAISE EXCEPTION 'opportunity_not_found' USING ERRCODE = 'QG100';
  END IF;
  INSERT INTO public.crm_activities(tenant_id, opportunity_id, type, subject, notes, created_by, completed_at)
  VALUES (_tenant, _opportunity_id, 'export', 'Export ' || upper(_format) || ' — ' || _kind,
          CASE WHEN _record_id IS NOT NULL THEN 'record_id=' || _record_id::text END, auth.uid(), now());
END $fn$;

-- ─── 3. Agent et Responsable : deux personnes ───
-- assign_crm_role le refusait déjà ; la matrice générale des rôles le permettait. Les cumuls existants ne sont pas touchés.
CREATE FUNCTION qerp_module_internal.guard_crm_role_separation() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE _code text;
BEGIN
  SELECT r.code::text INTO _code FROM public.erp_roles r WHERE r.id = NEW.role_id;
  IF _code IN ('crm_agent', 'crm_manager') AND EXISTS (
    SELECT 1 FROM public.user_role_assignments a JOIN public.erp_roles r ON r.id = a.role_id
     WHERE a.user_id = NEW.user_id AND a.tenant_id = NEW.tenant_id AND a.id <> NEW.id
       AND r.code::text = CASE _code WHEN 'crm_agent' THEN 'crm_manager' ELSE 'crm_agent' END) THEN
    RAISE EXCEPTION 'SOD : Agent commercial et Responsable commercial ne peuvent pas être la même personne' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $fn$;
CREATE TRIGGER trg_crm_role_separation BEFORE INSERT OR UPDATE ON public.user_role_assignments
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.guard_crm_role_separation();
REVOKE ALL ON FUNCTION qerp_module_internal.guard_crm_activity(), qerp_module_internal.keep_crm_history_of_contact(),
  qerp_module_internal.guard_crm_role_separation() FROM PUBLIC, anon, authenticated;
