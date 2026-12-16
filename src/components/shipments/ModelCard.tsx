import { useState } from "react";
import { Check, ChevronDown, Lock, Pencil, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import {
  useDeleteModel,
  useUpdateModelCost,
  type ShipmentModel,
} from "@/lib/queries";
import { ApiError } from "@/lib/api";
import { formatMoney } from "@/lib/format";
import { costInputSchema } from "@/lib/validation";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ImeiIntake } from "./ImeiIntake";

export function ModelCard({
  model,
  shipmentId,
  canManage,
  canIntake,
}: {
  model: ShipmentModel;
  shipmentId: number;
  canManage: boolean;
  canIntake: boolean;
}) {
  const [expanded, setExpanded] = useState(model.imeis.length <= 8);
  const deleteModel = useDeleteModel();
  const updateCost = useUpdateModelCost(shipmentId);
  const [editingCost, setEditingCost] = useState(false);
  const [costValue, setCostValue] = useState(
    model.cost === null || model.cost === undefined ? "" : String(model.cost),
  );
  const [costError, setCostError] = useState<string | null>(null);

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

  const startCostEdit = () => {
    setCostValue(model.cost === null || model.cost === undefined ? "" : String(model.cost));
    setCostError(null);
    setEditingCost(true);
  };

  const handleSaveCost = async () => {
    const parsed = costInputSchema.safeParse(costValue);
    if (!parsed.success) {
      setCostError(parsed.error.errors[0]?.message ?? "Enter a valid cost.");
      return;
    }
    try {
      await updateCost.mutateAsync({ modelId: model.id, cost: Number(costValue) });
      toast.success(`Updated cost for "${model.modelName}".`);
      setEditingCost(false);
      setCostError(null);
    } catch (error) {
      toast.error(
        error instanceof ApiError ? error.message : "Could not update the cost.",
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
            <span className="font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
              {model.inStock} in stock · {model.sold} sold
            </span>
            {canManage ? (
              editingCost ? (
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-2 py-1">
                  <span className="font-mono text-[12px] text-muted-foreground">$</span>
                  <Input
                    value={costValue}
                    onChange={(event) => setCostValue(event.target.value)}
                    inputMode="decimal"
                    autoFocus
                    aria-label={`Unit cost for ${model.modelName}`}
                    className="h-7 w-24 rounded-lg border-border px-2 font-mono tabular-nums text-[13px]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveCost()}
                    disabled={updateCost.isPending}
                    aria-label="Save cost"
                    className="grid h-7 w-7 place-items-center rounded-lg bg-primary/10 text-primary hover:bg-primary/20 disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingCost(false);
                      setCostError(null);
                    }}
                    aria-label="Cancel cost edit"
                    className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground hover:bg-secondary"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-xl border border-[hsl(168_40%_82%)] bg-[hsl(168_55%_94%)] px-2 py-1 font-mono text-[12px] tabular-nums text-[hsl(173_55%_22%)]">
                  {model.cost === null || model.cost === undefined
                    ? "Cost not set"
                    : `Cost ${formatMoney(model.cost)} / unit`}
                  <button
                    type="button"
                    onClick={startCostEdit}
                    aria-label="Edit cost"
                    className="grid h-4 w-4 place-items-center rounded text-[hsl(173_45%_34%)] hover:text-[hsl(173_60%_20%)]"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>
                </span>
              )
            ) : null}
          </div>
          {canManage && editingCost ? (
            <p className="mt-1.5 text-[12px] leading-relaxed text-muted-foreground">
              In-stock units of this type adopt the new cost; already-sold units keep
              the cost they were bought at.
            </p>
          ) : null}
          {canManage && editingCost && costError ? (
            <p className="field-error mt-1.5 text-[12px]">{costError}</p>
          ) : null}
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
        <ImeiIntake modelId={model.id} shipmentId={shipmentId} />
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
