import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch } from "./api";
import type {
  PartyFormValues,
  ShipmentStatus,
  UserRole,
} from "./validation";
import type { AuthUser } from "./auth";

export type { ShipmentStatus, UserRole };

export type Paged<T> = {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
};

export type InventoryStatus = "in_stock" | "sold";
export type OrderStatus = "draft" | "packed" | "invoiced";

export type Party = {
  id: number;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};
export type Customer = Party;
export type Supplier = Party;

export type UserRow = {
  id: number;
  username: string;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ShipmentSummary = {
  id: number;
  shipmentDate: string;
  supplierId: number | null;
  supplierName: string | null;
  notes: string | null;
  status: ShipmentStatus;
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
  createdAt: string;
  cost: number | null;
  total: number;
  inStock: number;
  sold: number;
  imeis: ShipmentImei[];
  reused?: boolean;
};

export type ShipmentDetail = {
  id: number;
  shipmentDate: string;
  supplierId: number | null;
  supplierName: string | null;
  supplierContactPerson: string | null;
  supplierPhone: string | null;
  supplierEmail: string | null;
  notes: string | null;
  status: ShipmentStatus;
  models: ShipmentModel[];
};

export type OrderSummary = {
  id: number;
  orderNumber: string;
  customerId: number;
  customerName: string;
  customerContactPerson: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  createdAt: string;
  packedAt: string | null;
  status: OrderStatus;
  invoiceNumber: string | null;
  phoneCount: number;
  imeiCount: number;
  pricedCount: number;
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

/** Scanned IMEIs of one phone type in an order, priced once the manager sets it. */
export type OrderScannedGroup = {
  phoneModelId: number;
  modelName: string;
  scannedCount: number;
  lineId: number | null;
  unitPrice: number | null;
  lineTotal: number | null;
  imeis: string[];
};

export type PackedUnit = {
  id: number;
  imei: string;
  status: InventoryStatus;
  soldAt: string | null;
  phoneModelId: number;
  modelName: string;
  unitPrice: number | null;
};

export type OrderDetail = {
  id: number;
  orderNumber: string;
  customerId: number;
  customerName: string;
  customerContactPerson: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  invoiceNumber: string | null;
  createdAt: string;
  packedAt: string | null;
  status: OrderStatus;
  lines: OrderLine[];
  scannedGroups: OrderScannedGroup[];
  units: PackedUnit[];
  totalUnits: number;
  scannedUnits: number;
  phoneCount: number;
  pricedCount: number;
  missingPrices: number;
  isReadyToPack: boolean;
  grandTotal: number;
};

export type PackingOrderSummary = {
  id: number;
  orderNumber: string;
  customerName: string;
  createdAt: string;
  status: OrderStatus;
  scannedUnits: number;
  phoneCount: number;
  pricedCount: number;
  missingPrices: number;
  isReadyToPack: boolean;
};

export type PackingScannedGroup = {
  phoneModelId: number;
  modelName: string;
  scannedCount: number;
  lineId: number | null;
  unitPrice: number | null;
  lineTotal: number | null;
  imeis: string[];
};

export type PackingOrderUnit = {
  id: number;
  imei: string;
  status: InventoryStatus;
  soldAt: string | null;
  phoneModelId: number;
  modelName: string;
  unitPrice: number | null;
};

export type PackingOrderDetail = {
  id: number;
  orderNumber: string;
  customerName: string;
  customerContactPerson?: string | null;
  customerPhone?: string | null;
  customerEmail?: string | null;
  createdAt: string;
  status: OrderStatus;
  scannedUnits: number;
  phoneCount: number;
  isReadyToPack: boolean;
  scannedGroups: PackingScannedGroup[];
  units: PackingOrderUnit[];
  grandTotal: number | null;
  invoiceNumber: string | null;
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
  invoice: {
    id: number;
    invoiceNumber: string;
    createdAt: string;
    totalUnits: number;
    grandTotal: number;
    createdBy: number | null;
  };
  invoiceNumber: string;
  order: {
    id: number;
    orderNumber: string;
    customerId: number;
    customerName: string;
    customerContactPerson: string | null;
    customerPhone: string | null;
    customerEmail: string | null;
    createdAt: string;
    status: OrderStatus;
  };
  invoiceDate: string;
  lines: OrderLine[];
  groups: InvoiceGroup[];
  totalUnits: number;
  grandTotal: number;
};

export type InvoiceListRow = {
  id: number;
  invoiceNumber: string;
  orderId: number;
  orderNumber: string;
  customerId: number;
  customerName: string;
  totalUnits: number;
  grandTotal: number;
  createdAt: string;
  createdBy: number | null;
  createdByUsername: string | null;
};

export type ModelCatalogueRow = {
  id: number;
  modelName: string;
  createdAt: string;
  total: number;
  inStock: number;
  sold: number;
};

export type InventoryRow = {
  id: number;
  imei: string;
  status: InventoryStatus;
  /** Null for employees — they only get day-level `receivedDate`. */
  receivedAt: string | null;
  receivedDate: string;
  soldAt: string | null;
  orderId: number | null;
  phoneModelId: number;
  modelName: string;
  unitPrice: number | null;
  shipmentId: number | null;
  supplierName: string | null;
  shipmentDate: string | null;
  orderNumber: string | null;
};

export type InventoryShipmentOption = {
  id: number;
  shipmentDate: string;
  supplierName: string | null;
};

export type InventoryModelOption = {
  id: number;
  modelName: string;
  shipmentId: number | null;
  shipmentDate: string | null;
  supplierName: string | null;
};

export type InventoryResponse = Paged<InventoryRow> & {
  counts: { inStock: number; sold: number };
  shipments: InventoryShipmentOption[];
  models: InventoryModelOption[];
};

export type Stats = {
  inStock: number;
  sold?: number;
  activeShipments?: number;
  draftOrders?: number;
  orders?: { draft: number; packed: number; invoiced: number };
  invoicedValue?: number;
  shipments?: number;
};

export type DatabaseTableInfo = {
  name: string;
  label: string;
  rowCount: number;
  clearable: boolean;
  lockedReason: string | null;
  clearRule: string | null;
};

export type DatabaseTableData = {
  table: string;
  label: string;
  columns: Array<{ name: string; type: string }>;
  items: Array<Record<string, unknown>>;
  total: number;
  page: number;
  pageSize: number;
  clearable: boolean;
  lockedReason: string | null;
  clearRule: string | null;
};

export type BackupKind = "automatic" | "manual";

export type BackupRow = {
  id: number;
  name: string | null;
  kind: BackupKind;
  rowCount: number;
  sizeBytes: number;
  createdBy: number | null;
  createdByUsername: string | null;
  createdAt: string;
};

export type BackupListResponse = Paged<BackupRow> & {
  latestAutomaticAt: string | null;
};

export type BackupFilters = ListFilters & {
  kind?: string;
  dateFrom?: string;
  dateTo?: string;
};

export type DatabaseClearResult = {
  ok: true;
  target: "table" | "preset";
  table?: string;
  preset?: string;
  cleared: Record<string, number>;
  skipped: Record<string, number>;
  releasedImeis: number;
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
  shipmentId?: number;
};

export type ScanBatchResponse = {
  added: number;
  rejected: number;
  results: IntakeResult[];
};

export type AuditLogRow = {
  id: number;
  userId: number | null;
  username: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: string | null;
  createdAt: string;
};

export type HealthInfo = {
  ok: boolean;
  database?: string;
  migrations?: number;
  sessionSecret?: "env" | "ephemeral";
};

export type ListFilters = {
  q?: string;
  page?: number;
  pageSize?: number;
  sortBy?: string;
  sortDir?: "asc" | "desc";
};

export type ShipmentFilters = ListFilters & {
  dateFrom?: string;
  dateTo?: string;
  supplierId?: string;
  status?: string;
};

export type ModelFilters = ListFilters & {
  shipmentId?: string;
};

export type OrderFilters = ListFilters & {
  status?: string;
  customerId?: string;
  dateFrom?: string;
  dateTo?: string;
};

export type InvoiceFilters = ListFilters & {
  dateFrom?: string;
  dateTo?: string;
};

export type InventoryFilters = ListFilters & {
  status?: string;
  modelId?: string;
  shipmentId?: string;
  dateFrom?: string;
  dateTo?: string;
};

export type UserFilters = ListFilters & {
  role?: string;
  status?: string;
};

export type AuditFilters = ListFilters & {
  action?: string;
  entityType?: string;
  userId?: string;
  username?: string;
  shipmentId?: string;
  dateFrom?: string;
  dateTo?: string;
};

type QueryParams = Record<string, string | number | undefined | null>;

function qs(params: QueryParams): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

function post<T>(path: string, body: unknown): Promise<T> {
  return apiFetch<T>(path, { method: "POST", body: JSON.stringify(body) });
}

function patch<T>(path: string, body: unknown): Promise<T> {
  return apiFetch<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}

function useInvalidateAll() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries();
}

/* -------------------------------------------------------------------- auth */

export function useChangePassword() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (values: { currentPassword: string; newPassword: string }) =>
      post<AuthUser>("/auth/change-password", values),
    onSuccess: (user) => {
      queryClient.setQueryData(["me"], user);
    },
  });
}

