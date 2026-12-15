import { useState } from "react";
import { ChevronDown, Lock, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { formatMoney } from "@/lib/format";
import { useDeleteModel, type ShipmentModel } from "@/lib/queries";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { MonoChip } from "@/components/MonoChip";
import { ImeiIntake } from "./ImeiIntake";

export function ModelCard({
  model,
  canManage,
  canIntake,
}: {
  model: ShipmentModel;
  canManage: boolean;
  canIntake: boolean;
}) {
  const [expanded, setExpanded] = useState(model.imeis.length <= 8);
  const deleteModel = useDeleteModel();

  const handleDelete = async () => {
    try {
      await deleteModel.mutateAsync(model.id);
      toast.success(`Removed "${model.modelName}".`);
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : "Could not delete the model.",
      );
    }
  };

  return (
    <section className="panel p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-lg font-semibold leading-snug tracking-tight">
            {model.modelName}
          </h2>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {model.unitPrice !== null ? (
              <MonoChip className="border-primary/20 bg-primary/10 text-primary">
                {formatMoney(model.unitPrice)}
              </MonoChip>
            ) : null}
            <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
              {model.inStock} in stock · {model.sold} sold
            </span>
          </div>
        </div>

        {canManage && canIntake && model.total === 0 ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleDelete}
            disabled={deleteModel.isPending}
            className="rounded-2xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            Remove
          </Button>
        ) : null}
      </div>

      {canIntake ? (
        <ImeiIntake modelId={model.id} />
      ) : (
        <p className="mt-4 flex items-center gap-2 rounded-2xl border border-border/80 bg-secondary/50 px-3.5 py-2.5 text-[13px] text-muted-foreground">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          This shipment is completed. Re-activate it to add more IMEIs.
        </p>
      )}

      <div className="mt-4 border-t border-border/70 pt-3">
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="flex w-full items-center justify-between gap-2 text-left"
        >
          <span className="eyebrow">
            {model.imeis.length} IMEI{model.imeis.length === 1 ? "" : "s"} on record
          </span>
          <ChevronDown
            className={cn(
              "h-4 w-4 text-muted-foreground transition-transform",
              expanded && "rotate-180",
            )}
          />
        </button>

        {expanded ? (
          model.imeis.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">
              No IMEIs yet — scan the first unit above.
            </p>
          ) : (
            <ul className="mt-3 flex flex-wrap gap-2">
              {model.imeis.map((item) => (
                <li
                  key={item.id}
                  title={`Received ${new Date(item.receivedAt).toLocaleString()}`}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 font-mono text-[12px] tracking-[0.06em]",
                    item.status === "in_stock"
                      ? "border-[hsl(168_40%_80%)] bg-[hsl(168_55%_95%)] text-[hsl(173_60%_20%)]"
                      : "border-[hsl(36_80%_80%)] bg-[hsl(36_90%_94%)] text-[hsl(26_72%_27%)]",
                  )}
                >
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      item.status === "in_stock"
                        ? "bg-[hsl(168_60%_34%)]"
                        : "bg-[hsl(30_85%_45%)]",
                    )}
                  />
                  {item.imei}
                </li>
              ))}
            </ul>
          )
        ) : null}
      </div>
    </section>
  );
}
