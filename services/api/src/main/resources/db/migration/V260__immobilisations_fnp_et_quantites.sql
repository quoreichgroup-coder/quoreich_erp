-- Immobilisations depuis une facture fournisseur : réceptions avec FNP et lignes à plusieurs unités.
--
-- F1. Avec « FNP à la réception » (procurement_settings.grni_on_receipt), la réception passe DR achats (601) /
--     CR 408 et la facture solde le 408 (ap_invoice_lines.grni_cleared) : la classe 2 n'est débitée que de
--     l'écart prix. La création de l'immobilisation reclasse donc la part soldée du 408 : une écriture OD
--     DR compte d'immobilisation / CR achats (jeu de comptes du fournisseur), datée de la facture, avec la
--     ventilation analytique de la ligne. L'annulation de la création contre-passe cette écriture.
--     Un article stocké est refusé : sa réception est déjà entrée en stock (311).
-- F2. Une ligne de plusieurs unités peut donner une immobilisation par unité (choix de l'utilisateur, que l'écran
--     propose par défaut quand la quantité est un entier supérieur à 1 ; une ligne = une immobilisation sinon). Coût réparti à parts égales, l'arrondi sur la
--     dernière unité. L'annulation retire ensemble toutes les unités de la ligne.

ALTER TABLE public.assets
  ADD COLUMN source_unit_no integer,
  ADD COLUMN source_unit_count integer,
  ADD COLUMN source_reclass_entry_id uuid REFERENCES public.journal_entries(id);
UPDATE public.assets SET source_unit_no = 1, source_unit_count = 1 WHERE source_ap_invoice_line_id IS NOT NULL;
ALTER TABLE public.assets
  ADD CONSTRAINT assets_acquisition_unit CHECK (
    (source_ap_invoice_line_id IS NULL AND source_unit_no IS NULL AND source_unit_count IS NULL AND source_reclass_entry_id IS NULL)
    OR (source_ap_invoice_line_id IS NOT NULL AND source_unit_count >= 1 AND source_unit_no BETWEEN 1 AND source_unit_count)
  );
DROP INDEX public.assets_acquisition_one_per_line;
CREATE UNIQUE INDEX assets_acquisition_one_per_unit ON public.assets (source_ap_invoice_line_id, source_unit_no)
  WHERE source_ap_invoice_line_id IS NOT NULL;
CREATE INDEX assets_acquisition_reclass_entry ON public.assets (source_reclass_entry_id)
  WHERE source_reclass_entry_id IS NOT NULL;

-- Les données issues de la facture restent figées, unités et écriture de reclassement comprises.
CREATE OR REPLACE FUNCTION public.guard_asset_acquisition() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.source_ap_invoice_line_id IS NOT NULL AND current_user IN ('authenticated', 'anon', 'qerp_api') THEN
      RAISE EXCEPTION 'Utilisez l''annulation de la création depuis la facture pour conserver sa trace.' USING ERRCODE = 'QG025';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF (NEW.source_ap_invoice_line_id IS NOT NULL OR NEW.source_reclass_entry_id IS NOT NULL)
       AND current_user IN ('authenticated', 'anon', 'qerp_api') THEN
      RAISE EXCEPTION 'Utilisez la création depuis une facture fournisseur pour renseigner la source.' USING ERRCODE = 'QG025';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW.source_ap_invoice_line_id, NEW.source_ap_journal_entry_id, NEW.source_unit_no, NEW.source_unit_count, NEW.source_reclass_entry_id)
       IS DISTINCT FROM (OLD.source_ap_invoice_line_id, OLD.source_ap_journal_entry_id, OLD.source_unit_no, OLD.source_unit_count, OLD.source_reclass_entry_id)
     OR (OLD.source_ap_invoice_line_id IS NOT NULL
       AND (NEW.tenant_id, NEW.asset_code, NEW.name, NEW.category_id, NEW.acquisition_date, NEW.acquisition_cost, NEW.opening_accumulated, NEW.opening_date)
           IS DISTINCT FROM
           (OLD.tenant_id, OLD.asset_code, OLD.name, OLD.category_id, OLD.acquisition_date, OLD.acquisition_cost, OLD.opening_accumulated, OLD.opening_date)) THEN
    RAISE EXCEPTION 'Le code, le libellé, la catégorie, le coût et la date issus de la facture sont figés. Annulez la création pour corriger l''acquisition.' USING ERRCODE = 'QG025';
  END IF;
  IF OLD.source_ap_invoice_line_id IS NOT NULL AND NEW.in_service_date IS NOT NULL
     AND (NOT isfinite(NEW.in_service_date) OR NEW.in_service_date < NEW.acquisition_date) THEN
    RAISE EXCEPTION 'La mise en service doit être à la date d''acquisition ou après.' USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $$;

