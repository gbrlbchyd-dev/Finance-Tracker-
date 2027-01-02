import {
  ExportJsonResponseSchema,
  type ExportDataset,
  type ExportJsonResponse,
  type ImportBackupResponse,
} from "@finance-tracker/shared";
import { Check, Download, Upload } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import { Button } from "@/components/ui/button";
import { ICON_STROKE_WIDTH } from "@/components/ui/icons";
import { Select } from "@/components/ui/select";
import { ApiClientError, downloadExportFile, importBackup } from "@/lib/api";
import { useTransientConfirm } from "@/lib/motion";

const DATASET_OPTIONS: ReadonlyArray<{ value: ExportDataset; label: string }> = [
  { value: "transactions", label: "Transactions" },
  { value: "accounts", label: "Accounts" },
  { value: "recurring_bills", label: "Recurring bills" },
  { value: "budgets", label: "Budgets" },
];

export interface DataExportPanelProps {
  onRestored?: () => Promise<void> | void;
}

export function DataExportPanel({ onRestored }: DataExportPanelProps = {}) {
  const [dataset, setDataset] = useState<ExportDataset>("transactions");
  const [busyFormat, setBusyFormat] = useState<"json" | "csv" | "import" | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingBackup, setPendingBackup] = useState<ExportJsonResponse | null>(null);
  const [preview, setPreview] = useState<ImportBackupResponse | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const downloadConfirm = useTransientConfirm<"json" | "csv">();

  const handleDownload = async (format: "json" | "csv"): Promise<void> => {
    setBusyFormat(format);
    setStatus(null);
    setError(null);
    try {
      const filename = await downloadExportFile(format, dataset);
      downloadConfirm.trigger(format);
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

  const handleSelectBackup = async (
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setStatus(null);
    setError(null);
    setPreview(null);
    setPendingBackup(null);

    if (file.size > 2 * 1024 * 1024) {
      setError("Backup file must be 2 MB or smaller.");
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(await file.text());
    } catch {
      setError("That file is not valid JSON.");
      return;
    }

    const validated = ExportJsonResponseSchema.safeParse(parsedJson);
    if (!validated.success) {
      setError("This file does not match a Paymargin JSON backup.");
      return;
    }

    setBusyFormat("import");
    try {
      const result = await importBackup({
        mode: "preview",
        backup: validated.data,
      });
      setPendingBackup(validated.data);
      setPreview(result);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not preview that backup right now.",
      );
    } finally {
      setBusyFormat(null);
    }
  };

  const handleConfirmImport = async (): Promise<void> => {
    if (!pendingBackup) return;
    setBusyFormat("import");
    setError(null);
    try {
      const result = await importBackup({
        mode: "commit",
        backup: pendingBackup,
      });
      setPendingBackup(null);
      setPreview(null);
      setStatus(
        `Restored ${result.imported.accounts} accounts, ${result.imported.categories} categories, ${result.imported.transactions} transactions, ${result.imported.recurringBills} bills, and ${result.imported.budgets} budgets.`,
      );
      await onRestored?.();
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not restore backup right now.",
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
          Data backup &amp; restore
        </h2>
        <p className="text-xs text-muted-foreground">
          Download or restore a portable copy of your records anytime. Exports never include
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
            <span className="motion-icon-swap h-4 w-4" aria-hidden="true">
              <span
                className="motion-icon-layer"
                data-active={downloadConfirm.activeKey === "json" ? "false" : "true"}
              >
                <Download className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} />
              </span>
              <span
                className="motion-icon-layer text-primary-text"
                data-active={downloadConfirm.activeKey === "json" ? "true" : "false"}
              >
                <Check className="h-4 w-4" strokeWidth={2.25} />
              </span>
            </span>
            {busyFormat === "json"
              ? "Preparing…"
              : downloadConfirm.activeKey === "json"
                ? "Exported"
                : "Export JSON"}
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
            <span className="motion-icon-swap h-4 w-4" aria-hidden="true">
              <span
                className="motion-icon-layer"
                data-active={downloadConfirm.activeKey === "csv" ? "false" : "true"}
              >
                <Download className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} />
              </span>
              <span
                className="motion-icon-layer text-primary-text"
                data-active={downloadConfirm.activeKey === "csv" ? "true" : "false"}
              >
                <Check className="h-4 w-4" strokeWidth={2.25} />
              </span>
            </span>
            {busyFormat === "csv"
              ? "Preparing…"
              : downloadConfirm.activeKey === "csv"
                ? "Downloaded"
                : "Download CSV"}
          </Button>
        </div>

        <div className="space-y-3 border-t border-border pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-medium text-foreground">
                Restore from JSON backup
              </p>
              <p className="text-xs text-muted-foreground">
                Preview missing entries before importing. Existing records are kept untouched.
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleSelectBackup}
              className="sr-only"
              aria-label="Choose Paymargin JSON backup file"
            />
            <Button
              type="button"
              variant="outline"
              disabled={busyFormat !== null}
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload className="h-4 w-4" strokeWidth={ICON_STROKE_WIDTH} aria-hidden="true" />
              {busyFormat === "import" ? "Checking…" : "Choose backup"}
            </Button>
          </div>

          {preview && (
            <div className="reveal-discrete space-y-3 border-l-2 border-primary bg-background px-4 py-3 text-xs">
              <p className="font-medium text-foreground">
                Ready to import (existing matching records will be skipped)
              </p>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-5">
                <div>
                  <dt className="text-muted-foreground">Accounts</dt>
                  <dd className="tabular-mono font-medium text-foreground">
                    +{preview.imported.accounts} ({preview.skipped.accounts} skip)
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Categories</dt>
                  <dd className="tabular-mono font-medium text-foreground">
                    +{preview.imported.categories} ({preview.skipped.categories} skip)
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Transactions</dt>
                  <dd className="tabular-mono font-medium text-foreground">
                    +{preview.imported.transactions} ({preview.skipped.transactions} skip)
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Bills</dt>
                  <dd className="tabular-mono font-medium text-foreground">
                    +{preview.imported.recurringBills} ({preview.skipped.recurringBills} skip)
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Budgets</dt>
                  <dd className="tabular-mono font-medium text-foreground">
                    +{preview.imported.budgets} ({preview.skipped.budgets} skip)
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busyFormat !== null}
                  onClick={() => {
                    setPendingBackup(null);
                    setPreview(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={busyFormat !== null}
                  onClick={() => void handleConfirmImport()}
                >
                  {busyFormat === "import" ? "Importing…" : "Restore backup"}
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
