import * as XLSX from "xlsx";
import {
  MAX_BULK_IMPORT_FILE_BYTES,
  MAX_BULK_IMPORT_ROWS,
  MESSAGES,
  modelNameKey,
  normalizeImei,
  normalizeModelName,
  type ImportOutcome,
} from "./validation";

/** One skipped spreadsheet row with enough context to fix the file. */
export type SkippedRow = {
  sheetIndex: number;
  sheetName: string;
  rowNumber: number;
  modelName: string;
  imei: string;
  outcome: ImportOutcome;
  reason: string;
};

/** One distinct phone model found in the file. */
export type ParsedModel = {
  /** Normalized (trimmed, whitespace-collapsed) first-seen name. */
  name: string;
  /** Lower-case grouping key. */
  key: string;
  /** How many valid, non-duplicate IMEIs this model contributes. */
  validCount: number;
};

/** A single non-empty data row, eligible or skipped. */
export type ParsedRow = {
  modelKey: string;
  modelName: string;
  sheetIndex: number;
  sheetName: string;
  rowNumber: number;
  /** Normalized IMEI text (may be partial for invalid numeric cells). */
  imei: string;
  outcome: ImportOutcome | "valid";
  reason: string;
};

export type ParsedWorkbook = {
  fileName: string;
  /** Non-empty data rows across all sheets (header rows excluded). */
  totalRows: number;
  models: ParsedModel[];
  rows: ParsedRow[];
  skipped: SkippedRow[];
  counts: {
    valid: number;
    invalidFormat: number;
    missingModel: number;
    duplicateInFile: number;
  };
};

/** Raw sheet dimensions carry through so server-side skips can be located. */
export type ParsedSheet = { index: number; name: string };

const REASON_TEXT: Record<ImportOutcome, string> = {
  invalid_format: "Invalid IMEI (must be 15 numeric digits)",
  missing_model: "Missing model name",
  duplicate_in_file: "Duplicate IMEI in file",
  already_in_db: "IMEI already in inventory",
  already_sold: "IMEI already sold",
};

export function skipReasonLabel(outcome: ImportOutcome, detail?: string): string {
  if (outcome === "invalid_format" && detail) return detail;
  return REASON_TEXT[outcome];
}

type RawRow = unknown[];

/** Converts a sheet cell (string or number) into IMEI text, never trusting formatted text. */
function cellToImei(
  cell: unknown,
): { imei: string; valid: boolean; detail?: string } {
  if (cell === null || cell === undefined) {
    return { imei: "", valid: false, detail: "Invalid IMEI (empty)" };
  }
  if (typeof cell === "number") {
    const text = String(cell);
    if (Number.isSafeInteger(cell) && text.length === 15) {
      return { imei: text, valid: true };
    }
    return {
      imei: Number.isFinite(cell) ? text : "",
      valid: false,
      detail: "IMEI lost digits (numeric cell)",
    };
  }
  const raw = String(cell);
  const clean = normalizeImei(raw).trim();
  if (raw.includes("E+") || raw.includes("e+")) {
    return { imei: clean, valid: false, detail: "IMEI lost digits (scientific notation)" };
  }
  if (/^\d{15}$/.test(clean)) return { imei: clean, valid: true };
  return { imei: clean, valid: false };
}

function cellToText(cell: unknown): string {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "number") return String(cell);
  return String(cell);
}

function rowIsEmpty(row: RawRow): boolean {
  return row.every((cell) => {
    if (cell === null || cell === undefined) return true;
    return String(cell).trim() === "";
  });
}

export class BulkImportFileError extends Error {}

