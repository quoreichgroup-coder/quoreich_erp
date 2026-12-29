-- V562 : Arrêts, lot B « quart, passation, approbation », première partie : droits, réglages et tables.

-- ───────────────────────────────────────────────────────────────────────────────
-- 1. Droits. L'opérateur soumet et accuse réception avec downtime.declare ; approuver et rouvrir sont à part.
-- ───────────────────────────────────────────────────────────────────────────────
INSERT INTO public.erp_permission_catalog(code,module,action,label) VALUES
  ('downtime.approve','downtime','approve','Approuver ou renvoyer un quart'),
  ('downtime.reopen','downtime','reopen','Rouvrir un quart approuvé');
INSERT INTO public.erp_system_role_permissions(role_code,permission_code) VALUES
  ('admin','downtime.approve'),('admin','downtime.reopen'),
  ('downtime_shift_lead','downtime.approve'),
  ('downtime_manager','downtime.approve'),('downtime_manager','downtime.reopen');
SELECT set_config('qerp.system_roles_seed','on',true);
INSERT INTO public.erp_role_permissions(role_id,permission_code)
SELECT r.id,p.permission_code FROM public.erp_roles r JOIN public.erp_system_role_permissions p ON p.role_code=r.code
 WHERE r.is_system AND p.permission_code IN ('downtime.approve','downtime.reopen')
ON CONFLICT DO NOTHING;
SELECT set_config('qerp.system_roles_seed','off',true);

-- ───────────────────────────────────────────────────────────────────────────────
-- 2. Règles de la société. Un écran qui ne les envoie pas les laisse inchangées.
-- ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.downtime_settings
  ADD COLUMN approval_second_person boolean NOT NULL DEFAULT true,
  ADD COLUMN approval_requires_proof boolean NOT NULL DEFAULT true,
  ADD COLUMN approval_requires_ack boolean NOT NULL DEFAULT false;

SELECT qerp_module_internal.patch_function('public.downtime_master(text,jsonb)'::regprocedure,v.old,v.new) FROM (VALUES
  ('coalesce(s.exclude_scheduled,true) AS exclude_scheduled,',
   'coalesce(s.exclude_scheduled,true) AS exclude_scheduled,coalesce(s.approval_second_person,true) AS approval_second_person,coalesce(s.approval_requires_proof,true) AS approval_requires_proof,coalesce(s.approval_requires_ack,false) AS approval_requires_ack,'),
  ('check_grace_minutes,exclude_scheduled,updated_by)','check_grace_minutes,exclude_scheduled,approval_second_person,approval_requires_proof,approval_requires_ack,updated_by)'),
  ('setting.exclude_scheduled,true),actor)',
   'setting.exclude_scheduled,true),coalesce((_data->>''approval_second_person'')::boolean,setting.approval_second_person,true),coalesce((_data->>''approval_requires_proof'')::boolean,setting.approval_requires_proof,true),coalesce((_data->>''approval_requires_ack'')::boolean,setting.approval_requires_ack,false),actor)'),
  ('exclude_scheduled=excluded.exclude_scheduled,',
   'exclude_scheduled=excluded.exclude_scheduled,approval_second_person=excluded.approval_second_person,approval_requires_proof=excluded.approval_requires_proof,approval_requires_ack=excluded.approval_requires_ack,')) v(old,new);

