import { useEffect, useRef, useState } from "react";
import { ClipboardList, Loader2, ScanLine } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import { useAddImeis, type IntakeResult } from "@/lib/queries";
import {
  IMEI_ERROR,
  MAX_IMEI_BATCH,
  isValidImei,
  normalizeImei,
} from "@/lib/validation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export function ImeiIntake({ modelId }: { modelId: number }) {
  const addImeis = useAddImeis();
  const inputRef = useRef<HTMLInputElement>(null);
  const flashTimer = useRef<number | null>(null);

  const [mode, setMode] = useState<"scan" | "paste">("scan");
  const [scanValue, setScanValue] = useState("");
  const [pasteValue, setPasteValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const [results, setResults] = useState<IntakeResult[] | null>(null);

  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  const flashSuccess = () => {
    setFlash(true);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(false), 700);
  };

  const submitSingle = async () => {
    const raw = scanValue;
    if (raw.trim().length === 0) {
      setError("Scan or type an IMEI.");
      return;
    }
    if (!isValidImei(raw)) {
      setError(IMEI_ERROR);
      return;
    }

    try {
      await addImeis.mutateAsync({ modelId, imeis: [normalizeImei(raw)] });
      setScanValue("");
      setError(null);
      setResults(null);
      flashSuccess();
      inputRef.current?.focus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add the IMEI.");
      inputRef.current?.select();
    }
  };

  const submitPaste = async () => {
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

    try {
      const response = await addImeis.mutateAsync({ modelId, imeis: lines });
      setResults(response.results.filter((entry) => !entry.ok));
      setPasteValue("");
      setError(null);
      if (response.added > 0) flashSuccess();
      toast.success(
        `${response.added} IMEI${response.added === 1 ? "" : "s"} added${
          response.rejected > 0 ? ` · ${response.rejected} rejected` : ""
        }`,
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add the IMEIs.");
    }
  };

  return (
    <div className="mt-4">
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
                value={scanValue}
                onChange={(event) => {
                  setScanValue(event.target.value);
                  if (error) setError(null);
                }}
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                placeholder="Scan or type 15-digit IMEI"
                aria-invalid={Boolean(error)}
                aria-label="IMEI"
                className={cn(
                  "input-mono h-12 rounded-2xl border-border bg-card pl-10 pr-4 text-[15px] transition-colors",
                  flash && "border-[hsl(168_60%_34%)] ring-2 ring-[hsl(168_60%_34%)]/25",
                  error && "border-destructive ring-2 ring-destructive/15",
                )}
              />
            </div>
            <Button
              type="submit"
              disabled={addImeis.isPending}
              className="h-12 shrink-0 rounded-2xl px-5"
            >
              {addImeis.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                "Add IMEI"
              )}
            </Button>
          </div>

          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}
        </form>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void submitPaste();
          }}
          noValidate
        >
          <Textarea
            value={pasteValue}
            onChange={(event) => {
              setPasteValue(event.target.value);
              if (error) setError(null);
            }}
            rows={4}
            placeholder={"359123450100001\n359123450100002\n359123450100003"}
            aria-label="IMEIs, one per line"
            aria-invalid={Boolean(error)}
            className={cn(
              "input-mono rounded-2xl border-border bg-card px-4 py-3 text-[14px] leading-relaxed",
              error && "border-destructive ring-2 ring-destructive/15",
            )}
          />
          {error ? (
            <p className="field-error" role="alert">
              {error}
            </p>
          ) : null}

          {results && results.length > 0 ? (
            <ul className="mt-3 space-y-1.5 rounded-2xl border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-[13px]">
              {results.map((entry, index) => (
                <li key={`${entry.input}-${index}`} className="text-destructive">
                  <span className="font-mono">{entry.input || "(blank)"}</span> —{" "}
                  {entry.message}
                </li>
              ))}
            </ul>
          ) : null}

          <Button
            type="submit"
            disabled={addImeis.isPending}
            className="mt-2 h-12 w-full rounded-2xl sm:w-auto sm:px-6"
          >
            {addImeis.isPending ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Adding…
              </>
            ) : (
              "Add all IMEIs"
            )}
          </Button>
        </form>
      )}

      <button
        type="button"
        onClick={() => {
          setMode(mode === "scan" ? "paste" : "scan");
          setError(null);
          setResults(null);
          inputRef.current?.focus();
        }}
        className="mt-2.5 inline-flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:text-primary"
      >
        <ClipboardList className="h-3.5 w-3.5" />
        {mode === "scan" ? "Paste multiple IMEIs" : "Back to single scan"}
      </button>
    </div>
  );
}
