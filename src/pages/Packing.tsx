import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  ClipboardList,
  PackageCheck,
  PackageSearch,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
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
import { useAuth } from "@/lib/auth";
import { usePackingOrders } from "@/lib/queries";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { formatDateTimeWithTime, plural } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { OrderFilters } from "@/lib/queries";

type PackingSort = "date-asc" | "date-desc" | "number-asc" | "customer-asc";

const SORT_OPTIONS: Array<{ value: PackingSort; label: string }> = [
  { value: "date-asc", label: "Oldest first" },
  { value: "date-desc", label: "Newest first" },
  { value: "number-asc", label: "Order number A–Z" },
  { value: "customer-asc", label: "Customer A–Z" },
];

function sortParams(sort: PackingSort): {
  sortBy: "createdAt" | "orderNumber" | "customer";
  sortDir: "asc" | "desc";
} {
  switch (sort) {
    case "date-desc":
      return { sortBy: "createdAt", sortDir: "desc" };
    case "number-asc":
      return { sortBy: "orderNumber", sortDir: "asc" };
    case "customer-asc":
      return { sortBy: "customer", sortDir: "asc" };
    default:
      return { sortBy: "createdAt", sortDir: "asc" };
  }
}

export default function Packing() {
  const { canManage } = useAuth();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState<PackingSort>("date-asc");
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [q, dateFrom, dateTo, sort]);

  const { sortBy, sortDir } = sortParams(sort);
  const filters: OrderFilters = {
    q,
    dateFrom,
    dateTo,
    page,
    sortBy,
    sortDir,
  };
  const { data, isLoading, isError, isFetching } = usePackingOrders(filters);

  const hasFilters = Boolean(
    search || dateFrom || dateTo || sort !== "date-asc",
  );
  const orders = data?.items ?? [];

  const clearFilters = () => {
    setSearch("");
    setDateFrom("");
    setDateTo("");
    setSort("date-asc");
  };

  return (
    <div>
      <PageHeader
        eyebrow="Fulfillment · Packing queue"
        title="Packing"
        description="Draft orders waiting to be packed. Open an order, scan the requested IMEIs, then mark it packed once every unit is assigned."
        actions={
          canManage ? (
            <Button asChild variant="outline" className="h-11 rounded-2xl border-border bg-card px-4">
              <Link to="/orders">
                <ClipboardList className="mr-1.5 h-4 w-4" />
                Manage orders
              </Link>
            </Button>
          ) : undefined
        }
      />

      <FilterBar hasFilters={hasFilters} onClear={clearFilters}>
        <FilterSearch
          value={search}
          onChange={setSearch}
          placeholder="Search order no. or customer"
          ariaLabel="Search packing queue"
          className="min-w-[240px] flex-1"
        />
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
            onChange={(event) => setSort(event.target.value as PackingSort)}
            aria-label="Sort packing queue"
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
          The packing queue could not be loaded. Make sure the local API is running.
        </div>
      ) : orders.length === 0 ? (
        <EmptyState
          icon={PackageCheck}
          title={hasFilters ? "No orders match those filters" : "Nothing to pack right now"}
          description={
            hasFilters
              ? "Try a different search term or date range."
              : "Orders created by an admin or manager will appear here while they are waiting to be packed."
          }
        />
      ) : (
        <>
          <ul
            className={cn(
              "space-y-3 transition-opacity",
              isFetching && "opacity-70",
            )}
          >
            {orders.map((order) => {
              const progress =
                order.plannedUnits > 0
                  ? Math.min(
                      100,
                      Math.round((order.assignedUnits / order.plannedUnits) * 100),
                    )
                  : 0;
              return (
                <li key={order.id} className="panel p-4 sm:p-5">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                    <Link
                      to={`/packing/${order.id}`}
                      className="group min-w-0 flex-1"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-[14px] font-semibold tracking-[0.06em]">
                          {order.orderNumber}
                        </span>
                        <span className="rounded-full bg-secondary/70 px-2.5 py-0.5 font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
                          Draft
                        </span>
                        {order.isFullyPacked ? (
                          <span className="rounded-full bg-[hsl(168_55%_92%)] px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[hsl(173_60%_20%)]">
                            Ready to pack
                          </span>
                        ) : null}
                      </div>
                      <h2 className="mt-1.5 truncate font-display text-lg font-semibold tracking-tight group-hover:text-primary">
                        {order.customerName}
                      </h2>
                      <p className="mt-1 font-mono text-[12px] uppercase tracking-[0.08em] text-muted-foreground">
                        {formatDateTimeWithTime(order.createdAt)} ·{" "}
                        {order.assignedUnits} of {order.plannedUnits} requested{" "}
                        {plural(order.plannedUnits, "unit")} scanned
                      </p>
                      <div className="mt-2.5 h-1.5 w-full max-w-[320px] overflow-hidden rounded-full bg-border/70">
                        <div
                          className="h-full rounded-full bg-primary transition-[width]"
                          style={{ width: `${progress}%` }}
                        />
                      </div>
                    </Link>

                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        asChild
                        className="h-11 rounded-2xl px-4"
                        variant={order.isFullyPacked ? "default" : "outline"}
                      >
                        <Link to={`/packing/${order.id}`}>
                          <PackageSearch className="mr-1.5 h-4 w-4" />
                          {order.plannedUnits === 0 ? "View order" : "Open packing"}
                          <ArrowRight className="ml-1 h-4 w-4" />
                        </Link>
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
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
