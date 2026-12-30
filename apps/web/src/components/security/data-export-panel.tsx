import type { ExportDataset } from "@finance-tracker/shared";
import { Download } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { ApiClientError, downloadExportFile } from "@/lib/api";

const DATASET_OPTIONS: ReadonlyArray<{ value: ExportDataset; label: string }> = [
  { value: "transactions", label: "Transactions" },
  { value: "accounts", label: "Accounts" },
  { value: "recurring_bills", label: "Recurring bills" },
  { value: "budgets", label: "Budgets" },
];

export function DataExportPanel() {
  const [dataset, setDataset] = useState<ExportDataset>("transactions");
  const [busyFormat, setBusyFormat] = useState<"json" | "csv" | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleDownload = async (format: "json" | "csv"): Promise<void> => {
    setBusyFormat(format);
    setStatus(null);
    setError(null);
    try {
      const filename = await downloadExportFile(format, dataset);
      setStatus(`Downloaded ${filename}.`);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not export your data right now.",
      );
    } finally {
      setBusyFormat(null);
    }
  };

  return (
    <section
      aria-labelledby="data-export-heading"
      className="space-y-4 border-t border-border pt-6"
    >
      <div className="space-y-1">
        <h2
          id="data-export-heading"
          className="text-lg font-semibold tracking-tight text-foreground"
        >
          Data backup &amp; export
        </h2>
        <p className="text-xs text-muted-foreground">
          Download a portable copy of your records anytime. Exports never include
          passwords, session tokens, or two-factor secrets.
        </p>
      </div>

      {error && (
        <p
          role="alert"
          className="border-l-2 border-destructive pl-3 text-sm text-destructive"
        >
          {error}
        </p>
      )}

      {status && (
        <p
          role="status"
          className="border-l-2 border-primary pl-3 text-sm text-foreground"
        >
          {status}
        </p>
      )}

      <div className="space-y-4 border-t border-b border-border py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-sm font-medium text-foreground">
              Full JSON backup
            </p>
            <p className="text-xs text-muted-foreground">
              Profile, accounts, categories, transactions, recurring bills, and budgets.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={busyFormat !== null}
            onClick={() => handleDownload("json")}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {busyFormat === "json" ? "Preparing…" : "Export JSON"}
          </Button>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-border pt-4">
          <div className="w-full space-y-1.5 sm:w-56">
            <span
              id="export-dataset-label"
              className="block text-sm font-medium text-foreground"
            >
              Spreadsheet export (CSV)
            </span>
            <Select
              id="export-dataset"
              labelId="export-dataset-label"
              sheetTitle="Select CSV dataset"
              value={dataset}
              options={DATASET_OPTIONS}
              onChange={(value) => setDataset(value as ExportDataset)}
            />
          </div>

          <Button
            type="button"
            variant="outline"
            disabled={busyFormat !== null}
            onClick={() => handleDownload("csv")}
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            {busyFormat === "csv" ? "Preparing…" : "Download CSV"}
          </Button>
        </div>
      </div>
    </section>
  );
}
