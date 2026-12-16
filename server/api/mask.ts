/**
 * Data-classification helpers for employee-facing payloads.
 *
 * Employees need to know *how many* units are on a shipment or scanned into an
 * order, and they need to scan IMEIs in — but they do not need the full IMEI
 * inventory or the customer associcociated with an order. These helpers keep
 * the shape of the payload intact while masking the sensitive parts.
 */

/** Shows only the trailing 6 digits of a 15-digit IMEI, e.g. "•••••••••123456". */
export function maskImei(imei: string): string {
  if (imei.length <= 6) return imei;
  return `${"•".repeat(imei.length - 6)}${imei.slice(-6)}`;
}

/** Mask a list of IMEIs for non-manager callers. */
export function maskImeis(imeis: string[]): string[] {
  return imeis.map(maskImei);
}

/** Masks a customer/supplier name to initials-style hints for non-managers. */
export function maskName(name: string | null | undefined): string {
  if (!name) return "";
  const trimmed = name.trim();
  if (trimmed.length === 0) return "";
  return `${trimmed[0].toUpperCase()}•••`;
}
