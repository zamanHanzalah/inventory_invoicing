import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ChevronLeft,
  DollarSign,
  FileCheck2,
  FileText,
  Loader2,
  PackageCheck,
  ScanLine,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { StatusChip } from "@/components/StatusChip";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { CustomerPicker } from "@/components/parties/CustomerPicker";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import {
  useDeleteOrder,
  useInvoiceOrder,
  useOrder,
  usePackOrder,
  useSetOrderItemPrice,
  useUpdateOrderCustomer,
  useUpdateOrderItem,
  type OrderDetail as OrderDetailData,
  type OrderScannedGroup,
} from "@/lib/queries";
import { formatDateTimeWithTime, formatMoney, plural } from "@/lib/format";
import { MAX_UNIT_PRICE, orderPriceInputSchema } from "@/lib/validation";
import { cn } from "@/lib/utils";

function PhonePriceCard({
  group,
  status,
  saving,
  onSave,
}: {
  group: OrderScannedGroup;
  status: OrderDetailData["status"];
  saving: boolean;
  onSave: (group: OrderScannedGroup, unitPrice: number) => Promise<void>;
}) {
  const [unitPrice, setUnitPrice] = useState(
    group.unitPrice !== null ? String(group.unitPrice) : "",
  );

  useEffect(() => {
    setUnitPrice(group.unitPrice !== null ? String(group.unitPrice) : "");
  }, [group.unitPrice, group.phoneModelId, status]);

  const priced = group.unitPrice !== null;
  const editable = status === "draft" || status === "packed";
  const parsed = Number(unitPrice);
  const priceValid =
    unitPrice.trim() !== "" &&
    Number.isFinite(parsed) &&
    parsed > 0 &&
    parsed <= MAX_UNIT_PRICE;
  const changed = priced ? parsed !== group.unitPrice : true;
  const canSave = editable && priceValid && changed;

  const handleSave = async () => {
    if (!canSave) return;
    const parsedInput = orderPriceInputSchema.safeParse(unitPrice);
    if (!parsedInput.success) {
      toast.error(parsedInput.error.issues[0]?.message ?? "Check the selling price.");
      return;
    }
    await onSave(group, Number(parsedInput.data));
  };

  return (
    <div className="rounded-2xl border border-border/80 bg-secondary/20 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="font-display text-[17px] font-semibold leading-snug tracking-tight">
            {group.modelName}
          </p>
          <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
            {group.scannedCount} scanned {plural(group.scannedCount, "IMEI")}
            {group.lineTotal !== null ? ` · ${formatMoney(group.lineTotal)}` : ""}
          </p>
        </div>
        <span
          className={cn(
            "shrink-0 self-start rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em]",
            priced
              ? "bg-[hsl(168_55%_92%)] text-[hsl(173_60%_20%)]"
              : "bg-[hsl(36_90%_90%)] text-[hsl(30_70%_28%)]",
          )}
        >
          {priced ? "Priced" : "Needs price"}
        </span>
      </div>

      <div className="mt-3">
        <p className="eyebrow mb-2 text-[11px]">Scanned IMEIs</p>
        <ul className="flex flex-wrap gap-1.5">
          {group.imeis.map((imei) => (
            <li
              key={imei}
              className="rounded-lg border border-[hsl(168_40%_80%)] bg-[hsl(168_55%_95%)] px-2 py-1 font-mono text-[12px] tracking-[0.06em] text-[hsl(173_60%_20%)]"
            >
              {imei}
            </li>
          ))}
        </ul>
      </div>

      {editable ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-[200px_auto] sm:items-end">
          <div>
            <label
              htmlFor={`price-${group.phoneModelId}`}
              className="eyebrow mb-1.5 block text-[11px]"
            >
              Selling price per unit
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm text-muted-foreground">
                $
              </span>
              <Input
                id={`price-${group.phoneModelId}`}
                inputMode="decimal"
                autoComplete="off"
                placeholder="Type price"
                value={unitPrice}
                onChange={(event) => setUnitPrice(event.target.value)}
                className="input-mono h-11 rounded-2xl border-border bg-card pl-8 pr-3"
              />
            </div>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={!canSave || saving}
            onClick={() => void handleSave()}
            className="h-11 rounded-2xl border-border bg-card px-4"
          >
            {saving ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <DollarSign className="mr-1.5 h-4 w-4" />
            )}
            {priced ? "Save price" : "Set price"}
          </Button>
        </div>
      ) : (
        <p className="mt-4 font-mono text-sm">
          {priced ? `${formatMoney(group.unitPrice ?? 0)} per unit` : "No price set"}
        </p>
      )}
      {editable && !priceValid && unitPrice.trim() !== "" ? (
        <p className="field-error mt-2 text-[13px]">
          Selling price must be greater than 0 and at most{" "}
          {MAX_UNIT_PRICE.toLocaleString("en-US")}.
        </p>
      ) : null}
      {status === "invoiced" ? (
        <p className="mt-3 text-[13px] text-muted-foreground">
          This order has been invoiced and is locked.
        </p>
      ) : null}
    </div>
  );
}