-- ───────────────────────────────────────────────────────────────────────────────
-- 3. Relevé d'un quart : une ligne, un jour, un quart. Il naît au premier geste ; avant, le quart est simplement « en cours ».
-- ───────────────────────────────────────────────────────────────────────────────
CREATE TABLE public.downtime_shift_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  line_id uuid NOT NULL,
  day date NOT NULL,
  shift_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','SUBMITTED','APPROVED','RETURNED')),
  notes text CHECK (length(notes)<=2000),
  submitted_by uuid, submitted_at timestamptz,
  -- L'accusé de l'équipe entrante est une marque à part : il ne vaut pas approbation.
  acknowledged_by uuid, acknowledged_at timestamptz, ack_note text CHECK (length(ack_note)<=500),
  approved_by uuid, approved_at timestamptz,
  return_reason text CHECK (length(return_reason)<=500),
  revision integer NOT NULL DEFAULT 0 CHECK (revision>=0), -- nombre d'approbations
  version integer NOT NULL DEFAULT 0 CHECK (version>=0),
  updated_by uuid NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id,id), CONSTRAINT downtime_shift_records_key UNIQUE (tenant_id,line_id,day,shift_id),
  CHECK ((submitted_by IS NULL)=(submitted_at IS NULL)), CHECK ((acknowledged_by IS NULL)=(acknowledged_at IS NULL)),
  CHECK ((status='APPROVED')=(approved_at IS NOT NULL) AND (approved_by IS NULL)=(approved_at IS NULL)),
  CHECK (status NOT IN ('SUBMITTED','APPROVED') OR submitted_at IS NOT NULL),
  CHECK ((status='RETURNED')=(return_reason IS NOT NULL)),
  FOREIGN KEY (tenant_id,line_id) REFERENCES public.downtime_lines(tenant_id,id),
  FOREIGN KEY (tenant_id,shift_id) REFERENCES public.downtime_shifts(tenant_id,id)
);
CREATE INDEX downtime_shift_records_day ON public.downtime_shift_records(tenant_id,day DESC);

-- Une photographie par approbation. Jamais modifiée : une réouverture suivie d'une approbation en ajoute une autre.
CREATE TABLE public.downtime_shift_revisions (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  record_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  approved_by uuid NOT NULL, approved_at timestamptz NOT NULL DEFAULT now(),
  snapshot jsonb NOT NULL,
  PRIMARY KEY (tenant_id,record_id,revision),
  FOREIGN KEY (tenant_id,record_id) REFERENCES public.downtime_shift_records(tenant_id,id) ON DELETE CASCADE
);

-- Faits tenus par une approbation en vigueur : ce qui s'est passé sur un point entre deux heures. Vidé à la réouverture.
CREATE TABLE public.downtime_shift_frozen (
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  record_id uuid NOT NULL,
  point_id uuid NOT NULL,
  from_at timestamptz NOT NULL,
  until_at timestamptz NOT NULL CHECK (until_at>from_at),
  facts jsonb NOT NULL,
  PRIMARY KEY (tenant_id,record_id,point_id),
  FOREIGN KEY (tenant_id,record_id) REFERENCES public.downtime_shift_records(tenant_id,id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id,point_id) REFERENCES public.downtime_points(tenant_id,id)
);
CREATE INDEX downtime_shift_frozen_point ON public.downtime_shift_frozen(tenant_id,point_id,until_at);

CREATE TABLE public.downtime_shift_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  record_id uuid NOT NULL, version integer NOT NULL,
  action text NOT NULL CHECK (action IN ('save_notes','submit','acknowledge','approve','return','reopen')),
  actor_id uuid NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(),
  reason text, notes text,
  UNIQUE (tenant_id,record_id,version),
  FOREIGN KEY (tenant_id,record_id) REFERENCES public.downtime_shift_records(tenant_id,id) ON DELETE CASCADE
);

DO $close$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['downtime_shift_records','downtime_shift_revisions','downtime_shift_frozen','downtime_shift_history'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated,service_role',t);
    EXECUTE format('CREATE POLICY company_module_read ON public.%I AS RESTRICTIVE FOR SELECT TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))',t);
    EXECUTE format('CREATE POLICY company_module_insert ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.company_module_active(''Downtime'')))',t);
    EXECUTE format('CREATE POLICY company_module_update ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.company_module_active(''Downtime''))) WITH CHECK ((SELECT public.company_module_active(''Downtime'')))',t);
    EXECUTE format('CREATE POLICY company_module_delete ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.company_module_active(''Downtime'')))',t);
  END LOOP;
END $close$;

-- Règle commune (V55) : contrôle de société sur les nouvelles clés étrangères.
SELECT public.install_tenant_isolation_triggers();
