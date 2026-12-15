import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  Boxes,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  PackageSearch,
  Receipt,
  ScanLine,
  ScrollText,
  Settings,
  Smartphone,
  Users,
  UserCog,
  Factory,
  KeyRound,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { RoleBadge } from "@/components/RoleBadge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { UserRole } from "@/lib/validation";

type NavItem = {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
  roles: UserRole[];
};

const ALL: UserRole[] = ["admin", "manager", "employee"];
const MANAGERS: UserRole[] = ["admin", "manager"];

const NAV: NavItem[] = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true, roles: ALL },
  { to: "/shipments", label: "Shipments", icon: Boxes, roles: MANAGERS },
  { to: "/models", label: "Models", icon: Smartphone, roles: MANAGERS },
  { to: "/orders", label: "Orders", icon: ClipboardList, roles: ALL },
  { to: "/invoices", label: "Invoices", icon: Receipt, roles: MANAGERS },
  { to: "/inventory", label: "Inventory", icon: PackageSearch, roles: ALL },
  { to: "/customers", label: "Customers", icon: Users, roles: MANAGERS },
  { to: "/suppliers", label: "Suppliers", icon: Factory, roles: MANAGERS },
  { to: "/users", label: "Users", icon: UserCog, roles: MANAGERS },
  { to: "/audit-logs", label: "Audit log", icon: ScrollText, roles: MANAGERS },
  { to: "/settings", label: "Settings", icon: Settings, roles: MANAGERS },
];

export function AppShell() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();

  if (!user) return null;

  const navItems = NAV.filter((item) => item.roles.includes(user.role));

  const handleLogout = async () => {
    await logout();
    toast.success("Signed out.");
    navigate("/login", { replace: true });
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="no-print sticky top-0 z-30 border-b border-border/70 bg-background/90 backdrop-blur">
        <div className="mx-auto max-w-7xl px-4 pt-3 md:px-6">
          <div className="flex items-center gap-4">
            <Link to="/" className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-2xl bg-primary text-primary-foreground shadow-[inset_0_-3px_0_hsl(173_70%_12%)]">
                <ScanLine className="h-5 w-5" />
              </span>
              <span className="leading-tight">
                <span className="block font-display text-lg font-bold tracking-tight">
                  Ledger
                </span>
                <span className="eyebrow hidden sm:block">
                  Phone inventory &amp; invoicing
                </span>
              </span>
            </Link>

            <div className="ml-auto">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label="Account menu"
                    className="flex items-center gap-2.5 rounded-full border border-border/80 bg-card px-3 py-1.5 text-left transition-colors hover:border-primary/40 focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <span className="grid h-8 w-8 place-items-center rounded-full bg-primary/10 font-mono text-sm font-semibold uppercase text-primary">
                      {user.username.slice(0, 1)}
                    </span>
                    <span className="hidden leading-tight sm:block">
                      <span className="block text-[14px] font-semibold">
                        {user.username}
                      </span>
                      <span className="block text-[12px] text-muted-foreground">
                        {user.role}
                      </span>
                    </span>
                    <RoleBadge role={user.role} className="hidden md:inline-flex" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 rounded-2xl">
                  <DropdownMenuLabel className="flex flex-col gap-1">
                    <span className="text-[15px] font-semibold">{user.username}</span>
                    <RoleBadge role={user.role} className="w-fit" />
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => navigate("/account/password")}
                    className="cursor-pointer py-2.5 text-[14px]"
                  >
                    <KeyRound className="mr-2 h-4 w-4" />
                    Change password
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => void handleLogout()}
                    className="cursor-pointer py-2.5 text-[14px] text-destructive focus:text-destructive"
                  >
                    <LogOut className="mr-2 h-4 w-4" />
                    Log out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          <nav
            aria-label="Main navigation"
            className="no-scrollbar -mx-1 mt-3 flex items-center gap-1 overflow-x-auto pb-2"
          >
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    "shrink-0 rounded-full px-4 py-2 text-[14px] font-medium transition-colors",
                    isActive
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                  )
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      {user.usesDefaultPassword ? (
        <div className="no-print border-b border-[hsl(36_80%_70%)] bg-[hsl(36_90%_90%)]">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between md:px-6">
            <p className="text-[15px] font-medium text-[hsl(26_72%_24%)]">
              You are still using the default admin password. Change it now to
              keep this workspace secure.
            </p>
            <Button
              asChild
              size="sm"
              className="h-10 w-fit rounded-2xl bg-[hsl(26_72%_28%)] px-4 text-[14px] text-white hover:bg-[hsl(26_72%_22%)]"
            >
              <Link to="/account/password">Change password</Link>
            </Button>
          </div>
        </div>
      ) : null}

      <main className="mx-auto w-full max-w-7xl px-4 pb-20 pt-6 md:px-6 md:pb-16">
        <Outlet />
      </main>
    </div>
  );
}
