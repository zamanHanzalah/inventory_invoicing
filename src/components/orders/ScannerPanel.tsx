import { useRef, useState } from "react";
import { Check, ScanLine, X } from "lucide-react";
import { useScanBatch, useScanImei } from "@/lib/queries";
import { ScannerInput, type ScanOutcome } from "@/components/ScannerInput";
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
  const scanBatch = useScanBatch(orderId);
  const logKey = useRef(0);
  const [log, setLog] = useState<LogEntry[]>([]);

  const pushLog = (outcome: ScanOutcome) => {
    logKey.current += 1;
    const entry: LogEntry = {
      key: logKey.current,
      imei: outcome.imei || outcome.input,
      ok: outcome.ok,
      message: outcome.ok
        ? "Added to this order"
        : outcome.message ?? "Could not add the IMEI.",
    };
    setLog((previous) => [entry, ...previous].slice(0, 8));
  };

  return (
    <section className="panel p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="eyebrow">IMEI scanner</p>
          <h2 className="mt-1 font-display text-lg font-semibold tracking-tight">
            Scan IMEIs into this order
          </h2>
        </div>
        <span className="grid h-10 w-10 place-items-center rounded-2xl bg-primary/10 text-primary">
          <ScanLine className="h-5 w-5" />
        </span>
      </div>

      <div className="mt-4">
        <ScannerInput
          size="lg"
          disabled={locked}
          submitLabel="Add"
          placeholder={locked ? "Order is locked" : "Scan or type 15-digit IMEI"}
          helperText="Scan any in-stock IMEI — any phone type, any quantity. Each scan adds that unit to this order and marks it sold. Paste several lines for bulk scanning."
          onScan={async (imei) => {
            await scan.mutateAsync(imei);
          }}
          onBulk={async (imeis) => {
            const response = await scanBatch.mutateAsync(imeis);
            return response.results;
          }}
          onResult={pushLog}
        />
      </div>

      {log.length > 0 ? (
        <div className="mt-5 border-t border-border/70 pt-3">
          <p className="eyebrow mb-2">Recent scans</p>
          <ul className="space-y-1.5">
            {log.map((entry) => (
              <li
                key={entry.key}
                className="flex items-start gap-2 rounded-xl bg-secondary/50 px-2.5 py-1.5 text-[13px]"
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
                      entry.ok ? "text-muted-foreground" : "text-destructive",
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
