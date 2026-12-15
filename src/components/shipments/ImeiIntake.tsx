import { useAddImeis } from "@/lib/queries";
import { ScannerInput } from "@/components/ScannerInput";

export function ImeiIntake({ modelId }: { modelId: number }) {
  const addImeis = useAddImeis();

  return (
    <div className="mt-4">
      <ScannerInput
        submitLabel="Add IMEI"
        bulkSubmitLabel="Add all IMEIs"
        helperText="Scan each unit's 15-digit IMEI, or paste a list — one per line."
        onScan={async (imei) => {
          await addImeis.mutateAsync({ modelId, imeis: [imei] });
        }}
        onBulk={async (imeis) => {
          const response = await addImeis.mutateAsync({ modelId, imeis });
          return response.results;
        }}
      />
    </div>
  );
}
