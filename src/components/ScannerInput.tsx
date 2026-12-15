import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { ClipboardList, Loader2, ScanLine } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import {
  IMEI_ERROR,
  MAX_IMEI_BATCH,
  normalizeImei,
} from "@/lib/validation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export type ScanOutcome = {
  input: string;
  imei: string;
  ok: boolean;
  message?: string;
};

export type ScannerInputProps = {
  /** Single scan handler. Should throw ApiError with a user-facing message. */
  onScan?: (imei: string) => Promise<void>;
  /** Bulk paste handler returning one outcome per line. */
  onBulk?: (imeis: string[]) => Promise<ScanOutcome[]>;
  disabled?: boolean;
  autoFocus?: boolean;
  placeholder?: string;
  submitLabel?: string;
  bulkSubmitLabel?: string;
  allowBulk?: boolean;
  size?: "md" | "lg";
  helperText?: string;
  onResult?: (outcome: ScanOutcome) => void;
};

/**
 * Reusable scanner input for IMEI entry.
 *
 * Hardware barcode scanners act as keyboards: they type the digits and press
 * Enter. This component stays focused after every attempt, trims whitespace and
 * separators, validates 15 numeric digits before calling the API, and ignores
 * further submits while one is pending so a double beep can't double-add.
 * Multi-line pastes switch to bulk mode and report per-line results.
 */
