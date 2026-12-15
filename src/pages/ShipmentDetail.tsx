import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Archive, Loader2, Plus, RotateCcw, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { ModelCard } from "@/components/shipments/ModelCard";
import { EmptyState } from "@/components/EmptyState";
import { StatusChip } from "@/components/StatusChip";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  useAddModel,
  useShipment,
  useUpdateShipmentStatus,
} from "@/lib/queries";
import { formatDateOnly, plural, shipmentLabel } from "@/lib/format";
import {
  phoneModelFormSchema,
  type PhoneModelFormValues,
} from "@/lib/validation";

export default function ShipmentDetail() {
  const params = useParams();
  const shipmentId = Number(params.id);
  const { canManage } = useAuth();
  const { data: shipment, isLoading, isError, error } = useShipment(
    Number.isFinite(shipmentId) ? shipmentId : null,
  );
  const addModel = useAddModel(Number.isFinite(shipmentId) ? shipmentId : 0);
  const updateStatus = useUpdateShipmentStatus(
    Number.isFinite(shipmentId) ? shipmentId : 0,
  );
  const [confirmOpen, setConfirmOpen] = useState(false);

  const form = useForm<PhoneModelFormValues>({
    resolver: zodResolver(phoneModelFormSchema),
    mode: "onChange",
    defaultValues: { modelName: "", unitPrice: "" },
  });

  const modelNameValue = form.watch("modelName") ?? "";

  const onSubmit = async (values: PhoneModelFormValues) => {
    try {
      const created = await addModel.mutateAsync({
        modelName: values.modelName,
        unitPrice: Number(values.unitPrice),
      });
      toast.success(`Added "${created.modelName}".`);
      form.reset({ modelName: "", unitPrice: "" });
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.fields || error.field) {
          const entries = error.fields
            ? Object.entries(error.fields)
            : [[error.field as string, error.message] as [string, string]];
          for (const [field, message] of entries) {
            form.setError(field as keyof PhoneModelFormValues, { message });
          }
        }
        toast.error(error.message);
      } else {
        toast.error("Could not add the model.");
      }
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24 rounded-3xl" />
        <Skeleton className="h-40 rounded-3xl" />
        <Skeleton className="h-64 rounded-3xl" />
      </div>
    );
  }

  if (isError || !shipment) {
    const forbidden = error instanceof ApiError && error.status === 403;
    return (
      <div className="panel mx-auto max-w-lg p-8 text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-destructive/10 text-destructive">
          <ShieldAlert className="h-7 w-7" />
        </span>
        <p className="eyebrow mt-5">
          {forbidden ? "Shipment unavailable" : "Not found"}
        </p>
        <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight">
          {forbidden
            ? "This shipment isn't available"
            : "That shipment could not be found"}
        </h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
          {forbidden
            ? "Completed shipments are no longer available for stock intake. Ask an admin or manager if you need access."
            : "It may have been removed, or the link is incorrect."}
        </p>
        <Button asChild className="mt-6 h-11 rounded-2xl px-5">
          <Link to="/shipments">
            Back to {canManage ? "shipments" : "active shipments"}
          </Link>
        </Button>
      </div>
    );
  }

  const isActive = shipment.status === "active";
  const inStock = shipment.models.reduce((sum, model) => sum + model.inStock, 0);
  const sold = shipment.models.reduce((sum, model) => sum + model.sold, 0);
  const nextStatus = isActive ? "completed" : "active";

  const handleStatusChange = async () => {
    try {
      await updateStatus.mutateAsync(nextStatus);
      toast.success(
        nextStatus === "completed"
          ? "Shipment marked as completed."
          : "Shipment re-activated — employees can add IMEIs again.",
      );
      setConfirmOpen(false);
    } catch (err) {
      toast.error(
        err instanceof ApiError
          ? err.message
          : "Could not update the shipment status.",
      );
    }
  };

  return (
    <div>
      <PageHeader
        back={{
          to: "/shipments",
          label: canManage ? "All shipments" : "Active shipments",
        }}
        eyebrow={`${shipmentLabel(shipment.id)} · ${formatDateOnly(shipment.shipmentDate)}`}
        title={shipment.supplierName ?? shipmentLabel(shipment.id)}
        description={
          [
            shipment.supplierContactPerson,
            shipment.supplierPhone,
            shipment.supplierEmail,
          ]
            .filter(Boolean)
            .join(" · ") ||
          shipment.notes ||
          (canManage
            ? "Add the phone models on this delivery, then scan the IMEI of every unit as it is unpacked."
            : "Select a phone model and scan the IMEI of each unit as it is unpacked.")
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip status={shipment.status} />
            {canManage ? (
              <Button
                type="button"
                variant={isActive ? "default" : "outline"}
                onClick={() => setConfirmOpen(true)}
                disabled={updateStatus.isPending}
                className="h-11 rounded-2xl px-4 text-[14px]"
              >
                {isActive ? (
                  <Archive className="mr-1.5 h-4 w-4" />
                ) : (
                  <RotateCcw className="mr-1.5 h-4 w-4" />
                )}
                {isActive ? "Complete shipment" : "Re-activate shipment"}
              </Button>
            ) : null}
          </div>
        }
      />

      {!isActive ? (
        <div className="mb-5 flex items-start gap-3 rounded-3xl border border-[hsl(36_80%_70%)] bg-[hsl(36_92%_93%)] p-4 text-[hsl(26_72%_24%)]">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[hsl(36_90%_84%)]">
            <Archive className="h-5 w-5" />
          </span>
          <div>
            <p className="font-display text-base font-semibold tracking-tight">
              This shipment is completed
            </p>
            <p className="mt-0.5 text-[14px] leading-relaxed">
              It is closed for stock intake and hidden from employees.
              Re-activate it to add more phone models or scan more IMEIs.
            </p>
          </div>
        </div>
      ) : null}

      <div className="mb-6 grid grid-cols-3 gap-3">
        {[
          { label: "Models", value: shipment.models.length },
          { label: "In stock", value: inStock },
          { label: "Sold", value: sold },
        ].map((stat) => (
          <div
            key={stat.label}
            className="rounded-2xl border border-border/80 bg-card px-4 py-3"
          >
            <p className="eyebrow">{stat.label}</p>
            <p className="mt-1 font-mono text-2xl font-semibold leading-none">
              {stat.value}
            </p>
          </div>
        ))}
      </div>

      {canManage && isActive ? (
        <section className="panel mb-6 p-5">
          <p className="eyebrow mb-3">Add a phone model</p>
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onSubmit)}
              className="grid gap-4 sm:grid-cols-[1fr_180px_auto] sm:items-start"
              noValidate
            >
              <FormField
                control={form.control}
                name="modelName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="eyebrow">Model name</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="iPhone 14 Pro Max 128g Red"
                        maxLength={100}
                        autoComplete="off"
                        className="h-12 rounded-2xl border-border bg-card px-4"
                        {...field}
                      />
                    </FormControl>
                    <div className="flex items-start justify-between gap-2">
                      <FormMessage className="field-error" />
                      <span className="ml-auto mt-1.5 font-mono text-[11px] text-muted-foreground">
                        {modelNameValue.length}/100
                      </span>
                    </div>
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="unitPrice"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="eyebrow">Unit price</FormLabel>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm text-muted-foreground">
                        $
                      </span>
                      <FormControl>
                        <Input
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="749"
                          className="input-mono h-12 rounded-2xl border-border bg-card pl-8 pr-3"
                          {...field}
                        />
                      </FormControl>
                    </div>
                    <FormMessage className="field-error" />
                  </FormItem>
                )}
              />

              <Button
                type="submit"
                disabled={!form.formState.isValid || addModel.isPending}
                className="h-12 rounded-2xl px-5 sm:mt-[22px]"
              >
                {addModel.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <>
                    <Plus className="mr-1.5 h-4 w-4" />
                    Add model
                  </>
                )}
              </Button>
            </form>
          </Form>
        </section>
      ) : null}

      {shipment.models.length === 0 ? (
        <EmptyState
          icon={Plus}
          title="No models on this shipment yet"
          description={
            canManage && isActive
              ? "Add the first phone model above — its name and unit price — then start scanning IMEIs."
              : "Phone models will appear here once an admin or manager adds them to this shipment."
          }
        />
      ) : (
        <div className="space-y-4">
          <p className="eyebrow">
            {shipment.models.length} {plural(shipment.models.length, "model")} on this shipment
          </p>
          {shipment.models.map((model) => (
            <ModelCard
              key={model.id}
              model={model}
              canManage={canManage}
              canIntake={isActive}
            />
          ))}
        </div>
      )}

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={isActive ? "Complete this shipment?" : "Re-activate this shipment?"}
        description={
          isActive
            ? "Completed shipments are hidden from employees and closed for IMEI intake. You can re-activate it later if there is a problem."
            : "Re-activating makes this shipment visible to employees again and reopens intake for more IMEIs."
        }
        confirmLabel={isActive ? "Yes, complete shipment" : "Yes, re-activate"}
        onConfirm={() => void handleStatusChange()}
        pending={updateStatus.isPending}
        destructive={false}
      />
    </div>
  );
}
