import { useEffect, useState } from "react";
import {
  Download,
  HardDriveDownload,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Archive,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { FilterBar, FilterField, filterControlClass } from "@/components/FilterBar";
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
  downloadBackup,
  useBackups,
  useCreateBackup,
  useDeleteBackup,
  type BackupRow,
} from "@/lib/queries";
import { BACKUP_NAME_MAX } from "@/lib/validation";
import { formatCount, formatDateTimeWithTime } from "@/lib/format";
import { cn } from "@/lib/utils";

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

const KIND_LABEL: Record<BackupRow["kind"], string> = {
  automatic: "Automatic",
  manual: "Manual",
};

export default function Backups() {
  const [kind, setKind] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);

  const [createOpen, setCreateOpen] = useState(false);
  const [backupName, setBackupName] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<BackupRow | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);

  useEffect(() => {
    setPage(1);
  }, [kind, dateFrom, dateTo]);

  const { data, isLoading, isError, isFetching, refetch } = useBackups({
    kind: kind || undefined,
    dateFrom: dateFrom || undefined,
    dateTo: dateTo || undefined,
    page,
    pageSize: 25,
    sortBy: "createdAt",
    sortDir: "desc",
  });
  const createBackup = useCreateBackup();
  const deleteBackup = useDeleteBackup();

  const hasFilters = Boolean(kind || dateFrom || dateTo);
  const clearFilters = () => {
    setKind("");
    setDateFrom("");
    setDateTo("");
  };

  const openCreate = () => {
    setBackupName("");
    setCreateOpen(true);
  };

  const handleCreate = async () => {
    try {
      const result = await createBackup.mutateAsync({
        name: backupName.trim() || undefined,
      });
      toast.success("Backup created.", {
        description: `${result.name ?? "Untitled backup"} · ${formatCount(result.rowCount)} rows · ${formatBytes(result.sizeBytes)}`,
      });
      setCreateOpen(false);
      setBackupName("");
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : "Could not create the backup.",
      );
    }
  };

  const handleDownload = async (backup: BackupRow) => {
    setDownloadingId(backup.id);
    try {
      await downloadBackup(backup);
    } catch {
      toast.error("Could not download the backup.");
    } finally {
      setDownloadingId(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteBackup.mutateAsync(deleteTarget.id);
      toast.success("Backup deleted.");
      setDeleteTarget(null);
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : "Could not delete the backup.",
      );
    }
  };

  const items = data?.items ?? [];
  const latestAutomaticAt = data?.latestAutomaticAt ?? null;

  return (
    <div>
      <PageHeader
        eyebrow="Administration · Admin only"
        title="Backups"
        description="Snapshots of your business data stored in the database. Automatic backups run every 24 hours; you can also take a named backup manually, download a copy, or delete old backups."
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-2">
        <div className="panel flex items-center gap-3 p-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
            <HardDriveDownload className="h-5 w-5" />
          </span>
          <div>
            <p className="eyebrow">Automatic schedule</p>
            <p className="mt-0.5 text-[14px] font-medium leading-snug">
              Runs every 24 hours
            </p>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              Last automatic:{" "}
              {latestAutomaticAt ? formatDateTimeWithTime(latestAutomaticAt) : "none yet"}
            </p>
          </div>
        </div>
        <div className="panel flex items-center gap-3 p-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-secondary text-primary">
            <Archive className="h-5 w-5" />
          </span>
          <div>
            <p className="eyebrow">What is included</p>
            <p className="mt-0.5 text-[13.5px] leading-relaxed text-muted-foreground">
              Business data only — customers, suppliers, shipments, phone types,
              inventory, orders and invoices. Users and audit logs are excluded.
            </p>
          </div>
        </div>
      </div>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          onClick={openCreate}
          className="h-11 rounded-2xl px-4"
        >
          <Plus className="mr-1.5 h-4 w-4" />
          Back up now
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void refetch()}
          disabled={isFetching}
          className="h-11 rounded-2xl border-border bg-card px-3.5"
        >
          <RefreshCw
            className={cn("mr-1.5 h-4 w-4", isFetching && "animate-spin")}
          />
          Refresh
        </Button>
      </div>

      <FilterBar hasFilters={hasFilters} onClear={clearFilters}>
        <FilterField label="Type" className="lg:w-48">
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value)}
            aria-label="Filter by type"
            className={filterControlClass}
          >
            <option value="">All types</option>
            <option value="automatic">Automatic</option>
            <option value="manual">Manual</option>
          </select>
        </FilterField>
        <FilterField label="From" className="lg:w-44">
          <input
            type="date"
            value={dateFrom}
            max={dateTo || undefined}
            onChange={(event) => setDateFrom(event.target.value)}
            aria-label="Backup date from"
            className={filterControlClass}
          />
        </FilterField>
        <FilterField label="To" className="lg:w-44">
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={(event) => setDateTo(event.target.value)}
            aria-label="Backup date to"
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
          The backups could not be loaded. Make sure the local API is running.
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={HardDriveDownload}
          title={hasFilters ? "No backups match those filters" : "No backups yet"}
          description={
            hasFilters
              ? "Try a different type or date range."
              : "Take your first backup with “Back up now”. An automatic backup also runs every 24 hours."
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
              <table className="data-table min-w-[820px]">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Type</th>
                    <th scope="col">Created</th>
                    <th scope="col" className="text-right">Rows</th>
                    <th scope="col" className="text-right">Size</th>
                    <th scope="col" className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((backup) => (
                    <tr key={backup.id}>
                      <td className="max-w-[260px]">
                        <p className="truncate font-medium">
                          {backup.name ?? "Untitled backup"}
                        </p>
                        {backup.createdByUsername ? (
                          <p className="mt-0.5 font-mono text-[11px] uppercase tracking-[0.06em] text-muted-foreground">
                            by {backup.createdByUsername}
                          </p>
                        ) : null}
                      </td>
                      <td>
                        <span
                          className={cn(
                            "inline-flex rounded-full px-2.5 py-1 font-mono text-[11px] font-medium uppercase tracking-[0.06em]",
                            backup.kind === "automatic"
                              ? "bg-secondary text-muted-foreground"
                              : "bg-primary/10 text-primary",
                          )}
                        >
                          {KIND_LABEL[backup.kind]}
                        </span>
                      </td>
                      <td className="whitespace-nowrap font-mono text-[13px] tabular-nums text-muted-foreground">
                        {formatDateTimeWithTime(backup.createdAt)}
                      </td>
                      <td className="whitespace-nowrap text-right font-mono tabular-nums">
                        {formatCount(backup.rowCount)}
                      </td>
                      <td className="whitespace-nowrap text-right font-mono tabular-nums">
                        {formatBytes(backup.sizeBytes)}
                      </td>
                      <td className="whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => void handleDownload(backup)}
                            disabled={downloadingId === backup.id}
                            className="h-9 rounded-xl border-border bg-card px-2.5"
                          >
                            {downloadingId === backup.id ? (
                              <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Download className="mr-1.5 h-3.5 w-3.5" />
                            )}
                            Download
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setDeleteTarget(backup)}
                            className="h-9 rounded-xl text-destructive hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                            Delete
                          </Button>
                        </div>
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

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="rounded-3xl border-border/80 sm:max-w-md">
          <DialogHeader className="text-left">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-primary/10 text-primary">
              <HardDriveDownload className="h-5 w-5" />
            </span>
            <DialogTitle className="mt-2 font-display text-xl tracking-tight">
              Back up now
            </DialogTitle>
            <DialogDescription className="text-[15px] leading-relaxed">
              Take a manual snapshot of your business data. Naming it is optional.
            </DialogDescription>
          </DialogHeader>

          <div>
            <label htmlFor="backup-name" className="eyebrow mb-1.5 block text-[11px]">
              Name (optional)
            </label>
            <Input
              id="backup-name"
              autoComplete="off"
              value={backupName}
              maxLength={BACKUP_NAME_MAX}
              onChange={(event) => setBackupName(event.target.value)}
              placeholder="e.g. Before stock count"
              className="h-12 rounded-2xl border-border bg-card px-4"
            />
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCreateOpen(false)}
              disabled={createBackup.isPending}
              className="h-11 rounded-2xl"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={() => void handleCreate()}
              disabled={createBackup.isPending}
              className="h-11 rounded-2xl"
            >
              {createBackup.isPending ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <HardDriveDownload className="mr-1.5 h-4 w-4" />
              )}
              Create backup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent className="rounded-3xl border-border/80 sm:max-w-md">
          <DialogHeader className="text-left">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-destructive/10 text-destructive">
              <Trash2 className="h-5 w-5" />
            </span>
            <DialogTitle className="mt-2 font-display text-xl tracking-tight">
              Delete backup
            </DialogTitle>
            <DialogDescription className="text-[15px] leading-relaxed">
              {deleteTarget
                ? `Delete “${deleteTarget.name ?? "Untitled backup"}” from ${formatDateTimeWithTime(deleteTarget.createdAt)}? This cannot be undone.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={deleteBackup.isPending}
              className="h-11 rounded-2xl"
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleDelete()}
              disabled={deleteBackup.isPending}
              className="h-11 rounded-2xl"
            >
              {deleteBackup.isPending ? (
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="mr-1.5 h-4 w-4" />
              )}
              Delete backup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
