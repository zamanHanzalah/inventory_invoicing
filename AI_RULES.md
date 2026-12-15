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
- Validation schemas and user-facing messages are shared by the API and the forms through `src/lib/validation.ts` — change rules there, not in one layer.
- Demo data is seeded only when `shipments` is empty; the default admin (`admin` / `admin`, bcrypt-hashed) is seeded only when `users` is empty (`server/db/seed.ts`).

## Auth, roles & audit

- Passwords are hashed with `bcryptjs` — never store or log plaintext passwords.
- Sessions use a signed HttpOnly `SameSite=Lax` cookie (`ledger_session`); `SESSION_SECRET` comes from `.env` via `vite.config.ts` (ephemeral random fallback). The role is always loaded from the database, never trusted from the client.
- Roles: `admin` / `manager` have full access, including creating shipments, adding/deleting phone models, and toggling shipment status `active` ↔ `completed`. `employee` is limited to the dashboard (limited stats), active shipments (single/bulk IMEI intake only), read-only inventory, orders/packing (scan, pack, generate/view invoice), read-only invoices register/packing queue, and `GET /customers` for selection. Employees can only see active shipments; completed shipment access returns 403. Suppliers, model management, users, audit logs and settings are admin/manager only.
- Every API route must use `requireAuth` and the appropriate `requireRole`/`requireManager` guard (403 on failure), and mutations must call `logAudit`. Use `logPermissionDenied` for role/state denials. Hidden navigation/buttons are UX only — the server enforces permissions.
- Navigation lives in `src/components/layout/AppShell.tsx`: a categorized, collapsible desktop sidebar (persisted in localStorage) and mobile Sheet drawer, filtered by role. Active links use amber highlighting; account info/role badge/logout sit in the sidebar footer and mobile account menu.

## List search, filters & scanner

- List endpoints use the shared helpers in `server/api/query.ts`: `q`, `dateFrom`, `dateTo`, `page`, `pageSize`, `sortBy` (whitelisted), `sortDir`; responses are `{ items, total, page, pageSize }`. Every list screen shows a `FilterBar` and `Pagination` wired to these params.
- Use the shared `ScannerInput` for IMEI entry (hardware-scanner Enter submit, auto-focus, separator stripping, 15-digit validation, busy guard, multi-line bulk paste). Bulk intake/scan endpoints run in a transaction and return per-line results. Bulk IMEI intake writes ONE `inventory.intake` audit row with `details: { shipmentId, phoneModelId, phoneModelName, count, rejected, imeis }`; audit rows are expandable on the Audit Logs page.
- Audit log filters support `q`, `username`, `action`, `entityType`, `shipmentId` (JSON1 `details.shipmentId`/shipment entity match) and `dateFrom`/`dateTo`, plus pagination/sorting. Grouped IMEI rows show summary + expand/collapse and a Details dialog. Audit logs remain admin/manager only.
- Data tables use the `.data-table` class with mono/tabular numbers for IMEIs, prices and dates. Keep the warm cream / deep teal / amber "warehouse ops" visual language and rounded shapes.
