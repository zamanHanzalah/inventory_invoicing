import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  Database as DatabaseIcon,
  Eye,
  HardDriveDownload,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  Table2,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { Pagination } from "@/components/Pagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ApiError } from "@/lib/api";
import {
  useClearDatabaseData,
  useDatabaseTable,
  useDatabaseTables,
  type DatabaseClearResult,
  type DatabaseTableInfo,
} from "@/lib/queries";
import { CLEAR_DATA_CONFIRMATION } from "@/lib/validation";
import { cn } from "@/lib/utils";

type PresetKey = "wipe_all" | "packing_queue" | "unused_stock" | "safe_reset";

type ClearTarget =
  | {
      kind: "preset";
      preset: PresetKey;
      title: string;
      description: string;
    }
  | {
      kind: "table";
      table: string;
      title: string;
      description: string;
    };

const PRESETS: Array<{
  preset: PresetKey;
  label: string;
  description: string;
  destructive?: boolean;
}> = [
  {
    preset: "wipe_all",
    destructive: true,
    label: "Wipe all testing data",
    description:
      "Deletes every shipment, inventory item, phone type, order, invoice, customer and supplier so you can start fresh. Users and audit logs are kept.",
  },
  {
    preset: "packing_queue",
    label: "Clear packing queue",
    description:
      "Deletes draft and packed orders, returning their scanned IMEIs to stock. Invoiced orders and invoices stay untouched.",
  },
  {
    preset: "unused_stock",
    label: "Clear unused stock & records",
    description:
      "Deletes in-stock IMEIs, unused phone types, unreferenced shipments and unused customers/suppliers.",
  },
  {
    preset: "safe_reset",
    label: "Safe operational reset",
    description:
      "Clears the packing queue, then unused stock and records in FK-safe order. Users, invoices, audit logs, and everything an invoice depends on are preserved.",
  },
];

