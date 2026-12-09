-- ==============================================================================
-- PLATAFORMA INSTITUCIONAL DE SEGUIMIENTO DE PETICIONES — UNITRÓPICO
-- Esquema SQL de Migración para MySQL 8.0+ / MariaDB 10.6+ (Importable en phpMyAdmin)
-- ==============================================================================
-- Instrucciones rápidas para phpMyAdmin:
--   1. Crea una base de datos con cotejamiento `utf8mb4_unicode_ci` y selecciónala.
--      (Si tienes permisos globales, puedes descomentar el bloque CREATE DATABASE / USE).
--   2. Abre la pestaña "Importar" (o "SQL"), selecciona este archivo y haz clic en "Continuar".
--
-- Notas de compatibilidad MySQL 8.0+ / MariaDB 10.6+:
--   * Las llaves primarias UUID usan CHAR(36) generadas desde el backend (p. ej. crypto.randomUUID()),
--     evitando incompatibilidades entre `DEFAULT (UUID())` (MySQL 8) y `DEFAULT UUID()` (MariaDB).
--     En MySQL 8.0.13+ puro puedes añadir `DEFAULT (UUID())` si lo deseas.
--   * Todas las columnas indexadas/únicas utilizan VARCHAR(<=191)/CHAR(36) para evitar error #1170.
--   * Las columnas JSON omiten valores por defecto literales para compatibilidad total (MySQL/MariaDB).
-- ==============================================================================

-- Opcional (si importas sin haber seleccionado previamente la base de datos en phpMyAdmin):
-- CREATE DATABASE IF NOT EXISTS `unitropico_peticiones`
--   CHARACTER SET utf8mb4
--   COLLATE utf8mb4_unicode_ci;
-- USE `unitropico_peticiones`;

SET NAMES utf8mb4;
SET TIME_ZONE = '-05:00';
SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';
SET FOREIGN_KEY_CHECKS = 0;

