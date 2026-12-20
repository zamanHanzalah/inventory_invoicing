import { test, expect, type Page } from "@playwright/test";
import { E2E_ADMIN, ensureE2eAdmin } from "./fixtures/admin";
import { deleteAsPage, patchAsPage, postAsPage } from "./fixtures/csrf";
import { installedTriggerNames, testPool } from "./fixtures/test-db";

test.describe.configure({ timeout: 60_000 });

test.beforeAll(async () => {
  await ensureE2eAdmin();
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

/**
 * Sign in as a brand-new account and complete the forced password rotation:
 * a password someone else set (an admin-created account, the seeded admin
 * password, or an admin reset) must be replaced before the app unlocks.
 */
async function signInAndRotatePassword(
  page: Page,
  username: string,
  currentPassword: string,
  newPassword: string,
) {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(currentPassword);
  await page.getByRole("button", { name: "Sign in" }).click();

  // The app is locked to the change-password screen until the one-time
  // password is replaced.
  await expect(page).toHaveURL(/\/account\/password$/);
  await expect(
    page.getByText("You must choose a new password to continue"),
  ).toBeVisible();

  await page.getByLabel("Current password").fill(currentPassword);
  await page.getByLabel("New password", { exact: true }).fill(newPassword);
  await page.getByLabel("Confirm new password").fill(newPassword);
  await page.getByRole("button", { name: "Update password" }).click();
  // The app leaves the change-password screen once the flag clears; wait for
  // that navigation to settle so later clicks cannot race the redirect.
  await expect(page).not.toHaveURL(/\/account\/password$/);
  await expect(
    page.getByRole("link", { name: "Dashboard", exact: true }),
  ).toBeVisible();
}

const tenths = (stamp: string) => stamp.slice(-10);

/**
 * Critical journey: receive a shipment, create an order by picking only the
 * customer, have an employee scan the IMEIs into it, then review the scanned
 * phones, set their selling prices, pack and invoice as a manager — and
 * confirm the invoiced order is locked.
 */
test("manager creates a customer-only order, employee scans IMEIs, manager prices, packs and invoices it", async ({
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
  const username = `e2e.pack.${suffix}`;
  const password = `PackPass!${suffix}`;

  // ── Sign in as the seeded admin ──────────────────────────────────────────
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await expect(
    page.getByRole("heading", { name: "Stock, orders and invoices" }),
  ).toBeVisible();
  await expect(page.getByText("Pending orders").first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Phone Models/i })).toHaveCount(0);

  // ── Phase 1: receive a shipment ──────────────────────────────────────────
  await page.getByRole("link", { name: "Shipments", exact: true }).click();
  await expect(page).toHaveURL(/\/shipments$/);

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
  await expect(page.getByRole("heading", { name: supplier })).toBeVisible();

  await page.getByLabel("Phone type name").fill(modelName);
  await page.getByLabel("Unit cost").fill("120");
  await page.getByRole("button", { name: "Add type" }).click();

  const modelCard = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: modelName }) });
  await expect(modelCard).toHaveCount(1);

  const intakeInput = modelCard.getByLabel("IMEI");
  await intakeInput.fill(imei);
  await intakeInput.press("Enter");
  await expect(modelCard.getByText("1 IMEI on record")).toBeVisible();

  await modelCard.getByRole("button", { name: "Paste multiple IMEIs" }).click();
  await modelCard
    .getByLabel("IMEIs, one per line")
    .fill(`${bulkImeiA}\n${bulkImeiB}`);
  await modelCard.getByRole("button", { name: "Add all IMEIs" }).click();
  await expect(modelCard.getByText("3 IMEIs on record")).toBeVisible();

  // ── Phase 2: manager creates the order — customer only ───────────────────
  await page.getByRole("link", { name: "Orders", exact: true }).click();
  await expect(page).toHaveURL(/\/orders$/);

  await page.getByRole("button", { name: "New order" }).first().click();
  const orderNumberInput = page.getByLabel("Order number");
  await expect(orderNumberInput).toHaveValue(/ORD-\d{8}-\d{3}/);
  await orderNumberInput.fill(orderNumber);

  await page.getByLabel("Customer", { exact: true }).click();
  await page.getByRole("button", { name: "New customer" }).click();
  await page.getByLabel("Customer name").fill(customer);
  await page.getByRole("button", { name: "Create customer" }).click();
  await expect(page.getByRole("button", { name: "Create order" })).toBeEnabled();
  await page.getByRole("button", { name: "Create order" }).click();

  await expect(page).toHaveURL(/\/orders\/\d+$/);
  await expect(page.getByRole("heading", { name: orderNumber })).toBeVisible();
  // Nothing is requested up front: the order starts empty, awaiting scans.
  await expect(page.getByText("No IMEIs scanned yet")).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark as packed" })).toBeDisabled();
  const orderUrl = page.url();
  const orderId = Number(page.url().match(/\/orders\/(\d+)$/)?.[1]);

  await createEmployee(page, username, password);
  await logout(page);

  // ── Phase 3: employee scans all the IMEIs into the order ─────────────────
  // A freshly created account must replace the password the admin set first.
  const rotatedPassword = `${password}Rotated`;
  await signInAndRotatePassword(page, username, password, rotatedPassword);
  await expect(
    page.getByRole("heading", { name: "My warehouse workspace" }),
  ).toBeVisible();

  // Navigation is role-specific.
  for (const visible of ["Dashboard", "Active Shipments", "Inventory Search", "Packing"]) {
    await expect(page.getByRole("link", { name: visible, exact: true })).toBeVisible();
  }
  // Employees get a "Sales" category heading with Packing under it, like other roles.
  await expect(page.getByText("Sales", { exact: true })).toBeVisible();
  for (const hidden of ["Orders", "Invoices", "Reports", "Customers", "Suppliers", "Users", "Audit Logs", "Settings", "Database"]) {
    await expect(page.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
  }

  await page.getByRole("link", { name: "Packing", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Packing", exact: true })).toBeVisible();
  await page.getByLabel("Search packing queue").fill(orderNumber);
  await page.getByRole("link", { name: new RegExp(orderNumber) }).first().click();
  await expect(page).toHaveURL(new RegExp(`/packing/${orderId}$`));

  const packScan = page.getByLabel("IMEI");
  await packScan.fill(imei);
  await packScan.press("Enter");
  await expect(page.getByText("1 scanned IMEI").first()).toBeVisible();
  // Employees do not pack: no pack button, and no prices are shown.
  await expect(page.getByRole("button", { name: "Mark as packed" })).toHaveCount(0);

  await packScan.fill(bulkImeiA);
  await packScan.press("Enter");
  await expect(page.getByText("2 scanned IMEIs").first()).toBeVisible();

  // Scan any phone type, any quantity — no requested-model cap.
  await packScan.fill(bulkImeiB);
  await packScan.press("Enter");
  await expect(page.getByText("3 scanned IMEIs").first()).toBeVisible();
  await logout(page);

  // ── Phase 4: manager reviews phones, prices them, packs and invoices ─────
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await page.goto(orderUrl);
  await expect(page.getByRole("heading", { name: orderNumber })).toBeVisible();
  // Every scanned phone type has its IMEIs listed under it, still unpriced.
  await expect(page.getByText("Needs price")).toBeVisible();
  await expect(page.getByText(imei, { exact: true })).toBeVisible();
  await expect(page.getByText(bulkImeiA, { exact: true })).toBeVisible();
  await expect(page.getByText(bulkImeiB, { exact: true })).toBeVisible();
  // Packing stays blocked until every scanned phone type has a selling price.
  const markPackedOnReview = page.getByRole("button", { name: "Mark as packed" });
  await expect(markPackedOnReview).toBeDisabled();

  const priceInput = page.getByLabel("Selling price per unit").first();
  await priceInput.fill("249");
  await page.getByRole("button", { name: "Set price" }).click();
  await expect(page.getByText("Priced", { exact: true })).toBeVisible();
  await expect(markPackedOnReview).toBeEnabled();
  await markPackedOnReview.click();
  await expect(page.getByRole("button", { name: "Generate invoice" })).toBeVisible();

  // Manager dashboard surfaces packed orders awaiting invoicing.
  await page.goto("/");
  const pendingSection = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Needs manager action" }) });
  await expect(
    pendingSection.getByRole("link", { name: new RegExp(orderNumber) }).first(),
  ).toBeVisible();
  await page.goto(orderUrl);
  await expect(page.getByRole("heading", { name: orderNumber })).toBeVisible();
  await page.getByRole("button", { name: "Generate invoice" }).click();

  await expect(page).toHaveURL(/\/orders\/\d+\/invoice$/);
  await expect(
    page.getByRole("button", { name: "Print / Save as PDF" }),
  ).toBeVisible();
  await expect(page.getByText(/INV-\d{8}-\d{3}/).first()).toBeVisible();
  await expect(page.getByText(`Order ${orderNumber}`).first()).toBeVisible();

  const summaryRow = page
    .locator("table")
    .first()
    .locator("tbody tr")
    .filter({ hasText: modelName });
  await expect(summaryRow).toHaveCount(1);
  await expect(summaryRow.getByRole("cell")).toHaveText([
    modelName,
    "3",
    "$249.00",
    "$747.00",
  ]);
  await expect(page.getByRole("cell", { name: imei, exact: true })).toBeVisible();
  await expect(
    page.getByRole("cell", { name: bulkImeiA, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("cell", { name: bulkImeiB, exact: true }),
  ).toBeVisible();

  // ── Lock check: an invoiced order is read-only ───────────────────────────
  // Further edits to an invoiced order are rejected.
  const lockedOrderRes = await postAsPage(page, "/api/orders", {
    orderNumber: `${orderNumber}-DUP`,
    customerId: 1,
  });
  expect([400, 409]).toContain(lockedOrderRes.status());
  await page.getByRole("link", { name: `Order ${orderNumber}` }).click();
  await expect(page).toHaveURL(orderUrl);
  await expect(
    page.getByText("This order has been invoiced and is locked."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate invoice" })).toHaveCount(0);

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
 * the allowed screens; direct URL and API access to restricted features is 403
 * and logged in the audit trail.
 */
test("employee role is limited to allowed screens and API routes", async ({
  page,
}) => {
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  const username = `e2e.emp.${suffix}`;
  const password = `EmpPass!${suffix}`;
  const rotatedPassword = `${password}Rotated`;

  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await createEmployee(page, username, password);

  await logout(page);
  await signInAndRotatePassword(page, username, password, rotatedPassword);
  await expect(
    page.getByRole("heading", { name: "My warehouse workspace" }),
  ).toBeVisible();

  for (const visible of ["Dashboard", "Active Shipments", "Inventory Search", "Packing"]) {
    await expect(page.getByRole("link", { name: visible, exact: true })).toBeVisible();
  }
  // Employees now see a "Sales" group heading above Packing.
  await expect(page.getByText("Sales", { exact: true })).toBeVisible();
  for (const hidden of ["Orders", "Invoices", "Reports", "Customers", "Suppliers", "Users", "Audit Logs", "Settings", "Database"]) {
    await expect(page.getByRole("link", { name: hidden, exact: true })).toHaveCount(0);
  }
  for (const hiddenGroup of ["Contacts", "Administration"]) {
    await expect(page.getByText(hiddenGroup, { exact: true })).toHaveCount(0);
  }

  // Limited dashboard: no financial data.
  await expect(page.getByText("Invoiced value")).toHaveCount(0);
  await expect(page.getByText("IMEIs sold")).toHaveCount(0);

  // Direct URL access to restricted screens shows the forbidden panel.
  for (const path of ["/orders", "/invoices", "/reports", "/users", "/audit-logs", "/database", "/customers", "/suppliers", "/settings"]) {
    await page.goto(path);
    await expect(
      page.getByText("You don't have permission to view this page"),
    ).toBeVisible();
  }

  // Restricted APIs return 403; allowed employee APIs still work.
  const forbiddenChecks: Array<Promise<number>> = [
    page.request.get("/api/users").then((r) => r.status()),
    page.request.get("/api/audit-logs").then((r) => r.status()),
    page.request.get("/api/suppliers").then((r) => r.status()),
    page.request.get("/api/customers").then((r) => r.status()),
    page.request.get("/api/models").then((r) => r.status()),
    page.request.get("/api/orders").then((r) => r.status()),
    page.request.get("/api/invoices").then((r) => r.status()),
    page.request.get("/api/reports/by-phone-type").then((r) => r.status()),
    page.request.get("/api/reports/summary").then((r) => r.status()),
    page.request.get("/api/admin/database/tables").then((r) => r.status()),
    postAsPage(page, "/api/admin/database/clear", {}).then((r) => r.status()),
    postAsPage(page, "/api/shipments", {}).then((r) => r.status()),
    postAsPage(page, "/api/orders", {}).then((r) => r.status()),
  ];
  for (const status of await Promise.all(forbiddenChecks)) {
    expect(status).toBe(403);
  }

  const inventoryResponse = await page.request.get("/api/inventory");
  expect(inventoryResponse.status()).toBe(200);
  const inventoryJson = (await inventoryResponse.json()) as {
    items: Array<Record<string, unknown>>;
    models: Array<Record<string, unknown>>;
    shipments: Array<Record<string, unknown>>;
  };
  for (const item of inventoryJson.items) {
    expect(item.unitPrice ?? null).toBeNull();
    expect(item.supplierName ?? null).toBeNull();
    expect(item.orderId ?? null).toBeNull();
  }

  const shipmentsResponse = await page.request.get("/api/shipments?pageSize=100");
  expect(shipmentsResponse.status()).toBe(200);
  const shipmentsJson = (await shipmentsResponse.json()) as {
    items: Array<{ status: string; supplierName: string | null }>;
  };
  expect(
    shipmentsJson.items.every(
      (shipment) => shipment.status === "active" && shipment.supplierName === null,
    ),
  ).toBe(true);

  const statsResponse = await page.request.get("/api/stats");
  expect(statsResponse.status()).toBe(200);
  const statsJson = (await statsResponse.json()) as Record<string, unknown>;
  expect(statsJson.invoicedValue).toBeUndefined();
  expect(statsJson.orders).toBeUndefined();

  // Inventory screen is readable for employees without prices.
  await page.goto("/inventory");
  await expect(page.getByRole("heading", { name: "Inventory Search" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Unit price" })).toHaveCount(0);
});

/**
 * Shipment lifecycle + employee intake + audit grouping.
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
  await expect(page.getByRole("heading", { name: supplier })).toBeVisible();
  const shipmentLabelText = `SHP-${String(shipmentId).padStart(4, "0")}`;

  await page.getByLabel("Phone type name").fill(modelName);
  await page.getByLabel("Unit cost").fill("150");
  await page.getByRole("button", { name: "Add type" }).click();

  const detailRes = await page.request.get(`/api/shipments/${shipmentId}`);
  expect(detailRes.status()).toBe(200);
  const shipmentDetail = (await detailRes.json()) as {
    status: string;
    models: Array<{ id: number; modelName: string }>;
  };
  expect(shipmentDetail.status).toBe("active");
  const modelId = shipmentDetail.models.find((m) => m.modelName === modelName)?.id;
  expect(Number.isInteger(modelId)).toBe(true);

  await createEmployee(page, username, password);
  await logout(page);

  // ── Employee: active shipment is visible and intake works ────────────────
  const rotatedPassword = `${password}Rotated`;
  await signInAndRotatePassword(page, username, password, rotatedPassword);
  await page.getByRole("link", { name: "Active Shipments", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Active Shipments" })).toBeVisible();
  const shipmentLink = page.getByRole("link", {
    name: new RegExp(`SHP-${String(shipmentId).padStart(4, "0")}`),
  });
  await expect(shipmentLink).toBeVisible();
  await shipmentLink.click();
  await expect(page).toHaveURL(new RegExp(`/shipments/${shipmentId}$`));
  await expect(page.getByRole("heading", { name: shipmentLabelText })).toBeVisible();
  // Shipment label is shown; supplier name is hidden from employees.
  await expect(page.getByText(supplier)).toHaveCount(0);

  await expect(page.getByRole("button", { name: "Add type" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add model" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Complete shipment" })).toHaveCount(0);

  const employeeModelCard = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: modelName }) });
  const employeeIntake = employeeModelCard.getByLabel("IMEI");
  await employeeIntake.fill(singleImei);
  await employeeIntake.press("Enter");
  await expect(employeeModelCard.getByText("1 IMEI on record")).toBeVisible();

  await employeeModelCard.getByRole("button", { name: "Paste multiple IMEIs" }).click();
  await employeeModelCard
    .getByLabel("IMEIs, one per line")
    .fill(`${bulkImeiA}\n${bulkImeiB}`);
  await employeeModelCard.getByRole("button", { name: "Add all IMEIs" }).click();
  await expect(employeeModelCard.getByText("3 IMEIs on record")).toBeVisible();

  const deniedStatuses: Array<Promise<number>> = [
    page.request.get(`/api/models/${modelId}/imeis`).then((r) => r.status()),
    page.request
      .post(`/api/shipments/${shipmentId}/models`, {
        data: { modelName: "Blocked Model", cost: 100 },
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

  // ── Admin completes shipment and inspects grouped audit rows ─────────────
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await page.goto(`/shipments/${shipmentId}`);
  await page.getByRole("button", { name: "Complete shipment" }).click();
  await page.getByRole("button", { name: "Yes, complete shipment" }).click();
  await expect(page.getByRole("button", { name: "Re-activate shipment" })).toBeVisible();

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
  expect(bulkDetails?.imeis).toEqual(expect.arrayContaining([bulkImeiA, bulkImeiB]));

  await page.getByRole("link", { name: "Audit Logs", exact: true }).click();
  const shipmentFilter = page.getByLabel("Filter by shipment");
  await shipmentFilter.selectOption(String(shipmentId));
  await page.getByLabel("Filter by action").selectOption("inventory.intake");
  await expect(page.getByText("Added 2 IMEIs")).toBeVisible();
  await page.getByRole("button", { name: /Show IMEIs \(2\)/ }).click();
  await expect(page.getByText(bulkImeiA, { exact: true })).toBeVisible();
  await logout(page);

  // ── Completed shipment disappears and returns 403 for employees ──────────
  await signIn(page, username, rotatedPassword);
  await page.goto("/shipments");
  const activeListRes = await page.request.get("/api/shipments?pageSize=100");
  const activeListJson = (await activeListRes.json()) as {
    items: Array<{ id: number; status: string }>;
  };
  expect(activeListJson.items.every((s) => s.status === "active")).toBe(true);
  expect(activeListJson.items.some((s) => s.id === shipmentId)).toBe(false);

  const blockedDetailRes = await page.request.get(`/api/shipments/${shipmentId}`);
  expect(blockedDetailRes.status()).toBe(403);
  const blockedIntakeRes = await postAsPage(page, `/api/models/${modelId}/imeis`, {
    imei: afterReactivateImei,
    shipmentId,
  });
  expect(blockedIntakeRes.status()).toBe(403);
  await logout(page);

  // ── Re-activate and confirm employee access returns ──────────────────────
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await page.goto(`/shipments/${shipmentId}`);
  await page.getByRole("button", { name: "Re-activate shipment" }).click();
  await page.getByRole("button", { name: "Yes, re-activate" }).click();
  await expect(page.getByRole("button", { name: "Complete shipment" })).toBeVisible();
});

/**
 * Admin database console: table inspection redacts password hashes, clear
 * requires the typed phrase, protected tables are rejected, and clearing an
 * order releases its IMEIs without touching users, invoices or audit logs.
 */
test("admin database console inspects tables and safely clears operational data", async ({
  page,
}) => {
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);

  await page.getByRole("link", { name: "Database", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Database", exact: true })).toBeVisible();
  await expect(page.getByText("Users & audit history stay intact")).toBeVisible();
  await expect(page.getByText("Local database tables")).toBeVisible();

  // Inspecting the users table never returns credential material: the viewer
  // projects an allowlisted set of safe columns, so password_hash is absent.
  await page.getByRole("button", { name: /Users/ }).first().click();
  await expect(
    page.getByRole("columnheader", { name: "password_hash" }),
  ).toHaveCount(0);
  const usersPreview = await page.request.get("/api/admin/database/tables/users");
  expect(usersPreview.status()).toBe(200);
  const usersPreviewJson = (await usersPreview.json()) as {
    columns: Array<{ name: string }>;
    items: Array<Record<string, unknown>>;
  };
  expect(usersPreviewJson.columns.some((c) => c.name === "password_hash")).toBe(false);
  expect(usersPreviewJson.items.every((row) => !("password_hash" in row))).toBe(true);

  // Wrong phrase keeps the confirm button disabled.
  await page.getByRole("button", { name: "Run preset" }).first().click();
  const confirmInput = page.getByLabel(/Type CLEAR DATA to confirm/);
  await confirmInput.fill("clear data");
  await page.getByLabel("Confirm your password").fill(E2E_ADMIN.password);
  await expect(page.getByRole("button", { name: "Clear data" })).toBeDisabled();
  await page.getByRole("button", { name: "Cancel" }).click();

  // API: wrong confirmation phrase → 400.
  const wrongPhrase = await postAsPage(page, "/api/admin/database/clear", {
    target: "preset",
    preset: "packing_queue",
    confirmation: "nope",
    password: E2E_ADMIN.password,
  });
  expect(wrongPhrase.status()).toBe(400);

  // API: clearing without re-entering the password → 400.
  const noPassword = await postAsPage(page, "/api/admin/database/clear", {
    target: "preset",
    preset: "packing_queue",
    confirmation: "CLEAR DATA",
  });
  expect(noPassword.status()).toBe(400);

  // API: protected tables → 403 TABLE_PROTECTED and logged.
  for (const table of ["users", "audit_logs"]) {
    const res = await postAsPage(page, "/api/admin/database/clear", {
      target: "table",
      table,
      confirmation: "CLEAR DATA",
      password: E2E_ADMIN.password,
    });
    expect(res.status()).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("TABLE_PROTECTED");
  }

  // Create a disposable draft order (customer only), then clear orders.
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  const orderNumber = `DB-CLR-${suffix}`;
  const customerRes = await postAsPage(page, "/api/customers", {
    name: `DB Clear Customer ${suffix}`,
  });
  expect(customerRes.status()).toBe(201);
  const customer = (await customerRes.json()) as { id: number };
  const orderRes = await postAsPage(page, "/api/orders", {
    orderNumber,
    customerId: customer.id,
  });
  expect(orderRes.status()).toBe(201);
  const order = (await orderRes.json()) as { id: number };

  const auditBefore = (await (await page.request.get("/api/audit-logs?pageSize=1")).json()) as { total: number };
  const usersBefore = (await (await page.request.get("/api/users?pageSize=100")).json()) as { total: number };
  const invoicesBefore = (await (await page.request.get("/api/invoices?pageSize=1")).json()) as { total: number };

  const clearRes = await postAsPage(page, "/api/admin/database/clear", {
    target: "preset",
    preset: "packing_queue",
    confirmation: "CLEAR DATA",
    password: E2E_ADMIN.password,
  });
  expect(clearRes.status()).toBe(200);

  // Order is gone.
  const orderAfter = await page.request.get(`/api/orders/${order.id}`);
  expect(orderAfter.status()).toBe(404);

  // Users and invoices remain; audit log grew (never cleared).
  const usersAfter = (await (await page.request.get("/api/users?pageSize=100")).json()) as { total: number };
  expect(usersAfter.total).toBe(usersBefore.total);
  const invoicesAfter = (await (await page.request.get("/api/invoices?pageSize=1")).json()) as { total: number };
  expect(invoicesAfter.total).toBe(invoicesBefore.total);
  const auditAfter = (await (await page.request.get("/api/audit-logs?pageSize=1")).json()) as { total: number };
  expect(auditAfter.total).toBeGreaterThan(auditBefore.total);

  const clearAudit = await page.request.get("/api/audit-logs?action=database.clear&pageSize=10");
  const clearAuditJson = (await clearAudit.json()) as { items: Array<{ details: string | null }> };
  const presetDetails = clearAuditJson.items
    .map((row) => JSON.parse(row.details ?? "{}") as {
      preset?: string;
      clearedTables?: string[];
    })
    .find((details) => details.preset === "packing_queue");
  expect(presetDetails).toBeTruthy();
  expect(Array.isArray(presetDetails?.clearedTables)).toBe(true);

  // Permission denials from the protected-table attempts are logged (admin-visible).
  const deniedRes = await page.request.get("/api/audit-logs?action=permission_denied&entityType=database_table&pageSize=10");
  const deniedJson = (await deniedRes.json()) as { total: number };
  expect(deniedJson.total).toBeGreaterThanOrEqual(2);

  // Wipe all testing data hard-deletes every business table — including
  // invoiced orders and invoices. The invoice immutability triggers are
  // dropped first, the transaction runs, then the triggers are re-created.
  const usersBeforeWipe = (await (await page.request.get("/api/users?pageSize=100")).json()) as { total: number };
  const auditBeforeWipe = (await (await page.request.get("/api/audit-logs?pageSize=1")).json()) as { total: number };
  // Wait out the admin clear cooldown (2s) after the previous clear.
  await new Promise((resolve) => setTimeout(resolve, 2200));
  const wipeRes = await postAsPage(page, "/api/admin/database/clear", {
    target: "preset",
    preset: "wipe_all",
    confirmation: "CLEAR DATA",
    password: E2E_ADMIN.password,
  });
  expect(wipeRes.status()).toBe(200);

  const tablesAfterWipe = (await (
    await page.request.get("/api/admin/database/tables")
  ).json()) as { tables: Array<{ name: string; rowCount: number }> };
  for (const name of [
    "customers",
    "suppliers",
    "shipments",
    "shipment_phone_models",
    "phone_models",
    "inventory_items",
    "orders",
    "order_items",
    "invoices",
  ]) {
    const meta = tablesAfterWipe.tables.find((table) => table.name === name);
    expect(meta?.rowCount, `${name} should be empty after wipe_all`).toBe(0);
  }

  // Users and the append-only audit log survive the wipe (and the wipe itself
  // is recorded in it).
  const usersAfterWipe = (await (await page.request.get("/api/users?pageSize=100")).json()) as { total: number };
  expect(usersAfterWipe.total).toBe(usersBeforeWipe.total);
  const auditAfterWipe = (await (await page.request.get("/api/audit-logs?pageSize=1")).json()) as { total: number };
  expect(auditAfterWipe.total).toBeGreaterThan(auditBeforeWipe.total);

  // The immutability / append-only triggers are put back after the wipe.
  const triggers = await installedTriggerNames();
  for (const trigger of [
    "invoices_no_update",
    "invoices_no_delete",
    "audit_logs_no_update",
    "audit_logs_no_delete",
  ]) {
    expect(triggers).toContain(trigger);
  }

  // The recreated invoice trigger is enforced again: a fresh invoiced order
  // cannot be edited or deleted at the SQL level.
  const stamp2 = Date.now().toString();
  const suffix2 = stamp2.slice(-6);
  const imei = `77007${stamp2.slice(-10)}`;
  const triggerSupplier = (await (
    await postAsPage(page, "/api/suppliers", { name: `Trigger Supplier ${suffix2}` })
  ).json()) as { id: number };
  const triggerShipment = (await (
    await postAsPage(page, "/api/shipments", {
      shipmentDate: new Date().toISOString().slice(0, 10),
      supplierId: triggerSupplier.id,
    })
  ).json()) as { id: number };
  const triggerModel = (await (
    await postAsPage(page, `/api/shipments/${triggerShipment.id}/models`, {
      modelName: `Trigger Phone ${suffix2}`,
      cost: 50,
    })
  ).json()) as { id: number };
  expect(
    (
      await postAsPage(page, `/api/models/${triggerModel.id}/imeis`, {
        imeis: [imei],
        shipmentId: triggerShipment.id,
      })
    ).status(),
  ).toBeLessThan(300);
  const triggerCustomer = (await (
    await postAsPage(page, "/api/customers", { name: `Trigger Customer ${suffix2}` })
  ).json()) as { id: number };
  const triggerOrder = (await (
    await postAsPage(page, "/api/orders", {
      orderNumber: `TRG-${suffix2}`,
      customerId: triggerCustomer.id,
    })
  ).json()) as { id: number };
  expect(
    (await postAsPage(page, `/api/packing/orders/${triggerOrder.id}/scan`, { imei })).status(),
  ).toBe(200);
  expect(
    (
      await postAsPage(page, `/api/orders/${triggerOrder.id}/items`, {
        phoneModelId: triggerModel.id,
        unitPrice: 80,
      })
    ).status(),
  ).toBeLessThan(300);
  expect(
    (await postAsPage(page, `/api/packing/orders/${triggerOrder.id}/pack`, {})).status(),
  ).toBe(200);
  expect((await postAsPage(page, `/api/orders/${triggerOrder.id}/invoice`, {})).status()).toBeLessThan(300);

  await expect(
    testPool().query("UPDATE invoices SET grand_total = grand_total + 1 WHERE order_id = ?", [
      triggerOrder.id,
    ]),
  ).rejects.toThrow(/invoices are immutable/i);
  await expect(
    testPool().query("DELETE FROM invoices WHERE order_id = ?", [triggerOrder.id]),
  ).rejects.toThrow(/invoices are immutable/i);
});

/**
 * Admin smoke: every navigation screen loads with its data (no API error
 * panels), sidebar collapses, and mobile navigation uses a drawer with no
 * horizontal overflow.
 */
test("admin can open every screen and use sidebar navigation", async ({ page }) => {
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);

  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(page.getByRole("button", { name: "Expand sidebar" })).toBeVisible();
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect(page.getByRole("button", { name: "Collapse sidebar" })).toBeVisible();

  const screens: Array<[string, string]> = [
    ["Shipments", "Shipments"],
    ["Orders", "Orders"],
    ["Packing", "Packing"],
    ["Invoices", "Invoices"],
    ["Reports", "Reports"],
    ["Inventory", "Inventory"],
    ["Customers", "Customers"],
    ["Suppliers", "Suppliers"],
    ["Users", "Users & accounts"],
    ["Audit Logs", "Audit log"],
    ["Settings", "Settings"],
    ["Database", "Database"],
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

  // Mobile: hamburger opens the drawer; no horizontal scrolling.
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
  await page.getByRole("link", { name: "Orders", exact: true }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(
    page.getByRole("heading", { name: "Orders", exact: true }),
  ).toBeVisible();
});

/**
 * Cost, delete-shipment and reports: a manager adds a phone type with a unit
 * cost, edits the cost (unsold units update), invoices an order, reads the
 * report, deletes an empty active shipment, and is blocked from deleting a
 * shipment with a sold IMEI.
 */
test("manager manages shipment cost, deletes an accidental shipment, and reads profit reports", async ({
  page,
}) => {
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);

  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  const modelName = `E2E Cost Phone ${suffix}`;
  const supplierName = `E2E Cost Supplier ${suffix}`;
  const customerName = `E2E Cost Customer ${suffix}`;
  const imei = `3535${stamp.slice(-11)}`;

  // Create supplier + active shipment via the API.
  const supplierRes = await postAsPage(page, "/api/suppliers", { name: supplierName });
  expect(supplierRes.status()).toBe(201);
  const supplier = (await supplierRes.json()) as { id: number };

  const shipmentRes = await postAsPage(page, "/api/shipments", {
    shipmentDate: new Date().toISOString().slice(0, 10),
    supplierId: supplier.id,
  });
  expect(shipmentRes.status()).toBe(201);
  const shipment = (await shipmentRes.json()) as { id: number };

  // Add the phone type with a cost through the UI.
  await page.goto(`/shipments/${shipment.id}`);
  await expect(page.getByRole("heading", { name: supplierName })).toBeVisible();
  await page.getByLabel("Phone type name").fill(modelName);
  await page.getByLabel("Unit cost").fill("100");
  await page.getByRole("button", { name: "Add type" }).click();

  const modelCard = page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: modelName }) });
  await expect(modelCard).toHaveCount(1);
  await expect(modelCard.getByText(/Cost \$100\.00 \/ unit/)).toBeVisible();

  const detailRes = await page.request.get(`/api/shipments/${shipment.id}`);
  const detail = (await detailRes.json()) as {
    models: Array<{ id: number; modelName: string; cost: number | null }>;
  };
  const modelId = detail.models.find((m) => m.modelName === modelName)?.id;
  expect(Number.isInteger(modelId)).toBe(true);
  expect(detail.models.find((m) => m.id === modelId)?.cost).toBe(100);

  // Scan one IMEI into the phone type (snapshots the unit cost).
  const intakeRes = await postAsPage(page, `/api/models/${modelId}/imeis`, {
    imei,
    shipmentId: shipment.id,
  });
  expect(intakeRes.status()).toBe(201);

  // Edit the unit cost via the UI; the unsold unit adopts the new cost.
  await modelCard.getByRole("button", { name: "Edit cost" }).click();
  const costInput = page.getByLabel(`Unit cost for ${modelName}`);
  await costInput.fill("140");
  await page.getByRole("button", { name: "Save cost" }).click();
  await expect(modelCard.getByText(/Cost \$140\.00 \/ unit/)).toBeVisible();

  const costPatch = await patchAsPage(
    page,
    `/api/shipments/${shipment.id}/models/${modelId}/cost`,
    { cost: 140 },
  );
  expect(costPatch.status()).toBe(200);

  // Create a customer + order, scan the IMEI, price it, pack and invoice it.
  const customerRes = await postAsPage(page, "/api/customers", { name: customerName });
  expect(customerRes.status()).toBe(201);
  const customer = (await customerRes.json()) as { id: number };

  const orderNumber = `RPT-${suffix}`;
  const orderRes = await postAsPage(page, "/api/orders", {
    orderNumber,
    customerId: customer.id,
  });
  expect(orderRes.status()).toBe(201);
  const order = (await orderRes.json()) as { id: number };

  const scanRes = await postAsPage(page, `/api/packing/orders/${order.id}/scan`, { imei });
  expect(scanRes.status()).toBe(200);
  const priceRes = await postAsPage(page, `/api/orders/${order.id}/items`, {
    phoneModelId: modelId,
    unitPrice: 200,
  });
  expect([200, 201]).toContain(priceRes.status());
  const packRes = await postAsPage(page, `/api/packing/orders/${order.id}/pack`, {});
  expect(packRes.status()).toBe(200);
  const invoiceRes = await postAsPage(page, `/api/orders/${order.id}/invoice`, {});
  expect(invoiceRes.status()).toBe(200);

  // Reports page shows the phone type with revenue/cost/profit/margin.
  await page.getByRole("link", { name: "Reports", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reports", exact: true })).toBeVisible();
  await page.getByLabel("Search phone types").fill(modelName);
  const reportRow = page
    .locator("table tbody tr")
    .filter({ hasText: modelName });
  await expect(reportRow).toHaveCount(1);
  // 1 sold, revenue $200.00, cost $140.00, profit $60.00.
  await expect(reportRow.getByRole("cell")).toHaveText([
    modelName,
    "1",
    "$200.00",
    "$140.00",
    "$60.00",
    "30.0%",
    "0",
    "$0.00",
  ]);

  // Deleting a shipment with a sold IMEI is blocked.
  const blockedDelete = await deleteAsPage(page, `/api/shipments/${shipment.id}`);
  expect(blockedDelete.status()).toBe(409);

  // Deleting an empty active shipment via the UI works.
  const emptyShipmentRes = await postAsPage(page, "/api/shipments", {
    shipmentDate: new Date().toISOString().slice(0, 10),
    supplierId: supplier.id,
  });
  expect(emptyShipmentRes.status()).toBe(201);
  const emptyShipment = (await emptyShipmentRes.json()) as { id: number };
  await page.goto(`/shipments/${emptyShipment.id}`);
  await page.getByRole("button", { name: "Delete shipment" }).click();
  await page.getByRole("button", { name: "Yes, delete shipment" }).click();
  await expect(page).toHaveURL(/\/shipments$/);
  const goneRes = await page.request.get(`/api/shipments/${emptyShipment.id}`);
  expect(goneRes.status()).toBe(404);
});
