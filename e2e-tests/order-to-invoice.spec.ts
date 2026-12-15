import { test, expect, type Page } from "@playwright/test";

/**
 * Sign in through the real login screen. The seeded admin (admin / admin) is
 * created automatically the first time the app boots against an empty users
 * table.
 */
async function signIn(page: Page, username: string, password: string) {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("link", { name: "Dashboard", exact: true }),
  ).toBeVisible();
}

/**
 * Critical journey: receive a shipment, scan an order's IMEI, and generate the
 * invoice (Page 1 summary + Page 2 IMEI manifest), then confirm the invoiced
 * order is locked. Uses the hardware-scanner flow (Enter submits) plus bulk
 * IMEI paste for intake.
 */
test("receive a shipment, pack an order by IMEI, and generate its invoice", async ({
  page,
}) => {
  const stamp = Date.now().toString();
  const imei = `88990${stamp.slice(-10)}`; // exactly 15 digits
  const bulkImeiA = `88991${stamp.slice(-10)}`;
  const bulkImeiB = `88992${stamp.slice(-10)}`;
  const suffix = stamp.slice(-6);
  const supplier = `E2E Supplier ${suffix}`;
  const modelName = `E2E Phone ${suffix} 128g`;
  const orderNumber = `E2E-${stamp}`;
  const customer = `E2E Customer ${suffix}`;

  // ── Sign in as the seeded admin ──────────────────────────────────────────
  await signIn(page, "admin", "admin");
  await expect(
    page.getByRole("heading", { name: "Stock, orders and invoices" }),
  ).toBeVisible();

  // ── Phase 1: receive a shipment ──────────────────────────────────────────
  await page.getByRole("link", { name: "Shipments", exact: true }).click();
  await expect(page).toHaveURL(/\/shipments$/);

  await page.getByRole("button", { name: "New shipment" }).first().click();
  // Searchable supplier picker with inline quick-create.
  await page.getByLabel("Supplier", { exact: true }).click();
  await page.getByRole("button", { name: "New supplier" }).click();
  await page.getByLabel("Supplier name").fill(supplier);
  await page.getByRole("button", { name: "Create supplier" }).click();
  await expect(
    page.getByRole("button", { name: "Create shipment" }),
  ).toBeEnabled();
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

  // Scan the IMEI into the model — Enter submits, like a hardware scanner.
  const intakeInput = modelCard.getByLabel("IMEI");
  await intakeInput.fill(imei);
  await intakeInput.press("Enter");
  await expect(modelCard.getByText("1 IMEI on record")).toBeVisible();
  await expect(modelCard.getByText(imei, { exact: true })).toBeVisible();

  // Bulk paste: one IMEI per line.
  await modelCard
    .getByRole("button", { name: "Paste multiple IMEIs" })
    .click();
  await modelCard
    .getByLabel("IMEIs, one per line")
    .fill(`${bulkImeiA}\n${bulkImeiB}`);
  await modelCard.getByRole("button", { name: "Add all IMEIs" }).click();
  await expect(modelCard.getByText("3 IMEIs on record")).toBeVisible();
  await expect(modelCard.getByText(bulkImeiA, { exact: true })).toBeVisible();
  await expect(modelCard.getByText(bulkImeiB, { exact: true })).toBeVisible();

  // ── Phase 2: pack an order by IMEI ───────────────────────────────────────
  await page.getByRole("link", { name: "Orders", exact: true }).click();
  await expect(page).toHaveURL(/\/orders$/);

  await page.getByRole("button", { name: "New order" }).first().click();
  const orderNumberInput = page.getByLabel("Order number");
  await expect(orderNumberInput).toHaveValue(/ORD-\d{8}-\d{3}/); // server-suggested
  await orderNumberInput.fill(orderNumber);

  // Searchable customer picker with inline quick-create.
  await page.getByLabel("Customer", { exact: true }).click();
  await page.getByRole("button", { name: "New customer" }).click();
  await page.getByLabel("Customer name").fill(customer);
  await page.getByRole("button", { name: "Create customer" }).click();
  await expect(
    page.getByRole("button", { name: "Create order" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Create order" }).click();

  await expect(page).toHaveURL(/\/orders\/\d+$/);
  await expect(page.getByRole("heading", { name: orderNumber })).toBeVisible();

  const orderUrl = page.url();

  // Scan the IMEI into the order (Enter submits).
  const orderScan = page.getByLabel("IMEI");
  await orderScan.fill(imei);
  await orderScan.press("Enter");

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

  // Invoice number is separate from the order number.
  await expect(page.getByText(/INV-\d{8}-\d{3}/).first()).toBeVisible();
  await expect(page.getByText(`Order ${orderNumber}`).first()).toBeVisible();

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

  // ── Audit trail records the key actions ──────────────────────────────────
  await page.getByRole("link", { name: "Audit log", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  await page.getByLabel("Search audit log").fill(orderNumber);
  await expect(
    page.getByRole("cell", { name: "order.invoice", exact: true }).first(),
  ).toBeVisible();
});

/**
 * RBAC: admin creates an employee account, the employee signs in and sees only
 * the allowed screens; direct URL and API access to restricted features is 403.
 */
test("employee role is limited to allowed screens and API routes", async ({
  page,
}) => {
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  const username = `e2e.emp.${suffix}`;
  const password = `EmpPass!${suffix}`;

  // ── Admin creates the employee account ───────────────────────────────────
  await signIn(page, "admin", "admin");
  await page.getByRole("link", { name: "Users", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Users & accounts" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "New user" }).first().click();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByLabel("Role", { exact: true }).selectOption("employee");
  await page.getByRole("button", { name: "Create user" }).click();

  await page.getByLabel("Search users").fill(username);
  await expect(
    page.getByRole("button", { name: `Edit ${username}` }),
  ).toBeVisible();

  // Account creation is captured in the audit log.
  await page.getByRole("link", { name: "Audit log", exact: true }).click();
  await page.getByLabel("Search audit log").fill(username);
  await expect(
    page.getByRole("cell", { name: "user.create", exact: true }).first(),
  ).toBeVisible();

  // ── Log out and sign in as the employee ──────────────────────────────────
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login/);

  await signIn(page, username, password);
  await expect(
    page.getByRole("heading", { name: "Stock, orders and invoices" }),
  ).toBeVisible();

  // Only allowed navigation items are rendered.
  await expect(
    page.getByRole("link", { name: "Orders", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Inventory", exact: true }),
  ).toBeVisible();
  for (const hidden of [
    "Shipments",
    "Models",
    "Invoices",
    "Customers",
    "Suppliers",
    "Users",
    "Audit log",
    "Settings",
  ]) {
    await expect(
      page.getByRole("link", { name: hidden, exact: true }),
    ).toHaveCount(0);
  }

  // Limited dashboard: no invoiced value card for employees.
  await expect(page.getByText("Invoiced value")).toHaveCount(0);

  // Employee can select existing customers but cannot add new ones.
  await page.getByRole("link", { name: "Orders", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible();
  await page.getByRole("button", { name: "New order" }).first().click();
  await page.getByLabel("Customer", { exact: true }).click();
  await expect(page.getByPlaceholder("Search customers…")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "New customer" }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Direct URL access to restricted screens shows the forbidden panel.
  await page.goto("/users");
  await expect(
    page.getByText("You don't have permission to view this page"),
  ).toBeVisible();

  await page.goto("/audit-logs");
  await expect(
    page.getByText("You don't have permission to view this page"),
  ).toBeVisible();

  // Restricted APIs return 403; allowed employee APIs still work.
  const forbiddenChecks: Array<Promise<number>> = [
    page.request.get("/api/users").then((r) => r.status()),
    page.request.get("/api/audit-logs").then((r) => r.status()),
    page.request.get("/api/shipments").then((r) => r.status()),
    page.request.get("/api/suppliers").then((r) => r.status()),
    page.request.get("/api/invoices").then((r) => r.status()),
    page.request
      .post("/api/customers", { data: { name: "Blocked Co" } })
      .then((r) => r.status()),
  ];
  for (const status of await Promise.all(forbiddenChecks)) {
    expect(status).toBe(403);
  }

  const inventoryResponse = await page.request.get("/api/inventory");
  expect(inventoryResponse.status()).toBe(200);
  const customersResponse = await page.request.get("/api/customers");
  expect(customersResponse.status()).toBe(200);

  // Inventory screen is readable for employees.
  await page.goto("/inventory");
  await expect(page.getByRole("heading", { name: "Inventory" })).toBeVisible();
});

/**
 * Admin smoke: every navigation screen loads with its data (no API error
 * panels), and the customer directory search filters the list.
 */
test("admin can open every screen", async ({ page }) => {
  await signIn(page, "admin", "admin");

  const screens: Array<[string, string]> = [
    ["Shipments", "Shipments"],
    ["Models", "Phone models"],
    ["Orders", "Orders"],
    ["Invoices", "Invoices"],
    ["Inventory", "Inventory"],
    ["Customers", "Customers"],
    ["Suppliers", "Suppliers"],
    ["Users", "Users & accounts"],
    ["Audit log", "Audit log"],
    ["Settings", "Settings"],
  ];

  for (const [navLabel, heading] of screens) {
    await page.getByRole("link", { name: navLabel, exact: true }).click();
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    await expect(page.getByText("could not be loaded")).toHaveCount(0);
  }

  // Customer directory search narrows to the empty state for a bogus query.
  await page.getByRole("link", { name: "Customers", exact: true }).click();
  await page.getByLabel("Search customers").fill("zzzz-no-match");
  await expect(
    page.getByText('No customers match "zzzz-no-match"'),
  ).toBeVisible();
});