-- ==============================================================================
-- 1. NÚCLEO RBAC, USUARIOS, PERFILES Y CATÁLOGO DE DEPENDENCIAS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS `permissions` (
  `id` VARCHAR(100) NOT NULL,
  `label` VARCHAR(191) NOT NULL,
  `description` TEXT NULL,
  `category` VARCHAR(40) NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  CONSTRAINT `chk_permissions_category` CHECK (`category` IN ('Consulta', 'Operación', 'Gestión', 'Configuración', 'Seguridad'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `roles` (
  `id` VARCHAR(64) NOT NULL,
  `code` VARCHAR(64) NOT NULL,
  `name` VARCHAR(120) NOT NULL,
  `level` INT NOT NULL DEFAULT 2,
  `level_name` VARCHAR(100) NOT NULL,
  `description` TEXT NULL,
  `color` VARCHAR(20) NOT NULL DEFAULT '#00594E',
  `is_protected` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_roles_code` (`code`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `role_permissions` (
  `role_id` VARCHAR(64) NOT NULL,
  `permission_id` VARCHAR(100) NOT NULL,
  PRIMARY KEY (`role_id`, `permission_id`),
  KEY `idx_rp_permission_id` (`permission_id`),
  CONSTRAINT `fk_rp_role` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_rp_permission` FOREIGN KEY (`permission_id`) REFERENCES `permissions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `dependencias_legacy` (
  `id` VARCHAR(64) NOT NULL,
  `codigo` VARCHAR(50) NOT NULL,
  `nombre` VARCHAR(191) NOT NULL,
  `nivel` VARCHAR(100) NOT NULL,
  `jefe` VARCHAR(191) NOT NULL,
  `jefe_cargo` VARCHAR(191) NOT NULL,
  `correo` VARCHAR(191) NOT NULL,
  `ext` VARCHAR(30) NULL,
  `color` VARCHAR(20) NOT NULL DEFAULT '#00594E',
  `competencias` TEXT NULL,
  `archivos_activos` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_dep_legacy_codigo` (`codigo`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `dependencias` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `macro_unidad` VARCHAR(191) NOT NULL,
  `subgrupo` VARCHAR(191) NULL,
  `nombre` VARCHAR(191) NOT NULL,
  `correo` VARCHAR(191) NULL,
  `correo_bloqueado` TINYINT(1) NOT NULL DEFAULT 1,
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  `orden` INT NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_dependencias_activo_orden` (`activo`, `orden`),
  KEY `idx_dependencias_macro_unidad` (`macro_unidad`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `users` (
  `id` VARCHAR(64) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `role_title` VARCHAR(191) NOT NULL,
  `role_id` VARCHAR(64) NULL,
  `dependencia_id` VARCHAR(64) NULL,
  `email` VARCHAR(191) NOT NULL,
  `password_hash` VARCHAR(255) NULL COMMENT 'Hash Argon2/Bcrypt para autenticación propia en futura migración sin Supabase Auth',
  `initials` VARCHAR(4) NOT NULL,
  `avatar_color` VARCHAR(20) NOT NULL DEFAULT '#00594E',
  `is_active` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_email` (`email`),
  KEY `idx_users_role_id` (`role_id`),
  KEY `idx_users_is_active` (`is_active`),
  CONSTRAINT `fk_users_role` FOREIGN KEY (`role_id`) REFERENCES `roles` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `user_permissions` (
  `id` CHAR(36) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `permission_id` VARCHAR(100) NOT NULL,
  `is_granted` TINYINT(1) NOT NULL DEFAULT 1,
  `granted_by` VARCHAR(64) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `unique_user_permission` (`user_id`, `permission_id`),
  KEY `idx_up_permission_id` (`permission_id`),
  KEY `idx_up_granted_by` (`granted_by`),
  CONSTRAINT `fk_up_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_up_permission` FOREIGN KEY (`permission_id`) REFERENCES `permissions` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_up_granted_by` FOREIGN KEY (`granted_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `profiles` (
  `id` VARCHAR(64) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `full_name` VARCHAR(191) NOT NULL,
  `role` VARCHAR(30) NOT NULL DEFAULT 'funcionario',
  `password_hash` VARCHAR(255) NULL COMMENT 'Respaldo de credencial local cifrada si se reemplaza Supabase Auth',
  `avatar_url` TEXT NULL,
  `is_provisional_password` TINYINT(1) NOT NULL DEFAULT 1,
  `phone` VARCHAR(120) NULL,
  `cargo` VARCHAR(191) NULL,
  `google_calendar_connected` TINYINT(1) NOT NULL DEFAULT 0,
  `google_access_token` TEXT NULL,
  `google_refresh_token` TEXT NULL,
  `google_calendar_id` VARCHAR(191) DEFAULT 'primary',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_profiles_email` (`email`),
  KEY `idx_profiles_role` (`role`),
  CONSTRAINT `chk_profiles_role` CHECK (`role` IN ('root', 'admin', 'funcionario'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE OR REPLACE VIEW `perfiles` AS
SELECT * FROM `profiles`;

CREATE TABLE IF NOT EXISTS `oficinas` (
  `id` CHAR(36) NOT NULL,
  `codigo` VARCHAR(50) NOT NULL,
  `nombre` VARCHAR(191) NOT NULL,
  `email_institucional` VARCHAR(191) NOT NULL,
  `titular_cargo` VARCHAR(191) NULL,
  `activo` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_oficinas_codigo` (`codigo`),
  UNIQUE KEY `uq_oficinas_nombre` (`nombre`),
  KEY `idx_oficinas_email` (`email_institucional`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==============================================================================
-- 2. MÓDULO PRINCIPAL: SEGUIMIENTO DE PETICIONES, SUBCARPETAS Y PORTAL
-- ==============================================================================

CREATE TABLE IF NOT EXISTS `peticiones` (
  `id` CHAR(36) NOT NULL,
  `numero_radicado` VARCHAR(80) NOT NULL,
  `asunto` TEXT NOT NULL,
  `descripcion` TEXT NULL,
  `solicitante_nombre` VARCHAR(191) NOT NULL,
  `solicitante_email` VARCHAR(191) NULL,
  `solicitante_tipo` VARCHAR(80) DEFAULT 'Ciudadano',
  `categoria` VARCHAR(120) DEFAULT 'Petición General',
  `clasificacion_peticion` VARCHAR(120) NULL,
  `prioridad` VARCHAR(10) NOT NULL DEFAULT 'Media',
  `estado` VARCHAR(40) DEFAULT 'En Trámite',
  `fecha_radicacion` DATE NULL,
  `fecha_limite_entrega` DATE NOT NULL,
  `fecha_limite_responsable` DATE NOT NULL,
  `storage_folder_path` VARCHAR(255) NOT NULL,
  `instrucciones_anexos` TEXT NULL,
  `pin_acceso` VARCHAR(12) NULL,
  `drive_folder_id` VARCHAR(191) NULL,
  `drive_folder_url` TEXT NULL,
  `respuesta_mensaje` TEXT NULL,
  `respuesta_funcionario` VARCHAR(191) NULL,
  `respuesta_fecha_envio` DATETIME NULL,
  `respuesta_expira_at` DATETIME NULL,
  `respuesta_pin_solicitante` VARCHAR(12) NULL,
  `respuesta_archivos_incluidos` JSON NULL,
  `respuesta_drive_url` TEXT NULL,
  `fecha_respuesta` DATETIME NULL,
  `respuesta_oficial` TINYINT(1) NOT NULL DEFAULT 0,
  `respondida` TINYINT(1) NOT NULL DEFAULT 0,
  `creado_por` VARCHAR(64) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_peticiones_radicado` (`numero_radicado`),
  KEY `idx_peticiones_estado` (`estado`),
  KEY `idx_peticiones_fecha_limite` (`fecha_limite_entrega`),
  KEY `idx_peticiones_fecha_resp` (`fecha_limite_responsable`),
  KEY `idx_peticiones_pin_acceso` (`pin_acceso`),
  KEY `idx_peticiones_creado_por` (`creado_por`),
  CONSTRAINT `chk_peticiones_prioridad` CHECK (`prioridad` IN ('Alta', 'Media', 'Baja')),
  CONSTRAINT `chk_peticiones_estado` CHECK (
    `estado` IS NULL OR `estado` IN (
      'En Trámite', 'en_tramite', 'Pendiente', 'pendiente',
      'Revisión', 'revision',
      'Respondida', 'respondida', 'Resuelta', 'resuelta',
      'Finalizada', 'finalizada', 'Completada', 'completada',
      'Cerrada', 'cerrada', 'Archivada', 'archivada',
      'Vencida', 'vencida'
    )
  ),
  CONSTRAINT `fk_peticiones_creado_por` FOREIGN KEY (`creado_por`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `peticion_subcarpetas` (
  `id` CHAR(36) NOT NULL,
  `peticion_id` CHAR(36) NOT NULL,
  `nombre` VARCHAR(191) NOT NULL,
  `descripcion` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_subcarpetas_peticion_id` (`peticion_id`),
  CONSTRAINT `fk_subcarpetas_peticion` FOREIGN KEY (`peticion_id`) REFERENCES `peticiones` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `peticion_responsables` (
  `id` CHAR(36) NOT NULL,
  `peticion_id` CHAR(36) NOT NULL,
  `oficina_id` CHAR(36) NOT NULL,
  `subcarpeta_id` CHAR(36) NULL,
  `codigo_acceso` VARCHAR(64) NOT NULL,
  `fecha_expiracion_codigo` DATETIME NOT NULL,
  `storage_subfolder_path` VARCHAR(255) NOT NULL,
  `estado_entrega` VARCHAR(20) NOT NULL DEFAULT 'Pendiente',
  `fecha_entrega` DATETIME NULL,
  `observaciones` TEXT NULL,
  `observaciones_entrega` TEXT NULL,
  `email_enviado_at` DATETIME NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_resp_codigo_acceso` (`codigo_acceso`),
  KEY `idx_resp_peticion_id` (`peticion_id`),
  KEY `idx_resp_oficina_id` (`oficina_id`),
  KEY `idx_resp_subcarpeta_id` (`subcarpeta_id`),
  KEY `idx_resp_estado_entrega` (`estado_entrega`),
  CONSTRAINT `chk_resp_estado_entrega` CHECK (`estado_entrega` IN ('Pendiente', 'Entregado', 'Extemporáneo')),
  CONSTRAINT `fk_resp_peticion` FOREIGN KEY (`peticion_id`) REFERENCES `peticiones` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_resp_oficina` FOREIGN KEY (`oficina_id`) REFERENCES `oficinas` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_resp_subcarpeta` FOREIGN KEY (`subcarpeta_id`) REFERENCES `peticion_subcarpetas` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `peticion_anexos` (
  `id` CHAR(36) NOT NULL,
  `peticion_id` CHAR(36) NOT NULL,
  `peticion_responsable_id` CHAR(36) NULL,
  `subcarpeta_id` CHAR(36) NULL,
  `nombre_archivo` VARCHAR(255) NOT NULL,
  `storage_path` VARCHAR(512) NOT NULL,
  `tamano_bytes` BIGINT NULL,
  `mime_type` VARCHAR(120) NULL,
  `subido_por_email` VARCHAR(191) NOT NULL,
  `es_anexo_oficina` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_anexos_peticion_id` (`peticion_id`),
  KEY `idx_anexos_responsable_id` (`peticion_responsable_id`),
  KEY `idx_anexos_subcarpeta_id` (`subcarpeta_id`),
  CONSTRAINT `fk_anexos_peticion` FOREIGN KEY (`peticion_id`) REFERENCES `peticiones` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_anexos_responsable` FOREIGN KEY (`peticion_responsable_id`) REFERENCES `peticion_responsables` (`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `fk_anexos_subcarpeta` FOREIGN KEY (`subcarpeta_id`) REFERENCES `peticion_subcarpetas` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tablas históricas de soporte para documentos y respuestas
CREATE TABLE IF NOT EXISTS `documents` (
  `id` VARCHAR(64) NOT NULL,
  `radicado` VARCHAR(80) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `category` VARCHAR(120) NOT NULL,
  `origin_right` VARCHAR(191) NULL,
  `applicant` VARCHAR(191) NOT NULL,
  `applicant_type` VARCHAR(100) NULL,
  `sla_days` INT NOT NULL DEFAULT 15,
  `file_name` VARCHAR(255) NULL,
  `format` VARCHAR(10) DEFAULT 'pdf',
  `size` VARCHAR(20) NULL,
  `upload_date` DATE NULL,
  `due_date` DATE NOT NULL,
  `responsible_id` VARCHAR(64) NULL,
  `priority` VARCHAR(10) NOT NULL,
  `notes` TEXT NULL,
  `status` VARCHAR(60) NOT NULL DEFAULT 'En Trámite',
  `response_status` VARCHAR(20) NOT NULL DEFAULT 'pendiente',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_documents_radicado` (`radicado`),
  KEY `idx_documents_due_date` (`due_date`),
  KEY `idx_documents_category` (`category`),
  KEY `idx_documents_responsible` (`responsible_id`),
  CONSTRAINT `chk_documents_priority` CHECK (`priority` IN ('Alta', 'Media', 'Baja')),
  CONSTRAINT `chk_documents_resp_status` CHECK (`response_status` IN ('pendiente', 'respondida')),
  CONSTRAINT `fk_documents_responsible` FOREIGN KEY (`responsible_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `document_responses` (
  `id` CHAR(36) NOT NULL,
  `document_id` VARCHAR(64) NULL,
  `radicado` VARCHAR(80) NOT NULL,
  `date` DATE NULL,
  `subject` VARCHAR(255) NOT NULL,
  `template_title` VARCHAR(191) NULL,
  `decision` VARCHAR(191) NOT NULL,
  `content` TEXT NOT NULL,
  `responded_by` VARCHAR(64) NULL,
  `signed_name` VARCHAR(191) NOT NULL,
  `signed_role` VARCHAR(191) NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_doc_responses_radicado` (`radicado`),
  KEY `idx_doc_responses_document_id` (`document_id`),
  KEY `idx_doc_responses_responded_by` (`responded_by`),
  CONSTRAINT `fk_doc_responses_doc` FOREIGN KEY (`document_id`) REFERENCES `documents` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_doc_responses_user` FOREIGN KEY (`responded_by`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==============================================================================
-- 3. MÓDULOS ADMINISTRATIVOS COMPLEMENTARIOS
-- ==============================================================================

CREATE TABLE IF NOT EXISTS `colegiados_normas` (
  `id` VARCHAR(64) NOT NULL,
  `organo` VARCHAR(120) NOT NULL,
  `organo_code` VARCHAR(20) NOT NULL,
  `tipo` VARCHAR(60) NOT NULL,
  `numero` VARCHAR(80) NOT NULL,
  `year` VARCHAR(10) NOT NULL,
  `fecha` DATE NOT NULL,
  `titulo` TEXT NOT NULL,
  `descriptor` VARCHAR(255) NULL,
  `vigencia` VARCHAR(40) DEFAULT 'vigente',
  `resumen` TEXT NULL,
  `signatarios` TEXT NULL,
  `file_download` TEXT NULL,
  `anio` INT NULL,
  `cuerpo_colegiado` VARCHAR(120) NULL,
  `tipo_acto` VARCHAR(60) NULL,
  `numero_acto` VARCHAR(80) NULL,
  `fecha_expedicion` DATE NULL,
  `fecha_fin_vigencia` DATE NULL,
  `asunto` TEXT NULL,
  `observaciones` TEXT NULL,
  `archivo_url` TEXT NULL,
  `archivo_nombre` VARCHAR(255) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_normas_organo_anio` (`organo_code`, `anio`),
  KEY `idx_normas_organo` (`organo`),
  KEY `idx_normas_vigencia` (`vigencia`),
  CONSTRAINT `chk_normas_organo_code` CHECK (`organo_code` IN ('csu', 'ca', 'rectoria', 'electoral'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `miembros_consejo` (
  `id` CHAR(36) NOT NULL,
  `cuerpo_colegiado` VARCHAR(120) NOT NULL,
  `nombre_completo` VARCHAR(191) NOT NULL,
  `cargo_calidad` VARCHAR(255) NOT NULL,
  `calidad_participacion` VARCHAR(30) NOT NULL DEFAULT 'Principal',
  `correo` VARCHAR(191) NULL,
  `foto_url` TEXT NULL,
  `fecha_inicio` DATE NOT NULL,
  `fecha_fin` DATE NOT NULL,
  `estado` VARCHAR(20) NOT NULL DEFAULT 'activo',
  `acta_inicio_url` TEXT NULL,
  `acta_inicio_nombre` VARCHAR(255) NULL,
  `razon_cambio` TEXT NULL,
  `acta_cambio_url` TEXT NULL,
  `acta_cambio_nombre` VARCHAR(255) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_miembros_colegiado` (`cuerpo_colegiado`),
  KEY `idx_miembros_estado` (`estado`),
  KEY `idx_miembros_fecha_fin` (`fecha_fin`),
  CONSTRAINT `chk_miembros_participacion` CHECK (`calidad_participacion` IN ('Permanente', 'Principal', 'Suplente')),
  CONSTRAINT `chk_miembros_estado` CHECK (`estado` IN ('activo', 'inactivo', 'archivado'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `juridicos_casos` (
  `id` VARCHAR(64) NOT NULL,
  `categoria` VARCHAR(100) NOT NULL,
  `titulo` VARCHAR(255) NOT NULL,
  `mandato_ley` VARCHAR(255) NULL,
  `organo_competente` VARCHAR(191) NULL,
  `justificacion` TEXT NULL,
  `estado` VARCHAR(60) DEFAULT 'En Formulación',
  `expediente` VARCHAR(120) NULL,
  `despacho` VARCHAR(191) NULL,
  `observaciones` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_juridicos_casos_cat` (`categoria`),
  KEY `idx_juridicos_casos_estado` (`estado`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `juridico_carpetas` (
  `id` CHAR(36) NOT NULL,
  `categoria_raiz` VARCHAR(60) NOT NULL,
  `parent_id` CHAR(36) NULL,
  `nombre` VARCHAR(191) NOT NULL,
  `tema` VARCHAR(191) NULL,
  `anio` INT NULL,
  `descripcion` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_juridico_carpetas_cat` (`categoria_raiz`, `parent_id`),
  KEY `idx_juridico_carpetas_parent_id` (`parent_id`),
  CONSTRAINT `chk_jur_carpetas_cat` CHECK (`categoria_raiz` IN ('conceptos_internos', 'conceptos_externos', 'litigios_judiciales', 'auditoria_entes_control')),
  CONSTRAINT `fk_jur_carpetas_parent` FOREIGN KEY (`parent_id`) REFERENCES `juridico_carpetas` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `juridico_documentos` (
  `id` CHAR(36) NOT NULL,
  `categoria_raiz` VARCHAR(60) NOT NULL,
  `carpeta_id` CHAR(36) NULL,
  `titulo` VARCHAR(255) NOT NULL,
  `tema` VARCHAR(191) NULL,
  `anio` INT NOT NULL,
  `palabras_clave` VARCHAR(255) NULL,
  `descripcion` TEXT NULL,
  `archivo_url` TEXT NOT NULL,
  `archivo_nombre` VARCHAR(255) NOT NULL,
  `archivo_tamano` BIGINT NULL,
  `contenido_extraido` LONGTEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_juridico_doc_anio_tema` (`categoria_raiz`, `anio`, `tema`),
  KEY `idx_juridico_doc_carpeta_id` (`carpeta_id`),
  FULLTEXT KEY `ft_juridico_doc_search` (`titulo`, `tema`, `palabras_clave`, `archivo_nombre`, `contenido_extraido`),
  CONSTRAINT `chk_jur_doc_cat` CHECK (`categoria_raiz` IN ('conceptos_internos', 'conceptos_externos', 'litigios_judiciales', 'auditoria_entes_control')),
  CONSTRAINT `fk_jur_doc_carpeta` FOREIGN KEY (`carpeta_id`) REFERENCES `juridico_carpetas` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `juzgamiento_procesos` (
  `id` VARCHAR(64) NOT NULL,
  `radicado` VARCHAR(100) NOT NULL,
  `implicado` VARCHAR(191) NOT NULL,
  `cargo` VARCHAR(191) NULL,
  `tipo_acto` VARCHAR(100) NOT NULL,
  `conducta` TEXT NULL,
  `etapa_procesal` VARCHAR(120) NOT NULL DEFAULT 'Indagación Previa',
  `fecha_notificacion` DATE NULL,
  `segunda_instancia` VARCHAR(120) DEFAULT 'Rectoría / CSU',
  `dias_restantes` INT DEFAULT 15,
  `estado` VARCHAR(60) DEFAULT 'En Términos',
  `archivo_url` TEXT NULL,
  `archivo_nombre` VARCHAR(255) NULL,
  `archivo_tamano` BIGINT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_juzgamiento_radicado` (`radicado`),
  KEY `idx_juzgamiento_estado` (`estado`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `planeacion_informes` (
  `id` VARCHAR(64) NOT NULL,
  `tipo` VARCHAR(80) NOT NULL,
  `periodo` VARCHAR(80) NOT NULL,
  `radicado_csu` VARCHAR(100) NULL,
  `ingresos` VARCHAR(100) NULL,
  `gastos` VARCHAR(100) NULL,
  `ejecucion_pct` DECIMAL(10, 2) DEFAULT 0.00,
  `observaciones` TEXT NULL,
  `estado` VARCHAR(60) DEFAULT 'Aprobado CSU',
  `archivo_url` TEXT NULL,
  `archivo_nombre` VARCHAR(255) NULL,
  `archivo_tamano` BIGINT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_planeacion_tipo_periodo` (`tipo`, `periodo`),
  KEY `idx_planeacion_estado` (`estado`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `programas_academicos` (
  `id` VARCHAR(64) NOT NULL,
  `categoria` VARCHAR(80) NOT NULL DEFAULT 'historial',
  `codigo_snies` VARCHAR(50) NULL,
  `nombre` VARCHAR(255) NOT NULL,
  `nivel` VARCHAR(80) NOT NULL DEFAULT 'Pregrado',
  `facultad` VARCHAR(191) NULL,
  `resolucion_men` VARCHAR(120) NULL,
  `fecha_resolucion` DATE NULL,
  `vigencia_anos` INT DEFAULT 7,
  `estado` VARCHAR(60) DEFAULT 'Activo',
  `radicado_saces` VARCHAR(120) NULL,
  `archivo_url` TEXT NULL,
  `archivo_nombre` VARCHAR(255) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_programas_snies` (`codigo_snies`),
  KEY `idx_programas_estado` (`estado`),
  KEY `idx_programas_nivel` (`nivel`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `programas_documentos` (
  `id` CHAR(36) NOT NULL,
  `programa_id` VARCHAR(64) NOT NULL,
  `titulo` VARCHAR(255) NOT NULL,
  `tipo_documento` VARCHAR(120) DEFAULT 'Anexo / Soporte',
  `archivo_url` TEXT NOT NULL,
  `archivo_nombre` VARCHAR(255) NOT NULL,
  `tamano_bytes` BIGINT NULL,
  `subido_por` VARCHAR(191) NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_prog_docs_programa_id` (`programa_id`),
  CONSTRAINT `fk_prog_docs_programa` FOREIGN KEY (`programa_id`) REFERENCES `programas_academicos` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `convenios` (
  `id` VARCHAR(64) NOT NULL,
  `tipo` VARCHAR(20) NOT NULL,
  `tipo_label` VARCHAR(100) NOT NULL,
  `numero` VARCHAR(80) NOT NULL,
  `entidad` VARCHAR(191) NOT NULL,
  `objeto` TEXT NOT NULL,
  `inicio` DATE NOT NULL,
  `fin` DATE NOT NULL,
  `cuantia` VARCHAR(120) NULL,
  `supervisor` VARCHAR(191) NULL,
  `estado` VARCHAR(50) DEFAULT 'Activo / En Ejecución',
  `archivo_minuta` TEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_convenios_tipo` (`tipo`),
  KEY `idx_convenios_fin` (`fin`),
  KEY `idx_convenios_estado` (`estado`),
  CONSTRAINT `chk_convenios_tipo` CHECK (`tipo` IN ('gubernamental', 'internacional', 'nacional'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==============================================================================
-- 4. AUDITORÍA Y CONFIGURACIÓN DEL SISTEMA
-- ==============================================================================

CREATE TABLE IF NOT EXISTS `audit_logs` (
  `id` VARCHAR(80) NOT NULL,
  `raw_timestamp` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `actor_id` VARCHAR(64) NULL,
  `actor_name` VARCHAR(191) NOT NULL,
  `actor_role` VARCHAR(120) NOT NULL,
  `action` VARCHAR(255) NOT NULL,
  `action_type` VARCHAR(30) NOT NULL,
  `entity` VARCHAR(120) NOT NULL,
  `entity_id` VARCHAR(120) NOT NULL,
  `details` TEXT NOT NULL,
  `before_state` JSON NULL,
  `after_state` JSON NULL,
  `severity` VARCHAR(10) NOT NULL,
  `previous_hash` VARCHAR(64) NOT NULL,
  `integrity_hash` VARCHAR(64) NOT NULL,
  `ip_address` VARCHAR(45) DEFAULT '127.0.0.1',
  `cipher` VARCHAR(50) DEFAULT 'AES-256-GCM / SHA-256',
  PRIMARY KEY (`id`),
  KEY `idx_audit_raw_timestamp` (`raw_timestamp`),
  KEY `idx_audit_actor_id` (`actor_id`),
  KEY `idx_audit_actor_name` (`actor_name`),
  KEY `idx_audit_entity` (`entity`),
  KEY `idx_audit_integrity_hash` (`integrity_hash`),
  CONSTRAINT `chk_audit_severity` CHECK (`severity` IN ('INFO', 'WARN', 'CRITICAL')),
  CONSTRAINT `fk_audit_actor` FOREIGN KEY (`actor_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `configuracion_sistema` (
  `id` VARCHAR(64) NOT NULL DEFAULT 'config_smtp',
  `smtp_user` VARCHAR(191) NULL,
  `smtp_pass` VARCHAR(255) NULL,
  `smtp_host` VARCHAR(191) DEFAULT 'smtp.gmail.com',
  `smtp_port` INT DEFAULT 587,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  `updated_by` VARCHAR(191) NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `system_settings` (
  `key` VARCHAR(120) NOT NULL,
  `value` JSON NULL,
  `description` TEXT NULL,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ==============================================================================
-- 5. DATOS SEMILLA INICIALES (ROLES BASE Y CONFIGURACIÓN NEUTRA)
-- ==============================================================================

INSERT IGNORE INTO `roles` (`id`, `code`, `name`, `level`, `level_name`, `description`, `color`, `is_protected`) VALUES
  ('root', 'ROOT_ADMIN', 'Superusuario Root', 0, 'Control Total Root', 'Máxima autoridad técnica e institucional. Control absoluto y gestión de cuentas Superusuario Root.', '#003830', 1),
  ('admin', 'ADMIN', 'Administrador', 1, 'Control Total', 'Acceso irrestricto a módulos del sistema, administración de usuarios y matriz RBAC.', '#00594E', 1),
  ('funcionario', 'FUNCIONARIO', 'Funcionario', 2, 'Operativo Dinámico', 'Rol operativo estándar condicionado por los permisos RBAC asignados.', '#B5A160', 1);

INSERT IGNORE INTO `configuracion_sistema` (`id`, `smtp_user`, `smtp_pass`, `smtp_host`, `smtp_port`) VALUES
  ('config_smtp', NULL, NULL, 'smtp.gmail.com', 587);

SET FOREIGN_KEY_CHECKS = 1;
