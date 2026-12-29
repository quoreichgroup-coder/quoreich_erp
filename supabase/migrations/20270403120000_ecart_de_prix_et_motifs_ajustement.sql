-- V574 : Stocks et Grand livre, écart de prix et motifs d'ajustement (audit 74, lot E ; S8 et S9 acceptées le 28/12/2026).
--
-- 1. S8 : l'écart entre le prix de la commande et celui de la facture reste en charge (réglage de départ, rien ne change), ou passe
--    sur le stock de la réception encore présent, selon le choix de la société. L'écriture de la facture ne change pas : une écriture
--    séparée débite le stock et crédite la variation. La part déjà sortie reste en charge.
-- 2. S9 : motifs d'ajustement par société, chacun avec un compte et une section facultatifs. Sans motif, rien ne change.

-- ─── 1. Écart de prix ───
ALTER TABLE public.inventory_settings ADD COLUMN price_variance text NOT NULL DEFAULT 'expense' CHECK (price_variance IN ('expense','stock'));
COMMENT ON COLUMN public.inventory_settings.price_variance IS
  'Écart de prix d''une facture fournisseur : expense = en charge ; stock = sur le stock de la réception encore présent (V574)';
ALTER TABLE public.stock_revaluations ADD COLUMN transit_value numeric(22,2) NOT NULL DEFAULT 0;
COMMENT ON COLUMN public.stock_revaluations.transit_value IS 'Part de la revalorisation portée par le stock en route, 381 (V574)';
SELECT qerp_module_internal.patch_function('qerp_module_internal.stock_values_at(uuid,date)',
$o$    SELECT i.account_set_id,'INVENTORY',-v.amount FROM public.stock_revaluations v JOIN i ON i.id=v.item_id
$o$,
$n$    SELECT i.account_set_id,z.role,-z.amount FROM public.stock_revaluations v JOIN i ON i.id=v.item_id
      CROSS JOIN LATERAL (VALUES ('GOODS_IN_TRANSIT',v.transit_value),('INVENTORY',v.amount-v.transit_value)) z(role,amount)
$n$);

