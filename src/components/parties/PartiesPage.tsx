import { useEffect, useState } from "react";
import { Pencil, Plus, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { FilterBar, FilterSearch } from "@/components/FilterBar";
import { Pagination } from "@/components/Pagination";
import { SortableHeader, toggleSort, type SortState } from "@/components/SortableHeader";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import {
  CustomerFormDialog,
  SupplierFormDialog,
} from "@/components/parties/PartyFormDialog";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import {
  useCustomers,
  useDeleteCustomer,
  useDeleteSupplier,
  useSuppliers,
  type Party,
} from "@/lib/queries";
import { formatDateTime } from "@/lib/format";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { cn } from "@/lib/utils";

/** Shared list/CRUD screen for customers and suppliers. */
export function PartiesPage({ kind }: { kind: "customer" | "supplier" }) {
  const isCustomer = kind === "customer";
  const entityLabel = isCustomer ? "Customer" : "Supplier";
  const pluralLabel = isCustomer ? "customers" : "suppliers";

  const [search, setSearch] = useState("");
  const q = useDebouncedValue(search, 250);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState>({ sortBy: "name", sortDir: "asc" });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Party | null>(null);
  const [deleting, setDeleting] = useState<Party | null>(null);
  const [deletePending, setDeletePending] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [q, sort.sortBy, sort.sortDir]);

  const filters = { q, page, sortBy: sort.sortBy, sortDir: sort.sortDir };
  const customersQuery = useCustomers(filters, isCustomer);
  const suppliersQuery = useSuppliers(filters, !isCustomer);
  const activeQuery = isCustomer ? customersQuery : suppliersQuery;
  const { data, isLoading, isError, isFetching } = activeQuery;

  const deleteCustomer = useDeleteCustomer();
  const deleteSupplier = useDeleteSupplier();

  const handleSort = (key: string) => setSort((previous) => toggleSort(previous, key));

  const handleDelete = async () => {
    if (!deleting) return;
    setDeletePending(true);
    try {
      if (isCustomer) await deleteCustomer.mutateAsync(deleting.id);
      else await deleteSupplier.mutateAsync(deleting.id);
      toast.success(`${entityLabel} deleted.`);
      setDeleting(null);
    } catch (error) {
      toast.error(
        error instanceof ApiError
          ? error.message
          : `Could not delete the ${kind}.`,
      );
    } finally {
      setDeletePending(false);
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow="Directory"
        title={pluralLabel.charAt(0).toUpperCase() + pluralLabel.slice(1)}
        description={
          isCustomer
            ? "Customers you sell to. Orders pick a customer from this list."
            : "Suppliers you receive stock from. Shipments pick a supplier from this list."
        }
        actions={
          <Button
            onClick={() => {
              setEditing(null);
              setDialogOpen(true);
            }}
            className="h-11 rounded-2xl px-5 font-medium"
          >
            <Plus className="h-4 w-4" />
            New {kind}
          </Button>
        }
      />

      <FilterBar
        hasFilters={Boolean(search)}
        onClear={() => setSearch("")}
      >
        <FilterSearch
          value={search}
          onChange={setSearch}
          placeholder={`Search ${pluralLabel} by name, contact, phone or email`}
          ariaLabel={`Search ${pluralLabel}`}
          className="min-w-[240px] flex-1"
        />
      </FilterBar>

      {isLoading ? (
        <div className="space-y-2.5">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-16 rounded-2xl" />
          ))}
        </div>
      ) : isError || !data ? (
        <div className="panel p-6 text-sm text-destructive">
          {pluralLabel} could not be loaded. Make sure the local API is running.
        </div>
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Users}
          title={
            q
              ? `No ${pluralLabel} match "${q}"`
              : `No ${pluralLabel} yet`
          }
          description={
            q
              ? "Try a different search term or clear the search."
              : `Add your first ${kind} to start using it on ${isCustomer ? "orders" : "shipments"}.`
          }
          action={
            !q ? (
              <Button
                onClick={() => {
                  setEditing(null);
                  setDialogOpen(true);
                }}
                className="h-11 rounded-2xl px-5"
              >
                <Plus className="h-4 w-4" />
                New {kind}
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
                      label={entityLabel}
                      sortKey="name"
                      sortBy={sort.sortBy}
                      sortDir={sort.sortDir}
                      onSort={handleSort}
                    />
                    <th scope="col">Contact person</th>
                    <th scope="col">Phone</th>
                    <th scope="col">Email</th>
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
                  {data.items.map((party) => (
                    <tr key={party.id}>
                      <td>
                        <p className="font-semibold leading-snug">{party.name}</p>
                        {party.address ? (
                          <p className="mt-0.5 text-[13px] text-muted-foreground">
                            {party.address}
                          </p>
                        ) : null}
                      </td>
                      <td>{party.contactPerson ?? "—"}</td>
                      <td className="tabular-nums">{party.phone ?? "—"}</td>
                      <td>{party.email ?? "—"}</td>
                      <td className="whitespace-nowrap font-mono text-[13px] text-muted-foreground tabular-nums">
                        {formatDateTime(party.updatedAt)}
                      </td>
                      <td>
                        <div className="flex justify-end gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Edit ${party.name}`}
                            onClick={() => {
                              setEditing(party);
                              setDialogOpen(true);
                            }}
                            className="h-10 w-10 rounded-xl text-muted-foreground hover:bg-secondary hover:text-foreground"
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={`Delete ${party.name}`}
                            onClick={() => setDeleting(party)}
                            className="h-10 w-10 rounded-xl text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 className="h-4 w-4" />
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

      {isCustomer ? (
        <CustomerFormDialog
          open={dialogOpen}
          onOpenChange={(open) => {
            setDialogOpen(open);
            if (!open) setEditing(null);
          }}
          initial={editing}
        />
      ) : (
        <SupplierFormDialog
          open={dialogOpen}
          onOpenChange={(open) => {
            setDialogOpen(open);
            if (!open) setEditing(null);
          }}
          initial={editing}
        />
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
        title={`Delete ${deleting?.name ?? kind}?`}
        description={
          isCustomer
            ? "This removes the customer from your directory. Customers that already have orders cannot be deleted."
            : "This removes the supplier from your directory. Suppliers that already have shipments cannot be deleted."
        }
        confirmLabel={`Delete ${kind}`}
        onConfirm={() => void handleDelete()}
        pending={deletePending}
      />
    </div>
  );
}
