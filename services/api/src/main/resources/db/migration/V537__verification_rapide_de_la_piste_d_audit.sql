-- V537 : vérification de la chaîne d'audit en une seule lecture, au lieu d'un appel de fonction par événement.
-- Tous les événements restent recalculés (aucun échantillon). La formule est celle de gl_audit_hash (V120), écrite sur place :
-- si l'une changeait sans l'autre, chaque événement serait signalé « Contenu modifié » (PisteAuditChaineeIT).
CREATE OR REPLACE FUNCTION public.gl_audit_chain_breaks()
RETURNS TABLE(seq bigint, created_at timestamp with time zone, action text, entry_id uuid, problem text)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH chaine AS (
    SELECT a.seq, a.created_at, a.action, a.entry_id,
           a.prev_hash IS DISTINCT FROM lag(a.hash, 1, repeat('0', 64)) OVER (ORDER BY a.seq) AS lien_rompu,
           a.hash IS DISTINCT FROM encode(pg_catalog.sha256(convert_to(concat_ws('|', 'qerp-audit-v2', a.tenant_id::text, a.seq::text,
             COALESCE(a.batch_id, ''), COALESCE(a.entry_id::text, ''), COALESCE(a.action, ''), COALESCE(a.user_name, ''), COALESCE(a.details, ''),
             COALESCE(a.snapshot::text, ''), to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
             COALESCE(a.prev_hash, '')), 'UTF8')), 'hex') AS contenu_modifie
      FROM public.gl_audit_logs a WHERE a.tenant_id = (SELECT public.get_user_tenant_id(auth.uid()))
  )
  SELECT c.seq, c.created_at, c.action, c.entry_id, p.problem
    FROM chaine c CROSS JOIN LATERAL (VALUES
           (1, c.lien_rompu, 'Lien rompu : le maillon ne cite pas l''empreinte du précédent (événement supprimé ou inséré)'),
           (2, c.contenu_modifie, 'Contenu modifié : l''empreinte ne correspond plus à l''événement')) p(ordre, vrai, problem)
   WHERE (c.lien_rompu OR c.contenu_modifie) AND p.vrai
   ORDER BY c.seq, p.ordre
$$;
