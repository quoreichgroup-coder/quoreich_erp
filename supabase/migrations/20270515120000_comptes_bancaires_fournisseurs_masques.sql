-- V616 : le compte bancaire d'un fournisseur n'est lisible que par ceux qui paient ou qui valident.
--
-- Avant : tout membre de la société, « Lecteur » compris, lisait le compte en clair dans la fiche, et le journal des changements
-- gardait les anciens numéros en clair. Le numéro complet part dans un schéma fermé ; public.suppliers.bank_account ne porte plus
-- qu'un masque (« •••• 4321 »). Tous les lecteurs existants de la fiche continuent donc de fonctionner, sans jamais voir le compte.
-- Un écran qui renvoie le masque tel quel ne change rien ; un masque périmé est refusé au lieu d'écraser le compte.

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Droit de voir le compte complet : rôles qui paient ou qui valident les coordonnées, rôles propres aux sociétés compris.
-- ───────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_permission_catalog(code, module, action, label) VALUES
  ('suppliers.view_bank', 'suppliers', 'view_bank', 'Voir le compte bancaire complet des fournisseurs');
INSERT INTO public.erp_system_role_permissions(role_code, permission_code)
SELECT DISTINCT role_code, 'suppliers.view_bank' FROM public.erp_system_role_permissions
 WHERE permission_code IN ('suppliers.verify_bank', 'ap.pay');
SELECT set_config('qerp.system_roles_seed', 'on', true);
INSERT INTO public.erp_role_permissions(role_id, permission_code)
SELECT DISTINCT role_id, 'suppliers.view_bank' FROM public.erp_role_permissions WHERE permission_code IN ('suppliers.verify_bank', 'ap.pay')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed', 'off', true);

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Comptes complets, avec leur historique. La ligne sans replaced_at est le compte en vigueur.
--    Contrainte différée : le compte d'une nouvelle fiche est rangé avant l'insertion de la fiche elle-même.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE TABLE qerp_module_internal.supplier_bank_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  account text NOT NULL,
  changed_by uuid,
  changed_at timestamptz NOT NULL DEFAULT now(),
  replaced_at timestamptz
);
CREATE UNIQUE INDEX supplier_bank_accounts_current ON qerp_module_internal.supplier_bank_accounts(supplier_id) WHERE replaced_at IS NULL;
CREATE INDEX supplier_bank_accounts_supplier ON qerp_module_internal.supplier_bank_accounts(supplier_id);
CREATE INDEX supplier_bank_accounts_tenant ON qerp_module_internal.supplier_bank_accounts(tenant_id);
REVOKE ALL ON qerp_module_internal.supplier_bank_accounts FROM PUBLIC;

