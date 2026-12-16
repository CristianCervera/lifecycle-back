# Lifecycle · API

Backend en **Node.js + Express 5 + TypeScript + PostgreSQL (Drizzle ORM)** para la app de seguimiento del **Método de la Ovulación Billings**.
Frontend: [`lifecycle`](https://github.com/CristianCervera/lifecycle).

## Puesta en marcha

```bash
npm install
cp .env.example .env          # ajusta secretos / SMTP
npm run db:seed               # aplica migraciones y crea el superadmin (SEED_ADMIN_*)
npm run dev                   # http://localhost:4000
```

Sin `DATABASE_URL` se usa **PostgreSQL embebido (PGlite)** guardado en `./.pgdata`, así que no hace falta instalar nada para desarrollar.
En producción define `DATABASE_URL=postgres://…`; las migraciones se aplican al arrancar.

Sin `SMTP_HOST` los correos **no se envían**: se imprimen en la consola (por ejemplo, el enlace para restablecer la contraseña).

| Script | Qué hace |
| --- | --- |
| `npm run dev` | Servidor con recarga |
| `npm test` | Tests (Vitest + Supertest, BD en memoria) |
| `npm run build` / `npm start` | Compila a `dist/` y arranca |
| `npm run db:generate` | Genera una migración tras cambiar `src/db/schema.ts` |
| `npm run db:migrate` | Aplica migraciones |
| `npm run db:seed` | Crea el admin inicial (`SEED_ADMIN_*`) |

## Despliegue en Render

El archivo [`render.yaml`](render.yaml) (Blueprint) crea todo de una vez en la región de Frankfurt:

| Recurso | Tipo | URL |
| --- | --- | --- |
| `lifecycle-db` | PostgreSQL | interna |
| `lifecycle-billings-api` | Web service Node (este repo) | `https://lifecycle-billings-api.onrender.com` |
| `lifecycle-billings` | Static site (repo `lifecycle`) | `https://lifecycle-billings.onrender.com` ← **la app** |

El sitio estático reenvía `/api/*` a la API, así que la app y la API comparten origen: no hay CORS y la cookie de sesión funciona también en Safari/iPhone.

### 1. Correo con Resend
1. Crea una cuenta en resend.com → **Domains → Add domain** y añade los registros DNS que te indique (si no tienes dominio, `onboarding@resend.dev` solo puede enviar a tu propio email: sirve para probar).
2. **API Keys → Create API key** (permiso *Sending access*). Guarda la clave `re_…`.

### 2. Crear el Blueprint
1. Fusiona el código en `main` en **los dos** repos (Render despliega desde `main`).
2. En render.com: **New → Blueprint**, conecta GitHub y da acceso a `lifecycle` y `lifecycle-back`. Elige `lifecycle-back`.
3. Render pedirá los valores marcados como secretos:
   - `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` (mín. 8 caracteres), `SEED_ADMIN_FIRST_NAME` → el **superadmin**, que se crea solo al arrancar (o se promociona si ya existía como instructor). La contraseña de una cuenta existente nunca se sobrescribe.
   - `SMTP_PASS` → la API key de Resend.
   - `MAIL_FROM` → p. ej. `Lifecycle <no-reply@tudominio.com>` (dominio verificado en Resend).
4. **Apply**. Los secretos JWT se generan automáticamente y las migraciones se aplican en cada arranque.

### 3. Comprobar
- `https://lifecycle-billings-api.onrender.com/api/health` → `{"status":"ok"}`
- Abre `https://lifecycle-billings.onrender.com`, entra con el admin y crea un usuario (o regístrate desde `/register`).
- Si un nombre de servicio estaba ocupado, Render le añade un sufijo a la URL: actualiza en `render.yaml` el *rewrite* de `/api/*`, `APP_URL` y `CORS_ORIGINS` con las URLs reales y vuelve a sincronizar el Blueprint.

### Recordatorios diarios (notificaciones push)
Cada usuario los activa en **Ajustes → Recordatorio diario** y elige la hora (en su zona horaria). Solo se envían si ese día aún no ha registrado su observación, como máximo una vez al día.

- Las claves VAPID se generan solas en el primer arranque y se guardan en la base de datos (o defínelas con `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`; si las cambias, cada dispositivo tendrá que volver a activar las notificaciones).
- La API revisa los recordatorios cada minuto **mientras está despierta**. En el plan gratuito se duerme, así que hay que despertarla desde fuera:
  1. En `lifecycle-billings-api` → *Environment*, copia el valor de `CRON_SECRET` (Render lo genera).
  2. En [cron-job.org](https://cron-job.org) (gratis) crea un cron **cada 5 minutos**: método `POST`, URL `https://lifecycle-billings-api.onrender.com/api/internal/reminders/run`, cabecera `Authorization: Bearer <CRON_SECRET>`.
  3. De paso, esto mantiene la API despierta y evita la espera de ~1 min tras un rato sin uso.
- En iPhone/iPad (iOS 16.4+) las notificaciones solo funcionan con la app **añadida a la pantalla de inicio**; la pantalla de Ajustes lo explica.

### Plan gratuito: límites
- La API se **duerme tras 15 min** sin tráfico; la primera petición tarda ~1 min en despertar.
- La **base de datos gratuita caduca** al cabo de un tiempo (Render avisa por email). Para uso real pasa `lifecycle-db` y la API a un plan de pago (Basic-256mb y Starter).
- Dominio propio: añádelo al static site en *Settings → Custom Domains* y cambia `APP_URL`/`CORS_ORIGINS`.

## Roles y flujo de alta

| Rol | Qué puede hacer |
| --- | --- |
| **SUPERADMIN** | CRUD completo de todos los instructores y usuarios: crear (con contraseña inicial), ver, editar (nombre, email, idioma, estado, contraseña, **rol** e **instructor** asignado) y eliminar. Es la cuenta de `SEED_ADMIN_EMAIL`. |
| **Instructor** (rol interno `ADMIN`) | CRUD completo **solo de sus usuarios**: crearlos, añadir a su tutoría cuentas ya registradas, ver su gráfica, comentarla, editarlos, desactivarlos y eliminarlos. |
| **USER** | Registra sus observaciones, ve su gráfica, descarga sus datos y puede eliminar su cuenta. |

- Al eliminar o degradar a un instructor, sus usuarios quedan sin instructor para que el superadmin los reasigne.
- Si `SEED_ADMIN_EMAIL` apunta a un instructor existente, al arrancar se promociona a superadmin (conserva su contraseña).

Las cuentas se crean de dos formas, y las dos quedan `ACTIVE` al momento:

1. **Registro abierto** (`/register`): cualquiera crea su cuenta de usuario, que empieza sin instructor.
2. **Alta por el administrador o un instructor**: rellena los datos y una **contraseña inicial** que facilita a la persona. Se envía un correo de bienvenida (sin la contraseña) con el enlace de acceso; la persona puede cambiarla en Ajustes o usar «¿Olvidaste tu contraseña?».

Las cuentas antiguas creadas por invitación que nunca se completaron (`PENDING`) se activan al recuperar la contraseña o cuando el personal les asigna una.

## Autenticación

- Access token JWT de corta duración (`Authorization: Bearer`).
- Refresh token opaco en cookie `httpOnly` (`lc_rt`, path `/api/auth`), **rotado** en cada uso, guardado hasheado (SHA-256); si se reutiliza uno ya rotado se revocan todas las sesiones.
- Contraseñas con bcrypt; rate limit en login, registro y recuperación.
- Recuperación de contraseña por correo.

## Lógica Billings (`src/domain/billings.ts`)

- Un ciclo empieza el primer día de sangrado menstrual (leve/moderado/abundante).
- **Sellos**: `RED` sangrado · `SPOTTING` manchado · `GREEN` seco · `WHITE` moco (posible fertilidad, también Pico y P+1..P+3) · `YELLOW` flujo invariable post-pico · `NONE` sin registro.
- **Día Pico**: el que marque el usuario; si no, el último día con sensación resbaladiza o moco transparente-elástico seguido de un cambio. Fértil hasta el final de P+3.
- Estadísticas solo con ciclos completos.

> Herramienta educativa: no sustituye a una instructor cualificada ni al consejo médico.

## API

| Método | Ruta | Rol |
| --- | --- | --- |
| POST | `/api/auth/login` · `/refresh` · `/logout` | — |
| POST | `/api/auth/register` | — |
| POST | `/api/auth/forgot-password` · `/reset-password` | — |
| GET / PATCH | `/api/auth/me` · POST `/api/auth/me/password` | autenticado |
| GET | `/api/observations?from&to` | USER |
| PUT / DELETE | `/api/observations/:date` | USER |
| GET | `/api/cycles?today&limit` | USER |
| GET · POST | `/api/feedback` · `/api/feedback/:id/read` | USER |
| GET | `/api/admin/stats` · `/api/admin/users?role&adminId` | ADMIN, SUPERADMIN |
| GET | `/api/admin/instructors` | SUPERADMIN |
| POST | `/api/admin/users` (alta con contraseña inicial) | ADMIN, SUPERADMIN |
| GET / PATCH / DELETE | `/api/admin/users/:id` | ADMIN, SUPERADMIN |
| GET | `/api/admin/users/:id/observations` · `/cycles` | ADMIN, SUPERADMIN |
| GET / POST | `/api/admin/users/:id/feedback` · DELETE `/api/admin/feedback/:id` | ADMIN, SUPERADMIN |
| GET | `/api/push/public-key` | autenticado |
| POST / DELETE | `/api/push/subscriptions` | autenticado |
| GET / PUT | `/api/reminders` · POST `/api/reminders/test` | autenticado |
| POST | `/api/internal/reminders/run` (Bearer `CRON_SECRET`) | cron externo |

Errores: `{ "error": { "code": "INVALID_CREDENTIALS", "details"?: … } }` — el frontend traduce el `code`.
