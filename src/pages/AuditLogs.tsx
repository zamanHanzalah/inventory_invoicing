import { Fragment, useEffect, useState } from "react";
import { ChevronDown, ScrollText } from "lucide-react";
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
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuditLogs, useShipments, type AuditLogRow } from "@/lib/queries";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import {
  auditContext,
  auditImeis,
  auditImeiCount,
  formatAuditDetails,
  parseAuditDetails,
  summarizeAudit,
} from "@/lib/auditFormat";
import {
  formatDateOnly,
  formatDateTimeWithTime,
  plural,
  shipmentLabel,
} from "@/lib/format";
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
  "shipment.complete",
  "shipment.reactivate",
  "bulk_import_imeis",
  "model.create",
  "model.delete",
  "inventory.intake",
  "inventory.intake_rejected",
  "inventory.status_change",
  "order.create",
  "order.update",
  "order.delete",
  "order.item_add",
  "order.item_update",
  "order.scan_batch",
  "order.pack",
  "order.invoice",
  "database.clear",
  "database.reset",
  "backup.create",
  "backup.delete",
  "user.create",
  "user.update",
  "user.role_change",
  "user.password_reset",
  "user.password_change",
  "user.delete_all",
];

const ENTITY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "shipment", label: "Shipment" },
  { value: "inventory_item", label: "Inventory / IMEI" },
  { value: "phone_model", label: "Phone model" },
  { value: "order", label: "Order" },
  { value: "customer", label: "Customer" },
  { value: "supplier", label: "Supplier" },
  { value: "user", label: "User" },
  { value: "database", label: "Database" },
  { value: "backup", label: "Backup" },
  { value: "database_table", label: "Protected database table" },
  { value: "auth", label: "Auth" },
  { value: "endpoint", label: "Unauthorized access (403)" },
];

