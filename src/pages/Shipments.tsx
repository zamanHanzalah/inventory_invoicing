import { Link } from "react-router-dom";
import { Boxes, ChevronRight, Truck } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { NewShipmentSheet } from "@/components/shipments/NewShipmentSheet";
import { EmptyState } from "@/components/EmptyState";
import { Skeleton } from "@/components/ui/skeleton";
import { useShipments } from "@/lib/queries";
import { formatDateOnly, plural, shipmentLabel } from "@/lib/format";

export default function Shipments() {
  const { data: shipments, isLoading, isError } = useShipments();

  return (
    <div>
      <PageHeader
        eyebrow="Phase 1 · Receive stock"
        title="Shipments"
        description="Every delivery from a supplier. Open a shipment to add phone models and scan IMEIs into inventory."
        actions={<NewShipmentSheet />}
      />

      {isLoading ? (
        <div className="space-y-3">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-[92px] rounded-3xl" />
          ))}
        </div>
      ) : isError ? (
        <div className="panel p-6 text-sm text-destructive">
          Shipments could not be loaded. Make sure the local API is running.
        </div>
      ) : !shipments || shipments.length === 0 ? (
        <EmptyState
          icon={Truck}
          title="No shipments yet"
          description="Create your first shipment to start building the phone catalogue and scanning IMEIs."
          action={<NewShipmentSheet />}
        />
      ) : (
        <ul className="space-y-3">
          {shipments.map((shipment) => (
            <li key={shipment.id}>
              <Link
                to={`/shipments/${shipment.id}`}
                className="panel group flex items-center gap-4 p-4 transition-all hover:-translate-y-0.5 hover:border-primary/30 hover:shadow-[0_22px_44px_-30px_hsl(173_45%_20%)] sm:p-5"
              >
                <span className="hidden h-12 w-12 shrink-0 place-items-center rounded-2xl bg-primary/10 text-primary sm:grid">
                  <Boxes className="h-5 w-5" />
                </span>

                <div className="min-w-0 flex-1">
                  <p className="eyebrow">
                    {shipmentLabel(shipment.id)} · {formatDateOnly(shipment.shipmentDate)}
                  </p>
                  <h2 className="mt-1 truncate font-display text-lg font-semibold tracking-tight">
                    {shipment.supplierName}
                  </h2>
                  <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-muted-foreground">
                    {shipment.modelCount} {plural(shipment.modelCount, "model")} ·{" "}
                    <span className="text-[hsl(168_55%_28%)]">{shipment.inStock} in stock</span>
                    {shipment.sold > 0 ? ` · ${shipment.sold} sold` : ""}
                  </p>
                </div>

                <div className="hidden shrink-0 rounded-2xl bg-secondary/70 px-3 py-2 text-right sm:block">
                  <p className="font-mono text-xl font-semibold leading-none">
                    {shipment.totalUnits}
                  </p>
                  <p className="eyebrow mt-1">Units</p>
                </div>

                <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
