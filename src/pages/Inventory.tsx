import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { PackageSearch } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { StatusChip } from "@/components/StatusChip";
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
import { useAuth } from "@/lib/auth";
import { useInventory, type InventoryStatus } from "@/lib/queries";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { formatDateOnly, formatMoney, shipmentLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function Inventory() {
  const { canManage } = useAuth();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [status, setStatus] = useState<"" | InventoryStatus>("");
  const [modelId, setModelId] = useState("");
  const [shipmentId, setShipmentId] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState>({
    sortBy: "receivedAt",
    sortDir: "desc",
  });

  useEffect(() => {
    setPage(1);
  }, [q, status, modelId, shipmentId, dateFrom, dateTo, sort.sortBy, sort.sortDir]);

  const { data, isLoading, isError, isFetching } = useInventory({
    q,
    status,
    modelId,
    shipmentId,
    dateFrom,
    dateTo,
    page,
    sortBy: sort.sortBy,
    sortDir: sort.sortDir,
  });

  const models = useMemo(() => data?.models ?? [], [data?.models]);

  const groupedModels = useMemo(() => {
    const groups = new Map<string, { label: string; models: typeof models }>();
    for (const model of models) {
      const key = `${model.shipmentId}`;
      const label = model.supplierName
        ? `${model.supplierName} · ${formatDateOnly(model.shipmentDate)}`
        : `${shipmentLabel(model.shipmentId)} · ${formatDateOnly(model.shipmentDate)}`;
      const existing = groups.get(key);
      if (existing) existing.models.push(model);
      else groups.set(key, { label, models: [model] });
    }
    return Array.from(groups.values());
  }, [models]);

  const handleSort = (key: string) =>
    setSort((previous) => toggleSort(previous, key, "desc"));

  const hasFilters = Boolean(
    search || status || modelId || shipmentId || dateFrom || dateTo,
  );

  const clearFilters = () => {
    setSearch("");
    setStatus("");
    setModelId("");
    setShipmentId("");
    setDateFrom("");
    setDateTo("");
  };

  return (
    <div>
      <PageHeader
        eyebrow={canManage ? "Stock ledger" : "Read-only stock search"}
        title={canManage ? "Inventory" : "Inventory Search"}
        description={
          data
            ? `${data.counts.inStock} units in stock · ${data.counts.sold} sold. ${
                canManage
                  ? "Search by IMEI or model, or filter by status, shipment and date range."
                  : "Search by IMEI or model and check current stock status."
              }`
            : "Search every IMEI that has passed through the warehouse."
        }
      />

      <FilterBar hasFilters={hasFilters} onClear={clearFilters}>
        <FilterSearch
          value={search}
          onChange={setSearch}
          placeholder="Search IMEI or model name"
          ariaLabel="Search inventory"
          className="min-w-[240px] flex-1"
        />
        <FilterField label="Status" className="lg:w-40">
          <select
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as "" | InventoryStatus)
            }
            aria-label="Filter by status"
            className={filterControlClass}
          >
            <option value="">All statuses</option>
            <option value="in_stock">In stock</option>
            <option value="sold">Sold</option>
          </select>
        </FilterField>
        <FilterField label="Model" className="lg:w-56">
          <select
            value={modelId}
            onChange={(event) => setModelId(event.target.value)}
            aria-label="Filter by model"
            className={filterControlClass}
          >
            <option value="">All models</option>
            {groupedModels.map((group, index) => (
              <optgroup key={index} label={group.label}>
                {group.models.map((model) => (
                  <option key={model.id} value={String(model.id)}>
                    {model.modelName}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </FilterField>
        <FilterField label="Shipment" className="lg:w-56">
          <select
            value={shipmentId}
            onChange={(event) => setShipmentId(event.target.value)}
            aria-label="Filter by shipment"
            className={filterControlClass}
          >
            <option value="">All shipments</option>
            {(data?.shipments ?? []).map((option) => (
              <option key={option.id} value={String(option.id)}>
                {shipmentLabel(option.id)} · {formatDateOnly(option.shipmentDate)}
                {option.supplierName ? ` · ${option.supplierName}` : ""}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Received from" className="lg:w-40">
          <input
            type="date"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(event) => setDateFrom(event.target.value)}
            aria-label="Received date from"
            className={filterControlClass}
          />
        </FilterField>
        <FilterField label="Received to" className="lg:w-40">
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(event) => setDateTo(event.target.value)}
            aria-label="Received date to"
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
          Inventory could not be loaded. Make sure the local API is running.
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={PackageSearch}
          title="No units match those filters"
          description="Try a different IMEI fragment or model, or clear some filters."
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
              <table className={cn("data-table", canManage ? "min-w-[920px]" : "min-w-[720px]")}>
                <thead>
                  <tr>
                    <SortableHeader
                      label="IMEI"
                      sortKey="imei"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Model"
                      sortKey="modelName"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    {canManage ? (
                      <SortableHeader
                        label="Unit price"
                        sortKey="unitPrice"
                        sortBy={sort.sortBy}
                        sortDir={sort.sortDir}
                        onSort={handleSort}
                        align="right"
                      />
                    ) : null}
                    <SortableHeader
                      label="Status"
                      sortKey="status"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Received"
                      sortKey="receivedAt"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    {canManage ? <th scope="col">Order</th> : null}
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((item) => (
                    <tr key={item.id}>
                      <td className="whitespace-nowrap font-mono text-[14px] tracking-[0.06em] tabular-nums">
                        {item.imei}
                      </td>
                      <td>
                        <p className="font-medium leading-snug">{item.modelName}</p>
                        <p className="mt-0.5 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                          {item.supplierName ? `${item.supplierName} · ` : ""}
                          {shipmentLabel(item.shipmentId)} ·{" "}
                          {formatDateOnly(item.shipmentDate)}
                        </p>
                      </td>
                      {canManage ? (
                        <td className="num whitespace-nowrap">
                          {item.unitPrice !== null ? formatMoney(item.unitPrice) : "—"}
                        </td>
                      ) : null}
                      <td>
                        <StatusChip status={item.status} />
                      </td>
                      <td className="whitespace-nowrap font-mono text-[13px] text-muted-foreground tabular-nums">
                        {formatDateOnly(item.receivedAt.slice(0, 10))}
                      </td>
                      {canManage ? (
                        <td className="whitespace-nowrap">
                          {item.orderId && item.orderNumber ? (
                            <Link
                              to={`/orders/${item.orderId}`}
                              className="font-mono text-[13px] font-medium tracking-[0.06em] text-primary underline-offset-4 hover:underline"
                            >
                              {item.orderNumber}
                            </Link>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </td>
                      ) : null}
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
