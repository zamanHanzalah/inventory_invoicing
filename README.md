# Ledger — Phone Inventory & Invoicing

A local-first inventory, invoicing and access-controlled operations system for phone wholesalers. Built with React + Vite, an Express API mounted inside the Vite dev server, and **SQLite via Drizzle ORM + better-sqlite3**.

```
Shipment (active → completed) → Phone models → IMEI intake → Order packing (scan IMEIs) → Invoice (summary + IMEI manifest)
```

## Running locally

```bash
npm install
npm run dev        # http://localhost:8080 — UI + API in one process
```

- Data lives in **`./database.sqlite`** (git-ignored).
- On first run the database is migrated and seeded with demo data (1 supplier, 1 customer, 1 shipment, 3 phone models, 12 IMEIs and one draft order) and a default admin account: **`admin` / `admin`**. The UI shows a banner until the password is changed.
- **`SESSION_SECRET`** signs the session cookie. Put it in `.env` (git-ignored; see `.env` in the project root). Without it the server falls back to a random per-process secret and reports `ephemeral` on the Settings screen.

> The API is mounted by a Vite plugin (`server/api/plugin.ts`) and is only available through the dev server. `vite build` produces the static UI bundle, not a standalone server.

### Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Starts the Vite dev server with the `/api` Express routes and SQLite attached |
| `npm run db:generate` | `drizzle-kit generate` — writes a new SQL migration if `server/db/schema.ts` changed |
| `npm run db:check` | Raw-SQL constraint test built from the real migration files (constraints + append-only/immutable triggers) |
| `npm run build` | Production build of the UI |
| `npm run lint` | ESLint |
| `npm test` | Playwright e2e tests (`e2e-tests/`) |

## Authentication, roles & audit

- **Login:** username + password; passwords are stored as bcrypt hashes only. Successful sign-in sets a signed HttpOnly `SameSite=Lax` cookie (`ledger_session`, HMAC-SHA256 payload with user id, issue/expiry times and a password-hash fingerprint so password changes invalidate old sessions).
- Repeated failed logins are rate-limited (5 failures per username + IP per 15 minutes → 429) and logged.
- Generic login failure message: `Invalid username or password.`
- **Roles:**
  - `admin` / `manager` — full access to every screen and endpoint. They create shipments, add phone models/unit prices, complete or re-activate shipments, and manage the catalogue.
  - `employee` — dashboard (limited counters), active shipments for IMEI intake (single scan or bulk paste), read-only inventory search, orders & packing (scan IMEIs, remove before invoicing, mark packed, generate/view invoices), the read-only invoice register, and the packing queue. Employees cannot create shipments, add/edit/delete models or prices, change shipment status, or open Customers/Suppliers/Phone Models management, Users, Audit Logs or Settings. `GET /customers` remains available for the order customer picker; employees cannot add/edit/delete customers.
- **Navigation:** a categorized, collapsible deep-teal sidebar on desktop (collapsed state remembered in `localStorage`) and a hamburger-driven Sheet drawer on mobile. Forbidden links/categories are hidden per role.
- Permissions are enforced **on the server** for every route (403 when not allowed) as well as in the navigation/routes (`RequireRole` renders an access-restricted panel). Hidden links are not a security boundary. Unauthorized API attempts write a `permission_denied` audit entry.
- **Users screen (admin/manager):** create accounts, change roles, activate/deactivate accounts, reset passwords. You cannot deactivate or change your own role, and at least one active admin must remain. Every user can change their own password from the account menu.
- **Audit log (admin/manager, read-only):** append-only record of sign-ins, failed/rate-limited logins, permission denials, customer/supplier/user changes, shipment/model creation and status changes, IMEI intake, order actions, inventory status changes and invoicing. Filters cover search, username, action, entity, shipment and date range. Bulk IMEI intake writes **one** audit entry for the whole action with the complete IMEI list stored in `details`; the audit table lets you expand that entry (and its Details dialog shows the list) to inspect every IMEI. SQLite triggers reject UPDATE/DELETE; there are no edit/delete endpoints.

## Database

Schema: `server/db/schema.ts` · Migrations: `drizzle/` · Config: `drizzle.config.ts`.

| Table | Purpose |
|---|---|
| `customers` | Customer directory (name, contact person, phone, email, address, notes) |
| `suppliers` | Supplier directory |
| `users` | Sign-in accounts: username, bcrypt hash, role (`admin`/`manager`/`employee`), active flag |
| `shipments` | Delivery header: date, supplier FK, notes, status (`active`/`completed`) |
| `phone_models` | Catalogue of models per shipment with unit price |
| `inventory_items` | One row per IMEI — the unit-level stock ledger |
| `orders` | Customer orders (`draft` → `packed` → `invoiced`) with customer FK |
| `order_items` | Line per model in an order with quantity and price snapshot |
| `invoices` | Immutable invoice record per order: sequential `INV-YYYYMMDD-NNN` number, units, grand total |
| `audit_logs` | Append-only audit trail with user, action, entity and JSON details |

