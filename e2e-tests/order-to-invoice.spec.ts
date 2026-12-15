import { test, expect, type Page } from "@playwright/test";
import { E2E_ADMIN, ensureE2eAdmin } from "./fixtures/admin";

test.describe.configure({ timeout: 60_000 });

test.beforeAll(() => {
  ensureE2eAdmin();
});

/** Sign in through the real login screen with the given credentials. */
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

async function logout(page: Page) {
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect(page).toHaveURL(/\/login/);
}

/** Creates a unique employee account while signed in as admin. */
async function createEmployee(page: Page, username: string, password: string) {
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
}

const tenths = (stamp: string) => stamp.slice(-10);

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
  const imei = `88990${tenths(stamp)}`; // exactly 15 digits
  const bulkImeiA = `88991${tenths(stamp)}`;
  const bulkImeiB = `88992${tenths(stamp)}`;
  const suffix = stamp.slice(-6);
  const supplier = `E2E Supplier ${suffix}`;
  const modelName = `E2E Phone ${suffix} 128g`;
  const orderNumber = `E2E-${stamp}`;
  const customer = `E2E Customer ${suffix}`;

  // ── Sign in as the seeded admin ──────────────────────────────────────────
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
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
  await expect(page.getByText("Active", { exact: true }).first()).toBeVisible();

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
  await page.getByRole("link", { name: "Audit Logs", exact: true }).click();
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
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await createEmployee(page, username, password);

  // Account creation is captured in the audit log.
  await page.getByRole("link", { name: "Audit Logs", exact: true }).click();
  await page.getByLabel("Search audit log").fill(username);
  await expect(
    page.getByRole("cell", { name: "user.create", exact: true }).first(),
  ).toBeVisible();

  // ── Log out and sign in as the employee ──────────────────────────────────
  await logout(page);
  await signIn(page, username, password);
  await expect(
    page.getByRole("heading", { name: "Stock, orders and invoices" }),
  ).toBeVisible();

  // Only allowed navigation items are rendered.
  for (const visible of [
    "Dashboard",
    "Shipments",
    "Inventory / IMEIs",
    "Orders",
    "Packing",
    "Invoices",
  ]) {
    await expect(
      page.getByRole("link", { name: visible, exact: true }),
    ).toBeVisible();
  }
  for (const hidden of [
    "Phone Models",
    "Customers",
    "Suppliers",
    "Users",
    "Audit Logs",
    "Settings",
  ]) {
    await expect(
      page.getByRole("link", { name: hidden, exact: true }),
    ).toHaveCount(0);
  }
  for (const hiddenGroup of ["Contacts", "Administration"]) {
    await expect(page.getByText(hiddenGroup, { exact: true })).toHaveCount(0);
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
  const newOrderDialog = page.getByRole("dialog", { name: "New order" });
  await newOrderDialog.getByRole("button", { name: "Close" }).click();
  await expect(newOrderDialog).toHaveCount(0);

  // Shipments are visible to employees, but creation is manager-only.
  await page.getByRole("link", { name: "Shipments", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Shipments" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New shipment" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Completed" })).toHaveCount(0);

  // Packing queue and invoice register are readable for employees.
  await page.getByRole("link", { name: "Packing", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Packing" })).toBeVisible();
  await page.getByRole("link", { name: "Invoices", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Invoices" })).toBeVisible();

  // Direct URL access to restricted screens shows the forbidden panel.
  await page.goto("/users");
  await expect(
    page.getByText("You don't have permission to view this page"),
  ).toBeVisible();

  await page.goto("/audit-logs");
  await expect(
    page.getByText("You don't have permission to view this page"),
  ).toBeVisible();

  await page.goto("/models");
  await expect(
    page.getByText("You don't have permission to view this page"),
  ).toBeVisible();

  // Restricted APIs return 403; allowed employee APIs still work.
  const forbiddenChecks: Array<Promise<number>> = [
    page.request.get("/api/users").then((r) => r.status()),
    page.request.get("/api/audit-logs").then((r) => r.status()),
    page.request.get("/api/suppliers").then((r) => r.status()),
    page.request.post("/api/shipments", { data: {} }).then((r) => r.status()),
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
  const invoicesResponse = await page.request.get("/api/invoices");
  expect(invoicesResponse.status()).toBe(200);

  const shipmentsResponse = await page.request.get("/api/shipments?pageSize=100");
  expect(shipmentsResponse.status()).toBe(200);
  const shipmentsJson = (await shipmentsResponse.json()) as {
    items: Array<{ status: string }>;
  };
  expect(shipmentsJson.items.every((shipment) => shipment.status === "active")).toBe(
    true,
  );

  // Inventory screen is readable for employees.
  await page.goto("/inventory");
  await expect(page.getByRole("heading", { name: "Inventory" })).toBeVisible();
});

/**
 * Shipment lifecycle + employee intake + audit grouping:
 * employees scan/bulk-paste IMEIs into active shipments only, completed
 * shipments are hidden and return 403, managers can re-activate them, and bulk
 * intake produces one expandable audit row with the full IMEI list.
 */
test("employee IMEI intake, shipment completion, re-activation and grouped audit", async ({
  page,
}) => {
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  const supplier = `E2E Intake Supplier ${suffix}`;
  const modelName = `E2E Intake Phone ${suffix}`;
  const username = `e2e.intake.${suffix}`;
  const password = `IntakePass!${suffix}`;

  const singleImei = `88001${tenths(stamp)}`;
  const bulkImeiA = `88002${tenths(stamp)}`;
  const bulkImeiB = `88003${tenths(stamp)}`;
  const afterReactivateImei = `88004${tenths(stamp)}`;

  // ── Admin sets up an active shipment with one phone model ────────────────
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await page.getByRole("link", { name: "Shipments", exact: true }).click();
  await page.getByRole("button", { name: "New shipment" }).first().click();
  await page.getByLabel("Supplier", { exact: true }).click();
  await page.getByRole("button", { name: "New supplier" }).click();
  await page.getByLabel("Supplier name").fill(supplier);
  await page.getByRole("button", { name: "Create supplier" }).click();
  await expect(
    page.getByRole("button", { name: "Create shipment" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Create shipment" }).click();
  await expect(page).toHaveURL(/\/shipments\/\d+$/);
  const shipmentId = Number(page.url().match(/\/shipments\/(\d+)$/)?.[1]);
  expect(Number.isInteger(shipmentId)).toBe(true);

  await page.getByLabel("Model name").fill(modelName);
  await page.getByLabel("Unit price").fill("250");
  await page.getByRole("button", { name: "Add model" }).click();
  const adminModelCard = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: modelName }) });
  await expect(adminModelCard).toHaveCount(1);

  const shipmentDetailRes = await page.request.get(`/api/shipments/${shipmentId}`);
  expect(shipmentDetailRes.status()).toBe(200);
  const shipmentDetail = (await shipmentDetailRes.json()) as {
    status: string;
    models: Array<{ id: number; modelName: string }>;
  };
  expect(shipmentDetail.status).toBe("active");
  const modelId = shipmentDetail.models.find((m) => m.modelName === modelName)?.id;
  expect(Number.isInteger(modelId)).toBe(true);

  await createEmployee(page, username, password);
  await logout(page);

  // ── Employee can see the active shipment and add IMEIs ───────────────────
  await signIn(page, username, password);
  await page.getByRole("link", { name: "Shipments", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Shipments" })).toBeVisible();
  await page.getByLabel("Search shipments").fill(supplier);
  const shipmentLink = page.getByRole("link", { name: new RegExp(supplier) });
  await expect(shipmentLink).toBeVisible();
  await shipmentLink.click();
  await expect(page).toHaveURL(new RegExp(`/shipments/${shipmentId}$`));
  await expect(page.getByRole("heading", { name: supplier })).toBeVisible();

  // Employees cannot manage models or shipment status.
  await expect(page.getByRole("button", { name: "Add model" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Complete shipment" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Remove" })).toHaveCount(0);

  const employeeModelCard = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: modelName }) });
  const employeeIntake = employeeModelCard.getByLabel("IMEI");
  await employeeIntake.fill(singleImei);
  await employeeIntake.press("Enter");
  await expect(employeeModelCard.getByText("1 IMEI on record")).toBeVisible();

  await employeeModelCard
    .getByRole("button", { name: "Paste multiple IMEIs" })
    .click();
  await employeeModelCard
    .getByLabel("IMEIs, one per line")
    .fill(`${bulkImeiA}\n${bulkImeiB}`);
  await employeeModelCard.getByRole("button", { name: "Add all IMEIs" }).click();
  await expect(employeeModelCard.getByText("3 IMEIs on record")).toBeVisible();
  await expect(
    employeeModelCard.getByText(bulkImeiA, { exact: true }),
  ).toBeVisible();
  await expect(
    employeeModelCard.getByText(bulkImeiB, { exact: true }),
  ).toBeVisible();

  // Employee management APIs remain forbidden.
  const deniedStatuses: Array<Promise<number>> = [
    page.request
      .get(`/api/models/${modelId}/imeis`)
      .then((r) => r.status()),
    page.request
      .post(`/api/shipments/${shipmentId}/models`, {
        data: { modelName: "Blocked Model", unitPrice: 100 },
      })
      .then((r) => r.status()),
    page.request
      .patch(`/api/shipments/${shipmentId}/status`, {
        data: { status: "completed" },
      })
      .then((r) => r.status()),
  ];
  for (const status of await Promise.all(deniedStatuses)) {
    expect(status).toBe(403);
  }

  await logout(page);

  // ── Admin completes the shipment and checks the grouped audit row ────────
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await page.goto(`/shipments/${shipmentId}`);
  await expect(page.getByRole("heading", { name: supplier })).toBeVisible();
  await page.getByRole("button", { name: "Complete shipment" }).click();
  await page.getByRole("button", { name: "Yes, complete shipment" }).click();
  await expect(
    page.getByRole("button", { name: "Re-activate shipment" }),
  ).toBeVisible();
  await expect(
    page.getByText("This shipment is completed", { exact: true }),
  ).toBeVisible();

  // Completed tab lists the shipment for managers.
  await page.getByRole("link", { name: "Shipments", exact: true }).click();
  await page.getByRole("button", { name: "Completed", exact: true }).click();
  await page.getByLabel("Search shipments").fill(supplier);
  await expect(
    page.getByRole("link", { name: new RegExp(supplier) }),
  ).toBeVisible();

  // Audit API: one row per intake action (single + bulk = 2), full IMEI list.
  const auditRes = await page.request.get(
    `/api/audit-logs?shipmentId=${shipmentId}&action=inventory.intake&pageSize=50`,
  );
  expect(auditRes.status()).toBe(200);
  const auditJson = (await auditRes.json()) as {
    items: Array<{ details: string | null; action: string }>;
  };
  expect(auditJson.items).toHaveLength(2);
  const bulkDetails = auditJson.items
    .map((row) => JSON.parse(row.details ?? "{}") as Record<string, unknown>)
    .find((details) => details.count === 2);
  expect(bulkDetails).toBeTruthy();
  expect(bulkDetails?.shipmentId).toBe(shipmentId);
  expect(bulkDetails?.phoneModelId).toBe(modelId);
  expect(bulkDetails?.count).toBe(2);
  expect(bulkDetails?.imeis).toEqual(
    expect.arrayContaining([bulkImeiA, bulkImeiB]),
  );

  const completeRes = await page.request.get(
    `/api/audit-logs?shipmentId=${shipmentId}&action=shipment.complete`,
  );
  expect(completeRes.status()).toBe(200);
  const completeJson = (await completeRes.json()) as { items: unknown[] };
  expect(completeJson.items).toHaveLength(1);

  // Audit page: filters + expandable grouped IMEI row.
  await page.getByRole("link", { name: "Audit Logs", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Audit log" })).toBeVisible();
  const shipmentFilter = page.getByLabel("Filter by shipment");
  await expect(
    shipmentFilter.locator(`option[value="${shipmentId}"]`),
  ).toBeAttached();
  await shipmentFilter.selectOption(String(shipmentId));
  await page.getByLabel("Filter by action").selectOption("inventory.intake");
  await page.getByLabel("Filter by username").fill(username);
  await page.getByLabel("Filter by entity").selectOption("inventory_item");
  await expect(page.getByText("Added 2 IMEIs")).toBeVisible();
  await expect(page.getByText("Added 1 IMEI")).toBeVisible();
  await page.getByRole("button", { name: /Show IMEIs \(2\)/ }).click();
  await expect(page.getByText(bulkImeiA, { exact: true })).toBeVisible();
  await expect(page.getByText(bulkImeiB, { exact: true })).toBeVisible();
  await logout(page);

  // ── Employee can no longer see or touch the completed shipment ───────────
  await signIn(page, username, password);
  await page.getByRole("link", { name: "Shipments", exact: true }).click();
  await page.getByLabel("Search shipments").fill(supplier);
  await expect(
    page.getByText("No shipments match those filters"),
  ).toBeVisible();

  const employeeListRes = await page.request.get("/api/shipments?pageSize=100");
  expect(employeeListRes.status()).toBe(200);
  const employeeList = (await employeeListRes.json()) as {
    items: Array<{ id: number; status: string }>;
  };
  expect(employeeList.items.every((s) => s.status === "active")).toBe(true);
  expect(employeeList.items.some((s) => s.id === shipmentId)).toBe(false);

  const blockedDetailRes = await page.request.get(`/api/shipments/${shipmentId}`);
  expect(blockedDetailRes.status()).toBe(403);
  const blockedIntakeRes = await page.request.post(
    `/api/models/${modelId}/imeis`,
    { data: { imei: afterReactivateImei } },
  );
  expect(blockedIntakeRes.status()).toBe(403);

  await page.goto(`/shipments/${shipmentId}`);
  await expect(
    page.getByRole("heading", { name: "This shipment isn't available" }),
  ).toBeVisible();
  await expect(page.getByLabel("IMEI")).toHaveCount(0);
  await logout(page);

  // ── Manager re-activates; employee intake works again ────────────────────
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await page.goto(`/shipments/${shipmentId}`);
  await page.getByRole("button", { name: "Re-activate shipment" }).click();
  await page.getByRole("button", { name: "Yes, re-activate" }).click();
  await expect(
    page.getByRole("button", { name: "Complete shipment" }),
  ).toBeVisible();
  await logout(page);

  await signIn(page, username, password);
  await page.goto(`/shipments/${shipmentId}`);
  await expect(page.getByRole("heading", { name: supplier })).toBeVisible();
  const reopenedCard = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: modelName }) });
  const reopenedInput = reopenedCard.getByLabel("IMEI");
  await reopenedInput.fill(afterReactivateImei);
  await reopenedInput.press("Enter");
  await expect(reopenedCard.getByText("4 IMEIs on record")).toBeVisible();
});

/**
 * Admin smoke: every navigation screen loads with its data (no API error
 * panels), sidebar collapses, and mobile navigation uses a drawer with no
 * horizontal overflow.
 */
test("admin can open every screen and use sidebar navigation", async ({ page }) => {
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);

  // Desktop sidebar collapse toggle.
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(
    page.getByRole("button", { name: "Expand sidebar" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(
    page.getByRole("button", { name: "Collapse sidebar" }),
  ).toBeVisible();

  const screens: Array<[string, string]> = [
    ["Shipments", "Shipments"],
    ["Phone Models", "Phone models"],
    ["Orders", "Orders"],
    ["Packing", "Packing"],
    ["Invoices", "Invoices"],
    ["Inventory / IMEIs", "Inventory"],
    ["Customers", "Customers"],
    ["Suppliers", "Suppliers"],
    ["Users", "Users & accounts"],
    ["Audit Logs", "Audit log"],
    ["Settings", "Settings"],
  ];

  for (const [navLabel, heading] of screens) {
    const link = page.getByRole("link", { name: navLabel, exact: true });
    await link.click();
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".animate-pulse")).toHaveCount(0);
    await expect(page.getByText("could not be loaded")).toHaveCount(0);
  }

  // Customer directory search narrows to the empty state for a bogus query.
  await page.getByRole("link", { name: "Customers", exact: true }).click();
  await page.getByLabel("Search customers").fill("zzzz-no-match");
  await expect(
    page.getByText('No customers match "zzzz-no-match"'),
  ).toBeVisible();

  // Mobile: hamburger opens the categorized drawer; no horizontal scrolling.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Stock, orders and invoices" }),
  ).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(overflow).toBe(false);
  await page.getByRole("button", { name: "Open navigation menu" }).click();
  await expect(page.getByRole("link", { name: "Orders", exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Inventory / IMEIs", exact: true }),
  ).toBeVisible();
  await page.getByRole("link", { name: "Orders", exact: true }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible();
  const ordersOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  expect(ordersOverflow).toBe(false);
});
