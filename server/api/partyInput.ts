import type { PartyFormValues } from "../../src/lib/validation";

function nullable(value: string | undefined): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Trims party fields and turns empty strings into NULLs. */
export function normalizePartyInput(input: PartyFormValues) {
  return {
    name: input.name.trim(),
    contactPerson: nullable(input.contactPerson),
    phone: nullable(input.phone),
    email: nullable(input.email),
    address: nullable(input.address),
    notes: nullable(input.notes),
  };
}
