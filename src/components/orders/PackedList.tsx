import { Lock, PackageOpen, X } from "lucide-react";
import { formatMoney, plural } from "@/lib/format";
import type { PackingOrderDetail } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function PackedList({
  order,
  locked,
  removingId,
  onRemove,
  showPrices = false,
}: {
  order: PackingOrderDetail;
  locked: boolean;
  removingId?: number | null;
  onRemove: (unitId: number) => void;
  showPrices?: boolean;
}) {
  const unitsByImei = new Map(order.units.map((unit) => [unit.imei, unit]));
  const groups = order.scannedGroups.map((group) => ({
    ...group,
    unitEntries: group.imeis
      .map((imei) => unitsByImei.get(imei))
      .filter((unit): unit is NonNullable<typeof unit> => Boolean(unit)),
  }));

  return (
    <section className="panel flex h-full flex-col p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="eyebrow">Scanned IMEIs</p>
          <h2 className="mt-1 font-display text-lg font-semibold tracking-tight">
            Phones in this order
          </h2>
        </div>
        <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
          {order.scannedUnits} {plural(order.scannedUnits, "unit")}
        </span>
      </div>

      {groups.length === 0 ? (
        <div className="mt-6 flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-border px-4 py-10 text-center">
          <PackageOpen className="h-7 w-7 text-muted-foreground" />
          <p className="mt-3 text-sm font-medium">No IMEIs scanned yet</p>
          <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
            Scan any in-stock IMEI above. Each scanned unit is added to this order
            under its phone type.
          </p>
        </div>
      ) : (
        <div className="mt-4 flex-1 space-y-3">
          {groups.map((group) => (
            <div
              key={group.phoneModelId}
              className="rounded-2xl border border-border/80 bg-secondary/30 p-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-display text-[15px] font-semibold leading-snug tracking-tight">
                    {group.modelName}
                  </p>
                  <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                    {group.scannedCount} scanned {plural(group.scannedCount, "IMEI")}
                    {showPrices && group.unitPrice !== null
                      ? ` · ${formatMoney(group.unitPrice)} per unit`
                      : ""}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1.5">
                  {showPrices ? (
                    group.lineTotal !== null ? (
                      <p className="font-mono text-sm font-semibold">
                        {formatMoney(group.lineTotal)}
                      </p>
                    ) : (
                      <span className="rounded-full bg-[hsl(36_90%_90%)] px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-[hsl(30_70%_28%)]">
                        Needs price
                      </span>
                    )
                  ) : (
                    <span className="rounded-full bg-card px-2 py-0.5 font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-muted-foreground">
                      {group.scannedCount}
                    </span>
                  )}
                </div>
              </div>

              <ul className="mt-2.5 space-y-1.5">
                {group.unitEntries.map((unit) => (
                  <li
                    key={unit.id}
                    className={cn(
                      "flex items-center justify-between gap-2 rounded-xl bg-card px-2.5 py-1.5",
                    )}
                  >
                    <span className="font-mono text-[12px] tracking-[0.06em]">
                      {unit.imei}
                    </span>
                    {locked ? (
                      <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${unit.imei} from this order`}
                        title="Remove from order"
                        disabled={removingId === unit.id}
                        onClick={() => onRemove(unit.id)}
                        className="h-6 w-6 rounded-lg text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      >
                        <X className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {showPrices && order.grandTotal !== null ? (
        <div className="mt-5 flex items-end justify-between border-t border-border/70 pt-4">
          <div>
            <p className="eyebrow">Order total</p>
            <p className="mt-1 font-mono text-[11px] text-muted-foreground">
              {order.scannedUnits} × selling prices
            </p>
          </div>
          <p className="font-mono text-2xl font-semibold leading-none tracking-tight">
            {formatMoney(order.grandTotal)}
          </p>
        </div>
      ) : null}
    </section>
  );
}
