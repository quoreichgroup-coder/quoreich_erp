-- Comptes du tutoriel du grand livre en MODE NUAGE (tests/e2e/tutoriel/grand-livre.spec.ts, E2E_TUTORIEL_NUAGE=1).
-- Projet de RECETTE (décision DIR-02) ; production seulement avec la levée explicite du propriétaire (20/12/2026,
-- tutoriel GL uniquement, société « Tutoriel GL <run> » distincte des sociétés réelles).
--
--   psql "$SUPABASE_STAGING_DB_URL" -v run=<TUTO_RUN> -v password=<E2E_TUTORIEL_PASSWORD> --single-transaction \
--        -f scripts/e2e/comptes-tutoriel.sql
--
-- Crée tuto-admin-<run>@quoreich-tutoriel.invalid et tuto-compta-<run>@quoreich-tutoriel.invalid, CONFIRMÉS (le nuage
-- exige la confirmation par e-mail, ces adresses n'en reçoivent pas) et SANS société : le tutoriel crée sa société et
-- invite le comptable par les écrans. Un run déjà utilisé est refusé : chaque exécution a ses comptes neufs.
-- Même méthode que scripts/e2e/compte-de-test.sql ; le profil vient du déclencheur on_auth_user_created.

-- « IS NOT NULL » : ne jamais afficher le mot de passe dans la sortie de psql.
SELECT set_config('qerp.tuto_run', :'run', true) IS NOT NULL
   AND set_config('qerp.tuto_password', :'password', true) IS NOT NULL AS parametres_lus;

DO $$
DECLARE
  _run text := current_setting('qerp.tuto_run');
  _email text;
  _nom text;
  _id uuid;
BEGIN
  IF _run !~ '^[0-9]{12}$' THEN
    RAISE EXCEPTION 'TUTO_RUN attendu sur 12 chiffres (AAMMJJhhmmss), reçu %', _run;
  END IF;
  IF length(current_setting('qerp.tuto_password')) < 12 THEN
    RAISE EXCEPTION 'Mot de passe trop court (12 caractères au moins)';
  END IF;
  FOREACH _email IN ARRAY ARRAY['tuto-admin-' || _run || '@quoreich-tutoriel.invalid', 'tuto-compta-' || _run || '@quoreich-tutoriel.invalid'] LOOP
    IF EXISTS (SELECT 1 FROM auth.users WHERE email = _email) THEN
      RAISE EXCEPTION 'Le compte % existe déjà : choisir un nouveau TUTO_RUN', _email;
    END IF;
    _nom := CASE WHEN _email LIKE 'tuto-admin-%' THEN 'Awa Administratrice' ELSE 'Issa Comptable' END;
    _id := gen_random_uuid();
    INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, recovery_token, email_change_token_new, email_change)
    VALUES ('00000000-0000-0000-0000-000000000000', _id, 'authenticated', 'authenticated', _email,
            extensions.crypt(current_setting('qerp.tuto_password'), extensions.gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', _nom), now(), now(),
            '', '', '', '');
    INSERT INTO auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
    VALUES (gen_random_uuid(), _id, _id::text, 'email',
            jsonb_build_object('sub', _id::text, 'email', _email, 'email_verified', true), now(), now(), now());
    INSERT INTO public.profiles (id, full_name) VALUES (_id, _nom) ON CONFLICT (id) DO NOTHING;
    RAISE NOTICE 'Compte du tutoriel % prêt (%)', _email, _id;
  END LOOP;
END $$;
