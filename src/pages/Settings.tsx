import { Link } from "react-router-dom";
import { Database, KeyRound, ShieldCheck, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { RoleBadge } from "@/components/RoleBadge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/lib/auth";
import { useHealth } from "@/lib/queries";

const PERMISSIONS: Array<{ role: string; access: string }> = [
  {
    role: "Admin",
    access:
      "Everything an Admin or Manager can access, plus the admin-only Database console (inspect tables and safely clear operational data).",
  },
  {
    role: "Manager",
    access:
      "Full workspace access: Dashboard (with Pending Orders), Inventory (Shipments, Inventory), Sales (Orders management, Packing, Invoices), Contacts (Customers, Suppliers), and Administration (Users, Audit Logs, Settings).",
  },
  {
    role: "Employee",
    access:
      "Dashboard work summary, Active Shipments (IMEI intake), read-only Inventory Search, and Packing (scan requested IMEIs into draft orders and mark packed). No Orders management, Invoices, Customers, Suppliers, Users, Audit Logs, Settings, or Database.",
  },
];

/**
 * Data-classification note: what employees can and cannot see. Employee-facing
 * payloads mask IMEIs (last 6 digits only) and customer/supplier names, and
 * never include prices, contact details or supplier identity.
 */
const EMPLOYEE_DATA_NOTE =
  "Employees receive stock counts, masked IMEIs (last 6 digits) and a masked customer name on packing and shipment screens — never full IMEI lists, supplier identity, contact details or prices. The Inventory Search screen is the one place employees can look up a full IMEI, and it returns no financial or order-link data.";

export default function Settings() {
  const { user } = useAuth();
  const { data: health, isLoading, isError } = useHealth();

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        eyebrow="Administration"
        title="Settings"
        description="Workspace health, session security and a quick reference for what each role can access."
      />

      {user?.usesDefaultPassword ? (
        <div className="mb-5 flex flex-col gap-3 rounded-3xl border border-[hsl(36_80%_70%)] bg-[hsl(36_90%_90%)] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[hsl(26_72%_28%)] text-white">
              <KeyRound className="h-5 w-5" />
            </span>
            <div>
              <p className="font-semibold text-[hsl(26_72%_24%)]">
                Default admin password is still active
              </p>
              <p className="mt-0.5 text-[14px] leading-relaxed text-[hsl(26_72%_30%)]">
                Replace the seeded <span className="font-mono">admin</span>{" "}
                password with one only you know.
              </p>
            </div>
          </div>
          <Button
            asChild
            className="h-11 w-fit shrink-0 rounded-2xl bg-[hsl(26_72%_28%)] px-5 text-white hover:bg-[hsl(26_72%_22%)]"
          >
            <Link to="/account/password">Change password</Link>
          </Button>
        </div>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <section className="panel p-5">
          <div className="flex items-center gap-2.5">
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-primary/10 text-primary">
              <ShieldCheck className="h-5 w-5" />
            </span>
            <div>
              <p className="eyebrow">Account</p>
              <h2 className="font-display text-lg font-semibold tracking-tight">
                Session security
              </h2>
            </div>
          </div>
          {user ? (
            <dl className="mt-4 space-y-2.5 text-[15px]">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">Signed in as</dt>
                <dd className="font-semibold">{user.username}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">Role</dt>
                <dd>
                  <RoleBadge role={user.role} />
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">Session cookie</dt>
                <dd className="font-mono text-[13px]">HttpOnly · SameSite=Lax</dd>
              </div>
            </dl>
          ) : null}
          <Button
            asChild
            variant="outline"
            className="mt-4 h-11 w-full rounded-2xl border-border bg-card"
          >
            <Link to="/account/password">Change password</Link>
          </Button>
        </section>

        <section className="panel p-5">
          <div className="flex items-center gap-2.5">
            <span className="grid h-10 w-10 place-items-center rounded-2xl bg-primary/10 text-primary">
              <Database className="h-5 w-5" />
            </span>
            <div>
              <p className="eyebrow">Local backend</p>
              <h2 className="font-display text-lg font-semibold tracking-tight">
                Database &amp; migrations
              </h2>
            </div>
          </div>

          {isLoading ? (
            <div className="mt-4 space-y-2.5">
              <Skeleton className="h-9 rounded-xl" />
              <Skeleton className="h-9 rounded-xl" />
              <Skeleton className="h-9 rounded-xl" />
            </div>
          ) : isError || !health ? (
            <p className="mt-4 text-[15px] text-destructive">
              Health information could not be loaded.
            </p>
          ) : (
            <dl className="mt-4 space-y-2.5 text-[15px]">
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">Status</dt>
                <dd
                  className={
                    health.ok
                      ? "font-semibold text-[hsl(173_60%_22%)]"
                      : "font-semibold text-destructive"
                  }
                >
                  {health.ok ? "Healthy" : "Error"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">Migrations applied</dt>
                <dd className="font-mono tabular-nums">{health.migrations ?? "—"}</dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">Database file</dt>
                <dd
                  className="max-w-[60%] truncate font-mono text-[13px]"
                  title={health.database}
                >
                  {health.database ?? "—"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-4">
                <dt className="text-muted-foreground">Session secret</dt>
                <dd className="font-mono text-[13px]">
                  {health.sessionSecret === "env" ? "from env" : "ephemeral"}
                </dd>
              </div>
            </dl>
          )}

          {health?.sessionSecret === "ephemeral" ? (
            <p className="mt-4 flex items-start gap-2 rounded-2xl border border-[hsl(36_80%_70%)] bg-[hsl(36_90%_93%)] px-3.5 py-2.5 text-[13px] leading-relaxed text-[hsl(26_72%_28%)]">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Set <span className="font-mono">SESSION_SECRET</span> in{" "}
                <span className="font-mono">.env</span> so sessions survive
                server restarts.
              </span>
            </p>
          ) : null}
        </section>
      </div>

      <section className="panel mt-4 p-5">
        <p className="eyebrow">Role reference</p>
        <h2 className="mt-1 font-display text-lg font-semibold tracking-tight">
          What each role can access
        </h2>
        <ul className="mt-4 space-y-3">
          {PERMISSIONS.map((entry) => (
            <li
              key={entry.role}
              className="rounded-2xl border border-border/80 bg-secondary/30 px-4 py-3 text-[15px] leading-relaxed"
            >
              <span className="font-semibold">{entry.role}:</span>{" "}
              <span className="text-muted-foreground">{entry.access}</span>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
          Permissions are enforced on the server for every API request as well
          as in the navigation — changing the URL or calling the API directly
          still returns 403 when a role is not allowed.
        </p>
        <p className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
          {EMPLOYEE_DATA_NOTE}
        </p>
      </section>
    </div>
  );
}
