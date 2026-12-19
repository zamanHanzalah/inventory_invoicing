import { test, expect } from "@playwright/test";
import { E2E_ADMIN, ensureE2eAdmin } from "./fixtures/admin";
import { postAsPage } from "./fixtures/csrf";

test("debug intake 500", async ({ page }) => {
  await ensureE2eAdmin();
  await page.goto("/login");
  await page.getByLabel("Username").fill(E2E_ADMIN.username);
  await page.getByLabel("Password").fill(E2E_ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("link", { name: "Dashboard", exact: true })).toBeVisible();

  const stamp = Date.now().toString();
  const supplierRes = await postAsPage(page, "/api/suppliers", {
    name: `DBG Supplier ${stamp.slice(-6)}`,
  });
  const supplier = (await supplierRes.json()) as { id: number };

  const shipmentRes = await postAsPage(page, "/api/shipments", {
    shipmentDate: new Date().toISOString().slice(0, 10),
    supplierId: supplier.id,
  });
  const shipment = (await shipmentRes.json()) as { id: number };

  const modelRes = await postAsPage(page, `/api/shipments/${shipment.id}/models`, {
    modelName: `DBG Model ${stamp.slice(-6)}`,
    cost: 100,
  });
  const model = (await modelRes.json()) as { id: number };

  const intake = await postAsPage(page, `/api/models/${model.id}/imeis`, {
    imeis: [`8899${stamp.slice(-11)}`],
    shipmentId: shipment.id,
  });
  console.log("INTAKE STATUS", intake.status());
  console.log("INTAKE BODY", await intake.text());
  expect(await intake.text()).toBe("SUCCESS");

});
