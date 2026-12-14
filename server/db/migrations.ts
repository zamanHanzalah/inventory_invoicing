import fs from "node:fs";
import path from "node:path";
import {
  generateSQLiteDrizzleJson,
  generateSQLiteMigration,
} from "drizzle-kit/api";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "drizzle");
const META_DIR = path.join(MIGRATIONS_DIR, "meta");
const JOURNAL_PATH = path.join(META_DIR, "_journal.json");

type JournalEntry = {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
};

type Journal = {
  version: string;
  dialect: string;
  entries: JournalEntry[];
};

function readJournal(): Journal {
  if (!fs.existsSync(JOURNAL_PATH)) {
    return { version: "7", dialect: "sqlite", entries: [] };
  }
  return JSON.parse(fs.readFileSync(JOURNAL_PATH, "utf8")) as Journal;
}

function snapshotPath(idx: number) {
  return path.join(META_DIR, `${String(idx).padStart(4, "0")}_snapshot.json`);
}

/**
 * Regenerates a migration whenever server/db/schema.ts drifts from the last
 * snapshot in /drizzle. drizzle-kit's own generator is used, so the emitted SQL
 * (including CHECK constraints, indexes and foreign keys) is identical to what
 * `drizzle-kit generate` would produce. Nothing is written when there is no drift.
 */
async function generateMigrationIfNeeded(): Promise<void> {
  const journal = readJournal();
  const last = journal.entries.at(-1);

  let previous: Awaited<ReturnType<typeof generateSQLiteDrizzleJson>>;
  if (last) {
    if (!fs.existsSync(snapshotPath(last.idx))) {
      throw new Error(
        `Migration snapshot for entry ${last.tag} is missing (${snapshotPath(last.idx)}).`,
      );
    }
    previous = JSON.parse(fs.readFileSync(snapshotPath(last.idx), "utf8"));
  } else {
    // Baseline: an empty schema.
    previous = await generateSQLiteDrizzleJson({});
  }

  const current = await generateSQLiteDrizzleJson({ ...schema });
  const statements = await generateSQLiteMigration(previous, current);

  if (statements.length === 0) return;

  fs.mkdirSync(META_DIR, { recursive: true });

  const idx = journal.entries.length;
  const tag = `${String(idx).padStart(4, "0")}_auto`;
  const sqlText = `${statements.join("\n--> statement-breakpoint\n")}\n`;

  fs.writeFileSync(path.join(MIGRATIONS_DIR, `${tag}.sql`), sqlText, "utf8");
  fs.writeFileSync(
    snapshotPath(idx),
    JSON.stringify(current, null, 2),
    "utf8",
  );

  journal.entries.push({
    idx,
    version: "6",
    // Must be strictly increasing — the migrator uses `when` as created_at.
    when: Math.max(Date.now(), (last?.when ?? 0) + 1000),
    tag,
    breakpoints: true,
  });
  fs.writeFileSync(JOURNAL_PATH, JSON.stringify(journal, null, 2), "utf8");

  console.log(
    `[db] generated migration ${tag}.sql (${statements.length} statements)`,
  );
}

export async function runMigrations(
  db: BetterSQLite3Database<typeof schema>,
): Promise<void> {
  await generateMigrationIfNeeded();

  if (!fs.existsSync(JOURNAL_PATH)) {
    throw new Error("No Drizzle migrations were generated.");
  }

  migrate(db, { migrationsFolder: MIGRATIONS_DIR });
}

export function migrationCount(): number {
  return readJournal().entries.length;
}
