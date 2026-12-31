-- Double authentification (V701) : gestes de l'exploitant, sur site comme dans le nuage. Rôle propriétaire requis.
-- Simulation par défaut ; -v appliquer=oui pour enregistrer.
--
--   Dernier administrateur ayant perdu téléphone ET codes de secours (sinon, un autre administrateur le fait à l'écran) :
--     psql … -v utilisateur=<uuid> [-v appliquer=oui] -f scripts/identite/double-authentification.sql
--   Règle d'une société (off, privileged ou everyone). Pour la société des parcours automatiques, qui n'ont pas de téléphone :
--     psql … -v societe=<uuid> -v politique=off [-v appliquer=oui] -f scripts/identite/double-authentification.sql
--
-- Vérifiez l'identité de la personne avant de retirer son second facteur : après ce geste, son mot de passe suffit pour
-- en enregistrer un nouveau.
\set ON_ERROR_STOP on
\if :{?appliquer}
\else
  \set appliquer non
\endif
SELECT :'appliquer' = 'oui' AS enregistrer \gset
BEGIN;
\if :{?utilisateur}
  SELECT p.id, p.full_name, t.name AS societe, qerp_identity.mfa_has_factor(p.id) AS double_authentification
    FROM public.profiles p LEFT JOIN public.tenants t ON t.id = p.tenant_id WHERE p.id = :'utilisateur'::uuid;
  SELECT qerp_identity.mfa_clear(p.id, NULL, 'admin_reset') IS NOT NULL AS retiree FROM public.profiles p WHERE p.id = :'utilisateur'::uuid;
  INSERT INTO qerp_identity.events (user_id, event, detail)
  SELECT id, 'mfa_admin_reset', 'exploitant' FROM public.profiles WHERE id = :'utilisateur'::uuid;
\endif
\if :{?societe}
  INSERT INTO qerp_identity.tenant_security (tenant_id, mfa_policy) VALUES (:'societe'::uuid, :'politique')
  ON CONFLICT (tenant_id) DO UPDATE SET mfa_policy = EXCLUDED.mfa_policy, updated_at = now(), updated_by = NULL;
  SELECT t.name AS societe, s.mfa_policy AS regle FROM qerp_identity.tenant_security s JOIN public.tenants t ON t.id = s.tenant_id
   WHERE s.tenant_id = :'societe'::uuid;
\endif
\if :enregistrer
  COMMIT;
  \echo 'Enregistré.'
\else
  ROLLBACK;
  \echo 'Simulation : rien n''a été enregistré (-v appliquer=oui pour enregistrer).'
\endif
