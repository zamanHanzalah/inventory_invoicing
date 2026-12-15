import { Button } from "@/components/ui/button";

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const firstRow = total > 0 ? (page - 1) * pageSize + 1 : 0;
  const lastRow = Math.min(total, page * pageSize);

  return (
    <div className="mt-4 flex flex-col items-center justify-between gap-3 sm:flex-row">
      <p className="font-mono text-[12px] uppercase tracking-[0.12em] text-muted-foreground tabular-nums">
        Showing {firstRow}–{lastRow} of {total}
      </p>
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="h-11 rounded-2xl border-border bg-card px-4"
        >
          Previous
        </Button>
        <span className="font-mono text-[13px] text-muted-foreground tabular-nums">
          Page {page} / {totalPages}
        </span>
        <Button
          type="button"
          variant="outline"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="h-11 rounded-2xl border-border bg-card px-4"
        >
          Next
        </Button>
      </div>
    </div>
  );
}
