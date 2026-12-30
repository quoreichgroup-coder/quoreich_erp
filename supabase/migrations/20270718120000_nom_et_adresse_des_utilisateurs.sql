-- V680 : dans « Rôles et autorisations », l'administrateur voit l'adresse de chaque utilisateur et corrige son nom.
-- Avant, un compte créé sans nom restait « Sans nom » : rien ne disait à qui on donnait un rôle.
-- Rejouable : une base d'essai l'a déjà reçue sous le numéro V525, avant que V610 réécrive la liste des actions.

ALTER TABLE public.erp_authorization_audit ADD COLUMN IF NOT EXISTS detail text;
ALTER TABLE public.erp_authorization_audit DROP CONSTRAINT erp_authorization_audit_action_check;
ALTER TABLE public.erp_authorization_audit ADD CONSTRAINT erp_authorization_audit_action_check CHECK (action = ANY (ARRAY[
  'role_created', 'role_updated', 'role_activated', 'role_deleted', 'permission_granted', 'permission_removed',
  'role_assigned', 'role_revoked', 'approval_separation_changed', 'user_renamed']));

-- Adresses des membres de la société de l'appelant. Aucune ligne pour qui n'est pas administrateur.
-- Sur site, l'adresse est dans qerp_identity.accounts ; au nuage, dans auth.users (sur site cette table n'a pas de
-- colonne email, d'où la lecture par to_jsonb).
CREATE OR REPLACE FUNCTION public.member_emails() RETURNS TABLE (user_id uuid, email text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.id, COALESCE(a.email, to_jsonb(u) ->> 'email')
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    LEFT JOIN qerp_identity.accounts a ON a.user_id = p.id
   WHERE p.tenant_id = public.get_user_tenant_id(auth.uid()) AND public.is_tenant_admin();
$$;

CREATE OR REPLACE FUNCTION public.set_member_name(_user uuid, _name text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _new text := btrim(_name); _old text;
BEGIN
  IF _tenant IS NULL OR NOT public.is_tenant_admin() THEN
    RAISE EXCEPTION 'Rôle administrateur requis dans la société courante' USING ERRCODE = '42501';
  END IF;
  IF COALESCE(_new, '') = '' OR length(_new) > 120 OR _new ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'Nom obligatoire (120 caractères au plus)' USING ERRCODE = '22023';
  END IF;
  SELECT p.full_name INTO _old FROM public.profiles p WHERE p.id = _user AND p.tenant_id = _tenant FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Utilisateur introuvable dans la société' USING ERRCODE = '42501'; END IF;
  IF _old IS NOT DISTINCT FROM _new THEN RETURN; END IF;
  UPDATE public.profiles SET full_name = _new, updated_at = now() WHERE id = _user;
  INSERT INTO public.erp_authorization_audit (tenant_id, actor_id, action, target_user_id, detail)
  VALUES (_tenant, auth.uid(), 'user_renamed', _user, COALESCE(NULLIF(btrim(_old), ''), 'Sans nom') || ' → ' || _new);
END $$;

REVOKE ALL ON FUNCTION public.member_emails() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_member_name(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.member_emails() TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_member_name(uuid, text) TO authenticated;
