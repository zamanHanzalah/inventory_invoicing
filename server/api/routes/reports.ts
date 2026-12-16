import { Router } from "express";
import { and, asc, desc, eq, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { db } from "../../db/client";
import {
  inventoryItems,
  invoices,
  orderItems,
  orders,
  phoneModels,
} from "../../db/schema";
import { round2 } from "../orderData";
import { requireAuth, requireManager } from "../middleware/auth";
import {
  combine,
  dateRangeFilter,
  offsetOf,
  paged,
  parseListQuery,
  resolveSort,
  textMatch,
} from "../query";

export const reportsRouter = Router();

// Reports expose money (revenue, cost, profit, margin) and are manager-only.
reportsRouter.use("/reports", requireAuth, requireManager);

type RealizedRow = {
  id: number;
  modelName: string;
  unitsSold: number;
  revenue: number;
  cost: number;
};

type StockRow = {
  id: number;
  inStock: number;
  stockValue: number;
};

type ReportFilters = {
  q: string;
  dateFrom: string | null;
  dateTo: string | null;
};

/**
 * Realized (invoiced) figures per phone type: revenue from order_items and
 * exact unit cost from the sold inventory_items snapshots. Date-filtered by
 * the invoice's created_at.
 */
function realizedByModel(modelIds: number[] | null, filters: ReportFilters): Map<number, RealizedRow> {
  const revenueFilters = combine([
    eq(orders.status, "invoiced"),
    dateRangeFilter(invoices.createdAt, filters),
    modelIds
      ? sql`${orderItems.phoneModelId} in (${sql.join(
          modelIds.map((id) => sql`${id}`),
          sql`, `,
        )})`
      : undefined,
  ]);

  const revenueRows = db
    .select({
      id: orderItems.phoneModelId,
      modelName: phoneModels.modelName,
      revenue: sql<number>`coalesce(sum(${orderItems.quantity} * ${orderItems.unitPrice}), 0)`,
    })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .innerJoin(invoices, eq(invoices.orderId, orders.id))
    .innerJoin(phoneModels, eq(phoneModels.id, orderItems.phoneModelId))
    .where(revenueFilters)
    .groupBy(orderItems.phoneModelId)
    .all();

  const costFilters = combine([
    eq(orders.status, "invoiced"),
    eq(inventoryItems.status, "sold"),
    dateRangeFilter(invoices.createdAt, filters),
    modelIds
      ? sql`${inventoryItems.phoneModelId} in (${sql.join(
          modelIds.map((id) => sql`${id}`),
          sql`, `,
        )})`
      : undefined,
  ]);

  const costRows = db
    .select({
      id: inventoryItems.phoneModelId,
      unitsSold: sql<number>`count(*)`,
      cost: sql<number>`coalesce(sum(${inventoryItems.cost}), 0)`,
    })
    .from(inventoryItems)
    .innerJoin(orders, eq(orders.id, inventoryItems.orderId))
    .innerJoin(invoices, eq(invoices.orderId, orders.id))
    .where(costFilters)
    .groupBy(inventoryItems.phoneModelId)
    .all();

  const byModel = new Map<number, RealizedRow>();
  for (const row of revenueRows) {
    byModel.set(Number(row.id), {
      id: Number(row.id),
      modelName: row.modelName,
      unitsSold: 0,
      revenue: round2(Number(row.revenue)),
      cost: 0,
    });
  }
  for (const row of costRows) {
    const existing = byModel.get(Number(row.id)) ?? {
      id: Number(row.id),
      modelName: "",
      unitsSold: 0,
      revenue: 0,
      cost: 0,
    };
    existing.unitsSold = Number(row.unitsSold);
    existing.cost = round2(Number(row.cost));
    byModel.set(Number(row.id), existing);
  }
  // Fill model name for cost-only entries.
  if (byModel.size > 0) {
    const missing = [...byModel.values()].filter((row) => !row.modelName);
    if (missing.length > 0) {
      const names = db
        .select({ id: phoneModels.id, modelName: phoneModels.modelName })
        .from(phoneModels)
        .all();
      const nameMap = new Map(names.map((n) => [Number(n.id), n.modelName]));
      for (const row of missing) {
        row.modelName = nameMap.get(row.id) ?? "";
      }
    }
  }
  return byModel;
}

/** Current stock figures per phone type (not date-filtered). */
function stockByModel(modelIds: number[] | null): Map<number, StockRow> {
  const filters = combine([
    eq(inventoryItems.status, "in_stock"),
    modelIds
      ? sql`${inventoryItems.phoneModelId} in (${sql.join(
          modelIds.map((id) => sql`${id}`),
          sql`, `,
        )})`
      : undefined,
  ]);
  const rows = db
    .select({
      id: inventoryItems.phoneModelId,
      inStock: sql<number>`count(*)`,
      stockValue: sql<number>`coalesce(sum(${inventoryItems.cost}), 0)`,
    })
    .from(inventoryItems)
    .where(filters)
    .groupBy(inventoryItems.phoneModelId)
    .all();
  const byModel = new Map<number, StockRow>();
  for (const row of rows) {
    byModel.set(Number(row.id), {
      id: Number(row.id),
      inStock: Number(row.inStock),
      stockValue: round2(Number(row.stockValue)),
    });
  }
  return byModel;
}

type ReportRow = {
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

function classifyMargin(revenue: number, profit: number): number | null {
  if (!Number.isFinite(revenue) || revenue <= 0) return null;
  return round2((profit / revenue) * 100);
}

/** Builds the full per-phone-type rows for the current filters. */
function buildReportRows(filters: ReportFilters): ReportRow[] {
  // Models in scope: those matching the search query (all when empty).
  const matchingModels = db
    .select({ id: phoneModels.id, modelName: phoneModels.modelName })
    .from(phoneModels)
    .where(textMatch(filters.q, [phoneModels.modelName]))
    .all();

  const modelIds = matchingModels.map((m) => Number(m.id));
  if (modelIds.length === 0) return [];

  const realized = realizedByModel(modelIds, filters);
  const stock = stockByModel(modelIds);

  const rows: ReportRow[] = modelIds.map((id) => {
    const name = matchingModels.find((m) => Number(m.id) === id)?.modelName ?? "";
    const r = realized.get(id);
    const s = stock.get(id);
    const revenue = r?.revenue ?? 0;
    const cost = r?.cost ?? 0;
    const unitsSold = r?.unitsSold ?? 0;
    const profit = round2(revenue - cost);
    return {
      id,
      modelName: name,
      unitsSold,
      revenue,
      cost,
      profit,
      margin: classifyMargin(revenue, profit),
      inStock: s?.inStock ?? 0,
      stockValue: s?.stockValue ?? 0,
      hasCost: unitsSold === 0 ? true : cost > 0 || revenue > 0,
    };
  });

  // Hide models with no activity at all (no sales and no stock).
  return rows.filter((row) => row.unitsSold > 0 || row.inStock > 0);
}

reportsRouter.get("/reports/by-phone-type", (req, res) => {
  const list = parseListQuery(req);
  const filters: ReportFilters = {
    q: list.q,
    dateFrom: list.dateFrom,
    dateTo: list.dateTo,
  };

  const rows = buildReportRows(filters);

  const sortColumns: Record<string, SQL | AnyColumn | string> = {
    modelName: "modelName",
    sold: "unitsSold",
    revenue: "revenue",
    cost: "cost",
    profit: "profit",
    margin: "margin",
    inStock: "inStock",
    stockValue: "stockValue",
  };
  const sort = resolveSort(sortColumns, req, "profit", "desc");
  const sortKey = sort.key as keyof ReportRow;

  const sorted = [...rows].sort((a, b) => {
    const av = a[sortKey];
    const bv = b[sortKey];
    if (typeof av === "string" && typeof bv === "string") {
      return sort.dir === "asc" ? av.localeCompare(bv) : bv.localeCompare(av);
    }
    const an = typeof av === "number" ? av : -Infinity;
    const bn = typeof bv === "number" ? bv : -Infinity;
    return sort.dir === "asc" ? an - bn : bn - an;
  });

  const start = offsetOf(list);
  const page = sorted.slice(start, start + list.pageSize);

  res.json(paged(page, sorted.length, list));
});

reportsRouter.get("/reports/summary", (req, res) => {
  const list = parseListQuery(req);
  const rows = buildReportRows({
    q: list.q,
    dateFrom: list.dateFrom,
    dateTo: list.dateTo,
  });

  const totals = rows.reduce(
    (acc, row) => {
      acc.revenue += row.revenue;
      acc.cost += row.cost;
      acc.profit += row.profit;
      acc.unitsSold += row.unitsSold;
      acc.inStock += row.inStock;
      acc.stockValue += row.stockValue;
      return acc;
    },
    {
      revenue: 0,
      cost: 0,
      profit: 0,
      unitsSold: 0,
      inStock: 0,
      stockValue: 0,
    },
  );
  totals.revenue = round2(totals.revenue);
  totals.cost = round2(totals.cost);
  totals.profit = round2(totals.profit);
  totals.stockValue = round2(totals.stockValue);

  const performers = rows.filter((row) => row.unitsSold > 0);
  const byMargin = [...performers]
    .filter((row) => row.margin !== null)
    .sort((a, b) => (b.margin ?? 0) - (a.margin ?? 0));
  const byProfit = [...performers].sort((a, b) => b.profit - a.profit);

  res.json({
    ...totals,
    margin: classifyMargin(totals.revenue, totals.profit),
    topByMargin: byMargin.slice(0, 3),
    topByProfit: byProfit.slice(0, 3),
    bottomByMargin: byMargin.slice(-3).reverse(),
  });
});
