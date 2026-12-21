-- V412 : droits du rôle anon et privilèges par défaut alignés sur la base de référence (sur site).
--
-- Constat du 20/12/2026 (manifeste comparer-droits-nuage, GL-WP24) : au nuage seulement, les privilèges par
-- défaut de Supabase donnent directement à anon (clé publiable, sans session) l'exécution de 91 fonctions
-- dont PUBLIC a été retiré, entre autres get_user_tenant_id(uuid), has_role(uuid, app_role) et les six
-- has_*_perm : à partir d'un uuid d'utilisateur elles révèlent sa société et ses rôles. Anon reçoit aussi tous
-- les droits sur 234 tables (la RLS les bloque, mais la base de référence n'en donne aucun).
--
-- Sur site, anon n'a aucun droit direct : ce qu'il exécute lui vient de PUBLIC. Retirer les droits DIRECTS
-- d'anon garde donc exactement ce que PUBLIC accorde et ne change rien sur site.
-- Les privilèges par défaut du rôle propriétaire (postgres) sont alignés de même pour que les objets futurs
-- ne dérivent plus : plus rien pour anon, plus d'exécution directe pour authenticated (une fonction reste
-- exécutable par PUBLIC tant qu'une migration ne le retire pas, comme sur site). Ceux de supabase_admin
-- (plateforme) ne sont pas modifiables par ce rôle et ne concernent pas les objets des migrations.

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon;

-- Copie interne orpheline de next_document_number (nuage seulement) : la fonction publique n'est plus une
-- enveloppe et ne l'appelle pas.
DO $orpheline$
BEGIN
  IF to_regprocedure('qerp_module_internal.next_document_number(uuid,text,date)') IS NOT NULL
     AND position('qerp_module_internal' IN (SELECT prosrc FROM pg_proc WHERE oid = 'public.next_document_number(uuid,text,date)'::regprocedure)) = 0 THEN
    DROP FUNCTION qerp_module_internal.next_document_number(uuid, text, date);
    RAISE NOTICE 'Copie interne orpheline retirée : next_document_number';
  END IF;
END
$orpheline$;
