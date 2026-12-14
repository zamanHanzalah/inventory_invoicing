# Ledger — Phone Inventory & Invoicing

A local-first inventory and invoicing system for phone wholesalers. Built with React + Vite, an Express API mounted inside the Vite dev server, and **SQLite via Drizzle ORM + better-sqlite3**.

```
Shipment  →  Phone models  →  IMEI intake  →  Order packing (scan IMEIs)  →  Invoice (summary + IMEI manifest)
```

## Running locally

```bash
npm install
npm run dev        # http://localhost:8080 — UI + API in one process
```

- Data lives in **`./database.sqlite`** (git-ignored). Delete the file to start from scratch; it is recreated, migrated, and re-seeded on the next `npm run dev`.
- On first run the database is seeded with a small demo dataset: 1 shipment, 3 phone models, 12 IMEIs and one draft order `ORD-<today>-001` with 2 IMEIs already scanned.

> The API is mounted by a Vite plugin (`server/api/plugin.ts`) and is only available through the dev server. `vite build` produces the static UI bundle, not a standalone server.

### Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Starts the Vite dev server with the `/api` Express routes and SQLite attached |
| `npm run db:generate` | `drizzle-kit generate` — writes a new SQL migration if `server/db/schema.ts` changed |
| `npm run db:check` | Raw-SQL constraint test: proves SQLite itself rejects bad data (bad IMEIs, prices, FKs, statuses, duplicates) |
| `npm run build` | Production build of the UI |
| `npm run lint` | ESLint |

## Database

Schema: `server/db/schema.ts` · Migrations: `drizzle/` · Config: `drizzle.config.ts` (dialect `sqlite`, storage `./database.sqlite`).

| Table | Purpose |
|---|---|
| `shipments` | Delivery header: date, supplier, notes |
| `phone_models` | Catalogue of models per shipment with unit price |
| `inventory_items` | One row per IMEI — the unit-level stock ledger |
| `orders` | Customer orders (`draft` → `packed` → `invoiced`) |
| `order_items` | Line per model in an order with quantity and price snapshot |

**Constraints (enforced in SQLite, mirrored by the API and the forms):**

- `phone_models`: `unit_price > 0 AND <= 10000`; `length(trim(model_name)) BETWEEN 1 AND 100`
- `inventory_items`: `imei` unique, exactly 15 digits; `status IN ('in_stock','sold')`; status/order consistency (`in_stock` ⇔ no order, `sold` ⇔ has order)
- `orders`: `order_number` unique; `status IN ('draft','packed','invoiced')`; non-empty number and customer
- `order_items`: `quantity > 0`; `unit_price > 0 AND <= 10000`; unique `(order_id, phone_model_id)`
- All foreign keys enforced (`PRAGMA foreign_keys = ON`), with indexes on the FK columns, `status` columns, and timestamps.

### Migrations

Migrations are generated automatically: **every time the dev server boots, `server/db/migrations.ts` compares the live Drizzle schema with the latest snapshot in `drizzle/meta/` and, if it drifted, generates the next `drizzle/NNNN_auto.sql` using drizzle-kit's own generator**, then applies any pending migrations. Editing `server/db/schema.ts` and restarting is all that's needed.

## Workflow rules

**1. Receive a shipment**
- Shipment date is required and cannot be in the future; supplier name is required.
- Phone model name is required (max 100 chars); unit price must be > 0 and ≤ 10,000.
- IMEIs must be exactly 15 digits, numeric only, and unique across the whole inventory. Spaces/dashes from scanners are stripped. Single scans report errors via HTTP (400/409); pasted batches report a per-line result list.

**2. Pack an order**
- Order number is required and unique (`ORD-YYYYMMDD-001` is suggested; editable). Customer name is required.
- Scanning an IMEI:
  - unknown → `IMEI not found in inventory.`
  - already sold / assigned to another order → `This IMEI is already sold and cannot be added to another order.`
  - already in this order → `This IMEI is already in this order.`
  - valid → `status = 'sold'`, `sold_at = now`, `order_id = this order`, and `order_items` accumulates quantity (unit price snapshotted when the model first enters the order).
- Removing an IMEI (before invoicing) restores it to `in_stock`.
- "Mark as packed" requires at least one scanned IMEI. Packed orders can still be adjusted until invoiced.

**3. Invoice**
- Only `packed` orders with at least one item can be invoiced.
- Grand total is always computed as `Σ(order_item.quantity × order_item.unit_price)` on the server and checked against the sum of line totals and the number of scanned IMEIs.
- Invoicing sets `status = 'invoiced'`, which locks the order — further scans, removals, or pack calls return `409 ORDER_LOCKED`.
- The invoice view renders **Page 1** (summary table + grand total) and **Page 2+** (paginated IMEI manifest grouped by model, 24 rows per page). **Print / Save as PDF** uses the browser print dialog with dedicated A4 print CSS (`break-after: page` per sheet).

## API reference (`/api`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | DB status, path, migration count |
| GET | `/stats` | Dashboard counters |
| GET / POST | `/shipments` | List with counts / create shipment |
| GET | `/shipments/:id` | Shipment with models and their IMEIs |
| POST | `/shipments/:id/models` | Add a phone model |
| DELETE | `/models/:id` | Delete a model (only if it has no IMEIs and is not on an order) |
| GET | `/models` | Model catalogue (for filters) |
| GET / POST | `/models/:id/imeis` | List IMEIs / add one or many IMEIs |
| GET / POST | `/orders` | List with totals / create order |
| GET | `/orders/next-number` | Suggest the next `ORD-YYYYMMDD-NNN` |
| GET | `/orders/:id` | Order, lines and scanned units |
| POST | `/orders/:id/scan` | Scan an IMEI into the order |
| DELETE | `/orders/:id/items/:inventoryItemId` | Remove an IMEI from the order |
| POST | `/orders/:id/pack` | `draft` → `packed` |
| POST | `/orders/:id/invoice` | `packed` → `invoiced`; returns the invoice payload |
| GET | `/orders/:id/invoice` | Invoice payload (only when invoiced) |
| GET | `/inventory` | Search by IMEI / model, filter by status & model, paginated |

Errors are uniform: `{ "error": { "code", "message", "field"?, "fields"? } }`. Validation schemas live in `src/lib/validation.ts` and are imported by both the API and the forms so the rules cannot drift. All SQL goes through Drizzle (parameterised) — no string-concatenated user input.

## Project layout

```
drizzle/                 generated SQL migrations + snapshots
scripts/db-check.mjs     raw SQLite constraint smoke test
server/
  db/                    schema, connection, auto-migrations, demo seed
  api/                   Express app, error handling, route modules, Vite plugin
src/
  components/            AppShell, shipment/order/invoice components, shadcn ui
  lib/                   api client, React Query hooks, validation, formatting
  pages/                 Index, Shipments, ShipmentDetail, Orders, OrderPacking, Invoice, Inventory
```

## Resetting the data

Stop the dev server, delete `database.sqlite` (plus any `-wal` / `-shm` files next to it), and start again. The schema is re-migrated and demo data re-seeded automatically.
