import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ChevronDown, Download, FileSpreadsheet, Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ApiError } from "@/lib/api";
import {
  BulkImportFileError,
  buildSkippedCsv,
  outcomeLabel,
  parseWorkbook,
  type ParsedWorkbook,
  type SkippedRow,
} from "@/lib/bulkImport";
import { useBulkImport, useBulkImportCheck } from "@/lib/queries";
import {
  MAX_BULK_IMPORT_FILE_BYTES,
  costInputSchema,
  modelNameKey,
  type ImportOutcome,
} from "@/lib/validation";
import { plural } from "@/lib/format";

type BulkImportDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shipmentId: number;
  /** Model names already linked on this shipment, with their current cost. */
  shipmentModels: Array<{ name: string; cost: number | null }>;
};


export function BulkImportDialog({
  open,
  onOpenChange,
  shipmentId,
  shipmentModels,
}: BulkImportDialogProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [parsed, setParsed] = useState<ParsedWorkbook | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [pickerTick, setPickerTick] = useState(0);
  const pendingPick = useRef(false);
  const [parsing, setParsing] = useState(false);

  useEffect(() => {
    if (!pendingPick.current || parsed) return;
    pendingPick.current = false;
    inputRef.current?.click();
  }, [parsed, pickerTick]);
  const [costs, setCosts] = useState<Record<string, string>>({});
  const [costErrors, setCostErrors] = useState<Record<string, string>>({});
  const [skippedOpen, setSkippedOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  const check = useBulkImportCheck(shipmentId);
  const commit = useBulkImport(shipmentId);

  const reset = () => {
    setParsed(null);
    setFileError(null);
    setParsing(false);
    setCosts({});
    setCostErrors({});
    setSkippedOpen(false);
    setAcknowledged(false);
    check.reset();
  };

  const handleOpenChange = (next: boolean) => {
    if (!next) {
      if (commit.isPending) return;
      reset();
    }
    onOpenChange(next);
  };

  const shipmentCostByKey = useMemo(() => {
    const map = new Map<string, number | null>();
    for (const model of shipmentModels) {
      map.set(modelNameKey(model.name), model.cost);
    }
    return map;
  }, [shipmentModels]);

  const handleFile = async (file: File | null | undefined) => {
    if (!file) return;
    setFileError(null);

    if (file.size > MAX_BULK_IMPORT_FILE_BYTES) {
      setFileError(
        "That file is larger than 10 MB. Split it into smaller files and try again.",
      );
      if (inputRef.current) inputRef.current.value = "";
      return;
    }

    setParsing(true);
    try {
      const result = await parseWorkbook(file);
      if (result.totalRows === 0) {
        setFileError(
          "No rows were found in that workbook. Column A should hold the model name and column B the IMEI.",
        );
        setParsing(false);
        return;
      }

      // Pre-fill costs from the shipment link or the server check.
      const initialCosts: Record<string, string> = {};
      for (const model of result.models) {
        const known = shipmentCostByKey.get(model.key);
        if (known !== null && known !== undefined) {
          initialCosts[model.key] = String(known);
        }
      }

      setParsed(result);
      setCosts(initialCosts);
      setCostErrors({});
      setAcknowledged(false);

      const imeis = result.rows
        .filter((row) => row.outcome === "valid")
        .map((row) => row.imei);

      const checkResponse = await check.mutateAsync({
        modelNames: result.models.map((model) => model.name),
        imeis,
        sheets: Array.from(new Set(result.skipped.map((s) => s.sheetName))),
      });

      // Fill any cost the server knows about for a matched type on this shipment.
      setCosts((prev) => {
        const next = { ...prev };
        for (const model of checkResponse.models) {
          const key = modelNameKey(model.name);
          if (
            !next[key] &&
            model.existingCost !== null &&
            model.existingCost !== undefined
          ) {
            next[key] = String(model.existingCost);
          }
        }
        return next;
      });
    } catch (error) {
      if (error instanceof BulkImportFileError) {
        setFileError(error.message);
      } else if (error instanceof ApiError) {
        toast.error(error.message);
      } else {
        setFileError("That file could not be read. Upload an .xlsx or .xls spreadsheet.");
      }
      if (inputRef.current) inputRef.current.value = "";
    } finally {
      setParsing(false);
    }
  };

  if (!parsed) {
    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-w-lg rounded-3xl border-border bg-card p-6">
          <DialogHeader>
            <DialogTitle className="font-display text-xl font-semibold tracking-tight">
              Bulk import IMEIs from Excel
            </DialogTitle>
            <DialogDescription className="text-[14px] leading-relaxed">
              Upload an Excel workbook (.xlsx or .xls). Column A holds the phone model
              name and column B the 15-digit IMEI. Every sheet in the workbook is read.
            </DialogDescription>
          </DialogHeader>

          <div className="mt-2">
            <label
              htmlFor="bulk-import-file"
              className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-background/60 px-6 py-10 text-center transition-colors hover:border-primary/60 hover:bg-primary/5"
            >
              {parsing ? (
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              ) : (
                <FileSpreadsheet className="h-8 w-8 text-muted-foreground" />
              )}
              <span className="font-display text-base font-semibold tracking-tight">
                {parsing ? "Reading the workbook…" : "Choose an Excel file"}
              </span>
              <span className="text-[13px] text-muted-foreground">
                .xlsx or .xls · up to 10 MB · up to 5,000 rows
              </span>
              <input
                id="bulk-import-file"
                ref={inputRef}
                type="file"
                accept=".xlsx,.xls"
                className="sr-only"
                disabled={parsing}
                onChange={(event) => void handleFile(event.target.files?.[0])}
              />
            </label>

            {fileError ? (
              <p className="field-error mt-3 flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{fileError}</span>
              </p>
            ) : null}
          </div>

          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="outline"
              className="h-11 rounded-2xl px-5"
              onClick={() => handleOpenChange(false)}
            >
              Cancel
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const checkData = check.data;
  const alreadyInDbSet = new Set(checkData?.imeis.alreadyInDb ?? []);
  const alreadySoldSet = new Set(checkData?.imeis.alreadySold ?? []);
  const matchedByKey = new Map(
    (checkData?.models ?? []).map((model) => [modelNameKey(model.name), model]),
  );

  const validRows = parsed.rows.filter((row) => row.outcome === "valid");
  const alreadyInDbCount = validRows.filter((row) => alreadyInDbSet.has(row.imei)).length;
  const alreadySoldCount = validRows.filter((row) => alreadySoldSet.has(row.imei)).length;

  // Per-model eligible counts after server check.
  const modelStats = parsed.models.map((model) => {
    const rowsForModel = validRows.filter((row) => row.modelKey === model.key);
    const eligible = rowsForModel.filter(
      (row) => !alreadyInDbSet.has(row.imei) && !alreadySoldSet.has(row.imei),
    );
    const matched = matchedByKey.get(model.key);
    return {
      ...model,
      eligibleCount: eligible.length,
      eligibleImeis: eligible.map((row) => row.imei),
      allImeis: rowsForModel.map((row) => row.imei),
      matchedModelId: matched?.matchedModelId ?? null,
      matchedModelName: matched?.matchedModelName ?? null,
      onShipment: matched?.onShipment ?? false,
      existingCost: matched?.existingCost ?? shipmentCostByKey.get(model.key) ?? null,
    };
  });

  const activeModels = modelStats.filter((model) => model.eligibleCount > 0);
  const importableCount = activeModels.reduce((sum, model) => sum + model.eligibleCount, 0);
  const needsAck = alreadyInDbCount + alreadySoldCount > 0;

  const validateCost = (key: string, value: string): string | null => {
    const result = costInputSchema.safeParse(value);
    return result.success ? null : (result.error.issues[0]?.message ?? "Enter a valid cost.");
  };

  const handleCostChange = (key: string, value: string) => {
    setCosts((prev) => ({ ...prev, [key]: value }));
    if (costErrors[key]) {
      const error = validateCost(key, value);
      setCostErrors((prev) => {
        const next = { ...prev };
        if (error) next[key] = error;
        else delete next[key];
        return next;
      });
    }
  };

  const handleCostBlur = (key: string) => {
    const value = costs[key] ?? "";
    if (value.trim() === "") return;
    const error = validateCost(key, value);
    setCostErrors((prev) => {
      const next = { ...prev };
      if (error) next[key] = error;
      else delete next[key];
      return next;
    });
  };

  const costsValid =
    activeModels.length > 0 &&
    activeModels.every((model) => {
      const value = costs[model.key] ?? "";
      return value.trim() !== "" && validateCost(model.key, value) === null;
    });

  const canImport =
    importableCount > 0 &&
    costsValid &&
    (!needsAck || acknowledged) &&
    !commit.isPending &&
    !check.isPending;

  const handleImport = async () => {
    if (!canImport) return;

    // Re-validate costs before submitting (shows inline errors).
    const errors: Record<string, string> = {};
    for (const model of activeModels) {
      const error = validateCost(model.key, costs[model.key] ?? "");
      if (error) errors[model.key] = error;
    }
    if (Object.keys(errors).length > 0) {
      setCostErrors(errors);
      return;
    }

    const modelIndexByKey = new Map<string, number>();
    const modelsPayload: Array<{ name: string; cost: number }> = [];
    for (const model of activeModels) {
      modelIndexByKey.set(model.key, modelsPayload.length);
      modelsPayload.push({ name: model.name, cost: Number(costs[model.key]) });
    }

    const rowsPayload: Array<[number, number, number, string]> = [];
    for (const row of validRows) {
      if (alreadyInDbSet.has(row.imei) || alreadySoldSet.has(row.imei)) continue;
      const modelIndex = modelIndexByKey.get(row.modelKey);
      if (modelIndex === undefined) continue;
      rowsPayload.push([modelIndex, row.sheetIndex, row.rowNumber, row.imei]);
    }

    const sheets = Array.from(
      new Set([...parsed.rows.map((row) => row.sheetName), ...parsed.skipped.map((s) => s.sheetName)]),
    );

    try {
      const result = await commit.mutateAsync({
        fileName: parsed.fileName,
        sheets,
        models: modelsPayload,
        rows: rowsPayload,
      });

      const skipped =
        result.skipped > 0 ? ` Skipped ${result.skipped} ${plural(result.skipped, "row")}.` : "";
      toast.success(
        `Imported ${result.imported} ${plural(result.imported, "IMEI")} across ${result.modelsImported} ${plural(result.modelsImported, "model")}.${skipped}`,
      );
      reset();
      onOpenChange(false);
    } catch (error) {
      if (error instanceof ApiError) {
        toast.error(error.message);
      } else {
        toast.error("Could not import the IMEIs. Please try again.");
      }
    }
  };

  // Skipped table rows: local skipped rows + server-predicted DB/sold skips.
  const serverSkips: SkippedRow[] = [];
  if (checkData) {
    const sheetNameByIndex = new Map<number, string>();
    for (const row of parsed.rows) sheetNameByIndex.set(row.sheetIndex, row.sheetName);
    for (const row of validRows) {
      if (alreadySoldSet.has(row.imei)) {
        serverSkips.push({
          sheetIndex: row.sheetIndex,
          sheetName: sheetNameByIndex.get(row.sheetIndex) ?? `Sheet ${row.sheetIndex + 1}`,
          rowNumber: row.rowNumber,
          modelName: row.modelName,
          imei: row.imei,
          outcome: "already_sold",
          reason: "IMEI already sold",
        });
      } else if (alreadyInDbSet.has(row.imei)) {
        serverSkips.push({
          sheetIndex: row.sheetIndex,
          sheetName: sheetNameByIndex.get(row.sheetIndex) ?? `Sheet ${row.sheetIndex + 1}`,
          rowNumber: row.rowNumber,
          modelName: row.modelName,
          imei: row.imei,
          outcome: "already_in_db",
          reason: "IMEI already in inventory",
        });
      }
    }
  }

  const allSkippedRows: SkippedRow[] = [...parsed.skipped, ...serverSkips].sort((a, b) =>
    a.sheetIndex === b.sheetIndex
      ? a.rowNumber - b.rowNumber
      : a.sheetIndex - b.sheetIndex,
  );

  const downloadCsv = () => {
    const csv = buildSkippedCsv(allSkippedRows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${parsed.fileName.replace(/\.[^.]+$/, "")}-skipped-rows.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const summaryStats = [
    { label: "Total rows", value: parsed.totalRows, tone: "default" as const },
    { label: "Valid IMEIs", value: Math.max(importableCount, 0), tone: "ok" as const },
    {
      label: "Invalid / Missing Model",
      value: parsed.counts.invalidFormat + parsed.counts.missingModel,
      tone: "warn" as const,
    },
    {
      label: "Duplicate in file",
      value: parsed.counts.duplicateInFile,
      tone: "warn" as const,
    },
    { label: "Already in DB", value: alreadyInDbCount, tone: "warn" as const },
    { label: "Already sold", value: alreadySoldCount, tone: "warn" as const },
  ];

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-3xl border-border bg-card p-6">
        <DialogHeader>
          <div className="flex items-start gap-3 pr-6">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary">
              <FileSpreadsheet className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <DialogTitle className="font-display text-xl font-semibold tracking-tight">
                Preview import
              </DialogTitle>
              <DialogDescription className="text-[14px] leading-relaxed">
                <span className="font-medium text-foreground">{parsed.fileName}</span>
                <span> · </span>
                <button
                  type="button"
                  className="underline decoration-dotted underline-offset-2 hover:text-foreground"
                  disabled={commit.isPending}
                  onClick={() => {
                    pendingPick.current = true;
                    reset();
                    setPickerTick((tick) => tick + 1);
                  }}
                >
                  Choose a different file
                </button>
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {check.isPending ? (
          <div className="flex items-center gap-2 rounded-2xl border border-border/80 bg-background/60 px-4 py-3 text-[13px] text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Checking IMEIs against inventory…
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          {summaryStats.map((stat) => (
            <div
              key={stat.label}
              className="rounded-2xl border border-border/80 bg-background/50 px-3 py-2.5"
            >
              <p className="eyebrow text-[10px] leading-tight">{stat.label}</p>
              <p
                className={
                  "mt-1 font-mono text-xl font-semibold leading-none " +
                  (stat.tone === "ok"
                    ? "text-primary"
                    : stat.tone === "warn" && stat.value > 0
                      ? "text-[hsl(26_72%_40%)]"
                      : "")
                }
              >
                {stat.value}
              </p>
            </div>
          ))}
        </div>

        <div className="data-table overflow-hidden rounded-2xl border border-border/80">
          <table className="w-full text-left text-[14px]">
            <thead>
              <tr className="border-b border-border/80 bg-muted/50">
                <th className="px-3 py-2.5 font-medium text-muted-foreground">Model name</th>
                <th className="px-3 py-2.5 font-medium text-muted-foreground"># IMEIs (valid)</th>
                <th className="px-3 py-2.5 font-medium text-muted-foreground">Unit cost</th>
              </tr>
            </thead>
            <tbody>
              {modelStats.map((model) => {
                const skippedModel = model.eligibleCount === 0;
                const inputError = costErrors[model.key];
                const isExisting = model.matchedModelId !== null;
                return (
                  <tr
                    key={model.key}
                    className={
                      "border-b border-border/60 last:border-b-0 " +
                      (skippedModel ? "opacity-55" : "")
                    }
                  >
                    <td className="px-3 py-3 align-top">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{model.name}</span>
                        {skippedModel ? (
                          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                            No valid IMEIs — will be skipped
                          </span>
                        ) : isExisting ? (
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                            Existing type
                          </span>
                        ) : (
                          <span className="rounded-full bg-[hsl(36_92%_90%)] px-2 py-0.5 text-[11px] text-[hsl(26_72%_30%)]">
                            New type
                          </span>
                        )}
                      </div>
                      {model.matchedModelName && model.matchedModelName !== model.name ? (
                        <p className="mt-0.5 text-[12px] text-muted-foreground">
                          Matches existing type "{model.matchedModelName}"
                        </p>
                      ) : null}
                    </td>
                    <td className="px-3 py-3 align-top font-mono tabular-nums">
                      {model.eligibleCount}
                      {model.eligibleCount !== model.validCount ? (
                        <span className="ml-1.5 text-[12px] font-normal text-muted-foreground">
                          of {model.validCount}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-3 align-top">
                      {skippedModel ? (
                        <span className="text-[13px] text-muted-foreground">—</span>
                      ) : (
                        <div>
                          <div className="relative w-[130px]">
                            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 font-mono text-[13px] text-muted-foreground">
                              $
                            </span>
                            <input
                              inputMode="decimal"
                              autoComplete="off"
                              aria-label={`Unit cost for ${model.name}`}
                              aria-invalid={Boolean(inputError)}
                              className={
                                "h-10 w-full rounded-xl border bg-card pl-6 pr-2.5 font-mono tabular-nums text-[14px] outline-none focus:ring-2 focus:ring-ring " +
                                (inputError ? "border-destructive" : "border-border")
                              }
                              value={costs[model.key] ?? ""}
                              onChange={(event) =>
                                handleCostChange(model.key, event.target.value)
                              }
                              onBlur={() => handleCostBlur(model.key)}
                            />
                          </div>
                          {inputError ? (
                            <p className="field-error mt-1 text-[12px]">{inputError}</p>
                          ) : null}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {allSkippedRows.length > 0 ? (
          <div className="rounded-2xl border border-border/80 bg-background/50">
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <button
                type="button"
                className="flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground hover:text-foreground"
                onClick={() => setSkippedOpen((value) => !value)}
                aria-expanded={skippedOpen}
              >
                <ChevronDown
                  className={
                    "h-4 w-4 transition-transform " + (skippedOpen ? "rotate-180" : "")
                  }
                />
                Skipped rows ({allSkippedRows.length})
              </button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 rounded-xl px-3 text-[13px]"
                onClick={downloadCsv}
              >
                <Download className="mr-1.5 h-4 w-4" />
                Download skipped rows (.csv)
              </Button>
            </div>
            {skippedOpen ? (
              <div className="max-h-52 overflow-y-auto border-t border-border/80 px-4 py-2.5">
                <ul className="space-y-1 font-mono text-[12px]">
                  {allSkippedRows.map((row, index) => (
                    <li
                      key={`${row.sheetIndex}-${row.rowNumber}-${row.imei}-${index}`}
                      className="flex flex-wrap gap-x-1.5 text-muted-foreground"
                    >
                      <span>{row.sheetName}</span>
                      <span>·</span>
                      <span>Row {row.rowNumber}</span>
                      <span>·</span>
                      <span>{row.imei || "—"}</span>
                      <span>·</span>
                      <span className="text-[hsl(26_72%_38%)]">
                        {row.reason || outcomeLabel(row.outcome)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        {needsAck ? (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-[hsl(36_80%_70%)] bg-[hsl(36_92%_93%)] px-4 py-3 text-[13px] leading-relaxed text-[hsl(26_72%_24%)]">
            <Checkbox
              checked={acknowledged}
              onCheckedChange={(value) => setAcknowledged(value === true)}
              className="mt-0.5 border-[hsl(26_72%_40%)] data-[state=checked]:bg-[hsl(26_72%_40%)]"
            />
            <span>
              I understand {alreadyInDbCount + alreadySoldCount}{" "}
              {plural(alreadyInDbCount + alreadySoldCount, "row")} will be skipped (already
              in stock / already sold). Import the rest.
            </span>
          </label>
        ) : null}

        <DialogFooter className="mt-1">
          <Button
            type="button"
            variant="outline"
            className="h-11 rounded-2xl px-5"
            onClick={() => handleOpenChange(false)}
            disabled={commit.isPending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            className="h-11 rounded-2xl px-5"
            disabled={!canImport}
            onClick={() => void handleImport()}
          >
            {commit.isPending ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Upload className="mr-1.5 h-4 w-4" />
            )}
            Import {importableCount} {plural(importableCount, "IMEI")}
          </Button>
        </DialogFooter>
        {importableCount === 0 ? (
          <p className="field-error -mt-1 text-right">
            There are no valid IMEIs to import. Fix the skipped rows and try again.
          </p>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
