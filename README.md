# Lagerpuls: Real-Time Supply Chain & Warehouse Inventory System

Every stock movement in every warehouse appears live in the browser, within milliseconds.
Supplier deliveries, handheld cycle counts and cold-store sensors arrive through **Apache NiFi**.
Staff sign in with their **Active Directory / LDAP** account. Personal data is handled **GDPR (DSGVO)**-compliant.

![Dashboard](docs/dashboard.png)

**Stack:** TypeScript · React 19 · Tailwind CSS 4 · Node.js / Express 5 · Socket.IO · PostgreSQL 17 · MongoDB 7 · Apache NiFi · LDAP / Active Directory · Docker · GitHub Actions · Vitest

## Features

**Inventory**
- Stock per warehouse → location → lot, with expiry dates and quantities that are reserved but still on hand.
- Every change goes through one movement engine: receipt, pick, transfer, adjustment, return. Every movement is kept in an append-only ledger.
- Stock can never go negative. Row locks (`SELECT … FOR UPDATE`) plus a `CHECK` constraint prevent overselling, even with many concurrent picks (covered by a test).
- Location capacity limits and zones (receiving, storage, picking, cold, quarantine, shipping).
- Barcode / EAN scanning: works with any USB or Bluetooth scanner that acts as a keyboard.
- Adjustments need a reason. Operators may adjust at most 50 units; a manager must approve anything above that.

**Supply chain**
- **Purchase orders:** draft → ordered → partially received → received. Over-delivery is refused.
- **Reorder planning:** finds products at or below their reorder point, counts quantities already on order, suggests an order quantity, and creates one draft PO per supplier in one click.
- **Sales orders:** allocation is **FEFO** (first-expired, first-out), then picking zone before bulk storage. It never takes stock from quarantine and never takes expired lots. If any line is short, nothing is reserved. After allocation come the pick list, picking and shipping with carrier and tracking number.

**Real-time (Socket.IO)**
- Movements, stock totals, order status changes, NiFi messages and sensor readings are pushed to all open browsers.
- Each browser subscribes to one warehouse or to all of them, so Köln doesn't receive Düsseldorf's traffic.
- Live alerts: low stock, out of stock, and **cold-chain breaches** (the sensor reading is checked against the limits of the products currently stored at that location).

**Integration (Apache NiFi)**: see [nifi/README.md](nifi/README.md)
- `POST /api/ingest/asn`: advance shipping notices, either free receipts or matched to a PO.
- `POST /api/ingest/stock-count`: cycle counts; differences are booked as adjustments automatically.
- `POST /api/ingest/telemetry`: temperature and humidity readings, stored in MongoDB.
- API-key authentication (compared in constant time). Idempotent by `externalId`, so NiFi retries never book twice. Rejected messages are recorded and shown in the UI.

**Security & identity**
- LDAP / Active Directory login (OpenLDAP `groupOfNames` and AD `memberOf`). Directory groups map to roles: viewer < operator < manager < admin.
- Directory passwords are never stored. Local accounts remain available, e.g. a break-glass admin.
- JWT sessions, role checks on every route, input validation with Zod, LDAP filter escaping (RFC 4515), login rate limiting, Helmet security headers, secrets redacted from logs.

**GDPR / DSGVO**
- Art. 15/20: every user can download their own data as JSON.
- Art. 17: erasure pseudonymises the person. The stock ledger stays intact because it is subject to the retention rules in § 257 HGB / § 147 AO.
- Storage limitation: audit entries are pseudonymised after `AUDIT_RETENTION_DAYS`, and a MongoDB TTL index deletes telemetry automatically.
- Audit trail in MongoDB: who changed what, when, and from which IP.

**UI**: German / English, warehouse switcher, CSV export (Excel-compatible), printable pick lists.

## Architecture

