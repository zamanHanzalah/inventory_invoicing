import type { ReactNode } from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const filterControlClass =
  "h-12 w-full rounded-2xl border border-border bg-card px-3.5 text-[15px] text-foreground focus:outline-none focus:ring-2 focus:ring-ring";

/** Visible filter/search container used by every list screen. */
export function FilterBar({
  children,
  hasFilters,
  onClear,
}: {
  children: ReactNode;
  hasFilters?: boolean;
  onClear?: () => void;
}) {
  return (
    <div className="panel mb-5 p-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-end">
        {children}
      </div>
      {hasFilters && onClear ? (
        <button
          type="button"
          onClick={onClear}
          className="mt-3 inline-flex items-center gap-1.5 text-[14px] font-medium text-muted-foreground transition-colors hover:text-destructive"
        >
          <X className="h-4 w-4" />
          Clear filters
        </button>
      ) : null}
    </div>
  );
}

export function FilterField({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <span className="font-mono text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
        {label}
      </span>
      {children}
    </div>
  );
}

export function FilterSearch({
  value,
  onChange,
  placeholder,
  ariaLabel,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel ?? placeholder}
        autoComplete="off"
        spellCheck={false}
        className="h-12 rounded-2xl border-border bg-card pl-10 pr-4 text-[15px]"
      />
    </div>
  );
}