CREATE TABLE public.ap_price_variances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  invoice_id uuid NOT NULL REFERENCES public.ap_invoices(id),
  invoice_line_id uuid NOT NULL REFERENCES public.ap_invoice_lines(id),
  credit_note_id uuid REFERENCES public.ap_credit_notes(id),
  gr_id uuid NOT NULL REFERENCES public.goods_receipts(id),
  item_id uuid NOT NULL REFERENCES public.items(id),
  variance numeric(22,2) NOT NULL,
  to_stock numeric(22,2) NOT NULL,
  effective_date date NOT NULL,
  note text CHECK (note IN ('period','stock')),
  journal_entry_id uuid REFERENCES public.journal_entries(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMENT ON TABLE public.ap_price_variances IS
  'Écart de prix d''une facture par réception : part mise au stock, le reste demeure en charge ; note = pourquoi rien n''est allé au stock (V574)';
CREATE INDEX ap_price_variances_invoice ON public.ap_price_variances(invoice_id);
CREATE INDEX ap_price_variances_line ON public.ap_price_variances(invoice_line_id);
CREATE INDEX ap_price_variances_credit ON public.ap_price_variances(credit_note_id);
CREATE INDEX ap_price_variances_gr ON public.ap_price_variances(gr_id);
CREATE INDEX ap_price_variances_item ON public.ap_price_variances(item_id);
CREATE INDEX ap_price_variances_entry ON public.ap_price_variances(journal_entry_id);
CREATE INDEX ap_price_variances_tenant ON public.ap_price_variances(tenant_id);
INSERT INTO public.gl_transfer_sources(source,module_code) VALUES('stock_price_variance','INVENTORY');
SELECT qerp_module_internal.patch_function('qerp_module_internal.journal_entry_document(uuid)',
$o$      ('stock_writedown_runs', 'journal_entry_id',$o$,
$n$      ('ap_price_variances', 'journal_entry_id', 'un écart de prix de facture passé au stock (Fournisseurs : enregistrez un avoir)'),
      ('stock_writedown_runs', 'journal_entry_id',$n$);

-- _credit NULL : approbation de la facture. Sinon l'avoir reprend, au plus, l'écart déjà traité, sur le stock restant à sa date.
CREATE FUNCTION qerp_module_internal.ap_price_variance_to_stock(_invoice uuid,_day date,_credit uuid DEFAULT NULL,_credit_net numeric DEFAULT 0) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE _inv public.ap_invoices%ROWTYPE; _s public.inventory_settings%ROWTYPE; _factor numeric:=1; _left numeric; _total numeric; _rows jsonb; _items uuid[]; _date date;
  _entry uuid; _label text; _note text; _g record; _t record; _share numeric; _line uuid; _actor uuid;
BEGIN
  SELECT * INTO _inv FROM public.ap_invoices i WHERE i.id=_invoice;
  -- Facture créée déjà approuvée (reprise, import) : elle n'a pas encore de ligne, donc pas d'écart.
  IF NOT FOUND THEN RETURN NULL; END IF;
  _actor:=coalesce(auth.uid(),_inv.created_by);
  SELECT * INTO _s FROM public.inventory_settings s WHERE s.tenant_id=_inv.tenant_id;
  IF _credit IS NULL THEN
    IF coalesce(_s.price_variance,'expense')<>'stock' THEN RETURN NULL; END IF;
  ELSE
    -- Seule une hausse de prix passée au stock se reprend : un avoir ne la dépasse jamais.
    SELECT coalesce(sum(v.variance),0),coalesce(sum(v.variance) FILTER (WHERE v.credit_note_id IS NULL),0) INTO _left,_total
      FROM public.ap_price_variances v WHERE v.invoice_id=_invoice AND v.note IS NULL;
    IF _left<=0 OR _total<=0 OR coalesce(_credit_net,0)<=0 THEN RETURN NULL; END IF;
    _factor:=-least(_credit_net,_left)/_total;
  END IF;
  SELECT array_agg(DISTINCT coalesce(gl.item_id,pl.item_id)) INTO _items FROM public.ap_invoice_lines l JOIN public.po_lines pl ON pl.id=l.po_line_id
    JOIN public.gr_lines gl ON gl.po_line_id=pl.id JOIN public.items i ON i.id=coalesce(gl.item_id,pl.item_id) AND i.item_type='stock' WHERE l.invoice_id=_invoice;
  IF _items IS NULL THEN RETURN NULL; END IF;
  PERFORM public.lock_inventory_scope(_inv.tenant_id,ARRAY(SELECT w.id FROM public.warehouses w WHERE w.tenant_id=_inv.tenant_id),_items);

  WITH lines AS (
    SELECT l.id,l.quantity,l.po_line_id,pl.item_id,l.net_amount-round(l.quantity*coalesce(pl.unit_cost,0),2) AS v
      FROM public.ap_invoice_lines l JOIN public.po_lines pl ON pl.id=l.po_line_id WHERE l.invoice_id=_invoice
  ), received AS (
    SELECT gl.po_line_id,gl.gr_id,coalesce(gl.item_id,pl.item_id) AS item_id,gl.quantity_received AS qty,
           gl.quantity_received-coalesce((SELECT sum(r.quantity) FROM public.supplier_return_lines r WHERE r.gr_line_id=gl.id),0) AS net
      FROM public.gr_lines gl JOIN public.goods_receipts g ON g.id=gl.gr_id AND g.status='completed' JOIN public.po_lines pl ON pl.id=gl.po_line_id
     WHERE gl.po_line_id IN (SELECT x.po_line_id FROM lines x) AND gl.quantity_received>0
  ), present AS (
    -- Part de la réception encore en stock, retours fournisseurs déduits, tous dépôts confondus.
    SELECT r.gr_id,r.item_id,least(1,(SELECT coalesce(sum(y.qty_remaining),0) FROM public.stock_valuation_layers y WHERE y.tenant_id=_inv.tenant_id AND y.item_id=r.item_id
        AND y.source_type='goods_receipt' AND y.source_id=r.gr_id)
      /nullif((SELECT sum(gl.quantity_received)-coalesce(sum((SELECT sum(z.quantity) FROM public.supplier_return_lines z WHERE z.gr_line_id=gl.id)),0)
        FROM public.gr_lines gl JOIN public.po_lines p ON p.id=gl.po_line_id WHERE gl.gr_id=r.gr_id AND coalesce(gl.item_id,p.item_id)=r.item_id),0)) AS ratio
      FROM (SELECT DISTINCT q.gr_id,q.item_id FROM received q) r
  ), shares AS (
    SELECT l.id AS line_id,r.gr_id,r.item_id,p.ratio,
           l.v*_factor*least(1,sum(r.net) OVER (PARTITION BY l.id)/l.quantity)*r.net/nullif(sum(r.net) OVER (PARTITION BY l.id),0) AS v
      FROM lines l JOIN received r ON r.po_line_id=l.po_line_id AND r.net>0 JOIN present p ON p.gr_id=r.gr_id AND p.item_id=r.item_id
      JOIN public.items i ON i.id=r.item_id AND i.item_type='stock' WHERE l.v<>0 AND l.quantity>0
  )
  SELECT jsonb_agg(jsonb_build_object('line_id',s.line_id,'gr_id',s.gr_id,'item_id',s.item_id,'variance',round(s.v,2),'to_stock',round(s.v*coalesce(s.ratio,0),2)) ORDER BY s.line_id,s.gr_id)
    INTO _rows FROM shares s WHERE round(s.v,2)<>0;
  IF _rows IS NULL THEN RETURN NULL; END IF;

  -- Le coût ne change pas avant le dernier mouvement déjà enregistré : l'écriture prend sa date si elle est plus récente.
  _date:=greatest(_day,(SELECT max(m.movement_date) FROM public.stock_movements m WHERE m.tenant_id=_inv.tenant_id AND m.item_id=ANY(_items) AND m.status='posted'),
    (SELECT max(v.revaluation_date) FROM public.stock_revaluations v WHERE v.tenant_id=_inv.tenant_id AND v.item_id=ANY(_items)),
    (SELECT max(f.allocation_date) FROM public.import_file_allocations a JOIN public.import_files f ON f.id=a.import_file_id WHERE a.tenant_id=_inv.tenant_id AND a.item_id=ANY(_items) AND a.to_stock>0));
  _label:=CASE WHEN _credit IS NULL THEN 'Écart de prix au stock, facture ' ELSE 'Écart de prix repris par avoir, facture ' END||_inv.invoice_number;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(_rows) x WHERE (x->>'to_stock')::numeric<>0) THEN
    BEGIN
      IF coalesce(_s.auto_je_on_movement,true) THEN
        _entry:=gen_random_uuid();
        INSERT INTO public.journal_entries(id,tenant_id,entry_number,entry_date,description,source,status,created_by)
        VALUES(_entry,_inv.tenant_id,'JE-ECP-'||to_char(_date,'YYYYMMDD')||'-'||substr(_entry::text,1,8),_date,_label,'stock_price_variance','draft',_actor);
      ELSE PERFORM public.assert_fiscal_period_open(_inv.tenant_id,_date,'INVENTORY'); END IF;
      CREATE TEMP TABLE IF NOT EXISTS qerp_price_variance_parts(item uuid,transit numeric,total numeric) ON COMMIT DROP;
      TRUNCATE pg_temp.qerp_price_variance_parts;
      FOR _g IN SELECT x.gr_id,x.item_id,sum(x.to_stock) AS amount FROM jsonb_to_recordset(_rows) x(gr_id uuid,item_id uuid,to_stock numeric)
                 GROUP BY 1,2 HAVING sum(x.to_stock)<>0 ORDER BY 2,1 LOOP
        SELECT z.qty,z.value INTO _t FROM qerp_module_internal.stock_transit(_inv.tenant_id,_g.item_id) z;
        SELECT round(_g.amount*coalesce(sum(y.qty_remaining) FILTER (WHERE w.kind IN ('consolidation','transit')),0)/sum(y.qty_remaining),2) INTO _share
          FROM public.stock_valuation_layers y LEFT JOIN public.warehouses w ON w.id=y.warehouse_id
         WHERE y.tenant_id=_inv.tenant_id AND y.item_id=_g.item_id AND y.source_type='goods_receipt' AND y.source_id=_g.gr_id AND y.qty_remaining>0;
        PERFORM public.revalue_receipt_layers(_inv.tenant_id,_g.item_id,'goods_receipt',_g.gr_id,_g.amount,_date,_label,_entry);
        UPDATE public.items i SET transit_value=_t.value+_share WHERE i.id=_g.item_id;
        UPDATE public.stock_revaluations v SET transit_value=_share WHERE _share<>0 AND v.id=(SELECT r.id FROM public.stock_revaluations r
          WHERE r.tenant_id=_inv.tenant_id AND r.item_id=_g.item_id ORDER BY r.posting_seq DESC LIMIT 1);
        INSERT INTO pg_temp.qerp_price_variance_parts VALUES(_g.item_id,_share,_g.amount);
      END LOOP;
      IF _entry IS NOT NULL THEN
        INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description)
        SELECT _entry,z.account,greatest(sum(z.amount),0),greatest(-sum(z.amount),0),_label FROM (
          SELECT public.require_posting_account(_inv.tenant_id,r.role,public.item_account_set(p.item)) AS account,r.amount FROM pg_temp.qerp_price_variance_parts p
            CROSS JOIN LATERAL (VALUES ('GOODS_IN_TRANSIT',p.transit),('INVENTORY',p.total-p.transit)) r(role,amount) WHERE r.amount<>0
        ) z GROUP BY z.account HAVING sum(z.amount)<>0;
        -- La contrepartie garde les sections de la ligne de facture : le coût quitte la section qui l'avait reçu.
        FOR _g IN SELECT public.require_posting_account(_inv.tenant_id,'STOCK_VARIATION',public.item_account_set(x.item_id)) AS account,
                    public.analytic_key(public.line_effective_analytics('AP',x.line_id)) AS sections,sum(x.to_stock) AS amount
                    FROM jsonb_to_recordset(_rows) x(line_id uuid,item_id uuid,to_stock numeric) GROUP BY 1,2 HAVING sum(x.to_stock)<>0 LOOP
          INSERT INTO public.journal_lines(entry_id,account_id,debit,credit,description) VALUES(_entry,_g.account,greatest(-_g.amount,0),greatest(_g.amount,0),_label) RETURNING id INTO _line;
          IF coalesce(_g.sections,'')<>'' THEN PERFORM public.impute_line_analytics(_line,string_to_array(_g.sections,',')::uuid[]); END IF;
        END LOOP;
        UPDATE public.journal_entries SET status='posted',posted_by=_actor,posted_at=now() WHERE id=_entry;
      END IF;
    EXCEPTION
      -- La facture n'est jamais bloquée : l'écart reste en charge, et la raison est gardée.
      WHEN SQLSTATE 'QG003' THEN _entry:=NULL; _note:='period';
      WHEN SQLSTATE '55000' OR SQLSTATE '22023' THEN _entry:=NULL; _note:='stock';
    END;
  END IF;
  INSERT INTO public.ap_price_variances(tenant_id,invoice_id,invoice_line_id,credit_note_id,gr_id,item_id,variance,to_stock,effective_date,note,journal_entry_id)
  SELECT _inv.tenant_id,_invoice,x.line_id,_credit,x.gr_id,x.item_id,x.variance,CASE WHEN _note IS NULL THEN x.to_stock ELSE 0 END,_date,_note,_entry
    FROM jsonb_to_recordset(_rows) x(line_id uuid,gr_id uuid,item_id uuid,variance numeric,to_stock numeric);
  RETURN _entry;
END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.ap_price_variance_to_stock(uuid,date,uuid,numeric) FROM PUBLIC,anon,authenticated,service_role;

SELECT qerp_module_internal.patch_function('public.on_ap_invoice_posted()',
$o$  NEW.journal_entry_id := public.ap_invoice_journal_entry(NEW);
$o$,
$n$  NEW.journal_entry_id := public.ap_invoice_journal_entry(NEW);
  -- V574 : écart de prix sur le stock présent, si la société l'a choisi.
  PERFORM qerp_module_internal.ap_price_variance_to_stock(NEW.id, COALESCE(NEW.posting_date, NEW.invoice_date));
$n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.create_ap_credit_note(uuid,text,date,numeric,numeric,text,jsonb)',
$o$  RETURN _id;
END; $o$,
$n$  -- V574 : un avoir de prix reprend l'écart passé au stock ; un retour a déjà sorti la marchandise.
  IF current_setting('qerp.supplier_return_credit', true) IS DISTINCT FROM 'on' THEN
    PERFORM qerp_module_internal.ap_price_variance_to_stock(_invoice_id, _date, _id, _sub);
  END IF;
  RETURN _id;
END; $n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.credit_supplier_return(uuid,uuid,text,date)',
$o$  _cn := public.create_ap_credit_note($o$,$n$  PERFORM set_config('qerp.supplier_return_credit', 'on', true);
  _cn := public.create_ap_credit_note($n$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.credit_supplier_return(uuid,uuid,text,date)',
$o$  UPDATE public.ap_credit_notes SET supplier_return_id = _r.id WHERE id = _cn;$o$,
$n$  PERFORM set_config('qerp.supplier_return_credit', 'off', true);
  UPDATE public.ap_credit_notes SET supplier_return_id = _r.id WHERE id = _cn;$n$);

-- ─── 2. Motifs d'ajustement ───
CREATE TABLE public.stock_adjustment_reasons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  code text NOT NULL CHECK (btrim(code)<>'' AND length(code)<=20),
  label text NOT NULL CHECK (btrim(label)<>''),
  direction text NOT NULL DEFAULT 'both' CHECK (direction IN ('in','out','both')),
  account_id uuid REFERENCES public.gl_accounts(id),
  analytic_value_id uuid REFERENCES public.analytic_values(id),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.stock_adjustment_reasons IS
  'Motifs d''ajustement de stock par société : compte vide = variation de stock, section vide = aucune (V574)';
CREATE UNIQUE INDEX stock_adjustment_reasons_code ON public.stock_adjustment_reasons(tenant_id,lower(btrim(code)));
CREATE INDEX stock_adjustment_reasons_account ON public.stock_adjustment_reasons(account_id);
CREATE INDEX stock_adjustment_reasons_section ON public.stock_adjustment_reasons(analytic_value_id);
ALTER TABLE public.stock_movements ADD COLUMN reason_id uuid REFERENCES public.stock_adjustment_reasons(id), ADD COLUMN analytic_value_ids uuid[];
CREATE INDEX stock_movements_reason ON public.stock_movements(reason_id) WHERE reason_id IS NOT NULL;
COMMENT ON COLUMN public.stock_movements.analytic_value_ids IS 'Sections choisies à l''ajustement, une par axe ; un axe vide prend la section du motif (V574)';
ALTER TABLE public.inventory_settings
  ADD COLUMN adjustment_reason_from_list boolean NOT NULL DEFAULT false,
  ADD COLUMN count_reason_id uuid REFERENCES public.stock_adjustment_reasons(id),
  ADD COLUMN scrap_reason_id uuid REFERENCES public.stock_adjustment_reasons(id);
COMMENT ON COLUMN public.inventory_settings.adjustment_reason_from_list IS 'Un ajustement choisit son motif dans la liste de la société (V574)';
COMMENT ON COLUMN public.inventory_settings.count_reason_id IS 'Motif des écarts d''inventaire ; vide = aucun (V574)';
COMMENT ON COLUMN public.inventory_settings.scrap_reason_id IS 'Motif des mises au rebut ; vide = aucun (V574)';
CREATE INDEX inventory_settings_count_reason ON public.inventory_settings(count_reason_id);
CREATE INDEX inventory_settings_scrap_reason ON public.inventory_settings(scrap_reason_id);

CREATE FUNCTION public.guard_stock_adjustment_reason() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN
  NEW.code:=btrim(NEW.code); NEW.label:=btrim(NEW.label);
  IF NEW.account_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.account_id IS DISTINCT FROM OLD.account_id) AND NOT EXISTS(SELECT 1 FROM public.gl_accounts a
      WHERE a.id=NEW.account_id AND a.tenant_id=NEW.tenant_id AND a.is_active AND NOT coalesce(a.is_header,false) AND a.account_type IN ('expense','revenue')) THEN
    RAISE EXCEPTION 'Compte du motif « % » : choisissez un compte de charge ou de produit actif',NEW.label USING ERRCODE='QG015'; END IF;
  IF NEW.analytic_value_id IS NOT NULL AND (TG_OP='INSERT' OR NEW.analytic_value_id IS DISTINCT FROM OLD.analytic_value_id) AND NOT EXISTS(SELECT 1 FROM public.analytic_values v
      WHERE v.id=NEW.analytic_value_id AND v.tenant_id=NEW.tenant_id AND v.is_active) THEN
    RAISE EXCEPTION 'Section du motif « % » inactive ou inconnue',NEW.label USING ERRCODE='QG002'; END IF;
  -- Un motif utilisé par défaut doit rester utilisable dans son sens.
  IF TG_OP='UPDATE' AND EXISTS(SELECT 1 FROM public.inventory_settings s WHERE s.tenant_id=NEW.tenant_id
      AND ((s.count_reason_id=NEW.id AND (NOT NEW.is_active OR NEW.direction<>'both')) OR (s.scrap_reason_id=NEW.id AND (NOT NEW.is_active OR NEW.direction='in')))) THEN
    RAISE EXCEPTION 'Le motif « % » sert aux inventaires ou aux rebuts : choisissez-en d''abord un autre dans les réglages',NEW.label USING ERRCODE='QG015'; END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_stock_adjustment_reason() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_stock_adjustment_reason BEFORE INSERT OR UPDATE ON public.stock_adjustment_reasons FOR EACH ROW EXECUTE FUNCTION public.guard_stock_adjustment_reason();

CREATE FUNCTION public.guard_default_stock_reasons() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN
  IF NEW.count_reason_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.stock_adjustment_reasons r WHERE r.id=NEW.count_reason_id AND r.tenant_id=NEW.tenant_id AND r.is_active AND r.direction='both') THEN
    RAISE EXCEPTION 'Motif des inventaires : choisissez un motif actif, valable en plus et en moins' USING ERRCODE='QG015'; END IF;
  IF NEW.scrap_reason_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.stock_adjustment_reasons r WHERE r.id=NEW.scrap_reason_id AND r.tenant_id=NEW.tenant_id AND r.is_active AND r.direction<>'in') THEN
    RAISE EXCEPTION 'Motif des rebuts : choisissez un motif actif, valable pour une sortie' USING ERRCODE='QG015'; END IF;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.guard_default_stock_reasons() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_guard_default_stock_reasons BEFORE INSERT OR UPDATE ON public.inventory_settings FOR EACH ROW
  WHEN (NEW.count_reason_id IS NOT NULL OR NEW.scrap_reason_id IS NOT NULL) EXECUTE FUNCTION public.guard_default_stock_reasons();

