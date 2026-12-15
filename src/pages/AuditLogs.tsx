import { useEffect, useState } from "react";
import { ScrollText } from "lucide-react";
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
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuditLogs, type AuditLogRow } from "@/lib/queries";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { formatDateTimeWithTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const ACTION_OPTIONS = [
  "login",
  "login_failed",
  "login_rate_limited",
  "logout",
  "permission_denied",
  "customer.create",
  "customer.update",
  "customer.delete",
  "supplier.create",
  "supplier.update",
  "supplier.delete",
  "shipment.create",
  "model.create",
  "model.delete",
  "inventory.intake",
  "inventory.intake_rejected",
  "inventory.status_change",
  "order.create",
  "order.scan_batch",
  "order.pack",
  "order.invoice",
  "user.create",
  "user.update",
  "user.role_change",
  "user.password_reset",
  "user.password_change",
];

const ENTITY_OPTIONS = [
  "auth",
  "user",
  "customer",
  "supplier",
  "shipment",
  "phone_model",
  "inventory_item",
  "order",
  "endpoint",
];

function prettyDetails(details: string | null): string {
  if (!details) return "No additional details.";
  try {
    return JSON.stringify(JSON.parse(details), null, 2);
  } catch {
    return details;
  }
}

export default function AuditLogs() {
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState>({
    sortBy: "createdAt",
    sortDir: "desc",
  });
  const [selected, setSelected] = useState<AuditLogRow | null>(null);

  useEffect(() => {
    setPage(1);
  }, [q, action, entityType, dateFrom, dateTo, sort.sortBy, sort.sortDir]);

  const { data, isLoading, isError, isFetching } = useAuditLogs({
    q,
    action,
    entityType,
    dateFrom,
    dateTo,
    page,
    sortBy: sort.sortBy,
    sortDir: sort.sortDir,
  });

  const handleSort = (key: string) =>
    setSort((previous) => toggleSort(previous, key, "desc"));

  const hasFilters = Boolean(
    search || action || entityType || dateFrom || dateTo,
  );

  const clearFilters = () => {
    setSearch("");
    setAction("");
    setEntityType("");
    setDateFrom("");
    setDateTo("");
  };

  return (
    <div>
      <PageHeader
        eyebrow="Security"
        title="Audit log"
        description="Append-only record of sign-ins, permission denials, stock changes, order actions and account management. Entries cannot be edited or deleted."
      />

      <FilterBar hasFilters={hasFilters} onClear={clearFilters}>
        <FilterSearch
          value={search}
          onChange={setSearch}
          placeholder="Search action, entity, user or details"
          ariaLabel="Search audit log"
          className="min-w-[240px] flex-1"
        />
        <FilterField label="Action" className="lg:w-52">
          <select
            value={action}
            onChange={(event) => setAction(event.target.value)}
            aria-label="Filter by action"
            className={filterControlClass}
          >
            <option value="">All actions</option>
            {ACTION_OPTIONS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Entity" className="lg:w-44">
          <select
            value={entityType}
            onChange={(event) => setEntityType(event.target.value)}
            aria-label="Filter by entity"
            className={filterControlClass}
          >
            <option value="">All entities</option>
            {ENTITY_OPTIONS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="From" className="lg:w-40">
          <input
            type="date"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(event) => setDateFrom(event.target.value)}
            aria-label="Audit date from"
            className={filterControlClass}
          />
        </FilterField>
        <FilterField label="To" className="lg:w-40">
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(event) => setDateTo(event.target.value)}
            aria-label="Audit date to"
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
          The audit log could not be loaded. Make sure the local API is running.
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={ScrollText}
          title={hasFilters ? "No audit entries match those filters" : "No audit entries yet"}
          description={
            hasFilters
              ? "Try a different search term, action or date range."
              : "Actions will appear here as people sign in and work with records."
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
                      label="When"
                      sortKey="createdAt"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <th scope="col">User</th>
                    <SortableHeader
                      label="Action"
                      sortKey="action"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Entity"
                      sortKey="entityType"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <th scope="col">Entity ID</th>
                    <th scope="col">Details</th>
                    <th scope="col" className="text-right">
                      View
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((entry) => (
                    <tr key={entry.id}>
                      <td className="whitespace-nowrap font-mono text-[13px] text-muted-foreground tabular-nums">
                        {formatDateTimeWithTime(entry.createdAt)}
                      </td>
                      <td className="whitespace-nowrap font-medium">
                        {entry.username ?? "system"}
                      </td>
                      <td className="whitespace-nowrap">
                        <span className="rounded-lg bg-secondary px-2 py-0.5 font-mono text-[12px] font-medium tracking-[0.02em]">
                          {entry.action}
                        </span>
                      </td>
                      <td className="whitespace-nowrap">{entry.entityType}</td>
                      <td className="whitespace-nowrap font-mono text-[13px] text-muted-foreground">
                        {entry.entityId ?? "—"}
                      </td>
                      <td className="max-w-[280px]">
                        <p className="truncate font-mono text-[12px] text-muted-foreground">
                          {entry.details ?? "—"}
                        </p>
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setSelected(entry)}
                          className="h-10 rounded-xl border-border bg-card px-3 text-[14px]"
                        >
                          Details
                        </Button>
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

      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent className="max-h-[85vh] overflow-y-auto rounded-3xl border-border/80 sm:max-w-lg">
          <DialogHeader className="text-left">
            <p className="eyebrow">Audit entry #{selected?.id}</p>
            <DialogTitle className="font-mono text-lg tracking-tight">
              {selected?.action}
            </DialogTitle>
            <DialogDescription className="text-[15px]">
              {selected
                ? `${formatDateTimeWithTime(selected.createdAt)} · ${
                    selected.username ?? "system"
                  } · ${selected.entityType}${
                    selected.entityId ? ` #${selected.entityId}` : ""
                  }`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <pre className="max-h-[45vh] overflow-auto rounded-2xl border border-border/80 bg-secondary/40 p-4 font-mono text-[13px] leading-relaxed">
            {prettyDetails(selected?.details ?? null)}
          </pre>
          <p className="text-[13px] text-muted-foreground">
            Audit entries are append-only and cannot be edited or deleted.
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