export default function OrderDetail() {
  const params = useParams();
  const navigate = useNavigate();
  const orderId = Number(params.id);
  const validId = Number.isFinite(orderId) ? orderId : null;

  const { data: order, isLoading, isError, error } = useOrder(validId);
  const setPrice = useSetOrderItemPrice(validId ?? 0);
  const updateItem = useUpdateOrderItem(validId ?? 0);
  const packOrder = usePackOrder(validId ?? 0);
  const updateCustomer = useUpdateOrderCustomer(validId ?? 0);
  const deleteOrder = useDeleteOrder();
  const invoiceOrder = useInvoiceOrder(validId ?? 0);

  const [customerId, setCustomerId] = useState<number | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [savingModelId, setSavingModelId] = useState<number | null>(null);

  useEffect(() => {
    if (order) setCustomerId(order.customerId);
  }, [order?.id, order?.customerId]);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-28 rounded-3xl" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-96 rounded-3xl" />
          <Skeleton className="h-72 rounded-3xl" />
        </div>
      </div>
    );
  }

  if (isError || !order) {
    const message =
      error instanceof ApiError ? error.message : "That order could not be found.";
    return (
      <div className="panel mx-auto max-w-lg p-8 text-center">
        <p className="eyebrow">Order management</p>
        <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight">
          Order unavailable
        </h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
          {message}
        </p>
        <Button asChild className="mt-6 h-11 rounded-2xl px-5">
          <Link to="/orders">
            <ChevronLeft className="mr-1.5 h-4 w-4" />
            Back to orders
          </Link>
        </Button>
      </div>
    );
  }

  const isDraft = order.status === "draft";
  const isPacked = order.status === "packed";
  const isInvoiced = order.status === "invoiced";
  const editable = isDraft || isPacked;
  const canEditCustomer = isDraft && order.scannedUnits === 0;

  const handleSavePrice = async (group: OrderScannedGroup, unitPrice: number) => {
    setSavingModelId(group.phoneModelId);
    try {
      if (group.lineId !== null) {
        await updateItem.mutateAsync({ itemId: group.lineId, values: { unitPrice } });
      } else {
        await setPrice.mutateAsync({ phoneModelId: group.phoneModelId, unitPrice });
      }
      toast.success(`${group.modelName} priced at ${formatMoney(unitPrice)} per unit.`);
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Could not save the selling price.",
      );
    } finally {
      setSavingModelId(null);
    }
  };

  const handleCustomerChange = async () => {
    if (!customerId || customerId === order.customerId) return;
    try {
      await updateCustomer.mutateAsync(customerId);
      toast.success("Customer updated.");
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Could not update the customer.",
      );
    }
  };

  const handleDeleteOrder = async () => {
    try {
      await deleteOrder.mutateAsync(order.id);
      toast.success(`Order ${order.orderNumber} deleted. Assigned IMEIs were released.`);
      setDeleteOpen(false);
      navigate("/orders", { replace: true });
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Could not delete the order.",
      );
    }
  };

  const handlePack = async () => {
    try {
      await packOrder.mutateAsync();
      toast.success("Order marked as packed — ready to invoice.");
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Could not pack the order.",
      );
    }
  };

  const handleInvoice = async () => {
    try {
      await invoiceOrder.mutateAsync();
      toast.success("Invoice generated. The order is now locked.");
      navigate(`/orders/${order.id}/invoice`);
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Could not generate the invoice.",
      );
    }
  };

  const packDisabledReason = !isDraft
    ? null
    : order.scannedUnits === 0
      ? "Scan at least one IMEI into this order before marking it as packed."
      : order.missingPrices > 0
        ? `Set a selling price for ${order.missingPrices} scanned ${plural(
            order.missingPrices,
            "phone type",
          )} before marking this order as packed.`
        : null;

  return (
    <div>
      <PageHeader
        back={{ to: "/orders", label: "All orders" }}
        eyebrow={`Order management · created ${formatDateTimeWithTime(order.createdAt)}`}
        title={order.orderNumber}
        description={
          <>
            <span className="font-medium text-foreground">{order.customerName}</span>
            {" · "}
            {order.scannedUnits} scanned {plural(order.scannedUnits, "unit")} ·{" "}
            {order.phoneCount} {plural(order.phoneCount, "phone type")} ·{" "}
            {order.pricedCount} priced
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip status={order.status} />
            {!isInvoiced ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => setDeleteOpen(true)}
                disabled={deleteOrder.isPending}
                className="h-11 rounded-2xl border-destructive/30 bg-card px-4 text-destructive hover:bg-destructive/10 hover:text-destructive"
              >
                <Trash2 className="mr-1.5 h-4 w-4" />
                Delete
              </Button>
            ) : null}
            {isDraft ? (
              <Button asChild variant="outline" className="h-11 rounded-2xl border-border bg-card px-4">
                <Link to={`/packing/${order.id}`}>
                  <ScanLine className="mr-1.5 h-4 w-4" />
                  Open scanning view
                </Link>
              </Button>
            ) : null}
            {isDraft ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Button
                      type="button"
                      onClick={() => void handlePack()}
                      disabled={!order.isReadyToPack || packOrder.isPending}
                      className="h-11 rounded-2xl px-4"
                    >
                      {packOrder.isPending ? (
                        <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                      ) : (
                        <PackageCheck className="mr-1.5 h-4 w-4" />
                      )}
                      Mark as packed
                    </Button>
                  </span>
                </TooltipTrigger>
                {packDisabledReason ? (
                  <TooltipContent>{packDisabledReason}</TooltipContent>
                ) : null}
              </Tooltip>
            ) : null}
            {isPacked ? (
              <Button
                type="button"
                onClick={() => void handleInvoice()}
                disabled={invoiceOrder.isPending}
                className="h-11 rounded-2xl bg-accent px-4 text-accent-foreground hover:bg-[hsl(36_80%_50%)]"
              >
                {invoiceOrder.isPending ? (
                  <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                ) : (
                  <FileCheck2 className="mr-1.5 h-4 w-4" />
                )}
                Generate invoice
              </Button>
            ) : null}
            {isInvoiced ? (
              <Button asChild className="h-11 rounded-2xl px-4">
                <Link to={`/orders/${order.id}/invoice`}>
                  <FileText className="mr-1.5 h-4 w-4" />
                  View invoice
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start">
        <div className="space-y-4">
          <section className="panel p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="eyebrow">Scanned phones</p>
                <h2 className="mt-1 font-display text-lg font-semibold tracking-tight">
                  Review every phone &amp; set prices
                </h2>
              </div>
              <div className="text-right">
                <p className="eyebrow">Order value</p>
                <p className="mt-1 font-mono text-2xl font-semibold leading-none">
                  {formatMoney(order.grandTotal)}
                </p>
              </div>
            </div>

            {order.scannedGroups.length === 0 ? (
              <EmptyState
                icon={ScanLine}
                title="No IMEIs scanned yet"
                description={
                  isDraft
                    ? "Employees scan the IMEIs into this order. Once phones are scanned they appear here with their IMEIs, ready to be priced."
                    : "This order has no scanned IMEIs."
                }
                action={
                  isDraft ? (
                    <Button asChild variant="outline" className="h-11 rounded-2xl px-4">
                      <Link to={`/packing/${order.id}`}>
                        <ScanLine className="mr-1.5 h-4 w-4" />
                        Open scanning view
                      </Link>
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <div className="mt-4 space-y-3">
                {order.scannedGroups.map((group) => (
                  <PhonePriceCard
                    key={group.phoneModelId}
                    group={group}
                    status={order.status}
                    saving={savingModelId === group.phoneModelId}
                    onSave={handleSavePrice}
                  />
                ))}
              </div>
            )}

            {isDraft && packDisabledReason && order.scannedGroups.length > 0 ? (
              <p className="mt-4 rounded-xl border border-border/70 bg-card px-3.5 py-2.5 text-[13px] leading-relaxed text-muted-foreground">
                {packDisabledReason}
              </p>
            ) : null}
          </section>
        </div>

        <div className="space-y-4 lg:sticky lg:top-24">
          <section className="panel p-5">
            <p className="eyebrow">Customer</p>
            <h2 className="mt-1 font-display text-lg font-semibold tracking-tight">
              {order.customerName}
            </h2>
            {order.customerContactPerson || order.customerPhone || order.customerEmail ? (
              <p className="mt-1.5 text-[14px] leading-relaxed text-muted-foreground">
                {[order.customerContactPerson, order.customerPhone, order.customerEmail]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            ) : null}
            {canEditCustomer ? (
              <div className="mt-4 border-t border-border/70 pt-4">
                <label htmlFor="order-customer" className="eyebrow mb-1.5 block text-[11px]">
                  Change customer
                </label>
                <CustomerPicker
                  id="order-customer"
                  value={customerId}
                  onChange={setCustomerId}
                  allowCreate
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleCustomerChange()}
                  disabled={
                    updateCustomer.isPending ||
                    !customerId ||
                    customerId === order.customerId
                  }
                  className="mt-3 h-10 w-full rounded-2xl border-border bg-card"
                >
                  {updateCustomer.isPending ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  ) : null}
                  Update customer
                </Button>
              </div>
            ) : isDraft ? (
              <p className="mt-4 border-t border-border/70 pt-4 text-[13px] leading-relaxed text-muted-foreground">
                The customer is locked because IMEIs have already been scanned into
                this order.
              </p>
            ) : null}
          </section>

          <section className="panel space-y-3 p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="eyebrow">Review status</p>
              <span className="font-mono text-[12px] text-muted-foreground">
                {order.pricedCount} / {order.phoneCount} priced
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-border/70">
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{
                  width: `${
                    order.phoneCount > 0
                      ? Math.min(100, Math.round((order.pricedCount / order.phoneCount) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              {order.scannedUnits === 0
                ? "Employees scan IMEIs into this order. It can be packed once every scanned phone type has a selling price."
                : order.missingPrices > 0
                  ? `Set a selling price for ${order.missingPrices} scanned ${plural(
                      order.missingPrices,
                      "phone type",
                    )} to make this order ready to pack.`
                  : isDraft
                    ? "Every scanned phone type is priced. Mark the order as packed when the units are ready."
                    : isPacked
                      ? "Every scanned phone type is priced. Prices can still be adjusted until the order is invoiced."
                      : "This order is invoiced and locked."}
            </p>
            {isInvoiced && order.invoiceNumber ? (
              <p className="rounded-xl bg-secondary/60 px-3 py-2 font-mono text-[12px] tracking-[0.06em]">
                Invoice {order.invoiceNumber}
              </p>
            ) : null}
          </section>

          {editable ? (
            <section className="panel p-5">
              <p className="eyebrow">Totals</p>
              <div className="mt-3 space-y-2 text-[14px]">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Scanned units</span>
                  <span className="font-mono tabular-nums">{order.scannedUnits}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted-foreground">Phone types</span>
                  <span className="font-mono tabular-nums">{order.phoneCount}</span>
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-2">
                  <span className="font-medium">Order value</span>
                  <span className="font-mono text-lg font-semibold tabular-nums">
                    {formatMoney(order.grandTotal)}
                  </span>
                </div>
              </div>
            </section>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this order?"
        description={
          isPacked
            ? "This packed order and its priced phones will be deleted. All assigned IMEIs will be released back to inventory. This cannot be undone."
            : "This draft order and its scanned IMEIs and prices will be deleted. Any scanned IMEIs will be released back to inventory. This cannot be undone."
        }
        confirmLabel="Yes, delete order"
        onConfirm={() => void handleDeleteOrder()}
        pending={deleteOrder.isPending}
      />
    </div>
  );
}