**Constraints (enforced in SQLite, mirrored by the API and the forms):**

- `customers` / `suppliers`: non-empty name; optional email must look like an address
- `shipments`: valid date; supplier FK; `status IN ('active','completed')` (defaults to `active`)
- `users`: unique username; valid role; non-empty username and password hash
- `phone_models`: `unit_price > 0 AND <= 10000`; model name 1–100 chars
- `inventory_items`: `imei` unique, exactly 15 digits; `status IN ('in_stock','sold')`; status/order consistency (`in_stock` ⇔ no order, `sold` ⇔ has order)
- `orders`: `order_number` unique; `status IN ('draft','packed','invoiced')`; customer FK is `ON DELETE RESTRICT`
- `order_items`: `quantity > 0`; `unit_price > 0 AND <= 10000`; unique `(order_id, phone_model_id)`
- `invoices`: unique `order_id`, unique invoice number, `total_units > 0`, `grand_total >= 0`; triggers block UPDATE/DELETE
- `audit_logs`: non-empty action; triggers block UPDATE/DELETE
- All foreign keys enforced (`PRAGMA foreign_keys = ON`), indexes on FKs, status columns, timestamps.

### Migrations

Migrations are applied automatically on every dev-server boot (`server/db/migrations.ts`). New migrations for schema changes are generated on boot (`drizzle/NNNN_auto.sql`). `drizzle/0001_customers_auth.sql` is a hand-authored data-preserving migration: it adds the new tables/triggers, backfills `customers`/`suppliers` from legacy order/shipment name columns, rebuilds `orders`/`shipments` with foreign keys, and keeps all existing rows. Legacy invoiced orders without an invoice record get one backfilled on boot. `drizzle/0002_auto.sql` is an additive migration that adds the `shipments.status` column (default `active`), its check constraint and index while preserving existing shipments.

## Workflow rules

**1. Receive a shipment (admin/manager creates; all roles intake into active shipments)**
- Shipment date is required and cannot be in the future; supplier is chosen from the supplier directory (searchable picker with inline quick-add for admins/managers).
- Phone model name is required (max 100 chars); unit price must be > 0 and ≤ 10,000. Adding/deleting models is admin/manager only and is blocked on completed shipments.
- Shipments start `active`. Managers can switch them to `completed` (closed to intake and hidden from employees) and re-activate them later; the UI asks for confirmation. Completed shipments remain available to managers under the Completed tab with all stock data retained.
- Employees only see active shipments; direct access to a completed shipment returns `403` (and is audit-logged). A manager trying to add/edit stock on a completed shipment gets `409 SHIPMENT_COMPLETED`.
- IMEIs must be exactly 15 digits, numeric only, and unique across the whole inventory. Spaces/dashes from scanners are stripped. Hardware scanners work as keyboards (Enter submits). Single scans report errors via HTTP (400/409); bulk pastes (one per line) return a per-line result list. Each intake action (single or bulk) creates one audit entry; bulk entries carry the complete accepted IMEI list.

**2. Pack an order (all roles)**
- Order number is required and unique (`ORD-YYYYMMDD-001` suggested; editable). Customer is chosen from the customer directory (searchable picker; inline quick-add only for admins/managers).
- Scanning an IMEI:
  - unknown → `IMEI not found in inventory.`
  - already sold / assigned to another order → `This IMEI is already sold and cannot be added to another order.`
  - already in this order → `This IMEI is already in this order.`
  - valid → `status = 'sold'`, `sold_at = now`, `order_id = this order`, and `order_items` accumulates quantity (unit price snapshotted when the model first enters the order).
- Bulk paste scans many IMEIs in one transaction with per-line results.
- Removing an IMEI (before invoicing) restores it to `in_stock`.
- "Mark as packed" requires at least one scanned IMEI. Packed orders can still be adjusted until invoiced.

**3. Invoice (all roles can generate/view; register is read-only for every role)**
- Only `packed` orders with at least one item can be invoiced.
- Invoicing creates an immutable `invoices` row with its own sequential number `INV-YYYYMMDD-NNN` (separate from the order number) and sets `status = 'invoiced'`, locking the order — further scans, removals, or pack calls return `409 ORDER_LOCKED`.
- Grand total is always computed as `Σ(order_item.quantity × order_item.unit_price)` on the server and checked against the sum of line totals, the number of scanned IMEIs, and the stored invoice totals.
- The invoice view renders **Page 1** (summary table + grand total, invoice number and customer details) and **Page 2+** (paginated IMEI manifest grouped by model, 24 rows per page). **Print / Save as PDF** uses the browser print dialog with dedicated A4 print CSS.

## Search, filters & sorting

Every list screen (`shipments`, `models`, `orders`, `invoices`, `inventory`, `customers`, `suppliers`, `users`, `audit-logs`) has a visible filter bar, sortable columns or sort selector, and pagination backed by the server:

