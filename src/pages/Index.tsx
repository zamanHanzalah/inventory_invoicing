import { Link } from "react-router-dom";
import {
  ArrowRight,
  Boxes,
  ClipboardList,
  FileCheck2,
  PackageCheck,
  Receipt,
  ScanLine,
  Truck,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { StatCard } from "@/components/StatCard";
import { StatusChip } from "@/components/StatusChip";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth";
import { useOrders, useShipments, useStats } from "@/lib/queries";
import {
  formatCount,
  formatDateOnly,
  formatMoney,
  plural,
  shipmentLabel,
} from "@/lib/format";

export default function Index() {
  const { canManage } = useAuth();
  const { data: stats, isLoading: statsLoading } = useStats();
  const { data: orders, isLoading: ordersLoading } = useOrders({
    page: 1,
    pageSize: 4,
    sortBy: "createdAt",
    sortDir: "desc",
  });
  const { data: shipments, isLoading: shipmentsLoading } = useShipments({
    page: 1,
    pageSize: 4,
    sortBy: "shipmentDate",
    sortDir: "desc",
    status: canManage ? undefined : "active",
  });

  const recentOrders = orders?.items ?? [];
  const recentShipments = shipments?.items ?? [];
  const openOrders = stats ? stats.orders.draft + stats.orders.packed : 0;

  const receiveMeta = canManage
    ? stats
      ? `${stats.shipments ?? 0} ${plural(stats.shipments ?? 0, "shipment")}`
      : "—"
    : shipments
      ? `${shipments.total} active ${plural(shipments.total, "shipment")}`
      : "—";

  const steps = [
    {
      number: "01",
      title: "Receive",
      description: canManage
        ? "Log a shipment, add phone models, scan every IMEI."
        : "Scan IMEIs into active shipments as stock arrives.",
      meta: receiveMeta,
      to: "/shipments",
      icon: Truck,
    },
    {
      number: "02",
      title: "Pack",
      description: "Scan IMEIs into a customer order until it's complete.",
      meta: stats ? `${openOrders} open ${plural(openOrders, "order")}` : "—",
      to: "/orders",
      icon: PackageCheck,
    },
    {
      number: "03",
      title: "Invoice",
      description: "Generate the summary and IMEI manifest, then print or PDF.",
      meta: stats
        ? `${stats.orders.invoiced} invoiced ${plural(stats.orders.invoiced, "order")}`
        : "—",
      to: "/orders",
      icon: FileCheck2,
    },
  ];

  return (
    <div>
      <PageHeader
        eyebrow="Overview"
        title="Stock, orders and invoices"
        description={
          canManage
            ? "Three steps from pallet to invoice: receive the shipment, pack the order by IMEI, then invoice it. Everything is stored locally in SQLite."
            : "Your workspace: scan IMEIs into active shipments, pack customer orders by IMEI and generate invoices."
        }
      />

      {/* Bin cards */}
      <div className="grid gap-4 sm:grid-cols-3">
        {statsLoading || !stats ? (
          <>
            <Skeleton className="h-[148px] rounded-3xl" />
            <Skeleton className="h-[148px] rounded-3xl" />
            <Skeleton className="h-[148px] rounded-3xl" />
          </>
        ) : (
          <>
            <StatCard
              label="Units in stock"
              value={formatCount(stats.inStock)}
              hint="Ready to pack into an order"
              icon={Boxes}
              tone="teal"
            />
            <StatCard
              label="IMEIs sold"
              value={formatCount(stats.sold)}
              hint="Scanned into an order"
              icon={ScanLine}
              tone="amber"
            />
            {canManage ? (
              <StatCard
                label="Invoiced value"
                value={formatMoney(stats.invoicedValue ?? 0)}
                hint={`${stats.orders.invoiced} invoiced ${plural(stats.orders.invoiced, "order")}`}
                icon={Receipt}
              />
            ) : (
              <StatCard
                label="Open orders"
                value={formatCount(openOrders)}
                hint="Draft and packed orders to finish"
                icon={ClipboardList}
              />
            )}
          </>
        )}
      </div>

      {/* Pipeline */}
      <section className="mt-8">
        <p className="eyebrow mb-3">The workflow</p>
        <div className="grid gap-4 md:grid-cols-3">
          {steps.map((step) => {
            const Icon = step.icon;
            return (
              <Link
                key={step.number}
                to={step.to}
                className="panel group flex flex-col p-5 transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-[0_22px_44px_-30px_hsl(173_45%_20%)]"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-medium tracking-[0.16em] text-muted-foreground">
                    {step.number}
                  </span>
                  <span className="grid h-9 w-9 place-items-center rounded-2xl bg-primary/10 text-primary transition-colors group-hover:bg-primary group-hover:text-primary-foreground">
                    <Icon className="h-[18px] w-[18px]" />
                  </span>
                </div>
                <h2 className="mt-4 font-display text-xl font-semibold tracking-tight">
                  {step.title}
                </h2>
                <p className="mt-1.5 flex-1 text-[15px] leading-relaxed text-muted-foreground">
                  {step.description}
                </p>
                <p className="mt-4 flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-[0.12em] text-primary">
                  {step.meta}
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </p>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Recents */}
      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <section>
          <div className="mb-3 flex items-center justify-between">
            <p className="eyebrow">Recent orders</p>
            <Link
              to="/orders"
              className="text-[14px] font-medium text-primary underline-offset-4 hover:underline"
            >
              All orders
            </Link>
          </div>

          {ordersLoading ? (
            <div className="space-y-2.5">
              {[0, 1, 2].map((index) => (
                <Skeleton key={index} className="h-[74px] rounded-2xl" />
              ))}
            </div>
          ) : recentOrders.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border bg-card/60 px-4 py-6 text-[15px] text-muted-foreground">
              No orders yet — create one from the Orders tab.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {recentOrders.map((order) => (
                <li key={order.id}>
                  <Link
                    to={
                      order.status === "invoiced"
                        ? `/orders/${order.id}/invoice`
                        : `/orders/${order.id}`
                    }
                    className="flex items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card px-4 py-3 transition-all hover:border-primary/30 hover:shadow-[0_18px_36px_-30px_hsl(173_45%_20%)]"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-[14px] font-semibold tracking-[0.06em]">
                        {order.orderNumber}
                      </p>
                      <p className="mt-0.5 truncate text-[14px] text-muted-foreground">
                        {order.customerName} · {order.itemCount}{" "}
                        {plural(order.itemCount, "unit")}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="hidden font-mono text-[14px] font-medium tabular-nums sm:block">
                        {formatMoney(order.total)}
                      </span>
                      <StatusChip status={order.status} />
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <div className="mb-3 flex items-center justify-between">
            <p className="eyebrow">Recent shipments</p>
            <Link
              to="/shipments"
              className="text-[14px] font-medium text-primary underline-offset-4 hover:underline"
            >
              All shipments
            </Link>
          </div>

          {shipmentsLoading ? (
            <div className="space-y-2.5">
              {[0, 1, 2].map((index) => (
                <Skeleton key={index} className="h-[74px] rounded-2xl" />
              ))}
            </div>
          ) : recentShipments.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-border bg-card/60 px-4 py-6 text-[15px] text-muted-foreground">
              {canManage
                ? "No shipments yet — log your first delivery from the Shipments tab."
                : "No active shipments right now."}
            </p>
          ) : (
            <ul className="space-y-2.5">
              {recentShipments.map((shipment) => (
                <li key={shipment.id}>
                  <Link
                    to={`/shipments/${shipment.id}`}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card px-4 py-3 transition-all hover:border-primary/30 hover:shadow-[0_18px_36px_-30px_hsl(173_45%_20%)]"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-display text-[16px] font-semibold tracking-tight">
                        {shipment.supplierName}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                        {shipmentLabel(shipment.id)} ·{" "}
                        {formatDateOnly(shipment.shipmentDate)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <StatusChip status={shipment.status} />
                      <div className="text-right">
                        <p className="font-mono text-lg font-semibold leading-none tabular-nums">
                          {shipment.totalUnits}
                        </p>
                        <p className="eyebrow mt-1">Units</p>
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
