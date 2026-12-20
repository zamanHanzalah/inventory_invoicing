import { Router } from "express";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/client";
import { backups, users } from "../../db/schema";
import { AppError, badRequest, notFound, parseBody } from "../errors";
import { logAudit } from "../audit";
import { currentUser, requireAdmin, requireAuth } from "../middleware/auth";
import {
  combine,
  dateRangeFilter,
  firstString,
  offsetOf,
  paged,
  parseListQuery,
  positiveIntParam,
  resolveSort,
  textMatch,
} from "../query";
import {
  createBackup,
  manualBackupAllowed,
  markManualBackup,
  summarizeBackup,
} from "../backups";
import { backupNameSchema } from "../../../src/lib/validation";
import { z } from "zod";

export const backupsRouter = Router();

backupsRouter.use("/admin/database/backups", requireAuth, requireAdmin);

const createSchema = z.object({
  name: backupNameSchema,
});

function slugify(value: string): string {
  const slug = value
    .normalize("NFKD")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return slug || "backup";
}

backupsRouter.get("/admin/database/backups", async (req, res) => {
  const list = parseListQuery(req);
  const kindRaw = firstString(req.query.kind).trim().toLowerCase();
  const kind =
    kindRaw === "automatic" || kindRaw === "manual" ? kindRaw : null;

  const filters = combine([
    textMatch(list.q, [backups.name]),
    kind ? eq(backups.kind, kind) : undefined,
    dateRangeFilter(backups.createdAt, list),
  ]);

  const sort = resolveSort(
    {
      createdAt: backups.createdAt,
      name: backups.name,
      kind: backups.kind,
      sizeBytes: backups.sizeBytes,
      rowCount: backups.rowCount,
      id: backups.id,
    },
    req,
    "createdAt",
    "desc",
  );

  const totalRows = await db
    .select({ count: sql<number>`count(*)` })
    .from(backups)
    .where(filters);
  const total = Number(totalRows[0]?.count ?? 0);

  // Summary columns only — the JSON payload is never sent in list responses.
  const rows = await db
    .select({
      id: backups.id,
      name: backups.name,
      kind: backups.kind,
      rowCount: backups.rowCount,
      sizeBytes: backups.sizeBytes,
      createdBy: backups.createdBy,
      createdAt: backups.createdAt,
      createdByUsername: users.username,
    })
    .from(backups)
    .leftJoin(users, eq(users.id, backups.createdBy))
    .where(filters)
    .orderBy(
      sort.dir === "asc" ? asc(sort.column) : desc(sort.column),
      desc(backups.id),
    )
    .limit(list.pageSize)
    .offset(offsetOf(list));

  const latestAutomatic = await db
    .select({ createdAt: backups.createdAt })
    .from(backups)
    .where(eq(backups.kind, "automatic"))
    .orderBy(desc(backups.createdAt), desc(backups.id))
    .limit(1);

  res.json({
    ...paged(rows, total, list),
    latestAutomaticAt: latestAutomatic[0]?.createdAt ?? null,
  });
});

backupsRouter.post("/admin/database/backups", async (req, res) => {
  const actor = currentUser(req);
  const input = parseBody(createSchema, req.body);

  if (!manualBackupAllowed()) {
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Please wait a moment before taking another backup.",
    );
  }
  markManualBackup();

  const backup = await createBackup({
    kind: "manual",
    name: input.name ?? null,
    userId: actor.id,
  });

  res.status(201).json({
    ...summarizeBackup(backup),
    createdByUsername: actor.username,
  });
});

backupsRouter.get("/admin/database/backups/:id/download", async (req, res) => {
  const id = positiveIntParam(req.params.id) ?? 0;
  if (!id) throw badRequest("Invalid backup id.");

  const rows = await db.select().from(backups).where(eq(backups.id, id));
  const backup = rows[0];
  if (!backup) throw notFound("Backup not found.", "BACKUP_NOT_FOUND");

  const filename = `backup-${backup.id}-${slugify(backup.name ?? backup.kind)}.json`;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${filename}"`,
  );
  res.setHeader("Cache-Control", "no-store");
  res.send(backup.payload);
});

backupsRouter.delete("/admin/database/backups/:id", async (req, res) => {
  const actor = currentUser(req);
  const id = positiveIntParam(req.params.id) ?? 0;
  if (!id) throw badRequest("Invalid backup id.");

  const rows = await db.select().from(backups).where(eq(backups.id, id));
  const backup = rows[0];
  if (!backup) throw notFound("Backup not found.", "BACKUP_NOT_FOUND");

  await db.delete(backups).where(eq(backups.id, id));

  void logAudit({
    userId: actor.id,
    action: "backup.delete",
    entityType: "backup",
    entityId: backup.id,
    details: {
      kind: backup.kind,
      name: backup.name,
      rowCount: backup.rowCount,
      sizeBytes: backup.sizeBytes,
    },
  });

  res.json({ ok: true });
});
