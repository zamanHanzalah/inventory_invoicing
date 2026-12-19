import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Loader2, ShieldAlert } from "lucide-react";
import { apiFetch, ApiError } from "./api";
import type { UserRole } from "./validation";
import { Button } from "@/components/ui/button";

export type AuthUser = {
  id: number;
  username: string;
  role: UserRole;
  isActive: boolean;
  usesDefaultPassword: boolean;
};

type AuthContextValue = {
  user: AuthUser | null;
  isLoading: boolean;
  canManage: boolean;
  login: (username: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refresh: () => Promise<unknown>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();

  const meQuery = useQuery({
    queryKey: ["me"],
    queryFn: async (): Promise<AuthUser | null> => {
      try {
        return await apiFetch<AuthUser>("/auth/me");
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    retry: false,
    staleTime: 30_000,
  });

  useEffect(() => {
    const onUnauthorized = () => {
      queryClient.setQueryData(["me"], null);
    };
    window.addEventListener("auth:unauthorized", onUnauthorized);
    return () => window.removeEventListener("auth:unauthorized", onUnauthorized);
  }, [queryClient]);

  const login = useCallback(
    async (username: string, password: string) => {
      const user = await apiFetch<AuthUser>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      queryClient.setQueryData(["me"], user);
      return user;
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await apiFetch("/auth/logout", { method: "POST", body: "{}" });
    } catch {
      // Clear the client state even if the network call failed.
    }
    queryClient.setQueryData(["me"], null);
    queryClient.removeQueries({
      predicate: (query) => query.queryKey[0] !== "me",
    });
  }, [queryClient]);

  const refresh = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ["me"] }),
    [queryClient],
  );

  const value = useMemo<AuthContextValue>(() => {
    const user = meQuery.data ?? null;
    return {
      user,
      isLoading: meQuery.isLoading,
      canManage: user?.role === "admin" || user?.role === "manager",
      login,
      logout,
      refresh,
    };
  }, [meQuery.data, meQuery.isLoading, login, logout, refresh]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }
  return context;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return (
      <div className="grid min-h-screen place-items-center bg-background">
        <div className="flex items-center gap-3 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span className="text-sm font-medium">Checking your session…</span>
        </div>
      </div>
    );
  }

  if (!user) {
    const next = `${location.pathname}${location.search}`;
    const target =
      next && next !== "/" && next !== "/login"
        ? `/login?next=${encodeURIComponent(next)}`
        : "/login";
    return <Navigate to={target} replace />;
  }

  // An account that still holds a one-time password (seeded admin, or an
  // admin/manager reset) cannot use the rest of the app until it rotates it —
  // the server refuses every other endpoint anyway.
  if (user.usesDefaultPassword && location.pathname !== PASSWORD_ROUTE) {
    return <Navigate to={PASSWORD_ROUTE} replace />;
  }

  return <>{children}</>;
}

export const PASSWORD_ROUTE = "/account/password";

export function ForbiddenPanel() {
  return (
    <div className="panel mx-auto max-w-lg p-8 text-center">
      <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-destructive/10 text-destructive">
        <ShieldAlert className="h-7 w-7" />
      </span>
      <p className="eyebrow mt-5">Access restricted</p>
      <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight">
        You don't have permission to view this page
      </h1>
      <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
        Your account role doesn't include access to this area. If you think this
        is a mistake, ask an administrator to review your role.
      </p>
      <Button asChild className="mt-6 h-11 rounded-2xl px-5">
        <Link to="/">Back to dashboard</Link>
      </Button>
    </div>
  );
}

export function RequireRole({
  roles,
  children,
}: {
  roles: UserRole[];
  children: ReactNode;
}) {
  const { user } = useAuth();
  if (!user) return null;
  if (!roles.includes(user.role)) return <ForbiddenPanel />;
  return <>{children}</>;
}
