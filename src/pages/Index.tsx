import { Link } from "react-router-dom";
import {
  ArrowRight,
  Boxes,
  ClipboardList,
  FileCheck2,
  PackageCheck,
  PackageSearch,
  Receipt,
  ScanLine,
  Truck,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { StatCard } from "@/components/StatCard";
import { StatusChip } from "@/components/StatusChip";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth";
import {
  useOrders,
  usePackingOrders,
  useShipments,
  useStats,
  type OrderSummary,
} from "@/lib/queries";
import {
  formatCount,
  formatDateOnly,
  formatDateTimeWithTime,
  formatMoney,
  plural,
  shipmentLabel,
} from "@/lib/format";

function PendingOrderRow({
  order,
  actionLabel,
}: {
  order: OrderSummary;
  actionLabel: string;
}) {
  const timeLabel =
    order.status === "packed" && order.packedAt
      ? `Packed ${formatDateTimeWithTime(order.packedAt)}`
      : `Created ${formatDateTimeWithTime(order.createdAt)}`;
  return (
    <li>
      <Link
        to={`/orders/${order.id}`}
        className="flex items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card px-4 py-3 transition-all hover:border-primary/30 hover:shadow-[0_18px_36px_-30px_hsl(173_45%_20%)]"
      >
        <div className="min-w-0">
          <p className="truncate font-mono text-[14px] font-semibold tracking-[0.06em]">
            {order.orderNumber}
          </p>
          <p className="mt-0.5 truncate text-[14px] text-muted-foreground">
            {order.customerName} ·{" "}
            {order.imeiCount === 0
              ? "No IMEIs scanned yet"
              : `${order.imeiCount} scanned · ${order.phoneCount} ${plural(
                  order.phoneCount,
                  "phone type",
                )} · ${order.pricedCount} priced`}
          </p>
          <p className="mt-0.5 truncate font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
            {timeLabel}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-2.5">
          <StatusChip status={order.status} />
          <span className="inline-flex items-center gap-1 rounded-xl bg-primary/10 px-2.5 py-1 text-[12px] font-medium text-primary">
            {actionLabel}
            <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </div>
      </Link>
    </li>
  );
}

export default function Index() {
  const { canManage } = useAuth();
  const { data: stats, isLoading: statsLoading } = useStats();
  const { data: packedOrders, isLoading: packedLoading } = useOrders(
    {
      page: 1,
      pageSize: 6,
      status: "packed",
      sortBy: "createdAt",
      sortDir: "asc",
    },
    canManage,
  );
  const { data: draftOrders, isLoading: draftLoading } = useOrders(
    {
      page: 1,
      pageSize: 6,
      status: "draft",
      sortBy: "createdAt",
      sortDir: "asc",
    },
    canManage,
  );
  const { data: packingOrders, isLoading: packingLoading } = usePackingOrders(
    {
      page: 1,
      pageSize: 4,
      sortBy: "createdAt",
      sortDir: "asc",
    },
    !canManage,
  );
  const { data: shipments, isLoading: shipmentsLoading } = useShipments({
    page: 1,
    pageSize: 4,
    sortBy: "shipmentDate",
    sortDir: "desc",
    status: canManage ? undefined : "active",
  });

  const pendingInvoicing = packedOrders?.items ?? [];
  // Every draft order still needs action: scan IMEIs in, price the phones,
  // or mark it as packed once every scanned phone type is priced.
  const pendingPackingDrafts = draftOrders?.items ?? [];
  const pendingLoading = packedLoading || draftLoading;
  const pendingCount = pendingInvoicing.length + pendingPackingDrafts.length;
  const employeePendingPacking = packingOrders?.items ?? [];
  const recentShipments = shipments?.items ?? [];
  const openOrders = stats?.orders
    ? stats.orders.draft + stats.orders.packed
    : 0;

  const receiveMeta = canManage
    ? stats
      ? `${stats.shipments ?? 0} ${plural(stats.shipments ?? 0, "shipment")}`
      : "—"
    : stats
      ? `${stats.activeShipments ?? 0} active ${plural(stats.activeShipments ?? 0, "shipment")}`
      : "—";

  const steps = canManage
    ? [
        {
          number: "01",
          title: "Receive",
          description:
            "Log a shipment, add phone types, scan every IMEI.",
          meta: receiveMeta,
          to: "/shipments",
          icon: Truck,
        },
        {
          number: "02",
          title: "Pack",
          description:
            "Employees scan IMEIs into draft orders; review prices and pack.",
          meta: stats?.orders
            ? `${openOrders} open ${plural(openOrders, "order")}`
            : "—",
          to: "/packing",
          icon: PackageCheck,
        },
        {
          number: "03",
          title: "Invoice",
          description:
            "Generate the summary and IMEI manifest, then print or PDF.",
          meta: stats?.orders
            ? `${stats.orders.invoiced} invoiced ${plural(stats.orders.invoiced, "order")}`
            : "—",
          to: "/orders",
          icon: FileCheck2,
        },
      ]
    : [
        {
          number: "01",
          title: "Receive",
          description: "Scan IMEIs into active shipments as stock arrives.",
          meta: receiveMeta,
          to: "/shipments",
          icon: Truck,
        },
        {
          number: "02",
          title: "Pack",
          description:
            "Scan the IMEIs for each draft order — a manager prices and packs it.",
          meta: stats
            ? `${stats.draftOrders ?? 0} draft ${plural(stats.draftOrders ?? 0, "order")}`
            : "—",
          to: "/packing",
          icon: PackageCheck,
        },
        {
          number: "03",
          title: "Search stock",
          description: "Look up IMEIs, models and current stock status.",
          meta: stats
            ? `${formatCount(stats.inStock)} ${plural(stats.inStock, "unit")} in stock`
            : "—",
          to: "/inventory",
          icon: PackageSearch,
        },
      ];

  return (
    <div>
      <PageHeader
        eyebrow="Overview"
        title={canManage ? "Stock, orders and invoices" : "My warehouse workspace"}
        description={
          canManage
            ? "Three steps from pallet to invoice: receive the shipment, scan the IMEIs into each order and price the phones, then invoice it. Everything is stored in your MySQL database."
            : "Receive stock into active shipments, scan all IMEIs for each draft order, and search the current inventory."
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        {statsLoading || !stats ? (
          <>
            <Skeleton className="h-[148px] rounded-3xl" />
            <Skeleton className="h-[148px] rounded-3xl" />
            <Skeleton className="h-[148px] rounded-3xl" />
          </>
        ) : canManage ? (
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
              value={formatCount(stats.sold ?? 0)}
              hint="Scanned into an order"
              icon={ScanLine}
              tone="amber"
            />
            <StatCard
              label="Invoiced value"
              value={formatMoney(stats.invoicedValue ?? 0)}
              hint={`${stats.orders?.invoiced ?? 0} invoiced ${plural(
                stats.orders?.invoiced ?? 0,
                "order",
              )}`}
              icon={Receipt}
            />
          </>
        ) : (
          <>
            <StatCard
              label="Units in stock"
              value={formatCount(stats.inStock)}
              hint="Available for packing"
              icon={Boxes}
              tone="teal"
            />
            <StatCard
              label="Active shipments"
              value={formatCount(stats.activeShipments ?? 0)}
              hint="Open for IMEI intake"
              icon={Truck}
              tone="amber"
            />
            <StatCard
              label="Orders to pack"
              value={formatCount(stats.draftOrders ?? 0)}
              hint="Draft orders waiting in Packing"
              icon={ClipboardList}
            />
          </>
        )}
      </div>

      <section className="mt-8">
        <p className="eyebrow mb-3">Your workflow</p>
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

      {canManage ? (
        <section className="mt-8">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <p className="eyebrow">Pending orders</p>
              <h2 className="mt-1 font-display text-xl font-semibold tracking-tight">
                Needs manager action
              </h2>
            </div>
            <Link
              to="/orders"
              className="text-[14px] font-medium text-primary underline-offset-4 hover:underline"
            >
              All orders
            </Link>
          </div>

          {pendingLoading ? (
            <div className="space-y-2.5">
              {[0, 1, 2].map((index) => (
                <Skeleton key={index} className="h-[74px] rounded-2xl" />
              ))}
            </div>
          ) : pendingCount === 0 ? (
            <p className="rounded-2xl border border-dashed border-border bg-card/60 px-4 py-6 text-[15px] text-muted-foreground">
              Nothing needs manager action right now.
            </p>
          ) : (
            <div className="space-y-6">
              {pendingInvoicing.length > 0 ? (
                <div>
                  <p className="eyebrow mb-2.5">
                    Packed · awaiting invoicing ({pendingInvoicing.length})
                  </p>
                  <ul className="space-y-2.5">
                    {pendingInvoicing.map((order) => (
                      <PendingOrderRow
                        key={order.id}
                        order={order}
                        actionLabel="Review & invoice"
                      />
                    ))}
                  </ul>
                </div>
              ) : null}
              {pendingPackingDrafts.length > 0 ? (
                <div>
                  <p className="eyebrow mb-2.5">
                    Draft · scanning or pricing ({pendingPackingDrafts.length})
                  </p>
                  <ul className="space-y-2.5">
                    {pendingPackingDrafts.map((order) => (
                      <PendingOrderRow
                        key={order.id}
                        order={order}
                        actionLabel="Review order"
                      />
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )}
        </section>
      ) : (
        <div className="mt-8 grid gap-6 md:grid-cols-2">
          <section>
            <div className="mb-3 flex items-center justify-between">
              <p className="eyebrow">Draft orders waiting to pack</p>
              <Link
                to="/packing"
                className="text-[14px] font-medium text-primary underline-offset-4 hover:underline"
              >
                Packing queue
              </Link>
            </div>

            {packingLoading ? (
              <div className="space-y-2.5">
                {[0, 1, 2].map((index) => (
                  <Skeleton key={index} className="h-[74px] rounded-2xl" />
                ))}
              </div>
            ) : employeePendingPacking.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border bg-card/60 px-4 py-6 text-[15px] text-muted-foreground">
                Nothing waiting to pack right now.
              </p>
            ) : (
              <ul className="space-y-2.5">
                {employeePendingPacking.map((order) => (
                  <li key={order.id}>
                    <Link
                      to={`/packing/${order.id}`}
                      className="flex items-center justify-between gap-3 rounded-2xl border border-border/80 bg-card px-4 py-3 transition-all hover:border-primary/30 hover:shadow-[0_18px_36px_-30px_hsl(173_45%_20%)]"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono text-[14px] font-semibold tracking-[0.06em]">
                          {order.orderNumber}
                        </p>
                        <p className="mt-0.5 truncate text-[14px] text-muted-foreground">
                          {order.customerName} · {order.scannedUnits}{" "}
                          {plural(order.scannedUnits, "IMEI")} scanned ·{" "}
                          {order.phoneCount} {plural(order.phoneCount, "phone type")}
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-secondary px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
                        Draft
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <div className="mb-3 flex items-center justify-between">
              <p className="eyebrow">Active shipments</p>
              <Link
                to="/shipments"
                className="text-[14px] font-medium text-primary underline-offset-4 hover:underline"
              >
                All active shipments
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
                No active shipments right now.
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
                          {shipment.supplierName ?? shipmentLabel(shipment.id)}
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
      )}
    </div>
  );
}