-- Candidats : la part soldée du 408 est admise ; le débit du compte d'immobilisation dans la pièce AP
-- doit toujours égaler la part non soldée de toutes les lignes de la facture sur ce compte (zéro compris).
DROP FUNCTION public.asset_acquisition_candidates(uuid, uuid);
CREATE FUNCTION public.asset_acquisition_candidates(_tenant uuid, _line uuid DEFAULT NULL)
RETURNS TABLE (
  line_id uuid, invoice_id uuid, invoice_number text, invoice_date date, supplier_name text, line_no integer,
  description text, quantity numeric, account_id uuid, account_code text, acquisition_cost numeric,
  currency text, journal_entry_id uuid, grni_cleared numeric, supplier_id uuid
)
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT l.id, i.id, i.invoice_number, i.invoice_date, s.name, l.line_no,
         l.description, l.quantity, g.id, g.code, l.net_amount, t.currency, j.id, l.grni_cleared, s.id
  FROM public.ap_invoice_lines l
  JOIN public.ap_invoices i ON i.id = l.invoice_id AND i.tenant_id = l.tenant_id
  JOIN public.tenants t ON t.id = i.tenant_id
  JOIN public.suppliers s ON s.id = i.supplier_id AND s.tenant_id = i.tenant_id
  JOIN public.gl_accounts g ON g.id = l.expense_account_id AND g.tenant_id = l.tenant_id
  JOIN public.journal_entries j ON j.id = i.journal_entry_id AND j.tenant_id = i.tenant_id
  WHERE l.tenant_id = _tenant AND (_line IS NULL OR l.id = _line)
    AND i.approval_status = 'approved' AND i.status IN ('approved', 'open', 'posted', 'partially_paid', 'paid', 'overdue')
    AND isfinite(i.invoice_date)
    AND l.net_amount > 0 AND l.grni_cleared >= 0 AND l.grni_cleared <= l.net_amount AND t.currency ~ '^[A-Z]{3}$'
    AND (i.currency IS NULL OR (i.exchange_rate > 0 AND l.fx_net_amount > 0 AND l.net_amount = round(l.fx_net_amount * i.exchange_rate, 2)))
    AND g.is_active AND NOT g.is_header AND g.code ~ '^2[0-7]'
    -- Un article stocké réceptionné avec FNP est déjà entré en stock : il ne devient pas une immobilisation.
    AND NOT (l.grni_cleared > 0 AND EXISTS (
      SELECT 1 FROM public.po_lines pl JOIN public.items it ON it.id = pl.item_id
      WHERE pl.id = l.po_line_id AND COALESCE(it.item_type, 'stock') = 'stock'
    ))
    AND j.source = 'ap_invoice' AND j.entry_date = i.invoice_date
    AND (j.status = 'posted' OR (j.status = 'consolidated' AND EXISTS (
      SELECT 1 FROM public.gl_transfer_links x JOIN public.journal_entries cj
        ON cj.id = x.consolidated_entry_id AND cj.tenant_id = x.tenant_id
      WHERE x.source_entry_id = j.id AND x.tenant_id = j.tenant_id
        AND x.reversal_entry_id IS NULL AND cj.status = 'posted'
    )))
    -- Le journal AP regroupe les lignes par compte et ventilation. Vérifier tout le débit
    -- du compte avant d'attribuer une partie de ce débit à la ligne choisie.
    AND COALESCE((
      SELECT sum(jl.debit)
      FROM public.journal_lines jl WHERE jl.entry_id = j.id AND jl.account_id = g.id AND jl.credit = 0
    ), 0) = COALESCE((
      SELECT sum(al.net_amount - al.grni_cleared)
      FROM public.ap_invoice_lines al WHERE al.invoice_id = i.id AND al.tenant_id = i.tenant_id AND al.expense_account_id = g.id
    ), 0)
    AND NOT EXISTS (
      SELECT 1 FROM public.journal_lines jl WHERE jl.entry_id = j.id AND jl.account_id = g.id AND jl.credit <> 0
    );
