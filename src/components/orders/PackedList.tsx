import { Lock, PackageOpen, X } from "lucide-react";
import { formatMoney } from "@/lib/format";
import type { OrderDetail } from "@/lib/queries";
import { Button } from "@/components/ui/button";

export function PackedList({
  order,
  locked,
  removingId,
  onRemove,
}: {
  order: OrderDetail;
  locked: boolean;
  removingId?: number | null;
  onRemove: (unitId: number) => void;
}) {
  const groups = order.lines.map((line) => ({
    ...line,
    units: order.units.filter((unit) => unit.phoneModelId === line.phoneModelId),
  }));

  return (
    <section className="panel flex h-full flex-col p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="eyebrow">Packed units</p>
          <h2 className="mt-1 font-display text-lg font-semibold tracking-tight">
            What's in this order
          </h2>
        </div>
        <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
          {order.totalUnits} unit{order.totalUnits === 1 ? "" : "s"}
        </span>
      </div>

      {groups.length === 0 ? (
        <div className="mt-6 flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-border px-4 py-10 text-center">
          <PackageOpen className="h-7 w-7 text-muted-foreground" />
          <p className="mt-3 text-sm font-medium">Nothing packed yet</p>
          <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
            Scan an IMEI to add the matching phone to this order.
          </p>
        </div>
      ) : (
        <div className="mt-4 flex-1 space-y-3">
          {groups.map((group) => (
            <div
              key={group.id}
              className="rounded-2xl border border-border/80 bg-secondary/30 p-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-display text-[15px] font-semibold leading-snug tracking-tight">
                    {group.modelName}
                  </p>
                  <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.1em] text-muted-foreground">
                    {group.quantity} × {formatMoney(group.unitPrice)}
                  </p>
                </div>
                <p className="shrink-0 font-mono text-sm font-semibold">
                  {formatMoney(group.lineTotal)}
                </p>
              </div>

              <ul className="mt-2.5 space-y-1.5">
                {group.units.map((unit) => (
                  <li
                    key={unit.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-card px-2.5 py-1.5"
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

      <div className="mt-5 flex items-end justify-between border-t border-border/70 pt-4">
        <div>
          <p className="eyebrow">Order total</p>
          <p className="mt-1 font-mono text-[11px] text-muted-foreground">
            {order.totalUnits} × unit prices
          </p>
        </div>
        <p className="font-mono text-2xl font-semibold leading-none tracking-tight">
          {formatMoney(order.grandTotal)}
        </p>
      </div>
    </section>
  );
}
