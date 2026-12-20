import { test, expect } from "@playwright/test";
import { E2E_ADMIN, ensureE2eAdmin } from "./fixtures/admin";
import { postAsPage } from "./fixtures/csrf";

test.describe.configure({ timeout: 60_000 });

test.beforeAll(async () => {
  await ensureE2eAdmin();
});

/**
 * Security hardening of the session/response layer:
 *  - a malformed session cookie must read as "signed out" (401), never a 500;
 *  - responses carry the baseline security headers;
 *  - a new password that repeats the current one is rejected by the API.
 */
test("malformed session cookie is treated as signed out, security headers are sent, and a repeated password cannot be set", async ({
  page,
  context,
}) => {
  // Start on the app so the request client has a base URL.
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  const origin = new URL(page.url()).origin;

  // ── A malformed percent-escape in the session cookie must not 500 ────────
  const badCookie = await context.request.get(`${origin}/api/health`, {
    headers: { Cookie: "ledger_session=%E0%A4%A" },
  });
  // /api/health is public: a broken cookie must simply mean "not signed in".
  expect(badCookie.status()).toBe(200);
  const badCookieJson = (await badCookie.json()) as Record<string, unknown>;
  expect(badCookieJson.ok).toBe(true);
  expect(badCookieJson.database).toBeUndefined();

  // The same broken cookie on an auth-guarded route is a 401, never a 500.
  const guarded = await context.request.get(`${origin}/api/orders`, {
    headers: { Cookie: "ledger_session=%E0%A4%A" },
  });
  expect(guarded.status()).toBe(401);

  // ── Security headers on the API and the app shell ────────────────────────
  const apiRes = await context.request.get(`${origin}/api/health`);
  const apiHeaders = apiRes.headers();
  expect(apiHeaders["content-security-policy"]).toContain("default-src 'self'");
  expect(apiHeaders["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(apiHeaders["x-content-type-options"]).toBe("nosniff");
  expect(apiHeaders["x-frame-options"]).toBe("DENY");
  expect(apiHeaders["referrer-policy"]).toBe("strict-origin-when-cross-origin");

  // The document served for the app shell (dev: Vite, prod: server/index.ts)
  // carries the headers too. A navigation request returns the headers.
  const navResponse = await page.request.get("/login");
  expect(navResponse.status()).toBe(200);
  expect(navResponse.headers()["x-content-type-options"]).toBe("nosniff");

  // ── Sign in properly and check the password-change rules ─────────────────
  await page.getByLabel("Username").fill(E2E_ADMIN.username);
  await page.getByLabel("Password").fill(E2E_ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(
    page.getByRole("link", { name: "Dashboard", exact: true }),
  ).toBeVisible();

  // Re-typing the same password must be rejected, not accepted as a rotation.
  const sameRes = await postAsPage(page, "/api/auth/change-password", {
    currentPassword: E2E_ADMIN.password,
    newPassword: E2E_ADMIN.password,
  });
  expect(sameRes.status()).toBe(400);
  const sameBody = (await sameRes.json()) as {
    error?: { fields?: Record<string, string>; message?: string };
  };
  const sameMessage = `${sameBody.error?.fields?.newPassword ?? ""} ${sameBody.error?.message ?? ""}`;
  expect(sameMessage).toMatch(/different/i);
});
