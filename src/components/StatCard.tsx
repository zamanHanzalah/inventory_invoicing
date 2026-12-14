import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Tone = "teal" | "amber" | "plain";

const TONES: Record<Tone, string> = {
  teal: "bg-primary text-primary-foreground border-primary",
  amber: "bg-accent text-accent-foreground border-accent",
  plain: "bg-card text-foreground border-border/80",
};

export function StatCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = "plain",
}: {
  label: string;
  value: string;
  hint?: string;
  icon?: LucideIcon;
  tone?: Tone;
}) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-3xl border p-5 shadow-[0_18px_40px_-34px_hsl(173_45%_20%)]",
        TONES[tone],
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p
          className={cn(
            "font-mono text-[11px] font-medium uppercase tracking-[0.16em]",
            tone === "plain" ? "text-muted-foreground" : "opacity-80",
          )}
        >
          {label}
        </p>
        {Icon ? (
          <span
            className={cn(
              "grid h-9 w-9 place-items-center rounded-2xl",
              tone === "plain" ? "bg-secondary text-primary" : "bg-white/15",
            )}
          >
            <Icon className="h-[18px] w-[18px]" />
          </span>
        ) : null}
      </div>

      <p className="mt-4 font-mono text-[30px] font-semibold leading-none tracking-tight sm:text-[34px]">
        {value}
      </p>

      {hint ? (
        <p
          className={cn(
            "mt-2 text-[13px]",
            tone === "plain" ? "text-muted-foreground" : "opacity-80",
          )}
        >
          {hint}
        </p>
      ) : null}
    </div>
  );
}
