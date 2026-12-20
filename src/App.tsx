import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AppShell } from "@/components/layout/AppShell";
import {
  AuthProvider,
  RequireAuth,
  RequireRole,
} from "@/lib/auth";
import type { UserRole } from "@/lib/validation";
import Login from "./pages/Login";
import ChangePassword from "./pages/ChangePassword";
import Index from "./pages/Index";
import Shipments from "./pages/Shipments";
import ShipmentDetail from "./pages/ShipmentDetail";
import Orders from "./pages/Orders";
import OrderDetail from "./pages/OrderDetail";
import Packing from "./pages/Packing";
import OrderPacking from "./pages/OrderPacking";
import Invoice from "./pages/Invoice";
import Database from "./pages/Database";
import Backups from "./pages/Backups";
import Inventory from "./pages/Inventory";
import Customers from "./pages/Customers";
import Suppliers from "./pages/Suppliers";
import Invoices from "./pages/Invoices";
import Reports from "./pages/Reports";
import Users from "./pages/Users";
import AuditLogs from "./pages/AuditLogs";
import Settings from "./pages/Settings";
import NotFound from "./pages/NotFound";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

const MANAGER_ROLES: UserRole[] = ["admin", "manager"];

const App = () => (
  <QueryClientProvider client={queryClient}>
    <AuthProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner position="top-center" richColors />
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />

            <Route
              element={
                <RequireAuth>
                  <AppShell />
                </RequireAuth>
              }
            >
              <Route path="/" element={<Index />} />
              <Route path="/shipments" element={<Shipments />} />
              <Route path="/shipments/:id" element={<ShipmentDetail />} />
              <Route
                path="/orders"
                element={
                  <RequireRole roles={MANAGER_ROLES}>
                    <Orders />
                  </RequireRole>
                }
              />
              <Route
                path="/orders/:id"
                element={
                  <RequireRole roles={MANAGER_ROLES}>
                    <OrderDetail />
                  </RequireRole>
                }
              />
              <Route path="/packing" element={<Packing />} />
              <Route path="/packing/:id" element={<OrderPacking />} />
              <Route
                path="/invoices"
                element={
                  <RequireRole roles={MANAGER_ROLES}>
                    <Invoices />
                  </RequireRole>
                }
              />
              <Route
                path="/reports"
                element={
                  <RequireRole roles={MANAGER_ROLES}>
                    <Reports />
                  </RequireRole>
                }
              />
              <Route path="/inventory" element={<Inventory />} />
              <Route
                path="/customers"
                element={
                  <RequireRole roles={MANAGER_ROLES}>
                    <Customers />
                  </RequireRole>
                }
              />
              <Route
                path="/suppliers"
                element={
                  <RequireRole roles={MANAGER_ROLES}>
                    <Suppliers />
                  </RequireRole>
                }
              />
              <Route
                path="/users"
                element={
                  <RequireRole roles={MANAGER_ROLES}>
                    <Users />
                  </RequireRole>
                }
              />
              <Route
                path="/audit-logs"
                element={
                  <RequireRole roles={MANAGER_ROLES}>
                    <AuditLogs />
                  </RequireRole>
                }
              />
              <Route
                path="/settings"
                element={
                  <RequireRole roles={MANAGER_ROLES}>
                    <Settings />
                  </RequireRole>
                }
              />
              <Route
                path="/database"
                element={
                  <RequireRole roles={["admin"]}>
                    <Database />
                  </RequireRole>
                }
              />
              <Route
                path="/database/backups"
                element={
                  <RequireRole roles={["admin"]}>
                    <Backups />
                  </RequireRole>
                }
              />
              <Route path="/account/password" element={<ChangePassword />} />
            </Route>

            {/* Invoice renders outside the shell so printing only shows the sheets */}
            <Route
              path="/orders/:id/invoice"
              element={
                <RequireAuth>
                  <RequireRole roles={MANAGER_ROLES}>
                    <Invoice />
                  </RequireRole>
                </RequireAuth>
              }
            />

            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </AuthProvider>
  </QueryClientProvider>
);

export default App;
