-- V650 : douane par article dans le dossier d'import (audit-erp/82).
--
-- Un dossier n'avait qu'une catégorie TEC pour toutes ses marchandises, et le droit réel était réparti à la valeur : un article à 5 %
-- et un article à 20 % portaient le même droit. La catégorie se lit désormais ligne par ligne (choix sur la ligne, sinon article ou
-- catégorie d'article, sinon catégorie du dossier) et le droit de douane se répartit selon valeur en douane × taux de la ligne.
--
-- Deux corrections : les droits estimés sont enregistrés comme estimations, jamais répartis dans le stock ; la valeur en douane prend le
-- fret et l'assurance réels, ou estimés tant que le réel manque, jamais les deux.

CREATE TABLE public.import_file_line_customs (
  import_file_id uuid NOT NULL REFERENCES public.import_files(id) ON DELETE CASCADE,
  po_line_id uuid NOT NULL REFERENCES public.po_lines(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  tec_category numeric(5,2) NOT NULL CHECK (tec_category BETWEEN 0 AND 100),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (import_file_id, po_line_id)
);
CREATE INDEX import_file_line_customs_line ON public.import_file_line_customs(po_line_id);
CREATE INDEX import_file_line_customs_tenant ON public.import_file_line_customs(tenant_id);
COMMENT ON TABLE public.import_file_line_customs IS
  'Catégorie TEC choisie sur une ligne du dossier ; toutes les lignes y sont figées à la répartition des frais.';

ALTER TABLE public.import_file_line_customs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Lecture société" ON public.import_file_line_customs FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())));
CREATE POLICY "Saisie habilitée" ON public.import_file_line_customs FOR ALL TO authenticated
  USING (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'procurement.import')))
  WITH CHECK (tenant_id = (SELECT public.get_user_tenant_id(auth.uid())) AND (SELECT public.has_permission(auth.uid(), 'procurement.import')));
CREATE POLICY company_module_read ON public.import_file_line_customs AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.company_module_active('Procurement')));
CREATE POLICY company_module_insert ON public.import_file_line_customs AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.company_module_active('Procurement')));
CREATE POLICY company_module_update ON public.import_file_line_customs AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.company_module_active('Procurement'))) WITH CHECK ((SELECT public.company_module_active('Procurement')));
CREATE POLICY company_module_delete ON public.import_file_line_customs AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.company_module_active('Procurement')));
REVOKE ALL ON public.import_file_line_customs FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.import_file_line_customs TO authenticated;
CREATE TRIGGER trg_guard_import_file_line_customs BEFORE INSERT OR UPDATE OR DELETE ON public.import_file_line_customs
  FOR EACH ROW EXECUTE FUNCTION public.guard_import_file_children();

-- La ligne classée doit être une marchandise du dossier.
SELECT qerp_module_internal.patch_function('public.guard_import_file_children()'::regprocedure,
$a$  IF TG_TABLE_NAME = 'import_file_costs' AND TG_OP <> 'DELETE' THEN$a$,
$b$  IF TG_TABLE_NAME = 'import_file_line_customs' AND TG_OP <> 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM public.po_lines l JOIN public.import_file_orders o ON o.po_id = l.po_id
                    WHERE l.id = NEW.po_line_id AND o.import_file_id = NEW.import_file_id AND o.role = 'goods') THEN
      RAISE EXCEPTION 'Cette ligne n''est pas une marchandise du dossier %', _num USING ERRCODE = 'QG032';
    END IF;
    NEW.updated_by := auth.uid(); NEW.updated_at := now();
  END IF;
  IF TG_TABLE_NAME = 'import_file_costs' AND TG_OP <> 'DELETE' THEN$b$);

-- Estimation d'un frais : issue d'une règle de la société, ou du tarif douanier.
ALTER TABLE public.import_file_costs ADD COLUMN estimate_source text CHECK (estimate_source IN ('rule', 'tariff')),
  ADD CONSTRAINT import_file_costs_estimate_source CHECK (estimate_source IS NULL OR is_estimate);

-- Nouvelle base de répartition : le droit de douane de chaque ligne.
ALTER TABLE public.import_file_costs DROP CONSTRAINT import_file_costs_allocation_basis_check,
  ADD CONSTRAINT import_file_costs_allocation_basis_check CHECK (allocation_basis IN ('value', 'quantity', 'weight', 'volume', 'duty'));
