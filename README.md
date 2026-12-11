# Clinic Appointment System

**A production-minded REST API for running a clinic: patients book slots, reception staff run the day, and doctors see patients and record consultations.** Four roles, a full appointment lifecycle, time-zone-aware scheduling, and the engineering around it: tests, rate limiting, security hardening, graceful shutdown, and Docker.

![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)
![Node.js 24](https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white)
![Express 5](https://img.shields.io/badge/Express-5-000000?logo=express)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![Prisma 7](https://img.shields.io/badge/Prisma-7-2D3748?logo=prisma)
![Docker](https://img.shields.io/badge/Docker-ready-2496ED?logo=docker&logoColor=white)

## Live demo

**[Open the interactive API docs (Swagger UI)](https://clinicappointmentsystem-4aaf4.containers.snapdeploy.app/api-docs)**

The API is deployed on a free tier with a Neon PostgreSQL database, so the first request after a quiet period can take up to a minute while the container wakes up. To try it, register a patient with `POST /api/auth/register`, log in with `POST /api/auth/login`, click **Authorize** and paste the token, then try `GET /api/doctors`.

## Highlights

- **Role-based access control.** JWT authentication with four roles (patient, doctor, receptionist, admin). Ownership is enforced too: a doctor can only act on their own appointments, and a patient only sees their own records.
- **Correct under concurrency.** Double-booking is blocked by a partial unique index in PostgreSQL, not just application code. Every status change is a guarded update, so two simultaneous requests can't both succeed, and approving a reschedule runs in a transaction.
- **Time-zone-aware scheduling.** Times are stored in UTC and interpreted in the clinic's time zone. Slots are generated from weekly schedules plus per-date exceptions, with a 5-minute buffer between visits.
- **Unit and integration tests.** Unit tests cover the time and validation helpers. Integration tests use `supertest` against a real PostgreSQL database and cover authentication, role checks, every appointment workflow, and a concurrency test.
- **Rate limiting.** A global limit on all API routes and a stricter, configurable limit on authentication endpoints.
- **Security by default.** `helmet` headers, CORS locked to one origin, bcrypt password hashing, one-hour tokens, strict input validation, and admin-only creation of staff accounts.
- **Built to be deployed.** Fail-fast environment validation, health and database health endpoints, graceful shutdown on `SIGTERM` and `SIGINT`, and a multi-stage Docker image that runs as a non-root user with a built-in health check.

## Features

- **Doctor availability**: weekly schedules plus per-date exceptions (days off, partial-day blocks, extra working days).
- **Slot generation and booking**: patients see a doctor's open slots for a date and book one.
- **Appointment workflow**: doctors and receptionists confirm or decline requests, check patients in on the day, and mark no-shows. Doctors complete the visit.
- **Reschedule requests**: patients request a new time; the doctor or a receptionist approves or declines (with an optional reason).
- **Consultation records**: diagnosis, notes, prescription, and requested tests, readable by the treating doctor and the patient.

## Tech stack

| Area                 | Technology                                             |
| -------------------- | ------------------------------------------------------ |
| Runtime              | Node.js 24 (ES modules), run through `tsx`             |
| Web framework        | Express 5, with `helmet`, `cors`, `express-rate-limit` |
| Database             | PostgreSQL via Prisma 7 and `@prisma/adapter-pg`       |
| Auth                 | `jsonwebtoken` (1-hour tokens), `bcryptjs`             |
| Dates and time zones | `date-fns`, `date-fns-tz`                              |
| Tests                | Node's built-in test runner and `supertest`            |
| Deployment           | Docker (multi-stage build) and Docker Compose          |

## Roles

| Role           | How the account is created                | Can do                                                                                                                                                                                          |
| -------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PATIENT`      | Self-registration at `/api/auth/register` | Book, view, cancel, and reschedule own appointments; read own consultations                                                                                                                     |
| `DOCTOR`       | Created by an admin                       | Manage own schedule, view own appointments by date, confirm or decline requests, check in, mark no-shows, complete visits, write consultations, review reschedule requests for own appointments |
| `RECEPTIONIST` | Created by an admin                       | Manage any doctor's schedule, view all appointments by date, confirm or decline requests, check patients in, mark no-shows, review all reschedule requests                                      |
| `ADMIN`        | `npm run admin:create`                    | Create doctor and receptionist accounts                                                                                                                                                         |

## Appointment lifecycle

```
REQUESTED ──► CONFIRMED ──► CHECKED_IN ──► COMPLETED
    │             │
    │             └──► NO_SHOW
    ├──► DECLINED
    └──► CANCELLED   (also reachable from CONFIRMED)
```

| Transition                               | Who                        | Endpoint                               |
| ---------------------------------------- | -------------------------- | -------------------------------------- |
| `REQUESTED` → `CONFIRMED`                | Doctor (own), Receptionist | `PATCH /api/appointments/:id/confirm`  |
| `REQUESTED` → `DECLINED`                 | Doctor (own), Receptionist | `PATCH /api/appointments/:id/decline`  |
| `REQUESTED` or `CONFIRMED` → `CANCELLED` | Patient (own)              | `PATCH /api/appointments/:id/cancel`   |
| `CONFIRMED` → `CHECKED_IN`               | Doctor (own), Receptionist | `PATCH /api/appointments/:id/check-in` |
| `CONFIRMED` → `NO_SHOW`                  | Doctor (own), Receptionist | `PATCH /api/appointments/:id/no-show`  |
| `CHECKED_IN` → `COMPLETED`               | Doctor (own)               | `PATCH /api/appointments/:id/complete` |

### Scheduling rules

- Appointments are **30 minutes** long, and a new slot starts every **35 minutes**, which leaves a 5-minute buffer between visits.
- All schedule times are interpreted in the clinic's time zone, **`Africa/Cairo`** (set in `src/constants/timezone.js`). Timestamps are stored in UTC.
- Dates are `YYYY-MM-DD` and times are 24-hour `HH:mm`.
- A doctor's weekly schedule rejects overlapping periods on the same day.
- Schedule exceptions:
  - `UNAVAILABLE` without times blocks the whole day.
  - `UNAVAILABLE` with `startTime` and `endTime` blocks only that window.
  - `EXTRA_WORKING_DAY` (times required) replaces the regular schedule for that date.
- Slots held by `REQUESTED`, `CONFIRMED`, or `CHECKED_IN` appointments are unavailable. A partial unique index on `(doctorId, startTime)` enforces this in PostgreSQL. Declining or cancelling an appointment frees its slot.
- A request can only be confirmed before its time has passed, and a no-show can only be recorded once the appointment has started.
- A patient can have only one pending reschedule request per appointment.
- Check-in is only allowed on the appointment's scheduled date.

## Getting started

### Prerequisites

- Node.js 24 (the Dockerfile uses `node:24`)
- A running PostgreSQL database

### Setup

```bash
git clone https://github.com/mostafa-aborizka/ClinicAppointmentSystem.git
cd ClinicAppointmentSystem

npm install
cp .env.example .env      # then fill in the values (see below)

npx prisma generate       # generates the Prisma client into ./generated
npm run migrate:deploy    # applies the migrations
npm run dev               # starts the server with auto-reload
```

The API listens on `http://localhost:3000` by default. Check it with:

```bash
curl http://localhost:3000/health
curl http://localhost:3000/health/db
```

### Environment variables

| Variable                                      | Required                | Description                                                                                      |
| --------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                                | Yes                     | PostgreSQL connection string                                                                     |
| `JWT_SECRET`                                  | Yes                     | Secret used to sign tokens. Must be at least 32 characters (for example, `openssl rand -hex 32`) |
| `CLIENT_ORIGIN`                               | Yes                     | Frontend origin allowed by CORS (the example uses `http://localhost:5173`)                       |
| `PORT`                                        | No                      | Port to listen on. Defaults to `3000`                                                            |
| `AUTH_RATE_LIMIT`                             | No                      | Max requests to `/api/auth` per 15 minutes per client. Defaults to `10`                          |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Only for `admin:create` | Details of the first admin account                                                               |

The server refuses to start if a required variable is missing or `JWT_SECRET` is too short.

### Create the first admin

Public registration only creates patients, so the first admin is created from the command line:

```bash
ADMIN_NAME="Clinic Admin" ADMIN_EMAIL="admin@example.com" ADMIN_PASSWORD="choose-a-strong-password" \
  npm run admin:create
```

Log in as the admin, then create doctors and receptionists with `POST /api/admin/staff`.

### Optional: seed a demo doctor

```bash
npx prisma db seed
```

This creates a doctor (`doctor@example.com`) with a known password. It is meant for local development only, so don't run it against a real database.

## Running with Docker

`compose.yaml` builds and runs the API only. It does not start a database, so point `DATABASE_URL` at one that is reachable from inside the container (`localhost` there means the container itself).

```bash
# .env must provide DATABASE_URL, JWT_SECRET and CLIENT_ORIGIN
npm run migrate:deploy     # run migrations from your machine first
docker compose up --build
```

Migrations are run separately because the production image installs only runtime dependencies, which excludes the Prisma CLI. The container exposes port `3000`, runs as a non-root user, and has a health check against `/health/db`.

## Testing

The tests use a real PostgreSQL database and read their settings from `.env.test`.

1. Create a dedicated database named **`clinic-test`**. The test suite checks for this exact name, and the tests write data to it.
2. Create `.env.test` with `DATABASE_URL` (pointing at that database), `JWT_SECRET`, and `CLIENT_ORIGIN`.
3. Apply the migrations to the test database, then run the tests:

```bash
DATABASE_URL="postgresql://user:password@localhost:5432/clinic-test" npm run migrate:deploy
npm test
```

The suite covers authentication and role checks, booking and listing appointments, the confirm, decline, no-show, reschedule, check-in, completion and consultation workflows, a concurrency test for simultaneous status changes, admin staff creation, and unit tests for the time and validation helpers.

## API documentation

Interactive docs (Swagger UI) are served by the app itself, so they are available wherever the API runs:

- [Live docs](https://clinicappointmentsystem-4aaf4.containers.snapdeploy.app/api-docs) or `http://localhost:3000/api-docs` locally: browse and try every endpoint. Log in with `POST /api/auth/login`, click **Authorize** and paste the token.
- (https://clinicappointmentsystem-4aaf4.containers.snapdeploy.app/api-docs.json) or `http://localhost:3000/api-docs.json` — the raw OpenAPI 3 spec, for Postman, code generators or other tooling.

The spec is hand-written in [`src/docs/openapi.yaml`](src/docs/openapi.yaml) and validated in the test suite, so a broken spec fails `npm test`. The docs routes use a relaxed Content-Security-Policy (Swagger UI needs inline scripts); every other route keeps the full helmet defaults.

## API reference

All endpoints are under the base URL (for example `http://localhost:3000`). Protected endpoints expect an `Authorization: Bearer <token>` header, where the token comes from `POST /api/auth/login`. Request and response bodies are JSON. Errors look like `{ "status": "error", "message": "..." }`.

### Health

| Method | Endpoint     | Auth | Description           |
| ------ | ------------ | ---- | --------------------- |
| GET    | `/health`    | None | API liveness          |
| GET    | `/health/db` | None | Database connectivity |

### Authentication

| Method | Endpoint             | Auth | Description                                                       |
| ------ | -------------------- | ---- | ----------------------------------------------------------------- |
| POST   | `/api/auth/register` | None | Register a patient (`name`, `email`, `password` of 8+ characters) |
| POST   | `/api/auth/login`    | None | Log in with `email` and `password`; returns a JWT                 |

### Admin

| Method | Endpoint           | Auth  | Description                                                           |
| ------ | ------------------ | ----- | --------------------------------------------------------------------- |
| POST   | `/api/admin/staff` | Admin | Create a doctor or receptionist (`name`, `email`, `password`, `role`) |

### Doctors, schedules and slots

| Method | Endpoint                                       | Auth                       | Description                                                       |
| ------ | ---------------------------------------------- | -------------------------- | ----------------------------------------------------------------- |
| GET    | `/api/doctors`                                 | None                       | List doctors                                                      |
| GET    | `/api/doctors/:id`                             | None                       | Get one doctor                                                    |
| GET    | `/api/doctors/:id/slots?date=YYYY-MM-DD`       | None                       | Open slots for a doctor on a date                                 |
| GET    | `/api/doctors/:id/schedules`                   | None                       | A doctor's weekly schedule                                        |
| POST   | `/api/doctors/:id/schedules`                   | Doctor (own), Receptionist | Add a weekly period (`dayOfWeek`, `startTime`, `endTime`)         |
| GET    | `/api/doctors/:id/exceptions`                  | None                       | A doctor's schedule exceptions                                    |
| POST   | `/api/doctors/:id/exceptions`                  | Doctor (own), Receptionist | Add an exception (`type`, `date`, optional `startTime`/`endTime`) |
| GET    | `/api/doctors/me/appointments?date=YYYY-MM-DD` | Doctor                     | Own appointments for a date                                       |

### Appointments

| Method | Endpoint                                         | Auth                       | Description                                                   |
| ------ | ------------------------------------------------ | -------------------------- | ------------------------------------------------------------- |
| POST   | `/api/appointments`                              | Patient                    | Book a slot (`doctorId`, `date`, `startTime`)                 |
| GET    | `/api/appointments`                              | Patient                    | List own appointments                                         |
| GET    | `/api/appointments/:id`                          | Patient                    | Get one of own appointments                                   |
| PATCH  | `/api/appointments/:id/cancel`                   | Patient                    | Cancel while `REQUESTED` or `CONFIRMED`                       |
| POST   | `/api/appointments/:id/reschedule-requests`      | Patient                    | Request a new time (`date`, `startTime`)                      |
| PATCH  | `/api/appointments/:id/confirm`                  | Doctor (own), Receptionist | Confirm a `REQUESTED` appointment that hasn't passed          |
| PATCH  | `/api/appointments/:id/decline`                  | Doctor (own), Receptionist | Decline a `REQUESTED` appointment and free its slot           |
| PATCH  | `/api/appointments/:id/check-in`                 | Doctor (own), Receptionist | Check in a `CONFIRMED` appointment on its date                |
| PATCH  | `/api/appointments/:id/no-show`                  | Doctor (own), Receptionist | Mark a `CONFIRMED` appointment as no-show once it has started |
| PATCH  | `/api/appointments/:id/complete`                 | Doctor (own)               | Complete a `CHECKED_IN` appointment                           |
| GET    | `/api/receptionist/appointments?date=YYYY-MM-DD` | Receptionist               | All appointments for a date                                   |

### Reschedule requests

| Method | Endpoint                               | Auth                 | Description                                                    |
| ------ | -------------------------------------- | -------------------- | -------------------------------------------------------------- |
| GET    | `/api/reschedule-requests`             | Doctor, Receptionist | Pending requests (doctors see only their own)                  |
| PATCH  | `/api/reschedule-requests/:id/approve` | Doctor, Receptionist | Approve and move the appointment                               |
| PATCH  | `/api/reschedule-requests/:id/decline` | Doctor, Receptionist | Decline, with an optional `declineReason` (max 500 characters) |

### Consultations

| Method | Endpoint                             | Auth                        | Description                                                                                                                 |
| ------ | ------------------------------------ | --------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| POST   | `/api/appointments/:id/consultation` | Doctor (own)                | Record `diagnosis`, `notes`, and optional `prescription` and `requestedTests` for a `CHECKED_IN` or `COMPLETED` appointment |
| GET    | `/api/appointments/:id/consultation` | Doctor (own), Patient (own) | Read a consultation                                                                                                         |
| GET    | `/api/patients/me/consultations`     | Patient                     | Own consultation history, newest first                                                                                      |

### Example: booking an appointment

```bash
# 1. Register and log in as a patient
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Sara Ali","email":"sara@example.com","password":"password123"}'

curl -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"sara@example.com","password":"password123"}'
# => { "status": "success", "data": { "token": "<JWT>" } }

# 2. See a doctor's open slots
curl "http://localhost:3000/api/doctors/1/slots?date=2026-12-14"

# 3. Book one
curl -X POST http://localhost:3000/api/appointments \
  -H "Authorization: Bearer <JWT>" \
  -H "Content-Type: application/json" \
  -d '{"doctorId":1,"date":"2026-12-14","startTime":"10:00"}'
```

## Project structure

```
.
├── prisma/
│   ├── schema.prisma        # Data model
│   ├── migrations/          # SQL migrations
│   └── seed.js              # Demo doctor seed
├── scripts/
│   └── create-admin.js      # CLI to create the first admin
├── src/
│   ├── app.js               # Express app and route wiring
│   ├── server.js            # Entry point and graceful shutdown
│   ├── config/              # Environment validation, Prisma client
│   ├── constants/           # Days of the week, clinic time zone
│   ├── middleware/          # JWT auth, role authorization, rate limiters
│   ├── routes/              # One file per resource
│   ├── services/            # Slot availability logic
│   └── utils/               # Time, time zone, and validation helpers
├── tests/                   # Integration and unit tests
├── Dockerfile
└── compose.yaml
```

## Security notes

- Passwords are hashed with bcrypt, and tokens expire after one hour.
- `helmet` sets security headers, and CORS is restricted to `CLIENT_ORIGIN`.
- All `/api` routes are limited to 100 requests per 15 minutes per client, and `/api/auth` has a stricter limit (see `AUTH_RATE_LIMIT`).
- Staff accounts can only be created by an admin, never through public registration.
- Never commit `.env` files. They are already git-ignored.

## Roadmap

- The clinic time zone is a constant. Making it configurable would allow use outside Egypt.

## License

Released under the [MIT License](LICENSE).
