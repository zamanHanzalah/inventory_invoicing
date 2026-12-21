import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Archive,
  FileSpreadsheet,
  Loader2,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { ModelCard } from "@/components/shipments/ModelCard";
import { BulkImportDialog } from "@/components/shipments/BulkImportDialog";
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
  useDeleteShipment,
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
  const navigate = useNavigate();
  const shipmentId = Number(params.id);
  const { canManage } = useAuth();
  const { data: shipment, isLoading, isError, error } = useShipment(
    Number.isFinite(shipmentId) ? shipmentId : null,
  );
  const addModel = useAddModel(Number.isFinite(shipmentId) ? shipmentId : 0);
  const deleteShipment = useDeleteShipment();
  const updateStatus = useUpdateShipmentStatus(
    Number.isFinite(shipmentId) ? shipmentId : 0,
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);

  const form = useForm<PhoneModelFormValues>({
    resolver: zodResolver(phoneModelFormSchema),
    mode: "onChange",
    defaultValues: { modelName: "", cost: "" },
  });

  const modelNameValue = form.watch("modelName") ?? "";

  const onSubmit = async (values: PhoneModelFormValues) => {
    try {
      const added = await addModel.mutateAsync({
        modelName: values.modelName,
        cost: Number(values.cost),
      });
      toast.success(
        added.reused
          ? `Linked existing phone type "${added.modelName}" to this shipment.`
          : `Added phone type "${added.modelName}".`,
      );
      form.reset({ modelName: "", cost: "" });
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
        toast.error("Could not add the phone type.");
      }
    }
  };

  const handleDeleteShipment = async () => {
    try {
      await deleteShipment.mutateAsync(shipmentId);
      toast.success(`${shipmentLabel(shipmentId)} and its phone types were deleted.`);
      setDeleteOpen(false);
      navigate("/shipments");
    } catch (err) {
      toast.error(
        err instanceof ApiError ? err.message : "Could not delete the shipment.",
      );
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
            ? "Add the phone types on this delivery, then scan the IMEI of every unit as it is unpacked."
            : "Select a phone model and scan the IMEI of each unit as it is unpacked.")
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusChip status={shipment.status} />
            {canManage ? (
              <>
                {isActive ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setBulkImportOpen(true)}
                    className="h-11 rounded-2xl px-4 text-[14px]"
                  >
                    <FileSpreadsheet className="mr-1.5 h-4 w-4" />
                    Bulk import from Excel
                  </Button>
                ) : null}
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
                {isActive ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => setDeleteOpen(true)}
                    disabled={deleteShipment.isPending}
                    className="h-11 rounded-2xl px-4 text-[14px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="mr-1.5 h-4 w-4" />
                    Delete shipment
                  </Button>
                ) : null}
              </>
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
              Re-activate it to add more phone types or scan more IMEIs.
            </p>
          </div>
        </div>
      ) : null}

      <div className="mb-6 grid grid-cols-3 gap-3">
        {[
          { label: "Phone types", value: shipment.models.length },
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
          <p className="eyebrow mb-1">Add a phone type</p>
          <p className="mb-3 text-[14px] leading-relaxed text-muted-foreground">
            Add a phone type to this shipment. Reuse an existing type by typing its
            exact name — phone types are shared across shipments, inventory and orders.
            Enter the unit cost you paid for this phone type on this shipment.
          </p>
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onSubmit)}
              className="grid gap-4 sm:grid-cols-[1fr_160px_auto] sm:items-start"
              noValidate
            >
              <FormField
                control={form.control}
                name="modelName"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="eyebrow">Phone type name</FormLabel>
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
                name="cost"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="eyebrow">Unit cost</FormLabel>
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-[14px] text-muted-foreground">
                        $
                      </span>
                      <FormControl>
                        <Input
                          inputMode="decimal"
                          placeholder="120"
                          autoComplete="off"
                          className="h-12 rounded-2xl border-border bg-card pl-7 pr-4 font-mono tabular-nums"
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
                    Add type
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
          title="No phone types on this shipment yet"
          description={
            canManage && isActive
              ? "Add the first phone type above, then start scanning IMEIs."
              : "Phone types will appear here once an admin or manager adds them to this shipment."
          }
        />
      ) : (
        <div className="space-y-4">
          <p className="eyebrow">
            {shipment.models.length} phone {plural(shipment.models.length, "type")} on this shipment
          </p>
          {shipment.models.map((model) => (
            <ModelCard
              key={model.id}
              model={model}
              shipmentId={shipment.id}
              canManage={canManage}
              canIntake={isActive}
            />
          ))}
        </div>
      )}

      <BulkImportDialog
        open={bulkImportOpen}
        onOpenChange={setBulkImportOpen}
        shipmentId={shipment.id}
        shipmentModels={shipment.models.map((model) => ({
          name: model.modelName,
          cost: model.cost ?? null,
        }))}
      />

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

      <ConfirmDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        title="Delete this shipment?"
        description={`This permanently removes ${shipmentLabel(shipment.id)} and its phone types. Any in-stock IMEIs that were scanned into it are removed too. Shipments with sold or invoiced phones cannot be deleted.`}
        confirmLabel="Yes, delete shipment"
        onConfirm={() => void handleDeleteShipment()}
        pending={deleteShipment.isPending}
        destructive
      />
    </div>
  );
}
