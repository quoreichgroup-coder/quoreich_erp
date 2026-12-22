-- V373 — Une structure de codification d'emplacements (object_kind 'warehouse_bin', V341 / V342) se fige aussi dès
-- qu'un emplacement l'utilise : avant, seule l'utilisation par un poste technique figeait masque, niveaux et objet,
-- si bien qu'un masque changé après coup laissait des emplacements hors structure.
DO $migration$
DECLARE _def text := pg_get_functiondef('public.guard_code_structure()'::regprocedure);
  _old text := $q$AND EXISTS (SELECT 1 FROM public.eam_functional_locations l WHERE l.tenant_id = OLD.tenant_id AND l.structure_id = OLD.id) THEN$q$;
  _new text := $q$AND (EXISTS (SELECT 1 FROM public.eam_functional_locations l WHERE l.tenant_id = OLD.tenant_id AND l.structure_id = OLD.id)
          OR EXISTS (SELECT 1 FROM public.warehouse_bins b WHERE b.tenant_id = OLD.tenant_id AND b.structure_id = OLD.id)) THEN$q$;
BEGIN
  IF position(_old IN _def) = 0 THEN RAISE EXCEPTION 'V373 : guard_code_structure ne correspond pas à la définition attendue'; END IF;
  EXECUTE replace(_def, _old, _new);
END $migration$;
