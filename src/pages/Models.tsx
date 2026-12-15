import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Smartphone } from "lucide-react";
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
import { useModels, useSuppliers } from "@/lib/queries";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { formatDateOnly, formatMoney, shipmentLabel } from "@/lib/format";
import { cn } from "@/lib/utils";

export default function Models() {
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [supplierId, setSupplierId] = useState("");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState>({
    sortBy: "modelName",
    sortDir: "asc",
  });

  useEffect(() => {
    setPage(1);
  }, [q, supplierId, sort.sortBy, sort.sortDir]);

  const { data, isLoading, isError, isFetching } = useModels({
    q,
    supplierId,
    page,
    sortBy: sort.sortBy,
    sortDir: sort.sortDir,
  });

  const { data: suppliers } = useSuppliers({
    pageSize: 100,
    sortBy: "name",
    sortDir: "asc",
  });

  const handleSort = (key: string) =>
    setSort((previous) => toggleSort(previous, key));

  const hasFilters = Boolean(search || supplierId);

  return (
    <div>
      <PageHeader
        eyebrow="Catalogue"
        title="Phone models"
        description="Every phone model received across all shipments, with live stock counts. Open a shipment to add models or scan IMEIs."
      />

      <FilterBar
        hasFilters={hasFilters}
        onClear={() => {
          setSearch("");
          setSupplierId("");
        }}
      >
        <FilterSearch
          value={search}
          onChange={setSearch}
          placeholder="Search models by name"
          ariaLabel="Search models"
          className="min-w-[240px] flex-1"
        />
        <FilterField label="Supplier" className="lg:w-64">
          <select
            value={supplierId}
            onChange={(event) => setSupplierId(event.target.value)}
            aria-label="Filter by supplier"
            className={filterControlClass}
          >
            <option value="">All suppliers</option>
            {(suppliers?.items ?? []).map((supplier) => (
              <option key={supplier.id} value={String(supplier.id)}>
                {supplier.name}
              </option>
            ))}
          </select>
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
          Phone models could not be loaded. Make sure the local API is running.
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Smartphone}
          title={q || supplierId ? "No models match those filters" : "No models yet"}
          description={
            q || supplierId
              ? "Try a different search term or clear the supplier filter."
              : "Add a phone model inside a shipment to start building the catalogue."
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
                      label="Model"
                      sortKey="modelName"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <th scope="col">Supplier</th>
                    <SortableHeader
                      label="Shipment"
                      sortKey="shipmentDate"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Unit price"
                      sortKey="unitPrice"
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
                      label="Sold"
                      sortKey="sold"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                      align="right"
                    />
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((model) => (
                    <tr key={model.id}>
                      <td>
                        <Link
                          to={`/shipments/${model.shipmentId}`}
                          className="font-medium leading-snug text-foreground underline-offset-4 hover:text-primary hover:underline"
                        >
                          {model.modelName}
                        </Link>
                      </td>
                      <td>{model.supplierName ?? "—"}</td>
                      <td className="whitespace-nowrap">
                        <Link
                          to={`/shipments/${model.shipmentId}`}
                          className="font-mono text-[13px] tracking-[0.06em] text-primary underline-offset-4 hover:underline"
                        >
                          {shipmentLabel(model.shipmentId)}
                        </Link>
                        <span className="ml-2 font-mono text-[13px] text-muted-foreground tabular-nums">
                          {formatDateOnly(model.shipmentDate)}
                        </span>
                      </td>
                      <td className="num whitespace-nowrap font-semibold">
                        {formatMoney(model.unitPrice)}
                      </td>
                      <td className="num whitespace-nowrap">{model.inStock}</td>
                      <td className="num whitespace-nowrap">{model.sold}</td>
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
