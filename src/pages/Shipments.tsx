import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Boxes, ChevronRight, Truck } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { NewShipmentSheet } from "@/components/shipments/NewShipmentSheet";
import { StatusChip } from "@/components/StatusChip";
import { EmptyState } from "@/components/EmptyState";
import {
  FilterBar,
  FilterField,
  FilterSearch,
  filterControlClass,
} from "@/components/FilterBar";
import { Pagination } from "@/components/Pagination";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth";
import { useShipments } from "@/lib/queries";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { formatDateOnly, plural, shipmentLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

type ShipmentSort = "date-desc" | "date-asc" | "supplier-asc" | "supplier-desc";
type ShipmentTab = "active" | "completed";

const SORT_OPTIONS: Array<{ value: ShipmentSort; label: string }> = [
  { value: "date-desc", label: "Newest first" },
  { value: "date-asc", label: "Oldest first" },
  { value: "supplier-asc", label: "Supplier A–Z" },
  { value: "supplier-desc", label: "Supplier Z–A" },
];

function sortParams(sort: ShipmentSort): {
  sortBy: "shipmentDate" | "supplier";
  sortDir: "asc" | "desc";
} {
  switch (sort) {
    case "date-asc":
      return { sortBy: "shipmentDate", sortDir: "asc" };
    case "supplier-asc":
      return { sortBy: "supplier", sortDir: "asc" };
    case "supplier-desc":
      return { sortBy: "supplier", sortDir: "desc" };
    default:
      return { sortBy: "shipmentDate", sortDir: "desc" };
  }
}

export default function Shipments() {
  const { canManage } = useAuth();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState<ShipmentSort>("date-desc");
  const [statusTab, setStatusTab] = useState<ShipmentTab>("active");
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [q, dateFrom, dateTo, sort, statusTab]);

  const { sortBy, sortDir } = sortParams(sort);
  const { data, isLoading, isError, isFetching } = useShipments({
    q,
    dateFrom,
    dateTo,
    status: canManage ? statusTab : "active",
    page,
    sortBy,
    sortDir,
  });

  const sortOptions = canManage
    ? SORT_OPTIONS
    : SORT_OPTIONS.filter(
        (option) => option.value !== "supplier-asc" && option.value !== "supplier-desc",
      );

  const hasFilters = Boolean(search || dateFrom || dateTo || sort !== "date-desc");
  const shipments = data?.items ?? [];

  const clearFilters = () => {
    setSearch("");
    setDateFrom("");
    setDateTo("");
    setSort("date-desc");
  };

  return (
    <div>
      <PageHeader
        eyebrow={canManage ? "Phase 1 · Receive stock" : "Stock intake · Active only"}
        title={canManage ? "Shipments" : "Active Shipments"}
        description={
          canManage
            ? "Every delivery from a supplier. Open a shipment to add phone models and scan IMEIs into inventory, then mark it completed when every unit is scanned."
            : "Active shipments open for IMEI intake. Open a shipment, pick a phone model and scan each unit's IMEI."
        }
        actions={canManage ? <NewShipmentSheet /> : undefined}
      />

      {canManage ? (
        <div
          role="group"
          aria-label="Shipment status"
          className="mb-4 inline-flex rounded-2xl border border-border/80 bg-card p-1"
        >
          {(
            [
              { value: "active", label: "Active" },
              { value: "completed", label: "Completed" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.value}
              type="button"
              aria-pressed={statusTab === tab.value}
              onClick={() => setStatusTab(tab.value)}
              className={cn(
                "h-10 rounded-xl px-4 text-[14px] font-medium transition-colors",
                statusTab === tab.value
                  ? "bg-primary text-primary-foreground shadow-sm"
                  : "text-muted-foreground hover:bg-secondary hover:text-foreground",
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>
      ) : (
        <p className="mb-4 text-[14px] text-muted-foreground">
          Showing active shipments only — completed shipments are closed for IMEI
          intake.
        </p>
      )}

      <FilterBar hasFilters={hasFilters} onClear={clearFilters}>
        <FilterSearch
          value={search}
          onChange={setSearch}
          placeholder={
            canManage
              ? "Search supplier, notes or SHP number"
              : "Search notes or SHP number"
          }
          ariaLabel="Search shipments"
          className="min-w-[240px] flex-1"
        />
        <FilterField label="From" className="lg:w-44">
          <input
            type="date"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(event) => setDateFrom(event.target.value)}
            aria-label="Shipment date from"
            className={filterControlClass}
          />
        </FilterField>
        <FilterField label="To" className="lg:w-44">
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(event) => setDateTo(event.target.value)}
            aria-label="Shipment date to"
            className={filterControlClass}
          />
        </FilterField>
        <FilterField label="Sort" className="lg:w-48">
          <select
            value={sort}
            onChange={(event) => setSort(event.target.value as ShipmentSort)}
            aria-label="Sort shipments"
            className={filterControlClass}
          >
            {sortOptions.map((option) => (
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
            <Skeleton key={index} className="h-[92px] rounded-3xl" />
          ))}
        </div>
      ) : isError || !data ? (
        <div className="panel p-6 text-sm text-destructive">
          Shipments could not be loaded. Make sure the local API is running.
        </div>
      ) : shipments.length === 0 ? (
        <EmptyState
          icon={Truck}
          title={
            hasFilters
              ? "No shipments match those filters"
              : statusTab === "completed" && canManage
                ? "No completed shipments yet"
                : "No shipments yet"
          }
          description={
            hasFilters
              ? "Try a different search term, date range or clear the filters."
              : canManage
                ? statusTab === "completed"
                  ? "Shipments you mark as completed will appear here."
                  : "Create your first shipment to start building the phone catalogue and scanning IMEIs."
                : "No active shipments right now — check back once an admin or manager opens a delivery."
          }
          action={!hasFilters && canManage ? <NewShipmentSheet /> : undefined}
        />
      ) : (
        <>
          <ul
            className={cn(
              "space-y-3 transition-opacity",
              isFetching && "opacity-70",
            )}
          >
            {shipments.map((shipment) => (
              <li key={shipment.id}>
                <Link
                  to={`/shipments/${shipment.id}`}
                  className="panel group flex items-center gap-4 p-4 transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-[0_22px_44px_-30px_hsl(173_45%_20%)] sm:p-5"
                >
                  <span className="hidden h-12 w-12 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary sm:grid">
                    <Boxes className="h-5 w-5" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="eyebrow">
                        {shipmentLabel(shipment.id)} · {formatDateOnly(shipment.shipmentDate)}
                      </p>
                      <StatusChip status={shipment.status} />
                    </div>
                    <h2 className="mt-1 truncate font-display text-lg font-semibold tracking-tight">
                      {shipment.supplierName ?? shipmentLabel(shipment.id)}
                    </h2>
                    <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                      {shipment.modelCount} {plural(shipment.modelCount, "model")} ·{" "}
                      <span className="text-[hsl(168_55%_28%)]">
                        {shipment.inStock} in stock
                      </span>
                      {shipment.sold > 0 ? ` · ${shipment.sold} sold` : ""}
                    </p>
                  </div>

                  <div className="hidden shrink-0 rounded-2xl bg-secondary/70 px-3 py-2 text-right sm:block">
                    <p className="font-mono text-xl font-semibold leading-none tabular-nums">
                      {shipment.totalUnits}
                    </p>
                    <p className="eyebrow mt-1">Units</p>
                  </div>

                  <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
                </Link>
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
