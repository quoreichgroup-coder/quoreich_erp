-- V156 — Facture client archivée : formats, récapitulatif TVA, montant en lettres, contre-valeur.
-- Les éditions déjà archivées gardent leurs octets (la réimpression sert le PDF conservé). Les nouvelles
-- éditions gagnent dans leur instantané : récapitulatif TVA par taux, montants dans la monnaie de la
-- société et montant arrêté en lettres. Les nouveaux blocs n'apparaissent qu'avec une version de modèle
-- enregistrée et publiée après V156 ; les montants et dates sont formatés selon la langue de l'édition
-- (fr : 1 457 000 · 09/11/2026 ; en : 1,457,000 · 2026-11-09). Le bon de commande garde son rendu (V143).

-- ─── Nombres et dates ───
CREATE FUNCTION public.document_format_number(_value numeric, _decimals integer, _language text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN _value IS NULL THEN '' ELSE
    CASE WHEN round(_value, _decimals) < 0 THEN '-' ELSE '' END
    || regexp_replace(trunc(abs(round(_value, _decimals)))::text, '(\d)(?=(\d{3})+$)',
         '\1' || CASE WHEN _language = 'en' THEN ',' ELSE chr(160) END, 'g')
    || CASE WHEN _decimals > 0 THEN CASE WHEN _language = 'en' THEN '.' ELSE ',' END
         || lpad(((abs(round(_value, _decimals)) - trunc(abs(round(_value, _decimals)))) * power(10, _decimals))::bigint::text, _decimals, '0')
       ELSE '' END
  END
$$;

-- Franc CFA : décimales seulement si le montant enregistré en porte ; autres devises : deux décimales.
CREATE FUNCTION public.document_format_amount(_value numeric, _currency text, _language text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT public.document_format_number(_value,
    CASE WHEN upper(coalesce(_currency, 'XOF')) IN ('XOF', 'XAF', 'GNF', 'KMF', 'JPY') AND _value = trunc(_value) THEN 0 ELSE 2 END,
    _language)
$$;

CREATE FUNCTION public.document_format_quantity(_value numeric, _language text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN _value IS NULL THEN '' ELSE
    regexp_replace(regexp_replace(public.document_format_number(_value, 3, _language), '[.,]?0+$', ''), '^$', '0') END
$$;

CREATE FUNCTION public.document_format_date(_value text, _language text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN _language IS DISTINCT FROM 'en' AND _value ~ '^\d{4}-\d{2}-\d{2}$'
    THEN substr(_value, 9, 2) || '/' || substr(_value, 6, 2) || '/' || substr(_value, 1, 4) ELSE coalesce(_value, '') END
$$;

-- ─── Montant arrêté en lettres (français ; règles d'avant 1990, comme l'impression du navigateur) ───
CREATE FUNCTION public.document_words_fr_100(_n integer) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  _u CONSTANT text[] := ARRAY['zéro','un','deux','trois','quatre','cinq','six','sept','huit','neuf','dix','onze','douze',
    'treize','quatorze','quinze','seize','dix-sept','dix-huit','dix-neuf'];
  _d CONSTANT text[] := ARRAY['','','vingt','trente','quarante','cinquante','soixante','soixante','quatre-vingt','quatre-vingt'];
  _t integer := _n / 10;
  _r integer := _n % 10;
BEGIN
  IF _n < 20 THEN RETURN _u[_n + 1]; END IF;
  IF _t IN (7, 9) THEN RETURN _d[_t + 1] || CASE WHEN _t = 7 AND _r = 1 THEN '-et-' ELSE '-' END || _u[10 + _r + 1]; END IF;
  IF _r = 0 THEN RETURN _d[_t + 1] || CASE WHEN _t = 8 THEN 's' ELSE '' END; END IF;
  IF _r = 1 AND _t <> 8 THEN RETURN _d[_t + 1] || '-et-un'; END IF;
  RETURN _d[_t + 1] || '-' || _u[_r + 1];
END $$;

CREATE FUNCTION public.document_words_fr_1000(_n integer) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  _c integer := _n / 100;
  _r integer := _n % 100;
  _cents text;
BEGIN
  _cents := CASE WHEN _c = 0 THEN '' WHEN _c = 1 THEN 'cent'
    ELSE public.document_words_fr_100(_c) || ' cent' || CASE WHEN _r = 0 THEN 's' ELSE '' END END;
  IF _r = 0 THEN RETURN coalesce(nullif(_cents, ''), 'zéro'); END IF;
  RETURN CASE WHEN _cents = '' THEN '' ELSE _cents || ' ' END || public.document_words_fr_100(_r);
END $$;

CREATE FUNCTION public.document_words_fr(_n bigint) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  _rest bigint := abs(_n);
  _parts text[] := ARRAY[]::text[];
  _q bigint;
BEGIN
  IF _rest = 0 THEN RETURN 'zéro'; END IF;
  _q := _rest / 1000000000;
  IF _q > 0 THEN
    _parts := _parts || (CASE WHEN _q = 1 THEN 'un milliard' ELSE public.document_words_fr(_q) || ' milliards' END);
    _rest := _rest % 1000000000;
  END IF;
  _q := _rest / 1000000;
  IF _q > 0 THEN
    _parts := _parts || (CASE WHEN _q = 1 THEN 'un million' ELSE public.document_words_fr_1000(_q::integer) || ' millions' END);
    _rest := _rest % 1000000;
  END IF;
  _q := _rest / 1000;
  IF _q > 0 THEN
    -- « mille » est invariable ; « cent » et « vingt » ne prennent pas de s devant lui.
    _parts := _parts || (CASE WHEN _q = 1 THEN 'mille'
      ELSE regexp_replace(regexp_replace(public.document_words_fr_1000(_q::integer), 'cents$', 'cent'), 'vingts$', 'vingt') || ' mille' END);
    _rest := _rest % 1000;
  END IF;
  IF _rest > 0 THEN _parts := _parts || public.document_words_fr_1000(_rest::integer); END IF;
  RETURN array_to_string(_parts, ' ');
END $$;

-- 1 456,49 USD → « mille quatre cent cinquante-six dollars des États-Unis et quarante-neuf cents » ;
-- 2 000 000 XOF → « deux millions de francs CFA ». Même résultat que arreteEnLettres (document-pdf.ts).
CREATE FUNCTION public.document_amount_in_words(_amount numeric, _currency text) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  _code text := upper(coalesce(_currency, 'XOF'));
  _whole_only boolean := _code IN ('XOF', 'XAF', 'GNF', 'KMF', 'JPY');
  _cents_total bigint := round(abs(coalesce(_amount, 0)) * 100);
  _whole bigint;
  _cents integer;
  _sing text;
  _plur text;
  _sub_s text := 'centime';
  _sub_p text := 'centimes';
  _text text;
BEGIN
  IF _whole_only THEN _whole := round(abs(coalesce(_amount, 0))); _cents := 0;
  ELSE _whole := _cents_total / 100; _cents := (_cents_total % 100)::integer; END IF;
  SELECT n.s, n.p INTO _sing, _plur FROM (VALUES
    ('XOF','franc CFA','francs CFA'), ('XAF','franc CFA','francs CFA'), ('EUR','euro','euros'),
    ('USD','dollar des États-Unis','dollars des États-Unis'), ('GBP','livre sterling','livres sterling'),
    ('GNF','franc guinéen','francs guinéens'), ('GHS','cedi','cedis'), ('NGN','naira','nairas'), ('MAD','dirham','dirhams'),
    ('CDF','franc congolais','francs congolais')) AS n(c, s, p) WHERE n.c = _code;
  IF _sing IS NULL THEN _sing := _code; _plur := _code; END IF;
  IF _code = 'USD' THEN _sub_s := 'cent'; _sub_p := 'cents'; ELSIF _code = 'GBP' THEN _sub_s := 'penny'; _sub_p := 'pence'; END IF;
  _text := public.document_words_fr(_whole) || ' '
    || CASE WHEN _whole >= 1000000 AND _whole % 1000000 = 0 THEN 'de ' ELSE '' END
    || CASE WHEN _whole > 1 THEN _plur ELSE _sing END;
  IF _cents > 0 THEN
    _text := _text || ' et ' || public.document_words_fr(_cents) || ' ' || CASE WHEN _cents > 1 THEN _sub_p ELSE _sub_s END;
  END IF;
  RETURN _text;
END $$;

-- ─── Instantané : récapitulatif TVA, contre-valeur, montant en lettres ───
CREATE OR REPLACE FUNCTION public.document_invoice_snapshot(_invoice public.ar_invoices, _reference text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog AS $$
  SELECT jsonb_build_object(
    'company', jsonb_build_object('name', t.name, 'legal_name', t.legal_name, 'address', t.address, 'phone', t.phone,
      'email', t.email, 'rccm', t.rccm, 'tax_id', t.tax_id, 'tax_regime', t.tax_regime, 'tax_office', t.tax_office, 'bank_details', t.bank_details),
    'customer', jsonb_build_object('name', c.name, 'address', c.address, 'phone', c.phone, 'email', c.email, 'tax_id', c.tax_id),
    'document', jsonb_build_object('number', _invoice.invoice_number, 'invoice_date', to_char(_invoice.invoice_date, 'YYYY-MM-DD'),
      'due_date', to_char(_invoice.due_date, 'YYYY-MM-DD'), 'currency', coalesce(_invoice.currency, t.currency),
      'exchange_rate', _invoice.exchange_rate, 'reference', _reference,
      'subtotal', CASE WHEN _invoice.currency IS NULL THEN _invoice.subtotal ELSE _invoice.fx_subtotal END,
      'tax_amount', CASE WHEN _invoice.currency IS NULL THEN _invoice.tax_amount ELSE _invoice.fx_tax_amount END,
      'total', CASE WHEN _invoice.currency IS NULL THEN _invoice.total ELSE _invoice.fx_total END,
      -- Monnaie de la société (déclaration de TVA) : contre-valeur d'une facture en devise.
      'local_currency', t.currency, 'local_subtotal', _invoice.subtotal, 'local_tax_amount', _invoice.tax_amount,
      'local_total', _invoice.total,
      'amount_in_words', public.document_amount_in_words(
        CASE WHEN _invoice.currency IS NULL THEN _invoice.total ELSE _invoice.fx_total END, coalesce(_invoice.currency, t.currency))),
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object('line_no', l.line_no, 'description', l.description,
        'quantity', l.quantity, 'discount_pct', l.discount_pct, 'tax_code', x.code, 'tax_rate', x.rate,
        'unit_price', CASE WHEN _invoice.currency IS NULL THEN l.unit_price ELSE l.fx_unit_price END,
        'net_amount', CASE WHEN _invoice.currency IS NULL THEN l.net_amount ELSE l.fx_net_amount END,
        'tax_amount', CASE WHEN _invoice.currency IS NULL THEN l.tax_amount ELSE l.fx_tax_amount END) ORDER BY l.line_no)
      FROM public.ar_invoice_lines l LEFT JOIN public.tax_codes x ON x.id = l.tax_code_id AND x.tenant_id = l.tenant_id
      WHERE l.invoice_id = _invoice.id AND l.tenant_id = _invoice.tenant_id), '[]'::jsonb),
    -- Récapitulatif par taux, en monnaie de la société (base et TVA déclarées), taux le plus élevé d'abord.
    'tax_summary', coalesce((SELECT jsonb_agg(jsonb_build_object('rate', g.rate, 'code', g.code,
        'base', g.base, 'amount', g.amount) ORDER BY g.rate DESC NULLS LAST, g.code)
      FROM (SELECT x.rate, CASE WHEN x.rate IS NULL THEN x.code END AS code,
              sum(l.net_amount) AS base, sum(l.tax_amount) AS amount
            FROM public.ar_invoice_lines l LEFT JOIN public.tax_codes x ON x.id = l.tax_code_id AND x.tenant_id = l.tenant_id
            WHERE l.invoice_id = _invoice.id AND l.tenant_id = _invoice.tenant_id
            GROUP BY x.rate, CASE WHEN x.rate IS NULL THEN x.code END) g), '[]'::jsonb))
  FROM public.tenants t JOIN public.customers c ON c.tenant_id = t.id AND c.id = _invoice.customer_id
  WHERE t.id = _invoice.tenant_id
$$;

-- ─── Interpolation : formats de la facture et blocs calculés ───
CREATE OR REPLACE FUNCTION public.document_template_interpolate(_text text, _context jsonb, _rows text DEFAULT NULL) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  _fields CONSTANT text[] := ARRAY[
    'company.name', 'company.legal_name', 'company.address', 'company.phone', 'company.email', 'company.rccm',
    'company.tax_id', 'company.tax_regime', 'company.tax_office', 'company.bank_details',
    'customer.name', 'customer.address', 'customer.phone', 'customer.email', 'customer.tax_id',
    'document.number', 'document.invoice_date', 'document.due_date', 'document.currency', 'document.subtotal',
    'document.tax_amount', 'document.total', 'document.reference',
    'document.local_currency', 'document.local_subtotal', 'document.local_tax_amount', 'document.local_total',
    'document.amount_in_words',
    'supplier.name','supplier.code','supplier.address','supplier.phone','supplier.email','supplier.tax_id','supplier.contact',
    'document.order_date','document.expected_date','document.incoterm','document.payment_terms','document.description',
    'document.shipping_method','document.delivery_address','document.buyer_name','document.buyer_phone','document.buyer_email',
    'document.invoice_email','document.notes','document.footer'];
  -- Blocs produits à partir de l'instantané, uniquement dans le gabarit (jamais dans un texte saisi).
  _blocks CONSTANT text[] := ARRAY['tax_summary', 'local_totals', 'amount_in_words'];
  _amounts CONSTANT text[] := ARRAY['document.subtotal', 'document.tax_amount', 'document.total'];
  _local_amounts CONSTANT text[] := ARRAY['document.local_subtotal', 'document.local_tax_amount', 'document.local_total'];
  _dates CONSTANT text[] := ARRAY['document.invoice_date', 'document.due_date'];
  _invoice boolean := _context IS NOT NULL AND _context->>'doc_type' IS DISTINCT FROM 'purchase_order';
  _lang text := coalesce(_context #>> '{meta,language}', 'fr');
  _rest text := coalesce(_text, '');
  _part text[];
  _marker text;
  _pos integer;
  _before text;
  _value text;
  _result text := '';
BEGIN
  FOR _part IN SELECT regexp_matches(_rest, '[{][{]([^{}]*)[}][}]', 'g') LOOP
    _marker := '{{' || _part[1] || '}}';
    _pos := strpos(_rest, _marker);
    _before := left(_rest, _pos - 1);
    IF strpos(_before, '{{') > 0 OR strpos(_before, '}}') > 0 THEN
      RAISE EXCEPTION 'Marqueur de document incomplet' USING ERRCODE = 'QG038';
    END IF;
    IF _context IS NOT NULL AND _part[1] = 'rows' THEN
      _result := _result || _before || coalesce(_rows, '');
    ELSIF _invoice AND _part[1] = ANY(_blocks) THEN
      _result := _result || _before || public.document_invoice_block(_part[1], _context);
    ELSIF _part[1] = ANY(_fields) THEN
      IF _context IS NULL THEN
        _result := _result || public.document_html_escape(_before) || _marker;
      ELSE
        _value := _context #>> string_to_array(_part[1], '.');
        IF _invoice AND _value IS NOT NULL AND _part[1] = ANY(_amounts) THEN
          _value := public.document_format_amount(_value::numeric, _context #>> '{document,currency}', _lang);
        ELSIF _invoice AND _value IS NOT NULL AND _part[1] = ANY(_local_amounts) THEN
          _value := public.document_format_amount(_value::numeric, _context #>> '{document,local_currency}', _lang);
        ELSIF _invoice AND _part[1] = ANY(_dates) THEN
          _value := public.document_format_date(_value, _lang);
        END IF;
        _result := _result || _before || public.document_html_escape(_value);
      END IF;
    ELSE
      RAISE EXCEPTION 'Champ de modèle non autorisé : %', left(_part[1], 80) USING ERRCODE = 'QG038';
    END IF;
    _rest := substr(_rest, _pos + char_length(_marker));
  END LOOP;
  IF strpos(_rest, '{{') > 0 OR strpos(_rest, '}}') > 0 THEN
    RAISE EXCEPTION 'Marqueur de document incomplet' USING ERRCODE = 'QG038';
  END IF;
  RETURN _result || CASE WHEN _context IS NULL THEN public.document_html_escape(_rest) ELSE _rest END;
END $$;

-- Blocs de la facture : chaque valeur est échappée ; un instantané antérieur à V156 n'en produit aucun.
CREATE FUNCTION public.document_invoice_block(_block text, _context jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog AS $$
DECLARE
  _lang text := coalesce(_context #>> '{meta,language}', 'fr');
  _en boolean := _lang = 'en';
  _cur text := _context #>> '{document,currency}';
  _local text := _context #>> '{document,local_currency}';
  _rows text;
BEGIN
  IF _block = 'tax_summary' THEN
    IF jsonb_array_length(coalesce(_context->'tax_summary', '[]'::jsonb)) = 0 THEN RETURN ''; END IF;
    SELECT string_agg('<tr><td>' || public.document_html_escape(CASE
        WHEN g.v->>'rate' IS NOT NULL THEN CASE WHEN _en THEN 'VAT ' ELSE 'TVA ' END
          || regexp_replace(regexp_replace(public.document_format_number((g.v->>'rate')::numeric, 2, _lang), '[.,]?0+$', ''), '^$', '0') || ' %'
        WHEN g.v->>'code' IS NOT NULL THEN g.v->>'code' ELSE CASE WHEN _en THEN 'No VAT' ELSE 'Sans TVA' END END)
      || '</td><td>' || public.document_html_escape(public.document_format_amount((g.v->>'base')::numeric, _local, _lang) || ' ' || coalesce(_local, ''))
      || '</td><td>' || public.document_html_escape(public.document_format_amount((g.v->>'amount')::numeric, _local, _lang) || ' ' || coalesce(_local, ''))
      || '</td></tr>', '' ORDER BY g.n)
      INTO _rows FROM jsonb_array_elements(_context->'tax_summary') WITH ORDINALITY AS g(v, n);
    RETURN '<table class="vat"><thead><tr><th>' || CASE WHEN _en THEN 'VAT rate' ELSE 'Taux de TVA' END || '</th><th>'
      || CASE WHEN _en THEN 'Net base' ELSE 'Base HT' END || '</th><th>' || CASE WHEN _en THEN 'VAT' ELSE 'Montant TVA' END
      || '</th></tr></thead><tbody>' || _rows || '</tbody></table>';
  ELSIF _block = 'local_totals' THEN
    IF _local IS NULL OR _cur IS NULL OR _cur = _local OR _context #>> '{document,local_total}' IS NULL THEN RETURN ''; END IF;
    RETURN '<div class="local">' || public.document_html_escape(CASE WHEN _en THEN 'Equivalent' ELSE 'Contre-valeur' END
      || ' (1 ' || _cur || ' = ' || regexp_replace(public.document_format_number((_context #>> '{document,exchange_rate}')::numeric, 6, _lang), '[.,]?0+$', '') || ' ' || _local || ')') || '<br>' || public.document_html_escape(
         CASE WHEN _en THEN 'net ' ELSE 'HT ' END
      || public.document_format_amount((_context #>> '{document,local_subtotal}')::numeric, _local, _lang) || ' · '
      || CASE WHEN _en THEN 'VAT ' ELSE 'TVA ' END
      || public.document_format_amount((_context #>> '{document,local_tax_amount}')::numeric, _local, _lang) || ' · '
      || CASE WHEN _en THEN 'total ' ELSE 'TTC ' END
      || public.document_format_amount((_context #>> '{document,local_total}')::numeric, _local, _lang) || ' ' || _local) || '</div>';
  ELSIF _block = 'amount_in_words' THEN
    -- Usage OHADA en français ; une édition anglaise n'arrête pas la somme en lettres.
    IF _en OR _context #>> '{document,amount_in_words}' IS NULL THEN RETURN ''; END IF;
    RETURN '<p class="words">' || public.document_html_escape('Arrêtée la présente facture à la somme de '
      || (_context #>> '{document,amount_in_words}') || '.') || '</p>';
  END IF;
  RETURN '';
END $$;

-- ─── Lignes de la facture formatées (le bon de commande est inchangé) ───
CREATE OR REPLACE FUNCTION public.document_render_snapshot(_template_html text,_context jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE _rows text; _reference boolean := strpos(_template_html,'data-po-preset="reference-PO0004821"')>0;
  _lang text := coalesce(_context #>> '{meta,language}', 'fr');
  _cur text := _context #>> '{document,currency}';
BEGIN
 IF _context->>'doc_type'='purchase_order' THEN
  SELECT coalesce(string_agg('<tr><td>'||public.document_html_escape(r.line->>'article')||'</td>'||
    CASE WHEN _reference THEN '<td>'||public.document_html_escape(r.line->>'manufacturer')||'</td>' ELSE '' END||
    '<td>'||public.document_html_escape(r.line->>'description')||'</td><td class="right">'||public.document_html_escape(r.line->>'quantity')||
    '</td><td>'||public.document_html_escape(r.line->>'unit')||'</td><td class="right">'||public.document_html_escape(r.line->>'unit_cost')||
    '</td><td class="right">'||public.document_html_escape(r.line->>'net_amount')||'</td></tr>','' ORDER BY r.seq),'')
  INTO _rows FROM jsonb_array_elements(_context->'lines') WITH ORDINALITY AS r(line,seq);
 ELSE
  SELECT coalesce(string_agg(format('<tr><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td>%s</td><td>%s%s</td></tr>',
    public.document_html_escape(r.line->>'description'),
    public.document_html_escape(public.document_format_quantity((r.line->>'quantity')::numeric, _lang)),
    public.document_html_escape(public.document_format_amount((r.line->>'unit_price')::numeric, _cur, _lang)),
    CASE WHEN coalesce((r.line->>'discount_pct')::numeric, 0) = 0 THEN ''
      ELSE public.document_html_escape(public.document_format_quantity((r.line->>'discount_pct')::numeric, _lang)) || ' %' END,
    public.document_html_escape(public.document_format_amount((r.line->>'net_amount')::numeric, _cur, _lang)),
    public.document_html_escape(public.document_format_amount((r.line->>'tax_amount')::numeric, _cur, _lang)),
    CASE WHEN r.line->>'tax_rate' IS NOT NULL THEN ' ('||public.document_html_escape(
      public.document_format_quantity((r.line->>'tax_rate')::numeric, _lang))||' %)' END
   ),'' ORDER BY r.seq),
   CASE WHEN _lang = 'en' THEN '<tr><td colspan="6">Invoice without detailed lines</td></tr>'
        ELSE '<tr><td colspan="6">Facture sans lignes détaillées</td></tr>' END)
  INTO _rows FROM jsonb_array_elements(_context->'lines') WITH ORDINALITY AS r(line,seq);
 END IF;
 RETURN public.document_template_interpolate(_template_html,_context,_rows);
END $$;

-- ─── Gabarits : récapitulatif TVA, contre-valeur et montant en lettres ───
CREATE OR REPLACE FUNCTION public.document_template_html(_layout jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT format($html$<!DOCTYPE html>
<html lang="fr"><head><meta charset="UTF-8"><title>Facture {{document.number}}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
@page { size: A4; margin: 18mm 16mm; }
body { color: #17202a; font: %spt Montserrat, sans-serif; overflow-wrap: anywhere; }
h1, h2 { color: %s; font-family: 'Playfair Display', serif; }
h1 { margin: 0 0 6pt; font-size: 25pt; }
h2 { margin: 0 0 5pt; font-size: 15pt; }
.identity { display: grid; grid-template-columns: 1fr 1fr; gap: 18pt; margin: 17pt 0; }
.text { white-space: pre-line; }
.dates { margin: 12pt 0; }
table { width: 100%%; border-collapse: collapse; margin: 14pt 0; }
thead { background: #eef1f4; }
tr { break-inside: avoid; }
th, td { border-bottom: 1px solid #cdd4db; padding: 6pt 4pt; text-align: right; vertical-align: top; }
th:first-child, td:first-child { text-align: left; }
.summary { display: grid; grid-template-columns: 1fr 1fr; gap: 18pt; align-items: start; break-inside: avoid; }
.vat { margin: 0; font-size: 0.9em; }
.totals { padding-top: 5pt; text-align: right; break-inside: avoid; }
.totals div { margin: 5pt 0; }
.local { color: #4b5866; font-size: 0.9em; }
.words { font-style: italic; margin: 12pt 0; }
footer { margin-top: 20pt; padding-top: 9pt; border-top: 1px solid #cdd4db; }
</style></head>
<body>
  <h1>%s</h1>
  <div>Facture {{document.number}} · Édition {{document.reference}}</div>
  <div class="identity">
    <section><h2>{{company.name}}</h2><div>{{company.legal_name}}</div>
      <div class="text">{{company.address}}</div><div>{{company.email}}</div><div>{{company.phone}}</div>
      <div>RCCM · {{company.rccm}}</div><div>Identifiant fiscal · {{company.tax_id}}</div>
      <div>{{company.tax_regime}}</div><div>{{company.tax_office}}</div><div class="text">{{company.bank_details}}</div></section>
    <section><h2>Client</h2><div>{{customer.name}}</div><div class="text">{{customer.address}}</div>
      <div>{{customer.email}}</div><div>{{customer.phone}}</div><div>Identifiant fiscal · {{customer.tax_id}}</div></section>
  </div>
  <div class="dates">Émise le {{document.invoice_date}} · Échéance {{document.due_date}}</div>
  <div class="text">%s</div>
  <table><thead><tr><th>Désignation</th><th>Qté</th><th>Prix unitaire HT</th><th>Remise</th><th>Montant HT</th><th>TVA</th></tr></thead>
    <tbody>{{rows}}</tbody></table>
  <div class="summary"><div>{{tax_summary}}</div>
    <div class="totals"><div>HT · {{document.subtotal}} {{document.currency}}</div>
      <div>TVA · {{document.tax_amount}} {{document.currency}}</div>
      <div><strong>Total TTC · {{document.total}} {{document.currency}}</strong></div>{{local_totals}}</div></div>
  {{amount_in_words}}
  <footer class="text">%s</footer>
</body></html>$html$, _layout->>'font_size', _layout->>'accent_color',
    public.document_template_interpolate(_layout->>'title', NULL), public.document_template_interpolate(_layout->>'intro', NULL),
    public.document_template_interpolate(_layout->>'footer', NULL))
$$;

CREATE OR REPLACE FUNCTION public.document_template_html(_layout jsonb, _language text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN _language = 'en' THEN format($html$<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8"><title>Invoice {{document.number}}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
@page { size: A4; margin: 18mm 16mm; }
body { color: #17202a; font: %spt Montserrat, sans-serif; overflow-wrap: anywhere; }
h1, h2 { color: %s; font-family: 'Playfair Display', serif; }
h1 { margin: 0 0 6pt; font-size: 25pt; }
h2 { margin: 0 0 5pt; font-size: 15pt; }
.identity { display: grid; grid-template-columns: 1fr 1fr; gap: 18pt; margin: 17pt 0; }
.text { white-space: pre-line; }
.dates { margin: 12pt 0; }
table { width: 100%%; border-collapse: collapse; margin: 14pt 0; }
thead { background: #eef1f4; }
tr { break-inside: avoid; }
th, td { border-bottom: 1px solid #cdd4db; padding: 6pt 4pt; text-align: right; vertical-align: top; }
th:first-child, td:first-child { text-align: left; }
.summary { display: grid; grid-template-columns: 1fr 1fr; gap: 18pt; align-items: start; break-inside: avoid; }
.vat { margin: 0; font-size: 0.9em; }
.totals { padding-top: 5pt; text-align: right; break-inside: avoid; }
.totals div { margin: 5pt 0; }
.local { color: #4b5866; font-size: 0.9em; }
footer { margin-top: 20pt; padding-top: 9pt; border-top: 1px solid #cdd4db; }
</style></head>
<body>
  <h1>%s</h1>
  <div>Invoice {{document.number}} · Issue {{document.reference}}</div>
  <div class="identity">
    <section><h2>{{company.name}}</h2><div>{{company.legal_name}}</div>
      <div class="text">{{company.address}}</div><div>{{company.email}}</div><div>{{company.phone}}</div>
      <div>RCCM · {{company.rccm}}</div><div>Tax ID · {{company.tax_id}}</div>
      <div>{{company.tax_regime}}</div><div>{{company.tax_office}}</div><div class="text">{{company.bank_details}}</div></section>
    <section><h2>Customer</h2><div>{{customer.name}}</div><div class="text">{{customer.address}}</div>
      <div>{{customer.email}}</div><div>{{customer.phone}}</div><div>Tax ID · {{customer.tax_id}}</div></section>
  </div>
  <div class="dates">Issued on {{document.invoice_date}} · Due {{document.due_date}}</div>
  <div class="text">%s</div>
  <table><thead><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Discount</th><th>Net amount</th><th>VAT</th></tr></thead>
    <tbody>{{rows}}</tbody></table>
  <div class="summary"><div>{{tax_summary}}</div>
    <div class="totals"><div>Net · {{document.subtotal}} {{document.currency}}</div>
      <div>VAT · {{document.tax_amount}} {{document.currency}}</div>
      <div><strong>Total incl. VAT · {{document.total}} {{document.currency}}</strong></div>{{local_totals}}</div></div>
  <footer class="text">%s</footer>
</body></html>$html$, _layout->>'font_size', _layout->>'accent_color',
    public.document_template_interpolate(_layout->>'title', NULL), public.document_template_interpolate(_layout->>'intro', NULL),
    public.document_template_interpolate(_layout->>'footer', NULL))
  ELSE public.document_template_html(_layout) END
$$;

REVOKE ALL ON FUNCTION public.document_format_number(numeric, integer, text), public.document_format_amount(numeric, text, text),
  public.document_format_quantity(numeric, text), public.document_format_date(text, text),
  public.document_words_fr_100(integer), public.document_words_fr_1000(integer), public.document_words_fr(bigint),
  public.document_amount_in_words(numeric, text), public.document_invoice_block(text, jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
