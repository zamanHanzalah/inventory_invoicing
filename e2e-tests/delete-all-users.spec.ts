import { test, expect, type Page } from "@playwright/test";
import { E2E_ADMIN, ensureE2eAdmin } from "./fixtures/admin";
import { ensureEmployeeUser } from "./fixtures/login-users";
import { MAIN_ADMIN_USERNAME, ensureMainAdminExists } from "./fixtures/main-admin";
import { installedTriggerNames } from "./fixtures/test-db";

test.describe.configure({ timeout: 60_000 });

async function signIn(page: Page, username: string, password: string) {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("link", { name: "Dashboard", exact: true })).toBeVisible();
}

/**
 * Admin can purge every account except the main `admin` user. The throwaway
 * employee disappears, the protected triggers are restored afterwards, and the
 * `admin` account is untouched.
 */
test("admin deletes every user except admin", async ({ page }) => {
  await ensureE2eAdmin();
  await ensureMainAdminExists();
  // A throwaway account to delete, and one that will be recreated right after
  // the purge so other specs keep their fixtures when run afterwards.
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-6);
  const throwaway = `e2e.purge.${suffix}`;
  await ensureEmployeeUser(throwaway, `Purge!${suffix}`);

  await signIn(page, E2E_ADMIN.username, E2E_ADMIN.password);

  const res = await page.request.delete("/api/users");
  expect(res.status()).toBe(200);
  const body = (await res.json()) as {
    ok: boolean;
    deleted: number;
    deletedUsernames: string[];
  };
  expect(body.ok).toBe(true);
  expect(body.deletedUsernames).toContain(throwaway);

  // The main admin account survives; the throwaway employee is gone.
  const remaining = (await (await page.request.get("/api/users?pageSize=100")).json()) as {
    items: Array<{ username: string; role: string }>;
  };
  const names = remaining.items.map((row) => row.username);
  expect(names).toContain(MAIN_ADMIN_USERNAME);
  expect(names).not.toContain(throwaway);

  // The immutability / append-only triggers were re-created after the purge.
  const triggers = await installedTriggerNames();
  expect(triggers).toEqual(
    expect.arrayContaining([
      "audit_logs_no_update",
      "audit_logs_no_delete",
      "invoices_no_update",
      "invoices_no_delete",
    ]),
  );

  // Re-create the shared admin/manager fixtures so later specs still work.
  await ensureE2eAdmin();
});
