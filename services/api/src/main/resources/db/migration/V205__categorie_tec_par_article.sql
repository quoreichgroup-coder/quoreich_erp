-- V205 — catégorie TEC (tarif extérieur commun UEMOA / CEDEAO) portée par l'article ou sa catégorie (audit 35 §3.6).
-- Le dossier d'import n'a plus à être classé à la main : à son ouverture, la catégorie est reprise des articles de la
-- commande quand ils en ont une seule ; sinon le dossier montre la répartition par catégorie et l'acheteur choisit.
-- Aucun taux n'est codé ici : la catégorie est une donnée de l'article, les taux restent dans customs_tariffs (V129).

ALTER TABLE public.inventory_categories ADD COLUMN customs_tec numeric(5,2)
  CONSTRAINT inventory_categories_customs_tec_check CHECK (customs_tec >= 0 AND customs_tec <= 100);
ALTER TABLE public.items ADD COLUMN customs_tec numeric(5,2)
  CONSTRAINT items_customs_tec_check CHECK (customs_tec >= 0 AND customs_tec <= 100);
COMMENT ON COLUMN public.items.customs_tec IS 'Catégorie TEC de l''article ; vide = celle de sa catégorie.';

-- Catégorie TEC d'un article : la sienne, sinon celle de sa catégorie (lecture sous RLS).
CREATE FUNCTION public.item_customs_tec(_item uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT coalesce(i.customs_tec, c.customs_tec)
    FROM public.items i LEFT JOIN public.inventory_categories c ON c.id = i.category_id AND c.tenant_id = i.tenant_id
   WHERE i.id = _item
$$;

-- Répartition des lignes marchandises d'un dossier par catégorie TEC (NULL = article non classé ou ligne libre).
CREATE FUNCTION public.import_file_tec_suggestion(_file uuid)
RETURNS TABLE (tec_category numeric, goods_value numeric, line_count integer)
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN l.item_id IS NULL THEN NULL ELSE public.item_customs_tec(l.item_id) END,
         round(sum(l.quantity * l.unit_cost), 2), count(*)::int
    FROM public.import_file_orders o
    JOIN public.po_lines l ON l.po_id = o.po_id
   WHERE o.import_file_id = _file AND coalesce(o.role, 'goods') = 'goods'
   GROUP BY 1
   ORDER BY 2 DESC NULLS LAST
$$;

-- Catégorie unique d'une commande : renseignée seulement si toutes ses lignes ont la même catégorie connue.
CREATE FUNCTION public.po_customs_tec(_po uuid) RETURNS numeric
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT CASE WHEN count(*) > 0 AND count(t.tec) = count(*) AND count(DISTINCT t.tec) = 1 THEN min(t.tec) END
    FROM (SELECT CASE WHEN l.item_id IS NULL THEN NULL ELSE public.item_customs_tec(l.item_id) END AS tec
            FROM public.po_lines l WHERE l.po_id = _po) t
$$;

REVOKE ALL ON FUNCTION public.item_customs_tec(uuid), public.import_file_tec_suggestion(uuid), public.po_customs_tec(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.item_customs_tec(uuid), public.import_file_tec_suggestion(uuid), public.po_customs_tec(uuid) TO authenticated;

-- Classement par l'acheteur (Paramètres → Achats internationaux) : droit procurement.settings, ligne de sa société.
CREATE FUNCTION qerp_module_internal.set_customs_tec(_kind text, _id uuid, _tec numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid());
BEGIN
  IF _tenant IS NULL OR NOT public.has_permission(auth.uid(), 'procurement.settings') THEN
    RAISE EXCEPTION 'Droit « procurement.settings » requis pour classer les articles en douane' USING ERRCODE = '42501';
  END IF;
  IF _tec IS NOT NULL AND (_tec < 0 OR _tec > 100) THEN
    RAISE EXCEPTION 'Catégorie TEC invalide : % %%', _tec USING ERRCODE = 'QG033';
  END IF;
  IF _kind = 'item' THEN
    UPDATE public.items SET customs_tec = _tec WHERE id = _id AND tenant_id = _tenant;
  ELSIF _kind = 'category' THEN
    UPDATE public.inventory_categories SET customs_tec = _tec WHERE id = _id AND tenant_id = _tenant;
  ELSE
    RAISE EXCEPTION 'Type inconnu : % (item ou category)', _kind USING ERRCODE = '22023';
  END IF;
  IF NOT FOUND THEN RAISE EXCEPTION 'Article ou catégorie introuvable dans la société active' USING ERRCODE = 'QG033'; END IF;
END $$;
REVOKE ALL ON FUNCTION qerp_module_internal.set_customs_tec(text, uuid, numeric) FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.set_customs_tec(_kind text, _id uuid, _tec numeric) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN /* company_module_guard */ PERFORM public.require_company_module('Procurement'); PERFORM qerp_module_internal.set_customs_tec(_kind, _id, _tec); END;
$$;
REVOKE ALL ON FUNCTION public.set_customs_tec(text, uuid, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_customs_tec(text, uuid, numeric) TO authenticated;

-- Ouverture du dossier (approbation ou bouton) : catégorie TEC reprise de la commande quand elle est unique.
CREATE OR REPLACE FUNCTION public.open_import_file_for_po(_p public.purchase_orders) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE _id uuid; _s public.suppliers%ROWTYPE;
BEGIN
  SELECT * INTO _s FROM public.suppliers WHERE id = _p.supplier_id AND tenant_id = _p.tenant_id;
  INSERT INTO public.import_files (tenant_id, supplier_id, forwarder_id, transport_mode, incoterm, eta,
                                   origin_country, destination_country, tec_category, created_by)
  VALUES (_p.tenant_id, _p.supplier_id,
          (SELECT f.id FROM public.suppliers f WHERE f.id = _s.default_forwarder_id AND f.tenant_id = _p.tenant_id),
          _s.default_transport_mode, coalesce(_p.incoterm, _s.default_incoterm), _p.expected_date,
          CASE WHEN _s.country ~ '^[A-Z]{2}$' THEN _s.country END,
          (SELECT i.home_country FROM public.import_settings i WHERE i.tenant_id = _p.tenant_id),
          public.po_customs_tec(_p.id),
          coalesce(auth.uid(), _p.created_by))
  RETURNING id INTO _id;
  INSERT INTO public.import_file_orders (tenant_id, import_file_id, po_id) VALUES (_p.tenant_id, _id, _p.id);
  RETURN _id;
END $$;
REVOKE ALL ON FUNCTION public.open_import_file_for_po(public.purchase_orders) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_import_file_from_po(_po uuid) RETURNS uuid
LANGUAGE plpgsql SET search_path TO 'public' AS $function$
DECLARE _p public.purchase_orders%ROWTYPE; _s public.suppliers%ROWTYPE; _id uuid;
BEGIN
  SELECT * INTO _p FROM public.purchase_orders WHERE id = _po AND tenant_id = public.get_user_tenant_id(auth.uid());
  IF NOT FOUND THEN RAISE EXCEPTION 'Commande introuvable dans la société active' USING ERRCODE = 'QG033'; END IF;
  IF EXISTS (SELECT 1 FROM public.import_file_orders WHERE po_id = _po) THEN
    RAISE EXCEPTION 'La commande % appartient déjà à un dossier d''importation', _p.po_number USING ERRCODE = 'QG033';
  END IF;
  SELECT * INTO _s FROM public.suppliers WHERE id = _p.supplier_id AND tenant_id = _p.tenant_id;
  INSERT INTO public.import_files (tenant_id, supplier_id, forwarder_id, transport_mode, incoterm, eta,
                                   origin_country, destination_country, tec_category, created_by)
  VALUES (_p.tenant_id, _p.supplier_id,
          (SELECT f.id FROM public.suppliers f WHERE f.id = _s.default_forwarder_id AND f.tenant_id = _p.tenant_id),
          _s.default_transport_mode, coalesce(_p.incoterm, _s.default_incoterm), _p.expected_date,
          CASE WHEN _s.country ~ '^[A-Z]{2}$' THEN _s.country END,
          (SELECT i.home_country FROM public.import_settings i WHERE i.tenant_id = _p.tenant_id),
          public.po_customs_tec(_p.id),
          auth.uid())
  RETURNING id INTO _id;
  INSERT INTO public.import_file_orders (tenant_id, import_file_id, po_id) VALUES (_p.tenant_id, _id, _p.id);
  RETURN _id;
END $function$;