ALTER TABLE public.landed_cost_types DROP CONSTRAINT landed_cost_types_allocation_basis_check,
  ADD CONSTRAINT landed_cost_types_allocation_basis_check CHECK (allocation_basis IN ('value', 'quantity', 'weight', 'volume', 'duty'));
UPDATE public.landed_cost_types SET allocation_basis = 'duty' WHERE category = 'customs_duty' AND allocation_basis = 'value';
SELECT qerp_module_internal.patch_function('public.import_file_defaults()'::regprocedure,
  $a$('DD', 'Droit de douane', 'customs_duty', 'value')$a$, $b$('DD', 'Droit de douane', 'customs_duty', 'duty')$b$);

-- Taux du droit de douane d'une catégorie dans un pays : celui de la société, sinon la référence. Vide = taux inconnu, jamais zéro.
CREATE FUNCTION public.customs_duty_rate(_country text, _tec numeric) RETURNS numeric
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  SELECT c.rate FROM public.customs_tariffs c
   WHERE c.country = upper(_country) AND c.code = 'DD' AND c.tec_category = _tec
     AND (c.tenant_id IS NULL OR c.tenant_id = public.get_user_tenant_id(auth.uid()))
   ORDER BY (c.tenant_id IS NULL) LIMIT 1
$$;

-- Marchandises du dossier, ligne par ligne : quantités reçues dès la première réception, commandées avant.
CREATE FUNCTION public.import_file_customs_lines(_file uuid)
RETURNS TABLE (po_line_id uuid, po_number text, item_id uuid, label text, quantity numeric, goods_value numeric, customs_value numeric,
               tec_category numeric, tec_source text, item_tec numeric, duty_rate numeric)
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  WITH f AS (
    SELECT * FROM public.import_files WHERE id = _file AND tenant_id = public.get_user_tenant_id(auth.uid())
  ), raw AS (
    SELECT l.id, po.po_number, l.line_seq, l.item_id, coalesce(i.name, l.description) AS label, l.unit_cost, l.quantity - l.quantity_closed AS ordered,
           r.quantity AS received, r.value AS received_value, coalesce(i.weight_kg, 0) AS weight_kg, coalesce(i.volume_m3, 0) AS volume_m3,
           lc.tec_category AS line_tec, CASE WHEN l.item_id IS NOT NULL THEN public.item_customs_tec(l.item_id) END AS item_tec,
           f.tec_category AS file_tec, f.destination_country, bool_or(r.quantity > 0) OVER () AS any_received
      FROM f JOIN public.import_file_orders o ON o.import_file_id = f.id AND o.role = 'goods'
      JOIN public.purchase_orders po ON po.id = o.po_id
      JOIN public.po_lines l ON l.po_id = o.po_id
      LEFT JOIN public.items i ON i.id = l.item_id
      LEFT JOIN public.import_file_line_customs lc ON lc.import_file_id = f.id AND lc.po_line_id = l.id
      LEFT JOIN LATERAL (SELECT sum(g.quantity_received) AS quantity, sum(round(g.quantity_received * l.unit_cost, 2)) AS value
                           FROM public.gr_lines g JOIN public.goods_receipts gr ON gr.id = g.gr_id AND gr.status = 'completed'
                          WHERE g.po_line_id = l.id) r ON true
  ), line AS (
    SELECT raw.*, CASE WHEN any_received THEN received ELSE ordered END AS qty,
           CASE WHEN any_received THEN received_value ELSE round(ordered * unit_cost, 2) END AS value FROM raw
  ), fee AS (
    -- Fret et assurance : le réel remplace l'estimation du même type, il ne s'y ajoute pas.
    SELECT c.cost_type_id, coalesce(c.allocation_basis, t.allocation_basis) AS basis, sum(c.amount) AS amount
      FROM public.import_file_costs c JOIN public.landed_cost_types t ON t.id = c.cost_type_id
     WHERE c.import_file_id = (SELECT id FROM f) AND t.category IN ('freight', 'insurance')
       AND NOT (c.is_estimate AND EXISTS (SELECT 1 FROM public.import_file_costs a
                                           WHERE a.import_file_id = c.import_file_id AND a.cost_type_id = c.cost_type_id AND NOT a.is_estimate))
     GROUP BY 1, 2
  ), weighted AS (
    SELECT l.id, e.cost_type_id, e.basis, e.amount, l.value,
           CASE e.basis WHEN 'quantity' THEN l.qty WHEN 'weight' THEN l.qty * l.weight_kg WHEN 'volume' THEN l.qty * l.volume_m3 ELSE l.value END AS w
      FROM line l CROSS JOIN fee e WHERE l.qty > 0
  ), spread AS (
    SELECT id, sum(share) AS amount FROM (
      SELECT id, amount * CASE WHEN sum(w) OVER p > 0 THEN w / sum(w) OVER p ELSE coalesce(value / nullif(sum(value) OVER p, 0), 0) END AS share
        FROM weighted WINDOW p AS (PARTITION BY cost_type_id, basis)) s GROUP BY id
  )
  SELECT l.id, l.po_number, l.item_id, l.label, l.qty, l.value, l.value + coalesce(s.amount, 0), t.tec,
         CASE WHEN l.line_tec IS NOT NULL THEN 'line' WHEN l.item_tec IS NOT NULL THEN 'item' WHEN l.file_tec IS NOT NULL THEN 'file' END,
         l.item_tec, CASE WHEN l.destination_country IS NOT NULL AND t.tec IS NOT NULL THEN public.customs_duty_rate(l.destination_country, t.tec) END
    FROM line l LEFT JOIN spread s ON s.id = l.id
    CROSS JOIN LATERAL (SELECT coalesce(l.line_tec, l.item_tec, l.file_tec) AS tec) t
   WHERE l.qty > 0
   ORDER BY l.po_number, l.line_seq