```mermaid
flowchart LR
  subgraph Sources
    SFTP[Supplier SFTP / EDI]
    MQTT[Cold-store sensors MQTT]
    HH[Handheld scanners]
  end
  SFTP & MQTT & HH --> NIFI[Apache NiFi]
  NIFI -- "REST + API key, idempotent" --> API
  AD[(Active Directory / LDAP)] -- bind + groups --> API
  subgraph Lagerpuls
    API[Express API<br/>movement engine, orders, auth]
    BUS((event bus))
    WS[Socket.IO]
    API --> BUS --> WS
  end
  API -- "transactions, row locks" --> PG[(PostgreSQL<br/>stock, ledger, orders)]
  API -- "audit trail, telemetry (TTL)" --> MG[(MongoDB)]
  WS -- live events --> UI[React + Tailwind]
  UI -- REST --> API
```

PostgreSQL holds everything that must be consistent (stock, ledger, orders). MongoDB holds append-only, high-volume, loosely structured data (audit events, sensor time series).
Services publish to the event bus only **after** a transaction commits, so a browser never sees a change that was rolled back.

## Run it

**Quick start (no Docker needed).** An embedded PostgreSQL starts automatically, and the audit log and telemetry live in memory:

```bash
npm install
npm run dev            # API :4100 + web :5173
```

Open http://localhost:5173 and sign in as `admin`, `manager`, `operator` or `viewer` with the password `lagerpuls-demo`.
Then send the NiFi sample messages: `./nifi/send-samples.sh`

**Full stack** (PostgreSQL, MongoDB, OpenLDAP, optionally NiFi):

```bash
cp .env.example .env          # set real secrets
docker compose up -d --build
docker compose exec app node server/dist/db/seed.js     # optional demo data
docker compose --profile nifi up -d                      # optional, ~2 GB RAM
```

LDAP demo users (password `Lagerpuls#2026`): `lena.schmidt` (admin), `jonas.weber` (manager), `mehmet.yilmaz` (operator).

## Tests

```bash
npm test          # 41 API tests + 7 UI tests
npm run lint && npm run typecheck
```

The API tests run against a **real PostgreSQL** (embedded locally, a service container in CI), a real in-process **LDAP server** and real **Socket.IO** clients. They cover:
concurrent picks that must not oversell, FEFO allocation, the all-or-nothing rollback, over-delivery, NiFi idempotency and rejections, cold-chain alerts,
LDAP group mapping and filter injection, rate limiting, GDPR export, erasure and retention, and warehouse-scoped live events.
The MongoDB event store has a contract test that CI runs against MongoDB 7.

**CI** (GitHub Actions): lint → typecheck → `npm audit` → API tests on PostgreSQL 17 + MongoDB 7 → UI tests → Docker image (pushed to GHCR on `main`).

## Project layout

```
server/src
  services/     inventory.ts (movement engine), orders.ts (PO/SO, FEFO), ingest.ts (NiFi)
  auth/         ldap.ts (LDAP/AD), auth.ts (JWT, roles)
  events/       store.ts (MongoDB + in-memory), bus.ts
  routes/       REST endpoints
  realtime.ts   Socket.IO rooms per warehouse
  db/           migrations, seed (automotive parts, Köln & Düsseldorf)
web/src         React pages, live-data provider, i18n
nifi/           flow guide + sample payloads
deploy/ldap     demo directory
```

---

**Kurzfassung (DE):** Lagerpuls ist ein Echtzeit-Lagerverwaltungssystem mit Chargen- und MHD-Führung, FEFO-Kommissionierung,
Bestellvorschlägen, Wareneingang per Apache NiFi (ASN, Inventur, Kühlraumsensoren), Anmeldung über Active Directory
und DSGVO-Funktionen (Auskunft, Löschung, Aufbewahrungsfristen). Stack: React, TypeScript, Tailwind, Node.js/Express,
PostgreSQL, MongoDB, Docker und CI/CD mit GitHub Actions.
