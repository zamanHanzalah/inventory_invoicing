# Ledger — Phone Inventory & Invoicing

An inventory, invoicing and access-controlled operations system for phone wholesalers. Built with React + Vite, an Express API (dev middleware in Vite, standalone server in production), and **MySQL via Drizzle ORM + mysql2**.

```
Shipment (active → completed) → Phone models → IMEI intake → Manager plans order items → Packing (scan exact requested IMEIs) → Manager invoices (summary + IMEI manifest)
```

## Running locally

```bash
npm install
npm run dev        # http://localhost:8080 — UI + API in one process
```

- Data lives in a **MySQL database** (e.g. the MySQL database on your Hostinger plan). Configure it in `.env` (git-ignored; see `.env` in the project root):
  `DB_HOST`, `DB_PORT` (default `3306`), `DB_USER`, `DB_PASSWORD`, `DB_NAME`, and optionally `DB_SSL=true`.
- On first run against an empty database the schema is created and seeded with demo data (1 supplier, 1 customer, 1 shipment, 3 phone models, 12 IMEIs and one draft order) and an admin account with a **random one-time password**. Set `BOOTSTRAP_ADMIN_PASSWORD` to supply it yourself, otherwise it is written to `~/.ledger-admin-password` (mode `0600`, override with `ADMIN_PASSWORD_FILE`) — never to the server log. The UI shows a banner until the password is changed.
- **`SESSION_SECRET`** signs the session cookie. Put it in `.env`. It is **required in production**: the server refuses to boot when it is missing or shorter than 16 characters (`openssl rand -hex 32`). In development it falls back to a random per-process secret and reports `ephemeral` on the Settings screen.
- Requires **MySQL 8.0.16+** (or a recent MariaDB) for `CHECK` constraints.

> In development the API is mounted by a Vite plugin (`server/api/plugin.ts`), so the dev server serves UI + API on one port. For production `npm run build` produces the static UI (`dist/`) **and** a bundled Express server (`server.js`); `npm start` runs that server on `PORT` (default `3000`) — it serves the built UI and mounts the same `/api` routes, so the whole app is a single Node process you can host on Hostinger (Node.js app) pointing at the Hostinger MySQL database.

### Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Starts the Vite dev server with the `/api` Express routes and MySQL attached |
| `npm run db:generate` | `drizzle-kit generate` — writes a new SQL migration if `server/db/schema.ts` changed |
| `npm run build` | Production build: UI bundle (`dist/`) + bundled server (`server.js`) |
| `npm start` | Runs the production server (`node server.js`) on `PORT` (default `3000`) |
| `npm run lint` | ESLint |
| `npm test` | Playwright e2e tests (`e2e-tests/`, run against the `DB_*` database) |

### Deploying on Hostinger

