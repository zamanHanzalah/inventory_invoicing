import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function MonoChip({
  children,
  className,
  title,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-xl border border-border/80 bg-secondary/60 px-2.5 py-1 font-mono text-[12px] font-medium tracking-[0.06em] text-foreground/85",
        className,
      )}
    >
      {children}
    </span>
  );
}
