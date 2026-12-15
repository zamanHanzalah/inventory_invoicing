import { useState } from "react";
import { useCustomers } from "@/lib/queries";
import {
  SearchableSelect,
  type SearchableOption,
} from "@/components/SearchableSelect";
import { CustomerFormDialog } from "./PartyFormDialog";

/**
 * Searchable customer autocomplete backed by the customers API.
 * Admin/manager can add a new customer inline; employees can only pick
 * existing customers.
 */
export function CustomerPicker({
  value,
  onChange,
  allowCreate = false,
  disabled = false,
  invalid = false,
  id,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  allowCreate?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
}) {
  // id is forwarded to the trigger button so a <label htmlFor> can point at it.
  const [search, setSearch] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [known, setKnown] = useState<{ value: number; label: string } | null>(null);

  const { data, isLoading } = useCustomers(
    { q: search, pageSize: 20, sortBy: "name", sortDir: "asc" },
    !disabled,
  );

  const options: SearchableOption[] = (data?.items ?? []).map((customer) => ({
    value: customer.id,
    label: customer.name,
    description:
      [customer.contactPerson, customer.email ?? customer.phone]
        .filter(Boolean)
        .join(" · ") || undefined,
  }));

  if (
    known &&
    value === known.value &&
    !options.some((option) => option.value === known.value)
  ) {
    options.unshift({ value: known.value, label: known.label });
  }

  return (
    <>
      <SearchableSelect
        value={value}
        onChange={(next) => {
          if (next === null) setKnown(null);
          onChange(next);
        }}
        options={options}
        onSearch={setSearch}
        loading={isLoading}
        placeholder="Select customer"
        searchPlaceholder="Search customers…"
        emptyText="No customers found."
        disabled={disabled}
        invalid={invalid}
        id={id}
        onAddNew={allowCreate ? () => setNewOpen(true) : undefined}
        addNewLabel="New customer"
      />
      {allowCreate ? (
        <CustomerFormDialog
          open={newOpen}
          onOpenChange={setNewOpen}
          onSaved={(created) => {
            setKnown({ value: created.id, label: created.name });
            onChange(created.id);
          }}
        />
      ) : null}
    </>
  );
}
