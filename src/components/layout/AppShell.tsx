import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  BarChart3,
  Boxes,
  ClipboardList,
  Contact,
  Database as DatabaseIcon,
  Factory,
  HardDriveDownload,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  PackageCheck,
  PackageSearch,
  PanelLeftClose,
  PanelLeftOpen,
  Receipt,
  ScanLine,
  ScrollText,
  Settings,
  ShieldCheck,
  ShoppingCart,
  UserCog,
  Users,
  Warehouse,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useAuth, type AuthUser } from "@/lib/auth";
import { RoleBadge } from "@/components/RoleBadge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import type { UserRole } from "@/lib/validation";

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  roles: UserRole[];
};

type NavGroup = {
  id: string;
  label: string;
  icon: LucideIcon;
  /** Standalone groups render as a single unlabelled item block (with divider). */
  standalone?: boolean;
  items: NavItem[];
};

const ALL: UserRole[] = ["admin", "manager", "employee"];
const MANAGERS: UserRole[] = ["admin", "manager"];
const ADMINS: UserRole[] = ["admin"];

const DASHBOARD_ITEM: NavItem = {
  to: "/",
  label: "Dashboard",
  icon: LayoutDashboard,
  end: true,
  roles: ALL,
};

const EMPLOYEE_GROUPS: NavGroup[] = [
  {
    id: "inventory",
    label: "Inventory",
    icon: Warehouse,
    items: [
      { to: "/shipments", label: "Active Shipments", icon: Boxes, roles: ALL },
      { to: "/inventory", label: "Inventory Search", icon: PackageSearch, roles: ALL },
    ],
  },
  {
    id: "sales",
    label: "Sales",
    icon: ShoppingCart,
    items: [
      { to: "/packing", label: "Packing", icon: PackageCheck, roles: ALL },
    ],
  },
];

const MANAGER_GROUPS: NavGroup[] = [
  {
    id: "inventory",
    label: "Inventory",
    icon: Warehouse,
    items: [
      { to: "/shipments", label: "Shipments", icon: Boxes, roles: ALL },
      { to: "/inventory", label: "Inventory", icon: PackageSearch, roles: ALL },
    ],
  },
  {
    id: "sales",
    label: "Sales",
    icon: ShoppingCart,
    items: [
      { to: "/orders", label: "Orders", icon: ClipboardList, roles: MANAGERS },
      { to: "/packing", label: "Packing", icon: PackageCheck, roles: ALL },
      { to: "/invoices", label: "Invoices", icon: Receipt, roles: MANAGERS },
      { to: "/reports", label: "Reports", icon: BarChart3, roles: MANAGERS },
    ],
  },
  {
    id: "contacts",
    label: "Contacts",
    icon: Contact,
    items: [
      { to: "/customers", label: "Customers", icon: Users, roles: MANAGERS },
      { to: "/suppliers", label: "Suppliers", icon: Factory, roles: MANAGERS },
    ],
  },
  {
    id: "administration",
    label: "Administration",
    icon: ShieldCheck,
    items: [
      { to: "/users", label: "Users", icon: UserCog, roles: MANAGERS },
      { to: "/audit-logs", label: "Audit Logs", icon: ScrollText, roles: MANAGERS },
      { to: "/settings", label: "Settings", icon: Settings, roles: MANAGERS },
    ],
  },
];

const DATABASE_GROUP: NavGroup = {
  id: "database",
  label: "Database",
  icon: DatabaseIcon,
  standalone: true,
  items: [
    { to: "/database", label: "Database", icon: DatabaseIcon, roles: ADMINS, end: true },
    { to: "/database/backups", label: "Backups", icon: HardDriveDownload, roles: ADMINS },
  ],
};

function navGroupsForRole(role: UserRole): NavGroup[] {
  if (role === "employee") return EMPLOYEE_GROUPS;
  if (role === "admin") return [...MANAGER_GROUPS, DATABASE_GROUP];
  return MANAGER_GROUPS;
}

const SIDEBAR_STORAGE_KEY = "ledger.sidebar.collapsed";

