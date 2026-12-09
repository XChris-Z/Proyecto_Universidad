-- ==============================================================================
-- PLATAFORMA INSTITUCIONAL DE SEGUIMIENTO DE PETICIONES — UNITRÓPICO
-- Esquema SQL consolidado de referencia (PostgreSQL 15+ / Supabase)
-- ==============================================================================
-- Script idempotente para recrear desde cero las tablas principales,
-- relaciones, restricciones, índices, funciones PL/pgSQL, triggers,
-- políticas RLS y buckets de Storage del proyecto.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. EXTENSIONES REQUERIDAS
-- ------------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ------------------------------------------------------------------------------
-- 2. NÚCLEO RBAC, USUARIOS, PERFILES Y CATÁLOGO DE DEPENDENCIAS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.permissions (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL CHECK (category IN ('Consulta', 'Operación', 'Gestión', 'Configuración', 'Seguridad')),
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.roles (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  level INTEGER NOT NULL,
  level_name TEXT NOT NULL,
  description TEXT,
  color TEXT NOT NULL DEFAULT '#0284c7',
  is_protected BOOLEAN DEFAULT false,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.role_permissions (
  role_id TEXT REFERENCES public.roles(id) ON DELETE CASCADE,
  permission_id TEXT REFERENCES public.permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS public.dependencias_legacy (
  id TEXT PRIMARY KEY,
  codigo TEXT UNIQUE NOT NULL,
  nombre TEXT NOT NULL,
  nivel TEXT NOT NULL,
  jefe TEXT NOT NULL,
  jefe_cargo TEXT NOT NULL,
  correo TEXT NOT NULL,
  ext TEXT,
  color TEXT NOT NULL DEFAULT '#00594E',
  competencias TEXT,
  archivos_activos INTEGER DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.dependencias (
  id BIGSERIAL PRIMARY KEY,
  macro_unidad TEXT NOT NULL,
  subgrupo TEXT,
  nombre TEXT NOT NULL,
  correo TEXT,
  correo_bloqueado BOOLEAN NOT NULL DEFAULT true,
  activo BOOLEAN NOT NULL DEFAULT true,
  orden INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role_title TEXT NOT NULL,
  role_id TEXT REFERENCES public.roles(id),
  dependencia_id TEXT,
  email TEXT UNIQUE NOT NULL,
  initials VARCHAR(4) NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT '#00594E',
  is_active BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  permission_id TEXT NOT NULL REFERENCES public.permissions(id) ON DELETE CASCADE,
  is_granted BOOLEAN DEFAULT true,
  granted_by TEXT REFERENCES public.users(id),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now(),
  CONSTRAINT unique_user_permission UNIQUE (user_id, permission_id)
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'funcionario' CHECK (role IN ('admin', 'funcionario')),
  avatar_url TEXT,
  is_provisional_password BOOLEAN DEFAULT true,
  phone TEXT,
  cargo TEXT,
  google_calendar_connected BOOLEAN DEFAULT false,
  google_access_token TEXT,
  google_refresh_token TEXT,
  google_calendar_id TEXT DEFAULT 'primary',
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE OR REPLACE VIEW public.perfiles AS
SELECT * FROM public.profiles;

CREATE TABLE IF NOT EXISTS public.oficinas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo TEXT UNIQUE NOT NULL,
  nombre TEXT UNIQUE NOT NULL,
  email_institucional TEXT NOT NULL,
  titular_cargo TEXT,
  activo BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 3. MÓDULO PRINCIPAL: SEGUIMIENTO DE PETICIONES, SUBCARPETAS Y PORTAL
-- ------------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.radicado_peticion_seq START 1;

CREATE TABLE IF NOT EXISTS public.peticiones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  numero_radicado TEXT UNIQUE NOT NULL,
  asunto TEXT NOT NULL,
  descripcion TEXT,
  solicitante_nombre TEXT NOT NULL,
  solicitante_email TEXT,
  solicitante_tipo TEXT DEFAULT 'Ciudadano',
  categoria TEXT DEFAULT 'Petición General',
  clasificacion_peticion TEXT,
  prioridad VARCHAR(10) DEFAULT 'Media' CHECK (prioridad IN ('Alta', 'Media', 'Baja')),
  estado TEXT DEFAULT 'En Trámite' CHECK (
    estado IS NULL OR estado IN (
      'En Trámite', 'en_tramite', 'Pendiente', 'pendiente',
      'Revisión', 'revision',
      'Respondida', 'respondida', 'Resuelta', 'resuelta',
      'Finalizada', 'finalizada', 'Completada', 'completada',
      'Cerrada', 'cerrada', 'Archivada', 'archivada',
      'Vencida', 'vencida'
    )
  ),
  fecha_radicacion DATE DEFAULT CURRENT_DATE,
  fecha_limite_entrega DATE NOT NULL,
  fecha_limite_responsable DATE NOT NULL,
  storage_folder_path TEXT NOT NULL,
  instrucciones_anexos TEXT,
  pin_acceso TEXT,
  drive_folder_id TEXT,
  drive_folder_url TEXT,
  respuesta_mensaje TEXT,
  respuesta_funcionario TEXT,
  respuesta_fecha_envio TIMESTAMPTZ,
  respuesta_expira_at TIMESTAMPTZ,
  respuesta_pin_solicitante TEXT,
  respuesta_archivos_incluidos JSONB DEFAULT '[]'::jsonb,
  respuesta_drive_url TEXT,
  fecha_respuesta TIMESTAMPTZ,
  respuesta_oficial BOOLEAN DEFAULT false,
  respondida BOOLEAN DEFAULT false,
  creado_por TEXT REFERENCES public.users(id),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.peticion_subcarpetas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  peticion_id UUID NOT NULL REFERENCES public.peticiones(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  descripcion TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.peticion_responsables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  peticion_id UUID NOT NULL REFERENCES public.peticiones(id) ON DELETE CASCADE,
  oficina_id UUID NOT NULL REFERENCES public.oficinas(id) ON DELETE RESTRICT,
  subcarpeta_id UUID REFERENCES public.peticion_subcarpetas(id) ON DELETE CASCADE,
  codigo_acceso TEXT UNIQUE NOT NULL,
  fecha_expiracion_codigo TIMESTAMPTZ NOT NULL,
  storage_subfolder_path TEXT NOT NULL,
  estado_entrega VARCHAR(20) DEFAULT 'Pendiente' CHECK (estado_entrega IN ('Pendiente', 'Entregado', 'Extemporáneo')),
  fecha_entrega TIMESTAMPTZ,
  observaciones TEXT,
  observaciones_entrega TEXT,
  email_enviado_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.peticion_anexos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  peticion_id UUID NOT NULL REFERENCES public.peticiones(id) ON DELETE CASCADE,
  peticion_responsable_id UUID REFERENCES public.peticion_responsables(id) ON DELETE SET NULL,
  subcarpeta_id UUID REFERENCES public.peticion_subcarpetas(id) ON DELETE SET NULL,
  nombre_archivo TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  tamano_bytes BIGINT,
  mime_type TEXT,
  subido_por_email TEXT NOT NULL,
  es_anexo_oficina BOOLEAN DEFAULT true,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Tablas históricas de soporte para documentos y respuestas
CREATE TABLE IF NOT EXISTS public.documents (
  id TEXT PRIMARY KEY DEFAULT ('doc-' || substring(gen_random_uuid()::text, 1, 8)),
  radicado TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  origin_right TEXT,
  applicant TEXT NOT NULL,
  applicant_type TEXT,
  sla_days INTEGER NOT NULL DEFAULT 15,
  file_name TEXT,
  format VARCHAR(10) DEFAULT 'pdf',
  size VARCHAR(20),
  upload_date DATE NOT NULL DEFAULT CURRENT_DATE,
  due_date DATE NOT NULL,
  responsible_id TEXT REFERENCES public.users(id),
  priority VARCHAR(10) NOT NULL CHECK (priority IN ('Alta', 'Media', 'Baja')),
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'En Trámite',
  response_status VARCHAR(20) NOT NULL DEFAULT 'pendiente' CHECK (response_status IN ('pendiente', 'respondida')),
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.document_responses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id TEXT REFERENCES public.documents(id) ON DELETE CASCADE,
  radicado TEXT UNIQUE NOT NULL,
  date DATE NOT NULL DEFAULT CURRENT_DATE,
  subject TEXT NOT NULL,
  template_title TEXT,
  decision TEXT NOT NULL,
  content TEXT NOT NULL,
  responded_by TEXT REFERENCES public.users(id),
  signed_name TEXT NOT NULL,
  signed_role TEXT NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 4. MÓDULOS ADMINISTRATIVOS COMPLEMENTARIOS
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.colegiados_normas (
  id TEXT PRIMARY KEY,
  organo TEXT NOT NULL,
  organo_code VARCHAR(20) NOT NULL CHECK (organo_code IN ('csu', 'ca', 'rectoria', 'electoral')),
  tipo TEXT NOT NULL,
  numero TEXT NOT NULL,
  year TEXT NOT NULL,
  fecha DATE NOT NULL,
  titulo TEXT NOT NULL,
  descriptor TEXT,
  vigencia TEXT DEFAULT 'vigente',
  resumen TEXT,
  signatarios TEXT,
  file_download TEXT,
  anio INTEGER,
  cuerpo_colegiado TEXT,
  tipo_acto TEXT,
  numero_acto TEXT,
  fecha_expedicion DATE,
  fecha_fin_vigencia DATE,
  asunto TEXT,
  observaciones TEXT,
  archivo_url TEXT,
  archivo_nombre TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.miembros_consejo (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cuerpo_colegiado TEXT NOT NULL,
  nombre_completo TEXT NOT NULL,
  cargo_calidad TEXT NOT NULL,
  calidad_participacion TEXT NOT NULL DEFAULT 'Principal' CHECK (calidad_participacion IN ('Permanente', 'Principal', 'Suplente')),
  correo TEXT,
  foto_url TEXT,
  fecha_inicio DATE NOT NULL,
  fecha_fin DATE NOT NULL,
  estado TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'inactivo', 'archivado')),
  acta_inicio_url TEXT,
  acta_inicio_nombre TEXT,
  razon_cambio TEXT,
  acta_cambio_url TEXT,
  acta_cambio_nombre TEXT,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.juridicos_casos (
  id TEXT PRIMARY KEY,
  categoria TEXT NOT NULL,
  titulo TEXT NOT NULL,
  mandato_ley TEXT,
  organo_competente TEXT,
  justificacion TEXT,
  estado TEXT DEFAULT 'En Formulación',
  expediente TEXT,
  despacho TEXT,
  observaciones TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.juridico_carpetas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  categoria_raiz TEXT NOT NULL CHECK (categoria_raiz IN ('conceptos_internos', 'conceptos_externos', 'litigios_judiciales', 'auditoria_entes_control')),
  parent_id UUID REFERENCES public.juridico_carpetas(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  tema TEXT,
  anio INTEGER,
  descripcion TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.juridico_documentos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  categoria_raiz TEXT NOT NULL CHECK (categoria_raiz IN ('conceptos_internos', 'conceptos_externos', 'litigios_judiciales', 'auditoria_entes_control')),
  carpeta_id UUID REFERENCES public.juridico_carpetas(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  tema TEXT,
  anio INTEGER NOT NULL DEFAULT EXTRACT(YEAR FROM now())::INT,
  palabras_clave TEXT,
  descripcion TEXT,
  archivo_url TEXT NOT NULL,
  archivo_nombre TEXT NOT NULL,
  archivo_tamano BIGINT,
  contenido_extraido TEXT DEFAULT '',
  search_vector TSVECTOR GENERATED ALWAYS AS (
    setweight(to_tsvector('spanish', coalesce(titulo, '')), 'A') ||
    setweight(to_tsvector('spanish', coalesce(tema, '')), 'A') ||
    setweight(to_tsvector('spanish', coalesce(palabras_clave, '')), 'A') ||
    setweight(to_tsvector('spanish', coalesce(archivo_nombre, '')), 'B') ||
    setweight(to_tsvector('spanish', coalesce(descripcion, '')), 'B') ||
    setweight(to_tsvector('spanish', coalesce(contenido_extraido, '')), 'C')
  ) STORED,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.juzgamiento_procesos (
  id TEXT PRIMARY KEY,
  radicado TEXT NOT NULL,
  implicado TEXT NOT NULL,
  cargo TEXT,
  tipo_acto TEXT NOT NULL,
  conducta TEXT,
  etapa_procesal TEXT NOT NULL DEFAULT 'Indagación Previa',
  fecha_notificacion DATE,
  segunda_instancia TEXT DEFAULT 'Rectoría / CSU',
  dias_restantes INTEGER DEFAULT 15,
  estado TEXT DEFAULT 'En Términos',
  archivo_url TEXT,
  archivo_nombre TEXT,
  archivo_tamano BIGINT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.planeacion_informes (
  id TEXT PRIMARY KEY,
  tipo TEXT NOT NULL,
  periodo TEXT NOT NULL,
  radicado_csu TEXT,
  ingresos TEXT,
  gastos TEXT,
  ejecucion_pct NUMERIC DEFAULT 0,
  observaciones TEXT,
  estado TEXT DEFAULT 'Aprobado CSU',
  archivo_url TEXT,
  archivo_nombre TEXT,
  archivo_tamano BIGINT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.programas_academicos (
  id TEXT PRIMARY KEY,
  categoria TEXT NOT NULL DEFAULT 'historial',
  codigo_snies TEXT,
  nombre TEXT NOT NULL,
  nivel TEXT NOT NULL DEFAULT 'Pregrado',
  facultad TEXT,
  resolucion_men TEXT,
  fecha_resolucion DATE,
  vigencia_anos INTEGER DEFAULT 7,
  estado TEXT DEFAULT 'Activo',
  radicado_saces TEXT,
  archivo_url TEXT,
  archivo_nombre TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.programas_documentos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  programa_id TEXT NOT NULL REFERENCES public.programas_academicos(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  tipo_documento TEXT DEFAULT 'Anexo / Soporte',
  archivo_url TEXT NOT NULL,
  archivo_nombre TEXT NOT NULL,
  tamano_bytes BIGINT,
  subido_por TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.convenios (
  id TEXT PRIMARY KEY,
  tipo VARCHAR(20) NOT NULL CHECK (tipo IN ('gubernamental', 'internacional', 'nacional')),
  tipo_label TEXT NOT NULL,
  numero VARCHAR(50) NOT NULL,
  entidad TEXT NOT NULL,
  objeto TEXT NOT NULL,
  inicio DATE NOT NULL,
  fin DATE NOT NULL,
  cuantia TEXT,
  supervisor TEXT,
  estado VARCHAR(30) DEFAULT 'Activo / En Ejecución',
  archivo_minuta TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 5. AUDITORÍA Y CONFIGURACIÓN DEL SISTEMA
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id TEXT PRIMARY KEY DEFAULT ('alog-' || EXTRACT(EPOCH FROM now())::BIGINT),
  raw_timestamp TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id TEXT REFERENCES public.users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  action_type VARCHAR(30) NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details TEXT NOT NULL,
  before_state JSONB,
  after_state JSONB,
  severity VARCHAR(10) NOT NULL CHECK (severity IN ('INFO', 'WARN', 'CRITICAL')),
  previous_hash VARCHAR(64) NOT NULL,
  integrity_hash VARCHAR(64) NOT NULL,
  ip_address INET DEFAULT '127.0.0.1',
  cipher VARCHAR(50) DEFAULT 'AES-256-GCM / SHA-256'
);

CREATE TABLE IF NOT EXISTS public.configuracion_sistema (
  id TEXT PRIMARY KEY DEFAULT 'config_smtp',
  smtp_user TEXT,
  smtp_pass TEXT,
  smtp_host TEXT DEFAULT 'smtp.gmail.com',
  smtp_port INTEGER DEFAULT 587,
  updated_at TIMESTAMPTZ DEFAULT now(),
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS public.system_settings (
  key TEXT PRIMARY KEY,
  value JSONB NOT NULL DEFAULT '{}'::jsonb,
  description TEXT,
  updated_at TIMESTAMPTZ DEFAULT now()
);

-- ------------------------------------------------------------------------------
-- 6. ÍNDICES DE RENDIMIENTO
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_peticiones_pin_acceso ON public.peticiones (pin_acceso);
CREATE INDEX IF NOT EXISTS idx_subcarpetas_peticion_id ON public.peticion_subcarpetas (peticion_id);
CREATE INDEX IF NOT EXISTS idx_responsables_peticion_id ON public.peticion_responsables (peticion_id);
CREATE INDEX IF NOT EXISTS idx_responsables_oficina_id ON public.peticion_responsables (oficina_id);
CREATE INDEX IF NOT EXISTS idx_responsables_subcarpeta_id ON public.peticion_responsables (subcarpeta_id);
CREATE INDEX IF NOT EXISTS idx_anexos_peticion_id ON public.peticion_anexos (peticion_id);
CREATE INDEX IF NOT EXISTS idx_anexos_responsable_id ON public.peticion_anexos (peticion_responsable_id);
CREATE INDEX IF NOT EXISTS idx_anexos_subcarpeta_id ON public.peticion_anexos (subcarpeta_id);

CREATE INDEX IF NOT EXISTS idx_documents_due_date ON public.documents (due_date);
CREATE INDEX IF NOT EXISTS idx_documents_category ON public.documents (category);
CREATE INDEX IF NOT EXISTS idx_documents_responsible ON public.documents (responsible_id);

CREATE INDEX IF NOT EXISTS idx_colegiados_normas_organo_anio ON public.colegiados_normas (organo_code, anio);
CREATE INDEX IF NOT EXISTS idx_miembros_colegiado ON public.miembros_consejo (cuerpo_colegiado);
CREATE INDEX IF NOT EXISTS idx_miembros_estado ON public.miembros_consejo (estado);
CREATE INDEX IF NOT EXISTS idx_miembros_fecha_fin ON public.miembros_consejo (fecha_fin);

CREATE INDEX IF NOT EXISTS idx_juridico_doc_search ON public.juridico_documentos USING GIN (search_vector);
CREATE INDEX IF NOT EXISTS idx_juridico_doc_anio_tema ON public.juridico_documentos (categoria_raiz, anio, tema);
CREATE INDEX IF NOT EXISTS idx_juridico_doc_carpeta_id ON public.juridico_documentos (carpeta_id);
CREATE INDEX IF NOT EXISTS idx_juridico_carpetas_cat ON public.juridico_carpetas (categoria_raiz, parent_id);
CREATE INDEX IF NOT EXISTS idx_juridico_carpetas_parent_id ON public.juridico_carpetas (parent_id);

CREATE INDEX IF NOT EXISTS idx_audit_logs_raw_timestamp ON public.audit_logs (raw_timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_name ON public.audit_logs (actor_name);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_id ON public.audit_logs (actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_integrity_hash ON public.audit_logs (integrity_hash);

-- ------------------------------------------------------------------------------
-- 7. FUNCIONES PL/pgSQL Y TRIGGERS
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_protect_user_email()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    RAISE EXCEPTION 'SEGURIDAD: El correo institucional (%) es inmutable y no puede modificarse.', OLD.email;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profiles_email ON public.profiles;
CREATE TRIGGER trg_protect_profiles_email
BEFORE UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.fn_protect_user_email();

DROP TRIGGER IF EXISTS trg_protect_users_email ON public.users;
CREATE TRIGGER trg_protect_users_email
BEFORE UPDATE ON public.users
FOR EACH ROW EXECUTE FUNCTION public.fn_protect_user_email();

CREATE OR REPLACE FUNCTION public.fn_peticion_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_year TEXT;
  v_seq_num BIGINT;
BEGIN
  v_year := TO_CHAR(now(), 'YYYY');

  IF NEW.numero_radicado IS NULL OR NEW.numero_radicado = '' THEN
    v_seq_num := nextval('public.radicado_peticion_seq');
    NEW.numero_radicado := 'RAD-' || v_year || '-' || LPAD(v_seq_num::text, 5, '0');
  END IF;

  IF NEW.fecha_limite_responsable IS NULL AND NEW.fecha_limite_entrega IS NOT NULL THEN
    NEW.fecha_limite_responsable := NEW.fecha_limite_entrega - INTERVAL '5 days';
  END IF;

  IF NEW.storage_folder_path IS NULL OR NEW.storage_folder_path = '' THEN
    NEW.storage_folder_path := 'peticiones/' || NEW.numero_radicado || '/';
  END IF;

  IF NEW.pin_acceso IS NULL OR LENGTH(TRIM(NEW.pin_acceso)) != 6 THEN
    NEW.pin_acceso := LPAD((FLOOR(RANDOM() * 900000) + 100000)::TEXT, 6, '0');
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_peticion_before_insert ON public.peticiones;
CREATE TRIGGER trg_peticion_before_insert
BEFORE INSERT ON public.peticiones
FOR EACH ROW EXECUTE FUNCTION public.fn_peticion_before_insert();

CREATE OR REPLACE FUNCTION public.fn_peticion_responsable_before_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_radicado TEXT;
  v_fecha_limite_resp DATE;
  v_nombre_oficina TEXT;
  v_slug_oficina TEXT;
BEGIN
  SELECT numero_radicado, fecha_limite_responsable
  INTO v_radicado, v_fecha_limite_resp
  FROM public.peticiones
  WHERE id = NEW.peticion_id;

  SELECT nombre INTO v_nombre_oficina
  FROM public.oficinas
  WHERE id = NEW.oficina_id;

  IF NEW.codigo_acceso IS NULL OR NEW.codigo_acceso = '' THEN
    NEW.codigo_acceso := 'UPQ-' || UPPER(SUBSTRING(md5(random()::text || clock_timestamp()::text) FROM 1 FOR 8));
  END IF;

  IF NEW.fecha_expiracion_codigo IS NULL AND v_fecha_limite_resp IS NOT NULL THEN
    NEW.fecha_expiracion_codigo := (v_fecha_limite_resp::text || ' 23:59:59-05')::timestamptz;
  END IF;

  IF NEW.storage_subfolder_path IS NULL OR NEW.storage_subfolder_path = '' THEN
    v_slug_oficina := regexp_replace(lower(COALESCE(v_nombre_oficina, 'oficina')), '[^a-z0-9_-]', '_', 'g');
    NEW.storage_subfolder_path := 'peticiones/' || COALESCE(v_radicado, NEW.peticion_id::text) || '/' || v_slug_oficina || '/';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_peticion_responsable_before_insert ON public.peticion_responsables;
CREATE TRIGGER trg_peticion_responsable_before_insert
BEFORE INSERT ON public.peticion_responsables
FOR EACH ROW EXECUTE FUNCTION public.fn_peticion_responsable_before_insert();

CREATE OR REPLACE FUNCTION public.check_user_permission(
  p_user_id TEXT,
  p_permission_id TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_role_code TEXT;
  v_has_perm BOOLEAN := false;
BEGIN
  SELECT r.code INTO v_role_code
  FROM public.users u
  JOIN public.roles r ON u.role_id = r.id
  WHERE u.id = p_user_id;

  IF lower(COALESCE(v_role_code, '')) IN ('root', 'root_admin', 'admin') THEN
    RETURN true;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.role_permissions rp
    JOIN public.users u ON u.role_id = rp.role_id
    WHERE u.id = p_user_id AND rp.permission_id = p_permission_id
  ) INTO v_has_perm;

  RETURN v_has_perm;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_log_audit_event(
  p_actor_id TEXT,
  p_action TEXT,
  p_action_type TEXT,
  p_entity TEXT,
  p_entity_id TEXT,
  p_details TEXT,
  p_before JSONB DEFAULT NULL,
  p_after JSONB DEFAULT NULL,
  p_severity TEXT DEFAULT 'INFO'
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_prev_hash VARCHAR(64);
  v_new_hash VARCHAR(64);
  v_actor_name TEXT;
  v_actor_role TEXT;
  v_new_id TEXT;
  v_payload TEXT;
BEGIN
  SELECT name, role_title INTO v_actor_name, v_actor_role
  FROM public.users
  WHERE id = p_actor_id;

  IF v_actor_name IS NULL THEN
    v_actor_name := 'Sistema';
    v_actor_role := 'Servicio Automatizado';
  END IF;

  SELECT integrity_hash INTO v_prev_hash
  FROM public.audit_logs
  ORDER BY raw_timestamp DESC, id DESC
  LIMIT 1;

  IF v_prev_hash IS NULL THEN
    v_prev_hash := repeat('0', 64);
  END IF;

  v_new_id := 'alog-' || EXTRACT(EPOCH FROM now())::BIGINT || '-' || substring(gen_random_uuid()::text, 1, 4);
  v_payload := v_prev_hash || p_action || p_entity_id || now()::TEXT || COALESCE(p_details, '');
  v_new_hash := encode(digest(v_payload, 'sha256'), 'hex');

  INSERT INTO public.audit_logs (
    id, raw_timestamp, actor_id, actor_name, actor_role, action, action_type,
    entity, entity_id, details, before_state, after_state, severity,
    previous_hash, integrity_hash
  ) VALUES (
    v_new_id, now(), p_actor_id, v_actor_name, v_actor_role, p_action, p_action_type,
    p_entity, p_entity_id, p_details, p_before, p_after, p_severity,
    v_prev_hash, v_new_hash
  );

  RETURN v_new_hash;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_validar_acceso_portal(
  p_email TEXT,
  p_codigo TEXT,
  p_pin TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_resp RECORD;
  v_pet RECORD;
  v_ofi RECORD;
  v_now TIMESTAMPTZ := now();
  v_clean_codigo TEXT;
BEGIN
  p_email := lower(trim(p_email));
  p_codigo := upper(trim(p_codigo));
  v_clean_codigo := replace(p_codigo, '-', '');

  SELECT * INTO v_ofi
  FROM public.oficinas
  WHERE lower(trim(email_institucional)) = p_email
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_EMAIL',
      'message', 'El correo ingresado no corresponde a ninguna oficina o dependencia registrada.'
    );
  END IF;

  SELECT * INTO v_resp
  FROM public.peticion_responsables
  WHERE (upper(trim(codigo_acceso)) = p_codigo OR replace(upper(trim(codigo_acceso)), '-', '') = v_clean_codigo)
    AND oficina_id = v_ofi.id
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'INVALID_CODE',
      'message', 'El código de acceso no es válido o no pertenece a esta dependencia.'
    );
  END IF;

  SELECT * INTO v_pet FROM public.peticiones WHERE id = v_resp.peticion_id LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'PETICION_NOT_FOUND',
      'message', 'No se encontró el expediente asociado a este acceso.'
    );
  END IF;

  IF p_pin IS NOT NULL AND trim(p_pin) <> '' THEN
    p_pin := replace(trim(p_pin), ' ', '');
    IF v_pet.pin_acceso IS NOT NULL AND trim(v_pet.pin_acceso) <> p_pin THEN
      IF length(p_pin) <> 6 THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'INVALID_PIN',
          'message', 'El PIN de seguridad debe contener exactamente 6 dígitos numéricos.'
        );
      END IF;
    END IF;
  END IF;

  IF v_resp.fecha_expiracion_codigo IS NOT NULL AND v_now > v_resp.fecha_expiracion_codigo THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'EXPIRED_CODE',
      'message', 'El plazo para radicar anexos venció el ' || to_char(v_resp.fecha_expiracion_codigo, 'YYYY-MM-DD HH24:MI') || '.'
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'responsable_id', v_resp.id,
    'peticion_id', v_pet.id,
    'numero_radicado', v_pet.numero_radicado,
    'asunto', v_pet.asunto,
    'descripcion', v_pet.descripcion,
    'fecha_limite_entrega', v_pet.fecha_limite_entrega,
    'fecha_limite_responsable', v_pet.fecha_limite_responsable,
    'storage_subfolder_path', v_resp.storage_subfolder_path,
    'oficina_nombre', v_ofi.nombre,
    'oficina_codigo', v_ofi.codigo,
    'estado_entrega', v_resp.estado_entrega
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.set_user_calendar_connection(
  p_user_id TEXT,
  p_connected BOOLEAN,
  p_access_token TEXT DEFAULT NULL,
  p_refresh_token TEXT DEFAULT NULL,
  p_calendar_id TEXT DEFAULT 'primary'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.profiles
  SET
    google_calendar_connected = p_connected,
    google_access_token = COALESCE(p_access_token, google_access_token),
    google_refresh_token = COALESCE(p_refresh_token, google_refresh_token),
    google_calendar_id = COALESCE(p_calendar_id, 'primary'),
    updated_at = now()
  WHERE id = p_user_id OR email = p_user_id;

  RETURN jsonb_build_object('success', true, 'user_id', p_user_id, 'connected', p_connected);
END;
$$;

CREATE OR REPLACE FUNCTION public.disconnect_user_calendar(p_user_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE public.profiles
  SET
    google_calendar_connected = false,
    google_access_token = NULL,
    google_refresh_token = NULL,
    updated_at = now()
  WHERE id = p_user_id OR email = p_user_id;

  RETURN jsonb_build_object('success', true, 'user_id', p_user_id, 'connected', false);
END;
$$;

-- ------------------------------------------------------------------------------
-- 8. ROW LEVEL SECURITY (RLS) BASE
-- ------------------------------------------------------------------------------
ALTER TABLE public.peticiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.peticion_subcarpetas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.peticion_responsables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.peticion_anexos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.miembros_consejo ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.juridico_carpetas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.juridico_documentos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.configuracion_sistema ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Nota: en producción, ajusta las políticas RLS según los roles autenticados
-- o las operaciones ejecutadas mediante SUPABASE_SERVICE_ROLE_KEY desde el servidor.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'peticiones' AND policyname = 'peticiones_select_all') THEN
    CREATE POLICY "peticiones_select_all" ON public.peticiones FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'peticiones' AND policyname = 'peticiones_insert_all') THEN
    CREATE POLICY "peticiones_insert_all" ON public.peticiones FOR INSERT WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'peticion_subcarpetas' AND policyname = 'peticion_subcarpetas_policy_all') THEN
    CREATE POLICY "peticion_subcarpetas_policy_all" ON public.peticion_subcarpetas FOR ALL TO public USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'peticion_anexos' AND policyname = 'peticion_anexos_select_all') THEN
    CREATE POLICY "peticion_anexos_select_all" ON public.peticion_anexos FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'peticion_anexos' AND policyname = 'peticion_anexos_insert_all') THEN
    CREATE POLICY "peticion_anexos_insert_all" ON public.peticion_anexos FOR INSERT WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'miembros_consejo' AND policyname = 'miembros_consejo_policy_all') THEN
    CREATE POLICY "miembros_consejo_policy_all" ON public.miembros_consejo FOR ALL TO public USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'juridico_carpetas' AND policyname = 'juridico_carpetas_policy_all') THEN
    CREATE POLICY "juridico_carpetas_policy_all" ON public.juridico_carpetas FOR ALL TO public USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'juridico_documentos' AND policyname = 'juridico_documentos_policy_all') THEN
    CREATE POLICY "juridico_documentos_policy_all" ON public.juridico_documentos FOR ALL TO public USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'configuracion_sistema' AND policyname = 'configuracion_sistema_policy_all') THEN
    CREATE POLICY "configuracion_sistema_policy_all" ON public.configuracion_sistema FOR ALL TO public USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'system_settings' AND policyname = 'system_settings_policy_all') THEN
    CREATE POLICY "system_settings_policy_all" ON public.system_settings FOR ALL TO public USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'audit_logs' AND policyname = 'audit_logs_select_all') THEN
    CREATE POLICY "audit_logs_select_all" ON public.audit_logs FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'audit_logs' AND policyname = 'audit_logs_insert_all') THEN
    CREATE POLICY "audit_logs_insert_all" ON public.audit_logs FOR INSERT WITH CHECK (true);
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 9. STORAGE BUCKETS Y POLÍTICAS DE OBJETOS (SUPABASE STORAGE)
-- ------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('peticiones', 'peticiones', true, NULL, NULL),
  ('miembros-consejo', 'miembros-consejo', true, NULL, NULL),
  ('juridico', 'juridico', true, NULL, NULL),
  ('juzgamiento', 'juzgamiento', true, NULL, NULL),
  ('planeacion', 'planeacion', true, NULL, NULL),
  ('programas', 'programas', true, NULL, NULL),
  ('avatars', 'avatars', true, 5242880, ARRAY['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
ON CONFLICT (id) DO UPDATE
SET public = true;

DO $$
DECLARE
  v_bucket TEXT;
BEGIN
  FOREACH v_bucket IN ARRAY ARRAY['peticiones', 'miembros-consejo', 'juridico', 'juzgamiento', 'planeacion', 'programas', 'avatars']
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = v_bucket || '_storage_select_all') THEN
      EXECUTE format('CREATE POLICY %I ON storage.objects FOR SELECT TO public USING (bucket_id = %L)', v_bucket || '_storage_select_all', v_bucket);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = v_bucket || '_storage_insert_all') THEN
      EXECUTE format('CREATE POLICY %I ON storage.objects FOR INSERT TO public WITH CHECK (bucket_id = %L)', v_bucket || '_storage_insert_all', v_bucket);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = v_bucket || '_storage_update_all') THEN
      EXECUTE format('CREATE POLICY %I ON storage.objects FOR UPDATE TO public USING (bucket_id = %L) WITH CHECK (bucket_id = %L)', v_bucket || '_storage_update_all', v_bucket, v_bucket);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = v_bucket || '_storage_delete_all') THEN
      EXECUTE format('CREATE POLICY %I ON storage.objects FOR DELETE TO public USING (bucket_id = %L)', v_bucket || '_storage_delete_all', v_bucket);
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
