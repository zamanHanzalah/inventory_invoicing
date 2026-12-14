import { Link } from "react-router-dom";
import { ClipboardList, ChevronRight, FileText } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { NewOrderSheet } from "@/components/orders/NewOrderSheet";
import { StatusChip } from "@/components/StatusChip";
import { EmptyState } from "@/components/EmptyState";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useOrders } from "@/lib/queries";
import { formatDateTime, formatMoney, plural } from "@/lib/format";

export default function Orders() {
  const { data: orders, isLoading, isError } = useOrders();

  return (
    <div>
      <PageHeader
        eyebrow="Phase 2 & 3 · Pack and invoice"
        title="Orders"
        description="Scan IMEIs into an order, mark it packed, then generate a two-part invoice with the full IMEI manifest."
        actions={<NewOrderSheet />}
      />

      {isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-[104px] rounded-3xl" />
          ))}
        </div>
      ) : isError ? (
        <div className="panel p-6 text-sm text-destructive">
          Orders could not be loaded. Make sure the local API is running.
        </div>
      ) : !orders || orders.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="No orders yet"
          description="Create an order for a customer, then scan the IMEIs of the units you're sending out."
          action={<NewOrderSheet />}
        />
      ) : (
        <ul className="space-y-3">
          {orders.map((order) => (
            <li
              key={order.id}
              className="panel p-4 sm:p-5"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                <Link
                  to={
                    order.status === "invoiced"
                      ? `/orders/${order.id}/invoice`
                      : `/orders/${order.id}`
                  }
                  className="group min-w-0 flex-1"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[13px] font-semibold tracking-[0.06em]">
                      {order.orderNumber}
                    </span>
                    <StatusChip status={order.status} />
                  </div>
                  <h2 className="mt-1.5 truncate font-display text-lg font-semibold tracking-tight group-hover:text-primary">
                    {order.customerName}
                  </h2>
                  <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                    {formatDateTime(order.createdAt)} · {order.itemCount}{" "}
                    {plural(order.itemCount, "unit")} · {formatMoney(order.total)}
                  </p>
                </Link>

                <div className="flex shrink-0 items-center gap-2">
                  {order.status === "invoiced" ? (
                    <Button
                      asChild
                      variant="outline"
                      className="h-10 rounded-2xl border-border bg-card px-4"
                    >
                      <Link to={`/orders/${order.id}/invoice`}>
                        <FileText className="mr-1.5 h-4 w-4" />
                        View invoice
                        <ChevronRight className="ml-1 h-4 w-4" />
                      </Link>
                    </Button>
                  ) : (
                    <Button
                      asChild
                      className="h-10 rounded-2xl px-4"
                      variant={order.status === "packed" ? "default" : "outline"}
                    >
                      <Link to={`/orders/${order.id}`}>
                        {order.status === "packed" ? "Continue to invoice" : "Pack order"}
                        <ChevronRight className="ml-1 h-4 w-4" />
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
