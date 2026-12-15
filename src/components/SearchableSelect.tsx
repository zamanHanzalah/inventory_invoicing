import { useEffect, useState } from "react";
import { Check, ChevronDown, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export type SearchableOption = {
  value: number;
  label: string;
  description?: string;
};

type Props = {
  value: number | null;
  onChange: (value: number | null) => void;
  options: SearchableOption[];
  /** Called with the debounced search text so the parent can query the server. */
  onSearch: (query: string) => void;
  loading?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  disabled?: boolean;
  invalid?: boolean;
  id?: string;
  className?: string;
  onAddNew?: () => void;
  addNewLabel?: string;
};

/**
 * Server-searched dropdown (combobox) built on Popover + Command. Results come
 * from the API, so it scales past any client-side list and stays keyboard
 * friendly (type to filter, arrow keys, Enter to select).
 */
export function SearchableSelect({
  value,
  onChange,
  options,
  onSearch,
  loading = false,
  placeholder = "Select…",
  searchPlaceholder = "Search…",
  emptyText = "No matches.",
  disabled = false,
  invalid = false,
  id,
  className,
  onAddNew,
  addNewLabel = "Add new",
}: Props) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedLabel, setSelectedLabel] = useState<string | null>(null);

  useEffect(() => {
    if (value === null) {
      setSelectedLabel(null);
      return;
    }
    const match = options.find((option) => option.value === value);
    if (match) setSelectedLabel(match.label);
  }, [options, value]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      onSearch(search.trim());
    }, 200);
    return () => window.clearTimeout(handle);
  }, [search, onSearch]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          id={id}
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          className={cn(
            "flex h-12 w-full items-center justify-between gap-2 rounded-2xl border border-border bg-card px-4 text-left text-[15px] transition-colors hover:border-primary/40 focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60",
            invalid && "border-destructive ring-2 ring-destructive/15",
            !selectedLabel && "text-muted-foreground",
            className,
          )}
        >
          <span className="truncate">{selectedLabel ?? placeholder}</span>
          <ChevronDown className="h-4 w-4 shrink-0 opacity-60" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] min-w-[280px] rounded-2xl border-border/80 p-0 shadow-xl"
      >
        <Command shouldFilter={false} className="rounded-2xl">
          <CommandInput
            placeholder={searchPlaceholder}
            value={search}
            onValueChange={setSearch}
            className="text-[15px]"
          />
          <CommandList>
            {loading ? (
              <div className="py-6 text-center text-sm text-muted-foreground">
                Searching…
              </div>
            ) : options.length === 0 ? (
              <CommandEmpty>{emptyText}</CommandEmpty>
            ) : (
              options.map((option) => (
                <CommandItem
                  key={option.value}
                  value={String(option.value)}
                  onSelect={() => {
                    onChange(option.value);
                    setSelectedLabel(option.label);
                    setOpen(false);
                    setSearch("");
                  }}
                  className="cursor-pointer rounded-xl px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{option.label}</p>
                    {option.description ? (
                      <p className="truncate text-[13px] text-muted-foreground">
                        {option.description}
                      </p>
                    ) : null}
                  </div>
                  {value === option.value ? (
                    <Check className="ml-2 h-4 w-4 shrink-0 text-primary" />
                  ) : null}
                </CommandItem>
              ))
            )}
          </CommandList>
          {onAddNew ? (
            <div className="border-t border-border/70 p-1.5">
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setOpen(false);
                  setSearch("");
                  onAddNew();
                }}
                className="h-11 w-full justify-start rounded-xl px-3 text-[14px] font-medium text-primary hover:bg-primary/10 hover:text-primary"
              >
                <Plus className="h-4 w-4" />
                {addNewLabel}
              </Button>
            </div>
          ) : null}
        </Command>
      </PopoverContent>
    </Popover>
  );
}
