import type BetterSqlite3Database from "better-sqlite3";

/**
 * SQLite schema migrations.
 *
 * The DDL is one idempotent payload (CREATE TABLE IF NOT EXISTS / CREATE INDEX
 * IF NOT EXISTS / CREATE TRIGGER IF NOT EXISTS) applied on every boot. It is
 * safe to replay against an existing database; the old hand-authored migration
 * chain is no longer needed because every table it created already exists.
 *
 * The triggers preserve the same guarantees the schema always had:
 *  - `invoices` is immutable after creation (no UPDATE / DELETE)
 *  - `audit_logs` is append-only (no UPDATE / DELETE)
 */

const DDL = `
CREATE TABLE IF NOT EXISTS suppliers (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  name text NOT NULL,
  contact_person text,
  phone text,
  email text,
  address text,
  notes text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  CONSTRAINT suppliers_name_not_empty CHECK (length(trim(name)) > 0),
  CONSTRAINT suppliers_email_format CHECK (email IS NULL OR trim(email) = '' OR email GLOB '*@*.*')
);
CREATE INDEX IF NOT EXISTS suppliers_name_idx ON suppliers (name);
CREATE INDEX IF NOT EXISTS suppliers_created_at_idx ON suppliers (created_at);

CREATE TABLE IF NOT EXISTS customers (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  name text NOT NULL,
  contact_person text,
  phone text,
  email text,
  address text,
  notes text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  CONSTRAINT customers_name_not_empty CHECK (length(trim(name)) > 0),
  CONSTRAINT customers_email_format CHECK (email IS NULL OR trim(email) = '' OR email GLOB '*@*.*')
);
CREATE INDEX IF NOT EXISTS customers_name_idx ON customers (name);
CREATE INDEX IF NOT EXISTS customers_created_at_idx ON customers (created_at);

CREATE TABLE IF NOT EXISTS users (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  username text NOT NULL,
  password_hash text NOT NULL,
  role text DEFAULT 'employee' NOT NULL,
  is_active integer DEFAULT 1 NOT NULL,
  must_change_password integer DEFAULT 0 NOT NULL,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  CONSTRAINT users_role_valid CHECK (role IN ('admin','manager','employee')),
  CONSTRAINT users_username_not_empty CHECK (length(trim(username)) > 0),
  CONSTRAINT users_password_not_empty CHECK (length(password_hash) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique ON users (username);
CREATE INDEX IF NOT EXISTS users_role_idx ON users (role);

CREATE TABLE IF NOT EXISTS shipments (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  shipment_date text NOT NULL,
  supplier_id integer NOT NULL REFERENCES suppliers(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  notes text,
  status text DEFAULT 'active' NOT NULL,
  CONSTRAINT shipments_date_format CHECK (shipment_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  CONSTRAINT shipments_status_valid CHECK (status IN ('active','completed'))
);
CREATE INDEX IF NOT EXISTS shipments_supplier_idx ON shipments (supplier_id);
CREATE INDEX IF NOT EXISTS shipments_status_idx ON shipments (status);

CREATE TABLE IF NOT EXISTS phone_models (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  model_name text NOT NULL,
  created_at text NOT NULL,
  CONSTRAINT phone_models_name_length CHECK (length(trim(model_name)) BETWEEN 1 AND 100)
);
CREATE UNIQUE INDEX IF NOT EXISTS phone_models_model_name_unique ON phone_models (model_name);

CREATE TABLE IF NOT EXISTS shipment_phone_models (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  shipment_id integer NOT NULL REFERENCES shipments(id) ON DELETE CASCADE ON UPDATE CASCADE,
  phone_model_id integer NOT NULL REFERENCES phone_models(id) ON DELETE CASCADE ON UPDATE CASCADE,
  cost real,
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS shipment_phone_models_shipment_idx ON shipment_phone_models (shipment_id);
CREATE INDEX IF NOT EXISTS shipment_phone_models_model_idx ON shipment_phone_models (phone_model_id);
CREATE UNIQUE INDEX IF NOT EXISTS shipment_phone_models_unique ON shipment_phone_models (shipment_id, phone_model_id);

CREATE TABLE IF NOT EXISTS orders (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  order_number text NOT NULL,
  customer_id integer NOT NULL REFERENCES customers(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  created_at text NOT NULL,
  packed_at text,
  status text DEFAULT 'draft' NOT NULL,
  CONSTRAINT orders_status_valid CHECK (status IN ('draft','packed','invoiced')),
  CONSTRAINT orders_number_not_empty CHECK (length(trim(order_number)) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS orders_order_number_unique ON orders (order_number);
CREATE INDEX IF NOT EXISTS orders_customer_idx ON orders (customer_id);
CREATE INDEX IF NOT EXISTS orders_status_idx ON orders (status);
CREATE INDEX IF NOT EXISTS orders_created_at_idx ON orders (created_at);

CREATE TABLE IF NOT EXISTS invoices (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  order_id integer NOT NULL REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  invoice_number text NOT NULL,
  total_units integer NOT NULL,
  grand_total real NOT NULL,
  created_at text NOT NULL,
  created_by integer REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT invoices_number_not_empty CHECK (length(trim(invoice_number)) > 0),
  CONSTRAINT invoices_units_positive CHECK (total_units > 0),
  CONSTRAINT invoices_total_non_negative CHECK (grand_total >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_order_id_unique ON invoices (order_id);
CREATE UNIQUE INDEX IF NOT EXISTS invoices_invoice_number_unique ON invoices (invoice_number);
CREATE INDEX IF NOT EXISTS invoices_created_at_idx ON invoices (created_at);

CREATE TABLE IF NOT EXISTS inventory_items (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  phone_model_id integer NOT NULL REFERENCES phone_models(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  imei text NOT NULL,
  status text DEFAULT 'in_stock' NOT NULL,
  received_at text NOT NULL,
  sold_at text,
  cost real,
  shipment_id integer REFERENCES shipments(id) ON DELETE SET NULL ON UPDATE CASCADE,
  order_id integer REFERENCES orders(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT inventory_items_imei_format CHECK (length(imei) = 15 AND imei NOT GLOB '*[^0-9]*'),
  CONSTRAINT inventory_items_status_valid CHECK (status IN ('in_stock','sold')),
  CONSTRAINT inventory_items_status_consistency CHECK ((status = 'in_stock' AND order_id IS NULL) OR (status = 'sold' AND order_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS inventory_items_imei_unique ON inventory_items (imei);
CREATE INDEX IF NOT EXISTS inventory_items_status_idx ON inventory_items (status);
CREATE INDEX IF NOT EXISTS inventory_items_order_idx ON inventory_items (order_id);
CREATE INDEX IF NOT EXISTS inventory_items_model_idx ON inventory_items (phone_model_id);
CREATE INDEX IF NOT EXISTS inventory_items_shipment_idx ON inventory_items (shipment_id);

CREATE TABLE IF NOT EXISTS order_items (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  order_id integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE ON UPDATE CASCADE,
  phone_model_id integer NOT NULL REFERENCES phone_models(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  quantity integer NOT NULL,
  unit_price real NOT NULL,
  CONSTRAINT order_items_quantity_positive CHECK (quantity > 0),
  CONSTRAINT order_items_price_range CHECK (unit_price > 0 AND unit_price <= 10000)
);
CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);
CREATE UNIQUE INDEX IF NOT EXISTS order_items_order_model_unique ON order_items (order_id, phone_model_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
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
CREATE TRIGGER IF NOT EXISTS invoices_no_update BEFORE UPDATE ON invoices
  BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END;
CREATE TRIGGER IF NOT EXISTS invoices_no_delete BEFORE DELETE ON invoices
  BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END;

-- Audit logs are append-only.
CREATE TRIGGER IF NOT EXISTS audit_logs_no_update BEFORE UPDATE ON audit_logs
  BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete BEFORE DELETE ON audit_logs
  BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;
`;

