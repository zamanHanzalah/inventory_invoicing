import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import { useCreateOrder, useNextOrderNumber } from "@/lib/queries";
import { orderFormSchema, type OrderFormValues } from "@/lib/validation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

export function NewOrderSheet() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const createOrder = useCreateOrder();
  const nextNumber = useNextOrderNumber(open);

  const form = useForm<OrderFormValues>({
    resolver: zodResolver(orderFormSchema),
    mode: "onChange",
    defaultValues: { orderNumber: "", customerName: "", customerContact: "" },
  });

  // Pre-fill with the server's suggestion (ORD-YYYYMMDD-001) whenever it arrives.
  useEffect(() => {
    if (!open || !nextNumber.data?.orderNumber) return;
    if (!form.formState.dirtyFields.orderNumber) {
      form.setValue("orderNumber", nextNumber.data.orderNumber, {
        shouldValidate: true,
      });
    }
  }, [open, nextNumber.data?.orderNumber, form]);

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) {
      form.reset({
        orderNumber: nextNumber.data?.orderNumber ?? "",
        customerName: "",
        customerContact: "",
      });
    }
  };

  const onSubmit = async (values: OrderFormValues) => {
    try {
      const created = await createOrder.mutateAsync({
        orderNumber: values.orderNumber,
        customerName: values.customerName,
        customerContact: values.customerContact?.trim()
          ? values.customerContact.trim()
          : undefined,
      });
      toast.success(`Order ${created.orderNumber} created — start scanning IMEIs.`);
      setOpen(false);
      navigate(`/orders/${created.id}`);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.field === "orderNumber") {
          form.setError("orderNumber", { message: error.message });
        } else if (error.fields) {
          for (const [field, message] of Object.entries(error.fields)) {
            form.setError(field as keyof OrderFormValues, { message });
          }
          toast.error(error.message);
        } else {
          toast.error(error.message);
        }
      } else {
        toast.error("Could not create the order.");
      }
    }
  };

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetTrigger asChild>
        <Button className="h-11 rounded-2xl px-5 font-medium shadow-[0_14px_24px_-18px_hsl(173_60%_20%)]">
          <Plus className="mr-1.5 h-4 w-4" />
          New order
        </Button>
      </SheetTrigger>

      <SheetContent className="w-full rounded-l-3xl border-l-border/70 bg-background p-6 sm:max-w-md">
        <SheetHeader className="space-y-1.5 text-left">
          <p className="eyebrow">Phase 2 · Pack</p>
          <SheetTitle className="font-display text-2xl tracking-tight">
            New order
          </SheetTitle>
          <SheetDescription>
            Create the order, then scan the IMEIs of the phones going into it.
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
              name="orderNumber"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Order number</FormLabel>
                  <FormControl>
                    <Input
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={nextNumber.data?.orderNumber ?? "ORD-20240131-001"}
                      className="input-mono h-12 rounded-2xl border-border bg-card px-4"
                      {...field}
                    />
                  </FormControl>
                  <p className="mt-1.5 text-[12px] text-muted-foreground">
                    Suggested automatically, edit if your paperwork uses another format.
                  </p>
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="customerName"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Customer name</FormLabel>
                  <FormControl>
                    <Input
                      autoComplete="off"
                      placeholder="e.g. Northline Mobile"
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
              name="customerContact"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Customer contact (optional)</FormLabel>
                  <FormControl>
                    <Input
                      autoComplete="off"
                      placeholder="Phone or email"
                      className="h-12 rounded-2xl border-border bg-card px-4"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            <Button
              type="submit"
              disabled={!form.formState.isValid || createOrder.isPending}
              className="h-12 w-full rounded-2xl text-base font-medium"
            >
              {createOrder.isPending ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Creating…
                </>
              ) : (
                "Create order"
              )}
            </Button>
          </form>
        </Form>
      </SheetContent>
    </Sheet>
  );
}
