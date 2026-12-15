import { cn } from "@/lib/utils";
import type {
  InventoryStatus,
  OrderStatus,
  ShipmentStatus,
} from "@/lib/queries";

type AnyStatus = InventoryStatus | OrderStatus | ShipmentStatus;

const STYLES: Record<AnyStatus, { label: string; className: string; dot: string }> = {
  active: {
    label: "Active",
    className: "bg-[hsl(168_55%_93%)] text-[hsl(173_65%_20%)] ring-1 ring-inset ring-[hsl(168_40%_78%)]",
    dot: "bg-[hsl(168_60%_34%)]",
  },
  completed: {
    label: "Completed",
    className: "bg-secondary text-secondary-foreground ring-1 ring-inset ring-border",
    dot: "bg-muted-foreground",
  },
  in_stock: {
    label: "In stock",
    className: "bg-[hsl(168_55%_93%)] text-[hsl(173_65%_20%)] ring-1 ring-inset ring-[hsl(168_40%_78%)]",
    dot: "bg-[hsl(168_60%_34%)]",
  },
  sold: {
    label: "Sold",
    className: "bg-[hsl(36_92%_91%)] text-[hsl(26_72%_26%)] ring-1 ring-inset ring-[hsl(36_80%_76%)]",
    dot: "bg-[hsl(30_85%_45%)]",
  },
  draft: {
    label: "Draft",
    className: "bg-secondary text-secondary-foreground ring-1 ring-inset ring-border",
    dot: "bg-muted-foreground",
  },
  packed: {
    label: "Packed",
    className: "bg-[hsl(36_92%_91%)] text-[hsl(26_72%_26%)] ring-1 ring-inset ring-[hsl(36_80%_76%)]",
    dot: "bg-[hsl(30_85%_45%)]",
  },
  invoiced: {
    label: "Invoiced",
    className: "bg-primary text-primary-foreground ring-1 ring-inset ring-primary",
    dot: "bg-accent",
  },
};

export function StatusChip({
  status,
  className,
}: {
  status: AnyStatus;
  className?: string;
}) {
  const style = STYLES[status] ?? STYLES.draft;
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 font-mono text-[11px] font-medium uppercase tracking-[0.08em]",
        style.className,
        className,
      )}
    >
      <span className={cn("h-1.5 w-1.5 rounded-full", style.dot)} />
      {style.label}
    </span>
  );
}
