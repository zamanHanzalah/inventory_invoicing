/**
 * MySQL schema migrations.
 *
 * The DDL is one idempotent payload of `CREATE TABLE IF NOT EXISTS` statements
 * (with inline indexes, CHECK constraints and foreign keys) applied on every
 * boot. Replaying it against an existing database is a no-op. Because the
 * database starts empty there is no hand-authored migration chain.
 *
 * The triggers preserve the guarantees the schema has always had:
 *  - `invoices` is immutable after creation (no UPDATE / DELETE)
 *  - `audit_logs` is append-only (no UPDATE / DELETE)
 *
 * Triggers are created separately (`information_schema.TRIGGERS` check) because
 * MySQL has no `CREATE TRIGGER IF NOT EXISTS`.
 */

/** Bumped when the DDL payload changes; reported by /api/health. */
export const SCHEMA_VERSION = 2;

export const INVOICES_IMMUTABLE_MESSAGE = "invoices are immutable";
export const AUDIT_LOGS_APPEND_ONLY_MESSAGE = "audit_logs is append-only";

/**
 * Minimal queryable surface shared by the mysql2 pool and a pool connection.
 * Every migration/trigger statement is DDL or a fixed string, so plain
 * parameterised `query` is all that is needed.
 */
export type SqlClient = {
  query: (sqlText: string, params?: unknown[]) => Promise<[unknown, unknown]>;
};

const TABLE_CHARSET =
  "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

