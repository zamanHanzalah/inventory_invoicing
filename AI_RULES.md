# Tech Stack

- You are building a React application.
- Use TypeScript.
- Use React Router. KEEP the routes in src/App.tsx
- Always put source code in the src folder.
- Put pages into src/pages/
- Put components into src/components/
- The main page (default page) is src/pages/Index.tsx
- UPDATE the main page to include the new components. OTHERWISE, the user can NOT see any components!
- ALWAYS try to use the shadcn/ui library.
- Tailwind CSS: always use Tailwind CSS for styling components. Utilize Tailwind classes extensively for layout, spacing, colors, and other design aspects.

Available packages and libraries:

- The lucide-react package is installed for icons.
- You ALREADY have all the shadcn/ui components and their dependencies installed. So you don't need to install them again.
- You have ALL the necessary Radix UI components installed.
- Use prebuilt components from the shadcn/ui library after importing them. Note that these files shouldn't be edited, so make new components if you need to change them.

## Local backend & database

- SQLite via Drizzle ORM + better-sqlite3; data file `./database.sqlite` (git-ignored).
- Schema lives in `server/db/schema.ts`. Migrations in `drizzle/` are applied at startup (`server/db/migrations.ts`); new migrations are generated on dev-server boot. `drizzle/0001_customers_auth.sql` is a hand-authored, data-preserving migration; `drizzle/0002_auto.sql` adds `shipments.status` additively (`active` default, `completed`) — never rewrite applied migrations or hand-edit generated SQL.
- Tables are fixed: `customers`, `suppliers`, `users`, `shipments`, `phone_models`, `inventory_items`, `orders`, `order_items`, `invoices`, `audit_logs`. Do not add tables/columns beyond this schema.
- `invoices` and `audit_logs` are protected by SQLite triggers: invoices are immutable after creation; audit logs are append-only (no UPDATE/DELETE, no edit/delete endpoints or UI).
- The Express API is in `server/api/` and mounted at `/api` by the Vite plugin `server/api/plugin.ts` (dev server only, one process).
- Validation schemas and user-facing messages are shared by the API and the forms through `src/lib/validation.ts` — change rules there, not in one layer. `CLEAR_DATA_CONFIRMATION = "CLEAR DATA"` lives there too.
- Demo data is seeded only when `shipments` is empty. The first admin account is created only when `users` is empty with a **random one-time password** (generated and printed once to the server console, stored bcrypt-hashed — there is no `admin`/`admin` literal; see `server/db/seed.ts`).

## Auth, roles & audit

