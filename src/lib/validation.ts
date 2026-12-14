import { z } from "zod";

/**
 * Shared validation rules. Imported by the API (server) and the forms (client)
 * so the two layers can never drift apart.
 */

export const MAX_UNIT_PRICE = 10000;
export const MAX_IMEI_BATCH = 200;

export const IMEI_ERROR = "IMEI must be exactly 15 digits, numeric only.";

export const MESSAGES = {
  imeiFormat: IMEI_ERROR,
  imeiDuplicate: "IMEI already in inventory.",
  imeiNotFound: "IMEI not found in inventory.",
  imeiSold: "This IMEI is already sold and cannot be added to another order.",
  imeiAlreadyInOrder: "This IMEI is already in this order.",
  modelNotFound: "Phone model not found.",
  orderNotFound: "Order not found.",
  shipmentNotFound: "Shipment not found.",
  orderLocked:
    "This order has been invoiced and is locked. No further IMEIs can be added or removed.",
  orderNumberTaken: "Order number is already in use.",
} as const;

/** Today's date as a local YYYY-MM-DD string (no UTC drift). */
export function todayIsoDate(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Scanners and paste buffers often include spaces or dashes. */
export function normalizeImei(raw: string): string {
  return raw.replace(/[\s-]/g, "");
}

export function isValidImei(raw: string): boolean {
  const clean = normalizeImei(raw);
  return /^\d{15}$/.test(clean);
}

export const isoDateSchema = z
  .string({ required_error: "Shipment date is required." })
  .trim()
  .min(1, "Shipment date is required.")
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date as YYYY-MM-DD.")
  .refine(
    (value) => value <= todayIsoDate(),
    "Shipment date cannot be in the future.",
  );

export const shipmentFormSchema = z.object({
  shipmentDate: isoDateSchema,
  supplierName: z
    .string()
    .trim()
    .min(1, "Supplier name is required.")
    .max(120, "Supplier name must be 120 characters or fewer."),
  notes: z
    .string()
    .trim()
    .max(500, "Notes must be 500 characters or fewer.")
    .optional(),
});
export type ShipmentFormValues = z.infer<typeof shipmentFormSchema>;

export const supplierNameSchema = z
  .string()
  .trim()
  .min(1, "Supplier name is required.")
  .max(120, "Supplier name must be 120 characters or fewer.");

export const modelNameSchema = z
  .string()
  .trim()
  .min(1, "Model name is required.")
  .max(100, "Model name must be 100 characters or fewer.");

/** Price as typed into a text input. */
export const priceInputSchema = z
  .string()
  .trim()
  .min(1, "Unit price is required.")
  .refine((value) => Number.isFinite(Number(value)), "Enter a valid price.")
  .refine((value) => Number(value) > 0, "Unit price must be greater than 0.")
  .refine(
    (value) => Number(value) <= MAX_UNIT_PRICE,
    `Unit price must be ${MAX_UNIT_PRICE.toLocaleString("en-US")} or less.`,
  );

/** Price as received by the API (number or numeric string). */
export const unitPriceSchema = z.coerce
  .number({ invalid_type_error: "Unit price must be a number." })
  .refine((value) => Number.isFinite(value), "Unit price must be a number.")
  .refine((value) => value > 0, "Unit price must be greater than 0.")
  .refine(
    (value) => value <= MAX_UNIT_PRICE,
    `Unit price must be ${MAX_UNIT_PRICE.toLocaleString("en-US")} or less.`,
  );

export const phoneModelFormSchema = z.object({
  modelName: modelNameSchema,
  unitPrice: priceInputSchema,
});
export type PhoneModelFormValues = z.infer<typeof phoneModelFormSchema>;

export const phoneModelInputSchema = z.object({
  modelName: modelNameSchema,
  unitPrice: unitPriceSchema,
});

export const orderNumberSchema = z
  .string()
  .trim()
  .min(1, "Order number is required.")
  .max(40, "Order number must be 40 characters or fewer.")
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9-]*$/,
    "Use letters, numbers and dashes only (e.g. ORD-20240131-001).",
  )
  .transform((value) => value.toUpperCase());

export const customerNameSchema = z
  .string()
  .trim()
  .min(1, "Customer name is required.")
  .max(120, "Customer name must be 120 characters or fewer.");

export const customerContactSchema = z
  .string()
  .trim()
  .max(120, "Contact must be 120 characters or fewer.");

export const orderFormSchema = z.object({
  orderNumber: orderNumberSchema,
  customerName: customerNameSchema,
  customerContact: customerContactSchema.optional(),
});
export type OrderFormValues = z.infer<typeof orderFormSchema>;

export const createOrderInputSchema = z.object({
  orderNumber: orderNumberSchema,
  customerName: customerNameSchema,
  customerContact: customerContactSchema.optional().nullable(),
});

export const scanImeiInputSchema = z.object({
  imei: z.string().trim().min(1, IMEI_ERROR),
});

export const imeiBatchSchema = z.object({
  imeis: z
    .array(z.string())
    .min(1, "Enter at least one IMEI.")
    .max(MAX_IMEI_BATCH, `Add at most ${MAX_IMEI_BATCH} IMEIs at a time.`),
});

/** Required by the spec: invoice requires status 'packed' and at least one item. */
export const PACKABLE_STATUSES = ["draft", "packed"] as const;
