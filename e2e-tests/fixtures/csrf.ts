import type { Page } from "@playwright/test";

/**
 * Adds the app's own Origin header to a same-origin API write.
 *
 * The server's CSRF guard requires a mutating request to present an
 * Origin/Referer matching the app's allowlist. A real browser request from the
 * app always sends `Origin`, but Playwright's `page.request` API client does
 * not — so tests exercising legitimate authenticated writes must set it.
 * Cross-origin tests intentionally don't use this helper.
 */
function sameOriginHeader(page: Page): { Origin: string } {
  return { Origin: new URL(page.url()).origin };
}

export async function postAsPage(page: Page, path: string, data: unknown) {
  return page.request.post(path, { headers: sameOriginHeader(page), data });
}

export async function patchAsPage(page: Page, path: string, data: unknown) {
  return page.request.patch(path, { headers: sameOriginHeader(page), data });
}

export async function deleteAsPage(page: Page, path: string) {
  return page.request.delete(path, { headers: sameOriginHeader(page) });
}
