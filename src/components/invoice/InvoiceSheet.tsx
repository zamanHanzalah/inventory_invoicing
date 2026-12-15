import { formatDateTime, formatMoney } from "@/lib/format";
import type { InvoicePayload } from "@/lib/queries";

function SheetFrame({
  children,
  footer,
}: {
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <article className="invoice-sheet mx-auto flex w-full max-w-[210mm] flex-col rounded-2xl border border-border/70 bg-white p-6 text-[hsl(168_22%_14%)] shadow-[0_30px_60px_-40px_hsl(173_45%_20%)] sm:p-10">
      {children}
      {footer ? (
        <div className="mt-8 border-t border-[hsl(160_14%_88%)] pt-3 font-mono text-[10px] uppercase tracking-[0.14em] text-[hsl(170_10%_45%)]">
          {footer}
        </div>
      ) : null}
    </article>
  );
}

export function InvoiceSheet({ invoice }: { invoice: InvoicePayload }) {
  return (
    <SheetFrame
      footer={
        <div className="flex items-center justify-between gap-3">
          <span>Ledger · {invoice.invoiceNumber}</span>
          <span>Page 1 · summary</span>
        </div>
      }
    >
      {/* Letterhead */}
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-[hsl(160_14%_88%)] pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-xl bg-[hsl(173_70%_18%)] font-display text-sm font-semibold text-[hsl(40_60%_97%)]">
              L
            </span>
            <div>
              <p className="font-display text-lg font-semibold tracking-tight">
                Ledger
              </p>
              <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[hsl(170_10%_45%)]">
                Phone inventory &amp; invoicing
              </p>
            </div>
          </div>
        </div>

        <div className="text-right">
          <p className="font-display text-3xl font-semibold leading-none tracking-tight">
            INVOICE
          </p>
          <p className="mt-2 font-mono text-[15px] font-semibold tracking-[0.06em]">
            {invoice.invoiceNumber}
          </p>
          <p className="mt-1 font-mono text-[11px] uppercase tracking-[0.12em] text-[hsl(170_10%_45%)]">
            Order {invoice.order.orderNumber}
          </p>
        </div>
      </header>

      {/* Meta */}
      <section className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-[hsl(170_10%_45%)]">
            Billed to
          </p>
          <p className="mt-1 font-display text-lg font-semibold leading-snug tracking-tight">
            {invoice.order.customerName}
          </p>
          {invoice.order.customerContactPerson &&
          invoice.order.customerContactPerson !== invoice.order.customerName ? (
            <p className="mt-0.5 text-[13px] text-[hsl(170_10%_38%)]">
              {invoice.order.customerContactPerson}
            </p>
          ) : null}
          {[invoice.order.customerEmail, invoice.order.customerPhone]
            .filter(Boolean)
            .some(Boolean) ? (
            <p className="mt-0.5 text-[13px] text-[hsl(170_10%_38%)]">
              {[invoice.order.customerEmail, invoice.order.customerPhone]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
        </div>

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] sm:justify-items-end sm:text-right">
          <dt className="font-mono text-[10px] uppercase tracking-[0.16em] text-[hsl(170_10%_45%)]">
            Invoice no.
          </dt>
          <dd className="font-mono font-semibold">{invoice.invoiceNumber}</dd>

          <dt className="font-mono text-[10px] uppercase tracking-[0.16em] text-[hsl(170_10%_45%)]">
            Invoice date
          </dt>
          <dd className="font-mono">{formatDateTime(invoice.invoiceDate)}</dd>

          <dt className="font-mono text-[10px] uppercase tracking-[0.16em] text-[hsl(170_10%_45%)]">
            Order date
          </dt>
          <dd className="font-mono">{formatDateTime(invoice.order.createdAt)}</dd>

          <dt className="font-mono text-[10px] uppercase tracking-[0.16em] text-[hsl(170_10%_45%)]">
            Units
          </dt>
          <dd className="font-mono">{invoice.totalUnits}</dd>
        </dl>
      </section>

      {/* Summary table */}
      <section className="mt-7 flex-1">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr className="border-b-2 border-[hsl(173_70%_18%)] text-left">
              <th className="py-2 font-mono text-[10px] font-semibold uppercase tracking-[0.14em]">
                Phone model
              </th>
              <th className="py-2 text-right font-mono text-[10px] font-semibold uppercase tracking-[0.14em]">
                Qty
              </th>
              <th className="py-2 text-right font-mono text-[10px] font-semibold uppercase tracking-[0.14em]">
                Unit price
              </th>
              <th className="py-2 text-right font-mono text-[10px] font-semibold uppercase tracking-[0.14em]">
                Line total
              </th>
            </tr>
          </thead>
          <tbody>
            {invoice.lines.map((line) => (
              <tr
                key={line.id}
                className="border-b border-[hsl(160_14%_90%)] align-top"
              >
                <td className="py-2.5 pr-3 font-medium">{line.modelName}</td>
                <td className="py-2.5 text-right font-mono">{line.quantity}</td>
                <td className="py-2.5 text-right font-mono">
                  {formatMoney(line.unitPrice)}
                </td>
                <td className="py-2.5 text-right font-mono font-semibold">
                  {formatMoney(line.lineTotal)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="mt-5 flex justify-end">
          <div className="w-full max-w-xs rounded-2xl bg-[hsl(40_45%_95%)] px-4 py-3">
            <div className="flex items-center justify-between text-[12px] text-[hsl(170_10%_38%)]">
              <span className="font-mono uppercase tracking-[0.14em]">
                {invoice.totalUnits} unit{invoice.totalUnits === 1 ? "" : "s"}
              </span>
              <span className="font-mono">Subtotal</span>
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-4 border-t border-[hsl(160_14%_86%)] pt-2">
              <span className="font-mono text-[11px] uppercase tracking-[0.16em] text-[hsl(170_10%_38%)]">
                Grand total
              </span>
              <span className="font-mono text-2xl font-semibold leading-none tracking-tight">
                {formatMoney(invoice.grandTotal)}
              </span>
            </div>
          </div>
        </div>
      </section>
    </SheetFrame>
  );
}

export { SheetFrame };
