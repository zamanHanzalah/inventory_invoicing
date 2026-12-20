import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2, Pencil, Plus, Trash2, UserCog } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { RoleBadge } from "@/components/RoleBadge";
import {
  FilterBar,
  FilterField,
  FilterSearch,
  filterControlClass,
} from "@/components/FilterBar";
import { Pagination } from "@/components/Pagination";
import {
  SortableHeader,
  toggleSort,
  type SortState,
} from "@/components/SortableHeader";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  useCreateUser,
  useDeleteAllUsers,
  useResetUserPassword,
  useUpdateUser,
  useUsers,
  type UserRow,
} from "@/lib/queries";
import {
  userCreateFormSchema,
  userEditFormSchema,
  type UserCreateFormValues,
  type UserEditFormValues,
  type UserRole,
} from "@/lib/validation";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { formatDateTimeWithTime } from "@/lib/format";
import { cn } from "@/lib/utils";

function applyApiError(
  error: unknown,
  setFieldError: (field: string, message: string) => void,
  setFormError: (message: string | null) => void,
): void {
  if (error instanceof ApiError) {
    const entries = error.fields
      ? Object.entries(error.fields)
      : error.field
        ? ([[error.field, error.message]] as Array<[string, string]>)
        : [];
    let mapped = false;
    for (const [field, message] of entries) {
      setFieldError(field, message);
      mapped = true;
    }
    if (!mapped) setFormError(error.message);
  } else {
    setFormError("Could not save the account. Try again.");
  }
}

/** Admins can grant the admin role and manage admin accounts; managers cannot. */
function roleOptionsForRole(role: string | undefined): Array<{ value: UserRole; label: string }> {
  const options: Array<{ value: UserRole; label: string }> = [
    { value: "employee", label: "Employee" },
    { value: "manager", label: "Manager" },
  ];
  // Keep an existing admin value selectable for admins so the form stays valid.
  if (role === "admin") options.push({ value: "admin", label: "Admin" });
  return options;
}

