-- CRM, lot 6 (V714) : joué par qerp_api, sous les règles d'accès, sur les deux sociétés de sales-document-fixture.sql.
CREATE FUNCTION pg_temp.refused(_sql text, _state text, _like text DEFAULT '%') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = _state AND SQLERRM LIKE _like THEN RETURN; END IF;
    RAISE EXCEPTION 'Refus inattendu pour [%] : % %', _sql, SQLSTATE, SQLERRM USING ERRCODE = 'XX000';
  END;
  RAISE EXCEPTION 'Accepté à tort : %', _sql USING ERRCODE = 'XX000';
END $$;

DO $test$
DECLARE r jsonb; a uuid; agent uuid;
BEGIN
  SELECT tenant INTO STRICT a FROM test_support.sales_sources WHERE company = 1;
  SELECT actor INTO STRICT agent FROM test_support.sales_actors WHERE company = 1 AND role_name = 'crm_agent';

  -- ─── Sans rien saisir : nom et société connus, valeurs à vérifier ───
  PERFORM test_support.sales_act(1, 'crm_agent');
  r := public.crm_card_read();
  ASSERT r @> '{"full_name":"crm_agent","saved":false}' AND r->>'company' = (SELECT coalesce(legal_name, name) FROM public.tenants WHERE id = a), r::text;

  -- ─── Saisie contrôlée et nettoyée ───
  PERFORM pg_temp.refused($q$SELECT public.crm_card_save('{"phone":"appelez-moi"}')$q$, 'QG100', 'Téléphone invalide%');
  PERFORM pg_temp.refused($q$SELECT public.crm_card_save('{"email":"pas-un-mail"}')$q$, 'QG100', 'E-mail invalide%');
  PERFORM pg_temp.refused(format('SELECT public.crm_card_save(%L)', jsonb_build_object('position', repeat('x', 121))), 'QG100', 'La fonction%');
  r := public.crm_card_save(E'{"position":"  Ingénieure\\n commerciale ","phone":"+226 70 00 00 00","email":" Awa@Exemple.INVALID ","full_name":"Usurpée","company":"Autre"}');
  ASSERT r @> '{"position":"Ingénieure commerciale","phone":"+226 70 00 00 00","email":"awa@exemple.invalid","full_name":"crm_agent","saved":true}' AND r->>'company' <> 'Autre', r::text;
  r := public.crm_card_save('{"phone":""}');
  ASSERT r->>'phone' IS NULL AND r->>'position' = 'Ingénieure commerciale', 'effacer une valeur la retire, le reste demeure';
  PERFORM public.crm_card_save('{"phone":"+226 70 00 00 00"}');

  -- ─── Chacun la sienne : ni écriture directe, ni lecture d'un collègue ou d'une autre société ───
  ASSERT (SELECT count(*) FROM public.crm_cards) = 1;
  PERFORM pg_temp.refused(format('UPDATE public.crm_cards SET phone = NULL WHERE user_id = %L', agent), '42501');
  PERFORM pg_temp.refused(format('INSERT INTO public.crm_cards(tenant_id, user_id) VALUES (%L, %L)', a, agent), '42501');
  PERFORM pg_temp.refused($q$SELECT public.crm_settings_save('{"cards_enabled":false}')$q$, '42501');
  PERFORM test_support.sales_act(1, 'admin');
  ASSERT (SELECT count(*) FROM public.crm_cards) = 0 AND NOT (public.crm_card_read()->>'saved')::boolean;
  PERFORM test_support.sales_act(2, 'crm_agent');
  ASSERT (SELECT count(*) FROM public.crm_cards) = 0 AND NOT (public.crm_card_read()->>'saved')::boolean;

  -- ─── La société choisit ce que montrent ses cartes ───
  PERFORM test_support.sales_act(1, 'admin');
  PERFORM pg_temp.refused($q$SELECT public.crm_settings_save('{"card_fields":["salaire"]}')$q$, 'QG100', 'Information inconnue%');
  PERFORM pg_temp.refused($q$SELECT public.crm_settings_save('{"card_fields":null}')$q$, 'QG100', 'Information inconnue%');
  PERFORM pg_temp.refused($q$SELECT public.crm_settings_save('{"card_website":"mon site"}')$q$, 'QG100', 'Adresse du site%');
  ASSERT public.crm_settings_save('{"card_website":"HTTPS://exemple.invalid/Accueil"}')->>'card_website' = 'https://exemple.invalid/Accueil';
  r := public.crm_settings_save('{"card_website":" www.exemple.invalid ","card_fields":["email","website","email"]}');
  ASSERT r->>'card_website' = 'https://www.exemple.invalid' AND r->'card_fields' = '["email","website"]' AND (r->>'win_on_order')::boolean, r::text;
  PERFORM pg_temp.refused($q$SELECT public.crm_settings_save('{"card_template":"baroque"}')$q$, 'QG100', 'Modèle%');
  PERFORM pg_temp.refused($q$SELECT public.crm_settings_save('{"card_template":null}')$q$, 'QG100', 'Modèle%');
  PERFORM pg_temp.refused($q$SELECT public.crm_settings_save('{"card_color":"rouge"}')$q$, 'QG100', 'Couleur%');
  PERFORM public.crm_settings_save('{"card_template":"elegant","card_color":"#C8102E"}');
  PERFORM public.set_company_identity((SELECT to_jsonb(t) FROM public.tenants t WHERE t.id = a) || '{"logo":"data:image/png;base64,iVBORw0KGgo="}');
  PERFORM test_support.sales_act(1, 'crm_agent');
  r := public.crm_card_read();
  ASSERT r @> '{"template":"elegant","color":"#c8102e","logo":"data:image/png;base64,iVBORw0KGgo="}', r::text;
  ASSERT r->>'website' = 'https://www.exemple.invalid' AND NOT r ? 'phone' AND NOT r ? 'position' AND NOT r ? 'address', r::text;
  PERFORM public.crm_card_save('{"email":"awa.diop@exemple.invalid"}');
  ASSERT (SELECT (c.phone, c.email) = ('+226 70 00 00 00', 'awa.diop@exemple.invalid') FROM public.crm_cards c), 'une information masquée garde sa valeur';
  PERFORM test_support.sales_act(2, 'crm_agent');
  r := public.crm_card_read();
  ASSERT r->>'website' IS NULL AND r->>'logo' IS NULL AND r->>'template' = 'classic', 'le réglage reste dans sa société';

  -- ─── Désactivées ───
  PERFORM test_support.sales_act(1, 'admin');
  PERFORM public.crm_settings_save('{"cards_enabled":false,"card_website":""}');
  ASSERT public.crm_settings_get()->>'card_website' IS NULL;
  PERFORM pg_temp.refused('SELECT public.crm_card_read()', 'QG100', '%désactivées%');
  PERFORM pg_temp.refused($q$SELECT public.crm_card_save('{}')$q$, 'QG100', '%désactivées%');
END $test$;