$$;

-- Tableau de douane du dossier : lignes, droits par catégorie comme sur la déclaration, et chaque donnée qui manque, nommée.
CREATE FUNCTION public.import_file_customs(_file uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path TO 'public' AS $$
  WITH f AS (SELECT id, destination_country FROM public.import_files WHERE id = _file AND tenant_id = public.get_user_tenant_id(auth.uid())),
  line AS (SELECT * FROM public.import_file_customs_lines(_file)),
  duty AS (
    SELECT g.tec, e.* FROM (SELECT tec_category AS tec, round(sum(customs_value)) AS cif FROM line WHERE tec_category IS NOT NULL GROUP BY 1) g
      CROSS JOIN f CROSS JOIN LATERAL public.customs_estimate(f.destination_country, g.tec, g.cif) WITH ORDINALITY AS e(code, label, base_amount, rate, amount, capitalize, is_validated, ord)
     WHERE f.destination_country IS NOT NULL
  ), tariffed AS (
    SELECT EXISTS (SELECT 1 FROM public.customs_tariffs c JOIN f ON c.country = f.destination_country
                    WHERE c.tenant_id IS NULL OR c.tenant_id = public.get_user_tenant_id(auth.uid())) AS yes
  ), gap AS (
    SELECT 1 AS n, 'no_country' AS code, NULL AS detail FROM f WHERE destination_country IS NULL
    UNION ALL SELECT 2, 'no_tariff', destination_country FROM f, tariffed WHERE destination_country IS NOT NULL AND NOT yes
    UNION ALL SELECT 3, 'unclassified', string_agg(label, ', ') FROM line WHERE tec_category IS NULL HAVING count(*) > 0
    UNION ALL SELECT 4, 'no_rate', string_agg(DISTINCT trim_scale(tec_category) || ' %', ', ') FROM line, f, tariffed
               WHERE yes AND destination_country IS NOT NULL AND tec_category IS NOT NULL AND duty_rate IS NULL HAVING count(*) > 0
  )
  SELECT jsonb_build_object('country', f.destination_country,
    'basis', CASE WHEN EXISTS (SELECT 1 FROM public.import_file_received_lines(_file)) THEN 'received' ELSE 'ordered' END,
    'customs_value', coalesce((SELECT round(sum(customs_value), 2) FROM line), 0),
    'lines', coalesce((SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object('customs_value', round(l.customs_value, 2))) FROM line l), '[]'::jsonb),
    'duties', coalesce((SELECT jsonb_agg(to_jsonb(d) - 'ord' ORDER BY d.tec, d.ord) FROM duty d), '[]'::jsonb),
    'gaps', coalesce((SELECT jsonb_agg(jsonb_build_object('code', code, 'detail', detail) ORDER BY n) FROM gap), '[]'::jsonb))
    FROM f
$$;

