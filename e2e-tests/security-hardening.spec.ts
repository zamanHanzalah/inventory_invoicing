import { test, expect, type Page } from "@playwright/test";
import { E2E_ADMIN, ensureE2eAdmin } from "./fixtures/admin";
import {
  MANAGER_USER,
  ensureEmployeeUser,
  ensureSecurityTestUsers,
} from "./fixtures/login-users";
import { patchAsPage, postAsPage } from "./fixtures/csrf";

test.describe.configure({ timeout: 60_000 });

test.beforeAll(async () => {
  await ensureE2eAdmin();
  await ensureSecurityTestUsers();
});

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
 * Security hardening: a manager cannot escalate to admin, cannot reset an admin
 * password, the health endpoint leaks nothing, cross-origin mutations are
 * blocked, and repeated failed logins are rate limited per account.
 */
test("manager cannot escalate privileges, health leaks nothing, CSRF and login rate limits hold", async ({
  page,
}) => {
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  const managerCreated = `e2e.mgr.${suffix}`;

  // ── Manager sign-in ──────────────────────────────────────────────────────
  await signIn(page, MANAGER_USER.username, MANAGER_USER.password);

  // The Users screen hides the Admin role option from managers.
  await page.getByRole("link", { name: "Users", exact: true }).click();
  await page.getByRole("button", { name: "New user" }).first().click();
  const roleSelect = page.getByLabel("Role", { exact: true });
  await expect(roleSelect.locator('option[value="admin"]')).toHaveCount(0);
  await roleSelect.selectOption("manager");
  await page.getByLabel("Username").fill(managerCreated);
  await page.getByLabel("Password").fill(`MgrPass!${suffix}`);
  await page.getByRole("button", { name: "Create user" }).click();
  // Dialog closed => account created.
  await expect(page.getByRole("button", { name: "Create user" })).toHaveCount(0);

  // API: a manager cannot create an admin account.
  const createAdmin = await postAsPage(page, "/api/users", {
    username: `e2e.escalate.${suffix}`,
    password: `Escalate!${suffix}`,
    role: "admin",
  });
  expect(createAdmin.status()).toBe(403);

  // API: a manager cannot promote the account it just created to admin.
  const usersRes = await page.request.get(
    `/api/users?q=${encodeURIComponent(managerCreated)}`,
  );
  const usersJson = (await usersRes.json()) as { items: Array<{ id: number }> };
  const managerCreatedId = usersJson.items[0]?.id;
  expect(Number.isInteger(managerCreatedId)).toBe(true);

  const promote = await patchAsPage(page, `/api/users/${managerCreatedId}`, {
    role: "admin",
  });
  expect(promote.status()).toBe(403);

  // API: a manager cannot reset an admin's password.
  const adminRowRes = await page.request.get("/api/users?q=e2e.admin");
  const adminRowJson = (await adminRowRes.json()) as {
    items: Array<{ id: number; role: string }>;
  };
  const adminId = adminRowJson.items.find((row) => row.role === "admin")?.id;
  expect(Number.isInteger(adminId)).toBe(true);
  const resetAdmin = await postAsPage(page, `/api/users/${adminId}/password`, {
    password: "Hijacked!pass123",
  });
  expect(resetAdmin.status()).toBe(403);

  // ── Health endpoint leaks nothing to a manager ───────────────────────────
  const healthRes = await page.request.get("/api/health");
  expect(healthRes.status()).toBe(200);
  const health = (await healthRes.json()) as Record<string, unknown>;
  expect(health.ok).toBe(true);
  expect(health.database).toBeUndefined();
  expect(health.sessionSecret).toBeUndefined();
  expect(health.migrations).toBeUndefined();

  // ── CSRF: cross-origin mutations are rejected ────────────────────────────
  const crossOrigin = await page.request.post("/api/customers", {
    headers: { Origin: "https://evil.example" },
    data: { name: `CSRF Customer ${suffix}` },
  });
  expect(crossOrigin.status()).toBe(403);

  // CSRF: a mutation that carries no Origin/Referer at all is rejected.
  const noOrigin = await page.request.post("/api/customers", {
    data: { name: `CSRF No Origin ${suffix}` },
  });
  expect(noOrigin.status()).toBe(403);

  // CSRF: a same-site form-encoded (non-JSON) body is still rejected. The
  // origin must match the app's own host to get past the origin check, so a
  // cross-site HTML form (which can only send form-encoded/plain bodies) is
  // stopped by the JSON content-type requirement.
  const origin = new URL(page.url()).origin;
  const formEncoded = await page.request.post("/api/customers", {
    headers: {
      Origin: origin,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    data: `name=CSRF+Form+${suffix}`,
  });
  expect(formEncoded.status()).toBe(415);

  // ── Login rate limiting locks an account after repeated failures ─────────
  // Use a throwaway context: the failures also count against this client's
  // per-IP bucket, which would otherwise lock the rest of the test out.
  const probeContext = await page.context().browser()!.newContext();
  const ghost = `e2e.rate.${suffix}`;
  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const res = await probeContext.request.post("/api/auth/login", {
        data: { username: ghost, password: "definitely-wrong-password" },
      });
      expect([401, 429]).toContain(res.status());
    }
    // The account is now locked out regardless of the source IP.
    const limited = await probeContext.request.post("/api/auth/login", {
      data: { username: ghost, password: "definitely-wrong-password" },
    });
    expect(limited.status()).toBe(429);
  } finally {
    await probeContext.close();
  }

  await page.context().clearCookies();
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
  const adminHealth = await page.request.get("/api/health");
  const adminHealthJson = (await adminHealth.json()) as Record<string, unknown>;
  expect(adminHealthJson.database).toBe("mysql");
});