- Passwords are hashed with `bcryptjs` — never store or log plaintext passwords.
- Sessions use a signed HttpOnly `SameSite=Lax` cookie (`ledger_session`), `Secure` by default (loopback HTTP dev / `SESSION_COOKIE_SECURE=false` are the only opt-outs); `SESSION_SECRET` comes from `.env` via `vite.config.ts` (ephemeral random fallback). The role is always loaded from the database, never trusted from the client.
- CSRF: `server/api/middleware/csrf.ts` requires a mutating request to present an `Origin`/`Referer` whose host matches the allowlist from `APP_ORIGIN` (comma-separated; falls back to the request `Host` in dev). `X-Forwarded-Host` is never trusted, and a missing Origin/Referer is rejected on mutations. Bodies must be `application/json`.
- Login rate limiting keys per-account and per-IP separately; a successful login clears only its own account bucket, never the shared per-IP bucket (so spraying can't be reset by a spare valid login).
- Audit log detail is admin-only: `GET /audit-logs` redacts IMEIs and counterparty names from `details` for managers (response-only; stored rows stay append-only/full).
- Role matrix (enforced on the server AND in routes/navigation):
  - `admin` / `manager`: Dashboard (full), Shipments, Phone Models, Inventory, Orders management, Packing, Invoices, Customers, Suppliers, Users, Audit Logs, Settings. They create shipments, add/delete phone models, toggle shipment status `active` ↔ `completed`, create orders by picking only the customer, review the scanned phones, set a manually typed selling price per scanned phone type, mark the order packed, and generate invoices.
  - `employee`: Dashboard (limited stats `{ inStock, activeShipments, draftOrders }`), Active Shipments (single/bulk IMEI intake only, active shipments only), Inventory Search (read-only, sanitized: no prices/suppliers/order links; model filter options come from `GET /inventory`), and Packing (draft orders only: scan any in-stock IMEIs into the order — any phone type, any quantity — and unscan mis-scans; no pack button). No Orders management, Invoices, Customers, Suppliers, Phone Models, Users, Audit Logs, Settings, or Database.
  - `admin` only: `/database` and `/api/admin/database/*` (`requireAdmin`). Managers and employees get 403.
- Every API route must use `requireAuth` and the appropriate `requireRole`/`requireManager`/`requireAdmin` guard (403 on failure, logged as `permission_denied` with `method`, `path`, `role`, `requiredRoles`), and mutations must call `logAudit`. Use `logPermissionDenied` for state denials (completed shipment for employees, non-draft packing for employees, protected-table clear attempts). Hidden navigation/buttons are UX only — the server enforces permissions.
- Navigation lives in `src/components/layout/AppShell.tsx`: role-built groups (employee: Dashboard → Inventory [Active Shipments, Inventory Search] → Sales [Packing]; manager: Inventory / Sales / Contacts / Administration groups; admin adds a bottom Database item). Collapsible desktop sidebar (persisted in localStorage) and mobile Sheet drawer. Active links use amber highlighting; account info/role badge/logout sit in the sidebar footer and mobile account menu.

## Orders, packing & database console

- **Order flow is scan-then-price**: (1) manager creates an order by picking ONLY the customer (`POST /orders { orderNumber, customerId }`) — no phone types, quantities or prices; (2) employees scan all the IMEIs for that order (any in-stock IMEI, any phone type, any count) into the draft order; (3) the manager opens the order to review every scanned phone type with its IMEIs listed under it and assigns the selling price per unit.
- `order_items` is the priced-line table: one row per (order, phone type) with scanned IMEIs; `quantity` always mirrors the scanned IMEI count (kept in sync on scan/unscan; the line is removed when no IMEIs remain) and `unit_price` is the manually typed selling price (never auto-filled from `phone_models`). `POST /orders/:id/items { phoneModelId, unitPrice }` upserts the price and requires ≥1 scanned IMEI of that type (409 otherwise); `PATCH /orders/:id/items/:itemId { unitPrice }` changes only the price. Prices stay editable while `draft`/`packed` and lock when `invoiced`.
- `GET /orders/:id` returns `scannedGroups` (phone type + scanned IMEIs + lineId/unitPrice/lineTotal when priced), `scannedUnits`, `phoneCount`, `pricedCount`, `missingPrices`, `isReadyToPack`.
- Orders management (`/orders`, `/orders/:id`, `/api/orders*`) is manager-only. Draft only: change customer (blocked once any IMEI is scanned). Deleting a draft/packed order releases its IMEIs; invoiced orders are locked and `DELETE` returns 409.
- Packing (`/packing`, `/packing/:id`, `/api/packing/orders*`) is for all roles; employees only draft orders (non-draft returns 403 + audit row). Scans are open (any in-stock IMEI, no per-model cap). `POST /packing/orders/:id/pack` (manager action) requires ≥1 scanned IMEI and a selling price for every scanned phone type (`400 orderNothingScanned` / `orderPricesMissing`). Invoicing requires `packed` status and every scanned phone type priced. Employee packing payloads contain no prices, totals, customer contact details or invoice data.
- Employee-facing payloads are sanitized: `/shipments` hides supplier identity/contacts, supplier filter/sort and model prices; `/inventory` hides unit price, supplier name, order id/number and ignores price sorting; `/stats` returns only work-summary counters; `/packing/orders*` hides prices/totals for employees. Employees also receive **masked IMEIs (last 6 digits only)** and a **masked customer name** on packing/shipment payloads (`server/api/mask.ts`), and customer search/sort on the packing queue is manager-only. Inventory Search is the one screen where employees can look up a full IMEI (still no financial/order data).
- `GET /orders/:id/invoice`, `POST /orders/:id/invoice`, `GET /invoices` are manager-only; invoicing requires `packed` status and exact assigned-unit counts.
- `/database` (admin only): tables list (`GET /api/admin/database/tables`), read-only paginated preview with whitelisted sort columns and `users.password_hash` → `[redacted]` (`GET /api/admin/database/tables/:table`), and `POST /api/admin/database/clear` with `{ target: "table" | "preset", table?, preset?, confirmation: "CLEAR DATA" }`. Wrong phrase → 400; protected tables (`users`, `audit_logs`, `order_items`, `shipment_phone_models`) → 403 `TABLE_PROTECTED` + audit row. Presets: `wipe_all`, `packing_queue`, `unused_stock`, `safe_reset`. Clears run child-first inside a transaction with FKs on and log `database.clear` or `database.reset` with `cleared`/`skipped`/`releasedImeis` and `clearedTables`. Never add arbitrary SQL. The safe presets preserve invoiced orders/invoices/users/audit logs; the admin-only `wipe_all` preset and per-table clears **hard-delete** business data (including invoiced orders + invoices) for testing — they drop and recreate the `invoices_no_update`/`invoices_no_delete` triggers inside the same transaction (`withoutInvoiceTriggers`) and never touch the audit-log triggers. `users` and `audit_logs` stay permanently protected; the wipe keeps users so someone can still log in.

## List search, filters & scanner

- List endpoints use the shared helpers in `server/api/query.ts`: `q`, `dateFrom`, `dateTo`, `page`, `pageSize`, `sortBy` (whitelisted), `sortDir`; responses are `{ items, total, page, pageSize }`. Every list screen shows a `FilterBar` and `Pagination` wired to these params.
- Use the shared `ScannerInput` for IMEI entry (hardware-scanner Enter submit, auto-focus, separator stripping, 15-digit validation, busy guard, multi-line bulk paste). Bulk intake/scan endpoints run in a transaction and return per-line results. Bulk IMEI intake writes ONE `inventory.intake` audit row with `details: { shipmentId, phoneModelId, phoneModelName, count, rejected, imeis }`; audit rows are expandable on the Audit Logs page.
- Audit log filters support `q`, `username`, `action`, `entityType`, `shipmentId` (JSON1 `details.shipmentId`/shipment entity match) and `dateFrom`/`dateTo`, plus pagination/sorting. Grouped IMEI rows show summary + expand/collapse and a Details dialog. Audit logs remain admin/manager only.
- Data tables use the `.data-table` class with mono/tabular numbers for IMEIs, prices and dates. Keep the warm cream / deep teal / amber "warehouse ops" visual language and rounded shapes.
