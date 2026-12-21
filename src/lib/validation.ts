import { z } from "zod";

/**
 * Shared validation rules. Imported by the API (server) and the forms (client)
 * so the two layers can never drift apart.
 */

export const MAX_UNIT_PRICE = 10000;
export const MAX_UNIT_COST = 10000;
export const MAX_IMEI_BATCH = 200;
export const MAX_BULK_IMPORT_ROWS = 5000;
export const MAX_BULK_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
export const MIN_PASSWORD_LENGTH = 8;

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
    "This order has been invoiced and is locked. No further changes can be made.",
  orderNotDraft:
    "Only draft orders can be packed. This order is already packed or invoiced.",
  orderEditDraft: "Only draft orders can be edited.",
  orderEditDraftCustomer:
    "Only draft orders with no scanned IMEIs can change customer.",
  orderNothingScanned:
    "Scan at least one IMEI into this order before marking it as packed.",
  orderPricesMissing:
    "Set a selling price for every scanned phone type before marking this order as packed.",
  orderPricesIncomplete:
    "Every scanned phone type must be priced before this order can be invoiced.",
  orderItemNoUnits:
    "Scan at least one IMEI of this phone type into the order before pricing it.",
  orderItemNoLine:
    "Set a selling price for this phone type before invoicing.",
  orderNumberOfItems:
    "Only a draft order with no scanned IMEIs can change customer.",
  orderNumberTaken: "Order number is already in use.",
  invalidCredentials: "Invalid username or password.",
  shipmentCompleted:
    "This shipment is completed. Re-activate it before adding more stock.",
  shipmentCompletedForbidden:
    "This shipment is completed and is no longer available.",
  shipmentNotDeletable:
    "Only an active shipment can be deleted. Re-activate it first if you need to delete it.",
  shipmentHasSold:
    "This shipment has sold or invoiced phones and cannot be deleted.",
  costRequired: "Unit cost is required.",
  databaseConfirmation: "Type CLEAR DATA to confirm this action.",
  databasePasswordRequired: "Enter your password to confirm this action.",
  protectedTable: "This table is protected and cannot be cleared.",
  adminActionForbidden: "Only an admin can perform this action.",
  bulkImportTooManyRows: `This file has more than ${MAX_BULK_IMPORT_ROWS.toLocaleString("en-US")} rows. Split it into smaller files and try again.`,
  bulkImportFileTooLarge:
    "That file is larger than 10 MB. Split it into smaller files and try again.",
  bulkImportNoValidRows: "There are no valid IMEIs to import.",
  bulkImportCostMissing:
    "Enter a unit cost for every phone model that has valid IMEIs.",
  bulkImportModelNameTooLong: "Model name must be 100 characters or fewer.",
} as const;

export const CLEAR_DATA_CONFIRMATION = "CLEAR DATA";
export const BACKUP_NAME_MAX = 80;

/** Optional label for a manual backup (automatic backups have none). */
export const backupNameSchema = z
  .string()
  .trim()
  .max(BACKUP_NAME_MAX, `Backup name must be ${BACKUP_NAME_MAX} characters or fewer.`)
  .optional();
/** Max length accepted for the free-text list search `q` parameter. */
export const MAX_SEARCH_QUERY_LENGTH = 200;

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

/* ------------------------------------------------------------------ roles */

export const USER_ROLES = ["admin", "manager", "employee"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const roleSchema = z.enum(USER_ROLES, {
  errorMap: () => ({ message: "Select a valid role." }),
});

/* ------------------------------------------------------------- auth forms */

export const loginFormSchema = z.object({
  username: z.string().trim().min(1, "Username is required."),
  password: z.string().min(1, "Password is required."),
});
export type LoginFormValues = z.infer<typeof loginFormSchema>;

export const loginInputSchema = loginFormSchema;

/**
 * A short blocklist of the most-guessed passwords. Length alone is not enough:
 * "password1" and "12345678" pass an 8-character rule and are tried first.
 */
const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "passw0rd",
  "12345678",
  "123456789",
  "1234567890",
  "qwertyui",
  "qwerty123",
  "iloveyou",
  "admin123",
  "welcome1",
  "letmein1",
  "abc12345",
  "changeme",
  "changeme1",
]);

