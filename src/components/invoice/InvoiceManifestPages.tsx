import { SheetFrame } from "./InvoiceSheet";
import type { InvoiceGroup, InvoicePayload } from "@/lib/queries";
import { formatMoney } from "@/lib/format";

/** Rows of IMEIs per manifest page (a group header also consumes one row). */
const ROWS_PER_PAGE = 24;

type PageBlock = { group: InvoiceGroup; imeis: string[]; continued: boolean };
type ManifestPage = PageBlock[];

export function buildManifestPages(groups: InvoiceGroup[]): ManifestPage[] {
  const pages: ManifestPage[] = [];
  let page: ManifestPage = [];
  let usedRows = 0;

  const flush = () => {
    if (page.length > 0) {
      pages.push(page);
      page = [];
      usedRows = 0;
    }
  };

  for (const group of groups) {
    let offset = 0;
    while (offset < group.imeis.length) {
      // A header row plus at least one IMEI row must fit on the page.
      if (ROWS_PER_PAGE - usedRows < 2) flush();

      const capacity = Math.min(
        group.imeis.length - offset,
        ROWS_PER_PAGE - usedRows - 1,
      );
      if (capacity <= 0) {
        flush();
        continue;
      }

      const slice = group.imeis.slice(offset, offset + capacity);
      page.push({ group, imeis: slice, continued: offset > 0 });
      usedRows += 1 + slice.length;
      offset += slice.length;
    }
  }

  flush();
  return pages;
}

export function InvoiceManifestPages({ invoice }: { invoice: InvoicePayload }) {
  // Continuous numbering across every manifest page.
  const numbering = new Map<string, number>();
  let counter = 0;
  for (const group of invoice.groups) {
    for (const imei of group.imeis) {
      counter += 1;
      numbering.set(imei, counter);
    }
  }

  const pages = buildManifestPages(invoice.groups);
  const totalPages = pages.length + 1; // page 1 is the summary

  return (
    <>
      {pages.map((page, pageIndex) => (
        <SheetFrame
          key={pageIndex}
          footer={
            <div className="flex items-center justify-between gap-3">
              <span>
                {invoice.invoiceNumber} · {invoice.order.orderNumber} · IMEI manifest
              </span>
              <span>
                Page {pageIndex + 2} of {totalPages}
              </span>
            </div>
          }
        >
          <header className="flex flex-wrap items-end justify-between gap-3 border-b border-[hsl(160_14%_88%)] pb-3">
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[hsl(170_10%_45%)]">
                IMEI manifest
              </p>
              <p className="mt-1 font-display text-xl font-semibold tracking-tight">
                {invoice.order.orderNumber}
              </p>
              <p className="mt-0.5 font-mono text-[11px] font-medium tracking-[0.06em] text-[hsl(170_10%_45%)]">
                {invoice.invoiceNumber}
              </p>
            </div>
            <p className="font-mono text-[11px] text-[hsl(170_10%_45%)]">
              {invoice.order.customerName} · {invoice.totalUnits} unit
              {invoice.totalUnits === 1 ? "" : "s"}
            </p>
          </header>

          <div className="mt-4 space-y-4">
            {page.map((block, blockIndex) => (
              <section key={`${block.group.phoneModelId}-${blockIndex}`}>
                <div className="flex items-baseline justify-between gap-3 rounded-xl bg-[hsl(40_45%_95%)] px-3 py-1.5">
                  <p className="truncate font-display text-[14px] font-semibold tracking-tight">
                    {block.group.modelName}
                    {block.continued ? (
                      <span className="ml-2 font-mono text-[10px] uppercase tracking-[0.12em] text-[hsl(170_10%_45%)]">
                        continued
                      </span>
                    ) : null}
                  </p>
                  <p className="shrink-0 font-mono text-[11px] text-[hsl(170_10%_38%)]">
                    {block.group.quantity} × {formatMoney(block.group.unitPrice)}
                  </p>
                </div>

                <table className="mt-1.5 w-full border-collapse text-[12px]">
                  <thead>
                    <tr className="text-left font-mono text-[9px] uppercase tracking-[0.14em] text-[hsl(170_10%_45%)]">
                      <th className="w-10 py-1 font-medium">#</th>
                      <th className="py-1 font-medium">IMEI</th>
                      <th className="w-28 py-1 text-right font-medium">
                        Unit price
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {block.imeis.map((imei) => (
                      <tr
                        key={imei}
                        className="border-t border-[hsl(160_14%_91%)]"
                      >
                        <td className="py-[3px] font-mono text-[hsl(170_10%_45%)]">
                          {numbering.get(imei)}
                        </td>
                        <td className="py-[3px] font-mono tracking-[0.08em]">
                          {imei}
                        </td>
                        <td className="py-[3px] text-right font-mono">
                          {formatMoney(block.group.unitPrice)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))}
          </div>
        </SheetFrame>
      ))}
    </>
  );
}