export function ScannerInput({
  onScan,
  onBulk,
  disabled = false,
  autoFocus = true,
  placeholder = "Scan or type 15-digit IMEI",
  submitLabel = "Add",
  bulkSubmitLabel = "Add all IMEIs",
  allowBulk = true,
  size = "md",
  helperText,
  onResult,
}: ScannerInputProps) {
  const busyRef = useRef(false);
  const flashTimer = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pasteRef = useRef<HTMLTextAreaElement>(null);

  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"scan" | "paste">("scan");
  const [value, setValue] = useState("");
  const [pasteValue, setPasteValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const [rejections, setRejections] = useState<ScanOutcome[]>([]);

  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (autoFocus && !disabled && mode === "scan") {
      inputRef.current?.focus();
    }
  }, [autoFocus, disabled, mode]);

  const flashSuccess = () => {
    setFlash(true);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(false), 650);
  };

  const submitSingle = async () => {
    if (disabled || busyRef.current || !onScan) return;

    const raw = value;
    if (raw.trim().length === 0) {
      setError("Scan or type an IMEI.");
      return;
    }

    const clean = normalizeImei(raw);
    if (!/^\d{15}$/.test(clean)) {
      setError(IMEI_ERROR);
      onResult?.({ input: raw, imei: clean, ok: false, message: IMEI_ERROR });
      inputRef.current?.select();
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      await onScan(clean);
      onResult?.({ input: raw, imei: clean, ok: true });
      setValue("");
      setError(null);
      setRejections([]);
      flashSuccess();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Could not add the IMEI.";
      setError(message);
      onResult?.({ input: raw, imei: clean, ok: false, message });
      inputRef.current?.select();
    } finally {
      busyRef.current = false;
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  const submitBulk = async () => {
    if (disabled || busyRef.current || !onBulk) return;

    const lines = pasteValue
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    if (lines.length === 0) {
      setError("Paste at least one IMEI — one per line.");
      return;
    }
    if (lines.length > MAX_IMEI_BATCH) {
      setError(`Add at most ${MAX_IMEI_BATCH} IMEIs at a time.`);
      return;
    }

    busyRef.current = true;
    setBusy(true);
    try {
      const results = await onBulk(lines);
      for (const entry of results) onResult?.(entry);

      const failures = results.filter((entry) => !entry.ok);
      const added = results.length - failures.length;
      setRejections(failures);
      setPasteValue(failures.map((entry) => entry.input || entry.imei).join("\n"));
      setError(null);
      if (added > 0) flashSuccess();
      if (added > 0 && failures.length === 0) {
        toast.success(`${added} IMEI${added === 1 ? "" : "s"} added.`);
      } else if (added > 0) {
        toast.success(
          `${added} IMEI${added === 1 ? "" : "s"} added · ${failures.length} rejected`,
        );
      } else {
        toast.error("No IMEIs were added — see the rejected lines below.");
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not add the IMEIs.",
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const switchMode = (next: "scan" | "paste") => {
    setMode(next);
    setError(null);
    setRejections([]);
    window.setTimeout(() => {
      if (next === "scan") inputRef.current?.focus();
      else pasteRef.current?.focus();
    }, 0);
  };

  const handleSinglePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    if (!allowBulk || !onBulk) return;
    const text = event.clipboardData.getData("text");
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length > 1) {
      event.preventDefault();
      setPasteValue(lines.join("\n"));
      switchMode("paste");
    }
  };

  const inputHeight = size === "lg" ? "h-14 text-[17px]" : "h-12 text-[15px]";
  const buttonHeight = size === "lg" ? "h-14 text-base" : "h-12";

  return (
    <div>
      {mode === "scan" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitSingle();
          }}
          noValidate
        >
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1">
              <ScanLine className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                ref={inputRef}
                value={value}
                onChange={(event) => {
                  setValue(event.target.value);
                  if (error) setError(null);
                }}
                onPaste={handleSinglePaste}
                disabled={disabled}
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                placeholder={disabled ? "Not available" : placeholder}
                aria-invalid={Boolean(error)}
                aria-label="IMEI"
                className={cn(
                  "input-mono rounded-2xl border-border bg-card pl-10 pr-4 transition-colors",
                  inputHeight,
                  flash &&
                    "border-[hsl(168_60%_34%)] ring-2 ring-[hsl(168_60%_34%)]/25",
                  error && "border-destructive ring-2 ring-destructive/15",
                )}
              />
            </div>
            <Button
              type="submit"
              disabled={disabled || busy}
              className={cn("shrink-0 rounded-2xl px-5", buttonHeight)}
            >
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : submitLabel}
            </Button>
          </div>

          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : helperText ? (
            <p className="mt-2 text-[14px] text-muted-foreground">{helperText}</p>
          ) : null}
        </form>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitBulk();
          }}
          noValidate
        >
          <Textarea
            ref={pasteRef}
            value={pasteValue}
            onChange={(event) => {
              setPasteValue(event.target.value);
              if (error) setError(null);
            }}
            disabled={disabled}
            rows={4}
            placeholder={"359123450100001\n359123450100002\n359123450100003"}
            aria-label="IMEIs, one per line"
            aria-invalid={Boolean(error)}
            className={cn(
              "input-mono rounded-2xl border-border bg-card px-4 py-3 text-[15px] leading-relaxed",
              error && "border-destructive ring-2 ring-destructive/15",
            )}
          />
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}

          {rejections.length > 0 ? (
            <ul className="mt-3 space-y-1.5 rounded-2xl border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-[14px]">
              {rejections.map((entry, index) => (
                <li key={`${entry.input}-${index}`} className="text-destructive">
                  <span className="font-mono">{entry.input || "(blank)"}</span> —{" "}
                  {entry.message}
                </li>
              ))}
            </ul>
          ) : null}

          <Button
            type="submit"
            disabled={disabled || busy}
            className="mt-2 h-12 w-full rounded-2xl sm:w-auto sm:px-6"
          >
            {busy ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Adding…
              </>
            ) : (
              bulkSubmitLabel
            )}
          </Button>
        </form>
      )}

      {allowBulk && onBulk ? (
        <button
          type="button"
          onClick={() => switchMode(mode === "scan" ? "paste" : "scan")}
          className="mt-2.5 inline-flex items-center gap-1.5 text-[14px] font-medium text-muted-foreground transition-colors hover:text-primary"
        >
          <ClipboardList className="h-4 w-4" />
          {mode === "scan" ? "Paste multiple IMEIs" : "Back to single scan"}
        </button>
      ) : null}
    </div>
  );
}