const TABLE_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS suppliers (
    id int NOT NULL AUTO_INCREMENT,
    name varchar(120) NOT NULL,
    contact_person varchar(120),
    phone varchar(40),
    email varchar(160),
    address varchar(300),
    notes varchar(1000),
    created_at varchar(32) NOT NULL,
    updated_at varchar(32) NOT NULL,
    PRIMARY KEY (id),
    KEY suppliers_name_idx (name),
    KEY suppliers_created_at_idx (created_at),
    CONSTRAINT suppliers_name_not_empty CHECK (char_length(trim(name)) > 0),
    CONSTRAINT suppliers_email_format CHECK (email IS NULL OR trim(email) = '' OR email LIKE '%@%.%')
  ) ${TABLE_CHARSET}`,

  `CREATE TABLE IF NOT EXISTS customers (
    id int NOT NULL AUTO_INCREMENT,
    name varchar(120) NOT NULL,
    contact_person varchar(120),
    phone varchar(40),
    email varchar(160),
    address varchar(300),
    notes varchar(1000),
    created_at varchar(32) NOT NULL,
    updated_at varchar(32) NOT NULL,
    PRIMARY KEY (id),
    KEY customers_name_idx (name),
    KEY customers_created_at_idx (created_at),
    CONSTRAINT customers_name_not_empty CHECK (char_length(trim(name)) > 0),
    CONSTRAINT customers_email_format CHECK (email IS NULL OR trim(email) = '' OR email LIKE '%@%.%')
  ) ${TABLE_CHARSET}`,

  `CREATE TABLE IF NOT EXISTS users (
    id int NOT NULL AUTO_INCREMENT,
    username varchar(32) NOT NULL,
    password_hash varchar(100) NOT NULL,
    role varchar(16) NOT NULL DEFAULT 'employee',
    is_active boolean NOT NULL DEFAULT 1,
    must_change_password boolean NOT NULL DEFAULT 0,
    created_at varchar(32) NOT NULL,
    updated_at varchar(32) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY users_username_unique (username),
    KEY users_role_idx (role),
    CONSTRAINT users_role_valid CHECK (role IN ('admin','manager','employee')),
    CONSTRAINT users_username_not_empty CHECK (char_length(trim(username)) > 0),
    CONSTRAINT users_password_not_empty CHECK (char_length(password_hash) > 0)
  ) ${TABLE_CHARSET}`,

  `CREATE TABLE IF NOT EXISTS shipments (
    id int NOT NULL AUTO_INCREMENT,
    shipment_date varchar(10) NOT NULL,
    supplier_id int NOT NULL,
    notes varchar(500),
    status varchar(16) NOT NULL DEFAULT 'active',
    PRIMARY KEY (id),
    KEY shipments_supplier_idx (supplier_id),
    KEY shipments_status_idx (status),
    CONSTRAINT shipments_status_valid CHECK (status IN ('active','completed')),
    CONSTRAINT shipments_supplier_fk FOREIGN KEY (supplier_id) REFERENCES suppliers (id) ON DELETE RESTRICT ON UPDATE CASCADE
  ) ${TABLE_CHARSET}`,

  `CREATE TABLE IF NOT EXISTS phone_models (
    id int NOT NULL AUTO_INCREMENT,
    model_name varchar(100) NOT NULL,
    created_at varchar(32) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY phone_models_model_name_unique (model_name),
    CONSTRAINT phone_models_name_length CHECK (char_length(trim(model_name)) BETWEEN 1 AND 100)
  ) ${TABLE_CHARSET}`,

  `CREATE TABLE IF NOT EXISTS shipment_phone_models (
    id int NOT NULL AUTO_INCREMENT,
    shipment_id int NOT NULL,
    phone_model_id int NOT NULL,
    cost decimal(12,2),
    created_at varchar(32) NOT NULL,
    PRIMARY KEY (id),
    KEY shipment_phone_models_shipment_idx (shipment_id),
    KEY shipment_phone_models_model_idx (phone_model_id),
    UNIQUE KEY shipment_phone_models_unique (shipment_id, phone_model_id),
    CONSTRAINT shipment_phone_models_shipment_fk FOREIGN KEY (shipment_id) REFERENCES shipments (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT shipment_phone_models_model_fk FOREIGN KEY (phone_model_id) REFERENCES phone_models (id) ON DELETE CASCADE ON UPDATE CASCADE
  ) ${TABLE_CHARSET}`,

  `CREATE TABLE IF NOT EXISTS orders (
    id int NOT NULL AUTO_INCREMENT,
    order_number varchar(40) NOT NULL,
    customer_id int NOT NULL,
    created_at varchar(32) NOT NULL,
    packed_at varchar(32),
    status varchar(16) NOT NULL DEFAULT 'draft',
    PRIMARY KEY (id),
    UNIQUE KEY orders_order_number_unique (order_number),
    KEY orders_customer_idx (customer_id),
    KEY orders_status_idx (status),
    KEY orders_created_at_idx (created_at),
    CONSTRAINT orders_status_valid CHECK (status IN ('draft','packed','invoiced')),
    CONSTRAINT orders_number_not_empty CHECK (char_length(trim(order_number)) > 0),
    CONSTRAINT orders_customer_fk FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT ON UPDATE CASCADE
  ) ${TABLE_CHARSET}`,

  `CREATE TABLE IF NOT EXISTS invoices (
    id int NOT NULL AUTO_INCREMENT,
    order_id int NOT NULL,
    invoice_number varchar(40) NOT NULL,
    total_units int NOT NULL,
    grand_total decimal(12,2) NOT NULL,
    created_at varchar(32) NOT NULL,
    created_by int,
    PRIMARY KEY (id),
    UNIQUE KEY invoices_order_id_unique (order_id),
    UNIQUE KEY invoices_invoice_number_unique (invoice_number),
    KEY invoices_created_at_idx (created_at),
    CONSTRAINT invoices_number_not_empty CHECK (char_length(trim(invoice_number)) > 0),
    CONSTRAINT invoices_units_positive CHECK (total_units > 0),
    CONSTRAINT invoices_total_non_negative CHECK (grand_total >= 0),
    CONSTRAINT invoices_order_fk FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT invoices_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE
  ) ${TABLE_CHARSET}`,

  `CREATE TABLE IF NOT EXISTS inventory_items (
    id int NOT NULL AUTO_INCREMENT,
    phone_model_id int NOT NULL,
    imei varchar(15) NOT NULL,
    status varchar(16) NOT NULL DEFAULT 'in_stock',
    received_at varchar(32) NOT NULL,
    sold_at varchar(32),
    cost decimal(12,2),
    shipment_id int,
    order_id int,
    PRIMARY KEY (id),
    UNIQUE KEY inventory_items_imei_unique (imei),
    KEY inventory_items_status_idx (status),
    KEY inventory_items_order_idx (order_id),
    KEY inventory_items_model_idx (phone_model_id),
    KEY inventory_items_shipment_idx (shipment_id),
    CONSTRAINT inventory_items_imei_format CHECK (char_length(imei) = 15 AND imei REGEXP '^[0-9]{15}$'),
    CONSTRAINT inventory_items_status_valid CHECK (status IN ('in_stock','sold')),
    -- MariaDB does not allow a column used in a foreign key inside a CHECK
    -- constraint, so status/order consistency is enforced by triggers below.
    CONSTRAINT inventory_items_model_fk FOREIGN KEY (phone_model_id) REFERENCES phone_models (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT inventory_items_shipment_fk FOREIGN KEY (shipment_id) REFERENCES shipments (id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT inventory_items_order_fk FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE SET NULL ON UPDATE CASCADE
  ) ${TABLE_CHARSET}`,

  `CREATE TABLE IF NOT EXISTS order_items (
    id int NOT NULL AUTO_INCREMENT,
    order_id int NOT NULL,
    phone_model_id int NOT NULL,
    quantity int NOT NULL,
    unit_price decimal(12,2) NOT NULL,
    PRIMARY KEY (id),
    KEY order_items_order_idx (order_id),
    UNIQUE KEY order_items_order_model_unique (order_id, phone_model_id),
    CONSTRAINT order_items_quantity_positive CHECK (quantity > 0),
    CONSTRAINT order_items_price_range CHECK (unit_price > 0 AND unit_price <= 10000),
    CONSTRAINT order_items_order_fk FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT order_items_model_fk FOREIGN KEY (phone_model_id) REFERENCES phone_models (id) ON DELETE RESTRICT ON UPDATE CASCADE
  ) ${TABLE_CHARSET}`,

  `CREATE TABLE IF NOT EXISTS audit_logs (
    id int NOT NULL AUTO_INCREMENT,
    user_id int,
    action varchar(100) NOT NULL,
    entity_type varchar(100) NOT NULL,
    entity_id varchar(100),
    details longtext,
    created_at varchar(32) NOT NULL,
    PRIMARY KEY (id),
    KEY audit_logs_created_at_idx (created_at),
    KEY audit_logs_user_idx (user_id),
    KEY audit_logs_action_idx (action),
    KEY audit_logs_entity_idx (entity_type, entity_id),
    CONSTRAINT audit_logs_action_not_empty CHECK (char_length(trim(action)) > 0),
    CONSTRAINT audit_logs_user_fk FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE
  ) ${TABLE_CHARSET}`,

  `CREATE TABLE IF NOT EXISTS backups (
    id int NOT NULL AUTO_INCREMENT,
    name varchar(80),
    kind varchar(16) NOT NULL DEFAULT 'manual',
    payload longtext NOT NULL,
    row_count int NOT NULL DEFAULT 0,
    size_bytes int NOT NULL DEFAULT 0,
    created_by int,
    created_at varchar(32) NOT NULL,
    PRIMARY KEY (id),
    KEY backups_created_at_idx (created_at),
    KEY backups_kind_idx (kind),
    CONSTRAINT backups_kind_valid CHECK (kind IN ('automatic','manual')),
    CONSTRAINT backups_created_by_fk FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE
  ) ${TABLE_CHARSET}`,
];

type TriggerDefinition = { name: string; table: string; sql: string };

const STOCK_CONSISTENCY_MESSAGE =
  "inventory_items status/order consistency violated";

const TRIGGERS: TriggerDefinition[] = [
  {
    name: "inventory_items_consistency_insert",
    table: "inventory_items",
    sql: `CREATE TRIGGER inventory_items_consistency_insert BEFORE INSERT ON inventory_items FOR EACH ROW BEGIN IF NOT ((NEW.status = 'in_stock' AND NEW.order_id IS NULL) OR (NEW.status = 'sold' AND NEW.order_id IS NOT NULL)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${STOCK_CONSISTENCY_MESSAGE}'; END IF; END`,
  },
  {
    name: "inventory_items_consistency_update",
    table: "inventory_items",
    sql: `CREATE TRIGGER inventory_items_consistency_update BEFORE UPDATE ON inventory_items FOR EACH ROW BEGIN IF NOT ((NEW.status = 'in_stock' AND NEW.order_id IS NULL) OR (NEW.status = 'sold' AND NEW.order_id IS NOT NULL)) THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${STOCK_CONSISTENCY_MESSAGE}'; END IF; END`,
  },
  {
    name: "invoices_no_update",
    table: "invoices",
    sql: `CREATE TRIGGER invoices_no_update BEFORE UPDATE ON invoices FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${INVOICES_IMMUTABLE_MESSAGE}'`,
  },
  {
    name: "invoices_no_delete",
    table: "invoices",
    sql: `CREATE TRIGGER invoices_no_delete BEFORE DELETE ON invoices FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${INVOICES_IMMUTABLE_MESSAGE}'`,
  },
  {
    name: "audit_logs_no_update",
    table: "audit_logs",
    sql: `CREATE TRIGGER audit_logs_no_update BEFORE UPDATE ON audit_logs FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${AUDIT_LOGS_APPEND_ONLY_MESSAGE}'`,
  },
  {
    name: "audit_logs_no_delete",
    table: "audit_logs",
    sql: `CREATE TRIGGER audit_logs_no_delete BEFORE DELETE ON audit_logs FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = '${AUDIT_LOGS_APPEND_ONLY_MESSAGE}'`,
  },
];

const INVOICE_TRIGGER_NAMES = ["invoices_no_update", "invoices_no_delete"];

/**
 * The `BEFORE UPDATE` triggers on `audit_logs` and `invoices` block the
 * `ON DELETE SET NULL` cascade that fires when a referenced `users` row is
 * deleted. Dropping just these two lets the cascade null the reference
 * without deleting or rewriting the protected rows themselves.
 */
const USER_REFERENCE_TRIGGER_NAMES = ["audit_logs_no_update", "invoices_no_update"];

/** Names of the triggers that currently exist in this database. */
async function existingTriggerNames(client: SqlClient): Promise<Set<string>> {
  const [rows] = await client.query(
    `SELECT TRIGGER_NAME AS name FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()`,
  );
  const list = (rows as Array<{ name?: string; TRIGGER_NAME?: string }>) ?? [];
  return new Set(
    list
      .map((row) => row.name ?? row.TRIGGER_NAME ?? "")
      .filter((name) => name.length > 0),
  );
}

/**
 * Creates the immutability / append-only triggers that are missing. Idempotent,
 * so it can double as the "put the triggers back" step after a destructive
 * admin clear.
 */
export async function ensureTriggers(client: SqlClient): Promise<void> {
  const existing = await existingTriggerNames(client);
  for (const trigger of TRIGGERS) {
    if (existing.has(trigger.name)) continue;
    await client.query(trigger.sql);
  }
}

/**
 * Drops the invoice immutability triggers. `DROP TRIGGER` causes an implicit
 * commit in MySQL, so this can never run inside a transaction — callers drop,
 * run their transaction, then call `ensureTriggers` in a `finally`.
 */
export async function dropInvoiceTriggers(client: SqlClient): Promise<void> {
  for (const name of INVOICE_TRIGGER_NAMES) {
    await client.query(`DROP TRIGGER IF EXISTS ${name}`);
  }
}

/**
 * Drops the `BEFORE UPDATE` triggers that would block a `users` delete's
 * `SET NULL` cascade. Like `dropInvoiceTriggers`, `DROP TRIGGER` implicitly
 * commits, so callers drop, delete, then call `ensureTriggers` in a `finally`.
 */
export async function dropUserReferenceTriggers(client: SqlClient): Promise<void> {
  for (const name of USER_REFERENCE_TRIGGER_NAMES) {
    await client.query(`DROP TRIGGER IF EXISTS ${name}`);
  }
}

/** Applies the idempotent schema DDL and ensures the triggers exist. */
export async function runMigrations(client: SqlClient): Promise<void> {
  for (const statement of TABLE_STATEMENTS) {
    await client.query(statement);
  }
  await ensureTriggers(client);
}

export function migrationCount(): number {
  // The MySQL schema is applied as one idempotent DDL payload.
  return SCHEMA_VERSION;
}

export const MYSQL_TABLE_NAMES = [
  "suppliers",
  "customers",
  "users",
  "shipments",
  "phone_models",
  "shipment_phone_models",
  "orders",
  "invoices",
  "inventory_items",
  "order_items",
  "backups",
  "audit_logs",
] as const;
