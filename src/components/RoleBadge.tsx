import type { UserRole } from "@/lib/validation";
import { cn } from "@/lib/utils";

const ROLE_STYLES: Record<UserRole, string> = {
  admin: "border-primary/25 bg-primary/10 text-primary",
  manager: "border-[hsl(36_75%_70%)] bg-[hsl(36_90%_92%)] text-[hsl(26_72%_28%)]",
  employee: "border-border bg-secondary text-secondary-foreground",
};

const ROLE_LABELS: Record<UserRole, string> = {
  admin: "Admin",
  manager: "Manager",
  employee: "Employee",
};

export function RoleBadge({
  role,
  className,
}: {
  role: UserRole;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[12px] font-semibold uppercase tracking-[0.06em]",
        ROLE_STYLES[role],
        className,
      )}
    >
      {ROLE_LABELS[role]}
    </span>
  );
}