/**
 * Employee masking: the inventory endpoint (and the shared order-data builder
 * behind packing) must never hand an employee full IMEIs, prices or the
 * customer/order linkage — while managers keep the full view. A non-admin
 * manager also gets redacted audit details, whatever key a name is stored under.
 */
test("employee inventory and packing payloads are masked, manager keeps the full view, audit details are redacted for managers", async ({
  page,
}) => {
  await ensureE2eAdmin();
  await ensureSecurityTestUsers();

  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  const imei = `88995${stamp.slice(-10)}`;
  const modelName = `E2E Mask Phone ${suffix}`;
  const supplierName = `E2E Mask Supplier ${suffix}`;
  const customerName = `E2E Mask Customer ${suffix}`;

  // ── Manager: set up a shipment, stock, a customer and an order ──────────
  await signIn(page, MANAGER_USER.username, MANAGER_USER.password);

  const supplierRes = await postAsPage(page, "/api/suppliers", { name: supplierName });
  expect(supplierRes.status()).toBe(201);
  const supplier = (await supplierRes.json()) as { id: number };

  const shipmentRes = await postAsPage(page, "/api/shipments", {
    shipmentDate: new Date().toISOString().slice(0, 10),
    supplierId: supplier.id,
  });
  expect(shipmentRes.status()).toBe(201);
  const shipment = (await shipmentRes.json()) as { id: number };

  const modelRes = await postAsPage(page, `/api/shipments/${shipment.id}/models`, {
    modelName,
    cost: 100,
  });
  expect([200, 201]).toContain(modelRes.status());
  const model = (await modelRes.json()) as { id: number };

  const intakeRes = await postAsPage(page, `/api/models/${model.id}/imeis`, {
    imeis: [imei],
    shipmentId: shipment.id,
  });
  expect([200, 201]).toContain(intakeRes.status());

  const customerRes = await postAsPage(page, "/api/customers", { name: customerName });
  expect(customerRes.status()).toBe(201);
  const customer = (await customerRes.json()) as { id: number };

  const orderRes = await postAsPage(page, "/api/orders", {
    orderNumber: `MASK-${suffix}`,
    customerId: customer.id,
  });
  expect(orderRes.status()).toBe(201);
  const order = (await orderRes.json()) as { id: number };

  const scanRes = await postAsPage(page, `/api/packing/orders/${order.id}/scan`, { imei });
  expect(scanRes.status()).toBe(200);
  const priceRes = await postAsPage(page, `/api/orders/${order.id}/items`, {
    phoneModelId: model.id,
    unitPrice: 200,
  });
  expect([200, 201]).toContain(priceRes.status());

  // Manager sees the full IMEI, the price and the customer's name.
  const managerInventory = (await (
    await page.request.get(`/api/inventory?q=${encodeURIComponent(imei)}`)
  ).json()) as { items: Array<Record<string, unknown>> };
  expect(managerInventory.items.some((item) => item.imei === imei)).toBe(true);

  const managerPacking = (await (
    await page.request.get(`/api/packing/orders/${order.id}`)
  ).json()) as { customerName: string; grandTotal: number | null };
  expect(managerPacking.customerName).toBe(customerName);
  expect(managerPacking.grandTotal).toBe(200);

  // ── Non-admin manager: audit details carry no counterparty PII ──────────
  const auditRes = await page.request.get("/api/audit-logs?action=customer.create&pageSize=50");
  expect(auditRes.status()).toBe(200);
  const auditJson = (await auditRes.json()) as { items: Array<{ details: string | null }> };
  const details = auditJson.items.map((row) => row.details ?? "").join("|");
  expect(details).not.toContain(customerName);
  // The sensitive key is still present, just redacted.
  const redactedRow = auditJson.items
    .map((row) => JSON.parse(row.details ?? "{}") as Record<string, unknown>)
    .find((entry) => "name" in entry);
  expect(redactedRow?.name).toBe("[redacted]");

  await page.context().clearCookies();

  // ── Employee: masked inventory and masked packing detail ────────────────
  const employeeName = `e2e.mask.${suffix}`;
  const employeePassword = `MaskPass!${suffix}`;
  await ensureEmployeeUser(employeeName, employeePassword);

  await signIn(page, employeeName, employeePassword);

  const employeeInventory = (await (
    await page.request.get("/api/inventory?pageSize=100")
  ).json()) as {
    items: Array<Record<string, unknown>>;
    shipments: Array<Record<string, unknown>>;
    models: Array<Record<string, unknown>>;
  };
  expect(employeeInventory.items.length).toBeGreaterThan(0);
  for (const item of employeeInventory.items) {
    // IMEIs are masked to the trailing 6 digits and the order/shipment
    // linkage is gone; only a day-level receipt date survives.
    expect(String(item.imei)).toContain("•");
    expect(String(item.imei)).not.toBe(imei);
    expect(item.imei).toMatch(/\d{6}$/);
    expect(item.orderId ?? null).toBeNull();
    expect(item.orderNumber ?? null).toBeNull();
    expect(item.shipmentId ?? null).toBeNull();
    expect(item.supplierName ?? null).toBeNull();
    expect(item.shipmentDate ?? null).toBeNull();
    expect(item.receivedAt ?? null).toBeNull();
    expect(typeof item.receivedDate).toBe("string");
    expect(item.unitPrice ?? null).toBeNull();
  }
  for (const option of employeeInventory.shipments) {
    expect(option.supplierName ?? null).toBeNull();
  }

  // Employees cannot read the order detail, and the packing detail they can
  // read is masked: masked IMEI, no prices, no totals, masked customer name.
  const deniedOrder = await page.request.get(`/api/orders/${order.id}`);
  expect(deniedOrder.status()).toBe(403);

  const employeePacking = (await (
    await page.request.get(`/api/packing/orders/${order.id}`)
  ).json()) as {
    customerName: string;
    grandTotal: number | null;
    storedTotal: number | null;
    units: Array<Record<string, unknown>>;
    scannedGroups: Array<Record<string, unknown>>;
  };
  expect(employeePacking.customerName).not.toBe(customerName);
  expect(employeePacking.grandTotal ?? null).toBeNull();
  expect(employeePacking.units.every((unit) => String(unit.imei).includes("•"))).toBe(true);
  expect(employeePacking.units.every((unit) => (unit.unitPrice ?? null) === null)).toBe(true);
  expect(
    employeePacking.scannedGroups.every(
      (group) =>
        (group.unitPrice ?? null) === null &&
        (group.lineTotal ?? null) === null &&
        (group.imeis as string[]).every((value) => value.includes("•")),
    ),
  ).toBe(true);
});