$$;

CREATE OR REPLACE FUNCTION public.list_asset_acquisition_sources_internal() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _tenant uuid := public.require_asset_acquisition_access();
BEGIN
  RETURN COALESCE((
    SELECT jsonb_agg(to_jsonb(src) - 'journal_entry_id' - 'supplier_id' ORDER BY src.invoice_date DESC, src.invoice_number, src.line_no, src.line_id)
    FROM public.asset_acquisition_candidates(_tenant) src
    WHERE NOT EXISTS (SELECT 1 FROM public.assets a WHERE a.source_ap_invoice_line_id = src.line_id)
  ), '[]'::jsonb);
END $$;

DROP FUNCTION public.create_asset_from_ap_line(uuid, uuid, date);
CREATE FUNCTION public.create_asset_from_ap_line(
  _line uuid, _category uuid, _in_service_date date DEFAULT NULL, _per_unit boolean DEFAULT false
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _tenant uuid := public.require_asset_acquisition_access();
  _src record;
  _entry uuid;
  _asset public.assets%ROWTYPE;
  _settings public.asset_categories%ROWTYPE;
  _service_date date;
  _whole boolean;
  _units integer;
  _unit_cost numeric;
  _reclass uuid;
  _purchases uuid;
  _existing jsonb;
  _created jsonb := '[]'::jsonb;
  _i integer;
BEGIN
  /* company_module_guard */ PERFORM public.require_company_module('FixedAssets');
  IF _line IS NULL THEN RAISE EXCEPTION 'Sélectionnez une ligne de facture.' USING ERRCODE = '22023'; END IF;
  -- Même verrou que la contre-passation et le transfert V165, avant toute vérification de la pièce.
  PERFORM pg_advisory_xact_lock(hashtextextended('qerp.gl_transfer:' || _tenant::text, 0));
  SELECT j.id INTO _entry FROM public.ap_invoice_lines l
  JOIN public.ap_invoices i ON i.id = l.invoice_id AND i.tenant_id = l.tenant_id AND i.approval_status = 'approved'
  JOIN public.journal_entries j ON j.id = i.journal_entry_id AND j.tenant_id = i.tenant_id
  WHERE l.tenant_id = _tenant AND l.id = _line FOR SHARE OF l, j;
  -- Un administrateur peut aussi mettre à jour le grand livre directement.
  PERFORM cj.id FROM public.gl_transfer_links x JOIN public.journal_entries cj
    ON cj.id = x.consolidated_entry_id AND cj.tenant_id = x.tenant_id
  WHERE x.source_entry_id = _entry AND x.tenant_id = _tenant FOR SHARE OF x, cj;
  IF EXISTS (
    SELECT 1 FROM public.ap_invoice_lines l JOIN public.po_lines pl ON pl.id = l.po_line_id
    JOIN public.items it ON it.id = pl.item_id
    WHERE l.id = _line AND l.tenant_id = _tenant AND l.grni_cleared > 0 AND COALESCE(it.item_type, 'stock') = 'stock'
  ) THEN
    RAISE EXCEPTION 'Article stocké : sa réception est déjà entrée en stock. Sortez-le du stock avant d''en faire une immobilisation.' USING ERRCODE = 'QG025';
  END IF;
  SELECT src.* INTO _src FROM public.asset_acquisition_candidates(_tenant, _line) src;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ligne de facture indisponible : vérifiez que son débit d''immobilisation est comptabilisé au grand livre.' USING ERRCODE = 'QG025';
  END IF;
  _service_date := COALESCE(_in_service_date, _src.invoice_date);
  IF NOT isfinite(_service_date) OR _service_date < _src.invoice_date THEN
    RAISE EXCEPTION 'La mise en service doit être à la date d''acquisition ou après.' USING ERRCODE = 'QG025';
  END IF;

  _whole := _src.quantity = trunc(_src.quantity) AND _src.quantity > 1;
  IF _per_unit AND NOT _whole THEN
    RAISE EXCEPTION 'Une immobilisation par unité exige une quantité entière supérieure à 1 (quantité : %).', _src.quantity USING ERRCODE = 'QG025';
  END IF;
  _units := CASE WHEN _per_unit THEN _src.quantity::integer ELSE 1 END;
  IF _units > 500 THEN
    RAISE EXCEPTION 'Au plus 500 immobilisations par ligne de facture.' USING ERRCODE = 'QG025';
  END IF;

  SELECT jsonb_agg(jsonb_build_object('id', a.id, 'asset_code', a.asset_code) ORDER BY a.source_unit_no) INTO _existing
  FROM public.assets a WHERE a.tenant_id = _tenant AND a.source_ap_invoice_line_id = _line;
  IF _existing IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.assets a WHERE a.tenant_id = _tenant AND a.source_ap_invoice_line_id = _line
        AND ((a.category_id, a.in_service_date) IS DISTINCT FROM (_category, _service_date) OR a.source_unit_count <> _units)
    ) THEN
      RAISE EXCEPTION 'Cette ligne est déjà utilisée par l''immobilisation %.', _existing->0->>'asset_code' USING ERRCODE = 'QG025';
    END IF;
    RETURN jsonb_build_object('id', _existing->0->>'id', 'asset_code', _existing->0->>'asset_code', 'assets', _existing);
  END IF;

  SELECT c.* INTO _settings FROM public.asset_categories c
  JOIN public.gl_accounts d ON d.id = c.gl_depreciation_account_id AND d.tenant_id = c.tenant_id
  JOIN public.gl_accounts e ON e.id = c.gl_expense_account_id AND e.tenant_id = c.tenant_id
  WHERE c.id = _category AND c.tenant_id = _tenant AND c.gl_asset_account_id = _src.account_id
    AND c.useful_life_years > 0 AND c.depreciation_method IN ('straight_line', 'declining_balance')
    AND d.is_active AND NOT d.is_header AND d.code ~ '^28'
    AND e.is_active AND NOT e.is_header AND e.code ~ '^68'
  FOR SHARE OF c;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Catégorie incompatible : utilisez le compte % et des paramètres d''amortissement valides.', _src.account_code USING ERRCODE = 'QG025';
  END IF;

  -- F1 : la réception a passé la part reçue en achats ; elle revient au compte d'immobilisation.
  IF _src.grni_cleared > 0 THEN
    _purchases := public.require_posting_account(_tenant, 'PURCHASES', public.supplier_account_set(_src.supplier_id));
    _reclass := public.post_two_line_entry_as(_tenant, _src.invoice_date, 'asset_acquisition',
      'Immobilisation de la facture ' || _src.invoice_number || ' ligne ' || _src.line_no || ' — reclassement de la réception',
      _src.account_id, _purchases, _src.grni_cleared, auth.uid(), public.line_effective_analytics('AP', _line));
  END IF;

  _unit_cost := round(_src.acquisition_cost / _units, 2);
  FOR _i IN 1.._units LOOP
    INSERT INTO public.assets (
      tenant_id, name, category_id, acquisition_date, in_service_date, acquisition_cost, created_by,
      source_ap_invoice_line_id, source_ap_journal_entry_id, source_unit_no, source_unit_count, source_reclass_entry_id
    ) VALUES (
      _tenant,
      CASE WHEN _units > 1 THEN _src.description || ' (' || _i || '/' || _units || ')' ELSE _src.description END,
      _settings.id, _src.invoice_date, _service_date,
      -- L'arrondi de la répartition va sur la dernière unité : la somme égale le montant de la ligne.
      CASE WHEN _i = _units THEN _src.acquisition_cost - _unit_cost * (_units - 1) ELSE _unit_cost END,
      auth.uid(), _line, _src.journal_entry_id, _i, _units, _reclass
    ) RETURNING * INTO _asset;
    INSERT INTO public.asset_acquisition_events (
      tenant_id, asset_id, asset_code, source_ap_invoice_line_id, source_ap_journal_entry_id, acquisition_cost, event_type, actor_id
    ) VALUES (_tenant, _asset.id, _asset.asset_code, _line, _src.journal_entry_id, _asset.acquisition_cost, 'created', auth.uid());
    _created := _created || jsonb_build_object('id', _asset.id, 'asset_code', _asset.asset_code);
  END LOOP;
  RETURN jsonb_build_object('id', _created->0->>'id', 'asset_code', _created->0->>'asset_code', 'assets', _created);
