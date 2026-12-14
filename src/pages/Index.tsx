import { Link } from "react-router-dom";
import {
  ArrowRight,
  Boxes,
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
import { useOrders, useShipments, useStats } from "@/lib/queries";
import {
  formatCount,
  formatDateOnly,
  formatMoney,
  plural,
  shipmentLabel,
} from "@/lib/format";

export default function Index() {
  const { data: stats, isLoading: statsLoading } = useStats();
  const { data: orders, isLoading: ordersLoading } = useOrders();
  const { data: shipments, isLoading: shipmentsLoading } = useShipments();

  const recentOrders = (orders ?? []).slice(0, 4);
  const recentShipments = (shipments ?? []).slice(0, 4);
  const openOrders = stats ? stats.orders.draft + stats.orders.packed : 0;

  const steps = [
    {
      number: "01",
      title: "Receive",
      description: "Log a shipment, add phone models, scan every IMEI.",
      meta: stats
        ? `${stats.shipments} ${plural(stats.shipments, "shipment")}`
        : "—",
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
        description="Three steps from pallet to invoice: receive the shipment, pack the order by IMEI, then invoice it. Everything is stored locally in SQLite."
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
            <StatCard
              label="Invoiced value"
              value={formatMoney(stats.invoicedValue)}
              hint={`${stats.orders.invoiced} invoiced ${plural(stats.orders.invoiced, "order")}`}
              icon={Receipt}
            />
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
                <p className="mt-1.5 flex-1 text-[13px] leading-relaxed text-muted-foreground">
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
              className="text-[13px] font-medium text-primary hover:underline underline-offset-4"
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
            <p className="rounded-2xl border border-dashed border-border bg-card/60 px-4 py-6 text-sm text-muted-foreground">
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
                      <p className="truncate font-mono text-[13px] font-semibold tracking-[0.06em]">
                        {order.orderNumber}
                      </p>
                      <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                        {order.customerName} · {order.itemCount}{" "}
                        {plural(order.itemCount, "unit")}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2.5">
                      <span className="hidden font-mono text-[13px] font-medium sm:block">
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
              className="text-[13px] font-medium text-primary hover:underline underline-offset-4"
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
            <p className="rounded-2xl border border-dashed border-border bg-card/60 px-4 py-6 text-sm text-muted-foreground">
              No shipments yet — log your first delivery from the Shipments tab.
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
                      <p className="truncate font-display text-[15px] font-semibold tracking-tight">
                        {shipment.supplierName}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                        {shipmentLabel(shipment.id)} ·{" "}
                        {formatDateOnly(shipment.shipmentDate)}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-mono text-lg font-semibold leading-none">
                        {shipment.totalUnits}
                      </p>
                      <p className="eyebrow mt-1">Units</p>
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
