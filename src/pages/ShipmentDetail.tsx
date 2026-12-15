import { useParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { ModelCard } from "@/components/shipments/ModelCard";
import { EmptyState } from "@/components/EmptyState";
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
import { useAddModel, useShipment } from "@/lib/queries";
import { formatDateOnly, plural, shipmentLabel } from "@/lib/format";
import {
  phoneModelFormSchema,
  type PhoneModelFormValues,
} from "@/lib/validation";

export default function ShipmentDetail() {
  const params = useParams();
  const shipmentId = Number(params.id);
  const { data: shipment, isLoading, isError } = useShipment(
    Number.isFinite(shipmentId) ? shipmentId : null,
  );
  const addModel = useAddModel(Number.isFinite(shipmentId) ? shipmentId : 0);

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
    return (
      <div className="panel p-6 text-sm text-destructive">
        That shipment could not be found.
      </div>
    );
  }

  const inStock = shipment.models.reduce((sum, model) => sum + model.inStock, 0);
  const sold = shipment.models.reduce((sum, model) => sum + model.sold, 0);

  return (
    <div>
      <PageHeader
        back={{ to: "/shipments", label: "All shipments" }}
        eyebrow={`${shipmentLabel(shipment.id)} · ${formatDateOnly(shipment.shipmentDate)}`}
        title={shipment.supplierName}
        description={
          [
            shipment.supplierContactPerson,
            shipment.supplierPhone,
            shipment.supplierEmail,
          ]
            .filter(Boolean)
            .join(" · ") ||
          shipment.notes ||
          "Add the phone models on this delivery, then scan the IMEI of every unit as it is unpacked."
        }
      />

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

      {shipment.models.length === 0 ? (
        <EmptyState
          icon={Plus}
          title="No models on this shipment yet"
          description="Add the first phone model above — its name and unit price — then start scanning IMEIs."
        />
      ) : (
        <div className="space-y-4">
          <p className="eyebrow">
            {shipment.models.length} {plural(shipment.models.length, "model")} on this shipment
          </p>
          {shipment.models.map((model) => (
            <ModelCard key={model.id} model={model} />
          ))}
        </div>
      )}
    </div>
  );
}
