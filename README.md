# Nexora — Incident & Signed-Webhook Orchestrator

Nexora is a multi-service incident tracking and reliable webhook orchestration platform built with **Next.js 15**, **Express**, **Prisma + PostgreSQL**, **BullMQ + Redis**, **Prometheus**, and a full **DevSecOps CI/CD pipeline** (Semgrep SAST, Trivy vulnerability/secret/IaC scanning, and PM2 zero-downtime deployment).

---

## Architecture

```mermaid
flowchart LR
    UI["Next.js Web UI (:3000)"] -->|"API Proxy"| API["Express API Service (:4000)"]
    API -->|"Read/Write"| PG[("PostgreSQL 16 (Prisma)")]
    API -->|"Cache (X-Cache: HIT/MISS)"| RD[("Redis 7")]
    API -->|"Enqueue Jobs"| RD
    RD -->|"BullMQ Queues"| WK["Background Worker"]
    WK -->|"SLA Escalation & HMAC-SHA256 Webhooks"| EXT["External Webhook Target"]
    WK -->|"Persist Delivery Logs"| PG
    API -->|"/metrics"| PROM["Prometheus Metrics"]
```

### Services

| Component | Path | Stack | Responsibilities |
| :--- | :--- | :--- | :--- |
| **Web UI** | `src/` | Next.js 15, React 19, TypeScript, Zod | Incident dashboard, job retry controls, telemetry view, and BFF API proxy routes |
| **API Service** | `services/api/` | Express, Prisma, Zod, Helmet, `ioredis`, `prom-client` | Incident CRUD (`P1`/`P2`/`P3`), Redis read-through caching, BullMQ job scheduling, telemetry & `/metrics` |
| **Worker Service** | `services/worker/` | Node.js, BullMQ, Prisma, `node:crypto` | Processes `task-reminders` (SLA escalation) and `task-webhooks` (exponential backoff + `sha256=` HMAC signatures) |
| **Database & Queue** | `prisma/`, `docker-compose.yml` | PostgreSQL 16, Redis 7 | Relational `Task` and `JobLog` persistence, AOF-backed Redis queues on an isolated `backend` network |

---

## Key Features

- **Incident Lifecycle Management:** Track incidents with severities (`P1`, `P2`, `P3`), statuses (`OPEN`, `INVESTIGATING`, `MITIGATED`, `RESOLVED`), target service tags, and SLA due timestamps.
- **Reliable Signed Webhooks:** Outbound webhooks (`created`, `updated`, `test`) are queued in BullMQ with 3 retry attempts and exponential backoff, signed using **HMAC-SHA256** (`WEBHOOK_SECRET`), and recorded in `JobLog` with HTTP status and latency (`durationMs`).
- **SLA Escalation Reminders:** Scheduled delayed jobs trigger SLA escalation reminders for unresolved incidents and skip automatically if resolved beforehand.
- **Redis Caching & Observability:** Read-through cache (`X-Cache: HIT` / `MISS`) with automatic invalidation on mutations, deep `/health` checks (Postgres + Redis), `/telemetry` queue depth & delivery success rates, and Prometheus `/metrics` (`nexora_api_http_requests_total`).
- **Network-Segmented Docker Setup:** `docker-compose.yml` isolates `postgres`, `redis`, and `worker` inside an internal `backend` network while exposing only `web` on `127.0.0.1:3000`.

---

## DevSecOps CI/CD Pipeline

Defined in [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml):

1. **Build & Typecheck (`ci`):** Installs dependencies, generates Prisma client, and runs `tsc --noEmit` + production builds across Web, API, and Worker on Node 24.
2. **SAST (`sast-semgrep`):** Runs Semgrep with `p/typescript`, `p/javascript`, and `p/owasp-top-ten` rulesets.
3. **Filesystem & IaC Gate (`trivy-fs-scan`):** Scans for vulnerabilities, hardcoded secrets, and IaC misconfigurations; fails the pipeline on `CRITICAL` findings.
4. **Container Build & Image Scan (`docker-build-and-scan`):** Builds multi-service Docker images (`nexora-web`, `nexora-api`, `nexora-worker`) and scans images with Trivy.
5. **Production Deploy (`deploy`):** Deploys via SSH on `main` pushes, runs `prisma migrate deploy`, reloads PM2 cluster processes (`ecosystem.config.js`), and smoke-tests `/api/health`.

---

## Getting Started

### Option 1: Full Multi-Service Stack with Docker Compose

```bash
git clone https://github.com/HarriiM04/Nexora.git
cd Nexora
docker compose up --build -d
```

- Web Dashboard: `http://127.0.0.1:3000`
- Check health: `curl http://127.0.0.1:3000/api/health`

### Option 2: Local Development

1. **Configure environment variables:**
   ```bash
   cp .env.example .env
   ```
   Update `DATABASE_URL` in `.env` (and optionally `REDIS_URL`, `API_URL`, and `WEBHOOK_SECRET`).

2. **Install, migrate, and run:**
   ```bash
   npm install
   npm run db:migrate:deploy
   npm run dev
   ```

3. **Run API & Worker services (in separate terminals):**
   ```bash
   cd services/api && npm install && npm run build && npm start
   cd services/worker && npm install && npm run build && npm start
   ```

---

## Environment Variables

| Variable | Default / Example | Used By | Description |
| :--- | :--- | :--- | :--- |
| `DATABASE_URL` | `postgresql://nexora:change_me@localhost:5432/nexora?schema=public` | Web, API, Worker | PostgreSQL connection string |
| `REDIS_URL` | `redis://localhost:6379` | API, Worker | Redis URL for cache and BullMQ queues |
| `API_URL` | `http://api:4000` | Web | Upstream Express API URL |
| `PORT` | `3000` / `4000` | Web / API | Service listening port |
| `WEBHOOK_SECRET` | `nexora-dev-signing-secret` | Worker | Secret used to compute HMAC-SHA256 webhook signatures |

---

## Core API Endpoints

| Method | Path | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Postgres & Redis readiness probe |
| `GET` | `/metrics` | Prometheus metrics endpoint |
| `GET` | `/telemetry` | Incident counts, queue depths, and webhook delivery success rate |
| `GET` / `POST` | `/tasks` | List incidents (Redis cached) or create an incident + enqueue jobs |
| `PATCH` | `/tasks/:id` | Update incident status/severity and emit `updated` webhook |
| `POST` | `/tasks/:id/test-webhook` | Trigger a signed test webhook delivery |

---

## Production PM2 Deployment (Ubuntu)

```bash
git clone https://github.com/HarriiM04/Nexora.git /var/www/nexora
cd /var/www/nexora
cp .env.example .env   # configure DATABASE_URL
npm run deploy         # npm ci, prisma migrate deploy, next build, pm2 startOrReload + save
```