/* --------------------------------------------------------------- customers */

export function useCustomers(filters: ListFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["customers", params],
    queryFn: () => apiFetch<Paged<Customer>>(`/customers${qs(params)}`),
    enabled,
  });
}

export function useCreateCustomer() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: PartyFormValues) => post<Customer>("/customers", values),
    onSuccess: invalidate,
  });
}

export function useUpdateCustomer() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (variables: { id: number; values: PartyFormValues }) =>
      patch<Customer>(`/customers/${variables.id}`, variables.values),
    onSuccess: invalidate,
  });
}

export function useDeleteCustomer() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ ok: true }>(`/customers/${id}`, { method: "DELETE" }),
    onSuccess: invalidate,
  });
}

/* --------------------------------------------------------------- suppliers */

export function useSuppliers(filters: ListFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["suppliers", params],
    queryFn: () => apiFetch<Paged<Supplier>>(`/suppliers${qs(params)}`),
    enabled,
  });
}

export function useCreateSupplier() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: PartyFormValues) => post<Supplier>("/suppliers", values),
    onSuccess: invalidate,
  });
}

export function useUpdateSupplier() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (variables: { id: number; values: PartyFormValues }) =>
      patch<Supplier>(`/suppliers/${variables.id}`, variables.values),
    onSuccess: invalidate,
  });
}

