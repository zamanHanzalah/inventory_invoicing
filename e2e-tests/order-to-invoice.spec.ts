import { test, expect } from "@playwright/test";

/**
 * Critical journey: receive a shipment, pack an order by scanning an IMEI, and
 * generate the invoice (Page 1 summary + Page 2 IMEI manifest). Then confirm the
 * invoiced order is locked.
 *
 * All data is unique per run, so the test works against a seeded database and
 * can be re-run repeatedly.
 */
test("receive a shipment, pack an order by IMEI, and generate its invoice", async ({
  page,
}) => {
  const stamp = Date.now().toString();
  const imei = `88990${stamp.slice(-10)}`; // exactly 15 digits
  const suffix = stamp.slice(-6);
  const supplier = `E2E Supplier ${suffix}`;
  const modelName = `E2E Phone ${suffix} 128g`;
  const orderNumber = `E2E-${stamp}`;
  const customer = "E2E Customer";

  // ── Phase 1: receive a shipment ──────────────────────────────────────────
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Stock, orders and invoices" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Shipments", exact: true }).click();
  await expect(page).toHaveURL(/\/shipments$/);

  await page.getByRole("button", { name: "New shipment" }).first().click();
  await page.getByLabel("Supplier name").fill(supplier);
  await page.getByRole("button", { name: "Create shipment" }).click();
  await expect(page).toHaveURL(/\/shipments\/\d+$/);
  await expect(page.getByRole("heading", { name: supplier })).toBeVisible();

  // Add a phone model to the shipment.
  await page.getByLabel("Model name").fill(modelName);
  await page.getByLabel("Unit price").fill("199");
  await page.getByRole("button", { name: "Add model" }).click();

  const modelCard = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: modelName }) });
  await expect(modelCard).toHaveCount(1);
  await expect(modelCard.getByText("$199.00")).toBeVisible();

  // Scan the IMEI into the model.
  await modelCard.getByLabel("IMEI").fill(imei);
  await modelCard.getByRole("button", { name: "Add IMEI" }).click();
  await expect(modelCard.getByText("1 IMEI on record")).toBeVisible();
  await expect(modelCard.getByText(imei, { exact: true })).toBeVisible();

  // ── Phase 2: pack an order by IMEI ───────────────────────────────────────
  await page.getByRole("link", { name: "Orders", exact: true }).click();
  await expect(page).toHaveURL(/\/orders$/);

  await page.getByRole("button", { name: "New order" }).first().click();
  const orderNumberInput = page.getByLabel("Order number");
  await expect(orderNumberInput).toHaveValue(/ORD-\d{8}-\d{3}/); // server-suggested
  await orderNumberInput.fill(orderNumber);
  await page.getByLabel("Customer name").fill(customer);
  await page.getByRole("button", { name: "Create order" }).click();

  await expect(page).toHaveURL(/\/orders\/\d+$/);
  await expect(page.getByRole("heading", { name: orderNumber })).toBeVisible();

  const orderUrl = page.url();

  // Scan the IMEI into the order.
  await page.getByLabel("IMEI").fill(imei);
  await page.getByRole("button", { name: "Add", exact: true }).click();

  const packedPanel = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "What's in this order" }) });
  await expect(packedPanel.getByText(modelName)).toBeVisible();
  await expect(packedPanel.getByText(imei, { exact: true })).toBeVisible();
  await expect(packedPanel.getByText("1 × $199.00", { exact: true })).toBeVisible();

  // Mark packed, then generate the invoice.
  await page.getByRole("button", { name: "Mark as packed" }).click();
  const generateInvoice = page.getByRole("button", { name: "Generate invoice" });
  await expect(generateInvoice).toBeVisible();
  await generateInvoice.click();

  // ── Phase 3: invoice ─────────────────────────────────────────────────────
  await expect(page).toHaveURL(/\/orders\/\d+\/invoice$/);
  await expect(
    page.getByRole("button", { name: "Print / Save as PDF" }),
  ).toBeVisible();

  // Page 1 — summary table row: model, qty, unit price, line total.
  const summaryRow = page
    .locator("table")
    .first()
    .locator("tbody tr")
    .filter({ hasText: modelName });
  await expect(summaryRow).toHaveCount(1);
  await expect(summaryRow.getByRole("cell")).toHaveText([
    modelName,
    "1",
    "$199.00",
    "$199.00",
  ]);

  // Page 1 — grand total matches quantity × unit price.
  const grandTotal = page.getByText("Grand total").locator("..");
  await expect(grandTotal.getByText("$199.00")).toBeVisible();

  // Page 2 — IMEI manifest lists the sold IMEI, paginated.
  await expect(page.getByText("IMEI manifest", { exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: imei, exact: true })).toBeVisible();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();

  // ── Lock check: an invoiced order is read-only ───────────────────────────
  await page.getByRole("link", { name: `Order ${orderNumber}` }).click();
  await expect(page).toHaveURL(orderUrl);
  await expect(page.getByText("This order has been invoiced")).toBeVisible();
  await expect(page.getByLabel("IMEI")).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Generate invoice" }),
  ).toHaveCount(0);
});
