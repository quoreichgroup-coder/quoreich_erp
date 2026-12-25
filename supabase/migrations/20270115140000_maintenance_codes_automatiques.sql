-- V484 — Maintenance : codes des données de base attribués automatiquement.
--
-- Demande du propriétaire (25/12/2026) : « les codes doivent être générés en fonction de ce qu'on a paramétré, pas saisis ».
-- Le registre central (V340, Paramètres → Numérotation des pièces) porte déjà les avis, les ordres et les réclamations :
-- il porte maintenant aussi les plans, gammes, points de mesure, arrêts, stratégies, classes, caractéristiques, postes,
-- calendriers, équipes et cycles d'équipe. Préfixe, format et remise à zéro se règlent là, par société.
--
-- Un code transmis reste accepté (importation, reprise d'un autre système) : seul un code absent est attribué.

INSERT INTO public.numbering_document_types(code,module,label,default_prefix,default_format,default_reset,sort_order) VALUES
 ('eam_plan','Maintenance','Plan de maintenance','PM-','PM-#####','never',83),
 ('eam_task_list','Maintenance','Gamme de maintenance','GAM-','GAM-#####','never',84),
 ('eam_measuring_point','Maintenance','Point de mesure','PTM-','PTM-#####','never',85),
 ('eam_shutdown','Maintenance','Arrêt planifié','ARP-','ARP-YYYY-###','yearly',86),
 ('eam_strategy','Maintenance','Stratégie de maintenance','STR-','STR-###','never',87),
 ('eam_class','Maintenance','Classe d''équipement','CLA-','CLA-###','never',88),
 ('eam_characteristic','Maintenance','Caractéristique','CAR-','CAR-###','never',89),
 ('eam_work_center','Maintenance','Poste de travail','PTR-','PTR-###','never',90),
 ('eam_calendar','Maintenance','Calendrier','CAL-','CAL-###','never',91),
 ('eam_crew','Maintenance','Équipe','EQP-','EQP-###','never',92),
 ('eam_rotation','Maintenance','Cycle d''équipe','CYC-','CYC-###','never',93);

-- Complète une création sans code. Un code déjà pris (importé dans le même format) est passé.
CREATE FUNCTION qerp_module_internal.eam_with_code(_tenant uuid,_data jsonb,_type text,_table regclass) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE _code text; _taken boolean; _tries integer:=0;
BEGIN
  IF jsonb_typeof(_data) IS DISTINCT FROM 'object' OR nullif(_data->>'id','') IS NOT NULL OR nullif(btrim(_data->>'code'),'') IS NOT NULL THEN
    RETURN _data;
  END IF;
  LOOP
    _code:=public.next_document_number(_tenant,_type,CURRENT_DATE);
    IF _code !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$' THEN
      RAISE EXCEPTION 'Le format de numérotation donne le code « % » : lettres, chiffres, point, tiret et souligné seulement, 30 caractères au plus (Paramètres, Numérotation des pièces)',_code
        USING ERRCODE='QG050';
    END IF;
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE tenant_id=$1 AND upper(code)=upper($2))',_table) INTO _taken USING _tenant,_code;
    EXIT WHEN NOT _taken;
    _tries:=_tries+1;
    IF _tries>=1000 THEN RAISE EXCEPTION 'Aucun code libre dans la série : changez son format (Paramètres, Numérotation des pièces)' USING ERRCODE='QG050'; END IF;
  END LOOP;
  RETURN _data||jsonb_build_object('code',_code);
END $$;

-- Chaque création passe d'abord par l'attribution du code ; les fonctions d'enregistrement ne changent pas.
DO $do$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('save_plan','eam_plan','eam_maintenance_plans'),('save_task_list','eam_task_list','eam_task_lists'),
    ('save_measuring_point','eam_measuring_point','eam_measuring_points'),('save_shutdown','eam_shutdown','eam_shutdowns'),
    ('save_strategy','eam_strategy','eam_strategies'),('save_class','eam_class','eam_classes'),
    ('save_characteristic','eam_characteristic','eam_characteristics'),('save_work_center','eam_work_center','eam_work_centers'),
    ('save_calendar','eam_calendar','eam_calendars'),('save_crew','eam_crew','eam_crews'),
    ('save_rotation','eam_rotation','eam_rotation_patterns')) v(action,type,tab) LOOP
    EXECUTE format('CREATE FUNCTION qerp_module_internal.eam_coded_%s(_tenant uuid,_data jsonb) RETURNS jsonb LANGUAGE sql SET search_path=pg_catalog,public AS '
      '$f$ SELECT qerp_module_internal.eam_%s(_tenant,qerp_module_internal.eam_with_code(_tenant,_data,%L,%L::regclass)) $f$',
      r.action,r.action,r.type,'public.'||r.tab);
    UPDATE qerp_module_internal.eam_handlers SET handler='eam_coded_'||r.action WHERE action=r.action AND handler='eam_'||r.action;
    IF NOT FOUND THEN RAISE EXCEPTION 'Action % introuvable au registre',r.action; END IF;
  END LOOP;
END $do$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA qerp_module_internal FROM PUBLIC,anon,authenticated,service_role;
