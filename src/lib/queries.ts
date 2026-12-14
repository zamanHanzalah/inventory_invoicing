import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./api";

export type InventoryStatus = "in_stock" | "sold";
export type OrderStatus = "draft" | "packed" | "invoiced";

export type ShipmentSummary = {
  id: number;
  shipmentDate: string;
  supplierName: string;
  notes: string | null;
  modelCount: number;
  totalUnits: number;
  inStock: number;
  sold: number;
};

export type ShipmentImei = {
  id: number;
  imei: string;
  status: InventoryStatus;
  receivedAt: string;
  soldAt: string | null;
  orderId: number | null;
  phoneModelId: number;
};

export type ShipmentModel = {
  id: number;
  modelName: string;
  unitPrice: number;
  createdAt: string;
  total: number;
  inStock: number;
  sold: number;
  imeis: ShipmentImei[];
};

export type ShipmentDetail = {
  id: number;
  shipmentDate: string;
  supplierName: string;
  notes: string | null;
  models: ShipmentModel[];
};

export type OrderSummary = {
  id: number;
  orderNumber: string;
  customerName: string;
  customerContact: string | null;
  createdAt: string;
  status: OrderStatus;
  itemCount: number;
  imeiCount: number;
  total: number;
};

export type OrderLine = {
  id: number;
  phoneModelId: number;
  modelName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
};

export type PackedUnit = {
  id: number;
  imei: string;
  status: InventoryStatus;
  soldAt: string | null;
  phoneModelId: number;
  modelName: string;
  unitPrice: number;
};

export type OrderDetail = {
  id: number;
  orderNumber: string;
  customerName: string;
  customerContact: string | null;
  createdAt: string;
  status: OrderStatus;
  lines: OrderLine[];
  units: PackedUnit[];
  totalUnits: number;
  grandTotal: number;
};

export type InvoiceGroup = {
  phoneModelId: number;
  modelName: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  imeis: string[];
};

export type InvoicePayload = {
  order: {
    id: number;
    orderNumber: string;
    customerName: string;
    customerContact: string | null;
    createdAt: string;
    status: OrderStatus;
  };
  invoiceDate: string;
  lines: OrderLine[];
  groups: InvoiceGroup[];
  totalUnits: number;
  grandTotal: number;
};

export type ModelCatalogueRow = {
  id: number;
  modelName: string;
  unitPrice: number;
  shipmentId: number;
  supplierName: string;
  shipmentDate: string;
  total: number;
  inStock: number;
  sold: number;
};

export type InventoryRow = {
  id: number;
  imei: string;
  status: InventoryStatus;
  receivedAt: string;
  soldAt: string | null;
  orderId: number | null;
  phoneModelId: number;
  modelName: string;
  unitPrice: number;
  supplierName: string;
  shipmentDate: string;
  orderNumber: string | null;
};

export type InventoryResponse = {
  items: InventoryRow[];
  total: number;
  page: number;
  pageSize: number;
  counts: { inStock: number; sold: number };
};

export type Stats = {
  inStock: number;
  sold: number;
  invoicedValue: number;
  shipments: number;
  orders: { draft: number; packed: number; invoiced: number };
};

export type IntakeResult = {
  input: string;
  imei: string;
  ok: boolean;
  message?: string;
};

export type IntakeResponse = {
  added: number;
  rejected: number;
  results: IntakeResult[];
};

export type InventoryFilters = {
  q: string;
  status: "" | InventoryStatus;
  modelId: string;
  page: number;
};

function post<T>(path: string, body: unknown): Promise<T> {
  return apiFetch<T>(path, { method: "POST", body: JSON.stringify(body) });
}

function useInvalidateAll() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries();
}

/* ---------------------------------------------------------------- shipments */

export function useShipments() {
  return useQuery({
    queryKey: ["shipments"],
    queryFn: () => apiFetch<ShipmentSummary[]>("/shipments"),
  });
}

export function useShipment(id: number | null) {
  return useQuery({
    queryKey: ["shipment", id],
    queryFn: () => apiFetch<ShipmentDetail>(`/shipments/${id}`),
    enabled: id !== null && Number.isFinite(id),
  });
}

export function useCreateShipment() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: {
      shipmentDate: string;
      supplierName: string;
      notes?: string;
    }) => post<ShipmentSummary>("/shipments", values),
    onSuccess: invalidate,
  });
}

export function useAddModel(shipmentId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: { modelName: string; unitPrice: number }) =>
      post<ShipmentModel>(`/shipments/${shipmentId}/models`, values),
    onSuccess: invalidate,
  });
}

export function useDeleteModel() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (modelId: number) =>
      apiFetch<{ ok: true }>(`/models/${modelId}`, { method: "DELETE" }),
    onSuccess: invalidate,
  });
}

export function useAddImeis() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (variables: { modelId: number; imeis: string[] }) =>
      post<IntakeResponse>(`/models/${variables.modelId}/imeis`, {
        imeis: variables.imeis,
      }),
    onSuccess: invalidate,
  });
}

export function useModels() {
  return useQuery({
    queryKey: ["models"],
    queryFn: () => apiFetch<ModelCatalogueRow[]>("/models"),
  });
}

/* ------------------------------------------------------------------- orders */

export function useOrders() {
  return useQuery({
    queryKey: ["orders"],
    queryFn: () => apiFetch<OrderSummary[]>("/orders"),
  });
}

export function useOrder(id: number | null) {
  return useQuery({
    queryKey: ["order", id],
    queryFn: () => apiFetch<OrderDetail>(`/orders/${id}`),
    enabled: id !== null && Number.isFinite(id),
  });
}

export function useNextOrderNumber(enabled = true) {
  return useQuery({
    queryKey: ["orders", "next-number"],
    queryFn: () => apiFetch<{ orderNumber: string }>("/orders/next-number"),
    enabled,
    staleTime: 0,
  });
}

export function useCreateOrder() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: {
      orderNumber: string;
      customerName: string;
      customerContact?: string;
    }) => post<OrderDetail>("/orders", values),
    onSuccess: invalidate,
  });
}

export function useScanImei(orderId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (imei: string) => post<OrderDetail>(`/orders/${orderId}/scan`, { imei }),
    onSuccess: invalidate,
  });
}

export function useUnscanImei(orderId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (inventoryItemId: number) =>
      apiFetch<OrderDetail>(`/orders/${orderId}/items/${inventoryItemId}`, {
        method: "DELETE",
      }),
    onSuccess: invalidate,
  });
}

export function usePackOrder(orderId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: () => post<OrderDetail>(`/orders/${orderId}/pack`, {}),
    onSuccess: invalidate,
  });
}

export function useInvoiceOrder(orderId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: () => post<InvoicePayload>(`/orders/${orderId}/invoice`, {}),
    onSuccess: invalidate,
  });
}

export function useInvoice(orderId: number | null, enabled = true) {
  return useQuery({
    queryKey: ["invoice", orderId],
    queryFn: () => apiFetch<InvoicePayload>(`/orders/${orderId}/invoice`),
    enabled: enabled && orderId !== null && Number.isFinite(orderId),
  });
}

/* ---------------------------------------------------------------- inventory */

export function useInventory(filters: InventoryFilters) {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("status", filters.status);
  if (filters.modelId) params.set("modelId", filters.modelId);
  params.set("page", String(filters.page));

  return useQuery({
    queryKey: ["inventory", filters],
    queryFn: () =>
      apiFetch<InventoryResponse>(`/inventory?${params.toString()}`),
  });
}

export function useStats() {
  return useQuery({
    queryKey: ["stats"],
    queryFn: () => apiFetch<Stats>("/stats"),
  });
}