export function useDeleteSupplier() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ ok: true }>(`/suppliers/${id}`, { method: "DELETE" }),
    onSuccess: invalidate,
  });
}

/* ---------------------------------------------------------------- shipments */

export function useShipments(filters: ShipmentFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    supplierId: filters.supplierId,
    status: filters.status,
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["shipments", params],
    queryFn: () => apiFetch<Paged<ShipmentSummary>>(`/shipments${qs(params)}`),
    enabled,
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
      supplierId: number;
      notes?: string;
    }) => post<ShipmentSummary>("/shipments", values),
    onSuccess: invalidate,
  });
}

export function useAddModel(shipmentId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: { modelName: string; cost: number }) =>
      post<ShipmentModel>(`/shipments/${shipmentId}/models`, values),
    onSuccess: invalidate,
  });
}

export function useUpdateModelCost(shipmentId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: { modelId: number; cost: number }) =>
      patch<{ id: number; modelName: string; cost: number; updatedUnits: number }>(
        `/shipments/${shipmentId}/models/${values.modelId}/cost`,
        { cost: values.cost },
      ),
    onSuccess: invalidate,
  });
}

export function useDeleteShipment() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (shipmentId: number) =>
      apiFetch<{ ok: true }>(`/shipments/${shipmentId}`, { method: "DELETE" }),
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