- Common params: `q`, `dateFrom`, `dateTo`, `page`, `pageSize`, `sortBy` (whitelisted per endpoint), `sortDir` (`asc`/`desc`).
- Endpoint-specific filters: `shipments` (`supplierId`, `status`; employees are always restricted to `active`), `models` (`shipmentId`, `supplierId`), `orders` (`status`, `customerId`, plus `status=open` for draft+packed packing queue), `inventory` (`status`, `modelId`, `shipmentId`), `users` (`role`, `status`), `audit-logs` (`action`, `entityType`, `userId`, `username`, `shipmentId`).
- Responses are `{ items, total, page, pageSize }` (inventory also returns `counts` and shipment filter options).

## API reference (`/api`)

All routes except `/health` and `/auth/login` require a signed-in session. `M` = admin/manager only.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | DB status (detailed info for admin/manager only) |
| POST | `/auth/login` | Sign in; sets session cookie (rate-limited) |
| POST | `/auth/logout` | Sign out; clears cookie |
| GET | `/auth/me` | Current user, role, default-password flag |
| POST | `/auth/change-password` | Change own password (invalidates old sessions) |
| GET | `/stats` | Dashboard counters (limited payload for employees) |
| GET / POST | `/customers` | Search/list customers / create (M) |
| PATCH / DELETE | `/customers/:id` | Update / delete if unused (M) |
| GET / POST | `/suppliers` | Search/list / create (M) |
| PATCH / DELETE | `/suppliers/:id` | Update / delete if unused (M) |
| GET / POST | `/users` | Search/list / create accounts (M) |
| PATCH | `/users/:id` | Change role / active flag (M) |
| POST | `/users/:id/password` | Reset a password (M) |
| GET | `/audit-logs` | Search/filter audit trail (M, read-only) |
| GET / POST | `/shipments` | List with counts (employees see active only) / create (M) |
| GET | `/shipments/:id` | Shipment with models and their IMEIs (employees: active only, 403 otherwise; supplier contact hidden) |
| PATCH | `/shipments/:id/status` | Change shipment `active` ↔ `completed` (M) |
| POST | `/shipments/:id/models` | Add a phone model to an active shipment (M) |
| GET | `/models` | Model catalogue with stock counts (sanitized for employees) |
| DELETE | `/models/:id` | Delete model if shipment is active and model has no IMEIs/orders (M) |
| GET | `/models/:id/imeis` | List IMEIs (M) |
| POST | `/models/:id/imeis` | Add one or many IMEIs to a model on an active shipment (all roles); one grouped `inventory.intake` audit row |
| GET / POST | `/orders` | List with totals (`status=open` = draft+packed) / create order |
| GET | `/orders/next-number` | Suggest the next `ORD-YYYYMMDD-NNN` |
| GET | `/orders/:id` | Order, lines, scanned units and customer details |
| POST | `/orders/:id/scan` | Scan one IMEI into the order |
| POST | `/orders/:id/scan-batch` | Scan many IMEIs (transactional, per-line results) |
| DELETE | `/orders/:id/items/:inventoryItemId` | Remove an IMEI from the order |
| POST | `/orders/:id/pack` | `draft` → `packed` |
| POST | `/orders/:id/invoice` | `packed` → `invoiced`; creates invoice, returns payload |
| GET | `/orders/:id/invoice` | Invoice payload (only when invoiced) |
| GET | `/invoices` | Read-only invoice register with search/date/sort/pagination (all roles) |
| GET | `/inventory` | Search/filter IMEI stock ledger, paginated |

Errors are uniform: `{ "error": { "code", "message", "field"?, "fields"? } }`. Validation schemas live in `src/lib/validation.ts` and are imported by both the API and the forms so the rules cannot drift. All SQL goes through Drizzle (parameterised) — no string-concatenated user input. Mutations write to `audit_logs`.

## Project layout

```
drizzle/                 SQL migrations + snapshots (0001 is data-preserving hand-authored)
scripts/db-check.mjs     raw SQLite constraint + trigger smoke test
e2e-tests/               Playwright specs (critical journey, RBAC, shipment lifecycle, navigation)
server/
  auth/                  bcrypt passwords, signed session cookies
  db/                    schema, connection, migrations, invoice numbering, seed
  api/                   Express app, query/validation/error helpers, audit, RBAC middleware, routes
src/
  components/            AppShell, ScannerInput, FilterBar/Pagination/SortableHeader, pickers, invoice sheets, ui/*
  lib/                   api client, auth context, React Query hooks, shared validation, formatting
  pages/                 Index, Shipments, ShipmentDetail, Models, Orders, OrderPacking, Invoice, Invoices,
                         Inventory, Customers, Suppliers, Users, AuditLogs, Settings, Login, ChangePassword
```

## Resetting the data

Stop the dev server, delete `database.sqlite` (plus any `-wal` / `-shm` files next to it), and start again. The schema is re-migrated from scratch and demo data plus the default admin are re-seeded automatically.
