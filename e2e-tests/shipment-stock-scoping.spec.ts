import { test, expect, type Page } from "@playwright/test";
import { E2E_ADMIN, ensureE2eAdmin } from "./fixtures/admin";
import { deleteAsPage, postAsPage } from "./fixtures/csrf";

test.describe.configure({ timeout: 90_000 });

test.beforeAll(async () => {
  await ensureE2eAdmin();
});

async function signIn(page: Page) {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Username").fill(E2E_ADMIN.username);
  await page.getByLabel("Password").fill(E2E_ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("link", { name: "Dashboard", exact: true }),
  ).toBeVisible();
}

type ShipmentSummary = {
  id: number;
  modelCount: number;
  totalUnits: number;
  inStock: number;
};
type InventoryItem = {
  imei: string;
  shipmentId: number | null;
  modelName: string;
};

/** Creates a shipment with one phone type and a given number of IMEIs. */
async function createShipmentWithStock(
  page: Page,
  opts: { modelName: string; imeis: string[]; supplierId: number },
): Promise<number> {
  const created = await postAsPage(page, "/api/shipments", {
    shipmentDate: new Date().toISOString().slice(0, 10),
    supplierId: opts.supplierId,
    notes: "stock scoping regression",
  });
  expect(created.status()).toBe(201);
  const shipment = (await created.json()) as { id: number };

  const modelRes = await postAsPage(page, `/api/shipments/${shipment.id}/models`, {
    modelName: opts.modelName,
    cost: 100,
  });
  expect([200, 201]).toContain(modelRes.status());
  const model = (await modelRes.json()) as { id: number };

  const intake = await postAsPage(page, `/api/models/${model.id}/imeis`, {
    imeis: opts.imeis,
    shipmentId: shipment.id,
  });
  expect([200, 201]).toContain(intake.status());
  const body = (await intake.json()) as { added: number };
  expect(body.added).toBe(opts.imeis.length);

  return shipment.id;
}

function imeiBlock(prefix: string, start: number, count: number): string[] {
  // 9-digit prefix + 6-digit counter = a valid 15-digit IMEI.
  return Array.from({ length: count }, (_, i) => `${prefix}${String(start + i).padStart(6, "0")}`);
}

/**
 * Regression: a phone type shared across several shipments must keep its stock
 * attributed to the shipment it was actually scanned into. Shipment counts and
 * inventory rows must never aggregate by phone_model_id.
 */
test("shared phone type keeps its stock scoped to the shipment it was scanned into", async ({
  page,
}) => {
  await signIn(page);

  const stamp = Date.now().toString().slice(-6);
  const modelName = `SCOPE-${stamp}`;

  // One supplier for all three shipments.
  const supplierRes = await postAsPage(page, "/api/suppliers", {
    name: `Scope Supplier ${stamp}`,
  });
  expect(supplierRes.status()).toBe(201);
  const supplier = (await supplierRes.json()) as { id: number };

  // Three distinct 9-digit prefixes (15 digits with the 6-digit counter).
  const a = imeiBlock("771001001", 1, 3); // shipment A: 3 units
  const b = imeiBlock("771001002", 1, 2); // shipment B: 2 units
  const c = imeiBlock("771001003", 1, 4); // shipment C: 4 units

  const shipmentA = await createShipmentWithStock(page, {
    modelName,
    imeis: a,
    supplierId: supplier.id,
  });
  const shipmentB = await createShipmentWithStock(page, {
    modelName,
    imeis: b,
    supplierId: supplier.id,
  });
  const shipmentC = await createShipmentWithStock(page, {
    modelName,
    imeis: c,
    supplierId: supplier.id,
  });

  // Each shipment reports only its own units, never the shared model's total.
  const listRes = await page.request.get("/api/shipments?pageSize=100");
  expect(listRes.status()).toBe(200);
  const list = (await listRes.json()) as { items: ShipmentSummary[] };
  const byId = new Map(list.items.map((row) => [row.id, row]));

  expect(byId.get(shipmentA)?.inStock).toBe(3);
  expect(byId.get(shipmentB)?.inStock).toBe(2);
  expect(byId.get(shipmentC)?.inStock).toBe(4);
  expect(byId.get(shipmentA)?.totalUnits).toBe(3);
  expect(byId.get(shipmentC)?.modelCount).toBe(1);

  // Shipment detail reports only its own units too.
  const detailRes = await page.request.get(`/api/shipments/${shipmentA}`);
  expect(detailRes.status()).toBe(200);
  const detail = (await detailRes.json()) as {
    models: Array<{ modelName: string; total: number; inStock: number; imeis: Array<{ imei: string }> }>;
  };
  const detailModel = detail.models.find((m) => m.modelName === modelName);
  expect(detailModel?.inStock).toBe(3);
  expect(detailModel?.imeis.map((i) => i.imei).sort()).toEqual([...a].sort());

  // Inventory rows attribute each IMEI to the shipment it arrived on.
  const invRes = await page.request.get(
    `/api/inventory?q=${encodeURIComponent(modelName)}&pageSize=100`,
  );
  expect(invRes.status()).toBe(200);
  const inv = (await invRes.json()) as { items: InventoryItem[] };
  const expected = new Map<string, number>();
  for (const imei of a) expected.set(imei, shipmentA);
  for (const imei of b) expected.set(imei, shipmentB);
  for (const imei of c) expected.set(imei, shipmentC);

  for (const item of inv.items) {
    expect(item.shipmentId).toBe(expected.get(item.imei));
  }

  // The inventory shipment filter is unit-scoped: shipment A only.
  const filteredRes = await page.request.get(
    `/api/inventory?shipmentId=${shipmentA}&pageSize=100`,
  );
  const filtered = (await filteredRes.json()) as { items: InventoryItem[] };
  expect(filtered.items.every((item) => item.shipmentId === shipmentA)).toBe(true);

  // Deleting shipment B must not touch A's or C's stock.
  const delRes = await deleteAsPage(page, `/api/shipments/${shipmentB}`);
  expect(delRes.status()).toBe(200);

  const afterRes = await page.request.get("/api/shipments?pageSize=100");
  const after = (await afterRes.json()) as { items: ShipmentSummary[] };
  const afterById = new Map(after.items.map((row) => [row.id, row]));
  expect(afterById.get(shipmentA)?.inStock).toBe(3);
  expect(afterById.get(shipmentC)?.inStock).toBe(4);
  expect(afterById.has(shipmentB)).toBe(false);

  // Shipments page shows the correct per-shipment count.
  await page.goto(`/shipments/${shipmentA}`);
  await expect(page.getByRole("heading", { name: new RegExp(modelName) })).toBeVisible();
  await expect(page.getByText("3 in stock · 0 sold")).toBeVisible();
});
