import crypto from "node:crypto";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { and, eq, sql } from "drizzle-orm";
import * as schema from "./schema";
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
} from "./schema";
import { hashPassword } from "../auth/passwords";
import { nextInvoiceNumber } from "./invoiceNumber";

type Db = BetterSQLite3Database<typeof schema>;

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
 * stored bcrypt-hashed. The operator signs in with that password and is
 * prompted to replace it. `usesDefaultPassword` is false for this account
 * (the password is not a well-known literal), so nothing lingers afterwards.
 */
export function seedAdminUser(db: Db): void {
  const existing = db.select({ count: sql<number>`count(*)` }).from(users).get();
  if (existing && Number(existing.count) > 0) return;

  const generatedPassword = crypto.randomBytes(18).toString("base64url");
  const nowIso = new Date().toISOString();
  db.insert(users)
    .values({
      username: "admin",
      passwordHash: hashPassword(generatedPassword),
      role: "admin",
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run();

  console.log(
    "[db] created initial admin account — username: admin, password: " +
      generatedPassword +
      " (shown once; change it after signing in).",
  );
}

/**
 * Orders that were invoiced before the invoices table existed get their
 * immutable invoice record created on boot (idempotent).
 */
export function ensureMissingInvoices(db: Db): void {
  const invoicedOrders = db
    .select({ id: orders.id, createdAt: orders.createdAt })
    .from(orders)
    .leftJoin(invoices, eq(invoices.orderId, orders.id))
    .where(and(eq(orders.status, "invoiced"), sql`${invoices.id} IS NULL`))
    .all();

  for (const order of invoicedOrders) {
    const totals = db
      .select({
        units: sql<number>`coalesce(sum(${orderItems.quantity}), 0)`,
        total: sql<number>`coalesce(sum(${orderItems.quantity} * ${orderItems.unitPrice}), 0)`,
      })
      .from(orderItems)
      .where(eq(orderItems.orderId, order.id))
      .get();

    const totalUnits = Number(totals?.units ?? 0);
    const grandTotal = Math.round(Number(totals?.total ?? 0) * 100) / 100;
    if (totalUnits <= 0) continue;

    const parsed = new Date(order.createdAt);
    const date = Number.isNaN(parsed.getTime()) ? new Date() : parsed;

    db.insert(invoices)
      .values({
        orderId: order.id,
        invoiceNumber: nextInvoiceNumber(db, date),
        totalUnits,
        grandTotal,
        createdAt: new Date().toISOString(),
        createdBy: null,
      })
      .run();

    console.log(`[db] created missing invoice record for legacy order #${order.id}`);
  }
}

/**
 * Deterministic demo data, inserted only when the database has no shipments yet.
 * 1 supplier, 2 customers, 1 shipment, 3 models, 12 IMEIs and one draft order
 * holding 2 scanned IMEIs.
 */
export function seedIfEmpty(db: Db): void {
  const existing = db.select({ count: sql<number>`count(*)` }).from(shipments).get();
  if (existing && Number(existing.count) > 0) return;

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

  db.transaction((tx) => {
    const supplier = tx
      .insert(suppliers)
      .values({
        name: "Shenzhen Ridge Telecom",
        contactPerson: "Lena Zhou",
        phone: "+86 755 5550 0142",
        email: "orders@ridge-telecom.example",
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .returning()
      .get();

    const customer = tx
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
      .returning()
      .get();

    const shipment = tx
      .insert(shipments)
      .values({
        shipmentDate: localIsoDate(shipmentDate),
        supplierId: supplier.id,
        notes: "Demo shipment — 3 models, 12 units, EU spec.",
      })
      .returning()
      .get();

    const modelRows = catalogue.map((entry) => {
      const model = tx
        .insert(phoneModels)
        .values({
          modelName: entry.modelName,
          createdAt: nowIso,
        })
        .returning()
        .get();
      tx.insert(shipmentPhoneModels)
        .values({
          shipmentId: shipment.id,
          phoneModelId: model.id,
          createdAt: nowIso,
        })
        .run();
      return model;
    });

    for (let i = 0; i < catalogue.length; i += 1) {
      tx.insert(inventoryItems)
        .values(
          catalogue[i].imeis.map((imei) => ({
            phoneModelId: modelRows[i].id,
            imei,
            status: "in_stock" as const,
            receivedAt: nowIso,
          })),
        )
        .run();
    }

    const today = localIsoDate(now).replace(/-/g, "");
    const order = tx
      .insert(orders)
      .values({
        orderNumber: `ORD-${today}-001`,
        customerId: customer.id,
        createdAt: nowIso,
        status: "draft",
      })
      .returning()
      .get();

    // Pre-scan two IMEIs so the packing screen has something to show immediately.
    const seededLines: Array<{ modelIndex: number; imeiIndex: number }> = [
      { modelIndex: 0, imeiIndex: 0 },
      { modelIndex: 1, imeiIndex: 0 },
    ];

    for (const line of seededLines) {
      const model = modelRows[line.modelIndex];
      const imei = catalogue[line.modelIndex].imeis[line.imeiIndex];

      tx.update(inventoryItems)
        .set({ status: "sold", soldAt: nowIso, orderId: order.id })
        .where(sql`imei = ${imei}`)
        .run();

      const existingLine = tx
        .select()
        .from(orderItems)
        .where(
          sql`order_id = ${order.id} AND phone_model_id = ${model.id}`,
        )
        .get();

      if (existingLine) {
        tx.update(orderItems)
          .set({ quantity: existingLine.quantity + 1 })
          .where(sql`id = ${existingLine.id}`)
          .run();
      } else {
        tx.insert(orderItems)
          .values({
            orderId: order.id,
            phoneModelId: model.id,
            quantity: 1,
            unitPrice: catalogue[line.modelIndex].sellingPrice,
          })
          .run();
      }
    }
  });

  console.log("[db] seeded demo data");
}
