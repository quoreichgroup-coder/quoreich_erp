-- GL + Trésorerie (audit 53, constat T7) : l'écran filtrait les comptes de trésorerie sur 52 / 55 / 57 écrits en dur.
-- Une société sous un autre référentiel (PCG : 512, 530) ne pouvait créer ni banque ni caisse, alors que
-- guard_bank_account les accepte. L'écran lit désormais les mêmes préfixes que ce contrôle. Lecture seule, sous les droits de l'appelant (référentiel ouvert à tout utilisateur connecté).
CREATE FUNCTION public.treasury_account_prefixes()
RETURNS TABLE (account_type text, prefixes text[])
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT v.kind, x.prefixes
    FROM (VALUES ('bank', 'BANK'), ('cash', 'CASH'), ('mobile_money', 'MOBILE_MONEY')) AS v(kind, role)
    LEFT JOIN public.framework_role_expectations x
      ON x.role_code = v.role AND x.framework_code = public.chart_framework(public.get_user_tenant_id(auth.uid()))
$$;
REVOKE ALL ON FUNCTION public.treasury_account_prefixes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.treasury_account_prefixes() TO authenticated;
