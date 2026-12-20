import type { NextFunction, Request, Response } from "express";
import { ZodError, type ZodTypeAny, type z } from "zod";
import { MESSAGES } from "../../src/lib/validation";

export class AppError extends Error {
  status: number;
  code: string;
  field?: string;
  fields?: Record<string, string>;

  constructor(
    status: number,
    code: string,
    message: string,
    options: { field?: string; fields?: Record<string, string> } = {},
  ) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.field = options.field;
    this.fields = options.fields;
  }
}

export function badRequest(
  message: string,
  field?: string,
  fields?: Record<string, string>,
) {
  return new AppError(400, "VALIDATION_ERROR", message, { field, fields });
}

export function notFound(message: string, code = "NOT_FOUND") {
  return new AppError(404, code, message);
}

export function conflict(message: string, code: string, field?: string) {
  return new AppError(409, code, message, { field });
}

export function unauthorized(message = "Please sign in to continue.") {
  return new AppError(401, "UNAUTHENTICATED", message);
}

export function forbidden(message = "You don't have permission to perform this action.") {
  return new AppError(403, "FORBIDDEN", message);
}

export function fieldErrorsFromZod(error: ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? String(issue.path[0]) : "_form";
    if (!fields[key]) fields[key] = issue.message;
  }
  return fields;
}

/** Validates a request body and throws a field-mapped 400 on failure. */
export function parseBody<S extends ZodTypeAny>(
  schema: S,
  body: unknown,
): z.infer<S> {
  const result = schema.safeParse(body ?? {});
  if (result.success) return result.data;

  const fields = fieldErrorsFromZod(result.error);
  const firstField = Object.keys(fields)[0];
  const message = firstField ? fields[firstField] : "Invalid request.";
  throw badRequest(message, firstField, fields);
}

export function parseId(raw: string, label = "id"): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw badRequest(`Invalid ${label}.`);
  }
  return value;
}

/** MySQL / MariaDB error numbers the app translates into friendly messages. */
const ER_DUP_ENTRY = 1062;
const ER_BAD_NULL_ERROR = 1048;
const ER_DATA_TOO_LONG = 1406;
const ER_ROW_IS_REFERENCED_2 = 1451;
const ER_NO_REFERENCED_ROW_2 = 1452;
const ER_SIGNAL_EXCEPTION = 1644;
const ER_CHECK_CONSTRAINT_VIOLATED = 3819;
const ER_CONSTRAINT_FAILED = 4025;

type DatabaseErrorInfo = {
  errno: number | null;
  code: string;
  message: string;
};

/**
 * Pulls the driver error out of whatever a query threw. Drizzle may wrap the
 * mysql2 error in a generic `query failed` error whose `cause` holds the real
 * `code` / `errno` / `sqlMessage`, so the chain is walked (bounded).
 */