function CreateUserDialog({
  open,
  onOpenChange,
  currentRole,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentRole: string | undefined;
}) {
  const isAdmin = currentRole === "admin";
  const createUser = useCreateUser();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<UserCreateFormValues>({
    resolver: zodResolver(userCreateFormSchema),
    mode: "onChange",
    defaultValues: { username: "", password: "", role: "employee" },
  });

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    form.reset({ username: "", password: "", role: "employee" });
  }, [open, form]);

  const onSubmit = async (values: UserCreateFormValues) => {
    setFormError(null);
    try {
      const created = await createUser.mutateAsync({
        username: values.username,
        password: values.password,
        role: values.role,
      });
      toast.success(`User "${created.username}" created.`);
      onOpenChange(false);
    } catch (error) {
      applyApiError(
        error,
        (field, message) =>
          form.setError(field as keyof UserCreateFormValues, { message }),
        setFormError,
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-3xl border-border/80 sm:max-w-md">
        <DialogHeader className="text-left">
          <p className="eyebrow">Accounts</p>
          <DialogTitle className="font-display text-2xl tracking-tight">
            New user
          </DialogTitle>
          <DialogDescription className="text-[15px]">
            Create a sign-in for a teammate. Passwords are hashed before they
            are stored and can never be read back.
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
              name="username"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Username</FormLabel>
                  <FormControl>
                    <Input
                      autoFocus
                      autoComplete="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="e.g. packing.team"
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
              name="role"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Role</FormLabel>
                  <FormControl>
                    <select className={filterControlClass} {...field}>
                      <option value="employee">Employee</option>
                      <option value="manager">Manager</option>
                      {isAdmin ? <option value="admin">Admin</option> : null}
                    </select>
                  </FormControl>
                  <p className="mt-1.5 text-[13px] text-muted-foreground">
                    Employees can pack orders and generate invoices. Managers
                    and admins manage the whole workspace.
                    {!isAdmin ? " Only an admin can grant the Admin role." : null}
                  </p>
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            {formError ? (
              <p
                role="alert"
                className="rounded-2xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-[14px] font-medium text-destructive"
              >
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
                disabled={!form.formState.isValid || createUser.isPending}
                className="h-12 rounded-2xl px-5"
              >
                {createUser.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Creating…
                  </>
                ) : (
                  "Create user"
                )}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function EditUserDialog({
  target,
  open,
  onOpenChange,
  currentUserId,
  currentRole,
}: {
  target: UserRow | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentUserId: number | undefined;
  currentRole: string | undefined;
}) {
  const updateUser = useUpdateUser();
  const resetPassword = useResetUserPassword();
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const isSelf = Boolean(target && currentUserId === target.id);
  const isAdmin = currentRole === "admin";
  // Managers cannot edit an admin account at all (enforced by the API too).
  const isLockedAdmin = Boolean(target && target.role === "admin" && !isAdmin);

  const form = useForm<UserEditFormValues>({
    resolver: zodResolver(userEditFormSchema),
    mode: "onChange",
    defaultValues: { role: "employee", isActive: true, password: "" },
  });

  useEffect(() => {
    if (!open || !target) return;
    setFormError(null);
    form.reset({
      role: target.role,
      isActive: target.isActive,
      password: "",
    });
  }, [open, target, form]);

  const onSubmit = async (values: UserEditFormValues) => {
    if (!target) return;
    setPending(true);
    setFormError(null);
    try {
      const roleChanged = values.role !== target.role;
      const activeChanged = values.isActive !== target.isActive;
      if (roleChanged || activeChanged) {
        await updateUser.mutateAsync({
          id: target.id,
          values: {
            ...(roleChanged ? { role: values.role } : {}),
            ...(activeChanged ? { isActive: values.isActive } : {}),
          },
        });
      }
      if (values.password && values.password.length > 0) {
        await resetPassword.mutateAsync({
          id: target.id,
          password: values.password,
        });
      }
      toast.success(`User "${target.username}" updated.`);
      onOpenChange(false);
    } catch (error) {
      applyApiError(
        error,
        (field, message) =>
          form.setError(field as keyof UserEditFormValues, { message }),
        setFormError,
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-3xl border-border/80 sm:max-w-md">
        <DialogHeader className="text-left">
          <p className="eyebrow">Accounts</p>
          <DialogTitle className="font-display text-2xl tracking-tight">
            {target?.username ?? "Edit user"}
          </DialogTitle>
          <DialogDescription className="text-[15px]">
            {isLockedAdmin
              ? "Only an admin can change an admin account."
              : "Change the role, deactivate the account or set a new password."}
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
              name="role"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">Role</FormLabel>
                  <FormControl>
                    <select
                      className={filterControlClass}
                      disabled={isSelf || isLockedAdmin}
                      {...field}
                    >
                      {roleOptionsForRole(
                        isAdmin ? target?.role : isSelf ? target?.role : field.value,
                      ).map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </FormControl>
                  {isSelf ? (
                    <p className="mt-1.5 text-[13px] text-muted-foreground">
                      You cannot change your own role.
                    </p>
                  ) : null}
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="isActive"
              render={({ field }) => (
                <FormItem className="flex items-center justify-between gap-4 rounded-2xl border border-border/80 bg-secondary/30 px-4 py-3">
                  <div>
                    <FormLabel className="text-[15px] font-medium">
                      Account is active
                    </FormLabel>
                    <p className="mt-0.5 text-[13px] text-muted-foreground">
                      {isSelf
                        ? "You cannot deactivate your own account."
                        : "Inactive accounts cannot sign in."}
                    </p>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      disabled={isSelf || isLockedAdmin}
                    />
                  </FormControl>
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="password"
              render={({ field }) => (
                <FormItem>
                  <FormLabel className="eyebrow">
                    Reset password (optional)
                  </FormLabel>
                  <FormControl>
                    <Input
                      type="password"
                      autoComplete="new-password"
                      placeholder="Leave blank to keep current password"
                      disabled={isLockedAdmin || isSelf}
                      className="h-12 rounded-2xl border-border bg-card px-4 text-[15px]"
                      {...field}
                    />
                  </FormControl>
                  <p className="mt-1.5 text-[13px] text-muted-foreground">
                    {isSelf
                      ? "Change your own password from the change-password screen."
                      : "New passwords need at least 8 characters."}
                  </p>
                  <FormMessage className="field-error" />
                </FormItem>
              )}
            />

            {formError ? (
              <p
                role="alert"
                className="rounded-2xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-[14px] font-medium text-destructive"
              >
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
                disabled={!form.formState.isValid || pending || isLockedAdmin}
                className="h-12 rounded-2xl px-5"
              >
                {pending ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving…
                  </>
                ) : (
                  "Save changes"
                )}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function DeleteAllUsersDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const deleteAll = useDeleteAllUsers();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
      setPending(false);
    }
  }, [open]);

  const handleDelete = async () => {
    setPending(true);
    setError(null);
    try {
      const result = await deleteAll.mutateAsync();
      toast.success(
        result.deleted > 0
          ? `Deleted ${result.deleted} user${result.deleted === 1 ? "" : "s"}. The admin account was kept.`
          : "No other users to delete.",
      );
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Could not delete the users. Try again.",
      );
    } finally {
      setPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-3xl border-border/80 sm:max-w-md">
        <DialogHeader className="text-left">
          <p className="eyebrow text-destructive">Danger zone</p>
          <DialogTitle className="font-display text-2xl tracking-tight">
            Delete all users except admin?
          </DialogTitle>
          <DialogDescription className="text-[15px]">
            Every account except the main <span className="font-medium">admin</span> user
            (and your own) will be permanently deleted. This cannot be undone.
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p className="mt-2 rounded-2xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-[13px] text-destructive">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button
            type="button"
            variant="outline"
            className="h-11 rounded-2xl px-5"
            onClick={() => onOpenChange(false)}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            className="h-11 rounded-2xl px-5"
            onClick={handleDelete}
            disabled={pending}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            Delete users
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function Users() {
  const { user: currentUser } = useAuth();
  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [role, setRole] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState>({
    sortBy: "username",
    sortDir: "asc",
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [deleteAllOpen, setDeleteAllOpen] = useState(false);
  const isAdmin = currentUser?.role === "admin";

  useEffect(() => {
    setPage(1);
  }, [q, role, status, sort.sortBy, sort.sortDir]);

  const { data, isLoading, isError, isFetching } = useUsers({
    q,
    role,
    status,
    page,
    sortBy: sort.sortBy,
    sortDir: sort.sortDir,
  });

  const handleSort = (key: string) =>
    setSort((previous) => toggleSort(previous, key));

  const hasFilters = Boolean(search || role || status);

  const clearFilters = () => {
    setSearch("");
    setRole("");
    setStatus("");
  };

  return (
    <div>
      <PageHeader
        eyebrow="Administration"
        title="Users & accounts"
        description="Sign-in accounts for your team. Roles decide which screens and actions each person can access."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin ? (
              <Button
                variant="outline"
                onClick={() => setDeleteAllOpen(true)}
                className="h-11 rounded-2xl px-5 font-medium text-destructive hover:text-destructive"
              >
                <Trash2 className="h-4 w-4" />
                Delete other users
              </Button>
            ) : null}
            <Button
              onClick={() => setCreateOpen(true)}
              className="h-11 rounded-2xl px-5 font-medium"
            >
              <Plus className="h-4 w-4" />
              New user
            </Button>
          </div>
        }
      />

      <FilterBar hasFilters={hasFilters} onClear={clearFilters}>
        <FilterSearch
          value={search}
          onChange={setSearch}
          placeholder="Search users by username"
          ariaLabel="Search users"
          className="min-w-[240px] flex-1"
        />
        <FilterField label="Role" className="lg:w-44">
          <select
            value={role}
            onChange={(event) => setRole(event.target.value)}
            aria-label="Filter by role"
            className={filterControlClass}
          >
            <option value="">All roles</option>
            <option value="admin">Admin</option>
            <option value="manager">Manager</option>
            <option value="employee">Employee</option>
          </select>
        </FilterField>
        <FilterField label="Status" className="lg:w-44">
          <select
            value={status}
            onChange={(event) => setStatus(event.target.value)}
            aria-label="Filter by status"
            className={filterControlClass}
          >
            <option value="">All statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </FilterField>
      </FilterBar>

      {isLoading ? (
        <div className="space-y-2.5">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-16 rounded-2xl" />
          ))}
        </div>
      ) : isError || !data ? (
        <div className="panel p-6 text-sm text-destructive">
          Users could not be loaded. Make sure the local API is running.
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={UserCog}
          title={hasFilters ? "No users match those filters" : "No users yet"}
          description={
            hasFilters
              ? "Try a different search term or clear the filters."
              : "Create the first account to let a teammate sign in."
          }
          action={
            !hasFilters ? (
              <Button
                onClick={() => setCreateOpen(true)}
                className="h-11 rounded-2xl px-5"
              >
                <Plus className="h-4 w-4" />
                New user
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div
            className={cn(
              "panel overflow-hidden transition-opacity",
              isFetching && "opacity-70",
            )}
          >
            <div className="overflow-x-auto">
              <table className="data-table min-w-[880px]">
                <thead>
                  <tr>
                    <SortableHeader
                      label="Username"
                      sortKey="username"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Role"
                      sortKey="role"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <th scope="col">Status</th>
                    <SortableHeader
                      label="Created"
                      sortKey="createdAt"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <SortableHeader
                      label="Updated"
                      sortKey="updatedAt"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <th scope="col" className="text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <p className="font-semibold leading-snug">
                          {row.username}
                          {currentUser?.id === row.id ? (
                            <span className="ml-2 rounded-full bg-primary/10 px-2 py-0.5 text-[12px] font-medium text-primary">
                              You
                            </span>
                          ) : null}
                        </p>
                      </td>
                      <td>
                        <RoleBadge role={row.role} />
                      </td>
                      <td>
                        <span
                          className={cn(
                            "inline-flex items-center rounded-full border px-2.5 py-0.5 text-[12px] font-semibold uppercase tracking-[0.06em]",
                            row.isActive
                              ? "border-[hsl(168_40%_75%)] bg-[hsl(168_55%_93%)] text-[hsl(173_60%_22%)]"
                              : "border-border bg-secondary text-muted-foreground",
                          )}
                        >
                          {row.isActive ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap font-mono text-[13px] text-muted-foreground tabular-nums">
                        {formatDateTimeWithTime(row.createdAt)}
                      </td>
                      <td className="whitespace-nowrap font-mono text-[13px] text-muted-foreground tabular-nums">
                        {formatDateTimeWithTime(row.updatedAt)}
                      </td>
                      <td>
                        <div className="flex justify-end">
                          <Button
                            type="button"
                            variant="outline"
                            aria-label={`Edit ${row.username}`}
                            onClick={() => setEditing(row)}
                            className="h-10 rounded-xl border-border bg-card px-3 text-[14px]"
                          >
                            <Pencil className="mr-1.5 h-3.5 w-3.5" />
                            Edit
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <Pagination
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPageChange={setPage}
          />
        </>
      )}

      <CreateUserDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        currentRole={currentUser?.role}
      />
      <EditUserDialog
        target={editing}
        open={Boolean(editing)}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
        currentUserId={currentUser?.id}
        currentRole={currentUser?.role}
      />
      {isAdmin ? (
        <DeleteAllUsersDialog open={deleteAllOpen} onOpenChange={setDeleteAllOpen} />
      ) : null}
    </div>
  );
}