-- Inventaires et rebuts : motif par défaut de la société.
CREATE FUNCTION public.default_stock_movement_reason() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN
  SELECT CASE WHEN NEW.reference_type IN ('inventory_count','inventory_count_campaign') THEN s.count_reason_id
              WHEN NEW.quantity<0 AND coalesce(current_setting('qerp.stock_type_issue',true),'')<>'' THEN s.scrap_reason_id END
    INTO NEW.reason_id FROM public.inventory_settings s WHERE s.tenant_id=NEW.tenant_id;
  RETURN NEW;
END $fn$;
REVOKE ALL ON FUNCTION public.default_stock_movement_reason() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER trg_default_stock_movement_reason BEFORE INSERT ON public.stock_movements FOR EACH ROW
  WHEN (NEW.movement_type='adjustment' AND NEW.reason_id IS NULL) EXECUTE FUNCTION public.default_stock_movement_reason();

SELECT qerp_module_internal.patch_function('public.on_stock_movement_je()',$o$  _split numeric; _other uuid;$o$,$n$  _split numeric; _sections uuid[]; _reason text;$n$);
SELECT qerp_module_internal.patch_function('public.on_stock_movement_je()',
$o$  _label := CASE NEW.movement_type$o$,
$n$  -- V574 : compte et section du motif d'ajustement ; sans compte, la variation de stock comme avant.
  IF NEW.movement_type = 'adjustment' THEN
    _sections := NEW.analytic_value_ids;
    IF NEW.reason_id IS NOT NULL THEN
      SELECT r.account_id, r.label, CASE WHEN r.analytic_value_id IS NULL OR EXISTS (SELECT 1 FROM public.analytic_values c WHERE c.id = ANY (_sections) AND c.axis_id = d.axis_id)
               THEN _sections ELSE array_append(_sections, r.analytic_value_id) END INTO _maint_acc, _reason, _sections
        FROM public.stock_adjustment_reasons r LEFT JOIN public.analytic_values d ON d.id = r.analytic_value_id WHERE r.id = NEW.reason_id AND r.tenant_id = NEW.tenant_id;
      IF _maint_acc IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM public.gl_accounts a WHERE a.id = _maint_acc AND a.tenant_id = NEW.tenant_id AND a.is_active AND NOT COALESCE(a.is_header, false)) THEN
          RAISE EXCEPTION 'Compte du motif « % » inactif ou de regroupement : choisissez-en un autre dans les paramètres des stocks', _reason USING ERRCODE = 'QG001';
        END IF;
        _variation_acc := _maint_acc;
      END IF;
    END IF;
  END IF;

  _label := CASE NEW.movement_type$n$);
