import { cn } from "@/lib/cn";

export interface EditorialSkeletonProps {
  className?: string;
}

/**
 * Calm, static warm-paper / zinc placeholder block. Intentionally omits pulsing
 * or shimmer strobe effects to preserve editorial ledger stability.
 */
export function EditorialSkeleton({ className }: EditorialSkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn("rounded bg-muted", className)}
    />
  );
}

export function DashboardSkeleton({ label }: { label: string }) {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12" aria-live="polite">
      <div className="space-y-6 rounded-lg border border-border bg-surface p-5 sm:p-6 lg:col-span-8">
        <div className="space-y-2.5">
          <EditorialSkeleton className="h-4 w-24" />
          <EditorialSkeleton className="h-11 w-56 max-w-full" />
          <EditorialSkeleton className="h-3.5 w-44 max-w-full" />
        </div>
        <div className="space-y-3 border-t border-border pt-5">
          <div className="flex items-center justify-between gap-3">
            <EditorialSkeleton className="h-4 w-32" />
            <EditorialSkeleton className="h-9 w-40" />
          </div>
          <EditorialSkeleton className="h-36 w-full rounded-md" />
        </div>
        <p className="sr-only">{label}</p>
      </div>
      <div className="space-y-4 rounded-lg border border-border bg-surface p-5 sm:p-6 lg:col-span-4">
        <EditorialSkeleton className="h-4 w-28" />
        <EditorialSkeleton className="mx-auto h-24 w-44 rounded-full" />
        <div className="space-y-3 border-t border-border pt-4">
          <EditorialSkeleton className="h-4 w-full" />
          <EditorialSkeleton className="h-4 w-full" />
          <EditorialSkeleton className="h-4 w-3/4" />
        </div>
      </div>
    </div>
  );
}

export function TransactionsSkeleton() {
  return (
    <div
      className="divide-y divide-border rounded-lg border border-border bg-surface"
      aria-live="polite"
    >
      <p className="sr-only">Loading transactions…</p>
      <div className="flex items-center justify-between bg-muted/60 px-4 py-2.5">
        <EditorialSkeleton className="h-3.5 w-24" />
        <EditorialSkeleton className="h-3.5 w-16" />
      </div>
      {[0, 1, 2, 3].map((row) => (
        <div
          key={row}
          className="flex items-center justify-between gap-4 px-4 py-3.5"
        >
          <div className="min-w-0 flex-1 space-y-2">
            <EditorialSkeleton className="h-4 w-40 max-w-[70%]" />
            <EditorialSkeleton className="h-3 w-28 max-w-[50%]" />
          </div>
          <EditorialSkeleton className="h-4 w-20 shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function AccountsSkeleton() {
  return (
    <div
      className="grid grid-cols-1 gap-4 md:grid-cols-2"
      aria-live="polite"
    >
      <p className="sr-only">Loading accounts…</p>
      {[0, 1].map((card) => (
        <div
          key={card}
          className="space-y-4 rounded-lg border border-border bg-surface p-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2">
              <EditorialSkeleton className="h-4 w-28" />
              <EditorialSkeleton className="h-3 w-20" />
            </div>
            <EditorialSkeleton className="h-5 w-24" />
          </div>
          <EditorialSkeleton className="h-9 w-28" />
        </div>
      ))}
    </div>
  );
}

export function BudgetsSkeleton() {
  return (
    <div
      className="divide-y divide-border rounded-lg border border-border bg-surface px-5"
      aria-live="polite"
    >
      <p className="sr-only">Loading budgets…</p>
      {[0, 1, 2].map((row) => (
        <div key={row} className="space-y-3 py-4">
          <div className="flex items-baseline justify-between gap-3">
            <EditorialSkeleton className="h-4 w-32" />
            <EditorialSkeleton className="h-4 w-20" />
          </div>
          <EditorialSkeleton className="h-2 w-full rounded-full" />
        </div>
      ))}
    </div>
  );
}

export function BillsSkeleton() {
  return (
    <div
      className="divide-y divide-border border-t border-b border-border"
      aria-live="polite"
    >
      <p className="sr-only">Loading upcoming bills…</p>
      {[0, 1].map((row) => (
        <div key={row} className="space-y-3 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2">
              <EditorialSkeleton className="h-4 w-36" />
              <EditorialSkeleton className="h-3 w-24" />
            </div>
            <EditorialSkeleton className="h-4 w-20" />
          </div>
          <EditorialSkeleton className="h-9 w-24" />
        </div>
      ))}
    </div>
  );
}
