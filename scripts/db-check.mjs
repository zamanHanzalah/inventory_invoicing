/**
 * Raw-SQL constraint smoke test.
 *
 * Builds an in-memory database from the real migration files, then proves that
 * SQLite itself (not just the UI or API) rejects bad data and enforces the
 * append-only audit log / immutable invoice triggers.
 *
 * Run with: npm run db:check
 */
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const db = new Database(":memory:");
db.pragma("foreign_keys = ON");

for (const file of [
  "drizzle/0000_auto.sql",
  "drizzle/0001_customers_auth.sql",
  "drizzle/0002_auto.sql",
  "drizzle/0003_shared_phone_types.sql",
  "drizzle/0004_auto.sql",
  "drizzle/0005_auto.sql",
]) {
  const sqlText = readFileSync(path.join(root, file), "utf8");
  const statements = sqlText
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter(Boolean);
  for (const statement of statements) db.exec(statement);
}

const now = new Date().toISOString();

// Valid baseline rows.
db.prepare(
  "INSERT INTO suppliers (name, created_at, updated_at) VALUES (?, ?, ?)",
).run("Acme", now, now);
db.prepare(
  "INSERT INTO customers (name, created_at, updated_at) VALUES (?, ?, ?)",
).run("Maya", now, now);
db.prepare(
  "INSERT INTO users (username, password_hash, role, is_active, created_at, updated_at) VALUES ('admin', 'hash', 'admin', 1, ?, ?)",
).run(now, now);
db.prepare(
  "INSERT INTO shipments (shipment_date, supplier_id) VALUES (?, ?)",
).run("2024-01-15", 1);
db.prepare(
  "INSERT INTO phone_models (model_name, created_at) VALUES (?, ?)",
).run("iPhone 14", now);
db.prepare(
  "INSERT INTO shipment_phone_models (shipment_id, phone_model_id, created_at) VALUES (1, 1, ?)",
).run(now);
db.prepare(
  "INSERT INTO orders (order_number, customer_id, created_at) VALUES (?, 1, ?)",
).run("ORD-20240115-001", now);
db.prepare(
  "INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (1, ?, ?)",
).run("359123450100001", now);
db.prepare(
  "INSERT INTO invoices (order_id, invoice_number, total_units, grand_total, created_at) VALUES (1, 'INV-20240115-001', 1, 749, ?)",
).run(now);
db.prepare(
  "INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, created_at) VALUES (1, 'login', 'auth', 1, '{}', ?)",
).run(now);
db.prepare(
  "INSERT INTO order_items (order_id, phone_model_id, quantity, unit_price) VALUES (1, 1, 1, 749)",
).run();