END $$;

CREATE OR REPLACE FUNCTION public.cancel_asset_acquisition(_asset uuid, _reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  _tenant uuid := public.require_asset_acquisition_access();
  _reason_text text := btrim(_reason, E' \t\r\n');
  _first public.assets%ROWTYPE;
  _row public.assets%ROWTYPE;
  _reclass uuid;
  _codes jsonb := '[]'::jsonb;
BEGIN
  /* company_module_guard */ PERFORM public.require_company_module('FixedAssets');
  IF _reason_text IS NULL OR _reason_text = '' THEN
    RAISE EXCEPTION 'Motif d''annulation obligatoire.' USING ERRCODE = '22023';
  END IF;
  SELECT a.* INTO _first FROM public.assets a
  WHERE a.id = _asset AND a.tenant_id = _tenant AND a.source_ap_invoice_line_id IS NOT NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Création depuis une facture introuvable dans la société courante.' USING ERRCODE = 'QG025';
  END IF;
  -- Les unités d'une même ligne partagent la source et le reclassement : elles s'annulent ensemble.
  PERFORM 1 FROM public.assets a
  WHERE a.tenant_id = _tenant AND a.source_ap_invoice_line_id = _first.source_ap_invoice_line_id FOR UPDATE;
  FOR _row IN
    SELECT a.* FROM public.assets a
    WHERE a.tenant_id = _tenant AND a.source_ap_invoice_line_id = _first.source_ap_invoice_line_id
    ORDER BY a.source_unit_no
  LOOP
    IF _row.status <> 'active' OR EXISTS (
      SELECT 1 FROM public.depreciation_entries d WHERE d.asset_id = _row.id
    ) OR EXISTS (
      SELECT 1 FROM public.asset_acquisition_events e WHERE e.asset_id = _row.id AND e.event_type = 'depreciated'
    ) OR EXISTS (
      SELECT 1 FROM public.asset_disposals d WHERE d.asset_id = _row.id
    ) OR EXISTS (
      SELECT 1 FROM public.inventory_equipment e WHERE e.asset_id = _row.id
    ) THEN
      RAISE EXCEPTION 'Annulation impossible : une dotation, une cession ou un équipement utilise l''immobilisation %.', _row.asset_code USING ERRCODE = 'QG025';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.document_attachments d
      WHERE d.tenant_id = _tenant AND d.doc_type = 'asset' AND d.doc_id = _row.id AND d.deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'Annulation impossible : retirez d''abord la pièce jointe de l''immobilisation %.', _row.asset_code USING ERRCODE = 'QG025';
    END IF;
    INSERT INTO public.asset_acquisition_events (
      tenant_id, asset_id, asset_code, source_ap_invoice_line_id, source_ap_journal_entry_id,
      acquisition_cost, event_type, reason, actor_id
    ) VALUES (
      _tenant, _row.id, _row.asset_code, _row.source_ap_invoice_line_id, _row.source_ap_journal_entry_id,
      _row.acquisition_cost, 'cancelled', _reason_text, auth.uid()
    );
    _reclass := COALESCE(_reclass, _row.source_reclass_entry_id);
    _codes := _codes || to_jsonb(_row.asset_code);
  END LOOP;
  DELETE FROM public.assets a WHERE a.tenant_id = _tenant AND a.source_ap_invoice_line_id = _first.source_ap_invoice_line_id;
  -- Après la suppression : le garde-fou du journal ne voit plus d'immobilisation liée.
  IF _reclass IS NOT NULL THEN
    PERFORM public.reverse_journal_entry(_reclass, CURRENT_DATE, 'Annulation de l''immobilisation : ' || _reason_text);
  END IF;
  RETURN jsonb_build_object('id', _first.id, 'asset_code', _first.asset_code, 'asset_codes', _codes);
END $$;

-- L'écriture de reclassement est protégée comme la pièce AP d'origine.
CREATE OR REPLACE FUNCTION public.guard_asset_acquisition_journal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.assets a
    WHERE (a.source_ap_journal_entry_id = OLD.id OR a.source_reclass_entry_id = OLD.id) AND a.tenant_id = OLD.tenant_id
  ) OR EXISTS (
    SELECT 1 FROM public.gl_transfer_links x JOIN public.assets a
      ON (a.source_ap_journal_entry_id = x.source_entry_id OR a.source_reclass_entry_id = x.source_entry_id) AND a.tenant_id = x.tenant_id
    WHERE x.consolidated_entry_id = OLD.id AND x.tenant_id = OLD.tenant_id
  ) THEN
    RAISE EXCEPTION 'Cette pièce est liée à une immobilisation. Annulez d''abord la création depuis la facture si elle est encore inutilisée.' USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER trg_asset_acquisition_journal ON public.journal_entries;