export function useUpdateShipmentStatus(shipmentId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (status: ShipmentStatus) =>
      patch<{
        id: number;
        shipmentDate: string;
        supplierId: number;
        supplierName: string;
        status: ShipmentStatus;
      }>(`/shipments/${shipmentId}/status`, { status }),
    onSuccess: invalidate,
  });
}

export type BulkImportCheckResponse = {
  models: Array<{
    name: string;
    matchedModelId: number | null;
    matchedModelName: string | null;
    onShipment: boolean;
    existingCost: number | null;
  }>;
  imeis: { alreadyInDb: string[]; alreadySold: string[] };
  counts: { alreadyInDb: number; alreadySold: number };
};

export type BulkImportRequest = {
  fileName: string;
  sheets: string[];
  models: Array<{ name: string; cost: number }>;
  /** [modelIndex, sheetIndex, rowNumber, imei] */
  rows: Array<[number, number, number, string]>;
};

export type BulkImportResponse = {
  imported: number;
  skipped: number;
  modelsImported: number;
  models: Array<{
    id: number;
    name: string;
    cost: number;
    created: boolean;
    importedCount: number;
  }>;
  skippedReasons: Array<{
    modelIndex: number;
    sheetIndex: number;
    sheetName: string;
    rowNumber: number;
    imei: string;
    outcome: string;
    reason: string;
  }>;
  counts: {
    invalidFormat: number;
    missingModel: number;
    duplicateInFile: number;
    alreadyInDb: number;
    alreadySold: number;
  };
};

export function useBulkImportCheck(shipmentId: number) {
  return useMutation({
    mutationFn: (values: { modelNames: string[]; imeis: string[]; sheets: string[] }) =>
      post<BulkImportCheckResponse>(`/shipments/${shipmentId}/bulk-import/check`, values),
  });
}

export function useBulkImport(shipmentId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: BulkImportRequest) =>
      post<BulkImportResponse>(`/shipments/${shipmentId}/bulk-import`, values),
    onSuccess: invalidate,
  });
}

export function useAddImeis() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (variables: { modelId: number; shipmentId?: number; imeis: string[] }) =>
      post<IntakeResponse>(`/models/${variables.modelId}/imeis`, {
        imeis: variables.imeis,
        shipmentId: variables.shipmentId,
      }),
    onSuccess: invalidate,
  });
}

export function useModels(filters: ModelFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    shipmentId: filters.shipmentId,
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["models", params],
    queryFn: () => apiFetch<Paged<ModelCatalogueRow>>(`/models${qs(params)}`),
    enabled,
  });
}

/** Shared phone type catalogue (manager-only). */
export function useModelCatalogue() {
  return useModels({ page: 1, pageSize: 100, sortBy: "modelName", sortDir: "asc" });
}

/* ------------------------------------------------------------------- orders */

export function useOrders(filters: OrderFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    status: filters.status,
    customerId: filters.customerId,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["orders", params],
    queryFn: () => apiFetch<Paged<OrderSummary>>(`/orders${qs(params)}`),
    enabled,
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
    mutationFn: (values: { orderNumber: string; customerId: number }) =>
      post<OrderDetail>("/orders", values),
    onSuccess: invalidate,
  });
}

export function useUpdateOrderCustomer(orderId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (customerId: number) =>
      patch<OrderDetail>(`/orders/${orderId}`, { customerId }),
    onSuccess: invalidate,
  });
}

export function useDeleteOrder() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (orderId: number) =>
      apiFetch<{ ok: true; releasedUnits: number }>(`/orders/${orderId}`, {
        method: "DELETE",
      }),
    onSuccess: invalidate,
  });
}

/** Set the selling price for a phone type that has scanned IMEIs in the order. */
export function useSetOrderItemPrice(orderId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: { phoneModelId: number; unitPrice: number }) =>
      post<OrderDetail>(`/orders/${orderId}/items`, values),
    onSuccess: invalidate,
  });
}