const cases = [
  // Shipments
  ["garbage shipment date", "INSERT INTO shipments (shipment_date, supplier_id) VALUES ('15/01/2024', 1)"],
  ["shipment with unknown supplier", "INSERT INTO shipments (shipment_date, supplier_id) VALUES ('2024-01-15', 999)"],
  ["invalid shipment status", "INSERT INTO shipments (shipment_date, supplier_id, status) VALUES ('2024-01-15', 1, 'archived')"],
  ["updating a shipment to an invalid status", "UPDATE shipments SET status = 'archived' WHERE id = 1"],
  ["deleting a supplier that has shipments", "DELETE FROM suppliers WHERE id = 1"],
  // Suppliers & customers
  ["empty supplier name", `INSERT INTO suppliers (name, created_at, updated_at) VALUES ('   ', '${now}', '${now}')`],
  ["bad supplier email", `INSERT INTO suppliers (name, email, created_at, updated_at) VALUES ('X', 'not-an-email', '${now}', '${now}')`],
  ["empty customer name", `INSERT INTO customers (name, created_at, updated_at) VALUES ('   ', '${now}', '${now}')`],
  ["bad customer email", `INSERT INTO customers (name, email, created_at, updated_at) VALUES ('X', 'not-an-email', '${now}', '${now}')`],
  ["deleting a customer that has orders", "DELETE FROM customers WHERE id = 1"],
  // Users
  ["invalid user role", `INSERT INTO users (username, password_hash, role, is_active, created_at, updated_at) VALUES ('bad', 'hash', 'owner', 1, '${now}', '${now}')`],
  ["duplicate username", `INSERT INTO users (username, password_hash, role, is_active, created_at, updated_at) VALUES ('admin', 'hash', 'employee', 1, '${now}', '${now}')`],
  ["empty username", `INSERT INTO users (username, password_hash, role, is_active, created_at, updated_at) VALUES ('  ', 'hash', 'employee', 1, '${now}', '${now}')`],
  ["empty password hash", `INSERT INTO users (username, password_hash, role, is_active, created_at, updated_at) VALUES ('nohash', '', 'employee', 1, '${now}', '${now}')`],
  // Phone types (shared catalogue)
  ["empty model name", `INSERT INTO phone_models (model_name, created_at) VALUES ('  ', '${now}')`],
  ["101-char model name", `INSERT INTO phone_models (model_name, created_at) VALUES ('${"x".repeat(101)}', '${now}')`],
  ["duplicate phone type name", `INSERT INTO phone_models (model_name, created_at) VALUES ('iPhone 14', '${now}')`],
  ["shipment link with unknown shipment", `INSERT INTO shipment_phone_models (shipment_id, phone_model_id, created_at) VALUES (999, 1, '${now}')`],
  ["shipment link with unknown phone type", `INSERT INTO shipment_phone_models (shipment_id, phone_model_id, created_at) VALUES (1, 999, '${now}')`],
  ["duplicate shipment link", `INSERT INTO shipment_phone_models (shipment_id, phone_model_id, created_at) VALUES (1, 1, '${now}')`],
  ["deleting a model that still has inventory", "DELETE FROM phone_models WHERE id = 1"],
  // Inventory items
  ["14-digit IMEI", `INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (1, '35912345010001', '${now}')`],
  ["16-digit IMEI", `INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (1, '3591234501000011', '${now}')`],
  ["alphanumeric IMEI", `INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (1, '35912345ABCDE01', '${now}')`],
  ["duplicate IMEI", `INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (1, '359123450100001', '${now}')`],
  ["IMEI with unknown model", `INSERT INTO inventory_items (phone_model_id, imei, received_at) VALUES (999, '359123450199999', '${now}')`],
  ["sold IMEI without order", "UPDATE inventory_items SET status = 'sold' WHERE id = 1"],
  ["in-stock IMEI attached to an order", "UPDATE inventory_items SET order_id = 1 WHERE id = 1"],
  // Orders & order items
  ["invalid order status", `INSERT INTO orders (order_number, customer_id, created_at, status) VALUES ('ORD-2', 1, '${now}', 'shipped')`],
  ["duplicate order number", `INSERT INTO orders (order_number, customer_id, created_at) VALUES ('ORD-20240115-001', 1, '${now}')`],
  ["order with unknown customer", `INSERT INTO orders (order_number, customer_id, created_at) VALUES ('ORD-3', 999, '${now}')`],
  ["zero quantity order item", "INSERT INTO order_items (order_id, phone_model_id, quantity, unit_price) VALUES (1, 1, 0, 749)"],
  ["negative order item price", "INSERT INTO order_items (order_id, phone_model_id, quantity, unit_price) VALUES (1, 1, 1, -5)"],
  ["order item with unknown order", "INSERT INTO order_items (order_id, phone_model_id, quantity, unit_price) VALUES (999, 1, 1, 749)"],
  ["order item price above 10,000", "INSERT INTO order_items (order_id, phone_model_id, quantity, unit_price) VALUES (1, 1, 1, 10000.01)"],
  ["duplicate order item for the same model", "INSERT INTO order_items (order_id, phone_model_id, quantity, unit_price) VALUES (1, 1, 1, 749)"],
  // Invoices
  ["second invoice for the same order", `INSERT INTO invoices (order_id, invoice_number, total_units, grand_total, created_at) VALUES (1, 'INV-2', 1, 10, '${now}')`],
  ["duplicate invoice number", `INSERT INTO invoices (order_id, invoice_number, total_units, grand_total, created_at) VALUES (2, 'INV-20240115-001', 1, 10, '${now}')`],
  ["invoice with zero units", `INSERT INTO invoices (order_id, invoice_number, total_units, grand_total, created_at) VALUES (2, 'INV-3', 0, 10, '${now}')`],
  ["invoice with negative total", `INSERT INTO invoices (order_id, invoice_number, total_units, grand_total, created_at) VALUES (2, 'INV-4', 1, -1, '${now}')`],
  ["updating an invoice is blocked", "UPDATE invoices SET grand_total = 1 WHERE id = 1"],
  ["deleting an invoice is blocked", "DELETE FROM invoices WHERE id = 1"],
  // Audit logs
  ["empty audit action", `INSERT INTO audit_logs (user_id, action, entity_type, created_at) VALUES (1, '  ', 'auth', '${now}')`],
  ["updating an audit log is blocked", "UPDATE audit_logs SET action = 'tampered' WHERE id = 1"],
  ["deleting an audit log is blocked", "DELETE FROM audit_logs WHERE id = 1"],
];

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

// Trigger-restore check: the admin wipe drops the invoice triggers inside its
// transaction and recreates them. Prove that after that drop+recreate cycle a
// raw DELETE is still blocked, so the DB is never left unprotected.
try {
  db.exec("DROP TRIGGER IF EXISTS `invoices_no_delete`");
  db.exec("DROP TRIGGER IF EXISTS `invoices_no_update`");
  db.exec(
    "CREATE TRIGGER `invoices_no_update` BEFORE UPDATE ON `invoices` BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END",
  );
  db.exec(
    "CREATE TRIGGER `invoices_no_delete` BEFORE DELETE ON `invoices` BEGIN SELECT RAISE(ABORT, 'invoices are immutable'); END",
  );
  db.prepare("DELETE FROM invoices WHERE id = 1").run();
  failures += 1;
  console.error("✗ accepted (should have been rejected): deleting an invoice after trigger restore");
} catch (error) {
  const code = String(error?.code ?? "");
  if (!code.startsWith("SQLITE_CONSTRAINT")) {
    failures += 1;
    console.error(
      `✗ trigger restore check failed for the wrong reason (${code || error?.message})`,
    );
  } else {
    console.log(`✓ rejected deleting an invoice after trigger restore (${code})`);
  }
}

db.close();

if (failures > 0) {
  console.error(`\n${failures} constraint check(s) failed.`);
  process.exit(1);
}

console.log(`\nAll ${cases.length} database constraints hold.`);
