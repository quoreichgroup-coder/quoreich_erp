-- V393 — Reprise des dettes fournisseurs à la date de la reprise des soldes du grand livre (coordination Achats / GL
-- C-1, décision du propriétaire du 20/12/2026 : « as SAP »).
-- SAP S/4HANA n'a qu'une date clé de migration par société, commune aux soldes du grand livre et aux postes ouverts
-- fournisseurs (« Define Settings for Legacy Data Transfer »). Ici : dès qu'une reprise des soldes existe (préparée ou
-- validée dont l'écriture est encore « posted », comme V362 et gl_opening_reference), un lot de reprise des dettes doit porter sa date, ou le lendemain
-- (premier jour de l'exercice, admis par la concordance V369). Sans reprise du grand livre, rien ne change.
-- Paramètre par société ap_general_settings.opening_date_from_gl (actif par défaut, droit ap.settings, V108).
-- Contrôle par déclencheur sur ap_opening_batches : il s'applique à tout chemin (nuage, API sur site).

ALTER TABLE public.ap_general_settings ADD COLUMN opening_date_from_gl boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN public.ap_general_settings.opening_date_from_gl IS
  'Reprise des dettes à la date de la reprise des soldes du grand livre (ou au lendemain) ; false = date libre';

CREATE FUNCTION public.guard_ap_opening_batch_gl_date() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE _ref date;
BEGIN
  IF NOT coalesce((SELECT s.opening_date_from_gl FROM public.ap_general_settings s WHERE s.tenant_id = NEW.tenant_id), true) THEN
    RETURN NEW;
  END IF;
  SELECT i.balance_date INTO _ref
    FROM public.gl_opening_imports i
   WHERE i.tenant_id = NEW.tenant_id
     AND (i.status = 'prepared' OR (i.status = 'validated'
          AND EXISTS (SELECT 1 FROM public.journal_entries e WHERE e.id = i.entry_id AND e.status = 'posted')))
   ORDER BY (i.status = 'validated') DESC, coalesce(i.validated_at, i.created_at) DESC
   LIMIT 1;
  IF _ref IS NOT NULL AND NEW.cutoff_date NOT IN (_ref, _ref + 1) THEN
    RAISE EXCEPTION 'Date de reprise % refusée : les soldes du grand livre sont repris au % (date admise : % ou %)',
      to_char(NEW.cutoff_date, 'DD/MM/YYYY'), to_char(_ref, 'DD/MM/YYYY'), to_char(_ref, 'DD/MM/YYYY'), to_char(_ref + 1, 'DD/MM/YYYY')
      USING ERRCODE = 'QG041';
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.guard_ap_opening_batch_gl_date() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_ap_opening_batch_gl_date BEFORE INSERT ON public.ap_opening_batches
  FOR EACH ROW EXECUTE FUNCTION public.guard_ap_opening_batch_gl_date();