-- Quatre derniers caractères seulement si le compte est assez long pour que le reste demeure secret.
CREATE FUNCTION qerp_module_internal.mask_account(_account text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN n = '' THEN NULL WHEN length(n) >= 8 THEN '•••• ' || right(n, 4) ELSE '••••' END
    FROM (SELECT regexp_replace(COALESCE(_account, ''), '\s', '', 'g') AS n) s
$$;
REVOKE ALL ON FUNCTION qerp_module_internal.mask_account(text) FROM PUBLIC;

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Reprise : comptes en vigueur, puis anciens comptes lus dans le journal, avant de masquer l'un et l'autre.
-- ───────────────────────────────────────────────────────────────────────────────
INSERT INTO qerp_module_internal.supplier_bank_accounts(tenant_id, supplier_id, account, changed_by, changed_at)
SELECT tenant_id, id, btrim(bank_account), bank_changed_by, COALESCE(bank_changed_at, created_at)
  FROM public.suppliers WHERE NULLIF(btrim(bank_account), '') IS NOT NULL;

WITH journal AS (
  SELECT l.*, row_number() OVER w AS rang, lead(l.changed_at) OVER w AS suivant
    FROM public.supplier_change_log l WHERE l.field = 'bank_account' WINDOW w AS (PARTITION BY l.supplier_id ORDER BY l.id)
)
INSERT INTO qerp_module_internal.supplier_bank_accounts(tenant_id, supplier_id, account, changed_by, changed_at, replaced_at)
SELECT s.tenant_id, s.id, btrim(j.old_value), NULL, s.created_at, j.changed_at
  FROM journal j JOIN public.suppliers s ON s.id = j.supplier_id
 WHERE j.rang = 1 AND NULLIF(btrim(j.old_value), '') IS NOT NULL
UNION ALL
SELECT s.tenant_id, s.id, btrim(j.new_value), j.changed_by, j.changed_at, COALESCE(j.suivant, now())
  FROM journal j JOIN public.suppliers s ON s.id = j.supplier_id
 WHERE NULLIF(btrim(j.new_value), '') IS NOT NULL
   AND NOT (j.suivant IS NULL AND btrim(j.new_value) IS NOT DISTINCT FROM btrim(s.bank_account));

UPDATE public.supplier_change_log SET old_value = qerp_module_internal.mask_account(old_value), new_value = qerp_module_internal.mask_account(new_value)
 WHERE field = 'bank_account';

ALTER TABLE public.suppliers DISABLE TRIGGER USER;
UPDATE public.suppliers SET bank_account = qerp_module_internal.mask_account(bank_account) WHERE bank_account IS NOT NULL;
ALTER TABLE public.suppliers ENABLE TRIGGER USER;

COMMENT ON COLUMN public.suppliers.bank_account IS 'Masque du compte (V616). Le compte complet se lit par reveal_supplier_account, droit suppliers.view_bank.';

-- ───────────────────────────────────────────────────────────────────────────────
-- 4. Écriture : la garde refuse qu'un utilisateur touche aux champs de validation, puis le rangement met le compte de côté.
--    L'ordre alphabétique des déclencheurs compte : trg_guard_supplier_bank passe avant trg_secure_supplier_bank.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.guard_supplier_bank() RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.bank_verified := false; NEW.bank_verified_by := NULL; NEW.bank_verified_at := NULL;
    NEW.bank_changed_by := NULL; NEW.bank_changed_at := NULL;
  ELSIF current_user IN ('authenticated', 'anon', 'qerp_api')
     AND (NEW.bank_verified, NEW.bank_verified_by, NEW.bank_verified_at, NEW.bank_changed_by, NEW.bank_changed_at)
         IS DISTINCT FROM (OLD.bank_verified, OLD.bank_verified_by, OLD.bank_verified_at, OLD.bank_changed_by, OLD.bank_changed_at) THEN
    RAISE EXCEPTION 'La validation des coordonnées bancaires passe par « Valider les coordonnées bancaires »' USING ERRCODE = 'QG018';
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION qerp_module_internal.secure_supplier_bank() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  _sent text := NULLIF(btrim(NEW.bank_account), '');
  _current text;
  _account_changed boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF _sent LIKE '••••%' THEN
      RAISE EXCEPTION 'Compte bancaire masqué : saisissez le compte complet' USING ERRCODE = 'QG018';
    END IF;
    -- ON CONFLICT déclenche aussi BEFORE INSERT : une fiche déjà présente ne reçoit pas de second compte.
    IF _sent IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = NEW.id) THEN
      INSERT INTO qerp_module_internal.supplier_bank_accounts(tenant_id, supplier_id, account, changed_by) VALUES (NEW.tenant_id, NEW.id, _sent, auth.uid());
    END IF;
    IF _sent IS NOT NULL OR NEW.bank_swift IS NOT NULL THEN NEW.bank_changed_by := auth.uid(); NEW.bank_changed_at := now(); END IF;
    NEW.bank_account := qerp_module_internal.mask_account(_sent);
    RETURN NEW;
  END IF;

  IF NEW.bank_account IS DISTINCT FROM OLD.bank_account THEN
    IF _sent LIKE '••••%' THEN
      RAISE EXCEPTION 'Le compte bancaire a changé depuis l''ouverture de la fiche : rechargez-la, puis saisissez le compte complet' USING ERRCODE = 'QG018';
    END IF;
    SELECT account INTO _current FROM qerp_module_internal.supplier_bank_accounts WHERE supplier_id = NEW.id AND replaced_at IS NULL FOR UPDATE;
    _account_changed := _sent IS DISTINCT FROM _current;
    IF _account_changed THEN
      UPDATE qerp_module_internal.supplier_bank_accounts SET replaced_at = clock_timestamp() WHERE supplier_id = NEW.id AND replaced_at IS NULL;
      IF _sent IS NOT NULL THEN
        INSERT INTO qerp_module_internal.supplier_bank_accounts(tenant_id, supplier_id, account, changed_by) VALUES (NEW.tenant_id, NEW.id, _sent, auth.uid());
      END IF;
    END IF;
    NEW.bank_account := qerp_module_internal.mask_account(_sent);
    -- Même terminaison : le journal compare les masques et ne verrait rien.
    IF _account_changed AND NEW.bank_account IS NOT DISTINCT FROM OLD.bank_account THEN
      INSERT INTO public.supplier_change_log(tenant_id, supplier_id, field, old_value, new_value, changed_by)
      VALUES (NEW.tenant_id, NEW.id, 'bank_account', OLD.bank_account, NEW.bank_account, auth.uid());
    END IF;
  END IF;
  IF _account_changed OR NEW.bank_swift IS DISTINCT FROM OLD.bank_swift OR NEW.bank_name IS DISTINCT FROM OLD.bank_name THEN
    NEW.bank_verified := false; NEW.bank_verified_by := NULL; NEW.bank_verified_at := NULL;
    NEW.bank_changed_by := auth.uid(); NEW.bank_changed_at := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.secure_supplier_bank() FROM PUBLIC;
CREATE TRIGGER trg_secure_supplier_bank BEFORE INSERT OR UPDATE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION qerp_module_internal.secure_supplier_bank();

-- ───────────────────────────────────────────────────────────────────────────────
-- 5. Lecture du compte complet, une fiche à la fois.
-- ───────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.reveal_supplier_account(_supplier_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN /* company_module_guard */
  PERFORM public.require_company_module('AP');
  IF public.has_permission(auth.uid(), 'suppliers.view_bank') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : %', (SELECT label FROM public.erp_permission_catalog WHERE code = 'suppliers.view_bank') USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.suppliers WHERE id = _supplier_id AND tenant_id = public.get_user_tenant_id(auth.uid())) THEN
    RAISE EXCEPTION 'Fournisseur introuvable dans la société active' USING ERRCODE = 'QG018';
  END IF;
  RETURN (SELECT account FROM qerp_module_internal.supplier_bank_accounts WHERE supplier_id = _supplier_id AND replaced_at IS NULL);
END $$;
REVOKE ALL ON FUNCTION public.reveal_supplier_account(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reveal_supplier_account(uuid) TO authenticated;
