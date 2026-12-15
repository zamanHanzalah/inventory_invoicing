import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import { useCreateShipment } from "@/lib/queries";
import { shipmentFormSchema, todayIsoDate, type ShipmentFormValues } from "@/lib/validation";
import { SupplierPicker } from "@/components/parties/SupplierPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

export function NewShipmentSheet() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const createShipment = useCreateShipment();

  const form = useForm<ShipmentFormValues>({
    resolver: zodResolver(shipmentFormSchema),
    mode: "onChange",
    defaultValues: { shipmentDate: todayIsoDate(), supplierId: undefined, notes: "" },
  });

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      form.reset({
        shipmentDate: todayIsoDate(),
        supplierId: undefined,
        notes: "",
      });
    }
  };

  const onSubmit = async (values: ShipmentFormValues) => {
    try {
      const created = await createShipment.mutateAsync({
        shipmentDate: values.shipmentDate,
        supplierId: values.supplierId,
        notes: values.notes?.trim() ? values.notes.trim() : undefined,
      });
      toast.success("Shipment created — add models and scan IMEIs.");
      setOpen(false);
      navigate(`/shipments/${created.id}`);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.field) {
          form.setError(error.field as keyof ShipmentFormValues, {
            message: error.message,
          });
        } else if (error.fields) {
          for (const [field, message] of Object.entries(error.fields)) {
            form.setError(field as keyof ShipmentFormValues, { message });
          }
          toast.error(error.message);
        } else {
          toast.error(error.message);
        }
      } else {
        toast.error("Could not create the shipment.");
      }
    }
  };

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>
        <Button className="h-11 rounded-2xl px-5 font-medium shadow-[0_14px_24px_-18px_hsl(173_60%_20%)]">
          <Plus className="mr-1.5 h-4 w-4" />
          New shipment
        </Button>
      </SheetTrigger>

      <SheetContent className="w-full rounded-l-3xl border-l-border/70 bg-background p-6 sm:max-w-md">
        <SheetHeader className="space-y-1.5 text-left">
          <p className="eyebrow">Phase 1 · Receive</p>
          <SheetTitle className="font-display text-2xl tracking-tight">
            New shipment
          </SheetTitle>
          <SheetDescription>
            Pick the supplier who delivered the stock. You'll add phone models and
            IMEIs next.
          </SheetDescription>
        </SheetHeader>

        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="mt-6 space-y-5"
            noValidate
          >
            <FormField
              control={form.control}
              name="shipmentDate"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Shipment date</FormLabel>
                  <FormControl>
                    <Input
                      type="date"
                      max={todayIsoDate()}
                      className="h-12 rounded-2xl border-border bg-card px-4"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="supplierId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel htmlFor="shipment-supplier" className="eyebrow">
                    Supplier
                  </FormLabel>
                  <SupplierPicker
                    id="shipment-supplier"
                    value={field.value ?? null}
                    onChange={(value) => field.onChange(value ?? undefined)}
                    allowCreate
                    invalid={Boolean(form.formState.errors.supplierId)}
                  />
                  <p className="mt-1.5 text-[13px] text-muted-foreground">
                    Search by name, or add a new supplier without leaving this
                    sheet.
                  </p>
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="notes"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Notes (optional)</FormLabel>
                  <FormControl>
                    <Textarea
                      rows={3}
                      placeholder="Pallet count, specs, anything worth remembering."
                      className="rounded-2xl border-border bg-card px-4 py-3"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            <Button
              type="submit"
              disabled={!form.formState.isValid || createShipment.isPending}
              className="h-12 w-full rounded-2xl text-base font-medium"
            >
              {createShipment.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating…
                </>
              ) : (
                "Create shipment"
              )}
            </Button>
          </form>
        </Form>
      </SheetContent>
    </Sheet>
  );
}
