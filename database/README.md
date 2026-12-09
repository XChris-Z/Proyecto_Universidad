# Base de Datos Reproducible (`database/`)

Esta carpeta reúne el esquema SQL consolidado de referencia para levantar la **Plataforma Institucional de Seguimiento de Peticiones — Unitrópico** en un proyecto nuevo de **Supabase (PostgreSQL 15+)** sin perder tablas, funciones, triggers, políticas RLS ni buckets de Storage.

---

## Orden exacto para recrear el entorno desde cero

### Opción recomendada (esquema consolidado único)

1. **Crear proyecto en Supabase** y copiar las credenciales de API (`PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) en el archivo `.env`.
2. **Ejecutar `database/schema.sql`** completo en el **SQL Editor** de Supabase (o mediante `psql` / Supabase CLI):
   - Habilita las extensiones `uuid-ossp` y `pgcrypto`.
   - Crea las tablas de RBAC/usuarios (`permissions`, `roles`, `role_permissions`, `dependencias`, `users`, `user_permissions`, `profiles`, `oficinas`).
   - Crea las tablas del núcleo de peticiones (`peticiones`, `peticion_subcarpetas`, `peticion_responsables`, `peticion_anexos`, además de las tablas históricas `documents` y `document_responses`).
   - Crea las tablas de módulos administrativos complementarios (`colegiados_normas`, `miembros_consejo`, `juridicos_casos`, `juridico_carpetas`, `juridico_documentos`, `juzgamiento_procesos`, `planeacion_informes`, `programas_academicos`, `programas_documentos`, `convenios`).
   - Crea las tablas de trazabilidad y configuración (`audit_logs`, `configuracion_sistema`, `system_settings`).
   - Configura índices, triggers (`trg_peticion_before_insert`, `trg_peticion_responsable_before_insert`, `trg_protect_profiles_email`, `trg_protect_users_email`), funciones PL/pgSQL (`fn_validar_acceso_portal`, `check_user_permission`, `fn_log_audit_event`, `set_user_calendar_connection`, `disconnect_user_calendar`), políticas RLS base y los 7 buckets de Storage (`peticiones`, `miembros-consejo`, `juridico`, `juzgamiento`, `planeacion`, `programas`, `avatars`).
3. **Cargar datos iniciales (opcional para entorno de pruebas):**
   - Ejecuta `supabase/seed.sql` si deseas poblar roles, permisos y registros base de ejemplo.
   - Si utilizas Supabase Auth con un administrador inicial, crea el usuario en **Authentication -> Users** y sincronízalo con `public.users`, `public.profiles` y `public.user_permissions`.
4. **Verificar políticas RLS y Storage en Supabase:**
   - En **Storage -> Buckets**, confirma que existan los 7 buckets creados por `database/schema.sql`.
   - Si operas con RLS estricto en producción, asegúrate de configurar `SUPABASE_SERVICE_ROLE_KEY` en el servidor (Vercel / `.env`) y ajustar las políticas `USING` / `WITH CHECK` según tu modelo de autenticación.

---

### Opción alternativa (historial incremental de migraciones)

El proyecto conserva en `supabase/migrations/` la secuencia histórica paso a paso utilizada durante el desarrollo:

1. `supabase/migrations/0001_initial_schema.sql`
2. `supabase/migrations/0002_plpgsql_functions.sql`
3. `supabase/migrations/0003_rls_policies.sql`
4. `supabase/migrations/0004_restructure_roles_and_peticiones.sql`
5. `supabase/migrations/0005_miembros_consejo_and_asuntos_juridicos.sql`
6. `supabase/migrations/0006_audit_multiuser_and_drive_columns.sql`
7. `supabase/migrations/0007_sync_remote_schema_and_storage.sql`
8. `supabase/seed.sql`

---

## Despliegue en MySQL / phpMyAdmin (MySQL 8.0+ / MariaDB 10.6+)

El archivo [`database/schema_mysql.sql`](schema_mysql.sql) contiene la traducción fiel y lista para importar de todas las tablas, llaves primarias, llaves foráneas, índices y roles base del proyecto para entornos **MySQL** o **MariaDB**.

### Pasos exactos en phpMyAdmin

1. **Crear la base de datos:** en phpMyAdmin, selecciona **Nueva**, asigna un nombre (por ejemplo `unitropico_peticiones`) y elige el cotejamiento **`utf8mb4_unicode_ci`**.
2. **Abrir la pestaña Importar:** haz clic sobre la base de datos recién creada en el panel izquierdo y entra a la pestaña **Importar**.
3. **Seleccionar archivo:** carga `database/schema_mysql.sql`, mantén el juego de caracteres del archivo en `utf8` / `utf8mb4` y pulsa **Continuar** (o **Importar**).
4. **Verificar creación:** confirma en la vista **Estructura** que se hayan creado todas las tablas con motor `InnoDB` y los roles base (`root`, `admin`, `funcionario`) en la tabla `roles`.

### Notas sobre diferencias respecto a Supabase

- **Capa de acceso y autenticación:** la aplicación en producción sigue operando actualmente con **Supabase (PostgreSQL) + Vercel**. `schema_mysql.sql` deja lista la estructura relacional en MySQL (incluyendo soporte de `password_hash` en `users`/`profiles`, `JSON`, `CHAR(36)` y `FULLTEXT`); cuando se realice la migración del backend a Node/VPS, solo restará sustituir `@supabase/supabase-js` por un cliente MySQL y mover las reglas RLS/Storage a la lógica del servidor.
- **UUID y valores por defecto:** las llaves `CHAR(36)` se generan desde el backend (`crypto.randomUUID()`) para garantizar compatibilidad sin errores entre **MySQL 8.0+** y **MariaDB 10.6+**.