function AccountMenu({
  user,
  compact = false,
  onLogout,
  onNavigate,
}: {
  user: AuthUser;
  compact?: boolean;
  onLogout: () => Promise<void>;
  onNavigate?: () => void;
}) {
  const navigate = useNavigate();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label="Account menu"
          title={compact ? `${user.username} · ${user.role}` : undefined}
          className={cn(
            "flex min-w-0 items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 text-left transition-colors hover:border-accent/50 hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-accent",
            compact ? "h-10 w-10 justify-center p-0" : "w-full px-3 py-2.5",
          )}
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent font-mono text-sm font-bold uppercase text-[hsl(26_72%_16%)]">
            {user.username.slice(0, 1)}
          </span>
          {!compact ? (
            <span className="min-w-0 flex-1 leading-tight">
              <span className="block truncate text-[14px] font-semibold text-[hsl(40_45%_95%)]">
                {user.username}
              </span>
              <span className="mt-1 block">
                <RoleBadge
                  role={user.role}
                  className="border-white/15 bg-white/10 text-[hsl(40_40%_92%)]"
                />
              </span>
            </span>
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side={compact ? "bottom" : "top"}
        align={compact ? "end" : "start"}
        className="w-60 rounded-2xl"
      >
        <DropdownMenuLabel className="flex flex-col gap-1">
          <span className="text-[15px] font-semibold">{user.username}</span>
          <RoleBadge role={user.role} className="w-fit" />
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            onNavigate?.();
            navigate("/account/password");
          }}
          className="cursor-pointer py-2.5 text-[14px]"
        >
          <KeyRound className="mr-2 h-4 w-4" />
          Change password
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            onNavigate?.();
            void onLogout();
          }}
          className="cursor-pointer py-2.5 text-[14px] text-destructive focus:text-destructive"
        >
          <LogOut className="mr-2 h-4 w-4" />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function NavRow({
  item,
  collapsed,
  onNavigate,
}: {
  item: NavItem;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        cn(
          "relative flex items-center rounded-xl text-[14.5px] font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent",
          collapsed ? "h-11 justify-center px-0" : "gap-3 px-3 py-2.5",
          isActive
            ? "bg-accent text-[hsl(26_72%_15%)] shadow-[0_10px_24px_-16px_hsl(36_92%_45%)]"
            : "text-[hsl(40_35%_82%)] hover:bg-white/10 hover:text-white",
        )
      }
    >
      {({ isActive }) => (
        <>
          <span
            aria-hidden="true"
            className={cn(
              "absolute -left-3 top-1/2 h-6 w-1 -translate-y-1/2 rounded-r-full bg-accent transition-opacity",
              isActive ? "opacity-100" : "opacity-0",
            )}
          />
          <Icon className="h-[18px] w-[18px] shrink-0" aria-hidden="true" />
          <span className={cn("truncate", collapsed && "sr-only")}>
            {item.label}
          </span>
        </>
      )}
    </NavLink>
  );
}

