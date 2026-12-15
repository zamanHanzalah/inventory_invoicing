import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Printer } from "lucide-react";
import { InvoiceSheet } from "@/components/invoice/InvoiceSheet";
import { InvoiceManifestPages, buildManifestPages } from "@/components/invoice/InvoiceManifestPages";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useInvoice } from "@/lib/queries";

export default function Invoice() {
  const params = useParams();
  const orderId = Number(params.id);
  const validId = Number.isFinite(orderId) ? orderId : null;
  const { data: invoice, isLoading, isError, error } = useInvoice(validId);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-[hsl(var(--mat))] px-4 py-10">
        <div className="mx-auto max-w-[210mm] space-y-4">
          <Skeleton className="h-10 w-56 rounded-2xl" />
          <Skeleton className="h-[520px] rounded-2xl" />
        </div>
      </div>
    );
  }

  if (isError || !invoice) {
    return (
      <div className="min-h-screen bg-[hsl(var(--mat))] px-4 py-12">
        <div className="mx-auto max-w-md rounded-3xl border border-border bg-card p-6">
          <p className="eyebrow">Invoicing</p>
          <h1 className="mt-1.5 font-display text-2xl font-semibold tracking-tight">
            Invoice unavailable
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {error instanceof Error
              ? error.message
              : "This invoice could not be loaded."}
          </p>
          <Button asChild className="mt-5 h-11 rounded-2xl px-5">
            <Link to={`/orders/${orderId}`}>
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Back to order
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  const manifestPageCount = buildManifestPages(invoice.groups).length;
  const totalPages = manifestPageCount + 1;

  return (
    <div className="min-h-screen bg-[hsl(var(--mat))]">
      <div className="no-print sticky top-0 z-20 border-b border-border/70 bg-background/90 backdrop-blur">
        <div className="mx-auto flex max-w-[220mm] flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-0">
          <Button
            asChild
            variant="ghost"
            className="h-10 rounded-2xl px-3 text-muted-foreground hover:text-primary"
          >
            <Link to={`/orders/${invoice.order.id}`}>
              <ArrowLeft className="mr-1.5 h-4 w-4" />
              Order {invoice.order.orderNumber}
            </Link>
          </Button>

          <div className="flex items-center gap-3">
            <span className="hidden font-mono text-[12px] uppercase tracking-[0.1em] text-muted-foreground sm:block">
              {invoice.invoiceNumber} · {totalPages} pages · {invoice.totalUnits}{" "}
              units
            </span>
            <Button
              type="button"
              onClick={() => window.print()}
              className="h-11 rounded-2xl px-5 font-medium"
            >
              <Printer className="mr-1.5 h-4 w-4" />
              Print / Save as PDF
            </Button>
          </div>
        </div>
      </div>

      <div className="print-root mx-auto flex max-w-[220mm] flex-col gap-6 px-3 py-6 md:px-0 md:py-8">
        <InvoiceSheet invoice={invoice} />
        <InvoiceManifestPages invoice={invoice} />
      </div>
    </div>
  );
}
