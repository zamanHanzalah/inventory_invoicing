import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import {
  useCreateCustomer,
  useCreateSupplier,
  useUpdateCustomer,
  useUpdateSupplier,
  type Customer,
  type Party,
  type Supplier,
} from "@/lib/queries";
import { partyFormSchema, type PartyFormValues } from "@/lib/validation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";

const EMPTY: PartyFormValues = {
  name: "",
  contactPerson: "",
  phone: "",
  email: "",
  address: "",
  notes: "",
};

function PartyDialog({
  open,
  onOpenChange,
  initial,
  entityLabel,
  onSave,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: Party | null;
  entityLabel: string;
  onSave: (values: PartyFormValues) => Promise<Party>;
  onSaved: (party: Party) => void;
}) {
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const editing = Boolean(initial);

  const form = useForm<PartyFormValues>({
    resolver: zodResolver(partyFormSchema),
    mode: "onChange",
    defaultValues: EMPTY,
  });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    form.reset({
      name: initial?.name ?? "",
      contactPerson: initial?.contactPerson ?? "",
      phone: initial?.phone ?? "",
      email: initial?.email ?? "",
      address: initial?.address ?? "",
      notes: initial?.notes ?? "",
    });
  }, [open, initial, form]);

  const onSubmit = async (values: PartyFormValues) => {
    setPending(true);
    setFormError(null);
    try {
      const saved = await onSave(values);
      toast.success(
        editing
          ? `${entityLabel} updated.`
          : `${entityLabel} created.`,
      );
      onSaved(saved);
      onOpenChange(false);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.fields || error.field) {
          const entries = error.fields
            ? Object.entries(error.fields)
            : ([[error.field as string, error.message]] as Array<[string, string]>);
          for (const [field, message] of entries) {
            form.setError(field as keyof PartyFormValues, { message });
          }
        }
        if (!error.fields && !error.field) setFormError(error.message);
      } else {
        setFormError("Could not save. Try again.");
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-3xl border-border/80 sm:max-w-lg">
        <DialogHeader className="text-left">
          <p className="eyebrow">
            {editing ? `Edit ${entityLabel.toLowerCase()}` : `New ${entityLabel.toLowerCase()}`}
          </p>
          <DialogTitle className="font-display text-2xl tracking-tight">
            {editing ? initial?.name : `Add ${entityLabel.toLowerCase()}`}
          </DialogTitle>
          <DialogDescription className="text-[15px]">
            Keep the name, contact details and notes up to date — they appear on
            orders and invoices.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="mt-2 space-y-4"
            noValidate
          >
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">{entityLabel} name</FormLabel>
                  <FormControl>
                    <Input
                      autoFocus
                      autoComplete="off"
                      placeholder={`e.g. ${
                        entityLabel === "Customer"
                          ? "Northline Mobile"
                          : "Shenzhen Ridge Telecom"
                      }`}
                      className="h-12 rounded-2xl border-border bg-card px-4 text-[15px]"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="contactPerson"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="eyebrow">Contact person</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete="off"
                        className="h-12 rounded-2xl border-border bg-card px-4 text-[15px]"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage className="field-error" />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="phone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="eyebrow">Phone (optional)</FormLabel>
                    <FormControl>
                      <Input
                        autoComplete="off"
                        inputMode="tel"
                        className="h-12 rounded-2xl border-border bg-card px-4 text-[15px]"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage className="field-error" />
                  </FormItem>
                )}
              />
            </div>

            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Email (optional)</FormLabel>
                  <FormControl>
                    <Input
                      type="email"
                      autoComplete="off"
                      placeholder="name@example.com"
                      className="h-12 rounded-2xl border-border bg-card px-4 text-[15px]"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="address"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Address (optional)</FormLabel>
                  <FormControl>
                    <Input
                      autoComplete="off"
                      className="h-12 rounded-2xl border-border bg-card px-4 text-[15px]"
                      {...field}
                    />
                  </FormControl>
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
                      className="rounded-2xl border-border bg-card px-4 py-3 text-[15px]"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            {formError ? (
              <p className="rounded-2xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-[14px] font-medium text-destructive">
                {formError}
              </p>
            ) : null}

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="h-12 rounded-2xl border-border bg-card px-5"
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!form.formState.isValid || pending}
                className="h-12 rounded-2xl px-5"
              >
                {pending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving…
                  </>
                ) : editing ? (
                  "Save changes"
                ) : (
                  `Create ${entityLabel.toLowerCase()}`
                )}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

export function CustomerFormDialog({
  open,
  onOpenChange,
  initial,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: Customer | null;
  onSaved?: (customer: Customer) => void;
}) {
  const create = useCreateCustomer();
  const update = useUpdateCustomer();
  return (
    <PartyDialog
      open={open}
      onOpenChange={onOpenChange}
      initial={initial}
      entityLabel="Customer"
      onSave={(values) =>
        initial
          ? update.mutateAsync({ id: initial.id, values })
          : create.mutateAsync(values)
      }
      onSaved={(party) => onSaved?.(party)}
    />
  );
}

export function SupplierFormDialog({
  open,
  onOpenChange,
  initial,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: Supplier | null;
  onSaved?: (supplier: Supplier) => void;
}) {
  const create = useCreateSupplier();
  const update = useUpdateSupplier();
  return (
    <PartyDialog
      open={open}
      onOpenChange={onOpenChange}
      initial={initial}
      entityLabel="Supplier"
      onSave={(values) =>
        initial
          ? update.mutateAsync({ id: initial.id, values })
          : create.mutateAsync(values)
      }
      onSaved={(party) => onSaved?.(party)}
    />
  );
}