export default function AuditLogs() {
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [usernameInput, setUsernameInput] = useState("");
  const username = useDebouncedValue(usernameInput, 250);
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [shipmentId, setShipmentId] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState>({
    sortBy: "createdAt",
    sortDir: "desc",
  });
  const [selected, setSelected] = useState<AuditLogRow | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  useEffect(() => {
    setPage(1);
  }, [
    q,
    username,
    action,
    entityType,
    shipmentId,
    dateFrom,
    dateTo,
    sort.sortBy,
    sort.sortDir,
  ]);

  const { data, isLoading, isError, isFetching } = useAuditLogs({
    q,
    username,
    action,
    entityType,
    shipmentId,
    dateFrom,
    dateTo,
    page,
    sortBy: sort.sortBy,
    sortDir: sort.sortDir,
  });

  const { data: shipmentsData } = useShipments({
    page: 1,
    pageSize: 100,
    sortBy: "shipmentDate",
    sortDir: "desc",
  });
  const shipmentOptions = shipmentsData?.items ?? [];

  const handleSort = (key: string) =>
    setSort((previous) => toggleSort(previous, key, "desc"));

  const hasFilters = Boolean(
    search || usernameInput || action || entityType || shipmentId || dateFrom || dateTo,
  );

  const clearFilters = () => {
    setSearch("");
    setUsernameInput("");
    setAction("");
    setEntityType("");
    setShipmentId("");
    setDateFrom("");
    setDateTo("");
    setExpandedId(null);
  };

  const selectedDetails = selected ? parseAuditDetails(selected.details) : null;
  const selectedImeis = auditImeis(selectedDetails);

  return (
    <div>
      <PageHeader
        eyebrow="Security"
        title="Audit log"
        description="Append-only record of sign-ins, permission denials, stock intake, shipments, order actions and account management. Entries cannot be edited or deleted."
      />

      <FilterBar hasFilters={hasFilters} onClear={clearFilters}>
        <FilterSearch
          value={search}
          onChange={setSearch}
          placeholder="Search action, entity or details"
          ariaLabel="Search audit log"
          className="min-w-[240px] flex-1"
        />
        <FilterField label="User" className="lg:w-44">
          <Input
            value={usernameInput}
            onChange={(event) => setUsernameInput(event.target.value)}
            placeholder="Username"
            aria-label="Filter by username"
            autoComplete="off"
            spellCheck={false}
            className="h-12 rounded-2xl border-border bg-card px-3.5 text-[15px]"
          />
        </FilterField>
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
        <FilterField label="Entity" className="lg:w-52">
          <select
            value={entityType}
            onChange={(event) => setEntityType(event.target.value)}
            aria-label="Filter by entity"
            className={filterControlClass}
          >
            <option value="">All entities</option>
            {ENTITY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>
        <FilterField label="Shipment" className="lg:w-60">
          <select
            value={shipmentId}
            onChange={(event) => setShipmentId(event.target.value)}
            aria-label="Filter by shipment"
            className={filterControlClass}
          >
            <option value="">All shipments</option>
            {shipmentOptions.map((shipment) => (
              <option key={shipment.id} value={String(shipment.id)}>
                {shipmentLabel(shipment.id)} · {formatDateOnly(shipment.shipmentDate)} ·{" "}
                {shipment.supplierName}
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
              ? "Try a different search term, user, action, shipment or date range."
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
              <table className="data-table min-w-[1080px]">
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
                  {data.items.map((entry) => {
                    const parsed = parseAuditDetails(entry.details);
                    const imeis = auditImeis(parsed);
                    const imeiCount = auditImeiCount(parsed, imeis);
                    const summary = summarizeAudit(
                      entry.action,
                      parsed,
                      entry.details,
                    );
                    const context = auditContext(entry.action, parsed);
                    const canExpand = imeis.length > 0;
                    const expanded = expandedId === entry.id;
                    return (
                      <Fragment key={entry.id}>
                        <tr>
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
                          <td className="min-w-[240px] max-w-[380px]">
                            <p className="text-[13.5px] font-medium leading-snug text-foreground">
                              {summary}
                            </p>
                            {context.length > 0 ? (
                              <p className="mt-1 truncate font-mono text-[11px] uppercase tracking-[0.06em] text-muted-foreground">
                                {context.join(" · ")}
                              </p>
                            ) : null}
                            {canExpand ? (
                              <button
                                type="button"
                                aria-expanded={expanded}
                                onClick={() =>
                                  setExpandedId(expanded ? null : entry.id)
                                }
                                className="mt-1.5 inline-flex items-center gap-1 rounded-lg bg-secondary px-2 py-1 font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-foreground transition-colors hover:bg-secondary/80"
                              >
                                {expanded ? "Hide IMEIs" : "Show IMEIs"} ({imeiCount})
                                <ChevronDown
                                  className={cn(
                                    "h-3.5 w-3.5 transition-transform",
                                    expanded && "rotate-180",
                                  )}
                                  aria-hidden="true"
                                />
                              </button>
                            ) : null}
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
                        {expanded ? (
                          <tr className="bg-secondary/30">
                            <td colSpan={7} className="!py-4">
                              <div className="flex flex-col gap-2">
                                <p className="eyebrow">
                                  {entry.action === "inventory.intake"
                                    ? "Added IMEIs"
                                    : "IMEIs"}{" "}
                                  ({imeis.length})
                                </p>
                                <ul className="flex flex-wrap gap-1.5">
                                  {imeis.map((imei) => (
                                    <li
                                      key={imei}
                                      className="rounded-lg border border-[hsl(168_40%_80%)] bg-[hsl(168_55%_95%)] px-2 py-1 font-mono text-[12px] tracking-[0.06em] text-[hsl(173_60%_20%)]"
                                    >
                                      {imei}
                                    </li>
                                  ))}
                                </ul>
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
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
          {selected ? (
            <p className="rounded-2xl border border-border/80 bg-secondary/50 px-3.5 py-2.5 text-[14px] font-medium">
              {summarizeAudit(
                selected.action,
                parseAuditDetails(selected.details),
                selected.details,
              )}
            </p>
          ) : null}
          {selectedImeis.length > 0 ? (
            <div className="flex flex-col gap-2">
              <p className="eyebrow">
                {selectedImeis.length}{" "}
                {plural(selectedImeis.length, "IMEI")} added
              </p>
              <ul className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto rounded-2xl border border-border/80 bg-card p-3">
                {selectedImeis.map((imei) => (
                  <li
                    key={imei}
                    className="rounded-lg border border-[hsl(168_40%_80%)] bg-[hsl(168_55%_95%)] px-2 py-1 font-mono text-[12px] tracking-[0.06em] text-[hsl(173_60%_20%)]"
                  >
                    {imei}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <pre className="max-h-[45vh] overflow-auto rounded-2xl border border-border/80 bg-secondary/40 p-4 font-mono text-[13px] leading-relaxed">
            {formatAuditDetails(selected?.details ?? null)}
          </pre>
          <p className="text-[13px] text-muted-foreground">
            Audit entries are append-only and cannot be edited or deleted.
          </p>
        </DialogContent>
      </Dialog>
    </div>
  );
}
