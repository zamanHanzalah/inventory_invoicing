import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ChevronLeft, ClipboardList, Loader2, Lock, PackageCheck } from "lucide-react";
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
import { useAuth } from "@/lib/auth";
import {
  usePackOrder,
  usePackingOrder,
  useUnscanImei,
} from "@/lib/queries";
import { formatDateTime, formatMoney, plural } from "@/lib/format";

export default function OrderPacking() {
  const params = useParams();
  const navigate = useNavigate();
  const { canManage } = useAuth();
  const orderId = Number(params.id);
  const validId = Number.isFinite(orderId) ? orderId : null;

  const { data: order, isLoading, isError, error } = usePackingOrder(validId);
  const packOrder = usePackOrder(validId ?? 0);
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
    const forbidden = error instanceof ApiError && error.status === 403;
    return (
      <div className="panel mx-auto max-w-lg p-8 text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-destructive/10 text-destructive">
          <Lock className="h-7 w-7" />
        </span>
        <p className="eyebrow mt-5">Packing</p>
        <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight">
          {forbidden ? "This order is not open for packing" : "Order unavailable"}
        </h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
          {forbidden
            ? "Employees only work on draft orders. Packed or invoiced orders are handled by an admin or manager."
            : error instanceof ApiError
              ? error.message
              : "That order could not be found in the packing queue."}
        </p>
        <Button asChild className="mt-6 h-11 rounded-2xl px-5">
          <Link to="/packing">
            <ChevronLeft className="mr-1.5 h-4 w-4" />
            Back to packing queue
          </Link>
        </Button>
      </div>
    );
  }

  const isDraft = order.status === "draft";
  const showPrices = canManage && order.grandTotal !== null;

  const handlePack = async () => {
    try {
      await packOrder.mutateAsync();
      if (canManage) {
        toast.success("Order marked as packed — ready to invoice in Orders.");
        navigate(`/orders/${order.id}`);
      } else {
        toast.success("Order marked as packed.");
        navigate("/packing");
      }
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Could not pack the order.",
      );
    }
  };

  const handleRemove = async (unitId: number) => {
    setRemovingId(unitId);
    try {
      await unscan.mutateAsync(unitId);
      toast.success("IMEI removed and returned to stock.");
    } catch (err) {
      toast.error(
        err instanceof ApiError
          ? err.message
          : "Could not remove that IMEI.",
      );
    } finally {
      setRemovingId(null);
    }
  };

  const packDisabledReason = !canManage
    ? null
    : order.scannedUnits === 0
      ? "Scan at least one IMEI into this order before marking it as packed."
      : !order.isReadyToPack
        ? "An admin or manager must set a selling price for every scanned phone type before this order can be packed."
        : null;

  return (
    <div>
      <PageHeader
        back={{ to: "/packing", label: "Packing queue" }}
        eyebrow={`Pack order · created ${formatDateTime(order.createdAt)}`}
        title={order.orderNumber}
        description={
          <>
            <span className="font-medium text-foreground">
              {order.customerName}
            </span>
            {canManage
              ? [
                  order.customerContactPerson &&
                  order.customerContactPerson !== order.customerName
                    ? order.customerContactPerson
                    : null,
                  order.customerPhone,
                  order.customerEmail,
                ]
                  .filter(Boolean)
                  .map((detail) => ` · ${detail}`)
                  .join("")
              : null}
          </>
        }
        actions={<StatusChip status={order.status} />}
      />

      {!isDraft ? (
        <div className="mb-5 flex flex-col gap-3 rounded-3xl border border-primary/25 bg-primary/8 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground">
              <Lock className="h-5 w-5" />
            </span>
            <div>
              <p className="font-display text-base font-semibold tracking-tight">
                This order is {order.status}
              </p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
                Packing is complete and this order has left the packing queue.
                {canManage
                  ? " Open order management to review it or handle invoicing."
                  : " An admin or manager will take it from here."}
              </p>
            </div>
          </div>
          {canManage ? (
            <Button asChild className="h-11 shrink-0 rounded-2xl px-5">
              <Link to={`/orders/${order.id}`}>
                <ClipboardList className="mr-1.5 h-4 w-4" />
                Open order management
              </Link>
            </Button>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <div className="space-y-4">
          <ScannerPanel orderId={order.id} locked={!isDraft} />

          <div
            className={`grid gap-3 ${
              showPrices ? "sm:grid-cols-3" : "sm:grid-cols-2"
            }`}
          >
            <div className="rounded-2xl border border-border/80 bg-card px-4 py-3">
              <p className="eyebrow">Scanned units</p>
              <p className="mt-1 font-mono text-2xl font-semibold leading-none">
                {order.scannedUnits}
              </p>
            </div>
            <div className="rounded-2xl border border-border/80 bg-card px-4 py-3">
              <p className="eyebrow">Phone types</p>
              <p className="mt-1 font-mono text-2xl font-semibold leading-none">
                {order.phoneCount}
              </p>
            </div>
            {showPrices ? (
              <div className="rounded-2xl border border-border/80 bg-card px-4 py-3">
                <p className="eyebrow">Order total</p>
                <p className="mt-1 font-mono text-2xl font-semibold leading-none">
                  {formatMoney(order.grandTotal ?? 0)}
                </p>
              </div>
            ) : null}
          </div>
        </div>

        <div className="space-y-4 lg:sticky lg:top-24">
          <PackedList
            order={order}
            locked={!isDraft}
            removingId={removingId}
            onRemove={(unitId) => void handleRemove(unitId)}
            showPrices={Boolean(showPrices)}
          />

          {isDraft && canManage ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="block">
                  <Button
                    type="button"
                    onClick={() => void handlePack()}
                    disabled={!order.isReadyToPack || packOrder.isPending}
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
              {packDisabledReason ? (
                <TooltipContent>{packDisabledReason}</TooltipContent>
              ) : null}
            </Tooltip>
          ) : null}

          {isDraft && packDisabledReason ? (
            <p className="rounded-2xl border border-border/80 bg-secondary/30 px-3.5 py-2.5 text-center text-[13px] leading-relaxed text-muted-foreground">
              {packDisabledReason}
            </p>
          ) : null}

          {isDraft && canManage ? (
            <Button
              asChild
              variant="outline"
              className="h-11 w-full rounded-2xl border-border bg-card px-4"
            >
              <Link to={`/orders/${order.id}`}>
                <ClipboardList className="mr-1.5 h-4 w-4" />
                Review &amp; price phones
              </Link>
            </Button>
          ) : null}

          {isDraft && !canManage ? (
            <p className="rounded-2xl border border-border/80 bg-secondary/30 px-3.5 py-2.5 text-center text-[13px] leading-relaxed text-muted-foreground">
              Scan every IMEI for this order. An admin or manager sets prices and
              marks the order as packed.
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