SELECT qerp_module_internal.patch_function('public.on_stock_movement_je()',
$o$  INSERT INTO public.journal_entries (tenant_id, entry_number,$o$,
$n$  IF _reason IS NOT NULL THEN _label := _label || ' — ' || _reason; END IF;

  INSERT INTO public.journal_entries (tenant_id, entry_number,$n$);
SELECT qerp_module_internal.patch_function('public.on_stock_movement_je()',
$o$  IF _section IS NOT NULL THEN PERFORM$o$,
$n$  IF _sections IS NOT NULL THEN PERFORM public.impute_entry_analytics(_entry_id, _sections); END IF;
  IF _section IS NOT NULL THEN PERFORM$n$);

-- Ajustement : deux paramètres facultatifs, le motif de la liste et les sections. Les appels existants ne changent pas.
DROP FUNCTION public.create_stock_adjustment_in_unit(uuid,uuid,numeric,uuid,numeric,date,text);
DROP FUNCTION public.create_stock_adjustment(uuid,uuid,numeric,numeric,date,text);
DROP FUNCTION qerp_module_internal.create_stock_adjustment_in_unit(uuid,uuid,numeric,uuid,numeric,date,text);
DROP FUNCTION qerp_module_internal.create_stock_adjustment(uuid,uuid,numeric,numeric,date,text);
CREATE FUNCTION qerp_module_internal.create_stock_adjustment(_item_id uuid,_warehouse_id uuid,_quantity numeric,_unit_cost numeric,_movement_date date,_reason text,
  _reason_id uuid DEFAULT NULL,_analytic_values uuid[] DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE _tenant uuid:=public.get_user_tenant_id(auth.uid()); _i public.items%ROWTYPE; _r public.stock_adjustment_reasons%ROWTYPE;
  _s public.inventory_settings%ROWTYPE; _cost numeric; _id uuid:=gen_random_uuid(); _text text:=nullif(btrim(coalesce(_reason,'')),''); _date date:=coalesce(_movement_date,CURRENT_DATE);
  _scrap boolean:=coalesce(current_setting('qerp.stock_type_issue',true),'')<>'';
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(),'inventory.adjust') THEN
    RAISE EXCEPTION 'Droit insuffisant : ajustement de stock' USING ERRCODE='42501'; END IF;
  SELECT * INTO _s FROM public.inventory_settings s WHERE s.tenant_id=_tenant;
  IF _quantity IS NULL OR _quantity=0 OR abs(_quantity)>=10000000000000000 THEN
    RAISE EXCEPTION 'Quantité d''ajustement nulle ou invalide' USING ERRCODE='QG015'; END IF;
  IF _reason_id IS NOT NULL THEN
    SELECT * INTO _r FROM public.stock_adjustment_reasons r WHERE r.id=_reason_id AND r.tenant_id=_tenant AND r.is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'Motif d''ajustement inactif ou inconnu' USING ERRCODE='QG015'; END IF;
    IF (_r.direction='in' AND _quantity<0) OR (_r.direction='out' AND _quantity>0) THEN
      RAISE EXCEPTION 'Le motif « % » ne vaut que pour %',_r.label,CASE _r.direction WHEN 'in' THEN 'un excédent' ELSE 'un manquant' END USING ERRCODE='QG015'; END IF;
    _text:=_r.label||coalesce(' : '||_text,'');
  ELSIF coalesce(_s.adjustment_reason_from_list,false) AND NOT _scrap THEN
    RAISE EXCEPTION 'Choisissez le motif de l''ajustement dans la liste de la société' USING ERRCODE='QG015';
  END IF;
  IF coalesce(_s.adjustment_reason_required,true) AND _text IS NULL THEN
    RAISE EXCEPTION 'Motif de l''ajustement obligatoire' USING ERRCODE='QG015'; END IF;
  IF cardinality(_analytic_values)=0 THEN _analytic_values:=NULL; END IF;
  IF _analytic_values IS NOT NULL AND (SELECT count(DISTINCT v.axis_id) FROM public.analytic_values v JOIN public.analytic_axes a ON a.id=v.axis_id AND a.is_active
      WHERE v.id=ANY(_analytic_values) AND v.tenant_id=_tenant AND v.is_active AND coalesce(v.valid_from,_date)<=_date AND coalesce(v.valid_to,_date)>=_date)<>cardinality(_analytic_values) THEN
    RAISE EXCEPTION 'Section analytique inconnue, inactive à cette date, ou deux sections du même axe' USING ERRCODE='QG002'; END IF;
  PERFORM public.lock_inventory_scope(_tenant,ARRAY[_warehouse_id],ARRAY[_item_id]);
  _i:=public.stock_item_of_tenant(_tenant,_item_id,_warehouse_id);
  _cost:=CASE WHEN _quantity<0 OR coalesce(_unit_cost,0)<=0 THEN coalesce(_i.average_cost,0) ELSE _unit_cost END;
  INSERT INTO public.stock_movements(id,tenant_id,item_id,movement_type,quantity,unit_cost,warehouse_id,movement_date,
    reference_type,created_by,status,reason,reason_id,analytic_value_ids)
  VALUES(_id,_tenant,_item_id,'adjustment',_quantity,_cost,_warehouse_id,_date,'adjustment',auth.uid(),'posted',_text,_reason_id,_analytic_values);
  RETURN _id;
END $fn$;
CREATE FUNCTION qerp_module_internal.create_stock_adjustment_in_unit(_item_id uuid,_warehouse_id uuid,_quantity numeric,_unit_id uuid,_unit_cost numeric,_movement_date date,_reason text,
  _reason_id uuid DEFAULT NULL,_analytic_values uuid[] DEFAULT NULL) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
DECLARE _base numeric := qerp_module_internal.item_unit_to_base(_item_id, _unit_id, _quantity);
  _factor numeric := qerp_module_internal.item_unit_factor(_item_id, _unit_id); _result uuid;
BEGIN
  IF _factor <> 1 THEN PERFORM set_config('qerp.entry_unit', _item_id || '|' || _unit_id || '|' || _quantity, true); END IF;
  _result := qerp_module_internal.create_stock_adjustment(_item_id, _warehouse_id, _base,
    CASE WHEN _unit_cost IS NULL THEN NULL ELSE _unit_cost / _factor END, _movement_date, _reason, _reason_id, _analytic_values);
  PERFORM set_config('qerp.entry_unit', '', true);
  RETURN _result;
END $fn$;
CREATE FUNCTION public.create_stock_adjustment(_item_id uuid,_warehouse_id uuid,_quantity numeric,_unit_cost numeric,_movement_date date,_reason text,
  _reason_id uuid DEFAULT NULL,_analytic_values uuid[] DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.create_stock_adjustment($1,$2,$3,$4,$5,$6,$7,$8); END $fn$;
CREATE FUNCTION public.create_stock_adjustment_in_unit(_item_id uuid,_warehouse_id uuid,_quantity numeric,_unit_id uuid,_unit_cost numeric,_movement_date date,_reason text,
  _reason_id uuid DEFAULT NULL,_analytic_values uuid[] DEFAULT NULL) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $fn$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Inventory'); RETURN qerp_module_internal.create_stock_adjustment_in_unit($1,$2,$3,$4,$5,$6,$7,$8,$9); END $fn$;
REVOKE ALL ON FUNCTION qerp_module_internal.create_stock_adjustment(uuid,uuid,numeric,numeric,date,text,uuid,uuid[]),
  qerp_module_internal.create_stock_adjustment_in_unit(uuid,uuid,numeric,uuid,numeric,date,text,uuid,uuid[]) FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION public.create_stock_adjustment(uuid,uuid,numeric,numeric,date,text,uuid,uuid[]),
  public.create_stock_adjustment_in_unit(uuid,uuid,numeric,uuid,numeric,date,text,uuid,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_stock_adjustment(uuid,uuid,numeric,numeric,date,text,uuid,uuid[]),
  public.create_stock_adjustment_in_unit(uuid,uuid,numeric,uuid,numeric,date,text,uuid,uuid[]) TO authenticated;

-- ─── 3. Accès ───
DO $do$
DECLARE _t text; _on text;
BEGIN
  FOREACH _t IN ARRAY ARRAY['ap_price_variances','stock_adjustment_reasons'] LOOP
    _on:=CASE _t WHEN 'ap_price_variances' THEN '(SELECT public.company_module_active(''Inventory'')) OR (SELECT public.company_module_active(''AP''))'
      ELSE '(SELECT public.company_module_active(''Inventory''))' END;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',_t);
    EXECUTE format('CREATE POLICY "Lecture société" ON public.%I FOR SELECT TO authenticated USING (tenant_id=(SELECT public.get_user_tenant_id(auth.uid())))',_t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING (%s)',_t,_on);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (%s)',_t,_on);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING (%s) WITH CHECK (%s)',_t,_on,_on);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (%s)',_t,_on);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',_t);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated',_t);
  END LOOP;
END $do$;
-- Un motif se désactive, il ne se supprime pas.
GRANT INSERT,UPDATE ON public.stock_adjustment_reasons TO authenticated;
CREATE POLICY "Écriture habilitée" ON public.stock_adjustment_reasons FOR ALL TO authenticated
  USING (tenant_id=(SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(),'inventory.settings')))
  WITH CHECK (tenant_id=(SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(),'inventory.settings')));
SELECT public.install_tenant_isolation_triggers();
