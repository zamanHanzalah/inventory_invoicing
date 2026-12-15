# Ledger — Phone Inventory & Invoicing

A local-first inventory, invoicing and access-controlled operations system for phone wholesalers. Built with React + Vite, an Express API mounted inside the Vite dev server, and **SQLite via Drizzle ORM + better-sqlite3**.

```
Shipment (active → completed) → Phone models → IMEI intake → Manager plans order items → Packing (scan exact requested IMEIs) → Manager invoices (summary + IMEI manifest)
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
  - `admin` — everything a manager can do, **plus** the admin-only **Database** console (`/database`, `/api/admin/database/*`): inspect every table and safely clear operational data. Managers and employees get `403` from all database endpoints.
  - `manager` — full operational access: **Inventory** (Shipments, Phone Models, Inventory), **Sales** (Orders management, Packing, Invoices), **Contacts** (Customers, Suppliers) and **Administration** (Users, Audit Logs, Settings). Managers create shipments, add phone models/prices, complete or re-activate shipments, create orders and define requested items with manual selling prices, and generate invoices.
  - `employee` — **Dashboard** (limited work summary: units in stock, active shipments, draft orders to pack), **Active Shipments** (single/bulk IMEI intake on active shipments only), **Inventory Search** (read-only, no prices/supplier/order data) and **Packing** (scan requested IMEIs into draft orders, remove mis-scans, mark packed when every requested unit is assigned). Employees cannot access Orders management, Invoices, Customers, Suppliers, Phone Models, Users, Audit Logs, Settings or Database — on the UI or the API. Employee responses are sanitized: no selling prices, totals, invoice data, customer contact details or supplier identities.
- **Navigation:** role-specific. Employees see Dashboard → Inventory group (**Active Shipments**, **Inventory Search**) → standalone **Packing**. Managers see Dashboard → Inventory → Sales → Contacts → Administration groups. Admins see the same as managers plus a **Database** item at the bottom. A categorized, collapsible deep-teal sidebar on desktop (collapsed state remembered in `localStorage`) and a hamburger-driven Sheet drawer on mobile. Forbidden links/categories are hidden per role.
- Permissions are enforced **on the server** for every route (403 when not allowed) as well as in the navigation/routes (`RequireRole` renders an access-restricted panel). Hidden links are not a security boundary. Unauthorized API attempts write a `permission_denied` audit entry with the method, path, actual role and required roles.
- **Users screen (admin/manager):** create accounts, change roles, activate/deactivate accounts, reset passwords. You cannot deactivate or change your own role, and at least one active admin must remain. Every user can change their own password from the account menu.
- **Audit log (admin/manager, read-only):** append-only record of sign-ins, failed/rate-limited logins, permission denials (method, path, role and required roles), customer/supplier/user changes, shipment/model creation and status changes, IMEI intake, order plan/packing actions, inventory status changes, invoicing and admin database clears/resets. Filters cover search, username, action, entity, shipment and date range. Bulk IMEI intake writes **one** audit entry for the whole action with the complete IMEI list stored in `details`; the audit table lets you expand that entry (and its Details dialog shows the list) to inspect every IMEI. SQLite triggers reject UPDATE/DELETE; there are no edit/delete endpoints.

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
| `order_items` | Requested line per model in an order: `quantity` = requested units, `unit_price` = manually entered selling price (assigned IMEIs are counted from `inventory_items.order_id`) |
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

**2. Plan an order — Orders management (admin/manager only)**
- Order number is required and unique (`ORD-YYYYMMDD-001` suggested; editable). Customer is chosen from the customer directory (searchable picker with inline quick-add).
- `/orders` is the manager order list (status/date/search filters, planned vs scanned counts, totals, invoice links, **New order**). `/orders/:id` is the manager detail page: **Requested items** editor (model + requested quantity + manually typed selling price — never auto-filled from the catalogue), delete order (draft/packed only; releases assigned IMEIs), **Open packing view** while draft, **Generate invoice** when packed, **View invoice** when invoiced.
- `order_items.quantity` is the **requested** quantity. Lines can be added/removed and quantity changed only while `draft`; a line's quantity is locked once IMEIs are scanned against it (release them in Packing first) and the line cannot be removed while units are assigned. The selling price stays editable until the order is invoiced.

**3. Pack an order — Packing (all roles; employees only draft orders)**
- `/packing` is the fulfillment queue of `draft` orders with requested-vs-scanned progress. `/packing/:id` shows the requested models checklist, the scanner and each scanned IMEI (with a remove control for mis-scans). Employees never see prices or totals here.
- Scanning an IMEI:
  - unknown → `IMEI not found in inventory.`
  - already sold / assigned to another order → `This IMEI is already sold and cannot be added to another order.`
  - already in this order → `This IMEI is already in this order.`
  - its model isn't requested on the order → `This phone model isn't requested on this order.`
  - the requested quantity is already filled → `All requested units of this model have already been scanned.`
  - valid → `status = 'sold'`, `sold_at = now`, `order_id = this order`. Scanning never mutates `order_items`.
- Bulk paste scans many IMEIs in one transaction with per-line results.
- Removing an IMEI returns it to `in_stock`.
- **Mark as packed** requires every requested line to have exactly its requested number of assigned IMEIs (at least one line). Packed orders leave the packing queue for employees; an employee requesting a non-draft order gets `403` and the denial is audit-logged.

**4. Invoice (admin/manager only)**
- Only `packed` orders whose assigned IMEIs exactly match every requested line can be invoiced. The invoice register is manager-only.
- Invoicing creates an immutable `invoices` row with its own sequential number `INV-YYYYMMDD-NNN` (separate from the order number) and sets `status = 'invoiced'`, locking the order — further edits, scans, removals, or pack calls return `409 ORDER_LOCKED` / `409 ORDER_NOT_PACKED`.
- Grand total is always computed as `Σ(order_item.quantity × order_item.unit_price)` on the server and checked against the sum of line totals, the exact number of assigned IMEIs per line, and the stored invoice totals.
- The invoice view renders **Page 1** (summary table + grand total, invoice number and customer details) and **Page 2+** (paginated IMEI manifest grouped by model, 24 rows per page). **Print / Save as PDF** uses the browser print dialog with dedicated A4 print CSS.

## Search, filters & sorting

Every list screen (`shipments`, `models`, `orders`, `invoices`, `inventory`, `customers`, `suppliers`, `users`, `audit-logs`) has a visible filter bar, sortable columns or sort selector, and pagination backed by the server:

- Common params: `q`, `dateFrom`, `dateTo`, `page`, `pageSize`, `sortBy` (whitelisted per endpoint), `sortDir` (`asc`/`desc`).
- Endpoint-specific filters: `shipments` (`supplierId`, `status`; employees are always restricted to `active` and supplier filtering/sorting is manager-only), `models` (`shipmentId`, `supplierId`), `orders` (`status`, `customerId`), `packing/orders` (`customerId`, draft orders only), `inventory` (`status`, `modelId`, `shipmentId`), `users` (`role`, `status`), `audit-logs` (`action`, `entityType`, `userId`, `username`, `shipmentId`).
- Responses are `{ items, total, page, pageSize }` (inventory also returns `counts` and shipment filter options).

## API reference (`/api`)

All routes except `/health` and `/auth/login` require a signed-in session. `M` = admin/manager only, `A` = admin only, `*` = all signed-in roles.

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | DB status (detailed info for admin/manager only) |
| POST | `/auth/login` | Sign in; sets session cookie (rate-limited) |
| POST | `/auth/logout` | Sign out; clears cookie |
| GET | `/auth/me` | Current user, role, default-password flag |
| POST | `/auth/change-password` | Change own password (invalidates old sessions) |
| GET | `/stats` | Dashboard counters (employee payload: `inStock`, `activeShipments`, `draftOrders` only) |
| GET / POST | `/customers` | Search/list customers / create (M) |
| PATCH / DELETE | `/customers/:id` | Update / delete if unused (M) |
| GET / POST | `/suppliers` | Search/list / create (M) |
| PATCH / DELETE | `/suppliers/:id` | Update / delete if unused (M) |
| GET / POST | `/users` | Search/list / create accounts (M) |
| PATCH | `/users/:id` | Change role / active flag (M) |
| POST | `/users/:id/password` | Reset a password (M) |
| GET | `/audit-logs` | Search/filter audit trail (M, read-only) |
| GET / POST | `/shipments` | List with counts (employees: `active` only, supplier hidden, supplier filter/sort ignored) / create (M) |
| GET | `/shipments/:id` | Shipment with models and their IMEIs (employees: active only, 403 otherwise; supplier + prices hidden) |
| PATCH | `/shipments/:id/status` | Change shipment `active` ↔ `completed` (M) |
| POST | `/shipments/:id/models` | Add a phone model to an active shipment (M) |
| GET | `/models` | Model catalogue with stock counts (M) |
| DELETE | `/models/:id` | Delete model if shipment is active and model has no IMEIs/orders (M) |
| GET | `/models/:id/imeis` | List IMEIs (M) |
| POST | `/models/:id/imeis` | Add one or many IMEIs to a model on an active shipment (*); one grouped `inventory.intake` audit row |
| GET / POST | `/orders` | Manager order list with planned/scanned counts and totals / create order (M) |
| GET | `/orders/next-number` | Suggest the next `ORD-YYYYMMDD-NNN` (M) |
| GET | `/orders/:id` | Order, requested lines (assigned/remaining), scanned units and customer details (M) |
| PATCH / DELETE | `/orders/:id` | Change customer (draft only, no scanned units) / delete draft or packed order releasing IMEIs (M) |
| POST | `/orders/:id/items` | Add a requested item `{ phoneModelId, quantity, unitPrice }` (draft only) (M) |
| PATCH / DELETE | `/orders/:id/items/:itemId` | Edit manual unit price until invoiced; edit quantity only while draft and no IMEIs scanned; delete only while draft and no IMEIs scanned (M) |
| GET | `/packing/orders` | Draft packing queue with planned vs assigned progress (*) |
| GET | `/packing/orders/:id` | Packing detail: requested lines + assigned units (employees: draft only, 403 otherwise; no prices) (*) |
| POST | `/packing/orders/:id/scan` | Scan one requested IMEI into a draft order (*) |
| POST | `/packing/orders/:id/scan-batch` | Scan many IMEIs (transactional, per-line results) (*) |
| DELETE | `/packing/orders/:id/items/:inventoryItemId` | Unscan an IMEI back to stock (*) |
| POST | `/packing/orders/:id/pack` | `draft` → `packed`; requires exact requested totals (*) |
| POST | `/orders/:id/invoice` | `packed` → `invoiced`; creates invoice, returns payload (M) |
| GET | `/orders/:id/invoice` | Invoice payload (only when invoiced) (M) |
| GET | `/invoices` | Invoice register with search/date/sort/pagination (M) |
| GET | `/inventory` | Search/filter IMEI stock ledger, paginated (employees: sanitized rows, no price/supplier/order fields, price sort ignored; `models` filter options included) |
| GET | `/admin/database/tables` | All 10 tables with row counts and clearable/protected metadata (A) |
| GET | `/admin/database/tables/:table` | Whitelisted, paginated read-only table preview; `users.password_hash` returns `[redacted]` (A) |
| POST | `/admin/database/clear` | Clear a table or preset after typing `CLEAR DATA`; protected tables return `403 TABLE_PROTECTED`; logs `database.clear` / `database.reset` (A) |

### Admin Database console

Only admins can open `/database`. It lists all 10 application tables with row counts, previews rows read-only (paginated, redacting password hashes), and offers safe clears: presets **Clear packing queue**, **Clear unused stock & records** and **Safe operational reset**, plus per-table clears. Every action requires typing `CLEAR DATA` and logs an audit row. Protected data is never cleared: `users`, `invoices`, `audit_logs` and `order_items` are inspect-only, invoiced orders and the records needed to render their invoices are skipped, sold IMEIs are preserved, and only in-stock IMEIs not tied to a requested order line are deleted. Presets compose child-first, FK-safe transactions (never toggling `PRAGMA foreign_keys`) and report `cleared` / `skipped` counts.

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
  pages/                 Index, Shipments, ShipmentDetail, Models, Orders, OrderDetail, Packing, OrderPacking,
                         Invoice, Invoices, Database, Inventory, Customers, Suppliers, Users, AuditLogs,
                         Settings, Login, ChangePassword
```

## Resetting the data

Admins can clear operational data safely from the **Database** page (typed `CLEAR DATA` confirmation) — users, invoices and audit logs are always preserved. To start from a completely blank database, stop the dev server, delete `database.sqlite` (plus any `-wal` / `-shm` files next to it), and start again. The schema is re-migrated from scratch and demo data plus the default admin are re-seeded automatically.
