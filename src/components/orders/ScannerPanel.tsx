import { useEffect, useRef, useState } from "react";
import { Check, Loader2, ScanLine, X } from "lucide-react";
import { ApiError } from "@/lib/api";
import { useScanImei } from "@/lib/queries";
import { IMEI_ERROR, isValidImei, normalizeImei } from "@/lib/validation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type LogEntry = {
  key: number;
  imei: string;
  ok: boolean;
  message: string;
};

export function ScannerPanel({
  orderId,
  locked,
}: {
  orderId: number;
  locked: boolean;
}) {
  const scan = useScanImei(orderId);
  const inputRef = useRef<HTMLInputElement>(null);
  const flashTimer = useRef<number | null>(null);
  const logKey = useRef(0);

  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const [log, setLog] = useState<LogEntry[]>([]);

  useEffect(
    () => () => {
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  const pushLog = (imei: string, ok: boolean, message: string) => {
    logKey.current += 1;
    const entry: LogEntry = { key: logKey.current, imei, ok, message };
    setLog((previous) => [entry, ...previous].slice(0, 5));
  };

  const flashSuccess = () => {
    setFlash(true);
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    flashTimer.current = window.setTimeout(() => setFlash(false), 650);
  };

  const submit = async () => {
    if (locked) return;
    const raw = value;
    if (raw.trim().length === 0) {
      setError("Scan or type an IMEI.");
      return;
    }
    if (!isValidImei(raw)) {
      setError(IMEI_ERROR);
      pushLog(raw, false, IMEI_ERROR);
      return;
    }

    try {
      await scan.mutateAsync(normalizeImei(raw));
      pushLog(raw, true, "Added to this order");
      setValue("");
      setError(null);
      flashSuccess();
      inputRef.current?.focus();
    } catch (err) {
      const message =
        err instanceof ApiError ? err.message : "Could not add the IMEI.";
      setError(message);
      pushLog(raw, false, message);
      inputRef.current?.select();
    }
  };

  return (
    <section className="panel p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="eyebrow">IMEI scanner</p>
          <h2 className="mt-1 font-display text-lg font-semibold tracking-tight">
            Scan to pack
          </h2>
        </div>
        <span className="grid h-10 w-10 place-items-center rounded-2xl bg-primary/10 text-primary">
          <ScanLine className="h-5 w-5" />
        </span>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="mt-4"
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
              disabled={locked}
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              autoFocus={!locked}
              placeholder={locked ? "Order is locked" : "Scan or type 15-digit IMEI"}
              aria-label="IMEI"
              aria-invalid={Boolean(error)}
              className={cn(
                "input-mono h-14 rounded-2xl border-border bg-card pl-10 pr-4 text-[17px] transition-colors",
                flash &&
                  "border-[hsl(168_60%_34%)] ring-2 ring-[hsl(168_60%_34%)]/25",
                error && "border-destructive ring-2 ring-destructive/15",
              )}
            />
          </div>
          <Button
            type="submit"
            disabled={locked || scan.isPending}
            className="h-14 shrink-0 rounded-2xl px-6 text-base"
          >
            {scan.isPending ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              "Add"
            )}
          </Button>
        </div>

        {error ? (
          <p className="field-error" role="alert">
            {error}
          </p>
        ) : (
          <p className="mt-2 text-[13px] text-muted-foreground">
            Each scan reserves the unit for this order and marks it sold.
          </p>
        )}
      </form>

      {log.length > 0 ? (
        <div className="mt-5 border-t border-border/70 pt-3">
          <p className="eyebrow mb-2">Recent scans</p>
          <ul className="space-y-1.5">
            {log.map((entry) => (
              <li
                key={entry.key}
                className="flex items-start gap-2 rounded-xl bg-secondary/50 px-2.5 py-1.5 text-[12px]"
              >
                <span
                  className={cn(
                    "mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full",
                    entry.ok
                      ? "bg-[hsl(168_60%_34%)] text-white"
                      : "bg-destructive text-white",
                  )}
                >
                  {entry.ok ? (
                    <Check className="h-3 w-3" />
                  ) : (
                    <X className="h-3 w-3" />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block font-mono tracking-[0.06em]">
                    {entry.imei || "(blank)"}
                  </span>
                  <span
                    className={cn(
                      "block leading-snug",
                      entry.ok
                        ? "text-muted-foreground"
                        : "text-destructive",
                    )}
                  >
                    {entry.message}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
