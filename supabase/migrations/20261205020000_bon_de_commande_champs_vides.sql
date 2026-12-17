-- V187 — Bon de commande archivé : les champs vides ne s'impriment plus.
-- Les gabarits V143 imprimaient chaque libellé même sans valeur (« Tél. : », « RCCM : », « Contact : »,
-- « Incoterms », « Prière d'envoyer une copie de la facture à : ») et la ligne « Total - Taxe » affichait
-- « Non calculées » : la commande ne porte pas de taxe. Chaque champ facultatif est maintenant entouré
-- d'un bloc .f dont la valeur .v est masquée par CSS quand elle est vide (.f:has(.v:empty)). Le gabarit
-- porte data-po-gabarit="2".
-- Les versions de modèle déjà publiées gardent leur HTML (elles sont versionnées et hachées). Le bouton
-- « Installer les modèles par défaut » crée et publie une nouvelle version des deux modèles fournis quand
-- leur version courante est antérieure, avec un motif tracé ; un modèle créé par la société n'est pas touché.
-- Les éditions déjà archivées gardent leurs octets.

CREATE OR REPLACE FUNCTION public.document_po_template_html(_layout jsonb) RETURNS text
LANGUAGE plpgsql IMMUTABLE SET search_path=pg_catalog AS $$
DECLARE _html text;
BEGIN
  IF coalesce(_layout->>'preset','standard')='reference-PO0004821' THEN
    _html := $po_landscape$<!doctype html>
<html lang="fr" data-po-preset="reference-PO0004821" data-po-gabarit="2">
<head>
  <meta charset="utf-8">
  <title>Bon de commande {{document.number}}</title>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <style>
    @page { size: A4 landscape; margin: 10mm 9mm; @bottom-right { content: "Page " counter(page) " / " counter(pages); font: 7pt Arial, sans-serif; } }
    * { box-sizing: border-box; }
    .f:has(.v:empty) { display: none; }
    body { margin: 0; color: #111; font: 8pt Arial, sans-serif; overflow-wrap: anywhere; }
    .sample { font-size: 6.5pt; color: #666; letter-spacing: .6pt; margin-bottom: 3mm; }
    .top { display: grid; grid-template-columns: 29% 43% 28%; gap: 0; min-height: 38mm; align-items: start; }
    .brand { color: #294581; font: bold 23pt Arial, sans-serif; line-height: 1.05; margin: 0 0 2mm; }
    .legal { font-size: 7pt; margin-bottom: 2mm; }
    .pre { white-space: pre-line; }
    .company { padding-right: 5mm; line-height: 1.35; }
    .supplier { padding: 3mm 5mm 0; line-height: 1.3; }
    .supplier-title { margin-bottom: 1.5mm; font-weight: bold; }
    h1 { border: .8pt solid #111; text-align: center; font-size: 12pt; padding: 1mm; margin: 0 0 2mm; }
    .document { text-align: center; line-height: 1.5; }
    .number { font-size: 16pt; font-weight: bold; margin: 1mm 0; }
    .date { font-weight: bold; margin-top: 1mm; }
    .metadata { width: 100%; border-collapse: collapse; table-layout: fixed; margin: 2mm 0; font-size: 7.5pt; }
    .metadata td { border: .8pt solid #111; padding: .7mm 1mm; text-align: center; vertical-align: top; }
    .metadata td:first-child { text-align: left; }
    .metadata strong { display: block; }
    .lines { width: 100%; border-collapse: collapse; table-layout: fixed; height: 84mm; font-size: 8pt; }
    .lines thead { display: table-header-group; }
    .lines th { border: .8pt solid #111; padding: 1.2mm .8mm; font-size: 7.5pt; }
    .lines td { border-left: .8pt solid #111; border-right: .8pt solid #111; padding: .7mm 1mm; vertical-align: top; }
    .lines tbody tr { height: 4mm; break-inside: avoid; }
    .lines tbody tr.filler { height: auto; }
    .lines tbody tr:last-child td { border-bottom: .8pt solid #111; }
    .right { text-align: right; } .center { text-align: center; }
    .closing { display: grid; grid-template-columns: 69% 31%; break-inside: avoid; }
    .remarks { border: .8pt solid #111; border-top: 0; padding: 1.2mm; min-height: 34mm; display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 2mm; }
    .remarks p { margin: 0 0 2mm; line-height: 1.3; }
    .remarks .notes { min-height: 9mm; }
    .terms { margin-top: 2mm; }
    .sign { padding: 1mm; line-height: 2; }
    .signature-line { border-bottom: .6pt solid #111; height: 14mm; }
    .totals { width: 100%; border-collapse: collapse; align-self: start; font-size: 8pt; }
    .totals td { padding: 1.5mm 1mm; border-right: .8pt solid #111; }
    .totals td:first-child { text-align: right; font-weight: bold; width: 43%; }
    .totals td:nth-child(2) { width: 14%; }
    .totals td:last-child { text-align: right; font-weight: bold; white-space: nowrap; }
    .totals .grand td { border-top: .8pt solid #111; border-bottom: .8pt solid #111; padding-top: 2mm; padding-bottom: 2mm; }
    footer { margin-top: 2mm; max-width: 80%; text-align: left; font-size: 7pt; }
  </style>
</head>
<body>
  <header class="top">
    <section class="company">
      <div class="brand">{{company.name}}</div>
      <div class="legal">{{company.legal_name}}</div>
      <div class="pre">{{company.address}}</div>
      <div class="f">Tél. : <span class="v">{{company.phone}}</span></div>
      <div><span class="f">CC : <span class="v">{{company.tax_id}}</span> &nbsp; </span><span class="f">RCCM : <span class="v">{{company.rccm}}</span></span></div>
    </section>
    <section class="supplier">
      <div class="supplier-title">Adresse fournisseur :</div>
      <div>{{supplier.code}}</div>
      <strong>{{supplier.name}}</strong>
      <div class="pre">{{supplier.address}}</div>
      <div class="f">Contact : <span class="v">{{supplier.contact}}</span></div>
    </section>
    <section class="document">
      <h1>{{layout.title}}</h1>
      <div>No BON DE COMMANDE</div>
      <div class="number">{{document.number}}</div>
      <div>Date Bon de Commande</div>
      <div class="date">{{document.order_date}}</div>
    </section>
  </header>
  <table class="metadata"><tbody><tr>
    <td style="width:28%"><strong>Contact {{document.buyer_name}}</strong>{{document.buyer_phone}}<br>{{document.buyer_email}}</td>
    <td style="width:20%"><strong>Référence</strong>{{document.reference}}</td>
    <td style="width:32%"><strong>Description</strong>{{document.description}}</td>
    <td style="width:8%"><strong>Exp. par</strong>{{document.shipping_method}}</td>
    <td style="width:12%"><strong>Date disponible</strong>{{document.expected_date}}</td>
  </tr></tbody></table>
  <div class="pre">{{layout.intro}}</div>
  <table class="lines">
    <colgroup><col style="width:10%"><col style="width:15%"><col style="width:41%"><col style="width:8%"><col style="width:7%"><col style="width:10%"><col style="width:9%"></colgroup>
    <thead><tr><th>No Article</th><th>No Manufacturier</th><th>Description</th><th>Qté command.</th><th>U/M</th><th>Coût Unitaire</th><th>Prix total</th></tr></thead>
    <tbody>{{rows}}<tr class="filler"><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr></tbody>
  </table>
  <section class="closing">
    <div class="remarks">
      <div>
        <p class="f"><strong>Remarques :</strong> Prière d'envoyer une copie de la facture à : <strong class="v">{{document.invoice_email}}</strong></p>
        <div class="notes pre">{{document.notes}}</div>
        <div class="terms f"><strong>Incoterms</strong><br><span class="v">{{document.incoterm}}</span></div>
        <div class="terms f"><strong>Modalité</strong><br><span class="v">{{document.payment_terms}}</span></div>
      </div>
      <div class="sign">Par : ______________________<br>Date : ____________________<div class="signature-line"></div></div>
    </div>
    <table class="totals"><tbody>
      <tr><td>Sous-total</td><td>{{document.currency}}</td><td>{{document.subtotal}}</td></tr>
      <tr class="f"><td>Total - Taxe</td><td></td><td class="v">{{document.tax_amount}}</td></tr>
      <tr class="grand"><td>Total - Bon commande</td><td>{{document.currency}}</td><td>{{document.total}}</td></tr>
    </tbody></table>
  </section>
  <footer>{{layout.footer}}</footer>
</body>
</html>
$po_landscape$;
  ELSE
    _html := $po_standard$<!doctype html>
<html lang="fr" data-po-preset="standard" data-po-gabarit="2">
<head>
  <meta charset="utf-8">
  <title>Bon de commande {{document.number}}</title>
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <style>
    @page { size: A4; margin: 16mm; @bottom-right { content: "Page " counter(page) " / " counter(pages); font: 7pt Montserrat, sans-serif; color: #526474; } }
    * { box-sizing: border-box; }
    .f:has(.v:empty) { display: none; }
    body { margin: 0; color: #172b3a; font: 9pt Montserrat, sans-serif; overflow-wrap: anywhere; }
    .sample { color: #697886; font-size: 7pt; letter-spacing: .8pt; margin-bottom: 8mm; }
    .top { display: grid; grid-template-columns: 1.1fr 1fr; gap: 9mm; border-bottom: 2pt solid #17324d; padding-bottom: 7mm; }
    .company { font: bold 21pt 'Playfair Display', serif; margin-bottom: 3mm; }
    .small { color: #526474; font-size: 8pt; line-height: 1.65; }
    .pre { white-space: pre-line; }
    h1 { font-size: 17pt; margin: 0 0 3mm; }
    .document { text-align: right; }
    .number { font-size: 16pt; font-weight: 700; margin-bottom: 3mm; }
    .parties { display: grid; grid-template-columns: 1fr 1fr; gap: 8mm; margin: 7mm 0; }
    .box { border: .6pt solid #cad3dc; border-radius: 3mm; padding: 4mm; line-height: 1.6; }
    h2 { margin: 0 0 2mm; color: #17324d; font-size: 9pt; text-transform: uppercase; letter-spacing: .5pt; }
    .supplier { font-weight: 700; }
    .meta { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 4mm; margin: 6mm 0; font-size: 8pt; }
    .label { display: block; color: #526474; font-size: 7pt; text-transform: uppercase; margin-bottom: 1mm; }
    table { width: 100%; border-collapse: collapse; font-size: 8pt; }
    thead { display: table-header-group; background: #17324d; color: white; }
    th { padding: 3mm 2mm; text-align: left; font-weight: 600; }
    td { padding: 3mm 2mm; border-bottom: .6pt solid #d9e0e6; vertical-align: top; }
    tr { break-inside: avoid; }
    .right { text-align: right; white-space: nowrap; }
    .code { width: 20%; } .description { width: 34%; }
    .summary { display: grid; grid-template-columns: 1fr 72mm; gap: 9mm; margin-top: 6mm; break-inside: avoid; }
    .totals { border: .6pt solid #cad3dc; border-radius: 3mm; padding: 3mm 4mm; }
    .amount { display: flex; justify-content: space-between; gap: 3mm; padding: 2mm 0; }
    .grand { font-weight: 700; border-top: 1pt solid #17324d; margin-top: 1mm; padding-top: 3mm; }
    .terms { margin-top: 7mm; break-inside: avoid; }
    .terms p { margin: 1mm 0; line-height: 1.6; }
    .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 12mm; margin-top: 9mm; break-inside: avoid; }
    .signature { border-top: .7pt solid #718191; padding-top: 2mm; font-size: 8pt; min-height: 12mm; }
    footer { margin-top: 8mm; padding-top: 3mm; border-top: .6pt solid #cad3dc; font-size: 7pt; color: #526474; line-height: 1.5; }
  </style>
</head>
<body>
  <header class="top">
    <section>
      <div class="company">{{company.name}}</div>
      <div class="small pre">{{company.address}}</div>
      <div class="small"><span class="f"><span class="v">{{company.phone}}</span> </span><span class="f"><span class="v">{{company.email}}</span></span></div>
      <div class="small"><span class="f">RCCM : <span class="v">{{company.rccm}}</span> </span><span class="f">Identifiant fiscal : <span class="v">{{company.tax_id}}</span></span></div>
    </section>
    <section class="document">
      <h1>{{layout.title}}</h1>
      <div class="number">{{document.number}}</div>
      <div class="small">Date : {{document.order_date}}</div>
      <div class="small">Devise : {{document.currency}}</div>
    </section>
  </header>
  <div class="parties">
    <section class="box">
      <h2>Fournisseur</h2>
      <div class="supplier">{{supplier.name}}</div>
      <div class="f">Code : <span class="v">{{supplier.code}}</span></div>
      <div class="pre">{{supplier.address}}</div>
      <div>{{supplier.contact}}</div>
      <div>{{supplier.phone}}</div>
      <div>{{supplier.email}}</div>
    </section>
    <section class="box">
      <h2>Livraison et contact</h2>
      <div class="pre">{{document.delivery_address}}</div>
      <div class="f">Date attendue : <span class="v">{{document.expected_date}}</span></div>
      <div>{{document.buyer_name}}</div>
      <div>{{document.buyer_phone}}</div>
      <div>{{document.buyer_email}}</div>
    </section>
  </div>
  <section class="meta">
    <div><span class="label">Référence</span>{{document.reference}}</div>
    <div class="f"><span class="label">Incoterm</span><span class="v">{{document.incoterm}}</span></div>
    <div class="f"><span class="label">Conditions de paiement</span><span class="v">{{document.payment_terms}}</span></div>
  </section>
  <div class="pre">{{layout.intro}}</div>
  <table>
    <thead><tr><th class="code">Article</th><th class="description">Désignation</th><th class="right">Qté</th><th>U/M</th><th class="right">Prix unitaire</th><th class="right">Montant HT</th></tr></thead>
    <tbody>{{rows}}</tbody>
  </table>
  <section class="summary">
    <div class="f"><h2>Observations</h2><div class="pre small v">{{document.notes}}</div></div>
    <div class="totals">
      <div class="amount"><span>Sous-total</span><span>{{document.subtotal}} {{document.currency}}</span></div>
      <div class="amount f"><span>Taxes</span><span><span class="v">{{document.tax_amount}}</span> {{document.currency}}</span></div>
      <div class="amount grand"><span>Total commande</span><span>{{document.total}} {{document.currency}}</span></div>
    </div>
  </section>
  <section class="terms">
    <h2>Instructions de facturation</h2>
    <p>Merci de rappeler le numéro {{document.number}} sur vos factures et documents de livraison.</p>
    <p class="f">Adresse de facturation : <span class="v">{{document.invoice_email}}</span></p>
  </section>
  <section class="signatures">
    <div class="signature">Établi par : {{document.buyer_name}}<br>Date et signature :</div>
    <div class="signature">Approuvé par :<br>Date et signature :</div>
  </section>
  <footer>{{company.legal_name}} · {{company.address}}<br>{{layout.footer}}</footer>
</body>
</html>
$po_standard$;
  END IF;
  _html := replace(_html,'{{layout.title}}',public.document_template_interpolate(_layout->>'title',NULL));
  _html := replace(_html,'{{layout.intro}}',public.document_template_interpolate(_layout->>'intro',NULL));
  _html := replace(_html,'{{layout.footer}}',public.document_template_interpolate(_layout->>'footer',NULL));
  _html := replace(_html,'font: 9pt Montserrat','font: '||(_layout->>'font_size')||'pt Montserrat');
  _html := replace(_html,'font: 8pt Arial','font: '||(_layout->>'font_size')||'pt Arial');
  _html := replace(_html,'#17324d',_layout->>'accent_color');
  RETURN _html;
END $$;


CREATE OR REPLACE FUNCTION public.document_purchase_order_snapshot(_order public.purchase_orders,_reference text) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('doc_type','purchase_order',
 'company',jsonb_build_object('name',t.name,'legal_name',t.legal_name,'address',t.address,'phone',t.phone,'email',t.email,'rccm',t.rccm,
 'tax_id',t.tax_id,'tax_regime',t.tax_regime,'tax_office',t.tax_office,'bank_details',t.bank_details),
 'supplier',jsonb_build_object('name',s.name,'code',NULL,'address',s.address,'phone',s.phone,'email',s.email,'tax_id',s.tax_id,'contact',s.contact_name),
 'document',jsonb_build_object('number',_order.po_number,
 'order_date',public.document_format_date(to_char(_order.order_date,'YYYY-MM-DD'),'fr'),
 'expected_date',public.document_format_date(to_char(_order.expected_date,'YYYY-MM-DD'),'fr'),
 'reference',_reference,'description',_order.supplier_reference,
 'currency',coalesce(_order.currency,t.currency),'exchange_rate',_order.exchange_rate,
 'subtotal',public.document_format_amount(CASE WHEN _order.currency IS NULL THEN _order.total ELSE _order.fx_total END,coalesce(_order.currency,t.currency),'fr'),
 'tax_amount',NULL,
 'total',public.document_format_amount(CASE WHEN _order.currency IS NULL THEN _order.total ELSE _order.fx_total END,coalesce(_order.currency,t.currency),'fr'),
 'incoterm',_order.incoterm,'payment_terms',CASE WHEN s.payment_terms IS NOT NULL THEN s.payment_terms::text||' jours' END,
 'shipping_method',NULL,'delivery_address',t.address,'buyer_name',p.full_name,'buyer_phone',NULL,'buyer_email',t.email,'invoice_email',t.email,'notes',NULL,'footer',NULL),
 'lines',coalesce((SELECT jsonb_agg(jsonb_build_object('article',i.code,'manufacturer',NULL,'description',l.description,
 'quantity',public.document_format_quantity(l.quantity,'fr'),'unit',coalesce(u.code,i.unit),
 'unit_cost',public.document_format_amount(CASE WHEN _order.currency IS NULL THEN l.unit_cost ELSE l.fx_unit_cost END,coalesce(_order.currency,t.currency),'fr'),
 'net_amount',public.document_format_amount(CASE WHEN _order.currency IS NULL THEN l.total ELSE l.fx_total END,coalesce(_order.currency,t.currency),'fr')) ORDER BY l.id)
 FROM public.po_lines l LEFT JOIN public.items i ON i.id=l.item_id AND i.tenant_id=_order.tenant_id
 LEFT JOIN public.inventory_units u ON u.id=i.unit_id AND u.tenant_id=_order.tenant_id
 WHERE l.po_id=_order.id),'[]'::jsonb))
 FROM public.tenants t JOIN public.suppliers s ON s.id=_order.supplier_id AND s.tenant_id=t.id
 LEFT JOIN public.profiles p ON p.id=_order.created_by AND p.tenant_id=t.id WHERE t.id=_order.tenant_id
$$;


CREATE OR REPLACE FUNCTION public.install_purchase_order_templates() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 _tenant uuid := public.document_actor_tenant(auth.uid(),'reports.templates');
 _preset text; _id uuid; _name text; _saved jsonb; _layout jsonb; _html text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('qerp:po-defaults:'||_tenant::text,0));
 FOREACH _preset IN ARRAY ARRAY['standard','reference-PO0004821'] LOOP
   SELECT t.id, t.name, v.layout, v.content_html INTO _id, _name, _layout, _html
     FROM public.document_templates t LEFT JOIN public.document_template_versions v
       ON v.id = t.current_version_id AND v.template_id = t.id AND v.tenant_id = t.tenant_id
     WHERE t.tenant_id=_tenant AND t.doc_type='purchase_order' AND t.preset_key=_preset;
   IF NOT FOUND THEN
     _layout := jsonb_build_object('doc_type','purchase_order','preset',_preset,'title','BON DE COMMANDE','intro','',
       'footer','Merci de rappeler le numéro du bon de commande sur toute correspondance.',
       'accent_color','#17324d','font_size',CASE WHEN _preset='standard' THEN 9 ELSE 8 END);
     _saved := public.save_document_template(NULL,CASE WHEN _preset='standard' THEN 'PO standard' ELSE 'PO paysage - PO0004821' END,_layout,'Installation des deux modeles PO demandes');
     _id := (_saved->'template'->>'id')::uuid;
     UPDATE public.document_templates t SET preset_key=_preset WHERE t.id=_id AND t.tenant_id=_tenant;
     PERFORM public.publish_document_template((_saved->'version'->>'id')::uuid,'Publication initiale du modele PO');
   ELSIF _layout IS NOT NULL AND strpos(coalesce(_html,''),'data-po-gabarit="2"') = 0 THEN
     -- Modèle fourni dont la version courante précède V187 : même présentation, nouveau gabarit.
     IF _layout->>'footer' = 'Merci de rappeler le numero du bon de commande sur toute correspondance.' THEN
       _layout := _layout || jsonb_build_object('footer','Merci de rappeler le numéro du bon de commande sur toute correspondance.');
     END IF;
     _saved := public.save_document_template(_id,_name,_layout,'Mise à jour du gabarit : champs vides masqués (V187)');
     PERFORM public.publish_document_template((_saved->'version'->>'id')::uuid,'Publication du gabarit mis à jour (V187)');
   END IF;
 END LOOP;
 RETURN (SELECT coalesce(jsonb_agg(to_jsonb(t)||jsonb_build_object('versions',
   (SELECT coalesce(jsonb_agg(to_jsonb(v) ORDER BY v.version_no DESC),'[]'::jsonb) FROM public.document_template_versions v WHERE v.template_id=t.id AND v.tenant_id=_tenant))
   ORDER BY CASE WHEN t.preset_key='standard' THEN 0 ELSE 1 END),'[]'::jsonb)
   FROM public.document_templates t WHERE t.tenant_id=_tenant AND t.doc_type='purchase_order' AND t.preset_key IS NOT NULL);
END $$;

REVOKE ALL ON FUNCTION public.document_po_template_html(jsonb), public.document_purchase_order_snapshot(public.purchase_orders,text)
  FROM PUBLIC, anon, authenticated, service_role;
