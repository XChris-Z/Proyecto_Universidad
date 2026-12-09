# Plataforma Institucional de Seguimiento de Peticiones — Unitrópico

Proyecto desarrollado en el marco de la práctica profesional de Ingeniería de Sistemas, orientado a la **radicación, asignación por dependencias, control de plazos y trazabilidad de peticiones institucionales**, con respaldo de soportes y anexos en **Google Drive**.

Además del flujo central de seguimiento de peticiones, el repositorio incluye módulos administrativos y de apoyo institucional complementarios bajo una arquitectura web multipágina renderizada en servidor (SSR).

---

## Funcionalidades Principales

### 1. Seguimiento de Peticiones (núcleo)
- **Radicación y asignación multi-dependencia** (`/subir-peticion`, `/peticiones/subir`): creación de radicados, definición de fecha límite general y cálculo automático del margen interno para dependencias, con creación de subcarpetas en Supabase Storage y respaldo en **Google Drive**.
- **Control de estados y vencimientos** (`/peticiones`, `/archivos` — *Carpetas de Radicados*): monitoreo de plazos, gestión de prórrogas, revisión/aprobación de anexos por subcarpeta, cierre oficial y despacho de respuesta al solicitante.
- **Portal de Dependencias** (`/portal-responsable`, `/portal-carga`): acceso externo para oficinas responsables mediante correo institucional, código temporal de asignación y PIN de verificación para consultar instrucciones y cargar anexos.
- **Notificaciones automáticas por correo SMTP**: envío de notificaciones de asignación, recordatorios a dependencias, solicitudes de corrección de anexos y cierre de respuesta mediante Nodemailer / Google SMTP.
- **Agenda de vencimientos** (`/calendario`): vista mensual, semanal, diaria y lista con las fechas límite generales de cada radicado activo o vencido (con soporte opcional de sincronización con Google Calendar).

### 2. Módulos Administrativos Complementarios
- **Tablero resumen** (`/dashboard`): indicadores de cumplimiento de plazos, reparto prioritario y accesos rápidos.
- **Cuerpos Colegiados** (`/cuerpos-colegiados`, `/normas`): registro y consulta de acuerdos y resoluciones, con carga de PDF e importación masiva desde Excel.
- **Miembros de Consejo** (`/miembros-consejo`): control de integrantes, calidades de representación, vigencias y actas de designación o relevo.
- **Asuntos Jurídicos** (`/asuntos-juridicos`, `/juridicos`): organización jerárquica de expedientes, carga de documentos y búsqueda sobre texto extraído.
- **Fase de Juzgamiento** (`/juzgamiento`), **Planeación CSU** (`/planeacion`), **Convenios** (`/relacionamiento`) y **Programas Académicos** (`/programas`).

### 3. Control de Acceso y Trazabilidad
- **Roles y permisos (RBAC)** (`/usuarios`, `/admin/usuarios`): control granular por módulo y acción mediante matriz de permisos por usuario/rol.
- **Catálogo de dependencias** (`/dependencias`): administración de unidades y correos institucionales habilitados para reparto.
- **Registro de auditoría** (`/auditoria`): bitácora de eventos y operaciones del sistema con exportación a Excel.

---

## Stack Tecnológico

| Capa | Tecnología | Uso en el proyecto |
| :--- | :--- | :--- |
| **Framework Web** | Astro 5 (`output: 'server'`) | Enrutamiento SSR multipágina y endpoints API |
| **Lenguaje** | TypeScript | Tipado estricto en servidor, cliente y esquemas |
| **Base de Datos / Auth / Storage** | Supabase (PostgreSQL 15+) | Persistencia relacional, funciones PL/pgSQL, buckets y sesiones |
| **Respaldo de Soportes** | Google Drive API v3 (`googleapis`) | Sincronización de carpetas y subcarpetas por radicado |
| **Mensajería** | Nodemailer (Google SMTP) | Notificaciones de radicación, recordatorios y respuestas |
| **Despliegue Actual** | Vercel (`@astrojs/vercel`) | Hosting serverless SSR y variables de entorno |

---

## Estructura del Repositorio

```text
.
├── .env.example                 # Plantilla documentada de variables de entorno
├── .gitignore                   # Exclusiones de secretos, builds y archivos temporales
├── astro.config.mjs             # Configuración Astro SSR con adaptador Vercel
├── package.json                 # Dependencias y scripts (dev, build, typecheck)
├── database/
│   ├── schema.sql               # Esquema SQL consolidado para Supabase (PostgreSQL)
│   ├── schema_mysql.sql         # Esquema equivalente listo para importar en MySQL / phpMyAdmin
│   └── README.md                # Guía paso a paso para recrear la base de datos (Supabase y MySQL)
├── supabase/
│   ├── migrations/              # Historial incremental de migraciones SQL
│   └── seed.sql                 # Datos semilla iniciales de referencia
└── src/
    ├── pages/                   # Páginas SSR de la plataforma
    ├── pages/api/               # Endpoints API (peticiones, portal, almacenamiento, módulos)
    ├── lib/                     # Clientes Supabase, Google Drive, SMTP, RBAC, auditoría y utilidades
    ├── scripts/                 # Lógica de cliente desacoplada por vista
    ├── components/              # Componentes estructurales y modales reutilizables
    ├── layouts/                 # Layouts base y shell autenticado
    └── middleware/              # Verificación de sesión y control de acceso en rutas
```

