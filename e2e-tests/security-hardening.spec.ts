import { test, expect, type Page } from "@playwright/test";
import { E2E_ADMIN, ensureE2eAdmin } from "./fixtures/admin";
import { MANAGER_USER, ensureSecurityTestUsers } from "./fixtures/login-users";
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
  expect(adminHealthJson.database).toBe("supabase-postgres");
});