function formatBytes(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function describeResult(result: DatabaseClearResult): string {
  const clearedParts = Object.entries(result.cleared)
    .filter(([, count]) => count > 0)
    .map(([key, count]) => `${key.replace(/_/g, " ")}: ${count}`);
  if (result.releasedImeis > 0) {
    clearedParts.push(`IMEIs released: ${result.releasedImeis}`);
  }
  return clearedParts.length > 0 ? clearedParts.join(" · ") : "No rows needed clearing.";
}

function describeSkipped(result: DatabaseClearResult): string {
  const skippedParts = Object.entries(result.skipped)
    .filter(([, count]) => count > 0)
    .map(([key, count]) => `${key.replace(/_/g, " ")}: ${count}`);
  return skippedParts.length > 0 ? skippedParts.join(" · ") : "None";
}

function CellValue({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <span className="text-muted-foreground">—</span>;
  }
  const text = formatBytes(value);
  if (text.length > 100) {
    return (
      <span
        title={text}
        className="block max-w-[360px] truncate font-mono text-[12px] leading-relaxed"
      >
        {text}
      </span>
    );
  }
  return (
    <span
      className={cn(
        "whitespace-nowrap",
        typeof value === "number" && "font-mono tabular-nums",
        value === "[redacted]" && "font-mono text-muted-foreground",
      )}
    >
      {text}
    </span>
  );
}

export default function Database() {
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [clearTarget, setClearTarget] = useState<ClearTarget | null>(null);
  const [confirmation, setConfirmation] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [lastResult, setLastResult] = useState<DatabaseClearResult | null>(null);

  const tablesQuery = useDatabaseTables();
  const tableQuery = useDatabaseTable(selectedTable, { page, pageSize: 25 });
  const clearData = useClearDatabaseData();

  const tables: DatabaseTableInfo[] = tablesQuery.data?.tables ?? [];
  const clearableCount = tables.filter((table) => table.clearable).length;
  const totalRows = tables.reduce((sum, table) => sum + table.rowCount, 0);
  const clearableTables = useMemo(
    () => tables.filter((table) => table.clearable),
    [tables],
  );
  const protectedTables = useMemo(
    () => tables.filter((table) => !table.clearable),
    [tables],
  );
  const tableData = tableQuery.data;
  const selectedMeta = tables.find((table) => table.name === selectedTable) ?? null;

  const openClear = (target: ClearTarget) => {
    setConfirmation("");
    setConfirmPassword("");
    setClearTarget(target);
  };

  const closeClear = (open: boolean) => {
    if (!open) {
      setClearTarget(null);
      setConfirmation("");
      setConfirmPassword("");
    }
  };

  const phraseMatches = confirmation.trim() === CLEAR_DATA_CONFIRMATION;
  const canClear = phraseMatches && confirmPassword.trim().length > 0;

  const handleConfirmClear = async () => {
    if (!clearTarget || !canClear) return;
    try {
      const result = await clearData.mutateAsync({
        target: clearTarget.kind,
        table: clearTarget.kind === "table" ? clearTarget.table : undefined,
        preset: clearTarget.kind === "preset" ? clearTarget.preset : undefined,
        confirmation,
        password: confirmPassword,
      });
      setLastResult(result);
      toast.success("Database clearing finished.", {
        description: describeResult(result),
      });
      setClearTarget(null);
      setConfirmation("");
      setConfirmPassword("");
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : "Could not clear the selected data.",
      );
    }
  };

  const handleInspect = (name: string) => {
    setSelectedTable(name);
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        eyebrow="Administration · Admin only"
        title="Database"
        description="Inspect the MySQL tables and clear operational data. Users and audit history are protected and are never deleted; invoiced orders and invoices can be cleared for testing."
        actions={
          <Button
            asChild
            variant="outline"
            className="h-11 rounded-2xl border-border bg-card px-4"
          >
            <Link to="/database/backups">
              <HardDriveDownload className="mr-1.5 h-4 w-4" />
              Backups
            </Link>
          </Button>
        }
      />

      <div className="mb-5 flex items-start gap-3 rounded-3xl border border-[hsl(36_80%_70%)] bg-[hsl(36_92%_93%)] p-4 text-[hsl(26_72%_24%)]">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[hsl(36_90%_84%)]">
          <ShieldAlert className="h-5 w-5" />
        </span>
        <div>
          <p className="font-display text-base font-semibold tracking-tight">
            Users &amp; audit history stay intact
          </p>
          <p className="mt-0.5 text-[14px] leading-relaxed">
            <span className="font-medium">users</span> and{" "}
            <span className="font-medium">audit_logs</span> can be inspected here
            but are never cleared. Everything else — including invoiced orders
            and their invoices — can be cleared for testing.
          </p>
        </div>
      </div>

      <section className="panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow">Tables &amp; row counts</p>
            <h2 className="mt-1 font-display text-lg font-semibold tracking-tight">
              Local database tables
            </h2>
            {tables.length > 0 ? (
              <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                {tables.length} tables · {totalRows.toLocaleString("en-US")} rows ·{" "}
                {clearableCount} clearable
              </p>
            ) : null}
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void tablesQuery.refetch()}
            disabled={tablesQuery.isFetching}
            className="h-9 rounded-xl border-border bg-card px-3"
          >
            <RefreshCw
              className={cn("mr-1.5 h-3.5 w-3.5", tablesQuery.isFetching && "animate-spin")}
            />
            Refresh counts
          </Button>
        </div>

        {tablesQuery.isLoading ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <Skeleton key={index} className="h-[92px] rounded-2xl" />
            ))}
          </div>
        ) : tablesQuery.isError ? (
          <p className="mt-4 rounded-2xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            The database tables could not be loaded. Make sure the local API is running.
          </p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {tables.map((table) => {
              const active = selectedTable === table.name;
              return (
                <button
                  key={table.name}
                  type="button"
                  onClick={() => handleInspect(table.name)}
                  className={cn(
                    "group rounded-2xl border p-4 text-left transition-all",
                    active
                      ? "border-primary/50 bg-primary/5 shadow-[0_18px_36px_-30px_hsl(173_45%_20%)]"
                      : "border-border/80 bg-card hover:border-primary/30 hover:bg-secondary/20",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-display text-[16px] font-semibold tracking-tight">
                        {table.label}
                      </p>
                      <p className="mt-0.5 truncate font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                        {table.name}
                      </p>
                    </div>
                    {table.clearable ? (
                      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                        <Eye className="h-4 w-4" />
                      </span>
                    ) : (
                      <span
                        title={table.lockedReason ?? "Protected table"}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-secondary text-muted-foreground"
                      >
                        <Lock className="h-4 w-4" />
                      </span>
                    )}
                  </div>
                  <p className="mt-3 font-mono text-2xl font-semibold leading-none tracking-tight">
                    {table.rowCount.toLocaleString("en-US")}
                    <span className="ml-1.5 font-sans text-[12px] font-normal uppercase tracking-[0.1em] text-muted-foreground">
                      rows
                    </span>
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </section>

      <section className="panel mt-4 overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 p-5">
          <div>
            <p className="eyebrow">Table preview · read only</p>
            <h2 className="mt-1 flex items-center gap-2 font-display text-lg font-semibold tracking-tight">
              <Table2 className="h-4 w-4 text-primary" />
              {selectedMeta ? selectedMeta.label : "Select a table"}
            </h2>
          </div>
          {selectedMeta ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-secondary px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
                {selectedMeta.name} · {selectedMeta.rowCount.toLocaleString("en-US")} rows
              </span>
              {!selectedMeta.clearable ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
                  <Lock className="h-3 w-3" />
                  Protected
                </span>
              ) : null}
            </div>
          ) : null}
        </div>

        {!selectedTable ? (
          <div className="flex flex-col items-center justify-center px-5 py-12 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">
              <DatabaseIcon className="h-5 w-5" />
            </span>
            <p className="mt-3 font-display text-base font-semibold tracking-tight">
              Pick a table to inspect its rows
            </p>
            <p className="mt-1 max-w-md text-[14px] leading-relaxed text-muted-foreground">
              Choose any table above to view a paginated snapshot of its contents.
              Sensitive password hashes are always redacted.
            </p>
          </div>
        ) : tableQuery.isLoading ? (
          <div className="space-y-2.5 p-5">
            {[0, 1, 2, 3].map((index) => (
              <Skeleton key={index} className="h-11 rounded-xl" />
            ))}
          </div>
        ) : tableQuery.isError || !tableData ? (
          <p className="p-5 text-sm text-destructive">
            This table could not be loaded.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="data-table min-w-[720px]">
                <thead>
                  <tr>
                    {tableData.columns.map((column) => (
                      <th key={column.name} scope="col">
                        <span className="block font-mono text-[11px] uppercase tracking-[0.08em]">
                          {column.name}
                        </span>
                        {column.type ? (
                          <span className="mt-0.5 block font-mono text-[10px] font-normal normal-case tracking-normal text-muted-foreground">
                            {column.type}
                          </span>
                        ) : null}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tableData.items.length === 0 ? (
                    <tr>
                      <td
                        colSpan={Math.max(1, tableData.columns.length)}
                        className="!py-10 text-center text-[14px] text-muted-foreground"
                      >
                        This table has no rows.
                      </td>
                    </tr>
                  ) : (
                    tableData.items.map((row, rowIndex) => (
                      <tr key={String(row.id ?? rowIndex)}>
                        {tableData.columns.map((column) => (
                          <td key={column.name}>
                            <CellValue value={row[column.name]} />
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="p-4">
              <Pagination
                page={tableData.page}
                pageSize={tableData.pageSize}
                total={tableData.total}
                onPageChange={setPage}
              />
            </div>
          </>
        )}
      </section>

      <section className="panel mt-4 p-5">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-destructive/10 text-destructive">
            <AlertTriangle className="h-5 w-5" />
          </span>
          <div>
            <p className="eyebrow">Danger zone</p>
            <h2 className="mt-1 font-display text-lg font-semibold tracking-tight">
              Clear operational data
            </h2>
            <p className="mt-1 text-[14px] leading-relaxed text-muted-foreground">
              Clearing is irreversible. Every action requires typing{" "}
              <span className="font-mono font-semibold text-foreground">
                {CLEAR_DATA_CONFIRMATION}
              </span>{" "}
              in the confirmation dialog. Rows still referenced by protected records are skipped and reported.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 md:grid-cols-3">
          {PRESETS.map((preset) => (
            <div
              key={preset.preset}
              className={cn(
                "flex flex-col rounded-2xl border p-4",
                preset.destructive
                  ? "border-destructive/40 bg-destructive/5 md:col-span-3"
                  : "border-border/80 bg-secondary/20",
              )}
            >
              <p
                className={cn(
                  "font-display text-[16px] font-semibold tracking-tight",
                  preset.destructive && "text-destructive",
                )}
              >
                {preset.label}
              </p>
              <p className="mt-1.5 flex-1 text-[13.5px] leading-relaxed text-muted-foreground">
                {preset.description}
              </p>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  openClear({
                    kind: "preset",
                    preset: preset.preset,
                    title: preset.label,
                    description: preset.description,
                  })
                }
                className={cn(
                  "mt-4 h-10 rounded-2xl px-3",
                  preset.destructive
                    ? "w-fit border-destructive bg-destructive text-white hover:bg-destructive/90 hover:text-white"
                    : "border-destructive/30 bg-card text-destructive hover:bg-destructive/10 hover:text-destructive",
                )}
              >
                <Trash2 className="mr-1.5 h-4 w-4" />
                {preset.destructive ? "Wipe all testing data" : "Run preset"}
              </Button>
            </div>
          ))}
        </div>

        <div className="mt-6 border-t border-border/70 pt-5">
          <p className="eyebrow mb-3">Clear a single table</p>
          <div className="grid gap-2.5 sm:grid-cols-2">
            {clearableTables.map((table) => (
              <div
                key={table.name}
                className="flex items-start justify-between gap-3 rounded-2xl border border-border/80 bg-card p-3.5"
              >
                <div className="min-w-0">
                  <p className="font-display text-[15px] font-semibold tracking-tight">
                    {table.label}
                  </p>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
                    {table.clearRule}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    openClear({
                      kind: "table",
                      table: table.name,
                      title: `Clear ${table.label}`,
                      description:
                        table.clearRule ??
                        "Every row in this table will be deleted.",
                    })
                  }
                  className="shrink-0 rounded-xl text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  Clear
                </Button>
              </div>
            ))}
          </div>
        </div>

        {protectedTables.length > 0 ? (
          <div className="mt-6 border-t border-border/70 pt-5">
            <p className="eyebrow mb-3">Protected tables · cannot be cleared</p>
            <div className="flex flex-wrap gap-2">
              {protectedTables.map((table) => (
                <span
                  key={table.name}
                  title={table.lockedReason ?? "Protected table"}
                  className="inline-flex items-center gap-2 rounded-xl border border-border/80 bg-secondary/40 px-3 py-2 font-mono text-[12px] tracking-[0.04em] text-muted-foreground"
                >
                  <Lock className="h-3.5 w-3.5" />
                  {table.name}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {lastResult ? (
          <div className="mt-6 rounded-2xl border border-primary/25 bg-primary/5 p-4">
            <p className="eyebrow">Last clear result</p>
            <p className="mt-1.5 text-[14px] font-medium leading-relaxed">
              {describeResult(lastResult)}
            </p>
            <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
              Skipped / protected: {describeSkipped(lastResult)}
            </p>
          </div>
        ) : null}
      </section>

      <Dialog open={Boolean(clearTarget)} onOpenChange={closeClear}>
        <DialogContent
          aria-describedby="clear-confirmation-description"
          className="max-h-[85vh] overflow-y-auto rounded-3xl border-border/80 sm:max-w-md"
        >
          <DialogHeader className="text-left">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-destructive/10 text-destructive">
              <AlertTriangle className="h-5 w-5" />
            </span>
            <DialogTitle className="mt-2 font-display text-xl tracking-tight">
              {clearTarget?.title}
            </DialogTitle>
            <DialogDescription
              id="clear-confirmation-description"
              className="text-[15px] leading-relaxed"
            >
              {clearTarget?.description}
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-2xl border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-[13.5px] leading-relaxed text-destructive">
            This action cannot be undone.{" "}
            {clearTarget?.kind === "preset" && clearTarget.preset === "wipe_all"
              ? "Every shipment, inventory item, phone type, order, invoice, customer and supplier will be permanently deleted. Users and audit logs are kept."
              : "Users and audit logs are never deleted."}
          </div>

          <div>
            <label
              htmlFor="clear-confirmation"
              className="eyebrow mb-1.5 block text-[11px]"
            >
              Type {CLEAR_DATA_CONFIRMATION} to confirm
            </label>
            <Input
              id="clear-confirmation"
              autoComplete="off"
              spellCheck={false}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              placeholder={CLEAR_DATA_CONFIRMATION}
              className="input-mono h-12 rounded-2xl border-border bg-card px-4"
            />
            {confirmation.length > 0 && !phraseMatches ? (
              <p className="field-error mt-1.5 text-[13px]">
                Type the exact phrase {CLEAR_DATA_CONFIRMATION}.
              </p>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="clear-password"
              className="eyebrow mb-1.5 block text-[11px]"
            >
              Confirm your password
            </label>
            <Input
              id="clear-password"
              type="password"
              autoComplete="current-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="Your account password"
              className="h-12 rounded-2xl border-border bg-card px-4"
            />
            <p className="mt-1.5 text-[13px] text-muted-foreground">
              Re-enter your password so a hijacked session can't clear data.
            </p>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => closeClear(false)}
              disabled={clearData.isPending}
              className="h-11 rounded-2xl"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleConfirmClear()}
              disabled={!canClear || clearData.isPending}
              className="h-11 rounded-2xl"
            >
              {clearData.isPending ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-1.5 h-4 w-4" />
              )}
              Clear data
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
