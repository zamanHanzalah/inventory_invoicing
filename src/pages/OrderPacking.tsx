import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { FileCheck2, Loader2, Lock, PackageCheck } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { ScannerPanel } from "@/components/orders/ScannerPanel";
import { PackedList } from "@/components/orders/PackedList";
import { StatusChip } from "@/components/StatusChip";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import {
  useInvoiceOrder,
  useOrder,
  usePackOrder,
  useUnscanImei,
} from "@/lib/queries";
import { formatDateTime, formatMoney } from "@/lib/format";

export default function OrderPacking() {
  const params = useParams();
  const navigate = useNavigate();
  const orderId = Number(params.id);
  const validId = Number.isFinite(orderId) ? orderId : null;

  const { data: order, isLoading, isError } = useOrder(validId);
  const packOrder = usePackOrder(validId ?? 0);
  const invoiceOrder = useInvoiceOrder(validId ?? 0);
  const unscan = useUnscanImei(validId ?? 0);
  const [removingId, setRemovingId] = useState<number | null>(null);

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 rounded-3xl" />
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px]">
          <Skeleton className="h-72 rounded-3xl" />
          <Skeleton className="h-72 rounded-3xl" />
        </div>
      </div>
    );
  }

  if (isError || !order) {
    return (
      <div className="panel p-6 text-sm text-destructive">
        That order could not be found.
      </div>
    );
  }

  const locked = order.status === "invoiced";

  const handlePack = async () => {
    try {
      await packOrder.mutateAsync();
      toast.success("Order marked as packed — ready to invoice.");
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : "Could not pack the order.",
      );
    }
  };

  const handleInvoice = async () => {
    try {
      await invoiceOrder.mutateAsync();
      toast.success("Invoice generated. The order is now locked.");
      navigate(`/orders/${order.id}/invoice`);
    } catch (error) {
      toast.error(
        error instanceof ApiError
          ? error.message
          : "Could not generate the invoice.",
      );
    }
  };

  const handleRemove = async (unitId: number) => {
    setRemovingId(unitId);
    try {
      await unscan.mutateAsync(unitId);
      toast.success("IMEI removed and returned to stock.");
    } catch (error) {
      toast.error(
        error instanceof ApiError
          ? error.message
          : "Could not remove that IMEI.",
      );
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <div>
      <PageHeader
        back={{ to: "/orders", label: "All orders" }}
        eyebrow={`Pack order · created ${formatDateTime(order.createdAt)}`}
        title={order.orderNumber}
        description={
          <>
            <span className="font-medium text-foreground">{order.customerName}</span>
            {[
              order.customerContactPerson &&
              order.customerContactPerson !== order.customerName
                ? order.customerContactPerson
                : null,
              order.customerPhone,
              order.customerEmail,
            ]
              .filter(Boolean)
              .map((detail) => ` · ${detail}`)
              .join("")}
          </>
        }
        actions={<StatusChip status={order.status} />}
      />

      {locked ? (
        <div className="mb-5 flex flex-col gap-3 rounded-3xl border border-primary/25 bg-primary/8 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground">
              <Lock className="h-5 w-5" />
            </span>
            <div>
              <p className="font-display text-base font-semibold tracking-tight">
                This order has been invoiced
              </p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
                It is locked — no IMEIs can be added or removed.
                {order.invoiceNumber
                  ? ` Invoice ${order.invoiceNumber} is ready to print.`
                  : " The invoice is ready to print."}
              </p>
            </div>
          </div>
          <Button asChild className="h-11 shrink-0 rounded-2xl px-5">
            <Link to={`/orders/${order.id}/invoice`}>
              <FileCheck2 className="mr-1.5 h-4 w-4" />
              View invoice
            </Link>
          </Button>
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <div className="space-y-4">
          <ScannerPanel orderId={order.id} locked={locked} />

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-border/80 bg-card px-4 py-3">
              <p className="eyebrow">Units scanned</p>
              <p className="mt-1 font-mono text-2xl font-semibold leading-none">
                {order.totalUnits}
              </p>
            </div>
            <div className="rounded-2xl border border-border/80 bg-card px-4 py-3">
              <p className="eyebrow">Running total</p>
              <p className="mt-1 font-mono text-2xl font-semibold leading-none">
                {formatMoney(order.grandTotal)}
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-4 lg:sticky lg:top-24">
          <PackedList
            order={order}
            locked={locked}
            removingId={removingId}
            onRemove={handleRemove}
          />

          {order.status === "draft" ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="block">
                  <Button
                    type="button"
                    onClick={handlePack}
                    disabled={order.totalUnits === 0 || packOrder.isPending}
                    className="h-12 w-full rounded-2xl text-base font-medium"
                  >
                    {packOrder.isPending ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <PackageCheck className="mr-2 h-4 w-4" />
                    )}
                    Mark as packed
                  </Button>
                </span>
              </TooltipTrigger>
              {order.totalUnits === 0 ? (
                <TooltipContent>
                  Scan at least one IMEI before marking this order as packed.
                </TooltipContent>
              ) : null}
            </Tooltip>
          ) : null}

          {order.status === "packed" ? (
            <Button
              type="button"
              onClick={handleInvoice}
              disabled={invoiceOrder.isPending}
              className="h-12 w-full rounded-2xl bg-accent text-base font-medium text-accent-foreground hover:bg-[hsl(36_80%_50%)]"
            >
              {invoiceOrder.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <FileCheck2 className="mr-2 h-4 w-4" />
              )}
              Generate invoice
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
