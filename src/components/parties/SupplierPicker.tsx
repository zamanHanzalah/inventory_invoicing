import { useState } from "react";
import { useSuppliers } from "@/lib/queries";
import {
  SearchableSelect,
  type SearchableOption,
} from "@/components/SearchableSelect";
import { SupplierFormDialog } from "./PartyFormDialog";

/** Searchable supplier autocomplete backed by the suppliers API (admin/manager). */
export function SupplierPicker({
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
  const [search, setSearch] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [known, setKnown] = useState<{ value: number; label: string } | null>(null);

  const { data, isLoading } = useSuppliers(
    { q: search, pageSize: 20, sortBy: "name", sortDir: "asc" },
    !disabled,
  );

  const options: SearchableOption[] = (data?.items ?? []).map((supplier) => ({
    value: supplier.id,
    label: supplier.name,
    description:
      [supplier.contactPerson, supplier.email ?? supplier.phone]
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
        placeholder="Select supplier"
        searchPlaceholder="Search suppliers…"
        emptyText="No suppliers found."
        disabled={disabled}
        invalid={invalid}
        id={id}
        onAddNew={allowCreate ? () => setNewOpen(true) : undefined}
        addNewLabel="New supplier"
      />
      {allowCreate ? (
        <SupplierFormDialog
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
