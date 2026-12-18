import type { Pool, PoolClient } from "pg";

/**
 * Postgres migrations are plain, idempotent DDL (CREATE TABLE IF NOT EXISTS /
 * CREATE INDEX IF NOT EXISTS / CREATE OR REPLACE FUNCTION / DO-block triggers).
 * They are applied once per boot — cheap and safe to replay.
 *
 * The triggers preserve the same guarantees the schema always had:
 *  - `invoices` is immutable after creation (no UPDATE / DELETE)
 *  - `audit_logs` is append-only (no UPDATE / DELETE)
 *
 * Concurrency: several app instances (e.g. Vercel serverless cold starts)
 * can boot at the same moment and all call this. Replaying ALTER TABLE ...
 * ENABLE ROW LEVEL SECURITY / DROP TRIGGER concurrently takes conflicting
 * ACCESS EXCLUSIVE locks on the same relations and Postgres can abort one
 * with "deadlock detected". A transaction-scoped advisory lock serialises the
 * whole DDL payload so only one instance runs it at a time; the others wait
 * briefly and then replay the now no-op DDL.
 */

const DDL = `
CREATE TABLE IF NOT EXISTS suppliers (
  id serial PRIMARY KEY,
  name text NOT NULL,
  contact_person text,
  phone text,
  email text,
  address text,
  notes text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  CONSTRAINT suppliers_name_not_empty CHECK (length(trim(name)) > 0),
  CONSTRAINT suppliers_email_format CHECK (email IS NULL OR trim(email) = '' OR email ~ '^[^@]+@[^@]+\\.[^@]+$')
);
CREATE INDEX IF NOT EXISTS suppliers_name_idx ON suppliers (name);
CREATE INDEX IF NOT EXISTS suppliers_created_at_idx ON suppliers (created_at);

CREATE TABLE IF NOT EXISTS customers (
  id serial PRIMARY KEY,
  name text NOT NULL,
  contact_person text,
  phone text,
  email text,
  address text,
  notes text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  CONSTRAINT customers_name_not_empty CHECK (length(trim(name)) > 0),
  CONSTRAINT customers_email_format CHECK (email IS NULL OR trim(email) = '' OR email ~ '^[^@]+@[^@]+\\.[^@]+$')
);
CREATE INDEX IF NOT EXISTS customers_name_idx ON customers (name);
CREATE INDEX IF NOT EXISTS customers_created_at_idx ON customers (created_at);

CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  username text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'employee',
  is_active boolean NOT NULL DEFAULT true,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  CONSTRAINT users_role_valid CHECK (role IN ('admin','manager','employee')),
  CONSTRAINT users_username_not_empty CHECK (length(trim(username)) > 0),
  CONSTRAINT users_password_not_empty CHECK (length(password_hash) > 0)
);
CREATE INDEX IF NOT EXISTS users_role_idx ON users (role);

CREATE TABLE IF NOT EXISTS shipments (
  id serial PRIMARY KEY,
  shipment_date text NOT NULL,
  supplier_id integer NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  notes text,
  status text NOT NULL DEFAULT 'active',
  CONSTRAINT shipments_date_format CHECK (shipment_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'),
  CONSTRAINT shipments_status_valid CHECK (status IN ('active','completed'))
);
CREATE INDEX IF NOT EXISTS shipments_supplier_idx ON shipments (supplier_id);
CREATE INDEX IF NOT EXISTS shipments_status_idx ON shipments (status);

CREATE TABLE IF NOT EXISTS phone_models (
  id serial PRIMARY KEY,
  model_name text NOT NULL,
  created_at text NOT NULL,
  CONSTRAINT phone_models_name_length CHECK (length(trim(model_name)) BETWEEN 1 AND 100)
);
CREATE UNIQUE INDEX IF NOT EXISTS phone_models_model_name_unique ON phone_models (model_name);

CREATE TABLE IF NOT EXISTS shipment_phone_models (
  id serial PRIMARY KEY,
  shipment_id integer NOT NULL REFERENCES shipments(id) ON DELETE CASCADE ON UPDATE CASCADE,
  phone_model_id integer NOT NULL REFERENCES phone_models(id) ON DELETE CASCADE ON UPDATE CASCADE,
  cost double precision,
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS shipment_phone_models_shipment_idx ON shipment_phone_models (shipment_id);
CREATE INDEX IF NOT EXISTS shipment_phone_models_model_idx ON shipment_phone_models (phone_model_id);
CREATE UNIQUE INDEX IF NOT EXISTS shipment_phone_models_unique ON shipment_phone_models (shipment_id, phone_model_id);

CREATE TABLE IF NOT EXISTS orders (
  id serial PRIMARY KEY,
  order_number text NOT NULL UNIQUE,
  customer_id integer NOT NULL REFERENCES customers(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  created_at text NOT NULL,
  packed_at text,
  status text NOT NULL DEFAULT 'draft',
  CONSTRAINT orders_status_valid CHECK (status IN ('draft','packed','invoiced')),
  CONSTRAINT orders_number_not_empty CHECK (length(trim(order_number)) > 0)
);
CREATE INDEX IF NOT EXISTS orders_customer_idx ON orders (customer_id);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status);
CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders (created_at);

CREATE TABLE IF NOT EXISTS invoices (
  id serial PRIMARY KEY,
  order_id integer NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  invoice_number text NOT NULL UNIQUE,
  total_units integer NOT NULL,
  grand_total double precision NOT NULL,
  created_at text NOT NULL,
  created_by integer REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT invoices_number_not_empty CHECK (length(trim(invoice_number)) > 0),
  CONSTRAINT invoices_units_positive CHECK (total_units > 0),
  CONSTRAINT invoices_total_non_negative CHECK (grand_total >= 0)
);
CREATE INDEX IF NOT EXISTS invoices_created_at_idx ON invoices (created_at);

CREATE TABLE IF NOT EXISTS inventory_items (
  id serial PRIMARY KEY,
  phone_model_id integer NOT NULL REFERENCES phone_models(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  imei text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'in_stock',
  received_at text NOT NULL,
  sold_at text,
  cost double precision,
  shipment_id integer REFERENCES shipments(id) ON DELETE SET NULL ON UPDATE CASCADE,
  order_id integer REFERENCES orders(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT inventory_items_imei_format CHECK (length(imei) = 15 AND imei ~ '^[0-9]{15}$'),
  CONSTRAINT inventory_items_status_valid CHECK (status IN ('in_stock','sold')),
  CONSTRAINT inventory_items_status_consistency CHECK ((status = 'in_stock' AND order_id IS NULL) OR (status = 'sold' AND order_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS inventory_items_status_idx ON inventory_items (status);
CREATE INDEX IF NOT EXISTS inventory_items_order_idx ON inventory_items (order_id);
CREATE INDEX IF NOT EXISTS inventory_items_model_idx ON inventory_items (phone_model_id);
CREATE INDEX IF NOT EXISTS inventory_items_shipment_idx ON inventory_items (shipment_id);

CREATE TABLE IF NOT EXISTS order_items (
  id serial PRIMARY KEY,
  order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE ON UPDATE CASCADE,
  phone_model_id integer NOT NULL REFERENCES phone_models(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  quantity integer NOT NULL,
  unit_price double precision NOT NULL,
  CONSTRAINT order_items_quantity_positive CHECK (quantity > 0),
  CONSTRAINT order_items_price_range CHECK (unit_price > 0 AND unit_price <= 10000)
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);
CREATE UNIQUE INDEX IF NOT EXISTS order_items_order_model_unique ON order_items (order_id, phone_model_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id serial PRIMARY KEY,
  user_id integer REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  details text,
  created_at text NOT NULL,
  CONSTRAINT audit_logs_action_not_empty CHECK (length(trim(action)) > 0)
);
CREATE INDEX IF NOT EXISTS audit_logs_created_at_idx ON audit_logs (created_at);
CREATE INDEX IF NOT EXISTS audit_logs_user_idx ON audit_logs (user_id);
CREATE INDEX IF NOT EXISTS audit_logs_action_idx ON audit_logs (action);
CREATE INDEX IF NOT EXISTS audit_logs_entity_idx ON audit_logs (entity_type, entity_id);

-- Invoices are immutable after creation.
CREATE OR REPLACE FUNCTION invoices_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'invoices are immutable';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS invoices_no_update ON invoices;
CREATE TRIGGER invoices_no_update BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_immutable();
DROP TRIGGER IF EXISTS invoices_no_delete ON invoices;
CREATE TRIGGER invoices_no_delete BEFORE DELETE ON invoices
  FOR EACH ROW EXECUTE FUNCTION invoices_immutable();

-- Audit logs are append-only.
CREATE OR REPLACE FUNCTION audit_logs_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_logs_no_update ON audit_logs;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();
DROP TRIGGER IF EXISTS audit_logs_no_delete ON audit_logs;
CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();

-- Defense in depth: the app connects directly as the table owner (which
-- bypasses RLS), so enabling RLS with no policies keeps the Supabase Data API
-- (anon/authenticated) shut out even if grants were ever added by mistake.
ALTER TABLE suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE shipments ENABLE ROW LEVEL SECURITY;
ALTER TABLE phone_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE shipment_phone_models ENABLE ROW LEVEL SECURITY;
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE inventory_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
`;

