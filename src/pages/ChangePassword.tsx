import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { KeyRound, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useChangePassword } from "@/lib/queries";
import {
  changePasswordFormSchema,
  type ChangePasswordFormValues,
} from "@/lib/validation";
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

export default function ChangePassword() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const changePassword = useChangePassword();
  const [serverError, setServerError] = useState<string | null>(null);

  const form = useForm<ChangePasswordFormValues>({
    resolver: zodResolver(changePasswordFormSchema),
    mode: "onChange",
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
  });

  const onSubmit = async (values: ChangePasswordFormValues) => {
    setServerError(null);
    try {
      await changePassword.mutateAsync({
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
      toast.success("Password updated. Use it the next time you sign in.");
      form.reset({
        currentPassword: "",
        newPassword: "",
        confirmPassword: "",
      });
      // The forced-rotation gate is lifted the moment the flag clears, so take
      // the user back into the app instead of leaving them on this screen.
      navigate("/", { replace: true });
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.fields || error.field) {
          const entries = error.fields
            ? Object.entries(error.fields)
            : ([[error.field as string, error.message]] as Array<[string, string]>);
          for (const [field, message] of entries) {
            form.setError(field as keyof ChangePasswordFormValues, { message });
          }
        }
        setServerError(error.message);
      } else {
        setServerError("Could not update the password. Try again.");
      }
    }
  };

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        eyebrow="Account"
        title="Change password"
        description={
          user
            ? `Signed in as ${user.username}. Choose a new password with at least 8 characters.`
            : "Choose a new password with at least 8 characters."
        }
      />

      {user?.usesDefaultPassword ? (
        <div className="mb-5 flex items-start gap-3 rounded-3xl border border-[hsl(36_80%_70%)] bg-[hsl(36_90%_90%)] p-4">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-[hsl(26_72%_28%)] text-white">
            <KeyRound className="h-5 w-5" />
          </span>
          <div>
            <p className="font-semibold text-[hsl(26_72%_24%)]">
              You must choose a new password to continue
            </p>
            <p className="mt-0.5 text-[14px] leading-relaxed text-[hsl(26_72%_30%)]">
              Your account still holds a one-time password that someone else
              set — either the seeded admin password or one an administrator
              reset. Pick a password only you know to unlock the workspace.
            </p>
          </div>
        </div>
      ) : null}

      <section className="panel p-6 sm:p-8">
        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="space-y-5"
            noValidate
          >
            <FormField
              control={form.control}
              name="currentPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Current password</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="current-password"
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
              name="newPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">New password</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      placeholder="At least 8 characters"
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
              name="confirmPassword"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Confirm new password</FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      className="h-12 rounded-2xl border-border bg-card px-4 text-[15px]"
                      {...field}
                    />
                  </FormControl>
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            {serverError ? (
              <p
                role="alert"
                className="rounded-2xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-[14px] font-medium text-destructive"
              >
                {serverError}
              </p>
            ) : null}

            <div className="flex justify-end">
              <Button
                type="submit"
                disabled={!form.formState.isValid || changePassword.isPending}
                className="h-12 rounded-2xl px-6 text-base"
              >
                {changePassword.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Updating…
                  </>
                ) : (
                  "Update password"
                )}
              </Button>
            </div>
          </form>
        </Form>
      </section>
    </div>
  );
}