export function useUpdateOrderItem(orderId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (variables: { itemId: number; values: { unitPrice: number } }) =>
      patch<OrderDetail>(`/orders/${orderId}/items/${variables.itemId}`, variables.values),
    onSuccess: invalidate,
  });
}

/* ------------------------------------------------------------------ packing */

export function usePackingOrders(filters: OrderFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["packing-orders", params],
    queryFn: () => apiFetch<Paged<PackingOrderSummary>>(`/packing/orders${qs(params)}`),
    enabled,
  });
}

export function usePackingOrder(id: number | null) {
  return useQuery({
    queryKey: ["packing-order", id],
    queryFn: () => apiFetch<PackingOrderDetail>(`/packing/orders/${id}`),
    enabled: id !== null && Number.isFinite(id),
    retry: false,
  });
}

export function useScanImei(orderId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (imei: string) =>
      post<PackingOrderDetail>(`/packing/orders/${orderId}/scan`, { imei }),
    onSuccess: invalidate,
  });
}

export function useScanBatch(orderId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (imeis: string[]) =>
      post<ScanBatchResponse>(`/packing/orders/${orderId}/scan-batch`, { imeis }),
    onSuccess: invalidate,
  });
}

export function useUnscanImei(orderId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (inventoryItemId: number) =>
      apiFetch<PackingOrderDetail>(
        `/packing/orders/${orderId}/items/${inventoryItemId}`,
        { method: "DELETE" },
      ),
    onSuccess: invalidate,
  });
}

export function usePackOrder(orderId: number) {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: () => post<PackingOrderDetail>(`/packing/orders/${orderId}/pack`, {}),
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
    retry: false,
  });
}

/* ----------------------------------------------------------------- invoices */

export function useInvoices(filters: InvoiceFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["invoices", params],
    queryFn: () => apiFetch<Paged<InvoiceListRow>>(`/invoices${qs(params)}`),
    enabled,
  });
}

/* ---------------------------------------------------------------- inventory */

export function useInventory(filters: InventoryFilters) {
  const params: QueryParams = {
    q: filters.q,
    status: filters.status,
    modelId: filters.modelId,
    shipmentId: filters.shipmentId,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    page: filters.page ?? 1,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["inventory", params],
    queryFn: () => apiFetch<InventoryResponse>(`/inventory${qs(params)}`),
  });
}

export function useStats(enabled = true) {
  return useQuery({
    queryKey: ["stats"],
    queryFn: () => apiFetch<Stats>("/stats"),
    enabled,
  });
}

/* ------------------------------------------------------------------ reports */

export type ReportFilters = ListFilters & {
  dateFrom?: string;
  dateTo?: string;
};

export type ReportRow = {
  id: number;
  modelName: string;
  unitsSold: number;
  revenue: number;
  cost: number;
  profit: number;
  margin: number | null;
  inStock: number;
  stockValue: number;
  hasCost: boolean;
};

export type ReportSummary = {
  revenue: number;
  cost: number;
  profit: number;
  margin: number | null;
  unitsSold: number;
  inStock: number;
  stockValue: number;
  topByMargin: ReportRow[];
  topByProfit: ReportRow[];
  bottomByMargin: ReportRow[];
};

export function useReportByPhoneType(filters: ReportFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["reports", "by-phone-type", params],
    queryFn: () =>
      apiFetch<Paged<ReportRow>>(`/reports/by-phone-type${qs(params)}`),
    enabled,
  });
}

export function useReportSummary(filters: ReportFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
  };
  return useQuery({
    queryKey: ["reports", "summary", params],
    queryFn: () => apiFetch<ReportSummary>(`/reports/summary${qs(params)}`),
    enabled,
  });
}

/* -------------------------------------------------------------------- users */

export function useUsers(filters: UserFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    role: filters.role,
    status: filters.status,
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["users", params],
    queryFn: () => apiFetch<Paged<UserRow>>(`/users${qs(params)}`),
    enabled,
  });
}

export function useCreateUser() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: { username: string; password: string; role: UserRole }) =>
      post<UserRow>("/users", values),
    onSuccess: invalidate,
  });
}

