import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { PackageSearch, Search, X } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { StatusChip } from "@/components/StatusChip";
import { EmptyState } from "@/components/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useInventory, useModels, type InventoryStatus } from "@/lib/queries";
import { formatDateOnly, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS_OPTIONS: Array<{ value: "" | InventoryStatus; label: string }> = [
  { value: "", label: "All" },
  { value: "in_stock", label: "In stock" },
  { value: "sold", label: "Sold" },
];

export default function Inventory() {
  const [searchParams, setSearchParams] = useSearchParams();
  const q = searchParams.get("q") ?? "";
  const status = (searchParams.get("status") ?? "") as "" | InventoryStatus;
  const modelId = searchParams.get("modelId") ?? "";
  const page = Math.max(1, Number(searchParams.get("page") ?? "1") || 1);

  const [query, setQuery] = useState(q);

  const updateParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace: true });
  };

  // Keep the input in sync when the URL changes (Clear, back button, links).
  useEffect(() => {
    setQuery(q);
  }, [q]);

  // Debounce typing into the URL.
  useEffect(() => {
    const handle = window.setTimeout(() => {
      const trimmed = query.trim();
      if (trimmed !== q) updateParams({ q: trimmed, page: null });
    }, 250);
    return () => window.clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, q]);

  const filters = { q, status, modelId, page };
  const { data, isLoading, isError, isFetching } = useInventory(filters);
  const { data: models } = useModels();

  const groupedModels = useMemo(() => {
    const groups = new Map<string, { label: string; models: typeof models }>();
    for (const model of models ?? []) {
      const key = `${model.shipmentId}`;
      const label = `${model.supplierName} · ${formatDateOnly(model.shipmentDate)}`;
      const existing = groups.get(key);
      if (existing) existing.models!.push(model);
      else groups.set(key, { label, models: [model] });
    }
    return Array.from(groups.values());
  }, [models]);

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const firstRow = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const lastRow = data ? Math.min(data.total, data.page * data.pageSize) : 0;
  const hasFilters = Boolean(q || status || modelId);

  return (
    <div>
      <PageHeader
        eyebrow="Stock ledger"
        title="Inventory"
        description={
          data
            ? `${data.counts.inStock} units in stock · ${data.counts.sold} sold. Search by IMEI or model, or filter by status.`
            : "Search every IMEI that has passed through the warehouse."
        }
      />

      {/* Filters */}
      <div className="panel mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto_220px]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search IMEI or model name"
              autoComplete="off"
              spellCheck={false}
              aria-label="Search inventory"
              className="h-12 rounded-2xl border-border bg-card pl-10 pr-4"
            />
          </div>

          <div className="flex rounded-2xl border border-border bg-secondary/50 p-1">
            {STATUS_OPTIONS.map((option) => (
              <button
                key={option.value || "all"}
                type="button"
                onClick={() =>
                  updateParams({ status: option.value || null, page: null })
                }
                className={cn(
                  "flex-1 rounded-xl px-4 py-2 text-[13px] font-medium transition-colors md:flex-none",
                  status === option.value
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {option.label}
              </button>
            ))}
          </div>

          <select
            value={modelId}
            onChange={(event) =>
              updateParams({ modelId: event.target.value || null, page: null })
            }
            aria-label="Filter by model"
            className="h-12 w-full rounded-2xl border border-border bg-card px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          >
            <option value="">All models</option>
            {groupedModels.map((group, index) => (
              <optgroup key={index} label={group.label}>
                {(group.models ?? []).map((model) => (
                  <option key={model.id} value={String(model.id)}>
                    {model.modelName}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        {hasFilters ? (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setSearchParams(new URLSearchParams(), { replace: true });
            }}
            className="mt-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-destructive"
          >
            <X className="h-3.5 w-3.5" />
            Clear filters
          </button>
        ) : null}
      </div>

      {isLoading ? (
        <div className="space-y-2.5">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-16 rounded-2xl" />
          ))}
        </div>
      ) : isError || !data ? (
        <div className="panel p-6 text-sm text-destructive">
          Inventory could not be loaded. Make sure the local API is running.
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={PackageSearch}
          title="No units match those filters"
          description="Try a different IMEI fragment, clear the status filter, or pick another model."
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
              <table className="w-full min-w-[760px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-border/80 bg-secondary/40">
                    <th className="px-4 py-3 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                      IMEI
                    </th>
                    <th className="px-4 py-3 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                      Model
                    </th>
                    <th className="px-4 py-3 text-right font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                      Unit price
                    </th>
                    <th className="px-4 py-3 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                      Status
                    </th>
                    <th className="px-4 py-3 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                      Received
                    </th>
                    <th className="px-4 py-3 font-mono text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">
                      Order
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => (
                    <tr
                      key={item.id}
                      className="border-b border-border/60 last:border-0 hover:bg-secondary/25"
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[13px] tracking-[0.06em]">
                        {item.imei}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium leading-snug">{item.modelName}</p>
                        <p className="mt-0.5 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                          {item.supplierName}
                        </p>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-mono text-[13px]">
                        {formatMoney(item.unitPrice)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusChip status={item.status} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[12px] text-muted-foreground">
                        {formatDateOnly(item.receivedAt.slice(0, 10))}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {item.orderId && item.orderNumber ? (
                          <Link
                            to={`/orders/${item.orderId}`}
                            className="font-mono text-[12px] font-medium tracking-[0.06em] text-primary underline-offset-4 hover:underline"
                          >
                            {item.orderNumber}
                          </Link>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-4 flex flex-col items-center justify-between gap-3 sm:flex-row">
            <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
              Showing {firstRow}–{lastRow} of {data.total}
            </p>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={page <= 1}
                onClick={() => updateParams({ page: String(page - 1) })}
                className="h-10 rounded-2xl border-border bg-card px-4"
              >
                Previous
              </Button>
              <span className="font-mono text-[12px] text-muted-foreground">
                Page {page} / {totalPages}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={page >= totalPages}
                onClick={() => updateParams({ page: String(page + 1) })}
                className="h-10 rounded-2xl border-border bg-card px-4"
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
