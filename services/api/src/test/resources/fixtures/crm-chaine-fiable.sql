-- CRM, lot 1 (V620 à V622, motif de perte selon V710) : joué par qerp_api, sous les règles d'accès, sur les deux sociétés de sales-document-fixture.sql.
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
DECLARE
  a test_support.sales_sources%ROWTYPE; b test_support.sales_sources%ROWTYPE;
  agent uuid; manager uuid; foreigner uuid; tax uuid;
  mine uuid; theirs uuid; usd uuid; lost uuid; quote uuid; sale uuid; r jsonb; n integer; act uuid;
BEGIN
  SELECT * INTO STRICT a FROM test_support.sales_sources WHERE company = 1;
  SELECT * INTO STRICT b FROM test_support.sales_sources WHERE company = 2;
  SELECT actor INTO agent FROM test_support.sales_actors WHERE company = 1 AND role_name = 'crm_agent';
  SELECT actor INTO manager FROM test_support.sales_actors WHERE company = 1 AND role_name = 'crm_manager';
  SELECT actor INTO foreigner FROM test_support.sales_actors WHERE company = 2 AND role_name = 'crm_agent';

  -- ─── Réglages : valeurs de départ, droit exigé ───
  PERFORM test_support.sales_act(1, 'crm_manager');
  ASSERT public.crm_settings_get() = '{"win_on_order":true,"won_requires_quote":true,"lost_reason_required":true,"colleagues_visible":true,"unique_contact_email":true,"quote_validity_days":30,"cards_enabled":true,"card_fields":["position","phone","email","address","website"],"card_website":null,"card_template":"classic","card_color":"#0062db"}'::jsonb;
  PERFORM pg_temp.refused($q$SELECT public.crm_settings_save('{"win_on_order":false}')$q$, '42501');
  PERFORM test_support.sales_act(1, 'admin');
  PERFORM pg_temp.refused($q$SELECT public.crm_settings_save('{"quote_validity_days":0}')$q$, 'QG100');
  ASSERT public.crm_settings_save('{"quote_validity_days":45}')->>'quote_validity_days' = '45';
  INSERT INTO public.exchange_rates(tenant_id, base_currency, currency, rate_date, rate, source) VALUES (a.tenant, 'XOF', 'USD', CURRENT_DATE - 1, 600, 'test');
  INSERT INTO public.tax_codes(tenant_id, code, name, rate) VALUES (a.tenant, 'TVA18', 'TVA 18 %', 18) RETURNING id INTO tax;

  -- ─── Valeurs contrôlées ───
  PERFORM test_support.sales_act(1, 'crm_agent');
  mine := public.crm_opportunity_save('{"name":"Affaire agent","amount":100000}');
  r := public.crm_opportunities_read(mine)->0;
  ASSERT r->>'stage' = 'lead' AND (r->>'probability')::numeric = 10 AND r->>'currency' = 'XOF' AND r->>'owner_id' = agent::text
     AND r->>'status' = 'open' AND (r->>'amount')::numeric = 100000 AND (r->>'base_amount')::numeric = 100000, r::text;
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunity_save('{"name":"X","%s":%s}')$q$, k, v), s) FROM (VALUES
    ('stage', '"inconnue"', 'QG100'), ('probability', '500', 'QG100'), ('probability', '-1', 'QG100'), ('amount', '-1', 'QG100'),
    ('currency', '"ZZZZ"', 'QG030'), ('currency', '"JPY"', 'QG030'), ('status', '"n_importe"', 'QG100'),
    ('owner_id', '"' || foreigner || '"', 'QG100'), ('owner_id', '"' || gen_random_uuid() || '"', 'QG100'),
    ('stage', '"won"', 'QG100'), ('stage', '"lost"', 'QG100'), ('customer_id', '"' || b.customer || '"', 'QG017')) t(k, v, s);
  PERFORM pg_temp.refused($q$SELECT public.crm_opportunity_save('{"name":"  "}')$q$, 'QG100');
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunity_save('{"id":"%s","converted_quotation_id":"%s"}')$q$, mine, a.quote), '22023');
  PERFORM public.crm_opportunity_save(jsonb_build_object('id', mine, 'stage', 'qualified'));
  r := public.crm_opportunities_read(mine)->0;
  ASSERT (r->>'probability')::numeric = 30 AND (r->>'amount')::numeric = 100000, 'probabilité de l''étape, montant intact';

  -- ─── Montants : responsable de l'affaire ou droit « données sensibles » ───
  PERFORM test_support.sales_act(1, 'crm_manager');
  theirs := public.crm_opportunity_save('{"name":"Affaire responsable","amount":777}');
  usd := public.crm_opportunity_save('{"name":"Affaire en dollars","amount":10000,"currency":"usd","stage":"negotiation"}');
  r := public.crm_opportunities_read(usd)->0;
  ASSERT r->>'currency' = 'USD' AND (r->>'amount')::numeric = 10000 AND (r->>'base_amount')::numeric = 6000000 AND r->>'company_currency' = 'XOF';
  PERFORM test_support.sales_act(1, 'crm_agent');
  PERFORM pg_temp.refused('SELECT amount FROM public.crm_opportunities', '42501');
  PERFORM pg_temp.refused('SELECT * FROM public.crm_opportunities', '42501');
  PERFORM pg_temp.refused(format('UPDATE public.crm_opportunities SET notes = %L WHERE amount > 5', 'sonde'), '42501');
  r := public.crm_opportunities_read(theirs)->0;
  ASSERT r->>'name' = 'Affaire responsable' AND r->>'amount' IS NULL AND r->>'base_amount' IS NULL AND r->>'amount_visible' = 'false', r::text;
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunity_save('{"id":"%s","amount":1}')$q$, theirs), '42501');
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunity_save('{"id":"%s","owner_id":"%s"}')$q$, theirs, agent), '42501');
  PERFORM pg_temp.refused(format('DELETE FROM public.crm_opportunities WHERE id = %L; SELECT 1/(SELECT count(*) - 1 FROM public.crm_opportunities WHERE id = %L)', theirs, theirs), '22012');
  PERFORM public.crm_opportunity_save(jsonb_build_object('id', theirs, 'notes', 'Vu par l''agent'));

  PERFORM test_support.sales_act(1, 'admin');
  PERFORM public.crm_settings_save('{"colleagues_visible":false}');
  PERFORM test_support.sales_act(1, 'crm_agent');
  ASSERT jsonb_array_length(public.crm_opportunities_read()) = 1 AND (SELECT count(*) FROM public.crm_opportunities) = 1;
  ASSERT NOT EXISTS (SELECT FROM public.crm_activities WHERE opportunity_id <> mine);
  ASSERT public.crm_opportunity_quote(a.opportunity) IS NULL;
  PERFORM test_support.sales_act(1, 'admin');
  PERFORM public.crm_settings_save('{"colleagues_visible":true}');

  -- ─── Autre société, lecteur sans droit ───
  PERFORM test_support.sales_act(2, 'crm_manager');
  ASSERT jsonb_array_length(public.crm_opportunities_read(usd)) = 0;
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunity_save('{"id":"%s","name":"Vol"}')$q$, usd), '42501');
  PERFORM pg_temp.refused(format('SELECT public.crm_opportunity_reopen(%L, %L, %L)', usd, 'lead', 'x'), 'QG100', 'opportunity_not_found');
  PERFORM test_support.sales_act(1, 'treasury_clerk');
  PERFORM pg_temp.refused('SELECT public.crm_opportunities_read()', '42501');

  -- ─── Journaux tenus par la base ───
  PERFORM test_support.sales_act(1, 'crm_agent');
  SELECT id INTO STRICT act FROM public.crm_activities WHERE opportunity_id = mine AND type = 'stage_change';
  PERFORM pg_temp.refused(format('UPDATE public.crm_activities SET subject = %L WHERE id = %L', 'réécrit', act), '42501');
  PERFORM pg_temp.refused(format('INSERT INTO public.crm_activities(tenant_id, opportunity_id, type, subject) VALUES (%L, %L, %L, %L)', a.tenant, mine, 'stage_change', 'faux'), '42501');
  PERFORM pg_temp.refused(format('INSERT INTO public.crm_role_audit(tenant_id, target_user_id, role, action, performed_by) VALUES (%L, %L, %L, %L, %L)', a.tenant, agent, 'crm_admin', 'grant', agent), '42501');
  PERFORM pg_temp.refused(format('SELECT public.log_crm_export(%L, %L, %L)', mine, 'csv', 'devis'), '42501');
  INSERT INTO public.crm_activities(tenant_id, opportunity_id, type, subject, created_by) VALUES (a.tenant, mine, 'call', 'Appel', manager);
  ASSERT EXISTS (SELECT FROM public.crm_activities WHERE opportunity_id = mine AND type = 'call' AND created_by = agent), 'auteur posé par la base';
  PERFORM test_support.sales_act(1, 'crm_manager');
  PERFORM public.log_crm_export(mine, 'csv', 'devis');
  PERFORM pg_temp.refused(format('SELECT public.log_crm_export(%L, %L, %L)', b.opportunity, 'csv', 'devis'), 'QG100');
  PERFORM pg_temp.refused(format('SELECT public.log_crm_export(%L, %L, %L)', mine, 'exe', 'devis'), 'QG100');
  PERFORM public.crm_opportunity_save(jsonb_build_object('id', mine, 'owner_id', manager));
  ASSERT EXISTS (SELECT FROM public.crm_activities WHERE opportunity_id = mine AND type = 'assignment');

  -- ─── Perte avec motif, réouverture avec motif ───
  lost := public.crm_opportunity_save('{"name":"Affaire perdue","amount":5}');
  PERFORM public.crm_opportunity_save(jsonb_build_object('id', lost, 'stage', 'lost', 'lost_reason_code', 'price', 'lost_reason', 'Prix trop haut'));
  r := public.crm_opportunities_read(lost)->0;
  ASSERT r->>'status' = 'closed' AND r->>'closed_at' IS NOT NULL AND (r->>'probability')::numeric = 0 AND r->>'lost_reason' = 'Prix trop haut';
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunity_save('{"id":"%s","stage":"lead"}')$q$, lost), 'QG100', 'Affaire close%');
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunity_save('{"id":"%s","amount":6}')$q$, lost), 'QG100', 'Affaire close%');
  PERFORM pg_temp.refused(format('SELECT public.convert_opportunity_to_quote(%L, %L)', lost, a.customer), 'P0001', 'opportunity_closed');
  PERFORM pg_temp.refused(format('SELECT public.crm_opportunity_reopen(%L, %L, %L)', lost, 'lead', ' '), 'QG100');
  PERFORM pg_temp.refused(format('SELECT public.crm_opportunity_reopen(%L, %L, %L)', lost, 'won', 'x'), 'QG100');
  PERFORM public.crm_opportunity_reopen(lost, 'proposal', 'Le client revient');
  r := public.crm_opportunities_read(lost)->0;
  ASSERT r->>'stage' = 'proposal' AND r->>'status' = 'open' AND r->>'closed_at' IS NULL AND r->>'lost_reason' IS NULL;
  ASSERT EXISTS (SELECT FROM public.crm_activities WHERE opportunity_id = lost AND notes = 'Réouverture : Le client revient')
     AND EXISTS (SELECT FROM public.crm_activities WHERE opportunity_id = lost AND notes = 'Prix — Prix trop haut');
  PERFORM pg_temp.refused(format('SELECT public.crm_opportunity_reopen(%L, %L, %L)', lost, 'lead', 'x'), 'QG100');
  PERFORM public.crm_opportunity_save(jsonb_build_object('id', lost, 'status', 'archived'));
  PERFORM pg_temp.refused(format('SELECT public.convert_opportunity_to_quote(%L, %L)', lost, a.customer), 'P0001', 'opportunity_closed');

  -- Action groupée : tout ou rien.
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunities_bulk(ARRAY[%L,%L]::uuid[], '{"stage":"won"}')$q$, mine, theirs), 'QG100');
  ASSERT public.crm_opportunities_bulk(ARRAY[mine, theirs], '{"stage":"proposal","name":"ignoré"}') = 2;
  ASSERT (SELECT count(*) FROM public.crm_opportunities WHERE id IN (mine, theirs) AND stage = 'proposal' AND name <> 'ignoré') = 2;

  -- ─── Devis en devise, avant « Gagné », avec remise et TVA ───
  quote := public.convert_opportunity_to_quote(usd, a.customer, NULL, jsonb_build_array(
    jsonb_build_object('item_id', a.item, 'description', 'Article', 'quantity', 2, 'unit_price', 5000, 'discount_pct', 10, 'tax_code_id', tax),
    jsonb_build_object('description', 'Installation', 'quantity', 1, 'unit_price', 500)));
  r := public.crm_opportunity_quote(usd);
  ASSERT r#>>'{quote,currency}' = 'USD' AND (r#>>'{quote,total}')::numeric = 9500 AND (r#>>'{quote,tax_amount}')::numeric = 1620
     AND (r#>>'{quote,valid_until}')::date = CURRENT_DATE + 45 AND jsonb_array_length(r->'lines') = 2, r::text;
  ASSERT public.convert_opportunity_to_quote(usd, a.customer) = quote, 'conversion rejouée';
  r := public.crm_opportunities_read(usd)->0;
  ASSERT r->>'stage' = 'negotiation' AND r->>'status' = 'open' AND (r->>'amount')::numeric = 9500 AND r->>'currency' = 'USD', r::text;
  ASSERT NOT EXISTS (SELECT FROM public.crm_activities WHERE opportunity_id = usd AND notes LIKE '%9500%');
  PERFORM pg_temp.refused(format($q$SELECT public.crm_opportunity_save('{"id":"%s","amount":1}')$q$, usd), 'QG100', '%devis%');
  PERFORM pg_temp.refused(format('DELETE FROM public.crm_opportunities WHERE id = %L', usd), 'QG100', '%archivez%');
  ASSERT public.crm_opportunity_quote(usd)->'quote'->>'total' IS NOT NULL;
  PERFORM test_support.sales_act(1, 'crm_agent');
  PERFORM pg_temp.refused(format('SELECT public.convert_opportunity_to_quote(%L, %L)', theirs, a.customer), '42501', 'insufficient_role');
  ASSERT public.crm_opportunity_quote(usd)->'quote'->>'total' IS NULL;

  -- Devis modifié aux Ventes : l'affaire suit.
  PERFORM test_support.sales_act(1, 'sales_manager');
  ASSERT (SELECT currency = 'USD' AND exchange_rate = 600 AND total = 5700000 FROM public.quotations WHERE id = quote);
  PERFORM public.update_sales_quotation(quote, a.customer, CURRENT_DATE, CURRENT_DATE + 10, jsonb_build_array(jsonb_build_object('description', 'Article', 'quantity', 1, 'unit_price', 8000)));
  PERFORM test_support.sales_act(1, 'crm_manager');
  ASSERT (public.crm_opportunities_read(usd)->0->>'amount')::numeric = 8000;

  -- ─── Commande confirmée : affaire gagnée, dans la même devise ───
  PERFORM test_support.sales_act(1, 'sales_manager');
  sale := public.convert_quote_to_so(quote);
  ASSERT (SELECT currency = 'USD' AND fx_total = 8000 FROM public.sales_orders WHERE id = sale);
  PERFORM public.confirm_so(sale);
  PERFORM test_support.sales_act(1, 'crm_manager');
  r := public.crm_opportunities_read(usd)->0;
  ASSERT r->>'stage' = 'won' AND r->>'status' = 'closed' AND (r->>'probability')::numeric = 100, r::text;
  ASSERT EXISTS (SELECT FROM public.crm_activities WHERE opportunity_id = usd AND type = 'stage_change' AND notes LIKE 'Commande % confirmée');
  PERFORM pg_temp.refused(format('SELECT public.crm_opportunity_reopen(%L, %L, %L)', usd, 'lead', 'x'), 'QG100', 'La commande%');

  -- Client dont la devise est USD, affaire en XOF : le devis reste en XOF.
  PERFORM test_support.sales_act(1, 'admin');
  UPDATE public.customers SET currency = 'USD' WHERE id = a.customer;
  PERFORM public.crm_settings_save('{"win_on_order":false,"won_requires_quote":false,"lost_reason_required":false}');
  PERFORM test_support.sales_act(1, 'crm_manager');
  quote := public.convert_opportunity_to_quote(theirs, a.customer);
  r := public.crm_opportunity_quote(theirs);
  ASSERT r#>>'{quote,currency}' = 'XOF' AND (r#>>'{quote,total}')::numeric = 777, r::text;
  PERFORM test_support.sales_act(1, 'sales_manager');
  sale := public.convert_quote_to_so(quote);
  PERFORM public.confirm_so(sale);
  PERFORM test_support.sales_act(1, 'crm_manager');
  ASSERT public.crm_opportunities_read(theirs)->0->>'stage' = 'proposal', 'réglage désactivé : l''étape ne bouge pas';

  -- Réglages désactivés : gagné sans devis, perdu sans motif ; suppression permise sans devis.
  PERFORM public.crm_opportunity_save(jsonb_build_object('id', mine, 'stage', 'won'));
  usd := public.crm_opportunity_save(jsonb_build_object('name', 'Nouvelle en devise du client', 'customer_id', a.customer, 'amount', 3));
  ASSERT public.crm_opportunities_read(usd)->0->>'currency' = 'USD', 'devise proposée par le client';
  DELETE FROM public.crm_opportunities WHERE id = usd;
  GET DIAGNOSTICS n = ROW_COUNT;
  ASSERT n = 1;

  -- ─── Contact supprimé : l'historique de l'affaire reste ───
  INSERT INTO public.crm_contacts(tenant_id, full_name) VALUES (a.tenant, 'Contact test') RETURNING id INTO act;
  lost := public.crm_opportunity_save(jsonb_build_object('name', 'Avec contact', 'contact_id', act));
  PERFORM public.crm_opportunity_save(jsonb_build_object('id', lost, 'stage', 'qualified'));
  DELETE FROM public.crm_contacts WHERE id = act;
  ASSERT (SELECT count(*) FROM public.crm_activities WHERE opportunity_id = lost AND type = 'stage_change') = 1;

  -- ─── Agent et Responsable : deux personnes, aussi par la matrice des rôles ───
  PERFORM test_support.sales_act(1, 'admin');
  PERFORM pg_temp.refused(format('INSERT INTO public.user_role_assignments(user_id, role_id, tenant_id) SELECT %L, id, tenant_id FROM public.erp_roles WHERE tenant_id = %L AND code = %L',
    agent, a.tenant, 'crm_manager'), '23514', 'SOD%');
END $test$;
