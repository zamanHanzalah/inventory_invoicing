import { Router } from "express";
import { eq } from "drizzle-orm";
import { db } from "../../db/client";
import { orders } from "../../db/schema";
import { MESSAGES } from "../../../src/lib/validation";
import { conflict, notFound, parseId } from "../errors";
import { buildInvoicePayload } from "../orderData";

export const invoiceRouter = Router();

invoiceRouter.get("/orders/:id/invoice", (req, res) => {
  const orderId = parseId(req.params.id, "order id");

  const order = db
    .select({ status: orders.status })
    .from(orders)
    .where(eq(orders.id, orderId))
    .get();
  if (!order) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");

  if (order.status !== "invoiced") {
    throw conflict(
      "This invoice is only available once the order has been invoiced.",
      "ORDER_NOT_INVOICED",
    );
  }

  const invoice = buildInvoicePayload(orderId);
  if (!invoice) throw notFound(MESSAGES.orderNotFound, "ORDER_NOT_FOUND");
  res.json(invoice);
});
