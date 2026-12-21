import { plural } from "./format";

export type AuditDetails = Record<string, unknown>;

export function parseAuditDetails(details: string | null): AuditDetails | null {
  if (!details) return null;
  try {
    const parsed: unknown = JSON.parse(details);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as AuditDetails;
    }
    return null;
  } catch {
    return null;
  }
}

function stringValue(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

export function auditImeis(details: AuditDetails | null): string[] {
  if (!details || !Array.isArray(details.imeis)) return [];
  return details.imeis
    .map((value) => stringValue(value))
    .filter((value): value is string => Boolean(value));
}

export function auditImeiCount(
  details: AuditDetails | null,
  imeis: string[],
): number {
  const raw = details?.count ?? details?.added;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  return imeis.length;
}

/** Short, readable one-line description of an audit entry. */
export function summarizeAudit(
  action: string,
  details: AuditDetails | null,
  fallback: string | null,
): string {
  if (!details) return fallback ?? "No additional details.";

  const imeis = auditImeis(details);
  if (imeis.length > 0 || action === "inventory.intake") {
    const count = auditImeiCount(details, imeis);
    return `Added ${count} ${plural(count, "IMEI")}`;
  }

  if (action === "bulk_import_imeis") {
    const imported = Number(details.imported ?? 0);
    const models =
      details.models &&
      typeof details.models === "object" &&
      !Array.isArray(details.models)
        ? Object.keys(details.models as Record<string, unknown>).length
        : 0;
    const skipped = Number(details.skipped ?? 0);
    const base = `Imported ${imported} ${plural(imported, "IMEI")} across ${models} ${plural(models, "model")}`;
    return skipped > 0 ? `${base} · ${skipped} skipped` : base;
  }

  switch (action) {
    case "shipment.complete":
      return "Shipment marked completed";
    case "shipment.reactivate":
      return "Shipment re-activated";
    case "shipment.create": {
      const status = stringValue(details.status);
      return status ? `Shipment created (${status})` : "Shipment created";
    }
    case "model.create": {
      const name = stringValue(details.modelName);
      return name ? `Added phone model ${name}` : "Added phone model";
    }
    case "model.delete": {
      const name = stringValue(details.modelName);
      return name ? `Removed phone model ${name}` : "Removed phone model";
    }
    case "order.create": {
      const orderNumber = stringValue(details.orderNumber);
      return orderNumber ? `Order ${orderNumber} created` : "Order created";
    }
    case "order.update": {
      const orderNumber = stringValue(details.orderNumber);
      return orderNumber ? `Order ${orderNumber} updated` : "Order updated";
    }
    case "order.delete": {
      const orderNumber = stringValue(details.orderNumber);
      const released = details.releasedUnits;
      const releasedCount =
        typeof released === "number" ? released : Number(released ?? 0);
      return orderNumber
        ? `Order ${orderNumber} deleted${releasedCount > 0 ? ` · ${releasedCount} IMEI${releasedCount === 1 ? "" : "s"} released` : ""}`
        : "Order deleted";
    }
    case "order.item_add": {
      const name = stringValue(details.modelName);
      const price = details.unitPrice;
      const priceText =
        price !== undefined && price !== null && price !== ""
          ? ` · $${Number(price).toFixed(2)} per unit`
          : "";
      return name
        ? `Selling price set for ${name}${priceText}`
        : "Selling price set for scanned phone";
    }
    case "order.item_update": {
      const name = stringValue(details.modelName);
      const price = details.unitPrice ?? details.toUnitPrice;
      const priceText =
        price !== undefined && price !== null && price !== ""
          ? ` · $${Number(price).toFixed(2)} per unit`
          : "";
      return name
        ? `Selling price updated for ${name}${priceText}`
        : "Selling price updated for scanned phone";
    }
    case "order.pack": {
      const orderNumber = stringValue(details.orderNumber);
      return orderNumber ? `Order ${orderNumber} marked packed` : "Order marked packed";
    }
    case "database.clear":
    case "database.reset": {
      const preset = stringValue(details.preset);
      const table = stringValue(details.table);
      const label = table
        ? `table ${table}`
        : preset
          ? `preset ${preset.replace(/_/g, " ")}`
          : "operational data";
      if (action === "database.reset") {
        return `Safe operational reset (${label})`;
      }
      if (preset) {
        return `Database preset cleared (${label})`;
      }
      return `Database cleared (${label})`;
    }
    case "order.invoice": {
      const invoiceNumber = stringValue(details.invoiceNumber);
      const orderNumber = stringValue(details.orderNumber);
      return invoiceNumber
        ? `Invoice ${invoiceNumber} generated${orderNumber ? ` for ${orderNumber}` : ""}`
        : "Invoice generated";
    }
    case "order.scan_batch": {
      const added = details.added;
      const count = typeof added === "number" ? added : Number(added ?? 0);
      return `Scanned ${count} ${plural(count, "IMEI")} into order`;
    }
    case "inventory.status_change": {
      const imei = stringValue(details.imei);
      const from = stringValue(details.from);
      const to = stringValue(details.to);
      if (imei && from && to) return `${imei}: ${from} → ${to}`;
      return imei ? `IMEI ${imei} status changed` : "IMEI status changed";
    }
    case "inventory.intake_rejected": {
      const message = stringValue(details.message);
      return message ? `IMEI rejected: ${message}` : "IMEI intake rejected";
    }
    case "permission_denied": {
      const method = stringValue(details.method);
      const path = stringValue(details.path);
      if (method && path) return `Unauthorized ${method} ${path}`;
      return "Unauthorized access attempt";
    }
    case "login":
      return "Signed in";
    case "login_failed":
      return "Failed sign-in attempt";
    case "login_rate_limited":
      return "Sign-in rate limited";
    case "logout":
      return "Signed out";
    case "user.create": {
      const username = stringValue(details.username);
      const role = stringValue(details.role);
      return username
        ? `Created user ${username}${role ? ` (${role})` : ""}`
        : "User created";
    }
    case "user.role_change": {
      const username = stringValue(details.username);
      const from = stringValue(details.from);
      const to = stringValue(details.to);
      return username && from && to
        ? `${username}: role ${from} → ${to}`
        : "User role changed";
    }
    case "user.update": {
      const username = stringValue(details.username);
      return username ? `Updated user ${username}` : "User updated";
    }
    case "user.password_reset":
    case "user.password_change": {
      const username = stringValue(details.username);
      return username ? `Password changed for ${username}` : "Password changed";
    }
    case "customer.create":
      return "Customer created";
    case "customer.update":
      return "Customer updated";
    case "customer.delete":
      return "Customer deleted";
    case "supplier.create":
      return "Supplier created";
    case "supplier.update":
      return "Supplier updated";
    case "supplier.delete":
      return "Supplier deleted";
    default:
      return fallback ?? "No additional details.";
  }
}

/** Context tags shown under the summary (shipment, model, rejection count). */
export function auditContext(
  action: string,
  details: AuditDetails | null,
): string[] {
  if (!details) return [];
  const parts: string[] = [];
  const shipmentId = details.shipmentId;
  if (typeof shipmentId === "number" && Number.isFinite(shipmentId)) {
    parts.push(`Shipment #${shipmentId}`);
  }
  const modelName =
    stringValue(details.phoneModelName) ?? stringValue(details.modelName);
  if (
    modelName &&
    (action === "inventory.intake" ||
      action === "inventory.intake_rejected" ||
      action === "model.create" ||
      action === "model.delete")
  ) {
    parts.push(modelName);
  }
  if (action === "inventory.intake") {
    const rejected = details.rejected;
    const rejectedCount =
      typeof rejected === "number" ? rejected : Number(rejected ?? 0);
    if (rejectedCount > 0) {
      parts.push(`${rejectedCount} rejected`);
    }
  }
  if (action === "bulk_import_imeis") {
    const fileName = stringValue(details.fileName);
    if (fileName) parts.push(fileName);
    const skipped = Number(details.skipped ?? 0);
    if (skipped > 0) parts.push(`${skipped} skipped`);
    const counts = details.counts;
    if (counts && typeof counts === "object" && !Array.isArray(counts)) {
      const entries = Object.entries(counts as Record<string, unknown>)
        .filter(([, value]) => Number(value ?? 0) > 0)
        .map(([key, value]) => `${key}: ${Number(value)}`);
      if (entries.length > 0) parts.push(entries.join(", "));
    }
  }
  if (action === "permission_denied") {
    const role = stringValue(details.role);
    const reason = stringValue(details.reason);
    if (role) parts.push(`role: ${role}`);
    if (reason) parts.push(reason.replace(/_/g, " "));
    if (Array.isArray(details.requiredRoles)) {
      parts.push(
        `requires: ${details.requiredRoles.map((r) => String(r)).join(" / ")}`,
      );
    }
  }
  if (action === "database.clear" || action === "database.reset") {
    if (Array.isArray(details.clearedTables)) {
      const tables = details.clearedTables.map((t) => String(t));
      parts.push(
        tables.length > 0 ? `changed: ${tables.join(", ")}` : "no rows changed",
      );
    }
    const released = details.releasedImeis;
    if (typeof released === "number" && released > 0) {
      parts.push(`${released} IMEIs released`);
    }
  }
  return parts;
}

export function formatAuditDetails(details: string | null): string {
  if (!details) return "No additional details.";
  try {
    return JSON.stringify(JSON.parse(details), null, 2);
  } catch {
    return details;
  }
}