1. Create a MySQL database and user in hPanel and note the host, port, database name, user and password.
2. Set the environment variables for the Node.js app: `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `SESSION_SECRET` (required, ≥16 chars — generate with `openssl rand -hex 32`), `APP_ORIGIN` (your public https origin), `PORT` (Hostinger usually passes it), `TRUST_PROXY=1` (so `req.ip` is the real client IP behind Hostinger's proxy for the per-IP login limit and audit rows), and `NODE_ENV=production`. Optionally `BOOTSTRAP_ADMIN_PASSWORD` to choose the initial admin password instead of having it written to a file.
3. Build (`npm run build`) and start with `npm start` (or `npm install && npm run build && npm start` as the startup command).
4. On first boot the schema, triggers, demo data and the initial admin are created in the empty database. The one-time admin password is written to `~/.ledger-admin-password` (or taken from `BOOTSTRAP_ADMIN_PASSWORD`) — read it, sign in, choose a new password, then delete the file (or remove the env var).
5. Security headers (`CSP`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, HSTS on HTTPS) are set by the server for both the API and the static bundle.

## Authentication, roles & audit

- **Login:** username + password; passwords are stored as bcrypt hashes only. Successful sign-in sets a signed HttpOnly `SameSite=Lax` cookie (`ledger_session`, HMAC-SHA256 payload with user id, issue/expiry times and a password-hash fingerprint so password changes invalidate old sessions).
- Repeated failed logins are rate-limited (5 failures per username, 20 per IP, per 15 minutes → 429) and logged. The per-username lockout is the primary defense and applies regardless of IP; the counters live in process memory, so a restart clears them.
- Generic login failure message: `Invalid username or password.`
- **Roles:**
  - `admin` — everything a manager can do, **plus** the admin-only **Database** console (`/database`, `/api/admin/database/*`): inspect every table, safely clear operational data, and manage **Backups** (`/database/backups`). Managers and employees get `403` from all database endpoints.
  - `manager` — full operational access: **Inventory** (Shipments, Inventory), **Sales** (Orders management, Packing, Invoices), **Contacts** (Customers, Suppliers) and **Administration** (Users, Audit Logs, Settings). Managers create shipments, add phone types inline while receiving (shared catalogue, no selling price on shipments), complete or re-activate shipments, create orders by picking only the customer, review the scanned phones and set a manual selling price per scanned phone type, mark orders packed, and generate invoices. The manager dashboard shows a **Pending Orders** to-do list (packed orders awaiting invoicing + draft orders awaiting scans or pricing).
  - `employee` — **Dashboard** (limited work summary: units in stock, active shipments, draft orders to pack), **Active Shipments** (single/bulk IMEI intake on active shipments only), **Inventory Search** (read-only, no prices/supplier/order data) and **Packing** (scan all the IMEIs for a draft order — any in-stock phone type, any quantity — and remove mis-scans; packing itself is a manager action). Employees cannot access Orders management, Invoices, Customers, Suppliers, Users, Audit Logs, Settings or Database — on the UI or the API. Employee responses are sanitized: no selling prices, totals, invoice data, customer contact details or supplier identities.
- **Navigation:** role-specific. Employees see Dashboard → Inventory group (**Active Shipments**, **Inventory Search**) → standalone **Packing**. Managers see Dashboard → Inventory → Sales → Contacts → Administration groups. Admins see the same as managers plus a **Database** item at the bottom. A categorized, collapsible deep-teal sidebar on desktop (collapsed state remembered in `localStorage`) and a hamburger-driven Sheet drawer on mobile. Forbidden links/categories are hidden per role.
- Permissions are enforced **on the server** for every route (403 when not allowed) as well as in the navigation/routes (`RequireRole` renders an access-restricted panel). Hidden links are not a security boundary. Unauthorized API attempts write a `permission_denied` audit entry with the method, path, actual role and required roles.
- **Users screen (admin/manager):** create accounts, change roles, activate/deactivate accounts, reset passwords. You cannot deactivate or change your own role, and at least one active admin must remain. Every user can change their own password from the account menu.
- **Audit log (admin/manager, read-only):** append-only record of sign-ins, failed/rate-limited logins, permission denials (method, path, role and required roles), customer/supplier/user changes, shipment/model creation and status changes, IMEI intake, order plan/packing actions, inventory status changes, invoicing and admin database clears/resets. Filters cover search, username, action, entity, shipment and date range. Bulk IMEI intake writes **one** audit entry for the whole action with the complete IMEI list stored in `details`; the audit table lets you expand that entry (and its Details dialog shows the list) to inspect every IMEI. MySQL triggers reject UPDATE/DELETE; there are no edit/delete endpoints.

## Database

Schema: `server/db/schema.ts` · Migrations: `drizzle/` · Config: `drizzle.config.ts`.

| Table | Purpose |
|---|---|
| `customers` | Customer directory (name, contact person, phone, email, address, notes) |
| `suppliers` | Supplier directory |
| `users` | Sign-in accounts: username, bcrypt hash, role (`admin`/`manager`/`employee`), active flag |
| `shipments` | Delivery header: date, supplier FK, notes, status (`active`/`completed`) |
| `phone_models` | Shared phone type catalogue: unique `model_name`, no price (prices live on order items) |
| `shipment_phone_models` | Many-to-many link: which phone types were received on each shipment |
| `inventory_items` | One row per IMEI — the unit-level stock ledger |
| `orders` | Customer orders (`draft` → `packed` → `invoiced`) with customer FK |
| `order_items` | Priced line per phone type in an order: `quantity` mirrors the scanned IMEI count, `unit_price` = manually entered selling price (scanned IMEIs are counted from `inventory_items.order_id`) |
| `invoices` | Immutable invoice record per order: sequential `INV-YYYYMMDD-NNN` number, units, grand total |
| `audit_logs` | Append-only audit trail with user, action, entity and JSON details |

**Constraints (enforced in MySQL, mirrored by the API and the forms):**

- `customers` / `suppliers`: non-empty name; optional email must look like an address
- `shipments`: valid date; supplier FK; `status IN ('active','completed')` (defaults to `active`)
- `users`: unique username; valid role; non-empty username and password hash
- `phone_models`: unique model name (case-insensitive reuse in app logic); model name 1–100 chars; no price column
- `shipment_phone_models`: unique `(shipment_id, phone_model_id)` pair; both FKs cascade
- `inventory_items`: `imei` unique, exactly 15 digits; `status IN ('in_stock','sold')`; status/order consistency (`in_stock` ⇔ no order, `sold` ⇔ has order)
- `orders`: `order_number` unique; `status IN ('draft','packed','invoiced')`; customer FK is `ON DELETE RESTRICT`
- `order_items`: `quantity > 0`; `unit_price > 0 AND <= 10000`; unique `(order_id, phone_model_id)`
- `invoices`: unique `order_id`, unique invoice number, `total_units > 0`, `grand_total >= 0`; triggers block UPDATE/DELETE
- `audit_logs`: non-empty action; triggers block UPDATE/DELETE
- All foreign keys enforced, indexes on FKs, status columns, timestamps.

### Migrations

The MySQL schema is applied automatically on every server boot (`server/db/migrations.ts`): one idempotent DDL payload (`CREATE TABLE IF NOT EXISTS` with inline indexes, foreign keys and `CHECK` constraints) plus the `invoices_no_update` / `invoices_no_delete` / `audit_logs_no_update` / `audit_logs_no_delete` triggers (MySQL has no `CREATE TRIGGER IF NOT EXISTS`, so trigger existence is checked in `information_schema.TRIGGERS` first). Replaying it is safe against an existing database. A schema change means editing both `server/db/schema.ts` and that DDL.

## Workflow rules

**1. Receive a shipment (admin/manager creates; all roles intake into active shipments)**
- Shipment date is required and cannot be in the future; supplier is chosen from the supplier directory (searchable picker with inline quick-add for admins/managers).
- Phone types are created **inline while receiving a shipment** by name only (required, max 100 chars — no price). Typing the name of an existing phone type reuses it (case-insensitive) and links it to this shipment; phone types are a shared catalogue reused across shipments, inventory and orders. Adding/deleting types is admin/manager only; linking/creating is blocked on completed shipments, and a type can only be deleted when no inventory item or order line references it. There is no separate Phone Models page.
- Shipments start `active`. Managers can switch them to `completed` (closed to intake and hidden from employees) and re-activate them later; the UI asks for confirmation. Completed shipments remain available to managers under the Completed tab with all stock data retained.
- Employees only see active shipments; direct access to a completed shipment returns `403` (and is audit-logged). A manager trying to add/edit stock on a completed shipment gets `409 SHIPMENT_COMPLETED`.
- IMEIs must be exactly 15 digits, numeric only, and unique across the whole inventory. Spaces/dashes from scanners are stripped. Hardware scanners work as keyboards (Enter submits). Single scans report errors via HTTP (400/409); bulk pastes (one per line) return a per-line result list. Each intake action (single or bulk) creates one audit entry; bulk entries carry the complete accepted IMEI list.

**2. Create an order — customer only (admin/manager only)**
- Order number is required and unique (`ORD-YYYYMMDD-001` suggested; editable). Customer is chosen from the customer directory (searchable picker with inline quick-add).
- **Nothing else is picked when the order is created** — no phone types, quantities or prices yet. The manager just picks the customer and creates a draft order.
- `/orders` is the manager order list (status/date/search filters, scanned unit / phone type / priced counts, totals when packed or invoiced, invoice links, **New order**). `/orders/:id` is the manager **review & pricing** page: every scanned phone type with its scanned IMEIs listed under it, a **Selling price per unit** input per phone type (**Set price** / **Save price**), order value, **Open scanning view** while draft, **Mark as packed** once every scanned phone type is priced, delete order (draft/packed only; releases scanned IMEIs), **Generate invoice** when packed, **View invoice** when invoiced.
- Changing the customer is only possible while the order is `draft` and has no scanned IMEIs (`409 ORDER_HAS_UNITS` otherwise).
- Packing an order stamps `orders.packed_at`, shown on the manager dashboard's Pending Orders list (`created_at` is the fallback).

**3. Scan the IMEIs — Packing (all roles; employees only draft orders)**
- `/packing` is the fulfillment queue of `draft` orders showing scanned-IMEI and phone-type counts. `/packing/:id` shows the scanner and the scanned IMEIs grouped by phone type (with a remove control for mis-scans). Employees never see prices, totals or customer contact details here, and have no pack button.
- Employees scan **every IMEI that belongs to the order**: any in-stock IMEI can be added, any phone type, any quantity — there is no requested-model or quantity cap.
  - unknown → `IMEI not found in inventory.`
  - already sold / assigned to another order → `This IMEI is already sold and cannot be added to another order.`
  - already in this order → `This IMEI is already in this order.`
  - valid → `status = 'sold'`, `sold_at = now`, `order_id = this order`. If the phone type already has a selling price on the order, its priced line's quantity is kept in sync with the scanned count.
- Bulk paste scans many IMEIs in one transaction with per-line results.
- Removing an IMEI returns it to `in_stock`; a priced line is removed once its phone type has no scanned IMEIs left.
- **Mark as packed** (manager action) requires at least one scanned IMEI (`400 orderNothingScanned`) and a selling price for every scanned phone type (`400 orderPricesMissing`). Packed orders leave the packing queue for employees; an employee requesting a non-draft order gets `403` and the denial is audit-logged.

**3b. Price the phones — manager review**
- After employees scan, the manager opens `/orders/:id`, sees every phone type with its IMEIs listed under it, and types the selling price per unit for each phone (`POST /orders/:id/items` — requires ≥1 scanned IMEI of that type, `409 ORDER_ITEM_NO_UNITS` otherwise; `PATCH /orders/:id/items/:itemId` changes only the price). Prices are never auto-filled from the phone catalogue, and stay editable until the order is invoiced.
- `order_items.quantity` always mirrors the scanned IMEI count — the manager never types a quantity.

**4. Invoice (admin/manager only)**
- Only `packed` orders whose scanned IMEIs are all priced can be invoiced. The invoice register is manager-only.
- Invoicing creates an immutable `invoices` row with its own sequential number `INV-YYYYMMDD-NNN` (separate from the order number) and sets `status = 'invoiced'`, locking the order — further edits, scans, removals, or pack calls return `409 ORDER_LOCKED` / `409 ORDER_NOT_PACKED`.
- Grand total is always computed as `Σ(scanned IMEI count × selling price)` on the server and checked against the stored priced lines, the scanned IMEIs, and the stored invoice totals.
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
| GET | `/shipments/:id` | Shipment with its linked phone types and their IMEIs (employees: active only, 403 otherwise; supplier hidden) |
| PATCH | `/shipments/:id/status` | Change shipment `active` ↔ `completed` (M) |
| POST | `/shipments/:id/models` | Create-or-reuse a shared phone type by name (`{ modelName }` only, no price) and link it to an active shipment (M) |
| GET | `/models` | Shared phone type catalogue with stock counts (M; UI page removed, endpoint used for catalogue/stock helpers) |
| DELETE | `/models/:id` | Delete a shared phone type only when no inventory item or order line references it; removes shipment links (M) |
| GET | `/models/:id/imeis` | List IMEIs for a phone type (M) |
| POST | `/models/:id/imeis` | Add one or many IMEIs to a phone type linked to an active shipment; optional `shipmentId` selects the link (*); one grouped `inventory.intake` audit row |
| GET / POST | `/orders` | Manager order list with scanned/phone/priced counts, totals and `packedAt` / create customer-only order `{ orderNumber, customerId }` (M) |
| GET | `/orders/next-number` | Suggest the next `ORD-YYYYMMDD-NNN` (M) |
| GET | `/orders/:id` | Order, customer details, `scannedGroups` (phone type, IMEIs, price when set), `scannedUnits`, `phoneCount`, `pricedCount`, `missingPrices`, `isReadyToPack` (M) |
| PATCH / DELETE | `/orders/:id` | Change customer (draft only, no scanned units) / delete draft or packed order releasing IMEIs (M) |
| POST | `/orders/:id/items` | Set/replace the selling price for a scanned phone type `{ phoneModelId, unitPrice }` (requires ≥1 scanned IMEI of that type, `409` otherwise) (M) |
| PATCH | `/orders/:id/items/:itemId` | Change the manual unit price `{ unitPrice }` until invoiced (M) |
| GET | `/packing/orders` | Draft packing queue with scanned IMEI and phone type counts (*) |
| GET | `/packing/orders/:id` | Packing detail: scanner data + scanned IMEIs grouped by phone type (employees: draft only, 403 otherwise; no prices/totals) (*) |
| POST | `/packing/orders/:id/scan` | Scan any in-stock IMEI into a draft order (*) |
| POST | `/packing/orders/:id/scan-batch` | Scan many IMEIs (transactional, per-line results) (*) |
| DELETE | `/packing/orders/:id/items/:inventoryItemId` | Unscan an IMEI back to stock (*) |
| POST | `/packing/orders/:id/pack` | `draft` → `packed` (sets `packed_at`); requires ≥1 scanned IMEI and a selling price for every scanned phone type (*) |
| POST | `/orders/:id/invoice` | `packed` → `invoiced`; creates invoice, returns payload (M) |
| GET | `/orders/:id/invoice` | Invoice payload (only when invoiced) (M) |
| GET | `/invoices` | Invoice register with search/date/sort/pagination (M) |
| GET | `/inventory` | Search/filter IMEI stock ledger, paginated (employees: sanitized rows, no price/supplier/order fields, price sort ignored; `models` filter options included) |
| GET | `/admin/database/tables` | All application tables (including `shipment_phone_models`) with row counts and clearable/protected metadata (A) |
| GET | `/admin/database/tables/:table` | Whitelisted, paginated read-only table preview; `users.password_hash` returns `[redacted]` (A) |
| POST | `/admin/database/clear` | Clear a table or preset after typing `CLEAR DATA`; protected tables return `403 TABLE_PROTECTED`; logs `database.clear` / `database.reset` (A) |

### Admin Database console

Only admins can open `/database`. It lists all 12 application tables with row counts, previews rows read-only (paginated, redacting password hashes), and offers clears: presets **Clear packing queue**, **Clear unused stock & records**, **Safe operational reset** and **Wipe all testing data**, plus per-table clears. Every action requires typing `CLEAR DATA`, re-entering the admin password, and logs an audit row. Protected data is never cleared: `users`, `audit_logs`, `order_items` and `backups` are inspect-only, the safe presets skip invoiced orders and the records needed to render their invoices, sold IMEIs are preserved, and only in-stock IMEIs not tied to a requested order line are deleted. Presets compose child-first, FK-safe transactions and report `cleared` / `skipped` counts. **Wipe all testing data** (and per-table clears of `orders`, `invoices`, `customers`) hard-deletes invoice rows: because `DROP TRIGGER` implicitly commits in MySQL, the invoice triggers are dropped before the transaction and re-created afterwards; an append-only snapshot of the destroyed invoices is written to `audit_logs`.

Errors are uniform: `{ "error": { "code", "message", "field"?, "fields"? } }`. Validation schemas live in `src/lib/validation.ts` and are imported by both the API and the forms so the rules cannot drift. All SQL goes through Drizzle (parameterised) — no string-concatenated user input. Mutations write to `audit_logs`.

Note: because a trigger-dropping clear momentarily leaves the invoice triggers absent, those clears (`wipe_all`, and per-table clears of `orders` / `invoices` / `customers`) are refused in production (`NODE_ENV=production` → `403 CLEAR_DISABLED`); the safe presets remain available.

### Backups (admin only)

Admins also get a **Backups** page at `/database/backups` (linked from the Database page header and the sidebar). A backup is a JSON snapshot of the business tables — `customers`, `suppliers`, `shipments`, `phone_models`, `shipment_phone_models`, `inventory_items`, `orders`, `order_items`, `invoices` — stored in the `backups` table. `users` and `audit_logs` are deliberately excluded, so a downloaded copy never carries password hashes or the audit trail.

- **Automatic** backups run every 24 hours: the server checks hourly and, on boot, takes a catch-up backup when the newest automatic backup is older than 24h. The newest `BACKUP_RETENTION` automatic backups are kept (env var, default 14); older ones are pruned automatically.
- **Manual** backups are taken with **Back up now** and can be given an optional name (up to 80 characters).
- The list can be filtered by **type** (automatic / manual) and by **date range**, and supports search, sorting and pagination.
- Any backup can be **downloaded** as a `.json` file or **deleted**.
- Every backup and delete is recorded in the audit log (`backup.create` / `backup.delete`).
- The `backups` table is protected from the Database console (only its metadata is viewable, never the payload) and is not removed by clear presets.

## Project layout

```
drizzle/                 drizzle-kit output dir
scripts/build-server.mjs esbuild bundle of server/index.ts → server.js (production)
server/index.ts          production Express entry (static dist/ + /api + SPA fallback)
server/db/migrations.ts  applied idempotent MySQL DDL + triggers (runs on every boot)
e2e-tests/               Playwright specs (critical journey, RBAC, shipment lifecycle, navigation)
server/
  auth/                  bcrypt passwords, signed session cookies
  db/                    schema (mysql-core), mysql2 connection, migrations, invoice numbering, seed
  api/                   Express app, query/validation/error helpers, audit, RBAC middleware, routes
src/
  components/            AppShell, ScannerInput, FilterBar/Pagination/SortableHeader, pickers, invoice sheets, ui/*
  lib/                   api client, auth context, React Query hooks, shared validation, formatting
  pages/                 Index, Shipments, ShipmentDetail, Models, Orders, OrderDetail, Packing, OrderPacking,
                         Invoice, Invoices, Database, Backups, Inventory, Customers, Suppliers, Users, AuditLogs,
                         Settings, Login, ChangePassword
```

## Resetting the data

Admins can clear operational data from the **Database** page (typed `CLEAR DATA` confirmation + admin password) — the safe presets preserve users, invoices and audit logs; **Wipe all testing data** empties every business table including invoices (users and audit logs are kept, and the destroyed invoices are archived in the audit log). To start from a completely blank database, empty the configured MySQL database (e.g. drop and re-create it in hPanel) and start the server again: the schema is re-created and demo data plus a fresh admin with a one-time password are seeded automatically.
