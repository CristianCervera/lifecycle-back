# Lifecycle · API

Backend en **Node.js + Express 5 + TypeScript + PostgreSQL (Drizzle ORM)** para la app de seguimiento del **Método de la Ovulación Billings**.
Frontend: [`lifecycle`](https://github.com/CristianCervera/lifecycle).

## Puesta en marcha

```bash
npm install
cp .env.example .env          # ajusta secretos / SMTP
npm run db:seed               # aplica migraciones y crea la primera administradora
npm run dev                   # http://localhost:4000
```

Sin `DATABASE_URL` se usa **PostgreSQL embebido (PGlite)** guardado en `./.pgdata`, así que no hace falta instalar nada para desarrollar.
En producción define `DATABASE_URL=postgres://…`; las migraciones se aplican al arrancar.

Sin `SMTP_HOST` los correos **no se envían**: se imprimen en la consola (incluido el enlace de invitación).

| Script | Qué hace |
| --- | --- |
| `npm run dev` | Servidor con recarga |
| `npm test` | Tests (Vitest + Supertest, BD en memoria) |
| `npm run build` / `npm start` | Compila a `dist/` y arranca |
| `npm run db:generate` | Genera una migración tras cambiar `src/db/schema.ts` |
| `npm run db:migrate` | Aplica migraciones |
| `npm run db:seed` | Crea la admin inicial (`SEED_ADMIN_*`) |

## Roles y flujo de alta

- **ADMIN** (instructora): crea usuarias desde su panel, ve solo a *sus* usuarias asignadas, revisa sus gráficas, les deja comentarios y puede desactivarlas o eliminarlas.
- **USER**: registra sus observaciones diarias y ve su gráfica.

No hay registro público. La admin crea la cuenta (`PENDING`) → se envía un correo con un enlace de un solo uso (`/invite/:token`, caduca en `INVITATION_TTL_HOURS`) → la usuaria elige contraseña y la cuenta pasa a `ACTIVE`.

## Autenticación

- Access token JWT de corta duración (`Authorization: Bearer`).
- Refresh token opaco en cookie `httpOnly` (`lc_rt`, path `/api/auth`), **rotado** en cada uso, guardado hasheado (SHA-256); si se reutiliza uno ya rotado se revocan todas las sesiones.
- Contraseñas con bcrypt; rate limit en login, invitaciones y recuperación.
- Recuperación de contraseña por correo.

## Lógica Billings (`src/domain/billings.ts`)

- Un ciclo empieza el primer día de sangrado menstrual (leve/moderado/abundante).
- **Sellos**: `RED` sangrado · `SPOTTING` manchado · `GREEN` seco · `WHITE` moco (posible fertilidad, también Pico y P+1..P+3) · `YELLOW` flujo invariable post-pico · `NONE` sin registro.
- **Día Pico**: el que marque la usuaria; si no, el último día con sensación resbaladiza o moco transparente-elástico seguido de un cambio. Fértil hasta el final de P+3.
- Estadísticas solo con ciclos completos.

> Herramienta educativa: no sustituye a una instructora cualificada ni al consejo médico.

## API

| Método | Ruta | Rol |
| --- | --- | --- |
| POST | `/api/auth/login` · `/refresh` · `/logout` | — |
| GET / POST | `/api/auth/invitations/:token` · `/:token/accept` | — |
| POST | `/api/auth/forgot-password` · `/reset-password` | — |
| GET / PATCH | `/api/auth/me` · POST `/api/auth/me/password` | autenticado |
| GET | `/api/observations?from&to` | USER |
| PUT / DELETE | `/api/observations/:date` | USER |
| GET | `/api/cycles?today&limit` | USER |
| GET · POST | `/api/feedback` · `/api/feedback/:id/read` | USER |
| GET | `/api/admin/stats` · `/api/admin/users` | ADMIN |
| POST | `/api/admin/users` (invitar) | ADMIN |
| GET / PATCH / DELETE | `/api/admin/users/:id` | ADMIN |
| POST | `/api/admin/users/:id/resend-invitation` | ADMIN |
| GET | `/api/admin/users/:id/observations` · `/cycles` | ADMIN |
| GET / POST | `/api/admin/users/:id/feedback` · DELETE `/api/admin/feedback/:id` | ADMIN |

Errores: `{ "error": { "code": "INVALID_CREDENTIALS", "details"?: … } }` — el frontend traduce el `code`.
