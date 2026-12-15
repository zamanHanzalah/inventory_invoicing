import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Receipt } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import {
  FilterBar,
  FilterField,
  FilterSearch,
  filterControlClass,
} from "@/components/FilterBar";
import { Pagination } from "@/components/Pagination";
import {
  SortableHeader,
  toggleSort,
  type SortState,
} from "@/components/SortableHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { useInvoices } from "@/lib/queries";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { formatDateTimeWithTime, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function Invoices() {
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState>({
    sortBy: "createdAt",
    sortDir: "desc",
  });

  useEffect(() => {
    setPage(1);
  }, [q, dateFrom, dateTo, sort.sortBy, sort.sortDir]);

  const { data, isLoading, isError, isFetching } = useInvoices({
    q,
    dateFrom,
    dateTo,
    page,
    sortBy: sort.sortBy,
    sortDir: sort.sortDir,
  });

  const handleSort = (key: string) =>
    setSort((previous) => toggleSort(previous, key, "desc"));

  const hasFilters = Boolean(search || dateFrom || dateTo);

  return (
    <div>
      <PageHeader
        eyebrow="Billing"
        title="Invoices"
        description="Immutable invoice register. Each invoice number is generated once and cannot be changed after the fact."
      />

      <FilterBar
        hasFilters={hasFilters}
        onClear={() => {
          setSearch("");
          setDateFrom("");
          setDateTo("");
        }}
      >
        <FilterSearch
          value={search}
          onChange={setSearch}
          placeholder="Search invoice no., order no. or customer"
          ariaLabel="Search invoices"
          className="min-w-[260px] flex-1"
        />
        <FilterField label="From" className="lg:w-44">
          <input
            type="date"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(event) => setDateFrom(event.target.value)}
            aria-label="Invoice date from"
            className={filterControlClass}
          />
        </FilterField>
        <FilterField label="To" className="lg:w-44">
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(event) => setDateTo(event.target.value)}
            aria-label="Invoice date to"
            className={filterControlClass}
          />
        </FilterField>
      </FilterBar>

      {isLoading ? (
        <div className="space-y-2.5">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-16 rounded-2xl" />
          ))}
        </div>
      ) : isError || !data ? (
        <div className="panel p-6 text-sm text-destructive">
          Invoices could not be loaded. Make sure the local API is running.
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title={hasFilters ? "No invoices match those filters" : "No invoices yet"}
          description={
            hasFilters
              ? "Try a different search term or date range."
              : "Pack an order and generate its invoice — it will show up here."
          }
        />
      ) : (
        <>
          <div
            className={cn(
              "panel overflow-hidden transition-opacity",
              isFetching && "opacity-70",
            )}
          >
            <div className="overflow-x-auto">
              <table className="data-table min-w-[920px]">
                <thead>
                  <tr>
                    <SortableHeader
                      label="Invoice no."
                      sortKey="invoiceNumber"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Order no."
                      sortKey="orderNumber"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <th scope="col">Customer</th>
                    <SortableHeader
                      label="Units"
                      sortKey="totalUnits"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <SortableHeader
                      label="Grand total"
                      sortKey="grandTotal"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <SortableHeader
                      label="Issued"
                      sortKey="createdAt"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <th scope="col">Issued by</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((invoice) => (
                    <tr key={invoice.id}>
                      <td className="whitespace-nowrap">
                        <Link
                          to={`/orders/${invoice.orderId}/invoice`}
                          className="font-mono text-[13px] font-semibold tracking-[0.06em] text-primary underline-offset-4 hover:underline"
                        >
                          {invoice.invoiceNumber}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap">
                        <Link
                          to={`/orders/${invoice.orderId}`}
                          className="font-mono text-[13px] tracking-[0.06em] underline-offset-4 hover:text-primary hover:underline"
                        >
                          {invoice.orderNumber}
                        </Link>
                      </td>
                      <td className="font-medium">{invoice.customerName}</td>
                      <td className="num whitespace-nowrap">{invoice.totalUnits}</td>
                      <td className="num whitespace-nowrap font-semibold">
                        {formatMoney(invoice.grandTotal)}
                      </td>
                      <td className="whitespace-nowrap font-mono text-[13px] text-muted-foreground tabular-nums">
                        {formatDateTimeWithTime(invoice.createdAt)}
                      </td>
                      <td>{invoice.createdByUsername ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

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
