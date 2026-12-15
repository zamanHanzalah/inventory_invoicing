import { useState } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Lock, ScanLine } from "lucide-react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { loginFormSchema, type LoginFormValues } from "@/lib/validation";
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

export default function Login() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const nextParam = searchParams.get("next");
  const target = nextParam && nextParam.startsWith("/") ? nextParam : "/";

  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const form = useForm<LoginFormValues>({
    resolver: zodResolver(loginFormSchema),
    mode: "onChange",
    defaultValues: { username: "", password: "" },
  });

  if (user) {
    return <Navigate to={target} replace />;
  }

  const onSubmit = async (values: LoginFormValues) => {
    setPending(true);
    setServerError(null);
    try {
      await login(values.username, values.password);
      toast.success("Signed in.");
      navigate(target, { replace: true });
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.fields) {
          for (const [field, message] of Object.entries(error.fields)) {
            form.setError(field as keyof LoginFormValues, { message });
          }
        }
        setServerError(error.message);
      } else {
        setServerError("Could not sign in. Please try again.");
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col items-center justify-center gap-8 px-4 py-10 lg:flex-row lg:gap-16">
        <div className="hidden max-w-md flex-col lg:flex">
          <span className="grid h-14 w-14 place-items-center rounded-3xl bg-primary text-primary-foreground shadow-[inset_0_-4px_0_hsl(173_70%_12%)]">
            <ScanLine className="h-7 w-7" />
          </span>
          <p className="eyebrow mt-6">Ledger · phone inventory &amp; invoicing</p>
          <h1 className="mt-2 font-display text-4xl font-bold leading-tight tracking-tight">
            From pallet to invoice, scanned and accounted for.
          </h1>
          <p className="mt-4 text-[16px] leading-relaxed text-muted-foreground">
            Sign in to receive supplier shipments, intake IMEIs with a barcode
            scanner, pack customer orders and print two-part invoices.
          </p>
        </div>

        <div className="panel w-full max-w-md p-7 sm:p-9">
          <div className="flex items-center gap-3 lg:hidden">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-primary text-primary-foreground">
              <ScanLine className="h-5 w-5" />
            </span>
            <div>
              <p className="font-display text-xl font-bold tracking-tight">Ledger</p>
              <p className="eyebrow">Phone inventory &amp; invoicing</p>
            </div>
          </div>

          <h2 className="mt-2 font-display text-3xl font-bold tracking-tight lg:mt-0">
            Sign in
          </h2>
          <p className="mt-2 text-[15px] text-muted-foreground">
            Use the account your administrator created for you.
          </p>

          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(onSubmit)}
              className="mt-6 space-y-5"
              noValidate
            >
              <FormField
                control={form.control}
                name="username"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="eyebrow">Username</FormLabel>
                    <FormControl>
                      <Input
                        autoFocus
                        autoComplete="username"
                        autoCapitalize="none"
                        spellCheck={false}
                        placeholder="Your username"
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
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel className="eyebrow">Password</FormLabel>
                    <FormControl>
                      <Input
                        type="password"
                        autoComplete="current-password"
                        placeholder="Your password"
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
                  className="flex items-center gap-2 rounded-2xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-[14px] font-medium text-destructive"
                >
                  <Lock className="h-4 w-4 shrink-0" />
                  {serverError}
                </p>
              ) : null}

              <Button
                type="submit"
                disabled={!form.formState.isValid || pending}
                className="h-12 w-full rounded-2xl text-base font-medium"
              >
                {pending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Signing in…
                  </>
                ) : (
                  "Sign in"
                )}
              </Button>
            </form>
          </Form>

          <p className="mt-5 text-center text-[13px] leading-relaxed text-muted-foreground">
            Forgot your password? Ask an admin or manager to reset it from the
            Users screen.
          </p>
        </div>
      </div>
    </div>
  );
}
