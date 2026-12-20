import crypto from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import {
  customers,
  inventoryItems,
  invoices,
  orderItems,
  orders,
  phoneModels,
  shipmentPhoneModels,
  shipments,
  suppliers,
  users,
  type LedgerDatabase,
} from "./schema";
import { hashPassword } from "../auth/passwords";
import { nextInvoiceNumber } from "./invoiceNumber";

function localIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function imeiSeries(prefix: string, start: number, count: number): string[] {
  // 9-digit prefix + 6-digit counter = 15-digit IMEI.
  return Array.from({ length: count }, (_, i) =>
    `${prefix}${String(start + i).padStart(6, "0")}`,
  );
}

/**
 * Seeds the first admin account whenever the users table is empty.
 *
 * A fresh install never ships a known default password: instead a random
 * one-time password is generated, printed once to the server console, and
 * stored bcrypt-hashed. The account is flagged `must_change_password`, so the
 * printed password cannot be used for anything except setting a new one.
 */
export async function seedAdminUser(db: LedgerDatabase): Promise<void> {
  const existing = await db.select({ count: sql<number>`count(*)` }).from(users);
  if (existing[0] && Number(existing[0].count) > 0) return;

  const generatedPassword = crypto.randomBytes(18).toString("base64url");
  const nowIso = new Date().toISOString();
  await db.insert(users).values({
    username: "admin",
    passwordHash: hashPassword(generatedPassword),
    role: "admin",
    isActive: true,
    mustChangePassword: true,
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  console.log(
    "[db] created initial admin account — username: admin, password: " +
      generatedPassword +
      " (one-time: you must choose a new password on first sign-in).",
  );
}

/**
 * Orders that were invoiced before the invoices table existed get their
 * immutable invoice record created on boot (idempotent).
 */
export async function ensureMissingInvoices(db: LedgerDatabase): Promise<void> {
  const invoicedOrders = await db
    .select({ id: orders.id, createdAt: orders.createdAt })
    .from(orders)
    .leftJoin(invoices, eq(invoices.orderId, orders.id))
    .where(and(eq(orders.status, "invoiced"), sql`${invoices.id} IS NULL`));

  for (const order of invoicedOrders) {
    const totalsRows = await db
      .select({
        units: sql<number>`coalesce(sum(${orderItems.quantity}), 0)`,
        total: sql<number>`coalesce(sum(${orderItems.quantity} * ${orderItems.unitPrice}), 0)`,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id));
    const totals = totalsRows[0];

    const totalUnits = Number(totals?.units ?? 0);
    const grandTotal = Math.round(Number(totals?.total ?? 0) * 100) / 100;
    if (totalUnits <= 0) continue;

    const parsed = new Date(order.createdAt);
    const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;

    await db.insert(invoices).values({
      orderId: order.id,
      invoiceNumber: await nextInvoiceNumber(db, date),
      totalUnits,
      grandTotal,
      createdAt: new Date().toISOString(),
      createdBy: null,
    });

    console.log(`[db] created missing invoice record for legacy order #${order.id}`);
  }
}

/**
 * Deterministic demo data, inserted only when the database has no shipments yet.
 */
export async function seedIfEmpty(db: LedgerDatabase): Promise<void> {
  const existing = await db.select({ count: sql<number>`count(*)` }).from(shipments);
  if (existing[0] && Number(existing[0].count) > 0) return;

  const now = new Date();
  const shipmentDate = new Date(now.getTime() - 4 * 24 * 60 * 60 * 1000);
  const nowIso = now.toISOString();

  const catalogue = [
    {
      modelName: "iPhone 14 Pro Max 128g Red",
      sellingPrice: 749,
      imeis: imeiSeries("359123450", 1, 5),
    },
    {
      modelName: "iPhone 13 128g Midnight",
      sellingPrice: 529,
      imeis: imeiSeries("359123451", 1, 4),
    },
    {
      modelName: "Galaxy S23 256g Cream",
      sellingPrice: 619,
      imeis: imeiSeries("359123452", 1, 3),
    },
  ];

  await db.transaction(async (tx) => {
    const [{ id: supplierId }] = await tx
      .insert(suppliers)
      .values({
        name: "Shenzhen Ridge Telecom",
        contactPerson: "Lena Zhou",
        phone: "+86 755 5550 0142",
        email: "orders@ridge-telecom.example",
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .$returningId();

    const [{ id: customerId }] = await tx
      .insert(customers)
      .values({
        name: "Maya Okafor",
        contactPerson: "Maya Okafor",
        email: "maya@northline-mobile.example",
        phone: "+44 20 7946 0958",
        address: "14 Harbour Yard, London",
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .$returningId();

    const [{ id: shipmentId }] = await tx
      .insert(shipments)
      .values({
        shipmentDate: localIsoDate(shipmentDate),
        supplierId,
        notes: "Demo shipment — 3 models, 12 units, EU spec.",
      })
      .$returningId();

    const modelIds: number[] = [];
    for (const entry of catalogue) {
      const [{ id: modelId }] = await tx
        .insert(phoneModels)
        .values({ modelName: entry.modelName, createdAt: nowIso })
        .$returningId();
      await tx.insert(shipmentPhoneModels).values({
        shipmentId,
        phoneModelId: modelId,
        createdAt: nowIso,
      });
      modelIds.push(modelId);
    }

    for (let i = 0; i < catalogue.length; i += 1) {
      await tx.insert(inventoryItems).values(
        catalogue[i].imeis.map((imei) => ({
          phoneModelId: modelIds[i],
          imei,
          status: "in_stock" as const,
          receivedAt: nowIso,
          shipmentId,
        })),
      );
    }

    const today = localIsoDate(now).replace(/-/g, "");
    const [{ id: orderId }] = await tx
      .insert(orders)
      .values({
        orderNumber: `ORD-${today}-001`,
        customerId,
        createdAt: nowIso,
        status: "draft",
      })
      .$returningId();

    const seededLines: Array<{ modelIndex: number; imeiIndex: number }> = [
      { modelIndex: 0, imeiIndex: 0 },
      { modelIndex: 1, imeiIndex: 0 },
    ];

    for (const line of seededLines) {
      const modelId = modelIds[line.modelIndex];
      const imei = catalogue[line.modelIndex].imeis[line.imeiIndex];

      await tx
        .update(inventoryItems)
        .set({ status: "sold", soldAt: nowIso, orderId })
        .where(sql`imei = ${imei}`);

      const existingLine = (
        await tx
          .select()
          .from(orderItems)
          .where(
            and(eq(orderItems.orderId, orderId), eq(orderItems.phoneModelId, modelId)),
          )
      )[0];

      if (existingLine) {
        await tx
          .update(orderItems)
          .set({ quantity: existingLine.quantity + 1 })
          .where(eq(orderItems.id, existingLine.id));
      } else {
        await tx.insert(orderItems).values({
          orderId,
          phoneModelId: modelId,
          quantity: 1,
          unitPrice: catalogue[line.modelIndex].sellingPrice,
        });
      }
    }
  });

  console.log("[db] seeded demo data");
}
