import { test, expect, type Page } from "@playwright/test";
import { E2E_ADMIN, ensureE2eAdmin } from "./fixtures/admin";
import { MANAGER_USER, ensureSecurityTestUsers } from "./fixtures/login-users";
import { deleteAsPage, postAsPage } from "./fixtures/csrf";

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

type BackupSummary = {
  id: number;
  name: string | null;
  kind: "automatic" | "manual";
  rowCount: number;
  sizeBytes: number;
  createdAt: string;
};

type BackupList = {
  items: BackupSummary[];
  total: number;
  page: number;
  pageSize: number;
  latestAutomaticAt: string | null;
};

/**
 * Admin Backups: create a named and an unnamed manual backup, filter by type
 * and date, download the JSON snapshot (business tables only — no users or
 * audit logs), delete a backup, and see the audit trail. Managers are refused.
 */
test("admin creates, filters, downloads and deletes backups; managers are denied", async ({
  page,
}) => {
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);

  // ── Admin navigation reaches the Backups page ───────────────────────────
  await page.getByRole("link", { name: "Database", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Database", exact: true })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("link", { name: "Backups", exact: true })
    .click();
  await expect(page).toHaveURL(/\/database\/backups$/);
  await expect(page.getByRole("heading", { name: "Backups", exact: true })).toBeVisible();

  // Catch-up on boot ensures at least one automatic backup exists.
  const initial = (await (
    await page.request.get("/api/admin/database/backups?pageSize=100")
  ).json()) as BackupList;
  expect(initial.latestAutomaticAt).toBeTruthy();
  expect(initial.items.some((item) => item.kind === "automatic")).toBe(true);

  // ── Manual backup with a name ───────────────────────────────────────────
  const suffix = Date.now().toString().slice(-6);
  const namedRes = await postAsPage(page, "/api/admin/database/backups", {
    name: `E2E backup ${suffix}`,
  });
  expect(namedRes.status()).toBe(201);
  const named = (await namedRes.json()) as BackupSummary;
  expect(named.kind).toBe("manual");
  expect(named.name).toBe(`E2E backup ${suffix}`);
  expect(named.rowCount).toBeGreaterThanOrEqual(0);
  expect(named.sizeBytes).toBeGreaterThan(0);
  // The list never returns the payload.
  expect((named as Record<string, unknown>).payload).toBeUndefined();

  // Cooldown separates consecutive manual backups.
  await new Promise((resolve) => setTimeout(resolve, 5200));

  // ── Manual backup without a name ────────────────────────────────────────
  const unnamedRes = await postAsPage(page, "/api/admin/database/backups", {});
  expect(unnamedRes.status()).toBe(201);
  const unnamed = (await unnamedRes.json()) as BackupSummary;
  expect(unnamed.kind).toBe("manual");
  expect(unnamed.name ?? null).toBeNull();

  // ── Filter by type: manual excludes automatic, automatic excludes manual ─
  const manualOnly = (await (
    await page.request.get("/api/admin/database/backups?kind=manual&pageSize=100")
  ).json()) as BackupList;
  expect(manualOnly.items.every((item) => item.kind === "manual")).toBe(true);
  expect(manualOnly.items.some((item) => item.id === named.id)).toBe(true);

  const autoOnly = (await (
    await page.request.get("/api/admin/database/backups?kind=automatic&pageSize=100")
  ).json()) as BackupList;
  expect(autoOnly.items.every((item) => item.kind === "automatic")).toBe(true);
  expect(autoOnly.items.some((item) => item.id === named.id)).toBe(false);

  // ── Filter by date: today's range includes the new backup ───────────────
  const today = new Date().toISOString().slice(0, 10);
  const todayRange = (await (
    await page.request.get(
      `/api/admin/database/backups?kind=manual&dateFrom=${today}&dateTo=${today}&pageSize=100`,
    )
  ).json()) as BackupList;
  expect(todayRange.items.some((item) => item.id === named.id)).toBe(true);

  // A past-only range excludes today's backups.
  const pastRange = (await (
    await page.request.get(
      "/api/admin/database/backups?kind=manual&dateFrom=2000-01-01&dateTo=2000-01-02&pageSize=100",
    )
  ).json()) as BackupList;
  expect(pastRange.items.some((item) => item.id === named.id)).toBe(false);

  // ── Download: JSON attachment with business tables only ─────────────────
  const downloadRes = await page.request.get(
    `/api/admin/database/backups/${named.id}/download`,
  );
  expect(downloadRes.status()).toBe(200);
  expect(downloadRes.headers()["content-disposition"]).toContain("attachment");
  const snapshot = (await downloadRes.json()) as {
    meta: { tables: string[] };
    tables: Record<string, unknown[]>;
  };
  expect(Array.isArray(snapshot.meta.tables)).toBe(true);
  expect(snapshot.meta.tables).not.toContain("users");
  expect(snapshot.meta.tables).not.toContain("audit_logs");
  expect(snapshot.tables.users).toBeUndefined();
  expect(snapshot.tables.audit_logs).toBeUndefined();
  expect(snapshot.tables).toHaveProperty("customers");
  expect(snapshot.tables).toHaveProperty("invoices");

  // ── UI: the table shows the new backup and type filter works ────────────
  const namedRow = page
    .locator("table tbody tr")
    .filter({ hasText: `E2E backup ${suffix}` });
  await page.getByLabel("Filter by type").selectOption("manual");
  await expect(namedRow).toHaveCount(1);
  await page.getByLabel("Filter by type").selectOption("automatic");
  await expect(namedRow).toHaveCount(0);
  await page.getByLabel("Filter by type").selectOption("");

  // ── Delete a backup (the unnamed one) ───────────────────────────────────
  const delRes = await deleteAsPage(page, `/api/admin/database/backups/${unnamed.id}`);
  expect(delRes.status()).toBe(200);
  const afterDelete = (await (
    await page.request.get("/api/admin/database/backups?pageSize=100")
  ).json()) as BackupList;
  expect(afterDelete.items.some((item) => item.id === unnamed.id)).toBe(false);

  // Deleting a missing backup → 404.
  const missingDelete = await deleteAsPage(page, "/api/admin/database/backups/99999999");
  expect(missingDelete.status()).toBe(404);

  // ── Audit log records the create + delete ───────────────────────────────
  const auditRes = await page.request.get("/api/audit-logs?action=backup.create&pageSize=10");
  expect(auditRes.status()).toBe(200);
  const auditJson = (await auditRes.json()) as { total: number };
  expect(auditJson.total).toBeGreaterThanOrEqual(2);

  // ── Role enforcement: a manager gets 403 and no nav link ────────────────
  await page.context().clearCookies();
  await signIn(page, MANAGER_USER.username, MANAGER_USER.password);
  await expect(page.getByRole("link", { name: "Backups", exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Database", exact: true })).toHaveCount(0);
  const managerList = await page.request.get("/api/admin/database/backups");
  expect(managerList.status()).toBe(403);
  const managerCreate = await postAsPage(page, "/api/admin/database/backups", {
    name: "should fail",
  });
  expect(managerCreate.status()).toBe(403);
  const managerDelete = await deleteAsPage(page, `/api/admin/database/backups/${named.id}`);
  expect(managerDelete.status()).toBe(403);
});

/**
 * The Backups page renders through the real UI: the "Back up now" dialog takes
 * an optional name and creates a manual backup that shows in the list.
 */
test("admin takes a manual backup from the Backups page UI", async ({ page }) => {
  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);
  await page.goto("/database/backups");
  await expect(page.getByRole("heading", { name: "Backups", exact: true })).toBeVisible();

  // A previous test may have consumed the 5s manual cooldown; wait it out.
  await new Promise((resolve) => setTimeout(resolve, 5200));

  const suffix = Date.now().toString().slice(-6);
  const name = `UI backup ${suffix}`;
  await page.getByRole("button", { name: "Back up now" }).click();
  await expect(page.getByRole("heading", { name: "Back up now" })).toBeVisible();
  await page.getByLabel("Name (optional)").fill(name);
  await page.getByRole("button", { name: "Create backup" }).click();

  await expect(page.getByRole("heading", { name: "Back up now" })).toHaveCount(0);
  await expect(page.locator("table tbody tr").filter({ hasText: name })).toHaveCount(1);
});