export function useUpdateUser() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (variables: {
      id: number;
      values: { role?: UserRole; isActive?: boolean };
    }) => patch<UserRow>(`/users/${variables.id}`, variables.values),
    onSuccess: invalidate,
  });
}

export function useResetUserPassword() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (variables: { id: number; password: string }) =>
      post<{ ok: true }>(`/users/${variables.id}/password`, {
        password: variables.password,
      }),
    onSuccess: invalidate,
  });
}

export function useDeleteAllUsers() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: () =>
      apiFetch<{ ok: true; deleted: number; deletedUsernames: string[] }>(
        "/users",
        { method: "DELETE" },
      ),
    onSuccess: invalidate,
  });
}

/* --------------------------------------------------------------- audit logs */

export function useAuditLogs(filters: AuditFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    action: filters.action,
    entityType: filters.entityType,
    userId: filters.userId,
    username: filters.username,
    shipmentId: filters.shipmentId,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["audit-logs", params],
    queryFn: () => apiFetch<Paged<AuditLogRow>>(`/audit-logs${qs(params)}`),
    enabled,
  });
}

/* ---------------------------------------------------------------- database */

export function useDatabaseTables(enabled = true) {
  return useQuery({
    queryKey: ["database-tables"],
    queryFn: () => apiFetch<{ tables: DatabaseTableInfo[] }>("/admin/database/tables"),
    enabled,
  });
}

export function useDatabaseTable(
  table: string | null,
  filters: { page?: number; pageSize?: number; sortBy?: string; sortDir?: "asc" | "desc" } = {},
  enabled = true,
) {
  const params: QueryParams = {
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["database-table", table, params],
    queryFn: () =>
      apiFetch<DatabaseTableData>(
        `/admin/database/tables/${encodeURIComponent(table ?? "")}${qs(params)}`,
      ),
    enabled: enabled && Boolean(table),
  });
}

export function useClearDatabaseData() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: {
      target: "table" | "preset";
      table?: string;
      preset?: "wipe_all" | "packing_queue" | "unused_stock" | "safe_reset";
      confirmation: string;
      password: string;
    }) => post<DatabaseClearResult>("/admin/database/clear", values),
    onSuccess: invalidate,
  });
}

/* ------------------------------------------------------------------ backups */

export function useBackups(filters: BackupFilters = {}, enabled = true) {
  const params: QueryParams = {
    q: filters.q,
    kind: filters.kind,
    dateFrom: filters.dateFrom,
    dateTo: filters.dateTo,
    page: filters.page,
    pageSize: filters.pageSize,
    sortBy: filters.sortBy,
    sortDir: filters.sortDir,
  };
  return useQuery({
    queryKey: ["backups", params],
    queryFn: () =>
      apiFetch<BackupListResponse>(`/admin/database/backups${qs(params)}`),
    enabled,
  });
}

export function useCreateBackup() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (values: { name?: string }) =>
      post<BackupRow>("/admin/database/backups", values),
    onSuccess: invalidate,
  });
}

export function useDeleteBackup() {
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: (id: number) =>
      apiFetch<{ ok: true }>(`/admin/database/backups/${id}`, {
        method: "DELETE",
      }),
    onSuccess: invalidate,
  });
}

/** Downloads a backup's JSON payload and triggers a browser save. */
export async function downloadBackup(backup: {
  id: number;
  name: string | null;
  kind: BackupKind;
}): Promise<void> {
  const response = await fetch(`/api/admin/database/backups/${backup.id}/download`, {
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new Error(`Download failed with status ${response.status}.`);
  }
  const blob = await response.blob();
  const slug = (backup.name || backup.kind)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "backup";
  const filename = `backup-${backup.id}-${slug}.json`;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/* ------------------------------------------------------------------- health */

export function useHealth(enabled = true) {
  return useQuery({
    queryKey: ["health"],
    queryFn: () => apiFetch<HealthInfo>("/health"),
    enabled,
  });
}