function databaseErrorInfo(error: unknown): DatabaseErrorInfo | null {
  let current: unknown = error;
  let fallback: DatabaseErrorInfo | null = null;

  for (let depth = 0; depth < 4; depth += 1) {
    if (!current || typeof current !== "object") break;
    const candidate = current as {
      errno?: unknown;
      code?: unknown;
      sqlMessage?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    const errno = typeof candidate.errno === "number" ? candidate.errno : null;
    const code = typeof candidate.code === "string" ? candidate.code : "";
    const message = String(candidate.sqlMessage ?? candidate.message ?? "");

    if (errno !== null || code.startsWith("ER_")) {
      const info: DatabaseErrorInfo = { errno, code, message };
      if (errno !== null) return info;
      if (!fallback) fallback = info;
    }
    current = candidate.cause;
  }

  return fallback;
}

/** Turns MySQL/MariaDB constraint violations into the same friendly messages the UI shows. */
export function translateDatabaseError(error: unknown): AppError | null {
  const info = databaseErrorInfo(error);
  if (!info) return null;
  const { errno, code, message } = info;

  const isDuplicate = errno === ER_DUP_ENTRY || code === "ER_DUP_ENTRY";
  const isForeignKey =
    errno === ER_ROW_IS_REFERENCED_2 ||
    errno === ER_NO_REFERENCED_ROW_2 ||
    code === "ER_ROW_IS_REFERENCED_2" ||
    code === "ER_NO_REFERENCED_ROW_2";
  const isCheck =
    errno === ER_CHECK_CONSTRAINT_VIOLATED ||
    errno === ER_CONSTRAINT_FAILED ||
    code === "ER_CHECK_CONSTRAINT_VIOLATED" ||
    code === "ER_CONSTRAINT_FAILED";
  const isSignal = errno === ER_SIGNAL_EXCEPTION || code === "ER_SIGNAL_EXCEPTION";
  const isNotNull = errno === ER_BAD_NULL_ERROR || code === "ER_BAD_NULL_ERROR";
  const isTooLong = errno === ER_DATA_TOO_LONG || code === "ER_DATA_TOO_LONG";

  if (isDuplicate) {
    if (message.includes("inventory_items_imei_unique") || message.includes("inventory_items.imei")) {
      return conflict(MESSAGES.imeiDuplicate, "IMEI_DUPLICATE", "imei");
    }
    if (message.includes("orders_order_number_unique") || message.includes("orders.order_number")) {
      return conflict(MESSAGES.orderNumberTaken, "ORDER_NUMBER_TAKEN", "orderNumber");
    }
    if (
      message.includes("order_items_order_model_unique") ||
      message.includes("order_items.order_id")
    ) {
      return conflict(
        "This model is already on the order.",
        "ORDER_ITEM_DUPLICATE",
      );
    }
    if (message.includes("users_username_unique") || message.includes("users.username")) {
      return conflict("That username is already taken.", "USERNAME_TAKEN", "username");
    }
    if (
      message.includes("invoices_invoice_number_unique") ||
      message.includes("invoices.invoice_number")
    ) {
      return conflict("Invoice number is already in use.", "INVOICE_NUMBER_TAKEN");
    }
    if (message.includes("invoices_order_id_unique") || message.includes("invoices.order_id")) {
      return conflict("This order already has an invoice.", "ORDER_ALREADY_INVOICED");
    }
    if (
      message.includes("phone_models_model_name_unique") ||
      message.includes("phone_models.model_name")
    ) {
      return conflict(
        "That phone type already exists in the catalogue.",
        "PHONE_TYPE_EXISTS",
        "modelName",
      );
    }
    if (message.includes("shipment_phone_models_unique")) {
      return conflict(
        "That phone type is already on this shipment.",
        "SHIPMENT_MODEL_DUPLICATE",
        "modelName",
      );
    }
    return conflict("This record already exists.", "UNIQUE_VIOLATION");
  }

  if (isCheck) {
    if (message.includes("inventory_items_imei_format")) {
      return badRequest(MESSAGES.imeiFormat, "imei");
    }
    if (message.includes("order_items_price_range")) {
      return badRequest("Unit price must be greater than 0 and at most 10,000.", "unitPrice");
    }
    if (message.includes("phone_models_name_length")) {
      return badRequest(
        "Model name is required and must be 100 characters or fewer.",
        "modelName",
      );
    }
    if (message.includes("order_items_quantity_positive")) {
      return badRequest("Quantity must be greater than 0.", "quantity");
    }
    if (message.includes("shipments_date_format")) {
      return badRequest("Shipment date must be a valid date.", "shipmentDate");
    }
    if (message.includes("orders_status_valid")) {
      return badRequest("Invalid order status.", "status");
    }
    if (message.includes("orders_number_not_empty")) {
      return badRequest("Order number is required.", "orderNumber");
    }
    if (
      message.includes("customers_name_not_empty") ||
      message.includes("suppliers_name_not_empty")
    ) {
      return badRequest("Name is required.", "name");
    }
    if (
      message.includes("customers_email_format") ||
      message.includes("suppliers_email_format")
    ) {
      return badRequest("Enter a valid email address.", "email");
    }
    if (message.includes("users_role_valid")) {
      return badRequest("Select a valid role.", "role");
    }
    if (message.includes("users_username_not_empty")) {
      return badRequest("Username is required.", "username");
    }
    if (message.includes("users_password_not_empty")) {
      return badRequest("Password is required.", "password");
    }
    if (message.includes("invoices_number_not_empty")) {
      return badRequest("Invoice number is required.", "invoiceNumber");
    }
    if (message.includes("invoices_units_positive")) {
      return badRequest("An invoice needs at least one unit.", "items");
    }
    if (message.includes("invoices_total_non_negative")) {
      return badRequest("Invoice total cannot be negative.", "grandTotal");
    }
    if (message.includes("audit_logs_action_not_empty")) {
      return badRequest("Audit action is required.", "action");
    }
    if (
      message.includes("inventory_items_status_consistency") ||
      message.includes("inventory_items_status_valid")
    ) {
      return conflict(
        "That IMEI's stock status is inconsistent and the change was rejected.",
        "INVENTORY_STATE",
      );
    }
    return badRequest("The database rejected that value.", "constraint");
  }

  if (isForeignKey) {
    return badRequest(
      "A referenced record does not exist (or is still in use).",
      "foreignKey",
    );
  }

  if (isSignal) {
    if (message.includes("audit_logs is append-only")) {
      return forbidden("Audit log entries cannot be modified or deleted.");
    }
    if (message.includes("invoices are immutable")) {
      return forbidden("Invoices cannot be modified or deleted once generated.");
    }
    if (message.includes("inventory_items status/order consistency violated")) {
      return conflict(
        "That IMEI's stock status is inconsistent and the change was rejected.",
        "INVENTORY_STATE",
      );
    }
    return badRequest("The database rejected that change.", "constraint");
  }

  if (isNotNull) {
    return badRequest("A required value is missing.", "required");
  }

  if (isTooLong) {
    return badRequest("The database rejected that value.", "constraint");
  }

  return null;
}

export function errorHandler(
  error: unknown,
  _req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  _next: NextFunction,
) {
  let appError: AppError;

  if (error instanceof AppError) {
    appError = error;
  } else if (error instanceof ZodError) {
    const fields = fieldErrorsFromZod(error);
    const firstField = Object.keys(fields)[0];
    appError = badRequest(
      firstField ? fields[firstField] : "Invalid request.",
      firstField,
      fields,
    );
  } else {
    const translated = translateDatabaseError(error);
    if (translated) {
      appError = translated;
    } else {
      console.error("[api] unhandled error:", error);
      appError = new AppError(500, "INTERNAL_ERROR", "Something went wrong on the server.");
    }
  }

  if (appError.status >= 500) {
    console.error("[api] error:", appError.message, error);
  }

  res.status(appError.status).json({
    error: {
      code: appError.code,
      message: appError.message,
      field: appError.field,
      fields: appError.fields,
    },
  });
}
