-- CRM, lot 3 (V642, V643) : joué par qerp_api, sous les règles d'accès, sur les deux sociétés de sales-document-fixture.sql.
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
CREATE FUNCTION pg_temp.contact(_tenant uuid, _name text, _email text DEFAULT NULL, _company text DEFAULT NULL) RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO public.crm_contacts(tenant_id, full_name, email, company) VALUES (_tenant, _name, _email, _company) RETURNING id $$;
CREATE FUNCTION pg_temp.c(_id uuid) RETURNS public.crm_contacts LANGUAGE sql AS $$ SELECT * FROM public.crm_contacts WHERE id = _id $$;

DO $test$
DECLARE
  a test_support.sales_sources%ROWTYPE; b test_support.sales_sources%ROWTYPE;
  awa uuid; twin uuid; other uuid; free uuid; foreign_contact uuid; deal uuid; deal2 uuid; p uuid; customer uuid; quote uuid; r jsonb; agent uuid; stranger uuid;
BEGIN
  SELECT * INTO STRICT a FROM test_support.sales_sources WHERE company = 1;
  SELECT * INTO STRICT b FROM test_support.sales_sources WHERE company = 2;
  SELECT actor INTO STRICT agent FROM test_support.sales_actors WHERE company = 1 AND role_name = 'crm_agent';
  SELECT actor INTO STRICT stranger FROM test_support.sales_actors WHERE company = 2 AND role_name = 'crm_agent';

  -- ─── Fiche : valeurs, auteur, commercial ───
  PERFORM test_support.sales_act(1, 'crm_agent');
  INSERT INTO public.crm_contacts(tenant_id, full_name, email, phone, created_by, anonymized_at)
    VALUES (a.tenant, '  Awa Diop ', ' Awa@Exemple.INVALID ', ' ', stranger, now()) RETURNING id INTO awa;
  ASSERT ((pg_temp.c(awa)).full_name, (pg_temp.c(awa)).email, (pg_temp.c(awa)).created_by, (pg_temp.c(awa)).owner_id) = ('Awa Diop', 'awa@exemple.invalid', agent, agent);
  ASSERT (pg_temp.c(awa)).phone IS NULL AND (pg_temp.c(awa)).anonymized_at IS NULL;
  PERFORM pg_temp.refused(format('SELECT pg_temp.contact(%L, %L)', a.tenant, ' '), 'QG100', '%nom');
  PERFORM pg_temp.refused(format('SELECT pg_temp.contact(%L, %L, %L)', a.tenant, 'X', 'pas-un-mail'), 'QG100', 'E-mail invalide%');
  PERFORM pg_temp.refused(format('UPDATE public.crm_contacts SET status = %L WHERE id = %L', 'supprimé', awa), 'QG100');
  PERFORM pg_temp.refused(format('UPDATE public.crm_contacts SET owner_id = %L WHERE id = %L', stranger, awa), 'QG100', '%membre de la société');
  UPDATE public.crm_contacts SET anonymized_at = now(), created_by = stranger WHERE id = awa;
  ASSERT (pg_temp.c(awa)).anonymized_at IS NULL AND (pg_temp.c(awa)).created_by = agent;

  -- ─── Un e-mail, un contact : à la saisie, à la modification, dans un même envoi ; chaque société a les siens ───
  PERFORM pg_temp.refused(format('SELECT pg_temp.contact(%L, %L, %L)', a.tenant, 'Autre', 'AWA@exemple.invalid'), 'QG100', '%déjà celui du contact « Awa Diop »');
  PERFORM pg_temp.refused(format('INSERT INTO public.crm_contacts(tenant_id, full_name, email) VALUES (%1$L,%2$L,%3$L), (%1$L,%4$L,%3$L)', a.tenant, 'U', 'u@x.io', 'V'), 'QG100');
  twin := pg_temp.contact(a.tenant, 'Awa D.', NULL, 'Forages du Sahel');
  PERFORM pg_temp.refused(format('UPDATE public.crm_contacts SET email = %L WHERE id = %L', 'awa@exemple.invalid', twin), 'QG100');
  UPDATE public.crm_contacts SET email = 'awa@exemple.invalid', notes = 'inchangé' WHERE id = awa;
  PERFORM test_support.sales_act(2, 'crm_agent');
  foreign_contact := pg_temp.contact(b.tenant, 'Awa ailleurs', 'awa@exemple.invalid');
  PERFORM pg_temp.refused(format('UPDATE public.crm_contacts SET customer_id = %L WHERE id = %L', a.customer, foreign_contact), '23503');
  PERFORM test_support.sales_act(1, 'admin');
  ASSERT (public.crm_settings_get()->>'unique_contact_email')::boolean AND NOT (public.crm_settings_save('{"unique_contact_email":false}')->>'unique_contact_email')::boolean;
  UPDATE public.crm_contacts SET email = 'awa@exemple.invalid' WHERE id = twin;
  PERFORM public.crm_settings_save('{"unique_contact_email":true}');
  PERFORM test_support.sales_act(1, 'crm_agent');
  UPDATE public.crm_contacts SET phone = '+226 70 00 00 00' WHERE id = twin; -- doublon ancien : le reste de la fiche se modifie encore

  -- ─── Proposition par l'agent, préremplie ; validation réservée ───
  deal := public.crm_opportunity_save(jsonb_build_object('name', 'Forage', 'contact_id', twin));
  p := public.crm_customer_propose(twin);
  ASSERT public.crm_customer_propose(twin, '{"tax_id":"IFU 001-22","address":"Kaya"}') = p, 'une seule proposition en attente';
  r := public.crm_customer_proposals_read();
  ASSERT jsonb_array_length(r->'proposals') = 1 AND r->'proposals'->0 @> '{"name":"Forages du Sahel","email":"awa@exemple.invalid","tax_id":"IFU 001-22","contact_name":"Awa D.","proposed_by_name":"crm_agent"}', r::text;
  ASSERT jsonb_array_length(r->'proposals'->0->'matches') = 0 AND r->'defaults' ? 'credit_limit';
  ASSERT EXISTS (SELECT FROM public.erp_alerts WHERE source_key = 'crm-customer:' || p AND NOT is_resolved AND params = '{"customer":"Forages du Sahel"}');
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_decide(%L, %L)', p, 'create'), '42501');
  PERFORM pg_temp.refused(format('INSERT INTO public.crm_customer_proposals(tenant_id, contact_id, name) VALUES (%L, %L, %L)', a.tenant, twin, 'X'), '42501');
  PERFORM pg_temp.refused(format('UPDATE public.crm_customer_proposals SET status = %L', 'accepted'), '42501');
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_propose(%L)', foreign_contact), 'QG100');
  PERFORM test_support.sales_act(2, 'crm_manager');
  ASSERT jsonb_array_length(public.crm_customer_proposals_read()->'proposals') = 0 AND (SELECT count(*) FROM public.crm_customer_proposals) = 0;
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_decide(%L, %L)', p, 'create'), 'QG100', 'Proposition introuvable');

  PERFORM test_support.sales_act(1, 'crm_manager');
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_decide(%L, %L)', p, 'reject'), 'QG100', '%motif du refus');
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_decide(%L, %L, %L, %L)', p, 'link', '{}', b.customer), 'QG100', 'Choisissez un client%');
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_decide(%L, %L, %L)', p, 'create', '{"name":" test CUSTOMER "}'), 'QG100', 'Un client porte déjà%');
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_decide(%L, %L, %L)', p, 'create', '{"credit_limit":-1}'), 'QG100');
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_decide(%L, %L, %L)', p, 'create', '{"payment_terms":400}'), 'QG100');
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_decide(%L, %L, %L)', p, 'create', '{"currency":"ZZZ"}'), 'QG030');
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_decide(%L, %L)', p, 'autre'), '22023');
  customer := public.crm_customer_decide(p, 'create', '{"credit_limit":250000,"payment_terms":45}');
  ASSERT (SELECT (k.tenant_id, k.name, k.tax_id, k.address, k.credit_limit, k.payment_terms, k.status) = (a.tenant, 'Forages du Sahel', 'IFU 001-22', 'Kaya', 250000, 45, 'active') FROM public.customers k WHERE k.id = customer);
  ASSERT (pg_temp.c(twin)).customer_id = customer AND public.crm_opportunities_read(deal)->0->>'customer_id' = customer::text;
  ASSERT EXISTS (SELECT FROM public.erp_alerts WHERE source_key = 'crm-customer:' || p AND is_resolved);
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_decide(%L, %L)', p, 'create'), 'QG100', '%déjà été traitée');
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_propose(%L)', twin), 'QG100', '%déjà rattaché%');
  -- Une nouvelle affaire de ce contact a son client sans qu'on le choisisse.
  deal2 := public.crm_opportunity_save(jsonb_build_object('name', 'Pompe', 'contact_id', twin));
  ASSERT public.crm_opportunities_read(deal2)->0->>'customer_id' = customer::text;

  -- ─── Client existant reconnu, rattachement, refus ───
  free := pg_temp.contact(a.tenant, 'Moussa', 'moussa@exemple.invalid', 'TEST customer');
  p := public.crm_customer_propose(free);
  ASSERT public.crm_customer_proposals_read()->'proposals'->0->'matches'->0->>'id' = a.customer::text;
  ASSERT public.crm_customer_decide(p, 'reject', _reason => 'Déjà connu') IS NULL AND (pg_temp.c(free)).customer_id IS NULL;
  p := public.crm_customer_propose(free);
  ASSERT public.crm_customer_decide(p, 'link', _customer_id => a.customer) = a.customer AND (pg_temp.c(free)).customer_id = a.customer;

  -- ─── Le devis rattache le contact et ferme la proposition devenue inutile ───
  other := pg_temp.contact(a.tenant, 'Fatou', 'fatou@exemple.invalid');
  p := public.crm_customer_propose(other);
  quote := public.convert_opportunity_to_quote(public.crm_opportunity_save(jsonb_build_object('name', 'Devis', 'contact_id', other)), a.customer);
  ASSERT (pg_temp.c(other)).customer_id = a.customer AND (SELECT status = 'accepted' AND customer_id = a.customer FROM public.crm_customer_proposals WHERE id = p);

  -- ─── Fusion ───
  PERFORM test_support.sales_act(1, 'crm_agent');
  PERFORM pg_temp.refused(format('SELECT public.crm_contacts_merge(%L, ARRAY[%L]::uuid[])', awa, twin), '42501');
  INSERT INTO public.crm_activities(tenant_id, contact_id, type, subject, notes, due_at) VALUES (a.tenant, twin, 'call', 'Appeler Awa', 'mobile personnel', now() + interval '1 day');
  PERFORM test_support.sales_act(1, 'admin');
  PERFORM pg_temp.refused(format('SELECT public.crm_contacts_merge(%1$L, ARRAY[%1$L]::uuid[])', awa), 'QG100', 'Choisissez au moins deux%');
  PERFORM pg_temp.refused(format('SELECT public.crm_contacts_merge(%L, ARRAY[%L]::uuid[])', awa, foreign_contact), 'QG100', 'Contact introuvable%');
  PERFORM pg_temp.refused(format('SELECT public.crm_contacts_merge(%L, ARRAY[%L]::uuid[])', twin, other), 'QG100', '%clients différents%');
  PERFORM public.crm_contacts_merge(awa, ARRAY[twin, twin, awa]);
  ASSERT (SELECT (c.full_name, c.company, c.phone, c.customer_id, c.notes) = ('Awa Diop', 'Forages du Sahel', '+226 70 00 00 00', customer, 'inchangé') FROM public.crm_contacts c WHERE c.id = awa);
  ASSERT NOT EXISTS (SELECT FROM public.crm_contacts WHERE id = twin);
  ASSERT public.crm_opportunities_read(deal)->0->>'contact_name' = 'Awa Diop' AND (SELECT count(*) FROM public.crm_activities WHERE contact_id = awa AND type = 'call') = 1;
  ASSERT (SELECT count(*) FROM public.crm_customer_proposals WHERE contact_id = awa) = 1;

  -- ─── Anonymisation : plus aucune trace de la personne, l'affaire reste ───
  PERFORM test_support.sales_act(1, 'crm_agent');
  PERFORM pg_temp.refused(format('SELECT public.crm_contact_anonymize(%L, %L)', awa, 'x'), '42501');
  PERFORM test_support.sales_act(1, 'admin');
  PERFORM pg_temp.refused(format('SELECT public.crm_contact_anonymize(%L, %L)', awa, ' '), 'QG100');
  PERFORM pg_temp.refused(format('SELECT public.crm_contact_anonymize(%L, %L)', foreign_contact, 'x'), 'QG100', 'Contact introuvable');
  PERFORM public.crm_contact_anonymize(awa, 'Demande de la personne');
  ASSERT to_jsonb(pg_temp.c(awa))::text !~* 'awa|sahel|\+226' AND (pg_temp.c(awa)).status = 'archived' AND (pg_temp.c(awa)).anonymized_by = auth.uid();
  ASSERT NOT EXISTS (SELECT FROM public.crm_activities x WHERE x.contact_id = awa AND (x.subject ~* 'awa' OR x.notes ~* 'mobile' OR (x.type = 'call' AND x.completed_at IS NULL)));
  ASSERT NOT EXISTS (SELECT FROM public.crm_customer_proposals WHERE contact_id = awa) AND NOT EXISTS (SELECT FROM public.erp_alerts WHERE title LIKE '%Forages du Sahel%');
  ASSERT public.crm_opportunities_read(deal)->0->>'contact_name' = 'Contact anonymisé';
  PERFORM pg_temp.refused(format('UPDATE public.crm_contacts SET full_name = %L WHERE id = %L', 'Awa', awa), 'QG100', 'Contact anonymisé%');
  PERFORM pg_temp.refused(format('SELECT public.crm_contact_anonymize(%L, %L)', awa, 'x'), 'QG100', '%déjà anonymisé');
  PERFORM pg_temp.refused(format('SELECT public.crm_customer_propose(%L)', awa), 'QG100');
  PERFORM pg_temp.contact(a.tenant, 'Awa Diop', 'awa@exemple.invalid'); -- l'adresse est libre de nouveau

  -- ─── Client supprimé : le contact reste, sans client ───
  customer := public.crm_customer_decide(public.crm_customer_propose(pg_temp.contact(a.tenant, 'Client éphémère')), 'create');
  DELETE FROM public.customers WHERE id = customer;
  ASSERT (SELECT count(*) = 1 AND bool_and(customer_id IS NULL) FROM public.crm_contacts WHERE full_name = 'Client éphémère');
END $test$;