/** Reads every sheet of an .xlsx/.xls workbook, column 1 = model, column 2 = IMEI. */
export async function parseWorkbook(file: File): Promise<ParsedWorkbook> {
  if (file.size > MAX_BULK_IMPORT_FILE_BYTES) {
    throw new BulkImportFileError(MESSAGES.bulkImportFileTooLarge);
  }

  let workbook: XLSX.WorkBook;
  try {
    const buffer = await file.arrayBuffer();
    workbook = XLSX.read(new Uint8Array(buffer), { type: "array", cellDates: false });
  } catch {
    throw new BulkImportFileError(
      "That file could not be read. Upload an .xlsx or .xls spreadsheet.",
    );
  }

  const models: ParsedModel[] = [];
  const modelByKey = new Map<string, ParsedModel>();
  const rows: ParsedRow[] = [];
  const skipped: SkippedRow[] = [];
  const seenImeis = new Set<string>();
  let totalRows = 0;
  let invalidFormat = 0;
  let missingModel = 0;
  let duplicateInFile = 0;

  for (let sheetIndex = 0; sheetIndex < workbook.SheetNames.length; sheetIndex += 1) {
    const sheetName = workbook.SheetNames[sheetIndex];
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;

    const sheetRows = XLSX.utils.sheet_to_json<RawRow>(sheet, {
      header: 1,
      raw: true,
      defval: null,
      blankrows: false,
    });

    let sawFirstNonEmpty = false;
    for (let i = 0; i < sheetRows.length; i += 1) {
      const row = sheetRows[i] ?? [];
      if (rowIsEmpty(row)) continue;

      const rowNumber = i + 1;
      const imeiCell = row[1];
      const parsedImei = cellToImei(imeiCell);

      if (!sawFirstNonEmpty) {
        sawFirstNonEmpty = true;
        // A leading non-IMEI row in column 2 is treated as a header.
        if (!parsedImei.valid) continue;
      }

      totalRows += 1;
      if (totalRows > MAX_BULK_IMPORT_ROWS) {
        throw new BulkImportFileError(MESSAGES.bulkImportTooManyRows);
      }

      const modelRaw = cellToText(row[0]);
      const modelName = normalizeModelName(modelRaw);
      const key = modelNameKey(modelName);
      const imei = parsedImei.imei;

      if (!parsedImei.valid) {
        invalidFormat += 1;
        const reason = skipReasonLabel("invalid_format", parsedImei.detail);
        skipped.push({
          sheetIndex,
          sheetName,
          rowNumber,
          modelName,
          imei,
          outcome: "invalid_format",
          reason,
        });
        rows.push({
          modelKey: key,
          modelName,
          sheetIndex,
          sheetName,
          rowNumber,
          imei,
          outcome: "invalid_format",
          reason,
        });
        continue;
      }

      if (modelName.length === 0) {
        missingModel += 1;
        const reason = REASON_TEXT.missing_model;
        skipped.push({
          sheetIndex,
          sheetName,
          rowNumber,
          modelName,
          imei,
          outcome: "missing_model",
          reason,
        });
        rows.push({
          modelKey: "",
          modelName: "",
          sheetIndex,
          sheetName,
          rowNumber,
          imei,
          outcome: "missing_model",
          reason,
        });
        continue;
      }

      if (seenImeis.has(imei)) {
        duplicateInFile += 1;
        const reason = REASON_TEXT.duplicate_in_file;
        skipped.push({
          sheetIndex,
          sheetName,
          rowNumber,
          modelName,
          imei,
          outcome: "duplicate_in_file",
          reason,
        });
        rows.push({
          modelKey: key,
          modelName,
          sheetIndex,
          sheetName,
          rowNumber,
          imei,
          outcome: "duplicate_in_file",
          reason,
        });
        continue;
      }

      seenImeis.add(imei);

      let model = modelByKey.get(key);
      if (!model) {
        model = { name: modelName, key, validCount: 0 };
        modelByKey.set(key, model);
        models.push(model);
      }
      model.validCount += 1;

      rows.push({
        modelKey: key,
        modelName,
        sheetIndex,
        sheetName,
        rowNumber,
        imei,
        outcome: "valid",
        reason: "",
      });
    }
  }

  return {
    fileName: file.name,
    totalRows,
    models,
    rows,
    skipped,
    counts: {
      valid: rows.filter((entry) => entry.outcome === "valid").length,
      invalidFormat,
      missingModel,
      duplicateInFile,
    },
  };
}

/** Outcome label shown in the skipped rows list / CSV. */
export function outcomeLabel(outcome: ImportOutcome): string {
  switch (outcome) {
    case "invalid_format":
      return "Invalid";
    case "missing_model":
      return "Missing model";
    case "duplicate_in_file":
      return "Duplicate in file";
    case "already_in_db":
      return "Already in DB";
    case "already_sold":
      return "Already sold";
  }
}

function csvCell(value: string): string {
  const text = value ?? "";
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/** Builds a CSV of every skipped row (Sheet, Row, Model, IMEI, Reason). */
export function buildSkippedCsv(skipped: SkippedRow[]): string {
  const lines = ["Sheet,Row,Model,IMEI,Reason"];
  for (const entry of skipped) {
    lines.push(
      [
        entry.sheetName,
        String(entry.rowNumber),
        entry.modelName,
        entry.imei,
        entry.reason,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n");
}
