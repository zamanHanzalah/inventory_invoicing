import { desc, eq, inArray } from "drizzle-orm";
import { db } from "../db/client";
import {
  backups,
  customers,
  inventoryItems,
  invoices,
  orderItems,
  orders,
  phoneModels,
  shipmentPhoneModels,
  shipments,
  suppliers,
  type Backup,
} from "../db/schema";
import { SCHEMA_VERSION } from "../db/migrations";
import { logAudit } from "./audit";

/**
 * Snapshots of the business data only. `users` and `audit_logs` are excluded:
 * account credentials have no place in a downloadable file and the audit trail
 * is append-only, so it is not part of a restorable snapshot.
 */
export const SNAPSHOT_TABLES = [
  "customers",
  "suppliers",
  "shipments",
  "phone_models",
  "shipment_phone_models",
  "inventory_items",
  "orders",
  "order_items",
  "invoices",
] as const;

type SnapshotTable = (typeof SNAPSHOT_TABLES)[number];

export const AUTOMATIC_INTERVAL_MS = 24 * 60 * 60 * 1000;
const SCHEDULER_CHECK_MS = 60 * 60 * 1000;
const DEFAULT_RETENTION = 14;
const MANUAL_COOLDOWN_MS = 5000;

/** Newest N automatic backups are kept; manual backups are never pruned. */
export function backupRetention(): number {
  const parsed = Number(process.env.BACKUP_RETENTION ?? DEFAULT_RETENTION);
  if (!Number.isFinite(parsed) || parsed < 1) return DEFAULT_RETENTION;
  return Math.floor(parsed);
}

export type BackupSummary = {
  id: number;
  name: string | null;
  kind: Backup["kind"];
  rowCount: number;
  sizeBytes: number;
  createdBy: number | null;
  createdAt: string;
};

export function summarizeBackup(row: Backup): BackupSummary {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    rowCount: row.rowCount,
    sizeBytes: row.sizeBytes,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

type Snapshot = {
  meta: {
    schemaVersion: number;
    takenAt: string;
    kind: Backup["kind"];
    tables: readonly string[];
  };
  tables: Record<SnapshotTable, Array<Record<string, unknown>>>;
};

/** Reads every business table inside one transaction for a coherent snapshot. */
async function readSnapshot(kind: Backup["kind"]): Promise<{
  payload: string;
  rowCount: number;
  sizeBytes: number;
}> {
  const tables = await db.transaction(async (tx) => ({
    customers: await tx.select().from(customers).orderBy(customers.id),
    suppliers: await tx.select().from(suppliers).orderBy(suppliers.id),
    shipments: await tx.select().from(shipments).orderBy(shipments.id),
    phone_models: await tx.select().from(phoneModels).orderBy(phoneModels.id),
    shipment_phone_models: await tx
      .select()
      .from(shipmentPhoneModels)
      .orderBy(shipmentPhoneModels.id),
    inventory_items: await tx
      .select()
      .from(inventoryItems)
      .orderBy(inventoryItems.id),
    orders: await tx.select().from(orders).orderBy(orders.id),
    order_items: await tx.select().from(orderItems).orderBy(orderItems.id),
    invoices: await tx.select().from(invoices).orderBy(invoices.id),
  }));

  const snapshot: Snapshot = {
    meta: {
      schemaVersion: SCHEMA_VERSION,
      takenAt: new Date().toISOString(),
      kind,
      tables: SNAPSHOT_TABLES,
    },
    tables,
  };

  let rowCount = 0;
  for (const rows of Object.values(tables)) rowCount += rows.length;

  const payload = JSON.stringify(snapshot);
  return {
    payload,
    rowCount,
    sizeBytes: Buffer.byteLength(payload, "utf8"),
  };
}

/** Deletes automatic backups beyond the newest `backupRetention()`. */
export async function pruneAutomaticBackups(): Promise<number> {
  const keep = backupRetention();
  const autoRows = await db
    .select({ id: backups.id })
    .from(backups)
    .where(eq(backups.kind, "automatic"))
    .orderBy(desc(backups.createdAt), desc(backups.id));
  const stale = autoRows.slice(keep).map((row) => row.id);
  if (stale.length === 0) return 0;
  await db.delete(backups).where(inArray(backups.id, stale));
  return stale.length;
}

let lastBackupStartAt = 0;

/**
 * Takes a backup and stores it in the database. `automatic` backups trigger
 * retention pruning; manual backups never do.
 */
export async function createBackup(options: {
  kind: Backup["kind"];
  name?: string | null;
  userId?: number | null;
}): Promise<Backup> {
  const name = (options.name ?? "").trim() || null;
  const { payload, rowCount, sizeBytes } = await readSnapshot(options.kind);
  const nowIso = new Date().toISOString();

  const inserted = await db
    .insert(backups)
    .values({
      name,
      kind: options.kind,
      payload,
      rowCount,
      sizeBytes,
      createdBy: options.userId ?? null,
      createdAt: nowIso,
    })
    .$returningId();
  const insertedId = inserted[0]?.id ?? 0;
  const rows = await db.select().from(backups).where(eq(backups.id, insertedId));
  const row = rows[0];

  if (options.kind === "automatic") {
    try {
      await pruneAutomaticBackups();
    } catch (error) {
      console.error("[backups] pruning failed:", error);
    }
  }

  void logAudit({
    userId: options.userId ?? null,
    action: "backup.create",
    entityType: "backup",
    entityId: row?.id ?? null,
    details: { kind: options.kind, name, rowCount, sizeBytes },
  });

  return row;
}

/** Manual backups share a short cooldown so a double-click cannot spam them. */
export function manualBackupAllowed(): boolean {
  return Date.now() - lastBackupStartAt >= MANUAL_COOLDOWN_MS;
}

export function markManualBackup(): void {
  lastBackupStartAt = Date.now();
}

/**
 * Takes an automatic backup when none exists yet or the newest is older than
 * 24 hours. Idempotent through the database, so it is safe to run on every
 * boot and on a periodic check.
 */
export async function ensureAutomaticBackup(): Promise<boolean> {
  try {
    const latest = await db
      .select({ createdAt: backups.createdAt })
      .from(backups)
      .where(eq(backups.kind, "automatic"))
      .orderBy(desc(backups.createdAt), desc(backups.id))
      .limit(1);
    const latestAt = latest[0] ? new Date(latest[0].createdAt).getTime() : 0;
    if (Number.isFinite(latestAt) && Date.now() - latestAt < AUTOMATIC_INTERVAL_MS) {
      return false;
    }
    await createBackup({ kind: "automatic", name: null, userId: null });
    console.log("[backups] automatic backup created");
    return true;
  } catch (error) {
    // A failed backup must never block boot or the scheduler loop.
    console.error("[backups] automatic backup failed:", error);
    return false;
  }
}

let schedulerStarted = false;

/** Hourly check: takes an automatic backup once 24h have elapsed. */
export function startBackupScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;
  const timer = setInterval(() => {
    void ensureAutomaticBackup();
  }, SCHEDULER_CHECK_MS);
  // Never keep the process alive just for the scheduler.
  timer.unref?.();
}
