const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const STRICT_DECIMAL_RE = /^-?\d+(?:\.\d+)?$/;

export type CsvCellValue = string | number | boolean | null | undefined;

/**
 * Neutralizes spreadsheet formula injection (OWASP) on untrusted text cells.
 * Verified numeric strings (e.g. "-125.00") produced from integer minor units
 * are left unprefixed so spreadsheets can sum them accurately.
 */
export function neutralizeCsvText(value: string): string {
  if (FORMULA_PREFIX_RE.test(value)) {
    return `'${value}`;
  }
  return value;
}

export function formatCsvCell(
  value: CsvCellValue,
  options: { trustedNumeric?: boolean } = {},
): string {
  if (value === null || value === undefined) {
    return "";
  }
  let raw = String(value);
  if (!options.trustedNumeric || !STRICT_DECIMAL_RE.test(raw)) {
    if (typeof value === "string") {
      raw = neutralizeCsvText(raw);
    }
  }
  if (/[",\r\n]/.test(raw) || raw.startsWith("'")) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export interface CsvColumn<T> {
  header: string;
  value: (row: T) => CsvCellValue;
  trustedNumeric?: boolean;
}

export function serializeCsv<T>(
  rows: readonly T[],
  columns: readonly CsvColumn<T>[],
): string {
  const headerLine = columns
    .map((col) => formatCsvCell(col.header))
    .join(",");
  const dataLines = rows.map((row) =>
    columns
      .map((col) =>
        formatCsvCell(col.value(row), {
          trustedNumeric: col.trustedNumeric,
        }),
      )
      .join(","),
  );
  return [headerLine, ...dataLines].join("\r\n") + "\r\n";
}
