-- CRM, lot 2 (V623, V624) : joué par qerp_api, sous les règles d'accès, sur les deux sociétés de sales-document-fixture.sql.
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
-- Liste en vigueur, son empreinte, et l'enregistrement tel que l'écran le fait.
CREATE FUNCTION pg_temp.rows_of(_kind text) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.crm_lists_get()->_kind->'rows' $$;
CREATE FUNCTION pg_temp.save(_kind text, _rows jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT public.crm_list_save(_kind, _rows, public.crm_lists_get()->_kind->>'seen')->_kind->'rows' $$;
CREATE FUNCTION pg_temp.codes(_rows jsonb) RETURNS text LANGUAGE sql AS $$ SELECT string_agg(e->>'code', ',' ORDER BY n) FROM jsonb_array_elements(_rows) WITH ORDINALITY t(e, n) $$;
CREATE FUNCTION pg_temp.without(_rows jsonb, _code text) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_agg(e ORDER BY n) FROM jsonb_array_elements(_rows) WITH ORDINALITY t(e, n) WHERE e->>'code' <> _code $$;
CREATE FUNCTION pg_temp.put(_rows jsonb, _code text, _patch jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT jsonb_agg(CASE WHEN e->>'code' = _code THEN e || _patch ELSE e END ORDER BY n) FROM jsonb_array_elements(_rows) WITH ORDINALITY t(e, n) $$;

DO $test$
DECLARE
  a test_support.sales_sources%ROWTYPE; b test_support.sales_sources%ROWTYPE;
  l jsonb; r jsonb; seen text; deal uuid; second uuid; lost uuid; contact uuid; k text; number text;
BEGIN
  SELECT * INTO STRICT a FROM test_support.sales_sources WHERE company = 1;
  SELECT * INTO STRICT b FROM test_support.sales_sources WHERE company = 2;

  -- ─── Listes de départ, sans rien copier dans la société ───
  PERFORM test_support.sales_act(1, 'crm_agent');
  ASSERT (SELECT count(*) FROM public.crm_list_values) = 0;
  ASSERT pg_temp.codes(pg_temp.rows_of('stage')) = 'lead,qualified,proposal,negotiation,won,lost';
  ASSERT (SELECT bool_and((e->>'standard')::boolean AND (e->>'is_active')::boolean) FROM jsonb_array_elements(pg_temp.rows_of('source')) e);
  PERFORM pg_temp.refused($q$SELECT pg_temp.save('source', pg_temp.rows_of('source'))$q$, '42501');
  PERFORM pg_temp.refused(format($q$INSERT INTO public.crm_list_values(tenant_id, kind, code, label, position) VALUES (%L, 'source', 'x', 'X', 1)$q$, a.tenant), '42501');

  -- ─── Étapes : ajout, ordre, nom, probabilité ───
  PERFORM test_support.sales_act(1, 'admin');
  seen := public.crm_lists_get()->'stage'->>'seen';
  l := pg_temp.rows_of('stage');
  l := pg_temp.put(l, 'qualified', '{"label":"Besoin confirmé","probability":25}');
  l := pg_temp.put(l, 'won', '{"label":"Signé","probability":3,"is_active":false}');
  l := pg_temp.without(l, 'lead') || jsonb_build_object('label', 'Éligible  & visité', 'probability', 45);
  l := pg_temp.save('stage', l);
  ASSERT pg_temp.codes(l) = 'qualified,proposal,negotiation,eligible_visite,won,lost', l::text;
  ASSERT l->4 @> '{"label":"Signé","probability":100,"is_active":true,"standard":false}' AND l->1 @> '{"standard":true}', l::text;
  PERFORM pg_temp.refused(format('SELECT public.crm_list_save(%L, %L, %L)', 'stage', l, seen), '40001');
  FOR k, r IN SELECT * FROM (VALUES
      ('liste vide', '[]'::jsonb), ('sans « perdu »', pg_temp.without(l, 'lost')), ('code inventé', l || '[{"code":"pirate","label":"X","probability":1}]'),
      ('code en double', l || jsonb_build_array(l->0)), ('libellé en double', pg_temp.put(l, 'proposal', '{"label":"besoin CONFIRMÉ"}')),
      ('libellé trop long', pg_temp.put(l, 'proposal', jsonb_build_object('label', repeat('x', 61)))), ('sans libellé', l || '[{"label":" ","probability":1}]'),
      ('probabilité', pg_temp.put(l, 'proposal', '{"probability":101}')), ('probabilité négative', pg_temp.put(l, 'proposal', '{"probability":-1}')),
      ('aucune étape ouverte', (SELECT jsonb_agg(e || '{"is_active":false}') FROM jsonb_array_elements(l) e))) t LOOP
    PERFORM pg_temp.refused(format('SELECT pg_temp.save(%L, %L)', 'stage', r), 'QG100');
  END LOOP;
  ASSERT pg_temp.rows_of('stage') = l, 'un refus ne change rien';

  -- ─── Affaires : première étape, probabilité, journal et numéro ───
  PERFORM test_support.sales_act(1, 'crm_manager');
  deal := public.crm_opportunity_save('{"name":"Première","opportunity_number":"PIRATE"}');
  second := public.crm_opportunity_save('{"name":"Seconde","stage":"eligible_visite"}');
  r := public.crm_opportunities_read(deal)->0;
  ASSERT r->>'stage' = 'qualified' AND (r->>'probability')::numeric = 25, r::text;
  number := r->>'opportunity_number';
  ASSERT number ~ ('^AFF-' || to_char(CURRENT_DATE, 'YYYY') || '-\d{5}$'), number;
  ASSERT right(public.crm_opportunities_read(second)->0->>'opportunity_number', 5)::integer = right(number, 5)::integer + 1;
  PERFORM pg_temp.refused($q$SELECT public.crm_opportunity_save('{"name":"X","stage":"lead"}')$q$, 'QG100', 'Étape inconnue ou désactivée%');
  lost := public.crm_opportunity_save('{"name":"Troisième"}');
  ASSERT right(public.crm_opportunities_read(lost)->0->>'opportunity_number', 5)::integer = right(number, 5)::integer + 2, 'un refus ne prend pas de numéro';
  PERFORM pg_temp.refused(format('UPDATE public.crm_opportunities SET opportunity_number = %L WHERE id = %L', 'AFF-1', deal), 'QG058');
  PERFORM public.crm_opportunity_save(jsonb_build_object('id', deal, 'stage', 'eligible_visite'));
  ASSERT (public.crm_opportunities_read(deal)->0->>'probability')::numeric = 45;
  ASSERT EXISTS (SELECT FROM public.crm_activities WHERE opportunity_id = deal AND subject = 'Étape : Besoin confirmé → Éligible  & visité');

  -- ─── Valeur utilisée : ni supprimée ni perdue, seulement désactivée ───
  PERFORM test_support.sales_act(1, 'admin');
  PERFORM pg_temp.refused($q$SELECT pg_temp.save('stage', pg_temp.without(pg_temp.rows_of('stage'), 'eligible_visite'))$q$, 'QG100', '%désactivez%');
  PERFORM pg_temp.save('stage', pg_temp.put(pg_temp.rows_of('stage'), 'eligible_visite', '{"is_active":false}'));
  PERFORM test_support.sales_act(1, 'crm_manager');
  PERFORM public.crm_opportunity_save(jsonb_build_object('id', deal, 'notes', 'toujours modifiable', 'stage', 'eligible_visite'));
  PERFORM pg_temp.refused($q$SELECT public.crm_opportunity_save('{"name":"X","stage":"eligible_visite"}')$q$, 'QG100');

  -- ─── Motif de perte choisi dans la liste ───
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunity_save('{"id":"%s","stage":"lost","lost_reason":"texte seul"}')$q$, deal), 'QG100', 'Choisissez le motif%');
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunity_save('{"id":"%s","stage":"lost","lost_reason_code":"inconnu"}')$q$, deal), 'QG100', 'Motif de perte inconnu%');
  ASSERT public.crm_opportunities_bulk(ARRAY[deal], '{"stage":"lost","lost_reason_code":"competitor"}') = 1;
  ASSERT public.crm_opportunities_read(deal)->0->>'lost_reason_code' = 'competitor';
  ASSERT EXISTS (SELECT FROM public.crm_activities WHERE opportunity_id = deal AND notes = 'Concurrent choisi');
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunity_save('{"id":"%s","lost_reason_code":"price"}')$q$, deal), 'QG100', 'Affaire close%');
  PERFORM pg_temp.refused(format('SELECT public.crm_opportunity_reopen(%L, %L, %L)', deal, 'eligible_visite', 'x'), 'QG100', 'Choisissez une étape ouverte');
  PERFORM public.crm_opportunity_reopen(deal, 'proposal', 'Rappel');
  ASSERT public.crm_opportunities_read(deal)->0->>'lost_reason_code' IS NULL;

  -- ─── Sources : code ou libellé, texte ancien gardé ───
  PERFORM test_support.sales_act(1, 'admin');
  PERFORM pg_temp.save('source', pg_temp.rows_of('source') || '[{"label":"2iE Ouagadougou"},{"label":"!!!"}]');
  ASSERT pg_temp.codes(pg_temp.rows_of('source')) LIKE '%,v_2ie_ouagadougou,v', pg_temp.codes(pg_temp.rows_of('source'));
  PERFORM test_support.sales_act(1, 'crm_agent');
  INSERT INTO public.crm_contacts(tenant_id, full_name, source) VALUES (a.tenant, 'Contact A', ' 2IE ouagadougou ') RETURNING id INTO contact;
  ASSERT (SELECT source FROM public.crm_contacts WHERE id = contact) = 'v_2ie_ouagadougou';
  UPDATE public.crm_contacts SET source = 'Site web' WHERE id = contact;
  ASSERT (SELECT source FROM public.crm_contacts WHERE id = contact) = 'website';
  PERFORM pg_temp.refused(format('UPDATE public.crm_contacts SET source = %L WHERE id = %L', 'Inventée', contact), 'QG100', 'Source inconnue%');
  UPDATE public.crm_contacts SET source = '' WHERE id = contact;
  ASSERT (SELECT source IS NULL FROM public.crm_contacts WHERE id = contact);

  -- ─── Types d'activité ───
  PERFORM test_support.sales_act(1, 'admin');
  l := pg_temp.save('activity_type', pg_temp.put(pg_temp.rows_of('activity_type'), 'note', '{"is_active":false}') || '[{"label":"Export"},{"label":"Démonstration"}]');
  ASSERT pg_temp.codes(l) = 'task,call,email,meeting,note,export_2,demonstration', 'un code du journal ne se prend pas : ' || l::text;
  PERFORM test_support.sales_act(1, 'crm_agent');
  INSERT INTO public.crm_activities(tenant_id, opportunity_id, type, subject) VALUES (a.tenant, deal, 'demonstration', 'Démo');
  PERFORM pg_temp.refused(format('INSERT INTO public.crm_activities(tenant_id, opportunity_id, type, subject) VALUES (%L, %L, %L, %L)', a.tenant, deal, 'note', 'N'), 'QG100');
  PERFORM pg_temp.refused(format('INSERT INTO public.crm_activities(tenant_id, opportunity_id, type, subject) VALUES (%L, %L, %L, %L)', a.tenant, deal, 'inconnu', 'N'), 'QG100');

  -- ─── Autre société : ses propres listes et ses propres numéros ───
  PERFORM test_support.sales_act(2, 'crm_manager');
  ASSERT pg_temp.codes(pg_temp.rows_of('stage')) = 'lead,qualified,proposal,negotiation,won,lost' AND (SELECT count(*) FROM public.crm_list_values) = 0;
  ASSERT (SELECT bool_and(x.label <> 'Signé') FROM public.crm_list_rows(a.tenant) x), 'la liste d''une autre société n''est pas lisible';
  lost := public.crm_opportunity_save('{"name":"Société 2","stage":"lead"}');
  ASSERT public.crm_opportunities_read(lost)->0->>'opportunity_number' ~ '-0000[12]$';
  PERFORM pg_temp.refused($q$SELECT public.crm_opportunity_save('{"name":"X","stage":"eligible_visite"}')$q$, 'QG100');
  PERFORM pg_temp.refused(format('INSERT INTO public.crm_contacts(tenant_id, full_name, source) VALUES (%L, %L, %L)', b.tenant, 'B', 'v_2ie_ouagadougou'), 'QG100');

  -- ─── Commande confirmée et étape « Gagné » renommée : la règle tient toujours ───
  PERFORM test_support.sales_act(1, 'crm_manager');
  lost := public.convert_opportunity_to_quote(second, a.customer);
  PERFORM test_support.sales_act(1, 'sales_manager');
  PERFORM public.confirm_so(public.convert_quote_to_so(lost));
  PERFORM test_support.sales_act(1, 'crm_manager');
  ASSERT public.crm_opportunities_read(second)->0->>'stage' = 'won';
  ASSERT EXISTS (SELECT FROM public.crm_activities WHERE opportunity_id = second AND subject LIKE '%→ Signé');
END $test$;