-- Vide = revenir à la catégorie de l'article.
CREATE FUNCTION public.set_import_line_customs(_file uuid, _po_line uuid, _tec numeric) RETURNS void
LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF public.has_permission(auth.uid(), 'procurement.import') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : gérer les dossiers d''importation' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.import_files WHERE id = _file AND tenant_id = public.get_user_tenant_id(auth.uid())) THEN
    RAISE EXCEPTION 'Dossier introuvable dans la société active' USING ERRCODE = 'QG032';
  END IF;
  IF _tec IS NULL THEN
    DELETE FROM public.import_file_line_customs WHERE import_file_id = _file AND po_line_id = _po_line;
  ELSE
    INSERT INTO public.import_file_line_customs(import_file_id, po_line_id, tenant_id, tec_category)
    VALUES (_file, _po_line, public.get_user_tenant_id(auth.uid()), _tec)
    ON CONFLICT (import_file_id, po_line_id) DO UPDATE SET tec_category = EXCLUDED.tec_category;
  END IF;
END $$;

-- Droits estimés du dossier, enregistrés comme estimations. Une règle de la société pour le même droit l'emporte, comme avant commande (V623).
CREATE FUNCTION public.estimate_import_duties(_file uuid) RETURNS integer
LANGUAGE plpgsql SET search_path TO 'public' AS $$
DECLARE _tenant uuid := public.get_user_tenant_id(auth.uid()); _n integer;
BEGIN
  IF public.has_permission(auth.uid(), 'procurement.import') IS NOT TRUE THEN
    RAISE EXCEPTION 'Droit insuffisant : gérer les dossiers d''importation' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.import_files WHERE id = _file AND tenant_id = _tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dossier introuvable dans la société active' USING ERRCODE = 'QG032'; END IF;
  DELETE FROM public.import_file_costs WHERE import_file_id = _file AND estimate_source = 'tariff';
  INSERT INTO public.import_file_costs(tenant_id, import_file_id, cost_type_id, description, amount, is_estimate, estimate_source)
  SELECT _tenant, _file, t.id, t.label || ' (estimation, taux ' || array_to_string(array_agg(DISTINCT trim_scale(d.rate) ORDER BY trim_scale(d.rate)), ' %, ') || ' %)', sum(d.amount), true, 'tariff'
    FROM jsonb_to_recordset(public.import_file_customs(_file) -> 'duties') AS d(code text, rate numeric, amount numeric, capitalize boolean)
    JOIN public.landed_cost_types t ON t.tenant_id = _tenant AND t.code = d.code AND t.is_active
   WHERE d.capitalize AND NOT EXISTS (SELECT 1 FROM public.import_file_costs c WHERE c.import_file_id = _file AND c.cost_type_id = t.id AND c.is_estimate)
   GROUP BY t.id, t.label HAVING sum(d.amount) > 0;
  GET DIAGNOSTICS _n = ROW_COUNT;
  RETURN _n;
END $$;

-- Appliquer les règles refait aussi les droits déjà estimés : le fret estimé change la valeur en douane.
SELECT qerp_module_internal.patch_function('public.apply_landed_cost_rules(uuid)'::regprocedure,
  $a$_value numeric; _n integer;$a$, $b$_value numeric; _n integer; _duties boolean;$b$);
SELECT qerp_module_internal.patch_function('public.apply_landed_cost_rules(uuid)'::regprocedure,
$a$  DELETE FROM public.import_file_costs WHERE import_file_id = _file AND is_estimate;
  INSERT INTO public.import_file_costs (tenant_id, import_file_id, cost_type_id, description, amount, is_estimate)$a$,
$b$  _duties := EXISTS (SELECT 1 FROM public.import_file_costs WHERE import_file_id = _file AND estimate_source = 'tariff');
  DELETE FROM public.import_file_costs WHERE import_file_id = _file AND is_estimate;
  INSERT INTO public.import_file_costs (tenant_id, import_file_id, cost_type_id, description, amount, is_estimate, estimate_source)$b$);
SELECT qerp_module_internal.patch_function('public.apply_landed_cost_rules(uuid)'::regprocedure,
  $a$WHEN 'percent' THEN round(_value * r.value / 100, 2) ELSE r.value END, true
$a$, $b$WHEN 'percent' THEN round(_value * r.value / 100, 2) ELSE r.value END, true, 'rule'
$b$);
SELECT qerp_module_internal.patch_function('public.apply_landed_cost_rules(uuid)'::regprocedure,
  $a$  GET DIAGNOSTICS _n = ROW_COUNT;
$a$, $b$  GET DIAGNOSTICS _n = ROW_COUNT;
  IF _duties THEN PERFORM public.estimate_import_duties(_file); END IF;
$b$);