CREATE TRIGGER trg_asset_acquisition_journal
  BEFORE UPDATE OF status ON public.journal_entries
  FOR EACH ROW WHEN (OLD.status IN ('posted', 'pending') AND NEW.status IS DISTINCT FROM OLD.status)
  EXECUTE FUNCTION public.guard_asset_acquisition_journal();

CREATE OR REPLACE FUNCTION public.guard_asset_acquisition_transfer_reversal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.assets a
    WHERE (a.source_ap_journal_entry_id = NEW.source_entry_id OR a.source_reclass_entry_id = NEW.source_entry_id)
      AND a.tenant_id = NEW.tenant_id
  ) THEN
    RAISE EXCEPTION 'Cette pièce regroupée est liée à une immobilisation. Annulez d''abord la création depuis la facture si elle est encore inutilisée.' USING ERRCODE = 'QG025';
  END IF;
  RETURN NEW;
END $$;

REVOKE ALL ON FUNCTION public.asset_acquisition_candidates(uuid, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.create_asset_from_ap_line(uuid, uuid, date, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_asset_from_ap_line(uuid, uuid, date, boolean) TO authenticated;
-- Le reclassement suit le passage au grand livre du module Immobilisations (V162).
INSERT INTO public.gl_transfer_sources (source, module_code) VALUES ('asset_acquisition', 'ASSETS');
SELECT public.install_tenant_isolation_triggers();
NOTIFY pgrst, 'reload schema';
