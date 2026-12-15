import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ClipboardList, ChevronRight, FileText } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { NewOrderSheet } from "@/components/orders/NewOrderSheet";
import { StatusChip } from "@/components/StatusChip";
import { EmptyState } from "@/components/EmptyState";
import {
  FilterBar,
  FilterField,
  FilterSearch,
  filterControlClass,
} from "@/components/FilterBar";
import { Pagination } from "@/components/Pagination";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useOrders } from "@/lib/queries";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { formatDateTimeWithTime, formatMoney, plural } from "@/lib/format";
import { cn } from "@/lib/utils";

type OrderSort = "date-desc" | "date-asc" | "number-asc" | "customer-asc";

const SORT_OPTIONS: Array<{ value: OrderSort; label: string }> = [
  { value: "date-desc", label: "Newest first" },
  { value: "date-asc", label: "Oldest first" },
  { value: "number-asc", label: "Order number A–Z" },
  { value: "customer-asc", label: "Customer A–Z" },
];

function sortParams(sort: OrderSort): {
  sortBy: "createdAt" | "orderNumber" | "customer";
  sortDir: "asc" | "desc";
} {
  switch (sort) {
    case "date-asc":
      return { sortBy: "createdAt", sortDir: "asc" };
    case "number-asc":
      return { sortBy: "orderNumber", sortDir: "asc" };
    case "customer-asc":
      return { sortBy: "customer", sortDir: "asc" };
    default:
      return { sortBy: "createdAt", sortDir: "desc" };
  }
}

export default function Orders() {
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [status, setStatus] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState<OrderSort>("date-desc");
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [q, status, dateFrom, dateTo, sort]);

  const { sortBy, sortDir } = sortParams(sort);
  const { data, isLoading, isError, isFetching } = useOrders({
    q,
    status,
    dateFrom,
    dateTo,
    page,
    sortBy,
    sortDir,
  });

  const hasFilters = Boolean(
    search || status || dateFrom || dateTo || sort !== "date-desc",
  );
  const orders = data?.items ?? [];

  const clearFilters = () => {
    setSearch("");
    setStatus("");
    setDateFrom("");
    setDateTo("");
    setSort("date-desc");
  };

  return (
    <div>
      <PageHeader
        eyebrow="Sales · Order management"
        title="Orders"
        description="Create an order for a customer, let employees scan the IMEIs in, then review the phones, set their selling prices, pack and invoice."
        actions={<NewOrderSheet />}
      />

      <FilterBar hasFilters={hasFilters} onClear={clearFilters}>
        <FilterSearch
          value={search}
          onChange={setSearch}
          placeholder="Search order no., invoice no. or customer"
          ariaLabel="Search orders"
          className="min-w-[240px] flex-1"
        />
        <FilterField label="Status" className="lg:w-44">
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            aria-label="Filter by order status"
            className={filterControlClass}
          >
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="packed">Packed</option>
            <option value="invoiced">Invoiced</option>
          </select>
        </FilterField>
        <FilterField label="From" className="lg:w-40">
          <input
            type="date"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(event) => setDateFrom(event.target.value)}
            aria-label="Order date from"
            className={filterControlClass}
          />
        </FilterField>
        <FilterField label="To" className="lg:w-40">
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(event) => setDateTo(event.target.value)}
            aria-label="Order date to"
            className={filterControlClass}
          />
        </FilterField>
        <FilterField label="Sort" className="lg:w-52">
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as OrderSort)}
            aria-label="Sort orders"
            className={filterControlClass}
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>
      </FilterBar>

      {isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-[104px] rounded-3xl" />
          ))}
        </div>
      ) : isError || !data ? (
        <div className="panel p-6 text-sm text-destructive">
          Orders could not be loaded. Make sure the local API is running.
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={hasFilters ? "No orders match those filters" : "No orders yet"}
          description={
            hasFilters
              ? "Try a different search term, status or date range."
              : "Create an order for a customer; employees scan the IMEIs in, then you review and price the phones."
          }
          action={!hasFilters ? <NewOrderSheet /> : undefined}
        />
      ) : (
        <>
          <ul
            className={cn(
              "space-y-3 transition-opacity",
              isFetching && "opacity-70",
            )}
          >
            {orders.map((order) => (
              <li key={order.id} className="panel p-4 sm:p-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  <Link
                    to={`/orders/${order.id}`}
                    className="group min-w-0 flex-1"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[14px] font-semibold tracking-[0.06em]">
                        {order.orderNumber}
                      </span>
                      <StatusChip status={order.status} />
                      {order.invoiceNumber ? (
                        <span className="rounded-full border border-border/80 bg-secondary/60 px-2.5 py-0.5 font-mono text-[12px] tracking-[0.04em] text-muted-foreground">
                          {order.invoiceNumber}
                        </span>
                      ) : null}
                    </div>
                    <h2 className="mt-1.5 truncate font-display text-lg font-semibold tracking-tight group-hover:text-primary">
                      {order.customerName}
                    </h2>
                    <p className="mt-1 font-mono text-[12px] uppercase tracking-[0.08em] text-muted-foreground">
                      {formatDateTimeWithTime(order.createdAt)} ·{" "}
                      {order.imeiCount === 0
                        ? "No IMEIs scanned yet"
                        : `${order.imeiCount} scanned ${plural(order.imeiCount, "unit")} · ${order.phoneCount} ${plural(order.phoneCount, "phone type")} · ${order.pricedCount} priced`}
                      {order.status !== "draft" ? ` · ${formatMoney(order.total)}` : ""}
                    </p>
                  </Link>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {order.status === "invoiced" ? (
                      <Button
                        asChild
                        variant="outline"
                        className="h-11 rounded-2xl border-border bg-card px-4"
                      >
                        <Link to={`/orders/${order.id}/invoice`}>
                          <FileText className="mr-1.5 h-4 w-4" />
                          View invoice
                          <ChevronRight className="ml-1 h-4 w-4" />
                        </Link>
                      </Button>
                    ) : null}
                    <Button
                      asChild
                      className="h-11 rounded-2xl px-4"
                      variant={order.status === "packed" ? "default" : "outline"}
                    >
                      <Link to={`/orders/${order.id}`}>
                        {order.status === "packed"
                          ? "Review & invoice"
                          : order.status === "invoiced"
                            ? "View order"
                            : "Review order"}
                        <ChevronRight className="ml-1 h-4 w-4" />
                      </Link>
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}