-- Répartition : le droit suit la valeur en douane × le taux de la ligne. Aucun article classé, ou aucun taux connu : à la valeur, comme avant.
SELECT qerp_module_internal.patch_function('qerp_module_internal.allocate_import_costs(uuid,date)'::regprocedure,
$a$AS SELECT * FROM public.import_file_received_lines(_file);$a$,
$b$AS
    SELECT l.*, CASE WHEN c.duty_rate IS NOT NULL THEN coalesce(c.customs_value * c.duty_rate * l.value / nullif(c.goods_value, 0), 0) END AS duty
      FROM public.import_file_received_lines(_file) l JOIN public.gr_lines g ON g.id = l.gr_line_id
      LEFT JOIN public.import_file_customs_lines(_file) c ON c.po_line_id = g.po_line_id;$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.allocate_import_costs(uuid,date)'::regprocedure,
$a$    _basis := COALESCE(_c.allocation_basis, _c.type_basis);
$a$,
$b$    _basis := COALESCE(_c.allocation_basis, _c.type_basis);
    IF _basis = 'duty' THEN
      IF NOT EXISTS (SELECT 1 FROM _imp_lines WHERE duty IS NOT NULL) THEN _basis := 'value';
      ELSIF EXISTS (SELECT 1 FROM _imp_lines WHERE duty IS NULL AND value > 0) THEN
        RAISE EXCEPTION 'Frais « % » : catégorie douanière ou taux manquant pour %', _c.type_label,
          (SELECT string_agg(DISTINCT item_name, ', ') FROM _imp_lines WHERE duty IS NULL AND value > 0)
          USING ERRCODE = 'QG032', HINT = 'Choisissez la catégorie de ces articles dans l''onglet Frais, ou une autre base de répartition.';
      ELSIF NOT EXISTS (SELECT 1 FROM _imp_lines WHERE duty > 0) THEN _basis := 'value';
      END IF;
    END IF;
$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.allocate_import_costs(uuid,date)'::regprocedure,
  $a$WHEN 'value' THEN value WHEN 'quantity'$a$, $b$WHEN 'value' THEN value WHEN 'duty' THEN duty WHEN 'quantity'$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.allocate_import_costs(uuid,date)'::regprocedure,
  $a$WHEN 'value' THEN l.value WHEN 'quantity'$a$, $b$WHEN 'value' THEN l.value WHEN 'duty' THEN l.duty WHEN 'quantity'$b$);
SELECT qerp_module_internal.patch_function('qerp_module_internal.allocate_import_costs(uuid,date)'::regprocedure,
$a$  UPDATE public.import_files SET status = 'allocated',$a$,
$b$  -- La catégorie retenue est figée : reclasser un article plus tard ne change pas ce dossier.
  INSERT INTO public.import_file_line_customs(import_file_id, po_line_id, tenant_id, tec_category, updated_by)
  SELECT _file, c.po_line_id, _tenant, c.tec_category, auth.uid() FROM public.import_file_customs_lines(_file) c WHERE c.tec_category IS NOT NULL
  ON CONFLICT DO NOTHING;
  UPDATE public.import_files SET status = 'allocated',$b$);

-- Le coût rendu avant commande connaît la nouvelle base (une règle de la société peut porter sur le droit de douane).
SELECT qerp_module_internal.patch_function(p.oid::regprocedure,
  $a$CASE f.basis WHEN 'value' THEN l.value WHEN 'quantity'$a$,
  $b$CASE f.basis WHEN 'value' THEN l.value WHEN 'duty' THEN l.value * coalesce(public.customs_duty_rate(_dest, l.tec), 0) WHEN 'quantity'$b$)
  FROM pg_proc p WHERE p.pronamespace = 'qerp_module_internal'::regnamespace AND p.proname = 'landed_cost_estimate';

REVOKE ALL ON FUNCTION public.customs_duty_rate(text, numeric), public.import_file_customs_lines(uuid), public.import_file_customs(uuid),
  public.set_import_line_customs(uuid, uuid, numeric), public.estimate_import_duties(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.customs_duty_rate(text, numeric), public.import_file_customs_lines(uuid), public.import_file_customs(uuid),
  public.set_import_line_customs(uuid, uuid, numeric), public.estimate_import_duties(uuid) TO authenticated;

SELECT public.install_tenant_isolation_triggers();
