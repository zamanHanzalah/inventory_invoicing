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
- You ALREADY have ALL the shadcn/ui components and their dependencies installed. So you don't need to install them again.
- You have ALL the necessary Radix UI components installed.
- Use prebuilt components from the shadcn/ui library after importing them. Note that these files shouldn't be edited, so make new components if you need to change them.

## Local backend & database

- SQLite via Drizzle ORM + better-sqlite3; data file `./database.sqlite` (git-ignored).
- Schema lives in `server/db/schema.ts`. Migrations in `drizzle/` are generated automatically on dev-server boot (`server/db/migrations.ts`) and applied at startup — never hand-edit generated SQL.
- The Express API is in `server/api/` and mounted at `/api` by the Vite plugin `server/api/plugin.ts` (dev server only, one process).
- Validation schemas and user-facing messages are shared by the API and the forms through `src/lib/validation.ts` — change rules there, not in one layer.
- Demo data is seeded only when `shipments` is empty (`server/db/seed.ts`).
- Do not add columns/tables beyond the specified schema (`shipments`, `phone_models`, `inventory_items`, `orders`, `order_items`).
