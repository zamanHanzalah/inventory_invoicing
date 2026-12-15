import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ChevronLeft,
  FileCheck2,
  FileText,
  Loader2,
  PackageCheck,
  Plus,
  Save,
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
import { ApiError } from "@/lib/api";
import {
  useAddOrderItem,
  useDeleteOrder,
  useInvoiceOrder,
  useOrder,
  useOrderItemOptions,
  useRemoveOrderItem,
  useUpdateOrderCustomer,
  useUpdateOrderItem,
  type OrderDetail as OrderDetailData,
  type OrderLine,
  type PackedUnit,
} from "@/lib/queries";
import { formatDateTimeWithTime, formatMoney, plural } from "@/lib/format";
import {
  MAX_ORDER_QUANTITY,
  MAX_UNIT_PRICE,
  orderItemFormSchema,
} from "@/lib/validation";

function OrderLineCard({
  line,
  units,
  status,
  saving,
  removing,
  availableStock,
  onSave,
  onRemove,
}: {
  line: OrderLine;
  units: PackedUnit[];
  status: OrderDetailData["status"];
  saving: boolean;
  removing: boolean;
  availableStock: number | undefined;
  onSave: (
    itemId: number,
    values: { quantity?: number; unitPrice?: number },
  ) => Promise<void>;
  onRemove: (itemId: number) => Promise<void>;
}) {
  const [quantity, setQuantity] = useState(String(line.quantity));
  const [unitPrice, setUnitPrice] = useState(String(line.unitPrice));

  useEffect(() => {
    setQuantity(String(line.quantity));
    setUnitPrice(String(line.unitPrice));
  }, [line.quantity, line.unitPrice, line.id]);

  const canEditQuantity = status === "draft" && line.assignedQuantity === 0;
  const canEditPrice = status === "draft" || status === "packed";
  const parsedQuantity = Number(quantity);
  const parsedPrice = Number(unitPrice);
  const quantityValid =
    Number.isInteger(parsedQuantity) &&
    parsedQuantity >= 1 &&
    parsedQuantity <= MAX_ORDER_QUANTITY;
  const exceedsStock =
    availableStock !== undefined && parsedQuantity > availableStock;
  const priceValid =
    Number.isFinite(parsedPrice) && parsedPrice > 0 && parsedPrice <= MAX_UNIT_PRICE;
  const changedQuantity =
    canEditQuantity && parsedQuantity !== line.quantity;
  const changedPrice = canEditPrice && parsedPrice !== line.unitPrice;
  const dirty = changedQuantity || changedPrice;
  const canSave = dirty && quantityValid && !exceedsStock && priceValid;
  const canRemove = status === "draft" && line.assignedQuantity === 0;
  const lineUnits = units.filter((unit) => unit.phoneModelId === line.phoneModelId);
  const progress = line.quantity > 0 ? line.assignedQuantity / line.quantity : 0;

  const handleSave = async () => {
    if (!canSave) return;
    const values: { quantity?: number; unitPrice?: number } = {};
    if (changedQuantity) values.quantity = parsedQuantity;
    if (changedPrice) values.unitPrice = parsedPrice;
    await onSave(line.id, values);
  };

  return (
    <div className="rounded-2xl border border-border/80 bg-secondary/20 p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="font-display text-[17px] font-semibold leading-snug tracking-tight">
            {line.modelName}
          </p>
          <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
            {line.assignedQuantity} of {line.quantity} scanned ·{" "}
            {formatMoney(line.lineTotal)}
          </p>
          <div className="mt-2 h-1.5 w-full max-w-[220px] overflow-hidden rounded-full bg-border/70">
            <div
              className="h-full rounded-full bg-primary transition-[width]"
              style={{ width: `${Math.min(100, Math.round(progress * 100))}%` }}
            />
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <span
            className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] ${
              line.assignedQuantity === line.quantity
                ? "bg-[hsl(168_55%_92%)] text-[hsl(173_60%_20%)]"
                : "bg-secondary text-muted-foreground"
            }`}
          >
            {line.assignedQuantity}/{line.quantity} scanned
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={`Remove ${line.modelName} from requested items`}
            title={
              canRemove
                ? "Remove requested item"
                : status !== "draft"
                  ? "Only draft orders can change requested items"
                  : "Remove scanned IMEIs from this line before deleting it"
            }
            disabled={!canRemove || removing}
            onClick={() => void onRemove(line.id)}
            className="h-8 w-8 rounded-xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          >
            {removing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Trash2 className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-[140px_180px_auto] sm:items-end">
        <div>
          <label
            htmlFor={`quantity-${line.id}`}
            className="eyebrow mb-1.5 block text-[11px]"
          >
            Requested quantity
          </label>
          <Input
            id={`quantity-${line.id}`}
            inputMode="numeric"
            autoComplete="off"
            value={quantity}
            disabled={!canEditQuantity}
            onChange={(event) => setQuantity(event.target.value)}
            className="input-mono h-11 rounded-2xl border-border bg-card px-3"
          />
          {canEditQuantity && availableStock !== undefined ? (
            <p className="mt-1.5 text-[12px] text-muted-foreground">
              Max available: {availableStock}
            </p>
          ) : null}
        </div>
        <div>
          <label
            htmlFor={`price-${line.id}`}
            className="eyebrow mb-1.5 block text-[11px]"
          >
            Selling price
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm text-muted-foreground">
              $
            </span>
            <Input
              id={`price-${line.id}`}
              inputMode="decimal"
              autoComplete="off"
              value={unitPrice}
              disabled={!canEditPrice}
              onChange={(event) => setUnitPrice(event.target.value)}
              className="input-mono h-11 rounded-2xl border-border bg-card pl-8 pr-3"
            />
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={!canSave || saving || !quantityValid || !priceValid}
          onClick={() => void handleSave()}
          className="h-11 rounded-2xl border-border bg-card px-4"
        >
          {saving ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Save className="mr-1.5 h-4 w-4" />
          )}
          Save line
        </Button>
      </div>
      {!quantityValid && canEditQuantity ? (
        <p className="field-error mt-2 text-[13px]">
          Quantity must be a whole number between 1 and {MAX_ORDER_QUANTITY}.
        </p>
      ) : null}
      {exceedsStock && canEditQuantity ? (
        <p className="field-error mt-2 text-[13px]">
          Only {availableStock} unit{availableStock === 1 ? "" : "s"} of this phone
          type {availableStock === 1 ? "is" : "are"} available in stock.
        </p>
      ) : null}
      {!priceValid && canEditPrice ? (
        <p className="field-error mt-2 text-[13px]">
          Selling price must be greater than 0 and at most{" "}
          {MAX_UNIT_PRICE.toLocaleString("en-US")}.
        </p>
      ) : null}
      {status === "draft" && line.assignedQuantity > 0 ? (
        <p className="mt-2 text-[13px] text-muted-foreground">
          This line already has scanned IMEIs. Remove them in Packing before
          changing its requested quantity.
        </p>
      ) : null}
      {status === "invoiced" ? (
        <p className="mt-2 text-[13px] text-muted-foreground">
          This order has been invoiced and is locked.
        </p>
      ) : null}

      {lineUnits.length > 0 ? (
        <div className="mt-4 border-t border-border/70 pt-3">
          <p className="eyebrow mb-2 text-[11px]">Scanned IMEIs</p>
          <ul className="flex flex-wrap gap-1.5">
            {lineUnits.map((unit) => (
              <li
                key={unit.id}
                className="rounded-lg border border-[hsl(168_40%_80%)] bg-[hsl(168_55%_95%)] px-2 py-1 font-mono text-[12px] tracking-[0.06em] text-[hsl(173_60%_20%)]"
              >
                {unit.imei}
              </li>
            ))}
          </ul>
        </div>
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
  const { data: itemOptions } = useOrderItemOptions(validId);
  const addItem = useAddOrderItem(validId ?? 0);
  const updateItem = useUpdateOrderItem(validId ?? 0);
  const removeItem = useRemoveOrderItem(validId ?? 0);
  const updateCustomer = useUpdateOrderCustomer(validId ?? 0);
  const deleteOrder = useDeleteOrder();
  const invoiceOrder = useInvoiceOrder(validId ?? 0);

  const [modelId, setModelId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [unitPrice, setUnitPrice] = useState("");
  const [customerId, setCustomerId] = useState<number | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [savingLineId, setSavingLineId] = useState<number | null>(null);
  const [removingLineId, setRemovingLineId] = useState<number | null>(null);
  const [stockNotice, setStockNotice] = useState<string | null>(null);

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

  const options = itemOptions?.items ?? [];
  const optionsById = new Map(options.map((option) => [option.id, option]));
  const selectedOption = modelId ? optionsById.get(Number(modelId)) : undefined;
  const isDraft = order.status === "draft";
  const isPacked = order.status === "packed";
  const isInvoiced = order.status === "invoiced";

  // Keep the selected option in sync if its stock disappears after a refetch.
  const selectedMissing = Boolean(modelId) && itemOptions !== undefined && !optionsById.has(Number(modelId));
  useEffect(() => {
    if (selectedMissing) {
      setModelId("");
      setStockNotice("That phone type no longer has enough stock.");
    }
  }, [selectedMissing]);

  const handleAddLine = async (event: React.FormEvent) => {
    event.preventDefault();
    setStockNotice(null);
    const parsed = orderItemFormSchema.safeParse({
      phoneModelId: modelId,
      quantity,
      unitPrice,
    });
    if (!parsed.success) {
      toast.error(parsed.error.issues[0]?.message ?? "Check the item details.");
      return;
    }
    const chosen = optionsById.get(Number(parsed.data.phoneModelId));
    if (!chosen) {
      const message =
        "That phone type no longer has enough stock. Pick another type or lower the quantity.";
      setStockNotice(message);
      toast.error(message);
      return;
    }
    if (Number(parsed.data.quantity) > chosen.availableStock) {
      const message = `Only ${chosen.availableStock} unit${
        chosen.availableStock === 1 ? "" : "s"
      } of "${chosen.modelName}" are available in stock.`;
      setStockNotice(message);
      toast.error(message);
      return;
    }
    try {
      await addItem.mutateAsync({
        phoneModelId: Number(parsed.data.phoneModelId),
        quantity: Number(parsed.data.quantity),
        unitPrice: Number(parsed.data.unitPrice),
      });
      toast.success("Requested item added.");
      setModelId("");
      setQuantity("");
      setUnitPrice("");
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Could not add the requested item.";
      const status = err instanceof ApiError ? err.status : 0;
      if (status === 409) setStockNotice(message);
      toast.error(message);
    }
  };

  const handleSaveLine = async (
    itemId: number,
    values: { quantity?: number; unitPrice?: number },
  ) => {
    setSavingLineId(itemId);
    try {
      await updateItem.mutateAsync({ itemId, values });
      toast.success("Requested item updated.");
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Could not update the requested item.",
      );
    } finally {
      setSavingLineId(null);
    }
  };

  const handleRemoveLine = async (itemId: number) => {
    setRemovingLineId(itemId);
    try {
      await removeItem.mutateAsync(itemId);
      toast.success("Requested item removed.");
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Could not remove the requested item.",
      );
    } finally {
      setRemovingLineId(null);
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
            {order.lines.length} requested {plural(order.lines.length, "model")} ·{" "}
            {order.totalUnits} planned {plural(order.totalUnits, "unit")}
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
                  <PackageCheck className="mr-1.5 h-4 w-4" />
                  Open packing view
                </Link>
              </Button>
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
                <p className="eyebrow">Requested items</p>
                <h2 className="mt-1 font-display text-lg font-semibold tracking-tight">
                  What needs to be packed
                </h2>
              </div>
              <div className="text-right">
                <p className="eyebrow">Planned value</p>
                <p className="mt-1 font-mono text-2xl font-semibold leading-none">
                  {formatMoney(order.grandTotal)}
                </p>
              </div>
            </div>

            {order.lines.length === 0 ? (
              <EmptyState
                icon={Plus}
                title="No requested items yet"
                description={
                  isDraft
                    ? "Add the in-stock phone types, quantities and selling prices this order needs before it can be packed."
                    : "This order has no requested items."
                }
              />
            ) : (
              <div className="mt-4 space-y-3">
                {order.lines.map((line) => (
                  <OrderLineCard
                    key={line.id}
                    line={line}
                    units={order.units}
                    status={order.status}
                    saving={savingLineId === line.id}
                    removing={removingLineId === line.id}
                    availableStock={optionsById.get(line.phoneModelId)?.availableStock}
                    onSave={handleSaveLine}
                    onRemove={handleRemoveLine}
                  />
                ))}
              </div>
            )}
          </section>

          {isDraft ? (
            <section className="panel p-5">
              <p className="eyebrow">Add requested item</p>
              <h2 className="mt-1 font-display text-lg font-semibold tracking-tight">
                Add a phone model
              </h2>
              <p className="mt-1 text-[14px] leading-relaxed text-muted-foreground">
                Choose an in-stock phone type, enter the requested quantity, and type
                the selling price manually. Prices are not copied from the phone type
                catalogue.
              </p>
              <form
                onSubmit={(event) => void handleAddLine(event)}
                className="mt-4 grid gap-4 sm:grid-cols-[minmax(0,1fr)_140px_170px_auto] sm:items-end"
                noValidate
              >
                <div>
                  <label htmlFor="new-order-model" className="eyebrow mb-1.5 block text-[11px]">
                    Phone type
                  </label>
                  <select
                    id="new-order-model"
                    value={modelId}
                    onChange={(event) => {
                      setModelId(event.target.value);
                      setStockNotice(null);
                    }}
                    className="h-11 w-full rounded-2xl border border-border bg-card px-3.5 text-[15px] focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="">Select a phone type…</option>
                    {options.map((option) => (
                      <option key={option.id} value={String(option.id)}>
                        {option.modelName} — {option.availableStock} available
                      </option>
                    ))}
                  </select>
                  {options.length === 0 ? (
                    <p className="mt-1.5 text-[13px] text-muted-foreground">
                      No phone types have available stock. Receive stock or release
                      scanned units first.
                    </p>
                  ) : null}
                </div>
                <div>
                  <label htmlFor="new-order-qty" className="eyebrow mb-1.5 block text-[11px]">
                    Quantity
                  </label>
                  <Input
                    id="new-order-qty"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="1"
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                    className="input-mono h-11 rounded-2xl border-border bg-card px-3"
                  />
                  {selectedOption ? (
                    <p className="mt-1.5 text-[12px] text-muted-foreground">
                      Max available: {selectedOption.availableStock}
                    </p>
                  ) : null}
                </div>
                <div>
                  <label htmlFor="new-order-price" className="eyebrow mb-1.5 block text-[11px]">
                    Selling price
                  </label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm text-muted-foreground">
                      $
                    </span>
                    <Input
                      id="new-order-price"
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
                  type="submit"
                  disabled={addItem.isPending}
                  className="h-11 rounded-2xl px-4"
                >
                  {addItem.isPending ? (
                    <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
                  ) : (
                    <Plus className="mr-1.5 h-4 w-4" />
                  )}
                  Add item
                </Button>
              </form>
              {stockNotice ? (
                <p className="mt-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px] text-destructive">
                  {stockNotice}
                </p>
              ) : null}
            </section>
          ) : null}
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
            {isDraft ? (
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
            ) : null}
          </section>

          <section className="panel space-y-3 p-5">
            <div className="flex items-center justify-between gap-3">
              <p className="eyebrow">Packing progress</p>
              <span className="font-mono text-[12px] text-muted-foreground">
                {order.assignedUnits} / {order.totalUnits}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-border/70">
              <div
                className="h-full rounded-full bg-primary transition-[width]"
                style={{
                  width: `${
                    order.totalUnits > 0
                      ? Math.min(100, Math.round((order.assignedUnits / order.totalUnits) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              {order.isFullyPacked
                ? "Every requested unit has been scanned. The order can be marked packed in the packing view."
                : "Packing requires every requested model to have the exact requested number of IMEIs scanned."}
            </p>
            {isInvoiced && order.invoiceNumber ? (
              <p className="rounded-xl bg-secondary/60 px-3 py-2 font-mono text-[12px] tracking-[0.06em]">
                Invoice {order.invoiceNumber}
              </p>
            ) : null}
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this order?"
        description={
          isPacked
            ? "This packed order and its requested items will be deleted. All assigned IMEIs will be released back to inventory. This cannot be undone."
            : "This draft order and its requested items will be deleted. Any scanned IMEIs will be released back to inventory. This cannot be undone."
        }
        confirmLabel="Yes, delete order"
        onConfirm={() => void handleDeleteOrder()}
        pending={deleteOrder.isPending}
      />
    </div>
  );
}
