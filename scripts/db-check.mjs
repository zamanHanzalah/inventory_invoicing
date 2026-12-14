/**
 * Raw-SQL constraint smoke test.
 *
 * Proves that SQLite itself (not just the UI or API) rejects bad data:
 * every case below must throw a SQLITE_CONSTRAINT error.
 *
 * Run with: npm run db:check
 */
import Database from "better-sqlite3";

const db = new Database(":memory:");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE shipments (
    id integer PRIMARY KEY AUTOINCREMENT,
    shipment_date text NOT NULL,
    supplier_name text NOT NULL,
    notes text,
    CONSTRAINT shipments_date_format CHECK(shipment_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    CONSTRAINT shipments_supplier_not_empty CHECK(length(trim(supplier_name)) > 0)
  );
  CREATE TABLE phone_models (
    id integer PRIMARY KEY AUTOINCREMENT,
    shipment_id integer NOT NULL REFERENCES shipments(id),
    model_name text NOT NULL,
    unit_price real NOT NULL,
    created_at text NOT NULL,
    CONSTRAINT phone_models_price_range CHECK(unit_price > 0 AND unit_price <= 10000),
    CONSTRAINT phone_models_name_length CHECK(length(trim(model_name)) BETWEEN 1 AND 100)
  );
  CREATE TABLE orders (
    id integer PRIMARY KEY AUTOINCREMENT,
    order_number text NOT NULL UNIQUE,
    customer_name text NOT NULL,
    customer_contact text,
    created_at text NOT NULL,
    status text NOT NULL DEFAULT 'draft',
    CONSTRAINT orders_status_valid CHECK(status IN ('draft','packed','invoiced')),
    CONSTRAINT orders_number_not_empty CHECK(length(trim(order_number)) > 0),
    CONSTRAINT orders_customer_not_empty CHECK(length(trim(customer_name)) > 0)
  );
  CREATE TABLE inventory_items (
    id integer PRIMARY KEY AUTOINCREMENT,
    phone_model_id integer NOT NULL REFERENCES phone_models(id),
    imei text NOT NULL UNIQUE,
    status text NOT NULL DEFAULT 'in_stock',
    received_at text NOT NULL,
    sold_at text,
    order_id integer REFERENCES orders(id),
    CONSTRAINT inventory_items_imei_format CHECK(length(imei) = 15 AND imei NOT GLOB '*[^0-9]*'),
    CONSTRAINT inventory_items_status_valid CHECK(status IN ('in_stock','sold')),
    CONSTRAINT inventory_items_status_consistency CHECK((status = 'in_stock' AND order_id IS NULL) OR (status = 'sold' AND order_id IS NOT NULL))
  );
  CREATE TABLE order_items (
    id integer PRIMARY KEY AUTOINCREMENT,
    order_id integer NOT NULL REFERENCES orders(id),
    phone_model_id integer NOT NULL REFERENCES phone_models(id),
    quantity integer NOT NULL,
    unit_price real NOT NULL,
    CONSTRAINT order_items_quantity_positive CHECK(quantity > 0),
    CONSTRAINT order_items_price_range CHECK(unit_price > 0 AND unit_price <= 10000)
  );
  CREATE UNIQUE INDEX order_items_order_model_unique ON order_items(order_id, phone_model_id);
`);

const now = new Date().toISOString();

// Valid baseline rows.
db.prepare("INSERT INTO shipments (shipment_date, supplier_name) VALUES (?, ?)").run("2024-01-15", "Acme");
db.prepare("INSERT INTO phone_models (shipment_id, model_name, unit_price, created_at) VALUES (1, ?, ?, ?)").run("iPhone 14", 749, now);
db.prepare("INSERT INTO orders (order_number, customer_name, created_at) VALUES (?, ?, ?)").run("ORD-20240115-001", "Maya", now);
db.prepare("INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (1, ?, ?)").run("359123450100001", now);

const cases = [
  ["future/garbage shipment date", "INSERT INTO shipments (shipment_date, supplier_name) VALUES ('15/01/2024', 'Acme')"],
  ["empty supplier name", "INSERT INTO shipments (shipment_date, supplier_name) VALUES ('2024-01-15', '   ')"],
  ["unit price of 0", `INSERT INTO phone_models (shipment_id, model_name, unit_price, created_at) VALUES (1, 'X', 0, '${now}')`],
  ["unit price above 10,000", `INSERT INTO phone_models (shipment_id, model_name, unit_price, created_at) VALUES (1, 'X', 10000.01, '${now}')`],
  ["empty model name", `INSERT INTO phone_models (shipment_id, model_name, unit_price, created_at) VALUES (1, '  ', 100, '${now}')`],
  ["101-char model name", `INSERT INTO phone_models (shipment_id, model_name, unit_price, created_at) VALUES (1, '${"x".repeat(101)}', 100, '${now}')`],
  ["model with unknown shipment", `INSERT INTO phone_models (shipment_id, model_name, unit_price, created_at) VALUES (999, 'X', 100, '${now}')`],
  ["14-digit IMEI", `INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (1, '35912345010001', '${now}')`],
  ["16-digit IMEI", `INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (1, '3591234501000011', '${now}')`],
  ["alphanumeric IMEI", `INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (1, '35912345ABCDE01', '${now}')`],
  ["duplicate IMEI", `INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (1, '359123450100001', '${now}')`],
  ["IMEI with unknown model", `INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (999, '359123450199999', '${now}')`],
  ["invalid order status", `INSERT INTO orders (order_number, customer_name, created_at, status) VALUES ('ORD-2', 'Maya', '${now}', 'shipped')`],
  ["duplicate order number", `INSERT INTO orders (order_number, customer_name, created_at) VALUES ('ORD-20240115-001', 'Maya', '${now}')`],
  ["empty customer name", `INSERT INTO orders (order_number, customer_name, created_at) VALUES ('ORD-3', ' ', '${now}')`],
  ["sold IMEI without order", `UPDATE inventory_items SET status = 'sold' WHERE id = 1`],
  ["zero quantity order item", `INSERT INTO order_items (order_id, phone_model_id, quantity, unit_price) VALUES (1, 1, 0, 749)`],
  ["negative order item price", `INSERT INTO order_items (order_id, phone_model_id, quantity, unit_price) VALUES (1, 1, 1, -5)`],
  ["order item with unknown order", `INSERT INTO order_items (order_id, phone_model_id, quantity, unit_price) VALUES (999, 1, 1, 749)`],
];

// Add a valid order item, then check the unique index on (order_id, phone_model_id).
db.prepare("INSERT INTO order_items (order_id, phone_model_id, quantity, unit_price) VALUES (1, 1, 1, 749)").run();
cases.push([
  "duplicate order item for the same model",
  "INSERT INTO order_items (order_id, phone_model_id, quantity, unit_price) VALUES (1, 1, 1, 749)",
]);
cases.push([
  "deleting a model that still has inventory",
  "DELETE FROM phone_models WHERE id = 1",
]);

let failures = 0;

for (const [label, statement] of cases) {
  try {
    db.prepare(statement).run();
    failures += 1;
    console.error(`✗ accepted (should have been rejected): ${label}`);
  } catch (error) {
    const code = String(error?.code ?? "");
    if (!code.startsWith("SQLITE_CONSTRAINT")) {
      failures += 1;
      console.error(`✗ failed for the wrong reason (${code || error?.message}): ${label}`);
    } else {
      console.log(`✓ rejected ${label} (${code})`);
    }
  }
}

db.close();

if (failures > 0) {
  console.error(`\n${failures} constraint check(s) failed.`);
  process.exit(1);
}

console.log(`\nAll ${cases.length} database constraints hold.`);