export const passwordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`)
  .max(72, "Password must be 72 characters or fewer.")
  .refine(
    (value) => !COMMON_PASSWORDS.has(value.trim().toLowerCase()),
    "That password is too common. Choose a less predictable one.",
  );

export const changePasswordFormSchema = z
  .object({
    currentPassword: z.string().min(1, "Current password is required."),
    newPassword: passwordSchema,
    confirmPassword: z.string().min(1, "Confirm the new password."),
  })
  .refine((values) => values.newPassword === values.confirmPassword, {
    message: "Passwords do not match.",
    path: ["confirmPassword"],
  });
export type ChangePasswordFormValues = z.infer<typeof changePasswordFormSchema>;

export const changePasswordInputSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required."),
  newPassword: passwordSchema,
});

/* ------------------------------------------------------ customers & suppliers */

const optionalEmailSchema = z
  .string()
  .trim()
  .max(160, "Email must be 160 characters or fewer.")
  .refine(
    (value) => value === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value),
    "Enter a valid email address.",
  )
  .optional();

export const partyFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Name is required.")
    .max(120, "Name must be 120 characters or fewer."),
  contactPerson: z
    .string()
    .trim()
    .max(120, "Contact person must be 120 characters or fewer.")
    .optional(),
  phone: z
    .string()
    .trim()
    .max(40, "Phone must be 40 characters or fewer.")
    .optional(),
  email: optionalEmailSchema,
  address: z
    .string()
    .trim()
    .max(300, "Address must be 300 characters or fewer.")
    .optional(),
  notes: z
    .string()
    .trim()
    .max(1000, "Notes must be 1000 characters or fewer.")
    .optional(),
});
export type PartyFormValues = z.infer<typeof partyFormSchema>;

export const customerFormSchema = partyFormSchema;
export const supplierFormSchema = partyFormSchema;
export const customerInputSchema = partyFormSchema;
export const supplierInputSchema = partyFormSchema;

/* ------------------------------------------------------------- users (admin) */

export const usernameSchema = z
  .string()
  .trim()
  .min(3, "Username must be at least 3 characters.")
  .max(32, "Username must be 32 characters or fewer.")
  .regex(
    /^[a-zA-Z0-9._-]+$/,
    "Use letters, numbers, dots, dashes or underscores only.",
  );

export const userCreateFormSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
  role: roleSchema,
});
export type UserCreateFormValues = z.infer<typeof userCreateFormSchema>;
export const userCreateInputSchema = userCreateFormSchema;

export const userEditFormSchema = z.object({
  role: roleSchema,
  isActive: z.boolean(),
  password: z
    .string()
    .optional()
    .refine(
      (value) => !value || value.length >= MIN_PASSWORD_LENGTH,
      `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`,
    )
    .refine(
      (value) => !value || value.length <= 72,
      "Password must be 72 characters or fewer.",
    ),
});
export type UserEditFormValues = z.infer<typeof userEditFormSchema>;

export const userUpdateInputSchema = z.object({
  role: roleSchema.optional(),
  isActive: z.boolean().optional(),
});

export const userPasswordInputSchema = z.object({
  password: passwordSchema,
});

/* --------------------------------------------------------------- shipments */

export const isoDateSchema = z
  .string({ required_error: "Shipment date is required." })
  .trim()
  .min(1, "Shipment date is required.")
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date as YYYY-MM-DD.")
  .refine(
    (value) => value <= todayIsoDate(),
    "Shipment date cannot be in the future.",
  );

export const supplierIdSchema = z
  .number({
    required_error: "Select a supplier.",
    invalid_type_error: "Select a supplier.",
  })
  .int("Select a supplier.")
  .positive("Select a supplier.");

export const shipmentFormSchema = z.object({
  shipmentDate: isoDateSchema,
  supplierId: supplierIdSchema,
  notes: z
    .string()
    .trim()
    .max(500, "Notes must be 500 characters or fewer.")
    .optional(),
});
export type ShipmentFormValues = z.infer<typeof shipmentFormSchema>;
export const shipmentInputSchema = shipmentFormSchema;

export const SHIPMENT_STATUSES = ["active", "completed"] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const shipmentStatusSchema = z.enum(SHIPMENT_STATUSES, {
  errorMap: () => ({ message: "Select a valid shipment status." }),
});

export const shipmentStatusUpdateSchema = z.object({
  status: shipmentStatusSchema,
});

/* ------------------------------------------------------------- phone models */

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

/** Cost (buy price) as typed into a text input. Zero is allowed (free/promo). */
export const costInputSchema = z
  .string()
  .trim()
  .min(1, "Unit cost is required.")
  .refine((value) => Number.isFinite(Number(value)), "Enter a valid cost.")
  .refine((value) => Number(value) >= 0, "Cost cannot be negative.")
  .refine(
    (value) => Number(value) <= MAX_UNIT_COST,
    `Cost must be ${MAX_UNIT_COST.toLocaleString("en-US")} or less.`,
  );

/** Cost (buy price) as received by the API (number or numeric string). */
export const costSchema = z.coerce
  .number({ invalid_type_error: "Cost must be a number." })
  .refine((value) => Number.isFinite(value), "Cost must be a number.")
  .refine((value) => value >= 0, "Cost cannot be negative.")
  .refine(
    (value) => value <= MAX_UNIT_COST,
    `Cost must be ${MAX_UNIT_COST.toLocaleString("en-US")} or less.`,
  );

/** Phone types are created inline on a shipment by name + unit cost (shared catalogue). */
export const phoneModelFormSchema = z.object({
  modelName: modelNameSchema,
  cost: costInputSchema,
});
export type PhoneModelFormValues = z.infer<typeof phoneModelFormSchema>;

export const phoneModelInputSchema = z.object({
  modelName: modelNameSchema,
  cost: costSchema,
});

/** Manager edits the unit cost of a phone type on a shipment. */
export const modelCostUpdateSchema = z.object({
  cost: costSchema,
});

/* ------------------------------------------------------------------ orders */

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

export const customerIdSchema = z
  .number({
    required_error: "Select a customer.",
    invalid_type_error: "Select a customer.",
  })
  .int("Select a customer.")
  .positive("Select a customer.");

export const orderFormSchema = z.object({
  orderNumber: orderNumberSchema,
  customerId: customerIdSchema,
});
export type OrderFormValues = z.infer<typeof orderFormSchema>;

export const createOrderInputSchema = orderFormSchema;
export const orderCustomerUpdateInputSchema = z.object({
  customerId: customerIdSchema,
});

/**
 * Order lines are priced from the manager's review screen: the manager sets a
 * selling price for a phone type once its IMEIs have been scanned into the
 * order. Quantity is never typed — it always mirrors the scanned IMEIs.
 */
export const orderItemPriceInputSchema = z.object({
  phoneModelId: z.coerce
    .number({ invalid_type_error: "Select a phone model." })
    .int("Select a phone model.")
    .positive("Select a phone model."),
  unitPrice: unitPriceSchema,
});

export const orderItemUpdateInputSchema = z.object({
  unitPrice: unitPriceSchema,
});

/** Price as typed into the per-phone price input (manager review screen). */
export const orderPriceInputSchema = z
  .string()
  .trim()
  .min(1, "Selling price is required.")
  .refine((value) => Number.isFinite(Number(value)), "Enter a valid price.")
  .refine((value) => Number(value) > 0, "Selling price must be greater than 0.")
  .refine(
    (value) => Number(value) <= MAX_UNIT_PRICE,
    `Selling price must be ${MAX_UNIT_PRICE.toLocaleString("en-US")} or less.`,
  );

export const scanImeiInputSchema = z.object({
  imei: z.string().trim().min(1, IMEI_ERROR),
});

export const imeiBatchSchema = z.object({
  imeis: z
    .array(z.string())
    .min(1, "Enter at least one IMEI.")
    .max(MAX_IMEI_BATCH, `Add at most ${MAX_IMEI_BATCH} IMEIs at a time.`),
});

export const scanBatchInputSchema = imeiBatchSchema;

/** Required by the spec: invoice requires status 'packed' and at least one item. */
export const PACKABLE_STATUSES = ["draft", "packed"] as const;

export const ORDER_STATUSES = ["draft", "packed", "invoiced"] as const;
export const INVENTORY_STATUSES = ["in_stock", "sold"] as const;

/* --------------------------------------------------------- bulk Excel import */

/** Why a spreadsheet row was skipped during a bulk import. */
export const IMPORT_OUTCOMES = [
  "invalid_format",
  "missing_model",
  "duplicate_in_file",
  "already_in_db",
  "already_sold",
] as const;
export type ImportOutcome = (typeof IMPORT_OUTCOMES)[number];

/** Trim and collapse internal runs of whitespace. */
export function normalizeModelName(name: string): string {
  return name.trim().replace(/\s+/g, " ");
}

/** Grouping/lookup key: normalized name, lower-cased. */
export function modelNameKey(name: string): string {
  return normalizeModelName(name).toLowerCase();
}

/** `[modelIndex, sheetIndex, rowNumber, rawImei]` — compact per-row tuple. */
export const bulkImportRowSchema = z.tuple([
  z.number().int().min(0),
  z.number().int().min(0),
  z.number().int().min(1),
  z.string().max(64),
]);

export const bulkImportCheckSchema = z.object({
  modelNames: z.array(z.string().max(400)).max(MAX_BULK_IMPORT_ROWS).default([]),
  imeis: z.array(z.string().max(64)).max(MAX_BULK_IMPORT_ROWS).default([]),
  sheets: z.array(z.string().max(200)).max(200).default([]),
});
export type BulkImportCheckInput = z.infer<typeof bulkImportCheckSchema>;

export const bulkImportCommitSchema = z.object({
  fileName: z.string().trim().max(255).optional(),
  sheets: z.array(z.string().max(200)).max(200).default([]),
  models: z
    .array(
      z.object({
        name: modelNameSchema,
        cost: costSchema,
      }),
    )
    .min(1, "Add at least one phone model.")
    .max(MAX_BULK_IMPORT_ROWS),
  rows: z
    .array(bulkImportRowSchema)
    .min(1, "There are no rows to import.")
    .max(MAX_BULK_IMPORT_ROWS, MESSAGES.bulkImportTooManyRows),
});
export type BulkImportCommitInput = z.infer<typeof bulkImportCommitSchema>;