---

## Instalación y Puesta en Marcha

### Requisitos previos
- **Node.js** `>= 20.0.0` y **npm**
- Proyecto en **Supabase** (PostgreSQL + Storage)
- Credenciales de **Google SMTP** (opcional para envío de correos) y **Google Drive OAuth 2.0** (opcional para respaldo en Drive)

### 1. Clonar e instalar dependencias
```bash
git clone <url-del-repositorio>
cd <nombre-del-repositorio>
npm install
```

### 2. Configurar variables de entorno
Copia `.env.example` a `.env` y completa tus credenciales:
```bash
cp .env.example .env
```
Consulta los comentarios incluidos en `.env.example` para cada bloque (`Supabase`, `Google SMTP` y `Google Drive API`).

### 3. Recrear la base de datos y buckets de Storage
Sigue el instructivo en [`database/README.md`](database/README.md) ejecutando [`database/schema.sql`](database/schema.sql) en el **SQL Editor** de Supabase para crear todas las tablas, funciones, triggers, políticas RLS y los 7 buckets de Storage (`peticiones`, `miembros-consejo`, `juridico`, `juzgamiento`, `planeacion`, `programas`, `avatars`).

### 4. Ejecutar en local o compilar
```bash
# Servidor de desarrollo en http://localhost:4321
npm run dev

# Verificación de tipos TypeScript y compilación de producción
npm run typecheck
npm run build
```

---

## Despliegue en Vercel

El proyecto está configurado para ejecutarse en **Vercel** mediante `@astrojs/vercel`:

1. Importa el repositorio en Vercel (detectará Astro automáticamente).
2. Configura en **Settings -> Environment Variables** las variables definidas en `.env.example` (`PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, credenciales `GOOGLE_SMTP_*` y `GOOGLE_DRIVE_*`).
3. Ejecuta el despliegue sobre la rama `main`.

---

## Notas Técnicas para Migración Futura (VPS Institucional + Docker + MySQL)

Esta sección documenta la hoja de ruta técnica prevista en caso de migrar la plataforma desde **Vercel + Supabase** hacia infraestructura propia (**VPS institucional con Docker y MySQL**):

1. **Contenerización y adaptador de ejecución:**
   - Sustituir `@astrojs/vercel` en `astro.config.mjs` por `@astrojs/node` en modo `standalone`.
   - Incorporar `Dockerfile` multi-stage (build de Astro + runtime Node.js ligero) y `docker-compose.yml` con los servicios de aplicación, base de datos y proxy inverso.
2. **Adaptación de capa de datos (PostgreSQL/Supabase -> MySQL):**
   - Utilizar [`database/schema_mysql.sql`](database/schema_mysql.sql) para crear la estructura en **MySQL 8.0+ / MariaDB 10.6+** (detalles de importación en [`database/README.md`](database/README.md#despliegue-en-mysql--phpmyadmin-mysql-80--mariadb-106)).
   - Reemplazar las llamadas a `@supabase/supabase-js` (`.from()`, `.rpc()`) por un conector o ORM compatible con **MySQL** (por ejemplo `mysql2`, Drizzle ORM o Prisma), moviendo las validaciones de acceso (RLS) y la lógica de triggers a la capa de servidor.
3. **Autenticación y almacenamiento de archivos:**
   - Reemplazar Supabase Auth por autenticación propia basada en sesiones firmadas o JWT con cookies `HttpOnly` aprovechando el campo `password_hash` ya contemplado en `schema_mysql.sql`.
   - Sustituir Supabase Storage por almacenamiento en volumen persistente Docker o directamente sobre **Google Drive API** manteniendo las rutas lógicas por radicado.

### Despliegue en MySQL / phpMyAdmin (referencia rápida)

1. Crea una base de datos en **phpMyAdmin** con cotejamiento `utf8mb4_unicode_ci` y selecciónala.
2. Abre la pestaña **Importar**, selecciona [`database/schema_mysql.sql`](database/schema_mysql.sql) y ejecuta.
3. Consulta [`database/README.md`](database/README.md) para ver el detalle completo de compatibilidad MySQL/MariaDB y las diferencias cubiertas respecto a Supabase.
