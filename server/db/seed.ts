import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { sql } from "drizzle-orm";
import * as schema from "./schema";
import { inventoryItems, orderItems, orders, phoneModels, shipments } from "./schema";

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
 * Deterministic demo data, inserted only when the database has no shipments yet.
 * 1 shipment, 3 models, 12 IMEIs and one draft order holding 2 scanned IMEIs.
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
      unitPrice: 749,
      imeis: imeiSeries("359123450", 1, 5),
    },
    {
      modelName: "iPhone 13 128g Midnight",
      unitPrice: 529,
      imeis: imeiSeries("359123451", 1, 4),
    },
    {
      modelName: "Galaxy S23 256g Cream",
      unitPrice: 619,
      imeis: imeiSeries("359123452", 1, 3),
    },
  ];

  db.transaction((tx) => {
    const shipment = tx
      .insert(shipments)
      .values({
        shipmentDate: localIsoDate(shipmentDate),
        supplierName: "Shenzhen Ridge Telecom",
        notes: "Demo shipment — 3 models, 12 units, EU spec.",
      })
      .returning()
      .get();

    const modelRows = catalogue.map((entry) =>
      tx
        .insert(phoneModels)
        .values({
          shipmentId: shipment.id,
          modelName: entry.modelName,
          unitPrice: entry.unitPrice,
          createdAt: nowIso,
        })
        .returning()
        .get(),
    );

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
        customerName: "Maya Okafor",
        customerContact: "maya@northline-mobile.example",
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
            unitPrice: model.unitPrice,
          })
          .run();
      }
    }
  });

  console.log("[db] seeded demo data");
}
