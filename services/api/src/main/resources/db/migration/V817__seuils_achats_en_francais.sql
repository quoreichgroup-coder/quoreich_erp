-- V817 : niveaux d'approbation des achats proposés en français (la base les créait en anglais).
-- Une société existante garde tout libellé qu'elle a changé : seules les valeurs d'origine sont traduites.
CREATE OR REPLACE FUNCTION public.seed_procurement_defaults()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  INSERT INTO public.procurement_settings (tenant_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
  INSERT INTO public.procurement_approval_thresholds (tenant_id, doc_type, level, max_amount, approver, sla_hours) VALUES
    (NEW.id, 'PR', 'L1 — Responsable', 2000000, 'Responsable de service', 24),
    (NEW.id, 'PR', 'L2 — Direction', 10000000, 'Direction des achats', 48),
    (NEW.id, 'PR', 'L3 — Direction financière', NULL, 'Direction financière', 72),
    (NEW.id, 'PO', 'L1 — Acheteur', 5000000, 'Acheteur principal', 24),
    (NEW.id, 'PO', 'L2 — Responsable achats', 25000000, 'Responsable des achats', 48),
    (NEW.id, 'PO', 'L3 — Direction financière', NULL, 'Direction financière', 72)
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END; $function$;

UPDATE public.procurement_approval_thresholds t SET level = d.niveau, approver = d.approbateur
  FROM (VALUES
    ('PR', 'L1 — Manager', 'Department Manager', 'L1 — Responsable', 'Responsable de service'),
    ('PR', 'L2 — Director', 'Procurement Director', 'L2 — Direction', 'Direction des achats'),
    ('PR', 'L3 — CFO', 'CFO', 'L3 — Direction financière', 'Direction financière'),
    ('PO', 'L1 — Buyer', 'Senior Buyer', 'L1 — Acheteur', 'Acheteur principal'),
    ('PO', 'L2 — Procurement Mgr', 'Procurement Manager', 'L2 — Responsable achats', 'Responsable des achats'),
    ('PO', 'L3 — CFO', 'CFO', 'L3 — Direction financière', 'Direction financière')) AS d(doc, ancien, ancien_approbateur, niveau, approbateur)
 WHERE t.doc_type = d.doc AND t.level = d.ancien AND t.approver = d.ancien_approbateur;