/** Arbitrary, fixed key for pg_advisory_xact_lock (shared by all instances). */
const MIGRATION_LOCK_KEY = 724_910_337;

const TRANSIENT_SQLSTATE = new Set(["40P01", "55P03", "57014", "23505"]);

function isTransientMigrationError(error: unknown): boolean {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  if (TRANSIENT_SQLSTATE.has(code)) return true;
  const message = String((error as { message?: unknown } | null)?.message ?? "");
  return /deadlock detected|could not obtain lock|lock timeout|tuple concurrently updated/i.test(
    message,
  );
}

async function applyDdlWithLock(pool: Pool): Promise<void> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialise concurrent boots: only one instance runs the DDL payload.
    await client.query("SELECT pg_advisory_xact_lock($1)", [MIGRATION_LOCK_KEY]);
    await client.query(DDL);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Applies the schema + trigger DDL. Idempotent. */
export async function runMigrations(pool: Pool): Promise<void> {
  // A second instance can still race a statement started just before we
  // acquired the lock; retry the whole payload a few times on transient lock
  // errors (the DDL is idempotent so re-running is safe).
  const attempts = 4;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await applyDdlWithLock(pool);
      return;
    } catch (error) {
      if (attempt === attempts || !isTransientMigrationError(error)) throw error;
      const delayMs = attempt * 400;
      console.warn(
        `[db] migration attempt ${attempt} hit a transient lock error — retrying in ${delayMs}ms:`,
        (error as { message?: unknown }).message,
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export function migrationCount(): number {
  // Postgres schema lives in one DDL payload; report 1 migration.
  return 1;
}
