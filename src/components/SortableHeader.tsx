import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { cn } from "@/lib/utils";

export type SortState = { sortBy: string; sortDir: "asc" | "desc" };

/** Next sort state when a column header is clicked. */
export function toggleSort(
  current: SortState,
  key: string,
  defaultDir: "asc" | "desc" = "asc",
): SortState {
  if (current.sortBy === key) {
    return { sortBy: key, sortDir: current.sortDir === "asc" ? "desc" : "asc" };
  }
  return { sortBy: key, sortDir: defaultDir };
}

export function SortableHeader({
  label,
  sortKey,
  sortBy,
  sortDir,
  onSort,
  align = "left",
  className,
}: {
  label: string;
  sortKey: string;
  sortBy: string;
  sortDir: "asc" | "desc";
  onSort: (key: string) => void;
  align?: "left" | "right";
  className?: string;
}) {
  const active = sortBy === sortKey;
  const Icon = !active ? ArrowUpDown : sortDir === "asc" ? ArrowUp : ArrowDown;

  return (
    <th
      scope="col"
      className={cn(
        "px-4 py-3 font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground",
        align === "right" ? "text-right" : "text-left",
        className,
      )}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-lg px-1 py-0.5 uppercase tracking-[0.12em] transition-colors hover:text-foreground",
          active && "text-foreground",
          align === "right" && "flex-row-reverse",
        )}
      >
        {label}
        <Icon className={cn("h-3.5 w-3.5", active ? "text-primary" : "opacity-50")} />
      </button>
    </th>
  );
}
