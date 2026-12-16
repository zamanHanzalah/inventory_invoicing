import { useEffect, useState } from "react";
import {
  BarChart3,
  Coins,
  PackageOpen,
  Percent,
  Receipt,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { StatCard } from "@/components/StatCard";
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
import {
  useReportByPhoneType,
  useReportSummary,
  type ReportRow,
} from "@/lib/queries";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { formatMoney, plural } from "@/lib/format";
import { cn } from "@/lib/utils";

function formatPercent(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return `${value.toFixed(1)}%`;
}

function ProfitText({ value }: { value: number }) {
  return (
    <span
      className={cn(
        "font-mono tabular-nums",
        value >= 0 ? "text-[hsl(168_55%_28%)]" : "text-destructive",
      )}
    >
      {formatMoney(value)}
    </span>
  );
}

function PerformerList({
  title,
  rows,
  metric,
  emptyLabel,
}: {
  title: string;
  rows: ReportRow[];
  metric: (row: ReportRow) => string;
  emptyLabel: string;
}) {
  return (
    <section className="panel p-5">
      <p className="eyebrow mb-3">{title}</p>
      {rows.length === 0 ? (
        <p className="text-[14px] text-muted-foreground">{emptyLabel}</p>
      ) : (
        <ol className="space-y-2">
          {rows.map((row, index) => (
            <li
              key={row.id}
              className="flex items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card px-3.5 py-2.5"
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-secondary font-mono text-[11px] font-semibold text-primary">
                  {index + 1}
                </span>
                <span className="truncate text-[14px] font-medium">
                  {row.modelName}
                </span>
              </span>
              <span className="shrink-0 font-mono text-[13px] tabular-nums">
                {metric(row)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default function Reports() {
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState>({
    sortBy: "profit",
    sortDir: "desc",
  });

  useEffect(() => {
    setPage(1);
  }, [q, dateFrom, dateTo, sort.sortBy, sort.sortDir]);

  const filters = {
    q,
    dateFrom,
    dateTo,
  };

  const { data, isLoading, isError, isFetching } = useReportByPhoneType({
    ...filters,
    page,
    sortBy: sort.sortBy,
    sortDir: sort.sortDir,
  });
  const { data: summary, isLoading: summaryLoading } = useReportSummary(filters);

  const handleSort = (key: string) =>
    setSort((previous) => toggleSort(previous, key, "desc"));

  const hasFilters = Boolean(search || dateFrom || dateTo);

  return (
    <div>
      <PageHeader
        eyebrow="Sales · Insights"
        title="Reports"
        description="Revenue, cost and profit per phone type from invoiced orders, plus the value of stock on hand."
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {summaryLoading || !summary ? (
          <>
            {[0, 1, 2, 3].map((index) => (
              <Skeleton key={index} className="h-[148px] rounded-3xl" />
            ))}
          </>
        ) : (
          <>
            <StatCard
              label="Invoiced revenue"
              value={formatMoney(summary.revenue)}
              hint={`${summary.unitsSold} ${plural(summary.unitsSold, "unit")} sold`}
              icon={Receipt}
              tone="teal"
            />
            <StatCard
              label="Cost of sold units"
              value={formatMoney(summary.cost)}
              hint="From each sold unit's cost snapshot"
              icon={Coins}
              tone="amber"
            />
            <StatCard
              label="Gross profit"
              value={formatMoney(summary.profit)}
              hint="Revenue minus cost of sold units"
              icon={TrendingUp}
            />
            <StatCard
              label="Gross margin"
              value={formatPercent(summary.margin)}
              hint="Profit as a share of revenue"
              icon={Percent}
            />
          </>
        )}
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-border/80 bg-card px-4 py-3">
          <p className="eyebrow">Units in stock</p>
          <p className="mt-1 font-mono text-2xl font-semibold leading-none tabular-nums">
            {summary?.inStock ?? 0}
          </p>
        </div>
        <div className="rounded-2xl border border-border/80 bg-card px-4 py-3">
          <p className="eyebrow">Stock value at cost</p>
          <p className="mt-1 font-mono text-2xl font-semibold leading-none tabular-nums">
            {formatMoney(summary?.stockValue ?? 0)}
          </p>
        </div>
        <div className="rounded-2xl border border-border/80 bg-card px-4 py-3">
          <p className="eyebrow">Phone types sold</p>
          <p className="mt-1 font-mono text-2xl font-semibold leading-none tabular-nums">
            {summary?.topByMargin.length ? summary.topByMargin.length : 0}
          </p>
        </div>
      </div>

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
          placeholder="Search phone type"
          ariaLabel="Search phone types"
          className="min-w-[240px] flex-1"
        />
        <FilterField label="From" className="lg:w-44">
          <input
            type="date"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(event) => setDateFrom(event.target.value)}
            aria-label="Invoiced date from"
            className={filterControlClass}
          />
        </FilterField>
        <FilterField label="To" className="lg:w-44">
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(event) => setDateTo(event.target.value)}
            aria-label="Invoiced date to"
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
          Reports could not be loaded. Make sure the local API is running.
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={BarChart3}
          title={
            hasFilters
              ? "No phone types match those filters"
              : "No sales or stock to report yet"
          }
          description={
            hasFilters
              ? "Try a different search term or date range."
              : "Add phone types with a cost, scan IMEIs and invoice an order — revenue, cost and profit will appear here."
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
              <table className="data-table min-w-[980px]">
                <thead>
                  <tr>
                    <SortableHeader
                      label="Phone type"
                      sortKey="modelName"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Sold"
                      sortKey="sold"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <SortableHeader
                      label="Revenue"
                      sortKey="revenue"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <SortableHeader
                      label="Cost"
                      sortKey="cost"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <SortableHeader
                      label="Profit"
                      sortKey="profit"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <SortableHeader
                      label="Margin"
                      sortKey="margin"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <SortableHeader
                      label="In stock"
                      sortKey="inStock"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                    <SortableHeader
                      label="Stock value"
                      sortKey="stockValue"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row) => (
                    <tr key={row.id}>
                      <td className="font-medium">{row.modelName}</td>
                      <td className="num whitespace-nowrap">{row.unitsSold}</td>
                      <td className="num whitespace-nowrap">
                        {formatMoney(row.revenue)}
                      </td>
                      <td className="num whitespace-nowrap">
                        {row.unitsSold === 0 ? "—" : formatMoney(row.cost)}
                      </td>
                      <td className="num whitespace-nowrap">
                        {row.unitsSold === 0 ? (
                          "—"
                        ) : (
                          <ProfitText value={row.profit} />
                        )}
                      </td>
                      <td className="num whitespace-nowrap">
                        {formatPercent(row.margin)}
                      </td>
                      <td className="num whitespace-nowrap">{row.inStock}</td>
                      <td className="num whitespace-nowrap">
                        {formatMoney(row.stockValue)}
                      </td>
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

      <div className="mt-8 grid gap-4 md:grid-cols-3">
        <PerformerList
          title="Best margin"
          rows={summary?.topByMargin ?? []}
          metric={(row) => formatPercent(row.margin)}
          emptyLabel="Margin appears once a phone type is invoiced."
        />
        <PerformerList
          title="Highest profit"
          rows={summary?.topByProfit ?? []}
          metric={(row) => formatMoney(row.profit)}
          emptyLabel="Profit appears once a phone type is invoiced."
        />
        <PerformerList
          title="Lowest margin"
          rows={summary?.bottomByMargin ?? []}
          metric={(row) => formatPercent(row.margin)}
          emptyLabel="Nothing to rank yet."
        />
      </div>

      {summary && summary.unitsSold > 0 ? (
        <p className="mt-4 flex items-center gap-2 text-[13px] text-muted-foreground">
          {summary.profit >= 0 ? (
            <TrendingUp className="h-4 w-4 text-[hsl(168_55%_28%)]" />
          ) : (
            <TrendingDown className="h-4 w-4 text-destructive" />
          )}
          Realized figures cover invoiced orders
          {dateFrom || dateTo ? " in the selected date range" : ""}; stock columns
          are current as of now.
          <PackageOpen className="ml-1 h-4 w-4" />
        </p>
      ) : null}
    </div>
  );
}