/**
 * Applies the schema + trigger DDL. Idempotent. `exec` runs the whole payload
 * in one implicit transaction, so a failure leaves the database unchanged.
 */
export function runMigrations(sqlite: BetterSqlite3Database.Database): void {
  sqlite.exec(DDL);
  ensureAddedColumns(sqlite);
  dropObsoleteColumns(sqlite);
}

/**
 * Adds columns introduced after the first release. `CREATE TABLE IF NOT EXISTS`
 * never alters an existing table, so existing databases need an explicit
 * `ALTER TABLE`. Idempotent: a column that already exists is skipped.
 */
function ensureAddedColumns(sqlite: BetterSqlite3Database.Database): void {
  const hasColumn = (table: string, column: string): boolean => {
    const rows = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string;
    }>;
    return rows.some((row) => row.name === column);
  };

  if (!hasColumn("users", "must_change_password")) {
    sqlite.exec(
      "ALTER TABLE users ADD COLUMN must_change_password integer DEFAULT 0 NOT NULL",
    );
  }
}

/**
 * Drops columns that no longer exist in the current schema from tables that
 * were created before the schema was simplified. Idempotent: a column that is
 * already gone is skipped. Returns the names of the columns it removed.
 */
export function dropObsoleteColumns(sqlite: BetterSqlite3Database.Database): string[] {
  const dropped: string[] = [];
  const dropColumn = (table: string, column: string) => {
    const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{
      name: string;
    }>;
    if (!columns.some((entry) => entry.name === column)) return;
    try {
      sqlite.exec(`ALTER TABLE ${table} DROP COLUMN ${column}`);
      dropped.push(`${table}.${column}`);
    } catch (error) {
      console.warn(`[db] could not drop obsolete column ${table}.${column}:`, error);
    }
  };

  // Old phone_models kept a per-shipment price/link on the catalogue row.
  dropColumn("phone_models", "shipment_id");
  dropColumn("phone_models", "unit_price");

  // Old orders carried the customer as free text.
  dropColumn("orders", "customer_name");
  dropColumn("orders", "customer_contact");

  return dropped;
}

export function migrationCount(): number {
  // SQLite schema lives in one DDL payload; report 1 migration.
  return 1;
}
