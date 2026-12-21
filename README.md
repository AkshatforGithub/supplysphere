# SupplySphere

Procurement, warehouse, production planning and quality for a pump manufacturer (Pune Pump Works), in a single Next.js app on Postgres.

**Live:** https://supplysphere-blue.vercel.app

The core rule: work orders compete for the same raw material, and the system never lets them over-allocate it. Every stock change is a row in an append-only ledger, and every finished batch traces back to the supplier lots it was built from.

## What it does

| Area | Built |
|---|---|
| Suppliers & POs | Supplier catalog with prices, purchase units and lead times. POs move draft → pending approval → approved → sent → acknowledged → partially received → received. Approval limits per user; the creator can't approve their own PO (also a DB check). Optimistic locking on edits. EDI 850-style export. |
| Supplier API sandbox | Sending a PO calls a mock supplier API (modes `ok`, `flaky`, `slow`) with a timeout. Sends are idempotent per PO (`supplier_po:<id>`), retried with backoff, and dead after 5 attempts. |
| Supplier portal | Suppliers see only their own POs and lots. They acknowledge POs, promise delivery dates and see QC results. |
| Goods receipt | Idempotent on an idempotency key (a double submit returns the first receipt; duplicate attempts are logged). Over-receipt is rejected under row locks. Each line creates a quarantined lot with a QR label. |
| Quality | Inspection queue with sample size, defects and measurements. Pass releases a lot, fail rejects it, hold blocks it. Holds cascade down the lot genealogy (recursive CTE). |
| BOMs | Multi-level, versioned (draft → active → retired, one active per item). Validation catches cycles, duplicate lines, units that can't convert and bad scrap %. |
| Work orders | Release explodes the pinned BOM with scrap and unit conversion, then reserves FEFO from released lots only. Balance rows are locked `FOR UPDATE` in id order. All-or-nothing: if anything is short the release fails with a shortage list. Then issue to the line → book output (new lot + genealogy) → complete → close; cancel unreserves. |
| Inventory | Balances per item/bin/lot with DB checks `reserved ≤ on_hand` and `on_hand ≥ 0`. Append-only ledger (trigger blocks update/delete). Bin transfers, cycle counts and adjustments; adjustments over $200 wait for finance approval. |
| Dispatch | Pick released finished-goods lots, quote and book a label from a shipping sandbox, ship (deducts stock and re-checks lot status in the same transaction). |
| Planning | MRP (level-by-level gross-to-net with on-hand, open POs, safety stock and lead-time offsets), reorder points, moving-average forecast with MAD, work-centre capacity load, shortage report. Each report lists its assumptions. Selected buy signals can be raised as POs. |
| Analytics | Supplier on-time % and reject rate, inventory aging, production yield, order fulfilment, downtime. CSV export for each. |
| Integrations | CSV import of items and supplier prices (checked first, all-or-nothing, unchanged rows skipped), CSV export, QR lot labels, scan page (camera `BarcodeDetector` or typed/wedge scanner). |
| Operations | Incident checks: ledger vs balance, reservations vs reserved qty, duplicate receipts, stuck work orders, BOM problems, supplier delays, integration backlog, quality ageing. Retry and reconcile actions, plus failure drills. Append-only audit trail. |
| API | REST under `/api/v1`. Responses are `{data}` / `{data, meta}`; errors are `{error:{code,message,details,request_id}}`. Every response has an `x-request-id` header and each request logs one JSON line. OpenAPI at `/openapi.json`, Swagger UI at `/api-docs`, Postman collection in `docs/`. |

## Demo accounts

There are no passwords. Pick an account on the login page; the app sends it as the `x-demo-user` header.

| Account | Role | Home |
|---|---|---|
| `u-priya` Priya Nair | Procurement officer ($5k approval limit) | Purchase orders |
| `u-ravi` Ravi Kulkarni / `u-asha` Asha Pillai | Supplier (Deccan Steel / Precision Bearings) | Supplier portal |
| `u-arjun` Arjun Mehta | Warehouse, raw store | Receiving dock |
| `u-kavya` Kavya Reddy | Warehouse, finished goods | Receiving, dispatch |
| `u-meera` Meera Iyer | Production planner | Production board |
| `u-samir` Samir Khan | Quality inspector | Inspection queue |
| `u-anita` Anita Desai | Finance ($50k approval limit) | Approvals |
| `u-vikram` Vikram Rao | Plant head ($200k approval limit) | Plant dashboard |

A good walk-through: as **Meera**, release WO-1001 (it reserves 60 bearings). Then try WO-1002, which needs 50 bearings while only 40 are left, so it fails with a shortage. Planning & MRP shows the buy signal. As **Priya**, approve and send a PO; as **Ravi**, acknowledge it. As **Arjun**, receive it. As **Samir**, inspect the new lot. As **Kavya**, label and ship DSP-1001. Finally, as **Vikram**, open Incidents, corrupt a balance and reconcile it.

## Run locally

Needs Node 22+ and a Postgres database (Neon works).

```bash
npm install
cp .env.example .env.local   # set DATABASE_URL
npm run db:setup             # creates the schema and loads the demo data (also resets it)
npm run dev                  # http://localhost:3000
```

```bash
npm test             # vitest: 49 tests against the database, including a 10-way release race and a 500-item MRP run
npx tsc --noEmit
npx eslint .
npm run build
node scripts/gen-api-docs.mjs   # regenerates public/openapi.json and the Postman collection
```

## Layout

```
app/api/v1/…        route handlers (thin: parse, check role, call lib)
lib/                procurement, receiving, quality, boms, production, inventory, dispatch, analytics, ops
lib/planning/       MRP, reorder points, forecast, capacity (pure functions + data loading)
lib/integrations/   supplier API sandbox, shipping sandbox, CSV
db/schema.sql       tables, checks, triggers   db/seed.sql  demo plant
components/, app/*  the UI (one page per role, lot trace, scan)
tests/              vitest, one file per area
```