function SidebarContent({
  collapsed,
  groups,
  user,
  onLogout,
  onToggleCollapse,
  onNavigate,
}: {
  collapsed: boolean;
  groups: NavGroup[];
  user: AuthUser;
  onLogout: () => Promise<void>;
  onToggleCollapse?: () => void;
  onNavigate?: () => void;
}) {
  return (
    <>
      <div
        className={cn(
          "flex items-center gap-3 border-b border-white/10 pb-4 pt-5",
          collapsed ? "flex-col gap-2 px-2" : "px-4",
        )}
      >
        <Link
          to="/"
          onClick={onNavigate}
          className="flex min-w-0 items-center gap-3"
          title="Ledger"
        >
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-accent text-[hsl(26_72%_15%)] shadow-[inset_0_-3px_0_hsl(36_80%_38%)]">
            <ScanLine className="h-5 w-5" aria-hidden="true" />
          </span>
          {!collapsed ? (
            <span className="min-w-0 leading-tight">
              <span className="block font-display text-lg font-bold tracking-tight text-[hsl(40_45%_96%)]">
                Ledger
              </span>
              <span className="block font-mono text-[10px] font-medium uppercase tracking-[0.14em] text-[hsl(40_30%_68%)]">
                Warehouse ops
              </span>
            </span>
          ) : null}
        </Link>
        {onToggleCollapse ? (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className={cn(
              "grid h-8 w-8 shrink-0 place-items-center rounded-xl text-[hsl(40_35%_78%)] transition-colors hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent",
              !collapsed && "ml-auto",
            )}
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        ) : null}
      </div>

      <nav
        aria-label="Main navigation"
        className={cn(
          "flex-1 overflow-y-auto py-4",
          collapsed ? "space-y-2 px-3" : "space-y-5 px-3",
        )}
      >
        <div>
          {!collapsed ? (
            <p className="mb-1.5 px-3 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[hsl(40_30%_64%)]">
              Overview
            </p>
          ) : null}
          <NavRow item={DASHBOARD_ITEM} collapsed={collapsed} onNavigate={onNavigate} />
        </div>

        {groups.map((group) => {
          const GroupIcon = group.icon;
          return (
            <div key={group.id}>
              {collapsed ? (
                <div className="mx-2 mb-2 h-px bg-white/10" aria-hidden="true" />
              ) : group.standalone ? (
                <div
                  className="mx-3 mb-2 h-px bg-white/10"
                  aria-hidden="true"
                />
              ) : (
                <p className="mb-1.5 flex items-center gap-1.5 px-3 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[hsl(40_30%_64%)]">
                  <GroupIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  {group.label}
                </p>
              )}
              <div className="space-y-1">
                {group.items.map((item) => (
                  <NavRow
                    key={item.to}
                    item={item}
                    collapsed={collapsed}
                    onNavigate={onNavigate}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </nav>

      <div
        className={cn(
          "border-t border-white/10",
          collapsed ? "flex flex-col items-center gap-2 p-2.5" : "p-3",
        )}
      >
        <div className={cn("flex items-center gap-2", collapsed ? "flex-col" : "w-full")}>
          <div className={cn(!collapsed && "min-w-0 flex-1")}>
            <AccountMenu
              user={user}
              compact={collapsed}
              onLogout={onLogout}
              onNavigate={onNavigate}
            />
          </div>
          <button
            type="button"
            onClick={() => void onLogout()}
            aria-label="Log out"
            title="Log out"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-xl text-[hsl(40_35%_78%)] transition-colors hover:bg-destructive/25 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </>
  );
}

export function AppShell() {
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(collapsed));
    } catch {
      // Ignore storage failures (private mode, etc.).
    }
  }, [collapsed]);

  if (!user) return null;

  const visibleGroups = navGroupsForRole(user.role)
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item.roles.includes(user.role)),
    }))
    .filter((group) => group.items.length > 0);

  const handleLogout = async () => {
    await logout();
    toast.success("Signed out.");
    navigate("/login", { replace: true });
  };

  return (
    <div className="min-h-screen bg-background [overflow-x:clip] lg:flex">
      <aside
        className={cn(
          "no-print sticky top-0 hidden h-screen shrink-0 flex-col overflow-hidden bg-[hsl(173_45%_12%)] text-[hsl(40_45%_93%)] shadow-[18px_0_48px_-36px_hsl(173_60%_10%)] transition-[width] duration-200 lg:flex",
          collapsed ? "w-[76px]" : "w-[264px]",
        )}
      >
        <SidebarContent
          collapsed={collapsed}
          groups={visibleGroups}
          user={user}
          onLogout={handleLogout}
          onToggleCollapse={() => setCollapsed((value) => !value)}
        />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-border/70 bg-background/95 px-4 py-3 backdrop-blur lg:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-border/80 bg-card text-foreground transition-colors hover:border-primary/40 focus:outline-none focus:ring-2 focus:ring-ring"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <Link to="/" className="flex min-w-0 items-center gap-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
                <ScanLine className="h-4 w-4" aria-hidden="true" />
              </span>
              <span className="truncate font-display text-lg font-bold tracking-tight">
                Ledger
              </span>
            </Link>
          </div>
          <div className="flex shrink-0 items-center gap-2 rounded-2xl border border-border/80 bg-card p-1.5">
            <AccountMenu
              user={user}
              compact
              onLogout={handleLogout}
              onNavigate={() => setMobileOpen(false)}
            />
          </div>
        </header>

        {user.usesDefaultPassword ? (
          <div className="no-print border-b border-[hsl(36_80%_70%)] bg-[hsl(36_90%_90%)]">
            <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between md:px-6">
              <p className="text-[15px] font-medium text-[hsl(26_72%_24%)]">
                Your account still uses a one-time password. Choose a new one to
                unlock the workspace.
              </p>
              <button
                type="button"
                onClick={() => navigate("/account/password")}
                className="inline-flex h-10 w-fit items-center rounded-2xl bg-[hsl(26_72%_28%)] px-4 text-[14px] font-medium text-white transition-colors hover:bg-[hsl(26_72%_22%)]"
              >
                Change password
              </button>
            </div>
          </div>
        ) : null}

        <main className="mx-auto w-full max-w-7xl px-4 pb-20 pt-6 md:px-6 md:pb-16">
          <Outlet />
        </main>
      </div>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent
          side="left"
          className="flex w-[290px] max-w-[86vw] flex-col gap-0 border-0 bg-[hsl(173_45%_12%)] p-0 text-[hsl(40_45%_93%)] [&>button]:text-[hsl(40_45%_93%)] [&>button:hover]:text-white"
        >
          <SheetHeader className="sr-only">
            <SheetTitle>Navigation</SheetTitle>
            <SheetDescription>Main navigation</SheetDescription>
          </SheetHeader>
          <SidebarContent
            collapsed={false}
            groups={visibleGroups}
            user={user}
            onLogout={async () => {
              setMobileOpen(false);
              await handleLogout();
            }}
            onNavigate={() => setMobileOpen(false)}
          />
        </SheetContent>
      </Sheet>
    </div>
  );
}
